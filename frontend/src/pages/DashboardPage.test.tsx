import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AiAdviceResponse,
  AiSettings,
  InsightsResponse,
  ReportSummaryResponse,
} from "../lib/api";
import { resolveDisplayCurrency } from "../lib/money";
import { DashboardPage } from "./DashboardPage";

const TOMAN_DISPLAY = resolveDisplayCurrency("TOMAN", []);

function buildEmptyReport(): ReportSummaryResponse {
  return {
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
  };
}

function buildEmptyInsights(): InsightsResponse {
  return {
    period: "1405-09",
    items: [],
    last_computed_at: null,
    job: null,
  };
}

function buildEmptyAiAdvice(): AiAdviceResponse {
  return {
    period: "1405-09",
    is_configured: false,
    advice: null,
    report_context: {
      currency_note: "مبالغ به تومان",
      today: {
        tehran_local_date: "2026-12-07",
        jalali_date: "1405-09-16",
        jalali_label: "16 آذر 1405",
        weekday_fa: "دوشنبه",
        weekday_en: "Monday",
        time_of_day_fa: "بامداد",
        day_of_month: 16,
        days_in_month: 30,
        days_remaining_in_month: 14,
        month_progress_percent: 53.3,
        is_current_month: true,
      },
      week: {
        label: "۷ روز اخیر منتهی به امروز",
        income_toman: 0,
        expense_toman: 0,
        net_toman: 0,
        transaction_count: 0,
      },
      month: {
        period: "1405-09",
        label: "آذر ۱۴۰۵",
        income_toman: 0,
        expense_toman: 0,
        net_toman: 0,
        transaction_count: 0,
      },
      debts: {
        active_count: 0,
        paid_off_count: 0,
        total_remaining_toman: 0,
      },
      highlights: ["امروز دوشنبه 16 آذر 1405 است."],
      narrative_brief: "- امروز دوشنبه 16 آذر 1405 است.",
    },
  };
}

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

  it("renders friendly empty state when a month has no transactions without blocking on insights", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/ai/settings")) {
        return {
          ok: true,
          status: 200,
          json: async (): Promise<AiSettings> => ({
            base_url: null,
            model: null,
            has_api_key: false,
            api_key_preview: null,
            is_configured: false,
          }),
        } as Response;
      }
      if (url.includes("/ai/advice")) {
        return {
          ok: true,
          status: 200,
          json: async () => buildEmptyAiAdvice(),
        } as Response;
      }
      if (url.includes("/insights")) {
        return {
          ok: true,
          status: 200,
          json: async () => buildEmptyInsights(),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => buildEmptyReport(),
      } as Response;
    });

    const onGoToQuickAdd = vi.fn();
    renderDashboard(onGoToQuickAdd);

    const cta = await screen.findByRole("button", { name: "ثبت اولین تراکنش" });
    expect(cta).toBeInTheDocument();
    expect(
      await screen.findByText("هنوز نکته‌ای برای این ماه ثبت نشده است.")
    ).toBeInTheDocument();

    fireEvent.click(cta);
    expect(onGoToQuickAdd).toHaveBeenCalledTimes(1);
  });

  it("renders KPIs, charts, background insights, and triggers on-demand recompute", async () => {
    let insightsPayload: InsightsResponse = {
      period: "1405-09",
      last_computed_at: "2026-12-07T00:00:00Z",
      job: {
        id: 10,
        status: "done",
        attempts: 1,
        run_at: "2026-12-07T00:00:00Z",
        updated_at: "2026-12-07T00:00:00Z",
        error: null,
      },
      items: [
        {
          id: 1,
          period: "1405-09",
          kind: "tags_jumped",
          created_at: "2026-12-07T00:00:00Z",
          data: {
            items: [
              {
                tag_id: 2,
                tag_name: "رستوران",
                tag_color: "#16a34a",
                current_rial: 1_500_000,
                previous_rial: 500_000,
                delta_rial: 1_000_000,
                change_percent: 200,
              },
            ],
          },
        },
        {
          id: 2,
          period: "1405-09",
          kind: "spend_above_income",
          created_at: "2026-12-07T00:00:00Z",
          data: {
            total_income_rial: 1_200_000,
            total_expense_rial: 2_700_000,
            deficit_rial: 1_500_000,
            over_percent: 125,
          },
        },
        {
          id: 3,
          period: "1405-09",
          kind: "daily_average_trend",
          created_at: "2026-12-07T00:00:00Z",
          data: {
            current_daily_avg_rial: 80_000,
            previous_daily_avg_rial: 50_000,
            delta_rial: 30_000,
            change_percent: 60,
            direction: "up",
            current_elapsed_days: 10,
            previous_days: 30,
          },
        },
        {
          id: 4,
          period: "1405-09",
          kind: "repeated_expenses",
          created_at: "2026-12-07T00:00:00Z",
          data: {
            items: [
              {
                tag_id: 4,
                tag_name: "تاکسی",
                tag_color: "#dc2626",
                amount_rial: 200_000,
                count: 3,
                total_rial: 600_000,
              },
            ],
          },
        },
        {
          id: 5,
          period: "1405-09",
          kind: "debt_payoff_projection",
          created_at: "2026-12-07T00:00:00Z",
          data: {
            total_remaining_rial: 9_000_000,
            total_monthly_pace_rial: 3_000_000,
            total_estimated_months: 3,
            items: [
              {
                debt_id: 7,
                debt_name: "وام خودرو",
                remaining_rial: 9_000_000,
                monthly_pace_rial: 3_000_000,
                estimated_months: 3,
                estimated_payoff_local_date: "2027-03-07",
              },
            ],
          },
        },
      ],
    };

    let aiSettingsState: AiSettings = {
      base_url: null,
      model: null,
      has_api_key: false,
      api_key_preview: null,
      is_configured: false,
    };
    let aiAdviceState = buildEmptyAiAdvice();

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.includes("/ai/settings") && method === "GET") {
          return {
            ok: true,
            status: 200,
            json: async () => aiSettingsState,
          } as Response;
        }
        if (url.includes("/ai/settings") && method === "PUT") {
          const body = JSON.parse(String(init?.body)) as {
            base_url?: string;
            model?: string;
          };
          aiSettingsState = {
            base_url: body.base_url ?? "https://api.example.com/v1",
            model: body.model ?? "gpt-4o-mini",
            has_api_key: true,
            api_key_preview: "sk-••••1234",
            is_configured: true,
          };
          return {
            ok: true,
            status: 200,
            json: async () => aiSettingsState,
          } as Response;
        }
        if (url.includes("/ai/advice") && method === "GET") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ...aiAdviceState,
              is_configured: aiSettingsState.is_configured,
            }),
          } as Response;
        }
        if (url.includes("/ai/advice") && method === "POST") {
          aiAdviceState = {
            ...aiAdviceState,
            is_configured: true,
            advice: {
              id: 1,
              period: "1405-09",
              model: aiSettingsState.model ?? "gpt-4o-mini",
              advice_text:
                "سلام رفیق! امروز دوشنبه ۱۶ آذر بود و هفته جمع‌وجوری داشتی.",
              created_at: "2026-12-07T02:00:00Z",
            },
          };
          return {
            ok: true,
            status: 200,
            json: async () => aiAdviceState,
          } as Response;
        }

        if (url.endsWith("/insights/recompute") && method === "POST") {
          insightsPayload = {
            ...insightsPayload,
            job: {
              id: 11,
              status: "pending",
              attempts: 0,
              run_at: "2026-12-07T01:00:00Z",
              updated_at: "2026-12-07T01:00:00Z",
              error: null,
            },
          };
          return {
            ok: true,
            status: 202,
            json: async () => ({
              job_id: 11,
              period: "1405-09",
              status: "pending",
              run_at: "2026-12-07T01:00:00Z",
            }),
          } as Response;
        }

        if (url.includes("/ai/settings")) {
          return {
            ok: true,
            status: 200,
            json: async (): Promise<AiSettings> => ({
              base_url: null,
              model: null,
              has_api_key: false,
              api_key_preview: null,
              is_configured: false,
            }),
          } as Response;
        }
        if (url.includes("/ai/advice")) {
          return {
            ok: true,
            status: 200,
            json: async () => buildEmptyAiAdvice(),
          } as Response;
        }
        if (url.includes("/insights")) {
          return {
            ok: true,
            status: 200,
            json: async () => insightsPayload,
          } as Response;
        }

        return {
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
        } as Response;
      });

    renderDashboard();

    expect(await screen.findByText("۸۰٬۰۰۰ تومان")).toBeInTheDocument();
    expect(screen.getByText("۱۰۰٬۰۰۰ تومان")).toBeInTheDocument();
    expect(screen.getByText("۸۰٫۰٪")).toBeInTheDocument();
    expect(screen.getByText("+۴۰٬۰۰۰ تومان")).toBeInTheDocument();
    expect(screen.getByText("کافه")).toBeInTheDocument();
    expect(screen.getByText("سایر")).toBeInTheDocument();
    expect(screen.getByText("اجاره آذر")).toBeInTheDocument();

    // All 5 rule-based background insights rendered cleanly
    expect(await screen.findByText("رستوران")).toBeInTheDocument();
    expect(
      screen.getByText("هشدار: هزینه بیشتر از درآمد این ماه")
    ).toBeInTheDocument();
    expect(screen.getByText("روند میانگین هزینه روزانه")).toBeInTheDocument();
    expect(
      screen.getByText("هزینه‌های تکراری (برچسب و مبلغ یکسان)")
    ).toBeInTheDocument();
    expect(screen.getByText("تاکسی")).toBeInTheDocument();
    expect(screen.getByText("وام خودرو")).toBeInTheDocument();

    // On-demand recompute button enqueues job without blocking
    fireEvent.click(screen.getByRole("button", { name: "بروزرسانی تحلیل" }));
    expect(await screen.findByText("در حال محاسبه...")).toBeInTheDocument();

    // Configure OpenAI-compatible AI settings and ask friend advisor
    fireEvent.change(screen.getByLabelText("Base URL"), {
      target: { value: "https://api.example.com/v1" },
    });
    fireEvent.change(screen.getByLabelText("API Key"), {
      target: { value: "sk-secret-1234" },
    });
    fireEvent.change(screen.getByLabelText("Model"), {
      target: { value: "gpt-4o-mini" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ذخیره تنظیمات AI" }));

    const adviceBtn = await screen.findByRole("button", {
      name: "پیشنهاد دوستانه بگیر",
    });
    expect(adviceBtn).toBeEnabled();
    fireEvent.click(adviceBtn);

    expect(
      await screen.findByText(/سلام رفیق! امروز دوشنبه ۱۶ آذر بود/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "ماه قبل" }));
    expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
  });
});
