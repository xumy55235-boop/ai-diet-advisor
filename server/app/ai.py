# -*- coding: utf-8 -*-
"""统一多模型 AI 引擎（v0.7.0）：
支持三大模型生态协同与在线热切换：
1. 火山方舟 · 豆包视觉（Doubao Vision）—— 餐食图像识别（国内直连 trust_env=False）
2. DeepSeek（deepseek-chat / deepseek-reasoner）—— 饮食点评、食谱规划、健康咨询（国内直连 trust_env=False）
3. Google Gemini 4 全模态（gemini-4-hydrogen / neon / argon / carbon）—— 同时处理图像识别（含 2D 空间坐标）与文本生成
4. Google Gemini Nano Banana（gemini-nano-banana-2.1 / gemini-3-pro-image）—— AI 餐食手绘插画生成与图像重绘

铁律（H1）：当 AI 总开关关闭或对应通道未配置 Key 时，所有生成/识别能力直接抛 AIError(2002)，绝不返回固定假答案。
"""
import base64
import io
import json
import re
from typing import Optional, Tuple

import httpx
from PIL import Image

from . import config


class AIError(Exception):
    def __init__(self, code: int, message: str):
        self.code = code
        self.message = message
        super().__init__(message)


MODEL_RECOMMENDATIONS = [
    {
        "id": "gemini-4-hydrogen",
        "name": "Gemini 4 Hydrogen",
        "family": "Google Gemini 4 全模态",
        "roles": ["vision", "text"],
        "badge": "强烈推荐 · 图文一体极速",
        "desc": "1M 上下文全模态主力模型，同时处理餐食拍照识别（原生支持菜品 2D 空间坐标定位）与营养文本推理，将识别耗时从 30-90 秒缩短至 3-8 秒。",
    },
    {
        "id": "gemini-4-neon",
        "name": "Gemini 4 Neon",
        "family": "Google Gemini 4 全模态",
        "roles": ["vision", "text"],
        "badge": "高阶全模态推理",
        "desc": "前沿级智能与快速端到端任务完成能力，适合复杂中式混炒菜品识别、7 天个性化食谱定制与多轮营养师深度分析。",
    },
    {
        "id": "gemini-4-argon",
        "name": "Gemini 4 Argon",
        "family": "Google Gemini 4 全模态",
        "roles": ["vision", "text"],
        "badge": "高效结构化推理",
        "desc": "高性价比前沿推理模型，适合高频结构化 JSON 营养拆解与实时饮食洞察。",
    },
    {
        "id": "gemini-nano-banana-2.1",
        "name": "Nano Banana 2.1",
        "family": "Google Gemini 图像生成",
        "roles": ["image_gen"],
        "badge": "推荐 · AI 餐食插画",
        "desc": "Google 最新默认高效图像生成与对话式编辑模型，可将实拍餐食照片重绘为「植物学食物图鉴」水彩手绘插画卡。",
    },
    {
        "id": "gemini-3-pro-image",
        "name": "Nano Banana Pro (Gemini 3 Pro Image)",
        "family": "Google Gemini 图像生成",
        "roles": ["image_gen"],
        "badge": "旗舰精绘 · Nano Banana 3系",
        "desc": "高画质专业图像生成与编辑模型（Nano Banana Pro），适合生成高精度食谱封面与艺术化餐食图鉴。",
    },
    {
        "id": "ark-doubao-vision",
        "name": "豆包视觉 (火山方舟)",
        "family": "字节跳动 · 火山方舟",
        "roles": ["vision"],
        "badge": "国内直连 · 已就绪",
        "desc": "当前已配置真实 Key，无需代理即可稳定识别中式家常菜与分量，耗时约 30-90 秒。",
    },
    {
        "id": "deepseek-chat",
        "name": "DeepSeek-V3 (deepseek-chat)",
        "family": "DeepSeek 深度求索",
        "roles": ["text"],
        "badge": "国内直连 · 已就绪",
        "desc": "当前已配置真实 Key，中文营养点评、7 天食谱定制与生活习惯建议自然流畅。",
    },
]


def ark_ready() -> bool:
    return bool(config.AI_MASTER_ENABLED and config.ARK_API_KEY and config.ARK_VISION_MODEL)


def deepseek_ready() -> bool:
    return bool(config.AI_MASTER_ENABLED and config.TEXT_API_KEY and config.TEXT_MODEL)


def gemini_ready() -> bool:
    return bool(config.AI_MASTER_ENABLED and config.GEMINI_API_KEY and config.GEMINI_MODEL)


def nano_banana_ready() -> bool:
    return bool(config.AI_MASTER_ENABLED and config.GEMINI_API_KEY and config.GEMINI_IMAGE_MODEL)


def active_vision_provider(prefer: Optional[str] = None) -> str:
    if not config.AI_MASTER_ENABLED:
        return "none"
    p = (prefer or config.VISION_PROVIDER or "ark").lower()
    if p == "gemini" and gemini_ready():
        return "gemini"
    # 默认统一使用国内直连的火山方舟豆包视觉
    if ark_ready():
        return "ark"
    return "none"


def active_text_provider(prefer: Optional[str] = None) -> str:
    if not config.AI_MASTER_ENABLED:
        return "none"
    p = (prefer or config.TEXT_PROVIDER or "deepseek").lower()
    if p == "gemini" and gemini_ready():
        return "gemini"
    # 默认统一使用国内直连的 DeepSeek 文本模型
    if deepseek_ready():
        return "deepseek"
    return "none"


def vision_ready() -> bool:
    return active_vision_provider() != "none"


def text_ready() -> bool:
    return active_text_provider() != "none"


def status_summary() -> dict:
    vp = active_vision_provider()
    tp = active_text_provider()
    v_model = config.GEMINI_MODEL if vp == "gemini" else (config.ARK_VISION_MODEL if vp == "ark" else "")
    t_model = config.GEMINI_MODEL if tp == "gemini" else (config.TEXT_MODEL if tp == "deepseek" else "")
    return {
        "master_enabled": config.AI_MASTER_ENABLED,
        "vision_ready": vp != "none",
        "text_ready": tp != "none",
        "image_gen_ready": nano_banana_ready(),
        "active_vision_provider": vp,
        "active_text_provider": tp,
        "vision_provider_setting": config.VISION_PROVIDER,
        "text_provider_setting": config.TEXT_PROVIDER,
        "vision_model": v_model,
        "model": t_model,
        "image_model": config.GEMINI_IMAGE_MODEL if nano_banana_ready() else "",
        "providers": {
            "ark": {
                "ready": ark_ready(),
                "has_key": bool(config.ARK_API_KEY),
                "model": config.ARK_VISION_MODEL,
                "base_url": config.ARK_BASE_URL,
            },
            "deepseek": {
                "ready": deepseek_ready(),
                "has_key": bool(config.TEXT_API_KEY),
                "model": config.TEXT_MODEL,
                "base_url": config.TEXT_BASE_URL,
            },
            "gemini": {
                "ready": gemini_ready(),
                "image_ready": nano_banana_ready(),
                "has_key": bool(config.GEMINI_API_KEY),
                "model": config.GEMINI_MODEL,
                "image_model": config.GEMINI_IMAGE_MODEL,
                "base_url": config.GEMINI_BASE_URL,
                "proxy": config.GEMINI_PROXY,
                "use_system_proxy": config.GEMINI_USE_SYSTEM_PROXY,
            },
        },
        "recommendations": MODEL_RECOMMENDATIONS,
    }


