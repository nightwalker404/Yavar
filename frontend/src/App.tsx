import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoginForm } from "./components/LoginForm";
import { ApiError, fetchMe, logout } from "./lib/api";
import type { CurrencyUnit } from "./lib/money";
import { DashboardPage } from "./pages/DashboardPage";
import { DebtsPage } from "./pages/DebtsPage";
import { QuickAddPage } from "./pages/QuickAddPage";
import { TablePage } from "./pages/TablePage";

const UNIT_STORAGE_KEY = "yavar_display_unit";

type ActiveTab = "quick-add" | "table" | "dashboard" | "debts";

function loadInitialUnit(): CurrencyUnit {
  try {
    const saved = window.localStorage.getItem(UNIT_STORAGE_KEY);
    return saved === "rial" ? "rial" : "toman";
  } catch {
    return "toman";
  }
}

function tabFromPath(pathname: string): ActiveTab {
  if (pathname === "/transactions") return "table";
  if (pathname === "/dashboard") return "dashboard";
  if (pathname === "/debts") return "debts";
  return "quick-add";
}

export function App() {
  const queryClient = useQueryClient();
  const [unit, setUnit] = useState<CurrencyUnit>(loadInitialUnit);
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

  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.clear();
    },
  });

  function switchTab(nextTab: ActiveTab) {
    setTab(nextTab);
    const targetPath =
      nextTab === "table"
        ? "/transactions"
        : nextTab === "dashboard"
          ? "/dashboard"
          : nextTab === "debts"
            ? "/debts"
            : "/";
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, "", targetPath);
    }
  }

  function toggleUnit() {
    setUnit((prev) => {
      const next: CurrencyUnit = prev === "toman" ? "rial" : "toman";
      try {
        window.localStorage.setItem(UNIT_STORAGE_KEY, next);
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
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

  return (
    <div className="mx-auto min-h-dvh max-w-4xl px-4 pt-4">
      <header className="mb-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-slate-900">یاور</h1>
            <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-xs text-slate-600">
              {user.username}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleUnit}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-2xs hover:bg-slate-50"
            >
              واحد: {unit === "toman" ? "تومان" : "ریال"}
            </button>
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
          className="grid grid-cols-4 gap-1 rounded-xl bg-slate-200/70 p-1 sm:inline-grid"
        >
          <button
            type="button"
            onClick={() => switchTab("quick-add")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition sm:px-4 sm:text-sm ${
              tab === "quick-add"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            ثبت سریع
          </button>
          <button
            type="button"
            onClick={() => switchTab("table")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition sm:px-4 sm:text-sm ${
              tab === "table"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            تراکنش‌ها
          </button>
          <button
            type="button"
            onClick={() => switchTab("dashboard")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition sm:px-4 sm:text-sm ${
              tab === "dashboard"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            داشبورد
          </button>
          <button
            type="button"
            onClick={() => switchTab("debts")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition sm:px-4 sm:text-sm ${
              tab === "debts"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            بدهی‌ها
          </button>
        </nav>
      </header>

      <main>
        {tab === "quick-add" ? (
          <QuickAddPage unit={unit} />
        ) : tab === "table" ? (
          <TablePage unit={unit} />
        ) : tab === "dashboard" ? (
          <DashboardPage
            unit={unit}
            onGoToQuickAdd={() => switchTab("quick-add")}
          />
        ) : (
          <DebtsPage unit={unit} />
        )}
      </main>
    </div>
  );
}

export default App;
