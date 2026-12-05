# -*- coding: utf-8 -*-
"""识别与饮食记录。"""
import datetime as dt
import json
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import ai, config
from ..db import get_db
from ..models import AiTemplate, FoodComment, FoodRecord, User
from ..security import current_user

router = APIRouter(prefix="/api", tags=["records"])


def _profile_text(u: User) -> str:
    parts = ["昵称：%s" % u.nickname]
    if u.height is not None:
        parts.append("身高：%.0f cm" % float(u.height))
    if u.weight is not None:
        parts.append("体重：%.1f kg" % float(u.weight))
    if u.age:
        parts.append("年龄：%d 岁" % u.age)
    if u.goal:
        parts.append("健康目标：%s" % u.goal)
    return "；".join(parts)


def _record_dict(r: FoodRecord, with_comment: bool = True) -> dict:
    items = []
    try:
        items = json.loads(r.items_json or "[]")
    except Exception:
        items = []
    d = {
        "id": r.id,
        "image_path": r.image_path,
        "items": items,
        "total": {
            "calories": float(r.total_calories or 0),
            "carbs": float(r.total_carbs or 0),
            "protein": float(r.total_protein or 0),
            "fat": float(r.total_fat or 0),
        },
        "meal_type": r.meal_type,
        "record_time": r.record_time.strftime("%Y-%m-%d %H:%M:%S") if r.record_time else None,
    }
    if with_comment:
        d["comment"] = None
        if r.comment:
            d["comment"] = {
                "comment": r.comment.comment,
                "suggestion": r.comment.suggestion,
                "model": r.comment.model,
                "created_at": r.comment.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.comment.created_at else None,
            }
    return d


def _sum(items: list) -> dict:
    out = {"calories": 0.0, "carbs": 0.0, "protein": 0.0, "fat": 0.0}
    for it in items:
        for k in out:
            try:
                out[k] += float(it.get(k, 0) or 0)
            except Exception:
                pass
    return {k: round(v, 1) for k, v in out.items()}


@router.post("/recognize")
async def recognize(file: UploadFile = File(...), meal_type: str = "午",
                    user: dict = Depends(current_user), db: Session = Depends(get_db)):
    """上传图片 → 视觉模型识别 → 落库 → 返回条目（用户可再修正）。"""
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="图片为空")
    if len(raw) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="图片过大，请压缩到 8MB 以内")
    try:
        result = ai.recognize(raw)
    except ai.AIError as e:
        raise HTTPException(status_code=200, detail=e.message)

    # 保存原图（按月分目录）
    sub = dt.datetime.now().strftime("%Y%m")
    folder = config.UPLOAD_DIR / sub
    folder.mkdir(parents=True, exist_ok=True)
    name = uuid.uuid4().hex + ".jpg"
    (folder / name).write_bytes(ai.compress_image(raw, 1280, 88))
    rel = "uploads/%s/%s" % (sub, name)

    foods = result["foods"]
    total = result["total"]
    rec = FoodRecord(
        user_id=user["id"], image_path=rel,
        ai_raw=json.dumps(result, ensure_ascii=False),
        items_json=json.dumps(foods, ensure_ascii=False),
        total_calories=total["calories"], total_carbs=total["carbs"],
        total_protein=total["protein"], total_fat=total["fat"],
        meal_type=meal_type, record_time=dt.datetime.now(),
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"code": 0, "message": "识别完成", "data": {"record": _record_dict(rec, False), "note": result.get("note")}}


class RecordUpdateIn(BaseModel):
    items: list | None = None
    meal_type: str | None = None


class QuickItemIn(BaseModel):
    name: str
    portion: float = 100
    unit: str = "克"
    calories: float = 0
    carbs: float = 0
    protein: float = 0
    fat: float = 0


class RecordCreateIn(BaseModel):
    items: list[QuickItemIn]
    meal_type: str = "加餐"


@router.post("/records")
def create_record(body: RecordCreateIn, user: dict = Depends(current_user),
                  db: Session = Depends(get_db)):
    """手动录入（热量库点选 / 自定义），不依赖图片。"""
    if not body.items:
        raise HTTPException(status_code=400, detail="至少添加一项食物")
    items = [it.model_dump() for it in body.items]
    t = _sum(items)
    rec = FoodRecord(
        user_id=user["id"], image_path=None, ai_raw=None,
        items_json=json.dumps(items, ensure_ascii=False),
        total_calories=t["calories"], total_carbs=t["carbs"],
        total_protein=t["protein"], total_fat=t["fat"],
        meal_type=body.meal_type or "加餐", record_time=dt.datetime.now(),
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"code": 0, "message": "已记录", "data": _record_dict(rec, False)}


