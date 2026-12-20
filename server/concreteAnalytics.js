// Дашборд «Аналитика по бетону и раствору» (админ): всё считает сервер поверх concrete_orders,
// клиент получает готовые агрегаты под выбранные фильтры. Только админ (Firebase-токен).
// Старый дашборд (concreteDashboard.js, /concrete-dashboard) не затрагивается.
//
// Правила учёта (согласованы с заказчиком):
//  - отменённые заявки (отметка «Отменено») не учитываются нигде: ни в объёмах, ни в числе
//    заявок, ни в рейтинге;
//  - сводные записи «Общий за месяц» (янв–май 2024, не относятся к объекту) остаются в
//    итогах и динамике, но не попадают в рейтинг объектов и в список объектов для выбора;
//  - период и месяцы считаются по дате отгрузки, а если её нет — по плановой;
//  - возраст заявки = (дата отгрузки − плановая дата) в сутках × 24 ч; отгрузка раньше плана
//    — 0 ч (заявка выполнена день в день). В расчёт идут только заявки с отметкой
//    «Исполнено» и датой отгрузки; отменённые и ожидающие не входят.
const express = require('express');
const { getReadDb } = require('./db');
const { requireAdmin } = require('./adminAuth');
const { checkConcreteData } = require('./concreteDataCheck');
const { requirePermission } = require('./accessRoles');

const TIMEZONE = 'Asia/Almaty';
const UNLINKED_OBJECT = 'Общий за месяц';
const RATING_LIMIT = 12;
const CATEGORY_LIMIT = 6;
const GRADE_LIMIT = 7;
const FULL_LIMIT = 300; // «полные» списки для развёрнутого вида графиков
const OPEN_LIMIT = 5;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// LOWER() в SQLite не знает кириллицу, поэтому варианты регистра перечислены явно.
const NOT_CANCELLED = "TRIM(COALESCE(execution_note, '')) NOT IN ('Отменено', 'отменено', 'ОТМЕНЕНО')";
const DATE_EXPR = 'COALESCE(shipment_date, planned_delivery_date)';
const AGED = "TRIM(COALESCE(execution_note, '')) = 'Исполнено' AND shipment_date IS NOT NULL AND planned_delivery_date IS NOT NULL";
const AGE_HOURS = 'MAX(CAST(julianday(shipment_date) - julianday(planned_delivery_date) AS INTEGER), 0) * 24';
const OPEN = "COALESCE(execution_note, '') = '' AND COALESCE(volume_actual_m3, 0) = 0";

const MATERIALS = { concrete: 'Бетон', mortar: 'Раствор' };

const todayInAlmaty = () => new Intl.DateTimeFormat('sv-SE', { timeZone: TIMEZONE }).format(new Date());
const round1 = (v) => Math.round((v || 0) * 10) / 10;
const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, 300) : []);
const normCategory = (c) => String(c || '').trim().toLowerCase();

function normalizeFilters(input = {}) {
  return {
    objects: arr(input.objects),
    categories: arr(input.categories).map(normCategory),
    grades: arr(input.grades),
    material: MATERIALS[input.material] ? input.material : 'both',
    metric: input.metric === 'plan' ? 'plan' : 'fact',
    from: DATE_RE.test(input.from || '') ? input.from : null,
    to: DATE_RE.test(input.to || '') ? input.to : null,
  };
}

// WHERE-часть под фильтры. skipPeriod — для «ожидающих исполнения»: период к ним не применяется.
function buildWhere(db, f, { skipPeriod = false, extra = [] } = {}) {
  const clauses = [NOT_CANCELLED, ...extra];
  const params = [];
  const inList = (column, values) => {
    clauses.push(`${column} IN (${values.map(() => '?').join(',')})`);
    params.push(...values);
  };
  if (f.objects.length) inList('object_name', f.objects);
  if (f.categories.length) {
    // нормализованное название → все варианты написания в базе («Реализация» / «реализация»)
    const raw = db.prepare("SELECT DISTINCT category AS c FROM concrete_orders WHERE category IS NOT NULL AND category <> ''").all()
      .map((r) => r.c).filter((c) => f.categories.includes(normCategory(c)));
    if (raw.length) inList('category', raw); else clauses.push('0');
  }
  if (f.grades.length) inList('grade_class', f.grades);
  if (f.material !== 'both') { clauses.push('material = ?'); params.push(MATERIALS[f.material]); }
  if (!skipPeriod) {
    clauses.push(`${DATE_EXPR} IS NOT NULL`);
    if (f.from) { clauses.push(`${DATE_EXPR} >= ?`); params.push(f.from); }
    if (f.to) { clauses.push(`${DATE_EXPR} <= ?`); params.push(f.to); }
  }
  return { sql: clauses.join(' AND '), params };
}

