const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function normalizeDigits(input: string): string {
  let result = "";
  for (const ch of input) {
    const persianIdx = PERSIAN_DIGITS.indexOf(ch);
    if (persianIdx !== -1) {
      result += String(persianIdx);
      continue;
    }
    const arabicIdx = ARABIC_DIGITS.indexOf(ch);
    if (arabicIdx !== -1) {
      result += String(arabicIdx);
      continue;
    }
    result += ch;
  }
  return result;
}

export function toPersianDigits(input: string | number): string {
  const str = String(input);
  let result = "";
  for (const ch of str) {
    if (ch >= "0" && ch <= "9") {
      result += PERSIAN_DIGITS[Number(ch)];
      continue;
    }
    const arabicIdx = ARABIC_DIGITS.indexOf(ch);
    if (arabicIdx !== -1) {
      result += PERSIAN_DIGITS[arabicIdx];
      continue;
    }
    result += ch;
  }
  return result;
}

export function normalizeText(input: string): string {
  return normalizeDigits(input)
    .replace(/\u064A/g, "\u06CC")
    .replace(/\u0643/g, "\u06A9")
    .replace(/[ \t\r\n\f\v\u00A0]+/g, " ")
    .trim();
}
