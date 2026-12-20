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

test('заявки по часам подачи: 24 значения от 0 до 23, отменённые и без времени не считаются', () => {
  const { computeSubmittedHour } = require('./syncConcrete');
  assert.equal(computeSubmittedHour('2026-12-01 08:19:12'), 8);
  assert.equal(computeSubmittedHour('2026-12-01 00:05:00'), 0);
  assert.equal(computeSubmittedHour(null), null);
  const insHour = db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, execution_note, submitted_hour)
    VALUES ('Часы', 'Бетон', 1, 1, '2026-05-10', '2026-05-10', ?, ?)`);
  insHour.run('Исполнено', 9);
  insHour.run('Исполнено', 9);
  insHour.run('Исполнено', 23);
  insHour.run('Отменено', 9);       // отменённая — не считается
  insHour.run('Исполнено', null);   // нет времени подачи — не считается
  const d = getDashboard(db, { objects: ['Часы'] }, '2026-12-18');
  assert.equal(d.submitHours.length, 24);
  assert.deepEqual(d.submitHours.map((h) => h.hour), Array.from({ length: 24 }, (_, i) => i));
  assert.equal(d.submitHours[9].requests, 2);
  assert.equal(d.submitHours[23].requests, 1);
  assert.equal(d.submitHours.reduce((s, h) => s + h.requests, 0), 3);
});

test('заявки по дням недели подачи: пн = 1 … вс = 7', () => {
  const { computeSubmittedWeekday } = require('./syncConcrete');
  assert.equal(computeSubmittedWeekday('2026-12-21 10:00:00'), 1);   // понедельник
  assert.equal(computeSubmittedWeekday('2026-12-20 10:00:00'), 7);   // воскресенье
  assert.equal(computeSubmittedWeekday('2026-12-19 23:59:59'), 6);   // суббота
  assert.equal(computeSubmittedWeekday(null), null);
  const ins2 = db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, execution_note, submitted_weekday)
    VALUES ('Дни', 'Бетон', 1, 1, '2026-05-10', '2026-05-10', ?, ?)`);
  ins2.run('Исполнено', 1);
  ins2.run('Исполнено', 1);
  ins2.run('Исполнено', 7);
  ins2.run('Отменено', 1);
  ins2.run('Исполнено', null);
  const d = getDashboard(db, { objects: ['Дни'] }, '2026-12-18');
  assert.deepEqual(d.submitWeekdays.map((x) => x.day), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(d.submitWeekdays[0].requests, 2);
  assert.equal(d.submitWeekdays[6].requests, 1);
  assert.equal(d.submitWeekdays.reduce((s, x) => s + x.requests, 0), 3);
});

test('рекорд за день: по материалам, сверочные записи и отменённые не входят', () => {
  const insB = db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, execution_note)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  insB.run('Рекорд', 'Бетон', 30, 30, '2026-08-03', '2026-08-03', 'Исполнено');
  insB.run('Рекорд', 'Бетон', 25, 25, '2026-08-03', '2026-08-03', 'Исполнено');   // тот же день: 55
  insB.run('Рекорд', 'Бетон', 40, 40, '2026-08-04', '2026-08-04', 'Исполнено');
  insB.run('Рекорд', 'Бетон', 500, 500, '2026-08-05', '2026-08-05', 'Отменено');  // отменена
  insB.run('Разница за месяц м/у эл.заявкой и отчётом бру', 'Бетон', 3000, 3000, '2026-08-06', '2026-08-06', 'Исполнено');  // сверка
  insB.run('Рекорд', 'Раствор', 7, 7, '2026-08-04', '2026-08-04', 'Исполнено');
  const d = getDashboard(db, { objects: ['Рекорд'] }, '2026-12-18');
  assert.deepEqual(d.bestDay.concrete, { date: '2026-08-03', volume: 55, requests: 2 });
  assert.deepEqual(d.bestDay.mortar, { date: '2026-08-04', volume: 7, requests: 1 });
  const all = getDashboard(db, {}, '2026-12-18');
  assert.ok(all.bestDay.concrete.volume < 3000);              // «Разница…» не стала рекордом
  const onlyMortar = getDashboard(db, { objects: ['Рекорд'], material: 'mortar' }, '2026-12-18');
  assert.equal(onlyMortar.bestDay.concrete, null);
});

