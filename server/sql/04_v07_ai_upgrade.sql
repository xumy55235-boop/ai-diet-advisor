-- ============================================================
-- v0.7.0 新增：跨端健康状态同步 + AI 个性化食谱 + 餐食 AI 插画字段 + 新增 AI 模板
-- 执行：sqlcmd -S .\SQLEXPRESS -E -C -f 65001 -i 04_v07_ai_upgrade.sql
-- 可重复执行（全部做存在性检查）
-- ============================================================
USE HealthAdvisorDB;
GO

SET NOCOUNT ON;
GO

-- 1. food_record 增加 AI 手绘插画路径（Nano Banana 生成结果持久化）
IF COL_LENGTH('dbo.food_record', 'illustration_path') IS NULL
BEGIN
    ALTER TABLE dbo.food_record ADD illustration_path NVARCHAR(300) NULL;
END
GO

-- 2. 扩展 collect 收藏类型约束，支持「常吃食物」与食物库联动
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_collect_type')
BEGIN
    ALTER TABLE dbo.collect DROP CONSTRAINT CK_collect_type;
END
GO
ALTER TABLE dbo.collect ADD CONSTRAINT CK_collect_type
    CHECK (type IN (N'饮食方案', N'健康建议', N'常吃食物'));
GO

-- 3. 跨端健康数据同步表（体重曲线 / 饮水 / 运动 / 轻断食 / 今日计划）
IF OBJECT_ID(N'dbo.user_health_state', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.user_health_state (
        id               BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_user_health_state PRIMARY KEY,
        user_id          BIGINT        NOT NULL,
        target_weight    DECIMAL(5,1)  NULL,
        weights_json     NVARCHAR(MAX) NULL,
        water_json       NVARCHAR(MAX) NULL,
        exercises_json   NVARCHAR(MAX) NULL,
        checkins_json    NVARCHAR(MAX) NULL,
        fasting_json     NVARCHAR(MAX) NULL,
        active_plan_json NVARCHAR(MAX) NULL,
        updated_at       DATETIME2     NOT NULL CONSTRAINT DF_health_state_updated DEFAULT SYSDATETIME(),
        CONSTRAINT FK_health_state_user FOREIGN KEY (user_id) REFERENCES dbo.app_user(id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX UX_health_state_user ON dbo.user_health_state(user_id);
END
GO

-- 4. AI 个性化食谱表（替代静态食谱数组，严格由 AI 按用户档案与偏好生成）
IF OBJECT_ID(N'dbo.ai_meal_plan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ai_meal_plan (
        id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ai_meal_plan PRIMARY KEY,
        user_id     BIGINT        NOT NULL,
        title       NVARCHAR(100) NOT NULL,
        goal        NVARCHAR(20)  NULL,
        target_kcal INT           NOT NULL CONSTRAINT DF_meal_plan_kcal DEFAULT 1500,
        preferences NVARCHAR(300) NULL,
        days_json   NVARCHAR(MAX) NOT NULL,
        ai_summary  NVARCHAR(MAX) NULL,
        model       NVARCHAR(80)  NULL,
        is_active   TINYINT       NOT NULL CONSTRAINT DF_meal_plan_active DEFAULT 1,
        created_at  DATETIME2     NOT NULL CONSTRAINT DF_meal_plan_created DEFAULT SYSDATETIME(),
        CONSTRAINT FK_meal_plan_user FOREIGN KEY (user_id) REFERENCES dbo.app_user(id) ON DELETE CASCADE
    );
    CREATE INDEX IX_meal_plan_user_time ON dbo.ai_meal_plan(user_id, created_at DESC);
END
GO

-- 5. 新增 AI 提示词模板：AI 7 天个性化食谱 & AI 今日洞察与下一餐推荐
IF NOT EXISTS (SELECT 1 FROM dbo.ai_template WHERE code = N'meal_plan')
INSERT INTO dbo.ai_template (code, name, system_prompt, user_prompt) VALUES (
N'meal_plan',
N'AI 7天个性化食谱定制',
N'你是一名专业的日常营养配餐顾问，只提供健康饮食搭配方案，不做疾病诊断，不提供药物、保健品处方或医疗建议。
请根据用户身体档案、健康目标、饮食偏好/忌口与近期饮食摘要，为其量身生成一套 7 天中式日常可执行食谱，严格只输出一个 JSON 对象，不要输出 Markdown 代码块或任何额外解释。
JSON 格式必须为：
{
  "title": "食谱名称（如：高蛋白控糖中式减脂7日方案）",
  "target_kcal": 每日目标热量整数,
  "summary": "120字以内的配餐思路与执行要点（末尾附：本内容仅为饮食参考，不能替代医生面诊。）",
  "days": [
    {
      "day": 1,
      "tag": "当日主题（4-6字，如：高蛋白稳糖日）",
      "kcal": 当日总热量整数,
      "carbs": 碳水克数整数,
      "protein": 蛋白质克数整数,
      "fat": 脂肪克数整数,
      "meals": [
        {"type": "早", "meal": "早餐", "emoji": "🥣", "name": "餐名", "kcal": 热量整数, "carbs": 碳水克数, "protein": 蛋白克数, "fat": 脂肪克数, "items": ["食材1 克数", "食材2 克数"], "reason": "一句话搭配理由"},
        {"type": "午", "meal": "午餐", "emoji": "🍗", "name": "餐名", "kcal": 热量整数, "carbs": 碳水克数, "protein": 蛋白克数, "fat": 脂肪克数, "items": ["食材1 克数", "食材2 克数"], "reason": "一句话搭配理由"},
        {"type": "加餐", "meal": "加餐", "emoji": "🍎", "name": "餐名", "kcal": 热量整数, "carbs": 碳水克数, "protein": 蛋白克数, "fat": 脂肪克数, "items": ["食材1 克数"], "reason": "一句话搭配理由"},
        {"type": "晚", "meal": "晚餐", "emoji": "🐟", "name": "餐名", "kcal": 热量整数, "carbs": 碳水克数, "protein": 蛋白克数, "fat": 脂肪克数, "items": ["食材1 克数", "食材2 克数"], "reason": "一句话搭配理由"}
      ]
    }
  ]
}
要求：days 数组必须完整包含第 1 到第 7 天；食材贴近中国家常菜、食堂或轻食常见食材，克数明确；严格避开用户注明的忌口食材。',
N'用户档案：{profile}
参考每日目标热量：{target_kcal} 千卡
饮食偏好与忌口：{preferences}
近 7 日实际饮食摘要：{week}
请生成 7 天个性化食谱 JSON。'
);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.ai_template WHERE code = N'daily_insight')
INSERT INTO dbo.ai_template (code, name, system_prompt, user_prompt) VALUES (
N'daily_insight',
N'AI 今日实时洞察与下一餐推荐',
N'你是日常饮食结构分析助手，不做疾病诊断、不开药、不给剂量。
请根据用户档案、今日已摄入餐食、剩余热量、饮水与运动消耗，输出严格 JSON 对象（不要输出代码块或多余文字）：
{
  "headline": "18字以内的今日饮食结构核心判断",
  "insight": "80字以内的具体营养素与习惯观察（引用真实已摄入数据，不编造）",
  "next_meal": {
    "meal_type": "建议的下一餐次（早/午/晚/加餐）",
    "recommend_title": "推荐搭配名称",
    "items": ["具体食物与克数1", "具体食物与克数2", "具体食物与克数3"],
    "est_kcal": 预计千卡整数,
    "est_protein": 预计蛋白质克数,
    "why": "50字以内推荐理由（说明如何补齐今日营养缺口）"
  },
  "hydration_move_tip": "40字以内的饮水与轻量活动建议",
  "disclaimer": "本内容仅为饮食参考，不能替代医生面诊。"
}',
N'用户档案：{profile}
今日饮食汇总：{daily_summary}
今日餐食明细：{meals_detail}
今日饮水与运动：{health_today}
当前时间段：{time_hint}
请输出今日实时洞察与下一餐推荐 JSON。'
);
GO

PRINT N'v0.7.0 数据库升级完成';
GO

-- 6. 写入 v0.7.0 后台更新记录（与仓库 CHANGELOG.md 双写同步）
IF NOT EXISTS (SELECT 1 FROM dbo.app_changelog WHERE version = N'v0.7.0')
INSERT INTO dbo.app_changelog (version, title, type, content, is_publish, created_at)
VALUES (
  N'v0.7.0',
  N'多模型 AI 引擎（接入 Gemini 4 & Nano Banana）+ AI 定制食谱 + 2D 空间 AR 识别 + 跨端同步 + 后台六大模块',
  N'feature',
  N'1. 多模型协同引擎：在豆包视觉 + DeepSeek 基础上新增接入 Google Gemini 4 全模态（图文一体识别与推理）及 Nano Banana 餐食手绘插画生成，支持在线切换与连通性自检。
2. 全面 AI 主体驱动：移除静态写死食谱与提示语，升级为 AI 动态定制 7 天食谱与单餐换菜、AI 一句话记餐、识别结果 AI 对话微调、AI 今日实时饮食洞察与下一餐推荐。
3. 识别与报告升级：真实 2D 坐标锚定 AR 标签、本餐营养均衡分、三模态图片预览；周报新增近 7 日三大营养素多折线趋势图。
4. 跨端 SQL Server 同步：体重、饮水、运动、轻断食与定制食谱全量上云互通；管理后台补齐数据看板、内容审核、AI 模板、标签字典、用户启禁等完整六大模块。',
  1,
  SYSDATETIME()
);
GO
