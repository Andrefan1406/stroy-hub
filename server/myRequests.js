// «Мои заявки» в личном кабинете: текущие и история заявок самого пользователя.
//
// Формы пишут заявки в Google Таблицы через Apps Script, и email автора там не хранится.
// Поэтому после успешной отправки фронтенд присылает копию сюда (POST /api/my-requests,
// Firebase ID-токен), а мы кладём её в user_requests вместе с email. Копия — «по
// возможности»: сбой записи на отправку заявки не влияет (см. src/utils/myRequestsApi.js).
//
// Когда заявка уходит из текущих в историю (buildLists):
//  - бетон — только когда закрыта: исполнена (в Таблице появился факт объёма или отметка
//    об исполнении) или отменена (отметка «Отменено»); сопоставление со строкой
//    concrete_orders — по дате, объекту, материалу и объёму;
//  - остальные — на следующий день после даты, на которую заказана работа (если даты в
//    форме нет — после даты подачи). Дни считаются по Asia/Almaty, как и в чате аналитики.
const express = require('express');
const { getWriteDb } = require('./db');
const { requireUser } = require('./adminAuth');

const TIMEZONE = 'Asia/Almaty';

// Какие формы принимаем и как они называются в списке.
const FORM_TYPES = {
  concrete: 'Бетон',
  equipment: 'Техника',
  elec: 'Электрики',
  geo: 'Геодезия',
  blb: 'БЛБ',
  znb: 'ЗНБ',
  lab: 'Лаборатория',
};

const MAX_ROWS = 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const clip = (value, max) => String(value ?? '').trim().slice(0, max);

