import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReportSummaryResponse } from "../lib/api";
import { resolveDisplayCurrency } from "../lib/money";
import { DashboardPage } from "./DashboardPage";

const TOMAN_DISPLAY = resolveDisplayCurrency("TOMAN", []);

function renderDashboard(onGoToQuickAdd = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    onGoToQuickAdd,
    ...render(
      <QueryClientProvider client={client}>
        <DashboardPage
          displayCurrency={TOMAN_DISPLAY}
          onGoToQuickAdd={onGoToQuickAdd}
        />
      </QueryClientProvider>
    ),
  };
}

describe("DashboardPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders friendly empty state when a month has no transactions", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async (): Promise<ReportSummaryResponse> => ({
        from_utc: "2026-11-21T20:30:00Z",
        to_utc: "2026-12-21T20:30:00Z",
        period_days: 30,
        total_income_rial: 0,
        total_expense_rial: 0,
        net_rial: 0,
        income_count: 0,
        expense_count: 0,
        transaction_count: 0,
        daily_average_rial: 0,
        income_spent_percent: null,
        daily_spend: [],
        tag_breakdown: [],
        top_tags: [],
        biggest_expenses: [],
        previous_period: null,
        monthly_bars: [],
      }),
    } as Response);

    const onGoToQuickAdd = vi.fn();
    renderDashboard(onGoToQuickAdd);

    const cta = await screen.findByRole("button", { name: "ثبت اولین تراکنش" });
    expect(cta).toBeInTheDocument();
    fireEvent.click(cta);
    expect(onGoToQuickAdd).toHaveBeenCalledTimes(1);
  });

  it("renders KPIs, insights, donut Other slice, and switches months", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async (): Promise<ReportSummaryResponse> => ({
        from_utc: "2026-11-21T20:30:00Z",
        to_utc: "2026-12-21T20:30:00Z",
        period_days: 30,
        total_income_rial: 1_000_000,
        total_expense_rial: 800_000,
        net_rial: 200_000,
        income_count: 1,
        expense_count: 3,
        transaction_count: 4,
        daily_average_rial: 26_667,
        income_spent_percent: 80,
        daily_spend: [{ local_date: "2026-12-01", amount_rial: 800_000 }],
        tag_breakdown: [
          {
            tag_id: 1,
            name: "اجاره",
            color: "#2563eb",
            amount_rial: 600_000,
            count: 1,
            percent: 75,
          },
          {
            tag_id: 2,
            name: "غذا",
            color: "#16a34a",
            amount_rial: 180_000,
            count: 1,
            percent: 22.5,
          },
          {
            tag_id: 3,
            name: "کافه",
            color: "#dc2626",
            amount_rial: 20_000,
            count: 1,
            percent: 2.5,
          },
        ],
        top_tags: [
          {
            tag_id: 1,
            name: "اجاره",
            color: "#2563eb",
            amount_rial: 600_000,
            count: 1,
            percent: 75,
          },
          {
            tag_id: 2,
            name: "غذا",
            color: "#16a34a",
            amount_rial: 180_000,
            count: 1,
            percent: 22.5,
          },
          {
            tag_id: 3,
            name: "کافه",
            color: "#dc2626",
            amount_rial: 20_000,
            count: 1,
            percent: 2.5,
          },
        ],
        biggest_expenses: [
          {
            id: 1,
            type: "expense",
            amount_rial: 600_000,
            primary_tag: {
              id: 1,
              name: "اجاره",
              color: "#2563eb",
              is_archived: false,
              created_at: "2026-12-01T10:00:00Z",
            },
            extra_tags: [],
            occurred_at: "2026-12-01T10:00:00Z",
            local_date: "2026-12-01",
            note: "اجاره آذر",
            debt_id: null,
            debt: null,
            created_at: "2026-12-01T10:00:00Z",
            updated_at: "2026-12-01T10:00:00Z",
          },
        ],
        previous_period: {
          total_income_rial: 0,
          total_expense_rial: 400_000,
          net_rial: -400_000,
          expense_change_rial: 400_000,
          expense_change_percent: 100,
        },
        monthly_bars: [
          {
            label: "آذر ۱۴۰۵",
            from_utc: "2026-11-21T20:30:00Z",
            to_utc: "2026-12-21T20:30:00Z",
            income_rial: 1_000_000,
            expense_rial: 800_000,
          },
        ],
      }),
    } as Response);

    renderDashboard();

    expect(await screen.findByText("۸۰٬۰۰۰ تومان")).toBeInTheDocument();
    expect(screen.getByText("۱۰۰٬۰۰۰ تومان")).toBeInTheDocument();
    expect(screen.getByText("۸۰٫۰٪")).toBeInTheDocument();
    expect(screen.getByText("+۴۰٬۰۰۰ تومان")).toBeInTheDocument();
    // Unmerged top 3 tags still lists کافه, while donut legend merges < 3% into سایر
    expect(screen.getByText("کافه")).toBeInTheDocument();
    expect(screen.getByText("سایر")).toBeInTheDocument();
    expect(screen.getByText("اجاره آذر")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "ماه قبل" }));
    expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
