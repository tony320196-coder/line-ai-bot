"use strict";
const { matchKeyword, fixedMessages, firstText, buildSystemPrompt } = require("./knowledge");
const { postProcess } = require("./postprocess");
const { taipei } = require("./time");
const ai = require("./ai");

const MEDIA_REPLY = "照片收到了 謝謝你\n我會親自看過你的髮況 有空檔就回你\n還想補充的 例如想要的感覺 也可以直接傳給我";
const STICKER_REPLY = "收到\n想問什麼直接打字給我就好\n要看髮況的話 傳正面和側面照片";
const RATE_NOTICE = "訊息我都收到了 我慢慢看\n剪髮中不一定能馬上回 看完會親自回你";

function log(cfg, ...a) { console.log(new Date().toISOString(), ...a); }
const tx = (t) => ({ type: "text", text: t });

// 回傳 { route, messages? }；messages 是要送出的 LINE 訊息（沒有就不回覆）。route 供日誌與測試使用
async function respond(event, ctx) {
  const { cfg, knowledge: k, state } = ctx;
  const now = ctx.now ? ctx.now() : new Date();
  const t = taipei(now);
  const userId = event.source.userId;
  const fallback = () => tx(t.openNow ? knowledge_in(k) : knowledge_off(k));

  if (event.message.type === "image" || event.message.type === "video") {
    const kind = event.message.type === "image" ? "照片" : "影片";
    state.remember(userId, "[客人傳了一則" + kind + "]", MEDIA_REPLY);
    if (state.mediaThrottle(userId)) return { route: "media-throttled" };   // 正反面連傳多張只回一次
    return { route: "media", messages: [tx(MEDIA_REPLY)] };
  }
  if (event.message.type === "sticker") {
    return { route: "sticker", messages: [tx(STICKER_REPLY)] };
  }
  if (event.message.type !== "text") return { route: "ignored-type" };

  const text = String(event.message.text || "").slice(0, 600);
  const rate = state.rate(userId);
  if (rate === "drop") return { route: "rate-drop" };
  if (rate === "notice") return { route: "rate-notice", messages: [tx(RATE_NOTICE)] };

  // 1) 固定關鍵字（圖文選單／卡片按鈕送出的字）→ 不經 AI
  const g = matchKeyword(k, text);
  if (g) {
    const messages = fixedMessages(k, g, cfg);
    state.remember(userId, text, firstText(g, cfg));
    return { route: "keyword:" + g.id, messages };
  }

  // 2) 其他 → AI（失敗/逾時/超量 → 固定訊息）
  if (!state.aiAllowed(userId)) return { route: "ai-capped", messages: [fallback()] };
  if (ctx.line && ctx.line.loading && !event.__noLoading) ctx.line.loading(userId, 5);
  const sys = buildSystemPrompt(k, cfg, t);
  const msgs = [{ role: "system", content: sys }, ...state.history(userId), { role: "user", content: text }];
  let raw;
  try {
    raw = await (ctx.aiChat || ai.chat)(cfg, msgs);
  } catch (e) {
    log(cfg, "AI failed:", e.message);
    return { route: "ai-failed", messages: [fallback()], error: e.message };
  }
  const pp = postProcess(raw);
  if (!pp.text) return { route: "ai-rejected", messages: [fallback()], raw, flags: pp.flags };
  state.remember(userId, text, pp.text);
  return { route: "ai", messages: [tx(pp.text)], raw, flags: pp.flags };
}
function knowledge_in(k) { return k.fixed.defaultIn; }
function knowledge_off(k) { return k.fixed.defaultOff; }

async function handleEvent(event, ctx) {
  if (event.type !== "message" || !event.message) return { route: "ignored-event" };
  if (!event.source || event.source.type !== "user" || !event.source.userId) return { route: "ignored-source" };  // 群組/多人聊天室一律忽略
  if (!event.replyToken) return { route: "no-reply-token" };
  if (ctx.state.duplicate(event.webhookEventId)) return { route: "duplicate" };
  const out = await respond(event, ctx);
  if (out.messages && out.messages.length) {
    try { await ctx.line.reply(event.replyToken, out.messages); }
    catch (e) { log(ctx.cfg, "reply failed:", e.message); out.replyError = e.message; }
  }
  log(ctx.cfg, "event", event.message.type, "->", out.route, ctx.cfg.debug ? JSON.stringify(event.message.text || "") : "len=" + String((event.message.text || "").length));
  return out;
}
module.exports = { handleEvent, respond, MEDIA_REPLY, STICKER_REPLY, RATE_NOTICE };
