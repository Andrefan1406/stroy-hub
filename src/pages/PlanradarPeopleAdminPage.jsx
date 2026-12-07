// Личный кабинет админа → «Сотрудники на объектах PlanRadar». Кто за какими
// объектами закреплён: по этому справочнику закрывается подача заявок, пока
// по объекту есть просроченные замечания (server/planradar.js). Правится здесь,
// без деплоя; хранится в базе (server/planradarPeople.js). Только главный админ.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { deletePerson, fetchDirectory, savePerson, syncProjects } from "./planradarPeopleApi";

const OTHER = "__other__";
const EMPTY = { originalEmail: "", email: "", name: "", department: "", customDepartment: "", projectIds: [] };

// «YYYY-MM-DD HH:MM:SS» (UTC) → «дд.мм.гггг»
const fmtDate = (utc) => {
  if (!utc) return "";
  const d = new Date(`${utc.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("ru-RU");
};

const PlanradarPeopleAdminPage = () => {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [form, setForm] = useState(null); // null — редактор закрыт
  const [formError, setFormError] = useState("");
  const [projectSearch, setProjectSearch] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchDirectory().then(setData).catch((err) => setError(err.message));
  }, []);

  const projectName = useMemo(() => new Map((data?.projects || []).map((p) => [p.id, p.name])), [data]);
  const special = useMemo(() => new Set(data?.specialDepartments || []), [data]);

  const visiblePeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.people || []).filter((p) =>
      (!q || p.name.toLowerCase().includes(q) || p.email.includes(q) || p.department.toLowerCase().includes(q))
      && (!projectFilter || p.projectIds.includes(projectFilter)));
  }, [data, search, projectFilter]);

  const openEditor = useCallback((person) => {
    setFormError("");
    setProjectSearch("");
    setNotice("");
    if (!person) {
      setForm({ ...EMPTY });
      return;
    }
    const known = (data?.departments || []).includes(person.department);
    setForm({
      originalEmail: person.email,
      email: person.email,
      name: person.name,
      department: !person.department || known ? person.department : OTHER,
      customDepartment: known ? "" : person.department,
      projectIds: [...person.projectIds],
    });
  }, [data]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const toggleProject = (id) => setForm((f) => ({
    ...f,
    projectIds: f.projectIds.includes(id) ? f.projectIds.filter((x) => x !== id) : [...f.projectIds, id],
  }));
  const copyFrom = (email) => {
    const other = data.people.find((p) => p.email === email);
    if (other) set({ projectIds: [...other.projectIds] });
  };

  const department = form ? (form.department === OTHER ? form.customDepartment.trim() : form.department) : "";

  const handleSave = async () => {
    if (busy) return;
    setBusy(true);
    setFormError("");
    try {
      const next = await savePerson(form.originalEmail, {
        email: form.email,
        name: form.name,
        department,
        projectIds: form.projectIds,
      });
      setData(next);
      setNotice(`Сохранено: ${form.name.trim()}. Блокировки по затронутым объектам пересчитаются в течение пары минут.`);
      setForm(null);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (busy || !window.confirm(`Убрать ${form.name || form.originalEmail} из справочника? Он перестанет блокироваться по замечаниям PlanRadar.`)) return;
    setBusy(true);
    setFormError("");
    try {
      setData(await deletePerson(form.originalEmail));
      setNotice(`Удалено: ${form.name || form.originalEmail}.`);
      setForm(null);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await syncProjects();
      setData(res);
      setNotice(`Список объектов обновлён из PlanRadar: новых ${res.added}, скрыто пропавших ${res.deactivated}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const q = projectSearch.trim().toLowerCase();
  const editorProjects = (data?.projects || []).filter((p) => !q || p.name.toLowerCase().includes(q));

  return (
    <div style={s.page}>
      <div style={s.header}>
        <button onClick={() => navigate("/admin")} style={s.back}>← Назад</button>
        <h1 style={s.title}>Сотрудники на объектах PlanRadar</h1>
      </div>

      <p style={s.intro}>
        Пока по объекту есть замечания PlanRadar, просроченные на три дня и больше, закреплённым за ним сотрудникам
        закрыта подача заявок на технику и бетон. У отделов <b>{(data?.specialDepartments || []).join(", ")}</b> своя
        блокировка: их замечания блокируют только их отдел. Остальные отделы на блокировку не влияют.
        Список объектов берётся из PlanRadar и обновляется раз в час сам.
      </p>

      {error && <div style={s.errorBox}>{error}</div>}
      {notice && <div style={s.okBox}>{notice}</div>}

      {form && (
        <div style={s.card}>
          <h2 style={s.cardTitle}>{form.originalEmail ? "Изменить сотрудника" : "Новый сотрудник"}</h2>
          <div style={s.fields}>
            <label style={s.field}>
              <span style={s.label}>Email (как в PlanRadar и на портале)</span>
              <input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} style={{ ...s.input, width: "260px" }} />
            </label>
            <label style={s.field}>
              <span style={s.label}>ФИО</span>
              <input type="text" value={form.name} onChange={(e) => set({ name: e.target.value })} style={{ ...s.input, width: "260px" }} />
            </label>
            <label style={s.field}>
              <span style={s.label}>Отдел</span>
              <select value={form.department} onChange={(e) => set({ department: e.target.value })} style={s.input}>
                <option value="">— не указан —</option>
                {data.departments.map((d) => (
                  <option key={d} value={d}>{special.has(d) ? `${d} — своя блокировка` : d}</option>
                ))}
                <option value={OTHER}>Другой…</option>
              </select>
            </label>
            {form.department === OTHER && (
              <label style={s.field}>
                <span style={s.label}>Название отдела</span>
                <input type="text" value={form.customDepartment} onChange={(e) => set({ customDepartment: e.target.value })} style={s.input} />
              </label>
            )}
          </div>

          <div style={s.field}>
            <div style={s.projectsHead}>
              <span style={s.label}>Объекты: отмечено {form.projectIds.length}</span>
              <label style={s.copyLabel}>
                Как у сотрудника:{" "}
                <select value="" onChange={(e) => copyFrom(e.target.value)} style={{ ...s.input, padding: "4px 6px", fontSize: "13px" }}>
                  <option value="">выбрать…</option>
                  {data.people.filter((p) => p.email !== form.originalEmail).map((p) => (
                    <option key={p.email} value={p.email}>{p.name || p.email} ({p.projectIds.length})</option>
                  ))}
                </select>
              </label>
            </div>
            <input type="search" placeholder="Найти объект…" value={projectSearch} onChange={(e) => setProjectSearch(e.target.value)} style={{ ...s.input, marginBottom: "6px" }} />
            <div style={s.projectList}>
              {editorProjects.map((p) => (
                <label key={p.id} style={s.projectRow}>
                  <input type="checkbox" checked={form.projectIds.includes(p.id)} onChange={() => toggleProject(p.id)} />
                  <span>{p.name}</span>
                </label>
              ))}
              {!editorProjects.length && <div style={s.empty}>Ничего не найдено</div>}
            </div>
          </div>

          {formError && <div style={s.errorBox}>{formError}</div>}
          <div style={s.actions}>
            <button onClick={handleSave} disabled={busy} style={{ ...s.btn, ...(busy ? s.btnDisabled : null) }}>{busy ? "Сохранение…" : "Сохранить"}</button>
            <button onClick={() => setForm(null)} disabled={busy} style={s.btnGhost}>Отмена</button>
            {form.originalEmail && <button onClick={handleDelete} disabled={busy} style={s.btnDanger}>Удалить из справочника</button>}
          </div>
        </div>
      )}

      <div style={s.toolbar}>
        <input type="search" placeholder="Поиск: ФИО, email, отдел" value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...s.input, flex: "1 1 220px" }} />
        <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} style={{ ...s.input, flex: "0 1 240px" }}>
          <option value="">Все объекты</option>
          {(data?.projects || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button onClick={() => openEditor(null)} disabled={!data || busy} style={s.btn}>+ Добавить сотрудника</button>
        <button onClick={handleSync} disabled={!data || busy} style={s.btnGhost}>Обновить объекты из PlanRadar</button>
      </div>

      {!data && !error && <div style={s.empty}>Загрузка…</div>}
      {data && (
        <div style={s.tableWrap}>
          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>Сотрудник</th>
                <th style={s.th}>Отдел</th>
                <th style={s.th}>Объекты</th>
                <th style={s.th}>Изменён</th>
                <th style={s.th} />
              </tr>
            </thead>
            <tbody>
              {visiblePeople.map((p) => (
                <tr key={p.email} style={form?.originalEmail === p.email ? s.rowActive : null}>
                  <td style={s.td}>
                    <div>{p.name || <i style={s.muted}>без ФИО</i>}</div>
                    <div style={s.muted}>{p.email}</div>
                  </td>
                  <td style={s.td}>
                    {p.department}
                    {p.special && <span style={s.badge}>своя блокировка</span>}
                  </td>
                  <td style={s.td}>
                    {p.projectIds.length
                      ? p.projectIds.map((id) => projectName.get(id) || id).sort((a, b) => a.localeCompare(b, "ru")).join(", ")
                      : <span style={s.warn}>не закреплён — не блокируется</span>}
                  </td>
                  <td style={{ ...s.td, whiteSpace: "nowrap" }}>{fmtDate(p.updatedAt)}</td>
                  <td style={s.td}><button onClick={() => openEditor(p)} style={s.link}>Изменить</button></td>
                </tr>
              ))}
              {!visiblePeople.length && (
                <tr><td colSpan={5} style={{ ...s.td, ...s.empty }}>Никого не найдено</td></tr>
              )}
            </tbody>
          </table>
          <div style={s.muted}>Показано {visiblePeople.length} из {data.people.length}</div>
        </div>
      )}
    </div>
  );
};

