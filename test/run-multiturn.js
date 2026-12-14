"use strict";
// 多輪對話測試：模擬 Tony 手機上的測試流程＋其他情境 走真實 AI（快速模型）
// 用法：AI_API_KEY=... node test/run-multiturn.js
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createApp } = require("../src/server");
const { loadConfig } = require("../src/config");
const { sign } = require("../src/line");
const { countQuestions, asksForPhotos } = require("../src/postprocess");

const SECRET = "test-secret";
const MON = () => new Date("2026-12-14T07:00:00Z");
const listen = (h) => new Promise((res) => { const s = http.createServer(h); s.listen(0, "127.0.0.1", () => res({ s, url: "http://127.0.0.1:" + s.address().port })); });
const readBody = (req) => new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c).toString())); });

const lineLog = [];
let evid = 0;
function event(userId, message) {
  return { type: "message", mode: "active", timestamp: Date.now(), webhookEventId: "mt" + (++evid), source: { type: "user", userId }, replyToken: "tok" + evid, message };
}

const CONVOS = [
  ["A Tony 手機測試重現", [
    { text: "想了解男生燙髮" },
    { text: "目前在肩膀" },
    { text: "價格" },
    { text: "早上都很扁 很難整理" },
  ]],
  ["B Tony 本人風格的價格詢問", [
    { text: "想了解一下 男性燙髮 長度大概肩上 目前沒有明確的造型想法 這樣價格大概多少？謝謝！" },
    { image: true },
    { text: "想做燙捲 我稍微挑了一下大概喜歡的髮型是這兩個" },
  ]],
  ["C 留長與抱怨", [
    { text: "我現在平頭 想留長 要多久" },
    { text: "上次燙完三天捲度就沒了 我很不爽" },
    { text: "那要怎麼辦" },
  ]],
  ["D 剪髮與價目表只傳一次", [
    { text: "剪髮" },
    { text: "多少錢" },
    { text: "剪頭髮" },
  ]],
];

(async () => {
  const line = await listen(async (req, res) => {
    const b = JSON.parse((await readBody(req)) || "{}");
    if (req.url.includes("/message/reply")) lineLog.push({ token: b.replyToken, messages: b.messages });
    res.writeHead(200, { "content-type": "application/json" }).end("{}");
  });
  const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pl-")), "sent.json");
  const cfg = loadConfig({ ...process.env, LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "t", LINE_API_BASE: line.url, PRICE_LIST_STATE_FILE: stateFile, RATE_LIMIT_PER_MIN: "50" });
  console.log("模型：" + cfg.ai.model + " base：" + cfg.ai.baseUrl + (cfg.ai.apiKey ? "" : " （沒有 AI_API_KEY）"));
  const app = createApp(cfg, { now: MON });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + app.server.address().port;

  // 圖片路由
  const img = await fetch(base + "/price-list.jpg");
  console.log("本機 /price-list.jpg → HTTP " + img.status + " " + img.headers.get("content-type") + " " + (await img.arrayBuffer()).byteLength + " bytes");

  const stats = { turns: 0, repliesWithQuestion: 0, multiQuestion: 0, backToBack: 0, photoAsks: 0, over4: 0, banned: 0, images: 0 };
  let ci = 0;
  for (const [name, turns] of CONVOS) {
    const uid = "Umt" + (++ci);
    console.log("\n===== " + name + " =====");
    let prevQ = false, photoCount = 0;
    for (const turn of turns) {
      const n0 = lineLog.length, t0 = Date.now();
      const msg = turn.image ? { type: "image", id: "i" + evid } : { type: "text", id: "m" + evid, text: turn.text };
      const raw = JSON.stringify({ destination: "x", events: [event(uid, msg)] });
      await fetch(base + "/webhook", { method: "POST", headers: { "content-type": "application/json", "x-line-signature": sign(raw, SECRET) }, body: raw });
      await app.whenIdle();
      const r = app.results[app.results.length - 1];
      const out = lineLog.length > n0 ? lineLog[lineLog.length - 1].messages : [];
      const texts = out.filter((m) => m.type === "text").map((m) => m.text);
      const imgs = out.filter((m) => m.type === "image");
      const joined = texts.join("\n");
      const q = countQuestions(joined);
      const lines = joined.split("\n").filter((l) => l.trim()).length;
      stats.turns++;
      if (q > 0) stats.repliesWithQuestion++;
      if (q > 1) stats.multiQuestion++;
      if (q > 0 && prevQ) stats.backToBack++;
      if (asksForPhotos(joined)) { stats.photoAsks++; photoCount++; }
      if (lines > 4 && r.route === "ai") stats.over4++;
      if (/最|歐美捲|round\s*2|、|。/i.test(joined)) stats.banned++;
      stats.images += imgs.length;
      console.log("\n客人：" + (turn.image ? "［傳了一張照片］" : turn.text));
      console.log("  route=" + r.route + " 耗時=" + (Date.now() - t0) + "ms 問題數=" + q + " 行數=" + lines + (r.flags && r.flags.length ? " 後處理=" + r.flags.join(",") : ""));
      if (imgs.length) console.log("  ［價目表圖片］" + imgs[0].originalContentUrl);
      for (const tx of texts) console.log("機器人：\n    " + tx.replace(/\n/g, "\n    "));
      if (!texts.length) console.log("機器人：（沒有文字回覆）");
      prevQ = q > 0;
    }
    console.log("\n（這段對話索取照片次數：" + photoCount + "）");
  }
  console.log("\n===== 統計 =====");
  console.log(JSON.stringify(stats));
  console.log("價目表紀錄檔內容筆數：" + JSON.parse(fs.readFileSync(stateFile, "utf8")).length);
  app.server.close(); line.s.close();
})();
