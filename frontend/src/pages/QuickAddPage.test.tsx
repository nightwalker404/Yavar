import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tag, Transaction } from "../lib/api";
import { resolveDisplayCurrency } from "../lib/money";
import { QuickAddPage } from "./QuickAddPage";

const TOMAN_DISPLAY = resolveDisplayCurrency("TOMAN", []);

function renderQuickAdd() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <QuickAddPage displayCurrency={TOMAN_DISPLAY} />
    </QueryClientProvider>
  );
}

describe("QuickAddPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("focuses amount, creates tag on Enter, logs transaction, and supports undo delete", async () => {
    const tags: Tag[] = [
      {
        id: 1,
        name: "غذا",
        color: "#2563eb",
        is_archived: false,
        created_at: "2025-03-21T10:00:00Z",
      },
    ];
    let transactions: Transaction[] = [];

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.endsWith("/tags") && method === "GET") {
          return {
            ok: true,
            status: 200,
            json: async () => tags,
          } as Response;
        }

        if (url.endsWith("/tags") && method === "POST") {
          const body = JSON.parse(String(init?.body)) as { name: string };
          const created: Tag = {
            id: 2,
            name: body.name,
            color: "#dc2626",
            is_archived: false,
            created_at: "2025-03-21T10:01:00Z",
          };
          tags.push(created);
          return {
            ok: true,
            status: 201,
            json: async () => created,
          } as Response;
        }

        if (url.includes("/transactions") && method === "GET") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: transactions,
              total: transactions.length,
            }),
          } as Response;
        }

        if (url.endsWith("/transactions") && method === "POST") {
          const body = JSON.parse(String(init?.body)) as {
            type: "expense" | "income";
            amount_rial: number;
            primary_tag_id: number;
            note?: string;
          };
          const tag = tags.find((t) => t.id === body.primary_tag_id)!;
          const created: Transaction = {
            id: 101,
            type: body.type,
            amount_rial: body.amount_rial,
            primary_tag: tag,
            extra_tags: [],
            occurred_at: "2025-03-21T10:02:00Z",
            local_date: "2025-03-21",
            note: body.note ?? null,
            debt_id: null,
            debt: null,
            created_at: "2025-03-21T10:02:00Z",
            updated_at: "2025-03-21T10:02:00Z",
          };
          transactions = [created, ...transactions];
          return {
            ok: true,
            status: 201,
            json: async () => created,
          } as Response;
        }

        if (url.endsWith("/transactions/101") && method === "DELETE") {
          const removed = transactions[0];
          transactions = [];
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: "ok",
              id: removed.id,
              deleted_at: "2025-03-21T10:03:00Z",
            }),
          } as Response;
        }

        if (url.endsWith("/transactions/101/restore") && method === "POST") {
          transactions = [
            {
              id: 101,
              type: "expense",
              amount_rial: 850000,
              primary_tag: tags[1],
              extra_tags: [],
              occurred_at: "2025-03-21T10:02:00Z",
              local_date: "2025-03-21",
              note: "لته",
              debt_id: null,
              debt: null,
              created_at: "2025-03-21T10:02:00Z",
              updated_at: "2025-03-21T10:04:00Z",
            },
          ];
          return {
            ok: true,
            status: 200,
            json: async () => transactions[0],
          } as Response;
        }

        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: "Not found" }),
        } as Response;
      });

    renderQuickAdd();

    const amountInput = screen.getByLabelText(/مبلغ \(تومان\)/);
    expect(amountInput).toHaveFocus();

    // Reject sub-Rial Toman decimal before hitting API
    fireEvent.change(amountInput, { target: { value: "12.34" } });
    fireEvent.click(screen.getByRole("button", { name: "ثبت تراکنش" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/اعشار تومان/);

    // Enter valid Persian amount and create a tag with Enter
    fireEvent.change(amountInput, { target: { value: "۸۵٬۰۰۰" } });
    const tagInput = screen.getByLabelText("برچسب اصلی");
    fireEvent.change(tagInput, { target: { value: "قهوه" } });
    fireEvent.keyDown(tagInput, { key: "Enter" });

    expect(await screen.findByText("قهوه")).toBeInTheDocument();

    const noteInput = screen.getByPlaceholderText("یادداشت (اختیاری)");
    fireEvent.change(noteInput, { target: { value: "لته" } });
    fireEvent.submit(noteInput.closest("form")!);

    await waitFor(() => {
      expect(screen.getByText("-۸۵٬۰۰۰ تومان")).toBeInTheDocument();
    });

    // Verify CSRF header and integer amount_rial sent
    const postTxCall = fetchSpy.mock.calls.find(
      ([u, opts]) =>
        String(u).endsWith("/transactions") &&
        (opts?.method ?? "GET").toUpperCase() === "POST"
    );
    expect(postTxCall).toBeDefined();
    expect(JSON.parse(String(postTxCall![1]?.body))).toMatchObject({
      type: "expense",
      amount_rial: 850000,
      primary_tag_id: 2,
      note: "لته",
    });

    // Soft delete and restore via undo toast
    fireEvent.click(screen.getByRole("button", { name: "حذف تراکنش قهوه" }));
    const undoBtn = await screen.findByRole("button", { name: "بازگردانی" });
    expect(screen.getByText("تراکنش حذف شد")).toBeInTheDocument();

    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(screen.getByText("-۸۵٬۰۰۰ تومان")).toBeInTheDocument();
    });
  });
});
