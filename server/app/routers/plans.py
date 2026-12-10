# -*- coding: utf-8 -*-
"""AI 7 天个性化食谱定制与单餐智能换菜（纯 AI 生成并落库，移除静态假食谱数组）。"""
import datetime as dt
import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import ai
from ..db import get_db
from ..models import AiMealPlan, AiTemplate, FoodRecord, User
from ..security import current_user
from .records import _profile_text
from .reports import estimate_target_kcal

router = APIRouter(prefix="/api/plans", tags=["plans"])


def _plan_dict(p: AiMealPlan) -> dict:
    days = []
    try:
        days = json.loads(p.days_json or "[]")
    except Exception:
        days = []
    return {
        "id": p.id,
        "title": p.title,
        "goal": p.goal or "减脂",
        "target_kcal": p.target_kcal,
        "preferences": p.preferences or "",
        "days": days,
        "summary": p.ai_summary or "",
        "model": p.model or "",
        "is_active": bool(p.is_active),
        "created_at": p.created_at.strftime("%Y-%m-%d %H:%M") if p.created_at else "",
    }


def _recent_week_brief(db: Session, uid: int) -> str:
    today = dt.date.today()
    start = dt.datetime.combine(today - dt.timedelta(days=6), dt.time.min)
    rows = (
        db.query(FoodRecord)
        .filter(FoodRecord.user_id == uid, FoodRecord.record_time >= start)
        .order_by(FoodRecord.record_time.desc())
        .limit(30)
        .all()
    )
    if not rows:
        return "近 7 日暂无历史记录"
    names = []
    total_cal = 0.0
    for r in rows:
        total_cal += float(r.total_calories or 0)
        for it in json.loads(r.items_json or "[]")[:3]:
            if it.get("name"):
                names.append(it["name"])
    uniq = list(dict.fromkeys(names))[:12]
    return f"近 7 日共记录 {len(rows)} 餐，累计 {total_cal:.0f} 千卡，常吃食物：{'、'.join(uniq)}"


@router.get("/current")
def current_plan(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    p = (
        db.query(AiMealPlan)
        .filter(AiMealPlan.user_id == user["id"])
        .order_by(AiMealPlan.is_active.desc(), AiMealPlan.created_at.desc())
        .first()
    )
    return {"code": 0, "message": "ok", "data": _plan_dict(p) if p else None}


@router.get("")
def list_plans(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    rows = (
        db.query(AiMealPlan)
        .filter(AiMealPlan.user_id == user["id"])
        .order_by(AiMealPlan.created_at.desc())
        .limit(10)
        .all()
    )
    return {"code": 0, "message": "ok", "data": [_plan_dict(r) for r in rows]}


class GeneratePlanIn(BaseModel):
    preferences: str = Field(default="家常易做、高蛋白、少油少糖", max_length=240)
    target_kcal: int | None = None
    provider: str | None = None


@router.post("/generate")
def generate_plan(body: GeneratePlanIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    u = db.get(User, user["id"])
    target = body.target_kcal if (body.target_kcal and 1000 <= body.target_kcal <= 3500) else estimate_target_kcal(u)
    tpl = db.query(AiTemplate).filter(AiTemplate.code == "meal_plan").first()
    if not tpl:
        raise HTTPException(status_code=500, detail="食谱模板缺失，请执行 04_v07_ai_upgrade.sql")

    user_prompt = (
        tpl.user_prompt
        .replace("{profile}", _profile_text(u))
        .replace("{target_kcal}", str(target))
        .replace("{preferences}", body.preferences.strip() or "均衡中式家常搭配")
        .replace("{week}", _recent_week_brief(db, user["id"]))
    )
    obj, model_name = ai.generate_meal_plan(tpl.system_prompt, user_prompt, provider=body.provider)

    db.query(AiMealPlan).filter(AiMealPlan.user_id == user["id"]).update({"is_active": 0})
    plan = AiMealPlan(
        user_id=user["id"],
        title=(obj.get("title") or f"AI {u.goal or '健康'} 7日定制食谱")[:95],
        goal=u.goal or "减脂",
        target_kcal=int(obj.get("target_kcal") or target),
        preferences=body.preferences.strip()[:290],
        days_json=json.dumps(obj["days"], ensure_ascii=False),
        ai_summary=obj.get("summary") or "",
        model=model_name,
        is_active=1,
        created_at=dt.datetime.now(),
    )
    db.add(plan)
    db.commit()
    db.refresh(plan)
    return {"code": 0, "message": "AI 个性化食谱已生成", "data": _plan_dict(plan)}


class SwapMealIn(BaseModel):
    day_index: int = Field(ge=0, le=6)
    meal_index: int = Field(ge=0, le=5)
    preference: str = Field(default="", max_length=160)
    provider: str | None = None


@router.post("/{pid}/swap-meal")
def swap_meal(pid: int, body: SwapMealIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    plan = db.get(AiMealPlan, pid)
    if not plan or plan.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="食谱不存在")
    days = json.loads(plan.days_json or "[]")
    if body.day_index >= len(days):
        raise HTTPException(status_code=400, detail="天数索引超出范围")
    day_obj = days[body.day_index]
    meals = day_obj.get("meals") or []
    if body.meal_index >= len(meals):
        raise HTTPException(status_code=400, detail="餐次索引超出范围")

    u = db.get(User, user["id"])
    new_meal, model_name = ai.swap_plan_meal(
        _profile_text(u),
        day_obj.get("tag", ""),
        meals[body.meal_index],
        body.preference.strip(),
        provider=body.provider,
    )
    meals[body.meal_index] = new_meal
    day_obj["meals"] = meals
    day_obj["kcal"] = int(sum(int(m.get("kcal", 0)) for m in meals))
    day_obj["carbs"] = int(round(sum(float(m.get("carbs", 0)) for m in meals)))
    day_obj["protein"] = int(round(sum(float(m.get("protein", 0)) for m in meals)))
    day_obj["fat"] = int(round(sum(float(m.get("fat", 0)) for m in meals)))

    plan.days_json = json.dumps(days, ensure_ascii=False)
    plan.model = model_name
    db.commit()
    db.refresh(plan)
    return {"code": 0, "message": "AI 已为你替换餐食", "data": _plan_dict(plan)}


@router.delete("/{pid}")
def delete_plan(pid: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    plan = db.get(AiMealPlan, pid)
    if not plan or plan.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="食谱不存在")
    db.delete(plan)
    db.commit()
    return {"code": 0, "message": "已删除", "data": {}}
