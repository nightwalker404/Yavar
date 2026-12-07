import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RatesListResponse } from "../lib/api";
import { RatesPage } from "./RatesPage";

describe("RatesPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves manual exchange rate and adds a custom currency", async () => {
    const ratesData: RatesListResponse = {
      starter_currencies: [
        "USD",
        "EUR",
        "GBP",
        "AED",
        "TRY",
        "CAD",
        "CNY",
        "JPY",
      ],
      sources: [{ name: "manual", supports_auto_fetch: false }],
      items: [],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.includes("/rates/") && method === "PUT") {
          const code = url.split("/rates/")[1];
          const body = JSON.parse(String(init?.body)) as {
            rial_per_unit_x10000: number;
            source: string;
          };
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 1,
              currency_code: code,
              rial_per_unit_x10000: body.rial_per_unit_x10000,
              source: body.source,
              updated_at: "2026-12-07T00:00:00Z",
              is_stale: false,
            }),
          } as Response;
        }
        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: "Not found" }),
        } as Response;
      });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onSelect = vi.fn();

    render(
      <QueryClientProvider client={client}>
        <RatesPage
          ratesData={ratesData}
          isLoading={false}
          activeCurrency="TOMAN"
          onSelectDisplayCurrency={onSelect}
        />
      </QueryClientProvider>
    );

    const usdInput = screen.getByLabelText("نرخ USD به ریال");
    fireEvent.change(usdInput, { target: { value: "700000" } });
    fireEvent.submit(usdInput.closest("form")!);

    await waitFor(() => {
      const putCall = fetchSpy.mock.calls.find(
        ([u, opts]) =>
          String(u).endsWith("/rates/USD") &&
          (opts?.method ?? "GET").toUpperCase() === "PUT"
      );
      expect(putCall).toBeDefined();
      expect(JSON.parse(String(putCall![1]?.body))).toEqual({
        rial_per_unit_x10000: 7_000_000_000,
        source: "manual",
      });
    });

    fireEvent.change(screen.getByLabelText("کد ارز دلخواه"), {
      target: { value: "kwd" },
    });
    fireEvent.change(screen.getByLabelText("نرخ ارز دلخواه"), {
      target: { value: "2200000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "افزودن نرخ" }));

    await waitFor(() => {
      const kwdCall = fetchSpy.mock.calls.find(([u]) =>
        String(u).endsWith("/rates/KWD")
      );
      expect(kwdCall).toBeDefined();
      expect(JSON.parse(String(kwdCall![1]?.body))).toEqual({
        rial_per_unit_x10000: 22_000_000_000,
        source: "manual",
      });
    });
  });
});
