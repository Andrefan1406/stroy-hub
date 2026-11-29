// Выгрузка своих просроченных замечаний PlanRadar (server/planradarMyOverdue.js):
// только объекты и замечания, из-за которых человек заблокирован, столбцы и
// содержимое файла, фото в таблице, очередь и кэш, чужая задача недоступна.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planradar-my-overdue-'));
process.env.CONCRETE_DATA_DIR = dir;
process.env.PLANRADAR_API_KEY = 'k';
process.env.PLANRADAR_CUSTOMER_ID = '1';
process.env.PLANRADAR_EXPORT_PAUSE_MS = '0';
process.env.PLANRADAR_SYNC_PAUSE_MS = '0';
process.env.PLANRADAR_EXPORT_RETRY_MS = '0';
process.env.PLANRADAR_PROJECTS_FILE = path.join(dir, 'projects.json');
fs.writeFileSync(process.env.PLANRADAR_PROJECTS_FILE, JSON.stringify({
  'Жилой дом поз.63': { id: 'p63', people: [
    { email: 'a@x.kz', department: 'ПТО' },
    { email: 'b@x.kz', department: 'НЖЗ' },
    { email: 'oge@x.kz', department: 'ОГЭ' }, // особый отдел: своя блокировка и свои замечания в файле
  ] },
  'Лицей': { id: 'lic', emails: ['a@x.kz'] }, // у Лицея просрочек нет — запрашивать его не нужно
  'КОС': { id: 'kos', emails: ['other@x.kz'] },
}));

const { initSchema, getWriteDb } = require('./db');
initSchema();
const db = getWriteDb();
// число просроченных по «корзинам»: '' — общие, иначе особый отдел (как после опроса)
const setOverdue = (id, count, silo = '') => {
  if (count > 0) db.prepare('INSERT OR REPLACE INTO planradar_overdue_silo (project_id, silo, overdue_count) VALUES (?, ?, ?)').run(id, silo, count);
};
setOverdue('p63', 2); // тикеты 1 и 2
setOverdue('p63', 1, 'ОГЭ'); // тикет 4 — исполнитель из ОГЭ
setOverdue('kos', 1);

const { startJob, ruDate, cache } = require('./planradarMyOverdue');
const mod = require('./planradarMyOverdue');

// 1×1 PNG — достаточно для встраивания в Excel.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const ticket = (n, due, extra = {}) => ({
  id: `t${n}`,
  attributes: {
    uuid: `u${n}`,
    'sequential-id': n,
    subject: `Замечание ${n}`,
    'status-id': '1',
    'created-at': '2026-01-05T05:00:00.000Z',
    'due-date': due,
    'author-id': 'u1',
    'assigned-to-id': 'u2',
    ...extra,
  },
});

function mockApi() {
  const calls = [];
  mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    calls.push(u);
    if (/^https:\/\/img\//.test(u)) return { ok: true, status: 200, arrayBuffer: async () => PNG };
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (/projects\/p63\/tickets\?/.test(u)) {
      return json({
        data: [
          ticket(1, '2020-03-01'), // давно просрочено
          ticket(2, '2020-01-15', { 'extension-date': '2020-02-01' }), // срок — по продлению, тоже просрочено, но раньше
          ticket(3, '2099-01-01'), // срок впереди — в файл не попадает
          ticket(4, '2020-05-01', { 'assigned-to-id': 'u3' }), // исполнитель из ОГЭ — только в файле у сотрудников ОГЭ
          { id: 'x', attributes: { uuid: 'ux', subject: 'без срока', 'status-id': '1' } }, // срока нет — не попадает
        ],
      });
    }
    if (/projects\/p63\/users/.test(u)) {
      return json({ data: [
        { id: 'u1', attributes: { firstname: 'Иван', lastname: 'Петров', mail: 'ivan@x.kz' } },
        { id: 'u2', attributes: { firstname: 'Пётр', lastname: 'Сидоров', mail: 'petr@x.kz' } }, // в справочнике нет — «общий»
        { id: 'u3', attributes: { firstname: 'Олег', lastname: 'Огэшников', mail: 'OGE@x.kz' } }, // ОГЭ
      ] });
    }
    if (/tickets\/u1\/attachments/.test(u)) {
      return json({ data: [], included: [
        { type: 'defectradar-issue-images', attributes: { 'image-url-thumb-300px': 'https://img/1.png', 'created-at': '2026-01-05' } },
        { type: 'defectradar-issue-images', attributes: { 'image-url-thumb-300px': 'https://img/2.png', 'created-at': '2026-01-06' } },
      ] });
    }
    return json({ data: [] });
  });
  return calls;
}

const readSheet = async (buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb;
};

