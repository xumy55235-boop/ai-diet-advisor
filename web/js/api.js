/* 极简 API 客户端 */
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
    const res = await fetch(this.base + path, { method, headers, body: payload });
    let js;
    try { js = await res.json(); } catch (e) { throw new Error("服务器返回异常"); }
    if (js.code !== 0) {
      if (js.code === 1002) { this.setAuth("", null); location.reload(); }
      throw new Error(js.message || "请求失败");
    }
    return js.data;
  },

  login(account, password) { return this.req("/api/auth/login", { method: "POST", body: { account, password } }); },
  register(account, password, nickname) { return this.req("/api/auth/register", { method: "POST", body: { account, password, nickname } }); },
  profile() { return this.req("/api/profile"); },
  saveProfile(data) { return this.req("/api/profile", { method: "PUT", body: data }); },

  recognize(file, mealType) {
    const fd = new FormData();
    fd.append("file", file);
    return this.req("/api/recognize?meal_type=" + encodeURIComponent(mealType), { method: "POST", form: fd });
  },
  createRecord(items, mealType) { return this.req("/api/records", { method: "POST", body: { items, meal_type: mealType || "加餐" } }); },
  records(params) { return this.req("/api/records" + (params ? "?" + params : "")); },
  updateRecord(id, body) { return this.req("/api/records/" + id, { method: "PUT", body }); },
  deleteRecord(id) { return this.req("/api/records/" + id, { method: "DELETE" }); },
  comment(id) { return this.req("/api/records/" + id + "/comment", { method: "POST" }); },

  foods(q, category, limit) {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (category) p.set("category", category);
    if (limit) p.set("limit", limit);
    return this.req("/api/foods?" + p.toString());
  },
  hotFoods(limit) { return this.req("/api/foods/hot?limit=" + (limit || 8)); },
  foodCategories() { return this.req("/api/foods/categories"); },
  changelogs() { return this.req("/api/changelogs"); },

  daily(date) { return this.req("/api/reports/daily" + (date ? "?date=" + date : "")); },
  weekly(end) { return this.req("/api/reports/weekly" + (end ? "?end=" + end : "")); },
  weeklySummary() { return this.req("/api/reports/weekly/summary"); },

  sessions() { return this.req("/api/chat/sessions"); },
  newSession() { return this.req("/api/chat/sessions", { method: "POST", body: {} }); },
  session(id) { return this.req("/api/chat/sessions/" + id); },
  sendMsg(id, content, tag) { return this.req("/api/chat/sessions/" + id + "/messages", { method: "POST", body: { content, tag } }); },
  delSession(id) { return this.req("/api/chat/sessions/" + id, { method: "DELETE" }); },

  collects() { return this.req("/api/collects"); },
  addCollect(body) { return this.req("/api/collects", { method: "POST", body }); },
  delCollect(id) { return this.req("/api/collects/" + id, { method: "DELETE" }); },
  feedback(content) { return this.req("/api/feedback", { method: "POST", body: { content } }); },
  tags() { return this.req("/api/tags"); },
  health() { return this.req("/api/health"); },
};
