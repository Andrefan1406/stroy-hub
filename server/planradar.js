// Блокировка заявок на технику и бетон из-за просроченных замечаний в
// PlanRadar. Работает по справочнику server/planradarPeople.js (объект ->
// закреплённые сотрудники; правится в админке /admin/planradar-people):
// пока по объекту есть незакрытые замечания, срок которых истёк три дня
// назад и раньше, закреплённым за ним сотрудникам подача заявок закрыта, а в
// сообщении названы объекты и число замечаний («Жилой дом поз.63 — 5 шт.»).
// Email, которого нет в справочнике, не блокируется — проверка для остальных
// прозрачна, как и у peopleGapsCheck.js / gprReportCheck.js.
//
// PlanRadar опрашивается по расписанию (раз в час), а не при каждой проверке:
// лимит API — 30 запросов в минуту на аккаунт. Результат — число замечаний по
// объекту — лежит в planradar_overdue и переживает рестарт; пока первый
// опрос не завершился (или PlanRadar недоступен), блокировки нет (fail-open).
// Нужны PLANRADAR_API_KEY и PLANRADAR_CUSTOMER_ID в .env / на хостинге.
const express = require('express');
const cron = require('node-cron');
const { getWriteDb } = require('./db');
const { requireAdmin } = require('./adminAuth');
const people = require('./planradarPeople');
const { SPECIAL_DEPARTMENTS, siloOfDepartment, loadProjects, normalizeEmail } = people;

const API_BASE = 'https://www.planradar.com/api';
const CRON_SCHEDULE = process.env.PLANRADAR_SYNC_CRON || '0 * * * *';
const TIMEZONE = 'Asia/Almaty';

// Блокирует замечание, срок которого истёк столько дней назад или раньше.
const OVERDUE_DAYS = 3;
const OPEN_STATUSES = ['1', '2', '3', '4']; // открыто, в работе, устранено, на проверке (без закрытых и отклонённых)
const PAGESIZE = 500;
const PAUSE_MS = 2500; // лимит API — 30 запросов в минуту
const pauseMs = () => (process.env.PLANRADAR_SYNC_PAUSE_MS !== undefined ? Number(process.env.PLANRADAR_SYNC_PAUSE_MS) : PAUSE_MS); // в тестах — 0

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Сегодняшняя дата по времени Алматы, «YYYY-MM-DD».
function todayAlmaty(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(now);
}

