"""GitHub-aware answers: index a user's public GitHub repos into Qdrant.

Given a GitHub username, this fetches the user's public repositories from
api.github.com (plain httpx, no SDK), pulls each repo's README and its
top-level file list, chunks the text and ingests it into the knowledge
base via ``ingest_document`` with source ``"github:{owner}/{repo}"``.

Authentication: if the ``GITHUB_TOKEN`` env var is set, it is sent as an
``Authorization: Bearer`` header. That raises the rate limit from 60 to
5,000 requests/hour and also allows private repos the token can see to
be indexed. Without a token only public repos are reachable. The token
value is never logged or returned.
"""

import asyncio

import httpx

from app.core.config import settings
from app.services.memory.qdrant_client import chunk_text, ingest_document

GITHUB_API_BASE = "https://api.github.com"
MAX_REPOS = 10
# Deeper GitHub indexing (F11): index signatures from up to this many
# key source files per repo, not just the README + file list.
MAX_SOURCE_FILES_PER_REPO = 3
_SOURCE_EXTENSIONS = (".py", ".js", ".ts", ".tsx", ".jsx", ".go", ".java", ".rs")
_SIGNATURE_RE = None  # compiled lazily in _extract_signatures


def _extract_signatures(content: str, extension: str) -> list[str]:
    """Pull top-level def/class/function signatures from source text."""
    import re

    global _SIGNATURE_RE
    if _SIGNATURE_RE is None:
        _SIGNATURE_RE = re.compile(
            r"^\s*(?:async\s+def|def|class|function|export\s+(?:async\s+)?function|"
            r"export\s+(?:const|class)|pub\s+fn|func\s+\w+)\b.*",
            re.MULTILINE,
        )
    signatures = []
    for line in _SIGNATURE_RE.findall(content or ""):
        line = line.strip()
        if line and len(line) <= 160:
            signatures.append(line)
    return signatures[:30]


async def _fetch_key_source_files(client, owner: str, repo_name: str,
                                  default_branch: str) -> list[dict]:
    """Fetch up to MAX_SOURCE_FILES_PER_REPO key source files via the git
    trees API. Returns [{path, signatures}] — best effort, never raises.
    """
    try:
        resp = await client.get(
            f"/repos/{owner}/{repo_name}/git/trees/{default_branch}",
            params={"recursive": "1"},
        )
        if resp.status_code == 403:
            raise _RateLimited()
        if resp.status_code != 200:
            return []
        tree = resp.json().get("tree", []) or []
    except _RateLimited:
        raise
    except Exception:
        return []
    candidates = []
    for entry in tree:
        if entry.get("type") != "blob":
            continue
        path = entry.get("path", "")
        if not path.endswith(_SOURCE_EXTENSIONS):
            continue
        if "/test" in path.lower() or path.lower().startswith("test"):
            continue
        # Prefer short, top-level paths (entry points / core modules).
        candidates.append((path.count("/"), len(path), path))
    candidates.sort()
    results = []
    for _, _, path in candidates[:MAX_SOURCE_FILES_PER_REPO]:
        try:
            raw_url = (f"https://raw.githubusercontent.com/{owner}/{repo_name}"
                       f"/{default_branch}/{path}")
            async with httpx.AsyncClient(timeout=30.0) as raw_client:
                raw_resp = await raw_client.get(raw_url)
            if raw_resp.status_code != 200:
                continue
            ext = "." + path.rsplit(".", 1)[-1]
            results.append({"path": path, "signatures": _extract_signatures(raw_resp.text, ext)})
        except Exception:
            continue
    return results


def _github_headers() -> dict:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "InterviewOS-Copilot",
    }
    if settings.GITHUB_TOKEN:
        headers["Authorization"] = f"Bearer {settings.GITHUB_TOKEN}"
    return headers


