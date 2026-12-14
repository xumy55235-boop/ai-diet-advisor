package com.xumingyang.diet_advisor

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class LocalDietDbHelper(ctx: Context) : SQLiteOpenHelper(ctx, "health_advisor_mobile.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE IF NOT EXISTS kv_store (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at INTEGER)")
        db.execSQL("CREATE TABLE IF NOT EXISTS food_record (id INTEGER PRIMARY KEY AUTOINCREMENT, meal_type TEXT, items_json TEXT, calories REAL, carbs REAL, protein REAL, fat REAL, record_date TEXT, record_time TEXT)")
        db.execSQL("CREATE TABLE IF NOT EXISTS user_profile (id INTEGER PRIMARY KEY, json_data TEXT)")
        db.execSQL("CREATE TABLE IF NOT EXISTS health_state (id INTEGER PRIMARY KEY, json_data TEXT)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

    fun putKv(k: String, v: String) {
        val cv = ContentValues().apply {
            put("k", k)
            put("v", v)
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.insertWithOnConflict("kv_store", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getKv(k: String): String {
        readableDatabase.rawQuery("SELECT v FROM kv_store WHERE k=?", arrayOf(k)).use { c ->
            return if (c.moveToFirst()) c.getString(0) else ""
        }
    }
}

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var dbHelper: LocalDietDbHelper
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingCameraFile: File? = null
    private var pendingNativePhotoMode: String? = null
    private var lastPhotoDataUrl: String = ""
    private val httpResults = ConcurrentHashMap<String, String>()
    private val ioExecutor = Executors.newCachedThreadPool()

    private val FILE_CHOOSER_REQ = 1001
    private val NATIVE_CAMERA_REQ = 1002
    private val CAMERA_PERM_REQ = 2002

    inner class AndroidDietBridge {
        @JavascriptInterface
        fun saveState(key: String, json: String): Boolean {
            dbHelper.putKv(key, json)
            return true
        }

        @JavascriptInterface
        fun loadState(key: String): String {
            return dbHelper.getKv(key)
        }

        @JavascriptInterface
        fun getPlatform(): String = "android-native-sqlite"

        @JavascriptInterface
        fun takePhoto(mode: String) {
            runOnUiThread {
                launchNativeCamera(mode.ifEmpty { "meal" })
            }
        }

        @JavascriptInterface
        fun consumeLastPhoto(): String {
            val out = lastPhotoDataUrl
            lastPhotoDataUrl = ""
            return out
        }

        @JavascriptInterface
        fun httpPostAsync(reqId: String, urlStr: String, apiKey: String, bodyJson: String) {
            ioExecutor.execute {
                val res = JSONObject()
                var conn: HttpURLConnection? = null
                try {
                    val u = URL(urlStr)
                    conn = (u.openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 25_000
                        readTimeout = 90_000
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                        if (apiKey.isNotEmpty()) {
                            setRequestProperty("Authorization", "Bearer $apiKey")
                        }
                    }
                    conn.outputStream.use { os ->
                        os.write(bodyJson.toByteArray(Charsets.UTF_8))
                        os.flush()
                    }
                    val code = conn.responseCode
                    val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
                    val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    res.put("ok", code in 200..299)
                    res.put("status", code)
                    res.put("text", text)
                } catch (e: Exception) {
                    res.put("ok", false)
                    res.put("status", 0)
                    res.put("error", e.message ?: e.javaClass.simpleName)
                } finally {
                    conn?.disconnect()
                }
                httpResults[reqId] = res.toString()
                val safeId = JSONObject.quote(reqId)
                runOnUiThread {
                    if (this@MainActivity::webView.isInitialized) {
                        webView.evaluateJavascript("window.__onAndroidHttpDone && window.__onAndroidHttpDone($safeId);", null)
                    }
                }
            }
        }

        @JavascriptInterface
        fun consumeHttpResult(reqId: String): String {
            return httpResults.remove(reqId) ?: ""
        }
    }

    private fun createCameraOutput(): Pair<File, Uri> {
        val dir = File(cacheDir, "camera").apply { if (!exists()) mkdirs() }
        val file = File(dir, "meal_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", file)
        return Pair(file, uri)
    }

    private fun buildCameraIntent(uri: Uri): Intent {
        return Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, uri)
            clipData = ClipData.newRawUri("", uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
    }

    private fun launchNativeCamera(mode: String) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            pendingNativePhotoMode = mode
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA), CAMERA_PERM_REQ)
            return
        }
        try {
            val (file, uri) = createCameraOutput()
            pendingCameraFile = file
            pendingCameraUri = uri
            pendingNativePhotoMode = mode
            val camIntent = buildCameraIntent(uri)
            startActivityForResult(camIntent, NATIVE_CAMERA_REQ)
        } catch (e: Exception) {
            pendingNativePhotoMode = null
            notifyJsPhoto(mode, false, "无法启动相机：${e.message ?: "请检查相机权限"}")
        }
    }

    private fun notifyJsPhoto(mode: String, ok: Boolean, errMsg: String = "") {
        val m = JSONObject.quote(mode)
        val e = JSONObject.quote(errMsg)
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__onAndroidPhoto && window.__onAndroidPhoto($m, $ok, $e);", null)
            }
        }
    }

    private fun compressFileToDataUrl(file: File, maxSide: Int = 1024, quality: Int = 82): String {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        var sample = 1
        val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
        if (maxDim > maxSide) {
            while (maxDim / (sample * 2) >= maxSide) {
                sample *= 2
            }
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        var bmp = BitmapFactory.decodeFile(file.absolutePath, opts)
            ?: throw IllegalStateException("无法读取拍摄的照片")

        // 修正手机相机 EXIF 旋转角度
        val rot = try {
            when (ExifInterface(file.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
        } catch (_: Exception) { 0f }

        val scale = if (maxOf(bmp.width, bmp.height) > maxSide) {
            maxSide.toFloat() / maxOf(bmp.width, bmp.height).toFloat()
        } else 1f

        if (rot != 0f || scale < 1f) {
            val mat = Matrix().apply {
                if (scale < 1f) postScale(scale, scale)
                if (rot != 0f) postRotate(rot)
            }
            val transformed = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, mat, true)
            if (transformed != bmp) bmp.recycle()
            bmp = transformed
        }

        val baos = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.JPEG, quality, baos)
        bmp.recycle()
        val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
        return "data:image/jpeg;base64,$b64"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        dbHelper = LocalDietDbHelper(this)

        // 全面屏适配：消除上下黑边 + 挖孔/刘海屏支持 + 清新青柠状态栏与纯白导航栏
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
        window.statusBarColor = Color.parseColor("#E5F8C3")
        window.navigationBarColor = Color.parseColor("#FFFFFF")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility =
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        }

        // 请求相机与麦克风权限（用于拍照识餐与语音记餐）
        val perms = arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
        val need = perms.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (need.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, need.toTypedArray(), 2001)
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#F4F7F4"))
            fitsSystemWindows = true
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#F4F7F4"))
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            overScrollMode = View.OVER_SCROLL_NEVER
        }
        root.addView(webView)
        setContentView(root)

        val ws: WebSettings = webView.settings
        ws.javaScriptEnabled = true
        ws.domStorageEnabled = true
        ws.databaseEnabled = true
        // 关键：1:1 自适应手机屏幕宽度，无需手动缩放
        ws.useWideViewPort = true
        ws.loadWithOverviewMode = true
        ws.setSupportZoom(false)
        ws.builtInZoomControls = false
        ws.displayZoomControls = false
        ws.textZoom = 100
        ws.layoutAlgorithm = WebSettings.LayoutAlgorithm.TEXT_AUTOSIZING
        ws.allowFileAccess = true
        @Suppress("DEPRECATION")
        ws.allowFileAccessFromFileURLs = true
        @Suppress("DEPRECATION")
        ws.allowUniversalAccessFromFileURLs = true
        ws.mediaPlaybackRequiresUserGesture = false
        ws.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW

        webView.addJavascriptInterface(AndroidDietBridge(), "AndroidDietDB")
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                request?.grant(request.resources)
            }

            override fun onShowFileChooser(
                vw: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback
                return try {
                    val (file, uri) = createCameraOutput()
                    pendingCameraFile = file
                    pendingCameraUri = uri
                    val cameraIntent = buildCameraIntent(uri)

                    val galleryIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "image/*"
                    }
                    if (fileChooserParams?.isCaptureEnabled == true &&
                        ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                    ) {
                        startActivityForResult(cameraIntent, FILE_CHOOSER_REQ)
                    } else {
                        val chooser = Intent.createChooser(galleryIntent, "选择餐食照片或拍照").apply {
                            putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(cameraIntent))
                        }
                        startActivityForResult(chooser, FILE_CHOOSER_REQ)
                    }
                    true
                } catch (e: Exception) {
                    fileChooserCallback = null
                    false
                }
            }
        }

        // 加载打包在 APK 本地的手机端 v1.2.1 界面（<768px 自动启用 1:1 手机端专属 UI）
        webView.loadUrl("file:///android_asset/web/index.html")
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == CAMERA_PERM_REQ) {
            val mode = pendingNativePhotoMode ?: "meal"
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                launchNativeCamera(mode)
            } else {
                pendingNativePhotoMode = null
                notifyJsPhoto(mode, false, "未授予相机权限，请在系统设置中允许拍照或改用「相册选图」")
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)

        if (requestCode == NATIVE_CAMERA_REQ) {
            val mode = pendingNativePhotoMode ?: "meal"
            pendingNativePhotoMode = null
            if (resultCode != RESULT_OK) {
                notifyJsPhoto(mode, false, "")
                return
            }
            val file = pendingCameraFile
            ioExecutor.execute {
                try {
                    val dataUrl = when {
                        file != null && file.exists() && file.length() > 0 -> compressFileToDataUrl(file)
                        data?.extras?.get("data") is Bitmap -> {
                            val bmp = data.extras!!.get("data") as Bitmap
                            val baos = ByteArrayOutputStream()
                            bmp.compress(Bitmap.CompressFormat.JPEG, 85, baos)
                            "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                        }
                        else -> throw IllegalStateException("未获取到拍摄照片，请重试或改用相册选图")
                    }
                    lastPhotoDataUrl = dataUrl
                    notifyJsPhoto(mode, true, "")
                } catch (e: Exception) {
                    notifyJsPhoto(mode, false, e.message ?: "处理照片失败")
                }
            }
            return
        }

        if (requestCode == FILE_CHOOSER_REQ) {
            val cb = fileChooserCallback
            fileChooserCallback = null
            if (cb == null) return
            if (resultCode == RESULT_OK) {
                val singleUri = data?.data
                if (singleUri != null) {
                    cb.onReceiveValue(arrayOf(singleUri))
                    return
                }
                val clip = data?.clipData
                if (clip != null && clip.itemCount > 0) {
                    cb.onReceiveValue(arrayOf(clip.getItemAt(0).uri))
                    return
                }
                val camFile = pendingCameraFile
                val camUri = pendingCameraUri
                if (camFile != null && camFile.exists() && camFile.length() > 0 && camUri != null) {
                    cb.onReceiveValue(arrayOf(camUri))
                    return
                }
                val thumb = data?.extras?.get("data") as? Bitmap
                if (thumb != null && camFile != null && camUri != null) {
                    try {
                        FileOutputStream(camFile).use { fos ->
                            thumb.compress(Bitmap.CompressFormat.JPEG, 90, fos)
                        }
                        cb.onReceiveValue(arrayOf(camUri))
                        return
                    } catch (_: Exception) {}
                }
            }
            cb.onReceiveValue(null)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (this::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }
}
