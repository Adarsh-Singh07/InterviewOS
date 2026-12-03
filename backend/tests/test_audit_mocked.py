"""Mocked audit tests for the InterviewOS backend (Step 2 fixes).

Standard library only: heavy third-party packages (qdrant_client,
fastembed, deepgram, httpx, fastapi, sqlalchemy, PIL) are replaced by
fakes in ``sys.modules`` and the modules under test are loaded from
their file paths. No network, no keys, no database, no live models.

Run from backend/::

    python3 -m unittest discover -s tests -v
"""
import asyncio
import base64
import importlib.util
import json
import sys
import types
import unittest
from pathlib import Path
from types import SimpleNamespace

BACKEND = Path(__file__).resolve().parent.parent


# ---------------------------------------------------------------- stubs

def _install_module(name, **attrs):
    mod = types.ModuleType(name)
    for key, value in attrs.items():
        setattr(mod, key, value)
    sys.modules[name] = mod
    return mod


def _load_by_path(module_name, path):
    spec = importlib.util.spec_from_file_location(module_name, str(path))
    mod = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = mod
    spec.loader.exec_module(mod)
    return mod


# Fake settings (stands in for app.core.config.settings).
_FAKE_SETTINGS = SimpleNamespace(
    SECRET_KEY="test-secret",
    DATABASE_URL="sqlite:///./test.db",
    DEEPGRAM_API_KEY=None,
    GROQ_API_KEY=None,
    OPENAI_API_KEY=None,
    GEMINI_API_KEY_1=None,
    GEMINI_API_KEY_2=None,
    AGNES_API_KEY=None,
    GITHUB_TOKEN=None,
)


class _FakeExtensionModel:
    """Stand-in for the SQLAlchemy Extension model: dispatch_event only
    needs ``Extension.user_id`` / ``Extension.enabled`` to exist so the
    query can be built; the fake DB ignores the filter arguments."""
    user_id = "user_id"
    enabled = "enabled"


class _FakeHTTPStatusError(Exception):
    def __init__(self, status_code):
        super().__init__(f"HTTP {status_code}")
        self.response = SimpleNamespace(status_code=status_code)


class _FakeResponse:
    def __init__(self, status_code=200, json_data=None, content=b""):
        self.status_code = status_code
        self._json = json_data if json_data is not None else {}
        self.content = content

    def raise_for_status(self):
        if self.status_code >= 400:
            raise _FakeHTTPStatusError(self.status_code)

    def json(self):
        return self._json


class _FakeAsyncClient:
    """Fake httpx.AsyncClient: records posts, returns a canned response."""
    instances = []
    next_response = None

    def __init__(self, timeout=None):
        self.timeout = timeout
        self.posts = []
        _FakeAsyncClient.instances.append(self)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, url, json=None, headers=None, data=None):
        self.posts.append({"url": url, "json": json, "headers": headers})
        resp = _FakeAsyncClient.next_response or _FakeResponse(200, {"id": "msg-1"})
        return resp


class _FakeSyncHTTPX:
    """Fake httpx module (sync get used by vision decode_image)."""
    HTTPStatusError = _FakeHTTPStatusError
    Response = _FakeResponse
    AsyncClient = _FakeAsyncClient
    get_result = _FakeResponse(200, content=b"\x89PNG fake image bytes")

    @staticmethod
    def get(url, timeout=None, follow_redirects=False):
        _FakeSyncHTTPX.last_get_url = url
        return _FakeSyncHTTPX.get_result


class _FakePointStruct:
    def __init__(self, id, vector, payload):
        self.id = id
        self.vector = vector
        self.payload = payload


class _FakeQdrantClient:
    instances = []

    def __init__(self, *args, **kwargs):
        self.args = args
        self.kwargs = kwargs
        self.upserted = []
        self.deleted_selectors = []
        self.query_points_calls = 0
        self.query_points_result = []
        self.scroll_result = []
        _FakeQdrantClient.instances.append(self)

    def get_collections(self):
        return SimpleNamespace(collections=[])

    def create_collection(self, **kwargs):
        pass

    def create_payload_index(self, **kwargs):
        pass

    def upsert(self, collection_name, points):
        self.upserted.extend(points)

    def query_points(self, collection_name, query, query_filter, limit):
        self.query_points_calls += 1
        return SimpleNamespace(points=self.query_points_result)

    def scroll(self, collection_name, scroll_filter=None, limit=100,
               offset=None, with_payload=False, with_vectors=False):
        return (list(self.scroll_result), None)

    def delete(self, collection_name, points_selector):
        self.deleted_selectors.append(points_selector)


