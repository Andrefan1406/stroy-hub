// Чистые функции дашборда аналитики по бетону: даты, периоды, подготовка рядов для графиков.
export const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
export const MONTHS_FULL = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];

const pad = (n) => String(n).padStart(2, "0");

export const todayAlmaty = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty" }).format(new Date());

// «2026-08» → «авг 26»; «2026-08» → «август 2026»
export const fmtMonth = (m) => `${MONTHS_SHORT[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
export const fmtMonthFull = (m) => `${MONTHS_FULL[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const fmtNum = (v) => Math.round(v || 0).toLocaleString("ru-RU");
// Тысячи сокращаются: 224766 → «224,8k», 12400 → «12,4k»; меньше тысячи — как есть.
export const fmtK = (v) => {
  const n = Math.round(v || 0);
  if (Math.abs(n) < 1000) return String(n);
  return `${(n / 1000).toFixed(1).replace(".", ",").replace(",0", "")}k`;
};
// Число с одним знаком после запятой для таблиц («12,5»; со знаком «+12,5»).
export const fmtPct = (v, signed = false) => `${signed && v > 0 ? "+" : ""}${v.toFixed(1).replace(".", ",")}`;
// «1 заявка», «2 заявки», «5 заявок», «11 заявок», «21 заявка».
export const fmtRequests = (n) => {
  const v = Math.round(n || 0), last = v % 10, two = v % 100;
  const word = last === 1 && two !== 11 ? "заявка" : last >= 2 && last <= 4 && (two < 12 || two > 14) ? "заявки" : "заявок";
  return `${v.toLocaleString("ru-RU")} ${word}`;
};
export const fmtHours = (v) => (v === null || v === undefined ? "—" : `${v.toFixed(1).replace(".", ",")} ч`);
export const fmtDate = (iso) => (iso ? iso.split("-").reverse().join(".") : "");

// Границы периода по кнопке: месяц/квартал/год — текущие, «всё время» — без границ.
export function presetRange(key, today = todayAlmaty()) {
  const [y, m] = today.split("-").map(Number);
  if (key === "month") return { from: `${y}-${pad(m)}-01`, to: today };
  if (key === "quarter") return { from: `${y}-${pad(Math.floor((m - 1) / 3) * 3 + 1)}-01`, to: today };
  if (key === "year") return { from: `${y}-01-01`, to: today };
  return { from: "", to: "" };
}

// Непрерывный список месяцев от первого до последнего (пропущенные — нулевые).
export function monthsBetween(first, last) {
  const out = [];
  let [y, m] = first.split("-").map(Number);
  const [ly, lm] = last.split("-").map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${pad(m)}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

// monthly (месяц × материал) → ряд для динамики с накоплением.
export function buildDynamics(monthly) {
  if (!monthly.length) return [];
  const byMonth = new Map();
  for (const r of monthly) {
    const o = byMonth.get(r.month) || { concrete: 0, mortar: 0 };
    if (r.material === "Раствор") o.mortar += r.volume; else o.concrete += r.volume;
    byMonth.set(r.month, o);
  }
  const months = monthsBetween(monthly[0].month, monthly[monthly.length - 1].month);
  let cum = 0;
  return months.map((month) => {
    const o = byMonth.get(month) || { concrete: 0, mortar: 0 };
    cum += o.concrete + o.mortar;
    return { month, concrete: Math.round(o.concrete * 10) / 10, mortar: Math.round(o.mortar * 10) / 10, total: o.concrete + o.mortar, cumulative: Math.round(cum) };
  });
}

// Те же данные → «один месяц в разные годы»: 12 точек, по ключу на год.
export function buildYearCompare(dynamics) {
  const years = [...new Set(dynamics.map((d) => d.month.slice(0, 4)))];
  const rows = MONTHS_SHORT.map((name) => ({ name }));
  for (const d of dynamics) {
    rows[Number(d.month.slice(5, 7)) - 1][d.month.slice(0, 4)] = Math.round(d.total);
  }
  return { years, rows };
}

// План/факт по месяцам + исполнение за месяц, % (факт / план; без плана — null).
export function buildPlanFact(planFact) {
  return planFact.map((r) => ({ ...r, percent: r.plan ? Math.round((1000 * r.fact) / r.plan) / 10 : null }));
}

// Верхняя граница оси возраста: слишком высокий столбик не должен «сплющивать» остальные.
export function ageCap(hoursList, preferred = 40) {
  const max = Math.max(0, ...hoursList);
  if (max <= preferred) return Math.max(10, Math.ceil(max / 10) * 10);
  return preferred;
}

export const AGE_BUCKET_LABELS = { 0: "0 ч (день в день)", 24: "24 ч", 48: "48 ч", 72: "72 ч", 96: "96–168 ч", 999: "дольше 7 суток" };

export const toggle = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
