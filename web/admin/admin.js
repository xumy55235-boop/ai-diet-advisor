/* 管理后台逻辑（v0.7.0）：完整六大模块 + 更新记录双写管理
   1. 数据看板  2. AI 引擎与提示词模板  3. 内容审核（识别记录+咨询对话）
   4. 用户管理（启用/禁用/重置密码）  5. 食物热量库  6. 标签字典  7. 反馈与更新记录 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const round = (n, d = 0) => Number(n || 0).toFixed(d);

const A = {
  token: localStorage.getItem("ha_admin_token") || "",
  user: JSON.parse(localStorage.getItem("ha_admin_user") || "null"),
  view: "overview",
  auditTab: "records",
};

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.remove("show"), 2400);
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
    if (js.code === 1002 || js.code === 1003) {
      A.token = "";
      localStorage.removeItem("ha_admin_token");
      showLogin();
    }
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
  $("#who").textContent = (A.user?.nickname || A.user?.account || "") + " · 平台管理员";
  bindNav();
  go(A.view);
}

function bindNav() {
  $$(".side nav a[data-v]").forEach((a) => a.onclick = () => go(a.dataset.v));
  const goUserApp = (e) => {
    if (location.protocol === "file:" || window.AndroidDietDB) {
      e.preventDefault();
      location.href = "../index.html";
    }
  };
  if ($("#backToApp")) $("#backToApp").onclick = goUserApp;
  if ($("#backToAppLogin")) $("#backToAppLogin").onclick = goUserApp;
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
  const titles = {
    overview: ["数据看板", "ANALYTICS DASHBOARD"],
    ai: ["AI 引擎与提示词模板", "MULTI-MODEL & PROMPTS"],
    audit: ["内容审核", "CONTENT MODERATION"],
    users: ["用户管理", "USER ACCOUNTS"],
    foods: ["食物热量库", "FOOD CATALOG"],
    tags: ["标签字典管理", "TAG DICTIONARY"],
    feedbacks: ["用户反馈处理", "USER FEEDBACK"],
    logs: ["版本更新记录", "APP CHANGELOG"],
  };
  const t = titles[view] || titles.overview;
  $("#title").textContent = t[0];
  $("#subKicker").textContent = t[1];
  const map = {
    overview: vOverview,
    ai: vAiEngineAndTemplates,
    audit: vAudit,
    users: vUsers,
    foods: vFoods,
    tags: vTags,
    feedbacks: vFeedbacks,
    logs: vLogs,
  };
  (map[view] || vOverview)();
}

/* ---------------- 1. 数据看板 ---------------- */
async function vOverview() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  try {
    const s = await api("/api/admin/stats");
    const trend = s.trend || [];
    const maxBar = Math.max(1, ...trend.flatMap((x) => [x.records || 0, x.chats || 0]));
    const md = s.meal_dist || {};
    const mdTotal = Math.max(1, Object.values(md).reduce((a, b) => a + b, 0));
    const aiSt = s.ai_status || {};

    $("#view").innerHTML = `
      <div class="cards">
        <div class="stat"><b>${s.users}</b><small>注册用户总数</small></div>
        <div class="stat"><b>${s.records}</b><small>饮食识别/记录数（今日 +${s.records_today}）</small></div>
        <div class="stat"><b>${s.chats}</b><small>营养咨询会话（${s.chat_msgs} 条消息）</small></div>
        <div class="stat"><b>${s.plans}</b><small>AI 定制 7 天食谱数</small></div>
      </div>
      <div class="cards" style="margin-top:14px">
        <div class="stat"><b>${s.foods}</b><small>启用食物热量库</small></div>
        <div class="stat"><b>${s.tags}</b><small>启用字典标签</small></div>
        <div class="stat"><b>${s.templates}</b><small>AI 提示词模板</small></div>
        <div class="stat"><b>${s.feedbacks_open} / ${s.feedbacks}</b><small>待处理 / 总反馈</small></div>
      </div>

      <div class="grid-two">
        <div class="panel">
          <div class="panel-head">
            <h3>近 7 日识别量与咨询量趋势</h3>
            <span class="muted">绿柱：饮食记录 · 金柱：咨询提问</span>
          </div>
          <div class="trend-bars">
            ${trend.map((d) => `
              <div class="t-col">
                <div class="t-pair">
                  <i class="b-rec" style="height:${Math.max(4, Math.round((d.records || 0) / maxBar * 116))}px" title="记录 ${d.records}"></i>
                  <i class="b-chat" style="height:${Math.max(4, Math.round((d.chats || 0) / maxBar * 116))}px" title="咨询 ${d.chats}"></i>
                </div>
                <small>${esc(d.date)}</small>
              </div>`).join("")}
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h3>餐次分布与 AI 通道状态</h3></div>
          ${["早", "午", "晚", "加餐"].map((m) => {
            const cnt = md[m] || 0;
            const pct = Math.round(cnt / mdTotal * 100);
            return `<div class="dist-row">
              <span style="width:42px;font-weight:600">${m}餐</span>
              <div class="dist-track"><i style="width:${pct}%"></i></div>
              <span class="muted" style="width:74px;text-align:right">${cnt} 条 (${pct}%)</span>
            </div>`;
          }).join("")}
          <div style="margin-top:14px;padding-top:12px;border-top:1px dashed var(--line);line-height:1.8;font-size:12.5px">
            <div>AI 总开关：${aiSt.master_enabled ? '<span class="tag">运行中</span>' : '<span class="tag red">已停用 (H1验证)</span>'}</div>
            <div>当前视觉通道：<b>${esc(aiSt.active_vision_provider || "none")}</b>（${esc(aiSt.vision_model || "未配置")}）</div>
            <div>当前文本通道：<b>${esc(aiSt.active_text_provider || "none")}</b>（${esc(aiSt.model || "未配置")}）</div>
            <div>Nano Banana 生图：${aiSt.image_gen_ready ? `<span class="tag">${esc(aiSt.image_model)}</span>` : '<span class="tag amber">待配置 Gemini Key</span>'}</div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>迭代双写规范（v0.7.0）</h3></div>
        <p class="muted" style="line-height:1.85;margin:0">
          每次功能或界面迭代均需双写：<b>① 仓库根目录 CHANGELOG.md 与 Git 提交</b>；<b>② 本管理后台「更新记录」（表 app_changelog）</b>。<br/>
          如需验证《项目开发蓝图》硬性约束 <b>H1（删掉 AI 后整个应用核心功能瘫痪，绝不返回假答案）</b>，可前往左侧「✨ AI 引擎与模板」一键切换总开关演练。
        </p>
      </div>`;
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------------- 2. AI 引擎与提示词模板 ---------------- */
async function vAiEngineAndTemplates() {
  $("#view").innerHTML = `<div class="empty">加载中…</div>`;
  try {
    const [cfg, tpls] = await Promise.all([api("/api/admin/ai-config"), api("/api/admin/templates")]);
    const g = cfg.providers?.gemini || {};
    const mk = cfg.masked_keys || {};

    $("#view").innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div>
            <h3>多模型 AI 引擎路由与 Gemini 4 / Nano Banana 配置</h3>
            <div class="muted" style="margin-top:3px">豆包视觉 Key：${esc(mk.ark || "未配置")} ｜ DeepSeek Key：${esc(mk.deepseek || "未配置")} ｜ Gemini Key：${esc(mk.gemini || "未配置")}</div>
          </div>
          <div class="toolbar">
            <button class="btn sm ${cfg.master_enabled ? "danger" : "primary"}" id="btnToggleMaster">
              ${cfg.master_enabled ? "🔌 临时关闭 AI（H1 瘫痪验收演练）" : "✅ 恢复开启 AI 服务"}
            </button>
          </div>
        </div>
        <form class="form" id="aiCfgForm">
          <label>视觉识别引擎
            <select name="vision_provider">
              <option value="auto" ${cfg.vision_provider_setting === "auto" ? "selected" : ""}>自动优选（有 Gemini 优先 Gemini，否则豆包）</option>
              <option value="ark" ${cfg.vision_provider_setting === "ark" ? "selected" : ""}>火山方舟 · 豆包视觉</option>
              <option value="gemini" ${cfg.vision_provider_setting === "gemini" ? "selected" : ""}>Google Gemini 4 全模态</option>
            </select>
          </label>
          <label>文本推理引擎
            <select name="text_provider">
              <option value="auto" ${cfg.text_provider_setting === "auto" ? "selected" : ""}>自动优选（DeepSeek / Gemini）</option>
              <option value="deepseek" ${cfg.text_provider_setting === "deepseek" ? "selected" : ""}>DeepSeek (${esc(cfg.providers?.deepseek?.model || "deepseek-chat")})</option>
              <option value="gemini" ${cfg.text_provider_setting === "gemini" ? "selected" : ""}>Google Gemini 4 全模态</option>
            </select>
          </label>
          <label>Gemini API Key（仅存本机 .env）
            <input type="password" name="gemini_api_key" placeholder="${g.has_key ? "已保存（留空不变，输入覆盖）" : "填入 AIza... 或兼容网关 Key"}" />
          </label>
          <label>Gemini 图文全模态模型
            <select name="gemini_model">
              <option value="gemini-4-hydrogen" ${g.model === "gemini-4-hydrogen" ? "selected" : ""}>gemini-4-hydrogen（推荐主力 · 极速图文+坐标）</option>
              <option value="gemini-4-neon" ${g.model === "gemini-4-neon" ? "selected" : ""}>gemini-4-neon（高阶推理）</option>
              <option value="gemini-4-argon" ${g.model === "gemini-4-argon" ? "selected" : ""}>gemini-4-argon（高效推理）</option>
              <option value="gemini-4-carbon" ${g.model === "gemini-4-carbon" ? "selected" : ""}>gemini-4-carbon（旗舰模型）</option>
            </select>
          </label>
          <label>Nano Banana 生图模型
            <select name="gemini_image_model">
              <option value="gemini-nano-banana-2.1" ${g.image_model === "gemini-nano-banana-2.1" ? "selected" : ""}>gemini-nano-banana-2.1（Nano Banana 2.1）</option>
              <option value="gemini-3-pro-image" ${g.image_model === "gemini-3-pro-image" ? "selected" : ""}>gemini-3-pro-image（Nano Banana Pro）</option>
            </select>
          </label>
          <label>Gemini 网络代理（国内连官方接口推荐配置）
            <input name="gemini_proxy" value="${esc(g.proxy || "")}" placeholder="如 http://127.0.0.1:7890（留空用系统代理）" />
          </label>
          <label class="full">Gemini Base URL（官方默认 https://generativelanguage.googleapis.com；兼容中转站可填 .../v1）
            <input name="gemini_base_url" value="${esc(g.base_url || "https://generativelanguage.googleapis.com")}" />
          </label>
          <div class="full" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button type="submit" class="btn primary">保存引擎配置</button>
            <button type="button" class="btn ghost" data-p="ark">测试豆包视觉</button>
            <button type="button" class="btn ghost" data-p="deepseek">测试 DeepSeek</button>
            <button type="button" class="btn ghost" data-p="gemini">测试 Gemini 4</button>
            <span id="admProbeRes" class="muted"></span>
          </div>
        </form>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>AI 提示词模板管理（表 ai_template）</h3>
          <button class="btn sm primary" id="btnAddTpl">＋ 新增模板</button>
        </div>
        <table>
          <thead><tr><th>编码</th><th>模板名称</th><th>系统提示词摘要</th><th>更新时间</th><th>操作</th></tr></thead>
          <tbody>${tpls.map((t) => `<tr>
            <td><b>${esc(t.code)}</b></td>
            <td>${esc(t.name)}</td>
            <td class="muted" style="max-width:440px">${esc((t.system_prompt || "").slice(0, 96))}…</td>
            <td class="num">${esc(t.updated_at)}</td>
            <td><button class="btn sm ghost" data-edit-tpl="${t.id}">编辑提示词</button></td>
          </tr>`).join("")}</tbody>
        </table>
      </div>`;

    $("#btnToggleMaster").onclick = async () => {
      try {
        await api("/api/admin/ai-config", { method: "PUT", body: { ai_master_enabled: !cfg.master_enabled } });
        toast(!cfg.master_enabled ? "AI 服务已恢复开启" : "已临时停用全部 AI 服务（可前往前台验证 H1 约束）");
        vAiEngineAndTemplates();
      } catch (e) { toast(e.message); }
    };

    $("#aiCfgForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/api/admin/ai-config", {
          method: "PUT",
          body: {
            vision_provider: fd.get("vision_provider"),
            text_provider: fd.get("text_provider"),
            gemini_api_key: fd.get("gemini_api_key").trim() || undefined,
            gemini_model: fd.get("gemini_model"),
            gemini_image_model: fd.get("gemini_image_model"),
            gemini_proxy: fd.get("gemini_proxy").trim(),
            gemini_base_url: fd.get("gemini_base_url").trim(),
          },
        });
        toast("AI 引擎配置已保存");
        vAiEngineAndTemplates();
      } catch (err) { toast(err.message); }
    };

    $$("[data-p]").forEach((b) => b.onclick = async () => {
      $("#admProbeRes").textContent = `正在测试 ${b.dataset.p}…`;
      try {
        const r = await api("/api/admin/ai-probe", { method: "POST", body: { provider: b.dataset.p } });
        $("#admProbeRes").textContent = `✅ ${r.model} 响应正常：${r.reply}`;
      } catch (e) {
        $("#admProbeRes").textContent = `❌ ${e.message}`;
      }
    });

    $("#btnAddTpl").onclick = () => tplModal(null);
    $$("[data-edit-tpl]").forEach((b) => b.onclick = () => {
      const t = tpls.find((x) => x.id === Number(b.dataset.editTpl));
      if (t) tplModal(t);
    });
  } catch (e) { $("#view").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function tplModal(t) {
  const isNew = !t;
  t = t || { code: "", name: "", system_prompt: "", user_prompt: "" };
  $("#modalCard").innerHTML = `<h3>${isNew ? "新增 AI 提示词模板" : "编辑 AI 模板 · " + esc(t.name)}</h3>
    <form class="form" id="tf">
      <label>模板编码 code<input name="code" value="${esc(t.code)}" ${isNew ? "required" : "readonly"} /></label>
      <label>模板名称<input name="name" value="${esc(t.name)}" required /></label>
      <label class="full">系统提示词 (system_prompt)<textarea name="system_prompt" rows="6" required>${esc(t.system_prompt)}</textarea></label>
      <label class="full">用户提示词占位模板 (user_prompt)<textarea name="user_prompt" rows="5" required>${esc(t.user_prompt)}</textarea></label>
      <div class="modal-actions" style="grid-column:1/-1">
        <button type="button" class="btn ghost" id="mCancel">取消</button>
        <button type="submit" class="btn primary">保存模板</button>
      </div>
    </form>`;
  $("#modal").classList.remove("hidden");
  $("#mCancel").onclick = closeModal;
  $("#tf").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      code: fd.get("code").trim(),
      name: fd.get("name").trim(),
      system_prompt: fd.get("system_prompt"),
      user_prompt: fd.get("user_prompt"),
    };
    try {
      if (isNew) await api("/api/admin/templates", { method: "POST", body });
      else await api("/api/admin/templates/" + t.id, { method: "PUT", body });
      toast("模板已更新");
      closeModal();
      vAiEngineAndTemplates();
    } catch (err) { toast(err.message); }
  };
}

/* ---------------- 3. 内容审核（饮食记录 + 咨询会话） ---------------- */
async function vAudit() {
  $("#view").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <div class="toolbar">
          <button class="btn sm ${A.auditTab === "records" ? "primary" : "ghost"}" id="tabAudRec">饮食识别记录审核</button>
          <button class="btn sm ${A.auditTab === "chats" ? "primary" : "ghost"}" id="tabAudChat">健康咨询对话审核</button>
        </div>
        <div class="toolbar"><input id="audQ" placeholder="搜用户 / 菜品 / 标题" /></div>
      </div>
      <div id="auditBody"><div class="empty">加载中…</div></div>
    </div>`;
  $("#tabAudRec").onclick = () => { A.auditTab = "records"; vAudit(); };
  $("#tabAudChat").onclick = () => { A.auditTab = "chats"; vAudit(); };
  const load = async () => {
    const q = $("#audQ").value.trim();
    const box = $("#auditBody");
    try {
      if (A.auditTab === "records") {
        const rows = await api("/api/admin/records?q=" + encodeURIComponent(q));
        box.innerHTML = rows.length ? `<table>
          <thead><tr><th>ID</th><th>图片</th><th>用户</th><th>餐次</th><th>识别菜品明细</th><th>热量/蛋白</th><th>来源通道</th><th>时间</th><th>操作</th></tr></thead>
          <tbody>${rows.map((r) => `<tr>
            <td>${r.id}</td>
            <td>${r.image_path ? `<img class="thumb" src="${esc(/^(data:|blob:|https?:|file:|\/)/i.test(r.image_path) ? r.image_path : "/" + r.image_path)}" />` : "—"}</td>
            <td><b>${esc(r.user)}</b></td>
            <td><span class="tag">${esc(r.meal_type)}</span></td>
            <td style="max-width:300px">${esc((r.items || []).map((i) => `${i.name}(${i.portion}${i.unit || "g"})`).join("、"))}</td>
            <td class="num"><b>${round(r.calories)}</b> kcal / ${round(r.protein, 1)}g</td>
            <td><span class="tag amber">${esc(r.model)}</span></td>
            <td class="num">${esc(r.record_time)}</td>
            <td><button class="btn sm danger" data-del-rec="${r.id}">删除</button></td>
          </tr>`).join("")}</tbody></table>` : `<div class="empty">暂无饮食记录</div>`;
        $$("[data-del-rec]").forEach((b) => b.onclick = async () => {
          if (!confirm("确认删除这条饮食记录？")) return;
          try { await api("/api/admin/records/" + b.dataset.delRec, { method: "DELETE" }); toast("已删除"); load(); } catch (e) { toast(e.message); }
        });
      } else {
        const rows = await api("/api/admin/chats?q=" + encodeURIComponent(q));
        box.innerHTML = rows.length ? `<table>
          <thead><tr><th>会话ID</th><th>用户</th><th>咨询主题</th><th>消息数</th><th>最近更新</th><th>操作</th></tr></thead>
          <tbody>${rows.map((s) => `<tr>
            <td>${s.id}</td>
            <td><b>${esc(s.user)}</b></td>
            <td>${esc(s.title)}</td>
            <td class="num">${s.msg_count} 条</td>
            <td class="num">${esc(s.updated_at)}</td>
            <td><div class="actions">
              <button class="btn sm ghost" data-view-chat="${s.id}">查看对话</button>
              <button class="btn sm danger" data-del-chat="${s.id}">删除会话</button>
            </div></td>
          </tr>`).join("")}</tbody></table>` : `<div class="empty">暂无咨询记录</div>`;
        $$("[data-view-chat]").forEach((b) => b.onclick = async () => {
          try {
            const d = await api("/api/admin/chats/" + b.dataset.viewChat);
            $("#modalCard").innerHTML = `<h3>会话审核 · ${esc(d.title)}</h3>
              <div>${d.messages.map((m) => `<div class="chat-audit-msg ${m.role}"><b>${m.role === "user" ? "用户" : "AI 营养师"}</b> <span class="muted">${esc(m.created_at)}</span>\n${esc(m.content)}</div>`).join("") || '<div class="empty">无消息</div>'}</div>
              <div class="modal-actions"><button class="btn primary" id="mCancel">关闭</button></div>`;
            $("#modal").classList.remove("hidden");
            $("#mCancel").onclick = closeModal;
          } catch (e) { toast(e.message); }
        });
        $$("[data-del-chat]").forEach((b) => b.onclick = async () => {
          if (!confirm("确认删除整个咨询会话？")) return;
          try { await api("/api/admin/chats/" + b.dataset.delChat, { method: "DELETE" }); toast("已删除"); load(); } catch (e) { toast(e.message); }
        });
      }
    } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  $("#audQ").oninput = load;
  await load();
}

/* ---------------- 4. 用户管理 ---------------- */
async function vUsers() {
  $("#view").innerHTML = `<div class="panel"><div class="panel-head"><h3>注册用户管理</h3>
    <div class="toolbar"><input id="uq" placeholder="搜账号 / 昵称" /></div></div>
    <div id="userBody"><div class="empty">加载中…</div></div></div>`;
  const load = async () => {
    try {
      const rows = await api("/api/admin/users?q=" + encodeURIComponent($("#uq").value.trim()));
      $("#userBody").innerHTML = rows.length ? `<table>
        <thead><tr><th>ID</th><th>账号</th><th>昵称</th><th>身体档案</th><th>健康目标</th><th>角色</th><th>状态</th><th>注册时间</th><th>操作</th></tr></thead>
        <tbody>${rows.map((u) => `<tr>
          <td>${u.id}</td>
          <td><b>${esc(u.account)}</b></td>
          <td>${esc(u.nickname)}</td>
          <td class="num">${u.height ? round(u.height, 0) + "cm" : "—"} / ${u.weight ? round(u.weight, 1) + "kg" : "—"} / ${u.age ? u.age + "岁" : "—"}</td>
          <td>${esc(u.goal || "—")}</td>
          <td>${u.role === "admin" ? '<span class="tag amber">管理员</span>' : '<span class="tag">普通用户</span>'}</td>
          <td>${u.status === 1 ? '<span class="tag">正常</span>' : '<span class="tag red">已禁用</span>'}</td>
          <td class="num">${esc(u.created_at)}</td>
          <td><div class="actions">
            <button class="btn sm ghost" data-toggle-u="${u.id}" data-st="${u.status === 1 ? 0 : 1}">${u.status === 1 ? "禁用" : "启用"}</button>
            <button class="btn sm ghost" data-rst-u="${u.id}">重置密码</button>
          </div></td>
        </tr>`).join("")}</tbody></table>` : `<div class="empty">没有匹配用户</div>`;

      $$("[data-toggle-u]").forEach((b) => b.onclick = async () => {
        try {
          await api(`/api/admin/users/${b.dataset.toggleU}/status`, { method: "PATCH", body: { status: Number(b.dataset.st) } });
          toast("用户状态已更新");
          load();
        } catch (e) { toast(e.message); }
      });
      $$("[data-rst-u]").forEach((b) => b.onclick = async () => {
        const np = prompt("输入要重置的新密码（至少 6 位）：", "123456");
        if (!np) return;
        try {
          await api(`/api/admin/users/${b.dataset.rstU}/reset-password`, { method: "POST", body: { new_password: np } });
          toast("密码已重置");
        } catch (e) { toast(e.message); }
      });
    } catch (e) { $("#userBody").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  $("#uq").oninput = load;
  await load();
}

/* ---------------- 5. 食物热量库 ---------------- */
let foodQuery = "";
async function vFoods() {
  $("#view").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h3>食物热量库维护</h3>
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
      <div class="muted" style="margin-top:10px">共 ${rows.length} 条 · 营养单位为每 100g 可食部</div>`;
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

/* ---------------- 6. 标签字典管理 ---------------- */
async function vTags() {
  $("#view").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h3>标签字典维护（健康咨询快捷标签 & 食物分类）</h3>
        <button class="btn primary" id="btnAddTag">＋ 新增标签</button>
      </div>
      <div id="tagBody"><div class="empty">加载中…</div></div>
    </div>`;
  $("#btnAddTag").onclick = () => tagModal(null);
  try {
    const rows = await api("/api/admin/tags");
    $("#tagBody").innerHTML = rows.length ? `<table>
      <thead><tr><th>ID</th><th>标签名称</th><th>字典类型</th><th>排序</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${rows.map((t) => `<tr>
        <td>${t.id}</td>
        <td><b>${esc(t.tag_name)}</b></td>
        <td><span class="tag ${t.type === "健康标签" ? "" : "amber"}">${esc(t.type)}</span></td>
        <td class="num">${t.sort}</td>
        <td>${t.enabled ? '<span class="tag">启用</span>' : '<span class="tag gray">停用</span>'}</td>
        <td><div class="actions">
          <button class="btn sm ghost" data-edit-tag="${t.id}">编辑</button>
          <button class="btn sm danger" data-del-tag="${t.id}">删除</button>
        </div></td>
      </tr>`).join("")}</tbody></table>` : `<div class="empty">暂无标签</div>`;
    $$("[data-edit-tag]").forEach((b) => b.onclick = () => {
      const t = rows.find((x) => x.id === Number(b.dataset.editTag));
      if (t) tagModal(t);
    });
    $$("[data-del-tag]").forEach((b) => b.onclick = async () => {
      if (!confirm("删除该标签？")) return;
      try { await api("/api/admin/tags/" + b.dataset.delTag, { method: "DELETE" }); toast("已删除"); vTags(); } catch (e) { toast(e.message); }
    });
  } catch (e) { $("#tagBody").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function tagModal(t) {
  const isNew = !t;
  t = t || { tag_name: "", type: "健康标签", sort: 10, enabled: true };
  $("#modalCard").innerHTML = `<h3>${isNew ? "新增标签" : "编辑标签"}</h3>
    <form class="form" id="tgf">
      <label>标签名<input name="tag_name" value="${esc(t.tag_name)}" required /></label>
      <label>类型<select name="type">
        <option ${t.type === "健康标签" ? "selected" : ""}>健康标签</option>
        <option ${t.type === "食物分类" ? "selected" : ""}>食物分类</option>
      </select></label>
      <label>排序号<input name="sort" type="number" value="${t.sort || 0}" /></label>
      <label style="flex-direction:row;align-items:center;gap:8px;padding-top:22px">
        <input type="checkbox" name="enabled" ${t.enabled === false ? "" : "checked"} /> 启用展示
      </label>
      <div class="modal-actions" style="grid-column:1/-1">
        <button type="button" class="btn ghost" id="mCancel">取消</button>
        <button type="submit" class="btn primary">保存</button>
      </div>
    </form>`;
  $("#modal").classList.remove("hidden");
  $("#mCancel").onclick = closeModal;
  $("#tgf").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      tag_name: fd.get("tag_name").trim(),
      type: fd.get("type"),
      sort: Number(fd.get("sort") || 0),
      enabled: fd.get("enabled") === "on",
    };
    try {
      if (isNew) await api("/api/admin/tags", { method: "POST", body });
      else await api("/api/admin/tags/" + t.id, { method: "PUT", body });
      toast("已保存");
      closeModal();
      vTags();
    } catch (err) { toast(err.message); }
  };
}

/* ---------------- 7. 反馈与更新记录 ---------------- */
async function vFeedbacks() {
  $("#view").innerHTML = `<div class="panel"><div class="panel-head"><h3>用户反馈处理</h3>
    <div class="toolbar">
      <select id="fs"><option value="-1">全部</option><option value="0">待处理</option><option value="1">已处理</option></select>
    </div></div><div id="fbBody"><div class="empty">加载中…</div></div></div>`;
  const load = async () => {
    try {
      const rows = await api("/api/admin/feedbacks?status=" + $("#fs").value);
      $("#fbBody").innerHTML = rows.length ? `<table>
        <thead><tr><th>ID</th><th>用户</th><th>反馈内容</th><th>状态</th><th>提交时间</th><th>操作</th></tr></thead>
        <tbody>${rows.map((f) => `<tr>
          <td>${f.id}</td><td><b>${esc(f.user)}</b></td>
          <td style="max-width:460px;white-space:pre-wrap">${esc(f.content)}</td>
          <td>${f.status ? '<span class="tag">已处理</span>' : '<span class="tag amber">待处理</span>'}</td>
          <td class="num">${esc(f.created_at)}</td>
          <td><button class="btn sm ghost" data-fid="${f.id}" data-st="${f.status ? 0 : 1}">${f.status ? "标为待处理" : "标为已处理"}</button></td>
        </tr>`).join("")}</tbody></table>` : `<div class="empty">暂无反馈</div>`;
      $$("#fbBody [data-fid]").forEach((b) => b.onclick = async () => {
        try {
          await api("/api/admin/feedbacks/" + b.dataset.fid, { method: "PUT", body: { status: Number(b.dataset.st) } });
          toast("状态已更新");
          load();
        } catch (e) { toast(e.message); }
      });
    } catch (e) { $("#fbBody").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  $("#fs").onchange = load;
  await load();
}

async function vLogs() {
  $("#view").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h3>版本更新记录（与仓库 CHANGELOG.md 双写同步）</h3>
        <div class="toolbar"><button class="btn primary" id="btnAdd">＋ 新增记录</button></div>
      </div>
      <div id="logBody"><div class="empty">加载中…</div></div>
    </div>`;
  $("#btnAdd").onclick = () => logForm(null);
  try {
    const rows = await api("/api/admin/changelogs");
    $("#logBody").innerHTML = rows.length ? `<table>
      <thead><tr><th>版本</th><th>标题与内容摘要</th><th>类型</th><th>状态</th><th>时间</th><th>操作</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${esc(r.version)}</b></td>
        <td><b>${esc(r.title)}</b><div class="muted" style="max-width:460px;white-space:pre-wrap;margin-top:3px">${esc((r.content || "").slice(0, 140))}${(r.content || "").length > 140 ? "…" : ""}</div></td>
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
  r = r || { version: "v0.7.0", type: "feature", is_publish: true };
  const types = [["feature", "新功能"], ["ui", "界面"], ["fix", "修复"], ["docs", "文档"], ["chore", "维护"]];
  $("#modalCard").innerHTML = `<h3>${isNew ? "新增更新记录" : "编辑更新记录"}</h3>
    <form class="form" id="lf">
      <label>版本号<input name="version" value="${esc(r.version || "v0.7.0")}" required /></label>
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
      version: fd.get("version").trim(),
      title: fd.get("title").trim(),
      type: fd.get("type"),
      content: fd.get("content"),
      is_publish: fd.get("is_publish") === "on",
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
  if ($("#backToAppLogin")) {
    $("#backToAppLogin").onclick = (e) => {
      if (location.protocol === "file:" || window.AndroidDietDB) {
        e.preventDefault();
        location.href = "../index.html";
      }
    };
  }
  if (A.token && A.user?.role === "admin") {
    showShell();
  } else {
    showLogin();
  }
});