def _install_stubs():
    for name in ("app", "app.core", "app.services", "app.services.memory",
                 "app.services.ocr", "app.services.notes", "app.models"):
        _install_module(name)
    _install_module("app.core.config", settings=_FAKE_SETTINGS)
    _install_module("app.services.ocr.providers",
                    ocr_image_bytes=lambda b: "OCR TEXT")
    _install_module("app.models.extension", Extension=_FakeExtensionModel)
    # Real reranker and notes modules (pure stdlib) under their real
    # import paths, so the modules under test exercise real code.
    _load_by_path("app.services.memory.reranker",
                  BACKEND / "app" / "services" / "memory" / "reranker.py")
    _load_by_path("app.services.notes.notes",
                  BACKEND / "app" / "services" / "notes" / "notes.py")

    qmodels = SimpleNamespace(
        VectorParams=lambda **kw: SimpleNamespace(**kw),
        Distance=SimpleNamespace(COSINE="Cosine"),
        PayloadSchemaType=SimpleNamespace(INTEGER="integer"),
        PointStruct=_FakePointStruct,
        FieldCondition=lambda **kw: SimpleNamespace(**kw),
        MatchValue=lambda **kw: SimpleNamespace(**kw),
        MatchAny=lambda **kw: SimpleNamespace(**kw),
        Filter=lambda **kw: SimpleNamespace(**kw),
        FilterSelector=lambda **kw: SimpleNamespace(**kw),
        PointIdsList=lambda **kw: SimpleNamespace(**kw),
    )
    _install_module("qdrant_client", QdrantClient=_FakeQdrantClient)
    _install_module("qdrant_client.http", models=qmodels)
    _install_module("qdrant_client.http.models", **{k: getattr(qmodels, k) for k in
                    ("VectorParams", "Distance", "PointStruct", "FieldCondition",
                     "MatchValue", "MatchAny", "Filter", "FilterSelector", "PointIdsList")})
    _install_module("fastembed", TextEmbedding=object)
    _install_module("httpx", AsyncClient=_FakeAsyncClient,
                    HTTPStatusError=_FakeHTTPStatusError,
                    Response=_FakeResponse, get=_FakeSyncHTTPX.get)
    _install_module("deepgram",
                    DeepgramClient=object,
                    LiveTranscriptionEvents=SimpleNamespace(Transcript="t", Error="e"),
                    LiveOptions=lambda **kw: SimpleNamespace(**kw))


_install_stubs()

# Modules under test, loaded from their file paths.
decider = _load_by_path("decider_under_test",
                        BACKEND / "app" / "services" / "auto_answer" / "decider.py")
qdrant_client = _load_by_path("qdrant_under_test",
                             BACKEND / "app" / "services" / "memory" / "qdrant_client.py")
vision = _load_by_path("vision_under_test",
                       BACKEND / "app" / "services" / "vision" / "vision.py")
deepgram_client = _load_by_path("deepgram_under_test",
                                BACKEND / "app" / "services" / "asr" / "deepgram_client.py")
skills = _load_by_path("skills_under_test",
                       BACKEND / "app" / "services" / "skills" / "skills.py")
registry = _load_by_path("registry_under_test",
                         BACKEND / "app" / "services" / "extensions" / "registry.py")
outputs = _load_by_path("outputs_under_test",
                        BACKEND / "app" / "services" / "outputs" / "outputs.py")


class _FakeEmbedModel:
    def __init__(self, vector):
        self.vector = vector

    def embed(self, texts):
        return [list(self.vector) for _ in texts]


# ---------------------------------------------------------------- F9 decider

