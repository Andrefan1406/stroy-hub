// Блокировка PlanRadar по отделам (server/planradar.js, раздел «отделы»):
// у ОГЭ, Фасада и ОВ, ВК своя блокировка внутри объекта — их замечания не
// блокируют остальных, а они сами блокируются только замечаниями своего отдела.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planradar-dept-'));
process.env.CONCRETE_DATA_DIR = dir;
process.env.PLANRADAR_API_KEY = 'k';
process.env.PLANRADAR_CUSTOMER_ID = '1';
process.env.PLANRADAR_PROJECTS_FILE = path.join(dir, 'projects.json');
fs.writeFileSync(process.env.PLANRADAR_PROJECTS_FILE, JSON.stringify({
  'Спорт 2': {
    id: 'sp',
    people: [
      { email: 'PTO@x.kz', name: 'Пто Иван', department: 'ПТО' },
      { email: 'nzh@x.kz', department: 'НЖЗ' },
      { email: 'oge@x.kz', department: 'ОГЭ' },
      { email: 'oge2@x.kz', department: 'огэ' }, // регистр не важен
      { email: 'facade@x.kz', department: 'Фасад' },
      { email: 'mixed@x.kz', department: 'НЖЗ' }, // на другом объекте — ОГЭ: особый отдел главнее, он везде ОГЭ
    ],
  },
  'Лицей': {
    id: 'lic',
    people: [
      { email: 'pto@x.kz', department: 'ПТО' },
      { email: 'mixed@x.kz', department: 'ОГЭ' },
    ],
  },
  'Экополис': { id: 'eko', people: [{ email: 'pto@x.kz', department: 'ПТО' }, { email: 'ovvk@x.kz', department: 'ОВ, ВК' }] },
  'КОС': { id: 'kos', emails: ['legacy@x.kz'] }, // старый формат: отдела нет — «общий»
  'Пустой': { id: 'empty', people: [] },
}));

const { initSchema, getWriteDb } = require('./db');
initSchema();
const {
  refreshOverdue, overdueForEmail, listBlockedUsers, loadProjects, buildSiloMap, siloForEmail, siloOfDepartment,
} = require('./planradar');

const OLD = '2020-01-01';
const FUTURE = '2999-01-01';
const ticket = (n, due, assignee) => ({
  id: `t${n}`,
  attributes: { uuid: `u${n}`, 'due-date': due, ...(assignee ? { 'assigned-to-id': assignee } : {}) },
});
// id пользователя PlanRadar → email (на всех объектах одни и те же)
const USERS = [
  { id: 'a1', attributes: { mail: 'PTO@x.kz' } },
  { id: 'a2', attributes: { mail: 'nzh@x.kz' } },
  { id: 'a3', attributes: { mail: 'oge@x.kz' } }, // ОГЭ
  { id: 'a4', attributes: { mail: 'facade@x.kz' } }, // Фасад
  { id: 'a5', attributes: { mail: 'stranger@x.kz' } }, // в справочнике нет
  { id: 'a6', attributes: { mail: 'ovvk@x.kz' } }, // ОВ, ВК (сети) — перенесён из прежней «ОВ, ВК»
];
const TICKETS = {
  sp: [
    ticket(1, OLD, 'a1'), ticket(2, OLD, 'a2'), // общие: ПТО и НЖЗ
    ticket(3, OLD, 'a3'), ticket(4, OLD, 'a3'), // ОГЭ ×2
    ticket(5, OLD, 'a4'), // Фасад
    ticket(6, OLD, 'a5'), // исполнитель не из справочника — общее
    ticket(7, OLD), // без исполнителя — общее
    ticket(8, FUTURE, 'a3'), // срок впереди — не считается
  ],
  lic: [],
  // просрочено только замечание ОГЭ, а на этом объекте нет ни одного сотрудника ОГЭ — не блокирует никого
  eko: [ticket(9, OLD, 'a3')],
  kos: [ticket(10, OLD, 'a1')],
};

function installApi({ usersFail = [] } = {}) {
  const calls = [];
  mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    calls.push(u);
    const project = u.match(/projects\/([^/]+)\/(tickets|users)/);
    if (!project) return { ok: true, json: async () => ({ data: [] }) };
    const [, id, kind] = project;
    if (kind === 'users') {
      if (usersFail.includes(id)) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, json: async () => ({ data: USERS }) };
    }
    return { ok: true, json: async () => ({ data: TICKETS[id] || [] }) };
  });
  return calls;
}