// Значения для выбора в фильтрах.
function getOptions(db) {
  const objects = db.prepare(`
    SELECT object_name AS name, COUNT(*) AS requests, ROUND(SUM(COALESCE(volume_actual_m3, 0))) AS volume
    FROM concrete_orders
    WHERE ${NOT_CANCELLED} AND object_name IS NOT NULL AND object_name <> '' AND object_name <> ?
    GROUP BY object_name ORDER BY object_name
  `).all(UNLINKED_OBJECT);

  const catMap = new Map();
  for (const r of db.prepare(`SELECT category AS c, SUM(COALESCE(volume_actual_m3, 0)) AS v FROM concrete_orders WHERE ${NOT_CANCELLED} AND category IS NOT NULL AND category <> '' GROUP BY category`).all()) {
    const key = normCategory(r.c);
    const prev = catMap.get(key) || { key, label: r.c.trim(), volume: 0 };
    prev.volume += r.v;
    if (r.v > 0 && /^[А-ЯЁA-Z]/.test(r.c.trim())) prev.label = r.c.trim();
    catMap.set(key, prev);
  }
  const categories = [...catMap.values()].sort((a, b) => b.volume - a.volume).map(({ key, label }) => ({ key, label }));

  const grades = db.prepare(`SELECT grade_class AS g, material AS m, COUNT(*) AS n FROM concrete_orders WHERE ${NOT_CANCELLED} AND grade_class IS NOT NULL AND grade_class <> '' GROUP BY grade_class, material ORDER BY n DESC`).all()
    .map((r) => ({ grade: r.g, material: r.m, requests: r.n }));
  const range = db.prepare(`SELECT MIN(${DATE_EXPR}) AS minDate, MAX(${DATE_EXPR}) AS maxDate FROM concrete_orders WHERE ${NOT_CANCELLED}`).get();
  return { objects, categories, grades, dataStart: range.minDate, dataEnd: range.maxDate };
}

// Объекты для выпадающего списка: только те, у кого при текущих фильтрах (кроме самого выбора объектов)
// ненулевой объём по выбранной метрике.
function getObjectOptions(db, rawFilters) {
  const f = { ...normalizeFilters(rawFilters), objects: [] };
  const col = f.metric === 'plan' ? 'volume_planned_m3' : 'volume_actual_m3';
  const where = buildWhere(db, f, { extra: ["object_name IS NOT NULL AND object_name <> ''"] });
  return db.prepare(`
    SELECT object_name AS name, COUNT(*) AS requests, ROUND(SUM(COALESCE(${col}, 0))) AS volume
    FROM concrete_orders WHERE ${where.sql} GROUP BY object_name HAVING SUM(COALESCE(${col}, 0)) > 0 ORDER BY object_name
  `).all(...where.params).filter((o) => o.name !== UNLINKED_OBJECT);
}

