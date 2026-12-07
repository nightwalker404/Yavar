import re

_DIGITS_MAP = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
_TEXT_MAP = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩يك", "01234567890123456789یک")
_WHITESPACE_RE = re.compile(r"[ \t\r\n\f\v\u00a0]+")


def normalize_digits(text: str) -> str:
    """Convert Persian and Arabic-Indic digits to ASCII digits."""
    return text.translate(_DIGITS_MAP)


def normalize_text(text: str) -> str:
    """Normalize digits, Arabic yeh/kaf, and whitespace while preserving ZWNJ."""
    translated = text.translate(_TEXT_MAP)
    return _WHITESPACE_RE.sub(" ", translated).strip()
