import { normalizeDigits, toPersianDigits } from "../normalize";

export const PERSIAN_THOUSANDS_SEPARATOR = "٬";
export const PERSIAN_DECIMAL_SEPARATOR = "٫";
export const RATE_SCALE = 10_000;

export type CurrencyUnit = "toman" | "rial";
export type TransactionType = "income" | "expense";

export interface CurrencyMeta {
  code: string;
  nameFa: string;
  symbol: string;
}

const CURRENCY_META_MAP: Record<string, CurrencyMeta> = {
  TOMAN: { code: "TOMAN", nameFa: "تومان", symbol: "ت" },
  IRR: { code: "IRR", nameFa: "ریال", symbol: "﷼" },
  USD: { code: "USD", nameFa: "دلار آمریکا", symbol: "$" },
  EUR: { code: "EUR", nameFa: "یورو", symbol: "€" },
  GBP: { code: "GBP", nameFa: "پوند بریتانیا", symbol: "£" },
  AED: { code: "AED", nameFa: "درهم امارات", symbol: "د.إ" },
  TRY: { code: "TRY", nameFa: "لیر ترکیه", symbol: "₺" },
  CAD: { code: "CAD", nameFa: "دلار کانادا", symbol: "C$" },
  CNY: { code: "CNY", nameFa: "یوان چین", symbol: "¥" },
  JPY: { code: "JPY", nameFa: "ین ژاپن", symbol: "¥" },
  KWD: { code: "KWD", nameFa: "دینار کویت", symbol: "د.ک" },
};

export function getCurrencyMeta(code: string): CurrencyMeta {
  const normalized = code.trim().toUpperCase();
  return (
    CURRENCY_META_MAP[normalized] ?? {
      code: normalized,
      nameFa: normalized,
      symbol: normalized.slice(0, 2),
    }
  );
}

export interface ExchangeRateItem {
  id: number;
  currency_code: string;
  rial_per_unit_x10000: number;
  source: string;
  updated_at: string;
  is_stale: boolean;
}

export interface ActiveDisplayCurrency {
  requestedCurrency: string;
  effectiveCurrency: string;
  rialPerUnitX10000: number | null;
  isFallbackMissingRate: boolean;
  isStaleRate: boolean;
  rateUpdatedAt: string | null;
}

export interface FormatMoneyOptions {
  showUnit?: boolean;
  type?: TransactionType;
  showPlusForIncome?: boolean;
}

export interface FormatDisplayOptions {
  showUnit?: boolean;
  type?: TransactionType;
  showPlus?: boolean;
  signed?: boolean;
}

export type MoneyParseResult =
  { ok: true; amountRial: number } | { ok: false; error: string };

const decimalsCache = new Map<string, number>();
const intlCurrencyCache = new Map<string, Intl.NumberFormat>();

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

export function parseRateToX10000(raw: string): number {
  const normalized = normalizeDigits(raw)
    .replace(/[ \t\r\n\u00A0,٬_]/g, "")
    .replace(/٫/g, ".");

  if (!normalized || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) {
    throw new Error("Invalid exchange rate");
  }

  const canonical = normalized.startsWith(".") ? `0${normalized}` : normalized;
  const dotIndex = canonical.indexOf(".");
  const intPart = dotIndex === -1 ? canonical : canonical.slice(0, dotIndex);
  const fracPart = dotIndex === -1 ? "" : canonical.slice(dotIndex + 1);
  const significantFrac = fracPart.replace(/0+$/, "");

  if (significantFrac.length > 4) {
    throw new Error("Exchange rate supports at most 4 decimal places");
  }

  const paddedFrac = significantFrac.padEnd(4, "0");
  const scaled = Number(intPart) * RATE_SCALE + Number(paddedFrac);
  if (
    !Number.isFinite(scaled) ||
    !Number.isSafeInteger(scaled) ||
    scaled <= 0
  ) {
    throw new Error("Exchange rate must be greater than zero");
  }
  return scaled;
}

