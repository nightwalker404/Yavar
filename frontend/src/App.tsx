import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoginForm } from "./components/LoginForm";
import { ApiError, fetchMe, logout } from "./lib/api";
import type { CurrencyUnit } from "./lib/money";
import { QuickAddPage } from "./pages/QuickAddPage";

const UNIT_STORAGE_KEY = "yavar_display_unit";

function loadInitialUnit(): CurrencyUnit {
  try {
    const saved = window.localStorage.getItem(UNIT_STORAGE_KEY);
    return saved === "rial" ? "rial" : "toman";
  } catch {
    return "toman";
  }
}

export function App() {
  const queryClient = useQueryClient();
  const [unit, setUnit] = useState<CurrencyUnit>(loadInitialUnit);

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
    <div className="mx-auto min-h-dvh max-w-lg px-4 pt-4">
      <header className="mb-4 flex items-center justify-between gap-2">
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
      </header>

      <main>
        <QuickAddPage unit={unit} />
      </main>
    </div>
  );
}

export default App;
