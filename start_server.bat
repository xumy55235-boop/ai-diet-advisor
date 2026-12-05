@echo off
chcp 65001 >nul
cd /d "%~dp0server"
echo 正在启动 AI 饮食健康顾问后端 + 网页预览 ...
start "" http://127.0.0.1:8000/
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
pause
