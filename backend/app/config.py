import os
from functools import lru_cache

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    database_url: str
    jwt_secret: str = Field(min_length=32)
    jwt_ttl_minutes: int = Field(120, gt=0)
    confirmation_ttl_seconds: int = Field(300, gt=0)
    high_value_threshold: int = Field(2000, gt=0)
    enforce_open_hours: bool = False
    demo_tracking: bool = True
    enable_eval_token: bool = True  # set false post-evaluation to disable anonymous user creation
    mcp_allowed_hosts: str = ""  # comma separated; empty disables the Host check
    mcp_url: str = ""  # where Genie reaches /mcp; defaults to this process
    llm_provider: str = "gemini"
    llm_model: str = "gemini-3.1-flash-lite"
    gemini_api_key: SecretStr = SecretStr("")
    llm_timeout_seconds: float = Field(30, gt=0)
    agent_timeout_seconds: float = Field(90, gt=0)
    agent_max_tool_calls: int = Field(8, gt=0)

    @property
    def agent_mcp_url(self) -> str:
        return self.mcp_url or f"http://127.0.0.1:{os.getenv('PORT', '8000')}/mcp"

    @field_validator("database_url")
    @classmethod
    def use_psycopg3(cls, url: str) -> str:
        # Hosted providers hand out postgres:// or postgresql:// URLs.
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
