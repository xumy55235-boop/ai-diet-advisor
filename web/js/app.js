/* 页面逻辑：登录、首页、识别、报告、咨询、历史、收藏、设置 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const round = (n, d = 0) => Number(n || 0).toFixed(d);

const state = { view: "home", daily: null, weekly: null, sessions: [], sid: null, lastRecord: null, reportTab: "daily", authMode: "login", profile: null, chatPrompt: "" };

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.remove("show"), 2200);
}
function loading(on, text = "AI 正在识别…", sub = "首次识别约 30—90 秒，请稍候") {
  $("#loadingText").textContent = text;
  $("#loadingSub").textContent = sub;
  $("#loading").classList.toggle("hidden", !on);
}
const MEAL = ["早", "午", "晚", "加餐"];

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
      enterApp();
      toast("欢迎回来，" + data.user.nickname);
    } catch (err) { $("#authErr").textContent = err.message; }
  };
}

/* ---------------- 框架 ---------------- */
function enterApp() {
  $("#auth").classList.add("hidden");
  $("#shell").classList.remove("hidden");
  $("#uname").textContent = API.user?.nickname || "";
  $("#avatar").textContent = (API.user?.nickname || "U").slice(0, 1);
  const now = new Date();
  $("#tbDate").textContent = String(now.getMonth() + 1).padStart(2, "0") + "." + String(now.getDate()).padStart(2, "0");
  $("#tbWeek").textContent = "周" + "日一二三四五六"[now.getDay()];
  bindNav();
  const start = new URLSearchParams(location.search).get("v");
  go(["home", "food", "plan", "report", "chat", "history", "collect", "settings"].includes(start) ? start : "home");
  API.health().then((h) => {
    $("#sideStatus").textContent = h.vision_ready && h.text_ready ? "AI 已就绪" : "AI 未配置";
  }).catch(() => { });
  API.profile().then((p) => { state.profile = p; }).catch(() => { });
}

function bindNav() {
  $$("[data-view]").forEach((a) => a.onclick = (e) => { e.preventDefault(); go(a.dataset.view); });
  $("#btnUploadTop").onclick = pickImage;
  if ($("#tabScan")) $("#tabScan").onclick = pickImage;
  $("#avatar").onclick = () => go("settings");
}

