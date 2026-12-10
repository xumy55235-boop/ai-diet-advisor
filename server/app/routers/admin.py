# -*- coding: utf-8 -*-
"""管理后台完整六大模块 + 更新记录接口（严格对齐《项目开发蓝图》第 8 章）：
1. 数据看板（7日趋势、餐次分布、活跃概览）
2. 用户管理（搜索、启用/禁用、密码重置）
3. 内容审核（饮食识别记录审核删除、健康咨询会话审核删除）
4. 标签与食物库管理（tag 字典 CRUD + 65种食物热量库 CRUD）
5. AI 模板与多模型引擎中心（ai_template 提示词 CRUD + Gemini/DeepSeek/豆包切换与连通性自检 + H1 主体依赖开关）
6. 反馈处理 + 更新记录双写管理
"""
import datetime as dt
import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from .. import ai, config
from ..db import get_db
from ..models import (
    AiMealPlan,
    AiTemplate,
    AppChangelog,
    ChatMsg,
    ChatSession,
    Feedback,
    FoodCatalog,
    FoodRecord,
    Tag,
    User,
)
from ..security import admin_user, hash_password
from .foods import food_dict

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(admin_user)])


# ---------------- 1. 数据看板 ----------------
@router.get("/stats")
def stats(db: Session = Depends(get_db)):
    today = dt.date.today()
    start = dt.datetime.combine(today, dt.time.min)

    trend = []
    for i in range(6, -1, -1):
        d = today - dt.timedelta(days=i)
        d0 = dt.datetime.combine(d, dt.time.min)
        d1 = dt.datetime.combine(d, dt.time.max) + dt.timedelta(seconds=1)
        rec_c = db.query(func.count(FoodRecord.id)).filter(
            FoodRecord.record_time >= d0, FoodRecord.record_time < d1
        ).scalar() or 0
        msg_c = db.query(func.count(ChatMsg.id)).filter(
            ChatMsg.role == "user", ChatMsg.created_at >= d0, ChatMsg.created_at < d1
        ).scalar() or 0
        trend.append({"date": d.strftime("%m-%d"), "records": rec_c, "chats": msg_c})

    meal_rows = db.query(FoodRecord.meal_type, func.count(FoodRecord.id)).group_by(FoodRecord.meal_type).all()
    meal_dist = {(m or "加餐"): int(c) for m, c in meal_rows}

    data = {
        "users": db.query(func.count(User.id)).scalar() or 0,
        "records": db.query(func.count(FoodRecord.id)).scalar() or 0,
        "records_today": db.query(func.count(FoodRecord.id)).filter(FoodRecord.record_time >= start).scalar() or 0,
        "chats": db.query(func.count(ChatSession.id)).scalar() or 0,
        "chat_msgs": db.query(func.count(ChatMsg.id)).scalar() or 0,
        "plans": db.query(func.count(AiMealPlan.id)).scalar() or 0,
        "foods": db.query(func.count(FoodCatalog.id)).filter(FoodCatalog.enabled == 1).scalar() or 0,
        "tags": db.query(func.count(Tag.id)).filter(Tag.enabled == 1).scalar() or 0,
        "templates": db.query(func.count(AiTemplate.id)).scalar() or 0,
        "feedbacks": db.query(func.count(Feedback.id)).scalar() or 0,
        "feedbacks_open": db.query(func.count(Feedback.id)).filter(Feedback.status == 0).scalar() or 0,
        "changelogs": db.query(func.count(AppChangelog.id)).scalar() or 0,
        "trend": trend,
        "meal_dist": meal_dist,
        "ai_status": ai.status_summary(),
    }
    return {"code": 0, "message": "ok", "data": data}


# ---------------- 2. 用户管理 ----------------
@router.get("/users")
def users(q: str = "", limit: int = 50, db: Session = Depends(get_db)):
    query = db.query(User)
    if q:
        like = "%" + q.strip() + "%"
        query = query.filter(or_(User.account.like(like), User.nickname.like(like)))
    rows = query.order_by(User.id.desc()).limit(min(limit, 200)).all()
    return {
        "code": 0,
        "message": "ok",
        "data": [
            {
                "id": u.id,
                "account": u.account,
                "nickname": u.nickname,
                "role": u.role,
                "height": float(u.height) if u.height is not None else None,
                "weight": float(u.weight) if u.weight is not None else None,
                "age": u.age,
                "goal": u.goal,
                "status": u.status,
                "created_at": u.created_at.strftime("%Y-%m-%d %H:%M") if u.created_at else "",
            }
            for u in rows
        ],
    }


