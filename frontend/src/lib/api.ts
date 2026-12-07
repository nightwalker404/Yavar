import type { ExchangeRateItem, TransactionType } from "./money";

export const MAX_AMOUNT_RIAL = 1_000_000_000_000;

export const TAG_PALETTE = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#d97706",
  "#9333ea",
  "#0891b2",
  "#db2777",
  "#4f46e5",
  "#059669",
  "#ea580c",
  "#475569",
  "#65a30d",
] as const;

export interface User {
  id: number;
  username: string;
}

export interface Tag {
  id: number;
  name: string;
  color: string;
  is_archived: boolean;
  created_at: string;
}

export interface DebtRef {
  id: number;
  name: string;
}

export interface Debt {
  id: number;
  name: string;
  total_rial: number;
  paid_rial: number;
  remaining_rial: number;
  is_paid_off: boolean;
  payment_count: number;
  note: string | null;
  due_date: string | null;
  created_at: string;
  updated_at: string;
}

export type DebtPayoffOrder =
  "highest_balance" | "smallest_balance" | "created_desc";

export interface DebtListResponse {
  items: Debt[];
  total_debt_rial: number;
  total_paid_rial: number;
  total_remaining_rial: number;
  active_count: number;
  paid_off_count: number;
}

export interface CreateDebtInput {
  name: string;
  total_rial: number;
  note?: string;
  due_date?: string;
}

export interface Transaction {
  id: number;
  type: TransactionType;
  amount_rial: number;
  primary_tag: Tag;
  extra_tags: Tag[];
  occurred_at: string;
  local_date: string;
  note: string | null;
  debt_id: number | null;
  debt: DebtRef | null;
  created_at: string;
  updated_at: string;
}

export interface TransactionListSummary {
  total_income_rial: number;
  total_expense_rial: number;
  net_rial: number;
}

export interface TransactionListResponse {
  items: Transaction[];
  total: number;
  summary: TransactionListSummary;
}

export interface CreateTransactionInput {
  type: TransactionType;
  amount_rial: number;
  primary_tag_id: number;
  extra_tag_ids?: number[];
  occurred_at?: string;
  note?: string;
  debt_id?: number;
}

export interface UpdateTransactionInput {
  type?: TransactionType;
  amount_rial?: number;
  primary_tag_id?: number;
  extra_tag_ids?: number[];
  occurred_at?: string;
  note?: string | null;
}

export interface DailySpendItem {
  local_date: string;
  amount_rial: number;
}

export interface TagBreakdownItem {
  tag_id: number;
  name: string;
  color: string;
  amount_rial: number;
  count: number;
  percent: number;
}

export interface PreviousPeriodComparison {
  total_income_rial: number;
  total_expense_rial: number;
  net_rial: number;
  expense_change_rial: number;
  expense_change_percent: number | null;
}

export interface MonthlyBarItem {
  label: string;
  from_utc: string;
  to_utc: string;
  income_rial: number;
  expense_rial: number;
}

export interface ReportSummaryResponse {
  from_utc: string;
  to_utc: string;
  period_days: number;
  total_income_rial: number;
  total_expense_rial: number;
  net_rial: number;
  income_count: number;
  expense_count: number;
  transaction_count: number;
  daily_average_rial: number;
  income_spent_percent: number | null;
  daily_spend: DailySpendItem[];
  tag_breakdown: TagBreakdownItem[];
  top_tags: TagBreakdownItem[];
  biggest_expenses: Transaction[];
  previous_period: PreviousPeriodComparison | NoneIfUndefined;
  monthly_bars: MonthlyBarItem[];
}

type NoneIfUndefined = null;

export interface FetchReportSummaryParams {
  fromUtc: string;
  toUtc: string;
  prevFromUtc?: string;
  prevToUtc?: string;
  days?: number;
  buckets?: Array<{ label: string; fromUtc: string; toUtc: string }>;
}

