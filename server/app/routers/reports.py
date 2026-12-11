# -*- coding: utf-8 -*-
"""日报、周报、三大营养素趋势、AI 实时饮食洞察与 AI 周总结。"""
import datetime as dt
import json

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from .. import ai, config
from ..db import get_db
from ..models import AiTemplate, FoodComment, FoodRecord, User, UserHealthState
from ..security import current_user
from .records import _extract_ai_meta, _profile_text, _sum_total

router = APIRouter(prefix="/api/reports", tags=["reports"])

GOAL_KCAL = {"减脂": 1700, "维持": 2000, "增肌": 2300}


def estimate_target_kcal(u: User | None) -> int:
    """结合用户档案（身高/体重/年龄/目标）动态估算每日推荐热量；缺档案时回退目标基准值。"""
    if not u:
        return 2000
    goal = u.goal or "维持"
    if u.height and u.weight and u.age:
        h = float(u.height)
        w = float(u.weight)
        age = int(u.age)
        # 采用中性 Mifflin-St Jeor 日常轻活动系数 (×1.35) 做生活参考估算
        bmr = 10 * w + 6.25 * h - 5 * age - 78
        tdee = bmr * 1.35
        if goal == "减脂":
            tdee -= 360
        elif goal == "增肌":
            tdee += 260
        return int(max(1200, min(3200, round(tdee / 10) * 10)))
    return GOAL_KCAL.get(goal, 2000)


def _day_rows(db: Session, uid: int, day: dt.date):
    return db.query(FoodRecord).filter(
        FoodRecord.user_id == uid,
        FoodRecord.record_time >= dt.datetime.combine(day, dt.time.min),
        FoodRecord.record_time < dt.datetime.combine(day, dt.time.max) + dt.timedelta(seconds=1),
    ).order_by(FoodRecord.record_time.asc()).all()


def _day_health_snapshot(db: Session, uid: int, day_iso: str) -> dict:
    hs = db.query(UserHealthState).filter(UserHealthState.user_id == uid).first()
    if not hs:
        return {"water_ml": 0, "burn_kcal": 0, "exercises": []}
    water_map = {}
    ex_map = {}
    try:
        water_map = json.loads(hs.water_json or "{}")
    except Exception:
        pass
    try:
        ex_map = json.loads(hs.exercises_json or "{}")
    except Exception:
        pass
    exs = ex_map.get(day_iso) or []
    burn = sum(int(float(x.get("kcal", 0) or 0)) for x in exs if isinstance(x, dict))
    return {
        "water_ml": int(float(water_map.get(day_iso, 0) or 0)),
        "burn_kcal": burn,
        "exercises": exs,
    }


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
            "carbs": float(r.total_carbs or 0),
            "protein": float(r.total_protein or 0),
            "fat": float(r.total_fat or 0),
            "image_path": r.image_path,
            "illustration_path": getattr(r, "illustration_path", None),
            "ai_meta": _extract_ai_meta(r),
            "items": json.loads(r.items_json or "[]"),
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
    macro_kcal = total["carbs"] * 4 + total["protein"] * 4 + total["fat"] * 9
    denom = macro_kcal if macro_kcal > 0 else kcal
    share = {
        k: (round(total[k] * (4 if k != "fat" else 9) / denom * 100, 1) if denom > 0 else 0)
        for k in ("carbs", "protein", "fat")
    }
    u = db.get(User, user["id"])
    target = estimate_target_kcal(u)
    hs_snap = _day_health_snapshot(db, user["id"], day.isoformat())
    net_kcal = round(kcal - hs_snap["burn_kcal"], 1)
    return {"code": 0, "message": "ok", "data": {
        "date": day.isoformat(),
        "meals": meals,
        "total": total,
        "macro_share": share,
        "target_kcal": target,
        "burn_kcal": hs_snap["burn_kcal"],
        "water_ml": hs_snap["water_ml"],
        "net_kcal": net_kcal,
        "remain_kcal": round(target + hs_snap["burn_kcal"] - kcal, 1),
        "macro_targets": {
            "carbs": int(round(target * 0.48 / 4)),
            "protein": int(round(target * 0.25 / 4)),
            "fat": int(round(target * 0.27 / 9)),
        },
        "count": len(rows),
    }}


