# -*- coding: utf-8 -*-
"""收藏、反馈、标签。"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Collect, Feedback, Tag
from ..security import current_user

router = APIRouter(prefix="/api", tags=["misc"])


class CollectIn(BaseModel):
    type: str = Field(pattern="^(饮食方案|健康建议)$")
    title: str = Field(min_length=1, max_length=50)
    content: str = Field(min_length=1)
    ref_id: int | None = None


class FeedbackIn(BaseModel):
    content: str = Field(min_length=2, max_length=1000)


def _c(c: Collect) -> dict:
    return {"id": c.id, "type": c.type, "title": c.title, "content": c.content,
            "ref_id": c.ref_id,
            "created_at": c.created_at.strftime("%Y-%m-%d %H:%M") if c.created_at else ""}


@router.get("/collects")
def list_collects(type: str | None = None, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Collect).filter(Collect.user_id == user["id"])
    if type:
        q = q.filter(Collect.type == type)
    return {"code": 0, "message": "ok",
            "data": [_c(x) for x in q.order_by(Collect.created_at.desc()).all()]}


@router.post("/collects")
def add_collect(body: CollectIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    c = Collect(user_id=user["id"], type=body.type, title=body.title,
                content=body.content, ref_id=body.ref_id)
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
    return {"code": 0, "message": "ok",
            "data": [{"id": t.id, "name": t.tag_name, "type": t.type} for t in rows]}
