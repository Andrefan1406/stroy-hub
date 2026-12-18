// «Мои заявки» (личный кабинет): вкладки «Текущие» и «История», фильтр по типу заявки.
// Только просмотр. Что считать текущей, а что историей — решает сервер (server/myRequests.js):
// бетон остаётся в текущих, пока не исполнен или не отменён; остальные уходят в историю на следующий день
// после даты работ. Бурение и резка здесь не показываются — у них своя страница со статусами.
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fetchMyRequests } from "../utils/myRequestsApi";

const fmtDate = (iso) => (iso ? iso.split("-").reverse().join(".") : "");
// created_at приходит как UTC «YYYY-MM-DD HH:MM:SS»
const fmtSubmitted = (utc) => {
  const d = new Date(`${String(utc).replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const STATUS_TEXT = { pending: "Ожидает", executed: "Исполнено", cancelled: "Отменено", past: "Дата прошла" };
const STATUS_COLOR = { pending: "#b54708", executed: "#067647", cancelled: "#b42318", past: "#667085" };

const MyRequestsPage = () => {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("current");
  const [type, setType] = useState("");

  useEffect(() => {
    fetchMyRequests().then(setData).catch((err) => setError(err.message));
  }, []);

  const list = data ? (tab === "current" ? data.current : data.history) : [];
  const types = useMemo(() => {
    const map = new Map();
    [...(data?.current || []), ...(data?.history || [])].forEach((r) => map.set(r.formType, r.formLabel));
    return [...map.entries()];
  }, [data]);
  const shown = type ? list.filter((r) => r.formType === type) : list;

  return (
    <div style={s.page}>
      <div style={s.header}>
        <button onClick={() => navigate(-1)} style={s.back}>← Назад</button>
        <h1 style={s.title}>Мои заявки</h1>
      </div>

      <div style={s.tabs}>
        {[["current", "Текущие", data?.current.length], ["history", "История", data?.history.length]].map(([key, label, count]) => (
          <button key={key} onClick={() => setTab(key)} style={{ ...s.tab, ...(tab === key ? s.tabActive : null) }}>
            {label}{count ? ` (${count})` : ""}
          </button>
        ))}
        {types.length > 1 && (
          <select value={type} onChange={(e) => setType(e.target.value)} style={s.select} aria-label="Тип заявки">
            <option value="">Все типы</option>
            {types.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        )}
      </div>

      {error && <div style={s.error}>{error}</div>}
      {!data && !error && <div style={s.muted}>Загрузка…</div>}
      {data && !shown.length && (
        <div style={s.muted}>
          {tab === "current" ? "Текущих заявок нет." : "История пуста."}
          {" "}Здесь показаны заявки, поданные через формы после запуска этого раздела; бурение и резка — на своей странице.
        </div>
      )}

      <div style={s.list}>
        {shown.map((r) => (
          <div key={r.id} style={s.item}>
            <div style={s.itemTop}>
              <span style={s.type}>{r.formLabel}</span>
              <span style={{ ...s.status, color: STATUS_COLOR[r.status] }}>{STATUS_TEXT[r.status]}</span>
            </div>
            <div style={s.object}>{r.objectName || "—"}{r.workDate ? ` · ${fmtDate(r.workDate)}` : ""}</div>
            {r.summary && <div style={s.summary}>{r.summary}</div>}
            <div style={s.muted}>Подана {fmtSubmitted(r.submittedAt)}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

const s = {
  page: { padding: "24px", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", maxWidth: "900px", margin: "0 auto" },
  header: { display: "flex", alignItems: "center", gap: "16px", marginBottom: "20px" },
  back: { background: "none", border: "1px solid #ddd", borderRadius: "6px", padding: "6px 12px", cursor: "pointer" },
  title: { margin: 0, fontSize: "22px" },
  tabs: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "16px", flexWrap: "wrap" },
  tab: { background: "#fff", border: "1px solid #ddd", borderRadius: "8px", padding: "8px 16px", cursor: "pointer", fontSize: "14px" },
  tabActive: { background: "#485875", borderColor: "#485875", color: "#fff" },
  select: { marginLeft: "auto", padding: "8px", borderRadius: "8px", border: "1px solid #ddd", fontSize: "14px" },
  list: { display: "flex", flexDirection: "column", gap: "10px" },
  item: { background: "#fff", borderRadius: "12px", padding: "14px 16px", boxShadow: "0 2px 8px rgba(0,0,0,0.08)", display: "flex", flexDirection: "column", gap: "4px" },
  itemTop: { display: "flex", justifyContent: "space-between", gap: "8px" },
  type: { fontSize: "12px", fontWeight: 700, color: "#485875", textTransform: "uppercase" },
  status: { fontSize: "13px", fontWeight: 600 },
  object: { fontSize: "15px", fontWeight: 700, color: "#222" },
  summary: { fontSize: "14px", color: "#444" },
  muted: { fontSize: "13px", color: "#888" },
  error: { color: "#b42318", marginBottom: "12px" },
};

export default MyRequestsPage;
