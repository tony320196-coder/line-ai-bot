"use strict";
// OpenAI 相容 chat completions（xAI / OpenAI / 其他相容服務）。逾時就丟錯 由上層用固定訊息回覆
async function chat(cfg, messages, fetchImpl = fetch) {
  const { apiKey, baseUrl, model, timeoutMs, maxTokens, reasoningEffort } = cfg.ai;
  if (!apiKey) throw new Error("AI_API_KEY not set");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const body = { model, messages, temperature: 0.6, max_tokens: maxTokens, stream: false };
    if (reasoningEffort) body.reasoning_effort = reasoningEffort;
    const res = await fetchImpl(baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + apiKey },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error("AI HTTP " + res.status + " " + (await res.text()).slice(0, 200));
    const j = await res.json();
    let c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (Array.isArray(c)) c = c.map((p) => (typeof p === "string" ? p : p.text || "")).join("");
    if (!c || !String(c).trim()) throw new Error("AI empty reply");
    return String(c);
  } catch (e) {
    if (e && e.name === "AbortError") throw new Error("AI timeout " + timeoutMs + "ms");
    throw e;
  } finally { clearTimeout(timer); }
}
module.exports = { chat };
