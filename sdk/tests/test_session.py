"""Session / calendar helpers."""

from __future__ import annotations

from datetime import datetime, timezone

from hivelogic.ta.session import in_session, period_id


def _ms(year: int, month: int, day: int, hour: int, minute: int = 0) -> int:
    return int(
        datetime(year, month, day, hour, minute, tzinfo=timezone.utc).timestamp() * 1000
    )


def test_in_session_cross_midnight():
    # 2000-0000 in America/New_York: 20:00 inclusive, 00:00 exclusive.
    # 2024-01-15 is EST (UTC-5): 01:00 UTC = 20:00 previous evening NY.
    t_in = _ms(2024, 1, 16, 1, 0)  # 20:00 EST Jan 15
    t_out = _ms(2024, 1, 16, 5, 0)  # 00:00 EST Jan 16 — exclusive end
    t_mid = _ms(2024, 1, 16, 3, 30)  # 22:30 EST
    flags = in_session([t_in, t_mid, t_out], "2000-0000", "America/New_York")
    assert flags == [True, True, False]


def test_in_session_gmt8_no_dst():
    # Fixed GMT+8: 09:30–11:00 → 01:30–03:00 UTC.
    t_in = _ms(2024, 7, 1, 2, 0)
    t_out = _ms(2024, 7, 1, 3, 0)  # 11:00 local, exclusive
    flags = in_session([t_in, t_out], "0930-1100", "GMT+8")
    assert flags == [True, False]


def test_in_session_america_new_york_dst():
    # 2024-07-15 is EDT (UTC-4): 13:30 UTC = 09:30 NY.
    t_open = _ms(2024, 7, 15, 13, 30)
    t_before = _ms(2024, 7, 15, 13, 29)
    flags = in_session([t_before, t_open], "0930-1100", "America/New_York")
    assert flags == [False, True]
    # January EST (UTC-5): same clock wall needs 14:30 UTC.
    t_winter = _ms(2024, 1, 15, 14, 30)
    assert in_session([t_winter], "0930-1100", "America/New_York") == [True]


def test_period_id_day_week_month():
    # Monday 2024-01-15 12:00 UTC → Monday in UTC.
    mon = _ms(2024, 1, 15, 12, 0)
    tue = _ms(2024, 1, 16, 12, 0)
    feb = _ms(2024, 2, 1, 12, 0)
    assert period_id([mon, tue], "D", "UTC") == ["2024-01-15", "2024-01-16"]
    weeks = period_id([mon, tue], "W", "UTC")
    assert weeks[0] == weeks[1]
    assert period_id([mon, feb], "M", "UTC") == ["2024-01", "2024-02"]
