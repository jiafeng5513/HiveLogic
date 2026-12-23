"""Performance of the single-position spot replay, measured at candle closes."""

from decimal import Decimal, localcontext

from .backtest import ZERO, Fill, Replay, intent_id
from .bars import Bars


def _ratio(value: Decimal, base: Decimal | int) -> str | None:
    return str(value / base) if base else None


def performance(replay: Replay, bars: Bars) -> dict:
    """Build JSON-ready metrics using the same precision and costs as run()."""
    with localcontext() as context:
        context.prec = 34
        return _summarize(replay, bars)


def _summarize(replay: Replay, bars: Bars) -> dict:
    steps = replay.steps
    start = peak = replay.initial_cash
    offset = len(bars) - len(steps)
    curve = []
    trades = []
    entry: Fill | None = None
    cost = ZERO
    entered = held = 0
    wins = losses = 0
    gain = loss = fees = slip_cost = ZERO
    max_dd = dd_amount = ZERO
    peak_time = steps[0].time if steps else None
    dd_start = dd_end = None

    for i, step in enumerate(steps):
        bar = bars[offset + i]
        if bar.time != step.time:
            raise ValueError("行情与回放时间不匹配")
        fill = step.fill
        if fill:
            fees += fill.fee
            slip_cost += abs(fill.price - Decimal(str(bar.open))) * fill.quantity
            if fill.intent.side == "buy":
                entry, entered, cost = fill, i, step.position.cost
            else:
                pnl = fill.realized_pnl
                assert entry is not None and pnl is not None
                trades.append(
                    {
                        "entryIntentId": intent_id(entry.signal_time, entry.intent),
                        "exitIntentId": intent_id(fill.signal_time, fill.intent),
                        "entrySignalTime": entry.signal_time,
                        "exitSignalTime": fill.signal_time,
                        "entryReason": entry.intent.reason,
                        "exitReason": fill.intent.reason,
                        "entryTime": entry.time,
                        "exitTime": fill.time,
                        "entry": str(entry.price),
                        "exit": str(fill.price),
                        "bars": i - entered,
                        "fees": str(entry.fee + fill.fee),
                        "pnl": str(pnl),
                        "returnRate": _ratio(pnl, cost),
                    }
                )
                held += i - entered
                if pnl > 0:
                    wins += 1
                    gain += pnl
                elif pnl < 0:
                    losses += 1
                    loss -= pnl
                entry = None

        equity = step.account.equity
        if equity >= peak:
            peak, peak_time = equity, step.available_time
        dd = (peak - equity) / peak
        if dd > max_dd:
            max_dd, dd_amount = dd, peak - equity
            dd_start, dd_end = peak_time, step.available_time
        curve.append(
            {"time": step.available_time, "equity": str(equity), "drawdown": str(dd)}
        )

    benchmark = None
    if steps:
        # Invest once at the first post-warmup open. Mark both portfolios at close.
        quantity = (
            start
            / (1 + replay.fee_rate)
            / (Decimal(str(bars[offset].open)) * (1 + replay.slippage))
        )
        benchmark = _ratio(quantity * Decimal(str(bars[-1].close)) - start, start)
    total = replay.final_equity - start
    return {
        "initial": str(start),
        "feeRate": str(replay.fee_rate),
        "slippage": str(replay.slippage),
        "fees": str(fees),
        "slipCost": str(slip_cost),
        "net": str(total),
        "returnRate": _ratio(total, start),
        "benchmark": benchmark,
        "realized": str(gain - loss),
        "unrealized": str(steps[-1].account.unrealized_pnl if steps else ZERO),
        "openTime": entry.time if entry else None,
        "maxDrawdown": str(max_dd),
        "drawdownAmount": str(dd_amount),
        "peakTime": dd_start,
        "troughTime": dd_end,
        "wins": wins,
        "losses": losses,
        "flat": len(trades) - wins - losses,
        "winRate": _ratio(Decimal(wins), len(trades)),
        "avgWin": _ratio(gain, wins),
        "avgLoss": _ratio(-loss, losses),
        "payoff": _ratio(gain * losses, loss * wins),
        "profitFactor": _ratio(gain, loss),
        "avgBars": _ratio(Decimal(held), len(trades)),
        "trades": trades,
        "curve": curve,
    }
