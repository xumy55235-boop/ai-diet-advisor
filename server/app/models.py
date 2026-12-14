# -*- coding: utf-8 -*-
"""ORM 映射：与 server/sql/01_schema.sql 保持一致（表结构以脚本为准，ORM 不改库）。"""
import datetime as dt
from sqlalchemy import (BigInteger, Column, DateTime, ForeignKey, Integer, Numeric,
                        SmallInteger, String, Text)
from sqlalchemy.orm import relationship

from .db import Base

PK = BigInteger().with_variant(Integer, "sqlite")


class User(Base):
    __tablename__ = "app_user"
    id = Column(PK, primary_key=True, autoincrement=True)
    account = Column(String(50), nullable=False, unique=True)
    password_hash = Column(String(200), nullable=False)
    nickname = Column(String(50), nullable=False)
    phone = Column(String(20))
    height = Column(Numeric(5, 1))
    weight = Column(Numeric(5, 1))
    age = Column(Integer)
    goal = Column(String(10))
    role = Column(String(10), nullable=False, default="user")
    status = Column(SmallInteger, nullable=False, default=1)
    created_at = Column(DateTime, default=dt.datetime.now)


class FoodRecord(Base):
    __tablename__ = "food_record"
    id = Column(PK, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False)
    image_path = Column(String(300))
    illustration_path = Column(String(300))
    ai_raw = Column(Text)
    items_json = Column(Text)
    total_calories = Column(Numeric(8, 1), nullable=False, default=0)
    total_carbs = Column(Numeric(8, 1), nullable=False, default=0)
    total_protein = Column(Numeric(8, 1), nullable=False, default=0)
    total_fat = Column(Numeric(8, 1), nullable=False, default=0)
    meal_type = Column(String(10))
    record_time = Column(DateTime, nullable=False, default=dt.datetime.now)

    comment = relationship("FoodComment", uselist=False, back_populates="record",
                           cascade="all, delete-orphan")


class FoodComment(Base):
    __tablename__ = "food_ai_comment"
    id = Column(PK, primary_key=True, autoincrement=True)
    record_id = Column(BigInteger, ForeignKey("food_record.id", ondelete="CASCADE"), nullable=False)
    comment = Column(Text, nullable=False)
    suggestion = Column(Text)
    model = Column(String(50))
    created_at = Column(DateTime, default=dt.datetime.now)

    record = relationship("FoodRecord", back_populates="comment")


class ChatSession(Base):
    __tablename__ = "health_chat_session"
    id = Column(PK, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(100), nullable=False, default="新的咨询")
    created_at = Column(DateTime, default=dt.datetime.now)
    updated_at = Column(DateTime, default=dt.datetime.now)


class ChatMsg(Base):
    __tablename__ = "health_chat_msg"
    id = Column(PK, primary_key=True, autoincrement=True)
    session_id = Column(BigInteger, ForeignKey("health_chat_session.id", ondelete="CASCADE"), nullable=False)
    role = Column(String(10), nullable=False)
    content = Column(Text, nullable=False)
    msg_type = Column(String(20), nullable=False, default="text")
    created_at = Column(DateTime, default=dt.datetime.now)


class Collect(Base):
    __tablename__ = "collect"
    id = Column(PK, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False)
    type = Column(String(20), nullable=False)
    title = Column(String(100), nullable=False)
    content = Column(Text, nullable=False)
    ref_id = Column(BigInteger)
    created_at = Column(DateTime, default=dt.datetime.now)


class Feedback(Base):
    __tablename__ = "feedback"
    id = Column(PK, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False)
    content = Column(Text, nullable=False)
    status = Column(SmallInteger, nullable=False, default=0)
    created_at = Column(DateTime, default=dt.datetime.now)
    handled_at = Column(DateTime)


class Tag(Base):
    __tablename__ = "tag"
    id = Column(PK, primary_key=True, autoincrement=True)
    tag_name = Column(String(50), nullable=False)
    type = Column(String(20), nullable=False)
    sort = Column(Integer, nullable=False, default=0)
    enabled = Column(SmallInteger, nullable=False, default=1)


class AiTemplate(Base):
    __tablename__ = "ai_template"
    id = Column(PK, primary_key=True, autoincrement=True)
    code = Column(String(50), nullable=False)
    name = Column(String(100), nullable=False)
    system_prompt = Column(Text, nullable=False)
    user_prompt = Column(Text, nullable=False)
    updated_at = Column(DateTime, default=dt.datetime.now)


class FoodCatalog(Base):
    __tablename__ = "food_catalog"
    id = Column(PK, primary_key=True, autoincrement=True)
    name = Column(String(50), nullable=False)
    alias = Column(String(100))
    category = Column(String(20), nullable=False)
    emoji = Column(String(10))
    unit = Column(String(10), nullable=False, default="100克")
    unit_weight = Column(Numeric(8, 1), nullable=False, default=100)
    kcal = Column(Numeric(8, 1), nullable=False, default=0)
    carbs = Column(Numeric(8, 1), nullable=False, default=0)
    protein = Column(Numeric(8, 1), nullable=False, default=0)
    fat = Column(Numeric(8, 1), nullable=False, default=0)
    fiber = Column(Numeric(8, 1))
    sodium = Column(Numeric(8, 1))
    gi = Column(Integer)
    is_hot = Column(SmallInteger, nullable=False, default=0)
    note = Column(String(200))
    enabled = Column(SmallInteger, nullable=False, default=1)
    created_at = Column(DateTime, default=dt.datetime.now)


class AppChangelog(Base):
    __tablename__ = "app_changelog"
    id = Column(PK, primary_key=True, autoincrement=True)
    version = Column(String(20), nullable=False)
    title = Column(String(100), nullable=False)
    type = Column(String(20), nullable=False, default="feature")
    content = Column(Text, nullable=False)
    is_publish = Column(SmallInteger, nullable=False, default=1)
    created_at = Column(DateTime, default=dt.datetime.now)


class UserHealthState(Base):
    __tablename__ = "user_health_state"
    id = Column(PK, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False, unique=True)
    target_weight = Column(Numeric(5, 1))
    weights_json = Column(Text)
    water_json = Column(Text)
    exercises_json = Column(Text)
    checkins_json = Column(Text)
    fasting_json = Column(Text)
    active_plan_json = Column(Text)
    updated_at = Column(DateTime, default=dt.datetime.now)


class AiMealPlan(Base):
    __tablename__ = "ai_meal_plan"
    id = Column(PK, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(100), nullable=False)
    goal = Column(String(20))
    target_kcal = Column(Integer, nullable=False, default=1500)
    preferences = Column(String(300))
    days_json = Column(Text, nullable=False)
    ai_summary = Column(Text)
    model = Column(String(80))
    is_active = Column(SmallInteger, nullable=False, default=1)
    created_at = Column(DateTime, default=dt.datetime.now)
