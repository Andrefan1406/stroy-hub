// Дашборд «Аналитика по бетону и раствору» (только админ): фильтры сверху (объекты, период,
// материал, план/факт, категории и марки чипами), плитки и пять блоков — динамика, рейтинг
// объектов, структура, план и факт, возраст заявок. Все цифры считает сервер
// (server/concreteAnalytics.js) под выбранные фильтры; клик по объекту, категории или марке
// добавляет чип в фильтр и пересчитывает страницу.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, BarChart,
} from "recharts";
import { downloadExcel } from "./concreteAnalyticsExcel";
import { fetchMyPermissions } from "../utils/accessApi";
import { fetchAnalytics, fetchAnalyticsObjects, fetchAnalyticsOptions } from "./concreteAnalyticsApi";
import {
  AGE_BUCKET_LABELS, ageCap, buildDynamics, buildPlanFact, buildYearCompare, fmtDate, fmtHours, fmtK, fmtMonth, fmtMonthFull, fmtNum, fmtRequests, presetRange, toggle,
} from "./concreteAnalyticsUtils";

const C = { concrete: "#2f6fb0", mortar: "#e8892b", plan: "#b9c1cd", dark: "#2b3a55", green: "#1f9d6b", age: "#7b5ea7", red: "#c0392b", grid: "#e6e9ef", muted: "#5f6b80" };
const YEAR_COLORS = ["#a9b4c6", "#5f86b8", "#14325c", "#7aa6d6"];
const CAT_COLORS = ["#2f6fb0", "#5f9bd1", "#8fc0e6", "#e8892b", "#f3b36b", "#9aa5b8", "#c9d0db"];
const PERIODS = [["month", "Месяц"], ["quarter", "Квартал"], ["year", "Год"], ["all", "Всё время"]];
const INITIAL = { objects: [], categories: [], grades: [], material: "both", metric: "fact", period: "all", from: "", to: "" };

const PAGE_CSS = `
.ca-kpi small{color:#5f6b80;font-size:12px}.ca-kpi b{font-size:28px;color:#2b3a55;margin:3px 0 2px}.ca-kpi span{font-size:12px;color:#5f6b80}
.ca-rank{display:grid;grid-template-columns:22px minmax(90px,140px) 1fr 82px 48px 92px 56px;gap:10px;align-items:center}
.ca-dist{display:grid;grid-template-columns:130px 1fr 52px 50px;gap:10px;align-items:center}
.ca-dist.ca-dist-full{grid-template-columns:150px 1fr 70px 60px 110px}
.ca-icon-btn:focus-visible,.ca-text-btn:focus-visible,[role=button]:focus-visible{outline:2px solid #2f6fb0;outline-offset:2px}
@media (max-width:640px){
  .ca-page{padding:12px 12px 28px !important}
  .ca-rank{grid-template-columns:22px 1fr auto auto;row-gap:4px}
  .ca-rank .ca-rank-bar{grid-column:2 / -1;grid-row:2}
  .ca-rank .ca-rank-share,.ca-rank .ca-rank-cnt{display:none}
  .ca-dist,.ca-dist.ca-dist-full{grid-template-columns:96px 1fr 44px 44px}
  .ca-dist .ca-dist-extra{display:none}
  .ca-overlay{padding:8px !important}
  .ca-panel{padding:14px 12px !important}
  .ca-donut-row{justify-content:center}
  .ca-title{font-size:21px !important}
}`;

const axis = { fontSize: 11, fill: C.muted };
// Enter и пробел для строк-«кнопок» (div с role=button).
const onActivate = (fn) => (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); }
};
const round1 = (v) => Math.round(v * 10) / 10;

// ---------- мелкие элементы интерфейса
const Seg = ({ value, options, onChange }) => (
  <div style={s.seg}>
    {options.map(([key, label]) => (
      <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} style={{ ...s.segBtn, ...(value === key ? s.segOn : null) }}>{label}</button>
    ))}
  </div>
);

const Chip = ({ children, onRemove, muted, title }) => (
  <span style={muted ? { ...s.chip, opacity: 0.55 } : s.chip} title={title}>{children}<button type="button" onClick={onRemove} style={s.chipX} aria-label="Убрать">×</button></span>
);