export function rateX10000ToInputString(rialPerUnitX10000: number): string {
  const whole = Math.floor(rialPerUnitX10000 / RATE_SCALE);
  const rem = rialPerUnitX10000 % RATE_SCALE;
  if (rem === 0) return String(whole);
  const frac = String(rem).padStart(4, "0").replace(/0+$/, "");
  return `${whole}.${frac}`;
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

export function getCurrencyDecimals(currencyCode: string): number {
  const code = currencyCode.toUpperCase();
  if (code === "TOMAN") return 1;
  if (code === "IRR") return 0;
  const cached = decimalsCache.get(code);
  if (cached !== undefined) return cached;
  const resolved =
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  decimalsCache.set(code, resolved);
  return resolved;
}

function getIsoFormatter(currencyCode: string): Intl.NumberFormat {
  const code = currencyCode.toUpperCase();
  const existing = intlCurrencyCache.get(code);
  if (existing) return existing;
  const decimals = getCurrencyDecimals(code);
  const formatter = new Intl.NumberFormat("fa-IR", {
    style: "currency",
    currency: code,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  intlCurrencyCache.set(code, formatter);
  return formatter;
}

export function convertRialToCurrencyNumber(
  amountRial: number,
  rialPerUnitX10000: number,
  decimals: number
): number {
  if (!Number.isSafeInteger(amountRial)) {
    throw new RangeError("amountRial must be a safe integer");
  }
  if (!Number.isSafeInteger(rialPerUnitX10000) || rialPerUnitX10000 <= 0) {
    throw new RangeError("rialPerUnitX10000 must be a positive safe integer");
  }
  const sign = amountRial < 0 ? -1 : 1;
  const absRial = BigInt(Math.abs(amountRial));
  const minorScale = 10n ** BigInt(decimals);
  const numerator = absRial * BigInt(RATE_SCALE) * minorScale;
  const denom = BigInt(rialPerUnitX10000);
  const minorUnits = (numerator + denom / 2n) / denom;
  return sign * (Number(minorUnits) / Number(minorScale));
}

export function resolveDisplayCurrency(
  requestedCurrency: string,
  rates: ExchangeRateItem[]
): ActiveDisplayCurrency {
  const normalized = requestedCurrency.trim().toUpperCase() || "TOMAN";
  if (normalized === "TOMAN" || normalized === "IRR") {
    return {
      requestedCurrency: normalized,
      effectiveCurrency: normalized,
      rialPerUnitX10000: null,
      isFallbackMissingRate: false,
      isStaleRate: false,
      rateUpdatedAt: null,
    };
  }

  const matched = rates.find((r) => r.currency_code === normalized);
  if (!matched) {
    return {
      requestedCurrency: normalized,
      effectiveCurrency: "TOMAN",
      rialPerUnitX10000: null,
      isFallbackMissingRate: true,
      isStaleRate: false,
      rateUpdatedAt: null,
    };
  }

  return {
    requestedCurrency: normalized,
    effectiveCurrency: normalized,
    rialPerUnitX10000: matched.rial_per_unit_x10000,
    isFallbackMissingRate: false,
    isStaleRate: matched.is_stale,
    rateUpdatedAt: matched.updated_at,
  };
}

export function formatDisplayAmount(
  amountRial: number,
  display: ActiveDisplayCurrency,
  options: FormatDisplayOptions = {}
): string {
  const code = display.effectiveCurrency;
  if (code === "TOMAN" || code === "IRR") {
    const unit: CurrencyUnit = code === "IRR" ? "rial" : "toman";
    if (options.signed) {
      return formatSignedMoney(amountRial, unit, {
        showUnit: options.showUnit ?? true,
        showPlus: options.showPlus,
      });
    }
    return formatMoney(amountRial, unit, {
      showUnit: options.showUnit ?? true,
      type: options.type,
      showPlusForIncome: options.showPlus,
    });
  }

  if (!Number.isSafeInteger(amountRial)) {
    throw new RangeError("amountRial must be a safe integer");
  }
  const rialPerUnitX10000 = display.rialPerUnitX10000;
  if (!rialPerUnitX10000) {
    return formatMoney(Math.abs(amountRial), "toman", {
      showUnit: options.showUnit ?? true,
    });
  }

  const decimals = getCurrencyDecimals(code);
  const absConverted = convertRialToCurrencyNumber(
    Math.abs(amountRial),
    rialPerUnitX10000,
    decimals
  );
  const body = getIsoFormatter(code).format(absConverted);

  let sign = "";
  if (amountRial !== 0) {
    if (options.signed) {
      if (amountRial < 0) sign = "-";
      else if (options.showPlus) sign = "+";
    } else if (options.type === "expense") {
      sign = "-";
    } else if (options.type === "income" && options.showPlus) {
      sign = "+";
    }
  }

  return `${sign}${body}`;
}

export function rialToDisplayInputUnit(
  display: ActiveDisplayCurrency
): CurrencyUnit {
  return display.effectiveCurrency === "IRR" ? "rial" : "toman";
}

export function rialToChartDisplayValue(
  amountRial: number,
  display: ActiveDisplayCurrency
): number {
  if (display.effectiveCurrency === "IRR") return amountRial;
  if (display.effectiveCurrency === "TOMAN" || !display.rialPerUnitX10000) {
    return amountRial / 10;
  }
  return convertRialToCurrencyNumber(
    amountRial,
    display.rialPerUnitX10000,
    getCurrencyDecimals(display.effectiveCurrency)
  );
}
