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

from hivelogic import Bool, Choice, ColorInput, IndicatorContext, Inputs, Int, Text, indicator
from hivelogic.ta.session import in_session, period_id


class Params(Inputs):
    showBoxes = Bool(True, label="Show Boxes")
    sessionLimit = Int(3, min=1, max=10, label="Session Limit")
    timezone = Choice("America/New_York", options=["America/New_York", "GMT+8", "UTC"], label="Timezone")
    showPivots = Bool(True, label="Show Pivots")
    showLabels = Bool(True, label="Pivot Labels")
    showTable = Bool(True, label="Show Data Table")
    showOpens = Bool(True, label="Show Opening Prices")
    showTimestamps = Bool(True, label="Show Timestamps")
    kz1Enabled = Bool(True, label="KZ1 Enabled")
    kz1Name = Text("ASIA", label="KZ1 Name")
    kz1Session = Text("2000-0000", label="KZ1 Session")
    kz1Color = ColorInput("#2196f340", label="KZ1 Color")
    kz2Enabled = Bool(True, label="KZ2 Enabled")
    kz2Name = Text("LNDN", label="KZ2 Name")
    kz2Session = Text("0200-0500", label="KZ2 Session")
    kz2Color = ColorInput("#ef535040", label="KZ2 Color")
    kz3Enabled = Bool(True, label="KZ3 Enabled")
    kz3Name = Text("NYAM", label="KZ3 Name")
    kz3Session = Text("0930-1100", label="KZ3 Session")
    kz3Color = ColorInput("#00897b40", label="KZ3 Color")
    kz4Enabled = Bool(True, label="KZ4 Enabled")
    kz4Name = Text("NYPM", label="KZ4 Name")
    kz4Session = Text("1330-1600", label="KZ4 Session")
    kz4Color = ColorInput("#ab47bc40", label="KZ4 Color")
    open1 = Text("0930", label="Open Time 1 (HHMM)")
    open1Label = Text("NY Open", label="Open Label 1")
    open2 = Text("1600", label="Open Time 2 (HHMM)")
    open2Label = Text("Close", label="Open Label 2")
    ts1 = Text("0930", label="Timestamp 1 (HHMM)")
    ts2 = Text("1600", label="Timestamp 2 (HHMM)")


def _border(fill: str) -> str:
    return fill[:7] if fill.startswith("#") and len(fill) >= 7 else fill


def _hhmm_ok(token: str) -> bool:
    digits = "".join(ch for ch in token if ch.isdigit())
    if len(digits) == 3:
        digits = "0" + digits
    return len(digits) == 4


@indicator("ICT Killzones", short_name="KZP",
           lookback=399)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars, p = ctx.bars, ctx.inputs
    n = len(bars)
    if not n:
        return
    chart_tz = ctx.market.timezone
    session_tz = p.timezone
    show_boxes = p.showBoxes
    show_pivots = p.showPivots
    show_labels = p.showLabels
    show_table = p.showTable
    show_opens = p.showOpens
    show_ts = p.showTimestamps
    limit = p.sessionLimit

    times = [b.time for b in bars]
    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    opens = [b.open for b in bars]
    closes = [b.close for b in bars]
    day_ids = period_id(times, "D", chart_tz)

    zones = [
        {"name": label, "session": session, "color": color}
        for enabled, label, session, color in (
            (p.kz1Enabled, p.kz1Name, p.kz1Session, p.kz1Color),
            (p.kz2Enabled, p.kz2Name, p.kz2Session, p.kz2Color),
            (p.kz3Enabled, p.kz3Name, p.kz3Session, p.kz3Color),
            (p.kz4Enabled, p.kz4Name, p.kz4Session, p.kz4Color),
        ) if enabled
    ]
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

            border = _border(zone["color"])
            if show_boxes:
                ctx.draw.box(s["start_t"], s["hi"], s["end_t"], s["lo"], color=border, fill=zone["color"])
            if show_pivots:
                ctx.draw.line(s["hi_t"], s["hi"], times[-1], s["hi"], color=border, extend="right")
                ctx.draw.line(s["lo_t"], s["lo"], times[-1], s["lo"], color=border, extend="right")
            if show_labels:
                ctx.draw.label(s["hi_t"], s["hi"], f"{zone['name']} High", color=border)
                ctx.draw.label(s["lo_t"], s["lo"], f"{zone['name']} Low", color=border, position="below")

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
        for hhmm, label, color in ((p.open1, p.open1Label, "#2196f3"), (p.open2, p.open2Label, "#ff9800")):
            for i in first_hits(hhmm):
                ctx.draw.line(times[i], opens[i], times[-1], opens[i], color=color, style="dashed", extend="right")
                ctx.draw.label(times[i], opens[i], label, color=color, position="left")

    if show_ts:
        span = abs(closes[-1]) * 0.002 or 1.0
        for hhmm, color in ((p.ts1, "#4caf50"), (p.ts2, "#ef5350")):
            for i in first_hits(hhmm):
                ctx.draw.line(times[i], closes[i] - span, times[i], closes[i] + span,
                              color=color, style="dotted", extend="both")

    if show_table and table_rows:
        ctx.draw.table(["KZ", "Range", "Hi hit", "Lo hit"],
                       [[r["name"], r["range"], r["hi_rate"], r["lo_rate"]] for r in table_rows])

    anchor = [None] * (n - 1) + [closes[-1]]
    ctx.plot.line(anchor, "", key="anchor", width=0, opacity=0, color="#787b86")
