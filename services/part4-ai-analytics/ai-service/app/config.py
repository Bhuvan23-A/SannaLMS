import os
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    APP_NAME: str = "Enterprise LMS - Advanced Analytics, Proctoring & Gamification Unit"
    DEBUG: bool = True
    
    # MongoDB Settings
    MONGODB_URL: str = os.getenv("MONGODB_URL", "mongodb://localhost:27017")
    DATABASE_NAME: str = os.getenv("DATABASE_NAME", "lms_production_db")
    
    # Redis Settings
    REDIS_HOST: str = os.getenv("REDIS_HOST", "localhost")
    REDIS_PORT: int = int(os.getenv("REDIS_PORT", 6379))
    REDIS_DB: int = 0
    
    # Gemini API Settings
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
    # gemini-2.5-flash was retired for new users in 2026; gemini-flash-latest
    # resolves to the current recommended flash model for the account.
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-flash-latest")
    
    # Security / Keys
    SECRET_KEY: str = os.getenv("SECRET_KEY", "super-secret-lms-key-2026")
    RSA_KEY_PATH: str = os.path.join(os.path.dirname(__file__), "rsa_keys")
    
    # Base Verification URL for Certificates
    CERTIFICATE_VERIFY_BASE_URL: str = os.getenv("CERT_VERIFY_URL", "http://localhost:8000/api/placements/verify-certificate")

    # MinIO Object Storage (Proctoring Screenshots)
    MINIO_ENDPOINT: str = os.getenv("MINIO_ENDPOINT", "minio")
    MINIO_PORT: int = int(os.getenv("MINIO_PORT", 9000))
    MINIO_ACCESS_KEY: str = os.getenv("MINIO_ACCESS_KEY", "admin")
    MINIO_SECRET_KEY: str = os.getenv("MINIO_SECRET_KEY", "minioadmin")
    MINIO_BUCKET: str = os.getenv("MINIO_BUCKET", "proctoring-snapshots")
    MINIO_SECURE: bool = os.getenv("MINIO_SECURE", "false").lower() == "true"

    class Config:
        env_file = ".env"
        extra = "ignore"

settings = Settings()