class TestDecider(unittest.TestCase):
    def setUp(self):
        decider._last_answer_at.clear()
        decider._seen_fingerprints.clear()

    def test_question_answers(self):
        res = decider.decide(
            [{"text": "Can you tell me about your last project?", "speaker": 1}],
            session_key="s1", user_speaker=0, now=1000.0)
        self.assertTrue(res["should_answer"])
        self.assertEqual(res["reason"], "question_addressed_to_user")

    def test_non_question_does_not_answer(self):
        res = decider.decide(
            [{"text": "That is a great point about caching.", "speaker": 1}],
            session_key="s1", now=1000.0)
        self.assertFalse(res["should_answer"])
        self.assertEqual(res["reason"], "not_a_question")

    def test_cooldown_blocks_repeat_within_8s(self):
        decider.decide([{"text": "What is Python?", "speaker": 1}],
                       session_key="s1", now=1000.0)
        res = decider.decide([{"text": "What is Python?", "speaker": 1}],
                             session_key="s1", now=1005.0)
        self.assertFalse(res["should_answer"])
        self.assertEqual(res["reason"], "cooldown")

    def test_cooldown_expires_after_8s(self):
        decider.decide([{"text": "What is Python?", "speaker": 1}],
                       session_key="s1", now=1000.0)
        res = decider.decide([{"text": "How does caching work?", "speaker": 1}],
                             session_key="s1", now=1008.5)
        self.assertTrue(res["should_answer"])

    def test_duplicate_fingerprint_blocks_after_cooldown(self):
        decider.decide([{"text": "What is Python?", "speaker": 1}],
                       session_key="s1", now=1000.0)
        res = decider.decide([{"text": "What is Python?", "speaker": 1}],
                             session_key="s1", now=2000.0)
        self.assertFalse(res["should_answer"])
        self.assertEqual(res["reason"], "duplicate_question")

    def test_fingerprint_ignores_case_and_punctuation(self):
        decider.decide([{"text": "What is Python?", "speaker": 1}],
                       session_key="s1", now=1000.0)
        res = decider.decide([{"text": "what is python", "speaker": 1}],
                             session_key="s1", now=2000.0)
        self.assertEqual(res["reason"], "duplicate_question")

    def test_different_question_allowed_after_cooldown(self):
        decider.decide([{"text": "What is Python?", "speaker": 1}],
                       session_key="s1", now=1000.0)
        res = decider.decide([{"text": "Explain garbage collection?", "speaker": 1}],
                             session_key="s1", now=2000.0)
        self.assertTrue(res["should_answer"])

    def test_wait_out_transition_not_answered(self):
        res = decider.decide(
            [{"text": "So, moving on to the next topic", "speaker": 1}],
            session_key="s1", now=1000.0)
        self.assertFalse(res["should_answer"])

    def test_merge_combines_back_to_back_questions(self):
        merged = decider.merge_segments([
            {"text": "Tell me about yourself", "speaker": 1, "ts": 100.0},
            {"text": "and your last project?", "speaker": 1, "ts": 102.0},
        ])
        self.assertEqual(len(merged), 1)
        self.assertIn("last project", merged[0]["text"])


# ---------------------------------------------------------------- F7 embeddings

