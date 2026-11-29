// Выгрузка просроченных замечаний PlanRadar в Excel для самого заблокированного
// сотрудника (кнопка в предупреждении о блокировке заявок, см.
// src/components/PlanradarOverdueDownload.jsx). В отличие от админской выгрузки
// (planradarExport.js) тут нет выбора периода и объектов: берутся только объекты,
// закреплённые за email из Firebase-токена и числящиеся с просрочкой в
// planradar_overdue (те же, что названы в сообщении о блокировке), и только
// замечания, из-за которых блокировка и сработала — незакрытые, срок которых
// истёк OVERDUE_DAYS дней назад и раньше. Чужие объекты получить нельзя:
// список считается на сервере по токену, а не по параметрам запроса.
//
// Лимит API PlanRadar — 30 запросов в минуту на аккаунт, а фото — отдельный
// запрос на каждое замечание, поэтому выгрузка — фоновая задача (POST создаёт,
// GET отдаёт ход, затем файл), задачи разных людей идут строго по очереди, а
// собранные по объекту строки (вместе со скачанными миниатюрами) на полчаса
// кэшируются: на одном объекте обычно закреплено сразу несколько человек.
const express = require('express');
const ExcelJS = require('exceljs');
const { requireUser } = require('./adminAuth');
const {
  loadProjects, overdueForEmail, todayAlmaty, daysBefore, OVERDUE_DAYS,
  buildSiloMap, hasSpecial, siloForEmail, fetchUserMails, ticketSilo,
} = require('./planradar');
const {
  fetchAllTickets, fetchRefs, fetchTicketPhotos, downloadPhoto, ticketRow, deadlineOf, MAX_INLINE_PHOTOS,
} = require('./planradarExport');

const CACHE_TTL_MS = 30 * 60 * 1000;
const JOB_TTL_MS = 30 * 60 * 1000;
const FONT = 'Arial';
const PHOTO_GAP = 4; // отступ между плитками и от края ячейки, пиксели
const EMU = 9525; // EMU в пикселе

// Столбцы ровно в том порядке, который нужен сотруднику.
const COLS = [
  { header: 'Объект', key: 'project', width: 22 },
  { header: 'Ответственный', key: 'assignee', width: 24 },
  { header: 'Описание замечания', key: 'subject', width: 54 },
  { header: 'Автор', key: 'author', width: 22 },
  { header: 'Срок', key: 'deadline', width: 12 },
  { header: 'Фото', key: 'photos', width: 34 },
];
const PHOTO_COL = COLS.length - 1;
const colPx = (width) => Math.round(width * 7 + 5); // ширина столбца в пикселях

// «2026-11-20» → «20.11.2026»
const ruDate = (iso) => (iso ? iso.split('-').reverse().join('.') : '');

// ---------- сбор замечаний ----------
const cache = new Map(); // "projectId\0корзина" → { at, rows }

