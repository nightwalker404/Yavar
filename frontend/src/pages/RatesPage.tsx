import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  deleteRate,
  syncRates,
  upsertRate,
  type RatesListResponse,
} from "../lib/api";
import { formatJalaliDate } from "../lib/jalali";
import {
  formatDisplayAmount,
  formatMoney,
  getCurrencyMeta,
  parseRateToX10000,
  RATE_SCALE,
  rateX10000ToInputString,
  type ActiveDisplayCurrency,
  type ExchangeRateItem,
} from "../lib/money";
import { normalizeDigits, toPersianDigits } from "../lib/normalize";

interface RatesPageProps {
  ratesData: RatesListResponse | undefined;
  isLoading: boolean;
  activeCurrency: string;
  onSelectDisplayCurrency: (code: string) => void;
}

const SOURCE_LABELS: Record<string, string> = {
  market_ir: "بازار آزاد ایران (والکس + جهانی)",
  er_api: "نرخ بین‌المللی (ExchangeRate API)",
  manual: "تنظیم دستی",
};

const SOURCE_SHORT_LABELS: Record<string, string> = {
  market_ir: "بازار آزاد",
  er_api: "API جهانی",
  manual: "دستی",
};

function RateMonitorCard({
  code,
  rate,
  isSelected,
  onUseCurrency,
}: {
  code: string;
  rate: ExchangeRateItem | undefined;
  isSelected: boolean;
  onUseCurrency: (code: string) => void;
}) {
  const queryClient = useQueryClient();
  const meta = getCurrencyMeta(code);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() =>
    rate ? rateX10000ToInputString(rate.rial_per_unit_x10000) : ""
  );
  const [error, setError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: (scaled: number) => upsertRate(code, scaled, "manual"),
    onSuccess: () => {
      setError(null);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["rates"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "خطا در ذخیره نرخ");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteRate(code),
    onSuccess: () => {
      setDraft("");
      setError(null);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["rates"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "خطا در حذف نرخ");
    },
  });

  const headlineRial = rate
    ? Math.round(rate.rial_per_unit_x10000 / RATE_SCALE)
    : null;

  let previewRial: number | null = null;
  if (editing && draft.trim()) {
    try {
      previewRial = Math.round(parseRateToX10000(draft) / RATE_SCALE);
    } catch {
      previewRial = null;
    }
  }

  function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const scaled = parseRateToX10000(draft);
      saveMutation.mutate(scaled);
    } catch (err) {
      setError(err instanceof Error ? err.message : "نرخ نامعتبر است");
    }
  }

  function openEditor() {
    setDraft(rate ? rateX10000ToInputString(rate.rial_per_unit_x10000) : "");
    setError(null);
    setEditing((prev) => !prev);
  }

  const badgeTone = !rate
    ? "bg-slate-100 text-slate-500"
    : rate.is_stale
      ? "bg-amber-100 text-amber-800"
      : rate.source === "manual"
        ? "bg-blue-50 text-blue-700"
        : "bg-emerald-100 text-emerald-800";

  const badgeLabel = !rate
    ? "همگام‌نشده"
    : rate.is_stale
      ? "قدیمی"
      : (SOURCE_SHORT_LABELS[rate.source] ?? rate.source);

  return (
    <li
      className={`flex flex-col justify-between rounded-2xl border bg-white p-4 shadow-2xs transition ${
        isSelected
          ? "border-blue-600 ring-2 ring-blue-100"
          : "border-slate-200 hover:border-slate-300"
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span
              dir="ltr"
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold ${
                isSelected
                  ? "bg-blue-600 text-white"
                  : "bg-slate-100 text-slate-800"
              }`}
            >
              {meta.symbol}
            </span>
            <div>
              <span className="block text-sm font-bold text-slate-900">
                {meta.nameFa}
              </span>
              <span
                dir="ltr"
                className="block text-[11px] font-semibold text-slate-400"
              >
                {code}
              </span>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${badgeTone}`}
          >
            {rate && !rate.is_stale && rate.source !== "manual" && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
            )}
            {badgeLabel}
          </span>
        </div>

        <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
          {headlineRial !== null ? (
            <>
              <div
                dir="ltr"
                className="text-lg font-bold text-slate-900 tabular-nums"
              >
                {formatMoney(headlineRial, "toman", { showUnit: true })}
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <span dir="ltr" className="tabular-nums">
                  {formatMoney(headlineRial, "rial", { showUnit: true })}
                </span>
                {rate && (
                  <span>بروزرسانی: {formatJalaliDate(rate.updated_at)}</span>
                )}
              </div>
            </>
          ) : (
            <p className="py-2 text-center text-xs text-slate-500">
              هنوز دریافت نشده — دکمه بروزرسانی را بزنید.
            </p>
          )}
        </div>
      </div>

      {editing ? (
        <form onSubmit={handleSave} className="mt-3 space-y-2">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              aria-label={`نرخ ${code} به ریال`}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
              placeholder="نرخ به ریال (مثلاً 3000000)"
              className="min-w-0 flex-1 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              ذخیره
            </button>
          </div>

          {previewRial !== null && previewRial > 0 && (
            <p className="text-[11px] text-slate-500">
              معادل {formatMoney(previewRial, "toman", { showUnit: true })}
            </p>
          )}

          {error && (
            <p role="alert" className="text-[11px] text-rose-700">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="text-slate-500 hover:text-slate-800"
            >
              انصراف
            </button>
            {rate && (
              <button
                type="button"
                onClick={() => deleteMutation.mutate()}
                disabled={deleteMutation.isPending}
                aria-label={`حذف نرخ ${code}`}
                className="font-medium text-rose-700 hover:underline"
              >
                حذف نرخ
              </button>
            )}
          </div>
        </form>
      ) : (
        <div className="mt-3 flex items-center justify-between gap-2">
          {rate ? (
            <button
              type="button"
              onClick={() => onUseCurrency(code)}
              className={`flex-1 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                isSelected
                  ? "bg-blue-600 text-white"
                  : "bg-slate-100 text-slate-800 hover:bg-slate-200"
              }`}
            >
              {isSelected ? "ارز فعال نمایش ✓" : "نمایش با این ارز"}
            </button>
          ) : (
            <span className="flex-1 text-[11px] text-slate-400">
              آماده همگام‌سازی خودکار
            </span>
          )}

          <button
            type="button"
            onClick={openEditor}
            aria-label={`تنظیم دستی ${code}`}
            className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
          >
            تنظیم دستی
          </button>
        </div>
      )}
    </li>
  );
}

export function RatesPage({
  ratesData,
  isLoading,
  activeCurrency,
  onSelectDisplayCurrency,
}: RatesPageProps) {
  const queryClient = useQueryClient();
  const [selectedSource, setSelectedSource] = useState<string>("");
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [calcCode, setCalcCode] = useState<string>("USD");
  const [calcAmountRaw, setCalcAmountRaw] = useState<string>("100");
  const [customOpen, setCustomOpen] = useState(false);
  const [customCode, setCustomCode] = useState("");
  const [customRateRaw, setCustomRateRaw] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);

  const items = useMemo(() => ratesData?.items ?? [], [ratesData?.items]);
  const rateByCode = useMemo(
    () => new Map(items.map((item) => [item.currency_code, item])),
    [items]
  );

  const autoSources = (ratesData?.sources ?? []).filter(
    (src) => src.supports_auto_fetch
  );
  const effectiveSource = autoSources.some((src) => src.name === selectedSource)
    ? selectedSource
    : (autoSources[0]?.name ?? "");

  const syncMutation = useMutation({
    mutationFn: ({
      source,
      currency_codes,
    }: {
      source: string;
      currency_codes: string[];
    }) => syncRates({ source, currency_codes }),
    onSuccess: (updated) => {
      setSyncError(null);
      setSyncNotice(
        `${toPersianDigits(updated.length)} نرخ از API با موفقیت به‌روزرسانی شد.`
      );
      void queryClient.invalidateQueries({ queryKey: ["rates"] });
    },
    onError: (err) => {
      setSyncNotice(null);
      setSyncError(
        err instanceof Error
          ? err.message
          : "خطا در دریافت خودکار نرخ‌ها از API"
      );
    },
  });

  const addCustomMutation = useMutation({
    mutationFn: ({ code, scaled }: { code: string; scaled: number }) =>
      upsertRate(code, scaled, "manual"),
    onSuccess: () => {
      setCustomCode("");
      setCustomRateRaw("");
      setCustomError(null);
      setCustomOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["rates"] });
    },
    onError: (err) => {
      setCustomError(err instanceof Error ? err.message : "خطا در افزودن ارز");
    },
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        در حال بارگذاری نرخ‌ها...
      </div>
    );
  }

  const starter = ratesData?.starter_currencies ?? [
    "USD",
    "EUR",
    "GBP",
    "AED",
    "TRY",
    "CAD",
    "CNY",
    "JPY",
  ];
  const allCodes = Array.from(
    new Set([...starter, ...items.map((item) => item.currency_code)])
  );

  const selectedCalcRate = rateByCode.get(calcCode);
  const parsedCalcAmount = Number(
    normalizeDigits(calcAmountRaw).replace(/[,٬\s]/g, "")
  );
  const calcRialTotal =
    selectedCalcRate &&
    Number.isFinite(parsedCalcAmount) &&
    parsedCalcAmount > 0
      ? Math.round(
          (parsedCalcAmount * selectedCalcRate.rial_per_unit_x10000) /
            RATE_SCALE
        )
      : null;

  const selectedCalcCurrency: ActiveDisplayCurrency = {
    requestedCurrency: calcCode,
    effectiveCurrency: selectedCalcRate ? calcCode : "TOMAN",
    rialPerUnitX10000: selectedCalcRate?.rial_per_unit_x10000 ?? null,
    isFallbackMissingRate: false,
    isStaleRate: false,
    rateUpdatedAt: selectedCalcRate?.updated_at ?? null,
  };

  const staleCount = items.filter((item) => item.is_stale).length;

  function handleCustomSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = customCode.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code) || code === "IRR") {
      setCustomError("کد ۳ حرفی معتبر ارز وارد کنید (مثلاً KWD).");
      return;
    }
    try {
      const scaled = parseRateToX10000(customRateRaw);
      addCustomMutation.mutate({ code, scaled });
    } catch {
      setCustomError("نرخ معتبر وارد کنید.");
    }
  }

  return (
    <div className="space-y-4 pb-20">
      {/* Live Market Monitor Header + Auto-Sync Controls */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              پایش نرخ لحظه‌ای ارزها
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              تبدیل ارز فقط نمایشی است و تمام مبالغ در پایگاه داده به ریال ذخیره
              می‌شوند.{" "}
              {items.length > 0 && (
                <span className="font-medium text-slate-700">
                  ({toPersianDigits(items.length)} ارز همگام‌سازی‌شده
                  {staleCount > 0
                    ? ` · ${toPersianDigits(staleCount)} قدیمی`
                    : " · به‌روز"}
                  )
                </span>
              )}
            </p>
          </div>

          {autoSources.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="منبع نرخ خودکار"
                value={effectiveSource}
                onChange={(e) => {
                  setSelectedSource(e.target.value);
                  setSyncNotice(null);
                  setSyncError(null);
                }}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                {autoSources.map((src) => (
                  <option key={src.name} value={src.name}>
                    {SOURCE_LABELS[src.name] ?? src.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={syncMutation.isPending || !effectiveSource}
                onClick={() =>
                  syncMutation.mutate({
                    source: effectiveSource,
                    currency_codes: allCodes,
                  })
                }
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {syncMutation.isPending
                  ? "در حال دریافت..."
                  : "دریافت خودکار نرخ‌ها"}
              </button>
            </div>
          )}
        </div>

        {syncNotice && (
          <p
            role="status"
            className="mt-2 text-xs font-medium text-emerald-700"
          >
            {syncNotice}
          </p>
        )}
        {syncError && (
          <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
            {syncError}
          </p>
        )}

        {/* Quick Live Converter Strip */}
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/80 p-2.5 text-xs">
          <span className="font-bold text-slate-700">مبدل سریع:</span>
          <input
            type="text"
            dir="ltr"
            inputMode="decimal"
            aria-label="مقدار برای تبدیل سریع"
            value={calcAmountRaw}
            onChange={(e) => setCalcAmountRaw(e.target.value)}
            className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
          />
          <select
            aria-label="ارز مبدا مبدل سریع"
            value={calcCode}
            onChange={(e) => setCalcCode(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800"
          >
            {allCodes.map((code) => (
              <option key={code} value={code}>
                {getCurrencyMeta(code).nameFa} ({code})
              </option>
            ))}
          </select>
          <span className="text-slate-400">=</span>
          {calcRialTotal !== null && selectedCalcRate ? (
            <span className="flex flex-wrap items-center gap-2 font-bold text-slate-900">
              <span dir="ltr" className="tabular-nums">
                {formatMoney(calcRialTotal, "toman", { showUnit: true })}
              </span>
              <span
                dir="ltr"
                className="text-[11px] font-medium text-slate-500 tabular-nums"
              >
                ({formatMoney(calcRialTotal, "rial", { showUnit: true })} ·{" "}
                {formatDisplayAmount(calcRialTotal, selectedCalcCurrency, {
                  showUnit: true,
                })}
                )
              </span>
            </span>
          ) : (
            <span className="text-slate-500">
              نرخ {calcCode} هنوز دریافت نشده است.
            </span>
          )}
        </div>
      </section>

      {/* Monitor Windows Grid */}
      <ul
        aria-label="پنجره‌های پایش نرخ ارز"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        {allCodes.map((code) => {
          const rate = rateByCode.get(code);
          return (
            <RateMonitorCard
              key={`${code}-${rate?.updated_at ?? "none"}`}
              code={code}
              rate={rate}
              isSelected={activeCurrency === code}
              onUseCurrency={onSelectDisplayCurrency}
            />
          );
        })}
      </ul>

      {/* Optional Custom Currency Section */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-900">
              ارز دلخواه یا نرخ سفارشی
            </h3>
            <p className="text-[11px] text-slate-500">
              می‌توانید ارزهای دیگر مثل KWD یا نرخ دلخواه دستی اضافه کنید.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCustomOpen((prev) => !prev)}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {customOpen ? "بستن" : "افزودن ارز دلخواه"}
          </button>
        </div>

        {customOpen && (
          <form
            onSubmit={handleCustomSubmit}
            className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3"
          >
            <input
              type="text"
              dir="ltr"
              aria-label="کد ارز دلخواه"
              value={customCode}
              onChange={(e) => {
                setCustomCode(e.target.value.toUpperCase());
                setCustomError(null);
              }}
              placeholder="KWD"
              maxLength={3}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 uppercase"
            />
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              aria-label="نرخ ارز دلخواه"
              value={customRateRaw}
              onChange={(e) => {
                setCustomRateRaw(e.target.value);
                setCustomError(null);
              }}
              placeholder="نرخ به ریال"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            <button
              type="submit"
              disabled={addCustomMutation.isPending}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              افزودن نرخ
            </button>
          </form>
        )}

        {customError && (
          <p role="alert" className="mt-2 text-xs text-rose-700">
            {customError}
          </p>
        )}
      </section>
    </div>
  );
}