class TestEmbeddings(unittest.TestCase):
    def setUp(self):
        self.client = qdrant_client.client
        self.client.upserted = []
        self.client.query_points_calls = 0
        self.client.query_points_result = []
        self.client.scroll_result = []
        qdrant_client._embedding_model = None
        qdrant_client._embedding_model_failed = False

    def test_get_embedding_returns_real_384d_vector(self):
        qdrant_client._embedding_model = _FakeEmbedModel([0.01] * 384)
        vec = qdrant_client.get_embedding("hello")
        self.assertEqual(len(vec), 384)
        self.assertTrue(all(isinstance(v, float) for v in vec))

    def test_get_embedding_raises_when_model_failed(self):
        qdrant_client._embedding_model = None
        qdrant_client._embedding_model_failed = True
        with self.assertRaises(qdrant_client.EmbeddingUnavailable):
            qdrant_client.get_embedding("hello")

    def test_get_embedding_raises_when_model_missing(self):
        qdrant_client._embedding_model = None
        qdrant_client._embedding_model_failed = False
        # fastembed stub has no working TextEmbedding: loading fails.
        sys.modules["fastembed"].TextEmbedding = _RaisingTextEmbedding
        try:
            with self.assertRaises(qdrant_client.EmbeddingUnavailable):
                qdrant_client.get_embedding("hello")
        finally:
            sys.modules["fastembed"].TextEmbedding = object

    def test_ingest_skips_chunks_when_embeddings_unavailable(self):
        qdrant_client._embedding_model = None
        qdrant_client._embedding_model_failed = True
        qdrant_client.ingest_document(user_id=1, text="some resume text",
                                      source="resume.pdf")
        self.assertEqual(self.client.upserted, [])

    def test_ingest_stores_points_when_embeddings_work(self):
        qdrant_client._embedding_model = _FakeEmbedModel([0.02] * 384)
        qdrant_client.ingest_document(user_id=1, text="some resume text",
                                      source="resume.pdf")
        self.assertEqual(len(self.client.upserted), 1)
        self.assertEqual(self.client.upserted[0].vector, [0.02] * 384)

    def test_search_keyword_fallback_when_embeddings_unavailable(self):
        qdrant_client._embedding_model = None
        qdrant_client._embedding_model_failed = True
        self.client.scroll_result = [
            SimpleNamespace(payload={"text": "python caching expert",
                                     "source": "resume.pdf"})]
        hits = qdrant_client.search_knowledge_base(user_id=1, query="python caching")
        self.assertEqual(self.client.query_points_calls, 0)
        self.assertEqual(len(hits), 1)
        self.assertIn("python", hits[0]["text"])

    def test_search_uses_vector_query_when_embeddings_work(self):
        qdrant_client._embedding_model = _FakeEmbedModel([0.02] * 384)
        self.client.query_points_result = [
            SimpleNamespace(payload={"text": "python caching expert",
                                     "source": "resume.pdf"}, score=0.9)]
        hits = qdrant_client.search_knowledge_base(user_id=1, query="python caching")
        self.assertEqual(self.client.query_points_calls, 1)
        self.assertEqual(len(hits), 1)

    def test_purge_dummy_vectors_deletes_only_dummy_points(self):
        self.client.scroll_result = [
            SimpleNamespace(id="dummy-1", vector=[0.1] * 384),
            SimpleNamespace(id="real-1", vector=[0.02] * 384),
            SimpleNamespace(id="dummy-2", vector=[0.1] * 384),
        ]
        deleted = qdrant_client.purge_dummy_vectors()
        self.assertEqual(deleted, 2)
        selector = self.client.deleted_selectors[0]
        self.assertEqual(sorted(selector.points), ["dummy-1", "dummy-2"])


class _RaisingTextEmbedding:
    def __init__(self, *args, **kwargs):
        raise RuntimeError("no model files")


# ---------------------------------------------------------------- F13 vision

class TestVisionDecode(unittest.TestCase):
    def test_invalid_base64_rejected(self):
        with self.assertRaises(ValueError):
            vision.decode_image("!!!not-base64!!!", None)

    def test_empty_base64_rejected(self):
        with self.assertRaises(ValueError):
            vision.decode_image("", None)

    def test_neither_source_rejected(self):
        with self.assertRaises(ValueError):
            vision.decode_image(None, None)

    def test_data_uri_prefix_accepted(self):
        raw = base64.b64encode(b"fake-png-bytes").decode()
        out = vision.decode_image(f"data:image/png;base64,{raw}", None)
        self.assertEqual(out, b"fake-png-bytes")

    def test_oversize_base64_rejected(self):
        raw = base64.b64encode(b"x" * (vision.MAX_IMAGE_BYTES + 1)).decode()
        with self.assertRaises(ValueError):
            vision.decode_image(raw, None)

    def test_non_http_url_rejected(self):
        with self.assertRaises(ValueError):
            vision.decode_image(None, "file:///etc/passwd")

    def test_private_ip_url_rejected(self):
        with self.assertRaises(ValueError):
            vision.decode_image(None, "http://127.0.0.1:8080/secret.png")

    def test_cloud_metadata_ip_rejected(self):
        with self.assertRaises(ValueError):
            vision.decode_image(None, "http://169.254.169.254/latest/meta-data/")

    def test_public_url_fetched(self):
        import socket
        real_getaddrinfo = socket.getaddrinfo
        socket.getaddrinfo = lambda *a, **k: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
        try:
            out = vision.decode_image(None, "https://example.com/shot.png")
        finally:
            socket.getaddrinfo = real_getaddrinfo
        self.assertEqual(out, b"\x89PNG fake image bytes")

    def test_answer_image_rejects_undecodable_bytes(self):
        # No PIL in this environment, so resize fails -> ValueError, not a 500.
        with self.assertRaises(ValueError):
            asyncio.run(vision.answer_image(b"this is not an image"))


