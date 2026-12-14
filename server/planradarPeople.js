// Справочник PlanRadar: какие сотрудники закреплены за какими объектами. По нему
// server/planradar.js решает, кого блокировать, а выгрузки берут список объектов.
//
// Хранится в SQLite (planradar_projects / planradar_people / planradar_assignments,
// см. server/db.js) и правится главным админом в /admin/planradar-people — без
// деплоя. Таблицы один раз заполнились из scripts/planradar/projects.json
// (флаг в app_settings); файл из репозитория удалён — заполнение из JSON
// (PLANRADAR_PROJECTS_FILE) осталось для тестов и новой пустой базы. Список объектов
// (название и id) сервер сам берёт из PlanRadar (applyProjectList); привязки
// хранятся по id объекта, поэтому переименование в PlanRadar их не ломает.
const fs = require('fs');
const path = require('path');
const { getWriteDb } = require('./db');

const PROJECTS_FILE = process.env.PLANRADAR_PROJECTS_FILE || path.join(__dirname, '..', 'scripts', 'planradar', 'projects.json');
const SEEDED_KEY = 'planradar_people_seeded';

const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- отделы ----------
// У «особых» отделов своя блокировка внутри объекта (см. server/planradar.js,
// раздел «отделы»); остальные отделы на блокировку не влияют.
const SPECIAL_DEPARTMENTS = ['ОГЭ', 'Фасад', 'ОВ, ВК (сети)', 'ОВ, ВК (внутр.)'];
const deptKey = (s) => String(s || '').toLowerCase().replace(/[\s,.]+/g, '');
const SPECIAL_BY_KEY = new Map(SPECIAL_DEPARTMENTS.map((d) => [deptKey(d), d]));
const siloOfDepartment = (dept) => SPECIAL_BY_KEY.get(deptKey(dept)) || '';

// ---------- первичное заполнение из projects.json ----------
// Формат файла: { "<объект>": { id, people: [{ email, name, department }] } },
// у старых записей вместо people — emails: [...]. Один человек на разных объектах
// склеивается в одного: пустое поле заполняется, особый отдел главнее общего.
function readSeedFile() {
  try {
    return JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
}

// Группа «ОВ, ВК» разделена на «сети» и «внутр.». Кто числился в прежней —
// один раз переносится в «сети» (кому нужно «внутр.», меняют в админке).
const SPLIT_KEY = 'planradar_ovvk_split';
function splitOvVk() {
  const db = getWriteDb();
  if (db.prepare('SELECT 1 FROM app_settings WHERE key = ?').get(SPLIT_KEY)) return;
  const old = db.prepare('SELECT email, department FROM planradar_people').all()
    .filter((p) => deptKey(p.department) === deptKey('ОВ, ВК'));
  const move = db.prepare("UPDATE planradar_people SET department = ?, updated_at = datetime('now') WHERE email = ?");
  db.transaction(() => {
    for (const p of old) move.run('ОВ, ВК (сети)', p.email);
    db.prepare("INSERT INTO app_settings (key, value, updated_by) VALUES (?, '1', 'migration')").run(SPLIT_KEY);
  })();
  if (old.length) console.log(`[planradar] «ОВ, ВК» → «ОВ, ВК (сети)»: сотрудников ${old.length}`);
}

function ensureSeeded() {
  seedFromFile();
  splitOvVk();
}

function seedFromFile() {
  const db = getWriteDb();
  const done = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SEEDED_KEY);
  if (done) return;
  let raw;
  try {
    raw = readSeedFile();
  } catch (err) {
    // флаг не ставим — попробуем при следующем обращении, а не начнём с пустого справочника
    console.error('[planradar] не удалось прочитать projects.json для заполнения справочника:', err.message);
    return;
  }
  const people = new Map();
  const assignments = [];
  const addPerson = (projectId, email, name, department) => {
    const e = normalizeEmail(email);
    if (!e) return;
    const rec = { name: String(name || '').trim(), department: String(department || '').trim() };
    const prev = people.get(e);
    if (!prev) people.set(e, rec);
    else {
      if (!prev.name) prev.name = rec.name;
      if (!prev.department || (!siloOfDepartment(prev.department) && siloOfDepartment(rec.department))) prev.department = rec.department;
    }
    assignments.push([e, projectId]);
  };
  const insertProject = db.prepare('INSERT OR IGNORE INTO planradar_projects (id, name) VALUES (?, ?)');
  const insertPerson = db.prepare('INSERT OR IGNORE INTO planradar_people (email, name, department) VALUES (?, ?, ?)');
  const insertAssignment = db.prepare('INSERT OR IGNORE INTO planradar_assignments (email, project_id) VALUES (?, ?)');
  db.transaction(() => {
    for (const [name, v] of Object.entries(raw)) {
      if (!v || v.id == null) continue;
      const id = String(v.id);
      insertProject.run(id, name);
      for (const p of Array.isArray(v.people) ? v.people : []) addPerson(id, p && p.email, p && p.name, p && p.department);
      for (const e of Array.isArray(v.emails) ? v.emails : []) addPerson(id, e);
    }
    for (const [email, p] of people) insertPerson.run(email, p.name, p.department);
    for (const [email, projectId] of assignments) insertAssignment.run(email, projectId);
    db.prepare("INSERT INTO app_settings (key, value, updated_by) VALUES (?, '1', 'projects.json')").run(SEEDED_KEY);
  })();
  console.log(`[planradar] справочник заполнен из projects.json: объектов ${Object.keys(raw).length}, сотрудников ${people.size}`);
}

