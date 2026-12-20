import React from "react";
import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import AccessRolesAdminPage from "./AccessRolesAdminPage";
import * as api from "../utils/accessApi";

jest.mock("../utils/accessApi");
jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }), { virtual: true });

const PERMISSIONS = [{ key: "concrete_analytics", title: "Аналитика по бетону и раствору" }];
const data = (roles) => ({ roles, permissions: PERMISSIONS });

beforeEach(() => {
  jest.resetAllMocks();
  api.fetchRoles.mockResolvedValue(data([
    { id: 1, name: "ПТО", members: ["ivan@example.com"], permissions: ["concrete_analytics"] },
    { id: 2, name: "Прорабы", members: [], permissions: [] },
  ]));
  api.createRole.mockResolvedValue({ id: 3 });
  api.saveRolePermissions.mockResolvedValue({ ok: true });
  api.addRoleMember.mockResolvedValue({ ok: true });
  api.removeRoleMember.mockResolvedValue({ ok: true });
  api.deleteRole.mockResolvedValue({ ok: true });
});

test("показывает роли, людей и права", async () => {
  render(<AccessRolesAdminPage />);
  const pto = await screen.findByRole("region", { name: "Роль ПТО" });
  expect(within(pto).getByText("ivan@example.com")).toBeInTheDocument();
  expect(within(pto).getByRole("checkbox", { name: "Аналитика по бетону и раствору" })).toBeChecked();
  const foremen = screen.getByRole("region", { name: "Роль Прорабы" });
  expect(within(foremen).getByRole("checkbox", { name: "Аналитика по бетону и раствору" })).not.toBeChecked();
  expect(within(foremen).getByText("Никого нет")).toBeInTheDocument();
});

test("галочка права сохраняет права роли целиком", async () => {
  render(<AccessRolesAdminPage />);
  const foremen = await screen.findByRole("region", { name: "Роль Прорабы" });
  fireEvent.click(within(foremen).getByRole("checkbox", { name: "Аналитика по бетону и раствору" }));
  await waitFor(() => expect(api.saveRolePermissions).toHaveBeenCalledWith(2, ["concrete_analytics"]));
  const pto = screen.getByRole("region", { name: "Роль ПТО" });
  fireEvent.click(within(pto).getByRole("checkbox", { name: "Аналитика по бетону и раствору" }));
  await waitFor(() => expect(api.saveRolePermissions).toHaveBeenCalledWith(1, []));
});

test("создание роли, добавление и удаление email", async () => {
  render(<AccessRolesAdminPage />);
  const pto = await screen.findByRole("region", { name: "Роль ПТО" });
  fireEvent.change(screen.getByLabelText("Название новой роли"), { target: { value: " Узел " } });
  fireEvent.click(screen.getByRole("button", { name: "Создать роль" }));
  await waitFor(() => expect(api.createRole).toHaveBeenCalledWith("Узел"));

  fireEvent.change(within(pto).getByLabelText("Добавить email в роль ПТО"), { target: { value: "petr@example.com" } });
  fireEvent.click(within(pto).getByRole("button", { name: "Добавить" }));
  await waitFor(() => expect(api.addRoleMember).toHaveBeenCalledWith(1, "petr@example.com"));

  fireEvent.click(within(pto).getByRole("button", { name: "Убрать ivan@example.com из роли ПТО" }));
  await waitFor(() => expect(api.removeRoleMember).toHaveBeenCalledWith(1, "ivan@example.com"));
});

test("удаление роли — только после подтверждения; ошибка сервера показывается", async () => {
  jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<AccessRolesAdminPage />);
  const pto = await screen.findByRole("region", { name: "Роль ПТО" });
  fireEvent.click(within(pto).getByRole("button", { name: "Удалить роль ПТО" }));
  expect(api.deleteRole).not.toHaveBeenCalled();
  fireEvent.click(within(pto).getByRole("button", { name: "Удалить роль ПТО" }));
  await waitFor(() => expect(api.deleteRole).toHaveBeenCalledWith(1));

  api.createRole.mockRejectedValueOnce(new Error("Роль с таким названием уже есть"));
  fireEvent.change(screen.getByLabelText("Название новой роли"), { target: { value: "ПТО" } });
  fireEvent.click(screen.getByRole("button", { name: "Создать роль" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Роль с таким названием уже есть");
});
