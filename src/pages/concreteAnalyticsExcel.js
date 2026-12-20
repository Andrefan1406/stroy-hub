// Выгрузка таблицы графика дашборда в .xlsx: лист «Данные» и лист «Графики» с настоящими (редактируемыми) диаграммами.
// Столбцы и линия — всегда отдельные диаграммы: Numbers не умеет смешивать их в одной.
// Данные пишет SheetJS, диаграммы дописываются в готовый файл как части OOXML (drawing + chart) через JSZip —
// SheetJS в бесплатной версии диаграммы не умеет.
import * as XLSX from "xlsx";
import JSZip from "jszip";

const SHEET = "Данные";
const CHARTS_SHEET = "Графики";
const NS_C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PALETTE = ["2F6FB0", "E8892B", "5F9BD1", "8FC0E6", "F3B36B", "9AA5B8", "C9D0DB", "7B5EA7", "1F9D6B", "C0392B"];

const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// 0 → A, 25 → Z, 26 → AA
export const colName = (i) => {
  let n = i + 1, out = "";
  while (n > 0) { const m = (n - 1) % 26; out = String.fromCharCode(65 + m) + out; n = Math.floor((n - 1) / 26); }
  return out;
};
// Диапазон колонки col в строках данных [from, to] (0-based от первой строки данных; в листе она — вторая).
const range = (col, from, to) => `'${SHEET}'!$${colName(col)}$${from + 2}:$${colName(col)}$${to + 2}`;
const cell = (col) => `'${SHEET}'!$${colName(col)}$1`;

const fill = (color) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
const textProps = (sz = 900, bold = false) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}" b="${bold ? 1 : 0}"/></a:pPr><a:endParaRPr lang="ru-RU"/></a:p></c:txPr>`;

// Кэш значений внутри диаграммы: Excel пересчитывает его по ссылкам сам, а Numbers, Google Таблицы и
// предпросмотр читают только кэш.
const strCache = (values) => `<c:strCache><c:ptCount val="${values.length}"/>${values.map((v, k) => `<c:pt idx="${k}"><c:v>${esc(v ?? "")}</c:v></c:pt>`).join("")}</c:strCache>`;
const numCache = (values) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, k) => (typeof v === "number" ? `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>` : "")).join("")}</c:numCache>`;

function seriesXml(ser, i, spec, kind) {
  const from = spec.from ?? 0, to = spec.to;
  const slice = (col) => (spec.rows || []).slice(from, to + 1).map((r) => r[col]);
  const color = ser.color || PALETTE[i % PALETTE.length];
  const head = `<c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${esc(cell(ser.col))}</c:f>${strCache([(spec.head || [])[ser.col]])}</c:strRef></c:tx>`;
  const cat = `<c:cat><c:strRef><c:f>${esc(range(spec.cat ?? 0, from, to))}</c:f>${strCache(slice(spec.cat ?? 0))}</c:strRef></c:cat>`;
  const val = `<c:val><c:numRef><c:f>${esc(range(ser.col, from, to))}</c:f>${numCache(slice(ser.col))}</c:numRef></c:val>`;
  if (kind === "line") {
    return `<c:ser>${head}<c:spPr><a:ln w="28575" cap="rnd">${fill(color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>${cat}${val}<c:smooth val="0"/></c:ser>`;
  }
  if (kind === "doughnut") {
    const points = Array.from({ length: to - from + 1 }, (_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr>${fill(PALETTE[k % PALETTE.length])}</c:spPr></c:dPt>`).join("");
    const labels = `<c:dLbls><c:spPr><a:noFill/></c:spPr>${textProps(900, true)}<c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="1"/></c:dLbls>`;
    return `<c:ser>${head}${points}${labels}${cat}${val}</c:ser>`;
  }
  const labels = spec.labels
    ? `<c:dLbls><c:spPr><a:noFill/></c:spPr>${textProps(800)}<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`
    : "";
  return `<c:ser>${head}<c:spPr>${fill(color)}</c:spPr><c:invertIfNegative val="0"/>${labels}${cat}${val}</c:ser>`;
}

const catAxis = (id, cross, { horizontal, hidden, reverse }) => `<c:catAx><c:axId val="${id}"/><c:scaling><c:orientation val="${reverse ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="${hidden ? 1 : 0}"/><c:axPos val="${horizontal ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${textProps(900)}<c:crossAx val="${cross}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`;
const valAxis = (id, cross, { horizontal, secondary, grid, format, reverse }) => `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${secondary ? "r" : horizontal ? "b" : "l"}"/>${grid ? '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E6E9EF"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>' : ""}<c:numFmt formatCode="${esc(format || "#,##0")}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${textProps(900)}<c:crossAx val="${cross}"/><c:crosses val="${secondary || reverse ? "max" : "autoZero"}"/><c:crossBetween val="between"/></c:valAx>`;

