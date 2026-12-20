import { PLANRADAR_REPORT_EMAILS, restrictedHome } from "./restrictedAccess";

test("v.titarenko больше не ограничен одной страницей, но видит выгрузку замечаний", () => {
  expect(restrictedHome("v.titarenko@vkdevgroup.kz")).toBeNull();
  expect(restrictedHome("V.Titarenko@vkdevgroup.kz")).toBeNull();
  expect(PLANRADAR_REPORT_EMAILS).toContain("v.titarenko@vkdevgroup.kz");
});

test("rabdrakhmanov по-прежнему ограничен выгрузкой замечаний", () => {
  expect(restrictedHome("rabdrakhmanov@kazmintech.com")).toBe("/admin/planradar-export");
  expect(restrictedHome("someone@example.com")).toBeNull();
  expect(PLANRADAR_REPORT_EMAILS).toContain("rabdrakhmanov@kazmintech.com");
});