test('объём по дням недели отгрузки: пн = 1 … вс = 7, сверочные и отменённые не входят', () => {
  const insS = db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, execution_note)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  insS.run('Недели', 'Бетон', 10, 12, '2026-09-07', '2026-09-07', 'Исполнено');   // понедельник
  insS.run('Недели', 'Бетон', 5, 6, '2026-09-14', '2026-09-14', 'Исполнено');     // понедельник
  insS.run('Недели', 'Раствор', 3, 3, '2026-09-13', '2026-09-13', 'Исполнено');   // воскресенье
  insS.run('Недели', 'Бетон', 900, 900, '2026-09-08', '2026-09-08', 'Отменено');  // отменена
  insS.run('Разница за месяц', 'Бетон', 800, 800, '2026-09-09', '2026-09-09', 'Исполнено');  // сверка
  const d = getDashboard(db, { objects: ['Недели'] }, '2026-12-18');
  assert.deepEqual(d.shipWeekdays.map((x) => x.day), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(d.shipWeekdays[0], { day: 1, volume: 18, requests: 2 });
  assert.deepEqual(d.shipWeekdays[6], { day: 7, volume: 3, requests: 1 });
  assert.equal(d.shipWeekdays.reduce((s, x) => s + x.volume, 0), 21);
  const plan = getDashboard(db, { objects: ['Недели'], metric: 'plan' }, '2026-12-18');
  assert.equal(plan.shipWeekdays[0].volume, 15);
});

test('дни недели: подача, плановая дата и отгрузка считаются отдельно', () => {
  const insW = db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, submitted_weekday, execution_note)
    VALUES (?, ?, 1, 1, ?, ?, ?, ?)`);
  insW.run('Сравнение', 'Бетон', '2026-10-05', '2026-10-06', 5, 'Исполнено');   // план пн, отгрузка вт, подана в пятницу
  insW.run('Сравнение', 'Бетон', '2026-10-05', null, 5, 'Отменено');            // отменена: нигде не считается
  const d = getDashboard(db, { objects: ['Сравнение'] }, '2026-12-18');
  assert.deepEqual(d.weekdayCompare[0], { day: 1, submitted: 0, planned: 1, shipped: 0 });
  assert.deepEqual(d.weekdayCompare[1], { day: 2, submitted: 0, planned: 0, shipped: 1 });
  assert.deepEqual(d.weekdayCompare[4], { day: 5, submitted: 1, planned: 0, shipped: 0 });
});

test('ожидающие заявки: список по одной, давние плановые даты первыми, просрочка в днях', () => {
  const insO = db.prepare(`INSERT INTO concrete_orders (sheet_row, object_name, material, grade_class, volume_planned_m3, planned_delivery_date, submitted_at, responsible_name, execution_note)
    VALUES (?, 'Ожидание', ?, 'В 25', ?, ?, '2026-12-10 09:00:00', 'Иванов И.', ?)`);
  insO.run(901, 'Бетон', 7, '2026-12-18', null);       // просрочена на 3 дня
  insO.run(902, 'Бетон', 4, '2026-12-25', null);       // в срок
  insO.run(903, 'Раствор', 2, '2026-12-21', '');       // в срок (завтра)
  insO.run(904, 'Бетон', 9, '2026-12-01', 'Исполнено'); // исполнена — не входит
  insO.run(905, 'Бетон', 9, '2026-12-02', 'Отменено');  // отменена — не входит
  const d = getDashboard(db, { objects: ['Ожидание'] }, '2026-12-21');
  assert.equal(d.open.total, 3);
  assert.deepEqual(d.open.items.map((r) => r.sheetRow), [901, 903, 902]);
  assert.deepEqual(d.open.items.map((r) => r.overdueDays), [3, 0, 0]);
  assert.equal(d.open.items[0].responsible, 'Иванов И.');
  assert.equal(d.open.items[0].submitted, '2026-12-10');
});

test('загрузка по дням: дни подряд с нулями, порог — 90-й перцентиль дней с отгрузкой, будущее и сводные не входят', () => {
  const insL = db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, execution_note)
    VALUES (?, 'Бетон', ?, ?, ?, ?, 'Исполнено')`);
  // 10 дней с объёмом 10…100 м³, через день пропуск (11-е число — без отгрузки)
  for (let i = 1; i <= 10; i += 1) { const d = `2027-03-${String(i).padStart(2, '0')}`; insL.run('Нагрузка', i * 10, i * 10, d, d); }
  insL.run('Нагрузка', 500, 500, '2027-03-12', '2027-03-12');
  insL.run(UNLINKED_OBJECT, 9000, 9000, '2027-03-05', '2027-03-05');   // сводная запись — не считается
  insL.run('Нагрузка', 700, 700, '2027-04-30', '2027-04-30');          // будущее относительно «сегодня» — не считается
  const d = getDashboard(db, { objects: ['Нагрузка'] }, '2027-03-31');
  assert.equal(d.load.days.length, 12);                                // 01.03 … 12.03
  assert.deepEqual(d.load.days[10], { date: '2027-03-11', volume: 0, requests: 0 });
  assert.equal(d.load.activeDays, 11);
  assert.equal(d.load.threshold, 100);                                 // 11 значений, индекс floor(11*0.9)=9 → 100
  assert.equal(d.load.overDays, 1);                                    // только 500 выше порога
  assert.deepEqual(d.load.record, { date: '2027-03-12', volume: 500 });
  const few = getDashboard(db, { objects: ['Рекорд'] }, '2026-12-18');
  assert.equal(few.load.threshold, null);                              // меньше 10 дней — порога нет
});

