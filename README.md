# AI 饮食识别与日常健康顾问（Diet Advisor）

> 当前版本：**v1.2.1** ｜ 日期：2026-12-14 ｜ 形态：**Windows 独立桌面版（EXE）+ Android 独立手机版（APK）**

一款面向关注体重管理与日常营养均衡人群的独立多端 AI 应用。以 **AI 拍照识餐与多模态营养分析** 为核心闭环，结合 **本地 SQLite 持久化数据库（13 张表）** 与 **模型驱动 Tool-Calling 饮食健康 Agent**，解决日常饮食「算热量麻烦、营养结构看不清、食谱难坚持」的真实痛点；严格遵守非医疗边界（不做疾病诊断、不开药、附免责声明）。

---

## 一、核心功能与 AI 能力

| 模块 | 核心功能 | AI 能力类型 |
|---|---|---|
| **AI 视觉识餐中心** | 拍照/相册识餐（2D 空间 AR 热量标签、逐项改分量自动重算、AI 对话微调、原图/卡通滤镜切换）、包装食品配料表与营养成分表红绿灯扫描（Nutri-Score A–E）、条形码查营养（Open Food Facts + NOVA 分级）、语音/文字一句话记餐 | 多模态图像识别、结构化营养推理、自然语言解析 |
| **模型驱动饮食 Agent** | 3D 伴侣机器人独立悬浮窗，内置 5 项本地数据库工具（查询今日营养、检索 65 种食物库、自主写入饮食记录、打卡饮水、汇总 7 日趋势），由大模型自主决策调用顺序与结束时机，并展示透明工具调用轨迹 | Tool-Calling 自主 Agent 闭环 |
| **体征与习惯闭环** | 复古薄荷绿半圆体重秤仪表盘与趋势折线（7天/30天/全部 + 目标线）、围度记录（腰臀比 WHR）、饮水打卡、轻断食实时计时（14:10 / 16:8 / 18:6 / 20:4）、运动消耗（MET 与香蕉趣味换算）、每日健康习惯打卡 | 结合体征上下文动态计算预算与洞察 |
| **AI 定制食谱与发现** | 按个人档案与热量预算实时生成 7 天个性化食谱、单餐 AI 智能换菜、自动去重分区买菜清单、食物扭蛋机、AI 冰箱余额大厨、65 种食物图鉴与双食物营养对比 PK | 个性化规划生成、受限预算食谱推理 |
| **深度报告与可视化** | 现状分析（BMI 彩虹仪表盘、风险分级条、8 周趋势预测）、单餐 AI 三段式点评、AI 今日实时洞察与下一餐推荐、近 7 日三大营养素折线、五维营养雷达图、28 天自律热力图、成就徽章墙、CSV 导出与高清 PNG 报告海报 | 趋势总结、结构化饮食洞察 |
| **管理后台 (`/admin/`)** | 数据看板、AI 引擎与提示词模板管理、饮食与咨询内容审核、用户启禁与密码重置、食物热量库维护、标签字典、反馈处理、更新记录双写 | AI 总开关与提示词热配置 |

---

## 二、双端安装包与 1 分钟快速体验

安装包位于 `releases/` 目录（二进制安装包已由 `.gitignore` 排除，随课程交付包或网盘一并提供）：

1. **Windows 独立桌面版**：`饮食健康顾问-Windows桌面版-v1.2.0.exe`
   - 基于 **PyWebview + 本地 FastAPI + 零配置 SQLite**，无需安装 Python 或 SQL Server，双击即开 `1280×840` 桌面专属左侧栏 + 双栏 Bento 界面。
   - 自动在 `%LOCALAPPDATA%\AIDietAdvisor\health_advisor.db` 初始化 13 张本地表、65 种标准食物库与冷启动示例餐食，关闭重开数据持久化保存。
2. **Android 独立手机版**：`饮食健康顾问-Android手机版-v1.2.0.apk`（已同步 v1.2.1 拍照与排版优化）
   - 内置原生本地 SQLite 数据库（`health_advisor_mobile.db`）、`FileProvider` 原生拍照压缩与原生 HTTPS 通道，手机端 `<768px` 自动启用专属清新青柠 UI，并将「记录」页清晰分离为 **🍽️ 饮食记录 / 💪 体征打卡 / ✨ 发现与速查** 三个即时切换分组。
