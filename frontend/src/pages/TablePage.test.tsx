import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tag, Transaction } from "../lib/api";
import { resolveDisplayCurrency } from "../lib/money";
import { TablePage } from "./TablePage";

const TOMAN_DISPLAY = resolveDisplayCurrency("TOMAN", []);

function renderTablePage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TablePage displayCurrency={TOMAN_DISPLAY} />
    </QueryClientProvider>
  );
}

describe("TablePage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("filters by month, type, tag, and note, supports inline edit/delete, and paginates", async () => {
    const tags: Tag[] = [
      {
        id: 1,
        name: "غذا",
        color: "#2563eb",
        is_archived: false,
        created_at: "2025-09-23T10:00:00Z",
      },
      {
        id: 2,
        name: "حقوق",
        color: "#16a34a",
        is_archived: false,
        created_at: "2025-09-23T10:00:00Z",
      },
    ];

    let rows: Transaction[] = [
      {
        id: 10,
        type: "expense",
        amount_rial: 250_000,
        primary_tag: tags[0],
        extra_tags: [],
        occurred_at: "2025-10-01T10:00:00Z",
        local_date: "2025-10-01",
        note: "ناهار",
        debt_id: null,
        debt: null,
        created_at: "2025-10-01T10:00:00Z",
        updated_at: "2025-10-01T10:00:00Z",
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

        if (url.includes("/transactions?") && method === "GET") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: rows,
              total: 55,
              summary: {
                total_income_rial: 1_000_000,
                total_expense_rial: rows[0]?.amount_rial ?? 0,
                net_rial: 1_000_000 - (rows[0]?.amount_rial ?? 0),
              },
            }),
          } as Response;
        }

        if (url.endsWith("/transactions/10") && method === "PATCH") {
          const body = JSON.parse(String(init?.body)) as {
            amount_rial?: number;
            note?: string | null;
          };
          rows = [
            {
              ...rows[0],
              amount_rial: body.amount_rial ?? rows[0].amount_rial,
              note: body.note ?? rows[0].note,
            },
          ];
          return {
            ok: true,
            status: 200,
            json: async () => rows[0],
          } as Response;
        }

        if (url.endsWith("/transactions/10") && method === "DELETE") {
          rows = [];
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: "ok",
              id: 10,
              deleted_at: "2025-10-02T10:00:00Z",
            }),
          } as Response;
        }

        if (url.endsWith("/transactions/10/restore") && method === "POST") {
          rows = [
            {
              id: 10,
              type: "expense",
              amount_rial: 300_000,
              primary_tag: tags[0],
              extra_tags: [],
              occurred_at: "2025-10-01T10:00:00Z",
              local_date: "2025-10-01",
              note: "شام",
              debt_id: null,
              debt: null,
              created_at: "2025-10-01T10:00:00Z",
              updated_at: "2025-10-02T10:00:00Z",
            },
          ];
          return {
            ok: true,
            status: 200,
            json: async () => rows[0],
          } as Response;
        }

        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: "Not found" }),
        } as Response;
      });

    renderTablePage();

    expect(await screen.findAllByText("-۲۵٬۰۰۰ تومان")).not.toHaveLength(0);

    // Filter by Mehr month, expense type, food tag, and note query
    const monthSelect = screen.getByLabelText(
      "بازه زمانی"
    ) as HTMLSelectElement;
    const mehrOption = Array.from(monthSelect.options).find((o) =>
      o.text.includes("مهر")
    );
    expect(mehrOption).toBeDefined();
    fireEvent.change(monthSelect, { target: { value: mehrOption!.value } });
    fireEvent.click(screen.getByRole("button", { name: "هزینه" }));
    fireEvent.change(screen.getByLabelText("برچسب"), {
      target: { value: "1" },
    });
    fireEvent.change(screen.getByLabelText("جستجو در یادداشت"), {
      target: { value: "ناهار" },
    });

    await waitFor(() => {
      const lastGetUrl = String(
        fetchSpy.mock.calls
          .filter(([u]) => String(u).includes("/transactions?"))
          .at(-1)?.[0]
      );
      expect(lastGetUrl).toContain("type=expense");
      expect(lastGetUrl).toContain("tag_id=1");
      expect(lastGetUrl).toContain("from_utc=");
      expect(lastGetUrl).toContain("to_utc=");
      expect(lastGetUrl).toContain("q=");
      expect(lastGetUrl).toContain("limit=50");
    });

    const csvLink = screen.getByRole("link", { name: "خروجی CSV" });
    expect(csvLink).toHaveAttribute(
      "href",
      expect.stringContaining("/api/transactions/export?")
    );
    expect(csvLink).toHaveAttribute(
      "href",
      expect.stringContaining("type=expense")
    );

    // Pagination next page sends offset=50
    fireEvent.click(await screen.findByRole("button", { name: "صفحه بعد" }));
    await waitFor(() => {
      const lastGetUrl = String(
        fetchSpy.mock.calls
          .filter(([u]) => String(u).includes("/transactions?"))
          .at(-1)?.[0]
      );
      expect(lastGetUrl).toContain("offset=50");
    });

    // Open row action menu -> inline edit -> save
    const menuButtons = await screen.findAllByLabelText("عملیات تراکنش 10");
    fireEvent.click(menuButtons[0]);
    fireEvent.click(screen.getByRole("menuitem", { name: "ویرایش" }));

    const amountEdit = screen.getAllByLabelText("مبلغ ویرایش")[0];
    fireEvent.change(amountEdit, { target: { value: "30000" } });
    fireEvent.change(screen.getAllByLabelText("یادداشت ویرایش")[0], {
      target: { value: "شام" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "ذخیره" })[0]);

    await waitFor(() => {
      expect(screen.getAllByText("-۳۰٬۰۰۰ تومان").length).toBeGreaterThan(0);
    });

    // Delete via row action menu and undo
    fireEvent.click(screen.getAllByLabelText("عملیات تراکنش 10")[0]);
    fireEvent.click(screen.getByRole("menuitem", { name: "حذف" }));

    const undoBtn = await screen.findByRole("button", { name: "بازگردانی" });
    fireEvent.click(undoBtn);

    await waitFor(() => {
      expect(screen.getAllByText("-۳۰٬۰۰۰ تومان").length).toBeGreaterThan(0);
    });
  });
});