// Дата за N дней до заданной «YYYY-MM-DD».
function daysBefore(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// Поле из attributes: API пишет то через дефис, то через подчёркивание.
function attr(ticket, ...keys) {
  const a = ticket.attributes || {};
  for (const k of keys) {
    if (a[k] !== undefined && a[k] !== null && a[k] !== '') return a[k];
  }
  return null;
}

// Действующий срок: дата продления, если она позже планового срока.
function ticketDeadline(ticket) {
  const dates = [attr(ticket, 'due-date', 'due_date'), attr(ticket, 'extension-date', 'extension_date')]
    .map((v) => (v ? String(v).slice(0, 10) : null))
    .filter((v) => v && /^\d{4}-\d{2}-\d{2}$/.test(v));
  return dates.length ? dates.sort().at(-1) : null;
}

// Сколько замечаний просрочено на OVERDUE_DAYS дней и больше.
function countOverdue(tickets, today = todayAlmaty()) {
  const cutoff = daysBefore(today, OVERDUE_DAYS);
  return tickets.filter((t) => {
    const deadline = ticketDeadline(t);
    return deadline && deadline <= cutoff;
  }).length;
}

// ---------- отделы ----------
// Замечания «особых» отделов блокируют только сотрудников своего отдела (внутри
// объекта), и сами эти сотрудники блокируются только замечаниями своего отдела.
// Остальные отделы (ПТО, геодезия, НЖЗ…) — «общие»: их замечания блокируют
// общих сотрудников объекта, как и раньше. «Корзина» (silo) замечания или
// человека — это название особого отдела либо '' для общих.
//
// У замечания в PlanRadar нет отдела: оно назначено на человека (исполнителя).
// Отдел исполнителя берётся из справочника по его email (у пользователей
// PlanRadar он есть), причём по человеку в целом, а не по объекту: если он
// где-то в справочнике числится в особом отделе, то особый везде. Исполнитель,
// которого нет в справочнике, и замечание без исполнителя — «общие».
// Особые отделы и siloOfDepartment — в server/planradarPeople.js (там же справочник).

// email → корзина человека ('' — общий). Считается по всему справочнику.
function buildSiloMap(projects = loadProjects()) {
  const map = new Map();
  for (const p of projects) {
    for (const person of p.people) {
      const silo = siloOfDepartment(person.department);
      if (silo && !map.get(person.email)) map.set(person.email, silo);
      else if (!map.has(person.email)) map.set(person.email, '');
    }
  }
  return map;
}
const hasSpecial = (siloMap) => [...siloMap.values()].some(Boolean);
const siloForEmail = (email, siloMap = buildSiloMap()) => siloMap.get(normalizeEmail(email)) || '';

const customerId = () => process.env.PLANRADAR_CUSTOMER_ID || '1518857';

function planradarHeaders() {
  const key = process.env.PLANRADAR_API_KEY;
  if (!key) throw new Error('не задан PLANRADAR_API_KEY');
  return { 'X-PlanRadar-API-Key': key, Accept: 'application/json' };
}

// Все незакрытые замечания объекта (постранично).
async function fetchOpenTickets(projectId) {
  const headers = planradarHeaders();
  const tickets = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ page: String(page), pagesize: String(PAGESIZE) });
    params.append('filter[status_id][][predicate]', 'in');
    for (const s of OPEN_STATUSES) params.append('filter[status_id][][value][]', s);
    const res = await fetch(`${API_BASE}/v2/${customerId()}/projects/${projectId}/tickets?${params}`, { headers });
    if (!res.ok) throw new Error(`PlanRadar ${res.status}`);
    const body = await res.json();
    const batch = body.data || [];
    tickets.push(...batch);
    await sleep(pauseMs());
    if (batch.length < PAGESIZE) return tickets;
  }
}

// id пользователя PlanRadar → его email (нижним регистром) по объекту; кэш на
// несколько часов — состав пользователей почти не меняется, а лимит API мал.
const MAILS_TTL_MS = 6 * 3600 * 1000;
const mailsCache = new Map(); // projectId → { at, map }
async function fetchUserMails(projectId) {
  const hit = mailsCache.get(projectId);
  if (hit && Date.now() - hit.at < MAILS_TTL_MS) return hit.map;
  const headers = planradarHeaders();
  const map = new Map();
  for (let page = 1; ; page++) {
    const res = await fetch(`${API_BASE}/v1/${customerId()}/projects/${projectId}/users?page=${page}&pagesize=${PAGESIZE}`, { headers });
    if (!res.ok) throw new Error(`PlanRadar ${res.status}`);
    const batch = (await res.json()).data || [];
    for (const u of batch) {
      const mail = normalizeEmail(attr(u, 'mail'));
      if (mail) map.set(String(u.id), mail);
    }
    await sleep(pauseMs());
    if (batch.length < PAGESIZE) break;
  }
  mailsCache.set(projectId, { at: Date.now(), map });
  return map;
}

// Корзина замечания — по email исполнителя.
function ticketSilo(ticket, mailsById, siloMap) {
  const raw = attr(ticket, 'assigned-to-id', 'assigned_to_id');
  const id = raw && typeof raw === 'object' ? raw.id : raw;
  if (id == null) return '';
  const mail = mailsById.get(String(id));
  return (mail && siloMap.get(mail)) || '';
}

