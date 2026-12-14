/* AI 饮食识别与日常健康顾问 · 用户端逻辑（v0.7.0）
   核心视觉与交互：AI 拍照识别为中心（2D 空间 AR 标签 + AI 对话微调 + Nano Banana 手绘插画），
   全面 AI 驱动（AI 定制 7 天食谱与智能换菜、AI 一句话记餐、AI 实时洞察、AI 营养师辅助），跨端 SQL Server 同步。 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const round = (n, d = 0) => Number(n || 0).toFixed(d);
const mediaSrc = (p) => {
  if (!p) return "";
  return /^(data:|blob:|https?:|file:|\/)/i.test(p) ? p : "/" + p;
};
function dataUrlToFile(dataUrl, filename = "meal.jpg") {
  const arr = String(dataUrl).split(",");
  const mime = (arr[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
  const bstr = atob(arr[1] || "");
  let n = bstr.length;
  const u8 = new Uint8Array(n);
  while (n--) u8[n] = bstr.charCodeAt(n);
  return new File([u8], filename, { type: mime });
}

const state = {
  view: "home",
  homeSubTab: "diet", // 手机端记录页分组：diet(饮食记录) / vitals(体征打卡) / discover(发现与速查)
  selectedDate: null, // YYYY-MM-DD，null 表示今日
  daily: null,
  dailyInsight: null,
  insightDate: null,
  weekly: null,
  sessions: [],
  sid: null,
  lastRecord: null,
  reportTab: "daily",
  authMode: "login",
  profile: null,
  chatPrompt: "",
  aiHealth: null,
  currentPlan: null,
  planDay: 0,
  collectFilter: "",
  historyMealFilter: "",
  historyQuery: "",
  fastTimer: null,
};

const MEAL = ["早", "午", "晚", "加餐"];
const HEALTH_PREFIX = "ha_health_";

const isoOf = (d) =>
  d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const todayISO = () => isoOf(new Date());
const activeDateISO = () => state.selectedDate || todayISO();

function toast(msg) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.remove("show"), 2600);
}

function loading(on, text = "AI 正在识别…", sub = "多模态引擎正在拆解菜品与营养结构") {
  $("#loadingText").textContent = text;
  $("#loadingSub").textContent = sub;
  $("#loading").classList.toggle("hidden", !on);
}

function guessMeal() {
  const h = new Date().getHours();
  if (h < 10) return "早";
  if (h < 15) return "午";
  if (h < 21) return "晚";
  return "加餐";
}

function openSheet(html, wide = false) {
  const sheet = $("#sheet"), body = $("#sheetBody");
  body.classList.toggle("wide", !!wide);
  body.innerHTML = html;
  sheet.classList.remove("hidden");
  return {
    sheet,
    body,
    close: () => {
      sheet.classList.add("hidden");
      body.classList.remove("wide");
    },
  };
}

/* ---------------- 跨端健康数据（本地缓存 + SQL Server 云端同步） ---------------- */
function healthKey() {
  const uid = API.user?.id || API.user?.account || "guest";
  return HEALTH_PREFIX + uid;
}

function loadHealth() {
  try {
    const v = JSON.parse(localStorage.getItem(healthKey()) || "null");
    if (v && typeof v === "object") {
      return { weights: [], water: {}, exercises: {}, checkins: [], fasting: { plan: "16:8", start: null }, plan: null, ...v };
    }
  } catch (e) { }
  return { weights: [], water: {}, exercises: {}, checkins: [], fasting: { plan: "16:8", start: null }, plan: null };
}

function saveHealth(h, syncRemote = true) {
  localStorage.setItem(healthKey(), JSON.stringify(h));
  if (syncRemote && API.token) {
    API.saveHealthState(h).catch(() => { });
  }
}

async function pullRemoteHealth() {
  if (!API.token) return;
  try {
    const remote = await API.healthState();
    const local = loadHealth();
    const merged = {
      weights: (remote.weights && remote.weights.length) ? remote.weights : (local.weights || []),
      targetWeight: remote.targetWeight || local.targetWeight || null,
      water: { ...(local.water || {}), ...(remote.water || {}) },
      exercises: { ...(local.exercises || {}), ...(remote.exercises || {}) },
      checkins: Array.from(new Set([...(local.checkins || []), ...(remote.checkins || [])])).sort().slice(-120),
      fasting: (remote.fasting && remote.fasting.start) ? remote.fasting : (local.fasting || remote.fasting || { plan: "16:8", start: null }),
      plan: remote.plan || local.plan || null,
    };
    localStorage.setItem(healthKey(), JSON.stringify(merged));
    // 若本地有旧数据尚未上云，首次合并后回写数据库
    if ((!remote.weights || !remote.weights.length) && merged.weights.length) {
      API.saveHealthState(merged).catch(() => { });
    }
  } catch (e) { }
}

function touchHealth(h) {
  const t = todayISO();
  if (!Array.isArray(h.checkins)) h.checkins = [];
  if (!h.checkins.includes(t)) {
    h.checkins.push(t);
    h.checkins = h.checkins.slice(-120);
    return true;
  }
  return false;
}

function calcStreak(h) {
  const set = new Set(h.checkins || []);
  let n = 0;
  const d = new Date();
  while (set.has(isoOf(d))) {
    n += 1;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

function weightSeries(h) {
  return (h.weights || []).filter((x) => x && Number(x.weight) > 0).sort((a, b) => a.date.localeCompare(b.date));
}

/* ---------------- AI 引擎状态刷新与工作台（用户端隐藏底层供应商/模型名） ---------------- */
function providerShortName(p) {
  if (!p || p === "none") return "未就绪";
  return "AI 智能引擎";
}

async function refreshAiStatus() {
  try {
    const h = await API.health();
    state.aiHealth = h;
    const ok = h.master_enabled && h.vision_ready && h.text_ready;
    const partial = h.master_enabled && (h.vision_ready || h.text_ready);
    const label = !h.master_enabled
      ? "AI 服务已暂停"
      : ok
        ? "AI 引擎就绪"
        : partial
          ? "AI 部分就绪"
          : "AI 待配置";

    if ($("#sideStatus")) $("#sideStatus").textContent = label;
    if ($("#topEngineLabel")) $("#topEngineLabel").textContent = label;
    ["#sideDot", "#topDot"].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.classList.toggle("warn", !ok && partial);
      el.classList.toggle("off", !ok && !partial);
    });
    const banner = $("#aiOfflineBanner");
    if (banner) banner.classList.toggle("hidden", ok);
    return h;
  } catch (e) {
    return null;
  }
}

async function openAiEngineModal() {
  const h = (await refreshAiStatus()) || state.aiHealth || {};
  const vReady = !!h.vision_ready;
  const tReady = !!h.text_ready;

  const { close } = openSheet(`
    <div class="sheet-head">
      <div>
        <span class="kicker">AI ENGINE STATUS · 智能健康服务状态</span>
        <h3>AI 智能服务状态与自检</h3>
      </div>
      <button class="sheet-x" id="engClose">×</button>
    </div>
    <p class="hint" style="text-align:left;margin:8px 0 14px">
      系统内置 <b>AI 视觉识别通道</b>（拍餐食、扫配料表）与 <b>AI 营养推理通道</b>（定制食谱、冰箱配餐、食物对比、营养师咨询），全链路实时提供健康参考。
    </p>

    <div class="engine-status-grid" style="grid-template-columns:repeat(2,1fr)">
      <div class="eng-stat ${vReady ? "ok" : "off"}">
        <span class="kicker">VISION · 视觉识图通道</span>
        <b>AI 视觉识别引擎</b>
        <small>${vReady ? "运行正常 · 已就绪" : "服务未就绪"}</small>
      </div>
      <div class="eng-stat ${tReady ? "ok" : "off"}">
        <span class="kicker">NUTRITION · 营养推理通道</span>
        <b>AI 营养分析引擎</b>
        <small>${tReady ? "运行正常 · 已就绪" : "服务未就绪"}</small>
      </div>
    </div>

    <div class="probe-row" style="margin-top:16px">
      <button class="btn sm ghost" data-probe="ark">检测视觉识图通道</button>
      <button class="btn sm ghost" data-probe="deepseek">检测营养分析通道</button>
      <span id="probeMsg" class="muted" style="align-self:center"></span>
    </div>

    <div class="row" style="margin-top:16px;gap:10px">
      <button class="btn primary block" id="engCancel">我知道了</button>
    </div>
  `, true);

  $("#engClose").onclick = close;
  $("#engCancel").onclick = close;

  $$("[data-probe]").forEach((b) => b.onclick = async () => {
    const p = b.dataset.probe;
    const label = p === "ark" ? "视觉识图通道" : "营养分析通道";
    $("#probeMsg").textContent = `正在检测${label}…`;
    try {
      await API.probeAi(p);
      $("#probeMsg").textContent = `✅ ${label}响应正常`;
    } catch (e) {
      $("#probeMsg").textContent = `❌ ${e.message}`;
    }
  });
}

/* ---------------- 登录 ---------------- */
function bindAuth() {
  $$("#auth .tab").forEach((b) => b.onclick = () => {
    state.authMode = b.dataset.mode;
    $$("#auth .tab").forEach((x) => x.classList.toggle("active", x === b));
    $("#nickField").style.display = state.authMode === "register" ? "" : "none";
    $("#authSubmit").textContent = state.authMode === "register" ? "注册并登录" : "登录";
    $("#authHint").style.display = state.authMode === "register" ? "none" : "";
  });
  $("#authForm").onsubmit = async (e) => {
    e.preventDefault();
    $("#authErr").textContent = "";
    const acc = $("#acc").value.trim(), pwd = $("#pwd").value, nick = $("#nick").value.trim();
    try {
      const data = state.authMode === "register"
        ? await API.register(acc, pwd, nick || acc)
        : await API.login(acc, pwd);
      API.setAuth(data.token, data.user);
      await enterApp();
      toast("欢迎回来，" + data.user.nickname);
    } catch (err) { $("#authErr").textContent = err.message; }
  };
}

/* ---------------- 框架 ---------------- */
async function enterApp() {
  $("#auth").classList.add("hidden");
  $("#shell").classList.remove("hidden");
  $("#uname").textContent = API.user?.nickname || "";
  $("#avatar").textContent = (API.user?.nickname || "U").slice(0, 1);
  const now = new Date();
  $("#tbDate").textContent = String(now.getMonth() + 1).padStart(2, "0") + "." + String(now.getDate()).padStart(2, "0");
  $("#tbWeek").textContent = "周" + "日一二三四五六"[now.getDay()];
  bindNav();
  initRobotFloat();
  refreshAiStatus();
  API.profile().then((p) => { state.profile = p; }).catch(() => { });
  await pullRemoteHealth();
  const start = new URLSearchParams(location.search).get("v");
  go(["home", "food", "plan", "report", "chat", "history", "collect", "settings"].includes(start) ? start : "home");
  setTimeout(maybeShowOnboarding, 500);
}

function bindNav() {
  $$("[data-view]").forEach((a) => a.onclick = (e) => { e.preventDefault(); go(a.dataset.view); });
  $("#btnUploadTop").onclick = () => pickImage(false);
  if ($("#tabScan")) $("#tabScan").onclick = () => pickImage(true);
  $("#avatar").onclick = () => go("settings");
  if ($("#btnSideEngine")) $("#btnSideEngine").onclick = openAiEngineModal;
  if ($("#btnTopEngine")) $("#btnTopEngine").onclick = openAiEngineModal;
  if ($("#btnBannerEngine")) $("#btnBannerEngine").onclick = openAiEngineModal;
  if ($("#btnTheme")) $("#btnTheme").onclick = openThemeModal;
  if ($("#labelInput")) {
    $("#labelInput").onchange = async (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      loading(true, "AI 正在解读配料表与营养成分表…", "提取能量、糖、钠、添加剂并评定 Nutri-Score 红绿灯等级");
      try {
        const res = await API.recognizeLabel(f);
        loading(false);
        openLabelResultSheet(res);
      } catch (err) {
        loading(false);
        toast(err.message || "配料表识别失败");
      }
    };
  }
}

function go(view) {
  if (state.fastTimer) { clearInterval(state.fastTimer); state.fastTimer = null; }
  state.view = view;
  $$(".side-nav a,.tabbar a").forEach((a) => {
    const match = a.dataset.view === view || (view === "settings" && a.dataset.view === "me") || (view === "me" && a.dataset.view === "settings");
    a.classList.toggle("active", match);
  });
  const titles = {
    home: ["今日饮食", "AI RECOGNIZE & DAILY"],
    food: ["食物图鉴", "FOOD ATLAS · 识别补充"],
    plan: ["AI 定制食谱", "PERSONALIZED AI MEAL PLAN"],
    report: ["饮食报告", "DAILY & WEEKLY REPORT"],
    chat: ["AI 营养师", "AUXILIARY NUTRITIONIST"],
    history: ["历史记录", "MEAL HISTORY"],
    collect: ["我的收藏", "SAVED & FAVORITES"],
    settings: ["我的设置", "PROFILE & AI ENGINE"],
    me: ["我的设置", "PROFILE & AI ENGINE"],
  };
  const t = titles[view] || titles.home;
  $("#pageTitle").textContent = t[0];
  $("#pageKicker").textContent = t[1];
  $("#pageSub").textContent = "";
  const map = {
    home: viewHomeV6,
    food: viewFoodLibrary,
    plan: viewMealPlan,
    report: viewReport,
    chat: viewChat,
    history: viewHistory,
    collect: viewCollect,
    settings: viewSettings,
    me: viewSettings,
  };
  (map[view] || viewHomeV6)();
}

async function refreshHome() {
  const y = window.scrollY;
  await viewHomeV6();
  window.scrollTo(0, y);
}

/* ---------------- 图片选择与 AI 识别（拍照 / 相册 / AI 一句话记餐） ---------------- */
async function recognizeLabelFile(f) {
  loading(true, "AI 正在解读配料表与营养成分表…", "提取能量、糖、钠、添加剂并评定 Nutri-Score 红绿灯等级");
  try {
    const res = await API.recognizeLabel(f);
    loading(false);
    openLabelResultSheet(res);
  } catch (err) {
    loading(false);
    toast(err.message || "配料表识别失败");
  }
}

window.__onAndroidPhoto = function (mode, ok, errMsg) {
  if (!ok) {
    if (errMsg) toast(errMsg);
    return;
  }
  try {
    const dataUrl = window.AndroidDietDB && window.AndroidDietDB.consumeLastPhoto ? window.AndroidDietDB.consumeLastPhoto() : "";
    if (!dataUrl || !dataUrl.startsWith("data:image")) {
      return toast("未获取到拍摄照片，请重试或改用相册选图");
    }
    const file = dataUrlToFile(dataUrl, `meal_${Date.now()}.jpg`);
    if (mode === "label") recognizeLabelFile(file);
    else recognizeFile(file);
  } catch (e) {
    toast("处理照片失败：" + (e.message || "请重试"));
  }
};

function pickImage(useCamera = false) {
  if (useCamera && window.AndroidDietDB && typeof window.AndroidDietDB.takePhoto === "function") {
    window.AndroidDietDB.takePhoto("meal");
    return;
  }
  const input = useCamera ? ($("#camInput") || $("#fileInput")) : $("#fileInput");
  input.value = "";
  input.onchange = () => {
    const f = input.files && input.files[0];
    if (!f) return;
    const isImg = !f.type || f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|bmp)$/i.test(f.name || "");
    if (!isImg) return toast("请选择图片文件");
    if (f.size > 30 * 1024 * 1024) return toast("图片超过 30MB，请压缩后重试");
    recognizeFile(f);
  };
  input.click();
}

async function recognizeFile(file) {
  const url = URL.createObjectURL(file);
  loading(true, "AI 正在识别这一餐…", "AI 视觉引擎正在拆解菜品、估算分量与三大营养素，识别后可自由修正");
  const t0 = Date.now();
  try {
    const data = await API.recognize(file, guessMeal());
    state.lastRecord = data.record;
    state.dailyInsight = null;
    loading(false);
    renderResult(data.record, url, data.note);
    toast(`识别完成（用时 ${Math.max(1, Math.round((Date.now() - t0) / 1000))} 秒）`);
  } catch (err) {
    loading(false);
    // 断网或识别失败时不丢弃用户已选照片，提供友好异常恢复卡片（重试 / 改用文字记餐 / 手动补录）
    const { close } = openSheet(`
      <div class="sheet-head">
        <div><span class="kicker">RECOVERY · 识别异常处理</span><h3>⚠️ 拍照识别暂时未成功</h3></div>
        <button class="sheet-x" id="rfX">×</button>
      </div>
      <div style="display:flex;gap:14px;align-items:center;margin-top:12px">
        <img src="${esc(url)}" alt="已选餐食照片" style="width:88px;height:88px;border-radius:16px;object-fit:cover;border:1px solid var(--line);flex:none"/>
        <div class="err-recover-card" style="margin:0;flex:1">
          <b>${esc(err.message || "网络连接失败或图片不够清晰")}</b>
          <div>已为你保留这张餐食照片，不会丢失操作进度。你可以直接重试，或切换文字/图鉴快速补录。</div>
          <div class="erc-actions">
            <button class="btn sm primary" id="rfRetry">🔄 重新识别这张照片</button>
            <button class="btn sm ghost" id="rfText">🎙️ 改用语音/文字记餐</button>
            <button class="btn sm ghost" id="rfAtlas">🥗 去食物图鉴补录</button>
          </div>
        </div>
      </div>
    `, true);
    $("#rfX").onclick = () => { URL.revokeObjectURL(url); close(); };
    $("#rfRetry").onclick = () => { URL.revokeObjectURL(url); close(); recognizeFile(file); };
    $("#rfText").onclick = () => { URL.revokeObjectURL(url); close(); openTextRecognizeSheet(); };
    $("#rfAtlas").onclick = () => { URL.revokeObjectURL(url); close(); go("food"); };
  }
}

