"""Build second-volume offline figures from the corresponding exercise data with matplotlib."""
import json
from datetime import datetime, timezone
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
from matplotlib import pyplot as plt
from matplotlib.patches import Rectangle

course = Path(__file__).resolve().parents[2] / "courses" / "price-structure"
bars = json.loads((course / "data/evidence-stop.json").read_text(encoding="utf8"))
hours = [datetime.fromtimestamp(b["time"] / 1000, timezone.utc).hour for b in bars]
assert hours == list(range(7))
close = [b["close"] for b in bars]
prior = fast = slow = bars[0]["open"]
signal = 0
diffs, rsi, k, macd, signals = [], [], [], [], []
for i, value in enumerate(close):
    fast += (value - fast) * 2 / 3
    slow += (value - slow) * 2 / 5
    signal += (fast - slow - signal) * 2 / 3
    macd.append(fast - slow)
    signals.append(signal)
    diffs.append(value - prior)
    prior = value
    if i < 2:
        continue
    window = bars[i-2:i+1]
    low = min(b["low"] for b in window)
    high = max(b["high"] for b in window)
    rsi.append(100 * sum(max(d, 0) for d in diffs[-3:]) / sum(map(abs, diffs[-3:])))
    k.append(100 * (value - low) / (high - low))

# Compare displayed values with the author's hand calculation before drawing.
chapter = (course / "chapters/evidence.md").read_text(encoding="utf8")
for i in range(2, 7):
    row = f"| {i:02d} | {close[i]} | {round(rsi[i-2], 1):g} | {k[i-2]:.1f} | {macd[i]:.2f} | {signals[i]:.2f} |"
    assert row in chapter, row

bg, ink, guide = "#15191f", "#e4ecf5", "#ffc46a"
fig, axes = plt.subplots(4, 1, figsize=(7, 8), sharex=True, facecolor=bg)
fig.subplots_adjust(left=.105, right=.94, bottom=.075, top=.95, hspace=.68)
for ax, (name, data, ticks, color) in zip(axes, [
    ("Close", close, [98, 104, 110], "#f2f6ff"),
    ("RSI (3)", rsi, [0, 50, 100], "#59d7bf"),
    ("%K (3)", k, [0, 50, 100], "#89baff"),
    ("MACD (2, 4)", macd, [0, 1.5, 3], "#59d7bf"),
]):
    xs = hours[-len(data):]
    ax.set_facecolor(bg)
    ax.set_xlim(-.14, 6.14)
    padding = (ticks[-1] - ticks[0]) * .09
    ax.set_ylim(ticks[0] - padding, ticks[-1] + padding)
    ax.set_yticks(ticks)
    ax.set_xticks(hours, [f"{t:02d}" for t in hours])
    ax.tick_params(colors=ink, labelsize=14, length=0, pad=7)
    ax.spines[:].set_visible(False)
    ax.grid(axis="y", color="#394450")
    ax.set_title(name, color=color, loc="left", weight="bold", size=15)
    for t in [2, 5]:
        ax.axvline(t, color=guide, linestyle=":", alpha=.8, linewidth=1.6)
    ax.plot(xs, data, color=color, linewidth=2.6, marker="o", markersize=6)
    if ax is axes[-1]:
        ax.plot(hours, signals, color="#ffa776", linestyle="--", linewidth=2.1)
        ax.set_title("– – Signal (2)", color="#ffa776", loc="right", size=15)
axes[0].set_title("02 / 05   UTC", color=guide, loc="right", size=15)
for t in [2, 5]:
    axes[-1].get_xticklabels()[t].set_color(guide)
(course / "images").mkdir(exist_ok=True)
fig.savefig(course / "images/evidence.png", dpi=200)
plt.close(fig)


def reference(name, dataset, lines, points, confirm=None, closes=()):
    """Use only the UTC day of the exercise, omitting the previous evening."""
    rows = json.loads((course / f"data/{dataset}.json").read_text(encoding="utf8"))
    day = [b for b in rows if b["time"] >= 1704067200000]
    assert all(b["time"] == 1704067200000 + t * 3600000 for t, b in enumerate(day))
    fig, ax = plt.subplots(figsize=(7, 4.45), facecolor=bg)
    fig.subplots_adjust(left=.11, right=.95, bottom=.14, top=.88)
    ax.set_facecolor(bg)
    low, high = min(b["low"] for b in day), max(b["high"] for b in day)
    margin = (high - low) * .17
    ax.set_ylim(low - margin, max(high + margin, max(line[3] for line in lines) + 1))
    ax.set_xlim(-.6, len(day) - .35)
    ticks = sorted({0, len(day)-1, *(t for t, field in points), *closes})
    ax.set_xticks(ticks, [f"{t:02d}" for t in ticks])
    ax.tick_params(colors=ink, labelsize=14, length=0, pad=6)
    ax.spines[:].set_visible(False)
    ax.grid(axis="y", color="#394450", zorder=0)
    for t, b in enumerate(day):
        a, z = b["open"], b["close"]
        color = "#54b79c" if z >= a else "#ec7971"
        ax.vlines(t, b["low"], b["high"], color, linewidth=2)
        ax.add_patch(Rectangle((t-.27, min(a, z)), .54, abs(a-z), color=color, zorder=3))
    for x1, y1, x2, y2 in lines:
        ax.plot([x1, x2], [y1, y2], color=guide, linewidth=2.1, zorder=4)
    for t, field in points:
        y = day[t][field]
        ax.scatter(t, y, color=guide, s=52, zorder=5)
        shift = 11 if field == "high" else -13
        ax.annotate(str(y), (t, y), xytext=(0, shift), textcoords="offset points",
                    ha="center", va="center", color=guide, size=14, weight="bold")
    for t in closes:
        ax.scatter(t, day[t]["close"], s=48, color=ink, edgecolors=bg, zorder=6)
    ax.set_title("01 JAN   /   UTC", color=ink, size=14, loc="left")
    if confirm is not None:
        ax.axvline(confirm, color="#96bfff", linestyle=":", linewidth=1.6)
        ax.set_title(f"{confirm:02d}:00    C  {day[confirm]['close']}", color="#96bfff", size=14, loc="right")
    fig.savefig(course / f"images/{name}.png", dpi=190)
    plt.close(fig)


peaks = [(2, "high"), (4, "low"), (6, "high"), (8, "low"), (10, "high")]
reference("channel", "line-break", [(2, 100, 12, 110), (4, 113, 12, 121)],
          [(2, "low"), (4, "high"), (6, "low"), (8, "high"), (10, "low")], 12, [12])
reference("double", "double-return", [(2, 100, 9, 100)], peaks[:3], 8, [8, 9])
reference("triple", "triple-down", [(2, 110, 12, 110), (4, 100, 12, 100), (8, 102, 12, 102)],
          peaks, 12, [12])
reference("shoulders", "shoulder-next", [(4, 100, 11, 103.5)], peaks, 11, [11])
reference("neckline", "neck-close", [(4, 100, 13.6, 104.8)], [(4, "low"), (8, "low")], 13, [12, 13])
reference("triangle", "sym", [(0, 120, 4, 114), (1, 100, 5, 106)],
          [(t, "high" if t % 2 == 0 else "low") for t in range(6)])
reference("box", "box-two", [(0, 118, 7, 118), (1, 102, 7, 102)],
          [(0, "high"), (1, "low"), (4, "high"), (5, "low")], 6, [6, 7])
