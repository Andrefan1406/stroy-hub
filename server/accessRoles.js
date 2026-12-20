// Роли доступа: главный админ (admin@vkdev.kz) заводит роли, вписывает в них email и отмечает,
// какие разделы роль видит. Сейчас право одно — дашборд «Аналитика по бетону и раствору».
// Клиентские гварды — только UX; настоящая проверка — здесь, по Firebase ID-токену на каждый запрос.
const express = require('express');
const { getAuth } = require('firebase-admin/auth');
const { getWriteDb } = require('./db');
const { requireAdmin, requireUser, ADMIN_EMAIL } = require('./adminAuth');

// ключ права → название для админки. Новые права добавляются сюда и в нужный маршрут (requirePermission).
const PERMISSIONS = {
  concrete_analytics: 'Аналитика по бетону и раствору',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normEmail = (v) => String(v || '').trim().toLowerCase();

function permissionsForEmail(db, email) {
  const e = normEmail(email);
  if (!e) return [];
  return db.prepare(`
    SELECT DISTINCT p.permission FROM access_role_permissions p
    JOIN access_role_members m ON m.role_id = p.role_id WHERE m.email = ?
  `).all(e).map((r) => r.permission).filter((p) => PERMISSIONS[p]);
}

const isSiteAdmin = (email) => normEmail(email) === ADMIN_EMAIL;
const hasPermission = (db, email, permission) => isSiteAdmin(email) || permissionsForEmail(db, email).includes(permission);

// Пропускает главного админа и тех, у кого есть право permission хотя бы в одной роли.
// verify и getDb можно подменить в тестах.
function requirePermission(permission, { verify = (token) => getAuth().verifyIdToken(token), getDb = getWriteDb } = {}) {
  return async function (req, res, next) {
    const match = (req.headers.authorization || '').match(/^Bearer (.+)$/);
    if (!match) return res.status(401).json({ error: 'Не передан токен авторизации' });
    let decoded;
    try {
      decoded = await verify(match[1]);
    } catch (err) {
      return res.status(401).json({ error: 'Недействительный или просроченный токен авторизации' });
    }
    if (!decoded.email || !hasPermission(getDb(), decoded.email, permission)) {
      return res.status(403).json({ error: 'Доступ запрещён' });
    }
    req.userEmail = normEmail(decoded.email);
    return next();
  };
}

function listRoles(db) {
  const roles = db.prepare('SELECT id, name FROM access_roles ORDER BY name').all().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const members = db.prepare('SELECT role_id, email FROM access_role_members ORDER BY email').all();
  const perms = db.prepare('SELECT role_id, permission FROM access_role_permissions').all();
  return roles.map((r) => ({
    id: r.id,
    name: r.name,
    members: members.filter((m) => m.role_id === r.id).map((m) => m.email),
    permissions: perms.filter((p) => p.role_id === r.id).map((p) => p.permission).filter((p) => PERMISSIONS[p]),
  }));
}

function buildAdminRouter(guard = requireAdmin) {
const adminRouter = express.Router();
adminRouter.use(guard);

adminRouter.get('/', (req, res) => {
  res.json({ roles: listRoles(getWriteDb()), permissions: Object.entries(PERMISSIONS).map(([key, title]) => ({ key, title })) });
});

adminRouter.post('/', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Укажите название роли' });
  if (name.length > 80) return res.status(400).json({ error: 'Название роли — не длиннее 80 символов' });
  const db = getWriteDb();
  // регистр сравниваем в JS: NOCASE в SQLite не понимает кириллицу
  if (db.prepare('SELECT name FROM access_roles').all().some((r) => r.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ error: 'Роль с таким названием уже есть' });
  const { lastInsertRowid } = db.prepare('INSERT INTO access_roles (name) VALUES (?)').run(name);
  return res.status(201).json({ id: Number(lastInsertRowid) });
});

// Права роли целиком: { permissions: ['concrete_analytics'] }
adminRouter.put('/:id/permissions', (req, res) => {
  const id = Number(req.params.id);
  const wanted = Array.isArray(req.body?.permissions) ? [...new Set(req.body.permissions.map(String))] : null;
  if (!wanted || wanted.some((p) => !PERMISSIONS[p])) return res.status(400).json({ error: 'Неизвестное право доступа' });
  const db = getWriteDb();
  if (!db.prepare('SELECT 1 FROM access_roles WHERE id = ?').get(id)) return res.status(404).json({ error: 'Роль не найдена' });
  db.transaction(() => {
    db.prepare('DELETE FROM access_role_permissions WHERE role_id = ?').run(id);
    const ins = db.prepare('INSERT INTO access_role_permissions (role_id, permission) VALUES (?, ?)');
    wanted.forEach((p) => ins.run(id, p));
  })();
  return res.json({ ok: true });
});

adminRouter.post('/:id/members', (req, res) => {
  const id = Number(req.params.id);
  const email = normEmail(req.body?.email);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Укажите корректный email' });
  const db = getWriteDb();
  if (!db.prepare('SELECT 1 FROM access_roles WHERE id = ?').get(id)) return res.status(404).json({ error: 'Роль не найдена' });
  db.prepare('INSERT OR IGNORE INTO access_role_members (role_id, email) VALUES (?, ?)').run(id, email);
  return res.status(201).json({ ok: true });
});

adminRouter.delete('/:id/members/:email', (req, res) => {
  getWriteDb().prepare('DELETE FROM access_role_members WHERE role_id = ? AND email = ?').run(Number(req.params.id), normEmail(req.params.email));
  res.json({ ok: true });
});

adminRouter.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  const db = getWriteDb();
  db.transaction(() => {
    db.prepare('DELETE FROM access_role_members WHERE role_id = ?').run(id);
    db.prepare('DELETE FROM access_role_permissions WHERE role_id = ?').run(id);
    db.prepare('DELETE FROM access_roles WHERE id = ?').run(id);
  })();
  res.json({ ok: true });
});

return adminRouter;
}

// Права текущего пользователя — для карточки в личном кабинете и защиты страниц на клиенте.
const meRouter = express.Router();
meRouter.get('/permissions', requireUser, (req, res) => {
  const admin = isSiteAdmin(req.userEmail);
  res.json({ admin, permissions: admin ? Object.keys(PERMISSIONS) : permissionsForEmail(getWriteDb(), req.userEmail) });
});

module.exports = { adminRouter: buildAdminRouter(), buildAdminRouter, meRouter, requirePermission, permissionsForEmail, hasPermission, listRoles, PERMISSIONS };
