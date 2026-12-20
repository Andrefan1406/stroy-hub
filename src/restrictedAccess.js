// Пользователи с доступом только к одной странице: после входа (и при попытке открыть любой другой
// адрес) их сразу перенаправляет на «домашнюю» страницу, см. components/RestrictedUserGate.jsx.
// Клиентское ограничение — только UX, как и AdminRoute: админ-эндпоинты сервера по-прежнему проверяют
// Firebase ID-токен и список разрешённых адресов (server/planradarExport.js).
export const PLANRADAR_REPORT_PATH = "/admin/planradar-export";

// email (строчными) → единственная доступная страница
export const RESTRICTED_USERS = {
  "rabdrakhmanov@kazmintech.com": PLANRADAR_REPORT_PATH,
};

export const restrictedHome = (email) => RESTRICTED_USERS[(email || "").toLowerCase()] || null;
// Кому открыта страница выгрузки замечаний PlanRadar: ограниченные пользователи (у них она единственная)
// и сотрудники с полным доступом к сайту (v.titarenko — сняли ограничение 2026-12-20; сервер — planradarExport.js).
export const PLANRADAR_REPORT_EMAILS = [...Object.keys(RESTRICTED_USERS), "v.titarenko@vkdevgroup.kz"];