function openTextRecognizeSheet() {
  const curMeal = guessMeal();
  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">AI NATURAL LANGUAGE LOG</span><h3>✨ AI 一句话记餐</h3></div>
      <button class="sheet-x" id="trClose">×</button>
    </div>
    <p class="hint" style="text-align:left;margin:8px 0 12px">
      忘了拍照片？直接用自然语言描述你刚吃了什么，AI 会自动拆解菜品、估算克数与三大营养素。
    </p>
    <div class="row" style="align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap">
      <span class="muted">餐次</span>
      <div class="seg" id="trMeal">${MEAL.map((m) => `<button type="button" data-m="${m}" class="${m === curMeal ? "on" : ""}">${m}</button>`).join("")}</div>
    </div>
    <label class="field">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
        <span style="margin:0">吃了什么</span>
        <button type="button" class="voice-btn" id="trVoice">🎙️ 语音说餐食</button>
      </div>
      <textarea id="trDesc" rows="3" placeholder="例如：中午在食堂吃了半碗白米饭、一份番茄炒蛋、几块清蒸鲈鱼，还喝了一杯无糖豆浆"></textarea>
    </label>
    <div class="chips" id="trExamples" style="margin-top:6px;margin-bottom:14px">
      <button type="button" data-ex="早餐吃了一碗燕麦粥、两个水煮蛋和一杯无糖热豆浆">🥣 燕麦+水煮蛋+豆浆</button>
      <button type="button" data-ex="午餐吃了150克香煎鸡胸肉、半碗杂粮饭和一盘蒜蓉西兰花">🍗 鸡胸杂粮减脂餐</button>
      <button type="button" data-ex="下午茶喝了一杯三分糖去冰拿铁，吃了一小包25克每日坚果">☕ 拿铁+每日坚果</button>
    </div>
    <div class="row" style="gap:10px">
      <button class="btn primary block" id="trRun">交由 AI 拆解并记餐</button>
      <button class="btn ghost" id="trCancel">取消</button>
    </div>
  `);
  $("#trClose").onclick = close;
  $("#trCancel").onclick = close;
  $$("#trMeal button").forEach((b) => b.onclick = () => {
    $$("#trMeal button").forEach((x) => x.classList.toggle("on", x === b));
  });
  $$("#trExamples button").forEach((b) => b.onclick = () => {
    $("#trDesc").value = b.dataset.ex;
    $("#trDesc").focus();
  });
  // Web Speech API 原生中文语音输入（参考开源项目 NutriNutri 语音记餐思路）
  let recObj = null;
  $("#trVoice").onclick = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast("当前浏览器暂不支持语音识别，建议使用 Chrome / Edge");
    if (recObj) { recObj.stop(); return; }
    recObj = new SR();
    recObj.lang = "zh-CN";
    recObj.continuous = false;
    recObj.interimResults = true;
    const btn = $("#trVoice");
    btn.classList.add("recording");
    btn.textContent = "⏹ 正在聆听（点击停止）";
    const baseTxt = $("#trDesc").value.trim();
    recObj.onresult = (ev) => {
      const spoken = Array.from(ev.results).map((r) => r[0].transcript).join("");
      $("#trDesc").value = (baseTxt ? baseTxt + "，" : "") + spoken;
    };
    recObj.onerror = () => toast("语音识别未捕获到清晰声音，请重试");
    recObj.onend = () => {
      recObj = null;
      btn.classList.remove("recording");
      btn.textContent = "🎙️ 语音说餐食";
    };
    recObj.start();
  };
  $("#trRun").onclick = async () => {
    const desc = $("#trDesc").value.trim();
    if (desc.length < 2) return toast("请先描述吃了什么");
    const meal = $("#trMeal .on")?.dataset.m || curMeal;
    close();
    loading(true, "AI 正在解析餐食描述…", "正在估算克数、热量与三大营养素");
    try {
      const res = await API.recognizeText(desc, meal);
      state.dailyInsight = null;
      loading(false);
      renderResult(res.record, null, res.note);
      toast("AI 解析完成，可核对并微调分量");
    } catch (e) {
      loading(false);
      toast(e.message);
    }
  };
}

/* ---------------- 识别结果页（2D 空间 AR 标签 + AI 对话微调 + Nano Banana 插画） ---------------- */
function renderResult(rec, localUrl, note) {
  $("#pageTitle").textContent = "AI 识别结果";
  $("#pageKicker").textContent = "AI RECOGNITION RESULT";
  let currentRec = rec;
  let items = (rec.items || []).map((it, i) => ({ ...it, _i: i, _base: Math.max(1, Number(it.portion) || 100) }));
  const photoUrl = localUrl || mediaSrc(rec.image_path);
  let illustUrl = mediaSrc(rec.illustration_path);
  const meta = rec.ai_meta || {};
  const score = meta.health_score || 82;

  const arTagsHtml = (arr) =>
    arr.slice(0, 6).map((it, i) => {
      const ax = Number(it.anchor_x) || [24, 74, 28, 72, 50, 50][i % 6];
      const ay = Number(it.anchor_y) || [24, 38, 70, 74, 22, 78][i % 6];
      return `<span class="rec-tag anchored" style="left:${ax}%;top:${ay}%" title="${esc(it.name)} ${round(it.portion)}${esc(it.unit || "g")}">
        <i>0${i + 1}</i><b>${esc(it.name)}</b><em>${round(it.calories)} kcal</em>
      </span>`;
    }).join("");

  $("#view").innerHTML = `
    <div class="card">
      <div class="rec-head">
        ${photoUrl ? `
        <div class="rec-media ${illustUrl ? "illust" : "photo"}" id="recMedia">
          <img id="recImg" class="layer-photo" src="${esc(photoUrl)}" alt="餐食照片" />
          <canvas id="recCanvas" class="layer-cartoon"></canvas>
          <img id="recIllustImg" class="layer-illust ${illustUrl ? "" : "hidden"}" src="${esc(illustUrl)}" alt="Nano Banana AI 插画" />
          <div class="rec-ar" id="recArLayer">${arTagsHtml(items)}</div>
          <button class="ar-toggle" id="btnToggleAr" title="显示/隐藏 AR 标签">AR 标签</button>
          <div class="media-seg" id="mediaSeg">
            <button data-t="photo" class="${!illustUrl ? "on" : ""}">原图</button>
            <button data-t="cartoon">速绘滤镜</button>
            <button data-t="illust" class="${illustUrl ? "on" : ""}">✨ AI 手绘插画</button>
          </div>
        </div>` : `
        <div class="rec-text-badge">
          <div class="rtb-icon">✨</div>
          <b>AI 语义记餐</b>
          <small>AI 营养估算</small>
          <button class="btn sm ghost" id="btnGenTextIllust" style="margin-top:8px">✨ 生成餐食插画</button>
        </div>`}

        <div style="flex:1;min-width:0">
          <div class="row" style="justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
            <div>
              <span class="kicker">DISH SNAPSHOT · AI 视觉识别</span>
              <h3 style="margin:3px 0 0;font-size:19px">${esc(meta.dish_title || items.map((x) => x.name).slice(0, 3).join(" · ") || "AI 识别餐食")}</h3>
            </div>
            <div class="score-pill" title="AI 营养均衡度评估">
              <span>均衡分</span><b>${score}</b>
            </div>
          </div>
          ${meta.quick_take ? `<p class="rec-quick-take">“${esc(meta.quick_take)}”</p>` : ""}
          <div class="rec-total">
            <div><b id="tKcal">${round(rec.total.calories)}</b><div class="muted">总热量 kcal</div></div>
            <div><b id="tC">${round(rec.total.carbs, 1)}</b><div class="muted">碳水 g</div></div>
            <div><b id="tP">${round(rec.total.protein, 1)}</b><div class="muted">蛋白质 g</div></div>
            <div><b id="tF">${round(rec.total.fat, 1)}</b><div class="muted">脂肪 g</div></div>
          </div>
          <div style="margin-top:14px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <span class="muted">用餐时段</span>
            <div class="seg" id="mealSeg">${MEAL.map((m) => `<button data-m="${m}" class="${m === (rec.meal_type || guessMeal()) ? "on" : ""}">${m}</button>`).join("")}</div>
            <span class="pill" style="margin-left:auto">${esc(note || meta.note || "AI 估算，仅供参考")}</span>
          </div>
        </div>
      </div>

      <!-- AI 对话微调栏 -->
      <div class="ai-refine-bar">
        <span class="refine-tag">✨ AI 对话微调</span>
        <input id="refineInput" placeholder="有出入？直接告诉 AI，如：米饭只吃了半碗、汤里还有50g瘦肉、少油清炒…" />
        <button class="btn sm primary" id="btnAiRefine">AI 重新核算</button>
      </div>
    </div>

    <div class="card rec-insight" style="margin-top:16px">
      <div class="rec-insight-head">
        <div><span class="kicker">NUTRITION STRUCTURE</span><h3>这一餐的营养拆解</h3></div>
        <button class="btn sm ghost" id="btnAddExtraItem">＋ 补加漏识食物</button>
      </div>
      <div class="rec-chips" id="recChips">
        ${items.map((it) => `<span>${esc(it.name)} <b>${round(it.calories)}</b> kcal ${it.gi_level ? `<i>${esc(it.gi_level)}</i>` : ""} ${it.health_tag ? `<em>${esc(it.health_tag)}</em>` : ""}</span>`).join("")}
      </div>
      <div class="item-row head" style="margin-top:14px"><span>食物名称</span><span>分量(g)</span><span>热量</span><span class="hide-m">碳水</span><span class="hide-m">蛋白质</span><span></span></div>
      <div id="itemList">${items.map(itemRow).join("")}</div>
      <div class="row" style="margin-top:18px;gap:10px;flex-wrap:wrap">
        <button class="btn primary" id="btnSave">确认保存这一餐</button>
        <button class="btn ghost" id="btnComment">保存并生成 AI 三段点评</button>
        <button class="btn ghost" id="btnCancel">返回今日首页</button>
      </div>
    </div>`;

  const updateTotals = (arr) => {
    const t = arr.reduce((a, x) => {
      a.calories += Number(x.calories) || 0;
      a.carbs += Number(x.carbs) || 0;
      a.protein += Number(x.protein) || 0;
      a.fat += Number(x.fat) || 0;
      return a;
    }, { calories: 0, carbs: 0, protein: 0, fat: 0 });
    $("#tKcal").textContent = round(t.calories);
    $("#tC").textContent = round(t.carbs, 1);
    $("#tP").textContent = round(t.protein, 1);
    $("#tF").textContent = round(t.fat, 1);
    if ($("#recArLayer")) $("#recArLayer").innerHTML = arTagsHtml(arr);
    if ($("#recChips")) {
      $("#recChips").innerHTML = arr.map((it) =>
        `<span>${esc(it.name)} <b>${round(it.calories)}</b> kcal ${it.gi_level ? `<i>${esc(it.gi_level)}</i>` : ""} ${it.health_tag ? `<em>${esc(it.health_tag)}</em>` : ""}</span>`
      ).join("");
    }
  };

  const bindRows = () => {
    $$("#itemList input.portion-inp").forEach((inp) => {
      inp.oninput = () => {
        const i = Number(inp.dataset.i);
        const it = items[i];
        const p = Math.max(1, Number(inp.value) || 1);
        const k = p / Math.max(1, it._base);
        it.portion = p;
        it.calories = Number(round(it.calories * k, 1));
        it.carbs = Number(round(it.carbs * k, 1));
        it.protein = Number(round(it.protein * k, 1));
        it.fat = Number(round(it.fat * k, 1));
        it._base = p;
        const row = inp.closest(".item-row");
        row.children[2].textContent = round(it.calories) + " kcal";
        row.children[3].textContent = round(it.carbs, 1);
        row.children[4].textContent = round(it.protein, 1);
        updateTotals(items);
      };
    });
    $$("#itemList .del").forEach((b) => b.onclick = () => {
      if (items.length <= 1) return toast("至少保留一项食物");
      items.splice(Number(b.dataset.i), 1);
      rerenderRows();
    });
  };

  const rerenderRows = () => {
    $("#itemList").innerHTML = items.map(itemRow).join("");
    bindRows();
    updateTotals(items);
  };

  bindRows();
  if (photoUrl) setupMediaSwitcher(photoUrl, currentRec.id, (newPath) => { illustUrl = "/" + newPath; });
  if ($("#btnGenTextIllust")) {
    $("#btnGenTextIllust").onclick = async () => {
      loading(true, "AI 正在手绘餐食插画…", "正在生成清新食物图鉴风格水彩插画");
      try {
        const r = await API.illustrateRecord(currentRec.id);
        loading(false);
        toast("AI 餐食插画已生成！");
        renderResult(r.record, "/" + r.illustration_path, note);
      } catch (e) {
        loading(false);
        toast(e.message);
      }
    };
  }

  if ($("#btnToggleAr")) {
    $("#btnToggleAr").onclick = () => {
      $("#recArLayer")?.classList.toggle("hidden");
      $("#btnToggleAr").classList.toggle("off");
    };
  }

  $$("#mealSeg button").forEach((b) => b.onclick = () => {
    $$("#mealSeg button").forEach((x) => x.classList.toggle("on", x === b));
  });

  $("#btnAddExtraItem").onclick = () => {
    const { close } = openSheet(`
      <div class="sheet-head"><div><span class="kicker">ADD ITEM</span><h3>补加一项食物</h3></div><button class="sheet-x" id="addItX">×</button></div>
      <div class="form-grid" style="margin-top:12px">
        <label class="field"><span>食物名称</span><input id="exName" placeholder="如：水煮蛋 / 清炒时蔬" /></label>
        <label class="field"><span>分量（克）</span><input id="exPortion" type="number" value="100" min="1" /></label>
        <label class="field"><span>热量（kcal）</span><input id="exKcal" type="number" value="120" min="0" /></label>
        <label class="field"><span>蛋白质（g）</span><input id="exProt" type="number" step="0.1" value="8" min="0" /></label>
        <label class="field"><span>碳水（g）</span><input id="exCarb" type="number" step="0.1" value="10" min="0" /></label>
        <label class="field"><span>脂肪（g）</span><input id="exFat" type="number" step="0.1" value="4" min="0" /></label>
      </div>
      <p class="hint" style="text-align:left;margin:6px 0 12px">提示：不知道热量？也可以直接用上方的「✨ AI 对话微调」输入食物名，让 AI 自动算营养！</p>
      <div class="row" style="gap:10px"><button class="btn primary block" id="exConfirm">加入本餐</button></div>
    `);
    $("#addItX").onclick = close;
    $("#exConfirm").onclick = () => {
      const nm = $("#exName").value.trim();
      if (!nm) return toast("请输入食物名");
      const p = Math.max(1, Number($("#exPortion").value) || 100);
      items.push({
        name: nm,
        portion: p,
        _base: p,
        unit: "克",
        calories: Number($("#exKcal").value) || 0,
        protein: Number($("#exProt").value) || 0,
        carbs: Number($("#exCarb").value) || 0,
        fat: Number($("#exFat").value) || 0,
      });
      close();
      rerenderRows();
    };
  };

  const runAiRefine = async () => {
    const instruction = $("#refineInput").value.trim();
    if (instruction.length < 2) return toast("请输入需要微调的说明，例如：米饭只吃了半碗");
    const clean = items.map(({ _i, _base, ...rest }) => rest);
    loading(true, "AI 正在按你的说明重新核算营养…", instruction);
    try {
      const res = await API.refineRecord(currentRec.id, instruction, clean);
      loading(false);
      toast("AI 已更新本餐明细");
      renderResult(res.record, localUrl, res.note);
    } catch (e) {
      loading(false);
      toast(e.message);
    }
  };
  $("#btnAiRefine").onclick = runAiRefine;
  $("#refineInput").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); runAiRefine(); } };

  const save = async (thenComment) => {
    const meal = $("#mealSeg .on")?.dataset.m || guessMeal();
    const clean = items.map(({ _i, _base, ...rest }) => rest);
    loading(true, "正在保存这一餐…", "");
    try {
      await API.updateRecord(currentRec.id, { items: clean, meal_type: meal });
      state.dailyInsight = null;
      loading(false);
      toast("餐食记录已保存");
      if (thenComment) {
        await generateAndShowComment(currentRec.id, () => go("report"));
        return;
      }
      go("home");
    } catch (e) {
      loading(false);
      toast(e.message);
    }
  };
  $("#btnSave").onclick = () => save(false);
  $("#btnComment").onclick = () => save(true);
  $("#btnCancel").onclick = () => go("home");
}

function itemRow(it, i) {
  return `<div class="item-row">
    <span style="font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.name)}</span>
    <input class="portion-inp" type="number" min="1" step="10" value="${round(it.portion)}" data-i="${i}" />
    <span>${round(it.calories)} kcal</span>
    <span class="hide-m">${round(it.carbs, 1)}</span>
    <span class="hide-m">${round(it.protein, 1)}</span>
    <button class="del" data-i="${i}" title="移除">×</button>
  </div>`;
}

async function generateAndShowComment(recordId, onAfterClose) {
  loading(true, "AI 正在撰写三段式营养点评…", "结合你的身体档案与今日已摄入结构分析");
  try {
    const c = await API.comment(recordId);
    loading(false);
    showComment(c, onAfterClose);
  } catch (e) {
    loading(false);
    toast(e.message);
  }
}

function showComment(c, onAfterClose) {
  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">AI MEAL EVALUATION · AI 营养点评</span><h3>单餐 AI 营养点评</h3></div>
      <button class="sheet-x" id="cmtX">×</button>
    </div>
    <div class="cmt-body">${esc(c.comment)}\n\n${esc(c.suggestion || "")}</div>
    <div class="row" style="margin-top:16px;gap:10px">
      <button class="btn primary" id="keep">知道了</button>
      <button class="btn ghost" id="fav">⭐ 收藏这条建议</button>
    </div>
  `);
  const done = () => { close(); if (onAfterClose) onAfterClose(); };
  $("#cmtX").onclick = done;
  $("#keep").onclick = done;
  $("#fav").onclick = async () => {
    try {
      await API.addCollect({
        type: "健康建议",
        title: "单餐 AI 营养点评",
        content: (c.comment + "\n" + (c.suggestion || "")).slice(0, 2000),
      });
      toast("已加入我的收藏");
      done();
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- 体重 / 运动 / 轻断食 交互浮层 ---------------- */
function sparkline(records) {
  const pts = records.slice(-8);
  if (pts.length < 2) {
    return `<svg class="spark" viewBox="0 0 120 34" preserveAspectRatio="none"><path d="M2 24 Q30 20 58 22 T118 16" fill="none" stroke="#cfd8cf" stroke-width="1.6" stroke-dasharray="4 4"/></svg>`;
  }
  const vals = pts.map((p) => Number(p.weight));
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = Math.max(0.4, max - min);
  const coords = vals.map((v, i) => [2 + i * (116 / Math.max(1, vals.length - 1)), 30 - ((v - min) / span) * 24]);
  const line = coords.map((c, i) => (i ? "L" : "M") + c[0].toFixed(1) + " " + c[1].toFixed(1)).join(" ");
  const area = line + ` L${coords[coords.length - 1][0].toFixed(1)} 34 L2 34 Z`;
  return `<svg class="spark" viewBox="0 0 120 34" preserveAspectRatio="none">
    <defs><linearGradient id="sparkG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fc7a7" stop-opacity=".45"/><stop offset="1" stop-color="#8fc7a7" stop-opacity="0"/></linearGradient></defs>
    <path d="${area}" fill="url(#sparkG)"/><path d="${line}" fill="none" stroke="#2b6b51" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${coords[coords.length - 1][0].toFixed(1)}" cy="${coords[coords.length - 1][1].toFixed(1)}" r="2.2" fill="#17483a" stroke="#fffdf7" stroke-width="1.4"/>
  </svg>`;
}

function weightChart(recs, range, targetW) {
  const days = range === "m" ? 30 : range === "all" ? 3650 : 7;
  const from = new Date(); from.setDate(from.getDate() - days + 1);
  const fromISO = isoOf(from);
  const pts = recs.filter((x) => x.date >= fromISO);
  const W = 320, H = 136, PL = 30, PR = 12, PT = 14, PB = 22;
  const goal = Number(targetW) || 0;
  if (!pts.length) {
    return `<svg class="wchart" viewBox="0 0 ${W} ${H}">
      <line class="g" x1="${PL}" y1="${PT}" x2="${W - PR}" y2="${PT}"/>
      <line class="g" x1="${PL}" y1="${(PT + H - PB) / 2}" x2="${W - PR}" y2="${(PT + H - PB) / 2}"/>
      <line class="g" x1="${PL}" y1="${H - PB}" x2="${W - PR}" y2="${H - PB}"/>
      <path d="M${PL} ${H - PB - 8} Q${(W + PL) / 2} ${H - PB - 22} ${W - PR} ${H - PB - 12}"
        fill="none" stroke="#dfe8e0" stroke-width="1.6" stroke-dasharray="4 4"/>
      <text class="lbl" x="${W / 2}" y="${H - 2}" text-anchor="middle">记录一次体重，跨端趋势曲线会出现在这里</text>
    </svg>`;
  }
  const vals = pts.map((p) => Number(p.weight)).concat(goal ? [goal] : []);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (max - min < 2) { const mid = (max + min) / 2; min = mid - 1.6; max = mid + 1.6; }
  const pad = (max - min) * 0.18; min -= pad; max += pad;
  const X = (i) => PL + (pts.length <= 1 ? (W - PL - PR) / 2 : i * (W - PL - PR) / (pts.length - 1));
  const Y = (v) => PT + (1 - (v - min) / (max - min)) * (H - PT - PB);
  const coords = pts.map((p, i) => [X(i), Y(Number(p.weight))]);
  const line = coords.map((c, i) => (i ? "L" : "M") + c[0].toFixed(1) + " " + c[1].toFixed(1)).join(" ");
  const area = `${line} L${coords[coords.length - 1][0].toFixed(1)} ${H - PB} L${coords[0][0].toFixed(1)} ${H - PB} Z`;
  const last = coords[coords.length - 1];
  const goalLine = goal ? `<line class="goal" x1="${PL}" y1="${Y(goal).toFixed(1)}" x2="${W - PR}" y2="${Y(goal).toFixed(1)}"/>
    <text class="lbl goal-lbl" x="${W - PR}" y="${(Y(goal) - 4).toFixed(1)}" text-anchor="end">目标 ${round(goal, 1)}</text>` : "";
  const d0 = pts[0].date.slice(5).replace("-", "/");
  const d1 = pts[pts.length - 1].date.slice(5).replace("-", "/");
  return `<svg class="wchart" viewBox="0 0 ${W} ${H}">
    <defs><linearGradient id="wg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#8fc7a7" stop-opacity=".38"/><stop offset="1" stop-color="#8fc7a7" stop-opacity="0"/>
    </linearGradient></defs>
    <line class="g" x1="${PL}" y1="${PT}" x2="${W - PR}" y2="${PT}"/>
    <line class="g" x1="${PL}" y1="${(PT + H - PB) / 2}" x2="${W - PR}" y2="${(PT + H - PB) / 2}"/>
    <line class="g" x1="${PL}" y1="${H - PB}" x2="${W - PR}" y2="${H - PB}"/>
    ${goalLine}
    <path d="${area}" fill="url(#wg)"/>
    <path class="line" d="${line}"/>
    ${coords.map((c) => `<circle class="dot" cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="${c === last ? 2.6 : 1.7}"/>`).join("")}
    <text class="lbl" x="${last[0].toFixed(1)}" y="${(last[1] - 7).toFixed(1)}" text-anchor="middle">${round(pts[pts.length - 1].weight, 1)}</text>
    <text class="lbl" x="${PL}" y="${H - 5}">${d0}</text>
    <text class="lbl" x="${W - PR}" y="${H - 5}" text-anchor="end">${d1}</text>
  </svg>`;
}

function openWeightSheet() {
  const h = loadHealth();
  const recs = weightSeries(h);
  const cur = recs.length ? recs[recs.length - 1].weight : (state.profile?.weight || 60);
  const target = h.targetWeight || (state.profile?.weight ? Math.max(45, state.profile.weight - 5) : "");
  let range = "w";
  const { close } = openSheet(`
    <div class="sheet-head"><div><span class="kicker">WEIGHT TREND · 云端同步</span><h3>体重记录</h3></div><button class="sheet-x" id="wClose">×</button></div>
    <div class="seg" id="wRange" style="margin-top:14px">
      <button data-r="w" class="on">近 7 天</button>
      <button data-r="m">近 30 天</button>
      <button data-r="all">全部</button>
    </div>
    <div id="wChart">${weightChart(recs, range, target)}</div>
    <div class="wstat" id="wStats"></div>
    <div class="form-grid" style="margin-top:14px">
      <label class="field"><span>今日体重 kg</span><input id="wVal" type="number" min="30" max="200" step="0.1" value="${round(cur, 1)}" /></label>
      <label class="field"><span>目标体重 kg</span><input id="wTarget" type="number" min="30" max="200" step="0.1" value="${target ? round(target, 1) : ""}" placeholder="选填" /></label>
    </div>
    <p class="hint" style="text-align:left;margin:0 0 12px">已开启账号跨端同步（网页 / 安卓 / 桌面共享）；建议固定在早晨空腹记录。</p>
    <div class="row" style="gap:10px"><button class="btn primary block" id="wSave">保存并同步</button><button class="btn ghost" id="wCancel">取消</button></div>
  `);
  const paint = () => {
    const rs = weightSeries(loadHealth());
    const tg = Number($("#wTarget")?.value) || h.targetWeight || 0;
    $("#wChart").innerHTML = weightChart(rs, range, tg);
    const first = rs.length ? Number(rs[0].weight) : 0;
    const last = rs.length ? Number(rs[rs.length - 1].weight) : 0;
    const diff = rs.length > 1 ? last - first : 0;
    const ht = Number(state.profile?.height || 0);
    const bmi = (ht > 100 && last > 0) ? round(last / Math.pow(ht / 100, 2), 1) : "--";
    $("#wStats").innerHTML = `<div><b>${rs.length ? round(last, 1) : "--"}</b><span>当前 kg (BMI ${bmi})</span></div>
      <div><b>${tg ? round(tg, 1) : "--"}</b><span>目标 kg</span></div>
      <div><b>${rs.length > 1 ? (diff >= 0 ? "+" : "") + round(diff, 1) : "--"}</b><span>区间变化 kg</span></div>`;
  };
  paint();
  $$("#wRange button").forEach((b) => b.onclick = () => {
    range = b.dataset.r;
    $$("#wRange button").forEach((x) => x.classList.toggle("on", x === b));
    paint();
  });
  $("#wClose").onclick = close;
  $("#wCancel").onclick = close;
  $("#wSave").onclick = async () => {
    const v = Number($("#wVal").value);
    if (!v || v < 30 || v > 200) return toast("请输入 30—200 之间的体重");
    const t = todayISO();
    h.weights = (h.weights || []).filter((x) => x.date !== t);
    h.weights.push({ date: t, weight: Math.round(v * 10) / 10 });
    h.weights = h.weights.slice(-120);
    const tw = Number($("#wTarget").value);
    if (tw && tw >= 30 && tw <= 200) h.targetWeight = Math.round(tw * 10) / 10;
    saveHealth(h, true);
    close();
    toast("体重已保存并同步至云端档案");
    try {
      await API.saveProfile({ weight: Math.round(v * 10) / 10 });
      state.profile = { ...(state.profile || {}), weight: Math.round(v * 10) / 10 };
    } catch (e) { }
    refreshHome();
  };
}

function openExerciseSheet() {
  const presets = [
    { name: "快走/散步", met: 3.3, emoji: "🚶" },
    { name: "户外跑步", met: 8.2, emoji: "🏃" },
    { name: "力量训练", met: 5.2, emoji: "🏋️" },
    { name: "动感骑行", met: 6.5, emoji: "🚴" },
    { name: "瑜伽拉伸", met: 2.6, emoji: "🧘" },
    { name: "跳绳燃脂", met: 9.8, emoji: "🪢" },
    { name: "游泳", met: 7.0, emoji: "🏊" },
    { name: "球类运动", met: 6.8, emoji: "🏸" },
  ];
  const weight = Number(state.profile?.weight || 60);
  const h = loadHealth();
  const dayKey = activeDateISO();
  const todayList = h.exercises[dayKey] || [];
  const { close } = openSheet(`
    <div class="sheet-head"><div><span class="kicker">MOVE LOG · 热量联动抵扣</span><h3>记录运动（${dayKey}）</h3></div><button class="sheet-x" id="eClose">×</button></div>
    <div class="ex-presets grid4" id="exPresets">${presets.map((p, i) => `<button data-i="${i}" class="${i === 0 ? "on" : ""}"><span>${p.emoji}</span><b>${p.name}</b><em>${Math.round(p.met * weight * 0.5)} kcal</em></button>`).join("")}</div>
    <label class="field" style="margin-top:14px"><span>运动时长（分钟）</span><input id="exMin" type="number" min="5" max="300" step="5" value="30" /></label>
    <p class="hint" id="exEst" style="text-align:left;margin:0 0 12px"></p>
    ${todayList.length ? `<div class="ex-history-box"><b>当日已记录：</b>${todayList.map((x, idx) => `<span class="ex-chip">${esc(x.name)} ${x.minutes}min · ${x.kcal}kcal <i data-rm="${idx}" title="删除">×</i></span>`).join("")}</div>` : ""}
    <div class="row" style="gap:10px;margin-top:12px"><button class="btn primary block" id="exSave">保存并抵扣热量</button><button class="btn ghost" id="exCancel">取消</button></div>
  `);
  let sel = 0;
  const paintEst = () => {
    const min = Number($("#exMin").value) || 0;
    const kcal = Math.round(presets[sel].met * weight * (min / 60));
    $("#exEst").textContent = `按当前体重 ${round(weight, 0)}kg × MET 估算：${presets[sel].name} ${min || 0} 分钟约消耗 ${kcal} kcal（将自动同步并计入今日净热量余额）。`;
  };
  $$("#exPresets button").forEach((b) => b.onclick = () => {
    sel = Number(b.dataset.i);
    $$("#exPresets button").forEach((x) => x.classList.toggle("on", x === b));
    paintEst();
  });
  $$("[data-rm]").forEach((el) => el.onclick = () => {
    const hh = loadHealth();
    (hh.exercises[dayKey] || []).splice(Number(el.dataset.rm), 1);
    saveHealth(hh, true);
    state.dailyInsight = null;
    close();
    refreshHome();
  });
  $("#exMin").oninput = paintEst;
  paintEst();
  $("#eClose").onclick = close;
  $("#exCancel").onclick = close;
  $("#exSave").onclick = () => {
    const min = Number($("#exMin").value);
    if (!min || min < 5 || min > 300) return toast("请输入 5—300 分钟");
    const p = presets[sel];
    const kcal = Math.round(p.met * weight * (min / 60));
    const hh = loadHealth();
    if (!hh.exercises[dayKey]) hh.exercises[dayKey] = [];
    hh.exercises[dayKey].push({ name: p.name, minutes: min, kcal });
    hh.exercises[dayKey] = hh.exercises[dayKey].slice(-12);
    saveHealth(hh, true);
    state.dailyInsight = null;
    close();
    toast(`已记录 ${p.name} ${min} 分钟，消耗约 ${kcal} kcal`);
    refreshHome();
  };
}

/* ---------------- 轻断食（含阶段提示与实时倒计时） ---------------- */
const FAST_PLANS = [
  { id: "14:10", fast: 14, eat: 10, desc: "温和起步" },
  { id: "16:8", fast: 16, eat: 8, desc: "经典常用" },
  { id: "18:6", fast: 18, eat: 6, desc: "自律进阶" },
  { id: "20:4", fast: 20, eat: 4, desc: "深度控时" },
];
function fastPlanOf(h) {
  const id = h.fasting?.plan || "16:8";
  return FAST_PLANS.find((p) => p.id === id) || FAST_PLANS[1];
}
function hhmm(d) {
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}
function fastStageLabel(elapsedHours) {
  if (elapsedHours < 4) return "餐后消化平复期";
  if (elapsedHours < 12) return "糖原平稳消耗期";
  return "轻盈空腹燃脂期";
}
function fastInfo(h) {
  const plan = fastPlanOf(h);
  const f = h.fasting;
  if (!f || !f.start) {
    return { plan, active: false, done: false, pct: 0, title: "未开启断食", sub: `方案 ${plan.id} · ${plan.desc}`, foot: "设置晚饭结束时间即可计时", stage: "" };
  }
  const start = new Date(f.start);
  if (Number.isNaN(start.getTime())) {
    return { plan, active: false, done: false, pct: 0, title: "未开启断食", sub: `方案 ${plan.id} · ${plan.desc}`, foot: "设置晚饭结束时间即可计时", stage: "" };
  }
  const end = new Date(start.getTime() + plan.fast * 3600e3);
  const eatEnd = new Date(end.getTime() + plan.eat * 3600e3);
  const now = Date.now();
  const elapsedMs = Math.max(0, now - start.getTime());
  const pct = Math.max(0, Math.min(1, elapsedMs / (plan.fast * 3600e3)));
  const done = now >= end.getTime();
  const leftMs = Math.max(0, end.getTime() - now);
  const leftH = Math.floor(leftMs / 3600e3);
  const leftM = Math.floor((leftMs % 3600e3) / 60e3);
  const leftS = Math.floor((leftMs % 60e3) / 1e3);
  const countdown = `${String(leftH).padStart(2, "0")}:${String(leftM).padStart(2, "0")}:${String(leftS).padStart(2, "0")}`;
  const stage = fastStageLabel(elapsedMs / 3600e3);
  return {
    plan,
    active: !done,
    done,
    pct,
    countdown,
    stage,
    title: done ? "本轮断食已达标" : `空腹中 · 剩 ${countdown}`,
    sub: `空腹 ${hhmm(start)} → ${hhmm(end)}`,
    foot: done ? `当前进食窗口 ${hhmm(end)}—${hhmm(eatEnd)}` : `${stage} · 进食窗 ${hhmm(end)} 开启`,
  };
}
function fastRing(info) {
  const C = 2 * Math.PI * 24;
  return `<div class="fast-ring"><svg viewBox="0 0 58 58">
    <circle class="tr" cx="29" cy="29" r="24"/>
    <circle class="pg" cx="29" cy="29" r="24" stroke-dasharray="${(C * info.pct).toFixed(1)} ${C.toFixed(1)}"/>
  </svg><b>${info.plan.id}</b></div>`;
}
function openFastingSheet() {
  const h = loadHealth();
  const info = fastInfo(h);
  const { close } = openSheet(`
    <div class="sheet-head"><div><span class="kicker">INTERMITTENT FASTING</span><h3>轻断食节律管理</h3></div><button class="sheet-x" id="fClose">×</button></div>
    <div class="fast-plans" id="fPlans" style="margin-top:14px">
      ${FAST_PLANS.map((p) => `<button data-id="${p.id}" class="${p.id === info.plan.id ? "on" : ""}"><b>${p.id}</b><small>${p.desc}</small></button>`).join("")}
    </div>
    <label class="field" style="margin-top:14px"><span>开始空腹时间（一般为晚餐结束）</span><input id="fStart" type="time" value="${info.active ? hhmm(new Date(h.fasting.start)) : hhmm(new Date())}" /></label>
    <p class="hint" id="fPreview" style="text-align:left;margin:0 0 10px"></p>
    <p class="hint" style="text-align:left;margin:0 0 12px">生活提示：空腹期间可正常饮用白开水、清茶或美式黑咖啡；孕期、青少年发育期或胃肠不适人群请勿自行断食。</p>
    <div class="row" style="gap:10px">
      <button class="btn primary block" id="fStartBtn">${info.active ? "更新断食计时" : "开始本轮断食"}</button>
      ${info.active || info.done ? `<button class="btn ghost" id="fEndBtn">结束本轮</button>` : ""}
    </div>
  `);
  let planId = info.plan.id;
  let startTime = info.active ? hhmm(new Date(h.fasting.start)) : hhmm(new Date());
  const paintPreview = () => {
    const p = FAST_PLANS.find((x) => x.id === planId);
    const [hh, mm] = startTime.split(":").map(Number);
    const s = new Date(); s.setHours(hh, mm, 0, 0);
    if (s.getTime() > Date.now() + 60e3) s.setDate(s.getDate() - 1);
    const e = new Date(s.getTime() + p.fast * 3600e3);
    const ee = new Date(e.getTime() + p.eat * 3600e3);
    $("#fPreview").textContent = `空腹时段 ${hhmm(s)} → ${hhmm(e)}（${p.fast} 小时），进食窗口 ${hhmm(e)}—${hhmm(ee)}（${p.eat} 小时）。`;
  };
  $$("#fPlans button").forEach((b) => b.onclick = () => {
    planId = b.dataset.id;
    $$("#fPlans button").forEach((x) => x.classList.toggle("on", x === b));
    paintPreview();
  });
  $("#fStart").onchange = () => { startTime = $("#fStart").value || hhmm(new Date()); paintPreview(); };
  paintPreview();
  $("#fClose").onclick = close;
  if ($("#fEndBtn")) $("#fEndBtn").onclick = () => {
    const hh = loadHealth();
    hh.fasting = { plan: planId, start: null };
    saveHealth(hh, true); close(); toast("本轮轻断食已结束"); refreshHome();
  };
  $("#fStartBtn").onclick = () => {
    const [hh, mm] = ($("#fStart").value || hhmm(new Date())).split(":").map(Number);
    const s = new Date(); s.setHours(hh, mm, 0, 0);
    if (s.getTime() > Date.now() + 60e3) s.setDate(s.getDate() - 1);
    const hh2 = loadHealth();
    hh2.fasting = { plan: planId, start: s.toISOString() };
    saveHealth(hh2, true); close(); toast("轻断食计时已开启，记得补充水分"); refreshHome();
  };
}

function askCoach(text) {
  state.chatPrompt = text;
  go("chat");
}

/* ---------------- 首页 v0.7（AI 拍照识别绝对核心 + 7日日期条 + AI 实时洞察） ---------------- */
function buildSevenDayStrip(curISO) {
  const days = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const iso = isoOf(d);
    const wk = "日一二三四五六"[d.getDay()];
    days.push({ iso, dayNum: d.getDate(), wk: i === 0 ? "今日" : "周" + wk, isToday: i === 0 });
  }
  return `<div class="week-strip" id="weekStrip">
    ${days.map((x) => `<button data-d="${x.iso}" class="${x.iso === curISO ? "on" : ""}">
      <small>${x.wk}</small><b>${String(x.dayNum).padStart(2, "0")}</b>
    </button>`).join("")}
  </div>`;
}

async function viewHomeV6() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  const curISO = activeDateISO();
  const isToday = curISO === todayISO();
  let d = null;
  try {
    if (!state.profile) state.profile = await API.profile().catch(() => null);
    d = await API.daily(curISO);
    state.daily = d;
  } catch (e) { toast(e.message); }

  const total = d?.total || { calories: 0, carbs: 0, protein: 0, fat: 0 };
  const target = d?.target_kcal || 2000;
  const macroTargets = d?.macro_targets || {
    carbs: Math.round(target * 0.48 / 4),
    protein: Math.round(target * 0.25 / 4),
    fat: Math.round(target * 0.27 / 9),
  };
  const h = loadHealth();
  if (touchHealth(h)) saveHealth(h, true);

  const recs = weightSeries(h);
  const lastW = recs.length ? Number(recs[recs.length - 1].weight) : Number(state.profile?.weight || 60);
  const targetW = Number(h.targetWeight || (state.profile?.weight ? Math.max(45, state.profile.weight - 5) : 0));
  const deltaW = recs.length > 1 ? lastW - Number(recs[0].weight) : 0;
  const waterMl = Number(h.water[curISO] ?? d?.water_ml ?? 0);
  const exercises = h.exercises[curISO] || [];
  const burn = exercises.reduce((a, x) => a + (Number(x.kcal) || 0), 0) || Number(d?.burn_kcal || 0);

  const budget = target + burn;
  const remain = Math.max(0, Math.round(budget - total.calories));
  const over = total.calories > budget ? Math.round(total.calories - budget) : 0;
  const pct = Math.min(100, Math.round(total.calories / Math.max(1, budget) * 100));
  const share = d?.macro_share || { carbs: 0, protein: 0, fat: 0 };

  const rows = [];
  MEAL.forEach((m) => (d?.meals?.[m] || []).forEach((r) => rows.push({ ...r, meal: m })));

  // 如果当日有带图 AI 识别餐食，首屏识别舞台直接展示真实识别照片与 AR 标签！
  const latestPhotoMeal = [...rows].reverse().find((r) => r.image_path);
  const heroImg = latestPhotoMeal ? mediaSrc(latestPhotoMeal.image_path) : "assets/meal-demo.jpg";
  const heroTags = latestPhotoMeal && (latestPhotoMeal.items || []).length
    ? latestPhotoMeal.items.slice(0, 3).map((it, idx) =>
        `<div class="ar-tag ar${idx + 1}"><i>0${idx + 1}</i><b>${esc(it.name)}</b><span>${round(it.calories)} kcal</span></div>`
      ).join("")
    : `<div class="ar-tag ar1"><i>01</i><b>番茄炒蛋</b><span>约 180 kcal</span></div>
       <div class="ar-tag ar2"><i>02</i><b>白米饭</b><span>约 174 kcal</span></div>
       <div class="ar-tag ar3"><i>03</i><b>青菜冬瓜汤</b><span>约 42 kcal</span></div>`;

  const streak = calcStreak(h) || 1;
  const fast = fastInfo(h);
  const planActive = h.plan && h.plan.title
    ? `当前计划：${h.plan.title.slice(0, 10)} · D${(h.plan.day || 0) + 1}`
    : "按个人档案 AI 实时生成";

  const hour = new Date().getHours();
  const greet = hour < 10 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
  const nick = API.user?.nickname || "朋友";
  const now = new Date();
  const dateText = isToday
    ? `${now.getMonth() + 1}月${now.getDate()}日 · 周${"日一二三四五六"[now.getDay()]}`
    : `回看记录 · ${curISO}`;

  const cachedInsight = state.insightDate === curISO ? state.dailyInsight : null;
  const initW = recs.length ? Number(recs[0].weight) : lastW;
  const needLoss = targetW ? Math.max(0, lastW - targetW) : 0;
  const bananas = (burn / 90).toFixed(1);
  const habitsMap = (h.habits && h.habits[curISO]) || {};
  const habitDefs = [
    { k: "sleep", n: "早睡" },
    { k: "sugar", n: "控糖" },
    { k: "veg", n: "蔬果" },
    { k: "walk", n: "散步" },
  ];
  const habitsDone = habitDefs.filter((x) => habitsMap[x.k]).length;

  const subTab = state.homeSubTab || "diet";

  $("#view").innerHTML = `
    <section class="home-v6 sub-${subTab}">
      <!-- 1:1 顶部搜索食物胶囊栏 + 连续打卡（参考图 1 & 4） -->
      <div class="ref-top-search">
        <div class="ref-search-pill">
          <span style="color:var(--muted);font-size:15px">🔍</span>
          <input id="topQuickSearch" placeholder="搜索食物营养和热量（如 鸡胸肉 / 拿铁）" />
          <button id="topQuickScan" title="拍照识别餐食"><svg><use href="#ic-scan"/></svg></button>
        </div>
        <div class="ref-streak-pill" title="已连续打卡">🔥 <b>${streak}</b> 天</div>
      </div>

      <!-- 1:1 圆形 7 日日历条（参考图 2 左） -->
      ${buildCircleWeekStrip(curISO)}

      <!-- 手机端功能分离切换条（桌面端自动隐藏，展示双栏全量 Bento） -->
      <div class="mobile-home-tabs" id="mobileHomeTabs">
        <button type="button" data-hsub="diet" class="${subTab === "diet" ? "active" : ""}">🍽️ 饮食记录</button>
        <button type="button" data-hsub="vitals" class="${subTab === "vitals" ? "active" : ""}">💪 体征打卡</button>
        <button type="button" data-hsub="discover" class="${subTab === "discover" ? "active" : ""}">✨ 发现与速查</button>
      </div>

      <!-- 1:1 吉祥物「食物扭蛋机」横幅（手机端归入「发现与速查」，桌面端置顶展示） -->
      <div class="gacha-banner hsec-discover" id="btnGachaBanner">
        <img class="gacha-photo-thumb" src="assets/foods/cute_plate.jpg" alt="今日菜单" />
        <div class="gb-txt">
          <b>今天不知道吃什么？</b>
          <small>${greet}，${esc(nick)}！来「食物扭蛋机」按剩余 ${remain} kcal 抽取你的今日菜单吧~</small>
        </div>
        <span class="gb-go">去抽取 →</span>
      </div>

      <!-- 主内容两栏：手机端按 3 大分组清晰分离，电脑端双栏 Bento -->
      <div class="ref-home-grid">
        <div class="ref-col-left hsec-diet">
          <!-- 1:1「饮食 & 运动」热量公式卡（参考图 1 左） -->
          <div class="formula-card">
            <div class="formula-head">
              <h3>饮食 &amp; 运动 <span style="color:var(--muted);font-weight:400;font-size:14px">›</span></h3>
              <button class="formula-analysis-tag" data-go="report">📋 今日饮食分析</button>
            </div>
            <div class="formula-eq">
              <div class="eq-item main">
                <small>${over > 0 ? "已超出(千卡)" : "还可吃(千卡)"}</small>
                <b>${over > 0 ? "+" + over : remain}</b>
              </div>
              <div class="eq-op">=</div>
              <div class="eq-item"><small>预算</small><b>${target}</b></div>
              <div class="eq-op">-</div>
              <div class="eq-item"><small>饮食</small><b>${round(total.calories)}</b></div>
              <div class="eq-op">+</div>
              <div class="eq-item"><small>运动</small><b>${burn}</b></div>
            </div>

            <!-- 5 枚彩色快捷记录图标 -->
            <div class="quick-meal-row">
              <button class="qm-btn" data-qmeal="早"><i>🥐</i><span>+ 早餐</span></button>
              <button class="qm-btn" data-qmeal="午"><i>🍱</i><span>+ 午餐</span></button>
              <button class="qm-btn" data-qmeal="晚"><i>🍲</i><span>+ 晚餐</span></button>
              <button class="qm-btn" data-qmeal="加餐"><i>🍏</i><span>+ 加餐</span></button>
              <button class="qm-btn" id="qmMove"><i>🏋️</i><span>+ 运动</span></button>
            </div>

            <!-- 1:1 虚线圆角「拍照记饮食」主按钮 -->
            <button class="dashed-scan-btn" id="btnCam">
              <span>📷</span><span>拍照记饮食</span>
            </button>
            <div class="sub-scan-pills">
              <button id="btnPick">🖼️ 相册选图</button>
              <button id="modeLabel">🏷️ 扫配料表</button>
              <button id="modeBarcode">📊 扫条形码</button>
              <button id="btnTextLog">🎙️ 语音/文字记餐</button>
              <button id="modeFridge">🧊 冰箱配餐</button>
            </div>
          </div>

          <!-- 1:1 热量环 + 三大营养素进度双列卡（参考图 2 左） -->
          <div class="macro-duo-card">
            <div style="display:flex;align-items:center;gap:14px">
              <div class="cal-ring" style="--p:${pct};width:116px;height:116px;margin:0">
                <div class="cal-inner" style="inset:10px">
                  <b style="font-size:24px">${over > 0 ? "+" + over : remain}</b>
                  <span style="font-size:10px">${over > 0 ? "超出 kcal" : "还可吃 kcal"}</span>
                </div>
              </div>
              <div style="font-size:12px;color:var(--ink-2);line-height:1.9">
                <div>食物摄入 <b style="color:var(--ink);font-family:var(--display)">${round(total.calories)}</b> 千卡</div>
                <div>运动燃烧 <b style="color:var(--pine);font-family:var(--display)">${burn}</b> 千卡</div>
                <div style="color:var(--muted);font-size:11px">建议预算 ${target} 千卡</div>
              </div>
            </div>
            <div class="macro-bars-col">
              <div class="mb-row">
                <div class="mb-top"><span>碳水化合物</span><b>${round(total.carbs, 0)} / ${macroTargets.carbs}g</b></div>
                <div class="mb-track"><div class="mb-fill" style="width:${Math.min(100, Math.round(total.carbs / Math.max(1, macroTargets.carbs) * 100))}%;background:#5ec78c"></div></div>
              </div>
              <div class="mb-row">
                <div class="mb-top"><span>优质蛋白质</span><b>${round(total.protein, 0)} / ${macroTargets.protein}g</b></div>
                <div class="mb-track"><div class="mb-fill" style="width:${Math.min(100, Math.round(total.protein / Math.max(1, macroTargets.protein) * 100))}%;background:#5ca4e6"></div></div>
              </div>
              <div class="mb-row">
                <div class="mb-top"><span>健康脂肪</span><b>${round(total.fat, 0)} / ${macroTargets.fat}g</b></div>
                <div class="mb-track"><div class="mb-fill" style="width:${Math.min(100, Math.round(total.fat / Math.max(1, macroTargets.fat) * 100))}%;background:#f2b450"></div></div>
              </div>
            </div>
          </div>

          <!-- 今日记录时间线 -->
          <div class="card today-card v6" style="margin-top:14px">
            <div class="today-head">
              <h3>${isToday ? "今日饮食记录" : curISO + " 饮食记录"} <small style="font-weight:500;color:var(--muted)">(${rows.length} 餐)</small></h3>
              <div style="display:flex;gap:12px">
                <a class="more" id="lnkQuickText">＋ AI 记餐</a>
                <a class="more" data-go="history">全部历史 →</a>
              </div>
            </div>
            <div class="today-list">
              ${rows.length ? rows.map((r) => `
                <div class="meal-row">
                  ${(r.illustration_path || r.image_path)
                    ? `<img src="${esc(mediaSrc(r.illustration_path || r.image_path))}" alt=""/>`
                    : `<img class="real-food-img" src="${foodPhoto(r.items?.[0]?.name || "", r.meal)}" alt="" loading="lazy"/>`}
                  <div class="grow">
                    <div class="name">${esc((r.items || []).map((i) => i.name).join("、") || "未命名餐食")}</div>
                    <div class="meta">
                      <span class="meal-badge">${esc(r.meal)}</span> ${esc(r.time)} · 蛋白 ${round(r.protein || 0, 1)}g · 碳水 ${round(r.carbs || 0, 1)}g
                      ${r.ai_meta?.health_score ? `<span class="mini-score">均衡 ${r.ai_meta.health_score}分</span>` : ""}
                    </div>
                  </div>
                  <div class="kcal">${round(r.calories)} <small>kcal</small></div>
                  <button class="btn sm ghost" data-meal-cmt="${r.id}">${r.comment ? "看点评" : "AI 点评"}</button>
                </div>`).join("") : `<div class="today-empty">
                  <div class="te-art">🍽️</div>
                  <div><b>${isToday ? "今天还没有饮食记录" : "该日期没有记录"}</b><span>点上方「拍照记饮食」或快捷餐次图标开始记录</span></div>
                  <button class="btn sm primary" id="emptyScan">拍照识别</button>
                </div>`}
            </div>
            ${buildMealRhythmHtml(d, budget)}
          </div>
        </div>

        <div class="ref-col-right">
          <!-- 1:1 复古薄荷绿半圆体重秤刻度仪表盘（手机端归入「体征打卡」） -->
          <div class="scale-card hsec-vitals">
            <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:4px">
              <span class="kicker">WEIGHT SCALE · 体重监测</span>
              <button class="mini-link" id="btnWeight">记录体重 ›</button>
            </div>
            ${buildWeightScaleSvg(lastW)}
            <div class="scale-mid">
              <div class="scale-stat"><b>${round(initW, 1)}</b><small>初始体重(kg)</small></div>
              <div class="scale-mascot-wrap">
                <div style="font-size:11.5px;color:var(--pine);font-weight:700;margin-bottom:2px">
                  ${targetW ? (needLoss > 0 ? `还需努力 ${round(needLoss, 1)} kg` : "🎉 已达目标体重") : "点击设定目标"}
                </div>
                <img class="scale-avatar-photo" src="assets/foods/salad.jpg" alt="轻食健康" />
              </div>
              <div class="scale-stat"><b>${targetW ? round(targetW, 1) : "--"}</b><small>目标体重(kg)</small></div>
            </div>
            <button class="scale-pill-btn" id="btnCircum">
              <span>📏 围度记录 · 腰臀比与身材曲线</span>
              <span style="color:var(--muted)">我的身材数据 ›</span>
            </button>
          </div>

          <!-- 1:1 2×2 图示体征卡片（手机端归入「体征打卡」） -->
          <div class="bento-2x2 hsec-vitals">
            <div class="bento-tile" id="tileWater">
              <div class="bt-top"><b>喝水</b><button class="bt-plus" id="btnWaterAdd" title="喝一杯 +250ml">+</button></div>
              <div class="bt-val">${waterMl}<small>毫升</small></div>
              <div class="bt-sub">目标 2000ml · 已喝 ${Math.round(waterMl / 250)} 杯</div>
              <span class="bt-art">💧</span>
            </div>
            <div class="bento-tile" id="btnFast">
              <div class="bt-top"><b>轻断食</b><span class="pill" style="font-size:10px">${esc(h.fasting?.plan || "16:8")}</span></div>
              <div class="bt-val" style="font-size:18px" id="fastLiveTitle">${esc(fast.title)}</div>
              <div class="bt-sub" id="fastLiveFoot">${esc(fast.sub || fast.foot)}</div>
              <span class="bt-art">⏱️</span>
            </div>
            <div class="bento-tile" id="btnExercise">
              <div class="bt-top"><b>运动消耗</b><button class="bt-plus">+</button></div>
              <div class="bt-val">${burn}<small>千卡</small></div>
              <div class="bt-sub">活动消耗 ≈ <b>${bananas}</b> 根香蕉</div>
              <span class="bt-art">🍌</span>
            </div>
            <div class="bento-tile" id="btnHabits">
              <div class="bt-top"><b>健康习惯</b><span class="muted" style="font-size:11px">${habitsDone}/4</span></div>
              <div class="habit-dots">
                ${habitDefs.map((x) => `<span class="habit-dot ${habitsMap[x.k] ? "on" : ""}">${habitsMap[x.k] ? "✓" : ""}${x.n}</span>`).join("")}
              </div>
              <div class="bt-sub" style="margin-top:6px">点击打卡今日微习惯</div>
            </div>
          </div>

          <!-- 冰箱余额大厨快捷卡（手机端归入「发现与速查」） -->
          <div class="fridge-banner hsec-discover" id="btnFridgeBanner">
            <div class="fb-l">
              <div class="fb-ic">🧊</div>
              <div>
                <b>AI 冰箱余额大厨 · 还剩 ${remain} kcal</b>
                <small>勾选手头食材，实时生成贴合预算的快手菜</small>
              </div>
            </div>
            <span class="btn sm primary">配餐 →</span>
          </div>

          <!-- AI 今日洞察与营养师（手机端归入「发现与速查」） -->
          <div class="card ai-insight-card hsec-discover" id="insightCard" style="margin-top:14px">
            <div class="row" style="justify-content:space-between;align-items:center">
              <div style="display:flex;align-items:center;gap:9px">
                <img class="real-food-img sm circle" src="assets/foods/brand_hero.jpg" alt="今日洞察" />
                <div>
                  <span class="kicker">REALTIME AI INSIGHT</span>
                  <h3 style="margin:0;font-size:14.5px">AI 今日洞察与下一餐推荐</h3>
                </div>
              </div>
              <button class="btn sm ghost" id="btnGenInsight">${cachedInsight ? "刷新" : "✨ 生成"}</button>
            </div>
            <div id="insightBody" style="margin-top:10px">
              ${cachedInsight ? renderInsightHtml(cachedInsight) : `
                <p class="muted" style="margin:4px 0 10px;line-height:1.7">
                  实时结合你已记录的 ${rows.length} 餐营养缺口、饮水（${waterMl}ml）与运动消耗（${burn}kcal），推算下一餐最适合吃什么。
                </p>
                <button class="btn sm primary block" id="btnGenInsightMain">✨ 让 AI 分析今日结构并推荐下一餐</button>
              `}
            </div>
          </div>

          <!-- 1:1 参考图 3 左侧 3D 机器人伴侣卡（手机端归入「发现与速查」） -->
          <div class="robot-hero-card hsec-discover" id="btnHomeRobot">
            <div class="robot-hero-copy">
              <span class="rh-kicker">AI 营养陪伴官 · 辅助功能</span>
              <h3>你的随身饮食小助手</h3>
              <p>有热量搭配、减脂加餐或饮食习惯疑问？点我直接展开独立悬浮对话窗。</p>
              <button type="button" class="robot-hero-cta">立刻悬浮对话 ▸</button>
            </div>
            <div class="robot-hero-art">${robot3dSvg()}</div>
          </div>
        </div>
      </div>

      <!-- 底部保留热量速查（手机端归入「发现与速查」，桌面端直接展示） -->
      <div class="card fs-card hsec-discover" style="margin-top:16px">
        <div class="fs-head"><h3>热量速查 · 单品加餐一键补录</h3><span class="fs-count" id="fsCount2">65 FOODS</span></div>
        <div class="fs-input">
          <input id="foodQ" placeholder="搜食物，如 米饭 / 鸡胸肉 / 拿铁 / 小笼包" />
          <button class="btn primary" id="btnFoodSearch">搜索</button>
        </div>
        <div class="chips" id="foodChips"></div>
        <div class="food-list" id="foodResults"><div class="fs-empty">输入关键词，或点上方热门食物快速记入今日</div></div>
        <a class="fs-all" data-go="food">打开完整食物图鉴，支持双食物对比 PK 与收藏 →</a>
      </div>
    </section>`;

  // 事件绑定
  $$("#mobileHomeTabs button").forEach((b) => b.onclick = () => {
    const next = b.dataset.hsub || "diet";
    state.homeSubTab = next;
    const sec = $(".home-v6");
    if (sec) {
      sec.classList.remove("sub-diet", "sub-vitals", "sub-discover");
      sec.classList.add("sub-" + next);
    }
    $$("#mobileHomeTabs button").forEach((x) => x.classList.toggle("active", x.dataset.hsub === next));
  });
  $("#btnCam").onclick = () => pickImage(true);
  $("#btnPick").onclick = () => pickImage(false);
  if ($("#topQuickScan")) $("#topQuickScan").onclick = () => pickImage(true);
  if ($("#topQuickSearch")) {
    $("#topQuickSearch").onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        libQ = $("#topQuickSearch").value.trim();
        go("food");
      }
    };
  }
  if ($("#btnGachaBanner")) $("#btnGachaBanner").onclick = () => openGachaSheet(remain);
  if ($("#modeLabel")) $("#modeLabel").onclick = () => pickLabelImage();
  if ($("#modeBarcode")) $("#modeBarcode").onclick = () => openBarcodeSheet();
  if ($("#modeFridge")) $("#modeFridge").onclick = () => openFridgeCookSheet(remain);
  if ($("#btnFridgeBanner")) $("#btnFridgeBanner").onclick = () => openFridgeCookSheet(remain);
  $("#btnTextLog").onclick = openTextRecognizeSheet;
  $("#lnkQuickText").onclick = openTextRecognizeSheet;
  if ($("#emptyScan")) $("#emptyScan").onclick = () => pickImage(false);
  if ($("#btnCircum")) $("#btnCircum").onclick = openCircumferenceSheet;
  if ($("#btnHabits")) $("#btnHabits").onclick = () => openHabitsSheet(curISO);
  if ($("#qmMove")) $("#qmMove").onclick = openExerciseSheet;
  $$("[data-qmeal]").forEach((b) => b.onclick = () => {
    openTextRecognizeSheet();
    setTimeout(() => {
      const targetBtn = $(`#trMeal button[data-m="${b.dataset.qmeal}"]`);
      if (targetBtn) targetBtn.click();
    }, 30);
  });

  $$("#circleWeekStrip button").forEach((b) => b.onclick = () => {
    const picked = b.dataset.d;
    state.selectedDate = picked === todayISO() ? null : picked;
    refreshHome();
  });

  $("#btnWeight").onclick = openWeightSheet;
  $("#btnFast").onclick = openFastingSheet;
  $("#btnExercise").onclick = openExerciseSheet;
  $("#btnWaterAdd").onclick = (e) => {
    e.stopPropagation();
    const hh = loadHealth();
    hh.water[curISO] = Math.min(4000, Number(hh.water[curISO] || 0) + 250);
    saveHealth(hh, true);
    refreshHome();
  };
  if ($("#tileWater")) $("#tileWater").onclick = () => {
    const hh = loadHealth();
    hh.water[curISO] = Math.min(4000, Number(hh.water[curISO] || 0) + 250);
    saveHealth(hh, true);
    toast("饮水 +250ml 💧");
    refreshHome();
  };

  $$("[data-meal-cmt]").forEach((b) => b.onclick = () => {
    const rid = Number(b.dataset.mealCmt);
    const r = rows.find((x) => x.id === rid);
    if (r && r.comment) showComment(r.comment);
    else generateAndShowComment(rid, () => refreshHome());
  });

  const triggerInsight = async () => {
    const box = $("#insightBody");
    box.innerHTML = `<div class="muted" style="padding:10px 0">AI 正在结合档案与今日餐单推算营养缺口…</div>`;
    try {
      const ins = await API.dailyInsight(curISO);
      state.dailyInsight = ins;
      state.insightDate = curISO;
      box.innerHTML = renderInsightHtml(ins);
      bindInsightActions(ins);
    } catch (e) {
      box.innerHTML = `<div class="err" style="text-align:left;margin:4px 0">${esc(e.message)}</div>
        <button class="btn sm ghost" id="btnRetryInsight" style="margin-top:6px">重试或检查 AI 引擎</button>`;
      if ($("#btnRetryInsight")) $("#btnRetryInsight").onclick = openAiEngineModal;
    }
  };
  $("#btnGenInsight").onclick = triggerInsight;
  if ($("#btnGenInsightMain")) $("#btnGenInsightMain").onclick = triggerInsight;
  if (cachedInsight) bindInsightActions(cachedInsight);

  // 轻断食实时秒级刷新
  if (fast.active) {
    state.fastTimer = setInterval(() => {
      const fi = fastInfo(loadHealth());
      if ($("#fastLiveTitle")) $("#fastLiveTitle").textContent = fi.title;
      if ($("#fastLiveFoot")) $("#fastLiveFoot").textContent = fi.foot;
    }, 1000);
  }

  $$("#view [data-go]").forEach((a) => a.onclick = () => go(a.dataset.go));
  if ($("#btnHomeRobot")) $("#btnHomeRobot").onclick = () => openRobotFloatWin();
  if ($("#btnCoach")) $("#btnCoach").onclick = () => openRobotFloatWin("帮我把今天的饮食、饮水与热量结构综合总结一下");
  animateCount();
  initFoodSearch();
}