// Дни подряд от первого до последнего дня с данными (дни без отгрузки — нули), порог перегруза и сводка.
const LOAD_MIN_DAYS = 10;      // меньше дней с отгрузкой — порог не считаем (слишком мало данных)
const LOAD_MAX_SPAN = 800;     // защита: не растягиваем ряд длиннее этого
function buildLoad(rows) {
  if (!rows.length) return { days: [], threshold: null, average: 0, record: null, overDays: 0, activeDays: 0 };
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const days = [];
  const end = new Date(`${rows[rows.length - 1].date}T00:00:00Z`);
  const start = new Date(Math.max(new Date(`${rows[0].date}T00:00:00Z`).getTime(), end.getTime() - (LOAD_MAX_SPAN - 1) * 86400000));
  for (let t = start.getTime(); t <= end.getTime(); t += 86400000) {
    const date = new Date(t).toISOString().slice(0, 10);
    const r = byDate.get(date);
    days.push({ date, volume: r ? r.volume : 0, requests: r ? r.requests : 0 });
  }
  const active = days.filter((d) => d.volume > 0).map((d) => d.volume).sort((a, b) => a - b);
  const threshold = active.length >= LOAD_MIN_DAYS ? active[Math.min(active.length - 1, Math.floor(active.length * 0.9))] : null;
  const top = days.reduce((best, d) => (d.volume > best.volume ? d : best), days[0]);
  return {
    days,
    threshold,
    average: active.length ? Math.round(active.reduce((a, b) => a + b, 0) / active.length) : 0,
    record: top.volume > 0 ? { date: top.date, volume: top.volume } : null,
    overDays: threshold === null ? 0 : days.filter((d) => d.volume > threshold).length,
    activeDays: active.length,
  };
}