async function runRefresh() {
  mock.timers.enable({ apis: ['setTimeout'] });
  const run = refreshOverdue();
  for (let i = 0; i < 80; i++) { await Promise.resolve(); mock.timers.tick(3000); }
  const res = await run;
  mock.timers.reset();
  return res;
}

const rows = () => Object.fromEntries(
  getWriteDb().prepare('SELECT project_id, silo, overdue_count FROM planradar_overdue_silo').all()
    .map((r) => [`${r.project_id}|${r.silo}`, r.overdue_count])
);

test('справочник: новый и старый формат, дубли, отдел определяется без учёта регистра', () => {
  const projects = Object.fromEntries(loadProjects().map((p) => [p.name, p]));
  assert.deepEqual(projects['Спорт 2'].people.find((p) => p.email === 'pto@x.kz'), { email: 'pto@x.kz', name: 'Пто Иван', department: 'ПТО' });
  assert.ok(projects['Спорт 2'].emails.includes('pto@x.kz'), 'email приводится к нижнему регистру');
  assert.deepEqual(projects['КОС'].people, [{ email: 'legacy@x.kz', name: '', department: '' }]);
  // ФИО и отдел — одни на человека: особый отдел с другого объекта главнее общего
  assert.equal(projects['Спорт 2'].people.find((p) => p.email === 'mixed@x.kz').department, 'ОГЭ');
  assert.equal(projects['Лицей'].people.find((p) => p.email === 'pto@x.kz').name, 'Пто Иван', 'ФИО с другого объекта');
  assert.equal(siloOfDepartment('огэ'), 'ОГЭ');
  assert.equal(siloOfDepartment(' ОВ,ВК (сети) '), 'ОВ, ВК (сети)', 'пробелы вокруг запятой не важны');
  assert.equal(siloOfDepartment('ов, вк (внутр)'), 'ОВ, ВК (внутр.)', 'точка в конце не важна');
  assert.equal(siloOfDepartment('ОВ, ВК'), '', 'прежней общей группы ОВ, ВК больше нет');
  assert.equal(siloOfDepartment('ПТО'), '');
  assert.equal(siloOfDepartment(''), '');
  const silo = buildSiloMap();
  assert.equal(siloForEmail('MIXED@x.kz', silo), 'ОГЭ', 'особый отдел главнее общего: он ОГЭ на всех объектах');
  assert.equal(siloForEmail('pto@x.kz', silo), '');
  assert.equal(siloForEmail('нет@x.kz', silo), '');
});

test('не загрузился список пользователей — объект не обновляется, прежнее значение остаётся', async () => {
  mock.restoreAll();
  getWriteDb().prepare("INSERT INTO planradar_overdue_silo (project_id, silo, overdue_count) VALUES ('sp', '', 99)").run();
  installApi({ usersFail: ['sp'] });
  const res = await runRefresh();
  assert.equal(res.failed, 1, 'без списка пользователей отдел исполнителя не определить');
  assert.equal(rows()['sp|'], 99, 'прежнее значение не стёрто и не подменено неверным');
  getWriteDb().prepare("DELETE FROM planradar_overdue_silo WHERE project_id = 'sp'").run();
});

