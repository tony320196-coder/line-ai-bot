# line-ai-bot：Tony燙髮專家 LINE 官方帳號 AI 回覆機器人

LINE 官方帳號「Tony燙髮專家」（@eex9461z）的 Messaging API webhook 服務 部署在 Render（Web Service）

- 客人傳**固定關鍵字**（圖文選單與卡片按鈕送出的字：看髮況／作品／預約／地址／保養⋯）→ 直接回定稿包的固定內容 **不經 AI**
- 其他文字訊息 → AI 用 Tony 的口吻回覆 回覆會再過一次「後處理」：去逗號句號、擋禁用詞、價格一律換成「一對一報價」句
- 照片／影片 → 固定短回覆（通常是看髮況的照片）；貼圖 → 固定短回覆；群組聊天室一律忽略
- AI 失敗或超過約 8 秒 → 自動改回固定訊息 客人不會看到錯誤
- Node.js 20+ **零第三方套件**（只用內建模組） 不需要 npm install

## 專案結構

~~~
src/server.js        HTTP 服務：GET /health、POST /webhook（驗簽章）
src/handler.js       路由：關鍵字 → 固定回覆／其他 → AI
src/knowledge.js     關鍵字比對、固定回覆（含 Flex 多頁訊息）、system prompt
src/postprocess.js   AI 回覆後處理
src/ai.js            OpenAI 相容 chat completions 呼叫（逾時 7.5 秒）
src/state.js         每人最近 6 輪記憶、速率限制、去重（皆在記憶體 重啟會清空）
knowledge/knowledge.json   由定稿包產生的知識庫（已 commit）
scripts/build_knowledge.py 重新產生 knowledge.json
test/run-local.js    本機整合測試（簽章 → webhook → 回覆）
test/unit.test.js    單元測試
render.yaml          Render Blueprint
~~~

## 環境變數

| 變數 | 必填 | 說明 |
|---|---|---|
| `LINE_CHANNEL_SECRET` | 是 | LINE Developers → Basic settings → Channel secret（驗簽章） |
| `LINE_CHANNEL_ACCESS_TOKEN` | 是 | LINE Developers → Messaging API → Channel access token（long-lived） |
| `AI_API_KEY` | 是 | AI 服務的 API key |
| `AI_BASE_URL` | 否 | 預設 `https://api.x.ai/v1`（xAI） 用 OpenAI 就填 `https://api.openai.com/v1` |
| `AI_MODEL` | 否 | 預設 `grok-4.20-0309-non-reasoning`（快速版 約 1 秒回覆）替代方案：`grok-4.7` 搭配 `AI_REASONING_EFFORT=low`（品質略好 但約 2–6 秒 偶而超過 7.5 秒）用 OpenAI 就改成你有權限的模型名稱 |
| `IG_URL` | 建議 | 「作品」回覆下方的「前往 IG」按鈕連結 沒填就不顯示按鈕（網址只在按鈕裡 不會出現在文字） |
| `PARKING_INFO` | 建議 | 停車資訊一句話 沒填時回「我再跟你確認 確認好會親自回你」 |
| `AI_TIMEOUT_MS` | 否 | AI 逾時 預設 7500 |
| `AI_REASONING_EFFORT` | 否 | xAI 的推理模型（如 grok-4.7）預設 `low` 預設的 non-reasoning 模型與其他 AI 服務預設不送（送了會 400）設成空字串就不送 |
| `RATE_LIMIT_PER_MIN` / `AI_PER_HOUR_PER_USER` / `AI_DAILY_CAP` | 否 | 每人每分鐘 8 則／每人每小時 30 次 AI／全站每日 800 次 AI（防帳單暴衝） |
| `DEBUG_LOG` | 否 | 設 `1` 才會在日誌印出客人訊息內容 預設只印長度 |
| `PORT` | 否 | Render 自動提供 本機預設 3000 |

## 設定步驟（照順序）

### 1. 在 LINE 建立 Messaging API 頻道（用現有的官方帳號）

