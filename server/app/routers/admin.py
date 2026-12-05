# -*- coding: utf-8 -*-
"""管理后台接口：概览、用户、反馈、食物库维护、更新记录维护。"""
import datetime as dt

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AppChangelog, Feedback, FoodCatalog, FoodRecord, User
from ..security import admin_user
from .foods import food_dict

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(admin_user)])


@router.get("/stats")
def stats(db: Session = Depends(get_db)):
    today = dt.date.today()
    start = dt.datetime.combine(today, dt.time.min)
    data = {
        "users": db.query(func.count(User.id)).scalar() or 0,
        "records": db.query(func.count(FoodRecord.id)).scalar() or 0,
        "records_today": db.query(func.count(FoodRecord.id)).filter(FoodRecord.record_time >= start).scalar() or 0,
        "foods": db.query(func.count(FoodCatalog.id)).filter(FoodCatalog.enabled == 1).scalar() or 0,
        "feedbacks": db.query(func.count(Feedback.id)).scalar() or 0,
        "feedbacks_open": db.query(func.count(Feedback.id)).filter(Feedback.status == 0).scalar() or 0,
        "changelogs": db.query(func.count(AppChangelog.id)).scalar() or 0,
    }
    return {"code": 0, "message": "ok", "data": data}


@router.get("/users")
def users(q: str = "", limit: int = 50, db: Session = Depends(get_db)):
    query = db.query(User)
    if q:
        like = "%" + q.strip() + "%"
        query = query.filter(or_(User.account.like(like), User.nickname.like(like)))
    rows = query.order_by(User.id.desc()).limit(min(limit, 200)).all()
    return {"code": 0, "message": "ok", "data": [{
        "id": u.id, "account": u.account, "nickname": u.nickname, "role": u.role,
        "height": float(u.height) if u.height is not None else None,
        "weight": float(u.weight) if u.weight is not None else None,
        "goal": u.goal, "status": u.status,
        "created_at": u.created_at.strftime("%Y-%m-%d %H:%M") if u.created_at else "",
    } for u in rows]}


@router.get("/feedbacks")
def feedbacks(status: int = -1, limit: int = 50, db: Session = Depends(get_db)):
    query = db.query(Feedback, User.nickname).outerjoin(User, User.id == Feedback.user_id)
    if status in (0, 1):
        query = query.filter(Feedback.status == status)
    rows = query.order_by(Feedback.id.desc()).limit(min(limit, 200)).all()
    return {"code": 0, "message": "ok", "data": [{
        "id": f.id, "user": nick or "用户%d" % f.user_id, "content": f.content,
        "status": f.status,
        "created_at": f.created_at.strftime("%Y-%m-%d %H:%M") if f.created_at else "",
    } for f, nick in rows]}


class FeedbackIn(BaseModel):
    status: int = 1


@router.put("/feedbacks/{fid}")
def handle_feedback(fid: int, body: FeedbackIn, db: Session = Depends(get_db)):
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
    return {"code": 0, "message": "ok", "data": [{
        "id": r.id, "version": r.version, "title": r.title, "type": r.type,
        "content": r.content, "is_publish": bool(r.is_publish),
        "created_at": r.created_at.strftime("%Y-%m-%d %H:%M") if r.created_at else "",
    } for r in rows]}


@router.post("/changelogs")
def create_changelog(body: ChangelogIn, db: Session = Depends(get_db)):
    r = AppChangelog(version=body.version.strip(), title=body.title.strip(),
                     type=body.type.strip() or "feature", content=body.content,
                     is_publish=1 if body.is_publish else 0, created_at=dt.datetime.now())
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
