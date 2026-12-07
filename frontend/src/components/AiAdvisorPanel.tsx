import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchAiAdvice,
  fetchAiModels,
  fetchAiSettings,
  generateAiAdvice,
  updateAiSettings,
} from "../lib/api";
import { formatJalaliDate } from "../lib/jalali";
import { toPersianDigits } from "../lib/normalize";

interface AiAdvisorPanelProps {
  period: string;
  monthTitle: string;
}

export function AiAdvisorPanel({ period, monthTitle }: AiAdvisorPanelProps) {
  const queryClient = useQueryClient();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [digestOpen, setDigestOpen] = useState(false);
  const [baseUrlInput, setBaseUrlInput] = useState<string | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [modelInput, setModelInput] = useState<string | null>(null);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [adviceError, setAdviceError] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["ai", "settings"],
    queryFn: fetchAiSettings,
  });

  const adviceQuery = useQuery({
    queryKey: ["ai", "advice", period],
    queryFn: () => fetchAiAdvice(period),
  });

  const saveSettingsMutation = useMutation({
    mutationFn: updateAiSettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(["ai", "settings"], updated);
      setApiKeyInput("");
      setSettingsError(null);
      setSettingsNotice("تنظیمات هوش مصنوعی با موفقیت ذخیره شد.");
      if (updated.is_configured) {
        setSettingsOpen(false);
      }
      void queryClient.invalidateQueries({ queryKey: ["ai", "advice"] });
    },
    onError: (err) => {
      setSettingsNotice(null);
      setSettingsError(
        err instanceof Error ? err.message : "خطا در ذخیره تنظیمات AI"
      );
    },
  });

  const modelsMutation = useMutation({
    mutationFn: fetchAiModels,
    onError: (err) => {
      setSettingsError(
        err instanceof Error ? err.message : "دریافت لیست مدل‌ها ناموفق بود."
      );
    },
  });

  const generateMutation = useMutation({
    mutationFn: () => generateAiAdvice(period),
    onSuccess: (res) => {
      setAdviceError(null);
      queryClient.setQueryData(["ai", "advice", period], res);
    },
    onError: (err) => {
      setAdviceError(
        err instanceof Error
          ? err.message
          : "دریافت توصیه از مدل هوش مصنوعی ناموفق بود."
      );
    },
  });

  const aiSettings = settingsQuery.data;
  const adviceData = adviceQuery.data;
  const isConfigured = Boolean(
    aiSettings?.is_configured ?? adviceData?.is_configured
  );

  const effectiveBaseUrl =
    baseUrlInput !== null ? baseUrlInput : (aiSettings?.base_url ?? "");
  const effectiveModel =
    modelInput !== null ? modelInput : (aiSettings?.model ?? "");

  function handleSaveSettings(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanUrl = effectiveBaseUrl.trim();
    if (!cleanUrl) {
      setSettingsError("آدرس Base URL سرویس OpenAI-compatible را وارد کنید.");
      return;
    }
    if (!apiKeyInput.trim() && !aiSettings?.has_api_key) {
      setSettingsError("کلید API را وارد کنید.");
      return;
    }

    saveSettingsMutation.mutate({
      base_url: cleanUrl,
      ...(apiKeyInput.trim() ? { api_key: apiKeyInput.trim() } : {}),
      model: effectiveModel.trim() || null,
    });
  }

  const showConfigForm =
    settingsOpen || (!settingsQuery.isLoading && !isConfigured);
  const todayCtx = adviceData?.report_context?.today;
  const availableModels = modelsMutation.data?.models ?? [];

  return (
    <section
      aria-label="مشاور دوست‌داشتنی یاور (هوش مصنوعی)"
      className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/60 via-white to-amber-50/40 p-4 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            گفت‌وگوی دوستانه با یاور (هوش مصنوعی)
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {todayCtx ? (
              <>
                {todayCtx.weekday_fa} {toPersianDigits(todayCtx.jalali_label)} •{" "}
                {toPersianDigits(todayCtx.days_remaining_in_month)} روز مانده تا
                پایان {monthTitle}
              </>
            ) : (
              "تحلیل گرم و دوستانه بر اساس وضعیت امروز، هفته اخیر و این ماه"
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSettingsNotice(null);
              setSettingsError(null);
              setSettingsOpen((prev) => !prev);
            }}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {settingsOpen ? "بستن تنظیمات AI" : "تنظیمات AI"}
          </button>

          <button
            type="button"
            disabled={!isConfigured || generateMutation.isPending}
            onClick={() => generateMutation.mutate()}
            className="rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {generateMutation.isPending
              ? "یاور در حال نوشتن..."
              : adviceData?.advice
                ? "گفت‌وگوی تازه"
                : "پیشنهاد دوستانه بگیر"}
          </button>
        </div>
      </div>

      {showConfigForm && (
        <form
          onSubmit={handleSaveSettings}
          className="mt-3 space-y-3 rounded-xl border border-indigo-100 bg-white/90 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800">
              اتصال به سرویس OpenAI-Compatible
            </span>
            {aiSettings?.has_api_key && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                کلید ذخیره شده ({aiSettings.api_key_preview})
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label
                htmlFor="ai-base-url"
                className="mb-1 block text-[11px] font-medium text-slate-600"
              >
                Base URL
              </label>
              <input
                id="ai-base-url"
                type="url"
                dir="ltr"
                value={effectiveBaseUrl}
                onChange={(e) => {
                  setBaseUrlInput(e.target.value);
                  setSettingsError(null);
                }}
                placeholder="https://api.openai.com/v1"
                className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="ai-api-key"
                className="mb-1 block text-[11px] font-medium text-slate-600"
              >
                API Key
              </label>
              <input
                id="ai-api-key"
                type="password"
                dir="ltr"
                value={apiKeyInput}
                onChange={(e) => {
                  setApiKeyInput(e.target.value);
                  setSettingsError(null);
                }}
                placeholder={
                  aiSettings?.has_api_key
                    ? "برای تغییر کلید جدید بنویسید"
                    : "sk-..."
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="ai-model"
                className="mb-1 block text-[11px] font-medium text-slate-600"
              >
                Model
              </label>
              <div className="flex gap-1.5">
                <input
                  id="ai-model"
                  type="text"
                  dir="ltr"
                  value={effectiveModel}
                  onChange={(e) => setModelInput(e.target.value)}
                  placeholder="gpt-4o-mini"
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
                {aiSettings?.is_configured && (
                  <button
                    type="button"
                    disabled={modelsMutation.isPending}
                    onClick={() => modelsMutation.mutate()}
                    className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    مدل‌ها
                  </button>
                )}
              </div>
            </div>
          </div>

          {availableModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500">مدل‌های موجود:</span>
              {availableModels.slice(0, 8).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModelInput(m)}
                  className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-800 hover:bg-indigo-100"
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          {settingsError && (
            <p role="alert" className="text-xs text-rose-700">
              {settingsError}
            </p>
          )}
          {settingsNotice && (
            <p role="status" className="text-xs text-emerald-700">
              {settingsNotice}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="submit"
              disabled={saveSettingsMutation.isPending}
              className="rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {saveSettingsMutation.isPending
                ? "در حال ذخیره..."
                : "ذخیره تنظیمات AI"}
            </button>

            {aiSettings?.has_api_key && (
              <button
                type="button"
                onClick={() =>
                  saveSettingsMutation.mutate({ clear_api_key: true })
                }
                className="text-xs text-rose-700 hover:underline"
              >
                حذف کلید ذخیره شده
              </button>
            )}
          </div>
        </form>
      )}

      {adviceError && (
        <p
          role="alert"
          className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700"
        >
          {adviceError}
        </p>
      )}

      {adviceData?.advice ? (
        <div className="mt-3 rounded-xl border border-indigo-100 bg-white/95 p-4">
          <div className="whitespace-pre-line text-sm leading-7 text-slate-800">
            {adviceData.advice.advice_text}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-400">
            <span>مدل: {adviceData.advice.model}</span>
            <span>
              ثبت در{" "}
              {formatJalaliDate(adviceData.advice.created_at, {
                monthName: true,
              })}
            </span>
          </div>
        </div>
      ) : (
        <div className="mt-3 rounded-xl border border-dashed border-indigo-200 bg-white/70 p-3.5 text-xs text-slate-600">
          {isConfigured
            ? "یاور آماده است وضعیت امروز، هفته‌ای که گذرانده‌ای و این ماهت را ببیند و با لحن صمیمی برایت بنویسد."
            : "برای دریافت توصیه‌های صمیمی، ابتدا Base URL و کلید API سرویس OpenAI-compatible خود را وارد و ذخیره کنید."}
        </div>
      )}

      {adviceData?.report_context && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setDigestOpen((prev) => !prev)}
            className="text-[11px] font-medium text-indigo-700 hover:underline"
          >
            {digestOpen
              ? "پنهان کردن خلاصه گزارش ارسالی به AI"
              : "مشاهده گزارش ساختاریافته ارسالی به AI (امروز، هفته و ماه)"}
          </button>

          {digestOpen && (
            <div className="mt-2 rounded-xl border border-slate-200 bg-white p-3 text-xs leading-6 text-slate-700 whitespace-pre-line">
              {adviceData.report_context.narrative_brief}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