// Карточка графика. expand = { render, head, rows, file, charts?, hint?, showTable? } — тогда в углу появляется кнопка
// «развернуть»: график открывается на весь экран в более подробном виде (render), с таблицей и выгрузкой в Excel (данные и диаграммы).
const Card = ({ title, hint, legend, children, style, expand }) => {
  const [open, setOpen] = useState(false);
  const panelRef = useRef(null);
  const triggerRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const onDownload = async () => {
    setBusy(true); setFail("");
    try { await downloadExcel(expand.file, expand.head, expand.rows, expand.charts); }
    catch (err) { setFail(`Не удалось сформировать файл: ${err.message || "ошибка"}. Попробуйте ещё раз.`); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    if (!open) return undefined;
    const trigger = triggerRef.current;
    const focusables = () => [...panelRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled);
    const onKey = (e) => {
      if (e.key === "Escape") { setOpen(false); return; }
      if (e.key !== "Tab" || !panelRef.current) return;
      // фокус не уходит за пределы окна: Tab с последнего элемента — на первый и наоборот
      const list = focusables();
      if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; trigger?.focus(); };
  }, [open]);
  return (
    <div style={{ ...s.card, ...style }}>
      <div style={s.cardHead}>
        <h3 style={s.cardTitle}>{title}</h3>
        {expand && (
          <button type="button" ref={triggerRef} className="ca-icon-btn" style={s.iconBtn} onClick={() => setOpen(true)} aria-label={`Развернуть: ${title}`} title="Развернуть на весь экран">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" /></svg>
          </button>
        )}
      </div>
      {hint && <div style={s.hint}>{hint}</div>}
      {legend && <div style={s.legend}>{legend}</div>}
      {children}
      {expand && open && (
        <div style={s.overlay} className="ca-overlay" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div style={s.overlayPanel} className="ca-panel" data-testid="ca-panel" ref={panelRef} tabIndex={-1}>
            <div style={s.cardHead}>
              <h2 style={{ ...s.cardTitle, fontSize: 20 }}>{title}</h2>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                <button type="button" className="ca-text-btn" style={s.textBtn} disabled={busy} onClick={onDownload}>{busy ? "Готовлю файл…" : "Скачать Excel"}</button>
                <button type="button" className="ca-text-btn" style={s.textBtn} onClick={() => setOpen(false)} aria-label="Свернуть">Свернуть ✕</button>
              </div>
            </div>
            {fail && <div style={s.error} role="alert">{fail}</div>}
            <div style={s.hint}>{expand.hint || hint}</div>
            {legend && <div style={s.legend}>{legend}</div>}
            {expand.render()}
            {expand.showTable !== false && (
              <div style={{ overflowX: "auto", marginTop: 18 }}>
                <table style={s.table}>
                  <thead><tr>{expand.head.map((h, i) => <th key={h} style={{ ...s.th, textAlign: i >= (expand.leftCols || 1) ? "right" : "left" }}>{h}</th>)}</tr></thead>
                  <tbody>{expand.rows.map((r, ri) => <tr key={ri} style={expand.rowStyle ? expand.rowStyle(r) : undefined}>{r.map((c, i) => <td key={i} style={{ ...s.td, textAlign: i >= (expand.leftCols || 1) ? "right" : "left" }}>{c === null || c === undefined || c === "" ? "—" : typeof c === "number" ? (Number.isInteger(c) ? fmtNum(c) : String(c).replace(".", ",")) : c}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const LegendDot = ({ color, children }) => <span style={s.legendItem}><i style={{ ...s.dot, background: color }} />{children}</span>;

const Tip = ({ active, payload, label, render }) => {
  if (!active || !payload || !payload.length) return null;
  return <div style={s.tooltip}><div style={{ fontWeight: 700, marginBottom: 4 }}>{render.title(label, payload)}</div>{render.rows(payload)}</div>;
};

const Row = ({ color, name, value }) => (
  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
    {color && <i style={{ ...s.dot, background: color }} />}<span>{name}: {value}</span>
  </div>
);

// ---------- выбор объектов: поиск + множественный выбор
const ObjectPicker = ({ options, selected, onChange }) => {
  const available = useMemo(() => new Set(options.map((o) => o.name)), [options]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options.filter((o) => !q || o.name.toLowerCase().includes(q)).slice(0, 60);
  }, [options, query]);
  return (
    <div style={{ position: "relative" }} ref={ref}>
      <div style={s.multi} onClick={() => setOpen(true)}>
        {selected.map((name) => {
          const empty = !available.has(name);
          return <Chip key={name} muted={empty} title={empty ? "Нет данных за выбранный период и фильтры" : undefined} onRemove={() => onChange(selected.filter((n) => n !== name))}>{name}{empty ? " · нет данных" : ""}</Chip>;
        })}
        <input
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder={selected.length ? "Добавить…" : `Все объекты · выбрать из ${options.length}…`}
          style={s.multiInput}
        />
      </div>
      {open && (
        <div style={s.dropdown}>
          {!list.length && <div style={s.dropEmpty}>Ничего не найдено</div>}
          {list.map((o) => (
            <label key={o.name} style={s.dropRow}>
              <input type="checkbox" checked={selected.includes(o.name)} onChange={() => onChange(toggle(selected, o.name))} />
              <span style={{ flex: 1 }}>{o.name}</span>
              <span style={s.dropMeta}>{fmtRequests(o.requests)}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------- столбик возраста: слишком высокий обрезается разрывом и подписывается настоящим значением
const makeAgeBar = (cap) => function AgeBar({ x, y, width, height, payload }) {
  if (!height || height <= 0) return null;
  const over = payload.hours > cap;
  const fill = payload.hours >= 48 ? C.red : C.age;
  if (!over) return <rect x={x} y={y} width={width} height={height} fill={fill} />;
  const cut = y + 12;
  return (
    <g>
      <rect x={x} y={y} width={width} height={Math.max(0, cut - y - 3)} fill={fill} />
      <rect x={x} y={cut + 5} width={width} height={Math.max(0, height - 17)} fill={fill} />
      <polyline points={`${x - 3},${cut + 4} ${x + width * 0.25},${cut - 2} ${x + width * 0.5},${cut + 4} ${x + width * 0.75},${cut - 2} ${x + width + 3},${cut + 4}`} fill="none" stroke="#fff" strokeWidth="3" />
      <text x={x + width + 6} y={y + 9} fontSize="11" fontWeight="700" fill={fill}>{fmtHours(payload.hours)}</text>
    </g>
  );
};

const ConcreteAnalyticsPage = () => {
  const navigate = useNavigate();
  // «Назад»: админ возвращается в админский кабинет, сотрудник с ролью — в свой (/account)
  const [isSiteAdmin, setIsSiteAdmin] = useState(false);
  useEffect(() => {
    let alive = true;
    fetchMyPermissions().then((p) => alive && setIsSiteAdmin(Boolean(p.admin))).catch(() => {});
    return () => { alive = false; };
  }, []);
  const [options, setOptions] = useState(null);
  const [filters, setFilters] = useState(INITIAL);
  const [wdGroup, setWdGroup] = useState("day"); // график 8: «day» — по дням недели, «kind» — по цветам (все подачи, потом плановые, потом отгрузки)
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  useEffect(() => { fetchAnalyticsOptions().then(setOptions).catch((err) => setError(err.message)); }, []);

  useEffect(() => {
    const id = ++requestId.current;
    setLoading(true);
    fetchAnalytics(filters)
      .then((d) => { if (id === requestId.current) { setData(d); setError(""); } })
      .catch((err) => { if (id === requestId.current) setError(err.message); })
      .finally(() => { if (id === requestId.current) setLoading(false); });
  }, [filters]);

  // список объектов зависит от всех фильтров, кроме самого выбора объектов
  const [objectList, setObjectList] = useState(null);
  const { objects: _selected, ...objectFilters } = filters;
  const objectKey = JSON.stringify(objectFilters);
  useEffect(() => {
    let alive = true;
    fetchAnalyticsObjects(JSON.parse(objectKey)).then((list) => { if (alive) setObjectList(list); }).catch(() => { if (alive) setObjectList(null); });
    return () => { alive = false; };
  }, [objectKey]);

  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const setPeriod = (key) => set({ period: key, ...presetRange(key) });
  const metricName = filters.metric === "plan" ? "план" : "факт";
  const materialName = { both: "бетон + раствор", concrete: "бетон", mortar: "раствор" }[filters.material];
  const catLabel = (key) => options?.categories.find((c) => c.key === key)?.label || key;

  // ---------- ряды для графиков
  const dynamics = useMemo(() => (data ? buildDynamics(data.monthly) : []), [data]);
  const yearCompare = useMemo(() => buildYearCompare(dynamics), [dynamics]);
  const planFact = useMemo(() => (data ? buildPlanFact(data.planFact) : []), [data]);
  const percents = planFact.map((r) => r.percent).filter((p) => p !== null);
  const percentMin = percents.length ? Math.max(0, Math.min(95, Math.floor(Math.min(...percents) / 5) * 5)) : 90;
  const percentMax = percents.length ? Math.max(105, Math.ceil(Math.max(...percents) / 5) * 5) : 105;
  const ageRows = useMemo(() => (data ? data.age.monthly.map((r) => ({ ...r, label: fmtMonth(r.month) })) : []), [data]);
  const cap = ageCap(ageRows.map((r) => r.hours));
  const AgeBar = useMemo(() => makeAgeBar(cap), [cap]);
  const ratingMax = data?.rating[0]?.total || 1;
  const distMax = data ? Math.max(1, ...data.age.distribution.map((b) => b.requests)) : 1;
  const distTotal = data ? data.age.distribution.reduce((sum, b) => sum + b.requests, 0) : 0;
  const noData = data && !dynamics.length;
  const catTotalAll = data ? data.structure.categoriesAll.reduce((sum, c) => sum + c.volume, 0) : 0;
  const gradesTotalAll = data ? data.structure.gradesAll.reduce((sum, g) => sum + g.volume, 0) : 0;

  // ---------- графики в обычном и развёрнутом виде (в развёрнутом выше, с подписями значений)
  const dynamicsChart = (h, labels) => (
    <div role="img" aria-label={`Динамика по месяцам: с ${dynamics.length ? fmtMonthFull(dynamics[0].month) : "—"} по ${dynamics.length ? fmtMonthFull(dynamics[dynamics.length - 1].month) : "—"}; бетон ${fmtNum(data.totals.concrete.volume)} м³, раствор ${fmtNum(data.totals.mortar.volume)} м³${data.bestMonth ? `; рекорд — ${fmtMonthFull(data.bestMonth.month)}, ${fmtNum(data.bestMonth.volume)} м³` : ""}. Значения по месяцам — в таблице развёрнутого вида.`}>
    <ResponsiveContainer width="100%" height={h}>
      <ComposedChart data={dynamics.map((d) => ({ ...d, total: Math.round(d.total) }))} margin={{ top: labels ? 26 : 10, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} tick={axis} minTickGap={labels ? 8 : 28} />
        <YAxis yAxisId="l" tick={axis} tickFormatter={fmtNum} width={52} />
        <YAxis yAxisId="r" orientation="right" tick={axis} tickFormatter={(v) => `${Math.round(v / 1000)}k`} width={44} />
        <Tooltip content={<Tip render={{
          title: (l) => fmtMonthFull(l),
          rows: (p) => { const d = p[0].payload; return (<><Row color={C.concrete} name="Бетон" value={`${fmtNum(d.concrete)} м³`} /><Row color={C.mortar} name="Раствор" value={`${fmtNum(d.mortar)} м³`} /><Row color={C.dark} name="Накоплено" value={`${fmtNum(d.cumulative)} м³`} /></>); },
        }} />} />
        <Bar yAxisId="l" dataKey="concrete" stackId="a" fill={C.concrete} />
        <Bar yAxisId="l" dataKey="mortar" stackId="a" fill={C.mortar}>
          {labels && <LabelList dataKey="total" position="top" formatter={fmtK} fontSize={10} fill={C.dark} angle={dynamics.length > 20 ? -90 : 0} offset={dynamics.length > 20 ? 14 : 5} />}
        </Bar>
        <Line yAxisId="r" dataKey="cumulative" stroke={C.dark} strokeWidth={2.2} dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
    </div>
  );

  const yearChart = (h, labels) => (
    <div role="img" aria-label={`Сравнение лет по месяцам, м³: ${yearCompare.years.join(", ")}. Значения — в таблице развёрнутого вида.`}>
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={yearCompare.rows} margin={{ top: labels ? 22 : 10, right: 4, left: 0, bottom: 0 }} barCategoryGap="14%">
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="name" tick={axis} />
        <YAxis tick={axis} tickFormatter={fmtNum} width={52} />
        <Tooltip content={<Tip render={{
          title: (l) => l,
          rows: (p) => p.map((x) => <Row key={x.dataKey} color={x.color} name={x.dataKey} value={`${fmtNum(x.value)} м³`} />),
        }} />} />
        {yearCompare.years.map((y, i) => (
          <Bar key={y} dataKey={y} fill={YEAR_COLORS[i % YEAR_COLORS.length]}>
            {labels && <LabelList dataKey={y} position="top" formatter={fmtK} fontSize={10} fill={C.dark} angle={-90} offset={14} />}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
    </div>
  );

  const planFactChart = (h, labels) => (
    <div role="img" aria-label={`План и факт: план ${fmtNum(data.ratio.plan)} м³, факт ${fmtNum(data.ratio.fact)} м³${data.ratio.percent === null ? "" : `, исполнение ${String(data.ratio.percent).replace(".", ",")}%`}. Значения по месяцам — в таблице развёрнутого вида.`}>
    <ResponsiveContainer width="100%" height={h}>
      <ComposedChart data={planFact} margin={{ top: labels ? 22 : 10, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} tick={axis} minTickGap={labels ? 8 : 28} />
        <YAxis yAxisId="l" tick={axis} tickFormatter={fmtNum} width={52} />
        <YAxis yAxisId="r" orientation="right" domain={[percentMin, percentMax]} allowDecimals={false} tick={axis} tickFormatter={(v) => `${Math.round(v)}%`} width={44} />
        <Tooltip content={<Tip render={{
          title: (l) => fmtMonthFull(l),
          rows: (p) => { const d = p[0].payload; return (<><Row color={C.plan} name="План" value={`${fmtNum(d.plan)} м³`} /><Row color={C.concrete} name="Факт" value={`${fmtNum(d.fact)} м³`} /><Row color={C.green} name="Исполнение за месяц" value={d.percent === null ? "—" : `${String(d.percent).replace(".", ",")}%`} /></>); },
        }} />} />
        <Bar yAxisId="l" dataKey="plan" fill={C.plan} />
        <Bar yAxisId="l" dataKey="fact" fill={C.concrete}>
          {labels && <LabelList dataKey="fact" position="top" formatter={fmtK} fontSize={10} fill={C.dark} angle={-90} offset={14} />}
        </Bar>
        <ReferenceLine yAxisId="r" y={100} stroke={C.muted} strokeDasharray="4 4" />
        <Line yAxisId="r" dataKey="percent" stroke={C.green} strokeWidth={2} dot={labels ? { r: 3 } : false} connectNulls />
      </ComposedChart>
    </ResponsiveContainer>
    </div>
  );

  const ageChart = (h) => (ageRows.length === 0 ? <div style={s.muted}>Нет исполненных заявок за период</div> : (
    <div role="img" aria-label={`Средний возраст заявки по месяцам: в среднем ${fmtHours(data.age.avgHours)}${data.age.sameDayShare === null ? "" : `, ${String(data.age.sameDayShare).replace(".", ",")}% выполнены день в день`}. Значения по месяцам — в таблице развёрнутого вида.`}>
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={ageRows} margin={{ top: 10, right: 60, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} tick={axis} minTickGap={h > 300 ? 8 : 28} />
        <YAxis domain={[0, cap]} allowDataOverflow tick={axis} tickFormatter={(v) => `${v} ч`} width={52} />
        <Tooltip content={<Tip render={{
          title: (l) => fmtMonthFull(l),
          rows: (p) => <><Row name="Средний возраст" value={fmtHours(p[0].payload.hours)} /><Row name="Заявок" value={fmtNum(p[0].payload.requests)} /></>,
        }} />} />
        {data.age.avgHours !== null && <ReferenceLine y={Math.min(data.age.avgHours, cap)} stroke={C.dark} strokeDasharray="5 4" label={{ value: `в среднем ${fmtHours(data.age.avgHours)}`, position: "right", fontSize: 11, fill: C.dark }} />}
        <Bar dataKey="hours" shape={<AgeBar />} />
      </BarChart>
    </ResponsiveContainer>
    </div>
  ));

  const hoursTotal = data ? data.submitHours.reduce((sum, h) => sum + h.requests, 0) : 0;
  const peakHour = data ? data.submitHours.reduce((best, h) => (h.requests > best.requests ? h : best), data.submitHours[0]) : null;
  const hourLabel = (h) => `${String(h).padStart(2, "0")}:00`;
  const hoursChart = (h, labels) => (
    <div role="img" aria-label={`Заявки по часам подачи, 0–23 ч: всего ${fmtNum(hoursTotal)}${hoursTotal ? `, больше всего в ${hourLabel(peakHour.hour)} — ${fmtNum(peakHour.requests)}` : ""}. Значения по часам — в таблице развёрнутого вида.`}>
      <ResponsiveContainer width="100%" height={h}>
        <BarChart data={data.submitHours} margin={{ top: labels ? 22 : 10, right: 4, left: 0, bottom: 0 }} barCategoryGap="12%">
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis dataKey="hour" tick={axis} interval={0} />
          <YAxis tick={axis} tickFormatter={fmtNum} width={52} allowDecimals={false} />
          <Tooltip content={<Tip render={{
            title: (l) => `${hourLabel(l)}–${String(l).padStart(2, "0")}:59`,
            rows: (p) => <><Row color={C.concrete} name="Заявок" value={fmtNum(p[0].payload.requests)} /><Row name="Доля" value={`${hoursTotal ? ((100 * p[0].payload.requests) / hoursTotal).toFixed(1).replace(".", ",") : "0,0"}%`} /></>,
          }} />} />
          <Bar dataKey="requests" fill={C.concrete}>
            {labels && <LabelList dataKey="requests" position="top" fontSize={10} fill={C.dark} formatter={fmtNum} />}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );

  const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  const WEEKDAYS_IN = ["в понедельник", "во вторник", "в среду", "в четверг", "в пятницу", "в субботу", "в воскресенье"];
  const WEEKDAYS_FULL = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];
  const WD_SERIES = [["submitted", "Подача заявки", C.age], ["planned", "Плановая дата", C.plan], ["shipped", "Отгрузка", C.green]];
  const wdTotals = data ? Object.fromEntries(WD_SERIES.map(([k]) => [k, data.weekdayCompare.reduce((sum, d) => sum + d[k], 0)])) : {};
  const wdPeak = (k) => data.weekdayCompare.reduce((best, d) => (d[k] > best[k] ? d : best), data.weekdayCompare[0]);
  const weekdaysChart = (h, labels) => {
    const byKind = wdGroup === "kind";
    const rows = byKind
      ? WD_SERIES.flatMap(([k, name, color]) => data.weekdayCompare.map((d) => ({ key: `${k}${d.day}`, name: WEEKDAYS[d.day - 1], day: d.day, kind: k, kindName: name, color, value: d[k] })))
      : data.weekdayCompare.map((d) => ({ ...d, name: WEEKDAYS[d.day - 1] }));
    const peaks = new Set(byKind ? WD_SERIES.map(([k]) => `${k}${wdPeak(k).day}`) : []);
    return (
      <div role="img" aria-label={`Заявки по дням недели: подача, плановая дата и отгрузка. ${WD_SERIES.map(([k, name]) => `${name}: всего ${fmtNum(wdTotals[k])}${wdTotals[k] ? `, больше всего ${WEEKDAYS_IN[wdPeak(k).day - 1]} — ${fmtNum(wdPeak(k)[k])}` : ""}`).join("; ")}. Значения по дням — в таблице развёрнутого вида.`}>
        <ResponsiveContainer width="100%" height={h}>
          <BarChart data={rows} margin={{ top: 24, right: 4, left: 0, bottom: 0 }} barCategoryGap={byKind ? "10%" : "16%"} barGap={2}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="name" tick={axis} interval={0} />
            <YAxis tick={axis} tickFormatter={fmtNum} width={52} allowDecimals={false} />
            <Tooltip content={<Tip render={byKind ? {
              title: (l, p) => `${p[0].payload.kindName}: ${WEEKDAYS_FULL[p[0].payload.day - 1]}`,
              rows: (p) => <><Row color={p[0].payload.color} name="Заявок" value={fmtNum(p[0].payload.value)} /><Row name="Доля" value={`${wdTotals[p[0].payload.kind] ? ((100 * p[0].payload.value) / wdTotals[p[0].payload.kind]).toFixed(1).replace(".", ",") : "0,0"}%`} /></>,
            } : {
              title: (l, p) => WEEKDAYS_FULL[p[0].payload.day - 1].replace(/^./, (c) => c.toUpperCase()),
              rows: (p) => <>{WD_SERIES.map(([k, name, color]) => <Row key={k} color={color} name={name} value={`${fmtNum(p[0].payload[k])} (${wdTotals[k] ? ((100 * p[0].payload[k]) / wdTotals[k]).toFixed(1).replace(".", ",") : "0,0"}%)`} />)}</>,
            }} />} />
            {byKind ? (
              <Bar dataKey="value">
                {rows.map((r) => <Cell key={r.key} fill={r.color} fillOpacity={peaks.has(r.key) ? 1 : 0.5} />)}
                <LabelList dataKey="value" content={({ x, y, width, value }) => (
                  <text x={x + width / 2} y={y - 6} textAnchor="middle" fontSize={labels ? 11 : 10} fill={C.dark} stroke="none" strokeWidth={0}>{fmtNum(value)}</text>
                )} />
              </Bar>
            ) : WD_SERIES.map(([k, name, color]) => (
              <Bar key={k} dataKey={k} name={name} fill={color}>
                <LabelList dataKey={k} position="top" fontSize={labels ? 11 : 10} fill={C.dark} formatter={fmtNum} />
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  };
  const weekdaysBlock = (h, labels) => (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
        <span style={{ fontSize: 12, color: C.muted }}>Столбики:</span>
        <Seg value={wdGroup} onChange={setWdGroup} options={[["day", "по дням недели"], ["kind", "по цветам"]]} />
        {wdGroup === "kind" && <span style={{ fontSize: 12, color: C.muted }}>Яркий столбик — пик</span>}
      </div>
      {weekdaysChart(h, labels)}
    </>
  );

  const shipTotal = data ? data.shipWeekdays.reduce((sum, d) => sum + d.volume, 0) : 0;
  const shipPeak = data ? data.shipWeekdays.reduce((best, d) => (d.volume > best.volume ? d : best), data.shipWeekdays[0]) : null;
  const shipChart = (h, labels) => (
    <div role="img" aria-label={`Объём отгрузки по дням недели: всего ${fmtNum(shipTotal)} м³${shipTotal ? `, больше всего ${WEEKDAYS_IN[shipPeak.day - 1]} — ${fmtNum(shipPeak.volume)} м³` : ""}. Значения по дням — в таблице развёрнутого вида.`}>
      <ResponsiveContainer width="100%" height={h}>
        <BarChart data={data.shipWeekdays.map((d) => ({ ...d, name: WEEKDAYS[d.day - 1] }))} margin={{ top: 24, right: 4, left: 0, bottom: 0 }} barCategoryGap="18%">
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis dataKey="name" tick={axis} />
          <YAxis tick={axis} tickFormatter={fmtK} width={52} allowDecimals={false} />
          <Tooltip content={<Tip render={{
            title: (l, p) => WEEKDAYS_FULL[p[0].payload.day - 1].replace(/^./, (c) => c.toUpperCase()),
            rows: (p) => <><Row color={C.age} name={`Объём (${metricName})`} value={`${fmtNum(p[0].payload.volume)} м³`} /><Row name="Заявок" value={fmtNum(p[0].payload.requests)} /><Row name="Доля" value={`${shipTotal ? ((100 * p[0].payload.volume) / shipTotal).toFixed(1).replace(".", ",") : "0,0"}%`} /></>,
          }} />} />
          <Bar dataKey="volume" fill={C.age}>
            <LabelList dataKey="volume" position="top" fontSize={labels ? 11 : 10} fill={C.dark} formatter={fmtK} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );

  // ---------- загрузка по дням (график 9)
  const load = data ? data.load : null;
  const dowName = (iso) => WEEKDAYS_FULL[(new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7];
  const capital = (t) => t.replace(/^./, (c) => c.toUpperCase());
  const loadPct = (v) => (load && load.threshold ? Math.round((100 * v) / load.threshold) : null);
  const loadActive = load ? load.days.filter((d) => d.volume > 0) : [];
  const loadChart = (h, labels) => (
    <div role="img" aria-label={`Загрузка по дням: ${fmtNum(load.activeDays)} дней с отгрузкой, средний день ${fmtNum(load.average)} м³${load.threshold ? `, порог перегруза ${fmtNum(load.threshold)} м³, дней выше порога ${fmtNum(load.overDays)}` : ""}${load.record ? `, рекорд ${fmtNum(load.record.volume)} м³ ${fmtDate(load.record.date)}` : ""}. Значения по дням — в таблице развёрнутого вида.`}>
      <ResponsiveContainer width="100%" height={h}>
        <BarChart data={load.days} margin={{ top: 22, right: 8, left: 0, bottom: 0 }} barCategoryGap={load.days.length > 120 ? 0 : "12%"}>
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis dataKey="date" tickFormatter={(d) => fmtDate(d).slice(0, 5)} tick={axis} minTickGap={labels ? 18 : 36} />
          <YAxis tick={axis} tickFormatter={fmtNum} width={52} />
          <Tooltip content={<Tip render={{
            title: (l) => `${fmtDate(l)}, ${dowName(l)}`,
            rows: (p) => { const d = p[0].payload; return (<><Row color={load.threshold && d.volume > load.threshold ? C.red : C.concrete} name="Объём" value={`${fmtNum(d.volume)} м³`} /><Row name="Заявок" value={fmtNum(d.requests)} />{load.threshold ? <Row name="От порога" value={`${loadPct(d.volume)}%${d.volume > load.threshold ? " — перегруз" : ""}`} /> : null}</>); },
          }} />} />
          <Bar dataKey="volume" isAnimationActive={false}>
            {load.days.map((d) => <Cell key={d.date} fill={load.threshold && d.volume > load.threshold ? C.red : C.concrete} />)}
          </Bar>
          {load.threshold ? <ReferenceLine y={load.threshold} stroke={C.red} strokeDasharray="6 4" strokeWidth={1.5} label={{ value: `Порог перегруза: ${fmtNum(load.threshold)} м³`, position: "insideTopLeft", fill: C.red, fontSize: 11 }} /> : null}
          {load.record ? <ReferenceLine y={load.record.volume} stroke={C.dark} strokeDasharray="2 4" strokeWidth={1.2} label={{ value: `Рекорд: ${fmtNum(load.record.volume)} м³ (${fmtDate(load.record.date).slice(0, 5)})`, position: "insideBottomRight", fill: C.dark, fontSize: 11 }} /> : null}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
  const loadKpis = () => (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "4px 0 10px" }}>
      {[
        [load.threshold ? `${fmtNum(load.overDays)} ${load.overDays === 1 ? "день" : [2, 3, 4].includes(load.overDays % 10) && ![12, 13, 14].includes(load.overDays % 100) ? "дня" : "дней"}` : "—", "выше порога", load.overDays > 0],
        [load.threshold ? `${fmtNum(load.threshold)} м³` : "—", "порог перегруза (90-й перцентиль)"],
        [`${fmtNum(load.average)} м³`, "средний день отгрузки"],
        [load.record ? `${fmtNum(load.record.volume)} м³` : "—", load.record ? `рекорд периода, ${fmtDate(load.record.date)}` : "рекорд периода"],
      ].map(([value, label, hot]) => (
        <div key={label} style={{ background: "#f1f3f7", borderRadius: 10, padding: "8px 14px", fontSize: 12, color: C.muted }}>
          <b style={{ display: "block", fontSize: 20, color: hot ? C.red : C.dark }}>{value}</b>{label}
        </div>
      ))}
    </div>
  );

  // ---------- ближайшие дни (график 10)
  const near = data ? data.near : null;
  const nearScale = near ? Math.max(1, ...near.days.map((d) => Math.max(d.planned, d.typical || 0)), (near.threshold || 0) * 1.25) : 1;
  const nearStatus = (d) => (!d.requests ? "Заявок ещё нет" : d.over ? "Перегруз" : "В норме");
  const nearTable = () => (
    <div style={{ overflowX: "auto" }}>
      <table style={s.table}>
        <thead><tr>
          <th style={s.th}>День</th><th style={{ ...s.th, textAlign: "right" }}>Заявок · объектов</th><th style={{ ...s.th, textAlign: "right" }}>Заявлено</th>
          <th style={s.th}>Заявлено · типичный день · порог</th><th style={{ ...s.th, textAlign: "right" }}>Типичный день</th><th style={{ ...s.th, textAlign: "right" }}>От типичного</th><th style={s.th}>Статус</th>
        </tr></thead>
        <tbody>
          {near.days.map((d) => (
            <tr key={d.date} style={d.requests ? undefined : { color: "#8a94a6" }}>
              <td style={s.td}><b>{`${WEEKDAYS[(new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7]}, ${fmtDate(d.date).slice(0, 5)}`}</b></td>
              <td style={{ ...s.td, textAlign: "right", whiteSpace: "nowrap" }}>{d.requests ? `${fmtNum(d.requests)} · ${fmtNum(d.objects)}` : "—"}</td>
              <td style={{ ...s.td, textAlign: "right", whiteSpace: "nowrap" }}>{d.requests ? <b>{fmtNum(d.planned)} м³</b> : "заявок ещё нет"}</td>
              <td style={s.td}>
                <div style={{ position: "relative", height: 14, background: "#eef0f4", borderRadius: 7, width: 240 }} aria-hidden="true">
                  {d.typical ? <i style={{ position: "absolute", left: 0, top: 0, height: 14, borderRadius: 7, background: "#cfd6e2", width: `${Math.min(100, (100 * d.typical) / nearScale)}%` }} /> : null}
                  {d.requests ? <i style={{ position: "absolute", left: 0, top: 3, height: 8, borderRadius: 4, background: d.over ? C.red : C.concrete, width: `${Math.min(100, (100 * d.planned) / nearScale)}%` }} /> : null}
                  {near.threshold ? <u style={{ position: "absolute", top: -3, height: 20, left: `${Math.min(100, (100 * near.threshold) / nearScale)}%`, borderLeft: `2px dashed ${C.red}`, textDecoration: "none" }} /> : null}
                </div>
              </td>
              <td style={{ ...s.td, textAlign: "right", whiteSpace: "nowrap" }}>{d.typical === null ? "—" : `${fmtNum(d.typical)} м³`}</td>
              <td style={{ ...s.td, textAlign: "right" }}>{d.percent === null ? "—" : `${fmtNum(d.percent)}%`}</td>
              <td style={s.td}>{d.requests ? <span style={{ fontSize: 12, padding: "3px 9px", borderRadius: 10, fontWeight: 600, background: d.over ? "#fbe3df" : "#dff3ea", color: d.over ? C.red : "#16794f" }}>{nearStatus(d)}</span> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const openOverdue = data ? data.open.items.filter((r) => r.overdueDays > 0).length : 0;

  const ratingList = (items) => items.map((o, i) => (
    <div key={o.name} role="button" tabIndex={0} aria-pressed={filters.objects.includes(o.name)} onClick={() => set({ objects: toggle(filters.objects, o.name) })}
      onKeyDown={onActivate(() => set({ objects: toggle(filters.objects, o.name) }))}
      className="ca-rank"
      style={{ ...s.rank, ...(filters.objects.includes(o.name) ? s.rankSel : null) }}>
      <span style={s.rankN}>{i + 1}</span>
      <span style={s.rankName} title={o.name}>{o.name}</span>
      <span style={s.bar} className="ca-rank-bar"><i style={{ width: `${(100 * o.concrete) / ratingMax}%`, background: C.concrete }} /><i style={{ width: `${(100 * o.mortar) / ratingMax}%`, background: C.mortar }} /></span>
      <span style={s.rankVol}>{fmtNum(o.total)} м³</span>
      <span style={s.rankShare} className="ca-rank-share">{(100 * o.share).toFixed(1).replace(".", ",")}%</span>
      <span style={s.rankCnt} className="ca-rank-cnt">{fmtRequests(o.requests)}</span>
      <span style={s.rankAge}>{fmtHours(o.ageHours)}</span>
    </div>
  ));

  const structureBlock = (cats, grades, donut) => {
    const total = cats.reduce((sum, c) => sum + c.volume, 0);
    const gMax = grades[0]?.volume || 1;
    return (
      <>
        <div style={s.donutRow} className="ca-donut-row">
          <div style={{ width: donut, height: donut, flex: "none", position: "relative" }} aria-hidden="true">
            <div style={s.donutCenter}><b style={{ fontSize: donut > 200 ? 28 : 22, color: C.dark }}>{fmtK(total)}</b><span>м³ всего</span></div>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={cats} dataKey="volume" nameKey="label" innerRadius={donut * 0.27} outerRadius={donut * 0.45} startAngle={90} endAngle={-270} stroke="none"
                  onClick={(e) => e && e.key && set({ categories: toggle(filters.categories, e.key) })}>
                  {cats.map((c, i) => <Cell key={c.label} fill={CAT_COLORS[i % CAT_COLORS.length]} style={{ cursor: c.key ? "pointer" : "default" }} />)}
                </Pie>
                <Tooltip formatter={(v) => `${fmtNum(v)} м³`} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div style={{ flex: 1 }}>
            {cats.map((c, i) => (
              <div key={c.label} role={c.key ? "button" : undefined} tabIndex={c.key ? 0 : undefined} aria-pressed={c.key ? filters.categories.includes(c.key) : undefined}
                onClick={() => c.key && set({ categories: toggle(filters.categories, c.key) })}
                onKeyDown={onActivate(() => c.key && set({ categories: toggle(filters.categories, c.key) }))}
                style={{ ...s.catRow, ...(filters.categories.includes(c.key) ? s.rankSel : null), cursor: c.key ? "pointer" : "default" }}>
                <i style={{ ...s.dot, background: CAT_COLORS[i % CAT_COLORS.length] }} />
                <span style={{ flex: 1 }}>{c.label}</span>
                <span style={s.catVol}>{donut > 200 ? `${fmtNum(c.volume)}` : fmtK(c.volume)} м³</span>
                <b style={s.catPct}>{total ? (donut > 200 ? ((100 * c.volume) / total).toFixed(1).replace(".", ",") : Math.round((100 * c.volume) / total)) : 0}%</b>
              </div>
            ))}
          </div>
        </div>
        <div style={s.subTitle}>Марки {data.structure.gradesMaterial === "Раствор" ? "раствора" : "бетона"}</div>
        {grades.map((g) => (
          <div key={g.grade} role="button" tabIndex={0} aria-pressed={filters.grades.includes(g.grade)} onClick={() => set({ grades: toggle(filters.grades, g.grade) })}
            onKeyDown={onActivate(() => set({ grades: toggle(filters.grades, g.grade) }))}
            style={{ ...s.gradeRow, ...(filters.grades.includes(g.grade) ? s.rankSel : null) }}>
            <span style={{ fontWeight: 600 }}>{g.grade}</span>
            <span style={s.bar}><i style={{ width: `${(100 * g.volume) / gMax}%`, background: C.concrete }} /></span>
            <span style={s.rankVol}>{fmtNum(g.volume)} м³</span>
          </div>
        ))}
      </>
    );
  };

  const distList = (full) => {
    let acc = 0;
    return data.age.distribution.map((b) => {
      acc += b.requests;
      return (
        <div key={b.bucket} style={s.distRow} className={full ? "ca-dist ca-dist-full" : "ca-dist"}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>{AGE_BUCKET_LABELS[b.bucket]}</span>
          <span style={s.bar}><i style={{ width: `${(100 * b.requests) / distMax}%`, background: C.age }} /></span>
          <span style={s.rankVol}>{fmtNum(b.requests)}</span>
          <span style={s.rankShare}>{distTotal ? ((100 * b.requests) / distTotal).toFixed(1).replace(".", ",") : "0,0"}%</span>
          {full && <span style={s.rankCnt} className="ca-dist-extra">накоп. {distTotal ? ((100 * acc) / distTotal).toFixed(1).replace(".", ",") : "0,0"}%</span>}
        </div>
      );
    });
  };


  return (
    <div style={s.page} className="ca-page">
      <style>{PAGE_CSS}</style>
      <div style={s.top}>
        <div>
          <button type="button" onClick={() => navigate(isSiteAdmin ? "/admin" : "/account")} style={s.back}>← Назад</button>
          <h1 style={s.title} className="ca-title">Аналитика по бетону и раствору</h1>
          <div style={s.sub}>Данные с {fmtDate(options?.dataStart)} · отменённые заявки не учитываются</div>
        </div>
        {loading && <div style={s.sub}>Обновление…</div>}
      </div>

      {/* ---- фильтры */}
      <div style={s.filters}>
        <div style={{ ...s.f, flex: "1 1 360px" }}>
          <label style={s.label}>Объекты</label>
          <ObjectPicker options={objectList || options?.objects || []} selected={filters.objects} onChange={(objects) => set({ objects })} />
        </div>
        <div style={s.f}><label style={s.label}>Период</label><Seg value={filters.period} options={PERIODS} onChange={setPeriod} /></div>
        <div style={s.f}>
          <label style={s.label}>Свой диапазон</label>
          <div style={s.dates}>
            <input type="date" value={filters.from} onChange={(e) => set({ from: e.target.value, period: "custom" })} style={s.date} />
            <span>—</span>
            <input type="date" value={filters.to} onChange={(e) => set({ to: e.target.value, period: "custom" })} style={s.date} />
          </div>
        </div>
        <div style={s.f}><label style={s.label}>Материал</label><Seg value={filters.material} options={[["concrete", "Бетон"], ["mortar", "Раствор"], ["both", "Оба"]]} onChange={(material) => set({ material })} /></div>
        <div style={s.f}><label style={s.label}>Показатель</label><Seg value={filters.metric} options={[["plan", "План"], ["fact", "Факт"]]} onChange={(metric) => set({ metric })} /></div>
        {(filters.categories.length > 0 || filters.grades.length > 0) && (
          <div style={{ ...s.f, flexBasis: "100%" }}>
            <label style={s.label}>Выбрано кликом по графикам</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {filters.categories.map((k) => <Chip key={`c${k}`} onRemove={() => set({ categories: filters.categories.filter((x) => x !== k) })}>Категория: {catLabel(k)}</Chip>)}
              {filters.grades.map((g) => <Chip key={`g${g}`} onRemove={() => set({ grades: filters.grades.filter((x) => x !== g) })}>Марка: {g}</Chip>)}
              <button type="button" style={s.reset} onClick={() => set({ categories: [], grades: [] })}>Сбросить</button>
            </div>
          </div>
        )}
      </div>

      {error && <div style={s.error}>{error}</div>}
      {!data && !error && <div style={s.sub}>Загрузка…</div>}

      {data && (
        <div style={{ opacity: loading ? 0.55 : 1, transition: "opacity .15s" }}>
          {/* ---- плитки */}
          <div style={s.kpis}>
            <div className="ca-kpi" style={s.kpi}><small>Бетон, {metricName}</small><b>{fmtNum(data.totals.concrete.volume)} м³</b><span>{fmtRequests(data.totals.concrete.requests)}</span></div>
            <div className="ca-kpi" style={s.kpi}><small>Раствор, {metricName}</small><b>{fmtNum(data.totals.mortar.volume)} м³</b><span>{fmtRequests(data.totals.mortar.requests)}</span></div>
            <div className="ca-kpi" style={s.kpi}><small>Рекордный месяц, {materialName}</small><b>{data.bestMonth ? `${fmtNum(data.bestMonth.volume)} м³` : "—"}</b><span>{data.bestMonth ? fmtMonthFull(data.bestMonth.month) : "нет данных"}</span></div>
            <div className="ca-kpi" style={s.kpi}><small>Рекорд за день, бетон</small><b>{data.bestDay.concrete ? `${fmtNum(data.bestDay.concrete.volume)} м³` : "—"}</b><span>{data.bestDay.concrete ? `${fmtDate(data.bestDay.concrete.date)} · ${fmtRequests(data.bestDay.concrete.requests)}` : "нет данных"}</span></div>
            <div className="ca-kpi" style={s.kpi}><small>Рекорд за день, раствор</small><b>{data.bestDay.mortar ? `${fmtNum(data.bestDay.mortar.volume)} м³` : "—"}</b><span>{data.bestDay.mortar ? `${fmtDate(data.bestDay.mortar.date)} · ${fmtRequests(data.bestDay.mortar.requests)}` : "нет данных"}</span></div>
            <div className="ca-kpi" style={s.kpi}><small>Факт к плану</small><b>{data.ratio.percent === null ? "—" : `${String(data.ratio.percent).replace(".", ",")}%`}</b><span>{fmtNum(data.ratio.fact)} из {fmtNum(data.ratio.plan)} м³</span></div>
            <div className="ca-kpi" style={s.kpi}><small>Средний возраст заявки</small><b>{fmtHours(data.age.avgHours)}</b><span>{data.age.sameDayShare === null ? "нет исполненных" : `${String(data.age.sameDayShare).replace(".", ",")}% — выполнены день в день`}</span></div>
          </div>

          {noData && <div style={s.empty}>За выбранный период и фильтры данных нет.</div>}

          {/* ---- 1. динамика */}
          {!noData && (
            <div style={s.row2}>
              <Card
                title="1 · Динамика по месяцам"
                hint="Столбики — объём за месяц (левая шкала), линия — накопление за выбранный период (правая шкала)"
                legend={<><LegendDot color={C.concrete}>Бетон</LegendDot><LegendDot color={C.mortar}>Раствор</LegendDot><LegendDot color={C.dark}>Накоплено</LegendDot></>}
                expand={{
                  file: "dinamika_po_mesyacam",
                  render: () => dynamicsChart(480, true),
                  head: ["Месяц", "Бетон, м³", "Раствор, м³", "Всего, м³", "Накоплено, м³", "К пред. месяцу, %"],
                  rows: dynamics.map((d, i) => [fmtMonthFull(d.month), Math.round(d.concrete), Math.round(d.mortar), Math.round(d.total), Math.round(d.cumulative), i && dynamics[i - 1].total ? round1((100 * (d.total - dynamics[i - 1].total)) / dynamics[i - 1].total) : null]),
                  charts: [
                    { title: "Динамика по месяцам, м³", kind: "column", stacked: true, from: 0, to: dynamics.length - 1, series: [{ col: 1, color: "2F6FB0" }, { col: 2, color: "E8892B" }] },
                    { title: "Накопление за период, м³", kind: "column", from: 0, to: dynamics.length - 1, series: [{ col: 4, type: "line", color: "2B3A55" }] },
                  ],
                }}
              >
                {dynamicsChart(270, false)}
              </Card>
              <Card
                title="Сравнение лет"
                hint="Один и тот же месяц в разные годы, м³"
                legend={yearCompare.years.map((y, i) => <LegendDot key={y} color={YEAR_COLORS[i % YEAR_COLORS.length]}>{y}</LegendDot>)}
                expand={{
                  file: "sravnenie_let",
                  render: () => yearChart(480, true),
                  head: ["Месяц", ...yearCompare.years.map((y) => `${y}, м³`), ...(yearCompare.years.length > 1 ? ["Последний год к предыдущему, %"] : [])],
                  rows: yearCompare.rows.map((r) => {
                    const ys = yearCompare.years;
                    const last = r[ys[ys.length - 1]], prev = r[ys[ys.length - 2]];
                    return [r.name, ...ys.map((y) => (r[y] ?? null)), ...(ys.length > 1 ? [last !== undefined && prev ? round1((100 * (last - prev)) / prev) : null] : [])];
                  }),
                  charts: [{ title: "Сравнение лет, м³", kind: "column", from: 0, to: 11, series: yearCompare.years.map((y, i) => ({ col: i + 1, color: ["A9B4C6", "5F86B8", "14325C", "7AA6D6"][i % 4] })) }],
                }}
              >
                {yearChart(270, false)}
              </Card>
            </div>
          )}

          {/* ---- 2 и 3. рейтинг и структура */}
          {!noData && (
            <div style={s.row3}>
              <Card
                title="2 · Рейтинг объектов"
                hint={`Топ-${data.rating.length} по объёму; справа — средний возраст заявки объекта. Клик по строке добавляет объект в фильтр`}
                legend={<><LegendDot color={C.concrete}>Бетон</LegendDot><LegendDot color={C.mortar}>Раствор</LegendDot></>}
                expand={{
                  file: "rejting_obektov",
                  hint: `Все объекты (${data.ratingAll.length}) по объёму. Клик по строке добавляет объект в фильтр`,
                  render: () => ratingList(data.ratingAll),
                  head: ["Объект", "Бетон, м³", "Раствор, м³", "Всего, м³", "Доля, %", "Заявок", "Средний возраст, ч"],
                  rows: data.ratingAll.map((o) => [o.name, o.concrete, o.mortar, o.total, Math.round(1000 * o.share) / 10, o.requests, o.ageHours ?? null]),
                  charts: [{ title: `Рейтинг объектов: топ-${Math.min(25, data.ratingAll.length)}, м³`, kind: "bar", stacked: true, from: 0, to: Math.min(25, data.ratingAll.length) - 1, height: 30, series: [{ col: 1, color: "2F6FB0" }, { col: 2, color: "E8892B" }] }],
                  showTable: false,
                }}
              >
                {ratingList(data.rating)}
                {data.unlinked && <div style={s.note}>Без привязки к объекту — {fmtNum(data.unlinked.volume)} м³ ({data.unlinked.requests} сводных записей «Общий за месяц», 2024)</div>}
              </Card>

              <Card
                title="3 · Структура"
                hint="Доли объёма. Клик по категории или марке — фильтр"
                expand={{
                  file: "struktura",
                  hint: "Доли объёма: все категории без группы «Прочие» и все марки. Клик по категории или марке — фильтр",
                  render: () => structureBlock(data.structure.categoriesAll, data.structure.gradesAll, 280),
                  head: ["Раздел", "Название", "Объём, м³", "Доля, %"],
                  rows: [
                    ...data.structure.categoriesAll.map((c) => ["Категория", c.label, c.volume, catTotalAll ? Math.round((1000 * c.volume) / catTotalAll) / 10 : 0]),
                    ...data.structure.gradesAll.map((g) => [`Марка (${data.structure.gradesMaterial.toLowerCase()})`, g.grade, g.volume, gradesTotalAll ? Math.round((1000 * g.volume) / gradesTotalAll) / 10 : 0]),
                  ],
                  charts: [
                    { title: "Структура по категориям объектов", kind: "doughnut", cat: 1, from: 0, to: data.structure.categoriesAll.length - 1, series: [{ col: 2 }] },
                    { title: `Марки ${data.structure.gradesMaterial === "Раствор" ? "раствора" : "бетона"}: топ-15, м³`, kind: "column", cat: 1, from: data.structure.categoriesAll.length, to: data.structure.categoriesAll.length + Math.min(15, data.structure.gradesAll.length) - 1, series: [{ col: 2, color: "2F6FB0" }] },
                  ],
                  showTable: false,
                }}
              >
                {structureBlock(data.structure.categories, data.structure.grades, 190)}
              </Card>
            </div>
          )}

          {/* ---- 4. план и факт */}
          {!noData && (
            <div style={s.row2b}>
              <Card
                title="4 · План и факт"
                hint="Серые столбики — заявленный объём, синие — фактический (левая шкала); зелёная линия — исполнение за месяц, % (факт к плану, правая шкала), пунктир — 100%. Учтены только прошедшие даты"
                legend={<><LegendDot color={C.plan}>План</LegendDot><LegendDot color={C.concrete}>Факт</LegendDot><LegendDot color={C.green}>Исполнение за месяц</LegendDot></>}
                expand={{
                  file: "plan_i_fakt",
                  render: () => planFactChart(480, true),
                  head: ["Месяц", "План, м³", "Факт, м³", "Недовыполнено, м³", "Исполнение за месяц, %"],
                  rows: planFact.map((r) => [fmtMonthFull(r.month), Math.round(r.plan), Math.round(r.fact), Math.round(r.plan - r.fact), r.percent]),
                  charts: [
                    { title: "План и факт, м³", kind: "column", from: 0, to: planFact.length - 1, series: [{ col: 1, color: "B9C1CD" }, { col: 2, color: "2F6FB0" }] },
                    { title: "Исполнение за месяц, % (факт к плану)", kind: "column", from: 0, to: planFact.length - 1, format: '0"%"', series: [{ col: 4, type: "line", color: "1F9D6B" }] },
                  ],
                }}
              >
                {planFactChart(250, false)}
              </Card>
              <Card
                title="Ожидают исполнения"
                hint={`Заявки без факта и без отметки об исполнении; период не применяется. Всего: ${data.open.total}`}
                expand={{
                  file: "ozhidayut_ispolneniya",
                  hint: `Всего ${fmtNum(data.open.total)}, из них просрочено по плановой дате: ${fmtNum(openOverdue)}${data.open.items.length < data.open.total ? `. Показаны первые ${fmtNum(data.open.items.length)}` : ""}`,
                  render: () => <div style={{ fontSize: 14, marginTop: 4 }}>{openOverdue ? <b style={{ color: C.red }}>Просрочено: {fmtNum(openOverdue)}</b> : "Просроченных нет"}</div>,
                  head: ["№ строки в Таблице", "Объект", "Материал", "Марка", "Позиция", "План, м³", "Плановая дата", "Статус", "Подана", "Кто подал"],
                  leftCols: 5,
                  rows: data.open.items.map((r) => [r.sheetRow ? String(r.sheetRow) : null, r.name, r.material, r.grade, r.position, r.plan, r.planned ? fmtDate(r.planned) : null, r.overdueDays ? `Просрочена на ${r.overdueDays} дн.` : "В срок", r.submitted ? fmtDate(r.submitted) : null, r.responsible]),
                  rowStyle: (r) => (String(r[7]).startsWith("Просрочена") ? { color: C.red } : undefined),
                  charts: [],
                }}
              >
                {data.open.rows.length === 0 ? <div style={s.muted}>Нет ожидающих заявок</div> : (
                  <table style={s.table}>
                    <thead><tr><th style={s.th}>Объект</th><th style={{ ...s.th, textAlign: "right" }}>Заявок</th><th style={{ ...s.th, textAlign: "right" }}>План, м³</th></tr></thead>
                    <tbody>{data.open.rows.map((r) => <tr key={r.name}><td style={s.td}>{r.name}</td><td style={{ ...s.td, textAlign: "right" }}>{r.requests}</td><td style={{ ...s.td, textAlign: "right" }}>{fmtNum(r.plan)}</td></tr>)}</tbody>
                  </table>
                )}
              </Card>
            </div>
          )}

          {/* ---- 5. возраст заявок */}
          {!noData && (
            <div style={s.row2b}>
              <Card
                title="5 · Средний возраст заявки по месяцам"
                hint={`Возраст = отгрузка минус плановая дата: в тот же день 0 ч, на следующий 24 ч, через два дня 48 ч и т.д. Красные столбики — 48 ч и больше. Ось обрезана на ${cap} ч: слишком высокий столбик показан с разрывом и подписан настоящим значением`}
                legend={<><LegendDot color={C.age}>Меньше 48 ч</LegendDot><LegendDot color={C.red}>48 ч и больше</LegendDot><LegendDot color={C.dark}>Среднее за выбранный период</LegendDot></>}
                expand={ageRows.length ? {
                  file: "vozrast_zayavki",
                  render: () => ageChart(480),
                  head: ["Месяц (плановой даты)", "Средний возраст, ч", "Исполненных заявок"],
                  rows: ageRows.map((r) => [fmtMonthFull(r.month), r.hours, r.requests]),
                  charts: [{ title: "Средний возраст заявки по месяцам, ч", kind: "column", from: 0, to: ageRows.length - 1, format: "0.0", series: [{ col: 1, color: "7B5EA7" }] }],
                } : undefined}
              >
                {ageChart(250)}
              </Card>
              <Card
                title="Распределение по возрасту"
                hint={`Сколько заявок выполнено за какое время (${fmtNum(data.age.requests)} исполненных; отменённые и ожидающие не входят)`}
                expand={{
                  file: "raspredelenie_po_vozrastu",
                  render: () => distList(true),
                  head: ["Возраст", "Заявок", "Доля, %", "Накопленная доля, %"],
                  rows: data.age.distribution.map((b, i) => [AGE_BUCKET_LABELS[b.bucket], b.requests, distTotal ? Math.round((1000 * b.requests) / distTotal) / 10 : 0, distTotal ? Math.round((1000 * data.age.distribution.slice(0, i + 1).reduce((a, x) => a + x.requests, 0)) / distTotal) / 10 : 0]),
                  charts: [
                    { title: "Распределение заявок по возрасту", kind: "column", from: 0, to: data.age.distribution.length - 1, series: [{ col: 1, color: "7B5EA7" }] },
                    { title: "Накопленная доля заявок, %", kind: "column", from: 0, to: data.age.distribution.length - 1, format: '0"%"', series: [{ col: 3, type: "line", color: "2B3A55" }] },
                  ],
                  showTable: false,
                }}
              >
                {distList(false)}
              </Card>
            </div>
          )}

          {/* ---- 6. заявки по часам подачи */}
          {!noData && (
            <>
            <div style={s.row2b}>
              <Card
                title="6 · Заявки по часам подачи"
                hint="Сколько заявок подано в каждый час суток (0–23) за выбранный период; отменённые и заявки без времени подачи не входят"
                expand={{
                  file: "zayavki_po_chasam",
                  hint: hoursTotal ? `Всего ${fmtNum(hoursTotal)} заявок; больше всего подаётся в ${hourLabel(peakHour.hour)}–${String(peakHour.hour).padStart(2, "0")}:59 (${fmtNum(peakHour.requests)}, ${((100 * peakHour.requests) / hoursTotal).toFixed(1).replace(".", ",")}%)` : undefined,
                  render: () => hoursChart(480, true),
                  head: ["Час подачи", "Заявок", "Доля, %"],
                  rows: data.submitHours.map((h) => [hourLabel(h.hour), h.requests, hoursTotal ? round1((100 * h.requests) / hoursTotal) : 0]),
                  charts: [{ title: "Заявки по часам подачи", kind: "column", from: 0, to: 23, series: [{ col: 1, color: "2F6FB0" }] }],
                }}
              >
                {hoursChart(240, false)}
              </Card>
              <Card
                title="7 · Объём отгрузки по дням недели"
                hint="Сколько кубометров отгружено в каждый день недели за выбранный период (по выбранному показателю план/факт); отменённые и сверочные записи за месяц не входят"
                expand={{
                  file: "obyom_po_dnyam_nedeli",
                  hint: shipTotal ? `Всего ${fmtNum(shipTotal)} м³; больше всего отгружается ${WEEKDAYS_IN[shipPeak.day - 1]} (${fmtNum(shipPeak.volume)} м³, ${((100 * shipPeak.volume) / shipTotal).toFixed(1).replace(".", ",")}%)` : undefined,
                  render: () => shipChart(420, true),
                  head: ["День недели", "Объём, м³", "Заявок", "Доля, %"],
                  rows: data.shipWeekdays.map((d) => [WEEKDAYS_FULL[d.day - 1].replace(/^./, (c) => c.toUpperCase()), d.volume, d.requests, shipTotal ? round1((100 * d.volume) / shipTotal) : 0]),
                  charts: [{ title: "Объём отгрузки по дням недели", kind: "column", from: 0, to: 6, series: [{ col: 1, color: "7B5EA7" }] }],
                }}
              >
                {shipChart(240, false)}
              </Card>
            </div>
            <div style={{ marginBottom: 16 }}>
              <Card
                title="8 · Заявки по дням недели: подача, плановая дата, отгрузка"
                legend={WD_SERIES.map(([k, name, color]) => <LegendDot key={k} color={color}>{name}</LegendDot>)}
                hint="Сколько заявок приходится на каждый день недели: по дню подачи заявки, по дню плановой даты и по дню фактической отгрузки за выбранный период; отменённые и сверочные записи не входят"
                expand={{
                  file: "zayavki_po_dnyam_nedeli",
                  hint: `Всего заявок: подано ${fmtNum(wdTotals.submitted)}, по плановой дате ${fmtNum(wdTotals.planned)}, отгружено ${fmtNum(wdTotals.shipped)}`,
                  render: () => weekdaysBlock(420, true),
                  head: ["День недели", "Подача заявки", "Плановая дата", "Отгрузка"],
                  rows: data.weekdayCompare.map((d) => [WEEKDAYS_FULL[d.day - 1].replace(/^./, (c) => c.toUpperCase()), d.submitted, d.planned, d.shipped]),
                  charts: [{ title: "Заявки по дням недели", kind: "column", from: 0, to: 6, series: WD_SERIES.map(([, , color], i) => ({ col: i + 1, color: color.slice(1).toUpperCase() })) }],
                }}
              >
                {weekdaysBlock(300, true)}
              </Card>
            </div>
            <div style={{ marginBottom: 16 }}>
              <Card
                title="9 · Загрузка по дням"
                hint={`Объём по дням за выбранный период (${metricName}, с учётом фильтров). Красным — дни выше порога перегруза: 90-й перцентиль дней с отгрузкой за период. Сводные записи за месяц не входят`}
                legend={<><LegendDot color={C.concrete}>День в норме</LegendDot><LegendDot color={C.red}>Выше порога</LegendDot></>}
                expand={{
                  file: "zagruzka_po_dnyam",
                  hint: load.threshold ? `Дней с отгрузкой: ${fmtNum(load.activeDays)}; порог перегруза ${fmtNum(load.threshold)} м³ (90-й перцентиль), дней выше порога: ${fmtNum(load.overDays)}` : "Дней с отгрузкой меньше 10 — порог перегруза не считается",
                  render: () => <>{loadKpis()}{loadChart(420, true)}</>,
                  head: ["Дата", "День недели", "Объём, м³", "Заявок", "От порога, %", "Статус"],
                  leftCols: 2,
                  rowStyle: (r) => (r[5] === "Перегруз" ? { color: C.red } : undefined),
                  rows: loadActive.map((d) => [fmtDate(d.date), capital(dowName(d.date)), d.volume, d.requests, loadPct(d.volume), load.threshold ? (d.volume > load.threshold ? "Перегруз" : "В норме") : null]),
                  charts: [{ title: "Загрузка по дням", kind: "column", from: 0, to: Math.max(0, loadActive.length - 1), series: [{ col: 2, color: "2F6FB0" }] }],
                }}
              >
                {loadKpis()}
                {loadChart(260, false)}
              </Card>
            </div>
            <div style={{ marginBottom: 16 }}>
              <Card
                title="10 · Ближайшие дни: что уже заявлено"
                hint={`Плановый объём по поданным заявкам на сегодня и 7 следующих дней против типичного дня недели (медиана ${8} последних одноимённых дней) и порога перегруза${near.threshold ? ` (${fmtNum(near.threshold)} м³ — 90-й перцентиль за последние 365 дней)` : ""}. Период не применяется, фильтры действуют`}
                expand={{
                  file: "blizhayshie_dni",
                  hint: "Заявки подают за 0–2 дня до отгрузки, поэтому дальше 2–3 дней заявок пока мало: это «ещё не заявлено», а не «нагрузки нет»",
                  render: () => nearTable(),
                  showTable: false,
                  head: ["День", "Заявок", "Объектов", "Заявлено, м³", "Типичный день, м³", "От типичного, %", "Статус"],
                  leftCols: 1,
                  rows: near.days.map((d) => [`${capital(dowName(d.date))}, ${fmtDate(d.date)}`, d.requests, d.objects, d.planned, d.typical, d.percent, nearStatus(d)]),
                  charts: [],
                }}
              >
                {nearTable()}
                <div style={{ fontSize: 12, color: C.muted, marginTop: 10 }}>Серая полоса — типичный день, синяя или красная — заявлено, пунктир — порог перегруза. Заявки подают за 0–2 дня, поэтому дальше 2–3 дней заявок пока мало: это «ещё не заявлено», а не «нагрузки нет».</div>
              </Card>
            </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

const s = {
  page: { padding: "24px 32px 40px", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", color: "#1f2a3d", background: "#f1f3f7", minHeight: "100vh", maxWidth: 1480, margin: "0 auto" },
  top: { display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 16 },
  back: { background: "#fff", border: "1px solid #ddd", borderRadius: 6, padding: "6px 12px", cursor: "pointer", marginBottom: 10 },
  title: { margin: 0, fontSize: 26, color: C.dark },
  sub: { color: C.muted, fontSize: 13, marginTop: 3 },
  filters: { background: "#fff", borderRadius: 14, padding: "14px 18px", display: "flex", gap: 20, flexWrap: "wrap", alignItems: "flex-end", boxShadow: "0 1px 4px #0001", marginBottom: 16 },
  f: { display: "flex", flexDirection: "column", gap: 6 },
  label: { fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: ".04em" },
  seg: { display: "flex", border: "1px solid #cfd5df", borderRadius: 10, overflow: "hidden" },
  segBtn: { padding: "8px 13px", fontSize: 13, background: "#fff", border: "none", borderRight: "1px solid #cfd5df", cursor: "pointer", fontFamily: "inherit" },
  segOn: { background: C.dark, color: "#fff", fontWeight: 600 },
  dates: { display: "flex", gap: 6, alignItems: "center" },
  date: { border: "1px solid #cfd5df", borderRadius: 10, padding: "7px 8px", fontSize: 13, fontFamily: "inherit" },
  multi: { border: "1px solid #cfd5df", borderRadius: 10, padding: "4px 8px", display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", minHeight: 38, background: "#fff", cursor: "text" },
  multiInput: { border: "none", outline: "none", fontSize: 13, flex: 1, minWidth: 140, fontFamily: "inherit", padding: "4px 0" },
  chip: { background: "#e6eefa", color: "#1d4f8c", borderRadius: 14, padding: "3px 6px 3px 10px", fontSize: 13, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4 },
  chipX: { background: "none", border: "none", color: "#1d4f8c", cursor: "pointer", fontSize: 15, lineHeight: 1, padding: "0 3px", opacity: 0.7 },
  reset: { background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 13, textDecoration: "underline" },
  dropdown: { position: "absolute", zIndex: 20, top: "100%", left: 0, right: 0, marginTop: 4, background: "#fff", border: "1px solid #cfd5df", borderRadius: 10, boxShadow: "0 8px 24px #0002", maxHeight: 300, overflowY: "auto" },
  dropRow: { display: "flex", gap: 8, alignItems: "center", padding: "7px 12px", fontSize: 13, cursor: "pointer" },
  dropMeta: { color: "#5f6b80", fontSize: 12 },
  dropEmpty: { padding: 12, color: "#5f6b80", fontSize: 13 },
  kpis: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))", gap: 14, marginBottom: 16 },
  kpi: { background: "#fff", borderRadius: 14, padding: "14px 18px", boxShadow: "0 1px 4px #0001", display: "flex", flexDirection: "column", gap: 2 },
  card: { background: "#fff", borderRadius: 14, padding: "16px 18px", boxShadow: "0 1px 4px #0001", minWidth: 0 },
  cardTitle: { margin: "0 0 2px", fontSize: 15 },
  cardHead: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 },
  iconBtn: { border: "none", background: "#f1f3f7", borderRadius: 8, width: 36, height: 36, cursor: "pointer", color: C.muted, flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" },
  textBtn: { border: "1px solid #d5dae3", background: "#fff", borderRadius: 8, padding: "9px 14px", cursor: "pointer", fontSize: 13, color: C.dark },
  overlay: { position: "fixed", inset: 0, zIndex: 1000, background: "rgba(20,28,45,.55)", padding: 24, display: "flex" },
  overlayPanel: { outline: "none", background: "#fff", borderRadius: 14, padding: "20px 24px", width: "100%", overflowY: "auto", boxShadow: "0 8px 40px #0004" },
  hint: { fontSize: 12, color: C.muted, marginBottom: 10 },
  legend: { display: "flex", gap: 16, fontSize: 12, color: "#44506a", marginBottom: 6, flexWrap: "wrap" },
  legendItem: { display: "inline-flex", alignItems: "center", gap: 6 },
  dot: { display: "inline-block", width: 10, height: 10, borderRadius: 3, flex: "none" },
  tooltip: { background: "#fff", border: "1px solid #cfd5df", borderRadius: 8, padding: "8px 12px", fontSize: 12, boxShadow: "0 4px 12px #0002" },
  row2: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(420px, 100%), 1fr))", gap: 16, marginBottom: 16 },
  row3: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(460px, 100%), 1fr))", gap: 16, marginBottom: 16 },
  row2b: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(420px, 100%), 1fr))", gap: 16, marginBottom: 16 },
  rank: { padding: "6px 8px", borderRadius: 8, fontSize: 13, cursor: "pointer", border: "1.5px solid transparent" },
  rankSel: { background: "#eaf1fb", border: "1.5px solid #2f6fb0" },
  rankN: { color: "#5f6b80" },
  rankName: { fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  rankVol: { textAlign: "right", fontWeight: 600 },
  rankShare: { textAlign: "right", color: C.muted },
  rankCnt: { textAlign: "right", color: "#5f6b80", fontSize: 12 },
  rankAge: { textAlign: "right", fontWeight: 700, color: C.age },
  bar: { display: "flex", height: 12, background: "#f1f3f7", borderRadius: 6, overflow: "hidden" },
  note: { marginTop: 8, fontSize: 12, color: "#5f6b80" },
  donutRow: { display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" },
  catRow: { display: "flex", gap: 8, alignItems: "center", fontSize: 13, padding: "4px 6px", borderRadius: 8, border: "1.5px solid transparent" },
  donutCenter: { position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none", fontSize: 12, color: C.muted },
  catVol: { color: "#44506a", whiteSpace: "nowrap" },
  catPct: { width: 38, textAlign: "right" },
  subTitle: { margin: "14px 0 4px", fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: ".04em" },
  gradeRow: { display: "grid", gridTemplateColumns: "70px 1fr 90px", gap: 10, alignItems: "center", fontSize: 13, padding: "4px 6px", borderRadius: 8, cursor: "pointer", border: "1.5px solid transparent" },
  distRow: { fontSize: 13, padding: "8px 0" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 },
  th: { padding: "7px 4px", fontSize: 11, color: C.muted, textTransform: "uppercase", textAlign: "left", borderBottom: "1px solid #eef0f4" },
  td: { padding: "7px 4px", borderBottom: "1px solid #eef0f4" },
  muted: { fontSize: 13, color: "#5f6b80" },
  empty: { background: "#fff", borderRadius: 14, padding: 24, textAlign: "center", color: C.muted, marginBottom: 16 },
  error: { color: "#b42318", background: "#fef3f2", borderRadius: 10, padding: "10px 14px", marginBottom: 16 },
};

export default ConcreteAnalyticsPage;