test('файл: нужные столбцы, только просроченные замечания только заблокированных объектов', async () => {
  mock.restoreAll();
  cache.clear();
  const calls = mockApi();
  const job = startJob('A@X.kz');
  assert.equal(job.status, 'queued');
  assert.equal(job.progress.total, 1, 'Лицей без просрочек и чужой КОС не запрашиваются');
  await job.promise;

  assert.equal(job.status, 'done');
  assert.equal(job.count, 2);
  assert.ok(!calls.some((c) => /projects\/(lic|kos)\//.test(c)), 'чужие объекты и объекты без просрочек не трогаем');
  assert.ok(calls.some((c) => /tickets\?.*status_id/.test(decodeURIComponent(c)) || /status_id/.test(decodeURIComponent(c))), 'забор — только незакрытых');

  const wb = await readSheet(job.buffer);
  const ws = wb.getWorksheet('Просроченные замечания');
  assert.deepEqual(ws.getRow(1).values.slice(1), ['Объект', 'Ответственный', 'Описание замечания', 'Автор', 'Срок', 'Фото']);
  assert.equal(ws.rowCount, 3);
  // сначала самый давний срок: у №2 по продлению 01.02.2020, у №1 — 01.03.2020
  assert.deepEqual(ws.getRow(2).values.slice(1, 6), ['Жилой дом поз.63', 'Пётр Сидоров', 'Замечание 2', 'Иван Петров', '01.02.2020']);
  assert.equal(ws.getRow(3).getCell(3).value, 'Замечание 1');
  assert.equal(ws.getRow(3).getCell(5).value, '01.03.2020');
  assert.match(job.filename, /^Просроченные_замечания_PlanRadar_\d{4}-\d{2}-\d{2}\.xlsx$/);
});

test('сотрудник особого отдела получает в файле только замечания своего отдела, общий — только общие', async () => {
  mock.restoreAll();
  cache.clear();
  mockApi();
  const oge = startJob('oge@x.kz');
  assert.equal(oge.silo, 'ОГЭ');
  await oge.promise;
  assert.equal(oge.status, 'done');
  assert.equal(oge.count, 1, 'из четырёх просроченных — одно замечание ОГЭ');
  const ws = (await readSheet(oge.buffer)).getWorksheet('Просроченные замечания');
  assert.equal(ws.rowCount, 2);
  assert.equal(ws.getRow(2).getCell(3).value, 'Замечание 4');
  assert.equal(ws.getRow(2).getCell(2).value, 'Олег Огэшников', 'ответственный — имя из PlanRadar');

  const general = startJob('a@x.kz');
  assert.equal(general.silo, '');
  await general.promise;
  const rowsGeneral = (await readSheet(general.buffer)).getWorksheet('Просроченные замечания');
  const subjects = [2, 3].map((n) => rowsGeneral.getRow(n).getCell(3).value);
  assert.deepEqual(subjects, ['Замечание 2', 'Замечание 1']);
  assert.equal(rowsGeneral.rowCount, 3, 'замечание ОГЭ общему сотруднику в файл не попадает');
});

test('фото встраиваются в таблицу к своему замечанию', async () => {
  mock.restoreAll();
  cache.clear();
  mockApi();
  const job = startJob('a@x.kz');
  await job.promise;
  const wb = await readSheet(job.buffer);
  const ws = wb.getWorksheet('Просроченные замечания');
  const images = ws.getImages();
  assert.equal(images.length, 2, 'у замечания №1 две картинки, у остальных нет');
  // №1 — вторая строка после сортировки по сроку → третья строка листа (индекс 2)
  for (const img of images) assert.equal(img.range.tl.nativeRow, 2);
  assert.ok(images.every((img) => img.range.tl.nativeCol === 5), 'картинки — в столбце «Фото»');
});

test('человек без просроченных объектов получает пустой результат и ни одного запроса к PlanRadar', async () => {
  mock.restoreAll();
  cache.clear();
  const calls = mockApi();
  const none = startJob('stranger@x.kz'); // не закреплён ни за одним объектом
  assert.equal(none.status, 'done');
  assert.equal(none.count, 0);
  assert.equal(none.buffer, undefined);
  const noOverdue = startJob('other@x.kz'); // только КОС — у него просрочка есть, но email чужой для p63
  await noOverdue.promise;
  assert.ok(!calls.some((c) => /projects\/p63\//.test(c)), 'чужой объект не запрашивается');
});

test('повторный клик возвращает ту же задачу; кэш объекта общий для коллег', async () => {
  mock.restoreAll();
  cache.clear();
  const calls = mockApi();
  const first = startJob('a@x.kz');
  const again = startJob('a@x.kz');
  assert.equal(again.id, first.id, 'пока выгрузка идёт, новая не создаётся');
  await first.promise;
  const ticketCalls = () => calls.filter((c) => /projects\/p63\/tickets\?/.test(c)).length;
  assert.equal(ticketCalls(), 1);

  const colleague = startJob('b@x.kz'); // тот же объект — берётся из кэша
  await colleague.promise;
  assert.equal(colleague.status, 'done');
  assert.equal(colleague.count, 2);
  assert.equal(ticketCalls(), 1, 'второй человек не заставил заново читать PlanRadar');
});

test('сбой фото не роняет выгрузку и не кэшируется', async () => {
  mock.restoreAll();
  cache.clear();
  mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (/projects\/p63\/tickets\?/.test(u)) return json({ data: [ticket(1, '2020-03-01')] });
    if (/attachments/.test(u)) return { ok: false, status: 500, json: async () => ({}) };
    return json({ data: [] });
  });
  const job = startJob('a@x.kz');
  await job.promise;
  assert.equal(job.status, 'done');
  assert.equal(job.count, 1, 'замечание в таблице есть и без фото');
  assert.equal(cache.size, 0, 'неполный результат не запоминаем');
});

test('все объекты не ответили — ошибка, а не пустой файл', async () => {
  mock.restoreAll();
  cache.clear();
  mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 503, json: async () => ({}) }));
  const job = startJob('a@x.kz');
  await job.promise;
  assert.equal(job.status, 'error');
  assert.match(job.error, /не ответил/);
});

test('дата — в русском формате; чужая задача недоступна', () => {
  assert.equal(ruDate('2026-11-20'), '20.11.2026');
  assert.equal(ruDate(null), '');
  mock.restoreAll();
  assert.equal(mod.ownJob('нет-такой', 'a@x.kz'), null);
});
