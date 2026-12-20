import React from "react";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import ConcreteAnalyticsPage from "./ConcreteAnalyticsPage";
import { fetchMyPermissions } from "../utils/accessApi";
import { fetchAnalytics, fetchAnalyticsObjects, fetchAnalyticsOptions } from "./concreteAnalyticsApi";

jest.mock("./concreteAnalyticsApi");
jest.mock("../utils/accessApi");
// В jest этого проекта react-router-dom не резолвится (ESM), странице нужен только useNavigate.
jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }), { virtual: true });

// В jsdom нет ResizeObserver, а recharts (ResponsiveContainer) без него падает.
global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

const dashboard = {
  totals: { concrete: { volume: 1000, requests: 10 }, mortar: { volume: 50, requests: 4 } },
  bestMonth: { month: "2026-08", volume: 400 },
  bestDay: { concrete: { date: "2026-07-21", volume: 1242.5, requests: 11 }, mortar: null },
  ratio: { plan: 1100, fact: 1050, percent: 95.5 },
  monthly: [
    { month: "2026-07", material: "Бетон", volume: 600, requests: 5 },
    { month: "2026-08", material: "Бетон", volume: 400, requests: 5 },
    { month: "2026-08", material: "Раствор", volume: 50, requests: 4 },
  ],
  planFact: [{ month: "2026-07", plan: 650, fact: 600 }, { month: "2026-08", plan: 450, fact: 450 }],
  rating: [
    { name: "Лицей", concrete: 700, mortar: 20, total: 720, requests: 6, share: 0.7, ageHours: 12.5 },
    { name: "Школа", concrete: 300, mortar: 30, total: 330, requests: 8, share: 0.3, ageHours: null },
  ],
  ratingAll: [
    { name: "Лицей", concrete: 700, mortar: 20, total: 720, requests: 6, share: 0.7, ageHours: 12.5 },
    { name: "Школа", concrete: 300, mortar: 30, total: 330, requests: 8, share: 0.3, ageHours: null },
    { name: "Депо", concrete: 1, mortar: 0, total: 1, requests: 1, share: 0.001, ageHours: 0 },
  ],
  submitHours: Array.from({ length: 24 }, (_, hour) => ({ hour, requests: hour === 9 ? 40 : hour === 14 ? 25 : 0 })),
  load: {
    days: [
      { date: "2026-07-20", volume: 300, requests: 5 },
      { date: "2026-07-21", volume: 1242.5, requests: 11 },
      { date: "2026-07-22", volume: 0, requests: 0 },
      { date: "2026-07-23", volume: 450, requests: 6 },
    ],
    threshold: 600, average: 664, record: { date: "2026-07-21", volume: 1242.5 }, overDays: 1, activeDays: 3,
  },
  near: {
    threshold: 600,
    days: [
      { date: "2026-12-20", requests: 3, objects: 2, planned: 810, typical: 400, percent: 203, over: true },
      { date: "2026-12-21", requests: 1, objects: 1, planned: 50, typical: 100, percent: 50, over: false },
      ...["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"].map((date) => ({ date, requests: 0, objects: 0, planned: 0, typical: 90, percent: null, over: false })),
    ],
  },
  shipWeekdays: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, volume: day === 3 ? 900 : 100, requests: 10 })),
  weekdayCompare: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, submitted: day === 2 ? 50 : day === 7 ? 5 : 20, planned: 30, shipped: day === 4 ? 70 : 10 })),
  submitWeekdays: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, requests: day === 2 ? 50 : day === 7 ? 5 : 20 })),
  unlinked: { volume: 25084, requests: 5 },
  structure: {
    categories: [{ key: "жилые дома", label: "Жилые дома", volume: 800 }, { key: "дороги", label: "Дороги", volume: 200 }],
    categoriesAll: [{ key: "жилые дома", label: "Жилые дома", volume: 800 }, { key: "дороги", label: "Дороги", volume: 150 }, { key: "брy", label: "БРУ", volume: 50 }],
    grades: [{ grade: "В 25", volume: 900 }], gradesAll: [{ grade: "В 25", volume: 900 }, { grade: "В 7,5", volume: 40 }], gradesMaterial: "Бетон",
  },
  age: {
    avgHours: 9.6, requests: 100, sameDayShare: 89.5,
    monthly: [{ month: "2026-01", hours: 78, requests: 5 }, { month: "2026-02", hours: 3, requests: 8 }],
    distribution: [{ bucket: 0, requests: 90 }, { bucket: 24, requests: 7 }, { bucket: 48, requests: 2 }, { bucket: 72, requests: 1 }, { bucket: 96, requests: 0 }, { bucket: 999, requests: 0 }],
  },
  open: {
    total: 2,
    rows: [{ name: "Склад", requests: 2, plan: 8 }],
    items: [
      { sheetRow: 12680, name: "Склад", material: "Бетон", grade: "В 25", position: "Плита", plan: 5, planned: "2026-12-15", submitted: "2026-12-14", responsible: "Иванов И.", overdueDays: 5 },
      { sheetRow: 12690, name: "Склад", material: "Раствор", grade: "М 100", position: null, plan: 3, planned: "2026-12-21", submitted: "2026-12-19", responsible: "Петров П.", overdueDays: 0 },
    ],
  },
};