// Просроченные замечания по корзинам: Map(корзина → число).
function countOverdueBySilo(tickets, mailsById, siloMap, today = todayAlmaty()) {
  const cutoff = daysBefore(today, OVERDUE_DAYS);
  const counts = new Map();
  for (const t of tickets) {
    const deadline = ticketDeadline(t);
    if (!deadline || deadline > cutoff) continue;
    const silo = ticketSilo(t, mailsById, siloMap);
    counts.set(silo, (counts.get(silo) || 0) + 1);
  }
  return counts;
}

let refreshing = false;

// Обновляет число просроченных замечаний у объектов, за которыми кто-то
// закреплён (остальные блокировать некого), раздельно по корзинам. Сбой по
// одному объекту (в том числе не загрузился список пользователей, без
// которого отдел исполнителя не определить) не стирает его прежние значения и
// не мешает остальным.
// projectIds — опросить только эти объекты (после правки справочника), без — все.
async function refreshOverdue({ projectIds } = {}) {
  if (refreshing) return { skipped: true };
  const only = projectIds ? new Set(projectIds.map(String)) : null;
  refreshing = true;
  const db = getWriteDb();
  const upsertTotal = db.prepare(
    `INSERT INTO planradar_overdue (project_id, project_name, overdue_count, checked_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(project_id) DO UPDATE SET
       project_name = excluded.project_name, overdue_count = excluded.overdue_count, checked_at = excluded.checked_at`
  );
  const deleteSilo = db.prepare('DELETE FROM planradar_overdue_silo WHERE project_id = ?');
  const insertSilo = db.prepare('INSERT INTO planradar_overdue_silo (project_id, silo, overdue_count) VALUES (?, ?, ?)');
  // всё или ничего: не должно получиться, что корзины объекта обновились наполовину
  const save = db.transaction((project, counts) => {
    let total = 0;
    deleteSilo.run(project.id);
    for (const [silo, n] of counts) {
      if (n <= 0) continue;
      insertSilo.run(project.id, silo, n);
      total += n;
    }
    upsertTotal.run(project.id, project.name, total); // сумма по всем корзинам — прежнее поле, пока по нему кто-то читает
  });
  let ok = 0;
  let failed = 0;
  try {
    const projects = loadProjects();
    const siloMap = buildSiloMap(projects);
    const needMails = hasSpecial(siloMap); // особых отделов нет — исполнителей различать не нужно, лишних запросов не делаем
    for (const project of projects.filter((p) => p.people.length && (!only || only.has(p.id)))) {
      try {
        const tickets = await fetchOpenTickets(project.id);
        const mails = needMails ? await fetchUserMails(project.id) : new Map();
        save(project, countOverdueBySilo(tickets, mails, siloMap));
        ok += 1;
      } catch (err) {
        failed += 1;
        console.error(`[planradar] «${project.name}»: ${err.message}`);
      }
    }
  } finally {
    refreshing = false;
  }
  console.log(`[planradar] замечания обновлены: объектов ${ok}, ошибок ${failed}`);
  return { ok, failed };
}

// Число просроченных замечаний: Map("project_id\0корзина" → число).
const siloKey = (projectId, silo) => `${projectId}\0${silo}`;
function loadSiloCounts() {
  return new Map(
    getWriteDb().prepare('SELECT project_id, silo, overdue_count FROM planradar_overdue_silo').all()
      .map((r) => [siloKey(r.project_id, r.silo), r.overdue_count])
  );
}

const byCountThenName = (a, b) => b.count - a.count || a.project.localeCompare(b.project, 'ru');

// Объекты с просроченными замечаниями, закреплённые за email:
// [{ project, count, department? }], по убыванию числа замечаний. Человек
// блокируется только замечаниями своей корзины; department указан только у
// особых отделов — чтобы в сообщении было видно, чьи это замечания.
function overdueForEmail(email) {
  const target = normalizeEmail(email);
  if (!target) return [];
  const projects = loadProjects();
  const silo = siloForEmail(target, buildSiloMap(projects));
  const counts = loadSiloCounts();
  return projects
    .filter((p) => p.emails.includes(target))
    .map((p) => ({ project: p.name, count: counts.get(siloKey(p.id, silo)) || 0, ...(silo ? { department: silo } : {}) }))
    .filter((x) => x.count > 0)
    .sort(byCountThenName);
}