@router.get("/daily/insight")
def daily_ai_insight(date: str | None = None, provider: str | None = None,
                     user: dict = Depends(current_user), db: Session = Depends(get_db)):
    """AI 实时饮食结构洞察与下一餐智能推荐（无固定答案库，完全由 AI 动态推理）。"""
    day = dt.date.fromisoformat(date) if date else dt.date.today()
    rows = _day_rows(db, user["id"], day)
    u = db.get(User, user["id"])
    target = estimate_target_kcal(u)
    hs = _day_health_snapshot(db, user["id"], day.isoformat())

    cal = sum(float(r.total_calories or 0) for r in rows)
    cb = sum(float(r.total_carbs or 0) for r in rows)
    pr = sum(float(r.total_protein or 0) for r in rows)
    ft = sum(float(r.total_fat or 0) for r in rows)
    summary_str = (
        f"日期 {day.isoformat()}；目标 {target} kcal；已摄入 {cal:.1f} kcal（碳水 {cb:.1f}g / 蛋白质 {pr:.1f}g / 脂肪 {ft:.1f}g）；"
        f"剩余可摄入约 {max(0.0, target + hs['burn_kcal'] - cal):.0f} kcal"
    )
    if rows:
        meals_lines = []
        for r in rows:
            names = "、".join(
                f"{i.get('name', '')}{i.get('portion', '')}{i.get('unit', 'g')}"
                for i in json.loads(r.items_json or "[]")
            )
            meals_lines.append(f"[{r.meal_type or '加餐'} {r.record_time.strftime('%H:%M')}] {names}（{float(r.total_calories or 0):.0f} kcal）")
        meals_detail = "\n".join(meals_lines)
    else:
        meals_detail = "今日尚未录入任何餐食"

    health_today = f"今日饮水 {hs['water_ml']} ml / 2000 ml；运动消耗 {hs['burn_kcal']} kcal"
    now_h = dt.datetime.now().hour
    time_hint = "早晨（适合规划早餐/全天）" if now_h < 10 else (
        "中午时段（适合规划午餐或下午加餐）" if now_h < 15 else (
            "傍晚/晚餐时段（适合规划清爽晚餐）" if now_h < 21 else "夜间（适合总结全天与明日早餐准备）"
        )
    )

    tpl = db.query(AiTemplate).filter(AiTemplate.code == "daily_insight").first()
    sys_p = tpl.system_prompt if tpl else (
        "你是日常饮食结构分析助手，不做疾病诊断。请输出严格 JSON：{headline, insight, next_meal:{meal_type,recommend_title,items,est_kcal,est_protein,why}, hydration_move_tip, disclaimer}"
    )
    usr_p = (tpl.user_prompt if tpl else "{profile}\n{daily_summary}\n{meals_detail}\n{health_today}\n{time_hint}")
    usr_p = (
        usr_p.replace("{profile}", _profile_text(u))
             .replace("{daily_summary}", summary_str)
             .replace("{meals_detail}", meals_detail)
             .replace("{health_today}", health_today)
             .replace("{time_hint}", time_hint)
    )
    data, _ = ai.generate_daily_insight(sys_p, usr_p, provider=provider)
    return {"code": 0, "message": "ok", "data": data}