function go(view) {
  state.view = view;
  $$(".side-nav a,[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
  const titles = {
    home: ["今日饮食", "TODAY"], food: ["食物图鉴", "FOOD ATLAS"], plan: ["AI 减脂食谱", "MEAL PLAN"],
    report: ["饮食报告", "REPORT"], chat: ["AI 营养师", "NUTRITIONIST"],
    history: ["历史记录", "HISTORY"], collect: ["我的收藏", "SAVED"],
    settings: ["我的设置", "SETTINGS"], me: ["我的设置", "SETTINGS"],
  };
  const t = titles[view] || titles.home;
  $("#pageTitle").textContent = t[0];
  $("#pageKicker").textContent = t[1];
  $("#pageSub").textContent = "";
  const map = { home: viewHomeV6, food: viewFoodLibrary, plan: viewMealPlan, report: viewReport, chat: viewChat, history: viewHistory, collect: viewCollect, settings: viewSettings, me: viewSettings };
  (map[view] || viewHomeV6)();
}

/* 局部操作后刷新首页：保留滚动位置，避免“跳到顶部” */
async function refreshHome() {
  const y = window.scrollY;
  await viewHomeV6();
  window.scrollTo(0, y);
}

/* ---------------- 图片选择 ---------------- */
function pickImage() {
  const input = $("#fileInput");
  input.value = "";
  input.onchange = () => {
    const f = input.files && input.files[0];
    if (!f) return;
    if (!f.type.startsWith("image/")) return toast("请选择图片文件");
    if (f.size > 8 * 1024 * 1024) return toast("图片超过 8MB，请压缩后重试");
    recognizeFile(f);
  };
  input.click();
}

async function recognizeFile(file) {
  const url = URL.createObjectURL(file);
  loading(true, "AI 正在识别这一餐…", "首次识别约 30—90 秒，识别完可手动修正分量");
  const t0 = Date.now();
  try {
    const data = await API.recognize(file, guessMeal());
    state.lastRecord = data.record;
    state.imgUrl = url;
    loading(false);
    renderResult(data.record, url, data.note);
    toast("识别完成，用时 " + Math.round((Date.now() - t0) / 1000) + " 秒");
  } catch (err) {
    loading(false);
    URL.revokeObjectURL(url);
    toast(err.message);
  }
}

function guessMeal() {
  const h = new Date().getHours();
  if (h < 10) return "早";
  if (h < 15) return "午";
  if (h < 21) return "晚";
  return "加餐";
}

/* ---------------- 识别结果 ---------------- */
function renderResult(rec, url, note) {
  $("#pageTitle").textContent = "识别结果";
  const items = rec.items.map((it, i) => ({ ...it, _i: i, _base: Number(it.portion) || 1 }));
  const total = rec.total;
  $("#view").innerHTML = `
    <div class="card">
      <div class="rec-head">
        <div class="rec-media cartoon" id="recMedia">
          <img id="recImg" src="${url}" alt="餐食" />
          <canvas id="recCanvas"></canvas>
          <div class="rec-ar">
            ${items.slice(0, 3).map((it, i) => `<span class="rec-tag rt${i + 1}"><i>0${i + 1}</i>${esc(it.name)} · ${round(it.calories)} kcal</span>`).join("")}
          </div>
          <div class="media-seg" id="mediaSeg">
            <button data-t="cartoon" class="on">卡通</button>
            <button data-t="photo">原图</button>
          </div>
        </div>
        <div style="flex:1;min-width:0">
          <div class="row" style="justify-content:space-between;align-items:center">
            <h3 style="margin:0">AI 识别结果</h3>
            <span class="pill">${esc(note || "AI 估算，仅供参考")}</span>
          </div>
          <div class="rec-total">
            <div><b id="tKcal">${round(total.calories)}</b><div class="muted">千卡</div></div>
            <div><b id="tC">${round(total.carbs, 1)}</b><div class="muted">碳水 g</div></div>
            <div><b id="tP">${round(total.protein, 1)}</b><div class="muted">蛋白质 g</div></div>
            <div><b id="tF">${round(total.fat, 1)}</b><div class="muted">脂肪 g</div></div>
          </div>
          <div style="margin-top:14px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <span class="muted">餐次</span>
            <div class="seg" id="mealSeg">${MEAL.map((m) => `<button data-m="${m}" class="${m === (rec.meal_type || guessMeal()) ? "on" : ""}">${m}</button>`).join("")}</div>
          </div>
        </div>
      </div>
    </div>
    <div class="card rec-insight" style="margin-top:16px">
      <div class="rec-insight-head"><div><span class="kicker">MEAL SNAPSHOT</span><h3>这一餐的结构</h3></div><span class="pill amber">AI 估算</span></div>
      <div class="rec-chips">${items.map((it) => `<span>${esc(it.name)} <b>${round(it.calories)}</b> kcal</span>`).join("")}</div>
      <div class="rec-insight-grid">
        <div><b>${round(total.protein, 1)}g</b><span>蛋白质</span></div>
        <div><b>${round(total.carbs, 1)}g</b><span>碳水</span></div>
        <div><b>${round(total.fat, 1)}g</b><span>脂肪</span></div>
        <div><b>${items.length}</b><span>识别食物</span></div>
      </div>
      <p class="rec-insight-note">识别结果可以逐项改分量；保存后，AI 营养师会结合今天的记录给你辅助建议。</p>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h3 style="margin:0">食物明细（可改分量，营养自动重算）</h3>
        <span class="muted">共 ${items.length} 项</span>
      </div>
      <div class="item-row head"><span>食物</span><span>分量(g)</span><span>热量</span><span class="hide-m">碳水</span><span class="hide-m">蛋白质</span><span></span></div>
      <div id="itemList">${items.map(itemRow).join("")}</div>
      <div class="row" style="margin-top:16px;gap:10px;flex-wrap:wrap">
        <button class="btn primary" id="btnSave">保存这一餐</button>
        <button class="btn ghost" id="btnComment">保存并生成 AI 点评</button>
        <button class="btn ghost" id="btnCancel">放弃</button>
      </div>
    </div>`;

  const bind = () => {
    $$("#itemList input").forEach((inp) => {
      inp.oninput = () => {
        const i = Number(inp.dataset.i);
        const it = items[i];
        const p = Math.max(1, Number(inp.value) || 1);
        const k = p / it._base;
        it.portion = p;
        it.calories = round(it.calories * k, 1);
        it.carbs = round(it.carbs * k, 1);
        it.protein = round(it.protein * k, 1);
        it.fat = round(it.fat * k, 1);
        it._base = p;
        inp.value = p;
        const row = inp.closest(".item-row");
        row.children[2].textContent = round(it.calories);
        row.children[3].textContent = round(it.carbs, 1);
        row.children[4].textContent = round(it.protein, 1);
        updateTotals(items);
      };
    });
    $$("#itemList .del").forEach((b) => b.onclick = () => {
      items.splice(Number(b.dataset.i), 1);
      if (!items.length) return toast("至少保留一项");
      rerender();
    });
  };
  const rerender = () => {
    $("#itemList").innerHTML = items.map(itemRow).join("");
    bind();
    updateTotals(items);
  };
  const updateTotals = (arr) => {
    const t = arr.reduce((a, x) => {
      a.calories += Number(x.calories) || 0; a.carbs += Number(x.carbs) || 0;
      a.protein += Number(x.protein) || 0; a.fat += Number(x.fat) || 0; return a;
    }, { calories: 0, carbs: 0, protein: 0, fat: 0 });
    $("#tKcal").textContent = round(t.calories);
    $("#tC").textContent = round(t.carbs, 1);
    $("#tP").textContent = round(t.protein, 1);
    $("#tF").textContent = round(t.fat, 1);
  };
  bind();
  setupCartoon(url);
  $$("#mealSeg button").forEach((b) => b.onclick = () => {
    $$("#mealSeg button").forEach((x) => x.classList.toggle("on", x === b));
  });

  const save = async (thenComment) => {
    const meal = $("#mealSeg .on")?.dataset.m || guessMeal();
    const clean = items.map(({ _i, _base, ...rest }) => rest);
    loading(true, "正在保存…", "");
    try {
      await API.updateRecord(rec.id, { items: clean, meal_type: meal });
      loading(false);
      toast("已保存");
      if (thenComment) {
        loading(true, "AI 正在写这一餐的点评…", "约 5—15 秒");
        try {
          const c = await API.comment(rec.id);
          loading(false);
          showComment(c);
          return;
        } catch (e) { loading(false); toast(e.message); }
      }
      go("report");
    } catch (e) { loading(false); toast(e.message); }
  };
  $("#btnSave").onclick = () => save(false);
  $("#btnComment").onclick = () => save(true);
  $("#btnCancel").onclick = () => go("home");
}

function itemRow(it, i) {
  return `<div class="item-row">
    <span style="font-weight:600">${esc(it.name)}</span>
    <input type="number" min="1" step="10" value="${round(it.portion)}" data-i="${i}" />
    <span>${round(it.calories)} kcal</span>
    <span class="hide-m">${round(it.carbs, 1)}</span>
    <span class="hide-m">${round(it.protein, 1)}</span>
    <button class="del" data-i="${i}" title="删除">×</button>
  </div>`;
}

function showComment(c) {
  const sheet = $("#sheet"), body = $("#sheetBody");
  body.innerHTML = `
    <h3 style="margin:0 0 4px">AI 点评</h3>
    <div class="muted" style="margin-bottom:10px">模型：${esc(c.model || "")}</div>
    <div style="white-space:pre-wrap;font-size:13.5px;color:var(--ink-2)">${esc(c.comment)}\n\n${esc(c.suggestion || "")}</div>
    <div class="row" style="margin-top:16px;gap:10px">
      <button class="btn primary" id="keep">知道了</button>
      <button class="btn ghost" id="fav">收藏这条建议</button>
    </div>`;
  sheet.classList.remove("hidden");
  $("#keep").onclick = () => {
    sheet.classList.add("hidden");
    if (state.view !== "history") go("report");
  };
  $("#fav").onclick = async () => {
    try {
      await API.addCollect({ type: "健康建议", title: "单餐点评", content: (c.comment + "\n" + (c.suggestion || "")).slice(0, 2000) });
      toast("已收藏");
      sheet.classList.add("hidden");
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- 首页 ---------------- */
let foodCache = [];
async function viewHome() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  let d = null;
  try { d = await API.daily(); } catch (e) { toast(e.message); }
  const total = d?.total || { calories: 0, carbs: 0, protein: 0, fat: 0 };
  const target = d?.target_kcal || 2000;
  const pct = Math.min(100, Math.round(total.calories / target * 100));
  const share = d?.macro_share || {};
  const rows = [];
  Object.entries(d?.meals || {}).forEach(([m, arr]) => arr.forEach((r) => rows.push({ ...r, meal: m })));
  const hour = new Date().getHours();
  const greet = hour < 10 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
  const nick = API.user?.nickname || "";
  let tip = "蔬菜和蛋白质都还均衡，记得喝够水。";
  if ((share.protein || 0) < 15) tip = "今天蛋白质偏低，下一餐加一掌心鸡胸肉或一块豆腐。";
  else if (total.calories > target) tip = "今天热量已超过目标，晚饭后散步 20 分钟会舒服些。";
  else if ((share.carbs || 0) > 60) tip = "碳水占比偏高，下一餐把主食减到半碗，多配一份绿叶菜。";

  $("#view").innerHTML = `
    <section class="hero-panel">
      <div class="hero-copy">
        <div class="eyebrow">Daily Nutrition · 2026</div>
        <h1>把每一餐，<br/>吃得<span class="mark">明白</span>一点。</h1>
        <span class="hero-en">good food, good mood — every single day.</span>
        <p class="hero-lead">${greet}${nick ? "，" + esc(nick) : ""}。拍一张照片，AI 识别菜品与分量；也可以在 65 种常见食物里直接点一份。</p>
        <div class="hero-actions">
          <button class="btn primary" id="btnCam">拍照识别 <i class="arrow">→</i></button>
          <button class="btn ghost" id="btnPick">从相册选择</button>
        </div>
        <div class="hero-meta">
          <span class="sticker">✿ 今日建议 · 少油多菜</span>
          <span class="hero-note">识别约 30—90 秒 · 可手动改分量</span>
        </div>
      </div>
      <div class="hero-visual">
        <div class="plate">
          <svg class="plate-ring-text" viewBox="0 0 200 200" aria-hidden="true">
            <defs><path id="ringPath" d="M100,100 m-92,0 a92,92 0 1,1 184,0 a92,92 0 1,1 -184,0"/></defs>
            <text><textPath href="#ringPath">EAT WELL · FEEL GOOD · DIET ADVISOR · EAT WELL · FEEL GOOD ·</textPath></text>
          </svg>
          <svg class="plate-mascot" viewBox="0 0 200 200" aria-hidden="true"><use href="#ic-mascot"/></svg>
          <div class="plate-chip"><b>${round(total.calories)}</b><span>今日 kcal</span></div>
        </div>
        <div class="float-card fc-a" style="--r:-2deg"><b>${round(total.protein, 0)}g</b><span>蛋白质</span></div>
        <div class="float-card fc-b" style="--r:2.4deg"><b>${pct}%</b><span>目标完成</span></div>
      </div>
    </section>

    <div class="stats-strip">
      <div class="stat"><b data-count="${Math.round(total.calories)}">0</b><span>今日热量 kcal</span></div>
      <div class="stat"><b data-count="${rows.length}">0</b><span>今日记录餐数</span></div>
      <div class="stat"><b data-count="${Math.round(total.protein)}">0</b><span>蛋白质 g</span></div>
      <div class="stat"><b id="statFoods">65</b><span>食物热量库</span></div>
    </div>

    <div class="sec-head">
      <div class="sec-index">01</div>
      <div class="sec-title"><h3>热量速查</h3><span>CALORIE LOOKUP</span></div>
      <div class="sec-line"></div>
      <div class="sec-note" id="fsCount">已收录常见食物</div>
    </div>

    <div class="bento">
      <div>
        <div class="card fs-card">
          <div class="fs-head"><h3>查一下，今天吃了多少</h3><span class="fs-count" id="fsCount2">65 FOODS</span></div>
          <div class="fs-input">
            <input id="foodQ" placeholder="搜食物，如 米饭 / 鸡胸肉 / 奶茶" />
            <button class="btn primary" id="btnFoodSearch">搜索</button>
          </div>
          <div class="chips" id="foodChips"></div>
          <div class="food-list" id="foodResults"><div class="fs-empty">输入关键词，或点上面的常见食物</div></div>
          <div class="food-tip">热量按每 100 克可食部计，参考《中国食物成分表》常见值；点“加入今日”按默认份量记一条，可在历史记录里改分量。</div>
        </div>

        <div class="sec-head" style="margin-top:30px">
          <div class="sec-index">02</div>
          <div class="sec-title"><h3>快捷入口</h3><span>SHORTCUTS</span></div>
          <div class="sec-line"></div>
        </div>
        <div class="quick">
          <a data-go="report"><span class="qi">📊</span><b>饮食报告</b><small>今日结构 / 七日趋势</small></a>
          <a data-go="chat"><span class="qi">💬</span><b>健康咨询</b><small>只聊生活习惯</small></a>
          <a data-go="history"><span class="qi">🗓️</span><b>历史记录</b><small>按天回看与修改</small></a>
        </div>
      </div>

      <div class="stack">
        <div class="card today-card">
          <div class="today-head"><h3>今日记录</h3><a class="more" data-go="report">查看报告 →</a></div>
          <div class="muted" style="font-size:10.5px;letter-spacing:.06em">${rows.length} 餐 · 目标 ${target} kcal</div>
          <div class="today-list">
            ${rows.length ? rows.map((r) => `
              <div class="meal-row">
                ${r.image_path ? `<img src="/${esc(r.image_path)}" alt=""/>` : `<div class="food-emoji">🍽️</div>`}
                <div class="grow">
                  <div class="name">${esc((r.items || []).map((i) => i.name).join("、") || "未命名")}</div>
                  <div class="meta">${r.meal} · ${esc(r.time)} · 蛋白 ${round((r.items || []).reduce((a, i) => a + Number(i.protein || 0), 0), 1)}g</div>
                </div>
                <div class="kcal">${round(r.calories)}</div>
              </div>`).join("") : `<div class="empty">今天还没有记录，拍照或从热量速查开始</div>`}
          </div>
        </div>
        <div class="card nutri-card">
          <div class="today-head"><h3>今日营养结构</h3><span class="more">供能占比</span></div>
          <div class="macro-bar">
            <span style="width:${share.carbs || 0}%;background:#9ecfae"></span>
            <span style="width:${share.protein || 0}%;background:#83b4d8"></span>
            <span style="width:${share.fat || 0}%;background:#e9b26b"></span>
          </div>
          <div class="legend">
            <span>碳水 ${share.carbs || 0}%</span><span>蛋白质 ${share.protein || 0}%</span><span>脂肪 ${share.fat || 0}%</span>
          </div>
          <div class="nutri-foot">
            <div><b>${round(total.carbs, 0)}g</b><small>碳水</small></div>
            <div><b>${round(total.protein, 0)}g</b><small>蛋白质</small></div>
            <div><b>${round(total.fat, 0)}g</b><small>脂肪</small></div>
          </div>
          <div class="nutri-remain"><span>目标 ${target} kcal</span><span>还可摄入 <b>${Math.max(0, Math.round(target - total.calories))}</b> kcal</span></div>
        </div>
        <div class="card tip-card">
          <div class="tip-art"><svg viewBox="0 0 200 200" aria-hidden="true"><use href="#ic-mascot"/></svg></div>
          <div class="tip-body"><b>小食的今日提醒</b><p>${esc(tip)}</p></div>
        </div>
      </div>
    </div>`;

  $("#btnCam").onclick = pickImage;
  $("#btnPick").onclick = pickImage;
  $$("#view [data-go]").forEach((a) => a.onclick = () => go(a.dataset.go));
  animateCount();
  bindHeroParallax();
  initFoodSearch();
}

/* ---------------- v0.6 本地健康数据（体重 / 饮水 / 运动） ---------------- */
const HEALTH_PREFIX = "ha_health_";
const todayISO = () => {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
};
function healthKey() {
  const uid = API.user?.id || API.user?.account || "guest";
  return HEALTH_PREFIX + uid;
}
function loadHealth() {
  try {
    const v = JSON.parse(localStorage.getItem(healthKey()) || "null");
    if (v && typeof v === "object") return { weights: [], water: {}, exercises: {}, checkins: [], ...v };
  } catch (e) { }
  return { weights: [], water: {}, exercises: {}, checkins: [] };
}
function saveHealth(h) { localStorage.setItem(healthKey(), JSON.stringify(h)); }
function touchHealth(h) {
  const t = todayISO();
  if (!Array.isArray(h.checkins)) h.checkins = [];
  if (!h.checkins.includes(t)) h.checkins.push(t);
  h.checkins = h.checkins.slice(-90);
}
function calcStreak(h) {
  const set = new Set(h.checkins || []);
  let n = 0;
  const d = new Date();
  while (set.has(d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"))) {
    n += 1;
    d.setDate(d.getDate() - 1);
  }
  return n;
}
function weightSeries(h) {
  return (h.weights || []).filter((x) => x && Number(x.weight) > 0).sort((a, b) => a.date.localeCompare(b.date));
}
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
function askCoach(text) {
  state.chatPrompt = text;
  go("chat");
}
const isoOf = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

/* 体重折线：近 7 天 / 近 30 天 / 全部 */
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
      <text class="lbl" x="${W / 2}" y="${H - 2}" text-anchor="middle">记录一次体重，趋势会出现在这里</text>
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
  const sheet = $("#sheet"), body = $("#sheetBody");
  let range = "w";
  body.innerHTML = `<div class="sheet-head"><div><span class="kicker">WEIGHT TREND</span><h3>体重记录</h3></div><button class="sheet-x" id="wClose">×</button></div>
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
    <p class="hint" style="text-align:left;margin:0 0 12px">体重只保存在本机；建议固定在早晨空腹、同一台秤上记录。</p>
    <div class="row" style="gap:10px"><button class="btn primary block" id="wSave">保存记录</button><button class="btn ghost" id="wCancel">取消</button></div>`;
  sheet.classList.remove("hidden");
  const paint = () => {
    const rs = weightSeries(loadHealth());
    const tg = Number($("#wTarget")?.value) || h.targetWeight || 0;
    $("#wChart").innerHTML = weightChart(rs, range, tg);
    const first = rs.length ? Number(rs[0].weight) : 0;
    const last = rs.length ? Number(rs[rs.length - 1].weight) : 0;
    const diff = rs.length > 1 ? last - first : 0;
    $("#wStats").innerHTML = `<div><b>${rs.length ? round(last, 1) : "--"}</b><span>当前 kg</span></div>
      <div><b>${tg ? round(tg, 1) : "--"}</b><span>目标 kg</span></div>
      <div><b>${rs.length > 1 ? (diff >= 0 ? "+" : "") + round(diff, 1) : "--"}</b><span>区间变化 kg</span></div>`;
  };
  paint();
  $$("#wRange button").forEach((b) => b.onclick = () => {
    range = b.dataset.r;
    $$("#wRange button").forEach((x) => x.classList.toggle("on", x === b));
    paint();
  });
  const close = () => sheet.classList.add("hidden");
  $("#wClose").onclick = close; $("#wCancel").onclick = close;
  $("#wSave").onclick = async () => {
    const v = Number($("#wVal").value);
    if (!v || v < 30 || v > 200) return toast("请输入 30—200 之间的体重");
    const t = todayISO();
    h.weights = (h.weights || []).filter((x) => x.date !== t);
    h.weights.push({ date: t, weight: Math.round(v * 10) / 10 });
    h.weights = h.weights.slice(-90);
    const tw = Number($("#wTarget").value);
    if (tw && tw >= 30 && tw <= 200) h.targetWeight = Math.round(tw * 10) / 10;
    saveHealth(h);
    close();
    toast("体重已记录");
    try {
      await API.saveProfile({ weight: Math.round(v * 10) / 10 });
      state.profile = { ...(state.profile || {}), weight: Math.round(v * 10) / 10 };
    } catch (e) { }
    refreshHome();
  };
}
function openExerciseSheet() {
  const presets = [
    { name: "散步", met: 3.0, emoji: "🚶" },
    { name: "跑步", met: 8.0, emoji: "🏃" },
    { name: "力量训练", met: 5.0, emoji: "🏋️" },
    { name: "骑行", met: 6.0, emoji: "🚴" },
    { name: "瑜伽", met: 2.5, emoji: "🧘" },
  ];
  const weight = Number(state.profile?.weight || 60);
  const sheet = $("#sheet"), body = $("#sheetBody");
  body.innerHTML = `<div class="sheet-head"><div><span class="kicker">MOVE LOG</span><h3>记录运动</h3></div><button class="sheet-x" id="eClose">×</button></div>
    <div class="ex-presets" id="exPresets">${presets.map((p, i) => `<button data-i="${i}" class="${i === 0 ? "on" : ""}"><span>${p.emoji}</span><b>${p.name}</b><em>${Math.round(p.met * weight * 0.5)} kcal</em></button>`).join("")}</div>
    <label class="field" style="margin-top:14px"><span>运动时长（分钟）</span><input id="exMin" type="number" min="5" max="300" step="5" value="30" /></label>
    <p class="hint" id="exEst" style="text-align:left;margin:0 0 12px">按 60kg 估算，30 分钟约消耗 90 kcal；仅作日常参考。</p>
    <div class="row" style="gap:10px"><button class="btn primary block" id="exSave">保存运动</button><button class="btn ghost" id="exCancel">取消</button></div>`;
  sheet.classList.remove("hidden");
  let sel = 0;
  const paintEst = () => {
    const min = Number($("#exMin").value) || 0;
    const kcal = Math.round(presets[sel].met * weight * (min / 60));
    $$("#exPresets button").forEach((b, i) => {
      const el = b.querySelector("em");
      if (el) el.textContent = Math.round(presets[i].met * weight * 0.5) + " kcal";
    });
    $("#exEst").textContent = `按 ${round(weight, 0)}kg 估算：${presets[sel].name} ${min || 0} 分钟约消耗 ${kcal} kcal；仅作日常参考。`;
  };
  $$("#exPresets button").forEach((b) => b.onclick = () => {
    sel = Number(b.dataset.i);
    $$("#exPresets button").forEach((x) => x.classList.toggle("on", x === b));
    paintEst();
  });
  $("#exMin").oninput = paintEst;
  paintEst();
  const close = () => sheet.classList.add("hidden");
  $("#eClose").onclick = close; $("#exCancel").onclick = close;
  $("#exSave").onclick = () => {
    const min = Number($("#exMin").value);
    if (!min || min < 5 || min > 300) return toast("请输入 5—300 分钟");
    const p = presets[sel];
    const kcal = Math.round(p.met * weight * (min / 60));
    const h = loadHealth();
    const t = todayISO();
    if (!h.exercises[t]) h.exercises[t] = [];
    h.exercises[t].push({ name: p.name, minutes: min, kcal });
    h.exercises[t] = h.exercises[t].slice(-10);
    saveHealth(h);
    close();
    toast(`已记录 ${p.name} ${min} 分钟，约消耗 ${kcal} kcal`);
    refreshHome();
  };
}

/* ---------------- 轻断食 ---------------- */
const FAST_PLANS = [
  { id: "14:10", fast: 14, eat: 10, desc: "新手友好" },
  { id: "16:8", fast: 16, eat: 8, desc: "最常用" },
  { id: "18:6", fast: 18, eat: 6, desc: "进阶" },
  { id: "20:4", fast: 20, eat: 4, desc: "挑战" },
];
function fastPlanOf(h) {
  const id = h.fasting?.plan || "16:8";
  return FAST_PLANS.find((p) => p.id === id) || FAST_PLANS[1];
}
function hhmm(d) {
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}
function fastInfo(h) {
  const plan = fastPlanOf(h);
  const f = h.fasting;
  if (!f || !f.start) {
    return { plan, active: false, done: false, pct: 0, title: "还没开始", sub: `建议 ${plan.id} · ${plan.desc}`, foot: "开始后记录空腹时长" };
  }
  const start = new Date(f.start);
  if (Number.isNaN(start.getTime())) return { plan, active: false, done: false, pct: 0, title: "还没开始", sub: `建议 ${plan.id} · ${plan.desc}`, foot: "开始后记录空腹时长" };
  const end = new Date(start.getTime() + plan.fast * 3600e3);
  const eatEnd = new Date(end.getTime() + plan.eat * 3600e3);
  const now = Date.now();
  const pct = Math.max(0, Math.min(1, (now - start.getTime()) / (plan.fast * 3600e3)));
  const done = now >= end.getTime();
  const leftMs = Math.max(0, end.getTime() - now);
  const leftH = Math.floor(leftMs / 3600e3), leftM = Math.floor((leftMs % 3600e3) / 60e3);
  return {
    plan, active: !done, done, pct,
    title: done ? "本轮已完成" : `进行中 · 还剩 ${leftH}h${leftM ? leftM + "m" : ""}`,
    sub: `空腹 ${hhmm(start)} → ${hhmm(end)}`,
    foot: `进食窗口 ${hhmm(end)}—${hhmm(eatEnd)}`,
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
  const sheet = $("#sheet"), body = $("#sheetBody");
  body.innerHTML = `<div class="sheet-head"><div><span class="kicker">FASTING</span><h3>轻断食</h3></div><button class="sheet-x" id="fClose">×</button></div>
    <div class="fast-plans" id="fPlans" style="margin-top:14px">
      ${FAST_PLANS.map((p) => `<button data-id="${p.id}" class="${p.id === info.plan.id ? "on" : ""}"><b>${p.id}</b><small>${p.desc}</small></button>`).join("")}
    </div>
    <label class="field" style="margin-top:14px"><span>开始时间</span><input id="fStart" type="time" value="${info.active ? hhmm(new Date(h.fasting.start)) : hhmm(new Date())}" /></label>
    <p class="hint" id="fPreview" style="text-align:left;margin:0 0 10px"></p>
    <p class="hint" style="text-align:left;margin:0 0 12px">孕期、哺乳期、糖尿病或低血糖人群不建议自行尝试；断食期间可以喝水、无糖茶。</p>
    <div class="row" style="gap:10px">
      <button class="btn primary block" id="fStartBtn">开始断食</button>
      ${info.active || info.done ? `<button class="btn ghost" id="fEndBtn">结束本轮</button>` : ""}
    </div>`;
  sheet.classList.remove("hidden");
  let planId = info.plan.id;
  let startTime = info.active ? hhmm(new Date(h.fasting.start)) : hhmm(new Date());
  const paintPreview = () => {
    const p = FAST_PLANS.find((x) => x.id === planId);
    const [hh, mm] = startTime.split(":").map(Number);
    const s = new Date(); s.setHours(hh, mm, 0, 0);
    const e = new Date(s.getTime() + p.fast * 3600e3);
    const ee = new Date(e.getTime() + p.eat * 3600e3);
    $("#fPreview").textContent = `空腹 ${hhmm(s)} → 次日 ${hhmm(e)}（${p.fast} 小时），进食窗口 ${hhmm(e)}—${hhmm(ee)}（${p.eat} 小时）。`;
  };
  $$("#fPlans button").forEach((b) => b.onclick = () => {
    planId = b.dataset.id;
    $$("#fPlans button").forEach((x) => x.classList.toggle("on", x === b));
    paintPreview();
  });
  $("#fStart").onchange = () => { startTime = $("#fStart").value || hhmm(new Date()); paintPreview(); };
  paintPreview();
  const close = () => sheet.classList.add("hidden");
  $("#fClose").onclick = close;
  if ($("#fEndBtn")) $("#fEndBtn").onclick = () => {
    const hh = loadHealth();
    hh.fasting = { plan: planId, start: null };
    saveHealth(hh); close(); toast("本轮已结束"); refreshHome();
  };
  $("#fStartBtn").onclick = () => {
    const [hh, mm] = ($("#fStart").value || hhmm(new Date())).split(":").map(Number);
    const s = new Date(); s.setHours(hh, mm, 0, 0);
    const hh2 = loadHealth();
    hh2.fasting = { plan: planId, start: s.toISOString() };
    saveHealth(hh2); close(); toast("断食开始，记得喝水"); refreshHome();
  };
}

/* ---------------- 首页 v0.6（识别为中心） ---------------- */
async function viewHomeV6() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  let d = null;
  try {
    if (!state.profile) state.profile = await API.profile().catch(() => null);
    d = await API.daily();
  } catch (e) { toast(e.message); }
  const total = d?.total || { calories: 0, carbs: 0, protein: 0, fat: 0 };
  const target = d?.target_kcal || 2000;
  const remain = Math.max(0, Math.round(target - total.calories));
  const pct = Math.min(100, Math.round(total.calories / Math.max(1, target) * 100));
  const share = d?.macro_share || { carbs: 0, protein: 0, fat: 0 };
  const rows = [];
  Object.entries(d?.meals || {}).forEach(([m, arr]) => arr.forEach((r) => rows.push({ ...r, meal: m })));
  const h = loadHealth(); touchHealth(h); saveHealth(h);
  const recs = weightSeries(h);
  const lastW = recs.length ? Number(recs[recs.length - 1].weight) : Number(state.profile?.weight || 60);
  const targetW = Number(h.targetWeight || (state.profile?.weight ? Math.max(45, state.profile.weight - 5) : 0));
  const deltaW = recs.length > 1 ? lastW - Number(recs[0].weight) : 0;
  const waterMl = Number(h.water[todayISO()] || 0);
  const exercises = h.exercises[todayISO()] || [];
  const burn = exercises.reduce((a, x) => a + (Number(x.kcal) || 0), 0);
  const streak = calcStreak(h) || 1;
  const fast = fastInfo(h);
  const planToday = h.plan && h.plan.date === todayISO() ? h.plan.day : null;
  const planSub = planToday != null && MEAL_PLAN[planToday]
    ? `今日：第 ${planToday + 1} 天 · ${MEAL_PLAN[planToday].kcal} kcal`
    : "7 天示例 · 一键记入";
  const hour = new Date().getHours();
  const greet = hour < 10 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
  const nick = API.user?.nickname || "朋友";
  const now = new Date();
  const week = "日一二三四五六"[now.getDay()];
  const dateText = `${now.getMonth() + 1}月${now.getDate()}日 · 周${week}`;
  let tip = "蔬菜和蛋白质都还均衡，记得喝够水。";
  if ((share.protein || 0) < 15) tip = "今天蛋白质偏低，下一餐加一掌心鸡胸肉或一块豆腐。";
  else if (total.calories > target) tip = "今天热量已超过目标，晚饭后散步 20 分钟会舒服些。";
  else if ((share.carbs || 0) > 60) tip = "碳水占比偏高，下一餐把主食减到半碗，多配一份绿叶菜。";

  $("#view").innerHTML = `
    <section class="home-v6">
      <div class="home-top">
        <div>
          <div class="home-date"><span>${dateText}</span><i>·</i><span class="streak">连续 ${streak} 天</span></div>
          <h1>${greet}，${esc(nick)}<br/><em>今天也要好好吃饭。</em></h1>
          <p>先拍一张，AI 帮你把这一餐拆成热量与营养；记录之后，再让营养师帮你看整体。</p>
        </div>
      </div>

      <div class="home-hero">
        <div class="scan-card">
          <div class="scan-photo">
            <img src="assets/meal-demo.jpg" alt="示例餐食" />
            <div class="scan-pill"><span class="dot"></span>AI VISION · 示例识别</div>
            <div class="scan-frame"><i></i><i></i><i></i><i></i></div>
            <div class="scan-line"></div>
            <div class="ar-tag ar1"><i>01</i><b>番茄炒蛋</b><span>约 180 kcal</span></div>
            <div class="ar-tag ar2"><i>02</i><b>米饭</b><span>约 174 kcal</span></div>
            <div class="ar-tag ar3"><i>03</i><b>青菜汤</b><span>约 42 kcal</span></div>
          </div>
          <div class="scan-copy">
            <span class="kicker">CORE FEATURE · 01</span>
            <h2>拍一张，<br/>把这一餐<em>看明白</em>。</h2>
            <p>识别菜品、分量与热量，自动拆解碳水 / 蛋白质 / 脂肪；结果可逐项改分量，也可以切换卡通化预览。</p>
            <div class="scan-actions">
              <button class="btn primary" id="btnCam">拍照识别 <span>→</span></button>
              <button class="btn ghost" id="btnPick">从相册选</button>
            </div>
            <div class="scan-foot"><span>识别约 30—90 秒</span><span>·</span><span>支持手动修正</span></div>
          </div>
        </div>

        <div class="cal-card">
          <div class="cal-head"><div><span class="kicker">TODAY</span><h3>今日热量</h3></div><a data-go="report">详情 →</a></div>
          <div class="cal-ring" style="--p:${pct}">
            <div class="cal-inner"><b>${remain}</b><span>${total.calories > target ? "已超出 kcal" : "还可摄入 kcal"}</span></div>
          </div>
          <div class="cal-meta"><span>已摄入 <b>${round(total.calories)}</b></span><span>目标 <b>${target}</b></span></div>
          <div class="macro-bar">
            <span style="width:${share.carbs || 0}%;background:#9ecfae"></span>
            <span style="width:${share.protein || 0}%;background:#83b4d8"></span>
            <span style="width:${share.fat || 0}%;background:#e9b26b"></span>
          </div>
          <div class="legend"><span>碳水 ${share.carbs || 0}%</span><span>蛋白 ${share.protein || 0}%</span><span>脂肪 ${share.fat || 0}%</span></div>
          <div class="cal-mini">
            <div><b>${round(total.carbs, 0)}g</b><span>碳水</span></div>
            <div><b>${round(total.protein, 0)}g</b><span>蛋白质</span></div>
            <div><b>${round(total.fat, 0)}g</b><span>脂肪</span></div>
          </div>
        </div>
      </div>

      <div class="dash-grid">
        <div class="dash-card weight-card">
          <div class="dash-head"><span class="kicker">WEIGHT</span><button class="mini-link" id="btnWeight">记录</button></div>
          <div class="weight-main"><b>${round(lastW, 1)}</b><span>kg</span><small>${targetW ? "目标 " + round(targetW, 1) : "设目标"}</small></div>
          ${sparkline(recs)}
          <div class="dash-foot">${recs.length > 1 ? `近 ${recs.length} 次 ${deltaW >= 0 ? "+" : ""}${round(deltaW, 1)} kg` : "记录第一笔，开始看趋势"}</div>
        </div>
        <div class="dash-card water-card">
          <div class="dash-head"><span class="kicker">WATER</span><button class="mini-link" id="btnWaterAdd">+250ml</button></div>
          <div class="water-main"><b>${waterMl}</b><span>/ 2000 ml</span></div>
          <div class="cups">${[1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<button data-cup="${i}" class="${waterMl >= i * 250 ? "on" : ""}" aria-label="${i * 250}ml"></button>`).join("")}</div>
          <div class="dash-foot">点击杯子调整，今日饮水</div>
        </div>
        <div class="dash-card burn-card">
          <div class="dash-head"><span class="kicker">MOVE</span><button class="mini-link" id="btnExercise">记录</button></div>
          <div class="burn-main"><b>${burn}</b><span>kcal 消耗</span></div>
          <div class="burn-list">${exercises.length ? exercises.slice(-3).map((x) => `<span>${esc(x.name)} ${x.minutes}min · ${x.kcal}kcal</span>`).join("") : `<span>还没有运动记录</span>`}</div>
          <div class="dash-foot">散步 / 跑步 / 力量 / 骑行 / 瑜伽</div>
        </div>
        <div class="dash-card fast-card">
          <div class="dash-head"><span class="kicker">FASTING</span><button class="mini-link" id="btnFast">设置</button></div>
          <div class="fast-main">
            ${fastRing(fast)}
            <div class="fast-info"><b>${fast.title}</b><span>${fast.sub}</span></div>
          </div>
          <div class="dash-foot">${fast.foot}</div>
        </div>
      </div>

      <div class="tool-strip">
        <a data-go="food"><span>🥗</span><b>食物图鉴</b><small>65 种热量速查</small></a>
        <a data-go="plan"><span>📋</span><b>减脂食谱</b><small>7 天搭配示例</small></a>
        <a data-go="collect"><span>⭐</span><b>我的收藏</b><small>常吃的食物</small></a>
      </div>

      <div class="home-body">
        <div class="home-main">
          <div class="sec-head">
            <div class="sec-index">02</div>
            <div class="sec-title"><h3>今日记录</h3><span>MEAL TIMELINE</span></div>
            <div class="sec-line"></div>
            <div class="sec-note">${rows.length} 餐 · 目标 ${target} kcal</div>
          </div>
          <div class="card today-card v6">
            <div class="today-head"><h3>吃过的每一餐</h3><a class="more" data-go="history">查看历史 →</a></div>
            <div class="today-list">
              ${rows.length ? rows.map((r) => `
                <div class="meal-row">
                  ${r.image_path ? `<img src="/${esc(r.image_path)}" alt=""/>` : `<div class="food-emoji">🍽️</div>`}
                  <div class="grow">
                    <div class="name">${esc((r.items || []).map((i) => i.name).join("、") || "未命名")}</div>
                    <div class="meta"><span class="meal-badge">${esc(r.meal)}</span> ${esc(r.time)} · 蛋白 ${round((r.items || []).reduce((a, i) => a + Number(i.protein || 0), 0), 1)}g</div>
                  </div>
                  <div class="kcal">${round(r.calories)}</div>
                </div>`).join("") : `<div class="today-empty">
                  <div class="te-art">🍽️</div>
                  <div><b>今天还没有记录</b><span>拍一张，AI 帮你拆解这一餐</span></div>
                  <button class="btn sm primary" id="emptyScan">去识别</button>
                </div>`}
            </div>
          </div>

          <div class="sec-head">
            <div class="sec-index">03</div>
            <div class="sec-title"><h3>热量速查</h3><span>CALORIE LOOKUP</span></div>
            <div class="sec-line"></div>
            <div class="sec-note" id="fsCount">已收录常见食物</div>
          </div>
          <div class="card fs-card">
            <div class="fs-head"><h3>没拍照，也能快速记一份</h3><span class="fs-count" id="fsCount2">65 FOODS</span></div>
            <div class="fs-input">
              <input id="foodQ" placeholder="搜食物，如 米饭 / 鸡胸肉 / 奶茶" />
              <button class="btn primary" id="btnFoodSearch">搜索</button>
            </div>
            <div class="chips" id="foodChips"></div>
            <div class="food-list" id="foodResults"><div class="fs-empty">输入关键词，或点上面的常见食物</div></div>
            <div class="food-tip">热量按每 100 克可食部计，参考《中国食物成分表》常见值；点“加入今日”按默认份量记一条。</div>
            <a class="fs-all" data-go="food">打开食物图鉴，按分类浏览 →</a>
          </div>
        </div>

        <aside class="home-side">
          <div class="ai-coach-card">
            <div class="coach-top">
              <div class="coach-avatar">AI</div>
              <b>AI 营养师 <span class="badge">辅助功能</span></b>
              <a data-go="chat">进入 →</a>
            </div>
            <p>识别和记录之后，再让营养师帮你把一天的饮食串起来看。它只聊饮食、作息与运动。</p>
            <div class="coach-chips">
              <button data-prompt="帮我看看今天蛋白质够不够">蛋白质够不够？</button>
              <button data-prompt="晚餐怎么吃更轻一点">晚餐怎么吃更轻？</button>
              <button data-prompt="最近总想吃甜食怎么办">总想吃甜食怎么办？</button>
              <button data-prompt="帮我把今天的饮食结构总结一下">总结今天的结构</button>
            </div>
            <button class="btn block" id="btnCoach">问问 AI 营养师</button>
          </div>

          <div class="card tip-card">
            <div class="tip-art"><svg viewBox="0 0 200 200" aria-hidden="true"><use href="#ic-mascot"/></svg></div>
            <div class="tip-body"><b>小食的今日提醒</b><p>${esc(tip)}</p></div>
          </div>

          <div class="quick">
            <a data-go="food"><span class="qi">🥗</span><b>食物图鉴</b><small>识别补充 · 65 种</small></a>
            <a data-go="plan"><span class="qi">📋</span><b>减脂食谱</b><small>${planSub}</small></a>
            <a data-go="report"><span class="qi">📊</span><b>饮食报告</b><small>今日结构 / 七日趋势</small></a>
            <a data-go="history"><span class="qi">🗓️</span><b>历史记录</b><small>按天回看与修改</small></a>
          </div>
        </aside>
      </div>
    </section>`;

  $("#btnCam").onclick = pickImage;
  $("#btnPick").onclick = pickImage;
  if ($("#emptyScan")) $("#emptyScan").onclick = pickImage;
  $("#btnWeight").onclick = openWeightSheet;
  $("#btnFast").onclick = openFastingSheet;
  $("#btnExercise").onclick = openExerciseSheet;
  $("#btnWaterAdd").onclick = () => {
    const hh = loadHealth(); const t = todayISO();
    hh.water[t] = Math.min(3000, Number(hh.water[t] || 0) + 250);
    saveHealth(hh); refreshHome();
  };
  $$("#view .cups button").forEach((b) => b.onclick = () => {
    const hh = loadHealth(); const t = todayISO(); const ml = Number(b.dataset.cup) * 250;
    hh.water[t] = Number(hh.water[t] || 0) === ml ? 0 : ml;
    saveHealth(hh); refreshHome();
  });
  $$("#view [data-go]").forEach((a) => a.onclick = () => go(a.dataset.go));
  $$("#view .coach-chips button").forEach((b) => b.onclick = () => askCoach(b.dataset.prompt));
  $("#btnCoach").onclick = () => askCoach("帮我把今天的饮食结构总结一下");
  animateCount();
  initFoodSearch();
}

/* ---------------- 食物图鉴 ---------------- */
let libCat = "";
let libQ = "";
let libCache = [];

function foodCard(f) {
  const unitKcal = Math.round(f.kcal * f.unit_weight / 100);
  const c = Number(f.carbs || 0) * 4, p = Number(f.protein || 0) * 4, fa = Number(f.fat || 0) * 9;
  const sum = Math.max(1, c + p + fa);
  return `<div class="lib-card">
    <div class="lib-top">
      <div class="lib-emoji">${esc(f.emoji || "🍽️")}</div>
      <div class="nm"><b>${esc(f.name)}</b><span>${esc(f.category || "")}</span></div>
    </div>
    <div class="lib-kcal"><b>${round(f.kcal)}</b><span>kcal / 100g</span><small>一${esc(f.unit || "份")} ${round(f.unit_weight)}g</small></div>
    <div class="lib-macro">
      <span style="width:${(c / sum * 100).toFixed(1)}%;background:#9ecfae"></span>
      <span style="width:${(p / sum * 100).toFixed(1)}%;background:#83b4d8"></span>
      <span style="width:${(fa / sum * 100).toFixed(1)}%;background:#e9b26b"></span>
    </div>
    <div class="lib-meta">碳水 ${round(f.carbs, 1)}g · 蛋白 ${round(f.protein, 1)}g · 脂肪 ${round(f.fat, 1)}g${f.gi != null ? " ｜ GI " + f.gi : ""}</div>
    <button class="add" data-fid="${f.id}">加入今日 · ${unitKcal} kcal</button>
  </div>`;
}
function renderLib() {
  const grid = $("#libGrid");
  if (!grid) return;
  const q = libQ.trim();
  const list = q ? libCache.filter((f) => (f.name || "").includes(q) || (f.alias || "").includes(q)) : libCache;
  grid.innerHTML = list.length
    ? list.map(foodCard).join("")
    : `<div class="empty" style="grid-column:1/-1">没找到，换个词试试（如“米饭”“鸡蛋”）</div>`;
  $$("#libGrid .add").forEach((b) => b.onclick = () => {
    const f = libCache.find((x) => x.id === Number(b.dataset.fid));
    if (f) addFoodQuick(f);
  });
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
    if (!libCat) libCache = await API.foods("", "", 100);
    else libCache = await API.foods("", libCat, 100);
    $("#view").innerHTML = `
      <div class="lib-hero">
        <div><span class="kicker">FOOD ATLAS · 识别补充</span>
          <h2>AI 没认准的时候，<br/><em>翻一翻食物图鉴</em>。</h2>
          <p>65 种常见食物的热量与三大营养素，按每 100 克可食部计；点一下就能按常用份量补进今天的记录。</p>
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
            <input id="libQ" value="${esc(libQ)}" placeholder="搜食物，如 鸡胸肉 / 米饭 / 奶茶" />
            <button class="btn primary" id="libSearch">搜索</button>
          </div>
          <div class="chips" id="libHint"><span class="muted" id="libCount">${libCache.length} 种</span></div>
          <div class="lib-grid" id="libGrid"></div>
        </div>
      </div>`;
    renderLib();
    $$("#libCats button").forEach((b) => b.onclick = () => loadLib(b.dataset.c || ""));
    $("#libSearch").onclick = () => { libQ = $("#libQ").value.trim(); renderLib(); };
    $("#libQ").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); libQ = $("#libQ").value.trim(); renderLib(); } };
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- AI 减脂食谱（示例计划） ---------------- */
const MEAL_PLAN = [
  { tag: "均衡起步", kcal: 1450, meals: [
    { type: "早", meal: "早餐", emoji: "🥣", name: "燕麦鸡蛋杯", kcal: 320, items: ["燕麦 40g", "鸡蛋 1 个", "无糖酸奶 150g", "蓝莓 30g"] },
    { type: "午", meal: "午餐", emoji: "🍗", name: "香煎鸡胸糙米饭", kcal: 520, items: ["鸡胸 150g", "糙米 80g", "西兰花 150g", "橄榄油 5g"] },
    { type: "加餐", meal: "加餐", emoji: "🍎", name: "苹果配巴旦木", kcal: 180, items: ["苹果 1 个", "巴旦木 10g"] },
    { type: "晚", meal: "晚餐", emoji: "🍜", name: "番茄豆腐荞麦面", kcal: 430, items: ["荞麦面 60g", "北豆腐 100g", "番茄 1 个", "青菜 100g"] },
  ] },
  { tag: "低碳轻负担", kcal: 1420, meals: [
    { type: "早", meal: "早餐", emoji: "🍞", name: "全麦吐司配水煮蛋", kcal: 300, items: ["全麦吐司 2 片", "水煮蛋 1 个", "生菜番茄", "无糖豆浆 200ml"] },
    { type: "午", meal: "午餐", emoji: "🥩", name: "牛肉彩椒藜麦碗", kcal: 540, items: ["瘦牛肉 120g", "藜麦 70g", "彩椒 150g", "橄榄油 5g"] },
    { type: "加餐", meal: "加餐", emoji: "🥛", name: "酸奶蓝莓", kcal: 150, items: ["无糖酸奶 150g", "蓝莓 40g"] },
    { type: "晚", meal: "晚餐", emoji: "🐟", name: "清蒸鲈鱼配时蔬", kcal: 430, items: ["鲈鱼 150g", "芦笋 150g", "杂粮饭 60g"] },
  ] },
  { tag: "高蛋白日", kcal: 1480, meals: [
    { type: "早", meal: "早餐", emoji: "🌽", name: "豆浆茶叶蛋玉米", kcal: 330, items: ["无糖豆浆 300ml", "茶叶蛋 1 个", "玉米 1 根"] },
    { type: "午", meal: "午餐", emoji: "🍤", name: "虾仁滑蛋盖饭", kcal: 540, items: ["虾仁 120g", "鸡蛋 2 个", "米饭 100g", "小葱"] },
    { type: "加餐", meal: "加餐", emoji: "🍅", name: "小番茄配奶酪", kcal: 160, items: ["小番茄 150g", "低脂奶酪 20g"] },
    { type: "晚", meal: "晚餐", emoji: "🥗", name: "鸡腿肉沙拉", kcal: 450, items: ["去皮鸡腿 130g", "混合生菜 150g", "鹰嘴豆 50g", "油醋汁 10g"] },
  ] },
  { tag: "清爽素食", kcal: 1400, meals: [
    { type: "早", meal: "早餐", emoji: "🍠", name: "紫薯豆浆", kcal: 300, items: ["紫薯 150g", "无糖豆浆 300ml", "水煮蛋 1 个"] },
    { type: "午", meal: "午餐", emoji: "🥙", name: "鹰嘴豆蔬菜碗", kcal: 500, items: ["鹰嘴豆 100g", "糙米 60g", "烤南瓜 120g", "芝麻菜"] },
    { type: "加餐", meal: "加餐", emoji: "🍊", name: "橙子", kcal: 120, items: ["橙子 1 个"] },
    { type: "晚", meal: "晚餐", emoji: "🍲", name: "菌菇豆腐煲", kcal: 480, items: ["北豆腐 150g", "混合菌菇 150g", "杂粮饭 80g"] },
  ] },
  { tag: "家常暖胃", kcal: 1500, meals: [
    { type: "早", meal: "早餐", emoji: "🥣", name: "小米粥配凉拌菜", kcal: 310, items: ["小米 50g", "水煮蛋 1 个", "凉拌黄瓜 100g"] },
    { type: "午", meal: "午餐", emoji: "🍲", name: "番茄牛腩饭", kcal: 560, items: ["牛腩 120g", "番茄 2 个", "米饭 100g", "青菜 100g"] },
    { type: "加餐", meal: "加餐", emoji: "🥜", name: "原味坚果", kcal: 180, items: ["混合坚果 20g"] },
    { type: "晚", meal: "晚餐", emoji: "🍤", name: "清炒虾仁西兰花", kcal: 450, items: ["虾仁 120g", "西兰花 200g", "玉米粒 50g", "橄榄油 5g"] },
  ] },
  { tag: "轻食外卖友好", kcal: 1460, meals: [
    { type: "早", meal: "早餐", emoji: "🥛", name: "希腊酸奶杯", kcal: 330, items: ["希腊酸奶 200g", "燕麦脆 30g", "香蕉半根"] },
    { type: "午", meal: "午餐", emoji: "🍱", name: "照烧鸡腿饭（少酱）", kcal: 550, items: ["去皮鸡腿 150g", "米饭 120g", "西兰花 100g", "照烧汁 10g"] },
    { type: "加餐", meal: "加餐", emoji: "🥒", name: "黄瓜条配鹰嘴豆泥", kcal: 130, items: ["黄瓜 150g", "鹰嘴豆泥 30g"] },
    { type: "晚", meal: "晚餐", emoji: "🍲", name: "味噌豆腐汤配烤蔬菜", kcal: 450, items: ["嫩豆腐 150g", "味噌 15g", "烤南瓜 150g", "蘑菇 100g"] },
  ] },
  { tag: "收尾日", kcal: 1440, meals: [
    { type: "早", meal: "早餐", emoji: "🍳", name: "蔬菜蛋饼", kcal: 320, items: ["鸡蛋 2 个", "全麦面粉 30g", "胡萝卜丝 50g", "无糖豆浆 200ml"] },
    { type: "午", meal: "午餐", emoji: "🐟", name: "三文鱼藜麦沙拉", kcal: 560, items: ["三文鱼 120g", "藜麦 70g", "牛油果半颗", "混合生菜"] },
    { type: "加餐", meal: "加餐", emoji: "🥝", name: "猕猴桃", kcal: 110, items: ["猕猴桃 2 个"] },
    { type: "晚", meal: "晚餐", emoji: "🍜", name: "番茄鸡蛋面", kcal: 450, items: ["荞麦面 80g", "鸡蛋 1 个", "番茄 1 个", "青菜 100g"] },
  ] },
];

function planMacros(kcal) {
  return {
    carbs: Math.round(kcal * 0.45 / 4),
    protein: Math.round(kcal * 0.28 / 4),
    fat: Math.round(kcal * 0.27 / 9),
  };
}
async function addPlanMeal(dayIdx, mealIdx) {
  const d = MEAL_PLAN[dayIdx], m = d.meals[mealIdx];
  const item = {
    name: m.name + "（食谱）", portion: 1, unit: "份", calories: m.kcal,
    carbs: Math.round(m.kcal * 0.45 / 4 * 10) / 10,
    protein: Math.round(m.kcal * 0.28 / 4 * 10) / 10,
    fat: Math.round(m.kcal * 0.27 / 9 * 10) / 10,
  };
  try {
    await API.createRecord([item], m.type);
    toast(`已记入今日：${m.name} ≈ ${m.kcal} kcal`);
  } catch (e) { toast(e.message); }
}
async function viewMealPlan() {
  const h = loadHealth();
  const fallback = h.plan && h.plan.date === todayISO() ? h.plan.day : 0;
  const day = Number.isInteger(state.planDay) ? state.planDay : fallback;
  const d = MEAL_PLAN[day] || MEAL_PLAN[0];
  const mac = planMacros(d.kcal);
  const totalKcal = d.meals.reduce((a, m) => a + m.kcal, 0);
  const isToday = h.plan && h.plan.date === todayISO() && h.plan.day === day;
  $("#view").innerHTML = `
    <div class="plan-hero">
      <div><span class="kicker">AI MEAL PLAN · 示例</span>
        <h2>7 天减脂食谱，<br/><em>每天 1400—1500 kcal</em>。</h2>
        <p>按常见中式食材搭配，蛋白质优先、主食控量。真实吃到的仍以拍照识别为准，食谱只作为不知道怎么吃时的参考。</p>
      </div>
      <div class="plan-hero-badge"><b>7</b><span>DAYS</span></div>
    </div>
    <div class="plan-days" id="planDays">
      ${MEAL_PLAN.map((x, i) => `<button data-d="${i}" class="${i === day ? "on" : ""}"><b>D${i + 1}</b><span>${x.kcal} kcal</span></button>`).join("")}
    </div>
    <div class="plan-layout">
      <div class="plan-main">
        <div class="pm-head"><h3>第 ${day + 1} 天 · ${d.tag}</h3><span>${totalKcal} KCAL / DAY</span></div>
        ${d.meals.map((m, mi) => `<div class="pm-card">
          <div class="pm-thumb">${m.emoji}</div>
          <div class="pm-body">
            <b>${esc(m.name)} <em>${esc(m.meal)}</em></b>
            <div class="pm-items">${m.items.map((x) => `<span>${esc(x)}</span>`).join("")}</div>
          </div>
          <div class="pm-kcal"><span>KCAL</span>${m.kcal}<button class="btn ghost" data-meal="${mi}">记入今日</button></div>
        </div>`).join("")}
      </div>
      <aside class="plan-side">
        <div class="card">
          <h3>营养预估</h3>
          <div class="sub">按食谱份量估算</div>
          <div class="macro-bar">
            <span style="width:45%;background:#9ecfae"></span>
            <span style="width:28%;background:#83b4d8"></span>
            <span style="width:27%;background:#e9b26b"></span>
          </div>
          <div class="legend"><span>碳水 45%</span><span>蛋白 28%</span><span>脂肪 27%</span></div>
          <div class="macro"><div><b>${mac.carbs}g</b><small>碳水</small></div><div><b>${mac.protein}g</b><small>蛋白质</small></div><div><b>${mac.fat}g</b><small>脂肪</small></div></div>
        </div>
        <div class="card">
          <h3>怎么用</h3>
          <p class="plan-note">1. 先拍照记录真实吃到的，再用食谱补足没拍到的部分。<br/>2. 同类食材可以替换，保持份量接近即可。<br/>3. 设为今日计划后，首页会显示当前是第几天。</p>
          <button class="btn primary block" id="planSet" style="margin-top:10px">${isToday ? "已设为今日计划" : "设为今日计划"}</button>
        </div>
      </aside>
    </div>`;
  $$("#planDays button").forEach((b) => b.onclick = () => {
    state.planDay = Number(b.dataset.d);
    const y = window.scrollY;
    viewMealPlan().then(() => window.scrollTo(0, y));
  });
  $$("#view [data-meal]").forEach((b) => b.onclick = () => addPlanMeal(day, Number(b.dataset.meal)));
  $("#planSet").onclick = () => {
    const hh = loadHealth();
    hh.plan = { date: todayISO(), day };
    saveHealth(hh);
    toast("已设为今日计划");
    viewMealPlan();
  };
}

/* 桌面端轻微跟随鼠标，增加画面呼吸感 */
function bindHeroParallax() {
  const hero = $(".hero-panel"), visual = $(".hero-visual");
  if (!hero || !visual || window.matchMedia("(max-width:767px)").matches) return;
  hero.onmousemove = (e) => {
    const r = hero.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    visual.style.transform = `translate(${(x * 9).toFixed(1)}px, ${(y * 7).toFixed(1)}px)`;
  };
  hero.onmouseleave = () => { visual.style.transform = ""; };
}

function animateCount() {
  const still = document.body.classList.contains("no-anim");
  $$("#view [data-count]").forEach((el) => {
    const targetN = Number(el.dataset.count) || 0;
    if (still) { el.textContent = targetN; return; }
    if (!targetN) { el.textContent = "0"; return; }
    const dur = 720, t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = Math.round(targetN * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

async function initFoodSearch() {
  const chips = $("#foodChips"), box = $("#foodResults");
  try {
    const [hot, cats] = await Promise.all([API.hotFoods(10), API.foodCategories()]);
    foodCache = hot;
    const total = cats.reduce((a, c) => a + c.count, 0);
    if ($("#fsCount")) $("#fsCount").textContent = "已收录 " + total + " 种";
    if ($("#fsCount2")) $("#fsCount2").textContent = total + " FOODS";
    if ($("#statFoods")) $("#statFoods").textContent = total;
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
  if (!list.length) { box.innerHTML = `<div class="empty">没找到，换个词试试（如“米饭”“鸡蛋”）</div>`; return; }
  foodCache = list;
  box.innerHTML = list.map((f) => {
    const unitKcal = Math.round(f.kcal * f.unit_weight / 100);
    return `<div class="food-row">
      <div class="food-emoji">${esc(f.emoji)}</div>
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
  if (!q) { toast("输入食物名再搜"); return; }
  try {
    const list = await API.foods(q, "", 12);
    renderFoodRows(list);
  } catch (e) { toast(e.message); }
}

async function addFoodQuick(f) {
  const grams = f.unit_weight || 100;
  const k = grams / 100;
  const item = {
    name: f.name, portion: grams, unit: f.unit || "克",
    calories: Math.round(f.kcal * k * 10) / 10,
    carbs: Math.round(f.carbs * k * 10) / 10,
    protein: Math.round(f.protein * k * 10) / 10,
    fat: Math.round(f.fat * k * 10) / 10,
  };
  try {
    await API.createRecord([item], guessMeal());
    toast(`已加入今日：${f.name} ${grams}g ≈ ${Math.round(item.calories)} kcal`);
    if (state.view === "home") refreshHome();
  } catch (e) { toast(e.message); }
}

/* ---------------- 报告 ---------------- */
async function viewReport() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  const tab = state.reportTab;
  let html = `<div class="page-intro">每天的结构，比单次的热量更重要。先看今天，再看这一周。</div>
    <div class="seg" style="margin-bottom:6px" id="repSeg">
      <button data-t="daily" class="${tab === "daily" ? "on" : ""}">日报</button>
      <button data-t="weekly" class="${tab === "weekly" ? "on" : ""}">周报</button>
    </div><div id="repBody"></div>`;
  $("#view").innerHTML = html;
  $$("#repSeg button").forEach((b) => b.onclick = () => { state.reportTab = b.dataset.t; viewReport(); });
  if (tab === "daily") await renderDaily(); else await renderWeekly();
}

