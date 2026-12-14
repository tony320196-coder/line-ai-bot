"use strict";
const int = (v, d) => (v !== undefined && v !== "" && !Number.isNaN(+v) ? +v : d);

function loadConfig(env = process.env, overrides = {}) {
  const cfg = {
    port: int(env.PORT, 3000),
    lineSecret: env.LINE_CHANNEL_SECRET || "",
    lineToken: env.LINE_CHANNEL_ACCESS_TOKEN || "",
    lineApiBase: (env.LINE_API_BASE || "https://api.line.me").replace(/\/+$/, ""),
    ai: {
      apiKey: env.AI_API_KEY || "",
      baseUrl: (env.AI_BASE_URL || "https://api.x.ai/v1").replace(/\/+$/, ""),
      model: env.AI_MODEL || "grok-4.20-0309-non-reasoning",
      timeoutMs: int(env.AI_TIMEOUT_MS, 7500),   // AI 呼叫上限（約 8 秒內一定回覆）
      maxTokens: int(env.AI_MAX_TOKENS, 350),
      reasoningEffort: env.AI_REASONING_EFFORT !== undefined ? env.AI_REASONING_EFFORT : (/(^|\/\/)api\.x\.ai(\/|$)/.test(env.AI_BASE_URL || "https://api.x.ai/v1") && !/non-reasoning/.test(env.AI_MODEL || "grok-4.20-0309-non-reasoning") ? "low" : ""), // xAI 的推理模型預設 low（grok-4.7 不設時會推理很久 常超過 7.5 秒）non-reasoning 模型與其他服務預設不送（送了會 400）設成空字串就不送
    },
    igUrl: env.IG_URL || "",
    parking: env.PARKING_INFO || "",
    rateLimitPerMin: int(env.RATE_LIMIT_PER_MIN, 8),
    aiPerHourPerUser: int(env.AI_PER_HOUR_PER_USER, 30),
    aiDailyCap: int(env.AI_DAILY_CAP, 800),
    memoryTurns: int(env.MEMORY_TURNS, 6),
    debug: env.DEBUG_LOG === "1",
    publicBaseUrl: (env.PUBLIC_BASE_URL || "https://line-ai-bot-tony.onrender.com").replace(/\/+$/, ""),
    priceListStateFile: env.PRICE_LIST_STATE_FILE !== undefined ? env.PRICE_LIST_STATE_FILE : require("path").join(__dirname, "..", "data", "price-list-sent.json"),
  };
  return Object.assign(cfg, overrides);
}
module.exports = { loadConfig };