@router.get("/weekly")
def weekly(end: str | None = None, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    last = dt.date.fromisoformat(end) if end else dt.date.today()
    u = db.get(User, user["id"])
    target = estimate_target_kcal(u)
    days = []
    meal_dist = {"早": 0.0, "午": 0.0, "晚": 0.0, "加餐": 0.0}
    for i in range(6, -1, -1):
        d = last - dt.timedelta(days=i)
        rows = _day_rows(db, user["id"], d)
        for r in rows:
            mt = r.meal_type if r.meal_type in meal_dist else "加餐"
            meal_dist[mt] += float(r.total_calories or 0)
        days.append({
            "date": d.isoformat(),
            "calories": round(sum(float(r.total_calories or 0) for r in rows), 1),
            "carbs": round(sum(float(r.total_carbs or 0) for r in rows), 1),
            "protein": round(sum(float(r.total_protein or 0) for r in rows), 1),
            "fat": round(sum(float(r.total_fat or 0) for r in rows), 1),
            "count": len(rows),
        })
    active = [d for d in days if d["count"] > 0]
    denom = max(1, len(active))
    avg = round(sum(d["calories"] for d in active) / denom, 1) if active else 0.0
    macro_avg = {
        "carbs": round(sum(d["carbs"] for d in active) / denom, 1) if active else 0.0,
        "protein": round(sum(d["protein"] for d in active) / denom, 1) if active else 0.0,
        "fat": round(sum(d["fat"] for d in active) / denom, 1) if active else 0.0,
    }
    return {"code": 0, "message": "ok", "data": {
        "days": days,
        "target_kcal": target,
        "avg_calories": avg,
        "macro_avg": macro_avg,
        "meal_dist": {k: round(v, 1) for k, v in meal_dist.items()},
        "recorded_days": len(active),
        "max_day": max(days, key=lambda x: x["calories"])["date"] if active else last.isoformat(),
    }}


@router.get("/weekly/summary")
def weekly_summary(end: str | None = None, provider: str | None = None,
                   user: dict = Depends(current_user), db: Session = Depends(get_db)):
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
    system += "\n本次任务：基于近 7 天记录写一段周总结，包含 ①整体营养与热量规律 ②最需要调整的一点 ③下周三条可执行饮食建议，320 字内。"
    user_prompt = "用户档案：%s\n近 7 天记录：\n%s\n" % (_profile_text(u), "\n".join(lines))
    text, model_name, _ = ai._text_chat_with_meta(
        system, user_prompt, temperature=0.6, max_tokens=850, provider=provider
    )
    if config.DIET_FOOTER not in text:
        text += "\n" + config.DIET_FOOTER
    return {"code": 0, "message": "ok", "data": {"summary": text, "model": model_name, "days": lines}}


@router.get("/heatmap")
def report_heatmap(days: int = 28, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    """v0.8.0：28 天饮食自律热力图 + 五维营养健康雷达评分 + 真实记录成就徽章。"""
    span = max(7, min(60, int(days or 28)))
    today = dt.date.today()
    start_d = today - dt.timedelta(days=span - 1)
    start_dt = dt.datetime.combine(start_d, dt.time.min)
    end_dt = dt.datetime.combine(today + dt.timedelta(days=1), dt.time.min)

    u = db.get(User, user["id"])
    target = estimate_target_kcal(u)
    weight_kg = float(u.weight or 62.0) if u else 62.0
    protein_goal = round(weight_kg * (1.4 if (u and u.goal == "增肌") else 1.1), 1)

    rows = (
        db.query(FoodRecord)
        .filter(
            FoodRecord.user_id == user["id"],
            FoodRecord.record_time >= start_dt,
            FoodRecord.record_time < end_dt,
        )
        .all()
    )
    by_day: dict[str, dict] = {}
    for r in rows:
        dk = r.record_time.date().isoformat()
        cur = by_day.setdefault(dk, {"kcal": 0.0, "carbs": 0.0, "protein": 0.0, "fat": 0.0, "count": 0, "meals": set()})
        cur["kcal"] += float(r.total_calories or 0)
        cur["carbs"] += float(r.total_carbs or 0)
        cur["protein"] += float(r.total_protein or 0)
        cur["fat"] += float(r.total_fat or 0)
        cur["count"] += 1
        cur["meals"].add(r.meal_type or "加餐")

    cells = []
    streak = 0
    best_streak = 0
    cur_streak = 0
    active_days = 0
    on_target_days = 0

    for i in range(span):
        d = start_d + dt.timedelta(days=i)
        dk = d.isoformat()
        info = by_day.get(dk)
        kcal = round(info["kcal"], 1) if info else 0.0
        cnt = info["count"] if info else 0
        ratio = round(kcal / target, 2) if (target and kcal > 0) else 0.0
        if cnt == 0:
            level = 0
            cur_streak = 0
        else:
            active_days += 1
            cur_streak += 1
            best_streak = max(best_streak, cur_streak)
            if 0.75 <= ratio <= 1.15:
                level = 3  # 精准达标
                on_target_days += 1
            elif ratio > 1.15:
                level = 4  # 超标偏高
            elif ratio >= 0.45:
                level = 2  # 适度记录
            else:
                level = 1  # 轻度记录
        cells.append({
            "date": dk,
            "weekday": d.weekday(),
            "calories": kcal,
            "count": cnt,
            "ratio": ratio,
            "level": level,
        })

    # 计算截至今日（或昨日）的连续打卡天数
    for c in reversed(cells):
        if c["count"] > 0:
            streak += 1
        elif c["date"] == today.isoformat():
            continue
        else:
            break

    # 近 7 天五维营养雷达图评分（0-100）
    recent7 = [by_day[c["date"]] for c in cells[-7:] if c["date"] in by_day]
    if recent7:
        n = len(recent7)
        avg_kcal = sum(x["kcal"] for x in recent7) / n
        avg_c = sum(x["carbs"] for x in recent7) / n
        avg_p = sum(x["protein"] for x in recent7) / n
        avg_f = sum(x["fat"] for x in recent7) / n
        # 1. 热量平衡：越接近目标分越高
        cal_diff = abs(avg_kcal - target) / max(1.0, target)
        s_cal = int(max(30, min(98, round(100 - cal_diff * 95))))
        # 2. 蛋白达标
        s_pro = int(max(25, min(98, round(min(1.05, avg_p / max(1.0, protein_goal)) * 95))))
        # 3. 碳水均衡（理想占比 45%-55%）
        macro_kcal = max(1.0, avg_c * 4 + avg_p * 4 + avg_f * 9)
        c_pct = (avg_c * 4) / macro_kcal
        s_carb = int(max(30, min(96, round(100 - abs(c_pct - 0.50) * 180))))
        # 4. 控脂表现（理想占比 20%-30%）
        f_pct = (avg_f * 9) / macro_kcal
        s_fat = int(max(30, min(96, round(100 - abs(f_pct - 0.25) * 210))))
        # 5. 饮食规律（近 7 天活跃天数与三餐完整度）
        avg_meals = sum(len(x["meals"]) for x in recent7) / n
        s_reg = int(max(25, min(98, round((n / 7.0) * 55 + min(1.0, avg_meals / 3.0) * 43))))
    else:
        s_cal = s_pro = s_carb = s_fat = s_reg = 0

    radar = [
        {"key": "cal", "label": "热量平衡", "score": s_cal},
        {"key": "pro", "label": "蛋白充足", "score": s_pro},
        {"key": "carb", "label": "碳水均衡", "score": s_carb},
        {"key": "fat", "label": "控脂表现", "score": s_fat},
        {"key": "reg", "label": "饮食规律", "score": s_reg},
    ]
    overall = round(sum(x["score"] for x in radar) / 5) if recent7 else 0

    total_records = db.query(FoodRecord).filter(FoodRecord.user_id == user["id"]).count()
    badges = [
        {"id": "first_meal", "icon": "📸", "name": "初次识食", "desc": "完成第 1 次饮食记录", "unlocked": total_records >= 1},
        {"id": "streak3", "icon": "🔥", "name": "三日自律", "desc": "连续记录饮食达 3 天", "unlocked": best_streak >= 3},
        {"id": "protein_pro", "icon": "💪", "name": "蛋白达人", "desc": "近7日蛋白评分 ≥ 75", "unlocked": s_pro >= 75},
        {"id": "balance_master", "icon": "⚖️", "name": "黄金配比", "desc": "热量精准达标 ≥ 3 天", "unlocked": on_target_days >= 3},
        {"id": "collector10", "icon": "🌿", "name": "食光档案", "desc": "累计记录餐食 ≥ 10 笔", "unlocked": total_records >= 10},
        {"id": "radar80", "icon": "🏆", "name": "全能食神", "desc": "五维综合分 ≥ 80", "unlocked": overall >= 80},
    ]

    return {
        "code": 0,
        "message": "ok",
        "data": {
            "days": cells,
            "target_kcal": target,
            "active_days": active_days,
            "on_target_days": on_target_days,
            "streak": streak,
            "best_streak": best_streak,
            "total_records": total_records,
            "radar": radar,
            "overall_score": overall,
            "badges": badges,
        },
    }
