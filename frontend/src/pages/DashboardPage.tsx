import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AiAdvisorPanel } from "../components/AiAdvisorPanel";
import { InsightsPanel } from "../components/InsightsPanel";
import { fetchReportSummary } from "../lib/api";
import {
  formatJalaliLocalDate,
  formatJalaliMonthTitle,
  getCurrentJalaliMonth,
  getRecentJalaliMonths,
  jalaliMonthRange,
  shiftJalaliMonth,
  type JalaliMonth,
} from "../lib/jalali";
import { formatDisplayAmount, type ActiveDisplayCurrency } from "../lib/money";
import { toPersianDigits } from "../lib/normalize";
import {
  buildDailySpendSeries,
  buildDonutData,
  buildMonthlyBarSeries,
  formatPersianAxisTick,
  type DailyChartPoint,
  type DonutSlice,
  type MonthlyBarPoint,
} from "../lib/reports";

interface DashboardPageProps {
  displayCurrency: ActiveDisplayCurrency;
  onGoToQuickAdd: () => void;
}

function formatPercentPersian(value: number): string {
  return `${toPersianDigits(value.toFixed(1).replace(".", "٫"))}٪`;
}

function DailyTooltip({
  active,
  payload,
  displayCurrency,
}: {
  active?: boolean;
  payload?: Array<{ payload: DailyChartPoint }>;
  displayCurrency: ActiveDisplayCurrency;
}) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-md">
      <div className="font-medium text-slate-700">{item.fullLabel}</div>
      <div dir="ltr" className="mt-0.5 font-bold text-rose-700 tabular-nums">
        {formatDisplayAmount(item.amountRial, displayCurrency, {
          showUnit: true,
        })}
      </div>
    </div>
  );
}

function MonthlyTooltip({
  active,
  payload,
  displayCurrency,
}: {
  active?: boolean;
  payload?: Array<{ payload: MonthlyBarPoint }>;
  displayCurrency: ActiveDisplayCurrency;
}) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  return (
    <div className="space-y-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-md">
      <div className="font-bold text-slate-800">{item.label}</div>
      <div className="flex items-center justify-between gap-3 text-emerald-700">
        <span>درآمد:</span>
        <span dir="ltr" className="font-bold tabular-nums">
          {formatDisplayAmount(item.incomeRial, displayCurrency, {
            showUnit: true,
          })}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3 text-rose-700">
        <span>هزینه:</span>
        <span dir="ltr" className="font-bold tabular-nums">
          {formatDisplayAmount(item.expenseRial, displayCurrency, {
            showUnit: true,
          })}
        </span>
      </div>
    </div>
  );
}

function DonutTooltip({
  active,
  payload,
  displayCurrency,
}: {
  active?: boolean;
  payload?: Array<{ payload: DonutSlice }>;
  displayCurrency: ActiveDisplayCurrency;
}) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-md">
      <div className="font-bold text-slate-800">
        {item.name} ({formatPercentPersian(item.percent)})
      </div>
      <div dir="ltr" className="mt-0.5 font-bold text-slate-900 tabular-nums">
        {formatDisplayAmount(item.amountRial, displayCurrency, {
          showUnit: true,
        })}
      </div>
    </div>
  );
}

