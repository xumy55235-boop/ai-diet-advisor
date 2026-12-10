# -*- coding: utf-8 -*-
"""收藏、反馈、标签、跨端健康数据同步（体重/饮水/运动/轻断食）与本地 AI 引擎切换。"""
import datetime as dt
import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import ai, config
from ..db import get_db
from ..models import Collect, Feedback, Tag, User, UserHealthState
from ..security import current_user

router = APIRouter(prefix="/api", tags=["misc"])


class CollectIn(BaseModel):
    type: str = Field(pattern="^(饮食方案|健康建议|常吃食物)$")
    title: str = Field(min_length=1, max_length=80)
    content: str = Field(min_length=1)
    ref_id: int | None = None


class FeedbackIn(BaseModel):
    content: str = Field(min_length=2, max_length=1000)


def _c(c: Collect) -> dict:
    return {
        "id": c.id,
        "type": c.type,
        "title": c.title,
        "content": c.content,
        "ref_id": c.ref_id,
        "created_at": c.created_at.strftime("%Y-%m-%d %H:%M") if c.created_at else "",
    }


@router.get("/collects")
def list_collects(type: str | None = None, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Collect).filter(Collect.user_id == user["id"])
    if type:
        q = q.filter(Collect.type == type)
    return {
        "code": 0,
        "message": "ok",
        "data": [_c(x) for x in q.order_by(Collect.created_at.desc()).all()],
    }


