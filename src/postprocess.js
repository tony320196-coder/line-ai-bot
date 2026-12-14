"use strict";
// AI 回覆後處理：少標點、擋禁用詞、價格一律換成「一對一報價」句、控制追問（問題數、索取照片次數）、長度
const QUOTE_LINE = "價格我會看過髮況後一對一跟你說\n傳「看髮況」附上正面和側面照給我 我看過再回你";
const PRICE_SHORT = "價格會依髮長髮量和想要的效果不同\n我看過你的頭髮再一對一跟你說 比較準";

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

// ---- 問題判斷 ----
// 一行是不是問句：有 ？/? 或以 嗎/呢 結尾；「好嗎」「可以嗎」這種徵求同意也算
function isQuestionLine(line) {
  const l = String(line || "").trim();
  if (!l) return false;
  if (/[？?]/.test(l)) return true;
  if (/(嗎|呢)\s*[~～]?\s*$/.test(l)) return true;
  // 沒有問號但以疑問詞結尾的問句 例如「你比較困擾的是哪個部分」「困擾是什麼」
  return /(什麼|哪個|哪些|哪裡|哪一種|哪種|哪|如何|怎麼樣|怎樣)(\s*(部分|地方|問題|感覺|狀況|困擾|風格|方向|髮型))?(\s*(走|發展|去|做))?\s*$/.test(l) && !/(不|沒)\s*(知道|確定)/.test(l);
}
function countQuestions(text) {
  return String(text || "").split("\n").filter(isQuestionLine).length;
}
// 客人這句是否需要釐清（很短又模糊）→ 上一輪問過也可以再問一次
function needsClarification(userText) {
  const s = String(userText || "").trim();
  if (!s) return false;
  if (s.length <= 2) return true;
  return /^(蛤|啥|什麼意思|甚麼意思|不懂|聽不懂|\?|？|嗯\?|然後呢)$/.test(s);
}

// ---- 索取照片判斷 ----
const PHOTO_WORD = /(照片|相片|正面|側面|拍一張|拍張|拍照)/;
const PHOTO_ASK = /(傳|拍|附|給我|提供|上傳)/;
function isPhotoRequestLine(line) {
  const l = String(line || "");
  if (/照片收到|收到.{0,4}照片|照片.{0,3}收到/.test(l)) return false;   // 「照片收到了」不是索取
  return PHOTO_WORD.test(l) && PHOTO_ASK.test(l);
}
function asksForPhotos(text) { return String(text || "").split("\n").some(isPhotoRequestLine); }

// 客人這句在回答長度/現況（例如「目前在肩膀」）→ 不適合順口要照片
function mentionsLength(userText) { return /(肩膀|肩上|肩下|下巴|耳朵|鎖骨|胸口|長度|留長|平頭|公分|及肩)/.test(String(userText || "")); }
function isComplaint(userText) { return /(不爽|不滿意|很爛|失望|生氣|壞了|燙壞|失敗|退費|客訴|抱怨|很差|後悔)/.test(String(userText || "")); }

function tidy(text) {
  return String(text).split("\n").map((l) => l.replace(/[ \t\u3000]{2,}/g, " ").trim())
    .join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "").trim();
}

// 把回覆切成「行」陣列（保留空行）
function dropEmptyEdges(lines) {
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines;
}

/**
 * opts:
 *  prevBotAsked   上一則機器人回覆是否問了問題 → 這則不再問
 *  photoAskedBefore 這段對話已經跟客人要過照片 → 不再要照片
 *  userText       客人這句話
 *  fixed          固定關鍵字回覆（不清潔長度、不刪照片以外的內容；只處理標點與追問）
 */
