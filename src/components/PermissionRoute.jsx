// Гейт по праву доступа (роли задаёт главный админ в /admin/access-roles). Только UX: настоящая
// проверка — на бэкенде (server/accessRoles.js → requirePermission) на каждый запрос.
// В отличие от gate-проверок форм здесь fail-closed: если права проверить не удалось, страницу не открываем.
import React, { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { fetchMyPermissions } from "../utils/accessApi";

export default function PermissionRoute({ permission, children }) {
  const [status, setStatus] = useState("checking"); // checking | ok | denied
  useEffect(() => {
    let alive = true;
    fetchMyPermissions()
      .then((p) => alive && setStatus(p.admin || p.permissions.includes(permission) ? "ok" : "denied"))
      .catch(() => alive && setStatus("denied"));
    return () => { alive = false; };
  }, [permission]);

  if (status === "checking") return <div style={{ padding: 30 }}>Проверка доступа...</div>;
  if (status === "denied") return <Navigate to="/" replace />;
  return children;
}
