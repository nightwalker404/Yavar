import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, login, register } from "../lib/api";

type AuthMode = "login" | "register";

export function LoginForm() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<AuthMode>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const authMutation = useMutation({
    mutationFn: () =>
      mode === "login"
        ? login(username.trim(), password)
        : register(username.trim(), password),
    onSuccess: (user) => {
      setError(null);
      queryClient.setQueryData(["auth", "me"], user);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setError("تلاش‌های زیاد بود. لطفاً چند دقیقه بعد دوباره امتحان کنید.");
          return;
        }
        if (mode === "register") {
          if (err.status === 409) {
            setError("این نام کاربری قبلاً ثبت شده است.");
            return;
          }
          if (err.status === 403) {
            setError("ثبت‌نام جدید غیرفعال است.");
            return;
          }
          if (err.status === 422) {
            setError(
              "نام کاربری (حداقل ۳ کاراکتر بدون فاصله) و رمز عبور (حداقل ۶ کاراکتر) معتبر وارد کنید."
            );
            return;
          }
          setError("ثبت‌نام انجام نشد. لطفاً دوباره امتحان کنید.");
          return;
        }
      }
      setError(
        mode === "login"
          ? "نام کاربری یا رمز عبور اشتباه است."
          : "ثبت‌نام انجام نشد. لطفاً دوباره امتحان کنید."
      );
    },
  });

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setError(null);
    setConfirmPassword("");
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanUsername = username.trim();
    if (!cleanUsername || !password) {
      setError("نام کاربری و رمز عبور را وارد کنید.");
      return;
    }

    if (mode === "register") {
      if (cleanUsername.length < 3 || /\s/.test(cleanUsername)) {
        setError("نام کاربری باید حداقل ۳ کاراکتر و بدون فاصله باشد.");
        return;
      }
      if (password.length < 6) {
        setError("رمز عبور باید حداقل ۶ کاراکتر باشد.");
        return;
      }
      if (password !== confirmPassword) {
        setError("رمز عبور و تکرار آن یکسان نیستند.");
        return;
      }
    }

    authMutation.mutate();
  }

  const isRegister = mode === "register";

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <section className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <header className="mb-5 text-center">
          <h1 className="text-2xl font-bold text-slate-900">یاور</h1>
          <p className="mt-1 text-sm text-slate-500">
            {isRegister ? "ساخت حساب شخصی جدید" : "ورود به حساب شخصی"}
          </p>
        </header>

        <div
          role="tablist"
          aria-label="حالت احراز هویت"
          className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!isRegister}
            onClick={() => switchMode("login")}
            className={`rounded-lg py-1.5 text-xs font-bold transition ${
              !isRegister
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            ورود
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isRegister}
            onClick={() => switchMode("register")}
            className={`rounded-lg py-1.5 text-xs font-bold transition ${
              isRegister
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            ثبت‌نام
          </button>
        </div>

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
              placeholder={isRegister ? "مثلاً sara" : undefined}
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
              autoComplete={isRegister ? "new-password" : "current-password"}
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isRegister ? "حداقل ۶ کاراکتر" : undefined}
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
            />
          </div>

          {isRegister && (
            <div>
              <label
                htmlFor="register-confirm-password"
                className="mb-1 block text-sm font-medium text-slate-700"
              >
                تکرار رمز عبور
              </label>
              <input
                id="register-confirm-password"
                type="password"
                autoComplete="new-password"
                dir="ltr"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
              />
            </div>
          )}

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
            disabled={authMutation.isPending}
            className="w-full rounded-xl bg-blue-600 py-3 text-base font-medium text-white transition hover:bg-blue-700 disabled:opacity-60"
          >
            {authMutation.isPending
              ? isRegister
                ? "در حال ساخت حساب..."
                : "در حال ورود..."
              : isRegister
                ? "ساخت حساب و ورود"
                : "ورود"}
          </button>
        </form>
      </section>
    </main>
  );
}
