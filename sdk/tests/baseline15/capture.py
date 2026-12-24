"""Capture into a NEW directory only. Run from sdk with python -m tests.baseline15.capture."""

import argparse
import gzip
import json
from pathlib import Path
from statistics import median
from time import perf_counter_ns

from hivelogic.workspace import bind_library
from .cases import INDICATORS, MARKET, ROOT, STRATEGIES, candles, indicator, strategy, visual


def capture(output: Path, repeats: int):
    output.mkdir(parents=True, exist_ok=False)
    bind_library(ROOT)
    rows = candles()

    def save(name, value):
        raw = json.dumps(value, sort_keys=True, ensure_ascii=False,
                         allow_nan=False, separators=(",", ":")).encode()
        (output / f"{name}.json.gz").write_bytes(gzip.compress(raw, mtime=0))
        return len(raw)

    def measure(name, run, normalize):
        # Exclude the first call, comparison, JSON encoding and disk writes.
        result = run()
        timings = []
        for _ in range(repeats):
            start = perf_counter_ns()
            result = run()
            timings.append((perf_counter_ns() - start) / 1e6)
        size = save(name, normalize(result))
        if timings:
            print(f"{name:34} {median(timings):8.2f} ms  {size:8} bytes")

    save("market", dict(market=MARKET, bars=rows))
    for name in INDICATORS:
        measure(f"indicator-{name}", lambda: indicator(name, rows),
                lambda r: visual(r, rows))
    for name in STRATEGIES:
        measure(f"strategy-{name}", lambda: strategy(name, rows), lambda r: r)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--repeats", type=int, default=0)
    args = parser.parse_args()
    capture(args.output, args.repeats)
