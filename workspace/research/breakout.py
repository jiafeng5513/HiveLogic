"""Keep future labels separate from both the indicator and strategy."""

from library.patterns import breakout_details

from hivelogic import Bars


def events(bars: Bars, period: int) -> list[dict]:
    details = breakout_details(bars, period)
    matches = []
    for i, flag in enumerate(details.signal):
        if flag:
            outcome = (
                bars[i + 5].close / bars[i].close - 1 if i + 5 < len(bars) else None
            )
            matches.append(
                {
                    "time": bars[i].time,
                    "close": bars[i].close,
                    "threshold": details.resistance[i],
                    "forward": outcome,
                }
            )
    return matches
