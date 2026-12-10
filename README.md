# AI 饮食识别与日常健康顾问

按《项目开发蓝图》推进的本地全栈实现。已完成 **M1（骨架 + 登录 + 库表）**、**M2（拍照识别 + 记录 + 单餐评语 + 日报/周报 + 健康咨询）**，并迭代到 **v0.6.0**：以 AI 拍照识别为中心的移动优先首页、四项体征、体重趋势、轻断食、食物图鉴、7 天减脂食谱；AI 营养师退居辅助功能。

## 一、现在能跑什么

- 注册 / 登录（JWT，bcrypt 存口令）
- 拍照或相册上传 → 豆包视觉识别菜品、分量、热量与三大营养素 → 结果可逐项改分量并自动重算
- 记录落库（SQL Server），按天/按周聚合
- 单餐 AI 点评（三段式：结构评价 / 值得保持 / 调整建议），固定附免责声明
- 健康咨询（会话 + 历史上下文 + 近 7 日饮食摘要）作为辅助功能，命中医疗越界表述自动改写为安全回答
- 体重记录与趋势（近 7 天 / 30 天 / 全部，含目标线，同步到用户档案）
- 饮水打卡（8 杯 / 2000ml）、运动记录（MET × 体重估算消耗）、轻断食（14:10 / 16:8 / 18:6 / 20:4，空腹与进食窗口）
- 食物图鉴：65 种食物按分类浏览、搜索、营养构成与一键加入今日
- 7 天减脂食谱：每日四餐、食材与热量、单餐记入今日、设为今日计划
- 收藏、反馈、标签字典
- 双端差异化布局：手机（底部五 Tab + 中央识别按钮）/ 桌面（左侧栏 + 两栏）

## 二、目录

```
ai-diet-advisor/
├─ server/                  FastAPI 后端
│  ├─ app/
│  │  ├─ main.py            入口（挂载 API / 上传目录 / 网页）
│  │  ├─ config.py          读取 server/.env
│  │  ├─ db.py              SQLAlchemy + pyodbc
│  │  ├─ models.py          9 张表的 ORM 映射
│  │  ├─ security.py        JWT + bcrypt
│  │  ├─ ai.py              视觉（方舟）与文本（DeepSeek）适配
│  │  └─ routers/           auth / records / reports / chat / misc
│  ├─ sql/01_schema.sql     建库建表建索引
│  ├─ sql/02_seed.sql       管理员、演示用户、标签、AI 模板
│  ├─ sql/03_features.sql   食物热量库（65 种）+ 更新记录表
│  ├─ uploads/              用户上传原图（按月分目录）
│  └─ .env                  本机配置（含 Key，勿外传）
├─ web/                     网页预览（原生 HTML/CSS/JS，无构建）
│  ├─ admin/                管理后台（/admin/）
│  └─ js/cartoon.js         上传图片卡通化（Canvas 平滑 + 色阶 + 墨线）
├─ testdata/meal1.jpg       联调用餐食图
└─ start_server.bat         一键启动
```

## 三、启动

1. 建库（只需一次）：
   ```
   cd server\sql
   sqlcmd -S .\SQLEXPRESS -E -C -f 65001 -i 01_schema.sql
   sqlcmd -S .\SQLEXPRESS -E -C -f 65001 -i 02_seed.sql
   sqlcmd -S .\SQLEXPRESS -E -C -f 65001 -i 03_features.sql
   ```
2. 启动服务：双击 `start_server.bat`，或
   ```
   cd server
   python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
   ```
3. 浏览器打开 http://127.0.0.1:8000/ ，管理后台 http://127.0.0.1:8000/admin/

账号：`demo / demo123`（普通用户）、`admin / admin123`（管理员）。