// ---------- чтение ----------
const byName = (a, b) => a.name.localeCompare(b.name, 'ru');

// Действующие объекты с закреплёнными сотрудниками:
// [{ id, name, people: [{ email, name, department }], emails }].
function loadProjects() {
  ensureSeeded();
  const db = getWriteDb();
  const projects = db.prepare('SELECT id, name FROM planradar_projects WHERE active = 1').all()
    .map((p) => ({ id: p.id, name: p.name, people: [], emails: [] }));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const rows = db.prepare(
    `SELECT a.project_id, p.email, p.name, p.department
       FROM planradar_assignments a JOIN planradar_people p ON p.email = a.email
      ORDER BY p.name, p.email`
  ).all();
  for (const r of rows) {
    const project = byId.get(r.project_id);
    if (!project) continue; // объект пропал из PlanRadar — привязка скрыта
    project.people.push({ email: r.email, name: r.name, department: r.department });
    project.emails.push(r.email);
  }
  return projects.sort(byName);
}

// Для админки: сотрудники с id их действующих объектов, объекты, отделы.
function listDirectory() {
  ensureSeeded();
  const db = getWriteDb();
  const projects = db.prepare('SELECT id, name FROM planradar_projects WHERE active = 1').all().sort(byName);
  const active = new Set(projects.map((p) => p.id));
  const assigned = new Map();
  for (const r of db.prepare('SELECT email, project_id FROM planradar_assignments').all()) {
    if (!active.has(r.project_id)) continue;
    if (!assigned.has(r.email)) assigned.set(r.email, []);
    assigned.get(r.email).push(r.project_id);
  }
  const people = db.prepare('SELECT email, name, department, updated_at FROM planradar_people').all()
    .map((p) => ({
      email: p.email,
      name: p.name,
      department: p.department,
      special: !!siloOfDepartment(p.department),
      updatedAt: p.updated_at,
      projectIds: assigned.get(p.email) || [],
    }))
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, 'ru'));
  const departments = [...new Set([...SPECIAL_DEPARTMENTS, ...people.map((p) => p.department).filter(Boolean)])]
    .sort((a, b) => a.localeCompare(b, 'ru'));
  return { people, projects, departments, specialDepartments: SPECIAL_DEPARTMENTS };
}

// ---------- запись ----------
class ValidationError extends Error {}

