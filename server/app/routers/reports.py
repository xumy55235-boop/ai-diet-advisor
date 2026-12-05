# -*- coding: utf-8 -*-
"""日报、周报与 AI 周总结。"""
import datetime as dt

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import ai
from ..db import get_db
from ..models import AiTemplate, FoodComment, FoodRecord, User
from ..security import current_user
from .records import _profile_text, _sum_total

router = APIRouter(prefix="/api/reports", tags=["reports"])

GOAL_KCAL = {"减脂": 1700, "维持": 2000, "增肌": 2300}


def _day_rows(db: Session, uid: int, day: dt.date):
    return db.query(FoodRecord).filter(
        FoodRecord.user_id == uid,
        FoodRecord.record_time >= dt.datetime.combine(day, dt.time.min),
        FoodRecord.record_time < dt.datetime.combine(day, dt.time.max) + dt.timedelta(seconds=1),
    ).order_by(FoodRecord.record_time.asc()).all()


@router.get("/daily")
def daily(date: str | None = None, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    day = dt.date.fromisoformat(date) if date else dt.date.today()
    rows = _day_rows(db, user["id"], day)
    ids = [r.id for r in rows]
    comments = {}
    if ids:
        for c in db.query(FoodComment).filter(FoodComment.record_id.in_(ids)).all():
            comments[c.record_id] = {
                "comment": c.comment, "suggestion": c.suggestion,
                "model": c.model,
                "created_at": c.created_at.strftime("%Y-%m-%d %H:%M") if c.created_at else None,
            }
    meals = {"早": [], "午": [], "晚": [], "加餐": []}
    for r in rows:
        meals.setdefault(r.meal_type or "加餐", []).append({
            "id": r.id, "time": r.record_time.strftime("%H:%M"),
            "calories": float(r.total_calories or 0),
            "image_path": r.image_path,
            "items": __import__("json").loads(r.items_json or "[]"),
            "comment": comments.get(r.id),
        })
    total = {"calories": 0.0, "carbs": 0.0, "protein": 0.0, "fat": 0.0}
    for r in rows:
        total["calories"] += float(r.total_calories or 0)
        total["carbs"] += float(r.total_carbs or 0)
        total["protein"] += float(r.total_protein or 0)
        total["fat"] += float(r.total_fat or 0)
    total = {k: round(v, 1) for k, v in total.items()}
    kcal = total["calories"]
    share = {k: (round(total[k] * (4 if k != "fat" else 9) / kcal * 100, 1) if kcal > 0 else 0)
             for k in ("carbs", "protein", "fat")}
    u = db.get(User, user["id"])
    target = GOAL_KCAL.get(u.goal or "维持", 2000)
    return {"code": 0, "message": "ok", "data": {
        "date": day.isoformat(), "meals": meals, "total": total,
        "macro_share": share, "target_kcal": target,
        "remain_kcal": round(target - kcal, 1), "count": len(rows)}}


@router.get("/weekly")
def weekly(end: str | None = None, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    last = dt.date.fromisoformat(end) if end else dt.date.today()
    days = []
    for i in range(6, -1, -1):
        d = last - dt.timedelta(days=i)
        rows = _day_rows(db, user["id"], d)
        days.append({
            "date": d.isoformat(),
            "calories": round(sum(float(r.total_calories or 0) for r in rows), 1),
            "protein": round(sum(float(r.total_protein or 0) for r in rows), 1),
            "count": len(rows),
        })
    active = [d for d in days if d["count"] > 0]
    avg = round(sum(d["calories"] for d in days) / 7, 1)
    return {"code": 0, "message": "ok", "data": {
        "days": days, "avg_calories": avg,
        "recorded_days": len(active),
        "max_day": max(days, key=lambda x: x["calories"])["date"],
    }}


@router.get("/weekly/summary")
def weekly_summary(end: str | None = None, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    last = dt.date.fromisoformat(end) if end else dt.date.today()
    lines = []
    for i in range(6, -1, -1):
        d = last - dt.timedelta(days=i)
        rows = _day_rows(db, user["id"], d)
        if not rows:
            lines.append("%s：无记录" % d.isoformat())
            continue
        lines.append("%s：%s" % (d.isoformat(), _sum_total(rows)))

    u = db.get(User, user["id"])
    tpl = db.query(AiTemplate).filter(AiTemplate.code == "diet_comment").first()
    system = (tpl.system_prompt if tpl else
              "你是饮食营养点评助手，只从营养结构与饮食习惯角度分析，不做疾病诊断，不给药物与剂量。")
    system += "\n本次任务：基于近 7 天记录写一段周总结，包含 ①整体规律 ②最需要改的一点 ③下周三条可执行建议，300 字内。"
    user_prompt = "用户档案：%s\n近 7 天记录：\n%s\n" % (_profile_text(u), "\n".join(lines))
    try:
        text = ai._text_chat(system, user_prompt, temperature=0.6, max_tokens=800)
    except ai.AIError as e:
        raise HTTPException(status_code=200, detail=e.message)
    if "本内容仅为饮食参考" not in text:
        text += "\n本内容仅为饮食参考，不能替代医生面诊。"
    return {"code": 0, "message": "ok", "data": {"summary": text, "days": lines}}
