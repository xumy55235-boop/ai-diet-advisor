/* 页面逻辑：登录、首页、识别、报告、咨询、历史、收藏、设置 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const round = (n, d = 0) => Number(n || 0).toFixed(d);

const state = { view: "home", daily: null, weekly: null, sessions: [], sid: null, lastRecord: null, reportTab: "daily", authMode: "login" };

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
  go(["home", "report", "chat", "history", "collect", "settings"].includes(start) ? start : "home");
  API.health().then((h) => {
    $("#sideStatus").textContent = h.vision_ready && h.text_ready ? "AI 已就绪" : "AI 未配置";
  }).catch(() => { });
}

function bindNav() {
  $$("[data-view]").forEach((a) => a.onclick = (e) => { e.preventDefault(); go(a.dataset.view); });
  $("#btnUploadTop").onclick = pickImage;
  $("#avatar").onclick = () => go("settings");
}

function go(view) {
  state.view = view;
  $$(".side-nav a,[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
  const titles = {
    home: ["首页", "OVERVIEW"], report: ["饮食报告", "REPORT"], chat: ["健康咨询", "CONSULT"],
    history: ["历史记录", "HISTORY"], collect: ["我的收藏", "SAVED"],
    settings: ["我的设置", "SETTINGS"], me: ["我的设置", "SETTINGS"],
  };
  const t = titles[view] || titles.home;
  $("#pageTitle").textContent = t[0];
  $("#pageKicker").textContent = t[1];
  $("#pageSub").textContent = "";
  const map = { home: viewHome, report: viewReport, chat: viewChat, history: viewHistory, collect: viewCollect, settings: viewSettings, me: viewSettings };
  (map[view] || viewHome)();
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
    viewHome();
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
          <div><b id="chatTitle">新的咨询</b><div class="muted">只聊饮食、作息、运动，不做诊断</div></div>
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
  $("#chatTitle").textContent = data.session.title;
  $("#msgs").innerHTML = data.messages.length
    ? data.messages.map((m) => `<div class="msg ${m.role === "user" ? "user" : ""}">
        <div class="who">${m.role === "user" ? "我" : "AI"}</div>
        <div class="bubble">${esc(m.content)}</div></div>`).join("")
    : `<div class="empty">说说你的情况，例如：最近下午总犯困，想吃点东西提神。</div>`;
  const lastUser = Array.from(document.querySelectorAll("#msgs .msg.user")).pop();
  $("#msgs").scrollTop = lastUser ? Math.max(0, lastUser.offsetTop - 24) : 0;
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
