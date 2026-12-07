import { describe, expect, it } from "vitest";
import type { TagBreakdownItem } from "../api";
import { resolveDisplayCurrency } from "../money";
import {
  buildDailySpendSeries,
  buildDonutData,
  buildMonthlyBarSeries,
  formatPersianAxisTick,
} from "./index";

const TOMAN_DISPLAY = resolveDisplayCurrency("TOMAN", []);

describe("reports helpers", () => {
  it("merges tags under 3% into Other (سایر) in donut only and preserves sum", () => {
    const breakdown: TagBreakdownItem[] = [
      {
        tag_id: 1,
        name: "اجاره",
        color: "#2563eb",
        amount_rial: 950_000,
        count: 1,
        percent: 95.0,
      },
      {
        tag_id: 2,
        name: "قهوه",
        color: "#dc2626",
        amount_rial: 29_000,
        count: 1,
        percent: 2.9,
      },
      {
        tag_id: 3,
        name: "نان",
        color: "#16a34a",
        amount_rial: 21_000,
        count: 1,
        percent: 2.1,
      },
    ];

    const slices = buildDonutData(breakdown, 1_000_000);
    expect(slices).toHaveLength(2);
    expect(slices[0]).toMatchObject({ name: "اجاره", amountRial: 950_000 });
    expect(slices[1]).toMatchObject({
      key: "other",
      name: "سایر",
      amountRial: 50_000,
      percent: 5.0,
    });
    expect(slices.reduce((sum, s) => sum + s.amountRial, 0)).toBe(1_000_000);
  });

  it("fills all Jalali month days for daily spend series in Toman/Rial", () => {
    const points = buildDailySpendSeries(
      1404,
      7,
      [{ local_date: "2025-09-23", amount_rial: 250_000 }],
      TOMAN_DISPLAY
    );
    expect(points).toHaveLength(30);
    expect(points[0]).toMatchObject({
      day: 1,
      dayLabel: "۱",
      localDate: "2025-09-23",
      amountRial: 250_000,
      displayValue: 25_000,
    });
    expect(points[1]).toMatchObject({
      day: 2,
      dayLabel: "۲",
      amountRial: 0,
      displayValue: 0,
    });
  });

  it("builds monthly bar series and formats Persian axis ticks", () => {
    const bars = buildMonthlyBarSeries(
      [
        {
          label: "مهر ۱۴۰۴",
          from_utc: "2025-09-22T20:30:00Z",
          to_utc: "2025-10-22T20:30:00Z",
          income_rial: 1_000_000,
          expense_rial: 400_000,
        },
      ],
      TOMAN_DISPLAY
    );
    expect(bars[0]).toEqual({
      label: "مهر ۱۴۰۴",
      incomeRial: 1_000_000,
      expenseRial: 400_000,
      incomeDisplay: 100_000,
      expenseDisplay: 40_000,
    });
    expect(formatPersianAxisTick(125_000)).toBe("۱۲۵٬۰۰۰");
    expect(formatPersianAxisTick(0)).toBe("۰");
  });
});
