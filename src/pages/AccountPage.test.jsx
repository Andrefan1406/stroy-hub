import React from "react";
import { render, screen } from "@testing-library/react";
import AccountPage from "./AccountPage";
import { fetchMyPermissions } from "../utils/accessApi";

jest.mock("../utils/accessApi");
jest.mock("./useRequestCards", () => () => ({ loading: false, mine: true, drilling: false }));
jest.mock("./drilling/useDrillingCounter", () => () => 0);
jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }), { virtual: true });

test("карточка «Аналитика по бетону» есть только у тех, у кого есть право", async () => {
  fetchMyPermissions.mockResolvedValue({ admin: false, permissions: ["concrete_analytics"] });
  render(<AccountPage />);
  expect(await screen.findByText("Аналитика по бетону и раствору")).toBeInTheDocument();
});

test("без права карточки нет; при сбое проверки — тоже", async () => {
  fetchMyPermissions.mockResolvedValue({ admin: false, permissions: [] });
  const { unmount } = render(<AccountPage />);
  await screen.findByText("Мои заявки");
  expect(screen.queryByText("Аналитика по бетону и раствору")).toBeNull();
  unmount();
  fetchMyPermissions.mockRejectedValue(new Error("сеть"));
  render(<AccountPage />);
  await screen.findByText("Мои заявки");
  expect(screen.queryByText("Аналитика по бетону и раствору")).toBeNull();
});
