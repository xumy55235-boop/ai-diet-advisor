# -*- coding: utf-8 -*-
"""AI 适配层：视觉（豆包/方舟）与文本（DeepSeek）共用 OpenAI 兼容协议。
无 Key 时直接抛 AIUnavailable，绝不返回编造结果。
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


def vision_ready() -> bool:
    return bool(config.ARK_API_KEY and config.ARK_VISION_MODEL)


def text_ready() -> bool:
    return bool(config.TEXT_API_KEY and config.TEXT_MODEL)


def _post(base: str, key: str, payload: dict, timeout: float) -> dict:
    url = base.rstrip("/") + "/chat/completions"
    headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
    try:
        # 不走系统代理：Windows 上的全局代理会重置方舟/DeepSeek 的连接（WinError 10054）
        with httpx.Client(timeout=timeout, trust_env=False) as client:
            r = client.post(url, headers=headers, json=payload)
    except httpx.TimeoutException:
        raise AIError(2001, "AI 响应超时，请重试")
    except Exception as e:
        raise AIError(2002, "AI 服务连接失败：%s" % str(e)[:120])
    if r.status_code != 200:
        detail = r.text[:200]
        raise AIError(2002, "AI 服务返回异常（%d）：%s" % (r.status_code, detail))
    try:
        return r.json()
    except Exception:
        raise AIError(2002, "AI 返回内容无法解析")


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
    s = text.strip()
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
    raise AIError(2002, "AI 返回格式不符合约定")


VISION_SYSTEM = (
    "你是专业的饮食图像识别助手。只输出一个 JSON 对象，不要输出 Markdown 代码块、解释或多余文字。\n"
    "JSON 结构：{\"foods\":[{\"name\":\"食物名\",\"portion\":数字,\"unit\":\"克\",\"calories\":数字,"
    "\"carbs\":数字,\"protein\":数字,\"fat\":数字,\"confidence\":0到1}],"
    "\"total\":{\"calories\":数字,\"carbs\":数字,\"protein\":数字,\"fat\":数字},\"note\":\"AI 估算，仅供参考\"}\n"
    "要求：识别图中所有可食用食物（含汤里的蔬菜、饮品）；按中国常见家常菜命名；"
    "分量按图中可见体积估算克数；营养值按每 100 克常识换算到该分量；数值保留 1 位小数；"
    "无法确认的食物不要编造，置信度低于 0.5 时在 note 中说明。"
)


def recognize(image_bytes: bytes) -> dict:
    if not vision_ready():
        raise AIError(2002, "视觉服务未配置（缺少 ARK_API_KEY / ARK_VISION_MODEL）")
    raw = compress_image(image_bytes)
    b64 = base64.b64encode(raw).decode()
    payload = {
        "model": config.ARK_VISION_MODEL,
        "temperature": 0.2,
        "messages": [
            {"role": "system", "content": VISION_SYSTEM},
            {"role": "user", "content": [
                {"type": "text", "text": "识别这张图片里的食物，并按约定 JSON 输出。"},
                {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + b64}},
            ]},
        ],
    }
    js = _post(config.ARK_BASE_URL, config.ARK_API_KEY, payload, config.VISION_TIMEOUT)
    content = js["choices"][0]["message"]["content"]
    obj = _extract_json(content)
    foods = obj.get("foods") or []
    if not isinstance(foods, list) or not foods:
        raise AIError(2002, "AI 未识别到食物，请换一张更清晰的图片")
    for f in foods:
        for k in ("calories", "carbs", "protein", "fat", "portion"):
            try:
                f[k] = round(float(f.get(k, 0)), 1)
            except Exception:
                f[k] = 0.0
        f["unit"] = f.get("unit") or "克"
    total = obj.get("total") or {}
    for k in ("calories", "carbs", "protein", "fat"):
        try:
            total[k] = round(float(total.get(k, 0)), 1)
        except Exception:
            total[k] = 0.0
    obj["total"] = total
    obj["note"] = obj.get("note") or "AI 估算，仅供参考"
    obj["_model"] = config.ARK_VISION_MODEL
    return obj


def _text_chat(system: str, user: str, temperature: float = 0.6, max_tokens: int = 1200) -> str:
    if not text_ready():
        raise AIError(2002, "AI 服务未配置（缺少 TEXT_API_KEY）")
    payload = {
        "model": config.TEXT_MODEL,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
    js = _post(config.TEXT_BASE_URL, config.TEXT_API_KEY, payload, 60)
    return js["choices"][0]["message"]["content"].strip()


def _split_comment(text: str) -> Tuple[str, str]:
    """把三段式点评拆成 comment / suggestion 两段写入数据库。"""
    body = text.replace(config.DIET_FOOTER, "").strip()
    idx = max(body.rfind("③"), body.rfind("3."), body.rfind("三、"))
    if idx > 0:
        return body[:idx].strip(), body[idx:].strip()
    half = len(body) // 2
    return body[:half].strip(), body[half:].strip()


def diet_comment(system: str, user: str) -> Tuple[str, str, str]:
    text = _text_chat(system, user, temperature=0.6, max_tokens=900)
    if config.DIET_FOOTER not in text:
        text = text.rstrip() + "\n" + config.DIET_FOOTER
    c, s = _split_comment(text)
    return c, s, config.TEXT_MODEL


BANNED_PATTERNS = [
    r"(确诊|诊断为)", r"(服用|口服|剂量|毫克|mg|片/次|每日\s*\d+\s*次)",
    r"(阿司匹林|布洛芬|对乙酰氨基酚|抗生素|头孢|阿莫西林)",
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


def health_chat(system: str, user: str) -> str:
    text = _text_chat(system, user, temperature=0.7, max_tokens=1200)
    fixed, _ = safe_guard(text)
    return fixed
