import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toGregorian } from "jalaali-js";
import { TagAutocomplete } from "../components/TagAutocomplete";
import {
  ApiError,
  createDebt,
  createTransaction,
  deleteDebt,
  fetchDebts,
  fetchTags,
  MAX_AMOUNT_RIAL,
  type Debt,
  type DebtPayoffOrder,
  type Tag,
} from "../lib/api";
import {
  formatJalaliDate,
  parseJalaliDateInput,
  tehranWallClockToUtc,
} from "../lib/jalali";
import {
  formatDisplayAmount,
  rialToDisplayInputUnit,
  rialToInputString,
  tryParseMoneyToRial,
  type ActiveDisplayCurrency,
} from "../lib/money";
import { toPersianDigits } from "../lib/normalize";

interface DebtsPageProps {
  displayCurrency: ActiveDisplayCurrency;
}

export function DebtsPage({ displayCurrency }: DebtsPageProps) {
  const unit = rialToDisplayInputUnit(displayCurrency);
  const queryClient = useQueryClient();

  const [order, setOrder] = useState<DebtPayoffOrder>("highest_balance");
  const [showAddForm, setShowAddForm] = useState(false);

  // Add debt state
  const [name, setName] = useState("");
  const [rawTotal, setRawTotal] = useState("");
  const [dueDateJalali, setDueDateJalali] = useState("");
  const [debtNote, setDebtNote] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

  // Payment state (active debt card)
  const [payingDebtId, setPayingDebtId] = useState<number | null>(null);
  const [payAmountRaw, setPayAmountRaw] = useState("");
  const [payTag, setPayTag] = useState<Tag | null>(null);
  const [payNote, setPayNote] = useState("");
  const [payError, setPayError] = useState<string | null>(null);

  const debtsQuery = useQuery({
    queryKey: ["debts", order],
    queryFn: () => fetchDebts(order),
  });

  const tagsQuery = useQuery({
    queryKey: ["tags"],
    queryFn: () => fetchTags(false),
  });

  const createDebtMutation = useMutation({
    mutationFn: createDebt,
    onSuccess: () => {
      setName("");
      setRawTotal("");
      setDueDateJalali("");
      setDebtNote("");
      setAddError(null);
      setShowAddForm(false);
      queryClient.invalidateQueries({ queryKey: ["debts"] });
    },
    onError: (err) => {
      setAddError(err instanceof Error ? err.message : "خطا در ثبت بدهی");
    },
  });

  const deleteDebtMutation = useMutation({
    mutationFn: deleteDebt,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["debts"] });
    },
  });

  const paymentMutation = useMutation({
    mutationFn: createTransaction,
    onSuccess: () => {
      setPayingDebtId(null);
      setPayAmountRaw("");
      setPayNote("");
      setPayError(null);
      queryClient.invalidateQueries({ queryKey: ["debts"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
    onError: (err) => {
      if (
        err instanceof ApiError &&
        err.message.includes("exceeds remaining")
      ) {
        setPayError("مبلغ پرداختی بیشتر از مانده بدهی است.");
        return;
      }
      setPayError(err instanceof Error ? err.message : "خطا در ثبت پرداخت");
    },
  });

  function handleCreateDebt(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setAddError("نام بدهی را وارد کنید.");
      return;
    }

    const parsedTotal = tryParseMoneyToRial(rawTotal, unit);
    if (!parsedTotal.ok) {
      setAddError(
        unit === "toman"
          ? "مبلغ کل معتبر وارد کنید (اعشار تومان باید به ریال صحیح تبدیل شود)."
          : "مبلغ کل صحیح ریال بزرگ‌تر از صفر وارد کنید."
      );
      return;
    }
    if (parsedTotal.amountRial > MAX_AMOUNT_RIAL) {
      setAddError("حداکثر مبلغ مجاز ۱٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰ ریال است.");
      return;
    }

    let dueDateIso: string | undefined;
    if (dueDateJalali.trim()) {
      const parsedDue = parseJalaliDateInput(dueDateJalali);
      if (!parsedDue) {
        setAddError("تاریخ سررسید نامعتبر است (مثال: ۱۴۰۵/۱۲/۲۹).");
        return;
      }
      const g = toGregorian(parsedDue.jy, parsedDue.jm, parsedDue.jd);
      dueDateIso = tehranWallClockToUtc(
        g.gy,
        g.gm,
        g.gd,
        0,
        0,
        0,
        0
      ).toISOString();
    }

    createDebtMutation.mutate({
      name: cleanName,
      total_rial: parsedTotal.amountRial,
      due_date: dueDateIso,
      note: debtNote.trim() || undefined,
    });
  }

  function openPaymentForm(debt: Debt) {
    setPayingDebtId(debt.id);
    setPayAmountRaw("");
    setPayNote("");
    setPayError(null);
    if (!payTag && tagsQuery.data?.length) {
      const preferred =
        tagsQuery.data.find((t) => t.name === "بدهی" || t.name === "قسط") ??
        null;
      if (preferred) setPayTag(preferred);
    }
  }

  function handlePaySubmit(e: FormEvent<HTMLFormElement>, debt: Debt) {
    e.preventDefault();
    const parsed = tryParseMoneyToRial(payAmountRaw, unit);
    if (!parsed.ok) {
      setPayError(
        unit === "toman"
          ? "مبلغ پرداختی معتبر وارد کنید."
          : "مبلغ صحیح ریال وارد کنید."
      );
      return;
    }
    if (parsed.amountRial > debt.remaining_rial) {
      setPayError("مبلغ پرداختی بیشتر از مانده بدهی است.");
      return;
    }
    if (!payTag) {
      setPayError("لطفاً برچسب هزینه را انتخاب یا ایجاد کنید.");
      return;
    }

    paymentMutation.mutate({
      type: "expense",
      amount_rial: parsed.amountRial,
      primary_tag_id: payTag.id,
      debt_id: debt.id,
      note: payNote.trim() || `پرداخت ${debt.name}`,
    });
  }

  const data = debtsQuery.data;
  const debts = data?.items ?? [];
  const tags = tagsQuery.data ?? [];

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-20">
      {/* Extra view: total remaining & payoff order */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="block text-xs text-slate-500">
              مجموع مانده بدهی‌ها
            </span>
            <span
              dir="ltr"
              className="mt-1 inline-block text-2xl font-bold text-rose-700 tabular-nums"
            >
              {formatDisplayAmount(
                data?.total_remaining_rial ?? 0,
                displayCurrency,
                { showUnit: true }
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
          >
            {showAddForm ? "بستن فرم" : "+ بدهی جدید"}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600">
            <span>
              پرداخت‌شده:{" "}
              <strong dir="ltr" className="text-emerald-700 tabular-nums">
                {formatDisplayAmount(
                  data?.total_paid_rial ?? 0,
                  displayCurrency,
                  { showUnit: true }
                )}
              </strong>
            </span>
            <span>
              فعال: {toPersianDigits(data?.active_count ?? 0)} | تسویه‌شده:{" "}
              {toPersianDigits(data?.paid_off_count ?? 0)}
            </span>
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setOrder("highest_balance")}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                order === "highest_balance"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              بیشترین مانده
            </button>
            <button
              type="button"
              onClick={() => setOrder("smallest_balance")}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                order === "smallest_balance"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              کمترین مانده
            </button>
          </div>
        </div>
      </section>

      {showAddForm && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <h2 className="mb-3 text-sm font-bold text-slate-900">
            ثبت بدهی جدید
          </h2>
          <form onSubmit={handleCreateDebt} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="debt-name"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  نام بدهی
                </label>
                <input
                  id="debt-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثلاً وام بانک"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="debt-total"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  مبلغ کل ({unit === "toman" ? "تومان" : "ریال"})
                </label>
                <input
                  id="debt-total"
                  type="text"
                  dir="ltr"
                  inputMode="decimal"
                  value={rawTotal}
                  onChange={(e) => setRawTotal(e.target.value)}
                  placeholder={unit === "toman" ? "۵۰۰۰۰۰۰" : "۵۰۰۰۰۰۰۰"}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-900 tabular-nums"
                />
              </div>

              <div>
                <label
                  htmlFor="debt-due-date"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  سررسید (اختیاری، جلالی)
                </label>
                <input
                  id="debt-due-date"
                  type="text"
                  dir="ltr"
                  value={dueDateJalali}
                  onChange={(e) => setDueDateJalali(e.target.value)}
                  placeholder="1405/12/29"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="debt-note"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  یادداشت (اختیاری)
                </label>
                <input
                  id="debt-note"
                  type="text"
                  value={debtNote}
                  onChange={(e) => setDebtNote(e.target.value)}
                  placeholder="توضیح کوتاه"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            {addError && (
              <p role="alert" className="text-xs text-rose-700">
                {addError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={createDebtMutation.isPending}
                className="rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {createDebtMutation.isPending
                  ? "در حال ذخیره..."
                  : "ذخیره بدهی"}
              </button>
            </div>
          </form>
        </section>
      )}

      {debtsQuery.isLoading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          در حال بارگذاری...
        </div>
      ) : debts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          هنوز بدهی‌ای ثبت نشده است.
        </div>
      ) : (
        <ul className="space-y-3">
          {debts.map((debt) => {
            const pct =
              debt.total_rial > 0
                ? Math.min(
                    100,
                    Math.round((debt.paid_rial / debt.total_rial) * 100)
                  )
                : 0;
            const isPaying = payingDebtId === debt.id;

            return (
              <li
                key={debt.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">
                        {debt.name}
                      </h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          debt.is_paid_off
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {debt.is_paid_off ? "تسویه شده" : "در حال پرداخت"}
                      </span>
                    </div>
                    {(debt.due_date || debt.note) && (
                      <p className="mt-1 text-xs text-slate-500">
                        {debt.due_date &&
                          `سررسید: ${formatJalaliDate(debt.due_date)}`}
                        {debt.due_date && debt.note && " • "}
                        {debt.note}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {!debt.is_paid_off && (
                      <button
                        type="button"
                        onClick={() =>
                          isPaying
                            ? setPayingDebtId(null)
                            : openPaymentForm(debt)
                        }
                        className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        {isPaying ? "بستن" : "ثبت پرداخت"}
                      </button>
                    )}
                    {debt.payment_count === 0 && (
                      <button
                        type="button"
                        onClick={() => deleteDebtMutation.mutate(debt.id)}
                        aria-label={`حذف بدهی ${debt.name}`}
                        className="rounded-xl px-2 py-1.5 text-xs text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                      >
                        حذف
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all ${
                      debt.is_paid_off ? "bg-emerald-600" : "bg-blue-600"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <span className="block text-slate-500">کل بدهی</span>
                    <span
                      dir="ltr"
                      className="font-medium text-slate-800 tabular-nums"
                    >
                      {formatDisplayAmount(debt.total_rial, displayCurrency, {
                        showUnit: true,
                      })}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500">پرداخت‌شده</span>
                    <span
                      dir="ltr"
                      className="font-medium text-emerald-700 tabular-nums"
                    >
                      {formatDisplayAmount(debt.paid_rial, displayCurrency, {
                        showUnit: true,
                      })}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500">مانده</span>
                    <span
                      dir="ltr"
                      className="font-bold text-rose-700 tabular-nums"
                    >
                      {formatDisplayAmount(
                        debt.remaining_rial,
                        displayCurrency,
                        {
                          showUnit: true,
                        }
                      )}
                    </span>
                  </div>
                </div>

                {isPaying && (
                  <form
                    onSubmit={(e) => handlePaySubmit(e, debt)}
                    className="mt-3 space-y-3 border-t border-slate-100 pt-3"
                  >
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <label
                            htmlFor={`pay-amount-${debt.id}`}
                            className="font-medium text-slate-600"
                          >
                            مبلغ پرداخت ({unit === "toman" ? "تومان" : "ریال"})
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setPayAmountRaw(
                                rialToInputString(debt.remaining_rial, unit)
                              )
                            }
                            className="text-[11px] font-medium text-blue-700 hover:underline"
                          >
                            تسویه کامل
                          </button>
                        </div>
                        <input
                          id={`pay-amount-${debt.id}`}
                          type="text"
                          dir="ltr"
                          inputMode="decimal"
                          value={payAmountRaw}
                          onChange={(e) => {
                            setPayAmountRaw(e.target.value);
                            setPayError(null);
                          }}
                          placeholder="مبلغ قسط"
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-900 tabular-nums"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="primary-tag-input"
                          className="mb-1 block text-xs font-medium text-slate-600"
                        >
                          برچسب هزینه
                        </label>
                        <TagAutocomplete
                          tags={tags}
                          selectedTag={payTag}
                          onSelect={(t) => {
                            setPayTag(t);
                            setPayError(null);
                          }}
                        />
                      </div>
                    </div>

                    <input
                      type="text"
                      value={payNote}
                      onChange={(e) => setPayNote(e.target.value)}
                      placeholder="یادداشت پرداخت (اختیاری)"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                    />

                    {payError && (
                      <p role="alert" className="text-xs text-rose-700">
                        {payError}
                      </p>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPayingDebtId(null)}
                        className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
                      >
                        انصراف
                      </button>
                      <button
                        type="submit"
                        disabled={paymentMutation.isPending}
                        className="rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                      >
                        {paymentMutation.isPending
                          ? "در حال ثبت..."
                          : "ثبت پرداخت"}
                      </button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
