"use strict";
const { matchKeyword, fixedMessages, firstText, buildSystemPrompt } = require("./knowledge");
const { postProcess, countQuestions, asksForPhotos, isPhotoRequestLine, PRICE_SHORT } = require("./postprocess");
const { isPriceListTrigger } = require("./pricelist");
const { taipei } = require("./time");
const ai = require("./ai");

const MEDIA_REPLY = "照片收到了 謝謝你\n我會親自看過你的髮況 有空檔就回你\n還想補充的 例如想要的感覺 也可以直接傳給我";
const STICKER_REPLY = "收到\n想問什麼直接打字給我就好";
const RATE_NOTICE = "訊息我都收到了 我慢慢看\n剪髮中不一定能馬上回 看完會親自回你";
const PHOTO_REMINDER = "照片方便時傳來就好";

// 固定關鍵字回覆的覆寫（Tony 反映「太追著問」後調整；不動 knowledge.json 原始定稿）
const FIXED_OVERRIDE = {
  price: PRICE_SHORT,
};

// 第一次傳價目表時附的文字
const PRICE_LIST_TEXT_Q = "這是我們的價目表給你參考\n實際還是要看你的髮長髮量\n你現在頭髮比較困擾的是哪個部分";
const PRICE_LIST_TEXT = "這是我們的價目表給你參考\n實際還是要看你的髮長髮量\n我看過你的頭髮再一對一跟你說 比較準";

function log(cfg, ...a) { console.log(new Date().toISOString(), ...a); }
const tx = (t) => ({ type: "text", text: t });

// 固定回覆的後處理：只處理標點（、，。）與重複索取照片
function cleanFixed(text, conv) {
  let t = String(text).replace(/[、]/g, " ").replace(/，/g, " ").replace(/。/g, "");
  t = t.split("\n").map((l) => l.replace(/[ \t]{2,}/g, " ").trim()).join("\n");
  if (conv.photoAsked || conv.sentPhoto) {
    const lines = t.split("\n");
    if (lines.some(isPhotoRequestLine)) {
      let out = lines.filter((l) => !isPhotoRequestLine(l));
      out = out.filter((l) => !/^[（(]?(自然光|不要濾鏡|美顏關掉)/.test(l.trim()) || /騙/.test(l));
      t = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
      if (conv.sincePhotoAsk >= 4 && !conv.sentPhoto && !t.includes(PHOTO_REMINDER)) t += "\n" + PHOTO_REMINDER;
    }
  }
  return t.replace(/\n{3,}/g, "\n\n").trim();
}

function priceListImage(cfg) {
  const url = cfg.publicBaseUrl + "/price-list.jpg";
  return { type: "image", originalContentUrl: url, previewImageUrl: url };
}

// 回傳 { route, messages? }
async function respond(event, ctx) {
  const { cfg, knowledge: k, state } = ctx;
  const now = ctx.now ? ctx.now() : new Date();
  const t = taipei(now);
  const userId = event.source.userId;
  const fallback = () => tx(t.openNow ? knowledge_in(k) : knowledge_off(k));

  if (event.message.type === "image" || event.message.type === "video") {
    const kind = event.message.type === "image" ? "照片" : "影片";
    state.remember(userId, "[客人傳了一則" + kind + "]", MEDIA_REPLY);
    state.noteBotReply(userId, false, true);
    if (state.mediaThrottle(userId)) return { route: "media-throttled" };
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
  const conv = state.convInfo(userId);
  const g = matchKeyword(k, text);

  // 0) 價目表：問剪髮或價格 且這位客人還沒收過 → 先傳價目表圖片 再接一段簡短文字
  const store = ctx.priceList;
  if (store && isPriceListTrigger(text, g && g.id) && !store.has(userId)) {
    store.mark(userId);
    const prevBotAsked = countQuestions(state.lastBotText(userId)) > 0;
    const reply = prevBotAsked ? PRICE_LIST_TEXT : PRICE_LIST_TEXT_Q;
    state.remember(userId, text, reply);
    state.noteBotReply(userId, false, false);
    return { route: "price-list" + (g ? ":" + g.id : ""), messages: [priceListImage(cfg), tx(reply)] };
  }

  // 1) 固定關鍵字（圖文選單／卡片按鈕送出的字）→ 不經 AI
  if (g) {
    let messages = fixedMessages(k, g, cfg);
    if (FIXED_OVERRIDE[g.id]) messages = [tx(FIXED_OVERRIDE[g.id]), ...messages.filter((m) => m.type !== "text")];
    messages = messages.map((m) => (m.type === "text" ? tx(cleanFixed(m.text, conv)) : m));
    const allText = messages.filter((m) => m.type === "text").map((m) => m.text).join("\n");
    state.remember(userId, text, allText || firstText(g, cfg));
    state.noteBotReply(userId, asksForPhotos(allText) || /正面照/.test(allText), false);
    return { route: "keyword:" + g.id, messages };
  }

  // 2) 其他 → AI（失敗/逾時/超量 → 固定訊息）
  if (!state.aiAllowed(userId)) return { route: "ai-capped", messages: [fallback()] };
  if (ctx.line && ctx.line.loading && !event.__noLoading) ctx.line.loading(userId, 5);
  const prevBotAsked = countQuestions(state.lastBotText(userId)) > 0;
  const sys = buildSystemPrompt(k, cfg, t, { prevBotAsked, photoAsked: conv.photoAsked, customerSentPhoto: conv.sentPhoto });
  const msgs = [{ role: "system", content: sys }, ...state.history(userId), { role: "user", content: text }];
  let raw;
  try {
    raw = await (ctx.aiChat || ai.chat)(cfg, msgs);
  } catch (e) {
    log(cfg, "AI failed:", e.message);
    return { route: "ai-failed", messages: [fallback()], error: e.message };
  }
  const pp = postProcess(raw, { prevBotAsked, photoAskedBefore: conv.photoAsked || conv.sentPhoto, userText: text });
  if (!pp.text) return { route: "ai-rejected", messages: [fallback()], raw, flags: pp.flags };
  const reply = pp.text;
  state.remember(userId, text, reply);
  state.noteBotReply(userId, pp.askedPhotos, false);
  return { route: "ai", messages: [tx(reply)], raw, flags: pp.flags };
}
function knowledge_in(k) { return k.fixed.defaultIn; }
function knowledge_off(k) { return k.fixed.defaultOff; }

async function handleEvent(event, ctx) {
  if (event.type !== "message" || !event.message) return { route: "ignored-event" };
  if (!event.source || event.source.type !== "user" || !event.source.userId) return { route: "ignored-source" };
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
module.exports = { handleEvent, respond, MEDIA_REPLY, STICKER_REPLY, RATE_NOTICE, PRICE_LIST_TEXT, PRICE_LIST_TEXT_Q };