beforeEach(() => {
  fetchMyPermissions.mockResolvedValue({ admin: true, permissions: ["concrete_analytics"] });
  fetchAnalyticsOptions.mockResolvedValue({
    objects: [{ name: "Лицей", requests: 6 }, { name: "Школа", requests: 8 }],
    categories: [{ key: "жилые дома", label: "Жилые дома" }],
    grades: [], dataStart: "2024-01-31", dataEnd: "2026-12-15",
  });
  fetchAnalytics.mockResolvedValue(dashboard);
  fetchAnalyticsObjects.mockResolvedValue([{ name: "Лицей", requests: 6 }, { name: "Школа", requests: 8 }]);
});

const renderPage = () => render(<ConcreteAnalyticsPage />);

test("показывает плитки, рейтинг и возраст по данным сервера", async () => {
  renderPage();
  expect(await screen.findByText("Лицей")).toBeInTheDocument();
  expect(screen.getByText(/95,5%/)).toBeInTheDocument();
  expect(screen.getByText(/9,6 ч/)).toBeInTheDocument();
  expect(screen.getByText(/89,5% — выполнены день в день/)).toBeInTheDocument();
  expect(screen.getByText(/Без привязки к объекту/)).toBeInTheDocument();
  expect(screen.getByText("Склад")).toBeInTheDocument();
});

test("структура: у каждой категории объём в м³ и процент, в центре кольца итог", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.getByText("800 м³")).toBeInTheDocument();
  expect(screen.getByText("200 м³")).toBeInTheDocument();
  expect(screen.getByText("80%")).toBeInTheDocument();
  expect(screen.getByText("м³ всего")).toBeInTheDocument();
  expect(screen.getByText("1k")).toBeInTheDocument();
});

test("клик по объекту в рейтинге добавляет его в фильтр и перезапрашивает данные", async () => {
  renderPage();
  fireEvent.click(await screen.findByText("Школа"));
  await waitFor(() => expect(fetchAnalytics).toHaveBeenLastCalledWith(expect.objectContaining({ objects: ["Школа"] })));
});

test("переключение «План» и материала уходит в запрос", async () => {
  renderPage();
  await screen.findByText("Лицей");
  fireEvent.click(screen.getByRole("button", { name: "План" }));
  await waitFor(() => expect(fetchAnalytics).toHaveBeenLastCalledWith(expect.objectContaining({ metric: "plan" })));
  fireEvent.click(screen.getByRole("button", { name: "Раствор" }));
  await waitFor(() => expect(fetchAnalytics).toHaveBeenLastCalledWith(expect.objectContaining({ material: "mortar" })));
});

