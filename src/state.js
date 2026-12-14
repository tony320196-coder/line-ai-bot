"use strict";
// 記憶體內狀態：每人最近對話、速率限制、webhook 去重、照片回覆節流（重啟後清空）
class State {
  constructor(cfg, clock = Date.now) {
    this.cfg = cfg; this.clock = clock;
    this.users = new Map();     // userId -> { turns: [{role, content}], hits: [], aiHits: [], lastMedia, lastSeen }
    this.seenEvents = new Map(); // webhookEventId -> ts
    this.day = ""; this.dayCount = 0;
  }
  user(id) {
    let u = this.users.get(id);
    if (!u) { u = { turns: [], hits: [], aiHits: [], lastMedia: 0, notice: 0, lastSeen: 0, photoAsked: false, photoAskedAtTurn: 0, botTurns: 0, sentPhoto: false }; this.users.set(id, u); }
    u.lastSeen = this.clock();
    if (this.users.size > 5000) this.evict();
    return u;
  }
  evict() {
    const cutoff = this.clock() - 6 * 3600e3;
    for (const [k, u] of this.users) if (u.lastSeen < cutoff) this.users.delete(k);
    if (this.users.size > 5000) { const oldest = [...this.users.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen).slice(0, 1000); for (const [k] of oldest) this.users.delete(k); }
  }
  duplicate(eventId) {
    if (!eventId) return false;
    const now = this.clock();
    for (const [k, ts] of this.seenEvents) if (now - ts > 10 * 60e3) this.seenEvents.delete(k);
    if (this.seenEvents.has(eventId)) return true;
    this.seenEvents.set(eventId, now);
    return false;
  }
  // 每人每分鐘上限：'ok' | 'notice'（第一次超過 回一句） | 'drop'
  rate(id) {
    const u = this.user(id), now = this.clock();
    u.hits = u.hits.filter((t) => now - t < 60e3);
    if (u.hits.length >= this.cfg.rateLimitPerMin) {
      if (now - u.notice > 60e3) { u.notice = now; return "notice"; }
      return "drop";
    }
    u.hits.push(now); return "ok";
  }
  // AI 用量：每人每小時＋全站每日（防帳單暴衝）
  aiAllowed(id, tz) {
    const u = this.user(id), now = this.clock();
    u.aiHits = u.aiHits.filter((t) => now - t < 3600e3);
    const day = new Date(now + 8 * 3600e3).toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.dayCount = 0; }
    if (u.aiHits.length >= this.cfg.aiPerHourPerUser || this.dayCount >= this.cfg.aiDailyCap) return false;
    u.aiHits.push(now); this.dayCount++; return true;
  }
  mediaThrottle(id, ms = 120e3) {
    const u = this.user(id), now = this.clock();
    if (now - u.lastMedia < ms) return true;
    u.lastMedia = now; return false;
  }
  history(id) { return this.user(id).turns.slice(); }
  remember(id, userText, botText) {
    const u = this.user(id);
    u.turns.push({ role: "user", content: userText }, { role: "assistant", content: botText });
    const max = this.cfg.memoryTurns * 2;
    if (u.turns.length > max) u.turns.splice(0, u.turns.length - max);
  }
  // 對話狀態：上一則機器人回覆、是否已要過照片
  lastBotText(id) {
    const t = this.user(id).turns.filter((x) => x.role === "assistant");
    return t.length ? t[t.length - 1].content : "";
  }
  convInfo(id) {
    const u = this.user(id);
    return { photoAsked: u.photoAsked, sentPhoto: u.sentPhoto, botTurns: u.botTurns, sincePhotoAsk: u.photoAsked ? u.botTurns - u.photoAskedAtTurn : 0 };
  }
  noteBotReply(id, askedPhotos, sentPhoto) {
    const u = this.user(id);
    u.botTurns++;
    if (askedPhotos && !u.photoAsked) { u.photoAsked = true; u.photoAskedAtTurn = u.botTurns; }
    if (sentPhoto) u.sentPhoto = true;
  }
}
module.exports = { State };