function renderInsightHtml(ins) {
  const nm = ins.next_meal || {};
  return `
    <div class="ins-headline">${esc(ins.headline || "今日结构分析")}</div>
    <p class="ins-text">${esc(ins.insight || "")}</p>
    ${nm.recommend_title ? `
    <div class="ins-next-box">
      <div class="row" style="justify-content:space-between;align-items:center">
        <b>🍽️ 下一餐建议（${esc(nm.meal_type || "推荐")}）：${esc(nm.recommend_title)}</b>
        <span class="pill">≈ ${nm.est_kcal || 400} kcal</span>
      </div>
      <div class="pm-items" style="margin-top:6px">${(nm.items || []).map((x) => `<span>${esc(x)}</span>`).join("")}</div>
      ${nm.why ? `<p class="muted" style="margin:6px 0 0;font-size:11px;line-height:1.55">${esc(nm.why)}</p>` : ""}
      <div class="row" style="margin-top:8px;gap:8px">
        <button class="btn sm ghost" id="btnSaveInsightFav">⭐ 收藏建议</button>
      </div>
    </div>` : ""}
    ${ins.hydration_move_tip ? `<div class="ins-foot-tip">💧 ${esc(ins.hydration_move_tip)}</div>` : ""}
    <div class="ins-disc">${esc(ins.disclaimer || "")}</div>
  `;
}

function bindInsightActions(ins) {
  if ($("#btnSaveInsightFav")) {
    $("#btnSaveInsightFav").onclick = async () => {
      const nm = ins.next_meal || {};
      const content = `${ins.headline || ""}\n${ins.insight || ""}\n下一餐推荐：${nm.recommend_title || ""}（${(nm.items || []).join("、")}，约 ${nm.est_kcal || ""} kcal）\n${nm.why || ""}`;
      try {
        await API.addCollect({ type: "健康建议", title: ins.headline || "AI 饮食洞察", content });
        toast("已收藏到「我的收藏」");
      } catch (e) { toast(e.message); }
    };
  }
}

/* ---------------- 食物图鉴（含常吃收藏与自定义克数） ---------------- */
let libCat = "";
let libQ = "";
let libCache = [];

let pkSelectedIds = [];

function foodCard(f) {
  const unitKcal = Math.round(f.kcal * f.unit_weight / 100);
  const c = Number(f.carbs || 0) * 4, p = Number(f.protein || 0) * 4, fa = Number(f.fat || 0) * 9;
  const sum = Math.max(1, c + p + fa);
  const isPk = pkSelectedIds.includes(f.id);
  return `<div class="lib-card">
    <div class="lib-top">
      <img class="real-food-img" src="${foodPhoto(f.name, f.category)}" alt="${esc(f.name)}" loading="lazy"/>
      <div class="nm"><b>${esc(f.name)}</b><span>${esc(f.category || "")}</span></div>
      <button class="pk-check ${isPk ? "on" : ""}" data-pk-fid="${f.id}" title="加入营养对比 PK">${isPk ? "已选 PK" : "＋对比"}</button>
      <button class="fav-star" data-fav-food="${f.id}" title="收藏为常吃食物">☆</button>
    </div>
    <div class="lib-kcal"><b>${round(f.kcal)}</b><span>kcal / 100g</span><small>一${esc(f.unit || "份")} ${round(f.unit_weight)}g</small></div>
    <div class="lib-macro">
      <span style="width:${(c / sum * 100).toFixed(1)}%;background:#9ecfae"></span>
      <span style="width:${(p / sum * 100).toFixed(1)}%;background:#83b4d8"></span>
      <span style="width:${(fa / sum * 100).toFixed(1)}%;background:#e9b26b"></span>
    </div>
    <div class="lib-meta">碳水 ${round(f.carbs, 1)}g · 蛋白 ${round(f.protein, 1)}g · 脂肪 ${round(f.fat, 1)}g${f.gi != null && f.gi > 0 ? " ｜ GI " + f.gi : ""}</div>
    <div class="row" style="gap:6px;margin-top:auto">
      <button class="add" data-fid="${f.id}">加入今日 · ${unitKcal} kcal</button>
      <button class="add ghost-add" data-custom-fid="${f.id}">改克数</button>
    </div>
  </div>`;
}

function renderLib() {
  const grid = $("#libGrid");
  if (!grid) return;
  const q = libQ.trim();
  const list = q ? libCache.filter((f) => (f.name || "").includes(q) || (f.alias || "").includes(q)) : libCache;
  grid.innerHTML = list.length
    ? list.map(foodCard).join("")
    : `<div class="empty" style="grid-column:1/-1">图鉴中暂未收录“${esc(q)}”，试试用首页「✨ AI 一句话记餐」让 AI 估算任意食物！</div>`;
  $$("#libGrid [data-fid]").forEach((b) => b.onclick = () => {
    const f = libCache.find((x) => x.id === Number(b.dataset.fid));
    if (f) addFoodQuick(f);
  });
  $$("#libGrid [data-custom-fid]").forEach((b) => b.onclick = () => {
    const f = libCache.find((x) => x.id === Number(b.dataset.customFid));
    if (f) openCustomFoodGramSheet(f);
  });
  $$("#libGrid [data-pk-fid]").forEach((b) => b.onclick = () => {
    const id = Number(b.dataset.pkFid);
    if (pkSelectedIds.includes(id)) {
      pkSelectedIds = pkSelectedIds.filter((x) => x !== id);
    } else {
      if (pkSelectedIds.length >= 2) pkSelectedIds.shift();
      pkSelectedIds.push(id);
    }
    renderLib();
    renderPkDock();
  });
  $$("#libGrid [data-fav-food]").forEach((b) => b.onclick = async () => {
    const f = libCache.find((x) => x.id === Number(b.dataset.favFood));
    if (!f) return;
    try {
      await API.addCollect({
        type: "常吃食物",
        title: `${f.emoji || "🍽️"} ${f.name}`,
        content: JSON.stringify({
          name: f.name, unit_weight: f.unit_weight || 100, unit: f.unit || "克",
          kcal: f.kcal, carbs: f.carbs, protein: f.protein, fat: f.fat,
        }),
        ref_id: f.id,
      });
      b.textContent = "★";
      toast(`已将「${f.name}」加入常吃收藏`);
    } catch (e) { toast(e.message); }
  });
}