// Одна диаграмма. spec: { title, kind: "column" | "bar" | "doughnut", stacked, cat, from, to, labels,
// series: [{ col, type?: "bar" | "line", secondary?, color? }], format?, secondaryFormat? }
export function chartXml(spec) {
  const series = spec.series;
  let plot;
  if (spec.kind === "doughnut") {
    plot = `<c:doughnutChart><c:varyColors val="1"/>${seriesXml(series[0], 0, spec, "doughnut")}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`;
  } else {
    const horizontal = spec.kind === "bar";
    const bars = series.map((s, i) => ({ s, i })).filter(({ s }) => (s.type || "bar") === "bar" && !s.secondary);
    const secBars = series.map((s, i) => ({ s, i })).filter(({ s }) => (s.type || "bar") === "bar" && s.secondary);
    const lines = series.map((s, i) => ({ s, i })).filter(({ s }) => s.type === "line" && !s.secondary);
    const secLines = series.map((s, i) => ({ s, i })).filter(({ s }) => s.type === "line" && s.secondary);
    const hasSecondary = secBars.length + secLines.length > 0;
    const barBlock = (list, ax1, ax2) => (list.length
      ? `<c:barChart><c:barDir val="${horizontal ? "bar" : "col"}"/><c:grouping val="${spec.stacked ? "stacked" : "clustered"}"/><c:varyColors val="0"/>${list.map(({ s, i }) => seriesXml(s, i, spec, "bar")).join("")}<c:gapWidth val="${spec.stacked ? 40 : 80}"/>${spec.stacked ? '<c:overlap val="100"/>' : ""}<c:axId val="${ax1}"/><c:axId val="${ax2}"/></c:barChart>`
      : "");
    const lineBlock = (list, ax1, ax2) => (list.length
      ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${list.map(({ s, i }) => seriesXml(s, i, spec, "line")).join("")}<c:marker val="1"/><c:axId val="${ax1}"/><c:axId val="${ax2}"/></c:lineChart>`
      : "");
    const primary = barBlock(bars, 111, 112) + lineBlock(lines, 111, 112);
    const secondary = barBlock(secBars, 113, 114) + lineBlock(secLines, 113, 114);
    const axes = catAxis(111, 112, { horizontal, reverse: horizontal })
      + valAxis(112, 111, { horizontal, grid: true, format: spec.format, reverse: horizontal })
      + (hasSecondary ? catAxis(113, 114, { hidden: true }) + valAxis(114, 113, { secondary: true, format: spec.secondaryFormat }) : "");
    plot = primary + secondary + axes;
  }
  const title = `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1300" b="1"/></a:pPr><a:r><a:rPr lang="ru-RU" sz="1300" b="1"/><a:t>${esc(spec.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:roundedCorners val="0"/>`
    + `<c:chart>${title}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}</c:plotArea>`
    + `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${textProps(900)}</c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`
    + `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="6350"><a:solidFill><a:srgbClr val="D5DAE3"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}

function drawingXml(anchors) {
  const frames = anchors.map((a, i) => `<xdr:twoCellAnchor><xdr:from><xdr:col>${a.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${a.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${a.col + a.width}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${a.row + a.height}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Диаграмма ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" xmlns:r="${NS_R}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS_A}">${frames}</xdr:wsDr>`;
}

const relsXml = (items) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join("")}</Relationships>`;

// Собирает .xlsx: лист «Данные» + лист «Графики» (диаграммы друг под другом, ссылки на «Данные»). Возвращает Uint8Array.
export async function buildWorkbook(head, rows, charts = []) {
  const sheet = XLSX.utils.aoa_to_sheet([head, ...rows]);
  sheet["!cols"] = head.map((h, i) => ({ wch: Math.min(60, Math.max(String(h).length, ...rows.map((r) => String(r[i] ?? "").length)) + 2) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, SHEET);
  if (charts.length) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[`Диаграммы построены по данным листа «${SHEET}»`]]), CHARTS_SHEET);
  const data = XLSX.write(book, { bookType: "xlsx", type: "array" });
  if (!charts.length) return new Uint8Array(data);

  const zip = await JSZip.loadAsync(data);
  const WIDTH = 16, HEIGHT = 24;
  const anchors = charts.map((c, i) => ({ col: 0, row: 2 + i * (HEIGHT + 1), width: c.width || WIDTH, height: c.height || HEIGHT }));
  charts.forEach((c, i) => zip.file(`xl/charts/chart${i + 1}.xml`, chartXml({ ...c, head, rows })));
  zip.file("xl/drawings/drawing1.xml", drawingXml(anchors));
  zip.file("xl/drawings/_rels/drawing1.xml.rels", relsXml(charts.map((_, i) => [`rId${i + 1}`, "chart", `../charts/chart${i + 1}.xml`])));
  zip.file("xl/worksheets/_rels/sheet2.xml.rels", relsXml([["rId1", "drawing", "../drawings/drawing1.xml"]]));

  const sheetXml = await zip.file("xl/worksheets/sheet2.xml").async("string");
  // По схеме <drawing> идёт после ignoredErrors и до legacyDrawing/tableParts/extLst.
  const withDrawing = sheetXml.includes("</ignoredErrors>") ? sheetXml.replace("</ignoredErrors>", '</ignoredErrors><drawing r:id="rId1"/>') : sheetXml.replace("</worksheet>", '<drawing r:id="rId1"/></worksheet>');
  zip.file("xl/worksheets/sheet2.xml", withDrawing);

  const types = await zip.file("[Content_Types].xml").async("string");
  const overrides = '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>'
    + charts.map((_, i) => `<Override PartName="/xl/charts/chart${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join("");
  zip.file("[Content_Types].xml", types.replace("</Types>", `${overrides}</Types>`));
  return zip.generateAsync({ type: "uint8array" });
}

export async function downloadExcel(name, head, rows, charts) {
  const bytes = await buildWorkbook(head, rows, charts);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