# ---------------------------------------------------------------- F4 audio frames

class _FakeWebSocket:
    def __init__(self, messages):
        self.messages = list(messages)
        self.sent = []

    async def receive(self):
        if not self.messages:
            return {"type": "websocket.disconnect"}
        return self.messages.pop(0)

    async def send_text(self, text):
        self.sent.append(text)


class TestAudioFrames(unittest.TestCase):
    def test_binary_frame_is_mic(self):
        ws = _FakeWebSocket([{"bytes": b"\x01\x02"}])
        data, channel = asyncio.run(deepgram_client._receive_audio(ws))
        self.assertEqual((data, channel), (b"\x01\x02", "mic"))

    def test_json_system_frame_tagged_system(self):
        payload = base64.b64encode(b"\x03\x04").decode()
        ws = _FakeWebSocket([{"text": json.dumps(
            {"type": "audio-chunk", "channel": "system", "data": payload})}])
        data, channel = asyncio.run(deepgram_client._receive_audio(ws))
        self.assertEqual((data, channel), (b"\x03\x04", "system"))

    def test_garbage_text_frame_is_empty_mic(self):
        ws = _FakeWebSocket([{"text": "not json at all"}])
        data, channel = asyncio.run(deepgram_client._receive_audio(ws))
        self.assertEqual((data, channel), (b"", "mic"))

    def test_disconnect_returns_none(self):
        ws = _FakeWebSocket([{"type": "websocket.disconnect"}])
        self.assertIsNone(asyncio.run(deepgram_client._receive_audio(ws)))


# ---------------------------------------------------------------- F26 skills

class TestSkills(unittest.TestCase):
    def test_render_labels_each_skill(self):
        rows = [
            SimpleNamespace(name="STAR", instructions="Answer in STAR format."),
            SimpleNamespace(name="Concise", instructions="Keep answers short."),
        ]
        text = skills.render_skills_text(rows)
        self.assertIn("Skill 'STAR':\nAnswer in STAR format.", text)
        self.assertIn("Skill 'Concise':\nKeep answers short.", text)

    def test_render_empty_is_empty(self):
        self.assertEqual(skills.render_skills_text([]), "")
        self.assertEqual(skills.render_skills_text(None), "")

    def test_render_skips_empty_instructions(self):
        rows = [SimpleNamespace(name="Blank", instructions="   ")]
        self.assertEqual(skills.render_skills_text(rows), "")

    def test_validate_rejects_empty_name_and_instructions(self):
        errors = skills.validate_skill_fields("", "")
        self.assertIn("name is required", errors)
        self.assertIn("instructions are required", errors)

    def test_validate_rejects_too_long_instructions(self):
        errors = skills.validate_skill_fields("x", "y" * 8001)
        self.assertTrue(any("too long" in e for e in errors))

    def test_validate_accepts_good_skill(self):
        self.assertEqual(skills.validate_skill_fields("STAR", "Use STAR."), [])


# ---------------------------------------------------------------- F35 extensions

class _FakeQuery:
    def __init__(self, rows):
        self.rows = rows

    def filter(self, *args, **kwargs):
        return self

    def all(self):
        return self.rows


class _FakeDB:
    def __init__(self, rows):
        self.rows = rows

    def query(self, *args, **kwargs):
        return _FakeQuery(self.rows)