function openCustomFoodGramSheet(f) {
  const defG = f.unit_weight || 100;
  const { close } = openSheet(`
    <div class="sheet-head"><div><span class="kicker">CUSTOM PORTION</span><h3>${esc(f.emoji)} ${esc(f.name)}</h3></div><button class="sheet-x" id="cfX">×</button></div>
    <div class="row" style="align-items:center;gap:10px;margin:12px 0">
      <span class="muted">餐次</span>
      <div class="seg" id="cfMeal">${MEAL.map((m) => `<button data-m="${m}" class="${m === guessMeal() ? "on" : ""}">${m}</button>`).join("")}</div>
    </div>
    <label class="field"><span>摄入重量（克）</span><input id="cfGrams" type="number" min="5" max="2000" step="10" value="${defG}" /></label>
    <p class="hint" id="cfCalc" style="text-align:left;margin:0 0 14px"></p>
    <div class="row" style="gap:10px"><button class="btn primary block" id="cfSave">记入饮食记录</button></div>
  `);
  $("#cfX").onclick = close;
  $$("#cfMeal button").forEach((b) => b.onclick = () => {
    $$("#cfMeal button").forEach((x) => x.classList.toggle("on", x === b));
  });
  const paint = () => {
    const g = Math.max(1, Number($("#cfGrams").value) || defG);
    const k = g / 100;
    $("#cfCalc").textContent = `${g} 克 ≈ ${Math.round(f.kcal * k)} kcal（碳水 ${round(f.carbs * k, 1)}g · 蛋白质 ${round(f.protein * k, 1)}g · 脂肪 ${round(f.fat * k, 1)}g）`;
  };
  $("#cfGrams").oninput = paint;
  paint();
  $("#cfSave").onclick = async () => {
    const g = Math.max(1, Number($("#cfGrams").value) || defG);
    const meal = $("#cfMeal .on")?.dataset.m || guessMeal();
    await addFoodQuick(f, g, meal);
    close();
  };
}

async function loadLib(cat) {
  libCat = cat;
  const list = await API.foods("", cat, 100);
  libCache = list;
  $$("#libCats button").forEach((b) => b.classList.toggle("on", (b.dataset.c || "") === cat));
  renderLib();
  if ($("#libCount")) $("#libCount").textContent = list.length + " 种";
}

