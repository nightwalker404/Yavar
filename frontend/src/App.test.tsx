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

  it("shows login form and supports self-registration when unauthenticated", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.endsWith("/auth/me")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ detail: "Not authenticated" }),
          } as Response;
        }
        if (url.endsWith("/auth/register") && method === "POST") {
          return {
            ok: true,
            status: 201,
            json: async () => ({ user: { id: 9, username: "maryam" } }),
          } as Response;
        }
        if (url.endsWith("/rates")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              starter_currencies: ["USD"],
              sources: [{ name: "market_ir", supports_auto_fetch: true }],
              items: [],
            }),
          } as Response;
        }
        if (url.endsWith("/settings")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ display_currency: "TOMAN" }),
          } as Response;
        }
        if (url.includes("/tags")) {
          return { ok: true, status: 200, json: async () => [] } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [],
            total: 0,
            summary: {
              total_income_rial: 0,
              total_expense_rial: 0,
              net_rial: 0,
            },
          }),
        } as Response;
      });

    renderApp();

    expect(
      await screen.findByRole("button", { name: "ورود" })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "ثبت‌نام" }));
    fireEvent.change(screen.getByLabelText("نام کاربری"), {
      target: { value: "maryam" },
    });
    fireEvent.change(screen.getByLabelText("رمز عبور"), {
      target: { value: "secret123" },
    });
    fireEvent.change(screen.getByLabelText("تکرار رمز عبور"), {
      target: { value: "mismatch" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ساخت حساب و ورود" }));

    expect(
      screen.getByText("رمز عبور و تکرار آن یکسان نیستند.")
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("تکرار رمز عبور"), {
      target: { value: "secret123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ساخت حساب و ورود" }));

    expect(await screen.findByText("maryam")).toBeInTheDocument();
    expect(
      fetchSpy.mock.calls.some(([u]) => String(u).endsWith("/auth/register"))
    ).toBe(true);
  });

  it("switches display currency, warns on stale/missing rates, and navigates tabs", async () => {
    let savedCurrency = "TOMAN";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/auth/me")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 1, username: "ali" }),
        } as Response;
      }
      if (url.endsWith("/settings") && method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ display_currency: savedCurrency }),
        } as Response;
      }
      if (url.endsWith("/settings") && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as {
          display_currency: string;
        };
        savedCurrency = body.display_currency;
        return {
          ok: true,
          status: 200,
          json: async () => ({ display_currency: savedCurrency }),
        } as Response;
      }
      if (url.endsWith("/rates")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            starter_currencies: [
              "USD",
              "EUR",
              "GBP",
              "AED",
              "TRY",
              "CAD",
              "CNY",
              "JPY",
            ],
            sources: [{ name: "manual", supports_auto_fetch: false }],
            items: [
              {
                id: 1,
                currency_code: "USD",
                rial_per_unit_x10000: 7_000_000_000,
                source: "manual",
                updated_at: "2026-11-01T00:00:00Z",
                is_stale: true,
              },
            ],
          }),
        } as Response;
      }
      if (url.includes("/tags")) {
        return {
          ok: true,
          status: 200,
          json: async () => [],
        } as Response;
      }
      if (url.includes("/insights")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            period: "1405-09",
            items: [],
            last_computed_at: null,
            job: null,
          }),
        } as Response;
      }
      if (url.includes("/debts")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [],
            total_debt_rial: 0,
            total_paid_rial: 0,
            total_remaining_rial: 0,
            active_count: 0,
            paid_off_count: 0,
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [],
          total: 0,
          summary: {
            total_income_rial: 0,
            total_expense_rial: 0,
            net_rial: 0,
          },
        }),
      } as Response;
    });

    renderApp();

    const currencyBtn = await screen.findByLabelText("واحد نمایش");
    expect(currencyBtn).toHaveTextContent("تومان");

    // Stale USD rate triggers warning + historical-rate note
    fireEvent.click(currencyBtn);
    fireEvent.click(screen.getByRole("option", { name: /دلار آمریکا/ }));
    expect(
      await screen.findByText(/نرخ USD بیش از ۷ روز پیش/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/مبالغ تاریخی با نرخ فعلی تبدیل می‌شوند/)
    ).toBeInTheDocument();

    // Missing EUR rate falls back to TOMAN with message
    fireEvent.click(screen.getByLabelText("واحد نمایش"));
    fireEvent.click(screen.getByRole("option", { name: /یورو/ }));
    expect(
      await screen.findByText(/نرخ تبدیل برای EUR ثبت نشده است/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "تراکنش‌ها" }));
    expect(await screen.findByLabelText("بازه زمانی")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "داشبورد" }));
    expect(await screen.findByLabelText("ماه گزارش")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "بدهی‌ها" }));
    expect(await screen.findByText("مجموع مانده بدهی‌ها")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "نرخ ارز" }));
    expect(
      await screen.findByText("پایش نرخ لحظه‌ای ارزها")
    ).toBeInTheDocument();
  });

  it("auto-fetches missing currency rate from API when switching currency", async () => {
    let savedCurrency = "TOMAN";
    let syncedRates: Array<{
      id: number;
      currency_code: string;
      rial_per_unit_x10000: number;
      source: string;
      updated_at: string;
      is_stale: boolean;
    }> = [];

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.endsWith("/auth/me")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: 1, username: "ali" }),
          } as Response;
        }
        if (url.endsWith("/settings") && method === "GET") {
          return {
            ok: true,
            status: 200,
            json: async () => ({ display_currency: savedCurrency }),
          } as Response;
        }
        if (url.endsWith("/settings") && method === "PATCH") {
          const body = JSON.parse(String(init?.body)) as {
            display_currency: string;
          };
          savedCurrency = body.display_currency;
          return {
            ok: true,
            status: 200,
            json: async () => ({ display_currency: savedCurrency }),
          } as Response;
        }
        if (url.endsWith("/rates") && method === "GET") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              starter_currencies: ["USD", "EUR"],
              sources: [
                { name: "market_ir", supports_auto_fetch: true },
                { name: "manual", supports_auto_fetch: false },
              ],
              items: syncedRates,
            }),
          } as Response;
        }
        if (url.endsWith("/rates/sync") && method === "POST") {
          syncedRates = [
            {
              id: 1,
              currency_code: "USD",
              rial_per_unit_x10000: 30_000_000_000,
              source: "market_ir",
              updated_at: new Date().toISOString(),
              is_stale: false,
            },
          ];
          return {
            ok: true,
            status: 200,
            json: async () => syncedRates,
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
          json: async () => ({
            items: [],
            total: 0,
            summary: {
              total_income_rial: 0,
              total_expense_rial: 0,
              net_rial: 0,
            },
          }),
        } as Response;
      });

    renderApp();

    const currencyBtn = await screen.findByLabelText("واحد نمایش");
    fireEvent.click(currencyBtn);
    fireEvent.click(screen.getByRole("option", { name: /دلار آمریکا/ }));

    expect(
      await screen.findByText(/نمایش به USD \(مبالغ تاریخی با نرخ فعلی تبدیل/)
    ).toBeInTheDocument();

    expect(
      fetchSpy.mock.calls.some(([u]) => String(u).endsWith("/rates/sync"))
    ).toBe(true);
  });
});