@router.get("/records")
def list_records(date: str | None = None, start: str | None = None, end: str | None = None,
                 user: dict = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(FoodRecord).filter(FoodRecord.user_id == user["id"])
    if date:
        day = dt.datetime.strptime(date, "%Y-%m-%d").date()
        q = q.filter(FoodRecord.record_time >= dt.datetime.combine(day, dt.time.min),
                     FoodRecord.record_time < dt.datetime.combine(day, dt.time.max) + dt.timedelta(seconds=1))
    elif start and end:
        s = dt.datetime.strptime(start, "%Y-%m-%d")
        e = dt.datetime.strptime(end, "%Y-%m-%d") + dt.timedelta(days=1)
        q = q.filter(FoodRecord.record_time >= s, FoodRecord.record_time < e)
    rows = q.order_by(FoodRecord.record_time.desc()).limit(200).all()
    return {"code": 0, "message": "ok", "data": [_record_dict(r) for r in rows]}


@router.put("/records/{rid}")
def update_record(rid: int, body: RecordUpdateIn,
                  user: dict = Depends(current_user), db: Session = Depends(get_db)):
    rec = db.get(FoodRecord, rid)
    if not rec or rec.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="记录不存在")
    if body.items is not None:
        if not body.items:
            raise HTTPException(status_code=400, detail="至少保留一项食物")
        rec.items_json = json.dumps(body.items, ensure_ascii=False)
        t = _sum(body.items)
        rec.total_calories = t["calories"]
        rec.total_carbs = t["carbs"]
        rec.total_protein = t["protein"]
        rec.total_fat = t["fat"]
    if body.meal_type:
        rec.meal_type = body.meal_type
    db.commit()
    db.refresh(rec)
    return {"code": 0, "message": "已保存", "data": _record_dict(rec)}


@router.delete("/records/{rid}")
def delete_record(rid: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    rec = db.get(FoodRecord, rid)
    if not rec or rec.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="记录不存在")
    db.delete(rec)
    db.commit()
    return {"code": 0, "message": "已删除", "data": {}}


@router.post("/records/{rid}/comment")
def make_comment(rid: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    rec = db.get(FoodRecord, rid)
    if not rec or rec.user_id != user["id"]:
        raise HTTPException(status_code=404, detail="记录不存在")
    u = db.get(User, user["id"])
    tpl = db.query(AiTemplate).filter(AiTemplate.code == "diet_comment").first()
    if not tpl:
        raise HTTPException(status_code=500, detail="点评模板缺失，请检查 ai_template 表")

    items = json.loads(rec.items_json or "[]")
    total = "热量 %.1f 千卡，碳水 %.1f 克，蛋白质 %.1f 克，脂肪 %.1f 克" % (
        float(rec.total_calories or 0), float(rec.total_carbs or 0),
        float(rec.total_protein or 0), float(rec.total_fat or 0))

    day = rec.record_time.date()
    rows = db.query(FoodRecord).filter(
        FoodRecord.user_id == user["id"],
        FoodRecord.record_time >= dt.datetime.combine(day, dt.time.min),
        FoodRecord.record_time < dt.datetime.combine(day, dt.time.max) + dt.timedelta(seconds=1)).all()
    daily = _sum_total(rows)

    user_prompt = (tpl.user_prompt
                   .replace("{profile}", _profile_text(u))
                   .replace("{items}", "、".join("%s %s%s" % (i.get("name"), i.get("portion"), i.get("unit", "克"))
                                                for i in items))
                   .replace("{total}", total)
                   .replace("{daily}", daily))
    try:
        c, s, model = ai.diet_comment(tpl.system_prompt, user_prompt)
    except ai.AIError as e:
        raise HTTPException(status_code=200, detail=e.message)

    old = db.query(FoodComment).filter(FoodComment.record_id == rid).first()
    if old:
        old.comment, old.suggestion, old.model = c, s, model
    else:
        db.add(FoodComment(record_id=rid, comment=c, suggestion=s, model=model))
    db.commit()
    return {"code": 0, "message": "已生成", "data": {"comment": c, "suggestion": s, "model": model}}


def _sum_total(rows) -> str:
    cal = sum(float(r.total_calories or 0) for r in rows)
    cb = sum(float(r.total_carbs or 0) for r in rows)
    pr = sum(float(r.total_protein or 0) for r in rows)
    ft = sum(float(r.total_fat or 0) for r in rows)
    return "共 %d 餐，热量 %.1f 千卡，碳水 %.1f 克，蛋白质 %.1f 克，脂肪 %.1f 克" % (
        len(rows), cal, cb, pr, ft)
