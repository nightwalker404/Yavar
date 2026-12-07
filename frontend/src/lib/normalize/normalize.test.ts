import { describe, expect, it } from "vitest";
import { normalizeDigits, normalizeText, toPersianDigits } from "./index";

describe("normalize", () => {
  it("converts Persian and Arabic-Indic digits to ASCII", () => {
    expect(normalizeDigits("۰۱۲۳۴۵۶۷۸۹")).toBe("0123456789");
    expect(normalizeDigits("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
    expect(normalizeDigits("مبلغ ۱۲٬٣٤٥ تومان")).toBe("مبلغ 12٬345 تومان");
  });

  it("converts ASCII and Arabic digits to Persian digits", () => {
    expect(toPersianDigits("0123456789")).toBe("۰۱۲۳۴۵۶۷۸۹");
    expect(toPersianDigits("٠١٢٣")).toBe("۰۱۲۳");
    expect(toPersianDigits(1404)).toBe("۱۴۰۴");
  });

  it("normalizes Arabic yeh and kaf, trims and collapses spaces, and keeps ZWNJ", () => {
    expect(normalizeText("كيك و چاي")).toBe("کیک و چای");
    expect(normalizeText("  می\u200cخواهم   نان\tبخرم \u00a0 ")).toBe(
      "می\u200cخواهم نان بخرم"
    );
    expect(normalizeText("  خريد  كتاب  ۱۲۳  ١٤٠٤ ")).toBe(
      "خرید کتاب 123 1404"
    );
    expect(normalizeText("   \t\n  ")).toBe("");
  });
});