function postProcess(raw, opts = {}) {
  const maxChars = opts.maxChars || 600;
  const maxLines = opts.maxLines || (opts.fixed ? 8 : 4);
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
        if (!quoted) { quoted = true; built += (built && !built.endsWith("\n") ? "\n" : "") + PRICE_SHORT + "\n"; }
        continue;
      }
      if (/歐美捲/.test(seg)) { flags.push("歐美捲"); seg = seg.replace(/歐美捲/g, "美式中長髮"); }
      if (/最/.test(seg)) {
        flags.push("最");
        for (const [a, b] of ZUI_MAP) seg = seg.split(a).join(b);
        seg = seg.replace(/最/g, "很");
      }
      // 3) 標點：。→換行  ，；、→空格  ！保留（Tony 本人會用）但一句最多一個
      seg = seg.replace(/[，；;、]/g, " ");
      if (/。\s*$/.test(seg)) seg = seg.replace(/。\s*$/, "\n");
      seg = seg.replace(/。/g, "\n");
      built += seg;
    }
    outLines.push(built.replace(/\n+$/, ""));
  }
  text = outLines.join("\n");
  if (/，|。|、/.test(raw || "")) flags.push("punct");
  // 全則最多保留一個驚嘆號
  let bang = 0;
  text = text.replace(/[！!]/g, (m) => (++bang > 1 ? "" : m));

  // 4) 不編造留長時間：出現「X 到 Y 個月」這類期間就換掉
  if (!opts.fixed && /(?:\d+|[一二兩三四五六七八九十]+)\s*(?:到|至|~|-|～)\s*(?:\d+|[一二兩三四五六七八九十]+)\s*個?\s*(?:月|週|星期|年)/.test(text) || (!opts.fixed && /(?:大概|大約|約)\s*(?:需要|要)?\s*(?:\d+|[一二兩三四五六七八九十]+)\s*個?\s*月/.test(text))) {
    flags.push("timeframe");
    const keep = text.split("\n").filter((l) => !/(?:\d+|[一二兩三四五六七八九十]+)\s*(?:(?:到|至|~|-|～)\s*(?:\d+|[一二兩三四五六七八九十]+)\s*)?個?\s*(?:月|週|星期|年)/.test(l) || !/(大概|大約|約|需要|要)/.test(l));
    keep.push("要多久得看你現在的長度 我看過再跟你說");
    text = keep.join("\n");
  }

  // 4b) 還沒看過頭髮前不要承諾做法：「我可以幫你做X」→「可以往X的方向看看」
  if (!opts.fixed && /我(?:可以|能|會)幫你(?:做|燙|弄|設計)/.test(text)) {
    flags.push("promise");
    text = text.replace(/我(?:可以|能|會)幫你(?:做|燙|弄|設計)(?:出)?\s*([^\n]*)/g, (m, rest) => "可以朝" + rest.trim() + "看看");
  }

  // 5) 抱怨不能敷衍
  if (/很常見|常見的|正常的?現象|很正常/.test(text) && (isComplaint(opts.userText) || /捲度|燙|困擾|狀況|問題/.test(text))) {
    flags.push("dismissive");
    text = text.split("\n").filter((l) => !/很常見|常見的|正常的?現象|很正常/.test(l)).join("\n");
    if (!/重視|在意|不好意思/.test(text)) text = "這樣的狀況我很重視\n" + text;
    if (!/親自/.test(text)) text = text + "\n我會親自看過再跟你說怎麼處理";
  }

  // 6) 追問控制
  let lines = tidy(text).split("\n");
  // 6a) 索取照片：客人傳來長度等資訊時不要順口要照片；整段對話只主動要一次
  const photoLines = lines.filter(isPhotoRequestLine);
  if (photoLines.length && !opts.fixed) {
    if (opts.photoAskedBefore) {
      lines = lines.filter((l) => !isPhotoRequestLine(l));
      flags.push("photo-repeat");
    }
  } else if (photoLines.length && opts.fixed && opts.photoAskedBefore) {
    lines = lines.filter((l) => !isPhotoRequestLine(l));
    flags.push("photo-repeat");
    if (!lines.some((l) => l.trim()) ) lines = ["好 我了解"];
  }
  // 照片相關的附帶說明（自然光 不要濾鏡）若照片行被刪 也一起刪
  if (flags.includes("photo-repeat")) lines = lines.filter((l) => !/^(自然光|不要濾鏡|濾鏡|美顏關掉)/.test(l.trim()) || /我/.test(l));

  // 6a-2) 同一行用「或者／還是」串兩個問題 → 只留前半
  lines = lines.flatMap((l) => {
    if (!isQuestionLine(l)) return [l];
    const m = l.match(/^(.+?)\s*(或者|還是)\s*(.+)$/);
    if (m && /(哪|什麼|嗎|呢|怎麼)/.test(m[1]) && /(哪|什麼|嗎|呢|怎麼)/.test(m[3])) { flags.push("question-extra"); return [m[1].replace(/[？?]$/, "") + (/[嗎呢]$/.test(m[1]) ? "？" : "")]; }
    return [l];
  });
  // 6a-3) 問句後面緊接的選項行（「像是…還是…」）如果本身是追問 就刪掉
  lines = lines.filter((l, i) => {
    const prev = lines.slice(0, i).reverse().find((x) => x.trim());
    if (prev && isQuestionLine(prev) && /^(像是|例如|比如|或是|還是)/.test(l.trim()) && /(還是|或是|或者)/.test(l)) { flags.push("question-extra"); return false; }
    return true;
  });
  // 6b) 問題數：一則最多一個問題；上一則已經問過就不問（除非客人需要釐清）
  const prevAsked = !!opts.prevBotAsked && !needsClarification(opts.userText);
  let seenQ = 0;
  const kept = [];
  for (const l of lines) {
    if (isQuestionLine(l)) {
      seenQ++;
      if (prevAsked || seenQ > 1) { flags.push(prevAsked ? "question-backtoback" : "question-extra"); continue; }
    }
    kept.push(l);
  }
  lines = kept;
  // 問題被刪後，緊接著的選項行（例如「塌 翹 還是單純想換個感覺」）也刪掉
  if (flags.includes("question-extra") || flags.includes("question-backtoback")) {
    lines = lines.filter((l) => !(/(還是|或是)/.test(l) && l.trim().length <= 22 && !/我/.test(l)));
  }

  // 7) 整理空白、去掉連續重複行、行數上限
  lines = dropEmptyEdges(lines.map((l) => l.replace(/[ \t\u3000]{2,}/g, " ").trim()));
  lines = lines.filter((l, i) => !(l && l === lines[i - 1]));
  lines = dropEmptyEdges(lines);
  let nonEmpty = 0; const lim = [];
  for (const l of lines) { if (l.trim()) { if (++nonEmpty > maxLines) break; } lim.push(l); }
  text = dropEmptyEdges(lim).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const i = cut.lastIndexOf("\n");
    text = (i > maxChars * 0.5 ? cut.slice(0, i) : cut).trim();
    flags.push("truncated");
  }

  // 8) 內容被刪光 → 給一句平穩的收尾
  if (!text) { text = "好 我了解\n有想聊的直接跟我說就好"; flags.push("emptied"); }

  // 9) 最後保險：仍含禁用詞就放棄這則 AI 回覆
  if (/最|歐美捲|round\s*2|[❤♥]/i.test(text)) { flags.push("rejected"); return { text: null, flags: [...new Set(flags)] }; }
  return { text, flags: [...new Set(flags)], askedQuestion: countQuestions(text) > 0, askedPhotos: asksForPhotos(text) };
}

module.exports = { postProcess, isPriceLike, QUOTE_LINE, HANDOFF_LINE, PRICE_SHORT, isQuestionLine, countQuestions, asksForPhotos, isPhotoRequestLine, needsClarification };
