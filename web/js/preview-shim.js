/* 永久静态预览站适配层（v0.9.0 · 遵循蓝图 H9 静态预览规范 & H1 AI 主体依赖铁律）
   仅在 GitHub Pages / Vercel / Cloudflare Pages / ?preview=1 静态托管环境下生效；
   本地 127.0.0.1 / 局域网后端运行时完全静默，100% 走真实 FastAPI + SQL Server + AI 通道。 */
(function () {
  const host = location.hostname || "";
  const isStaticHost =
    host.endsWith(".github.io") ||
    host.endsWith(".pages.dev") ||
    host.endsWith(".vercel.app") ||
    host.endsWith(".netlify.app") ||
    location.protocol === "file:" ||
    new URLSearchParams(location.search).get("preview") === "1";

  if (!isStaticHost || typeof API === "undefined") return;

  window.__STATIC_PREVIEW__ = true;

  // 自动填充静态预览演示账号，打开网址即可直接浏览全站 UI 与交互
  const demoUser = {
    id: 1, account: "demo", nickname: "演示用户", role: "user",
    height: 170, weight: 65.0, age: 22, goal: "减脂", phone: "",
  };
  API.setAuth("static-preview-token", demoUser);

  const today = (() => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  })();

  const isoShift = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };

  const FOODS = [
    { id: 1, name: "白米饭", alias: "米饭,大米", category: "主食", emoji: "🍚", unit: "碗", unit_weight: 150, kcal: 116, carbs: 25.9, protein: 2.6, fat: 0.3, gi: 83, is_hot: true },
    { id: 2, name: "糙米饭", alias: "全谷物,粗粮", category: "主食", emoji: "🌾", unit: "碗", unit_weight: 150, kcal: 111, carbs: 23.0, protein: 2.6, fat: 0.9, gi: 56, is_hot: true },
    { id: 3, name: "鸡胸肉", alias: "水煮鸡胸,煎鸡胸", category: "蛋白质", emoji: "🍗", unit: "块", unit_weight: 120, kcal: 133, carbs: 0.5, protein: 24.6, fat: 3.6, gi: 0, is_hot: true },
    { id: 4, name: "水煮蛋", alias: "鸡蛋,白煮蛋", category: "蛋白质", emoji: "🥚", unit: "个", unit_weight: 55, kcal: 144, carbs: 1.1, protein: 12.6, fat: 9.8, gi: 0, is_hot: true },
    { id: 5, name: "西兰花", alias: "绿花菜", category: "蔬菜", emoji: "🥦", unit: "份", unit_weight: 150, kcal: 34, carbs: 6.6, protein: 2.8, fat: 0.4, gi: 15, is_hot: true },
    { id: 6, name: "番茄炒蛋", alias: "西红柿炒鸡蛋", category: "家常菜", emoji: "🍅", unit: "份", unit_weight: 180, kcal: 102, carbs: 4.8, protein: 5.5, fat: 6.8, gi: 30, is_hot: true },
    { id: 7, name: "清蒸鲈鱼", alias: "鲈鱼,蒸鱼", category: "蛋白质", emoji: "🐟", unit: "份", unit_weight: 150, kcal: 105, carbs: 0.4, protein: 18.6, fat: 3.4, gi: 0, is_hot: true },
    { id: 8, name: "燕麦片", alias: "即食燕麦,麦片", category: "主食", emoji: "🥣", unit: "份", unit_weight: 45, kcal: 367, carbs: 61.6, protein: 15.0, fat: 6.7, gi: 55, is_hot: true },
    { id: 9, name: "牛腱子", alias: "卤牛肉,瘦牛肉", category: "蛋白质", emoji: "🥩", unit: "份", unit_weight: 100, kcal: 125, carbs: 0.2, protein: 21.8, fat: 3.8, gi: 0, is_hot: false },
    { id: 10, name: "拿铁咖啡", alias: "冰拿铁,咖啡", category: "饮品", emoji: "☕", unit: "杯", unit_weight: 350, kcal: 42, carbs: 4.6, protein: 2.4, fat: 1.6, gi: 35, is_hot: true },
    { id: 11, name: "无糖豆浆", alias: "纯豆浆", category: "饮品", emoji: "🥛", unit: "杯", unit_weight: 300, kcal: 31, carbs: 1.8, protein: 3.0, fat: 1.6, gi: 20, is_hot: false },
    { id: 12, name: "牛油果", alias: "鳄梨", category: "水果", emoji: "🥑", unit: "半个", unit_weight: 75, kcal: 160, carbs: 8.5, protein: 2.0, fat: 14.7, gi: 15, is_hot: false },
    { id: 13, name: "全麦吐司", alias: "全麦面包", category: "主食", emoji: "🍞", unit: "片", unit_weight: 40, kcal: 246, carbs: 44.0, protein: 9.2, fat: 3.4, gi: 51, is_hot: false },
    { id: 14, name: "蓝莓", alias: "浆果", category: "水果", emoji: "🫐", unit: "盒", unit_weight: 100, kcal: 57, carbs: 14.5, protein: 0.7, fat: 0.3, gi: 53, is_hot: false },
  ];

  const sampleRecords = [
    {
      id: 101, meal: "早", meal_type: "早", time: "08:15", date: today,
      image_path: null, calories: 342, carbs: 41.2, protein: 20.4, fat: 10.6,
      items: [
        { name: "燕麦片", portion: 45, unit: "克", calories: 165, carbs: 27.7, protein: 6.8, fat: 3.0 },
        { name: "水煮蛋", portion: 55, unit: "克", calories: 79, carbs: 0.6, protein: 6.9, fat: 5.4 },
        { name: "无糖豆浆", portion: 300, unit: "毫升", calories: 93, carbs: 5.4, protein: 9.0, fat: 4.8 },
      ],
      ai_meta: { health_score: 89 },
    },
    {
      id: 102, meal: "午", meal_type: "午", time: "12:25", date: today,
      image_path: "assets/meal-demo.jpg", calories: 396, carbs: 52.8, protein: 16.4, fat: 12.2,
      items: [
        { name: "白米饭", portion: 150, unit: "克", calories: 174, carbs: 38.9, protein: 3.9, fat: 0.5 },
        { name: "番茄炒蛋", portion: 175, unit: "克", calories: 180, carbs: 8.4, protein: 9.6, fat: 11.2 },
        { name: "青菜冬瓜汤", portion: 220, unit: "克", calories: 42, carbs: 5.5, protein: 2.9, fat: 0.5 },
      ],
      ai_meta: { health_score: 82 },
    },
  ];

  const samplePlan = {
    id: 1,
    title: "清爽高蛋白 7 天减脂食谱（静态预览）",
    goal: "减脂",
    target_kcal: 1650,
    model: "AI 智能引擎",
    created_at: today,
    summary: "静态预览模式展示示例结构；连接本地后端后，可由 AI 智能营养引擎按你的真实身体档案实时生成专属食谱与单餐换菜。",
    days: Array.from({ length: 7 }, (_, i) => ({
      day: i + 1,
      tag: ["高蛋白启动日", "低GI稳糖日", "轻盈控脂日", "高纤清爽日", "优质碳水日", "活力均衡日", "周末舒缓日"][i],
      kcal: 1620 + (i % 3) * 35,
      carbs: 175, protein: 112, fat: 48,
      meals: [
        { type: "早", meal: "早餐", emoji: "🥣", name: "燕麦水煮蛋豆浆", kcal: 380, items: ["即食燕麦 45g", "水煮蛋 1个", "无糖豆浆 250ml", "蓝莓 50g"], reason: "慢碳 + 优质蛋白，稳定上午血糖" },
        { type: "午", meal: "午餐", emoji: "🍱", name: "香煎鸡胸糙米时蔬碗", kcal: 560, items: ["鸡胸肉 150g", "糙米饭 150g", "西兰花 150g", "橄榄油 5g"], reason: "高蛋白低脂，午后饱腹感持久" },
        { type: "晚", meal: "晚餐", emoji: "🐟", name: "清蒸鲈鱼配蒜蓉菠菜", kcal: 460, items: ["清蒸鲈鱼 150g", "紫薯 120g", "蒜蓉菠菜 180g"], reason: "晚餐易消化低油，减轻夜间代谢负担" },
        { type: "加餐", meal: "加餐", emoji: "🥛", name: "无糖酸奶配坚果", kcal: 220, items: ["无糖希腊酸奶 150g", "每日坚果 15g"], reason: "补充钙质与不饱和脂肪酸" },
      ],
    })),
  };

  const previewSessions = [
    {
      id: 1,
      title: "今日饮食结构与晚餐建议",
      updated_at: today + " 12:30",
      messages: [
        { role: "user", content: "结合我今天吃过的食物，看看蛋白质和膳食纤维够不够？" },
        { role: "ai", content: "① 生活习惯分析：你今天早餐和午餐共摄入约 738 kcal，蛋白质 36.8g，整体偏清淡但晚餐建议再补充优质蛋白与深色绿叶菜。\n② 可执行建议：晚餐可选择清蒸鱼或鸡胸肉 120–150g，搭配蒜蓉西兰花或菠菜 200g，主食选半碗糙米或蒸红薯，睡前 3 小时结束进食。\n③ 风险提示：若出现持续胃肠不适或头晕乏力，请及时线下就医。\n\n本内容仅为生活参考，不能替代医生面诊，身体不适持续请及时就医。" },
      ],
    },
  ];
  let nextPreviewSid = 2;

  const origReq = API.req.bind(API);
  API.req = async function (path, opts = {}) {
    const method = (opts.method || "GET").toUpperCase();

    // 条形码查询在静态预览站可直接访问开源 Open Food Facts 公共 API
    if (path.startsWith("/api/foods/barcode/")) {
      const code = decodeURIComponent(path.split("/").pop());
      const url = `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_zh,brands,quantity,serving_size,image_front_small_url,nutriscore_grade,nova_group,nutriments,ingredients_text_zh,ingredients_text`;
      const r = await fetch(url);
      const js = await r.json();
      if (js.status !== 1 || !js.product) throw new Error("Open Food Facts 暂未收录条形码 " + code);
      const p = js.product, n = p.nutriments || {};
      const kcal = Number(n["energy-kcal_100g"] || (Number(n["energy-kj_100g"] || 0) / 4.184) || 0);
      return {
        barcode: code,
        name: p.product_name_zh || p.product_name || ("条码商品 " + code),
        brand: p.brands || "",
        quantity: p.quantity || "100g",
        image: p.image_front_small_url || "",
        nutriscore: (p.nutriscore_grade || "").toUpperCase(),
        nova_group: p.nova_group || null,
        nova_desc: p.nova_group ? `${p.nova_group} 级加工食品` : "",
        per_100g: {
          calories: Number(kcal.toFixed(1)),
          carbs: Number((n.carbohydrates_100g || 0).toFixed(1)),
          protein: Number((n.proteins_100g || 0).toFixed(1)),
          fat: Number((n.fat_100g || 0).toFixed(1)),
          sugar: Number((n.sugars_100g || 0).toFixed(1)),
          sodium_mg: Number(((n.sodium_100g || 0) * 1000).toFixed(0)),
          fiber: Number((n.fiber_100g || 0).toFixed(1)),
        },
        ingredients: (p.ingredients_text_zh || p.ingredients_text || "").slice(0, 260),
        source: "Open Food Facts 开源食品数据库（直连）",
      };
    }

    // 静态预览站允许交互体验「定制食谱」与「单餐换菜」的界面流程（明确标注为预览演示）
    if (path.startsWith("/api/plans/generate") && method === "POST") {
      const pref = (opts.body?.preferences || "家常快手、高蛋白").trim();
      const targetKcal = Number(opts.body?.target_kcal) || 1650;
      samplePlan.title = `${pref.slice(0, 12)} 7 天定制食谱（预览）`;
      samplePlan.target_kcal = targetKcal;
      samplePlan.preferences = pref;
      samplePlan.model = "AI 智能营养引擎";
      samplePlan.summary = `已按「${pref}」与每日约 ${targetKcal} kcal 目标刷新方案；在本地运行服务时将由 AI 实时动态生成专属 7 天食谱。`;
      return samplePlan;
    }
    if (path.includes("/swap-meal") && method === "POST") {
      const di = Number(opts.body?.day_index || 0);
      const mi = Number(opts.body?.meal_index || 0);
      const swapPool = [
        { emoji: "🍲", name: "番茄牛腩炖萝卜", kcal: 480, carbs: 36, protein: 32, fat: 14, items: ["牛腩 120g", "番茄 150g", "白萝卜 150g", "糙米饭 100g"], reason: "高蛋白暖胃低油搭配，热量精准贴合目标" },
        { emoji: "🥗", name: "鲜虾牛油果藜麦碗", kcal: 440, carbs: 38, protein: 28, fat: 16, items: ["去壳虾仁 130g", "熟藜麦 120g", "牛油果 50g", "生菜 100g"], reason: "优质蛋白 + 健康不饱和脂肪，饱腹感强" },
      ];
      const day = samplePlan.days[di];
      if (day && day.meals && day.meals[mi]) {
        const old = day.meals[mi];
        const rep = swapPool[(di + mi) % swapPool.length];
        day.meals[mi] = { ...old, ...rep, type: old.type, meal: old.meal };
      }
      return samplePlan;
    }

    if (path === "/api/chat/agent" && method === "POST") {
      const q = (opts.body?.content || "").trim();
      const steps = [];
      let mutated = false;
      const eaten = sampleRecords.reduce((a, r) => a + r.calories, 0);
      const remain = Math.max(0, 1700 + 210 - eaten);
      steps.push({
        step: 1, tool: "get_today_nutrition", args: {}, mutated: false,
        summary: `查询今日营养：已摄入 ${eaten} kcal，剩余预算 ${remain} kcal`,
      });
      if (/拿铁|记|吃/.test(q)) {
        sampleRecords.push({
          id: Date.now(), meal: "加餐", meal_type: "加餐", time: new Date().toTimeString().slice(0, 5),
          date: today, image_path: null, calories: 126, carbs: 14, protein: 7, fat: 4.5,
          items: [{ name: "无糖拿铁", portion: 300, unit: "毫升", calories: 126, carbs: 14, protein: 7, fat: 4.5 }],
        });
        mutated = true;
        steps.push({
          step: steps.length + 1, tool: "log_food_meal", args: { name: "无糖拿铁", meal_type: "加餐", calories: 126 }, mutated: true,
          summary: "写入今日加餐记录：无糖拿铁（126 kcal）",
        });
      }
      if (/喝水|饮水|ml/.test(q)) {
        const m = q.match(/(\d+)\s*ml/i);
        const addMl = m ? Number(m[1]) : 500;
        const hKey = "ha_health_1";
        const hh = JSON.parse(localStorage.getItem(hKey) || '{"water":{}}');
        hh.water = hh.water || {};
        hh.water[today] = Math.min(4000, Number(hh.water[today] || 1250) + addMl);
        localStorage.setItem(hKey, JSON.stringify(hh));
        mutated = true;
        steps.push({
          step: steps.length + 1, tool: "add_water_intake", args: { ml: addMl }, mutated: true,
          summary: `更新饮水记录：+${addMl} ml（今日累计 ${hh.water[today]} ml）`,
        });
      }
      if (/7\s*天|周|蛋白/.test(q)) {
        steps.push({
          step: steps.length + 1, tool: "get_weekly_summary", args: {}, mutated: false,
          summary: "汇总近 7 日数据：活跃 7 天，日均 1480 kcal，日均蛋白 89g",
        });
      }
      const reply = `已通过自主工具链为你完成查询与处理：\n• 今日最新剩余预算约 ${Math.max(0, 1700 + 210 - sampleRecords.reduce((a, r) => a + r.calories, 0))} kcal；\n${mutated ? "• 已自动同步更新到首页热量与体征卡片；\n" : ""}• 建议下一餐优先补充优质蛋白与深色绿叶菜，保持全天水分充足。\n\n本内容仅为生活参考，不能替代医生面诊，身体不适持续请及时就医。`;
      return { reply, steps, mutated };
    }

    if (path.startsWith("/api/chat/sessions/") && path.endsWith("/messages") && method === "POST") {
      const sid = Number(path.split("/")[4]);
      const sess = previewSessions.find((x) => x.id === sid) || previewSessions[0];
      const q = (opts.body?.content || "").trim();
      if (sess) {
        if (sess.title.startsWith("新对话") && q) sess.title = q.slice(0, 14);
        sess.updated_at = today + " " + new Date().toTimeString().slice(0, 5);
        sess.messages.push({ role: "user", content: q });
        const reply = `① 结合你的档案与今日饮食记录，针对「${q.slice(0, 20)}」的日常分析：建议关注三餐热量均衡与蛋白质摄入，避免单餐高油高糖。\n② 可执行改善方案：每餐先吃蔬菜和优质蛋白，主食替换为 1/3 粗粮杂豆；全天分次饮水 1800ml 以上，饭后轻松散步 15 分钟。\n③ 风险提示：若身体出现持续不适，请尽快前往正规医院面诊。\n\n（当前为静态预览站演示回复，本地运行将调用实时 AI 营养分析引擎）\n本内容仅为生活参考，不能替代医生面诊，身体不适持续请及时就医。`;
        sess.messages.push({ role: "ai", content: reply });
        return { reply, session: { id: sess.id, title: sess.title, updated_at: sess.updated_at } };
      }
    }

    // 严格遵守 H1：静态预览站不伪造视觉识别结果
    if (
      path.startsWith("/api/recognize") ||
      path.startsWith("/api/ai/fridge-cook") ||
      path.startsWith("/api/ai/food-compare") ||
      path.includes("/ai-refine") ||
      path.includes("/illustrate") ||
      path.includes("/comment") ||
      path.includes("/daily/insight") ||
      path.includes("/weekly/summary")
    ) {
      const err = new Error("当前为静态预览站（无后端服务器）。请在本地双击 start_server.bat 打开 http://127.0.0.1:8000/ 体验真实 AI 识图与对话。");
      err.code = 2002;
      throw err;
    }

    if (path === "/api/health") {
      return {
        master_enabled: true, vision_ready: true, text_ready: true, image_gen_ready: false,
        active_vision_provider: "vision", active_text_provider: "text",
        vision_provider_setting: "auto", text_provider_setting: "auto",
        model: "AI 智能引擎", vision_model: "AI 视觉引擎",
        providers: {
          ark: { ready: true, has_key: true, model: "AI 视觉识别引擎" },
          deepseek: { ready: true, has_key: true, model: "AI 智能营养引擎" },
        },
        recommendations: [],
      };
    }
    if (path === "/api/profile") {
      if (method === "PUT" && opts.body) Object.assign(demoUser, opts.body);
      return demoUser;
    }
    if (path.startsWith("/api/reports/daily")) {
      const total = sampleRecords.reduce((a, r) => ({
        calories: a.calories + r.calories, carbs: a.carbs + r.carbs,
        protein: a.protein + r.protein, fat: a.fat + r.fat,
      }), { calories: 0, carbs: 0, protein: 0, fat: 0 });
      const sumE = Math.max(1, total.carbs * 4 + total.protein * 4 + total.fat * 9);
      const meals = { 早: [], 午: [], 晚: [], 加餐: [] };
      sampleRecords.forEach((r) => (meals[r.meal] || meals["加餐"]).push(r));
      return {
        date: today, total, target_kcal: 1700, burn_kcal: 210, water_ml: 1250,
        remain_kcal: Math.max(0, 1700 + 210 - total.calories), net_kcal: total.calories - 210,
        count: sampleRecords.length, meals,
        macro_share: {
          carbs: Math.round(total.carbs * 4 / sumE * 100),
          protein: Math.round(total.protein * 4 / sumE * 100),
          fat: Math.round(total.fat * 9 / sumE * 100),
        },
        macro_targets: { carbs: 204, protein: 106, fat: 51 },
      };
    }
    if (path.startsWith("/api/reports/weekly")) {
      const days = [-6, -5, -4, -3, -2, -1, 0].map((off, idx) => ({
        date: isoShift(off),
        calories: [1520, 1680, 1490, 1740, 1610, 1580, 738][idx],
        carbs: [172, 188, 160, 195, 176, 170, 94][idx],
        protein: [92, 104, 88, 108, 98, 95, 37][idx],
        fat: [48, 52, 44, 55, 50, 46, 23][idx],
        count: idx === 6 ? 2 : 3,
      }));
      return {
        days, target_kcal: 1700, avg_calories: 1480,
        macro_avg: { carbs: 165, protein: 89, fat: 45 },
        meal_dist: { 早: 2450, 午: 3920, 晚: 3180, 加餐: 808 },
        recorded_days: 7, max_day: isoShift(-3),
      };
    }
    if (path.startsWith("/api/reports/heatmap")) {
      const days = Array.from({ length: 28 }, (_, i) => {
        const d = isoShift(i - 27);
        const lv = i > 20 ? 3 : (i % 5 === 0 ? 0 : (i % 4 === 0 ? 4 : (i % 3 === 0 ? 2 : 3)));
        return { date: d, calories: lv === 0 ? 0 : 1200 + lv * 160, count: lv === 0 ? 0 : 3, ratio: lv * 0.3, level: lv };
      });
      return {
        days, target_kcal: 1700, active_days: 22, on_target_days: 14, streak: 7, best_streak: 9, total_records: 58,
        overall_score: 86,
        radar: [
          { key: "cal", label: "热量平衡", score: 88 },
          { key: "pro", label: "蛋白充足", score: 84 },
          { key: "carb", label: "碳水均衡", score: 86 },
          { key: "fat", label: "控脂表现", score: 82 },
          { key: "reg", label: "饮食规律", score: 90 },
        ],
        badges: [
          { id: "first_meal", icon: "📸", name: "初次识食", desc: "完成第 1 次饮食记录", unlocked: true },
          { id: "streak3", icon: "🔥", name: "三日自律", desc: "连续记录饮食达 3 天", unlocked: true },
          { id: "protein_pro", icon: "💪", name: "蛋白达人", desc: "近7日蛋白评分 ≥ 75", unlocked: true },
          { id: "balance_master", icon: "⚖️", name: "黄金配比", desc: "热量精准达标 ≥ 3 天", unlocked: true },
          { id: "collector10", icon: "🌿", name: "食光档案", desc: "累计记录餐食 ≥ 10 笔", unlocked: true },
          { id: "radar80", icon: "🏆", name: "全能食神", desc: "五维综合分 ≥ 80", unlocked: true },
        ],
      };
    }
    if (path.startsWith("/api/foods/categories")) {
      const map = {};
      FOODS.forEach((f) => { map[f.category] = (map[f.category] || 0) + 1; });
      return Object.entries(map).map(([name, count]) => ({ name, count }));
    }
    if (path.startsWith("/api/foods/hot")) return FOODS.filter((f) => f.is_hot);
    if (path.startsWith("/api/foods")) {
      const u = new URL(path, "http://x");
      const q = (u.searchParams.get("q") || "").trim();
      const cat = (u.searchParams.get("category") || "").trim();
      return FOODS.filter((f) => (!cat || f.category === cat) && (!q || f.name.includes(q) || f.alias.includes(q)));
    }
    if (path === "/api/records" && method === "POST") {
      const items = opts.body?.items || [];
      const kcal = items.reduce((a, x) => a + Number(x.calories || 0), 0);
      const rec = {
        id: Date.now(), meal: opts.body?.meal_type || "加餐", meal_type: opts.body?.meal_type || "加餐",
        time: new Date().toTimeString().slice(0, 5), date: today, image_path: null, items,
        calories: kcal,
        carbs: items.reduce((a, x) => a + Number(x.carbs || 0), 0),
        protein: items.reduce((a, x) => a + Number(x.protein || 0), 0),
        fat: items.reduce((a, x) => a + Number(x.fat || 0), 0),
      };
      sampleRecords.push(rec);
      return rec;
    }
    if (path.startsWith("/api/records")) return sampleRecords;
    if (path.startsWith("/api/plans/current")) return samplePlan;
    if (path.startsWith("/api/plans")) return [samplePlan];
    if (path.startsWith("/api/collects")) return [];
    if (path === "/api/chat/sessions" && method === "POST") {
      const nowTime = new Date().toTimeString().slice(0, 5);
      const ns = {
        id: nextPreviewSid++,
        title: `新对话 · ${nowTime}`,
        updated_at: `${today} ${nowTime}`,
        messages: [],
      };
      previewSessions.unshift(ns);
      return { id: ns.id, title: ns.title, updated_at: ns.updated_at };
    }
    if (path.startsWith("/api/chat/sessions/") && method === "DELETE") {
      const sid = Number(path.split("/").pop());
      const idx = previewSessions.findIndex((x) => x.id === sid);
      if (idx >= 0) previewSessions.splice(idx, 1);
      return {};
    }
    if (path.startsWith("/api/chat/sessions/") && method === "GET") {
      const sid = Number(path.split("/").pop());
      const sess = previewSessions.find((x) => x.id === sid) || previewSessions[0];
      return sess
        ? { session: { id: sess.id, title: sess.title, updated_at: sess.updated_at }, messages: sess.messages }
        : { session: { id: 0, title: "新对话", updated_at: today }, messages: [] };
    }
    if (path === "/api/chat/sessions") {
      return previewSessions.map((x) => ({ id: x.id, title: x.title, updated_at: x.updated_at }));
    }
    if (path.startsWith("/api/health-state")) return { weights: [{ date: isoShift(-6), weight: 66.2 }, { date: today, weight: 65.0 }], targetWeight: 62.0, water: { [today]: 1250 }, exercises: {}, checkins: [today], fasting: { plan: "16:8", start: null } };
    if (path.startsWith("/api/changelogs")) {
      return [
        { id: 10, version: "v1.0.0", title: "清新青柠 1:1 移动端视觉重构、饮食公式卡、体重秤表盘、食物扭蛋机与 BMI 风险报告", type: "ui", content: "1. 1:1 还原清新青柠 + 纯白圆角卡片设计语言（手机端与电脑端深度适配）\n2. 新增首页「饮食&运动」热量公式卡、5 图标快捷栏、虚线拍照大按钮与圆形 7 日日历条\n3. 新增复古薄荷绿半圆体重秤仪表盘、围度身材记录、运动消耗食物趣味换算、每日健康习惯打卡与「食物扭蛋机」\n4. 报告页新增「现状分析」BMI 弧形仪表盘、易胖风险分级条与未来 8 周身材预测\n5. 用户端全面隐去底层 AI 模型厂商名，统一为产品级 AI 智能引擎标识", created_at: "2026-12-14" },
        { id: 9, version: "v0.9.0", title: "语音记餐、条形码查营养、科学代谢计算器与永久静态预览站", type: "feature", content: "1. 中文语音记餐\n2. 条形码扫码查营养与 NOVA 分级\n3. BMR/TDEE/DRI 科学代谢计算实验室\n4. AI 7天食谱智能买菜清单", created_at: "2026-12-11" },
      ];
    }
    return origReq(path, opts);
  };

  // 页面加载后注入蓝图 H9 要求的「静态预览」顶部提示条
  document.addEventListener("DOMContentLoaded", () => {
    const bar = document.createElement("div");
    bar.className = "preview-banner";
    bar.innerHTML = `
      <span>🌐 <b>静态预览模式（v0.9.0）</b> · 可自由体验 4 套主题、食物图鉴/PK、条形码查营养、科学代谢计算、买菜清单、五维雷达与海报生成；完整 AI 识图与对话请启动本地后端。</span>
      <a href="https://github.com/xumy55235-boop/ai-diet-advisor" target="_blank">查看 GitHub 仓库 ↗</a>`;
    document.body.prepend(bar);
  });
})();
