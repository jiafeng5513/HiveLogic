"""Session / calendar helpers for killzones and D/W/M boundaries."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def _parse_hhmm(token: str) -> int:
    digits = "".join(ch for ch in token.strip() if ch.isdigit())
    if len(digits) == 3:
        digits = "0" + digits
    if len(digits) != 4:
        raise ValueError(f"invalid HHMM time {token!r}")
    hour = int(digits[:2])
    minute = int(digits[2:])
    if hour > 23 or minute > 59:
        raise ValueError(f"invalid HHMM time {token!r}")
    return hour * 60 + minute


def parse_session(session: str) -> tuple[int, int]:
    """Return (start_minute, end_minute) where end is exclusive. Supports wrap past midnight."""
    text = session.strip()
    if "-" not in text:
        raise ValueError(f"session must look like '0930-1600', got {session!r}")
    left, right = text.split("-", 1)
    return _parse_hhmm(left), _parse_hhmm(right)


def resolve_tz(tz: str):
    """IANA zone (DST-aware) or fixed ``GMT±N`` / ``GMT±N:MM`` (no DST)."""
    name = (tz or "UTC").strip()
    if name.upper() in {"UTC", "GMT", "GMT+0", "GMT-0", "GMT+00", "GMT-00"}:
        return timezone.utc
    upper = name.upper()
    if upper.startswith("GMT"):
        rest = name[3:].strip()
        if not rest:
            return timezone.utc
        sign = 1
        if rest[0] in "+-":
            sign = 1 if rest[0] == "+" else -1
            rest = rest[1:]
        if ":" in rest:
            hh, mm = rest.split(":", 1)
            hours = int(hh or "0")
            minutes = int(mm or "0")
        else:
            hours = int(rest or "0")
            minutes = 0
        return timezone(sign * timedelta(hours=hours, minutes=minutes))
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError as exc:
        raise ValueError(f"unknown timezone {tz!r}") from exc


def _local_minutes(dt: datetime) -> int:
    return dt.hour * 60 + dt.minute


def in_session(
    times_ms: Sequence[int | float],
    session: str,
    tz: str,
) -> list[bool]:
    """
    True when the bar open time falls in ``session`` under ``tz``.

    End minute is exclusive. If start > end, the window wraps midnight
    (e.g. ``2000-0000`` → 20:00 inclusive through 24:00 exclusive).
    """
    start, end = parse_session(session)
    zone = resolve_tz(tz)
    out: list[bool] = []
    for raw in times_ms:
        ms = int(raw)
        dt = datetime.fromtimestamp(ms / 1000.0, tz=timezone.utc).astimezone(zone)
        minute = _local_minutes(dt)
        if start == end:
            out.append(False)
        elif start < end:
            out.append(start <= minute < end)
        else:
            out.append(minute >= start or minute < end)
    return out


def period_id(
    times_ms: Sequence[int | float],
    period: str,
    tz: str,
) -> list[str]:
    """
    Calendar period id for each bar in ``tz``.

    ``period`` is ``D`` / ``W`` / ``M``. Weeks start Monday in that zone.
    Adjacent ids differing is the analogue of Pine ``timeframe.change``.
    """
    key = period.strip().upper()
    if key not in {"D", "W", "M"}:
        raise ValueError(f"period must be D/W/M, got {period!r}")
    zone = resolve_tz(tz)
    out: list[str] = []
    for raw in times_ms:
        ms = int(raw)
        dt = datetime.fromtimestamp(ms / 1000.0, tz=timezone.utc).astimezone(zone)
        if key == "D":
            out.append(dt.date().isoformat())
        elif key == "W":
            iso = dt.isocalendar()
            out.append(f"{iso.year}-W{iso.week:02d}")
        else:
            out.append(f"{dt.year}-{dt.month:02d}")
    return out
