import {
  isLeapJalaaliYear as jalaaliIsLeapYear,
  isValidJalaaliDate as jalaaliIsValidDate,
  jalaaliMonthLength as jalaaliGetMonthLength,
  toGregorian,
  toJalaali,
} from "jalaali-js";
import { normalizeDigits, toPersianDigits } from "../normalize";

export const TEHRAN_TIMEZONE = "Asia/Tehran";

export const JALALI_MONTH_NAMES = [
  "فروردین",
  "اردیبهشت",
  "خرداد",
  "تیر",
  "مرداد",
  "شهریور",
  "مهر",
  "آبان",
  "آذر",
  "دی",
  "بهمن",
  "اسفند",
] as const;

export interface JalaliDate {
  jy: number;
  jm: number;
  jd: number;
}

export interface JalaliMonth {
  jy: number;
  jm: number;
}

export interface JalaliMonthRange {
  jy: number;
  jm: number;
  daysInMonth: number;
  fromUtc: string;
  toUtc: string;
  localDateFrom: string;
  localDateTo: string;
}

export interface FormatJalaliOptions {
  persianDigits?: boolean;
  monthName?: boolean;
}

interface TehranWallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const tehranFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TEHRAN_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function pad4(n: number): string {
  return String(n).padStart(4, "0");
}