@router.post("/collects")
def add_collect(body: CollectIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    c = Collect(
        user_id=user["id"],
        type=body.type,
        title=body.title,
        content=body.content,
        ref_id=body.ref_id,
    )
    db.add(c)
    db.commit()
    db.refresh(c)
    return {"code": 0, "message": "已收藏", "data": _c(c)}


@router.delete("/collects/{cid}")
def del_collect(cid: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    c = db.get(Collect, cid)
    if not c or c.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="收藏不存在")
    db.delete(c)
    db.commit()
    return {"code": 0, "message": "已取消收藏", "data": {}}


@router.post("/feedback")
def add_feedback(body: FeedbackIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    f = Feedback(user_id=user["id"], content=body.content, status=0)
    db.add(f)
    db.commit()
    return {"code": 0, "message": "反馈已提交，谢谢", "data": {}}


@router.get("/tags")
def list_tags(type: str | None = None, db: Session = Depends(get_db)):
    q = db.query(Tag).filter(Tag.enabled == 1)
    if type:
        q = q.filter(Tag.type == type)
    rows = q.order_by(Tag.type, Tag.sort).all()
    return {
        "code": 0,
        "message": "ok",
        "data": [{"id": t.id, "name": t.tag_name, "type": t.type, "sort": t.sort} for t in rows],
    }


# ---------------- 跨端健康数据同步（H6：Web / APK / EXE 同账号一致） ----------------
def _health_dict(hs: UserHealthState | None, u: User | None) -> dict:
    def _parse(raw, fallback):
        if not raw:
            return fallback
        try:
            return json.loads(raw)
        except Exception:
            return fallback

    if not hs:
        weights = []
        if u and u.weight is not None:
            weights = [{"date": dt.date.today().isoformat(), "weight": float(u.weight)}]
        return {
            "weights": weights,
            "targetWeight": round(max(45.0, float(u.weight) - 5.0), 1) if (u and u.weight) else None,
            "water": {},
            "exercises": {},
            "checkins": [dt.date.today().isoformat()],
            "fasting": {"plan": "16:8", "start": None},
            "plan": None,
        }
    return {
        "weights": _parse(hs.weights_json, []),
        "targetWeight": float(hs.target_weight) if hs.target_weight is not None else None,
        "water": _parse(hs.water_json, {}),
        "exercises": _parse(hs.exercises_json, {}),
        "checkins": _parse(hs.checkins_json, []),
        "fasting": _parse(hs.fasting_json, {"plan": "16:8", "start": None}),
        "plan": _parse(hs.active_plan_json, None),
    }


@router.get("/health-state")
def get_health_state(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    hs = db.query(UserHealthState).filter(UserHealthState.user_id == user["id"]).first()
    u = db.get(User, user["id"])
    return {"code": 0, "message": "ok", "data": _health_dict(hs, u)}


class HealthStateIn(BaseModel):
    weights: list | None = None
    targetWeight: float | None = None
    water: dict | None = None
    exercises: dict | None = None
    checkins: list | None = None
    fasting: dict | None = None
    plan: dict | None = None


@router.put("/health-state")
def save_health_state(body: HealthStateIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    hs = db.query(UserHealthState).filter(UserHealthState.user_id == user["id"]).first()
    if not hs:
        hs = UserHealthState(user_id=user["id"])
        db.add(hs)
    if body.weights is not None:
        hs.weights_json = json.dumps(body.weights[-120:], ensure_ascii=False)
    if body.targetWeight is not None:
        hs.target_weight = body.targetWeight if 25 <= body.targetWeight <= 250 else None
    if body.water is not None:
        hs.water_json = json.dumps(body.water, ensure_ascii=False)
    if body.exercises is not None:
        hs.exercises_json = json.dumps(body.exercises, ensure_ascii=False)
    if body.checkins is not None:
        hs.checkins_json = json.dumps(body.checkins[-120:], ensure_ascii=False)
    if body.fasting is not None:
        hs.fasting_json = json.dumps(body.fasting, ensure_ascii=False)
    if body.plan is not None:
        hs.active_plan_json = json.dumps(body.plan, ensure_ascii=False)
    hs.updated_at = dt.datetime.now()
    db.commit()
    db.refresh(hs)
    u = db.get(User, user["id"])
    return {"code": 0, "message": "已同步", "data": _health_dict(hs, u)}


# ---------------- 本地开发 / 管理员 AI 引擎工作台接口 ----------------
class AiQuickSwitchIn(BaseModel):
    vision_provider: str | None = None
    text_provider: str | None = None
    gemini_api_key: str | None = None
    gemini_base_url: str | None = None
    gemini_model: str | None = None
    gemini_image_model: str | None = None
    gemini_proxy: str | None = None
    gemini_use_system_proxy: bool | None = None


@router.post("/ai/switch")
def switch_ai_engine(body: AiQuickSwitchIn, user: dict = Depends(current_user)):
    """允许管理员或本地开发模式下快速接入/切换 Gemini 4、Nano Banana、DeepSeek 与豆包视觉。"""
    is_local_dev = config.get("APP_ENV", "dev").lower() == "dev"
    if user.get("role") != "admin" and not is_local_dev:
        raise HTTPException(status_code=403, detail="仅管理员或本地开发模式可切换全局 AI 引擎")

    updates = {}
    if body.vision_provider in ("auto", "ark", "gemini"):
        updates["VISION_PROVIDER"] = body.vision_provider
    if body.text_provider in ("auto", "deepseek", "gemini"):
        updates["TEXT_PROVIDER"] = body.text_provider
    if body.gemini_api_key is not None and body.gemini_api_key.strip() != "":
        updates["GEMINI_API_KEY"] = body.gemini_api_key.strip()
    if body.gemini_base_url is not None and body.gemini_base_url.strip() != "":
        updates["GEMINI_BASE_URL"] = body.gemini_base_url.strip()
    if body.gemini_model is not None and body.gemini_model.strip() != "":
        updates["GEMINI_MODEL"] = body.gemini_model.strip()
    if body.gemini_image_model is not None and body.gemini_image_model.strip() != "":
        updates["GEMINI_IMAGE_MODEL"] = body.gemini_image_model.strip()
    if body.gemini_proxy is not None:
        updates["GEMINI_PROXY"] = body.gemini_proxy.strip()
    if body.gemini_use_system_proxy is not None:
        updates["GEMINI_USE_SYSTEM_PROXY"] = body.gemini_use_system_proxy

    config.save_env_updates(updates, persist=True)
    return {"code": 0, "message": "AI 引擎配置已生效", "data": ai.status_summary()}


class ProbeIn(BaseModel):
    provider: str


@router.post("/ai/probe")
def probe_ai_engine(body: ProbeIn, user: dict = Depends(current_user)):
    res = ai.probe_provider(body.provider)
    return {"code": 0, "message": "连通正常", "data": res}
