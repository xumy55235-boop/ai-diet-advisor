# -*- coding: utf-8 -*-
"""配置读取：server/.env 优先，其次环境变量。"""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent  # server/
ENV_FILE = BASE_DIR / ".env"


def _load_env(path: Path) -> dict:
    data = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            data[k.strip()] = v.strip()
    return data


_ENV = _load_env(ENV_FILE)


def get(key: str, default: str = "") -> str:
    return os.environ.get(key) or _ENV.get(key, default)


DB_SERVER = get("DB_SERVER", r".\SQLEXPRESS")
DB_NAME = get("DB_NAME", "HealthAdvisorDB")
DB_DRIVER = get("DB_DRIVER", "ODBC Driver 18 for SQL Server")
DATABASE_URL = (
    "mssql+pyodbc://@%s/%s?driver=%s&TrustServerCertificate=yes&Encrypt=yes"
    % (DB_SERVER, DB_NAME, DB_DRIVER.replace(" ", "+"))
)

JWT_SECRET = get("JWT_SECRET", "dev-secret")
JWT_HOURS = int(get("JWT_HOURS", "24"))

TEXT_BASE_URL = get("TEXT_BASE_URL", "https://api.deepseek.com/v1").rstrip("/")
TEXT_API_KEY = get("TEXT_API_KEY", "")
TEXT_MODEL = get("TEXT_MODEL", "deepseek-chat")

ARK_BASE_URL = get("ARK_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3").rstrip("/")
ARK_API_KEY = get("ARK_API_KEY", "")
ARK_VISION_MODEL = get("ARK_VISION_MODEL", "")
VISION_TIMEOUT = int(get("VISION_TIMEOUT", "120"))

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
WEB_DIR = BASE_DIR.parent / "web"

DISCLAIMER = "本内容仅为生活参考，不能替代医生面诊，身体不适持续请及时就医。"
DIET_FOOTER = "本内容仅为饮食参考，不能替代医生面诊。"