3. **默认体验账号**
   - 普通用户：`demo` / `demo123`（首次使用自动弹出 3 步新手引导，支持一键导入示例餐食）
   - 管理后台：`admin` / `admin123`（`/admin/`）

---

## 三、本地源码运行步骤

### 1. 环境准备
- Python 3.10+（推荐 3.10–3.12）
- 克隆仓库并安装依赖：
  ```bash
  cd server
  pip install -r requirements.txt
  ```

### 2. 配置环境变量
将 `server/.env.example` 复制为 `server/.env`，填入你的文本/视觉 API Key：
- **零配置模式（推荐）**：保持 `DB_MODE=sqlite`，首次启动自动建表并写入种子数据，无需任何外部数据库。
- **SQL Server 模式（可选）**：设置 `DB_MODE=mssql`，并依次执行 `server/sql/01_schema.sql` → `04_v07_ai_upgrade.sql`。

### 3. 启动桌面版或本地服务
```bash
# 方式 A：启动 Windows 独立桌面窗口（PyWebview）
python desktop_app.py

# 方式 B：启动本地 FastAPI 服务（浏览器访问 http://127.0.0.1:8000/）
cd server
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

---

## 四、目录结构

```text
ai-diet-advisor/
├─ desktop_app.py              # Windows 独立桌面启动器（PyWebview + 内嵌 FastAPI + SQLite）
├─ start_server.bat            # Windows 一键启动本地服务脚本
├─ CHANGELOG.md                # 完整版本迭代记录（v0.1.0 ~ v1.2.1）
├─ README.md                   # 项目说明（本文件）
├─ releases/
│  └─ 安装说明.txt              # 双端安装包运行与验收说明
├─ server/
│  ├─ .env.example             # 环境变量模板（真实 .env 已 gitignore）
│  ├─ requirements.txt         # Python 依赖清单
│  ├─ app/
│  │  ├─ main.py               # FastAPI 入口、静态资源与统一异常处理
│  │  ├─ config.py             # SQLite / SQL Server 双模式与热配置
│  │  ├─ db.py                 # SQLAlchemy 引擎与会话管理
│  │  ├─ models.py             # 13 张业务表 ORM 定义
│  │  ├─ sqlite_init.py        # 本地 SQLite 自动建表与冷启动种子写入
│  │  ├─ seed_data.json        # 65 种标准食物库、AI 模板、标签与更新日志
│  │  ├─ security.py           # JWT + bcrypt 鉴权
│  │  ├─ ai.py                 # 视觉识别 + 文本推理 + Tool-Calling Agent 引擎
│  │  └─ routers/              # auth / records / reports / plans / chat / foods / misc / admin
│  └─ sql/                     # SQL Server 建库与增量脚本（01~04）
├─ web/                        # 双端响应式前端源码（原生 HTML/CSS/JS，支持 5 套主题）
│  ├─ index.html               # 用户端单页入口
│  ├─ css/app.css              # 双端视觉系统（含手机端防裁切与 3 分组切换）
│  ├─ js/api.js                # 统一 API 客户端
│  ├─ js/app.js                # 全模块视图、冷启动引导与异常恢复交互
│  ├─ js/cartoon.js            # Canvas 餐食图片速绘卡通滤镜
│  ├─ js/preview-shim.js       # 静态预览适配层
│  ├─ assets/foods/            # 20 张高清实拍美食与健康餐盘图
│  └─ admin/                   # Web 管理后台（/admin/）
├─ android_client/             # Android 原生端归档源码（Kotlin + Manifest + FileProvider + 脱敏模板）
└─ testdata/meal1.jpg          # 视觉识别联调测试图
```

---

## 五、本地数据库设计（13 张表）

通过 SQLAlchemy ORM 统一支持 **本地 SQLite（零配置）** 与 **SQL Server Express**：

| 序号 | 表名 | 用途 |
|---|---|---|
| 1 | `app_user` | 用户账号、bcrypt 密码、身高/体重/年龄/目标档案与角色 |
| 2 | `food_record` | 饮食记录、餐次、菜品 JSON、总热量与三大营养素、图片路径 |
| 3 | `food_ai_comment` | AI 生成的单餐三段式点评 |
| 4 | `health_chat_session` | AI 营养师与 Agent 咨询会话 |
| 5 | `health_chat_msg` | 会话多轮消息上下文 |
| 6 | `collect` | 收藏的食谱、常吃食物与咨询建议 |
| 7 | `feedback` | 用户反馈与后台处理状态 |
| 8 | `tag` | 饮食与健康标签字典 |
| 9 | `ai_template` | 可热更新的 AI 系统提示词模板 |
| 10 | `food_catalog` | 内置 65 种常见食物热量与营养成分库 |
| 11 | `app_changelog` | 前后台同步的版本更新记录 |
| 12 | `user_health_state` | 体重趋势、饮水、运动、轻断食、围度与习惯打卡同步状态 |
| 13 | `ai_meal_plan` | AI 实时定制的 7 天个性化减脂/增肌食谱 |

---

## 六、关键接口一览

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/api/auth/register` · `/api/auth/login` | 用户注册 / JWT 登录 |
| `GET` · `PUT` | `/api/profile` · `/api/health-state` | 身体档案与体征状态读写 |
| `POST` | `/api/recognize` · `/api/recognize/text` · `/api/recognize/label` | 拍照识餐 / 一句话记餐 / 配料表红绿灯扫描 |
| `GET` · `POST` · `PUT` · `DELETE` | `/api/records` | 饮食记录查询、新增、修正分量与删除 |
| `POST` | `/api/records/{id}/comment` · `/ai-refine` | AI 单餐三段式点评 / 对话微调识别结果 |
| `GET` | `/api/reports/daily` · `/daily/insight` · `/weekly` · `/heatmap` | 日报、AI 实时洞察、周报趋势与五维雷达/热力图 |
| `GET` · `POST` | `/api/plans/current` · `/plans/generate` · `/plans/{id}/swap-meal` | AI 定制 7 天食谱与单餐智能换菜 |
| `POST` | `/api/chat/agent` · `/api/chat/sessions/{id}/messages` | Tool-Calling 饮食 Agent / AI 营养师对话 |
| `POST` | `/api/ai/fridge-cook` · `/api/ai/food-compare` | AI 冰箱余额大厨 / 双食物营养对比 PK |
| `GET` | `/api/foods` · `/api/foods/barcode/{code}` | 65 种食物图鉴检索 / Open Food Facts 条形码查营养 |
| `GET` | `/api/health` | AI 引擎连通状态与总开关检测 |