export interface ListTransactionsParams {
  limit?: number;
  offset?: number;
  fromUtc?: string;
  toUtc?: string;
  type?: TransactionType;
  tagId?: number;
  minAmount?: number;
  maxAmount?: number;
  q?: string;
  sort?: "occurred_at_desc" | "occurred_at_asc" | "amount_desc" | "amount_asc";
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  const isWrite = method !== "GET" && method !== "HEAD";

  if (isWrite) {
    headers.set("X-Requested-With", "XMLHttpRequest");
    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
  }

  const response = await fetch(`/api${path}`, {
    ...init,
    method,
    headers,
    credentials: "include",
  });

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (typeof body.detail === "string" && body.detail) {
        detail = body.detail;
      }
    } catch {
      // keep generic error detail
    }
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as T;
}

export function fetchMe(): Promise<User> {
  return apiRequest<User>("/auth/me");
}

export async function login(username: string, password: string): Promise<User> {
  const res = await apiRequest<{ user: User }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  return res.user;
}

export async function register(
  username: string,
  password: string
): Promise<User> {
  const res = await apiRequest<{ user: User }>("/auth/register", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  return res.user;
}

export function logout(): Promise<{ status: string }> {
  return apiRequest<{ status: string }>("/auth/logout", {
    method: "POST",
  });
}

export function fetchTags(includeArchived = false): Promise<Tag[]> {
  const qs = includeArchived ? "?include_archived=true" : "";
  return apiRequest<Tag[]>(`/tags${qs}`);
}

export function createTag(name: string, color?: string): Promise<Tag> {
  return apiRequest<Tag>("/tags", {
    method: "POST",
    body: JSON.stringify(color ? { name, color } : { name }),
  });
}

function buildTransactionsQuery(params: ListTransactionsParams): string {
  const query = new URLSearchParams();
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.offset !== undefined) query.set("offset", String(params.offset));
  if (params.fromUtc) query.set("from_utc", params.fromUtc);
  if (params.toUtc) query.set("to_utc", params.toUtc);
  if (params.type) query.set("type", params.type);
  if (params.tagId !== undefined) query.set("tag_id", String(params.tagId));
  if (params.minAmount !== undefined)
    query.set("min_amount", String(params.minAmount));
  if (params.maxAmount !== undefined)
    query.set("max_amount", String(params.maxAmount));
  if (params.q) query.set("q", params.q);
  if (params.sort) query.set("sort", params.sort);
  const str = query.toString();
  return str ? `?${str}` : "";
}

export function fetchTransactions(
  params: ListTransactionsParams = {}
): Promise<TransactionListResponse> {
  return apiRequest<TransactionListResponse>(
    `/transactions${buildTransactionsQuery(params)}`
  );
}

export function getTransactionsExportUrl(
  params: Omit<ListTransactionsParams, "limit" | "offset"> = {}
): string {
  return `/api/transactions/export${buildTransactionsQuery(params)}`;
}

