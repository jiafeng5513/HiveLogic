"""
ICT Killzones & Pivots (simplified Demo+ sample).

Reference: docs/pine_scripts/indicators/ICT_KillzonesAndPivots_TFO.pine
Copyright (c) tradeforopp — Mozilla Public License 2.0
https://mozilla.org/MPL/2.0/

Not a full port: covers session boxes, high/low lines + labels, opening-price
lines, timestamp verticals, and a top-right data table with hit rates in cell
text. Lookback is bar-count based (15m/1h friendly); fewer history bars → fewer
table samples. Day/week ids use ``context["timezone"]``; killzone clocks use
the indicator Timezone input.

ParamsPanel text fields are single-line — open/timestamp lists use discrete
string inputs instead of a multiline text area.
"""

from __future__ import annotations

from hivelogic.ta.session import in_session, period_id

META = {
    "id": "ict_killzones",
    "name": "ICT Killzones",
    "shortName": "KZP",
    "placement": "overlay",
    "lookback": 400,
    "inputs": {
        "showBoxes": {"default": True, "kind": "bool", "label": "Show Boxes"},
        "sessionLimit": {"default": 3, "kind": "int", "min": 1, "max": 10, "label": "Session Limit"},
        "timezone": {
            "default": "America/New_York",
            "kind": "choice",
            "label": "Timezone",
            "options": [
                {"value": "America/New_York", "label": "America/New_York"},
                {"value": "GMT+8", "label": "GMT+8"},
                {"value": "UTC", "label": "UTC"},
            ],
        },
        "showPivots": {"default": True, "kind": "bool", "label": "Show Pivots"},
        "showLabels": {"default": True, "kind": "bool", "label": "Pivot Labels"},
        "showTable": {"default": True, "kind": "bool", "label": "Show Data Table"},
        "showOpens": {"default": True, "kind": "bool", "label": "Show Opening Prices"},
        "showTimestamps": {"default": True, "kind": "bool", "label": "Show Timestamps"},
        "kz1Enabled": {"default": True, "kind": "bool", "label": "KZ1 Enabled"},
        "kz1Name": {"default": "ASIA", "kind": "text", "label": "KZ1 Name"},
        "kz1Session": {"default": "2000-0000", "kind": "text", "label": "KZ1 Session"},
        "kz1Color": {"default": "#2196f340", "kind": "color", "label": "KZ1 Color"},
        "kz2Enabled": {"default": True, "kind": "bool", "label": "KZ2 Enabled"},
        "kz2Name": {"default": "LNDN", "kind": "text", "label": "KZ2 Name"},
        "kz2Session": {"default": "0200-0500", "kind": "text", "label": "KZ2 Session"},
        "kz2Color": {"default": "#ef535040", "kind": "color", "label": "KZ2 Color"},
        "kz3Enabled": {"default": True, "kind": "bool", "label": "KZ3 Enabled"},
        "kz3Name": {"default": "NYAM", "kind": "text", "label": "KZ3 Name"},
        "kz3Session": {"default": "0930-1100", "kind": "text", "label": "KZ3 Session"},
        "kz3Color": {"default": "#00897b40", "kind": "color", "label": "KZ3 Color"},
        "kz4Enabled": {"default": True, "kind": "bool", "label": "KZ4 Enabled"},
        "kz4Name": {"default": "NYPM", "kind": "text", "label": "KZ4 Name"},
        "kz4Session": {"default": "1330-1600", "kind": "text", "label": "KZ4 Session"},
        "kz4Color": {"default": "#ab47bc40", "kind": "color", "label": "KZ4 Color"},
        "open1": {"default": "0930", "kind": "text", "label": "Open Time 1 (HHMM)"},
        "open1Label": {"default": "NY Open", "kind": "text", "label": "Open Label 1"},
        "open2": {"default": "1600", "kind": "text", "label": "Open Time 2 (HHMM)"},
        "open2Label": {"default": "Close", "kind": "text", "label": "Open Label 2"},
        "ts1": {"default": "0930", "kind": "text", "label": "Timestamp 1 (HHMM)"},
        "ts2": {"default": "1600", "kind": "text", "label": "Timestamp 2 (HHMM)"},
    },
    "plots": [
        {"key": "anchor", "title": "", "color": 0, "kind": "line", "width": 0, "opacity": 0},
    ],
    "style": {"colors": ["#787b86"], "lineWidths": [0], "opacity": 1},
}


def _int(inputs: dict, key: str, fallback: int) -> int:
    try:
        value = int(inputs.get(key, fallback))
    except (TypeError, ValueError):
        value = fallback
    return max(1, value)


def _str(inputs: dict, key: str, fallback: str) -> str:
    value = inputs.get(key, fallback)
    return str(value) if value is not None else fallback


