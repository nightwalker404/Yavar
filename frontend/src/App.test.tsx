import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";

function renderApp() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  );
}

describe("App", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("shows login form when unauthenticated", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ detail: "Not authenticated" }),
    } as Response);

    renderApp();

    expect(
      await screen.findByRole("button", { name: "ورود" })
    ).toBeInTheDocument();
  });

  it("shows quick add and toggles Toman/Rial when authenticated", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 1, username: "ali" }),
        } as Response;
      }
      if (url.includes("/tags")) {
        return {
          ok: true,
          status: 200,
          json: async () => [],
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: [], total: 0 }),
      } as Response;
    });

    renderApp();

    const unitBtn = await screen.findByRole("button", { name: /واحد: تومان/ });
    expect(unitBtn).toBeInTheDocument();

    fireEvent.click(unitBtn);
    expect(
      screen.getByRole("button", { name: /واحد: ریال/ })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "تراکنش‌ها" }));
    expect(await screen.findByLabelText("بازه زمانی")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "داشبورد" }));
    expect(await screen.findByLabelText("ماه گزارش")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "بدهی‌ها" }));
    expect(await screen.findByText("مجموع مانده بدهی‌ها")).toBeInTheDocument();
  });
});
