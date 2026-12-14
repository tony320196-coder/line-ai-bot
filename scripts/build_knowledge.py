#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 LINE 定稿包的 content.py 轉成 knowledge/knowledge.json（機器人執行時只讀這個 JSON）。
用法：python3 scripts/build_knowledge.py [content.py 路徑]
預設路徑：/workspace/line-oa-v2/content.py
Tony 改了文案 → 重跑一次 → commit knowledge.json → 重新部署。
"""
import sys, os, re, json, hashlib, importlib.util, datetime

src = sys.argv[1] if len(sys.argv) > 1 else "/workspace/line-oa-v2/content.py"
spec = importlib.util.spec_from_file_location("content", src)
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)

PARK_TOKEN = "{{PARKING}}"      # 執行時換成 PARKING_INFO 環境變數或「我確認後親自回你」
CARD_RE = re.compile(r"〔多頁訊息 ([ABC])〕")

def clean(s):
    return s.replace(c.PARK, PARK_TOKEN)

groups, seen, dups = [], {}, []
for gid, name, kws, form, replies in c.KW:
    texts, carousel, ig = [], None, False
    for r in replies:
        m = CARD_RE.search(r)
        if m:
            carousel = m.group(1); continue
        if r.startswith("〔圖文訊息"):
            ig = True; continue
        if r.startswith("〔多頁訊息 A"):
            carousel = "A"; continue
        texts.append(clean(r))
    if "多頁訊息 A" in form and not carousel:
        carousel = "A"
    for k in kws:
        key = re.sub(r"\s+", "", k).lower()
        if key in seen and seen[key] != gid:
            dups.append((k, seen[key], gid))
        seen.setdefault(key, gid)
    groups.append({"id": gid, "name": name, "keywords": kws, "form": form,
                   "texts": texts, "carousel": carousel, "igButton": ig})

sets = {}
for sid, s in c.SETS.items():
    cards = []
    for t in s["cards"]:
        tag, title, text, b1, s1, b2, s2 = t[:7]
        btns = [{"label": b1, "send": s1}]
        if b2: btns.append({"label": b2, "send": s2})
        cards.append({"tag": tag, "title": title, "text": text, "buttons": btns})
    sets[sid] = {"title": s["title"], "end": {"label": s["end"][0], "send": s["end"][1]}, "cards": cards}

knowledge = {
    "generatedFrom": src,
    "generatedAt": datetime.datetime.now().isoformat(timespec="seconds"),
    "sourceSha1": hashlib.sha1(open(src, "rb").read()).hexdigest(),
    "salon": {
        "oaName": "Tony燙髮專家", "oaId": "@eex9461z",
        "owner": "Tony", "city": "台中",
        "address": c.ADDR, "map": c.MAP, "walk": "走路到勤美約 8 分鐘（西區 勤美附近）",
        "hours": c.HOURS,
        "closed": "每週一公休 每月最後一個週日公休",
        "signature": "美式中長髮（外翻 空氣感 層次 乾淨鬢角）／ 讓亞洲髮質燙出自然好整理的捲度",
        "services": ["男生剪髮", "男生燙髮", "男生染髮", "短髮款式（美式前刺 韓系壓貼燙 新中式微分頭 氛圍感燙髮 韓系商業油頭）", "留長規劃（美式中長髮）", "燙後整理教學"],
        "notServed": ["特殊漂髮（雙漂 挑染 退色等）", "比較複雜的女生髮型（新娘 編髮 盤髮 女生燙染等）"],
    },
    "fixed": {
        "defaultIn": c.DEFAULT_IN, "defaultOff": c.DEFAULT_OFF,
        "presetPhotoReceived": c.PRESETS[0][1],
    },
    "groups": groups,
    "sets": sets,
}

# 檢查：固定回覆不得含禁用詞（沿用定稿包 BANNED）或殘留未處理的〔〕
bad = []
def scan(label, s):
    for w in c.BANNED:
        if w in s: bad.append((label, w))
    if "〔" in s or "〕" in s: bad.append((label, "〔〕"))
for g in groups:
    for t in g["texts"]: scan(g["id"], t)
for sid, s in sets.items():
    for cd in s["cards"]:
        for k in ("tag", "title", "text"): scan(sid, cd[k])
        for b in cd["buttons"]:
            if len(b["label"]) > 20: bad.append((sid, "按鈕過長 " + b["label"]))
scan("defaultIn", c.DEFAULT_IN); scan("defaultOff", c.DEFAULT_OFF)
if bad:
    print("固定回覆含禁用詞/問題：", bad); sys.exit(1)

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "knowledge", "knowledge.json")
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", encoding="utf-8") as f:
    json.dump(knowledge, f, ensure_ascii=False, indent=1)
nk = sum(len(g["keywords"]) for g in groups)
print("OK 寫出", os.path.normpath(out), "｜", len(groups), "組關鍵字", nk, "個 ｜", len(sets), "組多頁訊息")
if dups: print("跨組重複關鍵字（先到先得）：", dups)