class UserStatusIn(BaseModel):
    status: int = Field(ge=0, le=1)


@router.patch("/users/{uid}/status")
def set_user_status(uid: int, body: UserStatusIn, admin: dict = Depends(admin_user), db: Session = Depends(get_db)):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    if u.id == admin["id"] and body.status == 0:
        raise HTTPException(status_code=400, detail="不能禁用当前登录的管理员账号")
    u.status = body.status
    db.commit()
    return {"code": 0, "message": "已启用" if u.status == 1 else "已禁用", "data": {"status": u.status}}


class ResetPwdIn(BaseModel):
    new_password: str = Field(default="123456", min_length=6, max_length=32)


@router.post("/users/{uid}/reset-password")
def reset_user_pwd(uid: int, body: ResetPwdIn, db: Session = Depends(get_db)):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    u.password_hash = hash_password(body.new_password)
    db.commit()
    return {"code": 0, "message": "密码已重置", "data": {}}


# ---------------- 3. 内容审核（识别记录 + 咨询会话） ----------------
@router.get("/records")
def admin_records(q: str = "", limit: int = 80, db: Session = Depends(get_db)):
    query = db.query(FoodRecord, User.nickname, User.account).outerjoin(User, User.id == FoodRecord.user_id)
    if q:
        like = "%" + q.strip() + "%"
        query = query.filter(
            or_(FoodRecord.items_json.like(like), User.nickname.like(like), User.account.like(like))
        )
    rows = query.order_by(FoodRecord.record_time.desc()).limit(min(limit, 200)).all()
    out = []
    for r, nick, acc in rows:
        items = []
        try:
            items = json.loads(r.items_json or "[]")
        except Exception:
            pass
        model_used = ""
        if r.ai_raw:
            try:
                model_used = json.loads(r.ai_raw).get("_model") or ""
            except Exception:
                pass
        out.append({
            "id": r.id,
            "user": f"{nick or acc or r.user_id}",
            "account": acc or "",
            "meal_type": r.meal_type or "加餐",
            "image_path": r.image_path,
            "illustration_path": getattr(r, "illustration_path", None),
            "items": items,
            "calories": float(r.total_calories or 0),
            "protein": float(r.total_protein or 0),
            "model": model_used or ("手动/食物库" if not r.image_path and not r.ai_raw else "AI识别"),
            "record_time": r.record_time.strftime("%Y-%m-%d %H:%M") if r.record_time else "",
        })
    return {"code": 0, "message": "ok", "data": out}


@router.delete("/records/{rid}")
def admin_delete_record(rid: int, db: Session = Depends(get_db)):
    r = db.get(FoodRecord, rid)
    if not r:
        raise HTTPException(status_code=404, detail="记录不存在")
    db.delete(r)
    db.commit()
    return {"code": 0, "message": "记录已删除", "data": {}}


@router.get("/chats")
def admin_chats(q: str = "", limit: int = 60, db: Session = Depends(get_db)):
    query = db.query(ChatSession, User.nickname, User.account).outerjoin(User, User.id == ChatSession.user_id)
    if q:
        like = "%" + q.strip() + "%"
        query = query.filter(or_(ChatSession.title.like(like), User.nickname.like(like), User.account.like(like)))
    rows = query.order_by(ChatSession.updated_at.desc()).limit(min(limit, 200)).all()
    out = []
    for s, nick, acc in rows:
        cnt = db.query(func.count(ChatMsg.id)).filter(ChatMsg.session_id == s.id).scalar() or 0
        out.append({
            "id": s.id,
            "user": nick or acc or f"用户{s.user_id}",
            "title": s.title,
            "msg_count": cnt,
            "updated_at": s.updated_at.strftime("%Y-%m-%d %H:%M") if s.updated_at else "",
        })
    return {"code": 0, "message": "ok", "data": out}


