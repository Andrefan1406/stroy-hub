import React from "react";
import { render, screen } from "@testing-library/react";
import PermissionRoute from "./PermissionRoute";
import { fetchMyPermissions } from "../utils/accessApi";

jest.mock("../utils/accessApi");
jest.mock("react-router-dom", () => ({ Navigate: ({ to }) => <div>redirect:{to}</div> }), { virtual: true });

const renderRoute = () => render(<PermissionRoute permission="concrete_analytics"><div>Дашборд</div></PermissionRoute>);

test("пускает человека с правом", async () => {
  fetchMyPermissions.mockResolvedValue({ admin: false, permissions: ["concrete_analytics"] });
  renderRoute();
  expect(await screen.findByText("Дашборд")).toBeInTheDocument();
});

test("пускает главного админа без ролей", async () => {
  fetchMyPermissions.mockResolvedValue({ admin: true, permissions: [] });
  renderRoute();
  expect(await screen.findByText("Дашборд")).toBeInTheDocument();
});

test("без права отправляет на главную", async () => {
  fetchMyPermissions.mockResolvedValue({ admin: false, permissions: [] });
  renderRoute();
  expect(await screen.findByText("redirect:/")).toBeInTheDocument();
  expect(screen.queryByText("Дашборд")).toBeNull();
});

test("если права проверить не удалось — страницу не открываем", async () => {
  fetchMyPermissions.mockRejectedValue(new Error("сеть"));
  renderRoute();
  expect(await screen.findByText("redirect:/")).toBeInTheDocument();
});
