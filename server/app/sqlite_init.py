# -*- coding: utf-8 -*-
"""独立桌面版本地 SQLite 自动建表与初始种子数据写入（零外部数据库依赖）。"""
import datetime as dt
import json
from pathlib import Path

from . import config, security
from .db import Base, SessionLocal, engine
from .models import AiTemplate, AppChangelog, FoodCatalog, FoodRecord, Tag, User


def ensure_sqlite_ready():
    if config.DB_MODE != "sqlite":
        return
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        # 1. 默认演示用户与管理员账号
        demo = db.query(User).filter(User.account == "demo").first()
        if not demo:
            demo = User(
                account="demo",
                password_hash=security.hash_password("demo123"),
                nickname="演示用户",
                height=170,
                weight=65.0,
                age=22,
                goal="减脂",
                role="user",
                status=1,
            )
            db.add(demo)
        if not db.query(User).filter(User.account == "admin").first():
            db.add(User(
                account="admin",
                password_hash=security.hash_password("admin123"),
                nickname="系统管理员",
                role="admin",
                status=1,
            ))
        db.commit()
        db.refresh(demo)

        # 2. 导入 65 种标准食物库、AI 提示词模板、标签与版本更新记录
        seed_path = Path(__file__).resolve().parent / "seed_data.json"
        if seed_path.exists():
            seed = json.loads(seed_path.read_text(encoding="utf-8"))
            if db.query(FoodCatalog).count() == 0:
                for f in seed.get("foods", []):
                    db.add(FoodCatalog(**f, enabled=1))
            if db.query(AiTemplate).count() == 0:
                for t in seed.get("templates", []):
                    db.add(AiTemplate(**t))
            if db.query(Tag).count() == 0:
                for tg in seed.get("tags", []):
                    db.add(Tag(**tg, enabled=1))
            if db.query(AppChangelog).count() == 0:
                for c in seed.get("changelogs", []):
                    db.add(AppChangelog(**c, is_publish=1))
            db.commit()

        # 3. 冷启动示例记录（避免新用户第一次打开看到空白页）
        if db.query(FoodRecord).filter(FoodRecord.user_id == demo.id).count() == 0:
            items = [
                {"name": "白米饭", "portion": 150, "unit": "克", "calories": 174, "carbs": 38.9, "protein": 3.9, "fat": 0.5},
                {"name": "番茄炒蛋", "portion": 175, "unit": "克", "calories": 180, "carbs": 8.4, "protein": 9.6, "fat": 11.2},
                {"name": "青菜冬瓜汤", "portion": 220, "unit": "克", "calories": 42, "carbs": 5.5, "protein": 2.9, "fat": 0.5},
            ]
            db.add(FoodRecord(
                user_id=demo.id,
                image_path=None,
                items_json=json.dumps(items, ensure_ascii=False),
                total_calories=396,
                total_carbs=52.8,
                total_protein=16.4,
                total_fat=12.2,
                meal_type="午",
                record_time=dt.datetime.now(),
            ))
            db.commit()
    finally:
        db.close()
