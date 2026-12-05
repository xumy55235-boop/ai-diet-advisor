# -*- coding: utf-8 -*-
"""内置食物热量库：搜索、热门、分类、详情；更新记录（公开读取）。"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AppChangelog, FoodCatalog

router = APIRouter(prefix="/api", tags=["foods"])


def food_dict(f: FoodCatalog) -> dict:
    return {
        "id": f.id,
        "name": f.name,
        "alias": f.alias or "",
        "category": f.category,
        "emoji": f.emoji or "🍽️",
        "unit": f.unit,
        "unit_weight": float(f.unit_weight or 100),
        "kcal": float(f.kcal or 0),
        "carbs": float(f.carbs or 0),
        "protein": float(f.protein or 0),
        "fat": float(f.fat or 0),
        "fiber": float(f.fiber) if f.fiber is not None else None,
        "sodium": float(f.sodium) if f.sodium is not None else None,
        "gi": f.gi,
        "is_hot": bool(f.is_hot),
        "note": f.note or "",
    }


@router.get("/foods")
def search_foods(q: str = "", category: str = "", limit: int = 20,
                 db: Session = Depends(get_db)):
    query = db.query(FoodCatalog).filter(FoodCatalog.enabled == 1)
    if q:
        like = "%" + q.strip() + "%"
        query = query.filter(or_(FoodCatalog.name.like(like), FoodCatalog.alias.like(like),
                                 FoodCatalog.category.like(like)))
    if category:
        query = query.filter(FoodCatalog.category == category)
    rows = query.order_by(FoodCatalog.is_hot.desc(), FoodCatalog.id.asc()).limit(min(limit, 100)).all()
    return {"code": 0, "message": "ok", "data": [food_dict(f) for f in rows]}


@router.get("/foods/hot")
def hot_foods(limit: int = 8, db: Session = Depends(get_db)):
    rows = (db.query(FoodCatalog)
            .filter(FoodCatalog.enabled == 1, FoodCatalog.is_hot == 1)
            .order_by(FoodCatalog.id.asc()).limit(min(limit, 30)).all())
    return {"code": 0, "message": "ok", "data": [food_dict(f) for f in rows]}


@router.get("/foods/categories")
def categories(db: Session = Depends(get_db)):
    rows = db.query(FoodCatalog.category).filter(FoodCatalog.enabled == 1).all()
    out = {}
    for (c,) in rows:
        out[c] = out.get(c, 0) + 1
    order = ["主食", "蛋白质", "蔬菜", "水果", "家常菜", "饮品", "零食"]
    data = [{"name": k, "count": out[k]} for k in order if k in out]
    data += [{"name": k, "count": v} for k, v in out.items() if k not in order]
    return {"code": 0, "message": "ok", "data": data}


@router.get("/foods/{fid}")
def food_detail(fid: int, db: Session = Depends(get_db)):
    f = db.get(FoodCatalog, fid)
    if not f or not f.enabled:
        raise HTTPException(status_code=404, detail="食物不存在")
    return {"code": 0, "message": "ok", "data": food_dict(f)}


@router.get("/changelogs")
def public_changelogs(limit: int = 20, db: Session = Depends(get_db)):
    rows = (db.query(AppChangelog).filter(AppChangelog.is_publish == 1)
            .order_by(AppChangelog.created_at.desc()).limit(min(limit, 50)).all())
    return {"code": 0, "message": "ok", "data": [{
        "id": r.id, "version": r.version, "title": r.title, "type": r.type,
        "content": r.content,
        "created_at": r.created_at.strftime("%Y-%m-%d") if r.created_at else "",
    } for r in rows]}