async def index_github_context(
    github_username: str, user_id: int, session_id: int = None
) -> dict:
    """Index a GitHub user's repos into Qdrant.

    Returns a summary dict: ``{repos_indexed, files_indexed, errors}``.
    Rate-limit / 404 / network failures are recorded in ``errors`` and
    never raise, so a partial index is still returned.
    """
    username = (github_username or "").strip()
    summary = {"repos_indexed": 0, "files_indexed": 0, "errors": []}
    if not username:
        summary["errors"].append("github_username must not be empty")
        return summary

    async with httpx.AsyncClient(
        base_url=GITHUB_API_BASE, headers=_github_headers(), timeout=30.0
    ) as client:
        try:
            resp = await client.get(
                f"/users/{username}/repos",
                params={"sort": "pushed", "direction": "desc", "per_page": MAX_REPOS},
            )
        except httpx.HTTPError as e:
            summary["errors"].append(f"Could not reach GitHub API: {e}")
            return summary

        if resp.status_code == 404:
            summary["errors"].append(f"GitHub user '{username}' not found")
            return summary
        if resp.status_code == 403:
            summary["errors"].append(
                "GitHub API rate limit reached (403). Set GITHUB_TOKEN to "
                "raise the limit, or try again later."
            )
            return summary
        if resp.status_code != 200:
            summary["errors"].append(
                f"GitHub API returned {resp.status_code} for user '{username}'"
            )
            return summary

        repos = resp.json()
        if not isinstance(repos, list):
            summary["errors"].append("Unexpected response from GitHub API")
            return summary

        for repo in repos[:MAX_REPOS]:
            owner = repo.get("owner", {}).get("login", username)
            repo_name = repo.get("name")
            default_branch = repo.get("default_branch") or "main"
            if not repo_name:
                continue
            source = f"github:{owner}/{repo_name}"
            try:
                files_indexed, readme_text = await _fetch_repo_content(
                    client, owner, repo_name, default_branch
                )
            except _RateLimited:
                summary["errors"].append(
                    "GitHub API rate limit reached (403). Set GITHUB_TOKEN "
                    "to raise the limit, or try again later."
                )
                break  # Further repos would hit the same limit.
            except httpx.HTTPError as e:
                summary["errors"].append(f"{source}: network error: {e}")
                continue

            text_parts = []
            if readme_text:
                text_parts.append(f"# {repo_name} README\n\n{readme_text}")
            if files_indexed:
                text_parts.append(
                    f"Top-level files in {owner}/{repo_name}:\n"
                    + "\n".join(f"- {f}" for f in files_indexed)
                )
            # Deeper indexing (F11): key source files + their signatures.
            try:
                key_files = await _fetch_key_source_files(client, owner, repo_name, default_branch)
            except _RateLimited:
                summary["errors"].append(
                    "GitHub API rate limit reached (403). Set GITHUB_TOKEN to "
                    "raise the limit, or try again later."
                )
                break
            except httpx.HTTPError:
                key_files = []
            for kf in key_files:
                sig_lines = "\n".join(f"- {s}" for s in kf["signatures"]) or "- (no top-level functions found)"
                text_parts.append(
                    f"Source file {owner}/{repo_name}/{kf['path']}:\n{sig_lines}"
                )
                summary["files_indexed"] += 1
            if not text_parts:
                summary["errors"].append(
                    f"{source}: no README or file listing available"
                )
                continue

            try:
                await asyncio.to_thread(
                    ingest_document,
                    user_id=user_id,
                    text="\n\n".join(text_parts),
                    source=source,
                    session_id=session_id,
                )
                summary["repos_indexed"] += 1
                summary["files_indexed"] += len(files_indexed)
            except Exception as e:
                summary["errors"].append(f"{source}: ingest failed: {e}")

    return summary


async def _fetch_repo_content(
    client: httpx.AsyncClient, owner: str, repo_name: str, default_branch: str
) -> tuple[list, str]:
    """Return (top-level file names, README text) for one repo.

    README is tried first from the raw URL on the default branch, then
    via the contents API. A missing README (404) is fine; it just means
    only the file listing gets indexed.
    """
    files: list = []
    try:
        resp = await client.get(f"/repos/{owner}/{repo_name}/contents")
        if resp.status_code == 200:
            entries = resp.json()
            if isinstance(entries, list):
                files = [e.get("name") for e in entries if e.get("name")]
        elif resp.status_code == 403:
            raise _RateLimited()
    except _RateLimited:
        raise
    except httpx.HTTPError:
        pass  # File listing is best-effort; README may still work.

    readme_text = ""
    raw_url = (
        f"https://raw.githubusercontent.com/{owner}/{repo_name}"
        f"/{default_branch}/README.md"
    )
    try:
        async with httpx.AsyncClient(timeout=30.0) as raw_client:
            raw_resp = await raw_client.get(raw_url)
            if raw_resp.status_code == 200:
                readme_text = raw_resp.text
    except httpx.HTTPError:
        pass

    if not readme_text:
        # Fallback: contents API README endpoint with a raw accept header.
        try:
            resp = await client.get(
                f"/repos/{owner}/{repo_name}/readme",
                headers={"Accept": "application/vnd.github.raw"},
            )
            if resp.status_code == 200:
                readme_text = resp.text
            elif resp.status_code == 403:
                raise _RateLimited()
        except _RateLimited:
            raise
        except httpx.HTTPError:
            pass

    return files, readme_text


class _RateLimited(Exception):
    """Raised when GitHub answers 403 (rate limit) mid-indexing."""


# Re-export for callers that chunk text themselves.
__all__ = ["index_github_context", "chunk_text"]