def _require_master():
    if not config.AI_MASTER_ENABLED:
        raise AIError(2002, "AI 服务已关闭（H1 主体依赖保护：无 AI 时核心功能停用，不返回预设答案）")


def _post_openai_compat(base: str, key: str, payload: dict, timeout: float,
                        trust_env: bool = False, proxy: str = "") -> dict:
    url = base.rstrip("/") + "/chat/completions"
    headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
    client_kwargs = {"timeout": timeout, "trust_env": trust_env}
    if proxy:
        client_kwargs["proxy"] = proxy
        client_kwargs["trust_env"] = False
    try:
        with httpx.Client(**client_kwargs) as client:
            r = client.post(url, headers=headers, json=payload)
    except httpx.TimeoutException:
        raise AIError(2001, "AI 响应超时，请重试")
    except Exception as e:
        raise AIError(2002, "AI 服务连接失败：%s" % str(e)[:140])
    if r.status_code != 200:
        detail = r.text[:220]
        raise AIError(2002, "AI 服务返回异常（%d）：%s" % (r.status_code, detail))
    try:
        return r.json()
    except Exception:
        raise AIError(2002, "AI 返回内容无法解析")


def _gemini_is_openai_gateway() -> bool:
    b = config.GEMINI_BASE_URL.rstrip("/").lower()
    return b.endswith("/v1") or b.endswith("/openai") or "/v1/chat" in b


def _gemini_client_kwargs(timeout: float) -> dict:
    if config.GEMINI_PROXY:
        return {"timeout": timeout, "proxy": config.GEMINI_PROXY, "trust_env": False}
    if config.GEMINI_USE_SYSTEM_PROXY:
        # Windows 注册表 ProxyServer=127.0.0.1:PORT 会让 urllib 返回 https://127.0.0.1:PORT，
        # 导致 httpx 对本地 HTTP 代理发起 TLS 握手报错 WinError 10054；统一改用 http:// 隧道。
        import urllib.request
        proxies = urllib.request.getproxies()
        http_p = proxies.get("http") or proxies.get("https") or ""
        if http_p:
            if http_p.startswith("https://"):
                http_p = "http://" + http_p[len("https://"):]
            return {"timeout": timeout, "proxy": http_p, "trust_env": False}
    return {"timeout": timeout, "trust_env": False}


def _extract_interaction_outputs(js: dict) -> Tuple[str, Optional[Tuple[bytes, str]]]:
    """解析 Google Gemini Interactions API (v1 / v1beta) 返回的文本与图像。"""
    texts = []
    last_img = None
    for step in js.get("steps") or []:
        if step.get("type") == "model_output":
            for part in step.get("content") or []:
                ptype = part.get("type")
                if ptype == "text" and part.get("text"):
                    texts.append(part["text"])
                elif ptype == "image" and part.get("data"):
                    try:
                        raw = base64.b64decode(part["data"])
                        last_img = (raw, part.get("mime_type") or "image/png")
                    except Exception:
                        pass
    if not texts and isinstance(js.get("output_text"), str):
        texts.append(js["output_text"])
    return "\n".join(texts).strip(), last_img


