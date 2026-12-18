// «Мои заявки»: копия поданной заявки уходит на наш бэкенд (server/myRequests.js) вместе с
// email автора из Firebase-токена — в Google Таблицах email не хранится, а личный кабинет
// отбирает заявки именно по нему.
import { getAuth } from "firebase/auth";

const API_URL = process.env.REACT_APP_CONCRETE_CHAT_API_URL || "http://localhost:4000";
const BASE = `${API_URL}/api/my-requests`;

// Поля, которые не копируем в «Мои заявки»: контакты и служебное.
const SKIP_FIELDS = new Set(["fullName", "phone", "responsibleName", "responsiblePhone", "submissionId"]);

// Из каких полей формы собирается краткая строка заявки в списке (по порядку).
const SUMMARY_FIELDS = {
  concrete: ["time", "category", "position", "material", "quantity"],
  equipment: ["startTime", "equipmentName", "quantity", "position"],
  elec: ["startTime", "workCategory", "workDescription", "position"],
  geo: ["workType", "workDescription", "konstruktiv", "position"],
  blb: ["product", "brand", "quantity", "position"],
  znb: ["product", "brand", "quantity", "position"],
  lab: ["test", "position", "constructive"],
};

const summarize = (formType, row) => (SUMMARY_FIELDS[formType] || [])
  .map((key) => {
    const value = row[key];
    if (value === undefined || value === null || String(value).trim() === "") return "";
    return key === "quantity" && formType === "concrete" ? `${value} м³` : String(value).trim();
  })
  .filter(Boolean)
  .join(" · ");

export function toMyRequestRows(formType, payloadRows) {
  return payloadRows.map((row) => ({
    objectName: row.object || row.objectCategory || "",
    workDate: row.date || "",
    summary: summarize(formType, row),
    details: Object.fromEntries(Object.entries(row).filter(([key]) => !SKIP_FIELDS.has(key))),
  }));
}

// Вызывается ПОСЛЕ успешной отправки в Google Таблицу и никогда не бросает: сбой копии не
// должен ломать подачу заявки (та же идея fail-open, что у gate-проверок). Результат не ждём.
export function recordMyRequest(formType, submissionId, payloadRows) {
  (async () => {
    try {
      const user = getAuth().currentUser;
      if (!user) return;
      const res = await fetch(BASE, {
        method: "POST",
        headers: { Authorization: `Bearer ${await user.getIdToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId, formType, rows: toMyRequestRows(formType, payloadRows) }),
      });
      if (!res.ok) console.error("Не удалось сохранить заявку в «Мои заявки»: HTTP", res.status);
    } catch (err) {
      console.error("Не удалось сохранить заявку в «Мои заявки»:", err);
    }
  })();
}

export async function fetchMyRequests() {
  const user = getAuth().currentUser;
  if (!user) throw new Error("Не авторизован");
  const res = await fetch(BASE, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Ошибка сервера (HTTP ${res.status})`);
  }
  return res.json();
}
