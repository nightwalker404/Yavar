import { normalizeDigits, toPersianDigits } from "../normalize";

export const PERSIAN_THOUSANDS_SEPARATOR = "٬";
export const PERSIAN_DECIMAL_SEPARATOR = "٫";

export type CurrencyUnit = "toman" | "rial";
export type TransactionType = "income" | "expense";

export interface FormatMoneyOptions {
  showUnit?: boolean;
  type?: TransactionType;
  showPlusForIncome?: boolean;
}

export type MoneyParseResult =
  { ok: true; amountRial: number } | { ok: false; error: string };

export function parseMoneyToRial(
  raw: string,
  unit: CurrencyUnit = "toman"
): number {
  const normalized = normalizeDigits(raw)
    .replace(/[ \t\r\n\u00A0,٬_]/g, "")
    .replace(/٫/g, ".");

  if (!normalized) {
    throw new Error("Amount cannot be empty");
  }

  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) {
    throw new Error("Invalid money amount");
  }

  const canonical = normalized.startsWith(".") ? `0${normalized}` : normalized;
  const dotIndex = canonical.indexOf(".");

  let amountRial: number;
  if (unit === "rial") {
    if (dotIndex !== -1) {
      throw new Error("Rial amounts cannot contain decimals");
    }
    amountRial = Number(canonical);
  } else {
    const intPart = dotIndex === -1 ? canonical : canonical.slice(0, dotIndex);
    const fracPart = dotIndex === -1 ? "" : canonical.slice(dotIndex + 1);
    const significantFrac = fracPart.replace(/0+$/, "");

    if (significantFrac.length > 1) {
      throw new Error("Toman decimals must convert to whole Rial");
    }

    const tenths = significantFrac.length === 1 ? Number(significantFrac) : 0;
    amountRial = Number(intPart) * 10 + tenths;
  }

  if (!Number.isFinite(amountRial) || !Number.isSafeInteger(amountRial)) {
    throw new Error("Amount is too large");
  }
  if (amountRial <= 0) {
    throw new Error("Amount must be greater than zero");
  }

  return amountRial;
}

export function tryParseMoneyToRial(
  raw: string,
  unit: CurrencyUnit = "toman"
): MoneyParseResult {
  try {
    return { ok: true, amountRial: parseMoneyToRial(raw, unit) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid money amount",
    };
  }
}

export function formatGroupedInteger(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("Value must be a non-negative safe integer");
  }
  const raw = String(value);
  const grouped = raw.replace(
    /\B(?=(\d{3})+(?!\d))/g,
    PERSIAN_THOUSANDS_SEPARATOR
  );
  return toPersianDigits(grouped);
}

export function formatMoney(
  amountRial: number,
  unit: CurrencyUnit = "toman",
  options: FormatMoneyOptions = {}
): string {
  if (!Number.isSafeInteger(amountRial) || amountRial < 0) {
    throw new RangeError("amountRial must be a non-negative safe integer");
  }

  let body: string;
  if (unit === "rial") {
    body = formatGroupedInteger(amountRial);
  } else {
    const wholeToman = Math.floor(amountRial / 10);
    const remainderRial = amountRial % 10;
    const wholeFormatted = formatGroupedInteger(wholeToman);
    body =
      remainderRial === 0
        ? wholeFormatted
        : `${wholeFormatted}${PERSIAN_DECIMAL_SEPARATOR}${toPersianDigits(remainderRial)}`;
  }

  let sign = "";
  if (amountRial > 0) {
    if (options.type === "expense") {
      sign = "-";
    } else if (options.type === "income" && options.showPlusForIncome) {
      sign = "+";
    }
  }

  const unitSuffix = options.showUnit
    ? unit === "toman"
      ? " تومان"
      : " ریال"
    : "";

  return `${sign}${body}${unitSuffix}`;
}

export function formatSignedMoney(
  signedAmountRial: number,
  unit: CurrencyUnit = "toman",
  options: { showUnit?: boolean; showPlus?: boolean } = {}
): string {
  if (!Number.isSafeInteger(signedAmountRial)) {
    throw new RangeError("signedAmountRial must be a safe integer");
  }
  const abs = Math.abs(signedAmountRial);
  const formatted = formatMoney(abs, unit, { showUnit: options.showUnit });
  if (signedAmountRial < 0) return `-${formatted}`;
  if (signedAmountRial > 0 && options.showPlus) return `+${formatted}`;
  return formatted;
}

export function rialToInputString(
  amountRial: number,
  unit: CurrencyUnit = "toman"
): string {
  if (!Number.isSafeInteger(amountRial) || amountRial < 0) {
    throw new RangeError("amountRial must be a non-negative safe integer");
  }
  if (unit === "rial") {
    return String(amountRial);
  }
  const whole = Math.floor(amountRial / 10);
  const rem = amountRial % 10;
  return rem === 0 ? String(whole) : `${whole}.${rem}`;
}
