import React from "react";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import ConcreteAnalyticsPage from "./ConcreteAnalyticsPage";
import { fetchAnalytics, fetchAnalyticsObjects, fetchAnalyticsOptions } from "./concreteAnalyticsApi";

jest.mock("./concreteAnalyticsApi");
// В jest этого проекта react-router-dom не резолвится (ESM), странице нужен только useNavigate.
jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }), { virtual: true });

// В jsdom нет ResizeObserver, а recharts (ResponsiveContainer) без него падает.
global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

const dashboard = {
  totals: { concrete: { volume: 1000, requests: 10 }, mortar: { volume: 50, requests: 4 } },
  bestMonth: { month: "2026-08", volume: 400 },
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
  open: { total: 1, rows: [{ name: "Склад", requests: 1, plan: 3 }] },
};

beforeEach(() => {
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