async function viewFoodLibrary() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  try {
    const [cats] = await Promise.all([API.foodCategories()]);
    const total = cats.reduce((a, c) => a + c.count, 0);
    libCache = await API.foods("", libCat || "", 100);
    $("#view").innerHTML = `
      <div class="lib-hero">
        <div><span class="kicker">FOOD ATLAS · 识别补充</span>
          <h2>AI 没拍到的小加餐，<br/><em>翻一翻食物图鉴</em>。</h2>
          <p>${total} 种常见食物的热量、三大营养素与 GI 值，支持收藏为「常吃食物」或自定义克数补进今日记录。</p>
        </div>
        <div class="lib-hero-num"><b>${total}</b><span>FOODS</span></div>
      </div>
      <div class="lib-layout">
        <aside class="lib-cats" id="libCats">
          <button data-c="" class="${libCat === "" ? "on" : ""}">全部 <small>${total}</small></button>
          ${cats.map((c) => `<button data-c="${esc(c.name)}" class="${libCat === c.name ? "on" : ""}">${esc(c.name)} <small>${c.count}</small></button>`).join("")}
        </aside>
        <div class="lib-main">
          <div class="fs-input">
            <input id="libQ" value="${esc(libQ)}" placeholder="搜食物名称或别名，如 鸡胸肉 / 米饭 / 奶茶" />
            <button class="btn primary" id="libSearch">搜索</button>
          </div>
          <div class="chips" id="libHint"><span class="muted" id="libCount">${libCache.length} 种</span></div>
          <div class="lib-grid" id="libGrid"></div>
          <div id="pkDockWrap"></div>
        </div>
      </div>`;
    renderLib();
    renderPkDock();
    $$("#libCats button").forEach((b) => b.onclick = () => loadLib(b.dataset.c || ""));
    $("#libSearch").onclick = () => { libQ = $("#libQ").value.trim(); renderLib(); };
    $("#libQ").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); libQ = $("#libQ").value.trim(); renderLib(); } };
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- AI 个性化 7 天食谱（真 AI 动态生成 + 单餐智能换菜） ---------------- */
async function viewMealPlan() {
  $("#view").innerHTML = `<div class="empty">正在读取你的专属 AI 食谱…</div>`;
  try {
    if (!state.profile) state.profile = await API.profile().catch(() => null);
    const plan = await API.currentPlan();
    state.currentPlan = plan;
    renderMealPlanView(plan);
  } catch (e) {
    $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

function renderMealPlanView(plan) {
  const u = state.profile || API.user || {};
  const goal = u.goal || "减脂";
  const h = loadHealth();
  const prefTags = ["高蛋白控糖", "食堂/外卖友好", "家常快手易做", "清淡少油少辣", "不吃海鲜", "乳糖不耐受"];

  if (!plan || !plan.days || !plan.days.length) {
    $("#view").innerHTML = `
      <div class="plan-hero">
        <div>
          <span class="kicker">PERSONALIZED AI MEAL PLAN · 纯 AI 动态定制</span>
          <h2>告别千篇一律的模板，<br/><em>让 AI 按你的身体档案配餐</em>。</h2>
          <p>结合你的身高（${u.height ? round(u.height) + "cm" : "未填"}）、体重（${u.weight ? round(u.weight, 1) + "kg" : "未填"}）、目标（${esc(goal)}）与近 7 日真实饮食记录，由 <b>AI 营养引擎</b> 实时生成专属 7 天中式可执行食谱。</p>
        </div>
        <div class="plan-hero-badge"><b>AI</b><span>7 DAYS</span></div>
      </div>
      <div class="card" style="margin-top:18px;max-width:760px">
        <h3>✨ 定制你的专属 7 天食谱</h3>
        <div class="sub">选择口味偏好或输入忌口，AI 将为你计算每日四餐食材克数与营养配比</div>
        <div class="chips" id="prefChips" style="margin-top:12px">
          ${prefTags.map((t) => `<button type="button" data-pt="${t}">${t}</button>`).join("")}
        </div>
        <div class="form-grid" style="margin-top:14px">
          <label class="field">
            <span>饮食偏好与忌口说明</span>
            <input id="planPrefInput" value="家常易做、高蛋白、少油少糖" placeholder="如：不吃香菜、学校食堂好买、晚餐少碳水" />
          </label>
          <label class="field">
            <span>每日目标热量（kcal，留空按档案自动推算）</span>
            <input id="planKcalInput" type="number" min="1100" max="3200" step="50" placeholder="按档案自动计算" />
          </label>
        </div>
        <button class="btn primary" id="btnGeneratePlan" style="margin-top:14px">✨ 立即由 AI 生成 7 天专属食谱</button>
      </div>`;
    bindPlanGenerator();
    return;
  }

  const dayIdx = Math.min(plan.days.length - 1, Math.max(0, Number(state.planDay) || 0));
  const d = plan.days[dayIdx];
  const totalKcal = d.kcal || (d.meals || []).reduce((a, m) => a + Number(m.kcal || 0), 0);
  const carbsG = d.carbs || Math.round(totalKcal * 0.45 / 4);
  const protG = d.protein || Math.round(totalKcal * 0.28 / 4);
  const fatG = d.fat || Math.round(totalKcal * 0.27 / 9);
  const sumE = Math.max(1, carbsG * 4 + protG * 4 + fatG * 9);
  const cPct = Math.round(carbsG * 4 / sumE * 100);
  const pPct = Math.round(protG * 4 / sumE * 100);
  const fPct = Math.max(0, 100 - cPct - pPct);
  const isTodayPlan = h.plan && h.plan.planId === plan.id && h.plan.day === dayIdx;

  $("#view").innerHTML = `
    <div class="plan-hero">
      <div>
        <span class="kicker">AI GENERATED · 专属定制 · ${esc(plan.created_at)}</span>
        <h2>${esc(plan.title)}<br/><em>目标约 ${plan.target_kcal} kcal / 天</em></h2>
        <p>${esc(plan.summary || "")}</p>
      </div>
      <div class="plan-hero-actions">
        <button class="btn sm ghost-light" id="btnGroceryList">🛒 智能买菜清单</button>
        <button class="btn sm ghost-light" id="btnReGenPlan">✨ 重新定制食谱</button>
        <button class="btn sm ghost-light" id="btnCollectPlan">⭐ 收藏整套方案</button>
      </div>
    </div>

    <div class="plan-days" id="planDays">
      ${plan.days.map((x, i) => `<button data-d="${i}" class="${i === dayIdx ? "on" : ""}"><b>D${i + 1}</b><span>${x.kcal} kcal</span></button>`).join("")}
    </div>

    <div class="plan-layout">
      <div class="plan-main">
        <div class="pm-head">
          <h3>第 ${dayIdx + 1} 天 · ${esc(d.tag || "均衡搭配")}</h3>
          <span>${totalKcal} KCAL / DAY</span>
        </div>
        ${(d.meals || []).map((m, mi) => `<div class="pm-card">
          <img class="real-food-img lg" src="${foodPhoto(m.name + " " + (m.items || []).join(" "), m.meal)}" alt="${esc(m.name)}" loading="lazy"/>
          <div class="pm-body">
            <b>${esc(m.name)} <em>${esc(m.meal || m.type)}</em></b>
            <div class="pm-items">${(m.items || []).map((x) => `<span>${esc(x)}</span>`).join("")}</div>
            ${m.reason ? `<div class="pm-reason">AI 配餐逻辑：${esc(m.reason)}</div>` : ""}
          </div>
          <div class="pm-kcal">
            <span>KCAL</span>${m.kcal}
            <div style="display:flex;gap:5px;margin-top:6px;justify-content:flex-end">
              <button class="btn ghost" data-swap="${mi}" title="不喜欢这道？让 AI 换一餐">🔄 换菜</button>
              <button class="btn ghost" data-log-meal="${mi}">记入今日</button>
            </div>
          </div>
        </div>`).join("")}
      </div>

      <aside class="plan-side">
        <div class="card">
          <h3>当日营养结构</h3>
          <div class="sub">偏好：${esc(plan.preferences || "均衡家常")}</div>
          <div class="macro-bar">
            <span style="width:${cPct}%;background:#9ecfae"></span>
            <span style="width:${pPct}%;background:#83b4d8"></span>
            <span style="width:${fPct}%;background:#e9b26b"></span>
          </div>
          <div class="legend"><span>碳水 ${cPct}%</span><span>蛋白 ${pPct}%</span><span>脂肪 ${fPct}%</span></div>
          <div class="macro">
            <div><b>${carbsG}g</b><small>碳水</small></div>
            <div><b>${protG}g</b><small>蛋白质</small></div>
            <div><b>${fatG}g</b><small>脂肪</small></div>
          </div>
        </div>
        <div class="card">
          <h3>执行联动</h3>
          <p class="plan-note">
            1. 真实进食优先用首页「拍照识别」记录，食谱作备餐指引。<br/>
            2. 某道菜不方便买到？点单餐右侧「🔄 换菜」由 AI 按同等热量实时替换。<br/>
            3. 设为今日执行日后，将跨端同步到首页快捷卡片。
          </p>
          <button class="btn primary block" id="planSetToday" style="margin-top:10px">${isTodayPlan ? "✅ 已设为今日执行日" : "设为今日执行计划"}</button>
        </div>
      </aside>
    </div>`;

  $$("#planDays button").forEach((b) => b.onclick = () => {
    state.planDay = Number(b.dataset.d);
    const y = window.scrollY;
    renderMealPlanView(plan);
    window.scrollTo(0, y);
  });

  $$("[data-log-meal]").forEach((b) => b.onclick = async () => {
    const m = d.meals[Number(b.dataset.logMeal)];
    if (!m) return;
    const item = {
      name: m.name + "（AI食谱）",
      portion: 1,
      unit: "份",
      calories: Number(m.kcal) || 350,
      carbs: Number(m.carbs) || Math.round((m.kcal || 350) * 0.45 / 4),
      protein: Number(m.protein) || Math.round((m.kcal || 350) * 0.28 / 4),
      fat: Number(m.fat) || Math.round((m.kcal || 350) * 0.27 / 9),
    };
    try {
      await API.createRecord([item], m.type || "午");
      state.dailyInsight = null;
      toast(`已记入今日：${m.name}（${m.kcal} kcal）`);
    } catch (e) { toast(e.message); }
  });

  $$("[data-swap]").forEach((b) => b.onclick = () => {
    const mi = Number(b.dataset.swap);
    const m = d.meals[mi];
    const { close } = openSheet(`
      <div class="sheet-head"><div><span class="kicker">AI SMART MEAL SWAP</span><h3>🔄 AI 智能换菜</h3></div><button class="sheet-x" id="swX">×</button></div>
      <p class="hint" style="text-align:left;margin:8px 0 12px">当前餐食：<b>${esc(m.name)}</b>（${m.kcal} kcal）。告诉 AI 你想换成什么口味或手边有什么食材：</p>
      <label class="field"><span>换菜偏好（可留空让 AI 自由发挥）</span><input id="swPref" placeholder="如：换成学校食堂能吃到的面食 / 换成牛肉类 / 便利店能买到的搭配" /></label>
      <div class="row" style="gap:10px"><button class="btn primary block" id="swConfirm">让 AI 按同等热量替换</button></div>
    `);
    $("#swX").onclick = close;
    $("#swConfirm").onclick = async () => {
      const pref = $("#swPref").value.trim();
      close();
      loading(true, "AI 正在为你搭配同等热量的新餐食…", pref || "保持三大营养素均衡");
      try {
        const updated = await API.swapPlanMeal(plan.id, { day_index: dayIdx, meal_index: mi, preference: pref });
        state.currentPlan = updated;
        loading(false);
        toast("AI 已替换该餐食");
        renderMealPlanView(updated);
      } catch (e) {
        loading(false);
        toast(e.message);
      }
    };
  });

  $("#planSetToday").onclick = () => {
    const hh = loadHealth();
    hh.plan = { date: todayISO(), day: dayIdx, planId: plan.id, title: plan.title };
    saveHealth(hh, true);
    toast(`已将 D${dayIdx + 1}（${d.tag}）设为今日执行计划`);
    renderMealPlanView(plan);
  };

  $("#btnCollectPlan").onclick = async () => {
    const text = `${plan.title}（目标 ${plan.target_kcal} kcal/天）\n${plan.summary}\n\n` +
      plan.days.map((dy) => `第${dy.day}天（${dy.tag}，${dy.kcal}kcal）：` +
        (dy.meals || []).map((m) => `${m.meal} ${m.name}`).join(" / ")
      ).join("\n");
    try {
      await API.addCollect({ type: "饮食方案", title: plan.title.slice(0, 48), content: text, ref_id: plan.id });
      toast("整套 7 日方案已加入「我的收藏」");
    } catch (e) { toast(e.message); }
  };

  if ($("#btnGroceryList")) $("#btnGroceryList").onclick = () => openGroceryListSheet(plan);
  $("#btnReGenPlan").onclick = () => {
    const { close } = openSheet(`
      <div class="sheet-head"><div><span class="kicker">REGENERATE AI PLAN</span><h3>✨ 重新定制 7 天 AI 食谱</h3></div><button class="sheet-x" id="rgX">×</button></div>
      <div class="chips" id="prefChips" style="margin-top:12px">
        ${prefTags.map((t) => `<button type="button" data-pt="${t}">${t}</button>`).join("")}
      </div>
      <label class="field" style="margin-top:12px"><span>饮食偏好与忌口</span><input id="planPrefInput" value="${esc(plan.preferences || "家常易做、高蛋白、少油")}" /></label>
      <label class="field"><span>目标每日热量 kcal</span><input id="planKcalInput" type="number" min="1100" max="3200" step="50" value="${plan.target_kcal}" /></label>
      <div class="row" style="gap:10px"><button class="btn primary block" id="btnGeneratePlan">重新生成 7 天专属食谱</button></div>
    `);
    $("#rgX").onclick = close;
    bindPlanGenerator(close);
  };
}

function bindPlanGenerator(onBeforeRun) {
  $$("#prefChips button").forEach((b) => b.onclick = () => {
    const inp = $("#planPrefInput");
    const cur = inp.value.trim();
    const tag = b.dataset.pt;
    if (!cur.includes(tag)) inp.value = cur ? `${cur}、${tag}` : tag;
  });
  if ($("#btnGeneratePlan")) {
    $("#btnGeneratePlan").onclick = async () => {
      const pref = $("#planPrefInput").value.trim() || "均衡中式家常搭配";
      const tk = Number($("#planKcalInput").value) || null;
      if (onBeforeRun) onBeforeRun();
      loading(true, "AI 正在为你量身编排 7 天 28 餐食谱…", "结合身体档案、热量目标与近期饮食生成，约 15—35 秒");
      try {
        const newPlan = await API.generatePlan({ preferences: pref, target_kcal: tk });
        state.currentPlan = newPlan;
        state.planDay = 0;
        loading(false);
        toast("AI 7 天个性化食谱生成完成！");
        renderMealPlanView(newPlan);
      } catch (e) {
        loading(false);
        toast(e.message);
      }
    };
  }
}

/* ---------------- 动画与首页热量速查 ---------------- */
function animateCount() {
  const still = document.body.classList.contains("no-anim");
  $$("#view [data-count]").forEach((el) => {
    const targetN = Number(el.dataset.count) || 0;
    if (still || !targetN) { el.textContent = String(targetN); return; }
    const dur = 680, t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = Math.round(targetN * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

let foodCache = [];
async function initFoodSearch() {
  const chips = $("#foodChips");
  if (!chips) return;
  try {
    const [hot, cats] = await Promise.all([API.hotFoods(10), API.foodCategories()]);
    foodCache = hot;
    const total = cats.reduce((a, c) => a + c.count, 0);
    if ($("#fsCount")) $("#fsCount").textContent = "已收录 " + total + " 种常见单品";
    if ($("#fsCount2")) $("#fsCount2").textContent = total + " FOODS";
    chips.innerHTML = hot.map((f) => `<button data-fid="${f.id}">${esc(f.emoji)} ${esc(f.name)}</button>`).join("");
    $$("#foodChips button").forEach((b) => b.onclick = () => {
      const f = foodCache.find((x) => x.id === Number(b.dataset.fid));
      if (f) addFoodQuick(f);
    });
    renderFoodRows(hot.slice(0, 5));
  } catch (e) { chips.innerHTML = ""; }

  $("#btnFoodSearch").onclick = () => searchFoods($("#foodQ").value.trim());
  $("#foodQ").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); searchFoods($("#foodQ").value.trim()); } };
}

function renderFoodRows(list) {
  const box = $("#foodResults");
  if (!box) return;
  if (!list.length) {
    box.innerHTML = `<div class="empty">图鉴未匹配该词，可直接点顶部「✨ AI 一句话记餐」由 AI 任意估算！</div>`;
    return;
  }
  foodCache = list;
  box.innerHTML = list.map((f) => {
    const unitKcal = Math.round(f.kcal * f.unit_weight / 100);
    return `<div class="food-row">
      <img class="real-food-img sm" src="${foodPhoto(f.name, f.category)}" alt="${esc(f.name)}" loading="lazy"/>
      <div class="grow">
        <div class="name">${esc(f.name)}</div>
        <div class="meta">${round(f.kcal)} kcal/100g · 一${esc(f.unit)}${round(f.unit_weight)}g ≈ ${unitKcal} kcal</div>
      </div>
      <button class="add" data-fid="${f.id}">加入今日</button>
    </div>`;
  }).join("");
  $$("#foodResults .add").forEach((b) => b.onclick = () => {
    const f = foodCache.find((x) => x.id === Number(b.dataset.fid));
    if (f) addFoodQuick(f);
  });
}

async function searchFoods(q) {
  if (!q) { toast("请输入食物名称再搜索"); return; }
  try {
    const list = await API.foods(q, "", 12);
    renderFoodRows(list);
  } catch (e) { toast(e.message); }
}

async function addFoodQuick(f, customGrams, customMeal) {
  const grams = customGrams || f.unit_weight || 100;
  const k = grams / 100;
  const item = {
    name: f.name,
    portion: grams,
    unit: "克",
    calories: Math.round(f.kcal * k * 10) / 10,
    carbs: Math.round(f.carbs * k * 10) / 10,
    protein: Math.round(f.protein * k * 10) / 10,
    fat: Math.round(f.fat * k * 10) / 10,
  };
  try {
    await API.createRecord([item], customMeal || guessMeal());
    state.dailyInsight = null;
    toast(`已加入今日：${f.name} ${grams}g ≈ ${Math.round(item.calories)} kcal`);
    if (state.view === "home") refreshHome();
  } catch (e) { toast(e.message); }
}

/* ---------------- 饮食报告（日报 + 周报三大营养素趋势折线图） ---------------- */
async function viewReport() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  const tab = state.reportTab;
  $("#view").innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:8px">
      <div class="page-intro" style="margin:0">五维营养雷达 + 28 天自律热力图 + 饮食健康海报导出，全面复盘你的饮食结构。</div>
      <div class="export-toolbar">
        <button class="btn sm ghost" id="btnExportCsv">📥 导出 CSV</button>
        <button class="btn sm primary" id="btnGenPoster">🖼️ 生成健康海报</button>
        <div class="seg" id="repSeg">
          <button data-t="daily" class="${tab === "daily" ? "on" : ""}">饮食日报</button>
          <button data-t="weekly" class="${tab === "weekly" ? "on" : ""}">七日周报与雷达</button>
        </div>
      </div>
    </div>
    <div id="repBody"></div>`;
  $$("#repSeg button").forEach((b) => b.onclick = () => { state.reportTab = b.dataset.t; viewReport(); });
  $("#btnExportCsv").onclick = exportCsvReport;
  $("#btnGenPoster").onclick = openPosterModal;
  if (tab === "daily") await renderDaily(); else await renderWeekly();
}

async function renderDaily() {
  const box = $("#repBody");
  const curISO = activeDateISO();
  try {
    const d = await API.daily(curISO);
    const t = d.total;
    const share = d.macro_share;
    const budget = d.target_kcal + (d.burn_kcal || 0);
    const rows = [];
    MEAL.concat(Object.keys(d.meals).filter((m) => !MEAL.includes(m))).forEach((m) => {
      (d.meals[m] || []).forEach((r) => rows.push({ ...r, meal: m }));
    });

    box.innerHTML = `
      ${buildBmiStatusCard(state.profile || API.user, d)}
      <div class="sec-head" style="margin-top:16px">
        <div class="sec-index">01</div>
        <div class="sec-title"><h3>当日营养结构</h3><span>DAILY NUTRITION</span></div>
        <div class="sec-line"></div>
        <div class="sec-note"><input type="date" id="repDatePick" class="inline-date" value="${d.date}" max="${todayISO()}" /></div>
      </div>
      <div class="stats-strip report-stats">
        <div class="stat"><b>${round(t.calories)}</b><span>饮食摄入 kcal</span></div>
        <div class="stat"><b>${d.burn_kcal || 0}</b><span>运动消耗 kcal</span></div>
        <div class="stat"><b>${Math.round(Math.max(0, d.remain_kcal))}</b><span>剩余预算 kcal</span></div>
        <div class="stat"><b>${d.water_ml || 0}<small>ml</small></b><span>当日饮水</span></div>
      </div>
      <div class="grid two" style="margin-top:18px">
        <div class="card">
          <h3>三大营养素供能比</h3>
          <div class="sub">${d.date} · 共 ${d.count} 餐 · 净摄入 ${round(d.net_kcal)} / 目标 ${d.target_kcal} kcal</div>
          <div style="display:flex;align-items:center;gap:24px;margin-top:14px;flex-wrap:wrap">
            <div class="ring" style="background:conic-gradient(#1c7a54 ${Math.min(100, Math.round(t.calories / Math.max(1, budget) * 100))}%, #e9f1ec 0)">
              <div class="inner"><div class="kcal">${round(t.calories)}</div><div class="unit">千卡</div></div>
            </div>
            <div style="flex:1;min-width:200px">
              <div class="macro-bar">
                <span style="width:${share.carbs}%;background:#9ad36b"></span>
                <span style="width:${share.protein}%;background:#4a90d9"></span>
                <span style="width:${share.fat}%;background:#e8a33d"></span>
              </div>
              <div class="legend">
                <span>碳水 ${share.carbs}%</span><span>蛋白质 ${share.protein}%</span><span>脂肪 ${share.fat}%</span>
              </div>
              <div class="macro" style="margin-top:12px">
                <div><b>${round(t.carbs, 0)}g</b><small>碳水 / ${d.macro_targets.carbs}g</small></div>
                <div><b>${round(t.protein, 0)}g</b><small>蛋白 / ${d.macro_targets.protein}g</small></div>
                <div><b>${round(t.fat, 0)}g</b><small>脂肪 / ${d.macro_targets.fat}g</small></div>
              </div>
            </div>
          </div>
        </div>
        <div class="card">
          <h3>餐次明细与单餐 AI 点评</h3>
          <div class="sub">任意餐食均可查看或补生成 AI 三段式点评</div>
          <div style="margin-top:8px">
            ${rows.length ? rows.map((r) => `
              <div class="meal-row">
                ${(r.illustration_path || r.image_path) ? `<img src="${esc(mediaSrc(r.illustration_path || r.image_path))}" alt=""/>` : `<img class="real-food-img sm" src="${foodPhoto(r.items?.[0]?.name || "", r.meal)}" alt="" loading="lazy"/>`}
                <div class="grow">
                  <div class="name">${esc(r.meal)} · ${esc((r.items || []).map((i) => i.name).join("、"))}</div>
                  <div class="meta">${esc(r.time)} · 蛋白 ${round(r.protein || 0, 1)}g</div>
                </div>
                <div class="kcal">${round(r.calories)}</div>
                <button class="btn sm ghost" data-dcmt="${r.id}">${r.comment ? "看点评" : "生成点评"}</button>
              </div>`).join("") : `<div class="empty">当日暂无饮食记录</div>`}
          </div>
        </div>
      </div>`;

    $("#repDatePick").onchange = () => {
      state.selectedDate = $("#repDatePick").value === todayISO() ? null : $("#repDatePick").value;
      renderDaily();
    };
    if ($("#btnToggleRisk")) {
      $("#btnToggleRisk").onclick = () => {
        const el = $("#riskDetailBox");
        if (el) el.classList.toggle("hidden");
      };
    }
    if ($("#btnReEval")) $("#btnReEval").onclick = openMetabolismCalcSheet;
    $$("#repBody [data-dcmt]").forEach((b) => b.onclick = () => {
      const rid = Number(b.dataset.dcmt);
      const r = rows.find((x) => x.id === rid);
      if (r && r.comment) showComment(r.comment);
      else generateAndShowComment(rid, () => renderDaily());
    });
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function buildWeeklyMacroSvg(days) {
  const W = 460, H = 175, PL = 34, PR = 14, PT = 16, PB = 26;
  const maxV = Math.max(60, ...days.flatMap((d) => [d.carbs || 0, d.protein || 0, d.fat || 0])) * 1.15;
  const X = (i) => PL + i * ((W - PL - PR) / Math.max(1, days.length - 1));
  const Y = (v) => PT + (1 - (v / maxV)) * (H - PT - PB);
  const mkPath = (key) => days.map((d, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(d[key] || 0).toFixed(1)}`).join(" ");
  return `<svg class="macro-trend-svg" viewBox="0 0 ${W} ${H}">
    <line class="g" x1="${PL}" y1="${PT}" x2="${W - PR}" y2="${PT}"/>
    <line class="g" x1="${PL}" y1="${(PT + H - PB) / 2}" x2="${W - PR}" y2="${(PT + H - PB) / 2}"/>
    <line class="g" x1="${PL}" y1="${H - PB}" x2="${W - PR}" y2="${H - PB}"/>
    <text class="lbl" x="4" y="${PT + 4}">${Math.round(maxV)}g</text>
    <text class="lbl" x="4" y="${(PT + H - PB) / 2 + 3}">${Math.round(maxV / 2)}g</text>
    <text class="lbl" x="8" y="${H - PB}">0g</text>
    <path d="${mkPath("carbs")}" fill="none" stroke="#5aa47b" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${mkPath("protein")}" fill="none" stroke="#4a89c7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${mkPath("fat")}" fill="none" stroke="#df9b45" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    ${days.map((d, i) => `
      <circle cx="${X(i).toFixed(1)}" cy="${Y(d.carbs || 0).toFixed(1)}" r="2.8" fill="#5aa47b"/>
      <circle cx="${X(i).toFixed(1)}" cy="${Y(d.protein || 0).toFixed(1)}" r="2.8" fill="#4a89c7"/>
      <circle cx="${X(i).toFixed(1)}" cy="${Y(d.fat || 0).toFixed(1)}" r="2.8" fill="#df9b45"/>
      <text class="lbl" x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${d.date.slice(5)}</text>
    `).join("")}
  </svg>`;
}

async function renderWeekly() {
  const box = $("#repBody");
  try {
    const [w, hm] = await Promise.all([API.weekly(), API.reportHeatmap(28).catch(() => null)]);
    const max = Math.max(w.target_kcal || 1800, ...w.days.map((d) => d.calories), 1);
    const weekCount = w.days.reduce((a, d) => a + (d.count || 0), 0);
    const md = w.meal_dist || {};
    const mdSum = Math.max(1, (md["早"] || 0) + (md["午"] || 0) + (md["晚"] || 0) + (md["加餐"] || 0));

    box.innerHTML = `
      <div class="sec-head" style="margin-top:16px">
        <div class="sec-index">01</div>
        <div class="sec-title"><h3>近七日热量与三大营养素趋势</h3><span>WEEKLY MULTI-METRIC TREND</span></div>
        <div class="sec-line"></div>
        <div class="sec-note">活跃日均 ${w.avg_calories} kcal</div>
      </div>
      <div class="stats-strip report-stats">
        <div class="stat"><b>${w.avg_calories}</b><span>活跃日均 kcal</span></div>
        <div class="stat"><b>${w.macro_avg?.protein || 0}<small>g</small></b><span>日均蛋白质</span></div>
        <div class="stat"><b>${w.recorded_days}</b><span>有记录天数</span></div>
        <div class="stat"><b>${weekCount}</b><span>累计记录餐数</span></div>
      </div>
      <div class="grid two" style="margin-top:18px">
        <div class="card">
          <h3>近 7 日热量柱状图</h3>
          <div class="sub">目标参考线 ${w.target_kcal} kcal · 最高日 ${(w.max_day || "").slice(5)}</div>
          <div class="bars">
            ${w.days.map((d) => `
              <div class="bar">
                <b>${d.calories ? round(d.calories) : ""}</b>
                <i style="height:${Math.max(4, Math.round(d.calories / max * 130))}px;${d.calories ? "" : "background:#e9f1ec"}"></i>
                <small>${d.date.slice(5)}</small>
              </div>`).join("")}
          </div>
          <div style="margin-top:14px;padding-top:12px;border-top:1px dashed var(--line)">
            <div class="muted" style="margin-bottom:6px">本周餐次热量来源分布</div>
            <div class="macro-bar">
              <span style="width:${(md["早"] || 0) / mdSum * 100}%;background:#f4c97d"></span>
              <span style="width:${(md["午"] || 0) / mdSum * 100}%;background:#5aa47b"></span>
              <span style="width:${(md["晚"] || 0) / mdSum * 100}%;background:#4a89c7"></span>
              <span style="width:${(md["加餐"] || 0) / mdSum * 100}%;background:#e49b7e"></span>
            </div>
            <div class="legend">
              <span>早餐 ${Math.round((md["早"] || 0) / mdSum * 100)}%</span>
              <span>午餐 ${Math.round((md["午"] || 0) / mdSum * 100)}%</span>
              <span>晚餐 ${Math.round((md["晚"] || 0) / mdSum * 100)}%</span>
              <span>加餐 ${Math.round((md["加餐"] || 0) / mdSum * 100)}%</span>
            </div>
          </div>
        </div>
        <div class="card">
          <h3>三大营养素 7 日曲线（克/天）</h3>
          <div class="sub">日均：碳水 ${w.macro_avg?.carbs || 0}g · 蛋白质 ${w.macro_avg?.protein || 0}g · 脂肪 ${w.macro_avg?.fat || 0}g</div>
          ${buildWeeklyMacroSvg(w.days)}
          <div class="legend" style="margin-top:6px">
            <span><i class="lg-dot" style="background:#5aa47b"></i>碳水化合物</span>
            <span><i class="lg-dot" style="background:#4a89c7"></i>蛋白质</span>
            <span><i class="lg-dot" style="background:#df9b45"></i>脂肪</span>
          </div>
        </div>
      </div>

      ${hm ? `
      <div class="sec-head" style="margin-top:24px">
        <div class="sec-index">02</div>
        <div class="sec-title"><h3>五维营养雷达与 28 天自律热力图</h3><span>NUTRITION RADAR & 28-DAY HEATMAP</span></div>
        <div class="sec-line"></div>
        <div class="sec-note">综合评分 ${hm.overall_score} 分 · 连续 ${hm.streak} 天</div>
      </div>
      <div class="report-viz-grid">
        <div class="card">
          <h3>五维营养均衡雷达图</h3>
          <div class="sub">基于近 7 天真实记录自动评分 · 综合 <b>${hm.overall_score}</b> / 100</div>
          ${buildRadarSvg(hm.radar || [])}
          <div class="legend" style="justify-content:center;margin-top:4px">
            ${(hm.radar || []).map((r) => `<span>${esc(r.label)} <b>${r.score}</b></span>`).join("")}
          </div>
        </div>
        <div class="card">
          <h3>近 28 天饮食自律热力图</h3>
          <div class="sub">活跃 ${hm.active_days} 天 · 热量精准达标 ${hm.on_target_days} 天 · 最长连击 ${hm.best_streak} 天</div>
          ${buildHeatmapHtml(hm.days || [])}
          <div class="hm-legend">
            <span><i class="hm-l0"></i>未记录</span>
            <span><i class="hm-l1"></i>轻度</span>
            <span><i class="hm-l2"></i>适中</span>
            <span><i class="hm-l3"></i>精准达标</span>
            <span><i class="hm-l4"></i>超出预算</span>
          </div>
        </div>
      </div>
      <div class="card" style="margin-top:16px">
        <div class="row" style="justify-content:space-between;align-items:center">
          <div>
            <h3>🏅 饮食自律成就徽章</h3>
            <div class="sub">已解锁 ${(hm.badges || []).filter((b) => b.unlocked).length} / ${(hm.badges || []).length} 枚 · 累计记录 ${hm.total_records || 0} 餐</div>
          </div>
        </div>
        <div class="badge-wall">
          ${(hm.badges || []).map((b) => `
            <div class="badge-item ${b.unlocked ? "unlocked" : "locked"}">
              <div class="bi-ic">${b.icon}</div>
              <b>${esc(b.name)}</b>
              <small>${esc(b.desc)}</small>
            </div>`).join("")}
        </div>
      </div>` : ""}

      <div class="card" style="margin-top:18px">
        <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
          <div>
            <h3>✨ AI 周维度总结与下周建议</h3>
            <div class="sub">由 AI 基于近 7 天真实饮食结构动态撰写</div>
          </div>
          <div style="display:flex;gap:8px">
            <button class="btn primary" id="btnWk">生成 AI 周总结</button>
            <button class="btn ghost hidden" id="btnFavWk">⭐ 收藏周总结</button>
          </div>
        </div>
        <div id="wkBody" style="margin-top:12px;font-size:13.4px;color:var(--ink-2);white-space:pre-wrap;line-height:1.8">点击右上角「生成 AI 周总结」，让大模型复盘你这一周的热量规律与可执行调整方案。</div>
      </div>`;

    let lastSummary = "";
    $("#btnWk").onclick = async () => {
      loading(true, "AI 正在汇总分析近 7 日饮食…", "约 8—20 秒");
      try {
        const s = await API.weeklySummary();
        lastSummary = s.summary;
        $("#wkBody").textContent = `${s.summary}`;
        $("#btnFavWk").classList.remove("hidden");
        loading(false);
      } catch (e) { loading(false); toast(e.message); }
    };
    $("#btnFavWk").onclick = async () => {
      if (!lastSummary) return;
      try {
        await API.addCollect({ type: "健康建议", title: "近 7 日 AI 饮食周总结", content: lastSummary });
        toast("已收藏周总结");
      } catch (e) { toast(e.message); }
    };
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- AI 营养师（辅助功能，支持移动端会话切换与收藏单条建议） ---------------- */
async function viewChat() {
  $("#view").innerHTML = `
    <div class="chat-wrap">
      <div class="sessions" id="sessions"></div>
      <div class="chat">
        <div class="chat-head">
          <div>
            <b id="chatTitle">AI 营养师 <span class="chat-badge">辅助功能</span></b>
            <div class="muted" id="chatSub">在拍照识别与记录之后，结合近 7 日饮食、饮水与运动为你提供生活习惯参考</div>
          </div>
          <div style="display:flex;gap:6px">
            <button class="btn sm ghost show-m-only" id="btnMobSessions">历史会话</button>
            <button class="btn sm ghost" id="btnNew">＋ 新对话</button>
          </div>
        </div>
        <div class="msgs" id="msgs"></div>
        <div class="chat-tags" id="tags"></div>
        <div class="chat-input">
          <textarea id="q" placeholder="说说你的饮食或日常困扰，例如：晚餐总吃多、下午易犯困、外食怎么控油…"></textarea>
          <button class="btn primary" id="btnSend">发送</button>
        </div>
        <div class="disclaimer">本功能为饮食记录后的辅助生活建议，不做疾病诊断、不开药、不给剂量，不能替代医生面诊。</div>
      </div>
    </div>`;
  try {
    state.sessions = await API.sessions();
    if (!state.sessions.length) {
      const s = await API.newSession();
      state.sessions = [s];
    }
    if (!state.sid || !state.sessions.some((x) => x.id === state.sid)) state.sid = state.sessions[0].id;
    renderSessions();
    await loadSession(state.sid);
  } catch (e) { toast(e.message); }

  try {
    const tags = (await API.tags("健康标签")).slice(0, 6);
    $("#tags").innerHTML = tags.map((t) => `<button>${esc(t.name)}</button>`).join("");
    $$("#tags button").forEach((b) => b.onclick = () => {
      const q = $("#q"); q.value = (q.value ? q.value + " " : "") + b.textContent; q.focus();
    });
  } catch (e) { }

  if (state.chatPrompt) {
    const q = $("#q");
    q.value = state.chatPrompt;
    state.chatPrompt = "";
    q.focus();
  }

  $("#btnNew").onclick = async () => {
    const s = await API.newSession();
    const nowTime = new Date().toTimeString().slice(0, 5);
    const cleanSess = (s && typeof s === "object" && !Array.isArray(s))
      ? { ...s, title: (s.title && s.title.trim()) ? s.title : `新对话 · ${nowTime}` }
      : { id: Date.now(), title: `新对话 · ${nowTime}`, updated_at: todayISO() + " " + nowTime };
    state.sessions.unshift(cleanSess);
    state.sid = cleanSess.id;
    renderSessions();
    await loadSession(cleanSess.id);
  };
  if ($("#btnMobSessions")) {
    $("#btnMobSessions").onclick = () => {
      const { close } = openSheet(`
        <div class="sheet-head"><div><span class="kicker">CHAT SESSIONS</span><h3>咨询会话列表</h3></div><button class="sheet-x" id="csX">×</button></div>
        <div class="list" style="margin-top:10px">
          ${state.sessions.map((s) => `<a data-pick-sid="${s.id}"><span>${esc(s.title)}</span><span class="muted">${esc(s.updated_at || "")}</span></a>`).join("")}
        </div>
      `);
      $("#csX").onclick = close;
      $$("[data-pick-sid]").forEach((a) => a.onclick = async () => {
        state.sid = Number(a.dataset.pickSid);
        close();
        renderSessions();
        await loadSession(state.sid);
      });
    };
  }
  $("#btnSend").onclick = sendChat;
  $("#q").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } };
}

function renderSessions() {
  const box = $("#sessions");
  if (!box) return;
  box.innerHTML = state.sessions.map((s) => `
    <div class="s ${s.id === state.sid ? "active" : ""}" data-id="${s.id}">
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">${esc((s.title || "").trim() || "新对话")}</span>
      <span>${esc((s.updated_at || "").slice(5, 10))}</span>
      <i class="s-del" data-del-sid="${s.id}" title="删除会话">×</i>
    </div>`).join("") || `<div class="empty">暂无会话</div>`;
  $$("#sessions .s").forEach((el) => el.onclick = async (e) => {
    if (e.target.dataset.delSid) return;
    state.sid = Number(el.dataset.id);
    renderSessions();
    await loadSession(state.sid);
  });
  $$("[data-del-sid]").forEach((btn) => btn.onclick = async (e) => {
    e.stopPropagation();
    const id = Number(btn.dataset.delSid);
    if (!confirm("删除这个咨询会话？")) return;
    try {
      await API.delSession(id);
      state.sessions = state.sessions.filter((x) => x.id !== id);
      if (!state.sessions.length) state.sessions = [await API.newSession()];
      state.sid = state.sessions[0].id;
      renderSessions();
      await loadSession(state.sid);
    } catch (err) { toast(err.message); }
  });
}

async function loadSession(id) {
  if (!id) return;
  const data = await API.session(id);
  if ($("#chatSub")) $("#chatSub").textContent = "当前会话：" + (data.session.title || "新的咨询") + " · 已自动注入近 7 日饮食摘要";
  $("#msgs").innerHTML = data.messages.length
    ? data.messages.map((m, idx) => `<div class="msg ${m.role === "user" ? "user" : ""}">
        <div class="who">${m.role === "user" ? "我" : "AI"}</div>
        <div class="bubble">${esc(m.content)}${m.role === "ai" ? `<div class="bubble-actions"><button data-fav-msg="${idx}">⭐ 收藏这条建议</button></div>` : ""}</div>
      </div>`).join("")
    : `<div class="empty">已关联你的身体档案与近 7 日饮食记录。<br/>试试问：“结合我今天的记录，晚餐吃什么好？”</div>`;
  $$("[data-fav-msg]").forEach((b) => b.onclick = async () => {
    const m = data.messages[Number(b.dataset.favMsg)];
    if (!m) return;
    try {
      await API.addCollect({ type: "健康建议", title: (data.session.title || "营养师建议").slice(0, 40), content: m.content });
      toast("已收藏该条建议");
    } catch (e) { toast(e.message); }
  });
  $("#msgs").scrollTop = $("#msgs").scrollHeight;
}

async function sendChat() {
  const q = $("#q");
  const text = q.value.trim();
  if (!text || !state.sid) return;
  q.value = "";
  const msgs = $("#msgs");
  if (msgs.querySelector(".empty")) msgs.innerHTML = "";
  msgs.insertAdjacentHTML("beforeend", `<div class="msg user"><div class="who">我</div><div class="bubble">${esc(text)}</div></div>`);
  msgs.insertAdjacentHTML("beforeend", `<div class="msg" id="typing"><div class="who">AI</div><div class="bubble">正在结合你的饮食档案思考…</div></div>`);
  msgs.scrollTop = msgs.scrollHeight;
  $("#btnSend").disabled = true;
  try {
    await API.sendMsg(state.sid, text);
    state.sessions = await API.sessions();
    renderSessions();
    await loadSession(state.sid);
  } catch (e) {
    $("#typing")?.remove();
    // 异常/断网时保留用户已输入内容，不丢失、不崩溃
    q.value = text;
    q.focus();
    msgs.insertAdjacentHTML("beforeend", `<div class="err-recover-card"><b>⚠️ 发送失败：${esc(e.message)}</b>已为你将刚才的问题保留在输入框中，恢复网络后可直接点击发送重试。</div>`);
    msgs.scrollTop = msgs.scrollHeight;
  } finally {
    $("#btnSend").disabled = false;
  }
}

/* ---------------- 历史记录（支持搜索、餐次筛选、补生成 AI 点评、AI 对话微调） ---------------- */
async function viewHistory() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  try {
    const allRows = await API.records();
    if (!allRows.length) {
      $("#view").innerHTML = `<div class="empty">还没有饮食记录，去首页拍一张餐食照片吧</div>`;
      return;
    }
    const q = state.historyQuery.trim();
    const mf = state.historyMealFilter;
    const rows = allRows.filter((r) => {
      if (mf && (r.meal_type || "加餐") !== mf) return false;
      if (q) {
        const names = (r.items || []).map((i) => i.name).join("、");
        if (!names.includes(q) && !(r.record_time || "").includes(q)) return false;
      }
      return true;
    });

    const groups = {};
    rows.forEach((r) => { const d = (r.record_time || "").slice(0, 10); (groups[d] = groups[d] || []).push(r); });
    const totalKcal = allRows.reduce((a, r) => a + Number(r.total.calories || 0), 0);
    const dayCount = new Set(allRows.map((r) => (r.record_time || "").slice(0, 10))).size;

    $("#view").innerHTML = `
      <div class="page-intro">按天回看每一餐。不仅能手动改克数，还能对任意历史记录补生成 AI 点评或用 AI 对话修正。</div>
      <div class="stats-strip">
        <div class="stat"><b>${allRows.length}</b><span>累计记录餐数</span></div>
        <div class="stat"><b>${Math.round(totalKcal)}</b><span>累计热量 kcal</span></div>
        <div class="stat"><b>${dayCount}</b><span>记录天数</span></div>
        <div class="stat"><b>${Math.round(totalKcal / Math.max(1, dayCount))}</b><span>日均 kcal</span></div>
      </div>
      <div class="history-toolbar">
        <div class="seg" id="hisMealSeg">
          <button data-m="" class="${mf === "" ? "on" : ""}">全部</button>
          ${MEAL.map((m) => `<button data-m="${m}" class="${mf === m ? "on" : ""}">${m}</button>`).join("")}
        </div>
        <div class="fs-input" style="margin:0;flex:1;min-width:200px">
          <input id="hisQ" value="${esc(q)}" placeholder="搜索菜品名或日期（如 番茄 / 2026-12）" />
          <button class="btn ghost" id="btnHisSearch">筛选</button>
        </div>
      </div>
      ${rows.length ? Object.keys(groups).sort().reverse().map((d) => {
        const arr = groups[d];
        const kcal = arr.reduce((a, r) => a + Number(r.total.calories || 0), 0);
        return `<div class="day-head"><b>${d}</b><i></i><span>${round(kcal)} kcal</span></div>
          <div class="card">${arr.map((r) => `
            <div class="meal-row">
              ${(r.illustration_path || r.image_path) ? `<img src="${esc(mediaSrc(r.illustration_path || r.image_path))}" alt=""/>` : `<div class="food-emoji">🍽️</div>`}
              <div class="grow">
                <div class="name">${esc((r.items || []).map((i) => i.name).join("、"))}</div>
                <div class="meta"><span class="meal-badge">${esc(r.meal_type || "加餐")}</span> ${esc((r.record_time || "").slice(11, 16))} · 蛋白 ${round(r.total.protein, 1)}g · 碳水 ${round(r.total.carbs, 1)}g</div>
              </div>
              <div class="kcal">${round(r.total.calories)}</div>
              <button class="btn sm ghost" data-cmt="${r.id}">${r.comment ? "看点评" : "AI 点评"}</button>
              <button class="btn sm ghost" data-edit="${r.id}">编辑</button>
              <button class="btn sm ghost" data-del="${r.id}">删除</button>
            </div>`).join("")}</div>`;
      }).join("") : `<div class="empty">没有匹配的记录</div>`}`;

    $$("#hisMealSeg button").forEach((b) => b.onclick = () => {
      state.historyMealFilter = b.dataset.m;
      viewHistory();
    });
    $("#btnHisSearch").onclick = () => { state.historyQuery = $("#hisQ").value; viewHistory(); };
    $("#hisQ").onkeydown = (e) => { if (e.key === "Enter") { state.historyQuery = $("#hisQ").value; viewHistory(); } };

    $$("#view [data-cmt]").forEach((b) => b.onclick = () => {
      const rec = allRows.find((x) => x.id === Number(b.dataset.cmt));
      if (rec && rec.comment) showComment(rec.comment);
      else generateAndShowComment(Number(b.dataset.cmt), () => viewHistory());
    });
    $$("#view [data-edit]").forEach((b) => b.onclick = () => {
      const rec = allRows.find((x) => x.id === Number(b.dataset.edit));
      if (rec) editRecord(rec);
    });
    $$("#view [data-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("删除这条饮食记录？")) return;
      try { await API.deleteRecord(Number(b.dataset.del)); state.dailyInsight = null; toast("已删除"); viewHistory(); } catch (e) { toast(e.message); }
    });
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function editRecord(rec) {
  const items = (rec.items || []).map((it) => ({ ...it, _base: Math.max(1, Number(it.portion) || 100) }));
  const { close } = openSheet(`
    <div class="sheet-head"><div><span class="kicker">EDIT MEAL</span><h3>修改这一餐</h3></div><button class="sheet-x" id="edX">×</button></div>
    <div class="muted" style="margin-bottom:10px">${esc((rec.record_time || "").slice(0, 16))} · 改动克数自动重算，或用下方 AI 一句话微调</div>
    <div id="editRows">${items.map((it, i) => `
      <div class="edit-row" style="display:flex;gap:10px;align-items:center;padding:9px 0;border-bottom:1px dashed var(--line)">
        <span style="flex:1;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.name)}</span>
        <input type="number" min="1" step="10" value="${round(it.portion)}" data-i="${i}"
          style="width:86px;border:1.5px solid var(--line);border-radius:10px;padding:7px 9px;text-align:right;background:#fffdf8" />
        <span style="width:20px;color:var(--muted);font-size:12px">g</span>
        <span class="ek" style="width:78px;text-align:right;font-weight:700;color:var(--pine)">${round(it.calories)} kcal</span>
      </div>`).join("")}</div>
    <div class="ai-refine-bar" style="margin-top:12px">
      <span class="refine-tag">✨ AI 微调</span>
      <input id="edAiText" placeholder="如：其实还喝了一碗紫菜蛋花汤" />
      <button class="btn sm ghost" id="btnEdAi">AI 更新</button>
    </div>
    <div class="row" style="margin-top:16px;gap:10px">
      <button class="btn primary block" id="btnEditSave">保存修改</button>
      <button class="btn ghost" id="btnEditCancel">取消</button>
    </div>
  `);
  $("#edX").onclick = close;
  $("#btnEditCancel").onclick = close;

  const recalc = () => items.map((it, i) => {
    const inp = $(`#editRows input[data-i="${i}"]`);
    const p = Math.max(1, Number(inp.value) || 1);
    const k = p / Math.max(1, it._base);
    it.portion = p;
    it._base = p;
    it.calories = Number(round(it.calories * k, 1));
    it.carbs = Number(round(it.carbs * k, 1));
    it.protein = Number(round(it.protein * k, 1));
    it.fat = Number(round(it.fat * k, 1));
    inp.closest(".edit-row").querySelector(".ek").textContent = round(it.calories) + " kcal";
    const { _base, ...rest } = it;
    return rest;
  });
  $$("#editRows input").forEach((inp) => inp.oninput = recalc);

  $("#btnEdAi").onclick = async () => {
    const ins = $("#edAiText").value.trim();
    if (ins.length < 2) return toast("请输入微调说明");
    const clean = recalc();
    close();
    loading(true, "AI 正在微调历史记录…", ins);
    try {
      await API.refineRecord(rec.id, ins, clean);
      state.dailyInsight = null;
      loading(false);
      toast("AI 微调已保存");
      viewHistory();
    } catch (e) { loading(false); toast(e.message); }
  };

  $("#btnEditSave").onclick = async () => {
    const clean = recalc();
    try {
      await API.updateRecord(rec.id, { items: clean });
      state.dailyInsight = null;
      close();
      toast("已保存");
      viewHistory();
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- 我的收藏（联动常吃食物一键记入 + AI 饮食方案 + 健康建议） ---------------- */
async function viewCollect() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  try {
    const rows = await API.collects(state.collectFilter || undefined);
    const tabs = [
      ["", "全部"],
      ["常吃食物", "常吃食物"],
      ["饮食方案", "AI 饮食方案"],
      ["健康建议", "AI 健康建议"],
    ];
    $("#view").innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
        <div class="page-intro" style="margin:0">收藏的常吃食物支持一键补录到今日饮食；AI 点评、定制食谱与营养师建议均可在此归档。</div>
        <div class="seg" id="colSeg">
          ${tabs.map(([v, n]) => `<button data-c="${v}" class="${state.collectFilter === v ? "on" : ""}">${n}</button>`).join("")}
        </div>
      </div>
      ${rows.length ? `<div class="grid three">${rows.map((c) => {
        let foodObj = null;
        if (c.type === "常吃食物") {
          try { foodObj = JSON.parse(c.content); } catch (e) { }
        }
        return `<div class="card" style="display:flex;flex-direction:column">
          <div class="row" style="justify-content:space-between;align-items:center">
            <span class="pill ${c.type === "常吃食物" ? "" : c.type === "饮食方案" ? "" : "amber"}">${esc(c.type)}</span>
            <span class="muted">${esc(c.created_at)}</span>
          </div>
          <h3 style="margin:10px 0 6px">${esc(c.title)}</h3>
          ${foodObj ? `
            <div class="muted" style="line-height:1.7;flex:1">
              默认份量：一${esc(foodObj.unit || "份")} ${round(foodObj.unit_weight)}g ≈ <b>${Math.round(foodObj.kcal * (foodObj.unit_weight || 100) / 100)} kcal</b><br/>
              每100g：碳水 ${round(foodObj.carbs, 1)}g · 蛋白 ${round(foodObj.protein, 1)}g · 脂肪 ${round(foodObj.fat, 1)}g
            </div>
          ` : `<div class="muted" style="white-space:pre-wrap;max-height:150px;overflow:auto;flex:1">${esc(c.content)}</div>`}
          <div class="row" style="margin-top:14px;justify-content:space-between;align-items:center">
            ${foodObj ? `<button class="btn sm primary" data-log-col="${c.id}">＋ 记入今日</button>` : `<button class="btn sm ghost" data-view-col="${c.id}">展开全文</button>`}
            <button class="btn sm ghost" data-cid="${c.id}">取消收藏</button>
          </div>
        </div>`;
      }).join("")}</div>` : `<div class="empty">当前分类下还没有收藏。可在「食物图鉴」「AI 定制食谱」或「单餐点评」中点击 ⭐ 收藏。</div>`}`;

    $$("#colSeg button").forEach((b) => b.onclick = () => { state.collectFilter = b.dataset.c; viewCollect(); });
    $$("[data-log-col]").forEach((b) => b.onclick = async () => {
      const c = rows.find((x) => x.id === Number(b.dataset.logCol));
      if (!c) return;
      try {
        const f = JSON.parse(c.content);
        await addFoodQuick(f);
      } catch (e) { toast("解析食物信息失败"); }
    });
    $$("[data-view-col]").forEach((b) => b.onclick = () => {
      const c = rows.find((x) => x.id === Number(b.dataset.viewCol));
      if (!c) return;
      const { close } = openSheet(`
        <div class="sheet-head"><div><span class="kicker">${esc(c.type)}</span><h3>${esc(c.title)}</h3></div><button class="sheet-x" id="vcX">×</button></div>
        <div class="cmt-body" style="margin-top:12px">${esc(c.content)}</div>
      `);
      $("#vcX").onclick = close;
    });
    $$("#view [data-cid]").forEach((b) => b.onclick = async () => {
      try { await API.delCollect(Number(b.dataset.cid)); viewCollect(); toast("已取消收藏"); } catch (e) { toast(e.message); }
    });
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- 我的设置（身体档案完整度 + BMI + AI 多模型工作台 + 常驻管理后台入口） ---------------- */
async function viewSettings() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  const [u, d] = await Promise.all([API.profile(), API.daily().catch(() => null)]);
  state.profile = u;
  const goals = ["减脂", "增肌", "维持"];
  const filled = [u.nickname, u.height, u.weight, u.age, u.goal].filter(Boolean).length;
  const completeness = Math.round(filled / 5 * 100);
  const bmi = (u.height && u.weight) ? round(u.weight / Math.pow(u.height / 100, 2), 1) : "--";

  $("#view").innerHTML = `
    <div class="profile-hero">
      <div class="ph-avatar">${esc((u.nickname || "U").slice(0, 1))}</div>
      <div class="ph-meta">
        <b>${esc(u.nickname)} <span class="pill" style="margin-left:6px">档案完整度 ${completeness}%</span></b>
        <span>目标：${esc(u.goal || "维持")} · 身高 ${u.height ? round(u.height, 0) + " cm" : "未填"} · 体重 ${u.weight ? round(u.weight, 1) + " kg" : "未填"} · BMI ${bmi} · 推荐预算 ${d?.target_kcal || 2000} kcal/天</span>
      </div>
      <div class="ph-tag">MEMBER · ${esc(u.account || "")}</div>
    </div>
    <div class="grid two">
      <div class="card">
        <h3>身体档案与营养基准</h3>
        <div class="sub">用于 AI 计算个性化每日热量预算、单餐点评与 7 天食谱定制</div>
        <form id="prof" style="margin-top:14px">
          <div class="form-grid">
            <label class="field"><span>昵称</span><input id="pNick" value="${esc(u.nickname)}" /></label>
            <label class="field"><span>手机号（选填）</span><input id="pPhone" value="${esc(u.phone || "")}" /></label>
            <label class="field"><span>身高（cm）</span><input id="pHeight" type="number" step="0.5" value="${u.height || ""}" /></label>
            <label class="field"><span>体重（kg）</span><input id="pWeight" type="number" step="0.1" value="${u.weight || ""}" /></label>
            <label class="field"><span>年龄</span><input id="pAge" type="number" min="10" max="120" value="${u.age || ""}" /></label>
            <label class="field"><span>健康目标</span>
              <select id="pGoal">${goals.map((g) => `<option ${u.goal === g ? "selected" : ""}>${g}</option>`).join("")}</select>
            </label>
          </div>
          <button class="btn primary" style="margin-top:16px" type="submit">保存身体档案</button>
        </form>
      </div>
      <div class="card">
        <h3>AI 引擎、后台与系统支持</h3>
        <div class="list" style="margin-top:6px">
          <a id="lnkOnboard"><span><b>🧭 新手引导与示例数据</b>（首次使用 3 步快速上手）</span><span class="muted">打开引导 →</span></a>
          <a id="lnkMetab"><span><b>🔬 科学代谢计算实验室</b>（BMR / TDEE / 宏量 DRI 测算）</span><span class="muted">立即测算 →</span></a>
          <a id="lnkEngine"><span><b>✨ AI 智能服务状态</b>（视觉识图与营养推理通道检测）</span><span class="muted">查看与自检 →</span></a>
          <a id="lnkAdmin" href="/admin/" target="_blank"><span><b>🛠️ 管理后台</b>（/admin 数据看板与六大模块）</span><span class="muted">${u.role === "admin" ? "直接进入" : "打开后台登录页"} ↗</span></a>
          <a id="lnkLog"><span>更新记录（仓库与后台双写）</span><span class="muted">查看 v1.2.2 →</span></a>
          <a id="lnkFeed"><span>意见反馈</span><span class="muted">提交问题或建议 →</span></a>
          <a id="lnkDisc"><span>业务边界与免责声明</span><span class="muted">查看 →</span></a>
          <a id="lnkOut"><span style="color:#b33;font-weight:600">退出当前账号</span><span></span></a>
        </div>
        <div class="muted" style="margin-top:14px;line-height:1.75">
          当前版本：<b>v1.0.0</b>（清新青柠 1:1 移动端视觉 · 饮食公式卡 · 体重秤表盘 · 食物扭蛋机 · BMI 风险预测 · 多主题工作室）<br/>
          食物识别、营养估算、食谱规划与咨询建议均由 AI 实时驱动，标注“AI 估算，仅供参考”；<br/>
          严格遵守非医疗边界：不提供疾病诊断、药品名称与剂量建议。
        </div>
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <h3>🎨 界面主题视觉工作室</h3>
      <div class="sub">一键切换 4 套高审美配色风格，实时生效并自动保存在本机</div>
      <div class="theme-gallery" id="settingsThemeGallery">${buildThemeGalleryHtml()}</div>
    </div>`;

  $("#prof").onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      nickname: $("#pNick").value.trim(),
      phone: $("#pPhone").value.trim() || null,
      height: $("#pHeight").value ? Number($("#pHeight").value) : null,
      weight: $("#pWeight").value ? Number($("#pWeight").value) : null,
      age: $("#pAge").value ? Number($("#pAge").value) : null,
      goal: $("#pGoal").value,
    };
    try {
      const nu = await API.saveProfile(body);
      API.setAuth(API.token, nu);
      state.profile = nu;
      $("#uname").textContent = nu.nickname;
      $("#avatar").textContent = (nu.nickname || "U").slice(0, 1);
      toast("身体档案已保存，推荐预算已同步更新");
      viewSettings();
    } catch (err) { toast(err.message); }
  };

  $("#lnkEngine").onclick = openAiEngineModal;
  if ($("#lnkOnboard")) $("#lnkOnboard").onclick = openOnboardingSheet;
  if ($("#lnkMetab")) $("#lnkMetab").onclick = openMetabolismCalcSheet;
  $$("#settingsThemeGallery .theme-opt").forEach((b) => b.onclick = () => {
    applyTheme(b.dataset.themeId);
    $$("#settingsThemeGallery .theme-opt").forEach((x) => x.classList.toggle("active", x.dataset.themeId === b.dataset.themeId));
  });

  $("#lnkLog").onclick = async () => {
    try {
      const rows = await API.changelogs();
      const { close } = openSheet(`
        <div class="sheet-head"><div><span class="kicker">CHANGELOG</span><h3>版本更新记录</h3></div><button class="sheet-x" id="lgX">×</button></div>
        <div class="timeline" style="margin-top:14px">${rows.map((r) => `
          <div class="tl-item">
            <div class="tl-head"><b>${esc(r.version)}</b><span class="pill">${esc(r.type)}</span><span class="muted">${esc(r.created_at)}</span></div>
            <div class="tl-body"><b>${esc(r.title)}</b>\n${esc(r.content)}</div>
          </div>`).join("")}</div>
      `);
      $("#lgX").onclick = close;
    } catch (e) { toast(e.message); }
  };

  $("#lnkFeed").onclick = () => {
    const { close } = openSheet(`
      <div class="sheet-head"><div><span class="kicker">FEEDBACK</span><h3>意见反馈</h3></div><button class="sheet-x" id="fbX">×</button></div>
      <textarea id="fb" style="width:100%;height:110px;border:1px solid var(--line);border-radius:12px;padding:10px;margin-top:12px" placeholder="识别不准、想要新功能或界面建议，都可以写在这里（管理后台将同步收到）"></textarea>
      <button class="btn primary block" id="fbSend" style="margin-top:12px">提交至管理后台</button>
    `);
    $("#fbX").onclick = close;
    $("#fbSend").onclick = async () => {
      const v = $("#fb").value.trim();
      if (v.length < 2) return toast("请至少输入 2 个字");
      try { await API.feedback(v); close(); toast("反馈已提交，谢谢！"); } catch (e) { toast(e.message); }
    };
  };

  $("#lnkDisc").onclick = () => {
    const { close } = openSheet(`
      <div class="sheet-head"><div><span class="kicker">DISCLAIMER</span><h3>业务边界与免责声明</h3></div><button class="sheet-x" id="dcX">×</button></div>
      <div style="font-size:13.2px;color:var(--ink-2);line-height:1.85;margin-top:12px">
        1. 本应用提供的食物识别、营养估算、食谱规划与健康生活建议均由 AI 模型实时生成，可能存在误差，仅供参考。<br/>
        2. 严格遵守健康生活助手边界：不提供疾病诊断、药品名称、用药剂量与处方建议，不替代医生面诊。<br/>
        3. 如出现持续或加重的身体不适，请及时前往正规医疗机构就诊。<br/>
        4. 本内容仅为生活参考，不能替代医生面诊，身体不适持续请及时就医。
      </div>
    `);
    $("#dcX").onclick = close;
  };

  if ($("#lnkAdmin")) {
    $("#lnkAdmin").onclick = (e) => {
      if (API.user?.role === "admin") {
        localStorage.setItem("ha_admin_token", API.token || "android-local-token");
        localStorage.setItem("ha_admin_user", JSON.stringify(API.user));
      }
      if (location.protocol === "file:" || window.AndroidDietDB) {
        e.preventDefault();
        location.href = "admin/index.html";
      }
    };
  }

  $("#lnkOut").onclick = () => {
    if (state.fastTimer) { clearInterval(state.fastTimer); state.fastTimer = null; }
    if (typeof window.__androidLogout === "function") window.__androidLogout();
    API.setAuth("", null);
    localStorage.removeItem("ha_admin_token");
    localStorage.removeItem("ha_admin_user");
    state.profile = null;
    state.daily = null;
    state.dailyInsight = null;
    $("#shell").classList.add("hidden");
    if ($("#robotFab")) $("#robotFab").classList.add("hidden");
    if ($("#robotFloatWin")) $("#robotFloatWin").classList.add("hidden");
    $("#auth").classList.remove("hidden");
    if ($("#acc")) $("#acc").value = "admin";
    if ($("#pwd")) $("#pwd").value = "";
    if ($("#authErr")) $("#authErr").textContent = "";
    toast("已退出登录，请重新登录");
  };
}

/* ---------------- 三模态餐食画面切换（原图 / Canvas 速绘卡通 / Nano Banana AI 插画） ---------------- */
function setupMediaSwitcher(url, recordId, onIllustReady) {
  const img = $("#recImg"), canvas = $("#recCanvas"), illustImg = $("#recIllustImg"), media = $("#recMedia");
  if (!img || !canvas || !media) return;
  let cartoonDrawn = false;
  const ensureCartoon = () => {
    if (cartoonDrawn) return;
    try {
      const c = cartoonize(img);
      canvas.width = c.width; canvas.height = c.height;
      canvas.getContext("2d").drawImage(c, 0, 0);
      cartoonDrawn = true;
    } catch (e) { }
  };
  if (img.complete && img.naturalWidth) ensureCartoon(); else img.onload = ensureCartoon;

  const setMode = (mode) => {
    media.classList.remove("photo", "cartoon", "illust");
    media.classList.add(mode);
    $$("#mediaSeg button").forEach((x) => x.classList.toggle("on", x.dataset.t === mode));
  };

  $$("#mediaSeg button").forEach((b) => b.onclick = async () => {
    const mode = b.dataset.t;
    if (mode === "cartoon") {
      ensureCartoon();
      setMode("cartoon");
      return;
    }
    if (mode === "photo") {
      setMode("photo");
      return;
    }
    if (mode === "illust") {
      if (illustImg && illustImg.getAttribute("src")) {
        illustImg.classList.remove("hidden");
        setMode("illust");
        return;
      }
      loading(true, "AI 正在手绘这一餐…", "正在生成清新食物图鉴水彩插画");
      try {
        const res = await API.illustrateRecord(recordId);
        loading(false);
        if (illustImg) {
          illustImg.src = "/" + res.illustration_path;
          illustImg.classList.remove("hidden");
        }
        if (onIllustReady) onIllustReady(res.illustration_path);
        setMode("illust");
        toast("已生成手绘餐食插画");
      } catch (e) {
        loading(false);
        toast(e.message);
      }
    }
  });
}

/* ==========================================================================
   v0.8.0 新增模块：多主题视觉工作室 / 配料表红绿灯扫描 / AI 冰箱余额大厨 /
   食物深度对比 PK / 五维雷达图与 28 天热力图 / CSV 导出与高清饮食健康海报
   ========================================================================== */

const THEMES = [
  { id: "fresh", name: "清新青柠", desc: "参考图 1:1 · 青柠浅绿 + 纯白圆角", swatches: ["#dff6b8", "#1ea861", "#ffffff"] },
  { id: "botanical", name: "松柏图鉴", desc: "奶油纸感 · 经典松柏绿", swatches: ["#f7f2e6", "#17483a", "#f6dc9b"] },
  { id: "night", name: "暗夜松林", desc: "深墨绿护眼深色 · 琥珀金", swatches: ["#0f1714", "#6ed4a4", "#e6be6c"] },
  { id: "citrus", name: "日落柑橘", desc: "暖杏杂志风 · 陶土橘", swatches: ["#fdf4ea", "#b94e2c", "#f7cf7d"] },
  { id: "mist", name: "晨雾极简", desc: "北欧冷调 · 岩板蓝", swatches: ["#f2f5f8", "#1e4d6b", "#2c8a72"] },
];

function getSavedTheme() {
  const t = localStorage.getItem("ha_theme") || "fresh";
  return THEMES.some((x) => x.id === t) ? t : "fresh";
}

function applyTheme(themeId) {
  const t = THEMES.find((x) => x.id === themeId) || THEMES[0];
  if (t.id === "fresh") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t.id);
  localStorage.setItem("ha_theme", t.id);
  const lbl = $("#themeLabel");
  if (lbl) lbl.textContent = t.name;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t.swatches[0]);
}

function initTheme() {
  applyTheme(getSavedTheme());
}

function buildThemeGalleryHtml() {
  const cur = getSavedTheme();
  return THEMES.map((t) => `
    <button type="button" class="theme-opt ${cur === t.id ? "active" : ""}" data-theme-id="${t.id}">
      <div class="swatches">${t.swatches.map((c) => `<i style="background:${c}"></i>`).join("")}</div>
      <b>${esc(t.name)}</b>
      <small>${esc(t.desc)}</small>
    </button>`).join("");
}

function openThemeModal() {
  const { close } = openSheet(`
    <div class="sheet-head"><div><span class="kicker">VISUAL THEME STUDIO</span><h3>切换界面主题风格</h3></div><button class="sheet-x" id="tmX">×</button></div>
    <p class="muted" style="margin:6px 0 10px">告别单一配色，自由切换 4 套精心调校的编辑级主题，支持深色护眼模式。</p>
    <div class="theme-gallery" id="modalThemeGallery">${buildThemeGalleryHtml()}</div>
  `, true);
  $("#tmX").onclick = close;
  $$("#modalThemeGallery .theme-opt").forEach((b) => b.onclick = () => {
    applyTheme(b.dataset.themeId);
    $$("#modalThemeGallery .theme-opt").forEach((x) => x.classList.toggle("active", x.dataset.themeId === b.dataset.themeId));
    toast("已切换主题：" + (THEMES.find((t) => t.id === b.dataset.themeId)?.name || ""));
  });
}

/* ---------------- 首页三餐热量节律对比条 ---------------- */
function buildMealRhythmHtml(d, budget) {
  const meals = d?.meals || {};
  const specs = [
    { key: "早", name: "早餐", pct: 0.30, color: "#e8b454" },
    { key: "午", name: "午餐", pct: 0.40, color: "#4aa374" },
    { key: "晚", name: "晚餐", pct: 0.25, color: "#4d8ec7" },
    { key: "加餐", name: "加餐", pct: 0.05, color: "#d87d56" },
  ];
  const cols = specs.map((s) => {
    const kcal = Math.round((meals[s.key] || []).reduce((a, r) => a + Number(r.calories || 0), 0));
    const rec = Math.max(80, Math.round((budget || 1800) * s.pct));
    const fill = Math.min(100, Math.round(kcal / rec * 100));
    return `<div class="rhythm-col">
      <div class="r-top"><span>${s.name}</span><b>${kcal}/${rec}</b></div>
      <div class="r-track"><div class="r-fill" style="width:${fill}%;background:${kcal > rec * 1.2 ? "#d64541" : s.color}"></div></div>
    </div>`;
  }).join("");
  return `<div class="rhythm-strip">
    <div class="rhythm-head"><b>三餐热量节律（推荐 3 : 4 : 2.5 : 0.5）</b><span>实际 / 建议 kcal</span></div>
    <div class="rhythm-bars">${cols}</div>
  </div>`;
}

/* ---------------- AI 包装食品配料表 / 营养成分表红绿灯扫描仪 ---------------- */
function pickLabelImage() {
  if (state.aiHealth && !state.aiHealth.vision_ready) {
    toast("视觉 AI 未就绪，请先配置 AI 引擎");
    openAiEngineModal();
    return;
  }
  const inp = $("#labelInput");
  if (inp) inp.click();
}

function openLabelResultSheet(res) {
  const p = res.per_100g || {};
  const tl = res.traffic_lights || {};
  const tlCls = (v) => (v === "高" ? "high" : v === "低" ? "low" : "mid");
  const grades = ["A", "B", "C", "D", "E"];
  const defG = Math.round(res.serving_size_g || 100);

  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">AI LABEL SCANNER · 智能营养解读</span><h3>🏷️ ${esc(res.product_name || "包装食品解读")}</h3></div>
      <button class="sheet-x" id="lblX">×</button>
    </div>
    <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:8px">
      <div>
        <div class="muted" style="font-size:11.5px">Nutri-Score 综合营养红绿灯评级</div>
        <div class="nutri-score-bar">
          ${grades.map((g) => `<span class="ns-pill ns-${g} ${res.nutri_grade === g ? "active" : ""}">${g}</span>`).join("")}
        </div>
      </div>
      <div style="text-align:right">
        <div style="font-family:var(--display);font-size:28px;font-weight:800;color:var(--pine);line-height:1">${res.score || 65}<small style="font-size:12px;color:var(--muted)"> /100</small></div>
        <div class="muted" style="font-size:11px">${esc(res.serving_desc || "每 100g 参考")}</div>
      </div>
    </div>

    <div class="traffic-grid">
      <div class="tl-card"><small>能量/100g</small><b>${round(p.calories)}</b><span class="tl-tag ${tlCls(tl.energy)}">${esc(tl.energy || "中")}</span></div>
      <div class="tl-card"><small>糖/100g</small><b>${round(p.sugar, 1)}g</b><span class="tl-tag ${tlCls(tl.sugar)}">${esc(tl.sugar || "中")}</span></div>
      <div class="tl-card"><small>脂肪/100g</small><b>${round(p.fat, 1)}g</b><span class="tl-tag ${tlCls(tl.fat)}">${esc(tl.fat || "中")}</span></div>
      <div class="tl-card"><small>钠/100g</small><b>${round(p.sodium_mg)}mg</b><span class="tl-tag ${tlCls(tl.sodium)}">${esc(tl.sodium || "中")}</span></div>
    </div>

    <div class="muted" style="font-size:12px;margin:4px 0 8px">
      每 100g 宏量：碳水 <b>${round(p.carbs, 1)}g</b> · 蛋白质 <b>${round(p.protein, 1)}g</b> · 脂肪 <b>${round(p.fat, 1)}g</b>${p.fiber ? ` · 膳食纤维 <b>${round(p.fiber, 1)}g</b>` : ""}
    </div>

    ${(res.highlights || []).length ? `<div class="hl-chips">${res.highlights.map((x) => `<span>✓ ${esc(x)}</span>`).join("")}</div>` : ""}
    ${(res.risk_flags || []).length ? `<div class="risk-list">${res.risk_flags.map((rf) => `<div class="risk-item"><b>⚠ ${esc(rf.name)}</b>${esc(rf.reason || "")}</div>`).join("")}</div>` : ""}

    <div class="cmt-body" style="margin-top:10px"><b>AI 选购与食用建议：</b>${esc(res.advice || "")}\n<small class="muted">${esc(res.note || "")}</small></div>

    <div class="row" style="gap:10px;align-items:center;margin-top:14px;flex-wrap:wrap">
      <label class="field" style="margin:0;flex:1;min-width:130px"><span>本次食用克数（g）</span><input id="lblGrams" type="number" min="5" max="1000" value="${defG}" /></label>
      <label class="field" style="margin:0;width:110px"><span>餐次</span>
        <select id="lblMeal">${MEAL.map((m) => `<option ${m === "加餐" ? "selected" : ""}>${m}</option>`).join("")}</select>
      </label>
      <button class="btn primary" id="lblLog" style="margin-top:18px">一键记入今日</button>
    </div>
  `, true);

  $("#lblX").onclick = close;
  $("#lblLog").onclick = async () => {
    const g = Math.max(5, Number($("#lblGrams").value) || defG);
    const k = g / 100;
    const meal = $("#lblMeal").value || "加餐";
    try {
      await API.createRecord([{
        name: res.product_name || "包装食品",
        portion: g,
        unit: "克",
        calories: Math.round((p.calories || 0) * k),
        carbs: Number(((p.carbs || 0) * k).toFixed(1)),
        protein: Number(((p.protein || 0) * k).toFixed(1)),
        fat: Number(((p.fat || 0) * k).toFixed(1)),
      }], meal);
      close();
      toast(`已将「${res.product_name}」(${g}g) 记入${meal}`);
      if (state.view === "home") refreshHome();
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- AI 冰箱食材做菜 / 热量余额智能配餐 ---------------- */
function openFridgeCookSheet(remainKcal) {
  const presets = ["鸡蛋", "鸡胸肉", "西兰花", "番茄", "豆腐", "虾仁", "牛腱子", "燕麦", "生菜", "香菇", "土豆", "全麦面包", "酸奶", "玉米"];
  const tools = ["不限（快手家常）", "空气炸锅", "电饭煲一锅出", "免开火冷拼", "少油快炒"];
  const picked = new Set(["鸡蛋", "西兰花", "鸡胸肉"]);

  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">AI FRIDGE CHEF · 热量余额配餐</span><h3>🧊 冰箱里有什么？AI 帮你配一餐</h3></div>
      <button class="sheet-x" id="fcX">×</button>
    </div>
    <p class="muted" style="margin:6px 0 8px">当前今日剩余热量预算约 <b style="color:var(--pine)">${Math.round(remainKcal || 450)} kcal</b>。点选或输入手头食材，AI 按预算实时生成快手菜谱。</p>
    <div class="ing-chips" id="fcChips">
      ${presets.map((p) => `<button type="button" class="ing-chip ${picked.has(p) ? "on" : ""}" data-ing="${p}">${p}</button>`).join("")}
    </div>
    <div class="row" style="gap:10px;flex-wrap:wrap">
      <label class="field" style="flex:1.4;min-width:180px;margin-bottom:10px"><span>补充其他食材（空格或逗号分隔）</span><input id="fcExtra" placeholder="如：金针菇、黑胡椒、魔芋丝" /></label>
      <label class="field" style="flex:1;min-width:130px;margin-bottom:10px"><span>偏好厨具</span><select id="fcTool">${tools.map((t) => `<option>${t}</option>`).join("")}</select></label>
      <label class="field" style="width:92px;margin-bottom:10px"><span>餐次</span><select id="fcMeal">${MEAL.map((m) => `<option ${m === guessMeal() ? "selected" : ""}>${m}</option>`).join("")}</select></label>
    </div>
    <button class="btn primary block" id="fcGo">✨ 让 AI 按今日余额生成快手菜谱</button>
    <div id="fcOut"></div>
  `, true);

  $("#fcX").onclick = close;
  $$("#fcChips .ing-chip").forEach((b) => b.onclick = () => {
    const ing = b.dataset.ing;
    if (picked.has(ing)) picked.delete(ing); else picked.add(ing);
    b.classList.toggle("on", picked.has(ing));
  });

  $("#fcGo").onclick = async () => {
    const extras = ($("#fcExtra").value || "").split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean);
    const allIngs = Array.from(new Set([...picked, ...extras]));
    if (!allIngs.length) return toast("请至少选择或输入 1 种食材");
    const out = $("#fcOut");
    out.innerHTML = `<div class="muted" style="padding:16px 0;text-align:center">✨ AI 正在结合你今日热量余额与冰箱食材设计菜谱…</div>`;
    try {
      const meal = $("#fcMeal").value || guessMeal();
      const res = await API.fridgeCook({
        ingredients: allIngs,
        tool: $("#fcTool").value,
        meal_type: meal,
      });
      out.innerHTML = `
        <div class="cmt-body" style="margin-top:12px">💡 ${esc(res.budget_tip || "")}</div>
        <div class="recipe-gen-list">
          ${(res.recipes || []).map((r, idx) => `
            <div class="recipe-gen-card">
              <div class="recipe-gen-head">
                <div>
                  <h4>${esc(r.emoji || "🍳")} ${esc(r.name)}</h4>
                  <div class="muted" style="font-size:11.5px;margin-top:2px">${esc(r.cook_time)} · ${esc(r.difficulty)} · ${esc(r.match_reason)}</div>
                </div>
                <div style="text-align:right;flex:none">
                  <b style="font-family:var(--display);font-size:18px;color:var(--pine)">${r.kcal}</b> <small class="muted">kcal</small>
                  <div class="muted" style="font-size:10.5px">碳${r.carbs}g 蛋${r.protein}g 脂${r.fat}g</div>
                </div>
              </div>
              <div class="hl-chips" style="margin-top:8px">${(r.ingredients || []).map((x) => `<span>${esc(x)}</span>`).join("")}</div>
              <ol class="recipe-gen-steps">${(r.steps || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
              <div class="row" style="gap:8px">
                <button class="btn sm primary" data-fc-log="${idx}">一键记入${meal}</button>
                <button class="btn sm ghost" data-fc-fav="${idx}">⭐ 收藏此菜谱</button>
              </div>
            </div>`).join("")}
        </div>
        <p class="hint" style="text-align:left">${esc(res.disclaimer || "")}</p>`;

      $$("[data-fc-log]", out).forEach((b) => b.onclick = async () => {
        const r = res.recipes[Number(b.dataset.fcLog)];
        try {
          await API.createRecord([{
            name: r.name, portion: 1, unit: "份",
            calories: r.kcal, carbs: r.carbs, protein: r.protein, fat: r.fat,
          }], meal);
          toast(`已将「${r.name}」记入${meal}`);
          close();
          if (state.view === "home") refreshHome();
        } catch (e) { toast(e.message); }
      });
      $$("[data-fc-fav]", out).forEach((b) => b.onclick = async () => {
        const r = res.recipes[Number(b.dataset.fcFav)];
        try {
          await API.addCollect({
            type: "饮食方案",
            title: `${r.emoji || "🍳"} ${r.name}（${r.kcal} kcal）`,
            content: `食材：${(r.ingredients || []).join("、")}\n营养：碳水 ${r.carbs}g · 蛋白质 ${r.protein}g · 脂肪 ${r.fat}g\n做法：\n${(r.steps || []).map((s, i) => `${i + 1}. ${s}`).join("\n")}`,
          });
          toast("已收藏到「我的收藏」");
        } catch (e) { toast(e.message); }
      });
    } catch (e) {
      out.innerHTML = `<div class="err" style="margin-top:12px">${esc(e.message)}</div>`;
    }
  };
}

/* ---------------- 食物图鉴对比 PK 实验室 ---------------- */
function renderPkDock() {
  const wrap = $("#pkDockWrap");
  if (!wrap) return;
  const foods = pkSelectedIds.map((id) => libCache.find((x) => x.id === id)).filter(Boolean);
  if (!foods.length) { wrap.innerHTML = ""; return; }
  wrap.innerHTML = `
    <div class="pk-dock">
      <div>
        <b>⚖️ 食物营养对比 PK（${foods.length}/2）</b>
        <small style="display:block">${foods.map((f) => `${f.emoji || "🍽️"} ${f.name}`).join("  VS  ")}${foods.length < 2 ? "（请再选 1 种食物）" : ""}</small>
      </div>
      <div class="row" style="gap:8px">
        <button class="btn sm ghost-light" id="btnPkClear">清空</button>
        <button class="btn sm" style="background:var(--butter);color:#1b2c22" id="btnPkStart" ${foods.length < 2 ? "disabled" : ""}>开始深度 PK →</button>
      </div>
    </div>`;
  $("#btnPkClear").onclick = () => { pkSelectedIds = []; renderLib(); renderPkDock(); };
  if ($("#btnPkStart")) $("#btnPkStart").onclick = () => { if (foods.length === 2) openFoodPkModal(foods[0], foods[1]); };
}

function openFoodPkModal(a, b) {
  const row = (label, va, vb, unit = "") => {
    const max = Math.max(1, Number(va || 0), Number(vb || 0));
    const pa = Math.round(Number(va || 0) / max * 100);
    const pb = Math.round(Number(vb || 0) / max * 100);
    return `<div class="pk-row">
      <div class="val l">${round(va, 1)}${unit}</div>
      <div class="track rev"><div class="fill-a" style="width:${pa}%"></div></div>
      <div class="lbl">${label}</div>
      <div class="track"><div class="fill-b" style="width:${pb}%"></div></div>
      <div class="val">${round(vb, 1)}${unit}</div>
    </div>`;
  };
  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">NUTRITION PK LAB</span><h3>⚖️ 食物营养深度对比</h3></div>
      <button class="sheet-x" id="pkX">×</button>
    </div>
    <div class="pk-grid">
      <div class="pk-side"><img class="real-food-img lg" style="margin:0 auto 6px;display:block" src="${foodPhoto(a.name, a.category)}" alt="${esc(a.name)}"/><b>${esc(a.name)}</b><small class="muted">${esc(a.category)} · 每100g</small></div>
      <div class="pk-side"><img class="real-food-img lg" style="margin:0 auto 6px;display:block" src="${foodPhoto(b.name, b.category)}" alt="${esc(b.name)}"/><b>${esc(b.name)}</b><small class="muted">${esc(b.category)} · 每100g</small></div>
    </div>
    <div class="pk-bars">
      ${row("热量", a.kcal, b.kcal, " kcal")}
      ${row("蛋白质", a.protein, b.protein, "g")}
      ${row("碳水", a.carbs, b.carbs, "g")}
      ${row("脂肪", a.fat, b.fat, "g")}
      ${(a.gi || b.gi) ? row("升糖 GI", a.gi || 0, b.gi || 0, "") : ""}
    </div>
    <button class="btn primary block" id="btnPkAi">✨ 请 AI 营养师结合我的档案给对比结论</button>
    <div id="pkAiOut"></div>
  `, true);
  $("#pkX").onclick = close;
  $("#btnPkAi").onclick = async () => {
    const box = $("#pkAiOut");
    box.innerHTML = `<div class="muted" style="padding:12px 0;text-align:center">AI 正在结合你的健康目标分析两者优劣…</div>`;
    try {
      const res = await API.compareFoods({ food_a: a, food_b: b });
      box.innerHTML = `
        <div class="cmt-body" style="margin-top:12px">
          <b style="color:var(--pine);font-size:14.5px">🏆 ${esc(res.winner_label || "AI 对比结论")}</b>
          <div style="margin:6px 0">${esc(res.headline || "")}</div>
          ${(res.key_diffs || []).map((d) => `<div>• ${esc(d)}</div>`).join("")}
          <div style="margin-top:8px"><b>选 ${esc(a.name)}：</b>${esc(res.best_for_a || "")}</div>
          <div><b>选 ${esc(b.name)}：</b>${esc(res.best_for_b || "")}</div>
          <div style="margin-top:6px;color:var(--pine-2)"><b>替换建议：</b>${esc(res.swap_tip || "")}</div>
          <small class="muted" style="display:block;margin-top:6px">${esc(res.disclaimer || "")}</small>
        </div>`;
    } catch (e) {
      box.innerHTML = `<div class="err" style="margin-top:10px">${esc(e.message)}</div>`;
    }
  };
}

/* ---------------- 五维营养雷达 SVG + 28 天自律热力图 + CSV 导出 + 健康海报 ---------------- */
function buildRadarSvg(radar) {
  const cx = 130, cy = 122, R = 82;
  const n = radar.length || 5;
  const pt = (i, r) => {
    const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
  };
  const rings = [0.25, 0.5, 0.75, 1.0].map((k) => {
    const pts = Array.from({ length: n }, (_, i) => pt(i, R * k).map((v) => v.toFixed(1)).join(",")).join(" ");
    return `<polygon points="${pts}" fill="none" stroke="var(--line-2)" stroke-width="1" stroke-dasharray="${k === 1 ? "" : "3 3"}"/>`;
  }).join("");
  const axes = Array.from({ length: n }, (_, i) => {
    const [x, y] = pt(i, R);
    return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--line)" stroke-width="1"/>`;
  }).join("");
  const dataPts = radar.map((d, i) => pt(i, R * Math.max(0.08, (d.score || 0) / 100)).map((v) => v.toFixed(1)).join(",")).join(" ");
  const dots = radar.map((d, i) => {
    const [x, y] = pt(i, R * Math.max(0.08, (d.score || 0) / 100));
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="var(--pine)"/>`;
  }).join("");
  const labels = radar.map((d, i) => {
    const [x, y] = pt(i, R + 22);
    return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--ink-2)">${esc(d.label)}</text>`;
  }).join("");
  return `<svg class="radar-svg" viewBox="0 0 260 245">
    ${rings}${axes}
    <polygon points="${dataPts}" fill="rgba(23,72,58,0.22)" stroke="var(--pine)" stroke-width="2.2" stroke-linejoin="round"/>
    ${dots}${labels}
  </svg>`;
}

function buildHeatmapHtml(days) {
  return `<div class="hm-grid">
    ${days.map((d) => `
      <div class="hm-cell hm-l${d.level || 0}" title="${d.date}：${round(d.calories)} kcal（${d.count} 餐）">
        <span>${d.date.slice(8)}</span>
      </div>`).join("")}
  </div>`;
}

async function exportCsvReport() {
  try {
    const to = todayISO();
    const fromD = new Date(); fromD.setDate(fromD.getDate() - 29);
    const rows = await API.records(`from=${isoOf(fromD)}&to=${to}`);
    if (!rows.length) return toast("近 30 天暂无可导出的饮食记录");
    const header = ["日期时间", "餐次", "食物明细", "热量(kcal)", "碳水(g)", "蛋白质(g)", "脂肪(g)"];
    const lines = [header.join(",")];
    rows.forEach((r) => {
      const names = (r.items || []).map((i) => `${i.name}(${i.portion || ""}${i.unit || ""})`).join(" / ").replace(/"/g, '""');
      lines.push([`"${r.time || ""}"`, `"${r.meal || ""}"`, `"${names}"`, r.calories || 0, r.carbs || 0, r.protein || 0, r.fat || 0].join(","));
    });
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `AI饮食健康记录_${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`已导出近 30 天共 ${rows.length} 笔记录（CSV）`);
  } catch (e) { toast(e.message); }
}

async function openPosterModal() {
  loading(true, "正在绘制高清饮食健康海报…", "合成今日营养环、五维评分与饮食档案");
  try {
    const [d, hm] = await Promise.all([API.daily(activeDateISO()), API.reportHeatmap(28).catch(() => null)]);
    loading(false);
    const { close } = openSheet(`
      <div class="sheet-head"><div><span class="kicker">HEALTH POSTER STUDIO</span><h3>🖼️ 饮食健康报告海报</h3></div><button class="sheet-x" id="psX">×</button></div>
      <div class="poster-wrap"><canvas id="posterCanvas" width="760" height="980"></canvas></div>
      <div class="row" style="gap:10px;margin-top:14px">
        <button class="btn primary block" id="btnSavePoster">📥 保存高清 PNG 海报</button>
      </div>
    `, true);
    $("#psX").onclick = close;

    const cv = $("#posterCanvas");
    const ctx = cv.getContext("2d");
    const isNight = getSavedTheme() === "night";
    // 背景纸张底色
    ctx.fillStyle = isNight ? "#121d19" : "#f7f2e6";
    ctx.fillRect(0, 0, 760, 980);
    // 顶部深绿抬头
    const grd = ctx.createLinearGradient(0, 0, 760, 210);
    grd.addColorStop(0, "#17483a"); grd.addColorStop(1, "#2b6b51");
    ctx.fillStyle = grd;
    ctx.fillRect(36, 36, 688, 178);
    ctx.fillStyle = "#f6dc9b";
    ctx.font = "600 18px sans-serif";
    ctx.fillText("AI DIET ADVISOR · PERSONAL HEALTH REPORT", 70, 86);
    ctx.fillStyle = "#fffdf7";
    ctx.font = "bold 40px sans-serif";
    ctx.fillText(`${API.user?.nickname || "朋友"} 的饮食健康报告`, 70, 142);
    ctx.font = "18px sans-serif";
    ctx.fillStyle = "rgba(255,253,247,0.85)";
    ctx.fillText(`日期：${d.date}   ·   健康目标：${state.profile?.goal || "均衡维持"}   ·   连续打卡 ${hm?.streak || 1} 天`, 70, 184);

    // 核心指标卡片
    ctx.fillStyle = isNight ? "#182621" : "#fffdf7";
    ctx.fillRect(36, 240, 688, 230);
    ctx.strokeStyle = isNight ? "#2b4239" : "#e7dcc6";
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 240, 688, 230);

    // 热量环形图
    const pct = Math.min(1, (d.total?.calories || 0) / Math.max(1, d.target_kcal || 2000));
    ctx.beginPath(); ctx.arc(155, 355, 74, 0, Math.PI * 2);
    ctx.strokeStyle = isNight ? "#263a33" : "#e9f1ec"; ctx.lineWidth = 18; ctx.stroke();
    ctx.beginPath(); ctx.arc(155, 355, 74, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
    ctx.strokeStyle = "#2b6b51"; ctx.lineWidth = 18; ctx.lineCap = "round"; ctx.stroke();
    ctx.fillStyle = isNight ? "#ecf2ee" : "#17483a";
    ctx.textAlign = "center";
    ctx.font = "bold 36px sans-serif";
    ctx.fillText(`${Math.round(d.total?.calories || 0)}`, 155, 360);
    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#8b958c";
    ctx.fillText(`目标 ${d.target_kcal} kcal`, 155, 386);

    // 右侧营养素摘要
    ctx.textAlign = "left";
    ctx.fillStyle = isNight ? "#ecf2ee" : "#1d2a22";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText("三大营养素摄入", 275, 294);
    const macros = [
      ["碳水化合物", `${round(d.total?.carbs, 1)} g`, `${d.macro_share?.carbs || 0}%`, "#5aa47b"],
      ["优质蛋白质", `${round(d.total?.protein, 1)} g`, `${d.macro_share?.protein || 0}%`, "#4a89c7"],
      ["健康脂肪", `${round(d.total?.fat, 1)} g`, `${d.macro_share?.fat || 0}%`, "#df9b45"],
    ];
    macros.forEach((m, i) => {
      const y = 338 + i * 44;
      ctx.fillStyle = m[3]; ctx.fillRect(275, y - 14, 12, 12);
      ctx.fillStyle = isNight ? "#d5e0d9" : "#4c5a50"; ctx.font = "19px sans-serif";
      ctx.fillText(m[0], 298, y);
      ctx.fillStyle = isNight ? "#fff" : "#1d2a22"; ctx.font = "bold 20px sans-serif";
      ctx.fillText(`${m[1]}   (${m[2]})`, 460, y);
    });

    // 五维评分条
    ctx.fillStyle = isNight ? "#182621" : "#fffdf7";
    ctx.fillRect(36, 496, 688, 290);
    ctx.strokeStyle = isNight ? "#2b4239" : "#e7dcc6";
    ctx.strokeRect(36, 496, 688, 290);
    ctx.fillStyle = isNight ? "#6ed4a4" : "#17483a";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText(`五维营养综合评分：${hm?.overall_score || 0} / 100`, 70, 545);
    (hm?.radar || []).forEach((r, i) => {
      const y = 592 + i * 38;
      ctx.fillStyle = isNight ? "#b9c9bf" : "#4c5a50"; ctx.font = "18px sans-serif";
      ctx.fillText(r.label, 70, y);
      ctx.fillStyle = isNight ? "#263a33" : "#ece5d5"; ctx.fillRect(190, y - 14, 420, 14);
      ctx.fillStyle = "#2b6b51"; ctx.fillRect(190, y - 14, Math.max(8, 420 * (r.score || 0) / 100), 14);
      ctx.fillStyle = isNight ? "#ecf2ee" : "#1d2a22"; ctx.font = "bold 18px sans-serif";
      ctx.fillText(`${r.score}分`, 630, y);
    });

    // 底部免责与署名
    ctx.fillStyle = isNight ? "#849a8e" : "#8b958c";
    ctx.font = "15px sans-serif";
    ctx.fillText("由「AI 饮食识别与日常健康顾问 v0.8.0」实时生成 · AI 估算仅供参考，不替代医生面诊", 70, 842);
    ctx.fillStyle = isNight ? "#6ed4a4" : "#17483a";
    ctx.font = "italic 22px Georgia, serif";
    ctx.fillText("Eat mindfully, live vibrantly.", 70, 895);

    $("#btnSavePoster").onclick = () => {
      const a = document.createElement("a");
      a.href = cv.toDataURL("image/png");
      a.download = `AI饮食健康海报_${d.date}.png`;
      a.click();
      toast("高清健康海报已保存");
    };
  } catch (e) {
    loading(false);
    toast(e.message);
  }
}

/* ==========================================================================
   v0.9.0 开源生态增强：Open Food Facts 条形码查营养 / BMR-TDEE 科学代谢计算 /
   AI 7天食谱智能买菜清单
   ========================================================================== */

function openBarcodeSheet() {
  let scanner = null;
  const stopCam = () => {
    if (scanner && scanner.clear) { try { scanner.clear(); } catch (e) { } }
    scanner = null;
  };
  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">OPEN FOOD FACTS · BARCODE SCANNER</span><h3>📊 条形码扫码查营养 &amp; NOVA 分级</h3></div>
      <button class="sheet-x" id="bcX">×</button>
    </div>
    <p class="muted" style="margin:6px 0 10px">
      联动全球开源 <b>Open Food Facts</b> 数据库（参考 <code>html5-qrcode</code> 方案）：输入或扫描商品 EAN-13 条形码，立即查看 Nutri-Score 评级、NOVA 超加工分级与营养明细。
    </p>
    <div class="row" style="gap:8px;margin-bottom:10px">
      <input id="bcInput" placeholder="输入商品条形码，如 6901285991219 / 3017620422003" style="flex:1;border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--paper)" />
      <button class="btn primary" id="bcGo">查询</button>
      <button class="btn ghost" id="bcCam">📷 摄像头扫码</button>
    </div>
    <div class="chips" id="bcSamples" style="margin-bottom:10px">
      <button type="button" data-code="3017620422003">🍫 演示码：Nutella 榛子酱</button>
      <button type="button" data-code="5449000000996">🥤 演示码：可口可乐</button>
      <button type="button" data-code="3228857000166">🍞 演示码：全麦吐司</button>
    </div>
    <div id="bcCamBox" class="barcode-reader-box hidden"></div>
    <div id="bcOut"></div>
  `, true);

  $("#bcX").onclick = () => { stopCam(); close(); };

  const queryCode = async (code) => {
    const clean = (code || "").trim();
    if (!clean) return toast("请输入条形码");
    $("#bcInput").value = clean;
    const out = $("#bcOut");
    out.innerHTML = `<div class="muted" style="padding:14px 0;text-align:center">正在检索 Open Food Facts 开源食品库…</div>`;
    try {
      const p = await API.barcode(clean);
      const n = p.per_100g || {};
      const grades = ["A", "B", "C", "D", "E"];
      out.innerHTML = `
        <div class="recipe-gen-card" style="margin-top:10px">
          <div class="row" style="gap:14px;align-items:center">
            ${p.image ? `<img src="${esc(p.image)}" alt="" style="width:74px;height:74px;object-fit:contain;border-radius:12px;background:#fff;padding:4px;border:1px solid var(--line)" />` : `<div class="lib-emoji" style="width:64px;height:64px;font-size:28px">📦</div>`}
            <div style="flex:1">
              <h4 style="margin:0;color:var(--pine);font-size:16px">${esc(p.name)}</h4>
              <div class="muted" style="font-size:12px;margin-top:2px">${esc(p.brand || "未知品牌")} · 规格 ${esc(p.quantity)} · 条码 ${esc(p.barcode)}</div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
                ${p.nutriscore ? `<div class="nutri-score-bar" style="margin:0">${grades.map((g) => `<span class="ns-pill ns-${g} ${p.nutriscore === g ? "active" : ""}" style="width:26px;height:26px;font-size:12px">${g}</span>`).join("")}</div>` : ""}
                ${p.nova_group ? `<span class="nova-pill nova-${p.nova_group}">NOVA ${esc(p.nova_desc)}</span>` : ""}
              </div>
            </div>
          </div>
          <div class="traffic-grid" style="margin-top:12px">
            <div class="tl-card"><small>热量/100g</small><b>${round(n.calories)}</b><span class="muted" style="font-size:10px">kcal</span></div>
            <div class="tl-card"><small>碳水/100g</small><b>${round(n.carbs, 1)}g</b><span class="muted" style="font-size:10px">糖 ${round(n.sugar, 1)}g</span></div>
            <div class="tl-card"><small>蛋白/100g</small><b>${round(n.protein, 1)}g</b><span class="muted" style="font-size:10px">纤维 ${round(n.fiber, 1)}g</span></div>
            <div class="tl-card"><small>脂肪/100g</small><b>${round(n.fat, 1)}g</b><span class="muted" style="font-size:10px">钠 ${round(n.sodium_mg)}mg</span></div>
          </div>
          ${p.ingredients ? `<div class="muted" style="font-size:11.5px;line-height:1.6;margin-top:6px"><b>配料：</b>${esc(p.ingredients)}</div>` : ""}
          <div class="row" style="gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap">
            <label class="field" style="margin:0;flex:1;min-width:120px"><span>食用克数（g）</span><input id="bcGrams" type="number" min="5" max="1000" value="100" /></label>
            <label class="field" style="margin:0;width:100px"><span>餐次</span><select id="bcMeal">${MEAL.map((m) => `<option ${m === "加餐" ? "selected" : ""}>${m}</option>`).join("")}</select></label>
            <button class="btn primary" id="bcLog" style="margin-top:18px">一键记入今日</button>
          </div>
          <div class="muted" style="font-size:10.5px;margin-top:8px">数据来源：${esc(p.source)}</div>
        </div>`;
      $("#bcLog").onclick = async () => {
        const g = Math.max(5, Number($("#bcGrams").value) || 100);
        const k = g / 100;
        const meal = $("#bcMeal").value || "加餐";
        try {
          await API.createRecord([{
            name: p.name, portion: g, unit: "克",
            calories: Math.round((n.calories || 0) * k),
            carbs: Number(((n.carbs || 0) * k).toFixed(1)),
            protein: Number(((n.protein || 0) * k).toFixed(1)),
            fat: Number(((n.fat || 0) * k).toFixed(1)),
          }], meal);
          stopCam(); close();
          toast(`已将「${p.name}」(${g}g) 记入${meal}`);
          if (state.view === "home") refreshHome();
        } catch (err) { toast(err.message); }
      };
    } catch (e) {
      out.innerHTML = `<div class="err" style="margin-top:10px;text-align:left">${esc(e.message)}</div>
        <button class="btn sm ghost" id="bcToLabel" style="margin-top:8px">改用「🏷️ AI 拍配料表」识别 →</button>`;
      if ($("#bcToLabel")) $("#bcToLabel").onclick = () => { stopCam(); close(); pickLabelImage(); };
    }
  };

  $("#bcGo").onclick = () => queryCode($("#bcInput").value);
  $("#bcInput").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); queryCode($("#bcInput").value); } };
  $$("#bcSamples button").forEach((b) => b.onclick = () => queryCode(b.dataset.code));

  $("#bcCam").onclick = async () => {
    const box = $("#bcCamBox");
    box.classList.remove("hidden");
    box.innerHTML = `<div class="muted" style="padding:14px;text-align:center">正在加载开源 html5-qrcode 扫码组件…</div>`;
    const loadLibScript = () => new Promise((resolve, reject) => {
      if (window.Html5QrcodeScanner) return resolve();
      const s = document.createElement("script");
      s.src = "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js";
      s.onload = resolve;
      s.onerror = () => reject(new Error("无法加载摄像头扫码库，请直接手动输入条形码"));
      document.head.appendChild(s);
    });
    try {
      await loadLibScript();
      box.innerHTML = `<div id="bcReaderInner"></div>`;
      scanner = new window.Html5QrcodeScanner("bcReaderInner", { fps: 10, qrbox: { width: 240, height: 120 } }, false);
      scanner.render((decodedText) => {
        stopCam();
        box.classList.add("hidden");
        queryCode(decodedText);
      }, () => { });
    } catch (e) {
      box.innerHTML = `<div class="err" style="padding:12px">${esc(e.message)}</div>`;
    }
  };
}

function openMetabolismCalcSheet() {
  const u = state.profile || API.user || {};
  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">SCIENTIFIC DRI · MIFFLIN-ST JEOR</span><h3>🔬 科学代谢与营养素 DRI 计算实验室</h3></div>
      <button class="sheet-x" id="mcX">×</button>
    </div>
    <p class="muted" style="margin:6px 0 12px">参考开源 <code>super-nutrition-calculator</code> 与中国居民膳食营养素参考摄入量（DRIs），精准测算基础代谢 BMR、每日总消耗 TDEE 与三大营养素目标。</p>
    <div class="form-grid">
      <label class="field"><span>生理性别</span><select id="mcSex"><option value="m">男</option><option value="f">女</option></select></label>
      <label class="field"><span>年龄（岁）</span><input id="mcAge" type="number" min="12" max="100" value="${u.age || 22}" /></label>
      <label class="field"><span>身高（cm）</span><input id="mcH" type="number" step="0.5" value="${u.height || 170}" /></label>
      <label class="field"><span>体重（kg）</span><input id="mcW" type="number" step="0.1" value="${u.weight || 65}" /></label>
      <label class="field"><span>日常活动强度</span>
        <select id="mcAct">
          <option value="1.2">久坐办公 / 很少运动 (×1.2)</option>
          <option value="1.375" selected>轻度活跃 / 每周运动 1-3 次 (×1.375)</option>
          <option value="1.55">中度活跃 / 每周运动 3-5 次 (×1.55)</option>
          <option value="1.725">高强度训练 / 每周 6-7 次 (×1.725)</option>
        </select>
      </label>
      <label class="field"><span>当前健康目标</span>
        <select id="mcGoal">
          <option value="减脂" ${u.goal === "减脂" ? "selected" : ""}>减脂（制造约 18% 温和热量缺口）</option>
          <option value="维持" ${!u.goal || u.goal === "维持" ? "selected" : ""}>维持（热量收支平衡）</option>
          <option value="增肌" ${u.goal === "增肌" ? "selected" : ""}>增肌（温和盈余 +250 kcal）</option>
        </select>
      </label>
    </div>
    <div class="metab-grid" id="mcOut"></div>
    <div class="cmt-body" id="mcDri" style="margin-top:6px"></div>
    <div class="row" style="gap:10px;margin-top:14px">
      <button class="btn primary block" id="mcSync">一键同步身高/体重/年龄/目标到个人档案</button>
    </div>
  `, true);

  $("#mcX").onclick = close;
  const calc = () => {
    const sex = $("#mcSex").value;
    const age = Math.max(12, Number($("#mcAge").value) || 22);
    const h = Math.max(120, Number($("#mcH").value) || 170);
    const w = Math.max(30, Number($("#mcW").value) || 65);
    const act = Number($("#mcAct").value) || 1.375;
    const goal = $("#mcGoal").value;
    const bmr = Math.round(10 * w + 6.25 * h - 5 * age + (sex === "m" ? 5 : -161));
    const tdee = Math.round(bmr * act);
    const target = goal === "减脂" ? Math.max(1200, Math.round(tdee * 0.82))
      : goal === "增肌" ? Math.round(tdee + 250) : tdee;
    const proG = Math.round(w * (goal === "增肌" ? 1.6 : goal === "减脂" ? 1.3 : 1.0));
    const fatG = Math.round(target * 0.25 / 9);
    const carbG = Math.max(80, Math.round((target - proG * 4 - fatG * 9) / 4));
    const waterMl = Math.round(w * 33);
    const bmi = (w / Math.pow(h / 100, 2)).toFixed(1);
    $("#mcOut").innerHTML = `
      <div class="metab-box"><small>基础代谢 BMR</small><b>${bmr}</b><span>kcal / 天</span></div>
      <div class="metab-box"><small>每日总消耗 TDEE</small><b>${tdee}</b><span>kcal / 天</span></div>
      <div class="metab-box"><small>建议摄入目标</small><b>${target}</b><span>${esc(goal)}推荐</span></div>`;
    $("#mcDri").innerHTML = `
      <b>推荐营养素 DRI 参考（BMI ${bmi}）：</b><br/>
      • 蛋白质 <b>${proG}g</b> · 碳水化合物 <b>${carbG}g</b> · 脂肪 <b>${fatG}g</b> · 膳食纤维 <b>25–30g</b><br/>
      • 每日基础饮水建议：<b>${waterMl} ml</b>（约 ${Math.round(waterMl / 250)} 杯）<br/>
      <small class="muted">本测算基于 Mifflin-St Jeor 公式与常见营养参考值，仅作日常健康参考。</small>`;
  };
  ["mcSex", "mcAge", "mcH", "mcW", "mcAct", "mcGoal"].forEach((id) => {
    $("#" + id).oninput = calc;
    $("#" + id).onchange = calc;
  });
  calc();

  $("#mcSync").onclick = async () => {
    try {
      const nu = await API.saveProfile({
        nickname: u.nickname || API.user?.nickname || "朋友",
        height: Number($("#mcH").value) || null,
        weight: Number($("#mcW").value) || null,
        age: Number($("#mcAge").value) || null,
        goal: $("#mcGoal").value,
      });
      API.setAuth(API.token, nu);
      state.profile = nu;
      close();
      toast("身体数据与健康目标已同步到云端档案！");
      if (state.view === "settings") viewSettings();
      if (state.view === "home") refreshHome();
    } catch (e) { toast(e.message); }
  };
}

function openGroceryListSheet(plan) {
  const days = plan?.days || [];
  const allItems = [];
  days.forEach((d) => (d.meals || []).forEach((m) => (m.items || []).forEach((it) => allItems.push(String(it).trim()))));
  const counts = {};
  allItems.forEach((raw) => {
    const clean = raw.replace(/[（(].*?[）)]/g, "").replace(/\d+\s*(g|克|ml|毫升|个|片|碗|勺|份|把|根).*/i, "").trim() || raw;
    counts[clean] = (counts[clean] || 0) + 1;
  });
  const cats = {
    "🥩 生鲜蛋白": [],
    "🥬 蔬菜菌菇与水果": [],
    "🌾 主食与谷薯杂粮": [],
    "🥛 乳品豆制品与其他": [],
  };
  Object.entries(counts).forEach(([name, cnt]) => {
    const label = cnt > 1 ? `${name} ×${cnt}餐` : name;
    if (/鸡|牛|猪|鱼|虾|肉|蛋|鸭|三文鱼|金枪鱼|海鲜|瘦肉/.test(name)) cats["🥩 生鲜蛋白"].push(label);
    else if (/菜|西兰花|番茄|黄瓜|生菜|菠菜|蘑菇|菌|茄|瓜|果|苹|莓|蕉|橙|柚|芹|笋|萝卜|豆芽/.test(name)) cats["🥬 蔬菜菌菇与水果"].push(label);
    else if (/米|饭|面|燕麦|红薯|紫薯|玉米|土豆|全麦|吐司|馒头|藜麦|荞麦|杂粮|粥|意面/.test(name)) cats["🌾 主食与谷薯杂粮"].push(label);
    else cats["🥛 乳品豆制品与其他"].push(label);
  });

  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">SMART GROCERY CHECKLIST</span><h3>🛒 本周 AI 食谱智能买菜清单</h3></div>
      <button class="sheet-x" id="glX">×</button>
    </div>
    <p class="muted" style="margin:6px 0 8px">已自动汇总「${esc(plan.title || "7天食谱")}」全部 ${days.length} 天食材，去重并按超市分区归类，去买菜时可直接勾选。</p>
    <div class="grocery-groups">
      ${Object.entries(cats).map(([cat, list]) => `
        <div class="grocery-cat">
          <h4>${cat}（${list.length}）</h4>
          ${list.length ? list.map((it) => `<label class="grocery-item"><input type="checkbox" /><span>${esc(it)}</span></label>`).join("") : `<div class="muted" style="font-size:11.5px">暂无</div>`}
        </div>`).join("")}
    </div>
    <div class="row" style="gap:10px;margin-top:14px">
      <button class="btn primary block" id="glCopy">📋 一键复制买菜清单</button>
    </div>
  `, true);

  $("#glX").onclick = close;
  $("#glCopy").onclick = async () => {
    const txt = Object.entries(cats)
      .filter(([, list]) => list.length)
      .map(([cat, list]) => `${cat}\n` + list.map((x) => `- [ ] ${x}`).join("\n"))
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(`【${plan.title || "AI 7天食谱"} · 买菜清单】\n\n` + txt);
      toast("买菜清单已复制到剪贴板！");
    } catch (e) { toast("复制失败，请手动勾选查看"); }
  };
}

