from pydantic_settings import BaseSettings
from typing import Optional

class Settings(BaseSettings):
    PROJECT_NAME: str = "Personal AI Copilot"
    API_V1_STR: str = "/api/v1"
    
    # Security
    SECRET_KEY: str = "supersecretkey-please-change-in-production"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7 # 7 days
    
    # DB
    DATABASE_URL: str = "sqlite:///./copilot.db" # Default local fallback
    
    # Admin Bootstrap (read once on first boot)
    ADMIN_EMAIL: str = "admin@copilot.local"
    ADMIN_PASSWORD: str = "admin123"
    
    # Third party
    DEEPGRAM_API_KEY: Optional[str] = None
    GROQ_API_KEY: Optional[str] = None
    GEMINI_API_KEY_1: Optional[str] = None
    GEMINI_API_KEY_2: Optional[str] = None
    OPENAI_API_KEY: Optional[str] = None
    AGNES_API_KEY: Optional[str] = None
    # Optional GitHub personal access token. Without it, only public repos
    # are indexed and the unauthenticated rate limit (60 req/hour) applies.
    # With it, the rate limit rises and private repos the token can see
    # become indexable.
    GITHUB_TOKEN: Optional[str] = None

    # Phase-2 providers (F8)
    ANTHROPIC_API_KEY: Optional[str] = None
    OLLAMA_BASE_URL: str = "http://localhost:11434"
    OPENAI_COMPAT_BASE_URL: Optional[str] = None
    OPENAI_COMPAT_API_KEY: Optional[str] = None
    OPENAI_COMPAT_MODEL: str = "default"

    # Web search (F31)
    TAVILY_API_KEY: Optional[str] = None

    # Google Calendar / Gmail OAuth (F25, F24). Absent = disabled.
    GOOGLE_CALENDAR_CLIENT_ID: Optional[str] = None
    GOOGLE_CALENDAR_CLIENT_SECRET: Optional[str] = None
    GOOGLE_OAUTH_REDIRECT_URI: Optional[str] = None

    # Local model management (F37): warm up embedding + STT models at startup.
    MODEL_WARMUP_ENABLED: bool = False
    
    class Config:
        import os
        env_file = os.getenv("ENV_FILE", "../.env.development")

settings = Settings()
