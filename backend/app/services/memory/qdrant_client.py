import uuid
from qdrant_client import QdrantClient
from qdrant_client.http import models

# Embeddings are produced by fastembed (see get_embedding below); the
# collection is 384-dim to match BAAI/bge-small-en-v1.5.

COLLECTION_NAME = "knowledge_base"
EMBEDDING_DIM = 384 # Example size for all-MiniLM-L6-v2

# For local development without docker, we might use memory or local disk. 
# But assuming Qdrant is on localhost:6333 or memory fallback.
import os

# Configure client based on environment
qdrant_url = os.getenv("QDRANT_URL")
qdrant_api_key = os.getenv("QDRANT_API_KEY")

if qdrant_url and qdrant_api_key:
    client = QdrantClient(url=qdrant_url, api_key=qdrant_api_key)
else:
    qdrant_host = os.getenv("QDRANT_HOST", "localhost")
    client = QdrantClient(host=qdrant_host, port=6333)

def init_qdrant():
    collections = client.get_collections().collections
    if not any(c.name == COLLECTION_NAME for c in collections):
        client.create_collection(
            collection_name=COLLECTION_NAME,
            vectors_config=models.VectorParams(size=EMBEDDING_DIM, distance=models.Distance.COSINE),
        )
        # Qdrant Cloud requires payload indices for filtered queries
        for field in ["user_id", "session_id", "document_id"]:
            try:
                client.create_payload_index(
                    collection_name=COLLECTION_NAME,
                    field_name=field,
                    field_schema=models.PayloadSchemaType.INTEGER,
                )
            except Exception as e:
                print(f"Warning: Failed to create index for {field}: {e}")

# Real embeddings via fastembed (BAAI/bge-small-en-v1.5, 384 dims — matches
# EMBEDDING_DIM, so no collection migration is needed). The model is
# lazy-loaded on first use; see _get_embedding_model().
EMBEDDING_MODEL_NAME = "BAAI/bge-small-en-v1.5"

_embedding_model = None
_embedding_model_failed = False


def _get_embedding_model():
    """Lazy-load the fastembed model once; return None on any failure.

    Never raises: a failed load is remembered so every later call skips
    retrying and get_embedding() falls back to the dummy vector.
    """
    global _embedding_model, _embedding_model_failed
    if _embedding_model is not None:
        return _embedding_model
    if _embedding_model_failed:
        return None
    try:
        from fastembed import TextEmbedding

        _embedding_model = TextEmbedding(model_name=EMBEDDING_MODEL_NAME)
        return _embedding_model
    except Exception as e:
        _embedding_model_failed = True
        print(
            f"Warning: could not load embedding model {EMBEDDING_MODEL_NAME} "
            f"({e}); falling back to dummy vectors"
        )
        return None


def get_embedding(text: str) -> list[float]:
    """Embed text with fastembed (BAAI/bge-small-en-v1.5, 384 dims).

    The model is lazy-loaded on first use so importing this module (and
    starting the app) never downloads a model or crashes when fastembed
    is missing. On any failure, log a warning and fall back to the dummy
    constant vector so ingestion/search keep working (without semantics).
    """
    model = _get_embedding_model()
    if model is not None:
        try:
            vectors = list(model.embed([text]))
            if vectors:
                vector = vectors[0]
                # fastembed returns numpy arrays; normalise to plain floats.
                vector = [float(v) for v in vector]
                if len(vector) == EMBEDDING_DIM:
                    return vector
                print(
                    f"Warning: embedding dim {len(vector)} != {EMBEDDING_DIM}, "
                    "falling back to dummy vector"
                )
        except Exception as e:
            print(f"Warning: fastembed embedding failed ({e}), using dummy vector")
    return [0.1] * EMBEDDING_DIM

def chunk_text(text: str, chunk_size: int = 400, overlap: int = 100) -> list[str]:
    """Overlapping semantic-ish chunking (F7).

    Splits on paragraph boundaries first, then packs words into chunks
    of ~``chunk_size`` words with ``overlap`` words carried over, so a
    fact straddling a boundary is not lost. Signatures stay compatible
    with the old 500-word split (callers may pass chunk_size only).
    """
    paragraphs = [p.strip() for p in (text or "").split("\n\n") if p.strip()]
    if not paragraphs:
        paragraphs = [text] if text.strip() else []
    chunks: list[str] = []
    step = max(1, chunk_size - overlap)
    for para in paragraphs:
        words = para.split()
        if len(words) <= chunk_size:
            chunks.append(para)
            continue
        for i in range(0, len(words), step):
            chunk = " ".join(words[i:i + chunk_size])
            if chunk:
                chunks.append(chunk)
            if i + chunk_size >= len(words):
                break
    return chunks

def ingest_document(user_id: int, text: str, source: str, document_id: int = None, session_id: int = None):
    chunks = chunk_text(text)
    points = []
    for chunk in chunks:
        vector = get_embedding(chunk)
        points.append(
            models.PointStruct(
                id=str(uuid.uuid4()),
                vector=vector,
                payload={
                    "user_id": user_id, 
                    "document_id": document_id, 
                    "session_id": session_id, 
                    "text": chunk, 
                    "source": source
                }
            )
        )
    client.upsert(
        collection_name=COLLECTION_NAME,
        points=points
    )

def search_knowledge_base(user_id: int, query: str, session_id: int = None, attached_doc_ids: list[int] = None, limit: int = 5) -> list[dict]:
    """Vector search + lightweight rerank (F7) + keyword fallback.

    Fetches 3x ``limit`` vector hits, reranks by blended vector/term
    score, and keeps the top ``limit``. When every vector score is low
    (< 0.3), falls back to term-overlap ranking over a scroll of the
    user's recent points so retrieval still returns something useful.
    """
    from app.services.memory.reranker import keyword_fallback, rerank

    query_vector = get_embedding(query)

    filter_conditions = [models.FieldCondition(key="user_id", match=models.MatchValue(value=user_id))]

    session_or_docs = []
    if session_id is not None:
        session_or_docs.append(models.FieldCondition(key="session_id", match=models.MatchValue(value=session_id)))
    if attached_doc_ids:
        session_or_docs.append(
            models.FieldCondition(
                key="document_id",
                match=models.MatchAny(any=attached_doc_ids)
            )
        )

    if session_or_docs:
        filter_conditions.append(models.Filter(should=session_or_docs))

    query_filter = models.Filter(must=filter_conditions)

    results = client.query_points(
        collection_name=COLLECTION_NAME,
        query=query_vector,
        query_filter=query_filter,
        limit=max(limit * 3, limit)
    )
    hits = [{"text": hit.payload["text"], "source": hit.payload["source"], "score": hit.score} for hit in results.points]
    if hits and max(h["score"] for h in hits) < 0.3:
        try:
            scrolled, _ = client.scroll(
                collection_name=COLLECTION_NAME,
                scroll_filter=query_filter,
                limit=100,
                with_payload=True,
            )
            candidates = [{"text": p.payload.get("text", ""), "source": p.payload.get("source", "")} for p in scrolled]
            fallback = keyword_fallback(query, candidates, top_n=limit)
            if fallback:
                return fallback
        except Exception as e:
            print(f"Warning: keyword fallback failed: {e}")
    return rerank(query, hits, top_n=limit)

# Initialize at startup
try:
    init_qdrant()
except Exception as e:
    print(f"Warning: Failed to initialize Qdrant at startup: {e}")