@router.get("/chats/{sid}")
def admin_chat_detail(sid: int, db: Session = Depends(get_db)):
    s = db.get(ChatSession, sid)
    if not s:
        raise HTTPException(status_code=404, detail="会话不存在")
    msgs = db.query(ChatMsg).filter(ChatMsg.session_id == sid).order_by(ChatMsg.created_at.asc()).all()
    return {
        "code": 0,
        "message": "ok",
        "data": {
            "id": s.id,
            "title": s.title,
            "messages": [
                {
                    "id": m.id,
                    "role": m.role,
                    "content": m.content,
                    "created_at": m.created_at.strftime("%Y-%m-%d %H:%M") if m.created_at else "",
                }
                for m in msgs
            ],
        },
    }


@router.delete("/chats/{sid}")
def admin_delete_chat(sid: int, db: Session = Depends(get_db)):
    s = db.get(ChatSession, sid)
    if not s:
        raise HTTPException(status_code=404, detail="会话不存在")
    db.query(ChatMsg).filter(ChatMsg.session_id == sid).delete()
    db.delete(s)
    db.commit()
    return {"code": 0, "message": "咨询会话已删除", "data": {}}


# ---------------- 4. 标签字典管理 ----------------
class TagIn(BaseModel):
    tag_name: str = Field(min_length=1, max_length=40)
    type: str = Field(pattern="^(健康标签|食物分类)$")
    sort: int = 0
    enabled: bool = True


@router.get("/tags")
def admin_tags(db: Session = Depends(get_db)):
    rows = db.query(Tag).order_by(Tag.type.asc(), Tag.sort.asc(), Tag.id.asc()).all()
    return {
        "code": 0,
        "message": "ok",
        "data": [
            {"id": t.id, "tag_name": t.tag_name, "type": t.type, "sort": t.sort, "enabled": bool(t.enabled)}
            for t in rows
        ],
    }


@router.post("/tags")
def create_tag(body: TagIn, db: Session = Depends(get_db)):
    t = Tag(tag_name=body.tag_name.strip(), type=body.type, sort=body.sort, enabled=1 if body.enabled else 0)
    db.add(t)
    db.commit()
    db.refresh(t)
    return {"code": 0, "message": "标签已新增", "data": {"id": t.id}}


@router.put("/tags/{tid}")
def update_tag(tid: int, body: TagIn, db: Session = Depends(get_db)):
    t = db.get(Tag, tid)
    if not t:
        raise HTTPException(status_code=404, detail="标签不存在")
    t.tag_name = body.tag_name.strip()
    t.type = body.type
    t.sort = body.sort
    t.enabled = 1 if body.enabled else 0
    db.commit()
    return {"code": 0, "message": "标签已保存", "data": {}}


@router.delete("/tags/{tid}")
def delete_tag(tid: int, db: Session = Depends(get_db)):
    t = db.get(Tag, tid)
    if not t:
        raise HTTPException(status_code=404, detail="标签不存在")
    db.delete(t)
    db.commit()
    return {"code": 0, "message": "标签已删除", "data": {}}


# ---------------- 5. AI 提示词模板 & 多模型引擎中心 ----------------
class TemplateIn(BaseModel):
    code: str = Field(min_length=2, max_length=50)
    name: str = Field(min_length=1, max_length=100)
    system_prompt: str = Field(min_length=5)
    user_prompt: str = Field(min_length=2)


@router.get("/templates")
def admin_templates(db: Session = Depends(get_db)):
    rows = db.query(AiTemplate).order_by(AiTemplate.id.asc()).all()
    return {
        "code": 0,
        "message": "ok",
        "data": [
            {
                "id": t.id,
                "code": t.code,
                "name": t.name,
                "system_prompt": t.system_prompt,
                "user_prompt": t.user_prompt,
                "updated_at": t.updated_at.strftime("%Y-%m-%d %H:%M") if t.updated_at else "",
            }
            for t in rows
        ],
    }


@router.post("/templates")
def create_template(body: TemplateIn, db: Session = Depends(get_db)):
    if db.query(AiTemplate).filter(AiTemplate.code == body.code.strip()).first():
        raise HTTPException(status_code=400, detail="模板编码已存在")
    t = AiTemplate(
        code=body.code.strip(),
        name=body.name.strip(),
        system_prompt=body.system_prompt,
        user_prompt=body.user_prompt,
        updated_at=dt.datetime.now(),
    )
    db.add(t)
    db.commit()
    db.refresh(t)
    return {"code": 0, "message": "模板已新增", "data": {"id": t.id}}


