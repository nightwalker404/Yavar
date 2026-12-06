import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";

describe("App", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the hello page and checks backend health", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ status: "ok" }),
    } as Response);

    render(<App />);

    expect(
      screen.getByRole("heading", { name: /سلام! یاور آماده است/ })
    ).toBeInTheDocument();
    expect(await screen.findByText(/متصل \(ok\)/)).toBeInTheDocument();
  });
});
