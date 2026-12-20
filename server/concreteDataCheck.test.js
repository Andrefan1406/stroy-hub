// Проверка данных по заявкам на бетон (server/concreteDataCheck.js): что считается подозрительным.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CONCRETE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'concrete-check-'));
const { initSchema, getWriteDb } = require('./db');
initSchema();
const { checkConcreteData } = require('./concreteDataCheck');

const db = getWriteDb();
const ins = db.prepare(`INSERT INTO concrete_orders
  (sheet_row, object_name, material, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, submitted_at, execution_note)
  VALUES (@sheet_row, @object_name, 'Бетон', @plan, @fact, @planned, @shipped, @submitted, @note)`);
const row = (o) => ins.run({ sheet_row: 2, object_name: 'Лицей', plan: 10, fact: 10, planned: '2026-03-10', shipped: '2026-03-10',
  submitted: '2026-03-09 10:00:00', note: 'Исполнено', ...o });
const byKey = (report) => Object.fromEntries(report.issues.map((i) => [i.key, i]));

test('нормальные записи не попадают в отчёт', () => {
  row({ sheet_row: 2 });
  row({ sheet_row: 3, shipped: '2026-03-12', fact: 12 });                      // позже плана на 2 дня, факт чуть больше
  row({ sheet_row: 4, submitted: '2026-03-12 09:00:00' });                     // «задним числом» на 2 дня — норма
  row({ sheet_row: 5, note: 'Отменено', shipped: null, fact: 0, plan: 500 });  // отменённая
  const report = checkConcreteData(db);
  assert.equal(report.total, 0);
  assert.deepEqual(report.issues, []);
});

test('ловит опечатки: задержка > 60 дней, дата раньше подачи, факт в разы больше плана, нет факта', () => {
  row({ sheet_row: 10, shipped: '2026-08-20' });                                       // задержка 163 дня
  row({ sheet_row: 11, shipped: '2025-05-06', submitted: '2026-06-06 10:00:00' });     // отгрузка за год до подачи
  row({ sheet_row: 12, plan: 20, fact: 310 });                                         // лишний ноль
  row({ sheet_row: 13, fact: null });                                                  // исполнена без факта
  const issues = byKey(checkConcreteData(db));
  assert.deepEqual(issues.long_delay.rows.map((r) => r.sheetRow), [10]);
  assert.deepEqual(issues.shipped_before_submitted.rows.map((r) => r.sheetRow), [11]);
  assert.deepEqual(issues.fact_far_above_plan.rows.map((r) => r.sheetRow), [12]);
  assert.deepEqual(issues.done_without_fact.rows.map((r) => r.sheetRow), [13]);
  assert.match(issues.fact_far_above_plan.rows[0].detail, /план 20 м³, факт 310 м³/);
});

test('сводные записи и строки без объекта не проверяются; одна запись считается один раз в total', () => {
  row({ sheet_row: 20, object_name: 'Общий за месяц', shipped: '2024-01-31', planned: '2024-01-31', submitted: '2024-10-09 10:00:00' });
  row({ sheet_row: 21, object_name: 'Разница м/у эл.журналом и отчётом БРУ', plan: 5, fact: 900 });
  row({ sheet_row: 22, object_name: null, plan: 5, fact: 900 });
  const before = checkConcreteData(db).total;
  row({ sheet_row: 23, plan: 10, fact: 300, shipped: '2026-12-01' });   // сразу два правила: задержка и факт
  const report = checkConcreteData(db);
  assert.equal(report.total, before + 1);
  assert.ok(!report.issues.some((i) => i.rows.some((r) => [20, 21, 22].includes(r.sheetRow))));
});
