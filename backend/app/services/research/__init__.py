"""Company research package (F12)."""
from app.services.research.dossier import build_dossier, score_jd_coverage, split_brief_into_sections

__all__ = ["build_dossier", "score_jd_coverage", "split_brief_into_sections"]
