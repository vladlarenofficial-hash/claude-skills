// Telegram bot: collects a lead step by step and forwards every lead to the owner chats.
// Owner registers by sending "/admin <ADMIN_KEY>" to the bot once.
const fs = require("fs");
const path = require("path");

module.exports = function createBot({ token, dataDir, adminKey, saveLead }) {
  const API = `https://api.telegram.org/bot${token}`;
  const ADMINS = path.join(dataDir, "tg-admins.json");
  const sessions = new Map(); // chatId -> { step, lead, lang }

  const loadAdmins = () => { try { return JSON.parse(fs.readFileSync(ADMINS, "utf8")); } catch { return []; } };
  const saveAdmins = (a) => fs.writeFileSync(ADMINS, JSON.stringify(a));

  async function call(method, body) {
    try {
      const r = await fetch(`${API}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!j.ok) console.error("tg", method, j.description);
      return j;
    } catch (e) { console.error("tg", method, e.message); }
  }

  const T = {
    ru: {
      hello: "Здравствуйте! Это Okna Tbilisi — ремонт и регулировка окон по всему Тбилиси.\n\nОставьте заявку прямо здесь, это минута. Нажмите кнопку ниже, чтобы отправить номер телефона, или напишите его сообщением.",
      phoneBtn: "📱 Отправить мой номер",
      badPhone: "Не похоже на номер телефона. Напишите его в формате +995 5XX XX XX XX или нажмите кнопку.",
      issue: "Что случилось с окнами? Выберите или напишите своими словами.",
      issues: ["Дует", "Не закрывается", "Сломана ручка", "Запотевает", "Треснул стеклопакет", "Москитная сетка", "Балконная дверь", "Другое"],
      district: "В каком районе вы находитесь?",
      districts: ["Ваке", "Сабуртало", "Мтацминда", "Старый город", "Чугурети", "Дидубе", "Надзаладеви", "Глдани", "Исани", "Самгори", "Дидгори", "Другой"],
      note: "Добавьте комментарий: адрес, сколько окон, когда удобно. Или нажмите «Пропустить».",
      skip: "Пропустить",
      done: (n) => `Спасибо! Заявка №${n} принята ✅\nМастер перезвонит в течение 30 минут в рабочее время, с 9:00 до 21:00.\n\nЕсли нужно что-то добавить, просто напишите сюда.`,
      extra: "Передали мастеру 👍",
      again: "Чтобы оставить новую заявку, отправьте /start",
    },
    ka: {
      hello: "გამარჯობა! ეს არის Okna Tbilisi — ფანჯრების შეკეთება და რეგულირება მთელ თბილისში.\n\nდატოვეთ განაცხადი აქვე, ერთი წუთია. დააჭირეთ ღილაკს ნომრის გასაგზავნად ან დაწერეთ შეტყობინებით.",
      phoneBtn: "📱 ჩემი ნომრის გაგზავნა",
      badPhone: "ეს ტელეფონის ნომერს არ ჰგავს. დაწერეთ ფორმატით +995 5XX XX XX XX ან დააჭირეთ ღილაკს.",
      issue: "რა მოუვიდა ფანჯრებს? აირჩიეთ ან დაწერეთ თქვენი სიტყვებით.",
      issues: ["უბერავს", "არ იკეტება", "სახელური გატყდა", "ორთქლდება", "მინაპაკეტი გაიბზარა", "კოღოს ბადე", "აივნის კარი", "სხვა"],
      district: "რომელ რაიონში ხართ?",
      districts: ["ვაკე", "საბურთალო", "მთაწმინდა", "ძველი თბილისი", "ჩუღურეთი", "დიდუბე", "ნაძალადევი", "გლდანი", "ისანი", "სამგორი", "დიდგორი", "სხვა"],
      note: "დაამატეთ კომენტარი: მისამართი, რამდენი ფანჯარა, როდის გაწყობთ. ან დააჭირეთ «გამოტოვება».",
      skip: "გამოტოვება",
      done: (n) => `გმადლობთ! განაცხადი №${n} მიღებულია ✅\nოსტატი დაგირეკავთ 30 წუთში, სამუშაო საათებში 9:00-დან 21:00-მდე.\n\nთუ რამე დასამატებელია, უბრალოდ დაწერეთ აქ.`,
      extra: "გადავეცით ოსტატს 👍",
      again: "ახალი განაცხადისთვის გაგზავნეთ /start",
    },
  };

  const rows = (arr, n = 2) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n).map((text) => ({ text }))); return out; };
  const kb = (keyboard) => ({ keyboard, resize_keyboard: true, one_time_keyboard: true });
  const who = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ") || "—";

  async function notifyAdmins(text) {
    for (const id of loadAdmins()) await call("sendMessage", { chat_id: id, text, disable_web_page_preview: true });
  }

  function leadText(l) {
    return [
      `🪟 Новая заявка${l.source === "telegram" ? " из Telegram" : " с сайта"}`,
      `Имя: ${l.name}`,
      l.tg ? `Telegram: ${l.tg}` : "",
      `Телефон: ${l.phone}`,
      l.district ? `Район: ${l.district}` : "",
      l.when ? `Когда: ${l.when}` : "",
      l.issues && l.issues.length ? `Проблема: ${l.issues.join(", ")}` : "",
      l.note ? `Комментарий: ${l.note}` : "",
    ].filter(Boolean).join("\n");
  }

  async function handle(update) {
    const m = update.message;
    if (!m || !m.chat || m.chat.type !== "private") return;
    const chat = m.chat.id, u = m.from || {}, text = (m.text || "").trim();

    if (text.startsWith("/admin")) {
      const key = text.split(/\s+/)[1] || "";
      if (adminKey && key === adminKey) {
        const a = loadAdmins(); if (!a.includes(chat)) { a.push(chat); saveAdmins(a); }
        return call("sendMessage", { chat_id: chat, text: "Готово: сюда будут приходить все заявки с сайта и из бота. Отключить: /unadmin" });
      }
      return call("sendMessage", { chat_id: chat, text: "Неверный пароль." });
    }
    if (text === "/unadmin") {
      saveAdmins(loadAdmins().filter((x) => x !== chat));
      return call("sendMessage", { chat_id: chat, text: "Больше не присылаю заявки в этот чат." });
    }

    let s = sessions.get(chat);
    if (text.startsWith("/start") || !s) {
      if (!text.startsWith("/start") && s === undefined && sessions.has(`done:${chat}`)) {
        // follow-up message after a finished lead: forward it
        const lang = sessions.get(`done:${chat}`);
        await notifyAdmins(`✉️ Дополнение от ${who(u)}${u.username ? " (@" + u.username + ")" : ""}:\n${text || "[не текст]"}`);
        return call("sendMessage", { chat_id: chat, text: T[lang].extra });
      }
      const lang = (u.language_code || "").startsWith("ka") ? "ka" : "ru";
      s = { step: "phone", lang, lead: { name: who(u), tg: u.username ? "@" + u.username : `id ${u.id}`, issues: [] } };
      sessions.set(chat, s);
      return call("sendMessage", { chat_id: chat, text: T[lang].hello, reply_markup: { keyboard: [[{ text: T[lang].phoneBtn, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
    }

    const t = T[s.lang];
    if (s.step === "phone") {
      const phone = m.contact ? m.contact.phone_number : text;
      const digits = String(phone).replace(/\D/g, "");
      if (digits.length < 9 || digits.length > 15) return call("sendMessage", { chat_id: chat, text: t.badPhone });
      s.lead.phone = (m.contact && !phone.startsWith("+") ? "+" : "") + phone;
      s.step = "issue";
      return call("sendMessage", { chat_id: chat, text: t.issue, reply_markup: kb(rows(t.issues)) });
    }
    if (s.step === "issue") {
      if (!text) return;
      s.lead.issues = [text.slice(0, 200)];
      s.step = "district";
      return call("sendMessage", { chat_id: chat, text: t.district, reply_markup: kb(rows(t.districts, 3)) });
    }
    if (s.step === "district") {
      if (!text) return;
      s.lead.district = text.slice(0, 60);
      s.step = "note";
      return call("sendMessage", { chat_id: chat, text: t.note, reply_markup: kb([[{ text: t.skip }]]) });
    }
    if (s.step === "note") {
      s.lead.note = text && text !== t.skip ? text.slice(0, 1000) : "";
      const lead = { at: new Date().toISOString(), source: "telegram", lang: s.lang, when: "", ...s.lead };
      const n = saveLead(lead);
      sessions.delete(chat);
      sessions.set(`done:${chat}`, s.lang);
      if (sessions.size > 10000) sessions.clear();
      await call("sendMessage", { chat_id: chat, text: t.done(n), reply_markup: { remove_keyboard: true } });
      return notifyAdmins(leadText(lead));
    }
  }

  async function setWebhook(url, secret) {
    const r = await call("setWebhook", { url, secret_token: secret, allowed_updates: ["message"], drop_pending_updates: false });
    console.log("telegram webhook", r && r.ok ? "set" : "failed", url.replace(/\/tg\/.*/, "/tg/…"));
  }

  return { handle, notifyAdmins, leadText, setWebhook };
};
