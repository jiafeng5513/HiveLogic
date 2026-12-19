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

## S0.1 · 独立验证个人算法

在 sdk 安装开发环境后，进入仓库的 workspace 目录，用同一个解释器运行以下代码。示例使用从 UTC 纪元开始的四根人工小时线，as_of_ms 为观察截止时间，等于最后一根的收盘边界。

```python
from hivelogic import Bars
from library.patterns import breakout_details

hour = 3_600_000
rows = [
    dict(time=i * hour, open=c, high=c+1, low=c-1, close=c, volume=100)
    for i, c in enumerate([98, 99, 97, 102])
]
bars = Bars(rows, exchange="binance", product="spot", symbol="BTCUSDT",
            timeframe="1h", as_of_ms=4 * hour)
details = breakout_details(bars)
assert list(details.signal) == [None, None, None, True]
assert details.resistance[-1] == 100
```

此阶段仅针对已收盘的连续现货 15m、1h 数据，实现切片、位移、浮点列大于比较、highest 与静态 Result。to_numpy() 返回独立的掩码数组。负位移仅用于事后标签。尚未接入桌面运行时、策略上下文或 Pandas 导出。

在 sdk 目录执行 `python -m pytest -q`。如已安装 Pyright，用 `pyright -p tests/typing --pythonpath .venv/bin/python` 检查跨文件推断及预期的类型错误。

## S0.2 · 收盘决策与下一根开盘成交

在 workspace 目录用安装了当前 SDK 的解释器运行以下人工样本。无需 Electron 或交易所连接。

```python
from decimal import Decimal
from hivelogic import Bars
from hivelogic.backtest import run
from strategies import breakout

hour = 3_600_000
closes = [98, 99, 97, 100, 102, 104, 98, 100] + [100] * 11 + [110]
rows = []
for i, close in enumerate(closes):
    opening = {5: 100, 7: 110}.get(i, close)
    rows.append(dict(time=i * hour, open=opening, high=max(opening, close) + 1,
                     low=min(opening, close) - 1, close=close, volume=100))

bars = Bars(rows, exchange="binance", product="spot", symbol="BTCUSDT",
            timeframe="1h", as_of_ms=20 * hour)
result = run(bars, breakout, warmup=3, initial_cash=1001, fee_rate=0.001)
for step in result.steps:
    if step.intent or step.fill:
        print(step.time // hour + 1, step.status, step.intent, step.fill)
assert result.final_equity == Decimal("1098.90")
```

第 5 根收盘请求买入，第 6 根以 100 买入 10 单位，扣费 1。同根收盘再触发时记录 already_long。第 7 根收盘请求卖出，第 8 根按 110 卖出，扣费 1.1。第 20 根新意图记为 no_next_open。每个 step 的 fill 来自上一根决策，intent 来自本根收盘。time 是开盘标签，available_time 是本根收盘时间，两者均为 UTC 毫秒。

- 策略提供同步 on_bar(ctx)，返回 ctx.enter_long、ctx.exit_long 创建的意图或 None。传入无状态模块或为每次运行新建的策略实例。账户金额与数量使用 Decimal，行情价格为 float。手续费与滑点按比例传入，买入加滑点，卖出减滑点。全仓现货允许小数数量，未模拟交易所精度、部分成交或盘口。末端持仓按收盘估值，不强平。
- warmup 根仅作为历史供计算，不触发回调。ctx.compute(fn, ...) 等价于 fn(ctx.bars, ...)，并检查输出轴。cache=True 仅对纯函数和标量参数启用单次回调内复用。默认逐根重算，适用于小样本对账，长历史优化后置。
- 用 hivelogic.backtest.check_prefixes(bars, fn) 比较全量与每个可见前缀，发现历史回写即报错。此检查仅覆盖给定样本。进程内运行可信脚本，不隔离外部数据访问或用户模块全局状态。

## S1 · 在桌面核对突破事件

