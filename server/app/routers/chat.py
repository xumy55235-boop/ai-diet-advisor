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


class AgentIn(BaseModel):
    content: str = Field(min_length=1, max_length=800)
    history: list[dict] | None = None


@router.post("/agent")
def run_agent(body: AgentIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    """v1.2.0：模型自主决策调用本地数据库工具的 AI 饮食健康 Agent 闭环。"""
    from ..models import FoodCatalog
    from .reports import _day_rows, estimate_target_kcal

    uid = user["id"]
    u = db.get(User, uid)
    prof = "昵称：%s；身高：%s cm；体重：%s kg；年龄：%s 岁；目标：%s" % (
        u.nickname if u else "用户",
        "%.0f" % float(u.height) if (u and u.height is not None) else "未填",
        "%.1f" % float(u.weight) if (u and u.weight is not None) else "未填",
        u.age if (u and u.age) else "未填",
        u.goal if (u and u.goal) else "维持",
    )

    def _exec_tool(fname: str, args: dict):
        today = dt.date.today()
        t_iso = today.isoformat()
        if fname == "get_today_nutrition":
            rows = _day_rows(db, uid, today)
            target = estimate_target_kcal(u)
            cal = round(sum(float(r.total_calories or 0) for r in rows), 1)
            carbs = round(sum(float(r.total_carbs or 0) for r in rows), 1)
            pro = round(sum(float(r.total_protein or 0) for r in rows), 1)
            fat = round(sum(float(r.total_fat or 0) for r in rows), 1)
            hs = db.query(UserHealthState).filter(UserHealthState.user_id == uid).first()
            water = 0
            burn = 0
            if hs:
                water = int(json.loads(hs.water_json or "{}").get(t_iso, 0) or 0)
                exs = json.loads(hs.exercises_json or "{}").get(t_iso, [])
                burn = sum(int(float(x.get("kcal", 0) or 0)) for x in exs if isinstance(x, dict))
            remain = round(max(0.0, target + burn - cal), 1)
            res = {
                "date": t_iso, "meals_count": len(rows), "target_kcal": target,
                "eaten_kcal": cal, "burn_kcal": burn, "remaining_kcal": remain,
                "carbs_g": carbs, "protein_g": pro, "fat_g": fat, "water_ml": water,
            }
            return res, False, f"查询今日营养：已摄入 {cal} kcal，剩余预算 {remain} kcal，饮水 {water} ml"

        if fname == "search_food_catalog":
            kw = str(args.get("keyword") or "").strip()
            like = f"%{kw}%"
            items = (
                db.query(FoodCatalog)
                .filter(FoodCatalog.enabled == 1, FoodCatalog.name.like(like))
                .limit(5)
                .all()
            )
            res = [
                {
                    "name": f.name, "category": f.category, "kcal_100g": float(f.kcal or 0),
                    "carbs": float(f.carbs or 0), "protein": float(f.protein or 0),
                    "fat": float(f.fat or 0), "gi": f.gi,
                }
                for f in items
            ]
            return {"keyword": kw, "matches": res}, False, f"检索食物库「{kw}」：命中 {len(res)} 条标准数据"

        if fname == "log_food_meal":
            name = str(args.get("name") or "未命名食物").strip()[:40]
            mt = args.get("meal_type") if args.get("meal_type") in ("早", "午", "晚", "加餐") else "加餐"
            cal = max(0.0, float(args.get("calories") or 0))
            carbs = max(0.0, float(args.get("carbs") or 0))
            pro = max(0.0, float(args.get("protein") or 0))
            fat = max(0.0, float(args.get("fat") or 0))
            portion = float(args.get("portion") or 100)
            unit = str(args.get("unit") or "克")
            item_arr = [{"name": name, "portion": portion, "unit": unit, "calories": cal, "carbs": carbs, "protein": pro, "fat": fat}]
            rec = FoodRecord(
                user_id=uid, image_path=None,
                items_json=json.dumps(item_arr, ensure_ascii=False),
                total_calories=cal, total_carbs=carbs, total_protein=pro, total_fat=fat,
                meal_type=mt, record_time=dt.datetime.now(),
            )
            db.add(rec)
            db.commit()
            db.refresh(rec)
            return {"record_id": rec.id, "saved": True, "name": name, "meal_type": mt, "calories": cal}, True, f"写入今日{mt}记录：{name}（{round(cal)} kcal）"

        if fname == "add_water_intake":
            add_ml = max(50, min(2000, int(args.get("ml") or 250)))
            hs = db.query(UserHealthState).filter(UserHealthState.user_id == uid).first()
            if not hs:
                hs = UserHealthState(user_id=uid, water_json="{}")
                db.add(hs)
            wmap = json.loads(hs.water_json or "{}")
            wmap[t_iso] = min(5000, int(wmap.get(t_iso, 0) or 0) + add_ml)
            hs.water_json = json.dumps(wmap, ensure_ascii=False)
            hs.updated_at = dt.datetime.now()
            db.commit()
            return {"date": t_iso, "added_ml": add_ml, "total_water_ml": wmap[t_iso]}, True, f"更新饮水记录：+{add_ml} ml（今日累计 {wmap[t_iso]} ml）"

        if fname == "get_weekly_summary":
            tot_cal = tot_pro = 0.0
            active = 0
            for i in range(7):
                d = today - dt.timedelta(days=i)
                rows = _day_rows(db, uid, d)
                if rows:
                    active += 1
                    tot_cal += sum(float(r.total_calories or 0) for r in rows)
                    tot_pro += sum(float(r.total_protein or 0) for r in rows)
            avg_cal = round(tot_cal / max(1, active), 1) if active else 0
            avg_pro = round(tot_pro / max(1, active), 1) if active else 0
            res = {"recorded_days": active, "avg_kcal": avg_cal, "avg_protein_g": avg_pro}
            return res, False, f"汇总近 7 日数据：活跃 {active} 天，日均 {avg_cal} kcal，日均蛋白 {avg_pro}g"

        return {"error": f"未知工具 {fname}"}, False, f"跳过未知工具 {fname}"

    result = ai.run_diet_agent(body.content.strip(), prof, _exec_tool, history=body.history)
    return {"code": 0, "message": "ok", "data": result}
