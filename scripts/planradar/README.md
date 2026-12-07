# Скрипты PlanRadar

Работают с API PlanRadar (`https://www.planradar.com/api`). Ключи — из `.env` в корне
проекта: `PLANRADAR_API_KEY`, `PLANRADAR_CUSTOMER_ID`. Объект (проект) в `.env` не
задаётся: список объектов скрипты берут из PlanRadar, объект выбирается при запуске. Лимит API — 30 запросов в минуту, скрипты делают паузы сами.
Нужны пакеты `requests` и `openpyxl` (`pip install requests openpyxl`).

| Файл | Что делает |
|---|---|
| `projects.json` | **Только первичное заполнение.** Сервер один раз (при первом запуске с пустым справочником) перенёс отсюда в базу, кто из сотрудников за какими объектами закреплён. Дальше справочник правится в админке «Сотрудники PlanRadar» (`/admin/planradar-people`), а этот файл не читается — правки в нём ни на что не влияют |
| `open_tickets.py` | Выгружает просроченные незакрытые замечания объекта в `output/overdue_tickets_<id>.xlsx` и `.json` |
| `common.py` | Общее: чтение `.env`, запросы к API, поиск объекта по списку из PlanRadar |

```
python scripts/planradar/open_tickets.py "Хоккейный модуль"   # название, его часть или id
python scripts/planradar/open_tickets.py                      # без аргумента — список объектов
```

Папка `output/` в `.gitignore` — это данные компании.
