// Справочник сотрудников PlanRadar в базе (server/planradarPeople.js): разовое
// заполнение из projects.json, правка из админки, синк списка объектов.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planradar-people-'));
process.env.CONCRETE_DATA_DIR = dir;
process.env.PLANRADAR_PROJECTS_FILE = path.join(dir, 'projects.json');
fs.writeFileSync(process.env.PLANRADAR_PROJECTS_FILE, JSON.stringify({
  'Лицей': { id: 'lic', people: [{ email: 'A@x.kz', name: 'Иванов', department: 'ПТО' }] },
  'КОС': { id: 'kos', people: [{ email: 'a@x.kz', department: 'огэ' }, { email: 'b@x.kz', name: 'Петров', department: 'НЖЗ' }, { email: 'v@x.kz', name: 'Вентиляция', department: 'ОВ, ВК' }] },
}));

const { initSchema, getWriteDb } = require('./db');
initSchema();
const P = require('./planradarPeople');

const person = (email) => P.listDirectory().people.find((p) => p.email === email);

test('заполнение из projects.json: один раз, человек склеивается, особый отдел главнее', () => {
  const dirList = P.listDirectory();
  assert.deepEqual(dirList.projects.map((p) => p.id).sort(), ['kos', 'lic']);
  assert.equal(person('a@x.kz').name, 'Иванов');
  assert.equal(person('a@x.kz').department, 'огэ');
  assert.equal(person('a@x.kz').special, true);
  assert.deepEqual(person('a@x.kz').projectIds.sort(), ['kos', 'lic']);
  assert.ok(dirList.departments.includes('НЖЗ'));
  assert.ok(dirList.departments.includes('ОВ, ВК (сети)') && dirList.departments.includes('ОВ, ВК (внутр.)'));
  assert.equal(person('v@x.kz').department, 'ОВ, ВК (сети)', 'прежняя «ОВ, ВК» переносится в «сети»');
  assert.ok(!dirList.departments.includes('ОВ, ВК'));

  // файл после заполнения больше не читается
  fs.writeFileSync(process.env.PLANRADAR_PROJECTS_FILE, JSON.stringify({ 'Новый': { id: 'new', emails: ['z@x.kz'] } }));
  assert.equal(person('z@x.kz'), undefined);
});

test('новый сотрудник: проверки и что пересчитать', () => {
  assert.throws(() => P.savePerson({ email: 'плохой', name: 'X', department: '', projectIds: [] }), P.ValidationError);
  assert.throws(() => P.savePerson({ email: 'c@x.kz', name: '', department: '', projectIds: [] }), /ФИО/);
  assert.throws(() => P.savePerson({ email: 'c@x.kz', name: 'X', department: '', projectIds: ['nope'] }), /Нет таких объектов/);
  assert.throws(() => P.savePerson({ email: 'b@x.kz', name: 'X', department: '', projectIds: [] }), /уже есть/);

  const r = P.savePerson({ email: ' C@x.kz ', name: ' Сидоров ', department: 'огэ', projectIds: ['lic'] });
  assert.deepEqual(r, { projectIds: ['lic'], all: true }, 'новый особый отдел — пересчитать все объекты');
  assert.equal(person('c@x.kz').department, 'ОГЭ', 'особый отдел записывается канонически');
  assert.equal(person('c@x.kz').name, 'Сидоров');
});

test('правка: объекты заменяются, смена email, общий отдел — только затронутые объекты', () => {
  const r = P.savePerson({ originalEmail: 'b@x.kz', email: 'b2@x.kz', name: 'Петров', department: 'ПТО', projectIds: ['lic'] });
  assert.deepEqual(r.projectIds.sort(), ['kos', 'lic']);
  assert.equal(r.all, false);
  assert.equal(person('b@x.kz'), undefined);
  assert.deepEqual(person('b2@x.kz').projectIds, ['lic']);
  assert.throws(() => P.savePerson({ originalEmail: 'b2@x.kz', email: 'a@x.kz', name: 'X', department: '', projectIds: [] }), /уже есть/);
  assert.throws(() => P.savePerson({ originalEmail: 'нет@x.kz', email: 'нет@x.kz', name: 'X', department: '', projectIds: [] }), /не найден/);
});

test('объекты из PlanRadar: новые добавляются, пропавшие скрываются вместе с привязками и возвращаются', () => {
  assert.deepEqual(P.applyProjectList([]), { added: 0, deactivated: 0 }, 'пустой список — сбой, не применяется');
  assert.deepEqual(P.applyProjectList([{ id: 'lic', name: 'Лицей (новое имя)' }, { id: 'eko', name: 'Экополис' }]), { added: 1, deactivated: 1 });
  const names = P.loadProjects().map((p) => p.name);
  assert.deepEqual(names, ['Лицей (новое имя)', 'Экополис']);
  assert.deepEqual(person('a@x.kz').projectIds, ['lic'], 'привязка к пропавшему КОС скрыта');

  // правка сотрудника не теряет скрытую привязку
  P.savePerson({ originalEmail: 'a@x.kz', email: 'a@x.kz', name: 'Иванов', department: 'ОГЭ', projectIds: ['eko'] });
  P.applyProjectList([{ id: 'lic', name: 'Лицей' }, { id: 'eko', name: 'Экополис' }, { id: 'kos', name: 'КОС' }]);
  assert.deepEqual(person('a@x.kz').projectIds.sort(), ['eko', 'kos']);
});

test('удаление сотрудника', () => {
  const r = P.deletePerson('C@x.kz');
  assert.deepEqual(r, { projectIds: ['lic'], all: true });
  assert.equal(person('c@x.kz'), undefined);
  assert.equal(getWriteDb().prepare("SELECT COUNT(*) AS n FROM planradar_assignments WHERE email = 'c@x.kz'").get().n, 0);
  assert.throws(() => P.deletePerson('c@x.kz'), /не найден/);
});
