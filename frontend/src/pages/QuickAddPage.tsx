import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TagAutocomplete } from "../components/TagAutocomplete";
import { UndoToast } from "../components/UndoToast";
import {
  createTransaction,
  fetchTags,
  fetchTransactions,
  MAX_AMOUNT_RIAL,
  restoreTransaction,
  softDeleteTransaction,
  type Tag,
  type Transaction,
} from "../lib/api";
import {
  formatJalaliDate,
  formatJalaliLocalDate,
  toDateTimeLocalValue,
} from "../lib/jalali";
import {
  formatDisplayAmount,
  formatMoney,
  rialToDisplayInputUnit,
  tryParseMoneyToRial,
  type ActiveDisplayCurrency,
  type TransactionType,
} from "../lib/money";

interface QuickAddPageProps {
  displayCurrency: ActiveDisplayCurrency;
}

export function QuickAddPage({ displayCurrency }: QuickAddPageProps) {
  const unit = rialToDisplayInputUnit(displayCurrency);
  const queryClient = useQueryClient();
  const amountInputRef = useRef<HTMLInputElement>(null);
  const noteInputRef = useRef<HTMLInputElement>(null);

  const [type, setType] = useState<TransactionType>("expense");
  const [rawAmount, setRawAmount] = useState("");
  const [primaryTag, setPrimaryTag] = useState<Tag | null>(null);
  const [extraTagIds, setExtraTagIds] = useState<number[]>([]);
  const [showExtraTags, setShowExtraTags] = useState(false);
  const [useCustomDate, setUseCustomDate] = useState(false);
  const [customDateTime, setCustomDateTime] = useState(() =>
    toDateTimeLocalValue(new Date())
  );
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [deletedTxId, setDeletedTxId] = useState<number | null>(null);

  useEffect(() => {
    amountInputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (deletedTxId === null) return;
    const timer = window.setTimeout(() => setDeletedTxId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [deletedTxId]);

  const tagsQuery = useQuery({
    queryKey: ["tags"],
    queryFn: () => fetchTags(false),
  });

  const recentQuery = useQuery({
    queryKey: ["transactions", "recent"],
    queryFn: () => fetchTransactions({ limit: 5, sort: "occurred_at_desc" }),
  });

  const createTxMutation = useMutation({
    mutationFn: createTransaction,
    onSuccess: () => {
      setRawAmount("");
      setNote("");
      setExtraTagIds([]);
      setUseCustomDate(false);
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["debts"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      window.setTimeout(() => amountInputRef.current?.focus(), 0);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : "خطا در ثبت تراکنش");
    },
  });

  const deleteTxMutation = useMutation({
    mutationFn: softDeleteTransaction,
    onSuccess: (res) => {
      setDeletedTxId(res.id);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["debts"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });

  const restoreTxMutation = useMutation({
    mutationFn: restoreTransaction,
    onSuccess: () => {
      setDeletedTxId(null);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["debts"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });

  const tags = tagsQuery.data ?? [];
  const availableExtraTags = tags.filter((tag) => tag.id !== primaryTag?.id);

  const parsedPreview = rawAmount.trim()
    ? tryParseMoneyToRial(rawAmount, unit)
    : null;

  function handlePrimaryTagSelect(tag: Tag | null) {
    setPrimaryTag(tag);
    if (tag) {
      setExtraTagIds((prev) => prev.filter((id) => id !== tag.id));
    }
    setFormError(null);
  }

  function toggleExtraTag(tagId: number) {
    setExtraTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = tryParseMoneyToRial(rawAmount, unit);
    if (!parsed.ok) {
      setFormError(
        unit === "toman"
          ? "مبلغ معتبر وارد کنید (اعشار تومان باید به ریال صحیح تبدیل شود)."
          : "مبلغ صحیح ریال بزرگ‌تر از صفر وارد کنید."
      );
      amountInputRef.current?.focus();
      return;
    }

    if (parsed.amountRial > MAX_AMOUNT_RIAL) {
      setFormError("حداکثر مبلغ مجاز ۱٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰ ریال است.");
      amountInputRef.current?.focus();
      return;
    }

    if (!primaryTag) {
      setFormError("لطفاً یک برچسب اصلی انتخاب یا ایجاد کنید.");
      return;
    }

    let occurredAtIso: string | undefined;
    if (useCustomDate && customDateTime) {
      const parsedDate = new Date(customDateTime);
      if (Number.isNaN(parsedDate.getTime())) {
        setFormError("تاریخ و زمان معتبر نیست.");
        return;
      }
      occurredAtIso = parsedDate.toISOString();
    }

    createTxMutation.mutate({
      type,
      amount_rial: parsed.amountRial,
      primary_tag_id: primaryTag.id,
      extra_tag_ids: extraTagIds,
      occurred_at: occurredAtIso,
      note: note.trim() || undefined,
    });
  }

  const recentTransactions: Transaction[] = recentQuery.data?.items ?? [];

  return (
    <div className="mx-auto max-w-lg space-y-6 pb-20">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setType("expense")}
              className={`rounded-lg py-2 text-sm font-medium transition ${
                type === "expense"
                  ? "bg-rose-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              هزینه
            </button>
            <button
              type="button"
              onClick={() => setType("income")}
              className={`rounded-lg py-2 text-sm font-medium transition ${
                type === "income"
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              درآمد
            </button>
          </div>

          <div>
            <label
              htmlFor="quick-amount"
              className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-600"
            >
              <span>مبلغ ({unit === "toman" ? "تومان" : "ریال"})</span>
              {parsedPreview?.ok &&
                parsedPreview.amountRial <= MAX_AMOUNT_RIAL && (
                  <span className="text-slate-500">
                    {displayCurrency.effectiveCurrency === "TOMAN" ||
                    displayCurrency.effectiveCurrency === "IRR"
                      ? formatMoney(
                          parsedPreview.amountRial,
                          unit === "toman" ? "rial" : "toman",
                          { showUnit: true }
                        )
                      : `≈ ${formatDisplayAmount(parsedPreview.amountRial, displayCurrency)}`}
                  </span>
                )}
            </label>
            <div className="relative flex items-center">
              <input
                ref={amountInputRef}
                id="quick-amount"
                type="text"
                inputMode="decimal"
                autoFocus
                dir="ltr"
                value={rawAmount}
                onChange={(e) => {
                  setRawAmount(e.target.value);
                  setFormError(null);
                }}
                placeholder={unit === "toman" ? "مثلاً ۸۵۰۰۰" : "مثلاً ۸۵۰۰۰۰"}
                className="w-full rounded-xl border border-slate-300 bg-white py-3 ps-3 pe-16 text-center text-2xl font-bold tracking-tight text-slate-900 tabular-nums focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
              />
              <span className="pointer-events-none absolute end-3 text-xs font-medium text-slate-500">
                {unit === "toman" ? "تومان" : "ریال"}
              </span>
            </div>
          </div>

          <div>
            <label
              htmlFor="primary-tag-input"
              className="mb-1.5 block text-xs font-medium text-slate-600"
            >
              برچسب اصلی
            </label>
            <TagAutocomplete
              tags={tags}
              selectedTag={primaryTag}
              onSelect={handlePrimaryTagSelect}
              onTagConfirmed={() => {
                if (!rawAmount.trim()) {
                  amountInputRef.current?.focus();
                } else {
                  noteInputRef.current?.focus();
                }
              }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => setUseCustomDate((prev) => !prev)}
              className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-200"
            >
              {useCustomDate
                ? "بستن تاریخ سفارشی"
                : `زمان: الان (${formatJalaliDate(new Date())})`}
            </button>

            {availableExtraTags.length > 0 && (
              <button
                type="button"
                onClick={() => setShowExtraTags((prev) => !prev)}
                className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-200"
              >
                {showExtraTags
                  ? "بستن برچسب‌های فرعی"
                  : extraTagIds.length > 0
                    ? `برچسب فرعی (${extraTagIds.length})`
                    : "+ برچسب فرعی"}
              </button>
            )}
          </div>

          {useCustomDate && (
            <div>
              <label
                htmlFor="custom-occurred-at"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                تاریخ و ساعت
              </label>
              <input
                id="custom-occurred-at"
                type="datetime-local"
                dir="ltr"
                value={customDateTime}
                onChange={(e) => setCustomDateTime(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}

          {showExtraTags && availableExtraTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              {availableExtraTags.map((tag) => {
                const selected = extraTagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleExtraTag(tag.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                      selected
                        ? "border-blue-600 bg-blue-50 text-blue-800"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: tag.color }}
                    />
                    {tag.name}
                  </button>
                );
              })}
            </div>
          )}

          <div>
            <input
              ref={noteInputRef}
              id="quick-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="یادداشت (اختیاری)"
              maxLength={500}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
            />
          </div>

          {formError && (
            <p
              role="alert"
              className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700"
            >
              {formError}
            </p>
          )}

          <button
            type="submit"
            disabled={createTxMutation.isPending}
            className="w-full rounded-xl bg-blue-600 py-3 text-base font-bold text-white shadow-xs transition hover:bg-blue-700 active:scale-[0.99] disabled:opacity-60"
          >
            {createTxMutation.isPending ? "در حال ثبت..." : "ثبت تراکنش"}
          </button>
        </form>
      </section>

      <section
        aria-labelledby="recent-transactions-heading"
        className="space-y-2.5"
      >
        <div className="flex items-center justify-between px-1">
          <h2
            id="recent-transactions-heading"
            className="text-sm font-bold text-slate-800"
          >
            ۵ تراکنش اخیر
          </h2>
          {recentQuery.data && (
            <span className="text-xs text-slate-500">
              کل: {recentQuery.data.total}
            </span>
          )}
        </div>

        {recentQuery.isLoading ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-4 text-center text-sm text-slate-500">
            در حال بارگذاری...
          </p>
        ) : recentTransactions.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
            هنوز تراکنشی ثبت نشده است.
          </p>
        ) : (
          <ul className="space-y-2">
            {recentTransactions.map((tx) => (
              <li
                key={tx.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-3 shadow-2xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: tx.primary_tag.color }}
                      />
                      {tx.primary_tag.name}
                    </span>
                    {tx.extra_tags.map((extra) => (
                      <span
                        key={extra.id}
                        className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600"
                      >
                        {extra.name}
                      </span>
                    ))}
                    {tx.debt && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        بدهی: {tx.debt.name}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                    <span>{formatJalaliLocalDate(tx.local_date)}</span>
                    {tx.note && (
                      <span className="truncate text-slate-600">
                        • {tx.note}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span
                    dir="ltr"
                    className={`text-sm font-bold tabular-nums ${
                      tx.type === "income"
                        ? "text-emerald-700"
                        : "text-rose-700"
                    }`}
                  >
                    {formatDisplayAmount(tx.amount_rial, displayCurrency, {
                      showUnit: true,
                      type: tx.type,
                      showPlus: true,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => deleteTxMutation.mutate(tx.id)}
                    aria-label={`حذف تراکنش ${tx.primary_tag.name}`}
                    className="rounded-lg px-2 py-1 text-xs font-medium text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                  >
                    حذف
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {deletedTxId !== null && (
        <UndoToast
          message="تراکنش حذف شد"
          isRestoring={restoreTxMutation.isPending}
          onUndo={() => restoreTxMutation.mutate(deletedTxId)}
          onDismiss={() => setDeletedTxId(null)}
        />
      )}
    </div>
  );
}
