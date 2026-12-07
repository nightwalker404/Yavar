import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchInsights, recomputeInsights, type InsightItem } from "../lib/api";
import { formatJalaliDate, formatJalaliLocalDate } from "../lib/jalali";
import { formatDisplayAmount, type ActiveDisplayCurrency } from "../lib/money";
import { toPersianDigits } from "../lib/normalize";

interface InsightsPanelProps {
  period: string;
  monthTitle: string;
  displayCurrency: ActiveDisplayCurrency;
}

function formatPercent(value: number, signed = false): string {
  const prefix = signed && value > 0 ? "+" : "";
  return `${prefix}${toPersianDigits(value.toFixed(1).replace(".", "٫"))}٪`;
}

function renderInsightCard(
  insight: InsightItem,
  displayCurrency: ActiveDisplayCurrency
) {
  switch (insight.kind) {
    case "tags_jumped":
      return (
        <div
          key={insight.id}
          className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5"
        >
          <h3 className="text-xs font-bold text-amber-950">
            برچسب‌هایی که نسبت به ماه قبل جهش داشتند
          </h3>
          <ul className="mt-2.5 space-y-2 text-xs">
            {insight.data.items.map((item) => (
              <li
                key={item.tag_id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: item.tag_color }}
                  />
                  {item.tag_name}
                  <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">
                    {formatPercent(item.change_percent, true)}
                  </span>
                </span>
                <span
                  dir="ltr"
                  className="font-bold text-slate-900 tabular-nums"
                >
                  +
                  {formatDisplayAmount(item.delta_rial, displayCurrency, {
                    showUnit: true,
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      );

    case "spend_above_income":
      return (
        <div
          key={insight.id}
          className="rounded-xl border border-rose-200 bg-rose-50/80 p-3.5"
        >
          <h3 className="text-xs font-bold text-rose-900">
            هشدار: هزینه بیشتر از درآمد این ماه
          </h3>
          <p className="mt-2 text-xs text-rose-800">
            کسری این ماه{" "}
            <span dir="ltr" className="font-bold tabular-nums">
              {formatDisplayAmount(insight.data.deficit_rial, displayCurrency, {
                showUnit: true,
              })}
            </span>
            {insight.data.over_percent !== null && (
              <> ({formatPercent(insight.data.over_percent)} بیش از درآمد)</>
            )}
          </p>
          <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-rose-700">
            <span>
              درآمد:{" "}
              <span dir="ltr" className="font-semibold tabular-nums">
                {formatDisplayAmount(
                  insight.data.total_income_rial,
                  displayCurrency,
                  { showUnit: true }
                )}
              </span>
            </span>
            <span>
              هزینه:{" "}
              <span dir="ltr" className="font-semibold tabular-nums">
                {formatDisplayAmount(
                  insight.data.total_expense_rial,
                  displayCurrency,
                  { showUnit: true }
                )}
              </span>
            </span>
          </div>
        </div>
      );

    case "daily_average_trend": {
      const trendLabel =
        insight.data.direction === "up"
          ? "افزایش نسبت به ماه قبل"
          : insight.data.direction === "down"
            ? "کاهش نسبت به ماه قبل"
            : "تقریباً برابر با ماه قبل";
      const badgeTone =
        insight.data.direction === "up"
          ? "bg-rose-100 text-rose-800"
          : insight.data.direction === "down"
            ? "bg-emerald-100 text-emerald-800"
            : "bg-slate-100 text-slate-700";

      return (
        <div
          key={insight.id}
          className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-900">
              روند میانگین هزینه روزانه
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${badgeTone}`}
            >
              {formatPercent(insight.data.change_percent, true)}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-700">
            میانگین روزانه{" "}
            <span dir="ltr" className="font-bold text-slate-900 tabular-nums">
              {formatDisplayAmount(
                insight.data.current_daily_avg_rial,
                displayCurrency,
                { showUnit: true }
              )}
            </span>{" "}
            ({trendLabel}؛ ماه قبل{" "}
            <span dir="ltr" className="font-medium tabular-nums">
              {formatDisplayAmount(
                insight.data.previous_daily_avg_rial,
                displayCurrency,
                { showUnit: true }
              )}
            </span>
            )
          </p>
        </div>
      );
    }

    case "repeated_expenses":
      return (
        <div
          key={insight.id}
          className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5"
        >
          <h3 className="text-xs font-bold text-indigo-950">
            هزینه‌های تکراری (برچسب و مبلغ یکسان)
          </h3>
          <ul className="mt-2.5 space-y-2 text-xs">
            {insight.data.items.map((item) => (
              <li
                key={`${item.tag_id}-${item.amount_rial}`}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-1.5 text-slate-800">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: item.tag_color }}
                  />
                  <span className="font-medium">{item.tag_name}</span>
                  <span className="text-slate-500">
                    ({toPersianDigits(item.count)} بار ×{" "}
                    <span dir="ltr" className="tabular-nums">
                      {formatDisplayAmount(item.amount_rial, displayCurrency, {
                        showUnit: true,
                      })}
                    </span>
                    )
                  </span>
                </span>
                <span
                  dir="ltr"
                  className="font-bold text-indigo-950 tabular-nums"
                >
                  {formatDisplayAmount(item.total_rial, displayCurrency, {
                    showUnit: true,
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      );

    case "debt_payoff_projection":
      return (
        <div
          key={insight.id}
          className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5"
        >
          <h3 className="text-xs font-bold text-emerald-950">
            پیش‌بینی تسویه بدهی‌ها با روند فعلی
          </h3>
          <p className="mt-1.5 text-xs text-emerald-900">
            مانده کل:{" "}
            <span dir="ltr" className="font-bold tabular-nums">
              {formatDisplayAmount(
                insight.data.total_remaining_rial,
                displayCurrency,
                { showUnit: true }
              )}
            </span>
            {insight.data.total_monthly_pace_rial > 0 &&
            insight.data.total_estimated_months !== null ? (
              <>
                {" "}
                • با سرعت ماهانه{" "}
                <span dir="ltr" className="font-bold tabular-nums">
                  {formatDisplayAmount(
                    insight.data.total_monthly_pace_rial,
                    displayCurrency,
                    { showUnit: true }
                  )}
                </span>{" "}
                حدود{" "}
                <span className="font-bold">
                  {toPersianDigits(insight.data.total_estimated_months)} ماه
                </span>{" "}
                تا تسویه کامل
              </>
            ) : (
              <> • هنوز پرداختی در ۹۰ روز اخیر ثبت نشده است.</>
            )}
          </p>
          <ul className="mt-2.5 space-y-1.5 text-xs">
            {insight.data.items.map((item) => (
              <li
                key={item.debt_id}
                className="flex flex-wrap items-center justify-between gap-2 text-slate-700"
              >
                <span className="font-medium text-slate-900">
                  {item.debt_name}
                </span>
                <span>
                  {item.estimated_months !== null ? (
                    <>
                      {toPersianDigits(item.estimated_months)} ماه
                      {item.estimated_payoff_local_date && (
                        <span className="ms-1.5 text-slate-500">
                          (
                          {formatJalaliLocalDate(
                            item.estimated_payoff_local_date
                          )}
                          )
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-slate-500">بدون پرداخت اخیر</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      );
  }
}

export function InsightsPanel({
  period,
  monthTitle,
  displayCurrency,
}: InsightsPanelProps) {
  const queryClient = useQueryClient();

  const insightsQuery = useQuery({
    queryKey: ["insights", period],
    queryFn: () => fetchInsights(period),
    refetchInterval: (query) => {
      const status = query.state.data?.job?.status;
      return status === "pending" || status === "running" ? 2000 : false;
    },
  });

  const recomputeMutation = useMutation({
    mutationFn: () => recomputeInsights(period),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["insights", period] });
    },
  });

  const data = insightsQuery.data;
  const jobStatus = data?.job?.status;
  const isJobActive = jobStatus === "pending" || jobStatus === "running";

  return (
    <section
      aria-label="تحلیل‌های مالی پس‌زمینه"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            تحلیل‌های هوشمند پس‌زمینه ({monthTitle})
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {data?.last_computed_at ? (
              <>
                آخرین محاسبه:{" "}
                {formatJalaliDate(data.last_computed_at, {
                  monthName: true,
                })}
              </>
            ) : isJobActive ? (
              "در صف پردازش پس‌زمینه..."
            ) : (
              "محاسبه خودکار شبانه و با تاخیر ۱۰ دقیقه‌ای پس از تراکنش‌ها"
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isJobActive && (
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-700">
              در حال محاسبه...
            </span>
          )}
          <button
            type="button"
            disabled={recomputeMutation.isPending}
            onClick={() => recomputeMutation.mutate()}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {recomputeMutation.isPending ? "در حال ثبت..." : "بروزرسانی تحلیل"}
          </button>
        </div>
      </div>

      {recomputeMutation.isError && (
        <p className="mt-2 text-xs text-rose-700">
          خطا در ثبت درخواست تحلیل پس‌زمینه.
        </p>
      )}

      {insightsQuery.isLoading ? (
        <p className="mt-3 text-xs text-slate-500">
          در حال دریافت تحلیل‌های ذخیره‌شده...
        </p>
      ) : insightsQuery.isError ? (
        <p className="mt-3 text-xs text-rose-700">
          دریافت تحلیل‌های پس‌زمینه ناموفق بود.
        </p>
      ) : !data || data.items.length === 0 ? (
        <div className="mt-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
          {isJobActive
            ? "پردازش تحلیل‌های این ماه در پس‌زمینه شروع شده است و به‌زودی نمایش داده می‌شود."
            : jobStatus === "failed"
              ? "آخرین اجرای پس‌زمینه با خطا متوقف شد؛ می‌توانید دوباره درخواست بروزرسانی دهید."
              : "هنوز نکته‌ای برای این ماه ثبت نشده است."}
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.items.map((item) => renderInsightCard(item, displayCurrency))}
        </div>
      )}
    </section>
  );
}