def _call_gemini_interaction(model: str, input_items, system_instruction: str = "",
                             temperature: float = 0.3, max_tokens: int = 1800,
                             timeout: float = 90) -> Tuple[str, Optional[Tuple[bytes, str]]]:
    """优先调用 Google 官方 Interactions API (/v1/interactions，必要时自动回退 /v1beta/interactions)；
    若 GEMINI_BASE_URL 配置为 OpenAI 兼容网关，则自动以 OpenAI 兼容格式请求。"""
    _require_master()
    if not config.GEMINI_API_KEY:
        raise AIError(2002, "Gemini 服务未配置（缺少 GEMINI_API_KEY）")

    if _gemini_is_openai_gateway():
        messages = []
        if system_instruction:
            messages.append({"role": "system", "content": system_instruction})
        if isinstance(input_items, str):
            messages.append({"role": "user", "content": input_items})
        else:
            oai_parts = []
            for it in input_items:
                if it.get("type") == "text":
                    oai_parts.append({"type": "text", "text": it["text"]})
                elif it.get("type") == "image":
                    mime = it.get("mime_type") or "image/jpeg"
                    oai_parts.append({
                        "type": "image_url",
                        "image_url": {"url": f"data:{mime};base64,{it['data']}"},
                    })
            messages.append({"role": "user", "content": oai_parts})
        payload = {
            "model": model,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        js = _post_openai_compat(
            config.GEMINI_BASE_URL, config.GEMINI_API_KEY, payload, timeout,
            trust_env=config.GEMINI_USE_SYSTEM_PROXY, proxy=config.GEMINI_PROXY,
        )
        msg = js["choices"][0]["message"]
        content = msg.get("content") or ""
        return content.strip(), None

    base = config.GEMINI_BASE_URL.rstrip("/")
    headers = {
        "x-goog-api-key": config.GEMINI_API_KEY,
        "Content-Type": "application/json",
    }
    body = {
        "model": model,
        "input": input_items,
        "store": False,
        "generation_config": {
            "temperature": temperature,
            "max_output_tokens": max_tokens,
        },
    }
    if system_instruction:
        body["system_instruction"] = system_instruction

    kwargs = _gemini_client_kwargs(timeout)
    last_err = ""
    for ver in ("v1", "v1beta"):
        url = f"{base}/{ver}/interactions"
        try:
            with httpx.Client(**kwargs) as client:
                r = client.post(url, headers=headers, json=body)
        except httpx.TimeoutException:
            raise AIError(2001, "Gemini 响应超时，请检查网络或代理设置后重试")
        except Exception as e:
            raise AIError(2002, "Gemini 连接失败（如在国内网络请配置 GEMINI_PROXY）：%s" % str(e)[:140])
        if r.status_code == 200:
            try:
                js = r.json()
            except Exception:
                raise AIError(2002, "Gemini 返回内容无法解析")
            return _extract_interaction_outputs(js)
        last_err = f"({r.status_code}) {r.text[:220]}"
        # 若是 404/400 可能该模型位于 v1beta，继续尝试；若是 401/403 直接报密钥错误
        if r.status_code in (401, 403):
            break
    raise AIError(2002, "Gemini 服务返回异常：%s" % last_err)


def compress_image(data: bytes, max_side: int = 1024, quality: int = 85) -> bytes:
    im = Image.open(io.BytesIO(data)).convert("RGB")
    w, h = im.size
    scale = min(1.0, max_side / max(w, h))
    if scale < 1.0:
        im = im.resize((int(w * scale), int(h * scale)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def _extract_json(text: str) -> dict:
    s = (text or "").strip()
    s = re.sub(r"^```(json)?", "", s, flags=re.I).strip()
    s = re.sub(r"```$", "", s).strip()
    try:
        return json.loads(s)
    except Exception:
        i, j = s.find("{"), s.rfind("}")
        if i >= 0 and j > i:
            try:
                return json.loads(s[i:j + 1])
            except Exception:
                pass
    raise AIError(2002, "AI 返回格式不符合 JSON 约定")


VISION_SYSTEM = (
    "你是专业的饮食图像识别与营养估算助手。只输出一个严格合法的 JSON 对象，不要输出 Markdown 代码块、解释或多余文字。\n"
    "JSON 结构：\n"
    "{\n"
    "  \"dish_title\": \"本餐整体名称（如：番茄炒蛋配白米饭家常餐）\",\n"
    "  \"health_score\": 0到100的营养均衡评分整数,\n"
    "  \"quick_take\": \"35字以内的一句话营养闪评\",\n"
    "  \"foods\": [\n"
    "    {\n"
    "      \"name\": \"食物名\",\n"
    "      \"portion\": 克数数字,\n"
    "      \"unit\": \"克\",\n"
    "      \"calories\": 千卡数字,\n"
    "      \"carbs\": 碳水克数,\n"
    "      \"protein\": 蛋白质克数,\n"
    "      \"fat\": 脂肪克数,\n"
    "      \"fiber\": 膳食纤维克数,\n"
    "      \"sodium\": 钠毫克数,\n"
    "      \"gi_level\": \"低GI\" 或 \"中GI\" 或 \"高GI\",\n"
    "      \"health_tag\": \"4字以内标签，如 优质蛋白 / 精制碳水 / 高纤时蔬 / 少喝控糖\",\n"
    "      \"confidence\": 0到1小数,\n"
    "      \"box_2d\": [ymin, xmin, ymax, xmax]\n"
    "    }\n"
    "  ],\n"
    "  \"total\": {\"calories\": 数字, \"carbs\": 数字, \"protein\": 数字, \"fat\": 数字, \"fiber\": 数字, \"sodium\": 数字},\n"
    "  \"note\": \"AI 估算，仅供参考\"\n"
    "}\n"
    "要求：1. 识别图中所有可食用食物（含汤里的配菜、饮品）；按中国常见家常菜命名；"
    "2. box_2d 使用 0 到 1000 的归一化整数坐标 [ymin, xmin, ymax, xmax] 标出该食物在图中的位置；"
    "3. 分量按图中可见体积与器皿比例估算克数，营养值按每 100 克常识换算到该分量，保留 1 位小数；"
    "4. 无法确认的食物绝不编造，若图中无任何食物则 foods 返回空数组 []。"
)

DEFAULT_ANCHORS = [
    (24, 24),
    (74, 38),
    (28, 72),
    (72, 74),
    (50, 22),
    (50, 78),
]


def _compute_anchor(box, idx: int) -> Tuple[float, float]:
    if isinstance(box, (list, tuple)) and len(box) == 4:
        try:
            ymin, xmin, ymax, xmax = [float(x) for x in box]
            max_v = max(ymin, xmin, ymax, xmax)
            if max_v <= 1.05:
                cx, cy = (xmin + xmax) / 2 * 100, (ymin + ymax) / 2 * 100
            elif max_v <= 100.5:
                cx, cy = (xmin + xmax) / 2, (ymin + ymax) / 2
            else:
                cx, cy = (xmin + xmax) / 20.0, (ymin + ymax) / 20.0
            cx = max(14.0, min(86.0, round(cx, 1)))
            cy = max(14.0, min(82.0, round(cy, 1)))
            return cx, cy
        except Exception:
            pass
    return DEFAULT_ANCHORS[idx % len(DEFAULT_ANCHORS)]


def _normalize_food_result(obj: dict, model_name: str, provider_name: str) -> dict:
    foods = obj.get("foods") or []
    if not isinstance(foods, list) or not foods:
        raise AIError(2002, "AI 未识别到有效食物，请换一张更清晰的餐食图片或补充描述")

    sum_totals = {"calories": 0.0, "carbs": 0.0, "protein": 0.0, "fat": 0.0, "fiber": 0.0, "sodium": 0.0}
    for idx, f in enumerate(foods):
        for k in ("calories", "carbs", "protein", "fat", "portion", "fiber", "sodium"):
            try:
                f[k] = round(float(f.get(k, 0) or 0), 1)
            except Exception:
                f[k] = 0.0
        if f["portion"] <= 0:
            f["portion"] = 100.0
        f["unit"] = f.get("unit") or "克"
        f["gi_level"] = f.get("gi_level") or ""
        f["health_tag"] = f.get("health_tag") or ""
        try:
            f["confidence"] = round(float(f.get("confidence", 0.88)), 2)
        except Exception:
            f["confidence"] = 0.88
        ax, ay = _compute_anchor(f.get("box_2d"), idx)
        f["anchor_x"], f["anchor_y"] = ax, ay
        for tk in sum_totals:
            sum_totals[tk] += f.get(tk, 0.0)

    total = obj.get("total") or {}
    for k in sum_totals:
        try:
            val = float(total.get(k, 0) or 0)
            total[k] = round(val if val > 0 else sum_totals[k], 1)
        except Exception:
            total[k] = round(sum_totals[k], 1)

    try:
        score = int(obj.get("health_score") or 0)
    except Exception:
        score = 0
    if score <= 0:
        score = 80

    obj["dish_title"] = (obj.get("dish_title") or "、".join(f.get("name", "") for f in foods[:3])).strip()[:60]
    obj["health_score"] = max(20, min(99, score))
    obj["quick_take"] = (obj.get("quick_take") or "营养估算已完成，可按实际进食分量微调。").strip()
    obj["total"] = total
    obj["note"] = obj.get("note") or "AI 估算，仅供参考"
    obj["_model"] = model_name
    obj["_provider"] = provider_name
    return obj


def recognize(image_bytes: bytes, provider: Optional[str] = None) -> dict:
    """核心功能 01：拍照/上传图片 → 多模态视觉 AI 拆解菜品、克数、热量、营养素与 AR 坐标。"""
    _require_master()
    vp = active_vision_provider(provider)
    if vp == "none":
        if provider == "gemini":
            raise AIError(2002, "Gemini 视觉通道未配置（请先填写 GEMINI_API_KEY）")
        raise AIError(2002, "视觉 AI 服务未配置或已停用（缺少可用视觉模型 Key）")

    raw = compress_image(image_bytes)
    b64 = base64.b64encode(raw).decode()

    if vp == "gemini":
        content, _ = _call_gemini_interaction(
            model=config.GEMINI_MODEL,
            system_instruction=VISION_SYSTEM,
            input_items=[
                {"type": "text", "text": "请识别这张餐食照片中的全部食物、分量、营养素与 2D 位置坐标，严格按 JSON 输出。"},
                {"type": "image", "data": b64, "mime_type": "image/jpeg"},
            ],
            temperature=0.2,
            max_tokens=2200,
            timeout=config.VISION_TIMEOUT,
        )
        obj = _extract_json(content)
        return _normalize_food_result(obj, config.GEMINI_MODEL, "gemini")

    # 火山方舟 / 豆包视觉（保持 trust_env=False 直连）
    payload = {
        "model": config.ARK_VISION_MODEL,
        "temperature": 0.2,
        "messages": [
            {"role": "system", "content": VISION_SYSTEM},
            {"role": "user", "content": [
                {"type": "text", "text": "识别这张图片里的食物，并按约定 JSON 输出（含 box_2d 位置与营养素）。"},
                {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + b64}},
            ]},
        ],
    }
    js = _post_openai_compat(
        config.ARK_BASE_URL, config.ARK_API_KEY, payload, config.VISION_TIMEOUT, trust_env=False
    )
    content = js["choices"][0]["message"]["content"]
    obj = _extract_json(content)
    return _normalize_food_result(obj, config.ARK_VISION_MODEL, "ark")


def _text_chat_with_meta(system: str, user: str, temperature: float = 0.6,
                         max_tokens: int = 1400, provider: Optional[str] = None,
                         timeout: float = 75) -> Tuple[str, str, str]:
    _require_master()
    tp = active_text_provider(provider)
    if tp == "none":
        if provider == "gemini":
            raise AIError(2002, "Gemini 文本通道未配置（请先填写 GEMINI_API_KEY）")
        raise AIError(2002, "文本 AI 服务未配置或已停用（缺少 TEXT_API_KEY / GEMINI_API_KEY）")

    if tp == "gemini":
        text, _ = _call_gemini_interaction(
            model=config.GEMINI_MODEL,
            system_instruction=system,
            input_items=user,
            temperature=temperature,
            max_tokens=max_tokens,
            timeout=timeout,
        )
        if not text:
            raise AIError(2002, "Gemini 返回内容为空")
        return text.strip(), config.GEMINI_MODEL, "gemini"

    payload = {
        "model": config.TEXT_MODEL,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
    js = _post_openai_compat(config.TEXT_BASE_URL, config.TEXT_API_KEY, payload, timeout, trust_env=False)
    return js["choices"][0]["message"]["content"].strip(), config.TEXT_MODEL, "deepseek"


def _text_chat(system: str, user: str, temperature: float = 0.6, max_tokens: int = 1400,
               provider: Optional[str] = None) -> str:
    text, _, _ = _text_chat_with_meta(system, user, temperature=temperature, max_tokens=max_tokens, provider=provider)
    return text


def recognize_text(description: str, provider: Optional[str] = None) -> dict:
    """AI 自然语言描述记餐：没拍照时输入一句话（如“半碗米饭+番茄炒蛋+一杯无糖豆浆”），由 AI 拆解食物与营养。"""
    sys_prompt = (
        "你是专业的饮食营养估算助手。请根据用户的自然语言用餐描述，拆解出每一项食物、估算常见克数并计算三大营养素与热量。"
        "只输出一个严格合法的 JSON 对象，不要输出 Markdown 代码块或任何额外解释。\n"
        "JSON 结构：{\"dish_title\":\"本餐名称\",\"health_score\":80,\"quick_take\":\"35字内一句话营养闪评\","
        "\"foods\":[{\"name\":\"食物名\",\"portion\":克数,\"unit\":\"克\",\"calories\":千卡,\"carbs\":碳水g,"
        "\"protein\":蛋白质g,\"fat\":脂肪g,\"fiber\":膳食纤维g,\"sodium\":钠mg,\"gi_level\":\"低GI/中GI/高GI\","
        "\"health_tag\":\"4字标签\",\"confidence\":0.9}],\"total\":{\"calories\":0,\"carbs\":0,\"protein\":0,\"fat\":0},"
        "\"note\":\"AI 文本估算，仅供参考\"}\n"
        "若用户输入完全无关饮食或不含任何食物，foods 返回空数组 []。"
    )
    raw_text, model_name, prov = _text_chat_with_meta(
        sys_prompt, f"用户用餐描述：{description}", temperature=0.2, max_tokens=1500, provider=provider
    )
    obj = _extract_json(raw_text)
    return _normalize_food_result(obj, model_name, prov)


def refine_record_with_ai(current_items: list, instruction: str, provider: Optional[str] = None) -> dict:
    """AI 对话式微调本餐：在识别结果基础上按用户补充说明（如“米饭只吃了半碗，汤里还有50g瘦肉”）智能修正。"""
    sys_prompt = (
        "你是专业的饮食记录修正助手。用户已经通过拍照识别得到了一份当前食物 JSON 列表，现在用自然语言提出修正或补充（例如只吃了一半、漏识了某道菜、无糖/少油烹饪等）。"
        "请基于原有列表与用户补充说明，输出修正后的完整 JSON 对象（严禁输出代码块或多余解释）：\n"
        "{\"dish_title\":\"修正后本餐名称\",\"health_score\":82,\"quick_take\":\"35字内更新后的一句话营养闪评\","
        "\"foods\":[{\"name\":\"食物名\",\"portion\":克数,\"unit\":\"克\",\"calories\":千卡,\"carbs\":碳水g,"
        "\"protein\":蛋白质g,\"fat\":脂肪g,\"fiber\":膳食纤维g,\"sodium\":钠mg,\"gi_level\":\"低GI/中GI/高GI\","
        "\"health_tag\":\"4字标签\",\"confidence\":0.92,\"box_2d\":[ymin,xmin,ymax,xmax]}],"
        "\"total\":{\"calories\":0,\"carbs\":0,\"protein\":0,\"fat\":0},\"note\":\"AI 对话微调估算，仅供参考\"}\n"
        "注意保留原有未改动菜品的 box_2d 坐标（若有）。"
    )
    user_msg = (
        f"当前食物列表 JSON：{json.dumps(current_items, ensure_ascii=False)}\n"
        f"用户修正说明：{instruction}"
    )
    raw_text, model_name, prov = _text_chat_with_meta(
        sys_prompt, user_msg, temperature=0.2, max_tokens=1600, provider=provider
    )
    obj = _extract_json(raw_text)
    return _normalize_food_result(obj, model_name, prov)


def generate_meal_illustration(image_bytes: Optional[bytes], dish_summary: str) -> Tuple[bytes, str, str]:
    """调用 Google Gemini Nano Banana (gemini-nano-banana-2.1 / gemini-3-pro-image) 生成植物学手绘餐食插画。"""
    _require_master()
    if not nano_banana_ready():
        raise AIError(
            2002,
            "Nano Banana 图像生成未就绪：请先在「AI 引擎设置」或 server/.env 中配置 GEMINI_API_KEY",
        )
    prompt = (
        f"Create a warm, editorial botanical food-atlas watercolor and ink illustration of this Chinese meal: {dish_summary}. "
        "Style: cream handmade paper background (#fbf7ef), delicate pine-green and warm sepia ink linework, "
        "appetizing soft gouache colors, clean top-down editorial food book aesthetic, no garbled text."
    )
    inputs = [{"type": "text", "text": prompt}]
    if image_bytes:
        compressed = compress_image(image_bytes, max_side=768, quality=85)
        inputs.append({
            "type": "image",
            "data": base64.b64encode(compressed).decode(),
            "mime_type": "image/jpeg",
        })
    _, img_out = _call_gemini_interaction(
        model=config.GEMINI_IMAGE_MODEL,
        input_items=inputs,
        temperature=0.6,
        max_tokens=1024,
        timeout=120,
    )
    if not img_out:
        raise AIError(2002, "Nano Banana 未返回图像数据，请确认当前模型支持图像输出（推荐 gemini-nano-banana-2.1）")
    raw_bytes, mime = img_out
    return raw_bytes, mime, config.GEMINI_IMAGE_MODEL


def generate_meal_plan(system: str, user_prompt: str, provider: Optional[str] = None) -> Tuple[dict, str]:
    raw_text, model_name, _ = _text_chat_with_meta(
        system, user_prompt, temperature=0.5, max_tokens=3600, provider=provider, timeout=110
    )
    obj = _extract_json(raw_text)
    days = obj.get("days") or []
    if not isinstance(days, list) or len(days) < 1:
        raise AIError(2002, "AI 生成的食谱结构不完整，请重试")
    for idx, d in enumerate(days):
        d["day"] = idx + 1
        d["tag"] = d.get("tag") or f"均衡第{idx + 1}天"
        meals = d.get("meals") or []
        for m in meals:
            m["type"] = m.get("type") if m.get("type") in ("早", "午", "晚", "加餐") else "午"
            m["meal"] = m.get("meal") or ("加餐" if m["type"] == "加餐" else m["type"] + "餐")
            m["emoji"] = m.get("emoji") or "🥗"
            m["kcal"] = int(round(float(m.get("kcal") or 350)))
            m["carbs"] = round(float(m.get("carbs") or round(m["kcal"] * 0.45 / 4, 1)), 1)
            m["protein"] = round(float(m.get("protein") or round(m["kcal"] * 0.28 / 4, 1)), 1)
            m["fat"] = round(float(m.get("fat") or round(m["kcal"] * 0.27 / 9, 1)), 1)
            m["items"] = m.get("items") if isinstance(m.get("items"), list) else [str(m.get("name", "健康餐"))]
            m["reason"] = m.get("reason") or ""
        d["kcal"] = int(sum(m["kcal"] for m in meals)) or int(d.get("kcal") or 1450)
        d["carbs"] = int(round(sum(m["carbs"] for m in meals)))
        d["protein"] = int(round(sum(m["protein"] for m in meals)))
        d["fat"] = int(round(sum(m["fat"] for m in meals)))
    summary = (obj.get("summary") or "按个人档案与营养目标量身定制。").strip()
    if config.DIET_FOOTER not in summary:
        summary = summary.rstrip() + " " + config.DIET_FOOTER
    obj["summary"] = summary
    return obj, model_name


def swap_plan_meal(profile_text: str, day_tag: str, old_meal: dict, preference: str,
                   provider: Optional[str] = None) -> Tuple[dict, str]:
    sys_prompt = (
        "你是专业的营养配餐助手，不做医疗诊断。请将用户食谱中的指定单餐替换为另一道热量相近（误差±60千卡内）、"
        "符合中国日常饮食习惯且满足用户换菜要求的新餐食。只输出一个 JSON 对象，不要代码块：\n"
        "{\"type\":\"早/午/晚/加餐\",\"meal\":\"早餐/午餐/晚餐/加餐\",\"emoji\":\"🍲\",\"name\":\"新餐名\","
        "\"kcal\":整数,\"carbs\":碳水克数,\"protein\":蛋白克数,\"fat\":脂肪克数,"
        "\"items\":[\"食材1 克数\",\"食材2 克数\"],\"reason\":\"30字以内替换理由\"}"
    )
    user_msg = (
        f"用户档案：{profile_text}\n当日主题：{day_tag}\n"
        f"原餐食：{json.dumps(old_meal, ensure_ascii=False)}\n"
        f"换菜要求：{preference or '换一道口味不同、食材易得的家常搭配'}"
    )
    raw_text, model_name, _ = _text_chat_with_meta(
        sys_prompt, user_msg, temperature=0.65, max_tokens=700, provider=provider
    )
    m = _extract_json(raw_text)
    m["type"] = old_meal.get("type", "午")
    m["meal"] = old_meal.get("meal", "午餐")
    m["emoji"] = m.get("emoji") or "🥗"
    m["kcal"] = int(round(float(m.get("kcal") or old_meal.get("kcal") or 400)))
    m["carbs"] = round(float(m.get("carbs") or round(m["kcal"] * 0.45 / 4, 1)), 1)
    m["protein"] = round(float(m.get("protein") or round(m["kcal"] * 0.28 / 4, 1)), 1)
    m["fat"] = round(float(m.get("fat") or round(m["kcal"] * 0.27 / 9, 1)), 1)
    if not isinstance(m.get("items"), list) or not m["items"]:
        m["items"] = [m.get("name", "均衡搭配餐")]
    return m, model_name


def generate_daily_insight(system: str, user_prompt: str, provider: Optional[str] = None) -> Tuple[dict, str]:
    raw_text, model_name, _ = _text_chat_with_meta(
        system, user_prompt, temperature=0.5, max_tokens=900, provider=provider
    )
    obj = _extract_json(raw_text)
    obj["disclaimer"] = config.DIET_FOOTER
    obj["model"] = model_name
    return obj, model_name


def _split_comment(text: str) -> Tuple[str, str]:
    """把三段式点评拆成 comment / suggestion 两段写入数据库。"""
    body = text.replace(config.DIET_FOOTER, "").strip()
    idx = max(body.rfind("③"), body.rfind("3."), body.rfind("三、"))
    if idx > 0:
        return body[:idx].strip(), body[idx:].strip()
    half = len(body) // 2
    return body[:half].strip(), body[half:].strip()


def diet_comment(system: str, user: str, provider: Optional[str] = None) -> Tuple[str, str, str]:
    text, model_name, _ = _text_chat_with_meta(
        system, user, temperature=0.6, max_tokens=950, provider=provider
    )
    if config.DIET_FOOTER not in text:
        text = text.rstrip() + "\n" + config.DIET_FOOTER
    c, s = _split_comment(text)
    return c, s, model_name


BANNED_PATTERNS = [
    r"(确诊|诊断为)", r"(服用|口服|剂量|毫克|mg|片/次|每日\s*\d+\s*次)",
    r"(阿司匹林|布洛芬|对乙酰氨基酚|抗生素|头孢|阿莫西林|二甲双胍|奥美拉唑|洛索洛芬)",
]


def safe_guard(reply: str) -> Tuple[str, bool]:
    """命中医疗越界表述时改写为安全回答。"""
    hit = any(re.search(p, reply) for p in BANNED_PATTERNS)
    if hit:
        return (
            "你描述的情况我无法做医学判断，也不提供药品与剂量建议。\n\n"
            "① 生活习惯层面：可以先回顾最近的饮食规律、睡眠时长、饮水量与久坐情况，看是否有明显变化；\n"
            "② 可执行的调整：规律三餐、减少高油高糖、每天补水 1500 毫升以上、每坐 1 小时起身活动 5 分钟；\n"
            "③ 风险提示：若不适持续或加重，请尽快到正规医院就诊，由医生面诊判断。\n\n" + config.DISCLAIMER,
            True,
        )
    if config.DISCLAIMER not in reply:
        reply = reply.rstrip() + "\n\n" + config.DISCLAIMER
    return reply, False


def health_chat(system: str, user: str, provider: Optional[str] = None) -> str:
    text = _text_chat(system, user, temperature=0.7, max_tokens=1200, provider=provider)
    fixed, _ = safe_guard(text)
    return fixed


def probe_provider(target: str) -> dict:
    """管理后台与设置页的一键连通性自检。"""
    t = (target or "").lower()
    if t == "deepseek":
        if not config.TEXT_API_KEY:
            raise AIError(2002, "未配置 DeepSeek Key")
        reply, model, _ = _text_chat_with_meta(
            "你只回复 OK 两个字母。", "连通性测试", temperature=0.0, max_tokens=16, provider="deepseek", timeout=20
        )
        return {"provider": "deepseek", "model": model, "reply": reply[:40]}
    if t == "gemini":
        if not config.GEMINI_API_KEY:
            raise AIError(2002, "未配置 GEMINI_API_KEY")
        reply, _ = _call_gemini_interaction(
            model=config.GEMINI_MODEL,
            input_items="请只回复：Gemini 4 已连通",
            temperature=0.0,
            max_tokens=32,
            timeout=25,
        )
        return {"provider": "gemini", "model": config.GEMINI_MODEL, "reply": reply[:60]}
    if t == "ark":
        if not config.ARK_API_KEY or not config.ARK_VISION_MODEL:
            raise AIError(2002, "未配置火山方舟豆包视觉 Key 或模型 ID")
        payload = {
            "model": config.ARK_VISION_MODEL,
            "max_tokens": 20,
            "messages": [{"role": "user", "content": "请只回复：豆包已连通"}],
        }
        js = _post_openai_compat(config.ARK_BASE_URL, config.ARK_API_KEY, payload, 25, trust_env=False)
        reply = js["choices"][0]["message"]["content"].strip()
        return {"provider": "ark", "model": config.ARK_VISION_MODEL, "reply": reply[:60]}
    raise AIError(1001, "未知测试通道：%s" % target)


# ---------------- v0.8.0 新增 AI 能力：配料表红绿灯扫描 / 冰箱余额配餐 / 食物对比 PK ----------------

LABEL_VISION_SYSTEM = (
    "你是专业食品营养成分表与配料表视觉解读助手。请仔细识别图片中的包装食品营养成分表和配料表，"
    "若图片不是包装食品或模糊无法辨认，也请尽最大努力提取可见信息并在 summary 说明。"
    "注意：只做营养与配料层面的生活参考，不做医疗诊断，不提及药物。"
    "严格只输出合法 JSON（不要 Markdown 包裹），字段如下：\n"
    '{"product_name":"食品名称","brand":"品牌或空","serving_size_g":100,"serving_desc":"每100克/每份35克",'
    '"per_100g":{"calories":380,"protein":8.5,"fat":12.0,"carbs":58.0,"sugar":18.0,"sodium_mg":420,"fiber":3.2},'
    '"nutri_grade":"C","score":62,'
    '"traffic_lights":{"energy":"中","sugar":"高","fat":"中","sodium":"中"},'
    '"highlights":["蛋白质含量尚可","含膳食纤维"],'
    '"risk_flags":[{"name":"白砂糖/果葡糖浆","level":"warn","reason":"排在配料表前三位，添加糖偏高"}],'
    '"advice":"减脂期建议控制在半份以内，搭配无糖茶饮或蛋白食物。",'
    '"note":"AI 视觉识别与营养估算，仅供参考"}'
)


def recognize_nutrition_label(image_bytes: bytes, profile_text: str = "", provider: Optional[str] = None) -> dict:
    """v0.8.0：AI 包装食品配料表 / 营养成分表红绿灯扫描仪。"""
    _require_master()
    vp = active_vision_provider(provider)
    if vp == "none":
        raise AIError(2002, "视觉 AI 服务未配置或已停用，无法扫描配料表")

    raw = compress_image(image_bytes, max_side=1280, quality=88)
    b64 = base64.b64encode(raw).decode()
    user_txt = "请识别图中食品的营养成分表与配料表，按 JSON 返回 Nutri-Score(A-E)、红绿灯评级与风险配料。"
    if profile_text:
        user_txt += f"\n结合用户档案给出针对性建议：{profile_text}"

    if vp == "gemini":
        content, _ = _call_gemini_interaction(
            model=config.GEMINI_MODEL,
            system_instruction=LABEL_VISION_SYSTEM,
            input_items=[
                {"type": "text", "text": user_txt},
                {"type": "image", "data": b64, "mime_type": "image/jpeg"},
            ],
            temperature=0.2,
            max_tokens=1800,
            timeout=config.VISION_TIMEOUT,
        )
        model_name, prov = config.GEMINI_MODEL, "gemini"
    else:
        payload = {
            "model": config.ARK_VISION_MODEL,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": LABEL_VISION_SYSTEM},
                {"role": "user", "content": [
                    {"type": "text", "text": user_txt},
                    {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + b64}},
                ]},
            ],
        }
        js = _post_openai_compat(
            config.ARK_BASE_URL, config.ARK_API_KEY, payload, config.VISION_TIMEOUT, trust_env=False
        )
        content = js["choices"][0]["message"]["content"]
        model_name, prov = config.ARK_VISION_MODEL, "ark"

    obj = _extract_json(content)
    p100 = obj.get("per_100g") or {}
    # 若仅给出 kJ 则换算 kcal（1 kcal ≈ 4.184 kJ）
    cal = float(p100.get("calories") or 0)
    if cal > 1200 and cal < 4000 and not p100.get("is_kcal_confirmed"):
        cal = round(cal / 4.184, 1)
    serving_g = max(10.0, float(obj.get("serving_size_g") or 100))
    grade = str(obj.get("nutri_grade") or "C").strip().upper()[:1]
    if grade not in ("A", "B", "C", "D", "E"):
        grade = "C"
    norm = {
        "product_name": str(obj.get("product_name") or "包装食品").strip(),
        "brand": str(obj.get("brand") or "").strip(),
        "serving_size_g": round(serving_g, 1),
        "serving_desc": str(obj.get("serving_desc") or f"每 {int(serving_g)} 克"),
        "per_100g": {
            "calories": round(cal, 1),
            "protein": round(float(p100.get("protein") or 0), 1),
            "fat": round(float(p100.get("fat") or 0), 1),
            "carbs": round(float(p100.get("carbs") or 0), 1),
            "sugar": round(float(p100.get("sugar") or 0), 1),
            "sodium_mg": round(float(p100.get("sodium_mg") or 0), 1),
            "fiber": round(float(p100.get("fiber") or 0), 1),
        },
        "nutri_grade": grade,
        "score": max(1, min(100, int(round(float(obj.get("score") or 65))))),
        "traffic_lights": obj.get("traffic_lights") or {"energy": "中", "sugar": "中", "fat": "中", "sodium": "中"},
        "highlights": obj.get("highlights") if isinstance(obj.get("highlights"), list) else [],
        "risk_flags": obj.get("risk_flags") if isinstance(obj.get("risk_flags"), list) else [],
        "advice": str(obj.get("advice") or "适量食用，注意控制当日总热量与添加糖。"),
        "note": config.DIET_FOOTER,
        "model": model_name,
        "provider": prov,
    }
    return norm


def fridge_cook_recommend(profile_text: str, remaining_kcal: float, remaining_protein: float,
                          ingredients: list, tool: str, meal_type: str,
                          provider: Optional[str] = None) -> Tuple[dict, str]:
    """v0.8.0：AI 冰箱食材做菜 / 热量余额智能配餐。"""
    sys_prompt = (
        "你是资深家庭健康料理营养师。请根据用户今日剩余热量预算、手头冰箱食材和可用厨具，"
        "设计 2 到 3 道真实可操作、少油少糖、贴合热量预算的家常快手食谱。"
        "严禁医学诊断、药名或保健品推销。只输出严格合法 JSON（无 Markdown 围栏）：\n"
        '{"budget_tip":"结合今日剩余热量的简短建议","recipes":['
        '{"name":"菜名","emoji":"🍳","cook_time":"12分钟","difficulty":"新手友好","kcal":380,'
        '"carbs":32,"protein":34,"fat":11,"match_reason":"高蛋白低脂，精准贴合今日热量余额",'
        '"ingredients":["鸡胸肉 150g","西兰花 120g","鸡蛋 1个"],'
        '"steps":["步骤1...","步骤2...","步骤3..."]}]}'
    )
    user_prompt = (
        f"用户档案：{profile_text}\n"
        f"本餐类型：{meal_type}\n"
        f"今日剩余热量预算：约 {int(round(remaining_kcal))} kcal；建议本餐补充蛋白质约 {int(round(remaining_protein))} g\n"
        f"手头现有食材：{', '.join(ingredients)}\n"
        f"偏好厨具/做法：{tool or '不限（快手家常）'}\n"
        "请确保每道菜热量不超过剩余预算（若剩余预算极低则控制在 250-350 kcal 轻负担区间）。"
    )
    raw_text, model_name, _ = _text_chat_with_meta(
        sys_prompt, user_prompt, temperature=0.65, max_tokens=1600, provider=provider
    )
    obj = _extract_json(raw_text)
    recipes = obj.get("recipes") if isinstance(obj.get("recipes"), list) else []
    cleaned = []
    for r in recipes[:3]:
        kcal = max(80, int(round(float(r.get("kcal") or 320))))
        cleaned.append({
            "name": str(r.get("name") or "均衡快手餐"),
            "emoji": str(r.get("emoji") or "🥗"),
            "cook_time": str(r.get("cook_time") or "15分钟"),
            "difficulty": str(r.get("difficulty") or "简单"),
            "kcal": kcal,
            "carbs": round(float(r.get("carbs") or 30), 1),
            "protein": round(float(r.get("protein") or 22), 1),
            "fat": round(float(r.get("fat") or 10), 1),
            "match_reason": str(r.get("match_reason") or "贴合今日热量预算"),
            "ingredients": r.get("ingredients") if isinstance(r.get("ingredients"), list) else ingredients,
            "steps": r.get("steps") if isinstance(r.get("steps"), list) else ["食材洗净处理后少油快炒至熟即可。"],
        })
    return {
        "budget_tip": str(obj.get("budget_tip") or f"结合剩余 {int(round(remaining_kcal))} kcal 预算，推荐以下高饱腹搭配。"),
        "recipes": cleaned,
        "model": model_name,
        "disclaimer": config.DIET_FOOTER,
    }, model_name


def compare_foods_ai(profile_text: str, food_a: dict, food_b: dict,
                     provider: Optional[str] = None) -> Tuple[dict, str]:
    """v0.8.0：AI 食物深度对比 PK 点评。"""
    sys_prompt = (
        "你是专业饮食营养对比顾问。请基于用户健康目标，对两种食物的营养结构（热量、蛋白质、碳水、脂肪、GI、膳食纤维）做简洁专业的对比结论。"
        "不做医疗诊断，不提及药物。只输出严格合法 JSON：\n"
        '{"winner":"food_a 或 food_b 或 tie","winner_label":"更推荐：XXX","headline":"一句话核心结论",'
        '"key_diffs":["差异点1","差异点2","差异点3"],'
        '"best_for_a":"什么场景选食物A","best_for_b":"什么场景选食物B",'
        '"swap_tip":"实际替换与分量建议"}'
    )
    user_prompt = (
        f"用户档案：{profile_text}\n"
        f"食物 A：{json.dumps(food_a, ensure_ascii=False)}\n"
        f"食物 B：{json.dumps(food_b, ensure_ascii=False)}"
    )
    raw_text, model_name, _ = _text_chat_with_meta(
        sys_prompt, user_prompt, temperature=0.5, max_tokens=800, provider=provider
    )
    obj = _extract_json(raw_text)
    obj["model"] = model_name
    obj["disclaimer"] = config.DIET_FOOTER
    return obj, model_name


# ---------------- v1.2.0 进阶核心：模型驱动 Tool-Calling 饮食健康 Agent ----------------

AGENT_TOOLS_SCHEMA = [
    {
        "type": "function",
        "function": {
            "name": "get_today_nutrition",
            "description": "查询用户今日已摄入热量、剩余热量预算、碳水/蛋白质/脂肪克数、饮水量和运动消耗。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_food_catalog",
            "description": "在本地食物热量库中按关键词查询某食物每100克的热量、碳水、蛋白质、脂肪和GI值。",
            "parameters": {
                "type": "object",
                "properties": {
                    "keyword": {"type": "string", "description": "食物名称关键词，如 鸡胸肉、拿铁、糙米饭"}
                },
                "required": ["keyword"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "log_food_meal",
            "description": "当用户明确要求帮忙记录一餐或某样食物时，将其写入今日饮食数据库。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "食物或菜品名称"},
                    "meal_type": {"type": "string", "enum": ["早", "午", "晚", "加餐"], "description": "餐次"},
                    "portion": {"type": "number", "description": "份量克数或毫升数，如 150"},
                    "unit": {"type": "string", "description": "单位，如 克/毫升/份"},
                    "calories": {"type": "number", "description": "估算总热量 kcal"},
                    "carbs": {"type": "number", "description": "碳水克数"},
                    "protein": {"type": "number", "description": "蛋白质克数"},
                    "fat": {"type": "number", "description": "脂肪克数"},
                },
                "required": ["name", "meal_type", "calories"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_water_intake",
            "description": "当用户要求打卡喝水或追加饮水量时，增加今日饮水毫升数。",
            "parameters": {
                "type": "object",
                "properties": {
                    "ml": {"type": "integer", "description": "本次饮水毫升数，如 250 或 500"}
                },
                "required": ["ml"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_weekly_summary",
            "description": "查询用户近 7 天的日均热量、日均蛋白质与记录活跃天数。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
]


def run_diet_agent(user_message: str, profile_text: str, tool_executor,
                   history: Optional[list] = None) -> dict:
    """v1.2.0：模型自主规划与多步工具调用 Agent 闭环（最多 4 轮工具调用，严格遵循 H1 与 H4）。"""
    _require_master()
    if not deepseek_ready():
        raise AIError(2002, "AI 营养分析引擎未配置或已停用")

    system_prompt = (
        "你是用户的随身「AI 饮食健康 Agent」。你可以自主判断是否需要调用工具查询用户真实数据或执行记录操作，"
        "也可以连续调用多个工具后再综合回答。\n"
        f"当前用户档案：{profile_text}\n"
        "工作原则：\n"
        "1. 涉及“今天吃了多少/还剩多少热量/喝了多少水/近7天表现”时，先调用查询工具获取真实数据，严禁臆测数字。\n"
        "2. 用户明确说“帮我记一杯XX/记录一下XX/打卡喝水XX”时，主动调用对应写入工具完成落库，并在回答中反馈写入结果。\n"
        "3. 严格遵守健康生活助手边界：不做疾病诊断、不开药、不给剂量，回答简洁清晰、分点可执行。"
    )

    messages = [{"role": "system", "content": system_prompt}]
    for h in (history or [])[-6:]:
        role = "user" if h.get("role") == "user" else "assistant"
        messages.append({"role": role, "content": str(h.get("content", ""))[:300]})
    messages.append({"role": "user", "content": user_message})

    steps = []
    mutated = False

    for step_idx in range(4):
        payload = {
            "model": config.TEXT_MODEL,
            "temperature": 0.4,
            "max_tokens": 1000,
            "messages": messages,
            "tools": AGENT_TOOLS_SCHEMA,
            "tool_choice": "auto",
        }
        js = _post_openai_compat(config.TEXT_BASE_URL, config.TEXT_API_KEY, payload, 65, trust_env=False)
        msg = js["choices"][0]["message"]
        tcalls = msg.get("tool_calls") or []
        if not tcalls:
            final_text = (msg.get("content") or "已完成分析。").strip()
            safe_text, _ = safe_guard(final_text)
            return {"reply": safe_text, "steps": steps, "mutated": mutated}

        messages.append(msg)
        for tc in tcalls[:4]:
            fn = tc.get("function") or {}
            fname = fn.get("name", "")
            raw_args = fn.get("arguments") or "{}"
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
            except Exception:
                args = {}
            res_obj, is_mut, summary_txt = tool_executor(fname, args)
            if is_mut:
                mutated = True
            steps.append({
                "step": len(steps) + 1,
                "tool": fname,
                "args": args,
                "summary": summary_txt,
                "mutated": is_mut,
            })
            messages.append({
                "role": "tool",
                "tool_call_id": tc.get("id", f"call_{step_idx}"),
                "content": json.dumps(res_obj, ensure_ascii=False),
            })

    # 若第 4 轮仍在调工具，强制收尾总结
    payload = {
        "model": config.TEXT_MODEL,
        "temperature": 0.4,
        "max_tokens": 900,
        "messages": messages + [{"role": "user", "content": "请基于以上工具返回的真实数据，直接给出最终清晰建议。"}],
    }
    js = _post_openai_compat(config.TEXT_BASE_URL, config.TEXT_API_KEY, payload, 60, trust_env=False)
    final_text = (js["choices"][0]["message"].get("content") or "已完成全部工具查询与处理。").strip()
    safe_text, _ = safe_guard(final_text)
    return {"reply": safe_text, "steps": steps, "mutated": mutated}