async function renderDaily() {
  const box = $("#repBody");
  try {
    const d = await API.daily();
    const t = d.total;
    const share = d.macro_share;
    const rows = [];
    MEAL.concat(Object.keys(d.meals).filter((m) => !MEAL.includes(m))).forEach((m) => {
      (d.meals[m] || []).forEach((r) => rows.push({ ...r, meal: m }));
    });
    let insight = "结构比较均衡，继续保持；记得把饮水也记上。";
    if ((share.protein || 0) < 15) insight = "蛋白质占比偏低，下一餐补一掌心鸡胸肉、鸡蛋或一块豆腐。";
    else if ((share.carbs || 0) > 60) insight = "碳水占比偏高，主食减到半碗，多配一份绿叶菜。";
    else if ((share.fat || 0) > 35) insight = "脂肪占比偏高，下一餐试试清蒸或白灼，油量减半。";
    box.innerHTML = `
      <div class="sec-head" style="margin-top:20px">
        <div class="sec-index">01</div>
        <div class="sec-title"><h3>今日结构</h3><span>DAILY NUTRITION</span></div>
        <div class="sec-line"></div>
        <div class="sec-note">${d.date}</div>
      </div>
      <div class="stats-strip report-stats">
        <div class="stat"><b>${round(t.calories)}</b><span>今日摄入 kcal</span></div>
        <div class="stat"><b>${d.target_kcal}</b><span>目标 kcal</span></div>
        <div class="stat"><b>${Math.round(Math.max(0, d.remain_kcal))}</b><span>剩余 kcal</span></div>
        <div class="stat"><b>${d.count}</b><span>记录餐数</span></div>
      </div>
      <div class="grid two" style="margin-top:18px">
        <div class="card">
          <h3>今日营养结构</h3>
          <div class="sub">${d.date} · 共 ${d.count} 餐</div>
          <div style="display:flex;align-items:center;gap:24px;margin-top:12px;flex-wrap:wrap">
            <div class="ring" style="background:conic-gradient(#1c7a54 ${Math.min(100, Math.round(t.calories / d.target_kcal * 100))}%, #e9f1ec 0)">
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
                <div><b>${round(t.carbs, 0)}g</b><small>碳水</small></div>
                <div><b>${round(t.protein, 0)}g</b><small>蛋白质</small></div>
                <div><b>${round(t.fat, 0)}g</b><small>脂肪</small></div>
              </div>
              <div class="muted" style="margin-top:10px">目标 ${d.target_kcal} 千卡 · 还可摄入 ${round(d.remain_kcal)} 千卡</div>
            </div>
          </div>
        </div>
        <div class="card">
          <h3>餐次明细</h3>
          <div class="sub">按时间排列</div>
          <div style="margin-top:8px">
            ${rows.length ? rows.map((r) => `
              <div class="meal-row">
                ${r.image_path ? `<img src="/${esc(r.image_path)}" alt=""/>` : ""}
                <div class="grow"><div class="name">${r.meal} · ${esc((r.items || []).map((i) => i.name).join("、"))}</div>
                <div class="meta">${esc(r.time)}</div></div>
                <div class="kcal">${round(r.calories)}</div>
                ${r.comment ? `<button class="btn sm ghost" data-dcmt="${r.id}">点评</button>` : ""}
              </div>`).join("") : `<div class="empty">今日暂无记录</div>`}
          </div>
        </div>
      </div>
      <div class="card tip-card" style="margin-top:18px">
        <div class="tip-art"><svg viewBox="0 0 200 200" aria-hidden="true"><use href="#ic-mascot"/></svg></div>
        <div class="tip-body"><b>今日观察</b><p>${esc(insight)}</p></div>
      </div>`;
    $$("#repBody [data-dcmt]").forEach((b) => b.onclick = () => {
      const r = rows.find((x) => x.id === Number(b.dataset.dcmt));
      if (r && r.comment) showComment(r.comment);
    });
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

async function renderWeekly() {
  const box = $("#repBody");
  try {
    const w = await API.weekly();
    const max = Math.max(1, ...w.days.map((d) => d.calories));
    const weekCount = w.days.reduce((a, d) => a + (d.count || 0), 0);
    box.innerHTML = `
      <div class="sec-head" style="margin-top:20px">
        <div class="sec-index">01</div>
        <div class="sec-title"><h3>近七日趋势</h3><span>WEEKLY TREND</span></div>
        <div class="sec-line"></div>
        <div class="sec-note">日均 ${w.avg_calories} kcal</div>
      </div>
      <div class="stats-strip report-stats">
        <div class="stat"><b>${w.avg_calories}</b><span>日均 kcal</span></div>
        <div class="stat"><b>${w.recorded_days}</b><span>有记录天数</span></div>
        <div class="stat"><b>${weekCount}</b><span>本周记录餐数</span></div>
        <div class="stat"><b>${(w.max_day || "").slice(5)}</b><span>热量最高日</span></div>
      </div>
      <div class="grid two" style="margin-top:18px">
        <div class="card">
          <h3>近 7 日热量</h3>
          <div class="sub">日均 ${w.avg_calories} 千卡 · 有记录 ${w.recorded_days} 天</div>
          <div class="bars">
            ${w.days.map((d) => `
              <div class="bar">
                <b>${d.calories ? round(d.calories) : ""}</b>
                <i style="height:${Math.max(3, Math.round(d.calories / max * 130))}px;${d.calories ? "" : "background:#e9f1ec"}"></i>
                <small>${d.date.slice(5)}</small>
              </div>`).join("")}
          </div>
        </div>
        <div class="card">
          <h3>AI 周总结</h3>
          <div class="sub">依据近 7 天记录生成</div>
          <div id="wkBody" style="margin-top:10px;font-size:13.2px;color:var(--ink-2);white-space:pre-wrap">点击下方按钮，让 AI 用一周数据写总结。</div>
          <button class="btn primary" id="btnWk" style="margin-top:14px">生成周总结</button>
        </div>
      </div>`;
    $("#btnWk").onclick = async () => {
      loading(true, "AI 正在汇总这一周…", "约 10—20 秒");
      try {
        const s = await API.weeklySummary();
        $("#wkBody").textContent = s.summary;
        loading(false);
      } catch (e) { loading(false); toast(e.message); }
    };
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- 咨询 ---------------- */
async function viewChat() {
  $("#view").innerHTML = `
    <div class="chat-wrap">
      <div class="sessions" id="sessions"></div>
      <div class="chat">
        <div class="chat-head">
          <div><b id="chatTitle">AI 营养师 <span class="chat-badge">辅助功能</span></b><div class="muted" id="chatSub">识别和记录之后，帮你把饮食串起来看；只聊饮食、作息、运动</div></div>
          <button class="btn sm ghost" id="btnNew">＋ 新对话</button>
        </div>
        <div class="msgs" id="msgs"></div>
        <div class="chat-tags" id="tags"></div>
        <div class="chat-input">
          <textarea id="q" placeholder="说说你现在的情况，例如：下午总是犯困、最近胃口不好…"></textarea>
          <button class="btn primary" id="btnSend">发送</button>
        </div>
        <div class="disclaimer">本应用仅提供生活建议，不能替代医生面诊，身体不适持续请及时就医。</div>
      </div>
    </div>`;
  try {
    state.sessions = await API.sessions();
    if (!state.sessions.length) {
      const s = await API.newSession();
      state.sessions = [s];
    }
    if (!state.sid) state.sid = state.sessions[0].id;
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
    state.sessions.unshift(s);
    state.sid = s.id;
    renderSessions();
    await loadSession(s.id);
  };
  $("#btnSend").onclick = sendChat;
  $("#q").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } };
}

function renderSessions() {
  $("#sessions").innerHTML = state.sessions.map((s) => `
    <div class="s ${s.id === state.sid ? "active" : ""}" data-id="${s.id}">
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.title)}</span>
      <span>${esc((s.updated_at || "").slice(5, 10))}</span>
    </div>`).join("") || `<div class="empty">暂无会话</div>`;
  $$("#sessions .s").forEach((el) => el.onclick = async () => {
    state.sid = Number(el.dataset.id);
    renderSessions();
    await loadSession(state.sid);
  });
}

async function loadSession(id) {
  if (!id) return;
  const data = await API.session(id);
  if ($("#chatSub")) $("#chatSub").textContent = "当前会话：" + (data.session.title || "新对话");
  $("#msgs").innerHTML = data.messages.length
    ? data.messages.map((m) => `<div class="msg ${m.role === "user" ? "user" : ""}">
        <div class="who">${m.role === "user" ? "我" : "AI"}</div>
        <div class="bubble">${esc(m.content)}</div></div>`).join("")
    : `<div class="empty">说说你的情况，例如：最近下午总犯困，想吃点东西提神。</div>`;
  $("#msgs").scrollTop = $("#msgs").scrollHeight;
}

async function sendChat() {
  const q = $("#q");
  const text = q.value.trim();
  if (!text) return;
  if (!state.sid) return;
  q.value = "";
  const msgs = $("#msgs");
  if (msgs.querySelector(".empty")) msgs.innerHTML = "";
  msgs.insertAdjacentHTML("beforeend",
    `<div class="msg user"><div class="who">我</div><div class="bubble">${esc(text)}</div></div>`);
  msgs.insertAdjacentHTML("beforeend",
    `<div class="msg" id="typing"><div class="who">AI</div><div class="bubble">正在思考…</div></div>`);
  msgs.scrollTop = msgs.scrollHeight;
  $("#btnSend").disabled = true;
  try {
    const { reply } = await API.sendMsg(state.sid, text);
    $("#typing").remove();
    msgs.insertAdjacentHTML("beforeend",
      `<div class="msg"><div class="who">AI</div><div class="bubble">${esc(reply)}</div></div>`);
    msgs.scrollTop = msgs.scrollHeight;
    state.sessions = await API.sessions();
    renderSessions();
    await loadSession(state.sid);
  } catch (e) {
    $("#typing").remove();
    toast(e.message);
  } finally { $("#btnSend").disabled = false; }
}

/* ---------------- 历史 ---------------- */
async function viewHistory() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  try {
    const rows = await API.records();
    if (!rows.length) { $("#view").innerHTML = `<div class="empty">还没有记录，去首页拍一张吧</div>`; return; }
    const groups = {};
    rows.forEach((r) => { const d = (r.record_time || "").slice(0, 10); (groups[d] = groups[d] || []).push(r); });
    const totalKcal = rows.reduce((a, r) => a + Number(r.total.calories || 0), 0);
    const dayCount = Object.keys(groups).length;
    const intro = `
      <div class="page-intro">按天回看每一餐。分量记错了可以直接改，营养会自动重算。</div>
      <div class="stats-strip">
        <div class="stat"><b>${rows.length}</b><span>累计记录</span></div>
        <div class="stat"><b>${Math.round(totalKcal)}</b><span>累计热量 kcal</span></div>
        <div class="stat"><b>${dayCount}</b><span>记录天数</span></div>
        <div class="stat"><b>${Math.round(totalKcal / Math.max(1, dayCount))}</b><span>日均 kcal</span></div>
      </div>`;
    $("#view").innerHTML = intro + Object.keys(groups).sort().reverse().map((d) => {
      const arr = groups[d];
      const kcal = arr.reduce((a, r) => a + Number(r.total.calories || 0), 0);
      return `<div class="day-head"><b>${d}</b><i></i><span>${round(kcal)} kcal</span></div>
        <div class="card">${arr.map((r) => `
          <div class="meal-row">
            ${r.image_path ? `<img src="/${esc(r.image_path)}" alt=""/>` : ""}
            <div class="grow">
              <div class="name">${esc((r.items || []).map((i) => i.name).join("、"))}</div>
              <div class="meta">${r.meal_type || "加餐"} · ${esc((r.record_time || "").slice(11, 16))} · 蛋白 ${round(r.total.protein, 1)}g</div>
            </div>
            <div class="kcal">${round(r.total.calories)}</div>
            ${r.comment ? `<button class="btn sm ghost" data-cmt="${r.id}">点评</button>` : ""}
            <button class="btn sm ghost" data-edit="${r.id}">编辑</button>
            <button class="btn sm ghost" data-del="${r.id}">删除</button>
          </div>`).join("")}</div>`;
    }).join("");
    $$("#view [data-cmt]").forEach((b) => b.onclick = () => {
      const rec = rows.find((x) => x.id === Number(b.dataset.cmt));
      if (rec && rec.comment) showComment(rec.comment);
    });
    $$("#view [data-edit]").forEach((b) => b.onclick = () => {
      const rec = rows.find((x) => x.id === Number(b.dataset.edit));
      if (rec) editRecord(rec);
    });
    $$("#view [data-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("删除这条记录？")) return;
      try { await API.deleteRecord(Number(b.dataset.del)); toast("已删除"); viewHistory(); } catch (e) { toast(e.message); }
    });
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- 编辑历史记录 ---------------- */
function editRecord(rec) {
  const items = (rec.items || []).map((it) => ({ ...it, _base: Number(it.portion) || 1 }));
  const sheet = $("#sheet");
  $("#sheetBody").innerHTML = `
    <h3 style="margin:0 0 4px">修改这一餐</h3>
    <div class="muted" style="margin-bottom:12px">${esc((rec.record_time || "").slice(0, 16))} · 改动分量后营养自动重算</div>
    <div id="editRows">${items.map((it, i) => `
      <div class="edit-row" style="display:flex;gap:10px;align-items:center;padding:9px 0;border-bottom:1px dashed var(--line)">
        <span style="flex:1;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.name)}</span>
        <input type="number" min="1" step="10" value="${round(it.portion)}" data-i="${i}"
          style="width:86px;border:1.5px solid var(--line);border-radius:10px;padding:7px 9px;text-align:right;background:#fffdf8" />
        <span style="width:20px;color:var(--muted);font-size:12px">g</span>
        <span class="ek" style="width:78px;text-align:right;font-weight:700;color:var(--green-deep)">${round(it.calories)}</span>
      </div>`).join("")}</div>
    <div class="row" style="margin-top:16px;gap:10px">
      <button class="btn primary" id="btnEditSave">保存修改</button>
      <button class="btn ghost" id="btnEditCancel">取消</button>
    </div>`;
  sheet.classList.remove("hidden");

  const recalc = () => {
    return items.map((it, i) => {
      const inp = $(`#editRows input[data-i="${i}"]`);
      const p = Math.max(1, Number(inp.value) || 1);
      const k = p / it._base;
      it.portion = p;
      it._base = p;
      it.calories = round(it.calories * k, 1);
      it.carbs = round(it.carbs * k, 1);
      it.protein = round(it.protein * k, 1);
      it.fat = round(it.fat * k, 1);
      inp.closest(".edit-row").querySelector(".ek").textContent = round(it.calories);
      const { _base, ...rest } = it;
      return rest;
    });
  };
  $$("#editRows input").forEach((inp) => inp.oninput = recalc);
  $("#btnEditCancel").onclick = () => sheet.classList.add("hidden");
  $("#btnEditSave").onclick = async () => {
    const clean = recalc();
    try {
      await API.updateRecord(rec.id, { items: clean });
      sheet.classList.add("hidden");
      toast("已保存");
      viewHistory();
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- 收藏 ---------------- */
async function viewCollect() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  try {
    const rows = await API.collects();
    $("#view").innerHTML = rows.length ? `<div class="grid three">${rows.map((c) => `
      <div class="card">
        <span class="pill ${c.type === "饮食方案" ? "" : "amber"}">${esc(c.type)}</span>
        <h3 style="margin:10px 0 6px">${esc(c.title)}</h3>
        <div class="muted" style="white-space:pre-wrap;max-height:120px;overflow:hidden">${esc(c.content)}</div>
        <div class="row" style="margin-top:12px;justify-content:space-between;align-items:center">
          <span class="muted">${esc(c.created_at)}</span>
          <button class="btn sm ghost" data-cid="${c.id}">删除</button>
        </div>
      </div>`).join("")}</div>`
      : `<div class="empty">还没有收藏。咨询回答或单餐点评里可以收藏建议。</div>`;
    $$("#view [data-cid]").forEach((b) => b.onclick = async () => {
      try { await API.delCollect(Number(b.dataset.cid)); viewCollect(); toast("已取消收藏"); } catch (e) { toast(e.message); }
    });
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- 设置 ---------------- */
async function viewSettings() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  const u = await API.profile();
  const goals = ["减脂", "增肌", "维持"];
  $("#view").innerHTML = `
    <div class="profile-hero">
      <div class="ph-avatar">${esc((u.nickname || "U").slice(0, 1))}</div>
      <div class="ph-meta"><b>${esc(u.nickname)}</b><span>${esc(u.goal || "维持")} · ${u.height ? round(u.height, 0) + " cm" : "—"} · ${u.weight ? round(u.weight, 1) + " kg" : "—"}</span></div>
      <div class="ph-tag">MEMBER · ${esc(u.account || "")}</div>
    </div>
    <div class="grid two">
      <div class="card">
        <h3>身体档案</h3>
        <div class="sub">用于个性化参考目标，不会上传到第三方</div>
        <form id="prof" style="margin-top:14px">
          <div class="form-grid">
            <label class="field"><span>昵称</span><input id="pNick" value="${esc(u.nickname)}" /></label>
            <label class="field"><span>手机号</span><input id="pPhone" value="${esc(u.phone || "")}" /></label>
            <label class="field"><span>身高（cm）</span><input id="pHeight" type="number" step="0.5" value="${u.height || ""}" /></label>
            <label class="field"><span>体重（kg）</span><input id="pWeight" type="number" step="0.1" value="${u.weight || ""}" /></label>
            <label class="field"><span>年龄</span><input id="pAge" type="number" value="${u.age || ""}" /></label>
            <label class="field"><span>健康目标</span>
              <select id="pGoal">${goals.map((g) => `<option ${u.goal === g ? "selected" : ""}>${g}</option>`).join("")}</select>
            </label>
          </div>
          <button class="btn primary" style="margin-top:16px" type="submit">保存档案</button>
        </form>
      </div>
      <div class="card">
        <h3>关于与支持</h3>
        <div class="list" style="margin-top:6px">
          <a id="lnkAdmin"><span>管理后台</span><span class="muted">${u.role === "admin" ? "可进入" : "管理员账号可见"} →</span></a>
          <a id="lnkLog"><span>更新记录</span><span class="muted">仓库与后台同步 →</span></a>
          <a id="lnkFeed"><span>意见反馈</span><span class="muted">告诉我们问题 →</span></a>
          <a id="lnkDisc"><span>免责声明</span><span class="muted">查看 →</span></a>
          <a id="lnkOut"><span style="color:#b33">退出登录</span><span></span></a>
        </div>
        <div class="muted" style="margin-top:14px;line-height:1.7">
          版本 0.5.0（食物图鉴视觉系统 · 编辑式排版）<br/>
          识别与建议均由 AI 生成，标注“AI 估算，仅供参考”；<br/>
          不提供诊断、药品与剂量建议。
        </div>
      </div>
    </div>`;
  $("#prof").onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      nickname: $("#pNick").value.trim(), phone: $("#pPhone").value.trim() || null,
      height: $("#pHeight").value ? Number($("#pHeight").value) : null,
      weight: $("#pWeight").value ? Number($("#pWeight").value) : null,
      age: $("#pAge").value ? Number($("#pAge").value) : null,
      goal: $("#pGoal").value,
    };
    try {
      const nu = await API.saveProfile(body);
      API.setAuth(API.token, nu);
      $("#uname").textContent = nu.nickname;
      toast("档案已保存");
    } catch (err) { toast(err.message); }
  };
  $("#lnkAdmin").onclick = () => {
    if (u.role !== "admin") return toast("请用管理员账号登录后进入");
    window.open("/admin/", "_blank");
  };
  $("#lnkLog").onclick = async () => {
    try {
      const rows = await API.changelogs();
      const sheet = $("#sheet");
      $("#sheetBody").innerHTML = `<h3 style="margin:0 0 14px">更新记录</h3>
        <div class="timeline">${rows.map((r) => `
          <div class="tl-item">
            <div class="tl-head"><b>${esc(r.version)}</b><span class="pill">${esc(r.type)}</span><span class="muted">${esc(r.created_at)}</span></div>
            <div class="tl-body">${esc(r.title)}\n${esc(r.content)}</div>
          </div>`).join("")}</div>`;
      sheet.classList.remove("hidden");
    } catch (e) { toast(e.message); }
  };
  $("#lnkFeed").onclick = () => {
    const sheet = $("#sheet");
    $("#sheetBody").innerHTML = `<h3 style="margin:0 0 10px">意见反馈</h3>
      <textarea id="fb" style="width:100%;height:110px;border:1px solid var(--line);border-radius:12px;padding:10px"></textarea>
      <button class="btn primary block" id="fbSend" style="margin-top:12px">提交</button>`;
    sheet.classList.remove("hidden");
    $("#fbSend").onclick = async () => {
      const v = $("#fb").value.trim();
      if (v.length < 2) return toast("多写几个字吧");
      try { await API.feedback(v); sheet.classList.add("hidden"); toast("已提交，谢谢"); } catch (e) { toast(e.message); }
    };
  };
  $("#lnkDisc").onclick = () => {
    const sheet = $("#sheet");
    $("#sheetBody").innerHTML = `<h3 style="margin:0 0 10px">免责声明</h3>
      <div style="font-size:13.2px;color:var(--ink-2);line-height:1.8">
      1. 本应用提供的食物识别、营养估算与健康建议均由 AI 生成，可能存在误差，仅供参考。<br/>
      2. 不提供疾病诊断、药品名称、用药剂量与处方建议，不替代医生面诊。<br/>
      3. 如出现持续或加重的身体不适，请及时前往正规医疗机构就诊。<br/>
      4. 本内容仅为生活参考，不能替代医生面诊，身体不适持续请及时就医。
      </div>`;
    sheet.classList.remove("hidden");
  };
  $("#lnkOut").onclick = () => { API.setAuth("", null); location.reload(); };
}

/* ---------------- 卡通化展示 ---------------- */

function setupCartoon(url) {
  const img = $("#recImg"), canvas = $("#recCanvas"), media = $("#recMedia");
  if (!img || !canvas || !media) return;
  const draw = () => {
    try {
      const c = cartoonize(img);
      canvas.width = c.width; canvas.height = c.height;
      canvas.getContext("2d").drawImage(c, 0, 0);
    } catch (e) {
      media.classList.remove("cartoon");
    }
  };
  if (img.complete && img.naturalWidth) draw(); else img.onload = draw;
  $$("#mediaSeg button").forEach((b) => b.onclick = () => {
    $$("#mediaSeg button").forEach((x) => x.classList.toggle("on", x === b));
    media.classList.toggle("cartoon", b.dataset.t === "cartoon");
  });
}

/* ---------------- 启动 ---------------- */
document.addEventListener("DOMContentLoaded", () => {
  if (new URLSearchParams(location.search).get("still") === "1") document.body.classList.add("no-anim");
  bindAuth();
  $("#sheet").onclick = (e) => { if (e.target.id === "sheet") e.target.classList.add("hidden"); };
  if (API.token && API.user) {
    enterApp();
    API.profile().then((u) => {
      API.setAuth(API.token, u);
      $("#uname").textContent = u.nickname || "";
      $("#avatar").textContent = (u.nickname || "U").slice(0, 1);
    }).catch(() => { });
  } else {
    $("#auth").classList.remove("hidden");
  }
});