test('опрос считает просрочки по корзинам: общие и особые отделы раздельно', async () => {
  mock.restoreAll();
  const calls = installApi();
  const res = await runRefresh();
  assert.deepEqual(res, { ok: 4, failed: 0 }, 'пустой объект не опрашивается');
  assert.equal(calls.filter((c) => /projects\/empty\//.test(c)).length, 0);
  const r = rows();
  assert.equal(r['sp|'], 4, 'общие: ПТО, НЖЗ, исполнитель не из справочника и без исполнителя');
  assert.equal(r['sp|ОГЭ'], 2);
  assert.equal(r['sp|Фасад'], 1);
  assert.equal(r['eko|ОГЭ'], 1);
  assert.equal(r['kos|'], 1);
  assert.equal(r['sp|ОВ, ВК (сети)'], undefined, 'нет просрочек — нет строки');
  assert.equal(getWriteDb().prepare("SELECT overdue_count FROM planradar_overdue WHERE project_id = 'sp'").get().overdue_count, 7, 'в прежнем поле — сумма по корзинам');
});

test('общие сотрудники блокируются только общими замечаниями, замечания ОГЭ их не касаются', () => {
  assert.deepEqual(overdueForEmail('pto@x.kz'), [{ project: 'Спорт 2', count: 4 }], 'на Экополисе просрочен только ОГЭ — ПТО это не блокирует');
  assert.deepEqual(overdueForEmail('NZH@x.kz'), [{ project: 'Спорт 2', count: 4 }]);
  assert.deepEqual(overdueForEmail('legacy@x.kz'), [{ project: 'КОС', count: 1 }], 'старый формат — общий');
});

test('особый отдел блокируется только своими замечаниями — и общей блокировкой отдела внутри объекта', () => {
  // ОГЭ: 2 своих замечания, а не 4 общих и не 7 всего
  assert.deepEqual(overdueForEmail('oge@x.kz'), [{ project: 'Спорт 2', count: 2, department: 'ОГЭ' }]);
  // замечание принадлежит исполнителю oge@, но блокируется и его коллега по отделу
  assert.deepEqual(overdueForEmail('oge2@x.kz'), [{ project: 'Спорт 2', count: 2, department: 'ОГЭ' }]);
  assert.deepEqual(overdueForEmail('facade@x.kz'), [{ project: 'Спорт 2', count: 1, department: 'Фасад' }]);
  // человек, у которого на одном объекте НЖЗ, а на другом ОГЭ, — ОГЭ везде
  assert.deepEqual(overdueForEmail('mixed@x.kz'), [{ project: 'Спорт 2', count: 2, department: 'ОГЭ' }]);
});

test('у особого отдела нет просрочек на объекте — не блокируется, даже если у общих они есть', () => {
  assert.deepEqual(overdueForEmail('ovvk@x.kz'), [], 'ОВ, ВК (сети) на Экополисе: своих просрочек нет, чужие не в счёт');
  assert.deepEqual(overdueForEmail('stranger@x.kz'), [], 'не закреплён ни за одним объектом');
});

test('сводка для админки считает по тем же правилам и показывает отдел', () => {
  const byEmail = Object.fromEntries(listBlockedUsers().map((u) => [u.email, u.items]));
  assert.deepEqual(byEmail['pto@x.kz'], [{ project: 'Спорт 2', count: 4 }]);
  assert.deepEqual(byEmail['oge@x.kz'], [{ project: 'Спорт 2', count: 2, department: 'ОГЭ' }]);
  assert.equal(byEmail['ovvk@x.kz'], undefined);
});

test('особых отделов в справочнике нет — список пользователей не запрашивается вовсе', async () => {
  mock.restoreAll();
  // справочник в базе: на время теста оставляем только КОС с «общим» сотрудником
  const db = getWriteDb();
  const saved = {
    projects: db.prepare('SELECT * FROM planradar_projects').all(),
    people: db.prepare('SELECT * FROM planradar_people').all(),
    assignments: db.prepare('SELECT * FROM planradar_assignments').all(),
  };
  db.prepare("UPDATE planradar_projects SET active = 0 WHERE id <> 'kos'").run();
  db.prepare("DELETE FROM planradar_people WHERE email <> 'legacy@x.kz'").run();
  const calls = installApi();
  try {
    const res = await runRefresh();
    assert.deepEqual(res, { ok: 1, failed: 0 });
    assert.equal(calls.filter((c) => /\/users/.test(c)).length, 0, 'лишних запросов к лимитированному API нет');
    assert.deepEqual(overdueForEmail('legacy@x.kz'), [{ project: 'КОС', count: 1 }]);
  } finally {
    db.transaction(() => {
      for (const t of ['planradar_projects', 'planradar_people', 'planradar_assignments']) db.prepare(`DELETE FROM ${t}`).run();
      for (const r of saved.projects) db.prepare('INSERT INTO planradar_projects (id, name, active, updated_at) VALUES (?, ?, ?, ?)').run(r.id, r.name, r.active, r.updated_at);
      for (const r of saved.people) db.prepare('INSERT INTO planradar_people (email, name, department, updated_at) VALUES (?, ?, ?, ?)').run(r.email, r.name, r.department, r.updated_at);
      for (const r of saved.assignments) db.prepare('INSERT INTO planradar_assignments (email, project_id) VALUES (?, ?)').run(r.email, r.project_id);
    })();
  }
});