test('ближайшие дни: заявлено по плановой дате, типичный день по 8 прошлым одноимённым, перегруз выше порога', () => {
  const insN = db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, volume_actual_m3, planned_delivery_date, shipment_date, execution_note, submitted_at)
    VALUES (?, 'Бетон', ?, ?, ?, ?, ?, '2028-05-02 10:00:00')`);
  // история: 60 дней подряд по 100 м³ (до 2028-05-02), «сегодня» — 2028-05-03; порог и типичный день = 100
  for (let i = 0; i < 60; i += 1) { const d = new Date(Date.UTC(2028, 4, 2) - i * 86400000).toISOString().slice(0, 10); insN.run('Ближайшие', 0, 100, d, d, 'Исполнено'); }
  insN.run('Ближайшие', 900, null, '2028-05-03', null, null);          // сегодня: две заявки, 2 объекта
  insN.run('Ближайшие 2', 300, null, '2028-05-03', null, '');
  insN.run('Ближайшие', 50, null, '2028-05-04', null, null);           // завтра
  insN.run('Ближайшие', 999, null, '2028-05-05', null, 'Отменено');    // отменена — не считается
  insN.run('Ближайшие', 70, null, '2028-05-20', null, null);           // дальше 8 дней — не входит
  const d = getDashboard(db, { objects: ['Ближайшие', 'Ближайшие 2'] }, '2028-05-03');
  assert.equal(d.near.days.length, 8);
  assert.equal(d.near.days[0].date, '2028-05-03');
  assert.equal(d.near.days[7].date, '2028-05-10');
  assert.deepEqual([d.near.days[0].requests, d.near.days[0].objects, d.near.days[0].planned], [2, 2, 1200]);
  assert.equal(d.near.days[1].planned, 50);
  assert.equal(d.near.days[2].requests, 0);
  assert.equal(d.near.threshold, 100);
  assert.equal(d.near.days[0].typical, 100);                            // медиана 8 прошлых одноимённых дней
  assert.equal(d.near.days[0].percent, 1200);
  assert.equal(d.near.days[0].over, true);                              // 1200 > 100
  assert.equal(d.near.days[1].over, false);                             // 50 < 100
  assert.equal(d.near.days[1].percent, 50);
  assert.equal(d.near.days[2].percent, null);                           // заявок нет — процента нет
});
