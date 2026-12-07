import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Debt, DebtListResponse, Tag } from "../lib/api";
import { resolveDisplayCurrency } from "../lib/money";
import { DebtsPage } from "./DebtsPage";

const TOMAN_DISPLAY = resolveDisplayCurrency("TOMAN", []);

function renderDebts() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DebtsPage displayCurrency={TOMAN_DISPLAY} />
    </QueryClientProvider>
  );
}

describe("DebtsPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates debts, switches payoff order, blocks overpayment, and logs payment to payoff", async () => {
    const tags: Tag[] = [
      {
        id: 1,
        name: "بدهی",
        color: "#2563eb",
        is_archived: false,
        created_at: "2026-12-01T10:00:00Z",
      },
    ];

    const debts: Debt[] = [
      {
        id: 10,
        name: "وام بانک",
        total_rial: 1_000_000,
        paid_rial: 0,
        remaining_rial: 1_000_000,
        is_paid_off: false,
        payment_count: 0,
        note: null,
        due_date: null,
        created_at: "2026-12-01T10:00:00Z",
        updated_at: "2026-12-01T10:00:00Z",
      },
    ];

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.includes("/tags")) {
          return {
            ok: true,
            status: 200,
            json: async () => tags,
          } as Response;
        }

        if (url.includes("/debts") && method === "GET") {
          const totalDebt = debts.reduce((s, d) => s + d.total_rial, 0);
          const totalPaid = debts.reduce((s, d) => s + d.paid_rial, 0);
          const totalRemaining = debts.reduce(
            (s, d) => s + d.remaining_rial,
            0
          );
          const paidOffCount = debts.filter((d) => d.is_paid_off).length;
          const body: DebtListResponse = {
            items: [...debts],
            total_debt_rial: totalDebt,
            total_paid_rial: totalPaid,
            total_remaining_rial: totalRemaining,
            active_count: debts.length - paidOffCount,
            paid_off_count: paidOffCount,
          };
          return {
            ok: true,
            status: 200,
            json: async () => body,
          } as Response;
        }

        if (url.endsWith("/debts") && method === "POST") {
          const body = JSON.parse(String(init?.body)) as {
            name: string;
            total_rial: number;
          };
          const created: Debt = {
            id: 11,
            name: body.name,
            total_rial: body.total_rial,
            paid_rial: 0,
            remaining_rial: body.total_rial,
            is_paid_off: false,
            payment_count: 0,
            note: null,
            due_date: null,
            created_at: "2026-12-02T10:00:00Z",
            updated_at: "2026-12-02T10:00:00Z",
          };
          debts.push(created);
          return {
            ok: true,
            status: 201,
            json: async () => created,
          } as Response;
        }

        if (url.endsWith("/transactions") && method === "POST") {
          const body = JSON.parse(String(init?.body)) as {
            amount_rial: number;
            debt_id: number;
          };
          const debt = debts.find((d) => d.id === body.debt_id)!;
          debt.paid_rial += body.amount_rial;
          debt.remaining_rial = debt.total_rial - debt.paid_rial;
          debt.is_paid_off = debt.remaining_rial === 0;
          debt.payment_count += 1;
          return {
            ok: true,
            status: 201,
            json: async () => ({ id: 99 }),
          } as Response;
        }

        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: "Not found" }),
        } as Response;
      });

    renderDebts();

    expect(await screen.findByText("وام بانک")).toBeInTheDocument();

    // Switch payoff order
    fireEvent.click(screen.getByRole("button", { name: "کمترین مانده" }));
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([u]) =>
          String(u).includes("/debts?order=smallest_balance")
        )
      ).toBe(true);
    });

    // Create a new debt
    fireEvent.click(screen.getByRole("button", { name: "+ بدهی جدید" }));
    fireEvent.change(screen.getByLabelText("نام بدهی"), {
      target: { value: "قرض دوست" },
    });
    fireEvent.change(screen.getByLabelText(/مبلغ کل/), {
      target: { value: "25000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ذخیره بدهی" }));
    expect(await screen.findByText("قرض دوست")).toBeInTheDocument();

    // Open payment form on first debt (100,000 Toman remaining)
    const payButtons = screen.getAllByRole("button", { name: "ثبت پرداخت" });
    fireEvent.click(payButtons[0]);

    // Overpayment blocked before API call
    const payAmount = screen.getByLabelText(/مبلغ پرداخت/);
    fireEvent.change(payAmount, { target: { value: "150000" } });
    fireEvent.submit(payAmount.closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /بیشتر از مانده بدهی/
    );

    // Full payoff shortcut and submit -> marks paid off
    fireEvent.click(screen.getByRole("button", { name: "تسویه کامل" }));
    fireEvent.submit(payAmount.closest("form")!);

    expect(await screen.findByText("تسویه شده")).toBeInTheDocument();
  });
});
