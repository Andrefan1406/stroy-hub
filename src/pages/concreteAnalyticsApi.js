// REST-клиент дашборда «Аналитика по бетону и раствору» (server/concreteAnalytics.js).
// Тот же паттерн, что и у остальных админ-страниц: Firebase ID-токен в заголовке.
import { getAuth } from "firebase/auth";

const API_URL = process.env.REACT_APP_CONCRETE_CHAT_API_URL || "http://localhost:4000";
const BASE = `${API_URL}/api/admin/concrete-analytics`;

async function request(path, body) {
  const user = getAuth().currentUser;
  if (!user) throw new Error("Не авторизован");
  const res = await fetch(`${BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка сервера (HTTP ${res.status})`);
  return data;
}

export const fetchAnalyticsOptions = () => request("/options");
export const fetchAnalytics = (filters) => request("/dashboard", filters);
export const fetchAnalyticsObjects = (filters) => request("/objects", filters);
