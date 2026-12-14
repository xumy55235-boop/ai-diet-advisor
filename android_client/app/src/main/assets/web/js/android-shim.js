/* Android 独立客户端本地 SQLite + 实时 AI 引擎适配层（仅打包于 APK 内，1:1 手机端 UI） */
(function () {
  if (typeof API === "undefined" || !window.__ANDROID_CFG__) return;
  const CFG = window.__ANDROID_CFG__;
  const DB = window.AndroidDietDB || null;

  const kvGet = (k, def) => {
    try {
      const raw = DB ? DB.loadState(k) : localStorage.getItem("and_" + k);
      return raw ? JSON.parse(raw) : def;
    } catch (e) { return def; }
  };
  const kvSet = (k, v) => {
    const s = JSON.stringify(v);
    try { if (DB) DB.saveState(k, s); else localStorage.setItem("and_" + k, s); } catch (e) { }
  };

  const todayISO = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };
  const isoShift = (off) => {
    const d = new Date(); d.setDate(d.getDate() + off);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };

  // 原生 Android HTTP POST 通道（彻底规避 file:// WebView CORS 与超时问题）
  const pendingHttp = {};
  window.__onAndroidHttpDone = function (reqId) {
    const h = pendingHttp[reqId];
    if (!h) return;
    delete pendingHttp[reqId];
    try {
      const raw = DB && DB.consumeHttpResult ? DB.consumeHttpResult(reqId) : "";
      const parsed = raw ? JSON.parse(raw) : { ok: false, status: 0, error: "空响应" };
      h.resolve(parsed);
    } catch (e) {
      h.reject(e);
    }
  };

  function getAiCfg() {
    return kvGet("ai_config", {
      master_enabled: true,
      vision_provider: "ark",
      text_provider: "deepseek",
    });
  }

  async function postJson(url, apiKey, payload) {
    if (!getAiCfg().master_enabled) {
      throw new Error("AI 服务已被管理员关闭（H1 主体依赖保护生效，不返回预设假答案）");
    }
    const bodyStr = JSON.stringify(payload);
    if (DB && typeof DB.httpPostAsync === "function") {
      const reqId = "r_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      const res = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (pendingHttp[reqId]) {
            delete pendingHttp[reqId];
            reject(new Error("AI 接口响应超时（90秒），请检查网络后重试"));
          }
        }, 95000);
        pendingHttp[reqId] = {
          resolve: (v) => { clearTimeout(timer); resolve(v); },
          reject: (e) => { clearTimeout(timer); reject(e); },
        };
        try {
          DB.httpPostAsync(reqId, url, apiKey || "", bodyStr);
        } catch (err) {
          clearTimeout(timer);
          delete pendingHttp[reqId];
          reject(err);
        }
      });
      if (!res.ok) {
        let msg = res.error || `HTTP ${res.status}`;
        try {
          const ej = JSON.parse(res.text || "{}");
          if (ej.error?.message) msg = ej.error.message;
        } catch (_) {}
        throw new Error("AI 服务调用失败：" + msg);
      }
      return JSON.parse(res.text);
    }

    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + apiKey },
      body: bodyStr,
    });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("AI 服务调用失败：" + (js.error?.message || `HTTP ${r.status}`));
    return js;
  }

  // 多账号本地持久化（默认登录管理员 admin / admin123，同时保留 demo / demo123）
  const DEFAULT_ACCOUNTS = [
    { id: 1, account: "admin", password: "admin123", nickname: "系统管理员", role: "admin", status: 1, height: 172, weight: 65.0, age: 22, goal: "减脂", phone: "", created_at: "2026-12-05" },
    { id: 2, account: "demo", password: "demo123", nickname: "演示用户", role: "user", status: 1, height: 170, weight: 65.0, age: 22, goal: "减脂", phone: "", created_at: "2026-12-05" },
  ];
  let accounts = kvGet("accounts", null);
  if (!Array.isArray(accounts) || !accounts.length) {
    accounts = DEFAULT_ACCOUNTS.map((a) => ({ ...a }));
    kvSet("accounts", accounts);
  }
  if (!accounts.some((a) => a.account === "admin")) {
    accounts.unshift({ ...DEFAULT_ACCOUNTS[0] });
    kvSet("accounts", accounts);
  }

  let authState = kvGet("auth_state", null);
  // 首次打开（或更新到此版本后首次打开）与电脑端保持一致：先展示登录/注册页，由用户自行登录、切换账号或注册
  if (!authState || !kvGet("first_login_screen_v123", false)) {
    authState = { loggedIn: false, account: "" };
    kvSet("auth_state", authState);
    kvSet("first_login_screen_v123", true);
    localStorage.removeItem("ha_admin_token");
    localStorage.removeItem("ha_admin_user");
  }

  const publicUser = (u) => {
    const { password, ...rest } = u;
    return rest;
  };

  let activeAcc = accounts.find((a) => a.account === authState.account) || accounts[0];
  let user = publicUser(activeAcc);

  window.__androidLogout = function () {
    authState = { loggedIn: false, account: "" };
    kvSet("auth_state", authState);
  };

  if (authState.loggedIn) {
    API.setAuth("android-local-token", user);
    if (user.role === "admin") {
      localStorage.setItem("ha_admin_token", "android-local-token");
      localStorage.setItem("ha_admin_user", JSON.stringify(user));
    }
  } else {
    API.setAuth("", null);
  }

  // 食物库与业务数据（与管理后台共享同一本地 SQLite）
  const defaultFoods = (CFG.foods || []).map((f, i) => ({ id: i + 1, enabled: 1, ...f }));
  let FOODS = kvGet("foods_catalog", null);
  if (!Array.isArray(FOODS) || !FOODS.length) {
    FOODS = defaultFoods;
    kvSet("foods_catalog", FOODS);
  }

  let records = kvGet("records", [
    {
      id: 101, user: "admin", meal: "午", meal_type: "午", time: "12:20", date: todayISO(), image_path: null,
      calories: 396, carbs: 52.8, protein: 16.4, fat: 12.2,
      items: [
        { name: "白米饭", portion: 150, unit: "克", calories: 174, carbs: 38.9, protein: 3.9, fat: 0.5 },
        { name: "番茄炒蛋", portion: 175, unit: "克", calories: 180, carbs: 8.4, protein: 9.6, fat: 11.2 },
        { name: "青菜冬瓜汤", portion: 220, unit: "克", calories: 42, carbs: 5.5, protein: 2.9, fat: 0.5 },
      ],
      ai_meta: { health_score: 84 },
    },
  ]);
  let healthState = kvGet("health_state", { weights: [{ date: todayISO(), weight: 65.0 }], targetWeight: 60.0, water: { [todayISO()]: 1000 }, exercises: {}, checkins: [todayISO()], fasting: { plan: "16:8", start: null } });
  let sessions = kvGet("sessions", [{ id: 1, user: "admin", title: "今日饮食健康咨询", updated_at: todayISO() + " 12:30", messages: [] }]);
  let collects = kvGet("collects", []);
  let currentPlan = kvGet("plan", null);

  const calcTarget = () => {
    const w = Number(user.weight || 65), h = Number(user.height || 170), age = Number(user.age || 22);
    const bmr = 10 * w + 6.25 * h - 5 * age + 5;
    const tdee = Math.round(bmr * 1.375);
    if (user.goal === "减脂") return Math.max(1200, Math.round(tdee * 0.82));
    if (user.goal === "增肌") return Math.round(tdee + 250);
    return tdee;
  };

  async function callTextAI(system, prompt, maxTokens = 1400) {
    if (!CFG.text_key) throw new Error("AI 服务未配置");
    const js = await postJson(CFG.text_base + "/chat/completions", CFG.text_key, {
      model: CFG.text_model,
      temperature: 0.5,
      max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
    });
    const content = js?.choices?.[0]?.message?.content;
    if (!content) throw new Error("AI 未返回有效内容，请重试");
    return content.trim();
  }

  function extractJson(txt) {
    const s = String(txt || "").replace(/```json|```/gi, "").trim();
    const i = s.indexOf("{"), j = s.lastIndexOf("}");
    return JSON.parse(i >= 0 && j > i ? s.slice(i, j + 1) : s);
  }

  function fileToRawDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error("读取图片文件失败"));
      fr.readAsDataURL(file);
    });
  }

  async function compressImageDataUrl(file, maxSide = 1024, quality = 0.82) {
    const rawUrl = await fileToRawDataUrl(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = rawUrl;
      });
      let w = img.naturalWidth || img.width || 1024;
      let h = img.naturalHeight || img.height || 1024;
      const longest = Math.max(w, h);
      if (longest > maxSide) {
        const s = maxSide / longest;
        w = Math.max(1, Math.round(w * s));
        h = Math.max(1, Math.round(h * s));
      }
      const cv = document.createElement("canvas");
      cv.width = w; cv.height = h;
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return cv.toDataURL("image/jpeg", quality);
    } catch (_) {
      return rawUrl;
    }
  }

  async function callVisionAI(file, sysPrompt, userText) {
    if (!CFG.ark_key || !CFG.ark_model) throw new Error("视觉 AI 服务未配置");
    if (!file) throw new Error("未获取到照片，请重新拍照或选择相册图片");
    const dataUrl = await compressImageDataUrl(file, 1024, 0.82);
    const thumbUrl = await compressImageDataUrl(file, 480, 0.72).catch(() => dataUrl);
    const js = await postJson(CFG.ark_base + "/chat/completions", CFG.ark_key, {
      model: CFG.ark_model,
      temperature: 0.2,
      messages: [
        { role: "system", content: sysPrompt },
        { role: "user", content: [{ type: "text", text: userText }, { type: "image_url", image_url: { url: dataUrl } }] },
      ],
    });
    const content = js?.choices?.[0]?.message?.content;
    if (!content) throw new Error("AI 视觉识别未返回内容，请换个角度重试");
    return { parsed: extractJson(content), thumbUrl };
  }

  API.req = async function (path, opts = {}) {
    const method = (opts.method || "GET").toUpperCase();
    const tISO = todayISO();

    if (path === "/api/health") {
      const ac = getAiCfg();
      return {
        master_enabled: !!ac.master_enabled,
        vision_ready: !!ac.master_enabled && !!CFG.ark_key,
        text_ready: !!ac.master_enabled && !!CFG.text_key,
        active_vision_provider: ac.master_enabled ? "vision" : "disabled",
        active_text_provider: ac.master_enabled ? "text" : "disabled",
        model: "AI 智能引擎",
        vision_model: "AI 视觉引擎",
        providers: {},
      };
    }
    if (path === "/api/auth/login" && method === "POST") {
      accounts = kvGet("accounts", accounts);
      const acc = String(opts.body?.account || "").trim();
      const pwd = String(opts.body?.password || "");
      const found = accounts.find((a) => a.account === acc);
      if (!found || found.password !== pwd) {
        throw new Error("账号或密码错误（管理员：admin / admin123，演示号：demo / demo123）");
      }
      if (found.status === 0) throw new Error("该账号已被管理员禁用");
      activeAcc = found;
      user = publicUser(found);
      authState = { loggedIn: true, account: found.account };
      kvSet("auth_state", authState);
      if (user.role === "admin") {
        localStorage.setItem("ha_admin_token", "android-local-token");
        localStorage.setItem("ha_admin_user", JSON.stringify(user));
      } else {
        localStorage.removeItem("ha_admin_token");
        localStorage.removeItem("ha_admin_user");
      }
      return { token: "android-local-token", user };
    }
    if (path === "/api/auth/register" && method === "POST") {
      accounts = kvGet("accounts", accounts);
      const acc = String(opts.body?.account || "").trim();
      const pwd = String(opts.body?.password || "");
      const nick = String(opts.body?.nickname || acc).trim();
      if (acc.length < 3) throw new Error("账号至少 3 位");
      if (pwd.length < 6) throw new Error("密码至少 6 位");
      if (accounts.some((a) => a.account === acc)) throw new Error("该账号已存在，请直接登录");
      const nu = {
        id: Math.max(2, ...accounts.map((a) => a.id || 0)) + 1,
        account: acc, password: pwd, nickname: nick || acc, role: "user", status: 1,
        height: 170, weight: 65.0, age: 22, goal: "减脂", phone: "", created_at: tISO,
      };
      accounts.push(nu);
      kvSet("accounts", accounts);
      activeAcc = nu;
      user = publicUser(nu);
      authState = { loggedIn: true, account: nu.account };
      kvSet("auth_state", authState);
      return { token: "android-local-token", user };
    }
    if (path === "/api/profile") {
      if (method === "PUT" && opts.body) {
        Object.assign(user, opts.body);
        const idx = accounts.findIndex((a) => a.account === user.account);
        if (idx >= 0) {
          accounts[idx] = { ...accounts[idx], ...opts.body };
          kvSet("accounts", accounts);
        }
        kvSet("profile", user);
        API.setAuth(API.token || "android-local-token", user);
      }
      return user;
    }
    if (path === "/api/health-state") {
      if (method === "PUT" && opts.body) { healthState = { ...healthState, ...opts.body }; kvSet("health_state", healthState); }
      return healthState;
    }
    if (path.startsWith("/api/foods/categories")) {
      FOODS = kvGet("foods_catalog", FOODS);
      const activeFoods = FOODS.filter((f) => f.enabled !== 0);
      const m = {}; activeFoods.forEach((f) => { m[f.category] = (m[f.category] || 0) + 1; });
      return Object.entries(m).map(([name, count]) => ({ name, count }));
    }
    if (path.startsWith("/api/foods/hot")) {
      FOODS = kvGet("foods_catalog", FOODS);
      return FOODS.filter((f) => f.enabled !== 0 && f.is_hot).slice(0, 10);
    }
    if (path.startsWith("/api/foods/barcode/")) {
      const code = decodeURIComponent(path.split("/").pop());
      const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_zh,brands,quantity,image_front_small_url,nutriscore_grade,nova_group,nutriments,ingredients_text_zh`);
      const js = await r.json();
      if (js.status !== 1 || !js.product) throw new Error("开源库未收录条码 " + code);
      const p = js.product, n = p.nutriments || {};
      const kcal = Number(n["energy-kcal_100g"] || (Number(n["energy-kj_100g"] || 0) / 4.184) || 0);
      return {
        barcode: code, name: p.product_name_zh || p.product_name || code, brand: p.brands || "", quantity: p.quantity || "100g",
        image: p.image_front_small_url || "", nutriscore: (p.nutriscore_grade || "").toUpperCase(), nova_group: p.nova_group || null,
        nova_desc: p.nova_group ? `${p.nova_group} 级加工食品` : "",
        per_100g: { calories: Number(kcal.toFixed(1)), carbs: Number((n.carbohydrates_100g || 0).toFixed(1)), protein: Number((n.proteins_100g || 0).toFixed(1)), fat: Number((n.fat_100g || 0).toFixed(1)), sugar: Number((n.sugars_100g || 0).toFixed(1)), sodium_mg: Number(((n.sodium_100g || 0) * 1000).toFixed(0)), fiber: Number((n.fiber_100g || 0).toFixed(1)) },
        ingredients: (p.ingredients_text_zh || "").slice(0, 220), source: "Open Food Facts",
      };
    }
    if (path.startsWith("/api/foods")) {
      FOODS = kvGet("foods_catalog", FOODS);
      const u = new URL(path, "http://x");
      const q = (u.searchParams.get("q") || "").trim(), cat = (u.searchParams.get("category") || "").trim();
      return FOODS.filter((f) => f.enabled !== 0 && (!cat || f.category === cat) && (!q || f.name.includes(q) || (f.alias || "").includes(q)));
    }
    if (path.startsWith("/api/recognize/label") && method === "POST") {
      const f = opts.form.get("file");
      const { parsed } = await callVisionAI(f, "识别包装食品营养成分表和配料表，只输出JSON：{\"product_name\":\"\",\"serving_size_g\":100,\"serving_desc\":\"每100克\",\"per_100g\":{\"calories\":0,\"protein\":0,\"fat\":0,\"carbs\":0,\"sugar\":0,\"sodium_mg\":0,\"fiber\":0},\"nutri_grade\":\"B\",\"score\":75,\"traffic_lights\":{\"energy\":\"中\",\"sugar\":\"低\",\"fat\":\"中\",\"sodium\":\"中\"},\"highlights\":[],\"risk_flags\":[],\"advice\":\"\"}", "解析图中营养成分表与配料表");
      return parsed;
    }
    if (path.startsWith("/api/recognize/text") && method === "POST") {
      const raw = await callTextAI("拆解餐食为严格JSON：{\"foods\":[{\"name\":\"\",\"portion\":100,\"unit\":\"克\",\"calories\":0,\"carbs\":0,\"protein\":0,\"fat\":0}],\"health_score\":80,\"quick_take\":\"\"}", opts.body.description);
      const obj = extractJson(raw);
      const items = obj.foods || [];
      const rec = {
        id: Date.now(), user: user.account, meal: opts.body.meal_type || "午", meal_type: opts.body.meal_type || "午",
        time: new Date().toTimeString().slice(0, 5), date: tISO, image_path: null, items,
        calories: items.reduce((a, x) => a + Number(x.calories || 0), 0),
        carbs: items.reduce((a, x) => a + Number(x.carbs || 0), 0),
        protein: items.reduce((a, x) => a + Number(x.protein || 0), 0),
        fat: items.reduce((a, x) => a + Number(x.fat || 0), 0),
        ai_meta: { health_score: obj.health_score || 80, quick_take: obj.quick_take || "" },
      };
      records.push(rec); kvSet("records", records);
      return { record: { ...rec, total: { calories: rec.calories, carbs: rec.carbs, protein: rec.protein, fat: rec.fat } }, note: "AI 估算，仅供参考" };
    }
    if (path.startsWith("/api/recognize") && method === "POST") {
      const f = opts.form.get("file");
      const { parsed: obj, thumbUrl } = await callVisionAI(
        f,
        "你是专业食物视觉识别营养师。识别图中所有可见食物并估算常见分量与营养，只输出严格JSON，不要多余文字：{\"foods\":[{\"name\":\"\",\"portion\":150,\"unit\":\"克\",\"calories\":0,\"carbs\":0,\"protein\":0,\"fat\":0,\"confidence\":0.9}],\"health_score\":82,\"quick_take\":\"一句话评价本餐营养结构\"}",
        "识别这张餐食照片里的全部菜品、分量（克）与热量、碳水、蛋白质、脂肪"
      );
      const items = obj.foods || [];
      if (!items.length) throw new Error("未在照片中识别出食物，请对准餐盘重新拍一张");
      const mt = new URL(path, "http://x").searchParams.get("meal_type") || "午";
      const rec = {
        id: Date.now(), user: user.account, meal: mt, meal_type: mt, time: new Date().toTimeString().slice(0, 5), date: tISO,
        image_path: thumbUrl || null, items,
        calories: items.reduce((a, x) => a + Number(x.calories || 0), 0),
        carbs: items.reduce((a, x) => a + Number(x.carbs || 0), 0),
        protein: items.reduce((a, x) => a + Number(x.protein || 0), 0),
        fat: items.reduce((a, x) => a + Number(x.fat || 0), 0),
        ai_meta: { health_score: obj.health_score || 82, quick_take: obj.quick_take || "" },
      };
      records.push(rec); kvSet("records", records);
      return { record: { ...rec, total: { calories: rec.calories, carbs: rec.carbs, protein: rec.protein, fat: rec.fat } }, note: "AI 估算，仅供参考" };
    }
    if (path.startsWith("/api/records/") && path.endsWith("/comment") && method === "POST") {
      const id = Number(path.split("/")[3]);
      const rec = records.find((x) => x.id === id);
      const desc = rec ? (rec.items || []).map((i) => `${i.name}${i.portion}${i.unit || "克"}(${Math.round(i.calories)}kcal)`).join("、") : "一餐饮食";
      const comment = await callTextAI(
        "你是日常饮食健康顾问，不做医疗诊断不开药。按三段式点评这顿饭：1.【结构评价】2.【值得保持】3.【调整建议】，简洁实用，末尾加免责声明。",
        `目标：${user.goal}；餐食：${desc}；总热量约 ${Math.round(rec?.calories || 0)} kcal（碳水${Math.round(rec?.carbs || 0)}g/蛋白${Math.round(rec?.protein || 0)}g/脂肪${Math.round(rec?.fat || 0)}g）`,
        700
      );
      if (rec) { rec.comment = comment; kvSet("records", records); }
      return { comment };
    }
    if (path.startsWith("/api/records/") && path.endsWith("/ai-refine") && method === "POST") {
      const id = Number(path.split("/")[3]);
      const rec = records.find((x) => x.id === id);
      const instr = opts.body?.instruction || "";
      const raw = await callTextAI(
        "根据用户修正意见调整餐食清单并重新估算营养，只返回JSON：{\"foods\":[{\"name\":\"\",\"portion\":150,\"unit\":\"克\",\"calories\":0,\"carbs\":0,\"protein\":0,\"fat\":0}]}",
        `当前清单：${JSON.stringify(rec?.items || [])}\n用户修正：${instr}`
      );
      const items = extractJson(raw).foods || rec?.items || [];
      if (rec) {
        rec.items = items;
        rec.calories = items.reduce((a, x) => a + Number(x.calories || 0), 0);
        rec.carbs = items.reduce((a, x) => a + Number(x.carbs || 0), 0);
        rec.protein = items.reduce((a, x) => a + Number(x.protein || 0), 0);
        rec.fat = items.reduce((a, x) => a + Number(x.fat || 0), 0);
        kvSet("records", records);
      }
      return { record: rec };
    }
    if (path.startsWith("/api/records/") && method === "PUT") {
      const id = Number(path.split("/").pop());
      const rec = records.find((x) => x.id === id);
      if (rec && opts.body) {
        if (opts.body.items) {
          rec.items = opts.body.items;
          rec.calories = rec.items.reduce((a, x) => a + Number(x.calories || 0), 0);
          rec.carbs = rec.items.reduce((a, x) => a + Number(x.carbs || 0), 0);
          rec.protein = rec.items.reduce((a, x) => a + Number(x.protein || 0), 0);
          rec.fat = rec.items.reduce((a, x) => a + Number(x.fat || 0), 0);
        }
        if (opts.body.meal_type) { rec.meal = opts.body.meal_type; rec.meal_type = opts.body.meal_type; }
        kvSet("records", records);
      }
      return rec || {};
    }
    if (path === "/api/records" && method === "POST") {
      const items = opts.body?.items || [];
      const rec = {
        id: Date.now(), user: user.account, meal: opts.body?.meal_type || "加餐", meal_type: opts.body?.meal_type || "加餐",
        time: new Date().toTimeString().slice(0, 5), date: tISO, image_path: null, items,
        calories: items.reduce((a, x) => a + Number(x.calories || 0), 0),
        carbs: items.reduce((a, x) => a + Number(x.carbs || 0), 0),
        protein: items.reduce((a, x) => a + Number(x.protein || 0), 0),
        fat: items.reduce((a, x) => a + Number(x.fat || 0), 0),
      };
      records.push(rec); kvSet("records", records);
      return rec;
    }
    if (path.startsWith("/api/records/") && method === "DELETE") {
      const id = Number(path.split("/").pop());
      records = records.filter((x) => x.id !== id); kvSet("records", records);
      return {};
    }
    if (path.startsWith("/api/records")) {
      records = kvGet("records", records);
      return records.map((r) => ({ ...r, record_time: (r.date || tISO) + " " + (r.time || "12:00"), total: { calories: r.calories, carbs: r.carbs, protein: r.protein, fat: r.fat } }));
    }
    if (path.startsWith("/api/reports/daily/insight")) {
      const u = new URL(path, "http://x");
      const qd = u.searchParams.get("date") || tISO;
      const dayRecs = records.filter((r) => (r.date || tISO) === qd);
      const eaten = Math.round(dayRecs.reduce((a, r) => a + r.calories, 0));
      const pro = Math.round(dayRecs.reduce((a, r) => a + r.protein, 0));
      const target = calcTarget();
      const remain = Math.max(0, target - eaten);
      const raw = await callTextAI(
        "你是饮食营养顾问，不做诊断不开药。输出严格JSON：{\"headline\":\"\",\"status_tag\":\"良好\",\"analysis\":\"\",\"next_meal\":{\"name\":\"\",\"kcal\":450,\"items\":[\"食材1\",\"食材2\"],\"reason\":\"\"},\"tips\":[\"建议1\",\"建议2\"]}",
        `目标${user.goal}，每日预算${target}kcal，今日已吃${eaten}kcal（蛋白${pro}g），剩余${remain}kcal，记录餐数${dayRecs.length}。给出今日结构洞察与下一餐推荐。`
      );
      return extractJson(raw);
    }
    if (path.startsWith("/api/reports/daily")) {
      records = kvGet("records", records);
      const u = new URL(path, "http://x");
      const qd = u.searchParams.get("date") || tISO;
      const dayRecs = records.filter((r) => (r.date || tISO) === qd);
      const total = dayRecs.reduce((a, r) => ({ calories: a.calories + r.calories, carbs: a.carbs + r.carbs, protein: a.protein + r.protein, fat: a.fat + r.fat }), { calories: 0, carbs: 0, protein: 0, fat: 0 });
      const target = calcTarget();
      const burn = (healthState.exercises?.[qd] || []).reduce((a, x) => a + Number(x.kcal || 0), 0);
      const water = Number(healthState.water?.[qd] || 0);
      const sumE = Math.max(1, total.carbs * 4 + total.protein * 4 + total.fat * 9);
      const meals = { 早: [], 午: [], 晚: [], 加餐: [] };
      dayRecs.forEach((r) => (meals[r.meal] || meals["加餐"]).push(r));
      return {
        date: qd, total, target_kcal: target, burn_kcal: burn, water_ml: water,
        remain_kcal: Math.max(0, target + burn - total.calories), net_kcal: total.calories - burn,
        count: dayRecs.length, meals,
        macro_share: { carbs: Math.round(total.carbs * 4 / sumE * 100), protein: Math.round(total.protein * 4 / sumE * 100), fat: Math.round(total.fat * 9 / sumE * 100) },
        macro_targets: { carbs: Math.round(target * 0.48 / 4), protein: Math.round(target * 0.25 / 4), fat: Math.round(target * 0.27 / 9) },
      };
    }
    if (path.startsWith("/api/reports/weekly/summary")) {
      const summary = await callTextAI(
        "你是日常饮食健康顾问，不做诊断不开药。给出本周饮食总结（结构亮点 + 下周调整建议），末尾附免责声明。",
        `用户目标：${user.goal}，每日预算${calcTarget()}kcal，近期记录笔数：${records.length}。`,
        700
      );
      return { summary };
    }
    if (path.startsWith("/api/reports/weekly")) {
      records = kvGet("records", records);
      const target = calcTarget();
      const days = [-6, -5, -4, -3, -2, -1, 0].map((off) => {
        const d = isoShift(off);
        const rs = records.filter((r) => (r.date || tISO) === d);
        return { date: d, calories: rs.reduce((a, r) => a + r.calories, 0), carbs: rs.reduce((a, r) => a + r.carbs, 0), protein: rs.reduce((a, r) => a + r.protein, 0), fat: rs.reduce((a, r) => a + r.fat, 0), count: rs.length };
      });
      const act = days.filter((x) => x.count > 0);
      const avg = act.length ? Math.round(act.reduce((a, x) => a + x.calories, 0) / act.length) : 0;
      return { days, target_kcal: target, avg_calories: avg, macro_avg: { carbs: act.length ? Math.round(act.reduce((a, x) => a + x.carbs, 0) / act.length) : 0, protein: act.length ? Math.round(act.reduce((a, x) => a + x.protein, 0) / act.length) : 0, fat: act.length ? Math.round(act.reduce((a, x) => a + x.fat, 0) / act.length) : 0 }, meal_dist: { 早: 0, 午: avg, 晚: 0, 加餐: 0 }, recorded_days: act.length, max_day: tISO };
    }
    if (path.startsWith("/api/reports/heatmap")) {
      records = kvGet("records", records);
      const target = calcTarget();
      const days = Array.from({ length: 28 }, (_, i) => {
        const d = isoShift(i - 27);
        const rs = records.filter((r) => (r.date || tISO) === d);
        const cal = rs.reduce((a, r) => a + r.calories, 0);
        return { date: d, calories: cal, count: rs.length, ratio: cal / Math.max(1, target), level: rs.length ? (cal > target * 1.15 ? 4 : 3) : 0 };
      });
      return {
        days, target_kcal: target, active_days: days.filter((x) => x.count > 0).length, on_target_days: days.filter((x) => x.level === 3).length,
        streak: 1, best_streak: 1, total_records: records.length, overall_score: 78,
        radar: [{ key: "cal", label: "热量平衡", score: 82 }, { key: "pro", label: "蛋白充足", score: 75 }, { key: "carb", label: "碳水均衡", score: 80 }, { key: "fat", label: "控脂表现", score: 78 }, { key: "reg", label: "饮食规律", score: 76 }],
        badges: [{ id: "first_meal", icon: "📸", name: "初次识食", desc: "完成第 1 次饮食记录", unlocked: records.length >= 1 }, { id: "streak3", icon: "🔥", name: "三日自律", desc: "连续记录 3 天", unlocked: false }, { id: "protein_pro", icon: "💪", name: "蛋白达人", desc: "蛋白评分 ≥ 75", unlocked: true }, { id: "balance_master", icon: "⚖️", name: "黄金配比", desc: "精准达标 ≥ 3 天", unlocked: false }, { id: "collector10", icon: "🌿", name: "食光档案", desc: "累计 ≥ 10 笔", unlocked: records.length >= 10 }, { id: "radar80", icon: "🏆", name: "全能食神", desc: "五维综合 ≥ 80", unlocked: false }],
      };
    }
    if (path === "/api/chat/agent" && method === "POST") {
      const q = opts.body?.content || "";
      const eaten = records.filter((r) => (r.date || tISO) === tISO).reduce((a, r) => a + r.calories, 0);
      const remain = Math.max(0, calcTarget() - eaten);
      const steps = [{ step: 1, tool: "get_today_nutrition", args: {}, mutated: false, summary: `查询本地 SQLite：已摄入 ${Math.round(eaten)} kcal，剩余 ${Math.round(remain)} kcal` }];
      let mutated = false;
      if (/喝水|饮水|ml/.test(q)) {
        const ml = Number((q.match(/(\d+)\s*ml/i) || [])[1] || 250);
        healthState.water[tISO] = (healthState.water[tISO] || 0) + ml;
        kvSet("health_state", healthState);
        mutated = true;
        steps.push({ step: 2, tool: "add_water_intake", args: { ml }, mutated: true, summary: `写入本地饮水记录：+${ml} ml` });
      }
      const reply = await callTextAI("你是 AI 饮食健康 Agent，只做饮食与生活习惯建议，不做医疗诊断不开药。结合用户今日已摄入 " + Math.round(eaten) + " kcal、剩余 " + Math.round(remain) + " kcal 给出简洁建议，末尾附免责声明。", q, 650);
      return { reply, steps, mutated };
    }
    if (path === "/api/plans/current") return currentPlan;
    if (path === "/api/plans/generate" && method === "POST") {
      const pref = opts.body?.preferences || "家常快手、高蛋白";
      const target = opts.body?.target_kcal || calcTarget();
      const raw = await callTextAI("按 JSON 输出 7 天食谱：{\"title\":\"\",\"target_kcal\":1600,\"summary\":\"\",\"days\":[{\"day\":1,\"tag\":\"\",\"kcal\":1600,\"carbs\":170,\"protein\":100,\"fat\":45,\"meals\":[{\"type\":\"早\",\"meal\":\"早餐\",\"name\":\"\",\"kcal\":380,\"items\":[\"食材1\"],\"reason\":\"\"}]}]}", `目标${target}kcal，偏好：${pref}`, 3000);
      currentPlan = { id: Date.now(), created_at: tISO, ...extractJson(raw) };
      kvSet("plan", currentPlan);
      return currentPlan;
    }
    if (path.startsWith("/api/plans/") && path.endsWith("/swap-meal") && method === "POST") {
      const { day_index = 0, meal_index = 0, preference = "换个家常低脂做法" } = opts.body || {};
      const oldMeal = currentPlan?.days?.[day_index]?.meals?.[meal_index];
      const raw = await callTextAI("输出替换单餐JSON：{\"type\":\"午\",\"meal\":\"午餐\",\"name\":\"\",\"kcal\":450,\"items\":[\"食材1\"],\"reason\":\"\"}", `原餐：${oldMeal?.name || "正餐"}，热量约${oldMeal?.kcal || 450}kcal，需求：${preference}`);
      const swapped = extractJson(raw);
      if (currentPlan?.days?.[day_index]?.meals) {
        currentPlan.days[day_index].meals[meal_index] = swapped;
        kvSet("plan", currentPlan);
      }
      return { plan: currentPlan, meal: swapped };
    }
    if (path === "/api/ai/fridge-cook" && method === "POST") {
      const raw = await callTextAI("按JSON返回2道家常快手菜谱：{\"budget_tip\":\"\",\"recipes\":[{\"name\":\"\",\"cook_time\":\"15分钟\",\"difficulty\":\"简单\",\"kcal\":360,\"carbs\":30,\"protein\":30,\"fat\":10,\"match_reason\":\"\",\"ingredients\":[],\"steps\":[]}]}", `现有食材：${(opts.body.ingredients || []).join("、")}，厨具：${opts.body.tool}`);
      return { ...extractJson(raw), disclaimer: "本内容仅为饮食参考，不能替代医生面诊。" };
    }
    if (path === "/api/ai/food-compare" && method === "POST") {
      const raw = await callTextAI("按JSON对比两种食物：{\"winner_label\":\"\",\"headline\":\"\",\"key_diffs\":[],\"best_for_a\":\"\",\"best_for_b\":\"\",\"swap_tip\":\"\"}", `对比 ${opts.body.food_a?.name} 与 ${opts.body.food_b?.name}，目标：${user.goal}`);
      return { ...extractJson(raw), disclaimer: "本内容仅为饮食参考，不能替代医生面诊。" };
    }
    if (path === "/api/chat/sessions" && method === "POST") {
      const ns = { id: Date.now(), user: user.account, title: "新对话 · " + new Date().toTimeString().slice(0, 5), updated_at: tISO, messages: [] };
      sessions.unshift(ns); kvSet("sessions", sessions); return ns;
    }
    if (path.startsWith("/api/chat/sessions/") && method === "DELETE") {
      const sid = Number(path.split("/").pop());
      sessions = sessions.filter((x) => x.id !== sid); kvSet("sessions", sessions); return {};
    }
    if (path.startsWith("/api/chat/sessions/") && path.endsWith("/messages") && method === "POST") {
      const sid = Number(path.split("/")[4]);
      const s = sessions.find((x) => x.id === sid) || sessions[0];
      const q = opts.body?.content || "";
      const reply = await callTextAI("你是日常饮食健康助手，不做诊断不开药，简明回答并附免责声明。", q, 800);
      if (s) {
        if (s.title.startsWith("新对话")) s.title = q.slice(0, 14);
        s.updated_at = tISO + " " + new Date().toTimeString().slice(0, 5);
        s.messages.push({ role: "user", content: q, created_at: s.updated_at }, { role: "ai", content: reply, created_at: s.updated_at });
        kvSet("sessions", sessions);
      }
      return { reply, session: s };
    }
    if (path.startsWith("/api/chat/sessions/") && method === "GET") {
      const sid = Number(path.split("/").pop());
      const s = sessions.find((x) => x.id === sid) || sessions[0];
      return { session: s, messages: s?.messages || [] };
    }
    if (path === "/api/chat/sessions") {
      sessions = kvGet("sessions", sessions);
      return sessions;
    }
    if (path.startsWith("/api/collects/") && method === "DELETE") {
      const id = Number(path.split("/").pop());
      collects = collects.filter((x) => x.id !== id); kvSet("collects", collects); return {};
    }
    if (path === "/api/collects" && method === "POST") { const c = { id: Date.now(), ...opts.body }; collects.unshift(c); kvSet("collects", collects); return c; }
    if (path === "/api/collects") return collects;
    if (path === "/api/feedback" && method === "POST") {
      const fbs = kvGet("feedbacks", []);
      fbs.unshift({ id: Date.now(), user: user.account, content: opts.body?.content || "", status: 0, created_at: tISO + " " + new Date().toTimeString().slice(0, 5) });
      kvSet("feedbacks", fbs);
      return { ok: true };
    }
    if (path === "/api/changelogs") return kvGet("changelogs", CFG.changelogs || []);
    if (path.startsWith("/api/tags")) return kvGet("tags", [{ id: 1, name: "减脂控糖", category: "饮食目标", enabled: 1 }, { id: 2, name: "高蛋白", category: "营养结构", enabled: 1 }, { id: 3, name: "晚餐轻食", category: "作息习惯", enabled: 1 }, { id: 4, name: "饮水不足", category: "提醒", enabled: 1 }]).filter((t) => t.enabled !== 0);
    if (path === "/api/ai/probe" && method === "POST") {
      await callTextAI("只回复OK", "ping", 16);
      return { ok: true };
    }
    return {};
  };
})();