function toValidDate(input: Date | string): Date {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date: ${String(input)}`);
  }
  return date;
}

function getTehranWallParts(utcMs: number): TehranWallParts {
  const parts = tehranFormatter.formatToParts(new Date(utcMs));
  const lookup: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      lookup[part.type] = Number(part.value);
    }
  }
  return {
    year: lookup.year,
    month: lookup.month,
    day: lookup.day,
    hour: lookup.hour,
    minute: lookup.minute,
    second: lookup.second,
  };
}

function getTehranOffsetMs(utcMs: number): number {
  const wholeSecondMs = Math.floor(utcMs / 1000) * 1000;
  const p = getTehranWallParts(wholeSecondMs);
  const wallAsUtcMs = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second
  );
  return wallAsUtcMs - wholeSecondMs;
}

export function tehranWallClockToUtc(
  gy: number,
  gm: number,
  gd: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): Date {
  const wallAsUtcMs = Date.UTC(gy, gm - 1, gd, hour, minute, second, ms);
  const offset1 = getTehranOffsetMs(wallAsUtcMs);
  const utcGuess = wallAsUtcMs - offset1;
  const offset2 = getTehranOffsetMs(utcGuess);
  return new Date(wallAsUtcMs - offset2);
}

export function toTehranLocalDate(input: Date | string): string {
  const date = toValidDate(input);
  const parts = getTehranWallParts(date.getTime());
  return `${pad4(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

export function toJalaliDate(input: Date | string): JalaliDate {
  const date = toValidDate(input);
  const parts = getTehranWallParts(date.getTime());
  return toJalaali(parts.year, parts.month, parts.day);
}

export function localDateToJalali(localDate: string): JalaliDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate.trim());
  if (!match) {
    throw new RangeError(`Invalid local date: ${localDate}`);
  }
  const gy = Number(match[1]);
  const gm = Number(match[2]);
  const gd = Number(match[3]);
  return toJalaali(gy, gm, gd);
}

function renderJalaliDate(
  { jy, jm, jd }: JalaliDate,
  options: FormatJalaliOptions = {}
): string {
  const usePersian = options.persianDigits ?? true;
  if (options.monthName) {
    const label = `${jd} ${JALALI_MONTH_NAMES[jm - 1]} ${jy}`;
    return usePersian ? toPersianDigits(label) : label;
  }
  const formatted = `${pad4(jy)}/${pad2(jm)}/${pad2(jd)}`;
  return usePersian ? toPersianDigits(formatted) : formatted;
}

export function formatJalaliDate(
  input: Date | string,
  options: FormatJalaliOptions = {}
): string {
  return renderJalaliDate(toJalaliDate(input), options);
}

export function formatJalaliLocalDate(
  localDate: string,
  options: FormatJalaliOptions = {}
): string {
  return renderJalaliDate(localDateToJalali(localDate), options);
}

export function formatJalaliMonthTitle(
  jy: number,
  jm: number,
  persianDigits = true
): string {
  if (!Number.isInteger(jm) || jm < 1 || jm > 12) {
    throw new RangeError(`Invalid Jalali month: ${jm}`);
  }
  const title = `${JALALI_MONTH_NAMES[jm - 1]} ${jy}`;
  return persianDigits ? toPersianDigits(title) : title;
}

export function isLeapJalaliYear(jy: number): boolean {
  return jalaaliIsLeapYear(jy);
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (!Number.isInteger(jm) || jm < 1 || jm > 12) {
    throw new RangeError(`Invalid Jalali month: ${jm}`);
  }
  return jalaaliGetMonthLength(jy, jm);
}

export function isValidJalaliDate(jy: number, jm: number, jd: number): boolean {
  return jalaaliIsValidDate(jy, jm, jd);
}

export function shiftJalaliMonth(
  jy: number,
  jm: number,
  delta: number
): JalaliMonth {
  if (!Number.isInteger(jm) || jm < 1 || jm > 12) {
    throw new RangeError(`Invalid Jalali month: ${jm}`);
  }
  const totalMonths = jy * 12 + (jm - 1) + delta;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (((totalMonths % 12) + 12) % 12) + 1;
  return { jy: nextYear, jm: nextMonth };
}

export function getCurrentJalaliMonth(now: Date = new Date()): JalaliMonth {
  const { jy, jm } = toJalaliDate(now);
  return { jy, jm };
}

export function jalaliMonthRange(jy: number, jm: number): JalaliMonthRange {
  if (!Number.isInteger(jy) || jy < 1) {
    throw new RangeError(`Invalid Jalali year: ${jy}`);
  }
  if (!Number.isInteger(jm) || jm < 1 || jm > 12) {
    throw new RangeError(`Invalid Jalali month: ${jm}`);
  }

  const daysInMonth = jalaaliGetMonthLength(jy, jm);
  const startG = toGregorian(jy, jm, 1);
  const lastG = toGregorian(jy, jm, daysInMonth);
  const next = shiftJalaliMonth(jy, jm, 1);
  const nextG = toGregorian(next.jy, next.jm, 1);

  const fromUtc = tehranWallClockToUtc(
    startG.gy,
    startG.gm,
    startG.gd,
    0,
    0,
    0,
    0
  ).toISOString();
  const toUtc = tehranWallClockToUtc(
    nextG.gy,
    nextG.gm,
    nextG.gd,
    0,
    0,
    0,
    0
  ).toISOString();

  return {
    jy,
    jm,
    daysInMonth,
    fromUtc,
    toUtc,
    localDateFrom: `${pad4(startG.gy)}-${pad2(startG.gm)}-${pad2(startG.gd)}`,
    localDateTo: `${pad4(lastG.gy)}-${pad2(lastG.gm)}-${pad2(lastG.gd)}`,
  };
}

export function parseJalaliDateInput(raw: string): JalaliDate | null {
  const normalized = normalizeDigits(raw).trim();
  if (!normalized) return null;
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(normalized);
  if (!match) return null;
  const jy = Number(match[1]);
  const jm = Number(match[2]);
  const jd = Number(match[3]);
  if (!jalaaliIsValidDate(jy, jm, jd)) return null;
  return { jy, jm, jd };
}

export function jalaliDateRangeToUtc(
  fromJalali?: string,
  toJalali?: string
): { fromUtc?: string; toUtc?: string; error?: string } {
  let fromUtc: string | undefined;
  let toUtc: string | undefined;

  if (fromJalali && fromJalali.trim()) {
    const parsedFrom = parseJalaliDateInput(fromJalali);
    if (!parsedFrom) {
      return { error: "تاریخ شروع نامعتبر است (مثال: ۱۴۰۴/۰۷/۰۱)" };
    }
    const g = toGregorian(parsedFrom.jy, parsedFrom.jm, parsedFrom.jd);
    fromUtc = tehranWallClockToUtc(g.gy, g.gm, g.gd, 0, 0, 0, 0).toISOString();
  }

  if (toJalali && toJalali.trim()) {
    const parsedTo = parseJalaliDateInput(toJalali);
    if (!parsedTo) {
      return { error: "تاریخ پایان نامعتبر است (مثال: ۱۴۰۴/۰۷/۳۰)" };
    }
    const g = toGregorian(parsedTo.jy, parsedTo.jm, parsedTo.jd);
    const nextDay = new Date(Date.UTC(g.gy, g.gm - 1, g.gd + 1));
    toUtc = tehranWallClockToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      0,
      0,
      0,
      0
    ).toISOString();
  }

  return { fromUtc, toUtc };
}

export function getRecentJalaliMonths(
  count = 12,
  now: Date = new Date()
): JalaliMonth[] {
  const current = getCurrentJalaliMonth(now);
  const months: JalaliMonth[] = [];
  for (let i = 0; i < count; i += 1) {
    months.push(shiftJalaliMonth(current.jy, current.jm, -i));
  }
  return months;
}

export function toDateTimeLocalValue(date: Date | string): string {
  const d = toValidDate(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
