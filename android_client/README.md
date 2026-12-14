# Android 客户端原生源码说明

本目录归档了 **AI 饮食识别与日常健康顾问（Android 手机版 APK）** 的核心原生源码（脱敏版，不包含任何真实 API Key）：

- `app/src/main/kotlin/com/xumingyang/diet_advisor/MainActivity.kt`
  - 原生本地 SQLite 数据库 `LocalDietDbHelper`（`health_advisor_mobile.db`，含 `kv_store` / `food_record` / `user_profile` / `health_state` 四张表）
  - 全面屏状态栏与导航栏适配、动态申请相机与麦克风权限
  - `FileProvider` + `MediaStore.EXTRA_OUTPUT` 相机拍照支持 + 原生桥接 `AndroidDietDB.takePhoto`（自动校正 EXIF 旋转并压缩至 ≤1024px JPEG）
  - 原生后台 HTTPS 请求通道 `AndroidDietDB.httpPostAsync`（规避 WebView `file://` CORS 限制，支持 90 秒视觉识别超时）
- `app/src/main/AndroidManifest.xml` 与 `app/src/main/res/xml/file_paths.xml`
  - 权限声明、FileProvider 配置与 Android 11+ `<queries>` 相机/相册查询声明
- `app/src/main/assets/web/js/android-shim.js`
  - Android 端本地 SQLite 与实时多模态 AI 适配层（打包进 APK 时放置为 `preview-shim.js`）
- `app/src/main/assets/web/js/android_cfg.example.js`
  - 脱敏配置模板（打包前复制为 `android_cfg.js` 并填入个人 API Key 与 `seed_data.json` 中的食物库）

> 移动端与桌面端共用仓库根目录 `web/` 下的 UI 源码，通过 `<768px` 响应式断点与移动端专属 3 分组切换栏实现双端差异化体验。
