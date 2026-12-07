import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  MAX_AMOUNT_RIAL,
  updateTransaction,
  type Tag,
  type Transaction,
} from "../lib/api";
import { toDateTimeLocalValue } from "../lib/jalali";
import {
  rialToInputString,
  tryParseMoneyToRial,
  type CurrencyUnit,
  type TransactionType,
} from "../lib/money";

interface InlineTransactionEditorProps {
  transaction: Transaction;
  tags: Tag[];
  unit: CurrencyUnit;
  onDone: () => void;
  onCancel: () => void;
}

export function InlineTransactionEditor({
  transaction,
  tags,
  unit,
  onDone,
  onCancel,
}: InlineTransactionEditorProps) {
  const queryClient = useQueryClient();
  const [type, setType] = useState<TransactionType>(transaction.type);
  const [rawAmount, setRawAmount] = useState(() =>
    rialToInputString(transaction.amount_rial, unit)
  );
  const [primaryTagId, setPrimaryTagId] = useState<number>(
    transaction.primary_tag.id
  );
  const [extraTagIds, setExtraTagIds] = useState<number[]>(() =>
    transaction.extra_tags.map((t) => t.id)
  );
  const [occurredAtLocal, setOccurredAtLocal] = useState(() =>
    toDateTimeLocalValue(transaction.occurred_at)
  );
  const [note, setNote] = useState(transaction.note ?? "");
  const [error, setError] = useState<string | null>(null);

  const selectablePrimaryTags = tags.filter(
    (t) => !t.is_archived || t.id === transaction.primary_tag.id
  );
  const availableExtraTags = tags.filter(
    (t) =>
      t.id !== primaryTagId && (!t.is_archived || extraTagIds.includes(t.id))
  );

  const updateMutation = useMutation({
    mutationFn: () => {
      const parsed = tryParseMoneyToRial(rawAmount, unit);
      if (!parsed.ok) {
        throw new Error(
          unit === "toman"
            ? "مبلغ معتبر وارد کنید (اعشار تومان باید به ریال صحیح تبدیل شود)."
            : "مبلغ صحیح ریال بزرگ‌تر از صفر وارد کنید."
        );
      }
      if (parsed.amountRial > MAX_AMOUNT_RIAL) {
        throw new Error("حداکثر مبلغ مجاز ۱٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰ ریال است.");
      }
      const parsedDate = new Date(occurredAtLocal);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new Error("تاریخ و زمان معتبر نیست.");
      }
      return updateTransaction(transaction.id, {
        type,
        amount_rial: parsed.amountRial,
        primary_tag_id: primaryTagId,
        extra_tag_ids: extraTagIds.filter((id) => id !== primaryTagId),
        occurred_at: parsedDate.toISOString(),
        note: note.trim() || null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["debts"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      onDone();
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "خطا در ویرایش تراکنش");
    },
  });

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    updateMutation.mutate();
  }

  function toggleExtra(tagId: number) {
    setExtraTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-xl bg-slate-50 p-3"
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <select
          aria-label="نوع تراکنش"
          value={type}
          onChange={(e) => setType(e.target.value as TransactionType)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
        >
          <option value="expense">هزینه</option>
          <option value="income">درآمد</option>
        </select>

        <input
          type="text"
          dir="ltr"
          inputMode="decimal"
          aria-label="مبلغ ویرایش"
          value={rawAmount}
          onChange={(e) => setRawAmount(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 tabular-nums"
        />

        <select
          aria-label="برچسب اصلی ویرایش"
          value={primaryTagId}
          onChange={(e) => {
            const nextId = Number(e.target.value);
            setPrimaryTagId(nextId);
            setExtraTagIds((prev) => prev.filter((id) => id !== nextId));
          }}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
        >
          {selectablePrimaryTags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>

        <input
          type="datetime-local"
          dir="ltr"
          aria-label="زمان ویرایش"
          value={occurredAtLocal}
          onChange={(e) => setOccurredAtLocal(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
        />
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input
          type="text"
          aria-label="یادداشت ویرایش"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="یادداشت (اختیاری)"
          maxLength={500}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
        />

        {availableExtraTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {availableExtraTags.map((tag) => {
              const selected = extraTagIds.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => toggleExtra(tag.id)}
                  className={`rounded-full border px-2 py-0.5 text-[11px] ${
                    selected
                      ? "border-blue-600 bg-blue-50 text-blue-800"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  {tag.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs text-rose-700">
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          انصراف
        </button>
        <button
          type="submit"
          disabled={updateMutation.isPending}
          className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
        >
          {updateMutation.isPending ? "در حال ذخیره..." : "ذخیره"}
        </button>
      </div>
    </form>
  );
}