// Создаёт или меняет сотрудника (originalEmail — прежний адрес, если его
// исправили; для нового — пусто). Набор объектов заменяется целиком.
// Возвращает, что пересчитать: { projectIds, all } — all, если сменилась
// «корзина» отдела (тогда меняется разбор замечаний на всех объектах).
function savePerson({ originalEmail, email, name, department, projectIds }) {
  ensureSeeded();
  const db = getWriteDb();
  const e = normalizeEmail(email);
  if (!EMAIL_RE.test(e)) throw new ValidationError('Укажите корректный email');
  const fio = String(name || '').trim();
  if (!fio) throw new ValidationError('Укажите ФИО');
  // особый отдел записываем в каноническом виде, чтобы «огэ» и «ОГЭ» не расходились
  const dept = siloOfDepartment(department) || String(department || '').trim();
  if (!Array.isArray(projectIds)) throw new ValidationError('Нужен список объектов');
  const ids = [...new Set(projectIds.map(String))];
  const active = new Set(db.prepare('SELECT id FROM planradar_projects WHERE active = 1').all().map((r) => r.id));
  const unknown = ids.filter((id) => !active.has(id));
  if (unknown.length) throw new ValidationError(`Нет таких объектов: ${unknown.join(', ')}`);

  const isNew = !normalizeEmail(originalEmail);
  const orig = isNew ? e : normalizeEmail(originalEmail);
  const findPerson = db.prepare('SELECT email, department FROM planradar_people WHERE email = ?');
  const prev = isNew ? null : findPerson.get(orig);
  if (!isNew && !prev) throw new ValidationError(`Сотрудник ${orig} не найден — обновите страницу`);
  if ((isNew || orig !== e) && findPerson.get(e)) {
    throw new ValidationError(`Сотрудник ${e} уже есть в справочнике — отредактируйте его`);
  }

  const before = db.prepare('SELECT project_id FROM planradar_assignments WHERE email = ?').all(orig).map((r) => r.project_id);
  db.transaction(() => {
    if (prev) {
      db.prepare("UPDATE planradar_people SET email = ?, name = ?, department = ?, updated_at = datetime('now') WHERE email = ?")
        .run(e, fio, dept, orig);
      // скрытые привязки (к пропавшим из PlanRadar объектам) сохраняем
      db.prepare('DELETE FROM planradar_assignments WHERE email = ?').run(orig);
      const hidden = before.filter((id) => !active.has(id));
      for (const id of hidden) db.prepare('INSERT OR IGNORE INTO planradar_assignments (email, project_id) VALUES (?, ?)').run(e, id);
    } else {
      db.prepare('INSERT INTO planradar_people (email, name, department) VALUES (?, ?, ?)').run(e, fio, dept);
    }
    const insert = db.prepare('INSERT OR IGNORE INTO planradar_assignments (email, project_id) VALUES (?, ?)');
    for (const id of ids) insert.run(e, id);
  })();

  const siloChanged = siloOfDepartment(prev ? prev.department : '') !== siloOfDepartment(dept);
  const changed = [...new Set([...before, ...ids])].filter((id) => active.has(id));
  return { projectIds: changed, all: siloChanged };
}

function deletePerson(email) {
  ensureSeeded();
  const db = getWriteDb();
  const e = normalizeEmail(email);
  const prev = db.prepare('SELECT department FROM planradar_people WHERE email = ?').get(e);
  if (!prev) throw new ValidationError(`Сотрудник ${e} не найден`);
  const before = db.prepare('SELECT project_id FROM planradar_assignments WHERE email = ?').all(e).map((r) => r.project_id);
  db.transaction(() => {
    db.prepare('DELETE FROM planradar_assignments WHERE email = ?').run(e);
    db.prepare('DELETE FROM planradar_people WHERE email = ?').run(e);
  })();
  return { projectIds: before, all: !!siloOfDepartment(prev.department) };
}

// Список объектов из PlanRadar ([{ id, name }]): новые добавляются, названия
// обновляются, отсутствующие становятся неактивными (не удаляются). Пустой
// список не применяется — скорее это сбой API, чем «все объекты удалены».
function applyProjectList(list) {
  ensureSeeded();
  const clean = (list || []).filter((p) => p && p.id != null).map((p) => ({ id: String(p.id), name: String(p.name || p.id).trim() }));
  if (!clean.length) return { added: 0, deactivated: 0 };
  const db = getWriteDb();
  const known = new Map(db.prepare('SELECT id, active FROM planradar_projects').all().map((r) => [r.id, r.active]));
  const ids = new Set(clean.map((p) => p.id));
  let added = 0;
  let deactivated = 0;
  db.transaction(() => {
    const upsert = db.prepare(
      `INSERT INTO planradar_projects (id, name, active, updated_at) VALUES (?, ?, 1, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, active = 1, updated_at = excluded.updated_at`
    );
    for (const p of clean) {
      if (!known.has(p.id)) added += 1;
      upsert.run(p.id, p.name);
    }
    const off = db.prepare("UPDATE planradar_projects SET active = 0, updated_at = datetime('now') WHERE id = ?");
    for (const [id, isActive] of known) {
      if (!ids.has(id) && isActive) {
        off.run(id);
        deactivated += 1;
      }
    }
  })();
  return { added, deactivated };
}

module.exports = {
  SPECIAL_DEPARTMENTS, siloOfDepartment, normalizeEmail,
  ensureSeeded, loadProjects, listDirectory, savePerson, deletePerson, applyProjectList, ValidationError,
};
