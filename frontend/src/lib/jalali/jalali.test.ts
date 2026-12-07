import { describe, expect, it } from "vitest";
import {
  formatJalaliDate,
  formatJalaliLocalDate,
  formatJalaliMonthTitle,
  isLeapJalaliYear,
  isValidJalaliDate,
  jalaliDateRangeToUtc,
  jalaliMonthLength,
  jalaliMonthRange,
  parseJalaliDateInput,
  shiftJalaliMonth,
  toJalaliDate,
  toTehranLocalDate,
} from "./index";

describe("jalali", () => {
  it("handles 1 Farvardin and Tehran midnight boundaries", () => {
    // 2025-03-20T20:29:59.999Z -> 23:59:59.999 Tehran on 30 Esfand 1403
    const beforeMidnight = "2025-03-20T20:29:59.999Z";
    expect(toTehranLocalDate(beforeMidnight)).toBe("2025-03-20");
    expect(toJalaliDate(beforeMidnight)).toEqual({ jy: 1403, jm: 12, jd: 30 });
    expect(formatJalaliDate(beforeMidnight)).toBe("۱۴۰۳/۱۲/۳۰");

    // 2025-03-20T20:30:00.000Z -> 00:00:00.000 Tehran on 1 Farvardin 1404
    const atMidnight = "2025-03-20T20:30:00.000Z";
    expect(toTehranLocalDate(atMidnight)).toBe("2025-03-21");
    expect(toJalaliDate(atMidnight)).toEqual({ jy: 1404, jm: 1, jd: 1 });
    expect(formatJalaliDate(atMidnight, { monthName: true })).toBe(
      "۱ فروردین ۱۴۰۴"
    );

    const farvardin1404 = jalaliMonthRange(1404, 1);
    expect(farvardin1404).toEqual({
      jy: 1404,
      jm: 1,
      daysInMonth: 31,
      fromUtc: "2025-03-20T20:30:00.000Z",
      toUtc: "2025-04-20T20:30:00.000Z",
      localDateFrom: "2025-03-21",
      localDateTo: "2025-04-20",
    });
    expect(beforeMidnight < farvardin1404.fromUtc).toBe(true);
    expect(atMidnight >= farvardin1404.fromUtc).toBe(true);
    expect(atMidnight < farvardin1404.toUtc).toBe(true);
  });

  it("handles 30 Esfand in leap (1403) and non-leap (1402, 1404) years", () => {
    expect(isLeapJalaliYear(1403)).toBe(true);
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(isValidJalaliDate(1403, 12, 30)).toBe(true);

    expect(isLeapJalaliYear(1402)).toBe(false);
    expect(jalaliMonthLength(1402, 12)).toBe(29);
    expect(isValidJalaliDate(1402, 12, 30)).toBe(false);

    expect(isLeapJalaliYear(1404)).toBe(false);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(isValidJalaliDate(1404, 12, 30)).toBe(false);

    expect(jalaliMonthRange(1403, 12)).toEqual({
      jy: 1403,
      jm: 12,
      daysInMonth: 30,
      fromUtc: "2025-02-18T20:30:00.000Z",
      toUtc: "2025-03-20T20:30:00.000Z",
      localDateFrom: "2025-02-19",
      localDateTo: "2025-03-20",
    });

    expect(jalaliMonthRange(1402, 12)).toEqual({
      jy: 1402,
      jm: 12,
      daysInMonth: 29,
      fromUtc: "2024-02-19T20:30:00.000Z",
      toUtc: "2024-03-19T20:30:00.000Z",
      localDateFrom: "2024-02-20",
      localDateTo: "2024-03-19",
    });
  });

  it("handles Mehr 1 in post-DST and historical-DST years", () => {
    // 1404-07-01 = 2025-09-23 (fixed +03:30)
    const mehr1404 = jalaliMonthRange(1404, 7);
    expect(mehr1404).toEqual({
      jy: 1404,
      jm: 7,
      daysInMonth: 30,
      fromUtc: "2025-09-22T20:30:00.000Z",
      toUtc: "2025-10-22T20:30:00.000Z",
      localDateFrom: "2025-09-23",
      localDateTo: "2025-10-22",
    });
    expect(
      formatJalaliDate("2025-09-22T20:30:00.000Z", { monthName: true })
    ).toBe("۱ مهر ۱۴۰۴");

    // Historical DST (1400): Shahrivar started in +04:30 (2021-08-23 00:00 IRDT = 2021-08-22T19:30Z)
    // and ended at 1400-07-01 (2021-09-23 00:00 IRST = 2021-09-22T20:30Z)
    const shahrivar1400 = jalaliMonthRange(1400, 6);
    expect(shahrivar1400).toEqual({
      jy: 1400,
      jm: 6,
      daysInMonth: 31,
      fromUtc: "2021-08-22T19:30:00.000Z",
      toUtc: "2021-09-22T20:30:00.000Z",
      localDateFrom: "2021-08-23",
      localDateTo: "2021-09-22",
    });
  });

  it("formats local_date strings and shifts months across year boundaries", () => {
    expect(formatJalaliLocalDate("2025-03-21")).toBe("۱۴۰۴/۰۱/۰۱");
    expect(formatJalaliLocalDate("2025-03-20", { monthName: true })).toBe(
      "۳۰ اسفند ۱۴۰۳"
    );
    expect(formatJalaliMonthTitle(1404, 7)).toBe("مهر ۱۴۰۴");
    expect(shiftJalaliMonth(1403, 12, 1)).toEqual({ jy: 1404, jm: 1 });
    expect(shiftJalaliMonth(1404, 1, -1)).toEqual({ jy: 1403, jm: 12 });
  });

  it("parses Jalali date inputs and converts custom ranges to UTC", () => {
    expect(parseJalaliDateInput("۱۴۰۴/۰۷/۰۱")).toEqual({
      jy: 1404,
      jm: 7,
      jd: 1,
    });
    expect(parseJalaliDateInput("1402/12/30")).toBeNull();
    expect(parseJalaliDateInput("1403/12/30")).toEqual({
      jy: 1403,
      jm: 12,
      jd: 30,
    });

    const range = jalaliDateRangeToUtc("۱۴۰۴/۰۷/۰۱", "۱۴۰۴/۰۷/۳۰");
    expect(range).toEqual({
      fromUtc: "2025-09-22T20:30:00.000Z",
      toUtc: "2025-10-22T20:30:00.000Z",
    });

    expect(jalaliDateRangeToUtc("1402/12/30", "").error).toBeTruthy();
  });
});
