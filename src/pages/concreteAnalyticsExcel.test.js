import JSZip from "jszip";
import { buildWorkbook, chartXml, colName } from "./concreteAnalyticsExcel";

const head = ["Месяц", "Бетон, м³", "Раствор, м³", "Всего, м³", "Накоплено, м³"];
const rows = [["январь 2026", 100, 10, 110, 110], ["февраль 2026", 200, 20, 220, 330], ["март 2026", 150, null, 150, 480]];
const charts = [
  { title: "Динамика & <тест>", kind: "column", stacked: true, from: 0, to: 2, series: [{ col: 1 }, { col: 2 }, { col: 4, type: "line", secondary: true }] },
  { title: "Кольцо", kind: "doughnut", cat: 0, from: 0, to: 2, series: [{ col: 3 }] },
  { title: "Горизонтальные", kind: "bar", stacked: true, from: 0, to: 2, series: [{ col: 1 }, { col: 2 }] },
];

const parse = (xml) => {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
  return doc;
};

test("colName: номера колонок в буквы", () => {
  expect([0, 25, 26, 27, 701].map(colName)).toEqual(["A", "Z", "AA", "AB", "ZZ"]);
});

test("xlsx содержит лист с данными и диаграммы со ссылками на него", async () => {
  const bytes = await buildWorkbook(head, rows, charts);
  const zip = await JSZip.loadAsync(bytes);
  for (const f of ["xl/charts/chart1.xml", "xl/charts/chart2.xml", "xl/charts/chart3.xml", "xl/drawings/drawing1.xml", "xl/drawings/_rels/drawing1.xml.rels", "xl/worksheets/_rels/sheet2.xml.rels"]) {
    expect(zip.file(f)).not.toBeNull();
    parse(await zip.file(f).async("string"));
  }
  // данные на первом листе, диаграммы — на втором
  const workbook = await zip.file("xl/workbook.xml").async("string");
  expect(workbook).toMatch(/<sheet name="Данные" sheetId="1"[\s\S]*<sheet name="Графики" sheetId="2"/);
  const dataSheet = await zip.file("xl/worksheets/sheet1.xml").async("string");
  expect(dataSheet).not.toContain("<drawing");
  const sheet = await zip.file("xl/worksheets/sheet2.xml").async("string");
  parse(sheet);
  expect(sheet).toContain('<drawing r:id="rId1"/>');
  expect(sheet.indexOf("</ignoredErrors>")).toBeLessThan(sheet.indexOf("<drawing"));
  const types = await zip.file("[Content_Types].xml").async("string");
  expect(types).toContain("/xl/charts/chart3.xml");
  expect(types).toContain("/xl/drawings/drawing1.xml");
  const chart1 = await zip.file("xl/charts/chart1.xml").async("string");
  expect(chart1).toContain("'Данные'!$B$2:$B$4");          // бетон, строки данных 2–4
  expect(chart1).toContain("'Данные'!$E$1");               // имя ряда — заголовок колонки
  expect(chart1).toContain("&amp; &lt;тест&gt;");          // заголовок экранирован
  expect(chart1).toContain('<c:grouping val="stacked"/>');
  expect(chart1).toContain("<c:lineChart>");
  expect(chart1.match(/<c:valAx>/g)).toHaveLength(2);       // вторая ось у линии
  expect(await zip.file("xl/charts/chart2.xml").async("string")).toContain("<c:doughnutChart>");
  expect(await zip.file("xl/charts/chart3.xml").async("string")).toContain('<c:barDir val="bar"/>');
});

test("без диаграмм получается обычный xlsx", async () => {
  const zip = await JSZip.loadAsync(await buildWorkbook(head, rows, []));
  expect(zip.file("xl/charts/chart1.xml")).toBeNull();
});

test("chartXml: все теги закрыты у простой столбчатой диаграммы", () => {
  parse(chartXml({ title: "x", kind: "column", from: 0, to: 1, series: [{ col: 1 }] }));
});