用当前 SDK 和仓内 workspace，打开 Binance 或 OKX 的现货 15m、1h 图。在左栏「策略」的 breakout.py 旁点「基础回测」。工作区需要同时存在 library/patterns.py 及 indicators、research、strategies 中的 breakout.py。已有的外部工作区不会被自动覆盖。

- 图表行情模式选取当前活动图已加载的最近 300 根以内的 K 线，以本机 UTC 时钟和周期边界排除未收盘根。默认前三根只预热。缺口、未支持的市场与不一致的事件会阻止出报告。
- 一次运行使用独立进程，按相同参数检查指标、事件列表、策略入场意图。点击「反例」查看确认收盘到五根后收盘下跌的样本，末尾不足五根的事件仍保留。区间会重叠，此列不含交易成本。
- 点击事件或成交时间定位图表，点击成交原因返回决策根。关闭面板会移除此次回放标记。行情或参数改变时重新运行。三个脚本或公共库修改后，面板重新计算。摘要中的短版本号只标识源码，不包含行情或环境快照。
- 「指标」内的 breakout.py 也可单独启用，使用指标自己的参数和全部已加载行情。对比时须使用相同周期和覆盖范围，回测默认只画成交箭头。可独立开关事件点和成交箭头，同根优先显示成交。
- 当前仅支持突破样例。仅在可信工作区使用，脚本拥有本地 Python 进程权限。长区间历史、持久化实验、通用策略回放入口留到后续阶段。

## S1.5 · 阅读基础回测报告

- 「绩效概览」按每根收盘权益统计。净损益等于期末权益减初始资金，包含已实现损益和未平仓浮动损益。交易费用与滑点已经计入，无需再次扣除。买入持有从预热结束后的首根开盘投入全部资金，采用相同的买入成本和期末估值规则。
- 最大回撤从初始资金和历次收盘权益的最高点计算，金额取最大百分比回撤对应的峰谷差。盘中极值不计入。蓝线为权益，红线为回撤，两者独立缩放。悬停查看数值，点击曲线或峰谷时间定位对应 K 线。
- 「交易记录」按一次买入和一次卖出配对。净盈利笔数除以全部已平仓笔数得到胜率，持平也计入分母。盈亏比按平均盈利与平均亏损绝对值计算，盈利因子用总额。没有样本或分母为零时显示长横线。
- 「成交明细」分别列出买卖两侧，包含尚未平仓的买入。「突破事件」保留重复信号和无法成交的事件。所有时间按当前图表时区显示。研究脚本可调用 `hivelogic.performance.performance(replay, bars)`，传入运行时的同一份行情。

## S2 · 本地历史

打开 OKX 现货图，选择 1h 或 15m，进入「策略 → breakout.py → 基础回测」，将「图表行情」切为「本地历史 · OKX」。填写统计根数和向前偏移，点击「重新运行」。例如 1h、720 根、偏移 0 覆盖最近 30 天的完整小时，偏移 720 则检查此前 30 天。15m 周期用 672 根覆盖 7 天。每次手动运行重新确定最近收盘边界，报告中的时间为统计区间，预热另取。

- 当前每次最多统计 1,000 根。首次按需下载，后续只补缺口。网络中断后重新运行可续补。缺口、预热不足和快照校验失败都会阻止出报告。图表只提供品种、周期与定位，未加载的历史区间可能无法直接定位。
- 数据位于 Electron userData 目录的 history.sqlite，工作区内不写行情库。鼠标停在报告的行情快照编号上可查看完整 ID。用 `hivelogic.history.read_snapshot(path, snapshot_id)` 传入数据库 Path 和完整 ID，读取已保存的来源、区间、预热和 bars。当前不会自动刷新已缓存的已收盘行情。完整实验存档留给 S3。
- 安装可编辑 SDK 后在 client 运行 `node scripts/test-history.mjs` 验证缓存和 Python 回放，可用 PYTHON 指定解释器。
