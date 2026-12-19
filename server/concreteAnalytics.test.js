// Дашборд «Аналитика по бетону и раствору» (server/concreteAnalytics.js): правила учёта.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CONCRETE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'concrete-analytics-'));
const { initSchema, getWriteDb } = require('./db');
initSchema();
const { getDashboard, getOptions, getObjectOptions, UNLINKED_OBJECT } = require('./concreteAnalytics');

const db = getWriteDb();
const ins = db.prepare(`INSERT INTO concrete_orders
  (object_name, category, material, grade_class, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, execution_note)
  VALUES (@object_name, @category, @material, @grade_class, @plan, @fact, @planned, @shipped, @note)`);
const row = (o) => ins.run({ object_name: 'Лицей', category: 'Жилые дома', material: 'Бетон', grade_class: 'В 25', plan: 10, fact: 10,
  planned: '2026-03-10', shipped: '2026-03-10', note: 'Исполнено', ...o });

row({});                                                   // день в день, 0 ч
row({ shipped: '2026-03-11', fact: 8 });                   // на следующий день, 24 ч
row({ shipped: '2026-03-08' });                            // раньше плана, считается 0 ч
row({ note: 'Отменено', shipped: null, fact: null, plan: 100 });   // отменена: нигде не учитывается
row({ object_name: 'Школа', category: 'жилые дома', material: 'Раствор', grade_class: 'М 100', plan: 2, fact: 2 });
row({ object_name: UNLINKED_OBJECT, plan: 50, fact: 50, planned: '2026-01-31', shipped: '2026-01-31' });
row({ object_name: 'Склад', shipped: null, fact: null, note: null, planned: '2026-12-30' });  // ожидает исполнения

test('отменённые не входят ни в объёмы, ни в заявки', () => {
  const d = getDashboard(db, {}, '2026-12-18');
  assert.equal(d.totals.concrete.volume, 10 + 8 + 10 + 50);
  assert.equal(d.totals.concrete.requests, 5 + 0); // 3 лицея + сводная + склад (без факта) — отменённая не считается
  assert.equal(d.totals.mortar.volume, 2);
});

test('возраст заявки: день в день и раньше плана — 0 ч, на следующий день — 24 ч; отменённые и ожидающие не входят', () => {
  const d = getDashboard(db, {}, '2026-12-18');
  // 3 заявки Лицея + Школа + сводная = 5 исполненных; возраст: 0, 24, 0, 0, 0
  assert.equal(d.age.requests, 5);
  assert.equal(d.age.avgHours, 4.8);
  assert.equal(d.age.sameDayShare, 80);
  assert.deepEqual(d.age.distribution.find((b) => b.bucket === 24), { bucket: 24, requests: 1 });
});

test('«Общий за месяц»: в итогах и динамике есть, в рейтинге нет; с выбранным объектом не показывается', () => {
  const d = getDashboard(db, {}, '2026-12-18');
  assert.ok(!d.rating.some((r) => r.name === UNLINKED_OBJECT));
  assert.equal(d.unlinked.volume, 50);
  assert.ok(d.monthly.some((m) => m.month === '2026-01' && m.volume === 50));
  const one = getDashboard(db, { objects: ['Лицей'] }, '2026-12-18');
  assert.equal(one.unlinked, null);
  assert.equal(one.totals.concrete.volume, 28);
  assert.ok(!getOptions(db).objects.some((o) => o.name === UNLINKED_OBJECT));
});

test('фильтры: материал, период, категория без учёта регистра, метрика план/факт', () => {
  assert.equal(getDashboard(db, { material: 'mortar' }, '2026-12-18').totals.concrete.volume, 0);
  const period = getDashboard(db, { from: '2026-03-01', to: '2026-03-31' }, '2026-12-18');
  assert.equal(period.totals.concrete.volume, 28);
  assert.equal(period.monthly.every((m) => m.month === '2026-03'), true);
  // «Жилые дома» и «жилые дома» — одна категория
  const cat = getDashboard(db, { categories: ['жилые дома'] }, '2026-12-18');
  assert.equal(cat.structure.categories.length, 1);
  const plan = getDashboard(db, { metric: 'plan', objects: ['Лицей'] }, '2026-12-18');
  assert.equal(plan.totals.concrete.volume, 30);
});

test('факт к плану считается только по прошедшим датам; ожидающие показываются отдельно', () => {
  const d = getDashboard(db, {}, '2026-12-18');
  assert.equal(d.ratio.plan, 10 + 10 + 10 + 2 + 50);
  assert.equal(d.open.total, 1);
  assert.deepEqual(d.open.rows.map((r) => r.name), ['Склад']);
});

test('список объектов сужается периодом, материалом и показателем; нулевые и сводные не попадают', () => {
  const names = (f) => getObjectOptions(db, f).map((o) => o.name);
  assert.deepEqual(names({}), ['Лицей', 'Школа']);                       // Склад без факта, «Общий за месяц» и отменённые не в списке
  assert.deepEqual(names({ from: '2026-03-01', to: '2026-03-31' }), ['Лицей', 'Школа']);
  assert.deepEqual(names({ from: '2026-04-01', to: '2026-04-30' }), []);   // за апрель заявок нет
  assert.deepEqual(names({ material: 'mortar' }), ['Школа']);
  assert.deepEqual(names({ metric: 'plan', from: '2026-12-01', to: '2026-12-31' }), ['Склад']); // по плану Склад есть
  assert.deepEqual(names({ objects: ['Школа'] }), ['Лицей', 'Школа']);     // сам выбор объектов список не сужает
});

test('целевой признак «задержка»: 1 — позже плана, 0 — в срок или раньше, null — не определён', () => {
  const { computeDelay } = require('./syncConcrete');
  const r = (o) => ({ execution_note: 'Исполнено', planned_delivery_date: '2026-03-10', shipment_date: '2026-03-10', ...o });
  assert.equal(computeDelay(r({})), 0);
  assert.equal(computeDelay(r({ shipment_date: '2026-03-08' })), 0);
  assert.equal(computeDelay(r({ shipment_date: '2026-03-11' })), 1);
  assert.equal(computeDelay(r({ execution_note: 'Отменено', shipment_date: '2026-03-11' })), null);
  assert.equal(computeDelay(r({ shipment_date: null })), null);
  assert.equal(computeDelay(r({ planned_delivery_date: null })), null);
});