const s = {
  page: { padding: "24px", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", maxWidth: "1100px", margin: "0 auto" },
  header: { display: "flex", alignItems: "center", gap: "16px", marginBottom: "16px" },
  back: { background: "none", border: "1px solid #ddd", borderRadius: "6px", padding: "6px 12px", cursor: "pointer" },
  title: { margin: 0, fontSize: "22px" },
  intro: { fontSize: "14px", color: "#555", lineHeight: 1.5, marginBottom: "16px" },

  card: { background: "#fff", borderRadius: "12px", padding: "18px", boxShadow: "0 2px 8px rgba(0,0,0,0.08)", display: "flex", flexDirection: "column", gap: "14px", marginBottom: "18px" },
  cardTitle: { margin: 0, fontSize: "17px" },
  fields: { display: "flex", flexWrap: "wrap", gap: "14px" },
  field: { display: "flex", flexDirection: "column", gap: "4px" },
  label: { fontSize: "12px", color: "#888" },
  input: { padding: "8px 10px", border: "1px solid #ccc", borderRadius: "8px", fontSize: "14px", background: "#fff" },
  actions: { display: "flex", gap: "10px", flexWrap: "wrap" },

  btn: { background: "#1a5fb4", color: "#fff", border: "none", borderRadius: "8px", padding: "9px 14px", fontSize: "14px", fontWeight: 600, cursor: "pointer" },
  btnDisabled: { background: "#c8c8c8", cursor: "default" },
  btnGhost: { background: "#fff", color: "#1a5fb4", border: "1px solid #1a5fb4", borderRadius: "8px", padding: "9px 14px", fontSize: "14px", cursor: "pointer" },
  btnDanger: { background: "#fff", color: "#c0392b", border: "1px solid #c0392b", borderRadius: "8px", padding: "9px 14px", fontSize: "14px", cursor: "pointer", marginLeft: "auto" },
  link: { background: "none", border: "none", color: "#1a5fb4", textDecoration: "underline", cursor: "pointer", padding: 0, fontSize: "13px" },

  okBox: { background: "#e7f6ec", color: "#1a7f37", borderRadius: "8px", padding: "10px 12px", fontSize: "13px", marginBottom: "12px" },
  errorBox: { background: "#fdecec", color: "#c0392b", borderRadius: "8px", padding: "10px 12px", fontSize: "13px", marginBottom: "8px" },
  warn: { color: "#8a5a00", fontSize: "13px" },
  muted: { color: "#888", fontSize: "12px" },
  badge: { marginLeft: "6px", background: "#fff4e0", color: "#8a5a00", borderRadius: "10px", padding: "1px 8px", fontSize: "11px", whiteSpace: "nowrap" },

  projectsHead: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "6px" },
  copyLabel: { fontSize: "13px", color: "#555" },
  projectList: { maxHeight: "260px", overflowY: "auto", border: "1px solid #e3e3e3", borderRadius: "8px", padding: "6px 10px", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: "2px 16px" },
  projectRow: { display: "flex", alignItems: "center", gap: "8px", fontSize: "14px", padding: "4px 0", cursor: "pointer" },
  empty: { color: "#888", fontSize: "13px", padding: "8px 0" },

  toolbar: { display: "flex", flexWrap: "wrap", gap: "10px", marginBottom: "12px", alignItems: "center" },
  tableWrap: { background: "#fff", borderRadius: "12px", padding: "8px 12px 12px", boxShadow: "0 2px 8px rgba(0,0,0,0.08)", overflowX: "auto" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: "14px", marginBottom: "8px" },
  th: { textAlign: "left", fontSize: "12px", color: "#888", fontWeight: 500, padding: "8px 6px", borderBottom: "1px solid #eee" },
  td: { padding: "8px 6px", borderBottom: "1px solid #f2f2f2", verticalAlign: "top" },
  rowActive: { background: "#eef5ff" },
};

export default PlanradarPeopleAdminPage;
