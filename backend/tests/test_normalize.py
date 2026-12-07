from app.services.normalize import normalize_digits, normalize_text


def test_normalize_digits_persian_and_arabic() -> None:
    assert normalize_digits("۰۱۲۳۴۵۶۷۸۹") == "0123456789"
    assert normalize_digits("٠١٢٣٤٥٦٧٨٩") == "0123456789"
    assert normalize_digits("مبلغ ۱۲٬٣٤٥ تومان") == "مبلغ 12٬345 تومان"


def test_normalize_text_arabic_chars_whitespace_and_zwnj() -> None:
    # Converts ي -> ی and ك -> ک
    assert normalize_text("كيك و چاي") == "کیک و چای"
    # Preserves ZWNJ (\u200c) while collapsing spaces and trimming
    assert normalize_text("  می\u200cخواهم   نان\tبخرم \u00a0 ") == "می\u200cخواهم نان بخرم"
    # Combined normalization
    assert normalize_text("  خريد  كتاب  ۱۲۳  ١٤٠٤ ") == "خرید کتاب 123 1404"
    # Empty / whitespace-only
    assert normalize_text("   \t\n  ") == ""
