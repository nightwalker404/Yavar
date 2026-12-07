import re
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from app.db import ensure_utc

TEHRAN_TZ = ZoneInfo("Asia/Tehran")

_JALALI_BREAKS = (
    -61,
    9,
    38,
    199,
    426,
    686,
    756,
    818,
    1111,
    1181,
    1210,
    1635,
    2060,
    2097,
    2192,
    2262,
    2324,
    2394,
    2456,
    3178,
)
_PERIOD_RE = re.compile(r"^(\d{4})-(\d{2})$")


def _div(a: int, b: int) -> int:
    return int(a // b) if a * b >= 0 else -int((-a) // b)


def _mod(a: int, b: int) -> int:
    return a - _div(a, b) * b


def _jal_cal(jy: int) -> tuple[int, int, int]:
    """Compute leap offset, Gregorian year, and March day of Farvardin 1 for Jalali year."""
    bl = len(_JALALI_BREAKS)
    gy = jy + 621
    leap_j = -14
    jp = _JALALI_BREAKS[0]
    jump = 0
    for i in range(1, bl):
        jm = _JALALI_BREAKS[i]
        jump = jm - jp
        if jy < jm:
            break
        leap_j = leap_j + _div(jump, 33) * 8 + _div(_mod(jump, 33), 4)
        jp = jm

    n = jy - jp
    leap_j = leap_j + _div(n, 33) * 8 + _div(_mod(n, 33) + 3, 4)
    if _mod(jump, 33) == 4 and jump - n == 4:
        leap_j += 1

    leap_g = _div(gy, 4) - _div((_div(gy, 100) + 1) * 3, 4) - 150
    march = 20 + leap_j - leap_g

    if jump - n < 6:
        n = n - jump + _div(jump + 4, 33) * 33
    leap = _mod(_mod(n + 1, 33) - 1, 4)
    if leap == -1:
        leap = 4
    return leap, gy, march


def _g2d(gy: int, gm: int, gd: int) -> int:
    d = (
        _div((gy + _div(gm - 8, 6) + 100100) * 1461, 4)
        + _div(153 * _mod(gm + 9, 12) + 2, 5)
        + gd
        - 34840408
    )
    return d - _div(_div(gy + 100100 + _div(gm - 8, 6), 100) * 3, 4) + 752


def _d2g(jdn: int) -> tuple[int, int, int]:
    j = 4 * jdn + 139361631
    j = j + _div(_div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908
    i = _div(_mod(j, 1461), 4) * 5 + 308
    gd = _div(_mod(i, 153), 5) + 1
    gm = _mod(_div(i, 153), 12) + 1
    gy = _div(j, 1461) - 100100 + _div(8 - gm, 6)
    return gy, gm, gd


def _j2d(jy: int, jm: int, jd: int) -> int:
    _leap, gy, march = _jal_cal(jy)
    return _g2d(gy, 3, march) + (jm - 1) * 31 - _div(jm, 7) * (jm - 7) + jd - 1


def _d2j(jdn: int) -> tuple[int, int, int]:
    gy, _, _ = _d2g(jdn)
    jy = gy - 621
    leap, _, march = _jal_cal(jy)
    jdn1f = _g2d(gy, 3, march)
    k = jdn - jdn1f
    if k >= 0:
        if k <= 185:
            jm = 1 + _div(k, 31)
            jd = _mod(k, 31) + 1
            return jy, jm, jd
        k -= 186
    else:
        jy -= 1
        k += 179
        if leap == 1:
            k += 1
    jm = 7 + _div(k, 30)
    jd = _mod(k, 30) + 1
    return jy, jm, jd


def is_leap_jalali_year(jy: int) -> bool:
    """Return True when Jalali year jy is a leap year."""
    leap, _, _ = _jal_cal(jy)
    return leap == 0


def jalali_month_length(jy: int, jm: int) -> int:
    """Return number of days in Jalali month (1..12)."""
    if jm <= 6:
        return 31
    if jm <= 11:
        return 30
    return 30 if is_leap_jalali_year(jy) else 29


def jalali_to_gregorian(jy: int, jm: int, jd: int) -> tuple[int, int, int]:
    """Convert a Jalali date (jy, jm, jd) to Gregorian (gy, gm, gd)."""
    return _d2g(_j2d(jy, jm, jd))


def gregorian_to_jalali(gy: int, gm: int, gd: int) -> tuple[int, int, int]:
    """Convert a Gregorian date (gy, gm, gd) to Jalali (jy, jm, jd)."""
    return _d2j(_g2d(gy, gm, gd))


def to_tehran_local_date(occurred_at: datetime) -> str:
    """Compute Tehran local date (YYYY-MM-DD) from a UTC datetime."""
    utc_dt = ensure_utc(occurred_at)
    return utc_dt.astimezone(TEHRAN_TZ).date().isoformat()


def tehran_jalali_date(occurred_at: datetime) -> tuple[int, int, int]:
    """Return (jy, jm, jd) in Asia/Tehran for the given datetime."""
    local_d = ensure_utc(occurred_at).astimezone(TEHRAN_TZ).date()
    return gregorian_to_jalali(local_d.year, local_d.month, local_d.day)


def format_jalali_period(jy: int, jm: int) -> str:
    """Format a Jalali month key as zero-padded YYYY-MM."""
    return f"{jy:04d}-{jm:02d}"


def parse_jalali_period(period: str) -> tuple[int, int] | None:
    """Parse YYYY-MM into validated (jy, jm) or return None."""
    match = _PERIOD_RE.match(period.strip())
    if not match:
        return None
    jy = int(match.group(1))
    jm = int(match.group(2))
    if jy < 1 or jy > 3177 or jm < 1 or jm > 12:
        return None
    return jy, jm


def shift_jalali_month(jy: int, jm: int, delta_months: int) -> tuple[int, int]:
    """Shift a Jalali year/month by delta_months (positive or negative)."""
    total = jy * 12 + (jm - 1) + delta_months
    next_jy = total // 12
    next_jm = (total % 12) + 1
    return next_jy, next_jm


def jalali_period_from_utc(dt: datetime) -> str:
    """Return the Asia/Tehran Jalali YYYY-MM period for a datetime."""
    jy, jm, _ = tehran_jalali_date(dt)
    return format_jalali_period(jy, jm)


def jalali_month_range_utc(jy: int, jm: int) -> tuple[datetime, datetime, int]:
    """Return (from_utc, to_utc, days_in_month) in UTC for an Asia/Tehran Jalali month."""
    days = jalali_month_length(jy, jm)
    start_gy, start_gm, start_gd = jalali_to_gregorian(jy, jm, 1)
    next_jy, next_jm = shift_jalali_month(jy, jm, 1)
    end_gy, end_gm, end_gd = jalali_to_gregorian(next_jy, next_jm, 1)

    start_tehran = datetime(start_gy, start_gm, start_gd, 0, 0, 0, tzinfo=TEHRAN_TZ)
    end_tehran = datetime(end_gy, end_gm, end_gd, 0, 0, 0, tzinfo=TEHRAN_TZ)
    # Handle any hypothetical spring-forward instant cleanly just in case
    if end_tehran < start_tehran + timedelta(days=28):
        raise ValueError("Invalid Jalali month boundaries")
    return start_tehran.astimezone(UTC), end_tehran.astimezone(UTC), days


JALALI_MONTH_NAMES_FA: tuple[str, ...] = (
    "فروردین",
    "اردیبهشت",
    "خرداد",
    "تیر",
    "مرداد",
    "شهریور",
    "مهر",
    "آبان",
    "آذر",
    "دی",
    "بهمن",
    "اسفند",
)
PERSIAN_WEEKDAYS: tuple[str, ...] = (
    "دوشنبه",
    "سه‌شنبه",
    "چهارشنبه",
    "پنج‌شنبه",
    "جمعه",
    "شنبه",
    "یکشنبه",
)
_ENGLISH_WEEKDAYS: tuple[str, ...] = (
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
)


def format_jalali_month_label_fa(jy: int, jm: int) -> str:
    """Return human-readable Persian Jalali month label like 'آذر 1405'."""
    return f"{JALALI_MONTH_NAMES_FA[jm - 1]} {jy}"


def format_jalali_date_fa(occurred_at: datetime) -> str:
    """Return human-readable Tehran Jalali date label like '16 آذر 1405'."""
    jy, jm, jd = tehran_jalali_date(occurred_at)
    return f"{jd} {JALALI_MONTH_NAMES_FA[jm - 1]} {jy}"


def tehran_weekday_labels(dt: datetime) -> tuple[str, str]:
    """Return (Persian weekday, English weekday) in Asia/Tehran."""
    idx = ensure_utc(dt).astimezone(TEHRAN_TZ).date().weekday()
    return PERSIAN_WEEKDAYS[idx], _ENGLISH_WEEKDAYS[idx]


def time_of_day_fa(dt: datetime) -> str:
    """Return natural Persian time-of-day label in Asia/Tehran."""
    hour = ensure_utc(dt).astimezone(TEHRAN_TZ).hour
    if hour < 5:
        return "بامداد"
    if hour < 12:
        return "صبح"
    if hour < 15:
        return "ظهر"
    if hour < 19:
        return "عصر"
    return "شب"
