# -*- coding: utf-8 -*-
"""注册、登录、档案。"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..security import current_user, hash_password, make_token, verify_password

router = APIRouter(prefix="/api", tags=["auth"])


class RegisterIn(BaseModel):
    account: str = Field(min_length=3, max_length=30)
    password: str = Field(min_length=6, max_length=32)
    nickname: str = Field(min_length=1, max_length=20)


class LoginIn(BaseModel):
    account: str
    password: str


class ProfileIn(BaseModel):
    nickname: str | None = None
    phone: str | None = None
    height: float | None = None
    weight: float | None = None
    age: int | None = None
    goal: str | None = None


def user_dict(u: User) -> dict:
    return {
        "id": u.id, "account": u.account, "nickname": u.nickname, "phone": u.phone,
        "height": float(u.height) if u.height is not None else None,
        "weight": float(u.weight) if u.weight is not None else None,
        "age": u.age, "goal": u.goal, "role": u.role, "status": u.status,
        "created_at": u.created_at.strftime("%Y-%m-%d %H:%M:%S") if u.created_at else None,
    }


@router.post("/auth/register")
def register(body: RegisterIn, db: Session = Depends(get_db)):
    if db.query(User).filter(User.account == body.account).first():
        raise HTTPException(status_code=400, detail="账号已存在")
    u = User(account=body.account, password_hash=hash_password(body.password),
             nickname=body.nickname, role="user", status=1)
    db.add(u)
    db.commit()
    db.refresh(u)
    return {"code": 0, "message": "注册成功", "data": {"token": make_token(u.id, u.role), "user": user_dict(u)}}


@router.post("/auth/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    u = db.query(User).filter(User.account == body.account).first()
    if not u or not verify_password(body.password, u.password_hash):
        raise HTTPException(status_code=400, detail="账号或密码不正确")
    if u.status != 1:
        raise HTTPException(status_code=403, detail="账号已被禁用，请联系管理员")
    return {"code": 0, "message": "登录成功", "data": {"token": make_token(u.id, u.role), "user": user_dict(u)}}


@router.get("/profile")
def get_profile(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    u = db.get(User, user["id"])
    if not u:
        raise HTTPException(status_code=401, detail="用户不存在")
    return {"code": 0, "message": "ok", "data": user_dict(u)}


@router.put("/profile")
def update_profile(body: ProfileIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    u = db.get(User, user["id"])
    if not u:
        raise HTTPException(status_code=401, detail="用户不存在")
    data = body.model_dump(exclude_none=True)
    if "goal" in data and data["goal"] not in ("减脂", "增肌", "维持"):
        raise HTTPException(status_code=400, detail="健康目标只能是 减脂/增肌/维持")
    if "age" in data and not (10 <= int(data["age"]) <= 120):
        raise HTTPException(status_code=400, detail="年龄需在 10—120 之间")
    for k, v in data.items():
        setattr(u, k, v)
    db.commit()
    db.refresh(u)
    return {"code": 0, "message": "已保存", "data": user_dict(u)}