// Общий выключатель блокировки (app_settings). По умолчанию ВЫКЛЮЧЕН: пока
// администратор не включит, опрос PlanRadar идёт, список виден в админке, но
// пользователям подача заявок не закрывается.
const SETTING_KEY = 'planradar_block_enabled';
function isBlockEnabled() {
  const row = getWriteDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING_KEY);
  return row?.value === '1';
}
function setBlockEnabled(enabled, by) {
  getWriteDb().prepare(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).run(SETTING_KEY, enabled ? '1' : '0', by || null);
}

// Сводка для админки: у кого сейчас были бы закрыты заявки (независимо от выключателя).
function listBlockedUsers() {
  const projects = loadProjects();
  const siloMap = buildSiloMap(projects);
  const counts = loadSiloCounts();
  const byEmail = new Map();
  for (const p of projects) {
    for (const email of p.emails) {
      const silo = siloForEmail(email, siloMap);
      const count = counts.get(siloKey(p.id, silo)) || 0;
      if (!count) continue;
      if (!byEmail.has(email)) byEmail.set(email, []);
      byEmail.get(email).push({ project: p.name, count, ...(silo ? { department: silo } : {}) });
    }
  }
  return [...byEmail.entries()]
    .map(([email, items]) => ({ email, items: items.sort(byCountThenName) }))
    .sort((a, b) => a.email.localeCompare(b.email));
}

// Публичная проверка для форм и главной (как /api/gpr-report/check).
const checkRouter = express.Router();
checkRouter.get('/check', (req, res) => {
  const email = normalizeEmail(req.query.email);
  if (!email) return res.status(400).json({ error: 'Параметр email обязателен' });
  if (!isBlockEnabled()) return res.json({ blocked: false, items: [] });
  const items = overdueForEmail(email);
  res.json({ blocked: items.length > 0, items });
});

// Внеплановый опрос PlanRadar — только администратор.
const adminRouter = express.Router();
adminRouter.use(requireAdmin);
adminRouter.post('/resync', async (req, res) => {
  res.json(await refreshOverdue());
});

function blockStatus() {
  const checked = getWriteDb().prepare('SELECT MAX(checked_at) AS at FROM planradar_overdue').get();
  return {
    enabled: isBlockEnabled(),
    configured: !!process.env.PLANRADAR_API_KEY,
    lastChecked: checked?.at || null, // UTC, «YYYY-MM-DD HH:MM:SS»
    overdueDays: OVERDUE_DAYS,
    users: listBlockedUsers(),
  };
}
adminRouter.get('/block', (req, res) => res.json(blockStatus()));
adminRouter.put('/block', (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'Нужно поле enabled (true/false)' });
  setBlockEnabled(req.body.enabled, req.userEmail);
  res.json(blockStatus());
});

// ---------- справочник сотрудников (только главный админ) ----------
// Список объектов берётся из PlanRadar: новые появляются сами, названия
// обновляются, пропавшие скрываются (см. applyProjectList).
async function syncProjectList() {
  const res = await fetch(`${API_BASE}/v2/${customerId()}/projects/my_projects`, { headers: planradarHeaders() });
  if (!res.ok) throw new Error(`PlanRadar ${res.status}`);
  const list = ((await res.json()).data || []).map((p) => ({ id: p.id, name: attr(p, 'name') }));
  await sleep(pauseMs());
  return people.applyProjectList(list);
}

