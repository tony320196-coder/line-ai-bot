"use strict";
// 價目表圖片：每位客人只主動傳一次。記錄在記憶體＋JSON 檔（免費方案重啟後檔案可能被清掉 屬可接受）
const fs = require("fs");
const path = require("path");

const PRICE_WORDS = /(價格|價錢|价錢|价錢|多少錢|多少钱|價目|价目|費用|费用|報價|报价|收費|收费|價位|价位|預算|预算|怎麼收費|how much|price|cost)/i;
const CUT_WORDS = /(剪髮|剪发|剪頭髮|剪头发|剪頭|剪头|理髮|理发|剪短|修剪|haircut|hair cut)/i;

function isPriceListTrigger(text, keywordGroupId) {
  if (keywordGroupId === "price" || keywordGroupId === "cut") return true;
  const s = String(text || "");
  return PRICE_WORDS.test(s) || CUT_WORDS.test(s);
}

class PriceListStore {
  constructor(file) {
    this.file = file;
    this.sent = new Set();
    if (file) {
      try { const arr = JSON.parse(fs.readFileSync(file, "utf8")); if (Array.isArray(arr)) for (const id of arr) this.sent.add(id); } catch {}
    }
  }
  has(userId) { return this.sent.has(userId); }
  mark(userId) {
    if (this.sent.has(userId)) return;
    this.sent.add(userId);
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify([...this.sent]));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.warn("price list state save failed:", e.message); }
  }
}

module.exports = { PriceListStore, isPriceListTrigger };
