from datetime import UTC, datetime

from app.services.dates import to_tehran_local_date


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
