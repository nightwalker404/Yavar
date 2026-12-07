import { describe, expect, it } from "vitest";
import {
  formatMoney,
  formatSignedMoney,
  parseMoneyToRial,
  rialToInputString,
  tryParseMoneyToRial,
} from "./index";

describe("money", () => {
  it("parses Toman inputs to integer Rial", () => {
    expect(parseMoneyToRial("25000")).toBe(250000);
    expect(parseMoneyToRial("۲۵٬۰۰۰")).toBe(250000);
    expect(parseMoneyToRial("10,000")).toBe(100000);
    expect(parseMoneyToRial("12.5")).toBe(125);
    expect(parseMoneyToRial("۱۲٫۵")).toBe(125);
    expect(parseMoneyToRial("12.50")).toBe(125);
    expect(parseMoneyToRial("12.0")).toBe(120);
    expect(parseMoneyToRial(".5")).toBe(5);
  });

  it("rejects Toman decimals that do not convert to whole Rial", () => {
    expect(() => parseMoneyToRial("12.34")).toThrow();
    expect(() => parseMoneyToRial("12.05")).toThrow();
    expect(() => parseMoneyToRial("0.01")).toThrow();
    expect(() => parseMoneyToRial("۱۲٫۳۴")).toThrow();
    expect(tryParseMoneyToRial("12.34").ok).toBe(false);
  });

  it("parses Rial inputs and rejects decimals, zero, negatives, and invalid strings", () => {
    expect(parseMoneyToRial("250000", "rial")).toBe(250000);
    expect(parseMoneyToRial("٢٥٠٬٠٠٠", "rial")).toBe(250000);
    expect(() => parseMoneyToRial("12.5", "rial")).toThrow();
    expect(() => parseMoneyToRial("0")).toThrow();
    expect(() => parseMoneyToRial("0.0")).toThrow();
    expect(() => parseMoneyToRial("-500")).toThrow();
    expect(() => parseMoneyToRial("   ")).toThrow();
    expect(() => parseMoneyToRial("abc")).toThrow();
  });

  it("formats Toman by default with Persian digits and ٬ separator", () => {
    expect(formatMoney(1250000)).toBe("۱۲۵٬۰۰۰");
    expect(formatMoney(1250000, "toman", { showUnit: true })).toBe(
      "۱۲۵٬۰۰۰ تومان"
    );
    expect(formatMoney(125, "toman", { showUnit: true })).toBe("۱۲٫۵ تومان");
    expect(formatMoney(0, "toman", { showUnit: true })).toBe("۰ تومان");
  });

  it("formats Rial and applies sign based on transaction type", () => {
    expect(formatMoney(1250000, "rial", { showUnit: true })).toBe(
      "۱٬۲۵۰٬۰۰۰ ریال"
    );
    expect(
      formatMoney(125000, "toman", { showUnit: true, type: "expense" })
    ).toBe("-۱۲٬۵۰۰ تومان");
    expect(
      formatMoney(125000, "toman", {
        showUnit: true,
        type: "income",
        showPlusForIncome: true,
      })
    ).toBe("+۱۲٬۵۰۰ تومان");
    expect(formatMoney(0, "toman", { showUnit: true, type: "expense" })).toBe(
      "۰ تومان"
    );
  });

  it("rejects floats or negative amounts in formatMoney", () => {
    expect(() => formatMoney(12.5)).toThrow(RangeError);
    expect(() => formatMoney(-10)).toThrow(RangeError);
  });

  it("formats signed net totals and editable input strings", () => {
    expect(formatSignedMoney(-125000, "toman", { showUnit: true })).toBe(
      "-۱۲٬۵۰۰ تومان"
    );
    expect(
      formatSignedMoney(125000, "toman", { showUnit: true, showPlus: true })
    ).toBe("+۱۲٬۵۰۰ تومان");
    expect(formatSignedMoney(0, "toman", { showUnit: true })).toBe("۰ تومان");
    expect(rialToInputString(125, "toman")).toBe("12.5");
    expect(rialToInputString(125000, "toman")).toBe("12500");
    expect(rialToInputString(125, "rial")).toBe("125");
  });
});
