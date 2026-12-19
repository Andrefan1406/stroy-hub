import { fmtRequests, ageCap, buildDynamics, buildPlanFact, buildYearCompare, monthsBetween, presetRange, toggle } from "./concreteAnalyticsUtils";

test("presetRange: месяц, квартал, год и всё время", () => {
  expect(presetRange("month", "2026-12-18")).toEqual({ from: "2026-12-01", to: "2026-12-18" });
  expect(presetRange("quarter", "2026-11-05")).toEqual({ from: "2026-10-01", to: "2026-11-05" });
  expect(presetRange("quarter", "2026-02-05").from).toBe("2026-01-01");
  expect(presetRange("year", "2026-12-18").from).toBe("2026-01-01");
  expect(presetRange("all")).toEqual({ from: "", to: "" });
});

test("monthsBetween заполняет пропуски и переходит через год", () => {
  expect(monthsBetween("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
});

test("buildDynamics: накопление и нулевые месяцы в пропусках", () => {
  const rows = buildDynamics([
    { month: "2026-01", material: "Бетон", volume: 10 },
    { month: "2026-01", material: "Раствор", volume: 2 },
    { month: "2026-03", material: "Бетон", volume: 5 },
  ]);
  expect(rows.map((r) => r.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
  expect(rows.map((r) => r.cumulative)).toEqual([12, 12, 17]);
  expect(rows[1].total).toBe(0);
});

test("buildYearCompare: по ключу на год в каждом месяце", () => {
  const { years, rows } = buildYearCompare(buildDynamics([
    { month: "2025-03", material: "Бетон", volume: 4 },
    { month: "2026-03", material: "Бетон", volume: 9 },
  ]));
  expect(years).toEqual(["2025", "2026"]);
  expect(rows[2]).toMatchObject({ name: "мар", 2025: 4, 2026: 9 });
});

test("buildPlanFact: исполнение — за каждый месяц отдельно (факт / план)", () => {
  const rows = buildPlanFact([{ plan: 100, fact: 100 }, { plan: 100, fact: 50 }, { plan: 2246.6, fact: 2194.8 }, { plan: 0, fact: 5 }]);
  expect(rows.map((r) => r.percent)).toEqual([100, 50, 97.7, null]);   // месяц с недобором не поднимается выше 100% из-за соседних
});

test("ageCap: слишком высокий столбик не растягивает ось", () => {
  expect(ageCap([5, 78, 12])).toBe(40);
  expect(ageCap([5, 12, 18])).toBe(20);
  expect(ageCap([])).toBe(10);
});

test("toggle добавляет и убирает значение", () => {
  expect(toggle(["a"], "b")).toEqual(["a", "b"]);
  expect(toggle(["a", "b"], "a")).toEqual(["b"]);
});

test("fmtK: тысячи сокращаются до k", () => {
  const { fmtK } = require("./concreteAnalyticsUtils");
  expect(fmtK(224766)).toBe("224,8k");
  expect(fmtK(12000)).toBe("12k");
  expect(fmtK(999)).toBe("999");
  expect(fmtK(0)).toBe("0");
});

test("fmtRequests: склонение слова «заявка»", () => {
  const text = (n) => fmtRequests(n).replace(/\s/g, " ");
  expect(text(1)).toBe("1 заявка");
  expect(text(2)).toBe("2 заявки");
  expect(text(5)).toBe("5 заявок");
  expect(text(11)).toBe("11 заявок");
  expect(text(14)).toBe("14 заявок");
  expect(text(21)).toBe("21 заявка");
  expect(text(1313)).toBe("1 313 заявок");
  expect(text(0)).toBe("0 заявок");
});