## 四、接口一览

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /api/auth/register · /api/auth/login | 注册 / 登录 |
| GET·PUT | /api/profile | 档案读写 |
| POST | /api/recognize | 上传图片识别（multipart，字段 file） |
| GET·POST·PUT·DELETE | /api/records | 记录列表 / 手动录入 / 修正 / 删除 |
| POST | /api/records/{id}/comment | 生成单餐点评 |
| GET | /api/reports/daily · /api/reports/weekly | 日报 / 周报 |
| GET | /api/reports/weekly/summary | AI 周总结 |
| GET·POST·DELETE | /api/chat/sessions | 咨询会话 |
| POST | /api/chat/sessions/{id}/messages | 发消息并取三段式回答 |
| GET·POST·DELETE | /api/collects | 收藏 |
| POST | /api/feedback | 反馈 |
| GET | /api/tags | 标签字典 |
| GET | /api/foods · /api/foods/hot · /api/foods/categories | 食物热量库搜索 / 热门 / 分类 |
| GET | /api/changelogs | 更新记录（前台可见） |
| GET·POST·PUT·DELETE | /api/admin/foods · /api/admin/changelogs | 管理后台：食物库与更新记录维护 |
| GET | /api/admin/stats · /users · /feedbacks | 管理后台：概览、用户、反馈 |
| GET | /api/health | 模型连通状态 |

统一返回：`{ "code": 0, "message": "ok", "data": ... }`；业务错误码 1001 参数 / 1002 未登录 / 1003 权限 / 1004 不存在 / 2001 超时 / 2002 AI 异常 / 3001 服务器错误。

## 五、AI 通道

- 视觉：火山方舟（豆包）`ARK_VISION_MODEL`，OpenAI 兼容接口，图片压缩到 1024、JPEG 85 后 base64 传入，要求只返回 JSON。
- 文本：DeepSeek `deepseek-chat`，用于单餐点评、周总结、健康咨询。
- 失败即报错，不返回编造结果；评语与咨询固定附免责声明。
- **直连**：httpx 关闭 `trust_env`。Windows 全局代理会重置方舟连接（WinError 10054），关闭后识别恢复正常；若部署环境必须走代理，可在 `server/app/ai.py` 中单独传入 `proxy=`。

## 六、Flutter 工具链（已装）

| 组件 | 位置 / 版本 | 状态 |
|---|---|---|
| Flutter SDK | `D:\dev\flutter`，3.50.2 stable | ✅ `flutter doctor` 通过 |
| Dart | 3.14.2（随 SDK） | ✅ |
| Android SDK | `D:\dev\android-sdk`，platform 35/36、build-tools 35/36、platform-tools | ✅ Android toolchain 通过 |
| JDK | 17（Microsoft OpenJDK） | ✅ |
| Chrome | 已有 | ✅ Web 调试可用 |
| VS Build Tools（Desktop C++） | 未安装 | ❌ 安装器引擎报“未指定的错误”（42/3/87），需修复 Installer 或换机 |
| Windows 开发者模式 | 已开启（注册表 AllowDevelopmentWithoutDevLicense=1） | ✅ |
| Android 出包 | app-debug.apk 151MB | ✅ 已跑通 `flutter build apk --debug` |

已生成 Flutter 工程：`client/`（junction 指向 `D:\dev\diet_advisor_client`）。

**为什么工程在 D 盘**：Gradle / CMake / Kotlin 在中文路径下会分别报错（`Non-ASCII path`、CMake file-api `MalformedJsonException`、增量缓存 `.tab` 关闭失败），所以 Flutter 工程必须放在纯 ASCII 路径。工作区里的 `client` 是指向 D 盘的目录联接，编辑照常。

构建 APK 的环境变量与命令（缺一不可）：

```
PUB_HOSTED_URL=https://pub.flutter-io.cn
FLUTTER_STORAGE_BASE_URL=https://storage.flutter-io.cn
ANDROID_HOME=ANDROID_SDK_ROOT=D:\dev\android-sdk
JAVA_HOME=C:\Program Files\Microsoft\jdk-17.0.21.102-hotspot
TEMP=TMP=D:\dev\tmp                 # 用户目录含中文，VS/CMake 需要 ASCII 临时目录
GRADLE_USER_HOME=D:\dev\gradle_home # 避免 Gradle 缓存在中文路径下产生非法 JSON
cd D:\dev\diet_advisor_client
flutter build apk --debug
```