// 'YYYY-MM-DD' в часовом поясе Алматы для момента времени.
function almatyDate(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

// created_at в базе — UTC 'YYYY-MM-DD HH:MM:SS' (datetime('now')).
function createdAtDate(createdAt) {
  const d = new Date(`${String(createdAt).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : almatyDate(d);
}

// Дата, после которой (строго) обычная заявка считается прошедшей.
function effectiveDate(row) {
  return DATE_RE.test(row.work_date || '') ? row.work_date : createdAtDate(row.created_at);
}

const numberOrNull = (value) => {
  const n = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

// Бетонные заявки пользователя → какие из них закрыты и как: id → 'executed' | 'cancelled'.
// Ключ сопоставления — то, что есть и у нас, и в concrete_orders: плановая дата, объект,
// материал, объём. Точного request_key у нас нет: в него входит время подачи, которое ставит
// Apps Script. Если таких заявок несколько одинаковых, закрытыми считаем первые по порядку
// подачи — сначала исполненные, затем отменённые (по числу таких строк в Таблице).
// LOWER() в SQLite не знает кириллицу, поэтому варианты регистра перечислены явно.
const CANCELLED_SQL = "TRIM(COALESCE(execution_note, '')) IN ('Отменено', 'отменено', 'ОТМЕНЕНО')";
function closedConcreteStatuses(db, concreteRows) {
  const closed = new Map();
  if (!concreteRows.length) return closed;

  const groups = new Map();
  for (const row of concreteRows) {
    let details = {};
    try { details = JSON.parse(row.details || '{}'); } catch (err) { /* без деталей — не сопоставим */ }
    const volume = numberOrNull(details.quantity);
    const key = [row.work_date || '', row.object_name || '', details.material || '', volume ?? ''].join('|');
    if (!groups.has(key)) groups.set(key, { params: [row.work_date, row.object_name, details.material, volume], rows: [] });
    groups.get(key).rows.push(row);
  }

  const count = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN ${CANCELLED_SQL} THEN 1 ELSE 0 END), 0) AS cancelled,
      COALESCE(SUM(CASE WHEN NOT (${CANCELLED_SQL})
                         AND (COALESCE(volume_actual_m3, 0) > 0 OR COALESCE(execution_note, '') <> '') THEN 1 ELSE 0 END), 0) AS executed
    FROM concrete_orders
    WHERE planned_delivery_date = ? AND object_name = ? AND material = ? AND volume_planned_m3 = ?
  `);
  for (const { params, rows } of groups.values()) {
    if (params.some((p) => p === null || p === undefined || p === '')) continue;
    const { executed, cancelled } = count.get(...params);
    rows.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
    rows.forEach((row, i) => {
      if (i < executed) closed.set(row.id, 'executed');
      else if (i < executed + cancelled) closed.set(row.id, 'cancelled');
    });
  }
  return closed;
}

function toItem(row, status) {
  let details = {};
  try { details = JSON.parse(row.details || '{}'); } catch (err) { /* оставляем пустым */ }
  return {
    id: row.id,
    formType: row.form_type,
    formLabel: FORM_TYPES[row.form_type] || row.form_type,
    objectName: row.object_name || '',
    workDate: row.work_date || '',
    submittedAt: row.created_at,
    summary: row.summary || '',
    status,
    details,
  };
}

// today — 'YYYY-MM-DD' (Алматы). Вынесено отдельно ради тестов.
function buildLists(db, email, today) {
  const rows = db.prepare('SELECT * FROM user_requests WHERE user_email = ? ORDER BY created_at DESC, id DESC').all(email);
  const closed = closedConcreteStatuses(db, rows.filter((r) => r.form_type === 'concrete'));

  const current = [];
  const history = [];
  for (const row of rows) {
    if (row.form_type === 'concrete') {
      if (closed.has(row.id)) history.push(toItem(row, closed.get(row.id)));
      else current.push(toItem(row, 'pending'));
    } else {
      const date = effectiveDate(row);
      // «На следующий день после даты»: сегодня позже этой даты — уже история.
      if (date && date < today) history.push(toItem(row, 'past'));
      else current.push(toItem(row, 'pending'));
    }
  }
  return { current, history };
}

function saveRows(db, email, { submissionId, formType, rows }) {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO user_requests (user_email, form_type, submission_id, row_index, object_name, work_date, summary, details)
    VALUES (@user_email, @form_type, @submission_id, @row_index, @object_name, @work_date, @summary, @details)
  `);
  let saved = 0;
  db.transaction(() => {
    rows.forEach((row, index) => {
      const info = insert.run({
        user_email: email,
        form_type: formType,
        submission_id: submissionId,
        row_index: index,
        object_name: clip(row.objectName, 200) || null,
        work_date: DATE_RE.test(row.workDate || '') ? row.workDate : null,
        summary: clip(row.summary, 500) || null,
        details: JSON.stringify(row.details && typeof row.details === 'object' ? row.details : {}).slice(0, 4000),
      });
      saved += info.changes;
    });
  })();
  return saved;
}

const router = express.Router();
router.use(requireUser);

router.post('/', (req, res) => {
  const { submissionId, formType, rows } = req.body || {};
  if (!FORM_TYPES[formType]) return res.status(400).json({ error: 'Неизвестный тип заявки' });
  if (!submissionId || typeof submissionId !== 'string' || submissionId.length > 100) {
    return res.status(400).json({ error: 'Не передан submissionId' });
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) {
    return res.status(400).json({ error: 'Некорректный список строк заявки' });
  }
  try {
    const saved = saveRows(getWriteDb(), req.userEmail, { submissionId: `${formType}:${submissionId}`, formType, rows });
    res.json({ ok: true, saved });
  } catch (err) {
    console.error('[my-requests] не удалось сохранить заявку:', err.message);
    res.status(500).json({ error: 'Не удалось сохранить заявку' });
  }
});

router.get('/', (req, res) => {
  try {
    res.json(buildLists(getWriteDb(), req.userEmail, almatyDate(new Date())));
  } catch (err) {
    console.error('[my-requests] не удалось собрать список:', err.message);
    res.status(500).json({ error: 'Не удалось загрузить заявки' });
  }
});

module.exports = { router, buildLists, saveRows, almatyDate, FORM_TYPES };
