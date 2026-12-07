import { useEffect, useId, useRef, useState } from "react";
import {
  formatMoney,
  getCurrencyMeta,
  RATE_SCALE,
  type ExchangeRateItem,
} from "../lib/money";

interface CurrencySwitcherProps {
  requestedCurrency: string;
  effectiveCurrency: string;
  currencyOptions: string[];
  rates: ExchangeRateItem[];
  isSyncing: boolean;
  hasWarning: boolean;
  onSelectCurrency: (code: string) => void;
  onManageRates: () => void;
}

export function CurrencySwitcher({
  requestedCurrency,
  effectiveCurrency,
  currencyOptions,
  rates,
  isSyncing,
  hasWarning,
  onSelectCurrency,
  onManageRates,
}: CurrencySwitcherProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const activeMeta = getCurrencyMeta(effectiveCurrency);
  const rateByCode = new Map(rates.map((r) => [r.currency_code, r]));

  function choose(code: string) {
    onSelectCurrency(code);
    setOpen(false);
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label="واحد نمایش"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium shadow-2xs transition ${
          open
            ? "border-blue-500 bg-blue-50/70 text-blue-900"
            : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50"
        }`}
      >
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-900 px-1.5 text-[10px] font-bold text-white">
          {activeMeta.symbol}
        </span>

        <span className="font-bold">{activeMeta.nameFa}</span>
        {effectiveCurrency !== "TOMAN" && effectiveCurrency !== "IRR" && (
          <span
            dir="ltr"
            className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600"
          >
            {effectiveCurrency}
          </span>
        )}

        {isSyncing ? (
          <span
            aria-hidden="true"
            className="h-2 w-2 animate-pulse rounded-full bg-blue-600"
          />
        ) : hasWarning ? (
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full bg-amber-500"
          />
        ) : null}

        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          fill="currentColor"
          className={`h-3.5 w-3.5 text-slate-500 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        >
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="فهرست واحدهای نمایش"
          className="end-0 absolute z-40 mt-2 w-72 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xl sm:w-80"
        >
          <div className="mb-2 grid grid-cols-2 gap-1.5">
            {(["TOMAN", "IRR"] as const).map((baseCode) => {
              const meta = getCurrencyMeta(baseCode);
              const selected = requestedCurrency === baseCode;
              return (
                <button
                  key={baseCode}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => choose(baseCode)}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    selected
                      ? "border-blue-600 bg-blue-50 text-blue-900"
                      : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-white text-[11px] font-bold text-slate-800 shadow-2xs">
                      {meta.symbol}
                    </span>
                    {meta.nameFa}
                  </span>
                  {selected && (
                    <span className="text-[11px] text-blue-700">✓</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mb-1.5 px-1 text-[11px] font-medium text-slate-400">
            ارزهای بین‌المللی (تبدیل نمایش با نرخ زنده)
          </div>

          <div className="max-h-64 space-y-1 overflow-y-auto pe-0.5">
            {currencyOptions.map((code) => {
              const meta = getCurrencyMeta(code);
              const rate = rateByCode.get(code);
              const selected = requestedCurrency === code;
              const unitRial = rate
                ? Math.round(rate.rial_per_unit_x10000 / RATE_SCALE)
                : null;

              return (
                <button
                  key={code}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => choose(code)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-start text-xs transition ${
                    selected
                      ? "border-blue-600 bg-blue-50 text-blue-950"
                      : "border-transparent hover:border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      dir="ltr"
                      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                        selected
                          ? "bg-blue-600 text-white"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {meta.symbol}
                    </span>
                    <span>
                      <span className="block font-bold text-slate-900">
                        {meta.nameFa}
                      </span>
                      <span
                        dir="ltr"
                        className="block text-[10px] font-semibold text-slate-400"
                      >
                        {code}
                      </span>
                    </span>
                  </span>

                  <span className="text-end">
                    {unitRial !== null ? (
                      <>
                        <span
                          dir="ltr"
                          className="block font-bold text-slate-800 tabular-nums"
                        >
                          {formatMoney(unitRial, "toman", { showUnit: true })}
                        </span>
                        {rate?.is_stale && (
                          <span className="text-[10px] font-medium text-amber-700">
                            نیاز به بروزرسانی
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                        دریافت خودکار
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-2 border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onManageRates();
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-50"
            >
              <span>تابلو پایش و تنظیم نرخ ارز</span>
              <span aria-hidden="true">←</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