/* ==========================================================================
   v1.0.0 参考图 1:1 组件库：圆形周日历 / 复古薄荷绿体重秤表盘 / BMI 现状与风险预测 /
   食物扭蛋机 / 围度记录 / 每日健康习惯打卡
   ========================================================================== */

function buildCircleWeekStrip(curISO) {
  const days = [];
  const wk = ["日", "一", "二", "三", "四", "五", "六"];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const iso = isoOf(d);
    days.push({ iso, wd: wk[d.getDay()], day: d.getDate(), active: iso === curISO });
  }
  return `<div class="circle-week-strip" id="circleWeekStrip">
    ${days.map((x) => `
      <button type="button" class="cw-day ${x.active ? "active" : ""}" data-d="${x.iso}">
        <small>${x.wd}</small>
        <span>${x.day}</span>
      </button>`).join("")}
  </div>`;
}

function buildWeightScaleSvg(weight) {
  const ticks = Array.from({ length: 25 }, (_, i) => {
    const ang = -150 + i * (120 / 24);
    const rad = ang * Math.PI / 180;
    const cx = 130, cy = 118, r1 = i % 4 === 0 ? 74 : 80, r2 = 88;
    const x1 = cx + r1 * Math.cos(rad), y1 = cy + r1 * Math.sin(rad);
    const x2 = cx + r2 * Math.cos(rad), y2 = cy + r2 * Math.sin(rad);
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#165a44" stroke-width="${i % 4 === 0 ? 2 : 1.1}" opacity="${i % 4 === 0 ? .65 : .35}"/>`;
  }).join("");
  return `<svg class="scale-gauge-svg" viewBox="0 0 260 112" aria-label="体重秤表盘">
    <path d="M 38 78 A 96 96 0 0 1 222 78 L 204 104 A 70 70 0 0 0 56 104 Z" fill="#70bfa8" stroke="#1d362d" stroke-width="2" stroke-linejoin="round"/>
    ${ticks}
    <polygon points="130,24 125,35 135,35" fill="#1d362d"/>
    <text x="130" y="76" text-anchor="middle" font-family="Bahnschrift,sans-serif" font-size="25" font-weight="800" fill="#ffffff">${round(weight, 1)} <tspan font-size="12" font-weight="600">公斤</tspan></text>
  </svg>`;
}

