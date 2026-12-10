# -*- coding: utf-8 -*-
"""健康咨询（辅助功能）：会话、消息、三段式生活习惯建议与医疗越界安全拦截。"""
import datetime as dt
import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import ai
from ..db import get_db
from ..models import AiTemplate, ChatMsg, ChatSession, FoodRecord, User, UserHealthState
from ..security import current_user

router = APIRouter(prefix="/api/chat", tags=["chat"])


class SessionIn(BaseModel):
    title: str | None = None


class MsgIn(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    tag: str | None = None
    provider: str | None = None


def _session_dict(s: ChatSession) -> dict:
    return {
        "id": s.id,
        "title": s.title,
        "created_at": s.created_at.strftime("%Y-%m-%d %H:%M") if s.created_at else None,
        "updated_at": s.updated_at.strftime("%Y-%m-%d %H:%M") if s.updated_at else None,
    }


@router.get("/sessions")
def list_sessions(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    rows = (
        db.query(ChatSession)
        .filter(ChatSession.user_id == user["id"])
        .order_by(ChatSession.updated_at.desc())
        .limit(50)
        .all()
    )
    return {"code": 0, "message": "ok", "data": [_session_dict(s) for s in rows]}


@router.post("/sessions")
def create_session(body: SessionIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    s = ChatSession(user_id=user["id"], title=body.title or "新的咨询")
    db.add(s)
    db.commit()
    db.refresh(s)
    return {"code": 0, "message": "ok", "data": _session_dict(s)}


@router.get("/sessions/{sid}")
def get_session(sid: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    s = db.get(ChatSession, sid)
    if not s or s.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="会话不存在")
    msgs = db.query(ChatMsg).filter(ChatMsg.session_id == sid).order_by(ChatMsg.created_at.asc()).all()
    return {
        "code": 0,
        "message": "ok",
        "data": {
            "session": _session_dict(s),
            "messages": [
                {
                    "id": m.id,
                    "role": m.role,
                    "content": m.content,
                    "type": m.msg_type,
                    "time": m.created_at.strftime("%H:%M") if m.created_at else "",
                }
                for m in msgs
            ],
        },
    }


@router.delete("/sessions/{sid}")
def delete_session(sid: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    s = db.get(ChatSession, sid)
    if not s or s.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="会话不存在")
    db.query(ChatMsg).filter(ChatMsg.session_id == sid).delete()
    db.delete(s)
    db.commit()
    return {"code": 0, "message": "已删除", "data": {}}


def _week_digest(db: Session, uid: int) -> str:
    today = dt.date.today()
    lines = []
    for i in range(6, -1, -1):
        d = today - dt.timedelta(days=i)
        rows = (
            db.query(FoodRecord)
            .filter(
                FoodRecord.user_id == uid,
                FoodRecord.record_time >= dt.datetime.combine(d, dt.time.min),
                FoodRecord.record_time < dt.datetime.combine(d, dt.time.max) + dt.timedelta(seconds=1),
            )
            .all()
        )
        if rows:
            cal = sum(float(r.total_calories or 0) for r in rows)
            pr = sum(float(r.total_protein or 0) for r in rows)
            names = []
            for r in rows:
                for it in json.loads(r.items_json or "[]")[:4]:
                    names.append(it.get("name", ""))
            lines.append(
                "%s：%d 餐 %.0f 千卡 / 蛋白 %.0fg（%s）"
                % (d.strftime("%m-%d"), len(rows), cal, pr, "、".join([n for n in names if n][:6]))
            )
        else:
            lines.append("%s：无记录" % d.strftime("%m-%d"))

    hs = db.query(UserHealthState).filter(UserHealthState.user_id == uid).first()
    if hs:
        try:
            t_iso = today.isoformat()
            w_ml = json.loads(hs.water_json or "{}").get(t_iso, 0)
            exs = json.loads(hs.exercises_json or "{}").get(t_iso, [])
            burn = sum(int(float(x.get("kcal", 0) or 0)) for x in exs if isinstance(x, dict))
            lines.append(f"今日体征补充：饮水 {w_ml} ml，运动消耗 {burn} kcal")
        except Exception:
            pass
    return "\n".join(lines)


@router.post("/sessions/{sid}/messages")
def send_message(sid: int, body: MsgIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    s = db.get(ChatSession, sid)
    if not s or s.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="会话不存在")

    question = body.content.strip()
    if body.tag:
        question = question + "\n（标签：%s）" % body.tag

    u = db.get(User, user["id"])
    profile = "昵称：%s；身高：%s cm；体重：%s kg；年龄：%s 岁；目标：%s" % (
        u.nickname,
        "%.0f" % float(u.height) if u.height is not None else "未填",
        "%.1f" % float(u.weight) if u.weight is not None else "未填",
        u.age or "未填",
        u.goal or "未填",
    )

    history_rows = (
        db.query(ChatMsg)
        .filter(ChatMsg.session_id == sid)
        .order_by(ChatMsg.created_at.desc())
        .limit(10)
        .all()
    )
    history = "\n".join(
        ("用户：" if m.role == "user" else "助手：") + m.content[:220]
        for m in reversed(history_rows)
    )

    tpl = db.query(AiTemplate).filter(AiTemplate.code == "health_chat").first()
    if not tpl:
        raise HTTPException(status_code=500, detail="咨询模板缺失，请检查 ai_template 表")
    user_prompt = (
        tpl.user_prompt
        .replace("{profile}", profile)
        .replace("{week}", _week_digest(db, user["id"]))
        .replace("{history}", history)
        .replace("{question}", question)
    )

    reply = ai.health_chat(tpl.system_prompt, user_prompt, provider=body.provider)

    db.add(ChatMsg(session_id=sid, role="user", content=question, msg_type="text"))
    db.add(ChatMsg(session_id=sid, role="ai", content=reply, msg_type="text"))
    s.updated_at = dt.datetime.now()
    if s.title in ("新的咨询", "", None):
        s.title = question[:20]
    db.commit()

    return {"code": 0, "message": "ok", "data": {"reply": reply, "session": _session_dict(s)}}
