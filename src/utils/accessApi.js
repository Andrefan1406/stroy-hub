// REST-клиент ролей доступа (server/accessRoles.js): свои права для любого вошедшего и
// управление ролями — только для главного админа.
import { getAuth } from "firebase/auth";

const API_URL = process.env.REACT_APP_CONCRETE_CHAT_API_URL || "http://localhost:4000";

async function request(path, options = {}) {
  const user = getAuth().currentUser;
  if (!user) throw new Error("Не авторизован");
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...(options.body ? { "Content-Type": "application/json" } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Ошибка сервера (HTTP ${res.status})`);
  return body;
}

// → { admin: boolean, permissions: ['concrete_analytics', …] }
export const fetchMyPermissions = () => request("/api/me/permissions");

// → { roles: [{ id, name, members: [email], permissions: [key] }], permissions: [{ key, title }] }
export const fetchRoles = () => request("/api/admin/access-roles");
export const createRole = (name) => request("/api/admin/access-roles", { method: "POST", body: JSON.stringify({ name }) });
export const saveRolePermissions = (id, permissions) => request(`/api/admin/access-roles/${id}/permissions`, { method: "PUT", body: JSON.stringify({ permissions }) });
export const addRoleMember = (id, email) => request(`/api/admin/access-roles/${id}/members`, { method: "POST", body: JSON.stringify({ email }) });
export const removeRoleMember = (id, email) => request(`/api/admin/access-roles/${id}/members/${encodeURIComponent(email)}`, { method: "DELETE" });
export const deleteRole = (id) => request(`/api/admin/access-roles/${id}`, { method: "DELETE" });
