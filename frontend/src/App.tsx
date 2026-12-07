import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CurrencySwitcher } from "./components/CurrencySwitcher";
import { LoginForm } from "./components/LoginForm";
import {
  ApiError,
  fetchMe,
  fetchRates,
  fetchSettings,
  logout,
  syncRates,
  updateSettings,
} from "./lib/api";
import { resolveDisplayCurrency } from "./lib/money";
import { DashboardPage } from "./pages/DashboardPage";
import { DebtsPage } from "./pages/DebtsPage";
import { QuickAddPage } from "./pages/QuickAddPage";
import { RatesPage } from "./pages/RatesPage";
import { TablePage } from "./pages/TablePage";

const CURRENCY_STORAGE_KEY = "yavar_display_currency";

type ActiveTab = "quick-add" | "table" | "dashboard" | "debts" | "rates";

function loadInitialCurrency(): string {
  try {
    const saved = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    if (saved) return saved.toUpperCase();
  } catch {
    // ignore storage restrictions
  }
  return "TOMAN";
}

function tabFromPath(pathname: string): ActiveTab {
  if (pathname === "/transactions") return "table";
  if (pathname === "/dashboard") return "dashboard";
  if (pathname === "/debts") return "debts";
  if (pathname === "/rates") return "rates";
  return "quick-add";
}

