"use strict";
const crypto = require("crypto");

// 驗證 X-Line-Signature：HMAC-SHA256(channel secret, raw body) 的 base64
function verifySignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  let given;
  try { given = Buffer.from(String(signature), "base64"); } catch { return false; }
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function sign(rawBody, secret) { return crypto.createHmac("sha256", secret).update(rawBody).digest("base64"); }

function makeClient(cfg, fetchImpl = fetch) {
  const headers = { "content-type": "application/json", authorization: "Bearer " + cfg.lineToken };
  return {
    async reply(replyToken, messages) {
      const res = await fetchImpl(cfg.lineApiBase + "/v2/bot/message/reply", { method: "POST", headers, body: JSON.stringify({ replyToken, messages: messages.slice(0, 5) }) });
      if (!res.ok) throw new Error("LINE reply HTTP " + res.status + " " + (await res.text()).slice(0, 200));
    },
    // 「輸入中」動畫（僅 1 對 1 聊天）失敗就算了
    async loading(userId, seconds = 5) {
      try { await fetchImpl(cfg.lineApiBase + "/v2/bot/chat/loading/start", { method: "POST", headers, body: JSON.stringify({ chatId: userId, loadingSeconds: seconds }) }); } catch {}
    },
  };
}
module.exports = { verifySignature, sign, makeClient };
