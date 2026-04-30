from pydantic_settings import BaseSettings
from typing import Optional
from zoneinfo import ZoneInfo

class Settings(BaseSettings):
    TELEGRAM_TOKEN: str
    ALLOWED_GROUP_ID: int
    DATABASE_URL: str
    CONNECTION_MODE: str = "polling"  # "polling" or "webhook"
    THREAD_ID: Optional[int] = None
    TIMEZONE: str = "Europe/Minsk"
    
    # Webhook specific
    WEBHOOK_URL: Optional[str] = None
    WEBHOOK_PATH: str = "telegram/webhook"
    WEBHOOK_SECRET: Optional[str] = None
    PORT: int = 8443
    
    LOG_LEVEL: str = "INFO"

    class Config:
        env_file = ".env"
    
    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.TIMEZONE)

settings = Settings()
