# -*- coding: utf-8 -*-
"""FastAPI 入口：挂载 API、上传目录、网页客户端。"""
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import ai, config
from .routers import admin, auth, chat, foods, misc, records, reports

app = FastAPI(title="AI 饮食识别与日常健康顾问", version="0.5.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

STATUS_MAP = {400: 1001, 401: 1002, 403: 1003, 404: 1004, 422: 1001, 500: 3001}


@app.exception_handler(HTTPException)
async def http_exc_handler(request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=200,
        content={"code": STATUS_MAP.get(exc.status_code, exc.status_code),
                 "message": str(exc.detail), "data": None},
    )


@app.get("/api/health")
def health():
    return {"code": 0, "message": "ok", "data": {
        "text_ready": ai.text_ready(),
        "vision_ready": ai.vision_ready(),
        "model": config.TEXT_MODEL,
        "vision_model": config.ARK_VISION_MODEL,
    }}


app.include_router(auth.router)
app.include_router(records.router)
app.include_router(reports.router)
app.include_router(chat.router)
app.include_router(misc.router)
app.include_router(foods.router)
app.include_router(admin.router)

app.mount("/uploads", StaticFiles(directory=str(config.UPLOAD_DIR)), name="uploads")

# 网页客户端（放在最后，避免覆盖 /api）
if config.WEB_DIR.exists():
    app.mount("/", StaticFiles(directory=str(config.WEB_DIR), html=True), name="web")
