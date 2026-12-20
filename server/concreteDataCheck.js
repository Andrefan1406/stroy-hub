// Проверка заявок на бетон/раствор после синка: ищет записи, в которых, скорее всего, опечатка
// в Google Таблице (дата не того года, объём с лишним нулём). Ничего не исправляет и не скрывает:
// только показывает номера строк Таблицы, чтобы их можно было поправить в источнике.

const DONE = "TRIM(COALESCE(execution_note, '')) = 'Исполнено'";
const NOT_CANCELLED = "TRIM(COALESCE(execution_note, '')) <> 'Отменено'";
// Сводные записи («Общий за месяц», «Разница…») и строки без объекта — сверка за месяц, у них даты условные.
const REAL = "object_name IS NOT NULL AND object_name <> 'Общий за месяц' AND object_name NOT LIKE 'Разница%'";
const SUBMIT_DAY = 'substr(submitted_at, 1, 10)';
const GAP_DAYS = 'CAST(julianday(shipment_date) - julianday(planned_delivery_date) AS INTEGER)';

// Пороги вынесены сюда, чтобы их можно было подкрутить, не трогая запросы.
const LONG_DELAY_DAYS = 60;      // отгрузка позже плановой даты больше чем на столько дней
const BACKDATE_DAYS = 10;       // дата раньше подачи заявки больше чем на столько дней (заявки «задним числом» на день-два — норма)
const PLAN_AHEAD_DAYS = 365;     // плановая дата дальше года от подачи заявки
const FACT_TIMES_PLAN = 3;       // факт больше плана во столько раз…
const FACT_MIN_EXCESS_M3 = 20;   // …и минимум на столько кубометров

const day = (v) => String(v || '').slice(0, 10);

const RULES = [
  {
    key: 'long_delay',
    title: `Отгрузка позже плановой даты больше чем на ${LONG_DELAY_DAYS} дней`,
    where: `${DONE} AND shipment_date IS NOT NULL AND planned_delivery_date IS NOT NULL AND ${GAP_DAYS} > ${LONG_DELAY_DAYS}`,
    detail: (r) => `план ${r.planned_delivery_date}, отгрузка ${r.shipment_date}`,
  },
  {
    key: 'shipped_before_submitted',
    title: `Дата отгрузки раньше подачи заявки больше чем на ${BACKDATE_DAYS} дней`,
    where: `${DONE} AND shipment_date IS NOT NULL AND submitted_at IS NOT NULL AND julianday(${SUBMIT_DAY}) - julianday(shipment_date) > ${BACKDATE_DAYS}`,
    detail: (r) => `подана ${day(r.submitted_at)}, отгрузка ${r.shipment_date}`,
  },
  {
    key: 'planned_before_submitted',
    title: `Плановая дата раньше подачи заявки больше чем на ${BACKDATE_DAYS} дней`,
    where: `${NOT_CANCELLED} AND planned_delivery_date IS NOT NULL AND submitted_at IS NOT NULL AND julianday(${SUBMIT_DAY}) - julianday(planned_delivery_date) > ${BACKDATE_DAYS}`,
    detail: (r) => `подана ${day(r.submitted_at)}, план ${r.planned_delivery_date}`,
  },
  {
    key: 'planned_too_far',
    title: `Плановая дата дальше чем через ${PLAN_AHEAD_DAYS} дней после подачи`,
    where: `${NOT_CANCELLED} AND planned_delivery_date IS NOT NULL AND submitted_at IS NOT NULL AND julianday(planned_delivery_date) - julianday(${SUBMIT_DAY}) > ${PLAN_AHEAD_DAYS}`,
    detail: (r) => `подана ${day(r.submitted_at)}, план ${r.planned_delivery_date}`,
  },
  {
    key: 'fact_far_above_plan',
    title: `Факт больше плана более чем в ${FACT_TIMES_PLAN} раза (и на ${FACT_MIN_EXCESS_M3}+ м³)`,
    where: `${DONE} AND COALESCE(volume_planned_m3, 0) > 0 AND volume_actual_m3 > volume_planned_m3 * ${FACT_TIMES_PLAN} AND volume_actual_m3 - volume_planned_m3 >= ${FACT_MIN_EXCESS_M3}`,
    detail: (r) => `план ${r.volume_planned_m3} м³, факт ${r.volume_actual_m3} м³`,
  },
  {
    key: 'done_without_fact',
    title: 'Исполнена, но фактический объём не указан',
    where: `${DONE} AND COALESCE(volume_actual_m3, 0) = 0`,
    detail: (r) => `план ${r.volume_planned_m3 ?? '—'} м³`,
  },
];

const SAMPLE_LIMIT = 50;

// Возвращает { total, issues: [{ key, title, count, rows: [{ sheetRow, object, material, detail }] }] };
// issues содержит только сработавшие правила. Одна запись может попасть в несколько правил.
function checkConcreteData(db) {
  const issues = [];
  const ids = new Set();
  for (const rule of RULES) {
    const rows = db.prepare(`
      SELECT id, sheet_row, object_name, material, submitted_at, planned_delivery_date, shipment_date, volume_planned_m3, volume_actual_m3
      FROM concrete_orders WHERE ${REAL} AND (${rule.where}) ORDER BY sheet_row IS NULL, sheet_row, id
    `).all();
    if (!rows.length) continue;
    rows.forEach((r) => ids.add(r.id));
    issues.push({
      key: rule.key,
      title: rule.title,
      count: rows.length,
      rows: rows.slice(0, SAMPLE_LIMIT).map((r) => ({ sheetRow: r.sheet_row, object: r.object_name, material: r.material, detail: rule.detail(r) })),
    });
  }
  return { total: ids.size, issues };
}

module.exports = { checkConcreteData, RULES, BACKDATE_DAYS, LONG_DELAY_DAYS, PLAN_AHEAD_DAYS, FACT_TIMES_PLAN, FACT_MIN_EXCESS_M3 };