1. 登入 [LINE Official Account Manager](https://manager.line.biz/) 選「Tony燙髮專家」
2. 右上「設定」→「Messaging API」→ 按「啟用 Messaging API」→ 選（或新建）Provider → 同意條款
   這一步會在 LINE Developers 自動建立一個 Messaging API 頻道 連到現有帳號 不會影響好友
3. 到 [LINE Developers Console](https://developers.line.biz/console/) → 該 Provider → 剛建立的頻道
4. **Basic settings** 分頁 → 複製 **Channel secret** → 之後填進 `LINE_CHANNEL_SECRET`
5. **Messaging API** 分頁最下方 → **Channel access token (long-lived)** → 按「Issue」→ 複製 → 之後填進 `LINE_CHANNEL_ACCESS_TOKEN`
   （這兩串都是密碼 不要貼在群組或 commit 進 git）

### 2. 部署到 Render

1. 把這個資料夾推到 GitHub 私人 repo（目前只有本機 git commit 沒有設 remote）
2. Render Dashboard → New → **Blueprint**（讀 `render.yaml`）或 New → Web Service → 選 repo
   - Runtime：Node 啟動指令 `node src/server.js` Health Check Path `/health`
   - Region 建議 Singapore（離台灣近）
3. 在 Environment 填 `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`AI_API_KEY`（render.yaml 裡這三個標了 `sync: false` 所以不會寫進 git） 有的話再加 `IG_URL`、`PARKING_INFO`
4. 部署完成後打開 `https://<service>.onrender.com/health` 應該看到 `{"ok":true,...}`

> **方案：** 免費方案閒置 15 分鐘會休眠 下一位客人傳訊息要等 30 秒以上才醒 可能錯過回覆時效（reply token 約 1 分鐘內有效）
> 正式使用請用 **Starter（約 US$7/月）** 不休眠 `render.yaml` 預設就是 starter

### 3. 設定 Webhook

1. LINE Developers → 頻道 → **Messaging API** 分頁 → **Webhook URL** 填 `https://<service>.onrender.com/webhook` → Update
2. 按 **Verify** 應該顯示 Success（機器人會對空的驗證請求回 200）
3. 把 **Use webhook** 打開

### 4. 關閉後台的關鍵字自動回應（避免一句話被回兩次）

LINE Official Account Manager → 設定 → **回應設定**：

- **聊天**：**開啟**（Tony 仍然可以在聊天室手動回覆客人 機器人回的內容也看得到）
- **Webhook**：開啟
- **自動回應訊息**：**關閉**（舊的關鍵字回覆都停用 由機器人負責）
- **加入好友的歡迎訊息**：可以繼續開（這個和關鍵字回覆是分開的 機器人不處理 follow 事件）

### 5. 驗收

用自己的 LINE 傳：`看髮況`、`作品`、`保養`（應該是固定內容、秒回）→ 再傳「我想留長 現在是平頭」（AI 回覆）→ 傳張照片（固定回覆）
Render Dashboard → Logs 可看到每則走的路徑（`keyword:check` / `ai` / `media`⋯）

## 回覆規則怎麼運作

1. **關鍵字（精準比對）**：整則訊息去掉空白、「」、結尾標點後 與定稿包 18 組、291 個關鍵字**完全相同**才算（例如 `看髮況`、`「看髮況」？` 都會中；「我想問看髮況」不會中 交給 AI）
   圖文選單四顆按鈕送的字（`看髮況` `作品` `預約` `地址`）和卡片按鈕送的字（`保養` `短髮` `想做美式前刺`⋯）都在這張表裡 所以選單永遠是固定回覆
2. **AI**：system prompt 帶 Tony 的店家資訊、服務範圍、說話方式、固定回覆內容與絕對規則（不報價、不用「最」、不說歐美捲、不提 Round2、不確認預約、不確定就說 Tony 會親自回、不做醫療宣稱）＋台北時間與是否公休＋該客人最近 6 輪對話
3. **後處理**：「，；」→ 空格 「。」→ 換行 去驚嘆號與 emoji／愛心 `最`→「很」等替換 `歐美捲`→「美式中長髮」 含 Round2 的句子整句刪掉 含金額（元／塊／$／NT／折／起／優惠）的句子換成「價格我會看過髮況後一對一跟你說⋯」 AI 說「已經幫你預約」會改成「時段我看到會親自回你確認」 若處理後還有禁用詞就放棄這則改用固定訊息
4. **保護**：每人每分鐘 8 則（超過先提醒一次 之後靜默）、每人每小時 30 次 AI、全站每日 800 次 AI（超過回固定訊息）、同一個 webhookEventId 不重複回、連傳多張照片只回一次

## 更新文案

定稿包 `/workspace/line-oa-v2/content.py` 改了之後：

~~~
python3 scripts/build_knowledge.py            # 重新產生 knowledge/knowledge.json（內含禁用詞檢查）
npm test && npm run test:local
git commit -am "update knowledge" && git push   # Render 會重新部署（autoDeploy 預設關閉 需手動 Deploy）
~~~

## 本機測試

~~~
npm test                   # 單元測試（簽章、關鍵字、後處理、公休日）
npm run test:local         # 簽章 fake webhook → 16 句客人問題＋行為檢查（mock AI 與 mock LINE）
AI_API_KEY=xxx npm run test:local   # 有 key 時多跑一輪真實 AI（LINE 端仍是 mock 不會真的發訊息）
~~~

本機真的開服務：`cp .env.example .env` 填好值後 `node --env-file=.env src/server.js` 再用 ngrok 之類的通道把 `/webhook` 暴露給 LINE

## 注意事項

- 記憶、速率限制都在記憶體 服務重啟或重新部署會清空 屬正常
- 機器人用 reply API（免費、不計入推播則數）不使用 push 所以不會主動發訊息
- 客人問「你是機器人嗎」 AI 會老實說是 Tony 的 AI 小助理（規則 10）
- Tony 想親自接手某位客人時 機器人仍會回那位客人的新訊息 要完全手動可暫時關閉 Use webhook（目前版本沒有「每位客人暫停機器人」功能 見待 Tony 決定事項）
