# HiveLogic Python SDK

可 import 的 `hivelogic` 包：指标契约、`ta` 基库、doctor、FastAPI 指标进程。

仓库目录为 `sdk/`（原 `python/`）；**import / PyPI 名仍为 `hivelogic`**。

## 开发环境

```bash
cd sdk
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
```

## 用户脚本

```python
from hivelogic.ta import ema, sma

META = {
    "id": "demo_sma",
    "name": "Demo SMA",
    "placement": "overlay",
    "lookback": 20,
    "inputs": {"length": {"default": 20, "kind": "int", "min": 1}},
    "plots": [{"key": "sma", "title": "SMA"}],
}

def calculate(bars, inputs):
    closes = [float(b["close"]) for b in bars]
    return {"sma": sma(closes, int(inputs.get("length", 20)))}
```

返回值两种都合法：旧式 `{plotKey: [...]}`，或信封：

```python
return {
    "series": {"hist": [...], "hist_color": [...]},  # 均与 bars 等长；辅助序列可不进 plots
    "palette": ["#26a69a", "#ef5350"],               # 可选；paletteBy 下标
    "drawings": [],                                  # 可选；line/box/label/table（点用 time+value）
}
```

`drawings` 由桥按精确 `time` 映射到 bar 下标；对不上的对象丢弃，不就近取整。`table` 不依赖 bar time，按 `position` 锚在窗格角。

`calculate(bars, inputs)` 仍是两参；若函数再接受第三个 `context`，runtime 传入 `{symbol, timeframe, timezone}`（交易所时区未知则为 `UTC`）。

`META.plots[]` 可选字段与 TradeCanvas 对齐：`kind`（默认 `line`）/ `shape` / `position` / `paletteBy` / `colorBy` / `width` / `opacity` / `lineStyle`。副图可设 `levels`、`levelsFrom`、`scale.zero`。输入 `kind` 接受 META 别名（`float`/`bool`/`string`/`enum`）与图表名（`number`/`boolean`/`text`/`choice`/`color`）。

基础件：`sma` · `ema` · `rma`（`seed="sma"|"zero"`）· `stdev` · `highest` · `lowest` · `true_range` · `change` · `atr` · `linreg` · `cross` / `crossover` / `crossunder` · `pivothigh` / `pivotlow` · `hl2` / `hlc3` / `ohlc4`。

## 进程与探测

```bash
# 指标服务（Electron 也会拉起）
hivelogic-server --host 127.0.0.1 --port 18765
# 或: python -m hivelogic.server

# 环境能力 JSON
python -m hivelogic.doctor
# 或: hivelogic-doctor
```

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `HIVELOGIC_PYTHON_PORT` | 默认端口（未传 `--port` 时） |
| `HIVELOGIC_WORKSPACE` | 工作区路径（日志/诊断用，可选） |
| `HIVELOGIC_PYTHON` | 客户端选用的解释器可执行文件 |
| `HIVELOGIC_PYTHON_ROOT` / `HIVELOGIC_SDK_ROOT` | SDK 包根（含 `pyproject.toml` 的 `sdk/`） |

## 测试

```bash
pip install -e ".[dev]"
pytest
```