产物：`D:\dev\diet_advisor_client\build\app\outputs\flutter-apk\app-debug.apk`（已复制到 `dist/app-debug.apk`，151MB，debug 包）。

**已绕过的坑**：
- `android/ gradle.properties` 增加 `android.overridePathCheck=true` 与 `kotlin.incremental=false`。
- Gradle 发行版改走腾讯镜像（`mirrors.cloud.tencent.com`），否则 services.gradle.org 下载失败。
- 移除了 `shared_preferences`：它 2.5.5 依赖 `jni`，而 `jni` 的 CMake 构建在 Windows 上会触发 AGP 的 JSON 解析缺陷。登录态先改用文件存储（`path_provider`）或后续锁定旧版 `shared_preferences`。

环境变量（用户级，已写入）：
`PUB_HOSTED_URL=https://pub.flutter-io.cn`、`FLUTTER_STORAGE_BASE_URL=https://storage.flutter-io.cn`、
`ANDROID_HOME=ANDROID_SDK_ROOT=D:\dev\android-sdk`、`GRADLE_USER_HOME=D:\dev\gradle_home`、
PATH 追加 `D:\dev\flutter\bin` 等。

Windows EXE 仍缺 VS 生成工具：本机 VS Installer 引擎报“未指定的错误”（退出码 42 / 3 / 87），已尝试 bootstrapper 与 setup.exe 的静默/被动安装、ASCII 临时目录，均失败。需要修复 VS Installer 或换一台机器安装「使用 C++ 的桌面开发」工作负载。

## 七、v0.4.0—v0.6.0 新增能力

### 1. 内置食物热量库
- 表 `food_catalog`，65 种常见食物（主食 / 蛋白质 / 蔬菜 / 水果 / 家常菜 / 饮品 / 零食），字段含每 100 克热量、碳水、蛋白质、脂肪、膳食纤维、钠、GI、默认份量。
- 首页「热量速查」支持关键词搜索（名称 / 别名 / 分类）、热门快捷标签，点「加入今日」按默认份量直接落一条记录。
- 数据参考《中国食物成分表》常见值，仅作参考；管理员可在后台增删改。

### 2. 卡通化界面
- 设计参考（全网检索后落地）：Bento Bunny 的圆润吉祥物、Yazio 的薄荷强调色与浅色舞台、Google Health / Headspace 的奶油米白底与马卡龙数据卡、Foodify 的简洁食物插画、手绘涂鸦贴纸风。
- 具体实现：奶油米白底 `#fbf7ef` + 低透明度手绘涂鸦底纹；马卡龙纸卡（薄荷 / 奶油黄 / 蜜桃）；24px 大圆角与柔和阴影；原创「小食」碗仔吉祥物（SVG，带描边、腮红、嫩芽）；漂浮动效 9—13 秒缓动，避免生硬。
- 双端一致：手机底部悬浮圆角 Tab，桌面前左侧栏，同一套变量。

### 3. 图片卡通化（手机端同样生效）
- `web/js/cartoon.js`：三遍盒式平滑 → 9 级色阶压缩 → 轻微提饱和与暖调 → Sobel 边缘墨线，输出「画出来」的效果；保留「原图 / 卡通」切换。
- 纯前端 Canvas 实现，不上传额外图片、不增加接口耗时。

### 4. 管理后台与更新记录双写
- `http://127.0.0.1:8000/admin/`：概览、食物热量库维护、更新记录维护、用户列表、反馈处理。
- 更新记录同时写入仓库 `CHANGELOG.md` 与数据库 `app_changelog`，前台「我的设置 → 更新记录」可查看。

