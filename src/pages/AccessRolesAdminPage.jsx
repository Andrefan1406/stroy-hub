// Личный кабинет админа → «Роли доступа». Главный админ заводит роли, вписывает в них email и отмечает,
// какие разделы роль видит (сейчас — дашборд «Аналитика по бетону и раствору»). Хранится в базе
// (server/accessRoles.js), правится без деплоя. Только главный админ.
import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { addRoleMember, createRole, deleteRole, fetchRoles, removeRoleMember, saveRolePermissions } from "../utils/accessApi";

const AccessRolesAdminPage = () => {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [emails, setEmails] = useState({});       // черновики полей «добавить email» по id роли
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => fetchRoles().then(setData).catch((err) => setError(err.message)), []);
  useEffect(() => { load(); }, [load]);

  const act = async (fn) => {
    setBusy(true); setError("");
    try { await fn(); await load(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const onCreate = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    act(async () => { await createRole(name.trim()); setName(""); });
  };
  const onTogglePermission = (role, key) => act(() => saveRolePermissions(role.id, role.permissions.includes(key) ? role.permissions.filter((p) => p !== key) : [...role.permissions, key]));
  const onAddMember = (e, role) => {
    e.preventDefault();
    const email = (emails[role.id] || "").trim();
    if (!email) return;
    act(async () => { await addRoleMember(role.id, email); setEmails((prev) => ({ ...prev, [role.id]: "" })); });
  };
  const onDelete = (role) => {
    if (window.confirm(`Удалить роль «${role.name}»? Люди из неё потеряют связанные с ней права.`)) act(() => deleteRole(role.id));
  };

  return (
    <div style={s.page}>
      <div style={s.header}>
        <button type="button" onClick={() => navigate("/admin")} style={s.back}>← Назад</button>
        <h1 style={s.title}>Роли доступа</h1>
      </div>
      <p style={s.intro}>Создайте роль, впишите email сотрудников (тот, которым они входят на портал) и отметьте, что роль может открывать. Один человек может быть в нескольких ролях — права складываются. Главному админу доступно всё без ролей.</p>

      {error && <div style={s.errorBox} role="alert">{error}</div>}

      <form onSubmit={onCreate} style={s.createRow}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Название новой роли, например «ПТО»" aria-label="Название новой роли" style={{ ...s.input, width: 300 }} maxLength={80} />
        <button type="submit" disabled={busy || !name.trim()} style={{ ...s.btn, ...(busy || !name.trim() ? s.btnDisabled : null) }}>Создать роль</button>
      </form>

      {!data && !error && <div style={s.muted}>Загрузка…</div>}
      {data && data.roles.length === 0 && <div style={s.muted}>Ролей пока нет</div>}

      <div style={s.grid}>
        {data && data.roles.map((role) => (
          <section key={role.id} style={s.card} aria-label={`Роль ${role.name}`}>
            <div style={s.cardHead}>
              <h2 style={s.cardTitle}>{role.name}</h2>
              <button type="button" onClick={() => onDelete(role)} disabled={busy} style={s.btnDanger} aria-label={`Удалить роль ${role.name}`}>Удалить</button>
            </div>

            <fieldset style={s.fieldset}>
              <legend style={s.label}>Что роль может открывать</legend>
              {data.permissions.map((p) => (
                <label key={p.key} style={s.checkRow}>
                  <input type="checkbox" checked={role.permissions.includes(p.key)} disabled={busy} onChange={() => onTogglePermission(role, p.key)} />
                  {p.title}
                </label>
              ))}
            </fieldset>

            <div>
              <div style={s.label}>Люди ({role.members.length})</div>
              {role.members.length === 0 && <div style={s.muted}>Никого нет</div>}
              <ul style={s.members}>
                {role.members.map((email) => (
                  <li key={email} style={s.member}>
                    <span>{email}</span>
                    <button type="button" onClick={() => act(() => removeRoleMember(role.id, email))} disabled={busy} style={s.link} aria-label={`Убрать ${email} из роли ${role.name}`}>Убрать</button>
                  </li>
                ))}
              </ul>
              <form onSubmit={(e) => onAddMember(e, role)} style={s.addRow}>
                <input type="email" value={emails[role.id] || ""} onChange={(e) => setEmails((prev) => ({ ...prev, [role.id]: e.target.value }))} placeholder="email сотрудника" aria-label={`Добавить email в роль ${role.name}`} style={{ ...s.input, flex: 1, minWidth: 0 }} />
                <button type="submit" disabled={busy || !(emails[role.id] || "").trim()} style={{ ...s.btnGhost, ...(busy || !(emails[role.id] || "").trim() ? s.btnDisabled : null) }}>Добавить</button>
              </form>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};

const s = {
  page: { padding: "24px", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", maxWidth: "1100px", margin: "0 auto" },
  header: { display: "flex", alignItems: "center", gap: "16px", marginBottom: "16px" },
  back: { background: "none", border: "1px solid #ddd", borderRadius: "6px", padding: "6px 12px", cursor: "pointer" },
  title: { margin: 0, fontSize: "22px" },
  intro: { fontSize: "14px", color: "#555", lineHeight: 1.5, marginBottom: "16px", maxWidth: 760 },
  createRow: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "18px" },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "16px" },
  card: { background: "#fff", borderRadius: "12px", padding: "18px", boxShadow: "0 2px 8px rgba(0,0,0,0.08)", display: "flex", flexDirection: "column", gap: "14px" },
  cardHead: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" },
  cardTitle: { margin: 0, fontSize: "17px" },
  fieldset: { border: "1px solid #e3e3e3", borderRadius: "8px", padding: "8px 12px", margin: 0 },
  label: { fontSize: "12px", color: "#666", marginBottom: "4px" },
  checkRow: { display: "flex", alignItems: "center", gap: "8px", fontSize: "14px", padding: "4px 0", cursor: "pointer" },
  members: { listStyle: "none", margin: "0 0 8px", padding: 0 },
  member: { display: "flex", justifyContent: "space-between", gap: "8px", fontSize: "14px", padding: "5px 0", borderBottom: "1px solid #f2f2f2" },
  addRow: { display: "flex", gap: "8px" },
  input: { padding: "8px 10px", border: "1px solid #ccc", borderRadius: "8px", fontSize: "14px", background: "#fff" },
  btn: { background: "#1a5fb4", color: "#fff", border: "none", borderRadius: "8px", padding: "9px 14px", fontSize: "14px", fontWeight: 600, cursor: "pointer" },
  btnDisabled: { opacity: 0.5, cursor: "default" },
  btnGhost: { background: "#fff", color: "#1a5fb4", border: "1px solid #1a5fb4", borderRadius: "8px", padding: "9px 14px", fontSize: "14px", cursor: "pointer" },
  btnDanger: { background: "#fff", color: "#c0392b", border: "1px solid #c0392b", borderRadius: "8px", padding: "6px 10px", fontSize: "13px", cursor: "pointer" },
  link: { background: "none", border: "none", color: "#1a5fb4", textDecoration: "underline", cursor: "pointer", padding: 0, fontSize: "13px" },
  errorBox: { background: "#fdecec", color: "#c0392b", borderRadius: "8px", padding: "10px 12px", fontSize: "13px", marginBottom: "12px" },
  muted: { color: "#888", fontSize: "13px" },
};

export default AccessRolesAdminPage;