function buildBmiStatusCard(u, d) {
  const h = Number(u?.height || 170);
  const w = Number(u?.weight || 65);
  const bmi = Number((w / Math.pow(h / 100, 2)).toFixed(1));
  const bmiLabel = bmi < 18.5 ? "偏瘦" : bmi < 24 ? "标准" : bmi < 28 ? "偏胖" : "超重";
  const pct = Math.max(0.05, Math.min(0.95, (bmi - 15) / (32 - 15)));
  const ang = Math.PI + pct * Math.PI;
  const px = 130 + 84 * Math.cos(ang);
  const py = 112 + 84 * Math.sin(ang);

  const totalKcal = Number(d?.total?.calories || 0);
  const targetKcal = Number(d?.target_kcal || 1800);
  const share = d?.macro_share || { carbs: 0, protein: 0, fat: 0 };
  const waterMl = Number(d?.water_ml || 0);

  const highRisks = [];
  const midRisks = [];
  const lowRisks = [];
  if (bmi >= 24) highRisks.push(`当前 BMI ${bmi}（${bmiLabel}），建议保持温和热量缺口`);
  else lowRisks.push(`当前 BMI ${bmi} 处于理想区间`);
  if (totalKcal > targetKcal * 1.1) highRisks.push(`当日摄入 ${round(totalKcal)} kcal 超出推荐预算`);
  else lowRisks.push("当日热量摄入控制在安全区间内");
  if (share.fat > 35) midRisks.push(`脂肪供能比 ${share.fat}% 偏高，建议减少油炸与重油酱料`);
  else lowRisks.push("脂肪供能比例表现平稳");
  if (totalKcal > 0 && share.protein < 18) midRisks.push(`蛋白质占比 ${share.protein}% 偏低，易产生饥饿感`);
  else lowRisks.push("蛋白质摄入结构良好");
  if (waterMl < 1200) midRisks.push(`今日饮水 ${waterMl} ml 偏少，建议分次补足至 1800ml+`);
  else lowRisks.push("每日饮水节律达标");
  lowRisks.push("已开启 AI 营养记录与习惯追踪", "三餐可视化分析已启用");

  const goal = u?.goal || "减脂";
  const stepDelta = goal === "减脂" ? -0.9 : goal === "增肌" ? 0.5 : 0;
  const steps = [
    { lbl: "当前", w: w, now: true },
    { lbl: "2周后", w: Math.max(42, w + stepDelta) },
    { lbl: "4周后", w: Math.max(42, w + stepDelta * 2) },
    { lbl: "6周后", w: Math.max(42, w + stepDelta * 3) },
    { lbl: "8周后", w: Math.max(42, w + stepDelta * 4) },
  ];
  const minW = Math.min(...steps.map((s) => s.w)) - 3;
  const spanW = Math.max(4, Math.max(...steps.map((s) => s.w)) - minW);

  return `<div class="report-status-card">
    <div class="row" style="justify-content:space-between;align-items:center">
      <div>
        <span class="kicker" style="color:#1b6e42">HEALTH ANALYSIS · 报告分析</span>
        <h3 style="margin:2px 0 0;font-size:18px;color:#163826">现状分析与身材预测</h3>
      </div>
      <button class="btn sm" id="btnReEval" style="background:#fff;color:#196b42;box-shadow:var(--shadow-soft)">重新测算</button>
    </div>
    <div class="rs-inner">
      <svg class="bmi-arc-svg" viewBox="0 0 260 132">
        <defs>
          <linearGradient id="bmiGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#87d8f5"/>
            <stop offset="38%" stop-color="#8de35e"/>
            <stop offset="72%" stop-color="#f7ca4f"/>
            <stop offset="100%" stop-color="#f26b5e"/>
          </linearGradient>
        </defs>
        <path d="M 46 112 A 84 84 0 0 1 214 112" fill="none" stroke="url(#bmiGrad)" stroke-width="14" stroke-linecap="round"/>
        <text x="64" y="64" font-size="10" fill="var(--muted)">18.5</text>
        <text x="130" y="20" text-anchor="middle" font-size="10" fill="var(--muted)">24</text>
        <text x="196" y="64" text-anchor="end" font-size="10" fill="var(--muted)">28</text>
        <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="8" fill="#ffffff" stroke="#1ea861" stroke-width="3.5"/>
        <text x="130" y="96" text-anchor="middle" font-family="Bahnschrift,sans-serif" font-size="30" font-weight="800" fill="var(--ink)">${bmi}</text>
        <text x="130" y="116" text-anchor="middle" font-size="12" fill="var(--muted)">BMI ${bmiLabel}</text>
      </svg>

      <div style="margin-top:8px">
        <div class="row" style="justify-content:space-between;align-items:center">
          <b style="font-size:14px;color:var(--ink)">易胖与饮食风险评估</b>
          <button class="mini-link" id="btnToggleRisk">展开风险标签 ⌄</button>
        </div>
        <div class="risk-bars">
          <div class="rb-row"><span>高风险</span><div class="rb-track"><div class="rb-fill rb-high" style="width:${Math.max(18, highRisks.length * 26)}%">${highRisks.length} 项</div></div></div>
          <div class="rb-row"><span>中风险</span><div class="rb-track"><div class="rb-fill rb-mid" style="width:${Math.max(22, midRisks.length * 24)}%">${midRisks.length} 项</div></div></div>
          <div class="rb-row"><span>低风险</span><div class="rb-track"><div class="rb-fill rb-low" style="width:${Math.min(100, Math.max(35, lowRisks.length * 16))}%">${lowRisks.length} 项</div></div></div>
        </div>
        <div id="riskDetailBox" class="hidden" style="margin-top:10px;font-size:12px;color:var(--ink-2);line-height:1.75;background:var(--paper-2);padding:10px 12px;border-radius:14px">
          ${highRisks.map((x) => `<div>🔴 ${esc(x)}</div>`).join("")}
          ${midRisks.map((x) => `<div>🟠 ${esc(x)}</div>`).join("")}
          ${lowRisks.map((x) => `<div>🟢 ${esc(x)}</div>`).join("")}
        </div>
      </div>

      <div style="margin-top:16px;padding-top:14px;border-top:1px dashed var(--line)">
        <div class="row" style="justify-content:space-between;align-items:center">
          <b style="font-size:14px;color:var(--ink)">身材趋势预测（${esc(goal)}计划）</b>
          <span class="muted" style="font-size:11px">按当前方案坚持 8 周预估</span>
        </div>
        <div class="forecast-row">
          ${steps.map((s) => {
            const barH = Math.round(32 + ((s.w - minW) / spanW) * 34);
            return `<div class="fc-step ${s.now ? "now" : ""}">
              <div class="fc-val">${round(s.w, 1)}kg</div>
              <div class="fc-bar" style="height:${barH}px"></div>
              <small>${s.lbl}</small>
            </div>`;
          }).join("")}
        </div>
      </div>
    </div>
  </div>`;
}

