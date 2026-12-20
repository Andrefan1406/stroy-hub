// Роли доступа (server/accessRoles.js): кто проходит на дашборд, объединение ролей, управление ролями.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CONCRETE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'access-roles-'));
const { initSchema, getWriteDb } = require('./db');
initSchema();
const { requirePermission, permissionsForEmail, hasPermission, listRoles, PERMISSIONS } = require('./accessRoles');

const db = getWriteDb();
const addRole = (name, members, perms) => {
  const { lastInsertRowid: id } = db.prepare('INSERT INTO access_roles (name) VALUES (?)').run(name);
  members.forEach((e) => db.prepare('INSERT INTO access_role_members (role_id, email) VALUES (?, ?)').run(id, e.toLowerCase()));   // как в API: email хранится в нижнем регистре
  perms.forEach((p) => db.prepare('INSERT INTO access_role_permissions (role_id, permission) VALUES (?, ?)').run(id, p));
  return Number(id);
};

// подменяем проверку токена: токен — это и есть email ('bad' — недействительный)
const verify = async (token) => { if (token === 'bad') throw new Error('bad'); return { email: token }; };
const run = async (token, permission = 'concrete_analytics') => {
  const req = { headers: token === undefined ? {} : { authorization: `Bearer ${token}` } };
  const out = { status: 200, nexted: false };
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  await requirePermission(permission, { verify, getDb: () => db })(req, res, () => { out.nexted = true; });
  return { ...out, req };
};

addRole('ПТО', ['Ivan@Example.com', 'petr@example.com'], ['concrete_analytics']);
addRole('Прорабы', ['petr@example.com', 'olga@example.com'], []);        // роль без прав
addRole('Узел', ['petr@example.com'], ['concrete_analytics']);

test('право есть у участника роли с нужным правом, регистр email не важен', () => {
  assert.deepEqual(permissionsForEmail(db, 'ivan@example.com'), ['concrete_analytics']);
  assert.deepEqual(permissionsForEmail(db, 'IVAN@EXAMPLE.COM'), ['concrete_analytics']);
  assert.deepEqual(permissionsForEmail(db, 'olga@example.com'), []);        // роль без прав
  assert.deepEqual(permissionsForEmail(db, 'nobody@example.com'), []);
  assert.deepEqual(permissionsForEmail(db, ''), []);
});

test('права из нескольких ролей складываются без повторов', () => {
  assert.deepEqual(permissionsForEmail(db, 'petr@example.com'), ['concrete_analytics']);
});

test('главный админ проходит всегда, даже без ролей', () => {
  assert.equal(hasPermission(db, 'admin@vkdev.kz', 'concrete_analytics'), true);
  assert.equal(hasPermission(db, 'ADMIN@vkdev.kz', 'concrete_analytics'), true);
});

test('requirePermission: 401 без токена и с плохим токеном, 403 без права, пропускает с правом и админа', async () => {
  assert.equal((await run(undefined)).status, 401);
  assert.equal((await run('bad')).status, 401);
  const noRole = await run('olga@example.com');
  assert.equal(noRole.status, 403);
  assert.equal(noRole.nexted, false);
  const ok = await run('ivan@example.com');
  assert.equal(ok.nexted, true);
  assert.equal(ok.req.userEmail, 'ivan@example.com');
  assert.equal((await run('admin@vkdev.kz')).nexted, true);
  assert.equal((await run('ivan@example.com', 'unknown_permission')).status, 403);   // другого права у роли нет
});

test('listRoles: участники и права по ролям; неизвестные права не показываются', () => {
  const id = addRole('Старая', ['x@example.com'], ['concrete_analytics', 'removed_permission']);
  const role = listRoles(db).find((r) => r.id === id);
  assert.deepEqual(role.permissions, ['concrete_analytics']);
  assert.deepEqual(role.members, ['x@example.com']);
  assert.ok(PERMISSIONS.concrete_analytics);
  assert.deepEqual(listRoles(db).map((r) => r.name).sort(), ['ПТО', 'Прорабы', 'Старая', 'Узел'].sort());
});

test('управление ролями через API: создать, права, участники, удалить; ошибки ввода', async () => {
  const express = require('express');
  const { buildAdminRouter } = require('./accessRoles');
  const app = express();
  app.use(express.json());
  app.use('/roles', buildAdminRouter((req, res, next) => next()));        // проверку админа подменяем
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/roles`;
  const call = async (method, url, body) => {
    const r = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  try {
    assert.equal((await call('POST', '', { name: '  ' })).status, 400);
    const created = await call('POST', '', { name: 'Бетонный узел' });
    assert.equal(created.status, 201);
    const id = created.body.id;
    assert.equal((await call('POST', '', { name: 'бетонный УЗЕЛ' })).status, 409);                // дубликат без учёта регистра
    assert.equal((await call('PUT', `/${id}/permissions`, { permissions: ['nope'] })).status, 400);
    assert.equal((await call('PUT', '/99999/permissions', { permissions: [] })).status, 404);
    assert.equal((await call('PUT', `/${id}/permissions`, { permissions: ['concrete_analytics', 'concrete_analytics'] })).status, 200);
    assert.equal((await call('POST', `/${id}/members`, { email: 'не email' })).status, 400);
    assert.equal((await call('POST', `/${id}/members`, { email: '  Ann@Example.COM ' })).status, 201);
    assert.equal((await call('POST', `/${id}/members`, { email: 'ann@example.com' })).status, 201);   // повтор не дублирует
    let role = (await call('GET', '')).body.roles.find((r) => r.id === id);
    assert.deepEqual(role.members, ['ann@example.com']);
    assert.deepEqual(role.permissions, ['concrete_analytics']);
    assert.equal(hasPermission(db, 'ANN@example.com', 'concrete_analytics'), true);
    await call('DELETE', `/${id}/members/${encodeURIComponent('Ann@example.com')}`);
    assert.equal(hasPermission(db, 'ann@example.com', 'concrete_analytics'), false);
    await call('POST', `/${id}/members`, { email: 'bob@example.com' });
    await call('DELETE', `/${id}`);
    assert.equal(listRoles(db).some((r) => r.id === id), false);
    assert.equal(hasPermission(db, 'bob@example.com', 'concrete_analytics'), false);               // вместе с ролью ушли участники и права
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM access_role_members WHERE role_id = ?').get(id).n, 0);
  } finally {
    server.close();
  }
});
