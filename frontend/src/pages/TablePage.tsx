import { useEffect, useMemo, useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { InlineTransactionEditor } from "../components/InlineTransactionEditor";
import { RowActionMenu } from "../components/RowActionMenu";
import { UndoToast } from "../components/UndoToast";
import {
  fetchTags,
  fetchTransactions,
  getTransactionsExportUrl,
  restoreTransaction,
  softDeleteTransaction,
  type ListTransactionsParams,
} from "../lib/api";
import {
  formatJalaliLocalDate,
  formatJalaliMonthTitle,
  getRecentJalaliMonths,
  jalaliDateRangeToUtc,
  jalaliMonthRange,
} from "../lib/jalali";
import {
  formatDisplayAmount,
  rialToDisplayInputUnit,
  tryParseMoneyToRial,
  type ActiveDisplayCurrency,
  type TransactionType,
} from "../lib/money";
import { toPersianDigits } from "../lib/normalize";

interface TablePageProps {
  displayCurrency: ActiveDisplayCurrency;
}

type SortOrder = NonNullable<ListTransactionsParams["sort"]>;
type TypeFilter = "all" | TransactionType;
type PeriodMode = "all" | "custom" | `${number}-${number}`;

const PAGE_SIZE = 50;

export function TablePage({ displayCurrency }: TablePageProps) {
  const unit = rialToDisplayInputUnit(displayCurrency);
  const queryClient = useQueryClient();

  const [period, setPeriod] = useState<PeriodMode>("all");
  const [fromJalali, setFromJalali] = useState("");
  const [toJalali, setToJalali] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [tagId, setTagId] = useState<string>("");
  const [minAmountRaw, setMinAmountRaw] = useState("");
  const [maxAmountRaw, setMaxAmountRaw] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sort, setSort] = useState<SortOrder>("occurred_at_desc");
  const [page, setPage] = useState(0);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deletedTxId, setDeletedTxId] = useState<number | null>(null);

  const recentMonths = useMemo(() => getRecentJalaliMonths(12), []);

  useEffect(() => {
    if (deletedTxId === null) return;
    const timer = window.setTimeout(() => setDeletedTxId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [deletedTxId]);

  const tagsQuery = useQuery({
    queryKey: ["tags", "all"],
    queryFn: () => fetchTags(true),
  });

  const dateBounds = useMemo(() => {
    if (period === "all") {
      return {};
    }
    if (period === "custom") {
      return jalaliDateRangeToUtc(fromJalali, toJalali);
    }
    const [jyStr, jmStr] = period.split("-");
    const range = jalaliMonthRange(Number(jyStr), Number(jmStr));
    return { fromUtc: range.fromUtc, toUtc: range.toUtc };
  }, [period, fromJalali, toJalali]);

  const parsedMin = useMemo(() => {
    if (!minAmountRaw.trim()) return { value: undefined as number | undefined };
    const res = tryParseMoneyToRial(minAmountRaw, unit);
    return res.ok
      ? { value: res.amountRial }
      : { error: "حداقل مبلغ نامعتبر است" };
  }, [minAmountRaw, unit]);

  const parsedMax = useMemo(() => {
    if (!maxAmountRaw.trim()) return { value: undefined as number | undefined };
    const res = tryParseMoneyToRial(maxAmountRaw, unit);
    return res.ok
      ? { value: res.amountRial }
      : { error: "حداکثر مبلغ نامعتبر است" };
  }, [maxAmountRaw, unit]);

  const queryParams: ListTransactionsParams = useMemo(
    () => ({
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
      fromUtc: dateBounds.fromUtc,
      toUtc: dateBounds.toUtc,
      type: typeFilter === "all" ? undefined : typeFilter,
      tagId: tagId ? Number(tagId) : undefined,
      minAmount: parsedMin.value,
      maxAmount: parsedMax.value,
      q: searchQuery.trim() || undefined,
      sort,
    }),
    [
      page,
      dateBounds.fromUtc,
      dateBounds.toUtc,
      typeFilter,
      tagId,
      parsedMin.value,
      parsedMax.value,
      searchQuery,
      sort,
    ]
  );

  const txQuery = useQuery({
    queryKey: ["transactions", "table", queryParams],
    queryFn: () => fetchTransactions(queryParams),
    placeholderData: keepPreviousData,
  });

  const deleteMutation = useMutation({
    mutationFn: softDeleteTransaction,
    onSuccess: (res) => {
      setDeletedTxId(res.id);
      if (editingId === res.id) setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["debts"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: restoreTransaction,
    onSuccess: () => {
      setDeletedTxId(null);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["debts"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });

  const tags = tagsQuery.data ?? [];
  const items = txQuery.data?.items ?? [];
  const total = txQuery.data?.total ?? 0;
  const summary = txQuery.data?.summary ?? {
    total_income_rial: 0,
    total_expense_rial: 0,
    net_rial: 0,
  };
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const hasActiveFilters =
    period !== "all" ||
    typeFilter !== "all" ||
    tagId !== "" ||
    minAmountRaw.trim() !== "" ||
    maxAmountRaw.trim() !== "" ||
    searchQuery.trim() !== "";

  function resetFilters() {
    setPeriod("all");
    setFromJalali("");
    setToJalali("");
    setTypeFilter("all");
    setTagId("");
    setMinAmountRaw("");
    setMaxAmountRaw("");
    setSearchQuery("");
    setPage(0);
  }

  function toggleSort(column: "occurred_at" | "amount") {
    setPage(0);
    if (column === "occurred_at") {
      setSort((prev) =>
        prev === "occurred_at_desc" ? "occurred_at_asc" : "occurred_at_desc"
      );
    } else {
      setSort((prev) =>
        prev === "amount_desc" ? "amount_asc" : "amount_desc"
      );
    }
  }

  const filterValidationError =
    dateBounds.error ?? parsedMin.error ?? parsedMax.error ?? null;

  const exportUrl = useMemo(
    () =>
      getTransactionsExportUrl({
        fromUtc: queryParams.fromUtc,
        toUtc: queryParams.toUtc,
        type: queryParams.type,
        tagId: queryParams.tagId,
        minAmount: queryParams.minAmount,
        maxAmount: queryParams.maxAmount,
        q: queryParams.q,
        sort: queryParams.sort,
      }),
    [queryParams]
  );

  return (
    <div className="space-y-4 pb-20">
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div>
            <label
              htmlFor="filter-month"
              className="mb-1 block text-xs font-medium text-slate-600"
            >
              بازه زمانی
            </label>
            <select
              id="filter-month"
              value={period}
              onChange={(e) => {
                setPeriod(e.target.value as PeriodMode);
                setPage(0);
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="all">همه زمان‌ها</option>
              {recentMonths.map((m) => {
                const key: PeriodMode = `${m.jy}-${m.jm}`;
                return (
                  <option key={key} value={key}>
                    {formatJalaliMonthTitle(m.jy, m.jm)}
                  </option>
                );
              })}
              <option value="custom">بازه دلخواه (جلالی)</option>
            </select>
          </div>

          <div>
            <span className="mb-1 block text-xs font-medium text-slate-600">
              نوع
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
              {(
                [
                  ["all", "همه"],
                  ["expense", "هزینه"],
                  ["income", "درآمد"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setTypeFilter(value);
                    setPage(0);
                  }}
                  className={`rounded-lg py-1.5 text-xs font-medium transition ${
                    typeFilter === value
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="filter-tag"
              className="mb-1 block text-xs font-medium text-slate-600"
            >
              برچسب
            </label>
            <select
              id="filter-tag"
              value={tagId}
              onChange={(e) => {
                setTagId(e.target.value);
                setPage(0);
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="">همه برچسب‌ها</option>
              {tags.map((tag) => (
                <option key={tag.id} value={String(tag.id)}>
                  {tag.name}
                  {tag.is_archived ? " (بایگانی)" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="جستجو در یادداشت"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(0);
            }}
            placeholder="جستجو در یادداشت..."
            className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />

          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            {showAdvanced ? "بستن فیلتر مبلغ" : "بازه مبلغ"}
          </button>

          <a
            href={exportUrl}
            download="yavar-transactions.csv"
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            خروجی CSV
          </a>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-xl px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50"
            >
              پاک کردن فیلترها
            </button>
          )}
        </div>

        {(period === "custom" || showAdvanced) && (
          <div className="grid grid-cols-1 gap-2.5 border-t border-slate-100 pt-3 sm:grid-cols-2">
            {period === "custom" && (
              <>
                <div>
                  <label
                    htmlFor="filter-from-jalali"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    از تاریخ (جلالی)
                  </label>
                  <input
                    id="filter-from-jalali"
                    type="text"
                    dir="ltr"
                    value={fromJalali}
                    onChange={(e) => {
                      setFromJalali(e.target.value);
                      setPage(0);
                    }}
                    placeholder="1404/07/01"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="filter-to-jalali"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    تا تاریخ (جلالی)
                  </label>
                  <input
                    id="filter-to-jalali"
                    type="text"
                    dir="ltr"
                    value={toJalali}
                    onChange={(e) => {
                      setToJalali(e.target.value);
                      setPage(0);
                    }}
                    placeholder="1404/07/30"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </>
            )}

            {showAdvanced && (
              <>
                <div>
                  <label
                    htmlFor="filter-min-amount"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    حداقل مبلغ ({unit === "toman" ? "تومان" : "ریال"})
                  </label>
                  <input
                    id="filter-min-amount"
                    type="text"
                    dir="ltr"
                    inputMode="decimal"
                    value={minAmountRaw}
                    onChange={(e) => {
                      setMinAmountRaw(e.target.value);
                      setPage(0);
                    }}
                    placeholder="۰"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="filter-max-amount"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    حداکثر مبلغ ({unit === "toman" ? "تومان" : "ریال"})
                  </label>
                  <input
                    id="filter-max-amount"
                    type="text"
                    dir="ltr"
                    inputMode="decimal"
                    value={maxAmountRaw}
                    onChange={(e) => {
                      setMaxAmountRaw(e.target.value);
                      setPage(0);
                    }}
                    placeholder="نامحدود"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </>
            )}
          </div>
        )}

        {filterValidationError && (
          <p role="alert" className="text-xs text-rose-700">
            {filterValidationError}
          </p>
        )}
      </section>

      <div className="flex items-center justify-between gap-2 px-1 md:hidden">
        <span className="text-xs text-slate-500">
          تعداد: {toPersianDigits(total)}
        </span>
        <select
          aria-label="مرتب‌سازی"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as SortOrder);
            setPage(0);
          }}
          className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="occurred_at_desc">جدیدترین</option>
          <option value="occurred_at_asc">قدیمی‌ترین</option>
          <option value="amount_desc">بیشترین مبلغ</option>
          <option value="amount_asc">کمترین مبلغ</option>
        </select>
      </div>

      {txQuery.isLoading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          در حال بارگذاری...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          تراکنشی با این فیلترها پیدا نشد.
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <table className="w-full border-collapse text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort("occurred_at")}
                      className="inline-flex items-center gap-1 hover:text-slate-950"
                    >
                      تاریخ
                      <span>
                        {sort === "occurred_at_desc"
                          ? "↓"
                          : sort === "occurred_at_asc"
                            ? "↑"
                            : ""}
                      </span>
                    </button>
                  </th>
                  <th className="px-4 py-3 text-start font-medium">برچسب</th>
                  <th className="px-4 py-3 text-start font-medium">نوع</th>
                  <th className="px-4 py-3 text-start font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort("amount")}
                      className="inline-flex items-center gap-1 hover:text-slate-950"
                    >
                      مبلغ
                      <span>
                        {sort === "amount_desc"
                          ? "↓"
                          : sort === "amount_asc"
                            ? "↑"
                            : ""}
                      </span>
                    </button>
                  </th>
                  <th className="px-4 py-3 text-start font-medium">یادداشت</th>
                  <th className="px-4 py-3 text-end font-medium">عملیات</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {items.map((tx) =>
                  editingId === tx.id ? (
                    <tr key={tx.id}>
                      <td colSpan={6} className="p-3">
                        <InlineTransactionEditor
                          transaction={tx}
                          tags={tags}
                          unit={unit}
                          onDone={() => setEditingId(null)}
                          onCancel={() => setEditingId(null)}
                        />
                      </td>
                    </tr>
                  ) : (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-700">
                        {formatJalaliLocalDate(tx.local_date)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800">
                            <span
                              className="h-2 w-2 rounded-full"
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
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs">
                        <span
                          className={
                            tx.type === "income"
                              ? "text-emerald-700"
                              : "text-rose-700"
                          }
                        >
                          {tx.type === "income" ? "درآمد" : "هزینه"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          dir="ltr"
                          className={`inline-block font-bold tabular-nums ${
                            tx.type === "income"
                              ? "text-emerald-700"
                              : "text-rose-700"
                          }`}
                        >
                          {formatDisplayAmount(
                            tx.amount_rial,
                            displayCurrency,
                            {
                              showUnit: true,
                              type: tx.type,
                              showPlus: true,
                            }
                          )}
                        </span>
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-xs text-slate-600">
                        {tx.note ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <RowActionMenu
                          label={`عملیات تراکنش ${tx.id}`}
                          onEdit={() => setEditingId(tx.id)}
                          onDelete={() => deleteMutation.mutate(tx.id)}
                        />
                      </td>
                    </tr>
                  )
                )}
              </tbody>

              <tfoot className="border-t-2 border-slate-200 bg-slate-50 text-xs font-medium">
                <tr>
                  <td colSpan={6} className="px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-slate-700">
                        مجموع ({toPersianDigits(total)} تراکنش)
                      </span>
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="text-emerald-700">
                          درآمد:{" "}
                          <span dir="ltr" className="font-bold tabular-nums">
                            {formatDisplayAmount(
                              summary.total_income_rial,
                              displayCurrency,
                              { showUnit: true }
                            )}
                          </span>
                        </span>
                        <span className="text-rose-700">
                          هزینه:{" "}
                          <span dir="ltr" className="font-bold tabular-nums">
                            {formatDisplayAmount(
                              summary.total_expense_rial,
                              displayCurrency,
                              { showUnit: true }
                            )}
                          </span>
                        </span>
                        <span className="text-slate-900">
                          خالص:{" "}
                          <span dir="ltr" className="font-bold tabular-nums">
                            {formatDisplayAmount(
                              summary.net_rial,
                              displayCurrency,
                              {
                                showUnit: true,
                                signed: true,
                                showPlus: true,
                              }
                            )}
                          </span>
                        </span>
                      </div>
                    </div>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-2.5 md:hidden">
            {items.map((tx) => (
              <article
                key={tx.id}
                className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs"
              >
                {editingId === tx.id ? (
                  <InlineTransactionEditor
                    transaction={tx}
                    tags={tags}
                    unit={unit}
                    onDone={() => setEditingId(null)}
                    onCancel={() => setEditingId(null)}
                  />
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800">
                          <span
                            className="h-2 w-2 rounded-full"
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
                      <div className="text-xs text-slate-500">
                        {formatJalaliLocalDate(tx.local_date)}
                        {tx.note ? ` • ${tx.note}` : ""}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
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
                      <RowActionMenu
                        label={`عملیات تراکنش ${tx.id}`}
                        onEdit={() => setEditingId(tx.id)}
                        onDelete={() => deleteMutation.mutate(tx.id)}
                      />
                    </div>
                  </div>
                )}
              </article>
            ))}

            <section
              aria-label="مجموع فیلترشده"
              className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs"
            >
              <div className="mb-1.5 font-bold text-slate-800">
                مجموع ({toPersianDigits(total)} تراکنش)
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <span className="block text-slate-500">درآمد</span>
                  <span
                    dir="ltr"
                    className="font-bold text-emerald-700 tabular-nums"
                  >
                    {formatDisplayAmount(
                      summary.total_income_rial,
                      displayCurrency
                    )}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-500">هزینه</span>
                  <span
                    dir="ltr"
                    className="font-bold text-rose-700 tabular-nums"
                  >
                    {formatDisplayAmount(
                      summary.total_expense_rial,
                      displayCurrency
                    )}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-500">خالص</span>
                  <span
                    dir="ltr"
                    className="font-bold text-slate-900 tabular-nums"
                  >
                    {formatDisplayAmount(summary.net_rial, displayCurrency, {
                      signed: true,
                      showPlus: true,
                    })}
                  </span>
                </div>
              </div>
            </section>
          </div>
        </>
      )}

      {total > PAGE_SIZE && (
        <nav
          aria-label="صفحه‌بندی"
          className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs"
        >
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 disabled:opacity-40"
          >
            صفحه قبل
          </button>
          <span className="text-slate-600">
            صفحه {toPersianDigits(page + 1)} از {toPersianDigits(totalPages)}
          </span>
          <button
            type="button"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 disabled:opacity-40"
          >
            صفحه بعد
          </button>
        </nav>
      )}

      {deletedTxId !== null && (
        <UndoToast
          message="تراکنش حذف شد"
          isRestoring={restoreMutation.isPending}
          onUndo={() => restoreMutation.mutate(deletedTxId)}
          onDismiss={() => setDeletedTxId(null)}
        />
      )}
    </div>
  );
}
