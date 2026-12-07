// REST-клиент справочника сотрудников PlanRadar (server/planradar.js →
// directoryRouter, хранилище — server/planradarPeople.js). Только главный админ.
import { getAuth } from "firebase/auth";

const API_URL = process.env.REACT_APP_CONCRETE_CHAT_API_URL || "http://localhost:4000";
const BASE = `${API_URL}/api/admin/planradar`;

async function request(path, options = {}) {
  const user = getAuth().currentUser;
  if (!user) throw new Error("Не авторизован");
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Ошибка сервера (HTTP ${res.status})`);
  return body;
}

// → { people: [{ email, name, department, special, updatedAt, projectIds }], projects: [{ id, name }], departments, specialDepartments }
export const fetchDirectory = () => request("/people");

// originalEmail — текущий адрес (для нового сотрудника — пусто)
export const savePerson = (originalEmail, person) =>
  request(`/people/${encodeURIComponent(originalEmail || "new")}`, { method: "PUT", body: JSON.stringify(person) });

export const deletePerson = (email) => request(`/people/${encodeURIComponent(email)}`, { method: "DELETE" });

// → { added, deactivated, ...справочник }
export const syncProjects = () => request("/projects/sync", { method: "POST" });