@router.put("/templates/{tid}")
def update_template(tid: int, body: TemplateIn, db: Session = Depends(get_db)):
    t = db.get(AiTemplate, tid)
    if not t:
        raise HTTPException(status_code=404, detail="模板不存在")
    t.name = body.name.strip()
    t.system_prompt = body.system_prompt
    t.user_prompt = body.user_prompt
    t.updated_at = dt.datetime.now()
    db.commit()
    return {"code": 0, "message": "AI 模板已更新", "data": {}}


def _mask(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 8:
        return "****"
    return secret[:4] + "••••" + secret[-4:]


@router.get("/ai-config")
def get_ai_config():
    summary = ai.status_summary()
    summary["masked_keys"] = {
        "ark": _mask(config.ARK_API_KEY),
        "deepseek": _mask(config.TEXT_API_KEY),
        "gemini": _mask(config.GEMINI_API_KEY),
    }
    return {"code": 0, "message": "ok", "data": summary}


class AdminAiConfigIn(BaseModel):
    ai_master_enabled: bool | None = None
    vision_provider: str | None = None
    text_provider: str | None = None
    gemini_api_key: str | None = None
    gemini_base_url: str | None = None
    gemini_model: str | None = None
    gemini_image_model: str | None = None
    gemini_proxy: str | None = None
    gemini_use_system_proxy: bool | None = None
    text_model: str | None = None
    ark_vision_model: str | None = None


@router.put("/ai-config")
def save_ai_config(body: AdminAiConfigIn):
    updates = {}
    if body.ai_master_enabled is not None:
        updates["AI_MASTER_ENABLED"] = body.ai_master_enabled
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
    if body.text_model is not None and body.text_model.strip() != "":
        updates["TEXT_MODEL"] = body.text_model.strip()
    if body.ark_vision_model is not None and body.ark_vision_model.strip() != "":
        updates["ARK_VISION_MODEL"] = body.ark_vision_model.strip()

    config.save_env_updates(updates, persist=True)
    return {"code": 0, "message": "AI 引擎配置已保存", "data": ai.status_summary()}


class AdminProbeIn(BaseModel):
    provider: str


@router.post("/ai-probe")
def admin_probe(body: AdminProbeIn):
    return {"code": 0, "message": "连通正常", "data": ai.probe_provider(body.provider)}


# ---------------- 6. 反馈 & 食物库 & 更新记录 ----------------
@router.get("/feedbacks")
def feedbacks(status: int = -1, limit: int = 50, db: Session = Depends(get_db)):
    query = db.query(Feedback, User.nickname).outerjoin(User, User.id == Feedback.user_id)
    if status in (0, 1):
        query = query.filter(Feedback.status == status)
    rows = query.order_by(Feedback.id.desc()).limit(min(limit, 200)).all()
    return {
        "code": 0,
        "message": "ok",
        "data": [
            {
                "id": f.id,
                "user": nick or "用户%d" % f.user_id,
                "content": f.content,
                "status": f.status,
                "created_at": f.created_at.strftime("%Y-%m-%d %H:%M") if f.created_at else "",
            }
            for f, nick in rows
        ],
    }


class FeedbackStatusIn(BaseModel):
    status: int = 1


@router.put("/feedbacks/{fid}")
def handle_feedback(fid: int, body: FeedbackStatusIn, db: Session = Depends(get_db)):
    f = db.get(Feedback, fid)
    if not f:
        raise HTTPException(status_code=404, detail="反馈不存在")
    f.status = 1 if body.status else 0
    f.handled_at = dt.datetime.now() if f.status else None
    db.commit()
    return {"code": 0, "message": "已更新", "data": {}}


class FoodIn(BaseModel):
    name: str
    alias: str = ""
    category: str = "主食"
    emoji: str = "🍽️"
    unit: str = "100克"
    unit_weight: float = 100
    kcal: float = 0
    carbs: float = 0
    protein: float = 0
    fat: float = 0
    fiber: float | None = None
    sodium: float | None = None
    gi: int | None = None
    is_hot: bool = False
    note: str = ""
    enabled: bool = True


def _apply(f: FoodCatalog, body: FoodIn):
    f.name = body.name.strip()
    f.alias = body.alias.strip()
    f.category = body.category.strip() or "主食"
    f.emoji = body.emoji.strip() or "🍽️"
    f.unit = body.unit.strip() or "100克"
    f.unit_weight = body.unit_weight or 100
    f.kcal = body.kcal
    f.carbs = body.carbs
    f.protein = body.protein
    f.fat = body.fat
    f.fiber = body.fiber
    f.sodium = body.sodium
    f.gi = body.gi
    f.is_hot = 1 if body.is_hot else 0
    f.note = body.note.strip()
    f.enabled = 1 if body.enabled else 0


@router.get("/foods")
def admin_foods(q: str = "", limit: int = 100, db: Session = Depends(get_db)):
    query = db.query(FoodCatalog)
    if q:
        like = "%" + q.strip() + "%"
        query = query.filter(or_(FoodCatalog.name.like(like), FoodCatalog.alias.like(like)))
    rows = query.order_by(FoodCatalog.id.asc()).limit(min(limit, 300)).all()
    return {"code": 0, "message": "ok", "data": [{**food_dict(f), "enabled": bool(f.enabled)} for f in rows]}


@router.post("/foods")
def create_food(body: FoodIn, db: Session = Depends(get_db)):
    f = FoodCatalog()
    _apply(f, body)
    db.add(f)
    db.commit()
    db.refresh(f)
    return {"code": 0, "message": "已新增", "data": food_dict(f)}


@router.put("/foods/{fid}")
def update_food(fid: int, body: FoodIn, db: Session = Depends(get_db)):
    f = db.get(FoodCatalog, fid)
    if not f:
        raise HTTPException(status_code=404, detail="食物不存在")
    _apply(f, body)
    db.commit()
    return {"code": 0, "message": "已保存", "data": food_dict(f)}


@router.delete("/foods/{fid}")
def delete_food(fid: int, db: Session = Depends(get_db)):
    f = db.get(FoodCatalog, fid)
    if not f:
        raise HTTPException(status_code=404, detail="食物不存在")
    f.enabled = 0
    db.commit()
    return {"code": 0, "message": "已停用", "data": {}}


class ChangelogIn(BaseModel):
    version: str
    title: str
    type: str = "feature"
    content: str = ""
    is_publish: bool = True


@router.get("/changelogs")
def admin_changelogs(limit: int = 100, db: Session = Depends(get_db)):
    rows = db.query(AppChangelog).order_by(AppChangelog.created_at.desc()).limit(min(limit, 200)).all()
    return {
        "code": 0,
        "message": "ok",
        "data": [
            {
                "id": r.id,
                "version": r.version,
                "title": r.title,
                "type": r.type,
                "content": r.content,
                "is_publish": bool(r.is_publish),
                "created_at": r.created_at.strftime("%Y-%m-%d %H:%M") if r.created_at else "",
            }
            for r in rows
        ],
    }


@router.post("/changelogs")
def create_changelog(body: ChangelogIn, db: Session = Depends(get_db)):
    r = AppChangelog(
        version=body.version.strip(),
        title=body.title.strip(),
        type=body.type.strip() or "feature",
        content=body.content,
        is_publish=1 if body.is_publish else 0,
        created_at=dt.datetime.now(),
    )
    db.add(r)
    db.commit()
    db.refresh(r)
    return {"code": 0, "message": "已新增", "data": {"id": r.id}}


@router.put("/changelogs/{cid}")
def update_changelog(cid: int, body: ChangelogIn, db: Session = Depends(get_db)):
    r = db.get(AppChangelog, cid)
    if not r:
        raise HTTPException(status_code=404, detail="记录不存在")
    r.version = body.version.strip()
    r.title = body.title.strip()
    r.type = body.type.strip() or "feature"
    r.content = body.content
    r.is_publish = 1 if body.is_publish else 0
    db.commit()
    return {"code": 0, "message": "已保存", "data": {}}


@router.delete("/changelogs/{cid}")
def delete_changelog(cid: int, db: Session = Depends(get_db)):
    r = db.get(AppChangelog, cid)
    if not r:
        raise HTTPException(status_code=404, detail="记录不存在")
    db.delete(r)
    db.commit()
    return {"code": 0, "message": "已删除", "data": {}}
