/* Android 本地管理后台 SQLite 适配层（拦截 /api/admin/* 与 /api/auth/login，与前台共用同一 SQLite） */
(function () {
  if (!window.__ANDROID_CFG__) return;
  const CFG = window.__ANDROID_CFG__;
  const DB = window.AndroidDietDB || null;
  const origFetch = window.fetch.bind(window);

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
  const maskKey = (k) => k ? (k.slice(0, 6) + "…" + k.slice(-4)) : "未配置";

  const DEFAULT_ACCOUNTS = [
    { id: 1, account: "admin", password: "admin123", nickname: "系统管理员", role: "admin", status: 1, height: 172, weight: 65.0, age: 22, goal: "减脂", created_at: "2026-12-05" },
    { id: 2, account: "demo", password: "demo123", nickname: "演示用户", role: "user", status: 1, height: 170, weight: 65.0, age: 22, goal: "减脂", created_at: "2026-12-05" },
  ];
  const DEFAULT_TEMPLATES = [
    { id: 1, code: "food_vision", name: "餐食拍照视觉识别", system_prompt: "你是专业食物视觉识别营养师，识别图中所有菜品、分量与营养，严格输出 JSON。", user_prompt: "识别图中餐食的菜品、分量、热量与三大营养素", updated_at: "2026-12-14" },
    { id: 2, code: "meal_comment", name: "单餐三段式点评", system_prompt: "按【结构评价】【值得保持】【调整建议】点评单餐，严禁疾病诊断与用药推荐，末尾附免责声明。", user_prompt: "结合用户目标点评本餐营养结构", updated_at: "2026-12-14" },
    { id: 3, code: "diet_agent", name: "Tool-Calling 饮食 Agent", system_prompt: "你是模型驱动饮食健康 Agent，可自主调用本地数据库工具查询营养、检索食物库、记录餐食与饮水，严禁医疗越界。", user_prompt: "结合本地 SQLite 实时状态回答用户问题", updated_at: "2026-12-14" },
  ];
  const DEFAULT_TAGS = [
    { id: 1, tag_name: "减脂控糖", type: "健康标签", sort: 10, enabled: true },
    { id: 2, tag_name: "高蛋白", type: "健康标签", sort: 20, enabled: true },
    { id: 3, tag_name: "低 GI 优选", type: "健康标签", sort: 30, enabled: true },
    { id: 4, tag_name: "轻食减脂", type: "食物分类", sort: 40, enabled: true },
  ];

  const loadAccounts = () => {
    let a = kvGet("accounts", null);
    if (!Array.isArray(a) || !a.length) { a = DEFAULT_ACCOUNTS.map((x) => ({ ...x })); kvSet("accounts", a); }
    return a;
  };
  const loadFoods = () => {
    let f = kvGet("foods_catalog", null);
    if (!Array.isArray(f) || !f.length) {
      f = (CFG.foods || []).map((x, i) => ({ id: i + 1, enabled: 1, ...x }));
      kvSet("foods_catalog", f);
    }
    return f;
  };
  const loadTemplates = () => {
    let t = kvGet("ai_templates", null);
    if (!Array.isArray(t) || !t.length) { t = DEFAULT_TEMPLATES.map((x) => ({ ...x })); kvSet("ai_templates", t); }
    return t;
  };
  const loadTags = () => {
    let t = kvGet("admin_tags", null);
    if (!Array.isArray(t) || !t.length) { t = DEFAULT_TAGS.map((x) => ({ ...x })); kvSet("admin_tags", t); }
    return t;
  };
  const loadLogs = () => {
    let l = kvGet("changelogs", null);
    if (!Array.isArray(l) || !l.length) {
      l = (CFG.changelogs || []).map((x, i) => ({ id: i + 1, is_publish: true, created_at: "2026-12-14", ...x }));
      kvSet("changelogs", l);
    }
    return l;
  };
  const loadAiCfg = () => kvGet("ai_config", { master_enabled: true, vision_provider: "ark", text_provider: "deepseek" });

  const pendingHttp = {};
  window.__onAndroidHttpDone = function (reqId) {
    const h = pendingHttp[reqId];
    if (!h) return;
    delete pendingHttp[reqId];
    const raw = DB && DB.consumeHttpResult ? DB.consumeHttpResult(reqId) : "";
    try { h.resolve(raw ? JSON.parse(raw) : { ok: false, error: "空响应" }); } catch (e) { h.reject(e); }
  };

  async function probeNative(url, key, model) {
    const body = JSON.stringify({ model, max_tokens: 16, messages: [{ role: "user", content: "回复OK" }] });
    if (DB && typeof DB.httpPostAsync === "function") {
      const reqId = "p_" + Date.now();
      const res = await new Promise((resolve, reject) => {
        pendingHttp[reqId] = { resolve, reject };
        DB.httpPostAsync(reqId, url, key || "", body);
      });
      if (!res.ok) throw new Error(res.error || ("HTTP " + res.status));
      const js = JSON.parse(res.text || "{}");
      return js?.choices?.[0]?.message?.content?.trim() || "OK";
    }
    return "OK（本地连通）";
  }

  function okRes(data) {
    return new Response(JSON.stringify({ code: 0, message: "ok", data }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  function errRes(message, code = 1001) {
    return new Response(JSON.stringify({ code, message, data: null }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  window.fetch = async function (input, init = {}) {
    const urlStr = typeof input === "string" ? input : (input?.url || "");
    if (!urlStr.startsWith("/api/")) return origFetch(input, init);

    const method = (init.method || "GET").toUpperCase();
    let body = {};
    if (init.body && typeof init.body === "string") {
      try { body = JSON.parse(init.body); } catch (_) {}
    }
    const u = new URL(urlStr, "http://local");
    const path = u.pathname;
    const tISO = todayISO();

    try {
      // 登录校验
      if (path === "/api/auth/login" && method === "POST") {
        const accs = loadAccounts();
        const found = accs.find((a) => a.account === String(body.account || "").trim());
        if (!found || found.password !== String(body.password || "")) return errRes("账号或密码错误（默认 admin / admin123）", 1002);
        if (found.status === 0) return errRes("该账号已被禁用", 1003);
        const { password, ...pub } = found;
        return okRes({ token: "android-local-token", user: pub });
      }

      // 1. 数据看板
      if (path === "/api/admin/stats") {
        const accs = loadAccounts();
        const recs = kvGet("records", []);
        const chats = kvGet("sessions", []);
        const plan = kvGet("plan", null);
        const foods = loadFoods();
        const tags = loadTags();
        const tpls = loadTemplates();
        const fbs = kvGet("feedbacks", []);
        const ac = loadAiCfg();
        const mealDist = { 早: 0, 午: 0, 晚: 0, 加餐: 0 };
        recs.forEach((r) => { const m = r.meal || r.meal_type || "加餐"; mealDist[m] = (mealDist[m] || 0) + 1; });
        const trend = [-6, -5, -4, -3, -2, -1, 0].map((off) => {
          const d = isoShift(off);
          return {
            date: d.slice(5),
            records: recs.filter((r) => (r.date || tISO) === d).length,
            chats: chats.filter((s) => String(s.updated_at || "").startsWith(d)).length,
          };
        });
        return okRes({
          users: accs.length,
          records: recs.length,
          records_today: recs.filter((r) => (r.date || tISO) === tISO).length,
          chats: chats.length,
          chat_msgs: chats.reduce((a, s) => a + (s.messages?.length || 0), 0),
          plans: plan ? 1 : 0,
          foods: foods.filter((f) => f.enabled !== 0).length,
          tags: tags.filter((t) => t.enabled !== false).length,
          templates: tpls.length,
          feedbacks: fbs.length,
          feedbacks_open: fbs.filter((f) => !f.status).length,
          meal_dist: mealDist,
          trend,
          ai_status: {
            master_enabled: !!ac.master_enabled,
            active_vision_provider: ac.master_enabled ? "豆包视觉 (Ark)" : "已停用",
            vision_model: CFG.ark_model || "未配置",
            active_text_provider: ac.master_enabled ? "DeepSeek" : "已停用",
            model: CFG.text_model || "deepseek-chat",
            image_gen_ready: false,
            image_model: "Canvas 速绘滤镜",
          },
        });
      }

      // 2. AI 引擎配置与模板
      if (path === "/api/admin/ai-config") {
        let ac = loadAiCfg();
        if (method === "PUT") {
          if (body.ai_master_enabled !== undefined) ac.master_enabled = !!body.ai_master_enabled;
          if (body.vision_provider) ac.vision_provider = body.vision_provider;
          if (body.text_provider) ac.text_provider = body.text_provider;
          kvSet("ai_config", ac);
        }
        return okRes({
          master_enabled: !!ac.master_enabled,
          vision_provider_setting: ac.vision_provider || "ark",
          text_provider_setting: ac.text_provider || "deepseek",
          masked_keys: { ark: maskKey(CFG.ark_key), deepseek: maskKey(CFG.text_key), gemini: "未配置" },
          providers: {
            ark: { ready: !!CFG.ark_key, model: CFG.ark_model },
            deepseek: { ready: !!CFG.text_key, model: CFG.text_model },
            gemini: { has_key: false, model: "gemini-4-hydrogen", image_model: "gemini-nano-banana-2.1", proxy: "", base_url: "https://generativelanguage.googleapis.com" },
          },
        });
      }
      if (path === "/api/admin/ai-probe" && method === "POST") {
        const p = body.provider || "deepseek";
        if (p === "deepseek") {
          const reply = await probeNative(CFG.text_base + "/chat/completions", CFG.text_key, CFG.text_model);
          return okRes({ model: CFG.text_model, reply });
        }
        if (p === "ark") {
          const reply = await probeNative(CFG.ark_base + "/chat/completions", CFG.ark_key, CFG.ark_model);
          return okRes({ model: CFG.ark_model, reply });
        }
        return errRes("Android 独立版默认使用豆包视觉 + DeepSeek 双通道");
      }
      if (path === "/api/admin/templates") {
        const tpls = loadTemplates();
        if (method === "POST") {
          const nt = { id: Date.now(), ...body, updated_at: tISO };
          tpls.push(nt); kvSet("ai_templates", tpls); return okRes(nt);
        }
        return okRes(tpls);
      }
      if (path.startsWith("/api/admin/templates/") && method === "PUT") {
        const id = Number(path.split("/").pop());
        const tpls = loadTemplates();
        const t = tpls.find((x) => x.id === id);
        if (t) { Object.assign(t, body, { updated_at: tISO }); kvSet("ai_templates", tpls); }
        return okRes(t || {});
      }

      // 3. 内容审核（记录 & 咨询）
      if (path === "/api/admin/records") {
        const q = (u.searchParams.get("q") || "").trim();
        let recs = kvGet("records", []);
        return okRes(recs.map((r) => ({
          id: r.id, image_path: r.image_path, user: r.user || "admin", meal_type: r.meal || r.meal_type || "午",
          items: r.items || [], calories: r.calories || 0, protein: r.protein || 0,
          model: "AI 视觉/推理", record_time: (r.date || tISO) + " " + (r.time || "12:00"),
        })).filter((r) => !q || r.user.includes(q) || r.items.some((i) => (i.name || "").includes(q))));
      }
      if (path.startsWith("/api/admin/records/") && method === "DELETE") {
        const id = Number(path.split("/").pop());
        const recs = kvGet("records", []).filter((x) => x.id !== id);
        kvSet("records", recs); return okRes({});
      }
      if (path === "/api/admin/chats") {
        const q = (u.searchParams.get("q") || "").trim();
        const chats = kvGet("sessions", []);
        return okRes(chats.map((s) => ({
          id: s.id, user: s.user || "admin", title: s.title || "饮食咨询",
          msg_count: (s.messages || []).length, updated_at: s.updated_at || tISO,
        })).filter((s) => !q || s.user.includes(q) || s.title.includes(q)));
      }
      if (path.startsWith("/api/admin/chats/")) {
        const id = Number(path.split("/").pop());
        const chats = kvGet("sessions", []);
        if (method === "DELETE") {
          kvSet("sessions", chats.filter((x) => x.id !== id)); return okRes({});
        }
        const s = chats.find((x) => x.id === id);
        return okRes(s ? { title: s.title, messages: (s.messages || []).map((m) => ({ role: m.role, content: m.content, created_at: m.created_at || s.updated_at || tISO })) } : { title: "", messages: [] });
      }

      // 4. 用户管理
      if (path === "/api/admin/users") {
        const q = (u.searchParams.get("q") || "").trim();
        return okRes(loadAccounts().map(({ password, ...pub }) => pub).filter((x) => !q || x.account.includes(q) || (x.nickname || "").includes(q)));
      }
      if (path.startsWith("/api/admin/users/") && path.endsWith("/status") && method === "PATCH") {
        const id = Number(path.split("/")[4]);
        const accs = loadAccounts();
        const a = accs.find((x) => x.id === id);
        if (a) { a.status = Number(body.status); kvSet("accounts", accs); }
        return okRes({});
      }
      if (path.startsWith("/api/admin/users/") && path.endsWith("/reset-password") && method === "POST") {
        const id = Number(path.split("/")[4]);
        const accs = loadAccounts();
        const a = accs.find((x) => x.id === id);
        if (a && body.new_password) { a.password = String(body.new_password); kvSet("accounts", accs); }
        return okRes({});
      }

      // 5. 食物热量库
      if (path === "/api/admin/foods") {
        const foods = loadFoods();
        if (method === "POST") {
          const nf = { id: Date.now(), enabled: 1, ...body };
          foods.unshift(nf); kvSet("foods_catalog", foods); return okRes(nf);
        }
        const q = (u.searchParams.get("q") || "").trim();
        return okRes(foods.filter((f) => !q || f.name.includes(q) || (f.alias || "").includes(q) || (f.category || "").includes(q)));
      }
      if (path.startsWith("/api/admin/foods/")) {
        const id = Number(path.split("/").pop());
        const foods = loadFoods();
        const f = foods.find((x) => x.id === id);
        if (method === "DELETE" && f) { f.enabled = 0; kvSet("foods_catalog", foods); return okRes({}); }
        if (method === "PUT" && f) { Object.assign(f, body); kvSet("foods_catalog", foods); return okRes(f); }
      }

      // 6. 标签字典
      if (path === "/api/admin/tags") {
        const tags = loadTags();
        if (method === "POST") { const nt = { id: Date.now(), ...body }; tags.push(nt); kvSet("admin_tags", tags); return okRes(nt); }
        return okRes(tags);
      }
      if (path.startsWith("/api/admin/tags/")) {
        const id = Number(path.split("/").pop());
        let tags = loadTags();
        if (method === "DELETE") { kvSet("admin_tags", tags.filter((x) => x.id !== id)); return okRes({}); }
        const t = tags.find((x) => x.id === id);
        if (method === "PUT" && t) { Object.assign(t, body); kvSet("admin_tags", tags); return okRes(t); }
      }

      // 7. 反馈与更新记录
      if (path === "/api/admin/feedbacks") {
        const st = Number(u.searchParams.get("status") ?? -1);
        const fbs = kvGet("feedbacks", []);
        return okRes(st < 0 ? fbs : fbs.filter((f) => Number(f.status || 0) === st));
      }
      if (path.startsWith("/api/admin/feedbacks/") && method === "PUT") {
        const id = Number(path.split("/").pop());
        const fbs = kvGet("feedbacks", []);
        const f = fbs.find((x) => x.id === id);
        if (f) { f.status = Number(body.status); kvSet("feedbacks", fbs); }
        return okRes({});
      }
      if (path === "/api/admin/changelogs") {
        const logs = loadLogs();
        if (method === "POST") { const nl = { id: Date.now(), created_at: tISO, ...body }; logs.unshift(nl); kvSet("changelogs", logs); return okRes(nl); }
        return okRes(logs);
      }
      if (path.startsWith("/api/admin/changelogs/")) {
        const id = Number(path.split("/").pop());
        const logs = loadLogs();
        if (method === "DELETE") { kvSet("changelogs", logs.filter((x) => x.id !== id)); return okRes({}); }
        const r = logs.find((x) => x.id === id);
        if (method === "PUT" && r) { Object.assign(r, body); kvSet("changelogs", logs); return okRes(r); }
      }

      return okRes({});
    } catch (e) {
      return errRes(e.message || "本地管理接口执行失败", 3001);
    }
  };
})();