const addDays = (iso, n) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const median = (xs) => { const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const NEAR_DAYS = 8;           // сегодня и 7 следующих
const TYPICAL_WEEKS = 8;       // «типичный день» — медиана стольких последних одноимённых дней недели

function getDashboard(db, rawFilters, today = todayInAlmaty()) {
  const f = normalizeFilters(rawFilters);
  const col = f.metric === 'plan' ? 'volume_planned_m3' : 'volume_actual_m3';
  const main = buildWhere(db, f);
  const all = (sql, params) => db.prepare(sql).all(...params);

  // --- объёмы по месяцам и материалам (динамика, сравнение лет, итоги, рекордный месяц)
  const monthly = all(`
    SELECT substr(${DATE_EXPR}, 1, 7) AS month, material, ROUND(SUM(COALESCE(${col}, 0)), 1) AS volume, COUNT(*) AS requests
    FROM concrete_orders WHERE ${main.sql} GROUP BY month, material ORDER BY month
  `, main.params);

  const totals = { concrete: { volume: 0, requests: 0 }, mortar: { volume: 0, requests: 0 } };
  const monthSum = new Map();
  for (const r of monthly) {
    const key = r.material === MATERIALS.mortar ? 'mortar' : 'concrete';
    if (r.material === MATERIALS.concrete || r.material === MATERIALS.mortar) {
      totals[key].volume += r.volume;
      totals[key].requests += r.requests;
    }
    monthSum.set(r.month, (monthSum.get(r.month) || 0) + r.volume);
  }
  totals.concrete.volume = round1(totals.concrete.volume);
  totals.mortar.volume = round1(totals.mortar.volume);
  // Рекордный день по материалу. Сводные записи 2024 года («Общий за месяц», «Разница … между журналом
  // и отчётом БРУ») — не отгрузки за один день, а сверка за месяц, поэтому в рекорд дня не входят.
  const bestDayOf = (material) => all(`
    SELECT ${DATE_EXPR} AS date, ROUND(SUM(COALESCE(${col}, 0)), 1) AS volume, COUNT(*) AS requests
    FROM concrete_orders WHERE ${main.sql} AND material = ? AND object_name <> ? AND object_name NOT LIKE 'Разница%'
    GROUP BY date ORDER BY volume DESC LIMIT 1
  `, [...main.params, material, UNLINKED_OBJECT])[0] || null;
  const bestDay = { concrete: bestDayOf(MATERIALS.concrete), mortar: bestDayOf(MATERIALS.mortar) };

  let bestMonth = null;
  for (const [month, volume] of monthSum) if (!bestMonth || volume > bestMonth.volume) bestMonth = { month, volume: round1(volume) };

  // --- план и факт по месяцам (только прошедшие даты: будущий план «недовыполнением» не считается)
  const pf = buildWhere(db, f, { extra: [`${DATE_EXPR} <= '${today}'`] });
  const planFact = all(`
    SELECT substr(${DATE_EXPR}, 1, 7) AS month, ROUND(SUM(COALESCE(volume_planned_m3, 0)), 1) AS plan, ROUND(SUM(COALESCE(volume_actual_m3, 0)), 1) AS fact
    FROM concrete_orders WHERE ${pf.sql} GROUP BY month ORDER BY month
  `, pf.params);
  const planSum = planFact.reduce((s, r) => s + r.plan, 0);
  const factSum = planFact.reduce((s, r) => s + r.fact, 0);

  // --- рейтинг объектов
  const objRows = all(`
    SELECT object_name AS name, material, ROUND(SUM(COALESCE(${col}, 0)), 1) AS volume, COUNT(*) AS requests
    FROM concrete_orders WHERE ${main.sql} AND object_name IS NOT NULL AND object_name <> ? GROUP BY object_name, material
  `, [...main.params, UNLINKED_OBJECT]);
  const byObject = new Map();
  for (const r of objRows) {
    const o = byObject.get(r.name) || { name: r.name, concrete: 0, mortar: 0, requests: 0 };
    if (r.material === MATERIALS.mortar) o.mortar += r.volume; else o.concrete += r.volume;
    o.requests += r.requests;
    byObject.set(r.name, o);
  }
  const ageByObject = new Map(all(`
    SELECT object_name AS name, ROUND(AVG(${AGE_HOURS}), 1) AS age FROM concrete_orders WHERE ${main.sql} AND ${AGED} GROUP BY object_name
  `, main.params).map((r) => [r.name, r.age]));
  const grandTotal = totals.concrete.volume + totals.mortar.volume;
  const ratingAll = [...byObject.values()]
    .map((o) => ({ ...o, concrete: round1(o.concrete), mortar: round1(o.mortar), total: round1(o.concrete + o.mortar), ageHours: ageByObject.get(o.name) ?? null }))
    .sort((a, b) => b.total - a.total).slice(0, FULL_LIMIT)
    .map((o) => ({ ...o, share: grandTotal ? o.total / grandTotal : 0 }));
  const rating = ratingAll.slice(0, RATING_LIMIT);
  const unlinked = f.objects.length ? null : all(`
    SELECT ROUND(SUM(COALESCE(${col}, 0)), 1) AS volume, COUNT(*) AS requests FROM concrete_orders WHERE ${main.sql} AND object_name = ?
  `, [...main.params, UNLINKED_OBJECT]).map((r) => (r.requests ? r : null))[0];

  // --- структура: категории объектов и марки
  const catMap = new Map();
  for (const r of all(`SELECT category AS c, SUM(COALESCE(${col}, 0)) AS v FROM concrete_orders WHERE ${main.sql} AND category IS NOT NULL AND category <> '' GROUP BY category`, main.params)) {
    const key = normCategory(r.c);
    const prev = catMap.get(key) || { key, label: r.c.trim(), volume: 0 };
    prev.volume += r.v;
    if (/^[А-ЯЁA-Z]/.test(r.c.trim())) prev.label = r.c.trim();
    catMap.set(key, prev);
  }
  const catSorted = [...catMap.values()].sort((a, b) => b.volume - a.volume);
  const categories = catSorted.slice(0, CATEGORY_LIMIT).map((c) => ({ ...c, volume: round1(c.volume) }));
  const rest = catSorted.slice(CATEGORY_LIMIT).reduce((s, c) => s + c.volume, 0);
  if (rest > 0) categories.push({ key: '', label: 'Прочие', volume: round1(rest) });

  const gradesMaterial = f.material === 'mortar' ? MATERIALS.mortar : MATERIALS.concrete;
  const grades = all(`
    SELECT grade_class AS grade, ROUND(SUM(COALESCE(${col}, 0)), 1) AS volume FROM concrete_orders
    WHERE ${main.sql} AND material = ? AND grade_class IS NOT NULL AND grade_class <> '' GROUP BY grade_class ORDER BY volume DESC LIMIT ${FULL_LIMIT}
  `, [...main.params, gradesMaterial]);

  // --- возраст заявки
  const ageTotal = all(`
    SELECT ROUND(AVG(${AGE_HOURS}), 1) AS avg, COUNT(*) AS n, SUM(CASE WHEN ${AGE_HOURS} = 0 THEN 1 ELSE 0 END) AS sameDay
    FROM concrete_orders WHERE ${main.sql} AND ${AGED}
  `, main.params)[0];
  // заявки по часу подачи (0–23); без времени подачи в график не попадают
  const hourRows = new Map(all(`
    SELECT submitted_hour AS hour, COUNT(*) AS requests FROM concrete_orders WHERE ${main.sql} AND submitted_hour IS NOT NULL GROUP BY submitted_hour
  `, main.params).map((r) => [r.hour, r.requests]));
  const submitHours = Array.from({ length: 24 }, (_, hour) => ({ hour, requests: hourRows.get(hour) || 0 }));

  // заявки по дню недели подачи: 1 — понедельник … 7 — воскресенье
  const weekdayRows = new Map(all(`
    SELECT submitted_weekday AS day, COUNT(*) AS requests FROM concrete_orders WHERE ${main.sql} AND submitted_weekday IS NOT NULL GROUP BY submitted_weekday
  `, main.params).map((r) => [r.day, r.requests]));
  const submitWeekdays = Array.from({ length: 7 }, (_, i) => ({ day: i + 1, requests: weekdayRows.get(i + 1) || 0 }));

  // объём по дню недели отгрузки (дата отгрузки, иначе плановая); месячные сверочные записи без реального дня не считаем
  const shipRows = new Map(all(`
    SELECT (CAST(strftime('%w', substr(${DATE_EXPR}, 1, 10)) AS INTEGER) + 6) % 7 + 1 AS day, ROUND(SUM(COALESCE(${col}, 0)), 1) AS volume, COUNT(*) AS requests
    FROM concrete_orders WHERE ${main.sql} AND object_name <> ? AND object_name NOT LIKE 'Разница%' AND ${DATE_EXPR} IS NOT NULL AND LENGTH(${DATE_EXPR}) >= 10 GROUP BY day
  `, [...main.params, UNLINKED_OBJECT]).map((r) => [r.day, r]));
  const shipWeekdays = Array.from({ length: 7 }, (_, i) => ({ day: i + 1, volume: shipRows.get(i + 1)?.volume || 0, requests: shipRows.get(i + 1)?.requests || 0 }));

  // число заявок по дню недели плановой даты и по дню недели фактической отгрузки (только исполненные, без сверочных записей)
  const weekdayOf = (field) => new Map(all(`
    SELECT (CAST(strftime('%w', substr(${field}, 1, 10)) AS INTEGER) + 6) % 7 + 1 AS day, COUNT(*) AS requests
    FROM concrete_orders WHERE ${main.sql} AND object_name <> ? AND object_name NOT LIKE 'Разница%' AND ${field} IS NOT NULL AND LENGTH(${field}) >= 10 GROUP BY day
  `, [...main.params, UNLINKED_OBJECT]).map((r) => [r.day, r.requests]));
  const plannedMap = weekdayOf('planned_delivery_date');
  const shippedMap = weekdayOf('shipment_date');
  const weekdayCompare = Array.from({ length: 7 }, (_, i) => ({
    day: i + 1, submitted: weekdayRows.get(i + 1) || 0, planned: plannedMap.get(i + 1) || 0, shipped: shippedMap.get(i + 1) || 0,
  }));

  const ageMonthly = all(`
    SELECT substr(planned_delivery_date, 1, 7) AS month, ROUND(AVG(${AGE_HOURS}), 1) AS hours, COUNT(*) AS requests
    FROM concrete_orders WHERE ${main.sql} AND ${AGED} GROUP BY month ORDER BY month
  `, main.params);
  const bucketOf = { 0: 0, 24: 24, 48: 48, 72: 72 };
  const dist = new Map([[0, 0], [24, 0], [48, 0], [72, 0], [96, 0], [999, 0]]);
  for (const r of all(`SELECT ${AGE_HOURS} AS h, COUNT(*) AS n FROM concrete_orders WHERE ${main.sql} AND ${AGED} GROUP BY h`, main.params)) {
    const b = bucketOf[r.h] !== undefined ? bucketOf[r.h] : (r.h <= 168 ? 96 : 999);
    dist.set(b, dist.get(b) + r.n);
  }

  // --- загрузка по дням: объём за каждый день до сегодняшнего; порог перегруза — 90-й перцентиль дней с отгрузкой
  const ld = buildWhere(db, f, { extra: [`${DATE_EXPR} <= '${today}'`, `${DATE_EXPR} IS NOT NULL`, `LENGTH(${DATE_EXPR}) >= 10`, 'object_name IS NOT NULL', `object_name <> '${UNLINKED_OBJECT}'`, "object_name NOT LIKE 'Разница%'"] });
  const loadRows = all(`
    SELECT substr(${DATE_EXPR}, 1, 10) AS date, ROUND(SUM(COALESCE(${col}, 0)), 1) AS volume, COUNT(*) AS requests
    FROM concrete_orders WHERE ${ld.sql} GROUP BY date ORDER BY date
  `, ld.params);
  const load = buildLoad(loadRows);

  // --- ближайшие дни: сколько уже заявлено на сегодня и 7 следующих дней против типичного дня недели и порога
  // (период не применяется; порог — 90-й перцентиль дней с отгрузкой за последние 365 дней при тех же фильтрах)
  const histFrom = addDays(today, -365);
  const real = ['object_name IS NOT NULL', `object_name <> '${UNLINKED_OBJECT}'`, "object_name NOT LIKE 'Разница%'"];
  const hist = buildWhere(db, f, { skipPeriod: true, extra: [...real, `${DATE_EXPR} >= '${histFrom}'`, `${DATE_EXPR} < '${today}'`, `LENGTH(${DATE_EXPR}) >= 10`] });
  const histRows = all(`
    SELECT substr(${DATE_EXPR}, 1, 10) AS date, ROUND(SUM(COALESCE(volume_actual_m3, 0)), 1) AS volume, COUNT(*) AS requests
    FROM concrete_orders WHERE ${hist.sql} GROUP BY date ORDER BY date
  `, hist.params);
  const histMap = new Map(histRows.map((r) => [r.date, r.volume]));
  const nearThreshold = buildLoad(histRows).threshold;
  const nearWhere = buildWhere(db, f, { skipPeriod: true, extra: [...real, `planned_delivery_date >= '${today}'`, `planned_delivery_date <= '${addDays(today, NEAR_DAYS - 1)}'`] });
  const nearPlanned = new Map(all(`
    SELECT planned_delivery_date AS date, COUNT(*) AS requests, COUNT(DISTINCT object_name) AS objects, ROUND(SUM(COALESCE(volume_planned_m3, 0)), 1) AS planned
    FROM concrete_orders WHERE ${nearWhere.sql} GROUP BY planned_delivery_date
  `, nearWhere.params).map((r) => [r.date, r]));
  const nearDays = Array.from({ length: NEAR_DAYS }, (_, i) => {
    const date = addDays(today, i);
    const samples = [];
    for (let k = 1; samples.length < TYPICAL_WEEKS && k <= 60; k += 1) {
      const d = addDays(date, -7 * k);
      if (d < today && d >= histFrom) samples.push(histMap.get(d) || 0);
    }
    const typical = samples.length ? Math.round(median(samples)) : null;
    const r = nearPlanned.get(date);
    const planned = r ? r.planned : 0;
    return {
      date, requests: r ? r.requests : 0, objects: r ? r.objects : 0, planned, typical,
      percent: r && typical ? Math.round((100 * planned) / typical) : null,
      over: Boolean(r && nearThreshold !== null && planned > nearThreshold),
    };
  });
  const near = { days: nearDays, threshold: nearThreshold };

  // --- ожидающие исполнения (без периода: это «сейчас»)
  const op = buildWhere(db, f, { skipPeriod: true, extra: [OPEN] });
  const openTotal = all(`SELECT COUNT(*) AS n FROM concrete_orders WHERE ${op.sql}`, op.params)[0].n;
  const openRows = all(`
    SELECT object_name AS name, COUNT(*) AS requests, ROUND(SUM(COALESCE(volume_planned_m3, 0)), 1) AS plan
    FROM concrete_orders WHERE ${op.sql} GROUP BY object_name ORDER BY requests DESC, name LIMIT ${OPEN_LIMIT}
  `, op.params);

  // отдельные ожидающие заявки: самые давние плановые даты первыми; overdueDays > 0 — плановая дата уже прошла
  const openItems = all(`
    SELECT sheet_row AS sheetRow, object_name AS name, material, grade_class AS grade, block_position AS position,
           volume_planned_m3 AS plan, planned_delivery_date AS planned, substr(submitted_at, 1, 10) AS submitted, responsible_name AS responsible,
           CASE WHEN planned_delivery_date IS NOT NULL AND planned_delivery_date < ? THEN CAST(julianday(?) - julianday(planned_delivery_date) AS INTEGER) ELSE 0 END AS overdueDays
    FROM concrete_orders WHERE ${op.sql} ORDER BY planned_delivery_date IS NULL, planned_delivery_date, sheet_row LIMIT ${FULL_LIMIT}
  `, [today, today, ...op.params]);

  return {
    filters: f,
    totals,
    bestMonth,
    bestDay,
    ratio: { plan: round1(planSum), fact: round1(factSum), percent: planSum ? Math.round((1000 * factSum) / planSum) / 10 : null },
    monthly,
    planFact,
    rating,
    ratingAll,
    unlinked,
    structure: {
      categories,
      categoriesAll: catSorted.slice(0, FULL_LIMIT).map((c) => ({ ...c, volume: round1(c.volume) })),
      grades: grades.slice(0, GRADE_LIMIT),
      gradesAll: grades,
      gradesMaterial,
    },
    submitHours,
    submitWeekdays,
    shipWeekdays,
    load,
    near,
    weekdayCompare,
    age: {
      avgHours: ageTotal.avg,
      requests: ageTotal.n,
      sameDayShare: ageTotal.n ? Math.round((1000 * ageTotal.sameDay) / ageTotal.n) / 10 : null,
      monthly: ageMonthly,
      distribution: [...dist.entries()].map(([bucket, requests]) => ({ bucket, requests })),
    },
    open: { total: openTotal, rows: openRows, items: openItems },
  };
}

const router = express.Router();
// Дашборд открыт главному админу и ролям с правом concrete_analytics (настраивается в /admin/access-roles)
router.use(requirePermission('concrete_analytics'));

router.get('/options', (req, res) => {
  try {
    res.json(getOptions(getReadDb()));
  } catch (err) {
    console.error('[concrete-analytics] options:', err.message);
    res.status(500).json({ error: 'Не удалось загрузить фильтры' });
  }
});

// Подозрительные записи в данных (опечатки в датах и объёмах) с номерами строк Google Таблицы
// Только главный админ: показывает номера строк Таблицы, которые нужно править
router.get('/data-check', requireAdmin, (req, res) => {
  try {
    res.json(checkConcreteData(getReadDb()));
  } catch (err) {
    console.error('[concrete-analytics] data-check:', err.message);
    res.status(500).json({ error: 'Не удалось проверить данные' });
  }
});

router.post('/objects', (req, res) => {
  try {
    res.json(getObjectOptions(getReadDb(), req.body || {}));
  } catch (err) {
    console.error('[concrete-analytics] objects:', err.message);
    res.status(500).json({ error: 'Не удалось загрузить список объектов' });
  }
});

router.post('/dashboard', (req, res) => {
  try {
    res.json(getDashboard(getReadDb(), req.body || {}));
  } catch (err) {
    console.error('[concrete-analytics] dashboard:', err.message);
    res.status(500).json({ error: 'Не удалось посчитать аналитику' });
  }
});

module.exports = { router, getDashboard, getOptions, getObjectOptions, normalizeFilters, UNLINKED_OBJECT };