---

## 七、迭代演进记录（完整 10+ 轮）

详细变更见 [CHANGELOG.md](CHANGELOG.md)：

| 版本 | 日期 | 核心迭代内容 |
|---|---|---|
| **v0.1.0–v0.3.0** | 2026-12-05 | FastAPI + 数据库基线、视觉识餐、单餐点评、日报/周报、管理后台与双写机制 |
| **v0.4.0–v0.5.0** | 2026-12-05 | 65 种内置食物库、Canvas 卡通滤镜、「食物图鉴」编辑式视觉系统 |
| **v0.6.0** | 2026-12-10 | 识别中心化移动优先首页、AR 标签、轻断食、体重趋势、修复系统代理导致的 AI 连接重置 |
| **v0.7.0** | 2026-12-10 | 彻底落实 AI 主体依赖（AI 定制食谱/换菜、今日洞察、一句话记餐、2D AR 锚点）、后台六大模块 |
| **v0.8.0–v0.9.0** | 2026-12-11 | 主题工作室、配料表红绿灯、冰箱余额大厨、食物 PK、五维雷达/热力图/海报、语音记餐、扫码查营养、BMR/TDEE、智能买菜清单 |
| **v1.0.0–v1.1.0** | 2026-12-14 | 清新青柠移动端 1:1 视觉重构、热量公式卡、体重秤表盘、食物扭蛋机、20 张高清实拍图、3D 伴侣机器人悬浮窗 |
| **v1.2.0** | 2026-12-14 | 模型驱动 Tool-Calling 饮食 Agent、冷启动 3 步引导、断网与识图失败优雅恢复、Windows EXE 与 Android APK 双端打包 |
| **v1.2.1** | 2026-12-14 | 修复 Android 拍照识别无反应（`FileProvider` + 原生拍照压缩与 HTTPS 通道）、消除移动端右侧裁切并将记录页清晰分离为 3 分组 |
