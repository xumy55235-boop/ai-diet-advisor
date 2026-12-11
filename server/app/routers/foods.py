# -*- coding: utf-8 -*-
"""内置食物热量库：搜索、热门、分类、详情；开源 Open Food Facts 条形码查营养；更新记录。"""
import re

import httpx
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


@router.get("/foods/barcode/{code}")
def barcode_lookup(code: str):
    """联动开源 Open Food Facts API v2：按 EAN/UPC 条形码查询商品营养、Nutri-Score 与 NOVA 加工等级。"""
    clean = re.sub(r"\D+", "", code or "")
    if len(clean) < 6 or len(clean) > 18:
        raise HTTPException(status_code=400, detail="请输入 6–18 位有效商品条形码（如 6901285991219）")
    url = (
        f"https://world.openfoodfacts.org/api/v2/product/{clean}.json"
        "?fields=product_name,product_name_zh,brands,quantity,serving_size,"
        "image_front_small_url,nutriscore_grade,nova_group,nutriments,ingredients_text_zh,ingredients_text"
    )
    try:
        with httpx.Client(timeout=12, trust_env=False, headers={"User-Agent": "AI-Diet-Advisor/0.9"}) as client:
            res = client.get(url)
            js = res.json()
    except Exception:
        raise HTTPException(
            status_code=502,
            detail="Open Food Facts 开源库暂不可达，可直接用首页「🏷️ 扫配料表」拍照识别营养成分表",
        )
    if js.get("status") != 1 or not js.get("product"):
        raise HTTPException(
            status_code=404,
            detail=f"开源库暂未收录条形码 {clean}，建议直接用首页「🏷️ 扫配料表」拍照识别",
        )
    p = js["product"]
    n = p.get("nutriments") or {}
    kcal = float(n.get("energy-kcal_100g") or (float(n.get("energy-kj_100g") or 0) / 4.184) or 0)
    grade = str(p.get("nutriscore_grade") or "").strip().upper()
    if grade not in ("A", "B", "C", "D", "E"):
        grade = ""
    nova = p.get("nova_group")
    nova_desc = {
        1: "1 级 · 未加工或微加工天然食物",
        2: "2 级 · 烹饪基础原料",
        3: "3 级 · 常规加工食品",
        4: "4 级 · 超加工食品（建议控制频率）",
    }.get(int(nova), "") if str(nova or "").isdigit() else ""
    return {
        "code": 0,
        "message": "ok",
        "data": {
            "barcode": clean,
            "name": (p.get("product_name_zh") or p.get("product_name") or f"条码商品 {clean}").strip(),
            "brand": (p.get("brands") or "").strip(),
            "quantity": (p.get("quantity") or p.get("serving_size") or "100g").strip(),
            "image": p.get("image_front_small_url") or "",
            "nutriscore": grade,
            "nova_group": int(nova) if str(nova or "").isdigit() else None,
            "nova_desc": nova_desc,
            "per_100g": {
                "calories": round(kcal, 1),
                "carbs": round(float(n.get("carbohydrates_100g") or 0), 1),
                "protein": round(float(n.get("proteins_100g") or 0), 1),
                "fat": round(float(n.get("fat_100g") or 0), 1),
                "sugar": round(float(n.get("sugars_100g") or 0), 1),
                "sodium_mg": round(float(n.get("sodium_100g") or 0) * 1000, 1),
                "fiber": round(float(n.get("fiber_100g") or 0), 1),
            },
            "ingredients": (p.get("ingredients_text_zh") or p.get("ingredients_text") or "").strip()[:300],
            "source": "Open Food Facts 开源食品数据库",
        },
    }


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
