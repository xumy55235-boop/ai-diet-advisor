# -*- coding: utf-8 -*-
"""配置读取与热更新：server/.env 优先，支持运行期在线配置与持久化（仅写本地 gitignore 的 .env）。"""
import os
import sys
from pathlib import Path

IS_FROZEN = getattr(sys, "frozen", False)
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
BASE_DIR = BUNDLE_DIR if IS_FROZEN else Path(__file__).resolve().parent.parent  # server/
DATA_DIR = (
    Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "AIDietAdvisor"
    if IS_FROZEN
    else BASE_DIR
)
DATA_DIR.mkdir(parents=True, exist_ok=True)
ENV_FILE = (DATA_DIR / ".env") if (IS_FROZEN and (DATA_DIR / ".env").exists()) else (BASE_DIR / ".env")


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
    if key in _ENV and _ENV[key] != "":
        return _ENV[key]
    return os.environ.get(key) or _ENV.get(key, default)


def get_bool(key: str, default: bool = True) -> bool:
    val = get(key, "1" if default else "0").strip().lower()
    return val not in ("0", "false", "no", "off")


DB_MODE = get("DB_MODE", "sqlite" if IS_FROZEN else "mssql").strip().lower()
DB_SERVER = get("DB_SERVER", r".\SQLEXPRESS")
DB_NAME = get("DB_NAME", "HealthAdvisorDB")
DB_DRIVER = get("DB_DRIVER", "ODBC Driver 18 for SQL Server")
SQLITE_PATH = DATA_DIR / "health_advisor.db"
if DB_MODE == "sqlite":
    DATABASE_URL = "sqlite:///" + SQLITE_PATH.as_posix()
else:
    DATABASE_URL = (
        "mssql+pyodbc://@%s/%s?driver=%s&TrustServerCertificate=yes&Encrypt=yes"
        % (DB_SERVER, DB_NAME, DB_DRIVER.replace(" ", "+"))
    )

JWT_SECRET = get("JWT_SECRET", "dev-secret")
JWT_HOURS = int(get("JWT_HOURS", "24"))

# 通道 1：DeepSeek 文本模型（直连 trust_env=False）
TEXT_BASE_URL = get("TEXT_BASE_URL", "https://api.deepseek.com/v1").rstrip("/")
TEXT_API_KEY = get("TEXT_API_KEY", "")
TEXT_MODEL = get("TEXT_MODEL", "deepseek-chat")

# 通道 2：火山方舟 / 豆包视觉模型（直连 trust_env=False）
ARK_BASE_URL = get("ARK_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3").rstrip("/")
ARK_API_KEY = get("ARK_API_KEY", "")
ARK_VISION_MODEL = get("ARK_VISION_MODEL", "")
VISION_TIMEOUT = int(get("VISION_TIMEOUT", "120"))

# 通道 3：Google Gemini 4 全模态（同时处理文本与图像识别） + Nano Banana 图像生成
GEMINI_BASE_URL = get("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com").rstrip("/")
GEMINI_API_KEY = get("GEMINI_API_KEY", "") or get("GOOGLE_API_KEY", "")
GEMINI_MODEL = get("GEMINI_MODEL", "gemini-4-hydrogen")
GEMINI_IMAGE_MODEL = get("GEMINI_IMAGE_MODEL", "gemini-nano-banana-2.1")
GEMINI_PROXY = get("GEMINI_PROXY", "")
GEMINI_USE_SYSTEM_PROXY = get_bool("GEMINI_USE_SYSTEM_PROXY", True)

# 路由策略与 AI 总开关（默认豆包视觉 + DeepSeek 双引擎直连）
VISION_PROVIDER = get("VISION_PROVIDER", "ark")       # ark (默认) | auto
TEXT_PROVIDER = get("TEXT_PROVIDER", "deepseek")      # deepseek (默认) | auto
AI_MASTER_ENABLED = get_bool("AI_MASTER_ENABLED", True)