export function App() {
  const queryClient = useQueryClient();
  const [localCurrency, setLocalCurrency] =
    useState<string>(loadInitialCurrency);
  const [syncError, setSyncError] = useState<string | null>(null);
  const attemptedAutoSyncRef = useRef<Set<string>>(new Set());
  const [tab, setTab] = useState<ActiveTab>(() =>
    tabFromPath(window.location.pathname)
  );

  useEffect(() => {
    function handlePopState() {
      setTab(tabFromPath(window.location.pathname));
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const meQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: fetchMe,
    retry: false,
  });

  const isAuthenticated = Boolean(meQuery.data);

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: fetchSettings,
    enabled: isAuthenticated,
  });

  const ratesQuery = useQuery({
    queryKey: ["rates"],
    queryFn: fetchRates,
    enabled: isAuthenticated,
  });

  const updateSettingsMutation = useMutation({
    mutationFn: updateSettings,
    onSuccess: (res) => {
      queryClient.setQueryData(["settings"], res);
      try {
        window.localStorage.setItem(CURRENCY_STORAGE_KEY, res.display_currency);
      } catch {
        // ignore storage errors
      }
    },
  });

  const syncRatesMutation = useMutation({
    mutationFn: syncRates,
    onSuccess: () => {
      setSyncError(null);
      void queryClient.invalidateQueries({ queryKey: ["rates"] });
    },
    onError: (err) => {
      setSyncError(
        err instanceof Error
          ? err.message
          : "دریافت خودکار نرخ از API ناموفق بود."
      );
    },
  });

  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.clear();
    },
  });

  const requestedCurrency =
    settingsQuery.data?.display_currency ?? localCurrency;

  const displayCurrency = useMemo(
    () =>
      resolveDisplayCurrency(requestedCurrency, ratesQuery.data?.items ?? []),
    [requestedCurrency, ratesQuery.data?.items]
  );

  const currencyOptions = useMemo(() => {
    const starter = ratesQuery.data?.starter_currencies ?? [
      "USD",
      "EUR",
      "GBP",
      "AED",
      "TRY",
      "CAD",
      "CNY",
      "JPY",
    ];
    const savedCodes = (ratesQuery.data?.items ?? []).map(
      (r) => r.currency_code
    );
    return Array.from(new Set([...starter, ...savedCodes]));
  }, [ratesQuery.data]);

  const defaultAutoRateSource = useMemo(
    () =>
      (ratesQuery.data?.sources ?? []).find((s) => s.supports_auto_fetch)
        ?.name ?? null,
    [ratesQuery.data?.sources]
  );

  useEffect(() => {
    if (!isAuthenticated || !ratesQuery.data || !defaultAutoRateSource) {
      return;
    }
    const clean = requestedCurrency.trim().toUpperCase();
    if (!clean || clean === "TOMAN" || clean === "IRR") {
      return;
    }
    const matched = ratesQuery.data.items.find(
      (item) => item.currency_code === clean
    );
    if (matched && !matched.is_stale) {
      return;
    }
    if (
      attemptedAutoSyncRef.current.has(clean) ||
      syncRatesMutation.isPending
    ) {
      return;
    }
    attemptedAutoSyncRef.current.add(clean);
    syncRatesMutation.mutate({
      source: defaultAutoRateSource,
      currency_codes: currencyOptions,
    });
  }, [
    isAuthenticated,
    ratesQuery.data,
    defaultAutoRateSource,
    requestedCurrency,
    currencyOptions,
    syncRatesMutation,
  ]);

  function selectDisplayCurrency(nextCode: string) {
    const clean = nextCode.trim().toUpperCase();
    setSyncError(null);
    attemptedAutoSyncRef.current.delete(clean);
    setLocalCurrency(clean);
    try {
      window.localStorage.setItem(CURRENCY_STORAGE_KEY, clean);
    } catch {
      // ignore storage errors
    }
    updateSettingsMutation.mutate(clean);
  }

  function switchTab(nextTab: ActiveTab) {
    setTab(nextTab);
    const targetPath =
      nextTab === "table"
        ? "/transactions"
        : nextTab === "dashboard"
          ? "/dashboard"
          : nextTab === "debts"
            ? "/debts"
            : nextTab === "rates"
              ? "/rates"
              : "/";
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, "", targetPath);
    }
  }

  if (meQuery.isLoading) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-4 text-sm text-slate-500">
        در حال بارگذاری...
      </main>
    );
  }

  if (meQuery.isError) {
    const isUnauthorized =
      meQuery.error instanceof ApiError && meQuery.error.status === 401;
    if (isUnauthorized) {
      return <LoginForm />;
    }
    return (
      <main className="flex min-h-dvh items-center justify-center p-4 text-sm text-rose-700">
        خطا در ارتباط با سرور.
      </main>
    );
  }

  const user = meQuery.data;
  if (!user) {
    return <LoginForm />;
  }

  const isForeignDisplay =
    displayCurrency.effectiveCurrency !== "TOMAN" &&
    displayCurrency.effectiveCurrency !== "IRR";

  return (
    <div className="mx-auto min-h-dvh max-w-4xl px-4 pt-4">
      <header className="mb-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-slate-900">یاور</h1>
            <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-xs text-slate-600">
              {user.username}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <CurrencySwitcher
              requestedCurrency={requestedCurrency}
              effectiveCurrency={displayCurrency.effectiveCurrency}
              currencyOptions={currencyOptions}
              rates={ratesQuery.data?.items ?? []}
              isSyncing={syncRatesMutation.isPending}
              hasWarning={
                displayCurrency.isFallbackMissingRate ||
                displayCurrency.isStaleRate
              }
              onSelectCurrency={selectDisplayCurrency}
              onManageRates={() => switchTab("rates")}
            />

            <button
              type="button"
              onClick={() => logoutMutation.mutate()}
              disabled={logoutMutation.isPending}
              className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
            >
              خروج
            </button>
          </div>
        </div>

        <nav
          aria-label="صفحه‌های برنامه"
          className="grid grid-cols-5 gap-1 rounded-xl bg-slate-200/70 p-1 sm:inline-grid"
        >
          {(
            [
              ["quick-add", "ثبت سریع"],
              ["table", "تراکنش‌ها"],
              ["dashboard", "داشبورد"],
              ["debts", "بدهی‌ها"],
              ["rates", "نرخ ارز"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => switchTab(id)}
              className={`rounded-lg px-2 py-1.5 text-xs font-medium transition sm:px-4 sm:text-sm ${
                tab === id
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {syncRatesMutation.isPending && (
          <div
            role="status"
            className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900"
          >
            در حال دریافت خودکار نرخ تبدیل از API...
          </div>
        )}

        {syncError && !syncRatesMutation.isPending && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            <span>دریافت خودکار نرخ از API ناموفق بود: {syncError}</span>
            <button
              type="button"
              onClick={() => switchTab("rates")}
              className="font-bold underline"
            >
              تنظیمات نرخ
            </button>
          </div>
        )}

        {displayCurrency.isFallbackMissingRate &&
          !ratesQuery.isLoading &&
          !syncRatesMutation.isPending && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            >
              <span>
                نرخ تبدیل برای {displayCurrency.requestedCurrency} ثبت نشده است؛
                نمایش به تومان بازگشت.
              </span>
              <button
                type="button"
                onClick={() => switchTab("rates")}
                className="font-bold text-amber-950 underline"
              >
                ثبت نرخ
              </button>
            </div>
          )}

        {displayCurrency.isStaleRate && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
          >
            <span>
              هشدار: نرخ {displayCurrency.effectiveCurrency} بیش از ۷ روز پیش
              به‌روزرسانی شده است.
            </span>
            <button
              type="button"
              onClick={() => switchTab("rates")}
              className="font-bold text-amber-950 underline"
            >
              به‌روزرسانی نرخ
            </button>
          </div>
        )}

        {isForeignDisplay && (
          <p className="text-[11px] text-slate-500">
            نمایش به {displayCurrency.effectiveCurrency} (مبالغ تاریخی با نرخ
            فعلی تبدیل می‌شوند).
          </p>
        )}
      </header>

      <main>
        {tab === "quick-add" ? (
          <QuickAddPage displayCurrency={displayCurrency} />
        ) : tab === "table" ? (
          <TablePage displayCurrency={displayCurrency} />
        ) : tab === "dashboard" ? (
          <DashboardPage
            displayCurrency={displayCurrency}
            onGoToQuickAdd={() => switchTab("quick-add")}
          />
        ) : tab === "debts" ? (
          <DebtsPage displayCurrency={displayCurrency} />
        ) : (
          <RatesPage
            ratesData={ratesQuery.data}
            isLoading={ratesQuery.isLoading}
            activeCurrency={requestedCurrency}
            onSelectDisplayCurrency={selectDisplayCurrency}
          />
        )}
      </main>
    </div>
  );
}

export default App;