test("клик по категории добавляет чип-фильтр, который можно убрать", async () => {
  renderPage();
  const row = await screen.findByText("Дороги");
  fireEvent.click(row);
  await waitFor(() => expect(fetchAnalytics).toHaveBeenLastCalledWith(expect.objectContaining({ categories: ["дороги"] })));
  expect(await screen.findByText(/Категория:/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Сбросить"));
  await waitFor(() => expect(fetchAnalytics).toHaveBeenLastCalledWith(expect.objectContaining({ categories: [] })));
});

test("ошибка сервера показывается, страница не падает", async () => {
  fetchAnalytics.mockRejectedValue(new Error("Доступ только для администратора"));
  renderPage();
  expect(await screen.findByText("Доступ только для администратора")).toBeInTheDocument();
});

test("при смене периода список объектов перезапрашивается; выбранный объект без данных помечается", async () => {
  renderPage();
  fireEvent.click(await screen.findByText("Школа"));
  fetchAnalyticsObjects.mockResolvedValue([{ name: "Лицей", requests: 6 }]);
  fireEvent.click(screen.getByText("Месяц"));
  await waitFor(() => expect(fetchAnalyticsObjects).toHaveBeenLastCalledWith(expect.objectContaining({ period: "month" })));
  expect(fetchAnalyticsObjects.mock.calls.at(-1)[0]).not.toHaveProperty("objects");
  expect(await screen.findByText(/Школа · нет данных/)).toBeInTheDocument();
});

test("график разворачивается на весь экран: больше данных и таблица, закрывается кнопкой и Esc", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Депо")).toBeNull();                  // в обычном виде — только топ рейтинга
  fireEvent.click(screen.getByLabelText("Развернуть: 2 · Рейтинг объектов"));
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Депо");                       // в развёрнутом — все объекты
  expect(screen.getByText("Скачать Excel")).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Свернуть"));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByLabelText("Развернуть: 1 · Динамика по месяцам"));
  expect(screen.getByRole("dialog")).toHaveTextContent("Накоплено, м³");   // таблица под графиком
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("развёрнутая структура показывает все категории без «Прочих» и все марки", async () => {
  renderPage();
  await screen.findByText("Дороги");
  fireEvent.click(screen.getByLabelText("Развернуть: 3 · Структура"));
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("БРУ");
  expect(dialog).toHaveTextContent("В 7,5");
});

test("клавиатура: категории и марки переключаются Enter и пробелом", async () => {
  renderPage();
  await screen.findByText("Дороги");
  fireEvent.keyDown(screen.getByRole("button", { name: /Дороги/ }), { key: "Enter" });
  await waitFor(() => expect(fetchAnalytics).toHaveBeenLastCalledWith(expect.objectContaining({ categories: ["дороги"] })));
  fireEvent.keyDown(screen.getByRole("button", { name: /^В 25/ }), { key: " " });
  await waitFor(() => expect(fetchAnalytics).toHaveBeenLastCalledWith(expect.objectContaining({ grades: ["В 25"] })));
});

test("окно развёртывания: фокус уходит в окно, Tab не выходит за его пределы, после закрытия фокус возвращается на кнопку, клик по фону закрывает", async () => {
  renderPage();
  await screen.findByText("Дороги");
  const trigger = screen.getByLabelText("Развернуть: 2 · Рейтинг объектов");
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog");
  expect(screen.getByTestId("ca-panel")).toHaveFocus();
  const focusable = [...within(dialog).getAllByRole("button")];
  focusable[focusable.length - 1].focus();
  fireEvent.keyDown(document, { key: "Tab" });
  expect(focusable[0]).toHaveFocus();                       // с последнего — снова на первый
  fireEvent.mouseDown(dialog);                                             // клик по затемнению
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveFocus();
});

test("у графиков есть текстовое описание", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.getAllByRole("img").some((el) => /Динамика по месяцам/.test(el.getAttribute("aria-label")))).toBe(true);
});

test("график «Заявки по часам подачи»: 24 часа, в развёрнутом виде таблица с долей", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.getByText("6 · Заявки по часам подачи")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: /Заявки по часам подачи.*всего 65.*в 09:00 — 40/ })).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Развернуть: 6 · Заявки по часам подачи"));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getAllByRole("row")).toHaveLength(25);          // шапка + 24 часа
  expect(dialog).toHaveTextContent("09:00");
  expect(dialog).toHaveTextContent("61,5");                              // 40 из 65
});

test("график 8: заявки по дням недели — подача, плановая дата и отгрузка, в развёрнутом виде таблица", async () => {
  renderPage();
  await screen.findByText("Дороги");
  const title = "8 · Заявки по дням недели: подача, плановая дата, отгрузка";
  expect(screen.getByText(title)).toBeInTheDocument();
  expect(screen.getByRole("img", { name: /Подача заявки: всего 155, больше всего во вторник — 50; Плановая дата: всего 210.*Отгрузка: всего 130, больше всего в четверг — 70/ })).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(`Развернуть: ${title}`));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getAllByRole("row")).toHaveLength(8);           // шапка + 7 дней
  expect(dialog).toHaveTextContent("Воскресенье");
  expect(dialog).toHaveTextContent("Плановая дата");
});

