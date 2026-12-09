// Okna Tbilisi: landing page + lead collection. No dependencies.
// Env:
//   PORT                 set by Railway
//   DATA_DIR             where leads.jsonl lives (mount a Railway volume here, e.g. /data)
//   ADMIN_KEY            password for /admin (required to view leads)
//   TELEGRAM_BOT_TOKEN   optional: send each lead to Telegram
//   TELEGRAM_CHAT_ID     optional: chat to send leads to
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const LEADS = path.join(DATA_DIR, "leads.jsonl");
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || "";
const INDEX = fs.readFileSync(path.join(__dirname, "public", "index.html"));

fs.mkdirSync(DATA_DIR, { recursive: true });

const hits = new Map(); // ip -> [timestamps]
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 5;
}

const clip = (v, n) => String(v ?? "").trim().slice(0, n);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function readLeads() {
  if (!fs.existsSync(LEADS)) return [];
  return fs.readFileSync(LEADS, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function safeEqual(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function notify(lead) {
  if (!TG_TOKEN || !TG_CHAT) return;
  const text = [
    "🪟 Новая заявка",
    `Имя: ${lead.name}`,
    `Телефон: ${lead.phone}`,
    `Район: ${lead.district}`,
    `Когда: ${lead.when}`,
    lead.issues.length ? `Проблема: ${lead.issues.join(", ")}` : "",
    lead.note ? `Комментарий: ${lead.note}` : "",
  ].filter(Boolean).join("\n");
  try {
    await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TG_CHAT, text }),
    });
  } catch (e) {
    console.error("telegram notify failed:", e.message);
  }
}

function send(res, code, type, body, extra = {}) {
  res.writeHead(code, { "Content-Type": type, "X-Content-Type-Options": "nosniff", ...extra });
  res.end(body);
}

function adminPage(leads) {
  const rows = leads.slice().reverse().map((l) => `<tr><td>${esc(new Date(l.at).toLocaleString("ru-RU", { timeZone: "Asia/Tbilisi" }))}</td><td>${esc(l.name)}</td><td><a href="tel:${esc(l.phone.replace(/[^\d+]/g, ""))}">${esc(l.phone)}</a></td><td>${esc(l.district)}</td><td>${esc(l.when)}</td><td>${esc(l.issues.join(", "))}</td><td>${esc(l.note)}</td></tr>`).join("");
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Заявки</title><meta name="robots" content="noindex">
<style>body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#0d1418;padding:24px max(4vw,16px)}h1{font-size:28px;margin:0 0 6px}p{color:#55626a;margin:0 0 18px}.s{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:760px}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #e3e8ea;vertical-align:top}th{font-size:13px;color:#55626a}td:first-child{white-space:nowrap}a{color:#c4532f}</style></head>
<body><h1>Заявки: ${leads.length}</h1><p>Новые сверху. <a href="/admin/leads.csv?key=${encodeURIComponent(ADMIN_KEY)}">Скачать CSV</a></p>
<div class="s"><table><thead><tr><th>Когда</th><th>Имя</th><th>Телефон</th><th>Район</th><th>Удобно</th><th>Проблема</th><th>Комментарий</th></tr></thead><tbody>${rows || '<tr><td colspan="7">Пока пусто</td></tr>'}</tbody></table></div></body></html>`;
}

function csv(leads) {
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const head = ["at", "name", "phone", "district", "when", "issues", "note", "lang"];
  return "﻿" + [head.join(","), ...leads.map((l) => [l.at, l.name, l.phone, l.district, l.when, l.issues.join("; "), l.note, l.lang].map(q).join(","))].join("\n");
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    return send(res, 200, "text/html; charset=utf-8", INDEX, { "Cache-Control": "public, max-age=300" });
  }
  if (req.method === "GET" && url.pathname === "/health") return send(res, 200, "text/plain", "ok");

  if (req.method === "POST" && url.pathname === "/api/lead") {
    let raw = "";
    req.on("data", (c) => { raw += c; if (raw.length > 20000) req.destroy(); });
    req.on("end", () => {
      let b;
      try { b = JSON.parse(raw); } catch { return send(res, 400, "application/json", '{"error":"bad json"}'); }
      if (b.website) return send(res, 200, "application/json", '{"ok":true}'); // honeypot
      if (limited(ip)) return send(res, 429, "application/json", '{"error":"too many"}');
      const lead = {
        at: new Date().toISOString(),
        name: clip(b.name, 80),
        phone: clip(b.phone, 30),
        district: clip(b.district, 60),
        when: clip(b.when, 60),
        issues: Array.isArray(b.issues) ? b.issues.slice(0, 10).map((i) => clip(i, 60)) : [],
        note: clip(b.note, 1000),
        lang: clip(b.lang, 5),
      };
      const digits = lead.phone.replace(/\D/g, "");
      if (lead.name.length < 2 || digits.length < 9 || digits.length > 15) return send(res, 422, "application/json", '{"error":"invalid"}');
      fs.appendFileSync(LEADS, JSON.stringify(lead) + "\n");
      console.log("lead", lead.at, lead.district);
      notify(lead);
      send(res, 200, "application/json", '{"ok":true}');
    });
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/admin")) {
    const key = url.searchParams.get("key") || "";
    if (!ADMIN_KEY || !safeEqual(key, ADMIN_KEY)) {
      return send(res, 401, "text/html; charset=utf-8", '<!DOCTYPE html><meta name="viewport" content="width=device-width"><form style="font:16px system-ui;padding:40px"><p>Пароль</p><input name="key" type="password" style="font:16px system-ui;padding:10px"> <button style="font:16px system-ui;padding:10px 16px">Войти</button></form>');
    }
    if (url.pathname === "/admin/leads.csv") return send(res, 200, "text/csv; charset=utf-8", csv(readLeads()), { "Content-Disposition": 'attachment; filename="leads.csv"' });
    return send(res, 200, "text/html; charset=utf-8", adminPage(readLeads()), { "Cache-Control": "no-store" });
  }

  send(res, 404, "text/plain", "Not found");
});

server.listen(PORT, () => console.log(`listening on ${PORT}, data in ${DATA_DIR}`));
