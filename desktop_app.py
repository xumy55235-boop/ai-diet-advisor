# -*- coding: utf-8 -*-
"""AI 饮食识别与日常健康顾问 · Windows 独立桌面应用程序（PyWebview + 本地 FastAPI + 本地 SQLite）"""
import os
import socket
import sys
import threading
import time
from pathlib import Path

# 桌面端打包运行默认启用零配置本地 SQLite 数据库（持久化于 %LOCALAPPDATA%\AIDietAdvisor）
os.environ.setdefault("DB_MODE", "sqlite")

# 确保能导入 server/app
if getattr(sys, "frozen", False):
    BUNDLE_DIR = Path(sys._MEIPASS)
    sys.path.insert(0, str(BUNDLE_DIR))
else:
    ROOT = Path(__file__).resolve().parent
    sys.path.insert(0, str(ROOT / "server"))

import uvicorn
import webview
from app.main import app


def _pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_ready(port: int, timeout: float = 15.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return True
        except OSError:
            time.sleep(0.15)
    return False


def main():
    port = _pick_free_port()
    srv_thread = threading.Thread(
        target=lambda: uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning"),
        daemon=True,
    )
    srv_thread.start()
    _wait_ready(port)

    url = f"http://127.0.0.1:{port}/"
    # 桌面端固定宽屏窗口（>=768px 自动启用桌面端左侧栏 + 双栏 Bento UI，与手机端 UI 差异化）
    webview.create_window(
        title="AI 饮食识别与日常健康顾问 · 桌面版",
        url=url,
        width=1280,
        height=840,
        min_size=(1024, 680),
        resizable=True,
    )
    webview.start(gui="edgechromium", private_mode=False)


if __name__ == "__main__":
    main()
