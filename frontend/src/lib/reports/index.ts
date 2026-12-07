import { toGregorian } from "jalaali-js";
import type { DailySpendItem, MonthlyBarItem, TagBreakdownItem } from "../api";
import { formatJalaliLocalDate, jalaliMonthLength } from "../jalali";
import {
  formatGroupedInteger,
  getCurrencyDecimals,
  rialToChartDisplayValue,
  type ActiveDisplayCurrency,
} from "../money";
import { toPersianDigits } from "../normalize";

export const OTHER_SLICE_COLOR = "#94a3b8";
export const SMALL_TAG_THRESHOLD_PERCENT = 3;

export interface DonutSlice {
  key: string;
  name: string;
  color: string;
  amountRial: number;
  percent: number;
}

export interface DailyChartPoint {
  day: number;
  dayLabel: string;
  localDate: string;
  fullLabel: string;
  amountRial: number;
  displayValue: number;
}

export interface MonthlyBarPoint {
  label: string;
  incomeRial: number;
  expenseRial: number;
  incomeDisplay: number;
  expenseDisplay: number;
}

export function buildDonutData(
  tagBreakdown: TagBreakdownItem[],
  totalExpenseRial: number
): DonutSlice[] {
  if (totalExpenseRial <= 0 || tagBreakdown.length === 0) {
    return [];
  }

  const slices: DonutSlice[] = [];
  let otherAmountRial = 0;

  for (const item of tagBreakdown) {
    const exactPercent = (item.amount_rial / totalExpenseRial) * 100;
    if (exactPercent < SMALL_TAG_THRESHOLD_PERCENT) {
      otherAmountRial += item.amount_rial;
    } else {
      slices.push({
        key: `tag-${item.tag_id}`,
        name: item.name,
        color: item.color,
        amountRial: item.amount_rial,
        percent: Math.round(exactPercent * 10) / 10,
      });
    }
  }

  if (otherAmountRial > 0) {
    const otherPercent = (otherAmountRial / totalExpenseRial) * 100;
    slices.push({
      key: "other",
      name: "سایر",
      color: OTHER_SLICE_COLOR,
      amountRial: otherAmountRial,
      percent: Math.round(otherPercent * 10) / 10,
    });
  }

  return slices;
}

export function buildDailySpendSeries(
  jy: number,
  jm: number,
  dailySpend: DailySpendItem[],
  display: ActiveDisplayCurrency
): DailyChartPoint[] {
  const daysInMonth = jalaliMonthLength(jy, jm);
  const byDate = new Map<string, number>();
  for (const row of dailySpend) {
    byDate.set(row.local_date, row.amount_rial);
  }

  const pad2 = (n: number) => String(n).padStart(2, "0");
  const pad4 = (n: number) => String(n).padStart(4, "0");

  const points: DailyChartPoint[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const g = toGregorian(jy, jm, day);
    const localDate = `${pad4(g.gy)}-${pad2(g.gm)}-${pad2(g.gd)}`;
    const amountRial = byDate.get(localDate) ?? 0;
    points.push({
      day,
      dayLabel: toPersianDigits(day),
      localDate,
      fullLabel: formatJalaliLocalDate(localDate, { monthName: true }),
      amountRial,
      displayValue: rialToChartDisplayValue(amountRial, display),
    });
  }
  return points;
}

export function buildMonthlyBarSeries(
  monthlyBars: MonthlyBarItem[],
  display: ActiveDisplayCurrency
): MonthlyBarPoint[] {
  return monthlyBars.map((item) => ({
    label: item.label,
    incomeRial: item.income_rial,
    expenseRial: item.expense_rial,
    incomeDisplay: rialToChartDisplayValue(item.income_rial, display),
    expenseDisplay: rialToChartDisplayValue(item.expense_rial, display),
  }));
}

export function formatPersianAxisTick(
  value: number,
  currencyCode = "TOMAN"
): string {
  if (currencyCode === "TOMAN" || currencyCode === "IRR") {
    const rounded = Math.round(value);
    if (rounded < 0) {
      return `-${formatGroupedInteger(Math.abs(rounded))}`;
    }
    return formatGroupedInteger(rounded);
  }
  const decimals = getCurrencyDecimals(currencyCode);
  return new Intl.NumberFormat("fa-IR", {
    maximumFractionDigits: decimals,
  }).format(value);
}
