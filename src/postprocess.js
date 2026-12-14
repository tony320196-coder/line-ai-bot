"use strict";
// AI 回覆後處理：少標點、擋禁用詞、價格一律換成「一對一報價」句
const QUOTE_LINE = "價格我會看過髮況後一對一跟你說\n傳「看髮況」附上正面和側面照給我 我看過再回你";

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;

// 像價格的句子（含元/塊/$/NT/折/起 等）或優惠字眼
const PRICE_RES = [
  /(?:NT\$?|NTD|TWD|USD|\$|＄|台幣|新台幣)\s*\d/i,
  /\d[\d,，.]*\s*(?:元|塊|圓|NTD|NT|TWD|USD|dollars?|bucks)/i,
  /\d{3,}[\d,]*\s*起/,
  /\d+(?:\.\d+)?\s*折/,
  /\d+(?:\.\d+)?\s*[kK]\b/,
  /[零〇一二兩三四五六七八九十百千萬]+\s*(?:元|塊錢?)/,
  /[一二兩三四五六七八九十]\s*[千萬]/,
  /(?:優惠|折扣|打折|折價|特價|免費|促銷|買一送一|折抵)/,
];
const HANDOFF_LINE = "時段我看到會親自回你確認";
// AI 不能代替 Tony 確認預約／保證時段
const BOOKING_CLAIM_RES = [/已經?\s*(?:幫你|為你|替你)?\s*(?:預約|約好|排好|保留|訂好|安排好)/, /預約成功|(?:幫你|為你|替你)(?:預約|排|訂|保留)好/, /(?:時段|位置|位子)\s*(?:已經?)?(?:幫你)?(?:保留|留好)/];
const DROP_RES = [/round\s*2/i];  // 含這些的句子整句丟掉

const ZUI_MAP = [
  ["最近", "近期"], ["最後", "之後"], ["最好", "建議"], ["最多", "很多"], ["最少", "至少"],
  ["最新", "新"], ["最常", "很常"], ["最重要", "很重要"], ["最大", "很大"], ["最小", "很小"], ["最初", "一開始"],
];

function isPriceLike(s) { return PRICE_RES.some((re) => re.test(s)); }

function postProcess(raw, opts = {}) {
  const maxChars = opts.maxChars || 600;
  const maxLines = opts.maxLines || 8;
  const flags = [];
  let text = String(raw == null ? "" : raw).normalize("NFC");

  // 1) 去 emoji／愛心、markdown 符號
  const before = text;
  text = text.replace(EMOJI_RE, "");
  if (text !== before) flags.push("emoji");
  text = text.replace(/\*\*|__|^#+\s*/gm, "").replace(/^\s*[-*]\s+/gm, "・");

  // 2) 逐句檢查：價格→報價句，Round2→丟掉
  let quoted = false;
  const outLines = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) { outLines.push(""); continue; }
    const segs = line.split(/(?<=[。！？!?；;])/);
    let built = "";
    for (let seg of segs) {
      if (DROP_RES.some((re) => re.test(seg))) { flags.push("round2"); continue; }
      if (BOOKING_CLAIM_RES.some((re) => re.test(seg))) {
        flags.push("booking-claim");
        if (!outLines.join("\n").includes(HANDOFF_LINE) && !built.includes(HANDOFF_LINE)) built += (built && !built.endsWith("\n") ? "\n" : "") + HANDOFF_LINE + "\n";
        continue;
      }
      if (isPriceLike(seg)) {
        flags.push("price");
        if (!quoted) { quoted = true; built += (built && !built.endsWith("\n") ? "\n" : "") + QUOTE_LINE + "\n"; }
        continue;
      }
      if (/歐美捲/.test(seg)) { flags.push("歐美捲"); seg = seg.replace(/歐美捲/g, "美式中長髮"); }
      if (/最/.test(seg)) {
        flags.push("最");
        for (const [a, b] of ZUI_MAP) seg = seg.split(a).join(b);
        seg = seg.replace(/最/g, "很");
      }
      // 3) 標點：。→換行  ，；→空格  ！→去掉
      seg = seg.replace(/[，；;]/g, " ").replace(/！|!(?=\s|$)/g, "");
      if (/。\s*$/.test(seg)) seg = seg.replace(/。\s*$/, "\n");
      seg = seg.replace(/。/g, "\n");
      built += seg;
    }
    outLines.push(built.replace(/\n+$/, ""));
  }
  text = outLines.join("\n");
  if (/，|。/.test(raw || "")) flags.push("punct");

  // 4) 整理空白與換行
  text = text.split("\n").map((l) => l.replace(/[ \t\u3000]{2,}/g, " ").trim()).join("\n");
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  let lines = text.split("\n");
  // 去掉連續重複行（例如多次報價句）
  lines = lines.filter((l, i) => !(l && l === lines[i - 1]));
  // 內容行數上限
  let nonEmpty = 0; const kept = [];
  for (const l of lines) { if (l.trim()) { if (++nonEmpty > maxLines) break; } kept.push(l); }
  text = kept.join("\n").trim();
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const i = cut.lastIndexOf("\n");
    text = (i > maxChars * 0.5 ? cut.slice(0, i) : cut).trim();
    flags.push("truncated");
  }

  // 5) 最後保險：仍含禁用詞就放棄這則 AI 回覆
  if (!text || /最|歐美捲|round\s*2|[❤♥]/i.test(text)) { flags.push("rejected"); return { text: null, flags: [...new Set(flags)] }; }
  return { text, flags: [...new Set(flags)] };
}

module.exports = { postProcess, isPriceLike, QUOTE_LINE, HANDOFF_LINE };
