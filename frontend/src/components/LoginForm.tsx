import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, login } from "../lib/api";

export function LoginForm() {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loginMutation = useMutation({
    mutationFn: () => login(username.trim(), password),
    onSuccess: (user) => {
      setError(null);
      queryClient.setQueryData(["auth", "me"], user);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 429) {
        setError(
          "تلاش‌های ناموفق زیاد بود. لطفاً چند دقیقه بعد دوباره امتحان کنید."
        );
        return;
      }
      setError("نام کاربری یا رمز عبور اشتباه است.");
    },
  });

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError("نام کاربری و رمز عبور را وارد کنید.");
      return;
    }
    loginMutation.mutate();
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <section className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <header className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-slate-900">یاور</h1>
          <p className="mt-1 text-sm text-slate-500">ورود به حساب شخصی</p>
        </header>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="login-username"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              نام کاربری
            </label>
            <input
              id="login-username"
              type="text"
              autoComplete="username"
              autoFocus
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              رمز عبور
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="w-full rounded-xl bg-blue-600 py-3 text-base font-medium text-white transition hover:bg-blue-700 disabled:opacity-60"
          >
            {loginMutation.isPending ? "در حال ورود..." : "ورود"}
          </button>
        </form>
      </section>
    </main>
  );
}