// После правки справочника — в фоне перечитать затронутые объекты (или все,
// если сменился особый отдел). Несколько правок подряд склеиваются в один опрос;
// если идёт другой опрос — дождаться его.
const REFRESH_DELAY_MS = 3000;
let pendingRefresh = null; // null — нечего, 'all' — все объекты, иначе Set(id)
let refreshTimer = null;
function scheduleRefresh({ projectIds = [], all = false }) {
  if (!process.env.PLANRADAR_API_KEY) return;
  if (all || pendingRefresh === 'all') pendingRefresh = 'all';
  else pendingRefresh = new Set([...(pendingRefresh || []), ...projectIds]);
  if (pendingRefresh !== 'all' && !pendingRefresh.size) {
    pendingRefresh = null;
    return;
  }
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(runPendingRefresh, REFRESH_DELAY_MS);
}
async function runPendingRefresh() {
  if (refreshing) {
    refreshTimer = setTimeout(runPendingRefresh, REFRESH_DELAY_MS);
    return;
  }
  const target = pendingRefresh;
  pendingRefresh = null;
  if (!target) return;
  try {
    await refreshOverdue(target === 'all' ? {} : { projectIds: [...target] });
  } catch (err) {
    console.error('[planradar] опрос после правки справочника не удался:', err.message);
  }
}

const directoryRouter = express.Router();
directoryRouter.use(express.json());
const sendDirectory = (res) => res.json(people.listDirectory());
const sendError = (res, err) => {
  if (err instanceof people.ValidationError) return res.status(400).json({ error: err.message });
  console.error('[planradar] справочник:', err);
  return res.status(500).json({ error: 'Не удалось сохранить справочник' });
};
directoryRouter.get('/people', (req, res) => sendDirectory(res));
// :email — текущий адрес сотрудника; для нового — «new»
directoryRouter.put('/people/:email', (req, res) => {
  try {
    const body = req.body || {};
    const isNew = req.params.email === 'new';
    const changed = people.savePerson({
      originalEmail: isNew ? '' : req.params.email,
      email: body.email,
      name: body.name,
      department: body.department,
      projectIds: body.projectIds,
    });
    scheduleRefresh(changed);
    sendDirectory(res);
  } catch (err) {
    sendError(res, err);
  }
});
directoryRouter.delete('/people/:email', (req, res) => {
  try {
    scheduleRefresh(people.deletePerson(req.params.email));
    sendDirectory(res);
  } catch (err) {
    sendError(res, err);
  }
});
directoryRouter.post('/projects/sync', async (req, res) => {
  try {
    const result = await syncProjectList();
    res.json({ ...result, ...people.listDirectory() });
  } catch (err) {
    res.status(502).json({ error: `Не удалось получить список объектов из PlanRadar: ${err.message}` });
  }
});
adminRouter.use(directoryRouter);

// Раз в час: список объектов, затем замечания. Сбой списка объектов опрос не отменяет.
async function hourlySync() {
  try {
    await syncProjectList();
  } catch (err) {
    console.error('[planradar] список объектов не обновлён:', err.message);
  }
  await refreshOverdue();
}

function startPlanradarSync() {
  people.ensureSeeded();
  if (!process.env.PLANRADAR_API_KEY) {
    console.log('[planradar] PLANRADAR_API_KEY не задан — блокировка по замечаниям выключена');
    return;
  }
  hourlySync().catch((err) => console.error('[planradar] опрос не удался:', err.message));
  cron.schedule(CRON_SCHEDULE, () => {
    hourlySync().catch((err) => console.error('[planradar] опрос не удался:', err.message));
  }, { timezone: TIMEZONE });
}

module.exports = {
  checkRouter, adminRouter, startPlanradarSync, refreshOverdue, overdueForEmail, syncProjectList, scheduleRefresh,
  isBlockEnabled, setBlockEnabled, listBlockedUsers,
  loadProjects, attr, API_BASE, OPEN_STATUSES,
  countOverdue, ticketDeadline, daysBefore, todayAlmaty, OVERDUE_DAYS,
  SPECIAL_DEPARTMENTS, siloOfDepartment, buildSiloMap, hasSpecial, siloForEmail, fetchUserMails, ticketSilo, countOverdueBySilo,
};