export function createTransaction(
  payload: CreateTransactionInput
): Promise<Transaction> {
  return apiRequest<Transaction>("/transactions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateTransaction(
  id: number,
  payload: UpdateTransactionInput
): Promise<Transaction> {
  return apiRequest<Transaction>(`/transactions/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function softDeleteTransaction(
  id: number
): Promise<{ status: string; id: number; deleted_at: string }> {
  return apiRequest<{ status: string; id: number; deleted_at: string }>(
    `/transactions/${id}`,
    { method: "DELETE" }
  );
}

export function restoreTransaction(id: number): Promise<Transaction> {
  return apiRequest<Transaction>(`/transactions/${id}/restore`, {
    method: "POST",
  });
}

export function fetchReportSummary(
  params: FetchReportSummaryParams
): Promise<ReportSummaryResponse> {
  const query = new URLSearchParams();
  query.set("from_utc", params.fromUtc);
  query.set("to_utc", params.toUtc);
  if (params.prevFromUtc && params.prevToUtc) {
    query.set("prev_from_utc", params.prevFromUtc);
    query.set("prev_to_utc", params.prevToUtc);
  }
  if (params.days !== undefined) {
    query.set("days", String(params.days));
  }
  if (params.buckets) {
    for (const bucket of params.buckets) {
      query.append(
        "bucket",
        `${bucket.label}|${bucket.fromUtc}|${bucket.toUtc}`
      );
    }
  }
  return apiRequest<ReportSummaryResponse>(
    `/reports/summary?${query.toString()}`
  );
}

export function fetchDebts(
  order: DebtPayoffOrder = "highest_balance"
): Promise<DebtListResponse> {
  return apiRequest<DebtListResponse>(
    `/debts?order=${encodeURIComponent(order)}`
  );
}

export function createDebt(payload: CreateDebtInput): Promise<Debt> {
  return apiRequest<Debt>("/debts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface UserSettings {
  display_currency: string;
}

export interface RateSourceInfo {
  name: string;
  supports_auto_fetch: boolean;
}

export interface RatesListResponse {
  starter_currencies: string[];
  sources: RateSourceInfo[];
  items: ExchangeRateItem[];
}

export function fetchSettings(): Promise<UserSettings> {
  return apiRequest<UserSettings>("/settings");
}

export function updateSettings(displayCurrency: string): Promise<UserSettings> {
  return apiRequest<UserSettings>("/settings", {
    method: "PATCH",
    body: JSON.stringify({ display_currency: displayCurrency }),
  });
}

export function fetchRates(): Promise<RatesListResponse> {
  return apiRequest<RatesListResponse>("/rates");
}

export function upsertRate(
  currencyCode: string,
  rialPerUnitX10000: number,
  source = "manual"
): Promise<ExchangeRateItem> {
  return apiRequest<ExchangeRateItem>(
    `/rates/${encodeURIComponent(currencyCode)}`,
    {
      method: "PUT",
      body: JSON.stringify({
        rial_per_unit_x10000: rialPerUnitX10000,
        source,
      }),
    }
  );
}

export function deleteRate(
  currencyCode: string
): Promise<{ status: string; currency_code: string }> {
  return apiRequest<{ status: string; currency_code: string }>(
    `/rates/${encodeURIComponent(currencyCode)}`,
    { method: "DELETE" }
  );
}

export interface SyncRatesInput {
  source?: string;
  currency_codes?: string[];
}

export function syncRates(
  payload: SyncRatesInput = {}
): Promise<ExchangeRateItem[]> {
  return apiRequest<ExchangeRateItem[]>("/rates/sync", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteDebt(
  id: number
): Promise<{ status: string; id: number }> {
  return apiRequest<{ status: string; id: number }>(`/debts/${id}`, {
    method: "DELETE",
  });
}

export interface TagsJumpedItem {
  tag_id: number;
  tag_name: string;
  tag_color: string;
  current_rial: number;
  previous_rial: number;
  delta_rial: number;
  change_percent: number;
}

export interface SpendAboveIncomeData {
  total_income_rial: number;
  total_expense_rial: number;
  deficit_rial: number;
  over_percent: number | null;
}

export interface DailyAverageTrendData {
  current_daily_avg_rial: number;
  previous_daily_avg_rial: number;
  delta_rial: number;
  change_percent: number;
  direction: "up" | "down" | "flat";
  current_elapsed_days: number;
  previous_days: number;
}

export interface RepeatedExpenseItem {
  tag_id: number;
  tag_name: string;
  tag_color: string;
  amount_rial: number;
  count: number;
  total_rial: number;
}

export interface DebtProjectionItem {
  debt_id: number;
  debt_name: string;
  remaining_rial: number;
  monthly_pace_rial: number;
  estimated_months: number | null;
  estimated_payoff_local_date: string | null;
}

export interface DebtPayoffProjectionData {
  total_remaining_rial: number;
  total_monthly_pace_rial: number;
  total_estimated_months: number | null;
  items: DebtProjectionItem[];
}

export type InsightItem =
  | {
      id: number;
      period: string;
      kind: "tags_jumped";
      data: { items: TagsJumpedItem[] };
      created_at: string;
    }
  | {
      id: number;
      period: string;
      kind: "spend_above_income";
      data: SpendAboveIncomeData;
      created_at: string;
    }
  | {
      id: number;
      period: string;
      kind: "daily_average_trend";
      data: DailyAverageTrendData;
      created_at: string;
    }
  | {
      id: number;
      period: string;
      kind: "repeated_expenses";
      data: { items: RepeatedExpenseItem[] };
      created_at: string;
    }
  | {
      id: number;
      period: string;
      kind: "debt_payoff_projection";
      data: DebtPayoffProjectionData;
      created_at: string;
    };

export interface InsightJobStatus {
  id: number;
  status: "pending" | "running" | "done" | "failed" | string;
  attempts: number;
  run_at: string;
  updated_at: string;
  error: string | null;
}

export interface InsightsResponse {
  period: string;
  items: InsightItem[];
  last_computed_at: string | null;
  job: InsightJobStatus | null;
}

export interface RecomputeInsightsResponse {
  job_id: number;
  period: string;
  status: string;
  run_at: string;
}

export function fetchInsights(period?: string): Promise<InsightsResponse> {
  const query = new URLSearchParams();
  if (period) {
    query.set("period", period);
  }
  const suffix = query.toString();
  return apiRequest<InsightsResponse>(`/insights${suffix ? `?${suffix}` : ""}`);
}

export function recomputeInsights(
  period?: string
): Promise<RecomputeInsightsResponse> {
  return apiRequest<RecomputeInsightsResponse>("/insights/recompute", {
    method: "POST",
    body: JSON.stringify(period ? { period } : {}),
  });
}

export interface AiSettings {
  base_url: string | null;
  model: string | null;
  has_api_key: boolean;
  api_key_preview: string | null;
  is_configured: boolean;
}

export interface UpdateAiSettingsInput {
  base_url?: string | null;
  api_key?: string | null;
  model?: string | null;
  clear_api_key?: boolean;
}

export interface AiReportTodayContext {
  tehran_local_date: string;
  jalali_date: string;
  jalali_label: string;
  weekday_fa: string;
  weekday_en: string;
  time_of_day_fa: string;
  day_of_month: number;
  days_in_month: number;
  days_remaining_in_month: number;
  month_progress_percent: number;
  is_current_month: boolean;
}

export interface AiReportDigest {
  currency_note: string;
  today: AiReportTodayContext;
  week: {
    label: string;
    income_toman: number;
    expense_toman: number;
    net_toman: number;
    transaction_count: number;
  };
  month: {
    period: string;
    label: string;
    income_toman: number;
    expense_toman: number;
    net_toman: number;
    transaction_count: number;
  };
  debts: {
    active_count: number;
    paid_off_count: number;
    total_remaining_toman: number;
  };
  highlights: string[];
  narrative_brief: string;
}

export interface AiAdviceItem {
  id: number;
  period: string;
  model: string;
  advice_text: string;
  created_at: string;
}

export interface AiAdviceResponse {
  period: string;
  is_configured: boolean;
  advice: AiAdviceItem | null;
  report_context: AiReportDigest;
}

export function fetchAiSettings(): Promise<AiSettings> {
  return apiRequest<AiSettings>("/ai/settings");
}

export function updateAiSettings(
  payload: UpdateAiSettingsInput
): Promise<AiSettings> {
  return apiRequest<AiSettings>("/ai/settings", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function fetchAiModels(): Promise<{ models: string[] }> {
  return apiRequest<{ models: string[] }>("/ai/models");
}

export function fetchAiAdvice(period?: string): Promise<AiAdviceResponse> {
  const query = new URLSearchParams();
  if (period) {
    query.set("period", period);
  }
  const suffix = query.toString();
  return apiRequest<AiAdviceResponse>(
    `/ai/advice${suffix ? `?${suffix}` : ""}`
  );
}

export function generateAiAdvice(period?: string): Promise<AiAdviceResponse> {
  return apiRequest<AiAdviceResponse>("/ai/advice", {
    method: "POST",
    body: JSON.stringify(period ? { period } : {}),
  });
}
