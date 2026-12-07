import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  deleteRate,
  syncRates,
  upsertRate,
  type RatesListResponse,
} from "../lib/api";
import { formatJalaliDate } from "../lib/jalali";
import {
  formatMoney,
  parseRateToX10000,
  RATE_SCALE,
  rateX10000ToInputString,
  type ExchangeRateItem,
} from "../lib/money";
import { toPersianDigits } from "../lib/normalize";

interface RatesPageProps {
  ratesData: RatesListResponse | undefined;
  isLoading: boolean;
  activeCurrency: string;
  onSelectDisplayCurrency: (code: string) => void;
}

const SOURCE_LABELS: Record<string, string> = {
  market_ir: "بازار آزاد ایران (تتر والکس + نرخ جهانی)",
  er_api: "نرخ بین‌المللی (ExchangeRate API)",
  manual: "دستی",
};
const CURRENCY_LABELS: Record<string, string> = {
  USD: "دلار آمریکا",
  EUR: "یورو",
  GBP: "پوند بریتانیا",
  AED: "درهم امارات",
  TRY: "لیر ترکیه",
  CAD: "دلار کانادا",
  CNY: "یوان چین",
  JPY: "ین ژاپن",
  KWD: "دینار کویت",
};

function RateRow({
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
  const [draft, setDraft] = useState(() =>
    rate ? rateX10000ToInputString(rate.rial_per_unit_x10000) : ""
  );
  const [error, setError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: (scaled: number) => upsertRate(code, scaled, "manual"),
    onSuccess: (saved) => {
      setDraft(rateX10000ToInputString(saved.rial_per_unit_x10000));
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["rates"] });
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
      queryClient.invalidateQueries({ queryKey: ["rates"] });
    },
  });

  let previewRial: number | null = null;
  if (draft.trim()) {
    try {
      const scaled = parseRateToX10000(draft);
      previewRial = Math.round(scaled / RATE_SCALE);
    } catch {
      previewRial = null;
    }
  }

  function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const scaled = parseRateToX10000(draft);
      saveMutation.mutate(scaled);
    } catch {
      setError("نرخ معتبر (بزرگ‌تر از صفر، حداکثر ۴ رقم اعشار) وارد کنید.");
    }
  }

  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
      <form onSubmit={handleSave} className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-900">
              {code}
            </span>
            <span className="text-sm font-medium text-slate-800">
              {CURRENCY_LABELS[code] ?? code}
            </span>
            {rate?.is_stale && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                قدیمی (بیش از ۷ روز)
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            {rate && (
              <span>
                به‌روزرسانی: {formatJalaliDate(rate.updated_at)} (
                {SOURCE_LABELS[rate.source] ?? rate.source})
              </span>
            )}
            {rate && (
              <button
                type="button"
                onClick={() => onUseCurrency(code)}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  isSelected
                    ? "bg-blue-600 text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {isSelected ? "ارز فعال" : "انتخاب برای نمایش"}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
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
              placeholder="نرخ هر ۱ واحد به ریال (مثلاً 700000)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {saveMutation.isPending ? "در حال ذخیره..." : "ذخیره نرخ"}
          </button>

          {rate && (
            <button
              type="button"
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
              aria-label={`حذف نرخ ${code}`}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-rose-700 hover:bg-rose-50"
            >
              حذف
            </button>
          )}
        </div>

        {previewRial !== null && previewRial > 0 && (
          <p className="text-xs text-slate-500">
            معادل حدود {formatMoney(previewRial, "toman", { showUnit: true })}
          </p>
        )}

        {error && (
          <p role="alert" className="text-xs text-rose-700">
            {error}
          </p>
        )}
      </form>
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
  const [customCode, setCustomCode] = useState("");
  const [customRateRaw, setCustomRateRaw] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const [selectedSource, setSelectedSource] = useState<string>("");
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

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
      queryClient.invalidateQueries({ queryKey: ["rates"] });
    },
    onError: (err) => {
      setCustomError(err instanceof Error ? err.message : "خطا در افزودن ارز");
    },
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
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
  const items = ratesData?.items ?? [];
  const rateByCode = new Map(items.map((item) => [item.currency_code, item]));
  const allCodes = Array.from(
    new Set([...starter, ...items.map((item) => item.currency_code)])
  );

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
    <div className="mx-auto max-w-2xl space-y-4 pb-20">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-2xs">
        <p className="font-bold text-slate-900">دریافت خودکار نرخ ارز از API</p>
        <p className="mt-1">
          تبدیل ارز فقط برای نمایش است و مبالغ در پایگاه داده همیشه به صورت ریال
          صحیح باقی می‌مانند. با انتخاب منبع API، قیمت ارزها به‌صورت خودکار و
          شبانه همگام‌سازی می‌شوند.
        </p>

        {autoSources.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              aria-label="منبع نرخ خودکار"
              value={effectiveSource}
              onChange={(e) => {
                setSelectedSource(e.target.value);
                setSyncNotice(null);
                setSyncError(null);
              }}
              className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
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
      </section>

      <h2 className="px-1 text-xs font-bold text-slate-600">
        نرخ‌های تبدیل دستی
      </h2>

      <ul className="space-y-3">
        {allCodes.map((code) => {
          const rate = rateByCode.get(code);
          return (
            <RateRow
              key={`${code}-${rate?.updated_at ?? "none"}`}
              code={code}
              rate={rate}
              isSelected={activeCurrency === code}
              onUseCurrency={onSelectDisplayCurrency}
            />
          );
        })}
      </ul>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <h2 className="mb-3 text-sm font-bold text-slate-900">
          افزودن ارز دلخواه (مثلاً KWD)
        </h2>
        <form
          onSubmit={handleCustomSubmit}
          className="grid grid-cols-1 gap-2 sm:grid-cols-3"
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
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase text-slate-900"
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
        {customError && (
          <p role="alert" className="mt-2 text-xs text-rose-700">
            {customError}
          </p>
        )}
      </section>
    </div>
  );
}
