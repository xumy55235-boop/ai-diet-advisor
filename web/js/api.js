/* API 客户端（v0.7.0）：支持多模型识别、AI 文字记餐、AI 微调、Nano Banana 插画、AI 食谱定制与跨端健康同步 */
const API = {
  base: "",
  token: localStorage.getItem("ha_token") || "",
  user: JSON.parse(localStorage.getItem("ha_user") || "null"),

  setAuth(token, user) {
    this.token = token || "";
    this.user = user || null;
    if (token) localStorage.setItem("ha_token", token); else localStorage.removeItem("ha_token");
    if (user) localStorage.setItem("ha_user", JSON.stringify(user)); else localStorage.removeItem("ha_user");
  },

  async req(path, { method = "GET", body, form } = {}) {
    const headers = {};
    if (this.token) headers["Authorization"] = "Bearer " + this.token;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    let res;
    try {
      res = await fetch(this.base + path, { method, headers, body: payload });
    } catch (netErr) {
      const err = new Error("网络连接失败，请检查网络或本地后端服务后重试（已为你保留当前输入内容）");
      err.code = 2001;
      throw err;
    }
    let js;
    try { js = await res.json(); } catch (e) { throw new Error("服务器返回异常"); }
    if (js.code !== 0) {
      if (js.code === 1002) { this.setAuth("", null); location.reload(); }
      const err = new Error(js.message || "请求失败");
      err.code = js.code;
      throw err;
    }
    return js.data;
  },

  login(account, password) { return this.req("/api/auth/login", { method: "POST", body: { account, password } }); },
  register(account, password, nickname) { return this.req("/api/auth/register", { method: "POST", body: { account, password, nickname } }); },
  profile() { return this.req("/api/profile"); },
  saveProfile(data) { return this.req("/api/profile", { method: "PUT", body: data }); },

  recognize(file, mealType, provider) {
    const fd = new FormData();
    fd.append("file", file);
    const q = new URLSearchParams({ meal_type: mealType || "午" });
    if (provider) q.set("provider", provider);
    return this.req("/api/recognize?" + q.toString(), { method: "POST", form: fd });
  },
  recognizeLabel(file, provider) {
    const fd = new FormData();
    fd.append("file", file);
    const q = provider ? "?provider=" + encodeURIComponent(provider) : "";
    return this.req("/api/recognize/label" + q, { method: "POST", form: fd });
  },
  fridgeCook(body) { return this.req("/api/ai/fridge-cook", { method: "POST", body }); },
  compareFoods(body) { return this.req("/api/ai/food-compare", { method: "POST", body }); },
  reportHeatmap(days) { return this.req("/api/reports/heatmap?days=" + (days || 28)); },
  recognizeText(description, mealType, provider) {
    return this.req("/api/recognize/text", { method: "POST", body: { description, meal_type: mealType || "午", provider } });
  },
  refineRecord(id, instruction, items, provider) {
    return this.req("/api/records/" + id + "/ai-refine", { method: "POST", body: { instruction, items, provider } });
  },
  illustrateRecord(id) {
    return this.req("/api/records/" + id + "/illustrate", { method: "POST" });
  },
  createRecord(items, mealType) { return this.req("/api/records", { method: "POST", body: { items, meal_type: mealType || "加餐" } }); },
  records(params) { return this.req("/api/records" + (params ? "?" + params : "")); },
  updateRecord(id, body) { return this.req("/api/records/" + id, { method: "PUT", body }); },
  deleteRecord(id) { return this.req("/api/records/" + id, { method: "DELETE" }); },
  comment(id, provider) {
    const q = provider ? "?provider=" + encodeURIComponent(provider) : "";
    return this.req("/api/records/" + id + "/comment" + q, { method: "POST" });
  },

  foods(q, category, limit) {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (category) p.set("category", category);
    if (limit) p.set("limit", limit);
    return this.req("/api/foods?" + p.toString());
  },
  hotFoods(limit) { return this.req("/api/foods/hot?limit=" + (limit || 8)); },
  foodCategories() { return this.req("/api/foods/categories"); },
  barcode(code) { return this.req("/api/foods/barcode/" + encodeURIComponent(code)); },
  changelogs() { return this.req("/api/changelogs"); },

  daily(date) { return this.req("/api/reports/daily" + (date ? "?date=" + date : "")); },
  dailyInsight(date) { return this.req("/api/reports/daily/insight" + (date ? "?date=" + date : "")); },
  weekly(end) { return this.req("/api/reports/weekly" + (end ? "?end=" + end : "")); },
  weeklySummary(end) { return this.req("/api/reports/weekly/summary" + (end ? "?end=" + end : "")); },

  currentPlan() { return this.req("/api/plans/current"); },
  plans() { return this.req("/api/plans"); },
  generatePlan(body) { return this.req("/api/plans/generate", { method: "POST", body }); },
  swapPlanMeal(pid, body) { return this.req("/api/plans/" + pid + "/swap-meal", { method: "POST", body }); },
  deletePlan(pid) { return this.req("/api/plans/" + pid, { method: "DELETE" }); },

  sessions() { return this.req("/api/chat/sessions"); },
  newSession() { return this.req("/api/chat/sessions", { method: "POST", body: {} }); },
  session(id) { return this.req("/api/chat/sessions/" + id); },
  sendMsg(id, content, tag) { return this.req("/api/chat/sessions/" + id + "/messages", { method: "POST", body: { content, tag } }); },
  agentRun(content, history) { return this.req("/api/chat/agent", { method: "POST", body: { content, history } }); },
  delSession(id) { return this.req("/api/chat/sessions/" + id, { method: "DELETE" }); },

  collects(type) { return this.req("/api/collects" + (type ? "?type=" + encodeURIComponent(type) : "")); },
  addCollect(body) { return this.req("/api/collects", { method: "POST", body }); },
  delCollect(id) { return this.req("/api/collects/" + id, { method: "DELETE" }); },
  feedback(content) { return this.req("/api/feedback", { method: "POST", body: { content } }); },
  tags(type) { return this.req("/api/tags" + (type ? "?type=" + encodeURIComponent(type) : "")); },

  healthState() { return this.req("/api/health-state"); },
  saveHealthState(body) { return this.req("/api/health-state", { method: "PUT", body }); },

  health() { return this.req("/api/health"); },
  switchAi(body) { return this.req("/api/ai/switch", { method: "POST", body }); },
  probeAi(provider) { return this.req("/api/ai/probe", { method: "POST", body: { provider } }); },
};