### 5. v0.5.0「食物图鉴」视觉系统
- 参考个人作品集的编辑式排版与材质层次，并在以下方面进一步升级：奶油纸感底色、植物学线稿背景、章节编号（01/02）+ 英文小标、Bahnschrift 数字与衬线斜体点缀、发丝分隔线。
- 首屏：圆形插画舞台 + 环绕滚动英文 + 漂浮数据卡 + 桌面端鼠标视差；吉祥物与手绘贴纸保持亲和力。
- 组件：纸卡双层虚线边框、内高光、逐级入场动画、数字滚动、悬停抬升；报告 / 历史 / 设置统一为「章节头 + 数据条 + 纸卡」结构。
- 保持移动端一致的悬浮 Tab 与单列 Bento，不牺牲可读性。

### 6. v0.6.0「一拍即食」识别中心
- 首页第一视觉层级是深绿色 AI 拍照识别卡：照片 + 扫描框 + AR 菜品标签 + 拍照/相册入口；热量环、四项体征、今日记录与热量速查都围绕识别展开。
- AI 营养师改为辅助：桌面侧栏、手机底部 Tab 与首页辅助卡均标注「辅助」，文案强调「识别和记录之后再看整体」。
- 新增轻断食卡与浮层（方案、开始时间、进度环、进食窗口）；体重浮层新增趋势图与目标线；运动浮层显示每个项目的预计消耗。
- 新增食物图鉴页与 7 天减脂食谱页，手机端在首页提供三宫格入口，桌面端进入左侧栏；识别结果页增加 AR 标签与「这一餐的结构」摘要。
- 手机端细节：底部五 Tab 与中央悬浮识别按钮、安全区适配、区块标题两行排版、浮层按钮不换行、操作后保持滚动位置。

## 八、已知限制 / 下一步

- 管理后台（M6）已提供基础版（食物库 / 更新记录 / 用户 / 反馈），更细的运营统计待补。
- Flutter 客户端界面尚未迁移（只有骨架）；后端 API 已按可复用方式设计。
- 周报暂为热量趋势 + AI 总结，营养素趋势图待补。
- 电脑端 EXE 仍受 VS 生成工具安装失败阻塞。

## 九、迭代记录

| 日期 | 里程碑 | 内容 |
|---|---|---|
| 2026-12-05 | M1 | 建库建表、种子数据、FastAPI 骨架、JWT 登录、档案、网页登录页 |
| 2026-12-05 | M2 | 视觉识别接通、记录落库与修正、单餐点评、日报/周报、健康咨询、收藏/反馈、双端布局 |
| 2026-12-05 | M0-工具链 | Flutter 3.50.2 + Android SDK 36 + JDK17 安装完成；开发者模式开启；VS 安装器报错未解决 |
| 2026-12-05 | M0-出包 | Flutter 工程迁至 `D:\dev\diet_advisor_client`，绕过中文路径与 jni/CMake 缺陷，`app-debug.apk` 构建成功 |
| 2026-12-05 | v0.2.0 | 代码纳入 GitHub 私有仓库，建立 `.gitignore` 与 `CHANGELOG.md` |
| 2026-12-05 | v0.3.0 | Web 管理后台（概览 / 食物库 / 更新记录 / 用户 / 反馈） |
| 2026-12-05 | v0.4.0 | 内置 65 种食物热量库与首页速查；卡通化界面改版（奶油底 + 马卡龙纸卡 + 手绘涂鸦 + 原创吉祥物）；上传图片卡通化；历史记录可编辑；更新记录双写 |
| 2026-12-05 | v0.5.0 | 食物图鉴视觉系统：编辑式章节排版、植物学线稿与纸感、圆形插画舞台与环绕文字、数据条、Bento 布局、鼠标视差与数字滚动；报告/历史/设置统一升级 |
| 2026-12-10 | v0.6.0 | 识别中心化移动优先首页、AR 标签与结构摘要、四项体征、体重趋势、轻断食、食物图鉴、7 天减脂食谱、AI 营养师辅助化；修复系统代理导致的 AI 连接重置 |
