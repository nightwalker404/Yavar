from datetime import UTC, datetime

from app.services.dates import (
    format_jalali_period,
    gregorian_to_jalali,
    jalali_month_length,
    jalali_month_range_utc,
    jalali_period_from_utc,
    jalali_to_gregorian,
    shift_jalali_month,
    to_tehran_local_date,
)


def test_tehran_local_date_midnight_edges() -> None:
    # 20:29:59Z -> 23:59:59 same Gregorian day in Tehran (+03:30)
    before_midnight = datetime(2025, 3, 20, 20, 29, 59, tzinfo=UTC)
    assert to_tehran_local_date(before_midnight) == "2025-03-20"

    # 20:30:00Z -> 00:00:00 next day in Tehran (1 Farvardin 1404 = 2025-03-21)
    at_midnight = datetime(2025, 3, 20, 20, 30, 0, tzinfo=UTC)
    assert to_tehran_local_date(at_midnight) == "2025-03-21"


def test_tehran_local_date_farvardin_esfand_and_mehr() -> None:
    # 30 Esfand 1403 (leap year): 2025-03-20 00:00 Tehran = 2025-03-19 20:30 UTC
    esfand_30_leap = datetime(2025, 3, 19, 20, 30, 0, tzinfo=UTC)
    assert to_tehran_local_date(esfand_30_leap) == "2025-03-20"

    # 1 Farvardin 1403 (non-DST since 2023): 2024-03-20 00:00 Tehran = 2024-03-19 20:30 UTC
    farvardin_1_1403 = datetime(2024, 3, 19, 20, 30, 0, tzinfo=UTC)
    assert to_tehran_local_date(farvardin_1_1403) == "2024-03-20"

    # Mehr 1 1404: 2025-09-23 00:00 Tehran = 2025-09-22 20:30 UTC
    mehr_1_1404 = datetime(2025, 9, 22, 20, 30, 0, tzinfo=UTC)
    assert to_tehran_local_date(mehr_1_1404) == "2025-09-23"

    # Historical DST (1400 Mehr 1 = 2021-09-23, +03:30)
    mehr_1_1400 = datetime(2021, 9, 22, 20, 30, 0, tzinfo=UTC)
    assert to_tehran_local_date(mehr_1_1400) == "2021-09-23"


def test_jalali_calendar_conversions_and_month_ranges() -> None:
    assert jalali_month_length(1403, 12) == 30  # leap year
    assert jalali_month_length(1404, 12) == 29  # non-leap year

    assert jalali_to_gregorian(1404, 7, 1) == (2025, 9, 23)
    assert gregorian_to_jalali(2025, 9, 23) == (1404, 7, 1)

    from_utc, to_utc, days = jalali_month_range_utc(1404, 7)
    assert days == 30
    assert from_utc == datetime(2025, 9, 22, 20, 30, 0, tzinfo=UTC)
    assert to_utc == datetime(2025, 10, 22, 20, 30, 0, tzinfo=UTC)

    assert shift_jalali_month(1404, 1, -1) == (1403, 12)
    assert format_jalali_period(1404, 7) == "1404-07"
    assert jalali_period_from_utc(datetime(2025, 9, 22, 20, 30, 0, tzinfo=UTC)) == "1404-07"
