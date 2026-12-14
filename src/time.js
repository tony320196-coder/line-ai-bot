"use strict";
// 台北時間（Asia/Taipei）：是否公休、是否營業中
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const WD_ZH = ["日", "一", "二", "三", "四", "五", "六"];

function taipei(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23",
  }).formatToParts(date);
  const g = (t) => parts.find((p) => p.type === t).value;
  const y = +g("year"), m = +g("month"), d = +g("day");
  const hour = +g("hour"), minute = +g("minute");
  const weekday = WD[g("weekday")];
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lastSunday = weekday === 0 && d + 7 > dim;
  const closedToday = weekday === 1 || lastSunday;
  const mins = hour * 60 + minute;
  const openNow = !closedToday && mins >= 11 * 60 && mins < 19 * 60;
  return {
    y, m, d, hour, minute, weekday, closedToday, lastSunday, openNow,
    label: y + "/" + m + "/" + d + " 週" + WD_ZH[weekday] + " " + String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0"),
  };
}
module.exports = { taipei };