UPLOAD_DIR = DATA_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
WEB_DIR = (BUNDLE_DIR / "web") if IS_FROZEN else (BASE_DIR.parent / "web")

DISCLAIMER = "本内容仅为生活参考，不能替代医生面诊，身体不适持续请及时就医。"
DIET_FOOTER = "本内容仅为饮食参考，不能替代医生面诊。"

UPDATABLE_KEYS = {
    "VISION_PROVIDER",
    "TEXT_PROVIDER",
    "AI_MASTER_ENABLED",
    "GEMINI_API_KEY",
    "GEMINI_BASE_URL",
    "GEMINI_MODEL",
    "GEMINI_IMAGE_MODEL",
    "GEMINI_PROXY",
    "GEMINI_USE_SYSTEM_PROXY",
    "TEXT_MODEL",
    "ARK_VISION_MODEL",
}


def reload_runtime():
    """将 _ENV 中的最新配置刷新到模块级属性。"""
    global TEXT_BASE_URL, TEXT_API_KEY, TEXT_MODEL
    global ARK_BASE_URL, ARK_API_KEY, ARK_VISION_MODEL, VISION_TIMEOUT
    global GEMINI_BASE_URL, GEMINI_API_KEY, GEMINI_MODEL, GEMINI_IMAGE_MODEL
    global GEMINI_PROXY, GEMINI_USE_SYSTEM_PROXY
    global VISION_PROVIDER, TEXT_PROVIDER, AI_MASTER_ENABLED

    TEXT_BASE_URL = get("TEXT_BASE_URL", "https://api.deepseek.com/v1").rstrip("/")
    TEXT_API_KEY = get("TEXT_API_KEY", "")
    TEXT_MODEL = get("TEXT_MODEL", "deepseek-chat")

    ARK_BASE_URL = get("ARK_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3").rstrip("/")
    ARK_API_KEY = get("ARK_API_KEY", "")
    ARK_VISION_MODEL = get("ARK_VISION_MODEL", "")
    VISION_TIMEOUT = int(get("VISION_TIMEOUT", "120"))

    GEMINI_BASE_URL = get("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com").rstrip("/")
    GEMINI_API_KEY = get("GEMINI_API_KEY", "") or get("GOOGLE_API_KEY", "")
    GEMINI_MODEL = get("GEMINI_MODEL", "gemini-4-hydrogen")
    GEMINI_IMAGE_MODEL = get("GEMINI_IMAGE_MODEL", "gemini-nano-banana-2.1")
    GEMINI_PROXY = get("GEMINI_PROXY", "")
    GEMINI_USE_SYSTEM_PROXY = get_bool("GEMINI_USE_SYSTEM_PROXY", True)

    VISION_PROVIDER = get("VISION_PROVIDER", "ark")
    TEXT_PROVIDER = get("TEXT_PROVIDER", "deepseek")
    AI_MASTER_ENABLED = get_bool("AI_MASTER_ENABLED", True)


def save_env_updates(updates: dict, persist: bool = True):
    """安全更新运行期配置，并可选写回本地 server/.env（已在 .gitignore 排除）。"""
    clean = {}
    for k, v in updates.items():
        if k not in UPDATABLE_KEYS or v is None:
            continue
        if isinstance(v, bool):
            sval = "1" if v else "0"
        else:
            sval = str(v).strip()
        _ENV[k] = sval
        clean[k] = sval

    if persist and clean:
        lines = ENV_FILE.read_text(encoding="utf-8").splitlines() if ENV_FILE.exists() else []
        seen = set()
        out = []
        for raw in lines:
            stripped = raw.strip()
            if stripped and not stripped.startswith("#") and "=" in stripped:
                key = stripped.split("=", 1)[0].strip()
                if key in clean:
                    out.append(f"{key}={clean[key]}")
                    seen.add(key)
                    continue
            out.append(raw)
        for key, sval in clean.items():
            if key not in seen:
                out.append(f"{key}={sval}")
        ENV_FILE.write_text("\n".join(out) + "\n", encoding="utf-8")

    reload_runtime()
