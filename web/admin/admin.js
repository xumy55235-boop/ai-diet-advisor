/* 管理后台逻辑：登录、概览、食物库、更新记录、用户、反馈 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const round = (n, d = 0) => Number(n || 0).toFixed(d);

const A = {
  token: localStorage.getItem("ha_admin_token") || "",
  user: JSON.parse(localStorage.getItem("ha_admin_user") || "null"),
  view: "overview",
};

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.remove("show"), 2200);
}

async function api(path, { method = "GET", body } = {}) {
  const headers = {};
  if (A.token) headers.Authorization = "Bearer " + A.token;
  let payload;
  if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(path, { method, headers, body: payload });
  let js;
  try { js = await res.json(); } catch (e) { throw new Error("服务器返回异常"); }
  if (js.code !== 0) {
    if (js.code === 1002 || js.code === 1003) { A.token = ""; localStorage.removeItem("ha_admin_token"); showLogin(); }
    throw new Error(js.message || "请求失败");
  }
  return js.data;
}

function showLogin() {
  $("#shell").classList.add("hidden");
  $("#login").classList.remove("hidden");
}
function showShell() {
  $("#login").classList.add("hidden");
  $("#shell").classList.remove("hidden");
  $("#who").textContent = (A.user?.nickname || A.user?.account || "") + " · 管理员";
  bindNav();
  go(A.view);
}

function bindNav() {
  $$(".side nav a[data-v]").forEach((a) => a.onclick = () => go(a.dataset.v));
  $("#logout").onclick = () => {
    localStorage.removeItem("ha_admin_token");
    localStorage.removeItem("ha_admin_user");
    A.token = "";
    showLogin();
  };
}

function go(view) {
  A.view = view;
  $$(".side nav a[data-v]").forEach((a) => a.classList.toggle("active", a.dataset.v === view));
  const titles = { overview: "概览", foods: "食物热量库", logs: "更新记录", users: "用户", feedbacks: "反馈" };
  $("#title").textContent = titles[view] || "概览";
  const map = { overview: vOverview, foods: vFoods, logs: vLogs, users: vUsers, feedbacks: vFeedbacks };
  (map[view] || vOverview)();
}

/* ---------------- 概览 ---------------- */
async function vOverview() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  try {
    const s = await api("/api/admin/stats");
    $("#view").innerHTML = `
      <div class="cards">
        <div class="stat"><b>${s.users}</b><small>注册用户</small></div>
        <div class="stat"><b>${s.records}</b><small>饮食记录总数</small></div>
        <div class="stat"><b>${s.records_today}</b><small>今日新增记录</small></div>
        <div class="stat"><b>${s.foods}</b><small>食物热量库</small></div>
      </div>
      <div class="cards" style="margin-top:16px">
        <div class="stat"><b>${s.changelogs}</b><small>更新记录条数</small></div>
        <div class="stat"><b>${s.feedbacks_open}</b><small>待处理反馈</small></div>
        <div class="stat"><b>${s.feedbacks}</b><small>反馈总数</small></div>
        <div class="stat"><b>v0.4.0</b><small>当前版本</small></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>更新约定</h3></div>
        <p class="muted" style="line-height:1.9;margin:0">
          每次功能 / 界面更新需双写：<b>① GitHub 仓库 CHANGELOG.md</b>；<b>② 本后台「更新记录」</b>。<br/>
          发布前建议先在「食物热量库」核对新增数值，再在「更新记录」写清版本、类型与改动点。
        </p>
      </div>`;
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- 食物库 ---------------- */
let foodQuery = "";
async function vFoods() {
  $("#view").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h3>食物热量库</h3>
        <div class="toolbar">
          <input id="q" placeholder="搜名称 / 别名" value="${esc(foodQuery)}" />
          <button class="btn primary" id="btnAdd">＋ 新增食物</button>
        </div>
      </div>
      <div id="foodBody"><div class="empty">加载中…</div></div>
    </div>`;
  $("#btnAdd").onclick = () => foodForm(null);
  $("#q").oninput = () => { foodQuery = $("#q").value.trim(); loadFoods(); };
  await loadFoods();
}

async function loadFoods() {
  const box = $("#foodBody");
  try {
    const rows = await api("/api/admin/foods?q=" + encodeURIComponent(foodQuery) + "&limit=300");
    if (!rows.length) { box.innerHTML = `<div class="empty">没有匹配的食物</div>`; return; }
    box.innerHTML = `<table>
      <thead><tr><th>ID</th><th>名称</th><th>分类</th><th>默认份量</th><th>热量</th><th>碳水/蛋白/脂肪</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${rows.map((f) => `<tr>
        <td>${f.id}</td>
        <td><b>${esc(f.emoji)} ${esc(f.name)}</b><div class="muted">${esc(f.alias || "")}</div></td>
        <td><span class="tag">${esc(f.category)}</span>${f.is_hot ? '<span class="tag amber">热门</span>' : ""}</td>
        <td class="num">${round(f.unit_weight)}g / ${esc(f.unit)}</td>
        <td class="num"><b>${round(f.kcal)}</b> kcal</td>
        <td class="num">${round(f.carbs, 1)} / ${round(f.protein, 1)} / ${round(f.fat, 1)}</td>
        <td>${f.enabled ? '<span class="tag">启用</span>' : '<span class="tag gray">停用</span>'}</td>
        <td><div class="actions">
          <button class="btn sm ghost" data-edit="${f.id}">编辑</button>
          <button class="btn sm danger" data-del="${f.id}">停用</button>
        </div></td>
      </tr>`).join("")}</tbody></table>
      <div class="muted" style="margin-top:10px">共 ${rows.length} 条 · 热量单位为 kcal/100g</div>`;
    $$("[data-edit]").forEach((b) => b.onclick = () => {
      const f = rows.find((x) => x.id === Number(b.dataset.edit));
      if (f) foodForm(f);
    });
    $$("[data-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("停用这个食物？前台将不再展示。")) return;
      try { await api("/api/admin/foods/" + b.dataset.del, { method: "DELETE" }); toast("已停用"); loadFoods(); } catch (e) { toast(e.message); }
    });
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function foodForm(f) {
  const isNew = !f;
  f = f || { category: "主食", emoji: "🍽️", unit: "100克", unit_weight: 100, enabled: true };
  const cats = ["主食", "蛋白质", "蔬菜", "水果", "家常菜", "饮品", "零食"];
  $("#modalCard").innerHTML = `<h3>${isNew ? "新增食物" : "编辑食物 · " + esc(f.name)}</h3>
    <form class="form" id="ff">
      <label>名称<input name="name" value="${esc(f.name || "")}" required /></label>
      <label>别名（逗号分隔）<input name="alias" value="${esc(f.alias || "")}" /></label>
      <label>分类<select name="category">${cats.map((c) => `<option ${f.category === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>图标 emoji<input name="emoji" value="${esc(f.emoji || "🍽️")}" /></label>
      <label>默认单位<input name="unit" value="${esc(f.unit || "100克")}" /></label>
      <label>默认份量(g)<input name="unit_weight" type="number" step="1" value="${f.unit_weight || 100}" /></label>
      <label>热量 kcal/100g<input name="kcal" type="number" step="0.1" value="${f.kcal || 0}" required /></label>
      <label>碳水 g/100g<input name="carbs" type="number" step="0.1" value="${f.carbs || 0}" /></label>
      <label>蛋白质 g/100g<input name="protein" type="number" step="0.1" value="${f.protein || 0}" /></label>
      <label>脂肪 g/100g<input name="fat" type="number" step="0.1" value="${f.fat || 0}" /></label>
      <label>膳食纤维 g<input name="fiber" type="number" step="0.1" value="${f.fiber ?? ""}" /></label>
      <label>钠 mg<input name="sodium" type="number" step="0.1" value="${f.sodium ?? ""}" /></label>
      <label>GI<input name="gi" type="number" value="${f.gi ?? ""}" /></label>
      <label>备注<input name="note" value="${esc(f.note || "")}" /></label>
      <label class="full" style="flex-direction:row;gap:18px;align-items:center">
        <span><input type="checkbox" name="is_hot" ${f.is_hot ? "checked" : ""} /> 首页热门</span>
        <span><input type="checkbox" name="enabled" ${f.enabled === false ? "" : "checked"} /> 启用</span>
      </label>
      <div class="modal-actions" style="grid-column:1/-1">
        <button type="button" class="btn ghost" id="mCancel">取消</button>
        <button type="submit" class="btn primary">保存</button>
      </div>
    </form>`;
  $("#modal").classList.remove("hidden");
  $("#mCancel").onclick = closeModal;
  $("#ff").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const num = (k) => fd.get(k) === "" ? null : Number(fd.get(k));
    const body = {
      name: fd.get("name").trim(), alias: fd.get("alias").trim(), category: fd.get("category"),
      emoji: fd.get("emoji").trim(), unit: fd.get("unit").trim(), unit_weight: num("unit_weight") || 100,
      kcal: num("kcal") || 0, carbs: num("carbs") || 0, protein: num("protein") || 0, fat: num("fat") || 0,
      fiber: num("fiber"), sodium: num("sodium"), gi: num("gi"),
      is_hot: fd.get("is_hot") === "on", enabled: fd.get("enabled") === "on", note: fd.get("note").trim(),
    };
    try {
      if (isNew) await api("/api/admin/foods", { method: "POST", body });
      else await api("/api/admin/foods/" + f.id, { method: "PUT", body });
      toast("已保存");
      closeModal();
      loadFoods();
    } catch (err) { toast(err.message); }
  };
}

/* ---------------- 更新记录 ---------------- */
async function vLogs() {
  $("#view").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h3>更新记录（与 GitHub CHANGELOG 同步）</h3>
        <div class="toolbar"><button class="btn primary" id="btnAdd">＋ 新增记录</button></div>
      </div>
      <div id="logBody"><div class="empty">加载中…</div></div>
    </div>`;
  $("#btnAdd").onclick = () => logForm(null);
  try {
    const rows = await api("/api/admin/changelogs");
    $("#logBody").innerHTML = rows.length ? `<table>
      <thead><tr><th>版本</th><th>标题</th><th>类型</th><th>状态</th><th>时间</th><th>操作</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${esc(r.version)}</b></td>
        <td>${esc(r.title)}<div class="muted" style="max-width:420px;white-space:pre-wrap">${esc((r.content || "").slice(0, 120))}${(r.content || "").length > 120 ? "…" : ""}</div></td>
        <td><span class="tag">${esc(r.type)}</span></td>
        <td>${r.is_publish ? '<span class="tag">已发布</span>' : '<span class="tag gray">草稿</span>'}</td>
        <td class="num">${esc(r.created_at)}</td>
        <td><div class="actions">
          <button class="btn sm ghost" data-edit="${r.id}">编辑</button>
          <button class="btn sm danger" data-del="${r.id}">删除</button>
        </div></td>
      </tr>`).join("")}</tbody></table>` : `<div class="empty">还没有记录</div>`;
    $$("#logBody [data-edit]").forEach((b) => b.onclick = () => {
      const r = rows.find((x) => x.id === Number(b.dataset.edit));
      if (r) logForm(r);
    });
    $$("#logBody [data-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("删除这条更新记录？")) return;
      try { await api("/api/admin/changelogs/" + b.dataset.del, { method: "DELETE" }); toast("已删除"); vLogs(); } catch (e) { toast(e.message); }
    });
  } catch (e) { $("#logBody").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function logForm(r) {
  const isNew = !r;
  r = r || { type: "feature", is_publish: true };
  const types = [["feature", "新功能"], ["ui", "界面"], ["fix", "修复"], ["docs", "文档"], ["chore", "维护"]];
  $("#modalCard").innerHTML = `<h3>${isNew ? "新增更新记录" : "编辑更新记录"}</h3>
    <form class="form" id="lf">
      <label>版本号<input name="version" value="${esc(r.version || "v0.4.0")}" required /></label>
      <label>类型<select name="type">${types.map(([v, n]) => `<option value="${v}" ${r.type === v ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="full">标题<input name="title" value="${esc(r.title || "")}" required /></label>
      <label class="full">内容<textarea name="content">${esc(r.content || "")}</textarea></label>
      <label class="full" style="flex-direction:row;align-items:center;gap:10px">
        <input type="checkbox" name="is_publish" ${r.is_publish === false ? "" : "checked"} /> 前台可见（发布）
      </label>
      <div class="modal-actions" style="grid-column:1/-1">
        <button type="button" class="btn ghost" id="mCancel">取消</button>
        <button type="submit" class="btn primary">保存</button>
      </div>
    </form>`;
  $("#modal").classList.remove("hidden");
  $("#mCancel").onclick = closeModal;
  $("#lf").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      version: fd.get("version").trim(), title: fd.get("title").trim(), type: fd.get("type"),
      content: fd.get("content"), is_publish: fd.get("is_publish") === "on",
    };
    try {
      if (isNew) await api("/api/admin/changelogs", { method: "POST", body });
      else await api("/api/admin/changelogs/" + r.id, { method: "PUT", body });
      toast("已保存");
      closeModal();
      vLogs();
    } catch (err) { toast(err.message); }
  };
}

/* ---------------- 用户 ---------------- */
async function vUsers() {
  $("#view").innerHTML = `<div class="panel"><div class="panel-head"><h3>用户列表</h3>
    <div class="toolbar"><input id="uq" placeholder="搜账号 / 昵称" /></div></div>
    <div id="userBody"><div class="empty">加载中…</div></div></div>`;
  const load = async () => {
    try {
      const rows = await api("/api/admin/users?q=" + encodeURIComponent($("#uq").value.trim()));
      $("#userBody").innerHTML = rows.length ? `<table>
        <thead><tr><th>ID</th><th>账号</th><th>昵称</th><th>身高/体重</th><th>目标</th><th>角色</th><th>注册时间</th></tr></thead>
        <tbody>${rows.map((u) => `<tr>
          <td>${u.id}</td><td>${esc(u.account)}</td><td>${esc(u.nickname)}</td>
          <td class="num">${u.height ? round(u.height, 1) + " cm" : "—"} / ${u.weight ? round(u.weight, 1) + " kg" : "—"}</td>
          <td>${esc(u.goal || "—")}</td>
          <td>${u.role === "admin" ? '<span class="tag amber">管理员</span>' : '<span class="tag">普通用户</span>'}</td>
          <td class="num">${esc(u.created_at)}</td>
        </tr>`).join("")}</tbody></table>` : `<div class="empty">没有匹配用户</div>`;
    } catch (e) { $("#userBody").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  $("#uq").oninput = load;
  await load();
}

/* ---------------- 反馈 ---------------- */
async function vFeedbacks() {
  $("#view").innerHTML = `<div class="panel"><div class="panel-head"><h3>用户反馈</h3>
    <div class="toolbar">
      <select id="fs"><option value="-1">全部</option><option value="0">待处理</option><option value="1">已处理</option></select>
    </div></div><div id="fbBody"><div class="empty">加载中…</div></div></div>`;
  const load = async () => {
    try {
      const rows = await api("/api/admin/feedbacks?status=" + $("#fs").value);
      $("#fbBody").innerHTML = rows.length ? `<table>
        <thead><tr><th>ID</th><th>用户</th><th>内容</th><th>状态</th><th>时间</th><th>操作</th></tr></thead>
        <tbody>${rows.map((f) => `<tr>
          <td>${f.id}</td><td>${esc(f.user)}</td>
          <td style="max-width:460px;white-space:pre-wrap">${esc(f.content)}</td>
          <td>${f.status ? '<span class="tag">已处理</span>' : '<span class="tag amber">待处理</span>'}</td>
          <td class="num">${esc(f.created_at)}</td>
          <td><button class="btn sm ghost" data-fid="${f.id}" data-st="${f.status ? 0 : 1}">${f.status ? "标记待处理" : "标记已处理"}</button></td>
        </tr>`).join("")}</tbody></table>` : `<div class="empty">暂无反馈</div>`;
      $$("#fbBody [data-fid]").forEach((b) => b.onclick = async () => {
        try {
          await api("/api/admin/feedbacks/" + b.dataset.fid, { method: "PUT", body: { status: Number(b.dataset.st) } });
          toast("已更新");
          load();
        } catch (e) { toast(e.message); }
      });
    } catch (e) { $("#fbBody").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  $("#fs").onchange = load;
  await load();
}

/* ---------------- 启动 ---------------- */
function closeModal() { $("#modal").classList.add("hidden"); }

$("#modal").onclick = (e) => { if (e.target.id === "modal") closeModal(); };

$("#loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("#loginErr").textContent = "";
  try {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account: $("#acc").value.trim(), password: $("#pwd").value }),
    }).then((r) => r.json());
    if (res.code !== 0) throw new Error(res.message || "登录失败");
    if (res.data.user.role !== "admin") throw new Error("该账号不是管理员");
    A.token = res.data.token;
    A.user = res.data.user;
    localStorage.setItem("ha_admin_token", A.token);
    localStorage.setItem("ha_admin_user", JSON.stringify(A.user));
    showShell();
  } catch (err) { $("#loginErr").textContent = err.message; }
};

document.addEventListener("DOMContentLoaded", () => {
  if (A.token && A.user?.role === "admin") {
    showShell();
    api("/api/admin/stats").catch(() => { });
  } else {
    showLogin();
  }
});