function openGachaSheet(remainKcal) {
  const pool = [
    { emoji: "🥗", name: "香煎鸡胸牛油果沙拉碗", kcal: 420, carbs: 28, protein: 38, fat: 16, desc: "高蛋白优质脂肪，清爽饱腹不犯困" },
    { emoji: "🍲", name: "番茄龙利鱼豆腐汤 + 杂粮饭", kcal: 460, carbs: 46, protein: 34, fat: 11, desc: "暖胃低脂中式热餐，减脂期友好" },
    { emoji: "🍱", name: "黑椒牛柳西兰花糙米便当", kcal: 510, carbs: 52, protein: 32, fat: 16, desc: "碳蛋脂黄金配比，补充铁与优质蛋白" },
    { emoji: "🍤", name: "白灼大虾 + 蒜蓉油麦菜 + 蒸玉米", kcal: 390, carbs: 38, protein: 35, fat: 8, desc: "极简低油高蛋白，适合晚餐轻负担" },
    { emoji: "🥪", name: "全麦鸡蛋吞拿鱼三明治 + 无糖豆浆", kcal: 430, carbs: 42, protein: 29, fat: 14, desc: "快手 5 分钟搞定，早午餐百搭" },
    { emoji: "🥣", name: "鲜菇鸡丝荞麦面", kcal: 445, carbs: 54, protein: 28, fat: 9, desc: "低 GI 慢碳主食，平稳餐后血糖" },
  ];
  let cur = pool[Math.floor(Math.random() * pool.length)];

  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">FOOD GACHAPON · 每日菜单盲盒</span><h3>🎰 食物扭蛋机</h3></div>
      <button class="sheet-x" id="gcX">×</button>
    </div>
    <p class="muted" style="margin:6px 0 8px">当前剩余热量预算约 <b style="color:var(--pine)">${Math.round(remainKcal || 500)} kcal</b>，点击扭一扭随机抽取高饱腹均衡搭配！</p>
    <div class="gacha-stage">
      <div class="gacha-ball photo-ball" id="gcBall"><img id="gcBallImg" src="${foodPhoto(cur.name)}" alt="${esc(cur.name)}" /></div>
      <h4 id="gcName" style="margin:0;font-size:17px;color:var(--ink)">${esc(cur.name)}</h4>
      <div id="gcMeta" class="muted" style="margin-top:4px;font-size:12.5px">${cur.kcal} kcal · 碳水 ${cur.carbs}g · 蛋白 ${cur.protein}g · 脂肪 ${cur.fat}g</div>
      <div id="gcDesc" style="margin-top:6px;font-size:12px;color:var(--pine)">${esc(cur.desc)}</div>
    </div>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn ghost" id="gcSpin" style="flex:1">🎲 再扭一次</button>
      <button class="btn primary" id="gcLog" style="flex:1.2">一键记入今日</button>
    </div>
    <button class="btn sm ghost block" id="gcToFridge" style="margin-top:8px">🧊 想用自己冰箱里的食材？转到「AI 冰箱大厨」→</button>
  `);

  $("#gcX").onclick = close;
  $("#gcSpin").onclick = () => {
    const ball = $("#gcBall");
    ball.classList.remove("spin");
    void ball.offsetWidth;
    ball.classList.add("spin");
    cur = pool[Math.floor(Math.random() * pool.length)];
    if ($("#gcBallImg")) $("#gcBallImg").src = foodPhoto(cur.name);
    $("#gcName").textContent = cur.name;
    $("#gcMeta").textContent = `${cur.kcal} kcal · 碳水 ${cur.carbs}g · 蛋白 ${cur.protein}g · 脂肪 ${cur.fat}g`;
    $("#gcDesc").textContent = cur.desc;
  };
  $("#gcLog").onclick = async () => {
    try {
      await API.createRecord([{
        name: cur.name, portion: 1, unit: "份",
        calories: cur.kcal, carbs: cur.carbs, protein: cur.protein, fat: cur.fat,
      }], guessMeal());
      close();
      toast(`已将「${cur.name}」记入今日饮食！`);
      refreshHome();
    } catch (e) { toast(e.message); }
  };
  $("#gcToFridge").onclick = () => { close(); openFridgeCookSheet(remainKcal); };
}

function openCircumferenceSheet() {
  const h = loadHealth();
  const c = h.circum || { waist: "", hip: "", chest: "", thigh: "", arm: "" };
  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">BODY MEASUREMENTS · 身材围度档案</span><h3>📏 围度记录与腰臀比</h3></div>
      <button class="sheet-x" id="cmX">×</button>
    </div>
    <p class="muted" style="margin:6px 0 12px">减脂不只看体重秤，记录腰围、臀围等身材围度更能反映体脂变化（自动云端同步）。</p>
    <div class="form-grid">
      <label class="field"><span>腰围（cm）</span><input id="cmWaist" type="number" step="0.5" value="${c.waist || ""}" placeholder="如 72" /></label>
      <label class="field"><span>臀围（cm）</span><input id="cmHip" type="number" step="0.5" value="${c.hip || ""}" placeholder="如 94" /></label>
      <label class="field"><span>胸围（cm）</span><input id="cmChest" type="number" step="0.5" value="${c.chest || ""}" placeholder="如 88" /></label>
      <label class="field"><span>大腿围（cm）</span><input id="cmThigh" type="number" step="0.5" value="${c.thigh || ""}" placeholder="如 52" /></label>
      <label class="field"><span>手臂围（cm）</span><input id="cmArm" type="number" step="0.5" value="${c.arm || ""}" placeholder="如 27" /></label>
    </div>
    <div id="cmWhr" class="cmt-body" style="margin-top:8px">输入腰围与臀围后自动计算腰臀比（WHR）参考。</div>
    <button class="btn primary block" id="cmSave" style="margin-top:14px">保存围度记录</button>
  `);
  $("#cmX").onclick = close;
  const paintWhr = () => {
    const wa = Number($("#cmWaist").value), hi = Number($("#cmHip").value);
    if (wa > 30 && hi > 40) {
      const whr = (wa / hi).toFixed(2);
      $("#cmWhr").innerHTML = `当前腰臀比（WHR）：<b style="color:var(--pine);font-size:15px">${whr}</b>（常规理想参考：女性 ≤0.85，男性 ≤0.90）`;
    }
  };
  $("#cmWaist").oninput = paintWhr;
  $("#cmHip").oninput = paintWhr;
  paintWhr();
  $("#cmSave").onclick = () => {
    const hh = loadHealth();
    hh.circum = {
      waist: $("#cmWaist").value, hip: $("#cmHip").value,
      chest: $("#cmChest").value, thigh: $("#cmThigh").value, arm: $("#cmArm").value,
      updated: todayISO(),
    };
    saveHealth(hh, true);
    close();
    toast("围度数据已保存并同步");
  };
}

function openHabitsSheet(curISO) {
  const h = loadHealth();
  const cur = (h.habits && h.habits[curISO]) || {};
  const list = [
    { k: "sleep", icon: "🌙", name: "23:30 前入睡不熬夜", desc: "充足睡眠有助于稳定瘦素分泌" },
    { k: "sugar", icon: "🧋", name: "今日控糖少喝含糖饮料", desc: "减少隐形添加糖摄入" },
    { k: "veg", icon: "🥦", name: "吃够 300–500g 蔬菜水果", desc: "补充膳食纤维与维生素" },
    { k: "walk", icon: "🚶", name: "饭后站立或散步 15 分钟", desc: "有助于平稳餐后血糖波动" },
  ];
  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">DAILY MICRO-HABITS · 每日微习惯</span><h3>✅ 今日健康习惯打卡</h3></div>
      <button class="sheet-x" id="hbX">×</button>
    </div>
    <div style="display:grid;gap:10px;margin:12px 0">
      ${list.map((it) => `
        <label class="recipe-gen-card" style="display:flex;align-items:center;gap:12px;cursor:pointer;margin:0">
          <input type="checkbox" data-hk="${it.k}" ${cur[it.k] ? "checked" : ""} style="width:18px;height:18px;accent-color:var(--pine)" />
          <span style="font-size:22px">${it.icon}</span>
          <div><b style="color:var(--ink);font-size:13.5px">${it.name}</b><small style="display:block;color:var(--muted);font-size:11.5px">${it.desc}</small></div>
        </label>`).join("")}
    </div>
    <button class="btn primary block" id="hbSave">保存今日打卡</button>
  `);
  $("#hbX").onclick = close;
  $("#hbSave").onclick = () => {
    const hh = loadHealth();
    if (!hh.habits) hh.habits = {};
    const next = {};
    $$("[data-hk]").forEach((cb) => { if (cb.checked) next[cb.dataset.hk] = true; });
    hh.habits[curISO] = next;
    saveHealth(hh, true);
    close();
    toast("今日健康习惯已打卡！");
    refreshHome();
  };
}

/* ==========================================================================
   v1.1.0 真实美食摄影图映射 + 1:1 3D 伴侣机器人 + 独立悬浮窗 AI 营养师对话
   ========================================================================== */

function foodPhoto(name = "", category = "") {
  const s = String(name || "") + " " + String(category || "");
  if (/糙米|杂粮|紫薯|红薯|藜麦|玉米|薯/.test(s)) return "assets/foods/brown_rice.jpg";
  if (/米饭|白米|盖饭/.test(s)) return "assets/foods/rice_bowl.jpg";
  if (/鸡胸|鸡肉|鸡腿|鸡丝|鸭/.test(s)) return "assets/foods/chicken.jpg";
  if (/番茄炒蛋|西红柿炒蛋/.test(s)) return "assets/foods/tomato_egg.jpg";
  if (/蛋|水煮蛋|煎蛋|蒸蛋/.test(s)) return "assets/foods/egg.jpg";
  if (/西兰花|菠菜|青菜|生菜|油麦菜|蔬菜|菜/.test(s)) return "assets/foods/broccoli.jpg";
  if (/鱼|鲈鱼|三文鱼|龙利鱼|金枪鱼/.test(s)) return "assets/foods/fish.jpg";
  if (/虾|海鲜|蟹/.test(s)) return "assets/foods/shrimp.jpg";
  if (/燕麦|麦片|粥/.test(s)) return "assets/foods/oatmeal.jpg";
  if (/牛|肉|排骨|里脊/.test(s)) return "assets/foods/beef.jpg";
  if (/拿铁|咖啡|美式|奶茶|茶/.test(s)) return "assets/foods/latte.jpg";
  if (/豆浆|牛奶|脱脂奶|饮品/.test(s)) return "assets/foods/soymilk.jpg";
  if (/牛油果|鳄梨/.test(s)) return "assets/foods/avocado.jpg";
  if (/吐司|全麦|面包|三明治|馒头|包子/.test(s)) return "assets/foods/toast.jpg";
  if (/蓝莓|草莓|水果|苹果|香蕉|橙|柚/.test(s)) return "assets/foods/berries.jpg";
  if (/面|粉|荞麦|意面|饺/.test(s)) return "assets/foods/noodles.jpg";
  if (/酸奶|坚果|加餐|零食/.test(s)) return "assets/foods/yogurt.jpg";
  if (/沙拉|轻食|碗/.test(s)) return "assets/foods/salad.jpg";
  if (/主食/.test(s)) return "assets/foods/rice_bowl.jpg";
  if (/蛋白/.test(s)) return "assets/foods/chicken.jpg";
  return "assets/foods/cute_plate.jpg";
}

function robot3dSvg() {
  return `<svg viewBox="0 0 160 160" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="rbHead" cx="38%" cy="28%" r="70%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="55%" stop-color="#f7ebd2"/>
        <stop offset="100%" stop-color="#e7c68c"/>
      </radialGradient>
      <radialGradient id="rbBody" cx="35%" cy="25%" r="75%">
        <stop offset="0%" stop-color="#fffdf8"/>
        <stop offset="60%" stop-color="#f2ddb4"/>
        <stop offset="100%" stop-color="#dfa95d"/>
      </radialGradient>
      <linearGradient id="rbVisor" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#19252c"/>
        <stop offset="100%" stop-color="#2c3e48"/>
      </linearGradient>
      <radialGradient id="rbEye" cx="40%" cy="35%" r="65%">
        <stop offset="0%" stop-color="#c4fff9"/>
        <stop offset="55%" stop-color="#4ee6d4"/>
        <stop offset="100%" stop-color="#18a898"/>
      </radialGradient>
    </defs>
    <!-- 地面柔光阴影 -->
    <ellipse cx="80" cy="146" rx="34" ry="7" fill="rgba(40,30,15,0.14)"/>
    <!-- 左右小耳朵/天线 -->
    <circle cx="31" cy="64" r="9" fill="#e5b970" stroke="#fff" stroke-width="2"/>
    <circle cx="129" cy="64" r="9" fill="#e5b970" stroke="#fff" stroke-width="2"/>
    <!-- 可爱手臂 -->
    <ellipse cx="36" cy="112" rx="10" ry="16" transform="rotate(18 36 112)" fill="url(#rbBody)"/>
    <ellipse cx="124" cy="112" rx="10" ry="16" transform="rotate(-18 124 112)" fill="url(#rbBody)"/>
    <!-- 身体 -->
    <rect x="48" y="96" width="64" height="42" rx="22" fill="url(#rbBody)" stroke="#fff" stroke-width="2"/>
    <!-- 胸口绿色小徽章 -->
    <rect x="67" y="110" width="26" height="12" rx="6" fill="#20b36b" opacity="0.9"/>
    <circle cx="74" cy="116" r="2.2" fill="#e3ffef"/>
    <circle cx="80" cy="116" r="2.2" fill="#e3ffef"/>
    <circle cx="86" cy="116" r="2.2" fill="#e3ffef"/>
    <!-- 头部圆润外壳 -->
    <rect x="36" y="28" width="88" height="68" rx="34" fill="url(#rbHead)" stroke="#fff" stroke-width="2.5"/>
    <!-- 顶部高光 -->
    <ellipse cx="66" cy="40" rx="20" ry="6" fill="#ffffff" opacity="0.7"/>
    <!-- 深色弧面玻璃面罩 -->
    <rect x="46" y="42" width="68" height="42" rx="20" fill="url(#rbVisor)" stroke="#4c6470" stroke-width="1.5"/>
    <!-- 发光青色大眼（带眨眼动画） -->
    <ellipse class="robot-eye" cx="67" cy="63" rx="8.5" ry="9.5" fill="url(#rbEye)"/>
    <ellipse class="robot-eye" cx="93" cy="63" rx="8.5" ry="9.5" fill="url(#rbEye)"/>
    <circle cx="64.5" cy="60" r="2.6" fill="#ffffff"/>
    <circle cx="90.5" cy="60" r="2.6" fill="#ffffff"/>
    <!-- 微笑弧线 -->
    <path d="M75 73 Q80 77 85 73" stroke="#62f2df" stroke-width="2.2" stroke-linecap="round" fill="none"/>
  </svg>`;
}

let floatChatMsgs = [];

function initRobotFloat() {
  const fab = $("#robotFab");
  if (!fab) return;
  fab.innerHTML = robot3dSvg();
  fab.classList.remove("hidden");
  fab.onclick = () => {
    const win = $("#robotFloatWin");
    if (!win) return;
    if (!win.classList.contains("hidden")) {
      win.classList.add("hidden");
    } else {
      openRobotFloatWin();
    }
  };
}

function renderAgentTraceHtml(steps) {
  if (!steps || !steps.length) return "";
  const toolLabels = {
    get_today_nutrition: "查询今日营养",
    search_food_catalog: "检索食物库",
    log_food_meal: "写入饮食记录",
    add_water_intake: "更新饮水打卡",
    get_weekly_summary: "汇总近7日趋势",
  };
  return `<details class="agent-trace" open>
    <summary>🤖 Agent 自主调用了 ${steps.length} 个本地工具 ⌄</summary>
    <div class="at-list">
      ${steps.map((s) => `
        <div class="at-step">
          <span class="at-badge ${s.mutated ? "write" : ""}">Step ${s.step} · ${esc(toolLabels[s.tool] || s.tool)}</span>
          <span>${esc(s.summary || "")}</span>
        </div>`).join("")}
    </div>
  </details>`;
}

async function openRobotFloatWin(prefill = "") {
  const win = $("#robotFloatWin");
  if (!win) return;
  win.classList.remove("hidden");
  win.innerHTML = `
    <div class="rfw-head">
      <div class="rfw-bot">${robot3dSvg()}</div>
      <div class="rfw-title">
        <b>AI 饮食健康 Agent</b>
        <small>自主调用工具 · 查热量 / 记饮食 / 打卡喝水</small>
      </div>
      <button id="rfwNew" title="清空当前对话">＋</button>
      <button id="rfwClose" title="收起悬浮窗">×</button>
    </div>
    <div class="rfw-msgs" id="rfwMsgs"></div>
    <div class="rfw-chips" id="rfwChips">
      <button data-q="帮我查一下今天还剩多少热量，顺便记一杯无糖拿铁（126千卡）">查余额+记拿铁</button>
      <button data-q="帮我打卡喝水 500ml，并看看近 7 天蛋白质达标吗？">喝水500ml+周复盘</button>
      <button data-q="查一下鸡胸肉和糙米饭的热量，给我推荐今晚怎么吃">查食物+晚餐推荐</button>
    </div>
    <div class="rfw-input">
      <input id="rfwInput" placeholder="试试说：查今天剩余热量并帮我打卡喝水 250ml…" value="${esc(prefill)}" />
      <button class="btn sm primary" id="rfwSend">发送</button>
    </div>
    <div class="rfw-foot">模型自主决定工具调用与结束时机 · 仅作生活参考，不替代医生面诊</div>
  `;

  $("#rfwClose").onclick = () => win.classList.add("hidden");

  const paintMsgs = () => {
    const box = $("#rfwMsgs");
    if (!box) return;
    if (!floatChatMsgs.length) {
      box.innerHTML = `<div class="rfw-msg"><div class="rfw-b">你好呀！我是能<b>自主调用本地数据库工具</b>的 AI 饮食健康 Agent。\n\n你可以直接吩咐我：\n• “查今天还剩多少热量，顺便记一杯无糖拿铁”\n• “帮我打卡喝水 500ml，再分析下这周蛋白够不够”</div></div>`;
    } else {
      box.innerHTML = floatChatMsgs.map((m) => `
        <div class="rfw-msg ${m.role === "user" ? "user" : ""}">
          <div class="rfw-b">${m.steps ? renderAgentTraceHtml(m.steps) : ""}${esc(m.content)}</div>
        </div>`).join("");
    }
    box.scrollTop = box.scrollHeight;
  };
  paintMsgs();

  $("#rfwNew").onclick = () => {
    floatChatMsgs = [];
    paintMsgs();
    toast("已重置 Agent 悬浮对话");
  };

  const doSend = async () => {
    const inp = $("#rfwInput");
    const txt = (inp.value || "").trim();
    if (!txt) return;
    inp.value = "";
    const hist = floatChatMsgs.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    floatChatMsgs.push({ role: "user", content: txt });
    floatChatMsgs.push({ role: "ai", content: "🤖 Agent 正在规划步骤并调用本地工具…" });
    paintMsgs();
    $("#rfwSend").disabled = true;
    try {
      const res = await API.agentRun(txt, hist);
      floatChatMsgs.pop();
      floatChatMsgs.push({ role: "ai", content: res.reply || "已完成处理。", steps: res.steps || [] });
      paintMsgs();
      if (res.mutated) {
        toast("🤖 Agent 已自动更新你的饮食/饮水数据！");
        if (state.view === "home") refreshHome();
      }
    } catch (e) {
      floatChatMsgs.pop();
      // 异常时保留用户输入，支持一键重试
      inp.value = txt;
      floatChatMsgs.push({ role: "ai", content: `⚠️ ${e.message || "网络异常，请重试"}（已保留你的输入内容，可直接点击发送重试）` });
      paintMsgs();
    } finally {
      $("#rfwSend").disabled = false;
    }
  };

  $("#rfwSend").onclick = doSend;
  $("#rfwInput").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doSend(); } };
  $$("#rfwChips button").forEach((b) => b.onclick = () => {
    $("#rfwInput").value = b.dataset.q;
    doSend();
  });
  if (prefill) $("#rfwInput").focus();
}

/* ---------------- 首次使用冷启动新手引导（Onboarding） ---------------- */
function maybeShowOnboarding() {
  const uid = API.user?.id || "guest";
  const key = "ha_onboard_done_" + uid;
  if (localStorage.getItem(key)) return;
  localStorage.setItem(key, "1");
  openOnboardingSheet();
}

function openOnboardingSheet() {
  const { close } = openSheet(`
    <div class="sheet-head">
      <div><span class="kicker">WELCOME · 3 步快速上手</span><h3>👋 欢迎使用 AI 饮食健康顾问</h3></div>
      <button class="sheet-x" id="obX">×</button>
    </div>
    <p class="muted" style="margin:6px 0 10px">用 AI 解决每天“吃多少、怎么搭、营养够不够”的真实烦恼，30 秒带你走通主流程：</p>
    <div class="onboard-steps">
      <div class="ob-step">
        <div class="ob-num">1</div>
        <div><b>拍照 / 语音 / 扫配料表快速记餐</b><small>点首页虚线大按钮拍一餐，或扫零食配料表、条形码，AI 自动拆解热量与三大营养素</small></div>
      </div>
      <div class="ob-step">
        <div class="ob-num">2</div>
        <div><b>点右下角 3D 机器人，体验自主饮食 Agent</b><small>直接对它说“查今天剩余热量并记一杯无糖拿铁”，模型将自主调用数据库工具帮你完成</small></div>
      </div>
      <div class="ob-step">
        <div class="ob-num">3</div>
        <div><b>查看 BMI 风险报告、五维雷达与 7 天食谱</b><small>自动生成营养评分、28 天自律热力图、身材趋势预测与高清 PNG 饮食海报</small></div>
      </div>
    </div>
    <div class="row" style="gap:10px;margin-top:14px;flex-wrap:wrap">
      <button class="btn ghost" id="obSeed" style="flex:1">✨ 一键导入今日示例餐食</button>
      <button class="btn primary" id="obGo" style="flex:1">开始体验 →</button>
    </div>
  `);
  $("#obX").onclick = close;
  $("#obGo").onclick = close;
  $("#obSeed").onclick = async () => {
    try {
      await API.createRecord([
        { name: "香煎鸡胸肉", portion: 140, unit: "克", calories: 186, carbs: 0.7, protein: 34.4, fat: 5.0 },
        { name: "糙米饭", portion: 150, unit: "克", calories: 166, carbs: 34.5, protein: 3.9, fat: 1.4 },
        { name: "蒜蓉西兰花", portion: 160, unit: "克", calories: 54, carbs: 10.5, protein: 4.5, fat: 0.6 },
      ], guessMeal());
      close();
      toast("已导入示例均衡餐，首页热量环与报告已实时更新！");
      refreshHome();
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- 启动 ---------------- */
document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  if (new URLSearchParams(location.search).get("still") === "1") document.body.classList.add("no-anim");
  bindAuth();
  $("#sheet").onclick = (e) => {
    if (e.target.id === "sheet") {
      $("#sheet").classList.add("hidden");
      $("#sheetBody")?.classList.remove("wide");
    }
  };
  if (API.token && API.user) {
    enterApp();
  } else {
    $("#auth").classList.remove("hidden");
  }
});