// Просроченные замечания объекта одной «корзины» (silo: '' — общие, иначе
// особый отдел, см. planradar.js) со скачанными миниатюрами: человек видит
// ровно те замечания, из-за которых его блокирует, а не чужие. Фото собираются
// из обеих групп (само замечание и «фотоподтверждение устранения»), не больше
// MAX_INLINE_PHOTOS на замечание. Сбой по фото не роняет выгрузку — у такого
// замечания просто нет картинок, а результат не кэшируется, чтобы следующая
// попытка могла получить фото.
async function collectProject(project, silo = '', onStep = () => {}) {
  const cacheKey = `${project.id}\0${silo}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.rows;

  const { tickets, fieldNames } = await fetchAllTickets(project.id, { openOnly: true });
  const cutoff = daysBefore(todayAlmaty(), OVERDUE_DAYS);
  const siloMap = buildSiloMap();
  // как и при опросе: без особых отделов исполнителей различать не нужно
  const mails = hasSpecial(siloMap) ? await fetchUserMails(project.id) : new Map();
  const overdue = tickets.filter((t) => {
    const deadline = deadlineOf(t);
    return deadline && deadline <= cutoff && ticketSilo(t, mails, siloMap) === silo;
  });

  let rows = [];
  let photoFailed = false;
  if (overdue.length) {
    const refs = await fetchRefs(project.id);
    rows = overdue.map((t) => ticketRow(t, project.name, refs, fieldNames));
    const downloads = [];
    for (let i = 0; i < overdue.length; i++) {
      onStep(`${project.name} — фото ${i + 1} из ${overdue.length}`);
      try {
        const { before, after } = await fetchTicketPhotos(project.id, overdue[i], fieldNames);
        const urls = [...before.urls, ...after.urls].slice(0, MAX_INLINE_PHOTOS);
        downloads.push(Promise.all(urls.map(downloadPhoto)).then((list) => {
          rows[i].photos = list.filter(Boolean);
          if (rows[i].photos.length < urls.length) photoFailed = true;
        }));
      } catch (err) {
        photoFailed = true;
      }
    }
    await Promise.all(downloads);
  }
  if (!photoFailed) cache.set(cacheKey, { at: Date.now(), rows });
  return rows;
}

// ---------- Excel ----------
const sortRows = (rows) => rows.sort((a, b) => a.project.localeCompare(b.project, 'ru')
  || String(a.deadline || '').localeCompare(String(b.deadline || ''))
  || (Number(a.number) || 0) - (Number(b.number) || 0));

async function buildWorkbook(rows, errors = []) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Просроченные замечания');
  ws.columns = COLS.map(({ header, key, width }) => ({ header, key, width }));
  const widths = COLS.map((c) => colPx(c.width));
  const tileW = Math.floor((widths[PHOTO_COL] - 3 * PHOTO_GAP) / 2);
  const tileH = Math.round(tileW * 0.75);
  const thin = { style: 'thin', color: { argb: 'FF808080' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const pt = (px) => Math.ceil(px * 0.75);

  ws.pageSetup = {
    paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
    margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
    printTitlesRow: '1:1',
  };
  ws.headerFooter.oddFooter = '&CСтраница &P из &N';

  const head = ws.getRow(1);
  head.height = 22;
  head.eachCell((cell) => {
    cell.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF305496' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = border;
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  for (const r of rows) {
    const row = ws.addRow({
      project: r.project,
      assignee: r.assignee,
      subject: r.subject,
      author: r.author,
      deadline: ruDate(r.deadline),
    });
    row.eachCell({ includeEmpty: true }, (cell, n) => {
      cell.font = { name: FONT, size: 10 };
      cell.alignment = { vertical: 'middle', horizontal: n === 5 ? 'center' : 'left', wrapText: true };
      cell.border = border;
    });
    const photos = r.photos || [];
    const textLines = Math.max(
      Math.ceil((r.subject || '').length / 50),
      Math.ceil((r.assignee || '').length / 20),
      Math.ceil((r.author || '').length / 18),
      Math.ceil((r.project || '').length / 18),
      1,
    );
    const photoRows = Math.ceil(photos.length / 2);
    const photoPx = photoRows ? photoRows * (tileH + PHOTO_GAP) + PHOTO_GAP : 0;
    row.height = Math.max(20, textLines * 13 + 6, pt(photoPx));
    photos.forEach((p, i) => {
      // вписываем в плитку с сохранением пропорций, больше натурального размера не растягиваем
      const scale = Math.min(tileW / p.width, tileH / p.height, 1);
      const id = wb.addImage({ buffer: p.buffer, extension: p.extension });
      const x = PHOTO_GAP + (i % 2) * (tileW + PHOTO_GAP); // смещение внутри столбца «Фото»
      const y = PHOTO_GAP + Math.floor(i / 2) * (tileH + PHOTO_GAP);
      ws.addImage(id, {
        tl: { nativeCol: PHOTO_COL, nativeColOff: x * EMU, nativeRow: row.number - 1, nativeRowOff: y * EMU },
        ext: { width: Math.round(p.width * scale), height: Math.round(p.height * scale) },
        editAs: 'oneCell',
      });
    });
  }

  if (errors.length) {
    const es = wb.addWorksheet('Ошибки');
    es.columns = [{ header: 'Объект', key: 'project', width: 32 }, { header: 'Ошибка', key: 'error', width: 60 }];
    errors.forEach((e) => es.addRow(e));
    es.getRow(1).font = { bold: true };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------- фоновые задачи ----------
const jobs = new Map();
let counter = 0;
let queue = Promise.resolve(); // задачи идут строго одна за другой — лимит API общий

function pruneJobs() {
  const now = Date.now();
  for (const [id, j] of jobs) if (j.finishedAt && now - j.finishedAt > JOB_TTL_MS) jobs.delete(id);
}

const publicJob = (j) => ({
  id: j.id,
  status: j.status, // queued | running | done | error
  count: j.count,
  progress: j.progress,
  errors: j.errors,
  error: j.error || null,
  filename: j.filename || null,
  hasFile: !!j.buffer,
});

async function run(job, projects) {
  job.status = 'running';
  const rows = [];
  try {
    for (const project of projects) {
      job.progress.current = project.name;
      try {
        rows.push(...(await collectProject(project, job.silo, (step) => { job.progress.current = step; })));
      } catch (err) {
        job.errors.push({ project: project.name, error: err.message });
      }
      job.progress.done += 1;
    }
    if (job.errors.length === projects.length) throw new Error('PlanRadar не ответил ни по одному объекту');
    job.count = rows.length;
    if (rows.length) {
      job.buffer = await buildWorkbook(sortRows(rows), job.errors);
      job.filename = `Просроченные_замечания_PlanRadar_${todayAlmaty()}.xlsx`;
    }
    job.status = 'done';
  } catch (err) {
    job.status = 'error';
    job.error = err.message;
  } finally {
    job.progress.current = null;
    job.finishedAt = Date.now();
  }
}

// Запуск для конкретного человека. Повторный клик, пока его выгрузка ещё идёт,
// не плодит новую, а возвращает ту же.
function startJob(email) {
  if (!process.env.PLANRADAR_API_KEY) {
    throw Object.assign(new Error('Выгрузка недоступна: на сервере не настроен PlanRadar'), { status: 503 });
  }
  pruneJobs();
  const active = [...jobs.values()].find((j) => j.email === email && (j.status === 'queued' || j.status === 'running'));
  if (active) return active;

  // Те же объекты, что названы в сообщении о блокировке (overdueForEmail).
  const names = new Set(overdueForEmail(email).map((i) => i.project));
  const projects = loadProjects().filter((p) => names.has(p.name));
  const job = {
    id: `my${Date.now().toString(36)}${++counter}`,
    email,
    silo: siloForEmail(email), // корзина человека: '' — общая, иначе его особый отдел
    status: 'queued',
    count: 0,
    progress: { done: 0, total: projects.length, current: null },
    errors: [],
  };
  jobs.set(job.id, job);
  if (!projects.length) { // блокировки уже нет (замечания закрыли) — выгружать нечего
    job.status = 'done';
    job.finishedAt = Date.now();
    return job;
  }
  job.promise = queue = queue.then(() => run(job, projects));
  return job;
}

// Чужую задачу не отдаём — как будто её нет.
const ownJob = (id, email) => {
  const job = jobs.get(id);
  return job && job.email === email ? job : null;
};

// ---------- маршруты (любой вошедший пользователь, данные — только его) ----------
const router = express.Router();
router.use(requireUser);

router.post('/export', (req, res) => {
  try {
    res.status(202).json(publicJob(startJob(req.userEmail)));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/export/:id', (req, res) => {
  const job = ownJob(req.params.id, req.userEmail);
  if (!job) return res.status(404).json({ error: 'Выгрузка не найдена (возможно, устарела) — запустите заново' });
  res.json(publicJob(job));
});

router.get('/export/:id/file', (req, res) => {
  const job = ownJob(req.params.id, req.userEmail);
  if (!job || job.status !== 'done' || !job.buffer) return res.status(404).json({ error: 'Файл ещё не готов или устарел' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="planradar_overdue.xlsx"; filename*=UTF-8''${encodeURIComponent(job.filename)}`);
  res.send(job.buffer);
});

module.exports = { router, startJob, buildWorkbook, collectProject, ruDate, cache, ownJob };