test("плитки «Рекорд за день»: объём, дата и число заявок; нет данных — прочерк", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.getByText("Рекорд за день, бетон")).toBeInTheDocument();
  expect(screen.getAllByText("1 243 м³")).toHaveLength(2);                // плитка рекорда и сводка графика 9
  expect(screen.getByText("21.07.2026 · 11 заявок")).toBeInTheDocument();
  expect(screen.getByText("Рекорд за день, раствор")).toBeInTheDocument();
  expect(screen.getByText("нет данных")).toBeInTheDocument();
});

test("подписи без сокращений: «заявка/заявки/заявок», рекордный месяц называет материал", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.getByText("Рекордный месяц, бетон + раствор")).toBeInTheDocument();
  expect(screen.queryByText(/зая\./)).toBeNull();
  fireEvent.click(screen.getByText("Раствор", { selector: "button" }));
  expect(await screen.findByText("Рекордный месяц, раствор")).toBeInTheDocument();
});

test("график «Объём отгрузки по дням недели» показан и описывает пик", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.getByText("7 · Объём отгрузки по дням недели")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: /Объём отгрузки по дням недели: всего 1\s?500 м³, больше всего в среду — 900 м³/ })).toBeInTheDocument();
});

test("график 8: переключатель «по цветам» группирует столбики по виду, описание остаётся", async () => {
  renderPage();
  await screen.findByText("Дороги");
  const byDay = screen.getByRole("button", { name: "по дням недели" });
  const byKind = screen.getByRole("button", { name: "по цветам" });
  expect(byDay).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(byKind);
  expect(byKind).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Яркий столбик — пик")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: /Подача заявки: всего 155/ })).toBeInTheDocument();
  fireEvent.click(byDay);
  expect(screen.queryByText("Яркий столбик — пик")).toBeNull();
});

test("«Ожидают исполнения»: в развёрнутом виде список заявок, просроченные выделены и посчитаны", async () => {
  renderPage();
  await screen.findByText("Дороги");
  fireEvent.click(screen.getByLabelText("Развернуть: Ожидают исполнения"));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getAllByRole("row")).toHaveLength(3);            // шапка + 2 заявки
  expect(dialog).toHaveTextContent("Просрочено: 1");
  expect(dialog).toHaveTextContent("Просрочена на 5 дн.");
  expect(dialog).toHaveTextContent("В срок");
  expect(dialog).toHaveTextContent("12680");                              // номер строки без разделителя тысяч
  expect(dialog).toHaveTextContent("Иванов И.");
});

test("график 9: загрузка по дням — сводка, описание и таблица с перегрузом в развёрнутом виде", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.getByText("9 · Загрузка по дням")).toBeInTheDocument();
  expect(screen.getByText("порог перегруза (90-й перцентиль)")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: /Загрузка по дням: 3 дней с отгрузкой, средний день 664 м³, порог перегруза 600 м³, дней выше порога 1, рекорд 1\s?243 м³ 21\.07\.2026/ })).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Развернуть: 9 · Загрузка по дням"));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getAllByRole("row")).toHaveLength(4);            // шапка + 3 дня с отгрузкой (нулевой пропущен)
  expect(dialog).toHaveTextContent("Вторник");
  expect(dialog).toHaveTextContent("Перегруз");
  expect(dialog).toHaveTextContent("207");                                // 1242,5 / 600
});

test("график 10: ближайшие дни — перегруз, в норме и «заявок ещё нет»", async () => {
  renderPage();
  await screen.findByText("Дороги");
  expect(screen.getByText("10 · Ближайшие дни: что уже заявлено")).toBeInTheDocument();
  expect(screen.getByText("Вс, 20.12")).toBeInTheDocument();
  expect(screen.getByText("Перегруз")).toBeInTheDocument();
  expect(screen.getByText("В норме")).toBeInTheDocument();
  expect(screen.getAllByText("заявок ещё нет")).toHaveLength(6);
  expect(screen.getByText("203%")).toBeInTheDocument();
  expect(screen.getByText(/600 м³ — 90-й перцентиль за последние 365 дней/)).toBeInTheDocument();
});
