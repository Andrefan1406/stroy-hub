// «Мои заявки» (server/myRequests.js): запись копии заявки и деление на текущие/историю.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CONCRETE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'my-requests-'));
const { initSchema, getWriteDb } = require('./db');
initSchema();
const { buildLists, saveRows, almatyDate } = require('./myRequests');

const db = getWriteDb();
const row = (over = {}) => ({ objectName: 'Лицей', workDate: '2026-12-20', summary: 'x', details: {}, ...over });
const ids = (list) => list.map((i) => i.summary);

test('обычная заявка: в текущих до конца дня работ, в истории со следующего дня', () => {
  saveRows(db, 'a@x.kz', { submissionId: 'equipment:1', formType: 'equipment', rows: [row({ summary: 'работы 20-го', workDate: '2026-12-20' })] });
  assert.deepEqual(ids(buildLists(db, 'a@x.kz', '2026-12-19').current), ['работы 20-го']);
  assert.deepEqual(ids(buildLists(db, 'a@x.kz', '2026-12-20').current), ['работы 20-го']);
  const next = buildLists(db, 'a@x.kz', '2026-12-21');
  assert.deepEqual(ids(next.history), ['работы 20-го']);
  assert.equal(next.current.length, 0);
});

test('без даты работ берётся дата подачи (по Алматы)', () => {
  // 2026-12-10 20:00 UTC = 2026-12-11 01:00 в Алматы
  db.prepare(`INSERT INTO user_requests (user_email, form_type, submission_id, row_index, summary, created_at)
              VALUES ('b@x.kz', 'lab', 'lab:1', 0, 'без даты', '2026-12-10 20:00:00')`).run();
  assert.equal(buildLists(db, 'b@x.kz', '2026-12-11').current.length, 1);
  assert.equal(buildLists(db, 'b@x.kz', '2026-12-12').history.length, 1);
});

test('повторная отправка того же submissionId не дублирует; чужие заявки не видны', () => {
  const payload = { submissionId: 'geo:1', formType: 'geo', rows: [row({ summary: 'гео' })] };
  assert.equal(saveRows(db, 'c@x.kz', payload), 1);
  assert.equal(saveRows(db, 'c@x.kz', payload), 0);
  assert.equal(buildLists(db, 'c@x.kz', '2026-12-19').current.length, 1);
  assert.equal(buildLists(db, 'd@x.kz', '2026-12-19').current.length, 0);
});

test('бетон остаётся в текущих, пока не исполнен, даже после даты поставки', () => {
  const concrete = (n) => ({ objectName: 'Лицей', workDate: '2026-12-01', summary: `бетон ${n}`, details: { material: 'Бетон B25', quantity: '10' } });
  saveRows(db, 'e@x.kz', { submissionId: 'concrete:1', formType: 'concrete', rows: [concrete(1)] });
  saveRows(db, 'e@x.kz', { submissionId: 'concrete:2', formType: 'concrete', rows: [concrete(2)] });
  db.prepare(`UPDATE user_requests SET created_at = '2026-11-30 05:00:00' WHERE submission_id = 'concrete:1'`).run();
  db.prepare(`UPDATE user_requests SET created_at = '2026-11-30 06:00:00' WHERE submission_id = 'concrete:2'`).run();

  let lists = buildLists(db, 'e@x.kz', '2026-12-18');
  assert.equal(lists.current.length, 2);
  assert.equal(lists.history.length, 0);

  // В Таблице исполнена одна из двух одинаковых заявок — в историю уходит первая по порядку подачи.
  db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, planned_delivery_date, volume_actual_m3)
              VALUES ('Лицей', 'Бетон B25', 10, '2026-12-01', 10)`).run();
  lists = buildLists(db, 'e@x.kz', '2026-12-18');
  assert.deepEqual(ids(lists.history), ['бетон 1']);
  assert.deepEqual(ids(lists.current), ['бетон 2']);
  assert.equal(lists.history[0].status, 'executed');
});

test('бетон: «Отменено» уходит в историю со статусом cancelled, а не executed', () => {
  const concrete = (n) => ({ objectName: 'Цех', workDate: '2026-12-02', summary: `бетон ${n}`, details: { material: 'Бетон B15', quantity: '5' } });
  saveRows(db, 'f@x.kz', { submissionId: 'concrete:c1', formType: 'concrete', rows: [concrete(1)] });
  saveRows(db, 'f@x.kz', { submissionId: 'concrete:c2', formType: 'concrete', rows: [concrete(2)] });
  db.prepare(`UPDATE user_requests SET created_at = '2026-12-01 05:00:00' WHERE submission_id = 'concrete:c1'`).run();
  db.prepare(`UPDATE user_requests SET created_at = '2026-12-01 06:00:00' WHERE submission_id = 'concrete:c2'`).run();
  db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, planned_delivery_date, execution_note)
              VALUES ('Цех', 'Бетон B15', 5, '2026-12-02', 'Отменено')`).run();
  let lists = buildLists(db, 'f@x.kz', '2026-12-18');
  assert.deepEqual(lists.history.map((i) => [i.summary, i.status]), [['бетон 1', 'cancelled']]);
  assert.deepEqual(ids(lists.current), ['бетон 2']);

  db.prepare(`INSERT INTO concrete_orders (object_name, material, volume_planned_m3, planned_delivery_date, execution_note, volume_actual_m3)
              VALUES ('Цех', 'Бетон B15', 5, '2026-12-02', 'Исполнено', 5)`).run();
  lists = buildLists(db, 'f@x.kz', '2026-12-18');
  assert.equal(lists.current.length, 0);
  assert.deepEqual(lists.history.map((i) => i.status).sort(), ['cancelled', 'executed']);
});

test('almatyDate: полночь по UTC+5', () => {
  assert.equal(almatyDate(new Date('2026-12-17T19:30:00Z')), '2026-12-18');
});
