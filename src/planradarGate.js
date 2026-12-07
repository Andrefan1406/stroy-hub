// Блокировка заявок на технику и бетон из-за просроченных замечаний в
// PlanRadar (server/planradar.js): за сотрудником закреплены объекты
// (справочник в админке /admin/planradar-people), и пока по ним есть незакрытые
// замечания, срок которых истёк три дня назад и раньше, подать заявку
// нельзя. Для email без закреплённых объектов — blocked:false. Как и
// остальные gate-модули, при сбое сети/бэкенда страницу не блокируем.
import { getAuth } from 'firebase/auth';

const API_URL = process.env.REACT_APP_CONCRETE_CHAT_API_URL || 'http://localhost:4000';

// Строка одного объекта. У особых отделов (ОГЭ, Фасад, ОВ ВК — своя блокировка
// внутри объекта) перед названием стоит отдел: «ОГЭ: Спорт 2 — 3 шт.».
export const planradarItemText = (i) => `${i.department ? `${i.department}: ` : ''}${i.project} — ${i.count} шт.`;

// items: [{ project, count, department? }] -> «Жилой дом поз.63 — 5 шт., Лицей — 2 шт.»
export const planradarBlockMessage = (items) =>
  `Подача заявок недоступна: есть не закрытые замечания в PlanRadar, срок которых истёк более трёх дней назад — ${items
    .map(planradarItemText)
    .join(', ')}.`;

// ---- Выгрузка своих просроченных замечаний в Excel (кнопка в предупреждении) ----
// Бэкенд сам определяет, чьи объекты выгружать, по Firebase-токену, поэтому
// запросы идут с Authorization, а email параметром не передаётся.
async function overdueRequest(path, options = {}) {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Не авторизован');
  const res = await fetch(`${API_URL}/api/planradar/my-overdue${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${await user.getIdToken()}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Ошибка сервера (HTTP ${res.status})`);
  }
  return res;
}

// Задача: { id, status: queued|running|done|error, count, progress, errors, error, filename, hasFile }.
export async function startOverdueExport() {
  return (await overdueRequest('/export', { method: 'POST' })).json();
}

export async function fetchOverdueExport(id) {
  return (await overdueRequest(`/export/${encodeURIComponent(id)}`)).json();
}

// Готовый файл отдаётся с токеном, поэтому не ссылкой, а через blob.
export async function downloadOverdueExport(id, filename) {
  const blob = await (await overdueRequest(`/export/${encodeURIComponent(id)}/file`)).blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'planradar_overdue.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function fetchPlanradarBlock() {
  const email = getAuth().currentUser?.email;
  if (!email) return { blocked: false, items: [] };

  const params = new URLSearchParams({ email });
  const res = await fetch(`${API_URL}/api/planradar/check?${params.toString()}`);
  const data = await res.json();
  return { blocked: !!data.blocked, items: data.items || [] };
}