export function DashboardPage({
  displayCurrency,
  onGoToQuickAdd,
}: DashboardPageProps) {
  const [selectedMonth, setSelectedMonth] = useState<JalaliMonth>(() =>
    getCurrentJalaliMonth()
  );

  const monthOptions = useMemo(() => {
    const recent = getRecentJalaliMonths(12);
    const exists = recent.some(
      (m) => m.jy === selectedMonth.jy && m.jm === selectedMonth.jm
    );
    return exists ? recent : [selectedMonth, ...recent];
  }, [selectedMonth]);

  const periodSpec = useMemo(() => {
    const current = jalaliMonthRange(selectedMonth.jy, selectedMonth.jm);
    const prevMonth = shiftJalaliMonth(selectedMonth.jy, selectedMonth.jm, -1);
    const prev = jalaliMonthRange(prevMonth.jy, prevMonth.jm);

    const buckets = [];
    for (let offset = 5; offset >= 0; offset -= 1) {
      const m = shiftJalaliMonth(selectedMonth.jy, selectedMonth.jm, -offset);
      const r = jalaliMonthRange(m.jy, m.jm);
      buckets.push({
        label: formatJalaliMonthTitle(m.jy, m.jm),
        fromUtc: r.fromUtc,
        toUtc: r.toUtc,
      });
    }

    return { current, prevMonth, prev, buckets };
  }, [selectedMonth]);

  const reportQuery = useQuery({
    queryKey: ["reports", "summary", selectedMonth.jy, selectedMonth.jm],
    queryFn: () =>
      fetchReportSummary({
        fromUtc: periodSpec.current.fromUtc,
        toUtc: periodSpec.current.toUtc,
        prevFromUtc: periodSpec.prev.fromUtc,
        prevToUtc: periodSpec.prev.toUtc,
        days: periodSpec.current.daysInMonth,
        buckets: periodSpec.buckets,
      }),
  });

  const report = reportQuery.data;

  const donutSlices = useMemo(
    () =>
      report
        ? buildDonutData(report.tag_breakdown, report.total_expense_rial)
        : [],
    [report]
  );

  const dailySeries = useMemo(
    () =>
      report
        ? buildDailySpendSeries(
            selectedMonth.jy,
            selectedMonth.jm,
            report.daily_spend,
            displayCurrency
          )
        : [],
    [report, selectedMonth.jy, selectedMonth.jm, displayCurrency]
  );

  const monthlyBars = useMemo(
    () =>
      report ? buildMonthlyBarSeries(report.monthly_bars, displayCurrency) : [],
    [report, displayCurrency]
  );

  const selectedPeriod = `${String(selectedMonth.jy).padStart(4, "0")}-${String(
    selectedMonth.jm
  ).padStart(2, "0")}`;
  const selectedMonthTitle = formatJalaliMonthTitle(
    selectedMonth.jy,
    selectedMonth.jm
  );
  const prevMonthTitle = formatJalaliMonthTitle(
    periodSpec.prevMonth.jy,
    periodSpec.prevMonth.jm
  );

  return (
    <div className="space-y-4 pb-20">
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setSelectedMonth((m) => shiftJalaliMonth(m.jy, m.jm, -1))
            }
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ماه قبل
          </button>

          <select
            aria-label="ماه گزارش"
            value={`${selectedMonth.jy}-${selectedMonth.jm}`}
            onChange={(e) => {
              const [jy, jm] = e.target.value.split("-").map(Number);
              setSelectedMonth({ jy, jm });
            }}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
          >
            {monthOptions.map((m) => (
              <option key={`${m.jy}-${m.jm}`} value={`${m.jy}-${m.jm}`}>
                {formatJalaliMonthTitle(m.jy, m.jm)}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() =>
              setSelectedMonth((m) => shiftJalaliMonth(m.jy, m.jm, 1))
            }
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ماه بعد
          </button>
        </div>

        <span className="text-xs text-slate-500">
          مقایسه با {prevMonthTitle}
        </span>
      </section>

      {reportQuery.isLoading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          در حال بارگذاری گزارش...
        </div>
      ) : reportQuery.isError || !report ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-sm text-rose-700">
          خطا در دریافت گزارش.
        </div>
      ) : report.transaction_count === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <h2 className="text-base font-bold text-slate-900">
            در {formatJalaliMonthTitle(selectedMonth.jy, selectedMonth.jm)}{" "}
            تراکنشی ثبت نشده است
          </h2>
          <p className="mt-1.5 text-sm text-slate-500">
            برای دیدن نمودارها و گزارش‌های این ماه، اولین هزینه یا درآمد خود را
            ثبت کنید.
          </p>
          <button
            type="button"
            onClick={onGoToQuickAdd}
            className="mt-4 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700"
          >
            ثبت اولین تراکنش
          </button>
        </section>
      ) : (
        <>
          {/* KPI Cards */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
              <span className="block text-xs text-slate-500">کل هزینه</span>
              <span
                dir="ltr"
                className="mt-1 block text-base font-bold text-rose-700 tabular-nums"
              >
                {formatDisplayAmount(
                  report.total_expense_rial,
                  displayCurrency,
                  {
                    showUnit: true,
                  }
                )}
              </span>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
              <span className="block text-xs text-slate-500">کل درآمد</span>
              <span
                dir="ltr"
                className="mt-1 block text-base font-bold text-emerald-700 tabular-nums"
              >
                {formatDisplayAmount(
                  report.total_income_rial,
                  displayCurrency,
                  {
                    showUnit: true,
                  }
                )}
              </span>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
              <span className="block text-xs text-slate-500">خالص ماه</span>
              <span
                dir="ltr"
                className="mt-1 block text-base font-bold text-slate-900 tabular-nums"
              >
                {formatDisplayAmount(report.net_rial, displayCurrency, {
                  showUnit: true,
                  signed: true,
                  showPlus: true,
                })}
              </span>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
              <span className="block text-xs text-slate-500">
                میانگین روزانه
              </span>
              <span
                dir="ltr"
                className="mt-1 block text-base font-bold text-slate-900 tabular-nums"
              >
                {formatDisplayAmount(
                  report.daily_average_rial,
                  displayCurrency,
                  {
                    showUnit: true,
                  }
                )}
              </span>
            </div>

            <div className="col-span-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:col-span-1">
              <span className="block text-xs text-slate-500">
                درصد مصرف درآمد
              </span>
              <span className="mt-1 block text-base font-bold text-slate-900">
                {report.income_spent_percent !== null
                  ? formatPercentPersian(report.income_spent_percent)
                  : "—"}
              </span>
            </div>
          </section>

          {/* Insights Panel */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h2 className="text-sm font-bold text-slate-900">
                تغییر نسبت به {prevMonthTitle}
              </h2>
              {report.previous_period ? (
                <div className="mt-3 space-y-1.5 text-sm">
                  <div
                    dir="ltr"
                    className={`text-lg font-bold tabular-nums ${
                      report.previous_period.expense_change_rial > 0
                        ? "text-rose-700"
                        : report.previous_period.expense_change_rial < 0
                          ? "text-emerald-700"
                          : "text-slate-700"
                    }`}
                  >
                    {formatDisplayAmount(
                      report.previous_period.expense_change_rial,
                      displayCurrency,
                      { showUnit: true, signed: true, showPlus: true }
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    {report.previous_period.expense_change_percent !== null
                      ? `${
                          report.previous_period.expense_change_percent > 0
                            ? "+"
                            : ""
                        }${toPersianDigits(
                          String(
                            report.previous_period.expense_change_percent
                          ).replace(".", "٫")
                        )}٪ نسبت به هزینه ماه قبل`
                      : "در ماه قبل هزینه‌ای ثبت نشده بود"}
                  </p>
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-500">
                  داده‌ای موجود نیست.
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h2 className="text-sm font-bold text-slate-900">
                ۳ برچسب پرهزینه
              </h2>
              {report.top_tags.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  در این ماه هزینه‌ای ثبت نشده است.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {report.top_tags.map((item, idx) => (
                    <li
                      key={item.tag_id}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                        <span className="text-slate-400">
                          {toPersianDigits(idx + 1)}.
                        </span>
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        {item.name}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-slate-500">
                          {formatPercentPersian(item.percent)}
                        </span>
                        <span
                          dir="ltr"
                          className="font-bold text-slate-900 tabular-nums"
                        >
                          {formatDisplayAmount(
                            item.amount_rial,
                            displayCurrency
                          )}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h2 className="text-sm font-bold text-slate-900">
                بزرگ‌ترین هزینه‌ها
              </h2>
              {report.biggest_expenses.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  در این ماه هزینه‌ای ثبت نشده است.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {report.biggest_expenses.slice(0, 3).map((tx) => (
                    <li
                      key={tx.id}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: tx.primary_tag.color }}
                          />
                          {tx.primary_tag.name}
                        </span>
                        <span className="ms-1.5 text-slate-400">
                          ({formatJalaliLocalDate(tx.local_date)})
                        </span>
                        {tx.note && (
                          <span className="block truncate text-[11px] text-slate-500">
                            {tx.note}
                          </span>
                        )}
                      </div>
                      <span
                        dir="ltr"
                        className="shrink-0 font-bold text-rose-700 tabular-nums"
                      >
                        {formatDisplayAmount(tx.amount_rial, displayCurrency)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* Charts */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Donut Chart */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h2 className="mb-3 text-sm font-bold text-slate-900">
                سهم برچسب‌های اصلی از هزینه
              </h2>
              {donutSlices.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500">
                  هزینه‌ای در این ماه ثبت نشده است.
                </p>
              ) : (
                <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-2">
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={donutSlices}
                          dataKey="amountRial"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={48}
                          outerRadius={80}
                          paddingAngle={2}
                        >
                          {donutSlices.map((slice) => (
                            <Cell key={slice.key} fill={slice.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          content={
                            <DonutTooltip displayCurrency={displayCurrency} />
                          }
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <ul className="space-y-1.5 text-xs">
                    {donutSlices.map((slice) => (
                      <li
                        key={slice.key}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="inline-flex items-center gap-1.5 text-slate-700">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: slice.color }}
                          />
                          {slice.name}
                        </span>
                        <span className="text-slate-600">
                          {formatPercentPersian(slice.percent)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Daily Spend Line Chart */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h2 className="mb-3 text-sm font-bold text-slate-900">
                روند هزینه روزانه
              </h2>
              {report.expense_count === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500">
                  هزینه‌ای در این ماه ثبت نشده است.
                </p>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={dailySeries}
                      margin={{ top: 8, right: 8, left: 12, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis
                        dataKey="dayLabel"
                        reversed
                        tick={{ fontSize: 11, fill: "#475569" }}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        orientation="right"
                        width={68}
                        tick={{ fontSize: 11, fill: "#475569" }}
                        tickFormatter={(v: number) =>
                          formatPersianAxisTick(
                            v,
                            displayCurrency.effectiveCurrency
                          )
                        }
                      />
                      <Tooltip
                        content={
                          <DailyTooltip displayCurrency={displayCurrency} />
                        }
                      />
                      <Line
                        type="monotone"
                        dataKey="displayValue"
                        stroke="#dc2626"
                        strokeWidth={2}
                        dot={{ r: 2 }}
                        activeDot={{ r: 5 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </section>

          {/* Income vs Spend per Month Bars */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                درآمد در برابر هزینه (۶ ماه اخیر)
              </h2>
              <div className="flex items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 text-emerald-700">
                  <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" />
                  درآمد
                </span>
                <span className="inline-flex items-center gap-1.5 text-rose-700">
                  <span className="h-2.5 w-2.5 rounded-xs bg-rose-600" />
                  هزینه
                </span>
              </div>
            </div>

            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={monthlyBars}
                  margin={{ top: 8, right: 8, left: 12, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="label"
                    reversed
                    tick={{ fontSize: 11, fill: "#475569" }}
                  />
                  <YAxis
                    orientation="right"
                    width={68}
                    tick={{ fontSize: 11, fill: "#475569" }}
                    tickFormatter={(v: number) =>
                      formatPersianAxisTick(
                        v,
                        displayCurrency.effectiveCurrency
                      )
                    }
                  />
                  <Tooltip
                    content={
                      <MonthlyTooltip displayCurrency={displayCurrency} />
                    }
                  />
                  <Bar
                    dataKey="incomeDisplay"
                    name="درآمد"
                    fill="#16a34a"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="expenseDisplay"
                    name="هزینه"
                    fill="#dc2626"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </>
      )}

      <AiAdvisorPanel period={selectedPeriod} monthTitle={selectedMonthTitle} />

      <InsightsPanel
        period={selectedPeriod}
        monthTitle={selectedMonthTitle}
        displayCurrency={displayCurrency}
      />
    </div>
  );
}
