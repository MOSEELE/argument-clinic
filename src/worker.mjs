const TYPE_SET = new Set(["evidence_missing", "evidence_weak", "reasoning_gap", "counterargument", "concept_unclear"]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "no-store"
    }
  });
}

function extractJson(text) {
  let value = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start >= 0 && end > start) value = value.slice(start, end + 1);
  return JSON.parse(value);
}

async function audit(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, OPTIONS" } });
  if (request.method !== "POST") return json({ code: "METHOD_NOT_ALLOWED", message: "仅支持 POST 请求" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ code: "BAD_REQUEST", message: "请求内容不是有效 JSON" }, 400); }
  const text = String(body.text || "").trim();
  if (text.length < 80) return json({ code: "TEXT_TOO_SHORT", message: "请至少提供 80 个字符的正文后再体检" }, 400);
  if (text.length > 16000) return json({ code: "TEXT_TOO_LONG", message: "单次体检最多 16000 个字符，请分章节进行" }, 413);
  if (!env.AI_API_KEY) return json({ code: "SERVER_NOT_CONFIGURED", message: "服务端尚未配置模型密钥" }, 503);

  const prompt = [
    "你是严谨的本科毕业论文审稿人，服务对象主要来自人文社科、管理、教育类本科专业。",
    "任务：只检查所给文本中可直接定位的论证问题，包括证据缺失、证据不足、推理跳跃、缺少反方考虑、核心概念不清。",
    "禁止代写正文，禁止补造文献、作者、数据、引文，禁止判断未提供的外部事实真伪。",
    "每条问题必须引用原文中的一小段连续文字，quote 必须是输入文本的逐字子串，不得改写或添加省略号。",
    "只报告最多 8 个最有价值的问题；如果没有足够依据，可以少报或不报。",
    "只输出一个 JSON 对象，不要 Markdown。格式：{\"items\":[{\"type\":\"evidence_missing|evidence_weak|reasoning_gap|counterargument|concept_unclear\",\"severity\":1,\"quote\":\"原文子串\",\"section\":\"章节名，未知则写未标注章节\",\"title\":\"短标题\",\"diagnosis\":\"具体指出缺失什么及为何影响论证\",\"question\":\"向作者提出一个可回答的追问\",\"evidence_tip\":\"作者应补充何种证据或说明\"}]}.",
    "severity: 1=提示，2=重要，3=关键。用中文回答。"
  ].join("\n");

  const base = (env.AI_BASE_URL || "https://api.siliconflow.cn/v1").replace(/\/$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50000);
  try {
    const upstream = await fetch(base + "/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", authorization: "Bearer " + env.AI_API_KEY },
      body: JSON.stringify({
        model: env.AI_MODEL || "Qwen/Qwen2.5-7B-Instruct",
        temperature: 0.1,
        max_tokens: 2600,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: prompt }, { role: "user", content: "待体检论文文本：\n\n" + text }]
      })
    });
    const raw = await upstream.text();
    if (upstream.status === 401) return json({ code: "SERVER_KEY_INVALID", message: "服务端模型密钥无效，请联系部署者检查设置" }, 502);
    if (upstream.status === 429) return json({ code: "UPSTREAM_RATE_LIMITED", message: "模型服务当前触发限速，请稍后重试；你的草稿已安全保留" }, 429);
    if (!upstream.ok) return json({ code: "UPSTREAM_ERROR", message: "模型服务暂时不可用，请稍后重试", upstream_status: upstream.status }, 502);
    let payload;
    try { payload = JSON.parse(raw); } catch { return json({ code: "UPSTREAM_BAD_RESPONSE", message: "模型返回内容无法解析，请重试" }, 502); }
    const content = payload?.choices?.[0]?.message?.content;
    let result;
    try { result = extractJson(content); } catch { return json({ code: "MODEL_JSON_INVALID", message: "模型没有返回可用的结构化结果，请重试" }, 502); }
    const items = (Array.isArray(result.items) ? result.items : []).slice(0, 8).filter(item => item && TYPE_SET.has(item.type));
    return json({ items, mode: "live", model: env.AI_MODEL || "Qwen/Qwen2.5-7B-Instruct" });
  } catch (error) {
    if (error?.name === "AbortError") return json({ code: "UPSTREAM_TIMEOUT", message: "模型响应超时，请稍后重试；你的草稿已保留" }, 504);
    return json({ code: "RELAY_FAILED", message: "中转服务连接失败，请检查网络后重试" }, 502);
  } finally { clearTimeout(timer); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return json({ ok: true, service: "argument-clinic-relay", configured: Boolean(env.AI_API_KEY), model: env.AI_MODEL || "Qwen/Qwen2.5-7B-Instruct" });
    if (url.pathname === "/api/audit") return audit(request, env);
    return json({ code: "NOT_FOUND", message: "接口不存在" }, 404);
  }
};