class TestExtensions(unittest.TestCase):
    def test_validate_accepts_good_manifest(self):
        self.assertEqual(registry.validate_manifest(
            "notes-relay", "1.0.0", "https://example.com/hook",
            ["notes.generated"]), [])

    def test_validate_rejects_bad_name(self):
        errors = registry.validate_manifest(
            "bad name!", "1.0.0", "https://example.com/hook", [])
        self.assertTrue(any("name" in e for e in errors))

    def test_validate_rejects_bad_version(self):
        errors = registry.validate_manifest(
            "ok-name", "v1", "https://example.com/hook", [])
        self.assertTrue(any("version" in e for e in errors))

    def test_validate_rejects_unknown_permission(self):
        errors = registry.validate_manifest(
            "ok-name", "1.0.0", "https://example.com/hook", ["admin.shell"])
        self.assertTrue(any("unknown permissions" in e for e in errors))

    def test_validate_rejects_non_http_webhook(self):
        errors = registry.validate_manifest(
            "ok-name", "1.0.0", "ftp://example.com/hook", [])
        self.assertTrue(any("webhook_url" in e for e in errors))

    def test_dispatch_only_granted_enabled_extensions(self):
        _FakeAsyncClient.instances.clear()
        rows = [
            SimpleNamespace(id=1, name="granted", webhook_url="https://a.example/hook",
                            permissions=["notes.generated"], enabled=True),
            SimpleNamespace(id=2, name="wrong-event", webhook_url="https://b.example/hook",
                            permissions=["session.created"], enabled=True),
            SimpleNamespace(id=3, name="disabled", webhook_url="https://c.example/hook",
                            permissions=["notes.generated"], enabled=False),
        ]
        results = asyncio.run(registry.dispatch_event(
            _FakeDB(rows), 7, "notes.generated", {"session_id": 1}))
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["name"], "granted")
        self.assertTrue(results[0]["delivered"])
        post = _FakeAsyncClient.instances[-1].posts[0]
        self.assertEqual(post["url"], "https://a.example/hook")
        self.assertEqual(post["json"]["event"], "notes.generated")

    def test_dispatch_failure_is_a_result_not_an_exception(self):
        _FakeAsyncClient.next_response = _FakeResponse(500, {})
        try:
            rows = [SimpleNamespace(id=1, name="down", webhook_url="https://a.example/hook",
                                     permissions=["notes.generated"], enabled=True)]
            results = asyncio.run(registry.dispatch_event(
                _FakeDB(rows), 7, "notes.generated", {}))
            self.assertEqual(len(results), 1)
            self.assertFalse(results[0]["delivered"])
            self.assertIn("error", results[0])
        finally:
            _FakeAsyncClient.next_response = None

    def test_dispatch_unknown_event_delivers_nothing(self):
        rows = [SimpleNamespace(id=1, name="x", webhook_url="https://a.example/hook",
                                 permissions=["notes.generated"], enabled=True)]
        results = asyncio.run(registry.dispatch_event(
            _FakeDB(rows), 7, "no.such.event", {}))
        self.assertEqual(results, [])


# ---------------------------------------------------------------- F24 outputs

class TestOutputs(unittest.TestCase):
    def test_build_gmail_message_roundtrip(self):
        raw = outputs.build_gmail_message("a@example.com", "Notes", "Hello body")
        decoded = base64.urlsafe_b64decode(raw).decode()
        self.assertIn("a@example.com", decoded)
        self.assertIn("Notes", decoded)
        self.assertIn("Hello body", decoded)

    def test_send_webhook_posts_payload(self):
        _FakeAsyncClient.instances.clear()
        res = asyncio.run(outputs.send_webhook(
            "https://hooks.example/in", {"session_id": 3}))
        self.assertTrue(res["delivered"])
        post = _FakeAsyncClient.instances[-1].posts[0]
        self.assertEqual(post["url"], "https://hooks.example/in")
        self.assertEqual(post["json"], {"session_id": 3})

    def test_send_webhook_empty_url_raises(self):
        with self.assertRaises(ValueError):
            asyncio.run(outputs.send_webhook("", {}))

    def test_send_gmail_posts_to_gmail_api(self):
        _FakeAsyncClient.instances.clear()
        res = asyncio.run(outputs.send_gmail(
            "tok-123", "a@example.com", "Notes", "body"))
        self.assertEqual(res["id"], "msg-1")
        post = _FakeAsyncClient.instances[-1].posts[0]
        self.assertEqual(post["url"], outputs.GMAIL_SEND_URL)
        self.assertEqual(post["headers"]["Authorization"], "Bearer tok-123")
        self.assertIn("raw", post["json"])


if __name__ == "__main__":
    unittest.main()
