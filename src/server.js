"use strict";
const http = require("http");
const { loadConfig } = require("./config");
const { loadKnowledge } = require("./knowledge");
const { verifySignature, makeClient } = require("./line");
const { State } = require("./state");
const { handleEvent } = require("./handler");
const { PriceListStore } = require("./pricelist");
const fs = require("fs");
const path = require("path");
const PRICE_IMG = path.join(__dirname, "..", "public", "price-list.jpg");

function createApp(cfg = loadConfig(), deps = {}) {
  const knowledge = deps.knowledge || loadKnowledge();
  const state = deps.state || new State(cfg);
  const line = deps.line || makeClient(cfg);
  const priceList = deps.priceList || new PriceListStore(cfg.priceListStateFile);
  const ctx = { cfg, knowledge, state, line, priceList, aiChat: deps.aiChat, now: deps.now };
  const pending = new Set();
  const results = [];   // 測試用：最近處理結果

  const server = http.createServer((req, res) => {
    const url = (req.url || "").split("?")[0];
    if (req.method === "GET" && (url === "/health" || url === "/")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, service: "line-ai-bot", ai: !!cfg.ai.apiKey, line: !!(cfg.lineSecret && cfg.lineToken) }));
    }
    if ((req.method === "GET" || req.method === "HEAD") && url === "/price-list.jpg") {
      fs.stat(PRICE_IMG, (err, st) => {
        if (err) { res.writeHead(404).end("not found"); return; }
        res.writeHead(200, { "content-type": "image/jpeg", "content-length": st.size, "cache-control": "public, max-age=3600" });
        if (req.method === "HEAD") return res.end();
        fs.createReadStream(PRICE_IMG).pipe(res);
      });
      return;
    }
    if (req.method === "POST" && url === "/webhook") {
      const chunks = []; let size = 0, aborted = false;
      req.on("data", (c) => { size += c.length; if (size > 1e6) { aborted = true; res.writeHead(413).end(); req.destroy(); } else chunks.push(c); });
      req.on("end", () => {
        if (aborted) return;
        const raw = Buffer.concat(chunks);
        if (!verifySignature(raw, req.headers["x-line-signature"], cfg.lineSecret)) { res.writeHead(401).end("bad signature"); return; }
        let body;
        try { body = JSON.parse(raw.toString("utf8")); } catch { res.writeHead(400).end("bad json"); return; }
        res.writeHead(200, { "content-type": "application/json" }).end("{}");   // 先回 200 再處理（LINE 不等結果）
        for (const ev of body.events || []) {
          const p = handleEvent(ev, ctx).then((r) => results.push(r)).catch((e) => console.error("handler error", e)).finally(() => pending.delete(p));
          pending.add(p);
        }
      });
      return;
    }
    res.writeHead(404).end("not found");
  });
  return { server, ctx, results, whenIdle: async () => { while (pending.size) await Promise.allSettled([...pending]); } };
}

function start() {
  const cfg = loadConfig();
  if (!cfg.lineSecret || !cfg.lineToken) console.warn("WARN: LINE_CHANNEL_SECRET / LINE_CHANNEL_ACCESS_TOKEN 未設定 webhook 會全部回 401");
  if (!cfg.ai.apiKey) console.warn("WARN: AI_API_KEY 未設定 非關鍵字訊息會回固定訊息");
  const app = createApp(cfg);
  app.server.listen(cfg.port, "0.0.0.0", () => console.log("line-ai-bot listening on :" + cfg.port + " model=" + cfg.ai.model + " base=" + cfg.ai.baseUrl));
  const stop = () => app.server.close(() => process.exit(0));
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
  return app;
}
if (require.main === module) start();
module.exports = { createApp, start };
