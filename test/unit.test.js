"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { postProcess, QUOTE_LINE, PRICE_SHORT, HANDOFF_LINE, countQuestions } = require("../src/postprocess");
const { verifySignature, sign } = require("../src/line");
const { loadKnowledge, matchKeyword, fixedMessages, normalize } = require("../src/knowledge");
const { taipei } = require("../src/time");

const k = loadKnowledge();

test("簽章驗證", () => {
  const body = Buffer.from('{"events":[]}');
  const sig = sign(body, "secret");
  assert.ok(verifySignature(body, sig, "secret"));
  assert.ok(!verifySignature(body, sig, "other"));
  assert.ok(!verifySignature(body, "", "secret"));
  assert.ok(!verifySignature(Buffer.from("x"), sig, "secret"));
});

test("圖文選單與卡片按鈕送出的字都是固定關鍵字", () => {
  const sent = ["看髮況", "作品", "預約", "地址", "保養", "短髮", "美式中長髮", "燙髮", "款式", "留長", "燙後問題",
    "想做美式前刺", "想做壓貼燙", "想做微分頭", "想做氛圍感燙", "想做商業油頭", "想做美式中長髮", "你好", "新客"];
  for (const s of sent) assert.ok(matchKeyword(k, s), "沒對到：" + s);
  assert.equal(matchKeyword(k, "「看髮況」？").id, "check");
  assert.equal(matchKeyword(k, "保養").id, "care");
  assert.equal(matchKeyword(k, "我想問燙髮多少錢 順便問停車"), null);   // 只做整句精準比對
});

test("固定回覆沒有禁用詞", () => {
  for (const g of k.groups) for (const m of fixedMessages(k, g, { igUrl: "https://example.com", parking: "" })) {
    const s = JSON.stringify(m);
    assert.ok(!/最|歐美捲|round\s*2/i.test(s), g.id + " 含禁用詞");
    if (m.type === "text") assert.ok(!/〔|〕|{{/.test(m.text), g.id + " 有殘留占位符");
  }
});

test("後處理：標點轉換", () => {
  const r = postProcess("可以的，短髮也能燙。傳看髮況給我，我先看看！");
  assert.ok(!/[，。、]/.test(r.text));
  assert.ok((r.text.match(/[！!]/g) || []).length <= 1);
  assert.ok(r.text.includes("\n"));
});
test("後處理：價格改成報價句", () => {
  for (const s of ["燙髮大概 2800 元起", "NT$3,000 左右", "約三千塊", "現在有 9 折優惠", "費用 $80", "通常 3000起"]) {
    const r = postProcess("好的。" + s + "。傳照片給我");
    assert.ok(r.text.includes(PRICE_SHORT.split("\n")[0]), s + " -> " + r.text);
    assert.ok(!/2800|3,?000|三千|9 折|\$80/.test(r.text), s);
  }
  assert.ok(!postProcess("營業 11:00 起 到 19:00").flags.includes("price"));
});
test("後處理：禁用詞", () => {
  assert.ok(!/最/.test(postProcess("這是最適合你的 最近很多人問").text));
  assert.ok(postProcess("這就是歐美捲").text.includes("美式中長髮"));
  assert.ok(!/round/i.test(postProcess("我之前在 Round2 工作。現在傳照片給我").text));
  assert.ok(!/[❤♥😊]/.test(postProcess("沒問題❤😊 傳照片").text));
  assert.ok(postProcess("").text && !/最/.test(postProcess("").text));
});
test("後處理：不能代替 Tony 確認預約", () => {
  const r = postProcess("好的 已經幫你預約明天下午三點了");
  assert.ok(r.text.includes(HANDOFF_LINE));
  assert.ok(!/已經幫你預約/.test(r.text));
});
test("台北時間：週一與每月最後週日公休", () => {
  assert.ok(taipei(new Date("2026-12-14T07:00:00Z")).closedToday);        // 2026-12-14 週一
  assert.ok(taipei(new Date("2026-12-27T04:00:00Z")).lastSunday);         // 12 月最後一個週日
  assert.ok(!taipei(new Date("2026-12-20T04:00:00Z")).lastSunday);
  assert.ok(taipei(new Date("2026-12-15T04:00:00Z")).openNow);            // 週二 12:00
  assert.ok(!taipei(new Date("2026-12-15T12:00:00Z")).openNow);           // 週二 20:00
});

test("後處理：、 換成空格", () => {
  const r = postProcess("每個人的髮長、髮量、髮況都不一樣");
  assert.ok(!/、/.test(r.text));
});
test("後處理：一則最多一個問題", () => {
  const r = postProcess("好的\n你現在的頭髮有什麼困擾嗎？\n塌 翹 還是單純想換個感覺？\n我看過再跟你說");
  assert.equal(countQuestions(r.text), 1, r.text);
  assert.ok(!/還是/.test(r.text), r.text);
});
test("後處理：上一則問過就不再問", () => {
  const r = postProcess("了解\n你平常喜歡什麼風格？\n我看過再跟你說", { prevBotAsked: true, userText: "目前在肩膀" });
  assert.equal(countQuestions(r.text), 0, r.text);
  const r2 = postProcess("你是說哪一種？", { prevBotAsked: true, userText: "蛤" });
  assert.equal(countQuestions(r2.text), 1);
});
test("後處理：已經要過照片就不再要", () => {
  const r = postProcess("好 肩膀長度算中長\n先傳正面和側面照片給我\n自然光 不要濾鏡\n我看過再跟你說", { photoAskedBefore: true });
  assert.ok(!/照片/.test(r.text), r.text);
  assert.ok(!/自然光/.test(r.text), r.text);
});
test("後處理：不編造留長時間", () => {
  const r = postProcess("平頭留到中長\n大概需要4到6個月\n我會一段一段幫你修");
  assert.ok(!/4到6個月/.test(r.text), r.text);
  assert.ok(/看你現在的長度/.test(r.text), r.text);
});
test("後處理：抱怨不說很常見", () => {
  const r = postProcess("燙完捲度消失很常見\n可能是吹整方式", { userText: "上次燙完三天捲度就沒了 我很不爽" });
  assert.ok(!/很常見/.test(r.text), r.text);
  assert.ok(/重視/.test(r.text), r.text);
});
test("後處理：最多 4 行 最多一個驚嘆號", () => {
  const r = postProcess("你好！\n可以！\n第三行\n第四行\n第五行\n第六行");
  assert.ok(r.text.split("\n").filter(Boolean).length <= 4, r.text);
  assert.equal((r.text.match(/！/g) || []).length, 1, r.text);
});