def _color(inputs: dict, key: str, fallback: str) -> str:
    value = inputs.get(key, fallback)
    return value if isinstance(value, str) and value else fallback


def _border(fill: str) -> str:
    return fill[:7] if fill.startswith("#") and len(fill) >= 7 else fill


def _hhmm_ok(token: str) -> bool:
    digits = "".join(ch for ch in token if ch.isdigit())
    if len(digits) == 3:
        digits = "0" + digits
    return len(digits) == 4


def calculate(bars, inputs, context=None):
    n = len(bars)
    empty_series = {"anchor": [None] * n}
    if n == 0:
        return {"series": empty_series, "drawings": []}

    ctx = context or {}
    chart_tz = str(ctx.get("timezone") or "UTC")
    session_tz = _str(inputs, "timezone", "America/New_York")
    show_boxes = bool(inputs.get("showBoxes", True))
    show_pivots = bool(inputs.get("showPivots", True))
    show_labels = bool(inputs.get("showLabels", True))
    show_table = bool(inputs.get("showTable", True))
    show_opens = bool(inputs.get("showOpens", True))
    show_ts = bool(inputs.get("showTimestamps", True))
    limit = _int(inputs, "sessionLimit", 3)

    times = [int(b["time"]) for b in bars]
    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    opens = [float(b["open"]) for b in bars]
    closes = [float(b["close"]) for b in bars]
    day_ids = period_id(times, "D", chart_tz)

    zones = []
    for idx in (1, 2, 3, 4):
        if not bool(inputs.get(f"kz{idx}Enabled", True)):
            continue
        zones.append(
            {
                "name": _str(inputs, f"kz{idx}Name", f"KZ{idx}"),
                "session": _str(inputs, f"kz{idx}Session", "0930-1100"),
                "color": _color(inputs, f"kz{idx}Color", "#2196f340"),
            }
        )

    drawings: list[dict] = []
    table_rows: list[dict] = []

    for zone in zones:
        try:
            flags = in_session(times, zone["session"], session_tz)
        except ValueError:
            continue

        # Group contiguous True runs → sessions (newest first later).
        sessions: list[dict] = []
        i = 0
        while i < n:
            if not flags[i]:
                i += 1
                continue
            start = i
            hi = highs[i]
            lo = lows[i]
            hi_t = times[i]
            lo_t = times[i]
            open_px = opens[i]
            while i + 1 < n and flags[i + 1]:
                i += 1
                if highs[i] >= hi:
                    hi = highs[i]
                    hi_t = times[i]
                if lows[i] <= lo:
                    lo = lows[i]
                    lo_t = times[i]
            end = i
            sessions.append(
                {
                    "start": start,
                    "end": end,
                    "hi": hi,
                    "lo": lo,
                    "hi_t": hi_t,
                    "lo_t": lo_t,
                    "open": open_px,
                    "start_t": times[start],
                    "end_t": times[end],
                }
            )
            i += 1

        kept = sessions[-limit:]
        hits_hi = 0
        hits_lo = 0
        total = 0
        for s in kept:
            total += 1
            # Hit if price trades through after session end.
            after = range(s["end"] + 1, n)
            if any(highs[j] >= s["hi"] for j in after):
                hits_hi += 1
            if any(lows[j] <= s["lo"] for j in after):
                hits_lo += 1

            if show_boxes:
                drawings.append(
                    {
                        "kind": "box",
                        "from": {"time": s["start_t"], "value": s["hi"]},
                        "to": {"time": s["end_t"], "value": s["lo"]},
                        "color": _border(zone["color"]),
                        "fill": zone["color"],
                        "width": 1,
                        "extend": "none",
                    }
                )
            if show_pivots:
                drawings.append(
                    {
                        "kind": "line",
                        "from": {"time": s["hi_t"], "value": s["hi"]},
                        "to": {"time": times[n - 1], "value": s["hi"]},
                        "color": _border(zone["color"]),
                        "width": 1,
                        "lineStyle": "solid",
                        "extend": "right",
                    }
                )
                drawings.append(
                    {
                        "kind": "line",
                        "from": {"time": s["lo_t"], "value": s["lo"]},
                        "to": {"time": times[n - 1], "value": s["lo"]},
                        "color": _border(zone["color"]),
                        "width": 1,
                        "lineStyle": "solid",
                        "extend": "right",
                    }
                )
            if show_labels:
                drawings.append(
                    {
                        "kind": "label",
                        "at": {"time": s["hi_t"], "value": s["hi"]},
                        "text": f"{zone['name']} High",
                        "position": "above",
                        "style": "text",
                        "textColor": _border(zone["color"]),
                        "size": 10,
                    }
                )
                drawings.append(
                    {
                        "kind": "label",
                        "at": {"time": s["lo_t"], "value": s["lo"]},
                        "text": f"{zone['name']} Low",
                        "position": "below",
                        "style": "text",
                        "textColor": _border(zone["color"]),
                        "size": 10,
                    }
                )

        if kept:
            last = kept[-1]
            hi_rate = f"{hits_hi}/{total}" if total else "—"
            lo_rate = f"{hits_lo}/{total}" if total else "—"
            table_rows.append(
                {
                    "name": zone["name"],
                    "range": f"{last['hi']:.2f}-{last['lo']:.2f}",
                    "hi_rate": hi_rate,
                    "lo_rate": lo_rate,
                }
            )

    # Opening prices / timestamps: first bar of each local HHMM on distinct days.
    def first_hits(hhmm: str) -> list[int]:
        if not _hhmm_ok(hhmm):
            return []
        sess = f"{hhmm}-{hhmm}"  # degenerate; use exact minute via in_session span 1 min
        # Build one-minute window HHMM-(HHMM+1)
        digits = "".join(ch for ch in hhmm if ch.isdigit())
        if len(digits) == 3:
            digits = "0" + digits
        minute = int(digits[:2]) * 60 + int(digits[2:])
        end_m = (minute + 1) % (24 * 60)
        end_hh = f"{end_m // 60:02d}{end_m % 60:02d}"
        try:
            flags = in_session(times, f"{digits}-{end_hh}", session_tz)
        except ValueError:
            return []
        hits: list[int] = []
        prev_day = None
        for i, on in enumerate(flags):
            if not on:
                continue
            day = day_ids[i]
            if day == prev_day:
                continue
            prev_day = day
            hits.append(i)
        return hits[-limit:]

    if show_opens:
        for key, label_key, color in (
            ("open1", "open1Label", "#2196f3"),
            ("open2", "open2Label", "#ff9800"),
        ):
            hhmm = _str(inputs, key, "")
            label = _str(inputs, label_key, hhmm)
            for i in first_hits(hhmm):
                drawings.append(
                    {
                        "kind": "line",
                        "from": {"time": times[i], "value": opens[i]},
                        "to": {"time": times[n - 1], "value": opens[i]},
                        "color": color,
                        "width": 1,
                        "lineStyle": "dashed",
                        "extend": "right",
                    }
                )
                drawings.append(
                    {
                        "kind": "label",
                        "at": {"time": times[i], "value": opens[i]},
                        "text": label,
                        "position": "left",
                        "style": "text",
                        "textColor": color,
                        "size": 10,
                    }
                )

    if show_ts:
        span = abs(closes[n - 1]) * 0.002 or 1.0
        for key, color in (("ts1", "#4caf50"), ("ts2", "#ef5350")):
            hhmm = _str(inputs, key, "")
            for i in first_hits(hhmm):
                drawings.append(
                    {
                        "kind": "line",
                        "from": {"time": times[i], "value": closes[i] - span},
                        "to": {"time": times[i], "value": closes[i] + span},
                        "color": color,
                        "width": 1,
                        "lineStyle": "dotted",
                        "extend": "both",
                    }
                )

    if show_table and table_rows:
        cells = [
            {"column": 0, "row": 0, "text": "KZ", "textColor": "#ffffff", "color": "#424242"},
            {"column": 1, "row": 0, "text": "Range", "textColor": "#ffffff", "color": "#424242"},
            {"column": 2, "row": 0, "text": "Hi hit", "textColor": "#ffffff", "color": "#424242"},
            {"column": 3, "row": 0, "text": "Lo hit", "textColor": "#ffffff", "color": "#424242"},
        ]
        for r, row in enumerate(table_rows, start=1):
            cells.extend(
                [
                    {"column": 0, "row": r, "text": row["name"], "textColor": "#e0e0e0"},
                    {"column": 1, "row": r, "text": row["range"], "textColor": "#e0e0e0"},
                    {"column": 2, "row": r, "text": row["hi_rate"], "textColor": "#e0e0e0"},
                    {"column": 3, "row": r, "text": row["lo_rate"], "textColor": "#e0e0e0"},
                ]
            )
        drawings.append(
            {
                "kind": "table",
                "position": "top-right",
                "columns": 4,
                "rows": len(table_rows) + 1,
                "cells": cells,
                "background": "#1e1e1ecc",
                "frameColor": "#616161",
                "borderColor": "#424242",
            }
        )

    # Invisible anchor so series shape validation / empty-output checks stay quiet.
    anchor = [closes[i] if i == n - 1 else None for i in range(n)]
    return {"series": {"anchor": anchor}, "drawings": drawings}
