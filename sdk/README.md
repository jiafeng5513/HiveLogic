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

Windows PowerShell 下从仓库根目录执行。已有 `sdk\.venv` 时跳过创建步骤。Windows 安装 SDK 会自动安装 `tzdata`，用于解析交易时段的 IANA 时区。

```powershell
Set-Location sdk
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m pytest -q
```

## 15.1 声明预览

[计划 15 的两个示例](../docs/implementation/15-Python%20SDK%20声明体系与开发体验重构.md#2-用户写下的代码)可在外部编辑器中检查类型。选择上面的虚拟环境，将仓库的 workspace 加入 Python 分析路径以解析 library。工作区全部 12 个示例指标已使用新入口。两个突破策略已接入新回测入口。

- 从 hivelogic 直接导入声明，使用同文件、按顺序定义的 Inputs 子类。无参数时用 `IndicatorContext[Inputs]` 或 `StrategyContext[Inputs]`，无需另建 Params。
- 用 Int、Float、Bool、Text、Choice 和 ColorInput 声明字段。例如 `mode = Choice("EMA", options=["EMA", "SMA"])`、`tint = ColorInput(Color.YELLOW)`。颜色接受六位或八位十六进制值。Group 支持一级分组，脚本用 `ctx.inputs.boll.period` 读取，面板用 `"boll.period"` 传值。
- `@indicator` 的 lookback 和 `@strategy` 的 warmup 接受非负整数、当前参数类的 Int 字段或只使用一次的分组类的 Int 字段。每次运行根据覆盖值重新计算。
- 读取器只识别直接名称、字面量、列表、元组和 Color 常量。请避免别名、重绑定、继承参数类和动态表达式。读取时不执行脚本，执行阶段仍需要可信源码。

把计划中的策略示例单独保存为 breakout_preview.py，在同一目录下执行以下代码即可查看参数和预热。

```python
from hivelogic.declarations import describe

desc = describe("breakout_preview.py")
params, warmup = desc.resolve({"period": 20})
print(desc.name, list(desc.fields), params.as_dict(), warmup)
# 突破策略 ['period'] {'period': 20} 20
```

在 sdk 目录运行 `python -m pytest -q tests/test_declarations.py` 和 `pyright -p tests/typing --pythonpath .venv/bin/python`。类型样例中的定向忽略同时验证预期错误仍能被识别。

## 15.2 收盘突破

[收盘突破源码](../workspace/indicators/breakout.py)使用现货 15m 或 1h 数据。指标 lookback 表示需要的前序根数，图表会额外计入当前根。周期为 20 时，请求至少 21 根 K 线。

- `ctx.bars` 含可见的盘中末根。`ctx.bars.closed` 只含截止时刻已收盘的记录，若全部已收盘则完整保留。历史研究与回测入口继续拒绝未收盘数据。
- `ctx.bars.confirmed` 可与布尔序列用 `&`、`~` 组合。屏蔽输出保留缺失值。要排除盘中数据对均值等计算的影响，应直接传入 `closed`。
- 带时间轴的序列按市场、周期和开盘时间对齐。普通列表须与可见行情等长。将 `Shape.LABEL_UP` 换为 `Shape.TRIANGLE_UP` 可改成三角形，信号仍锚定在确认那根 K 线的最低价。

在 sdk 目录运行 `python -m pytest -q`。在 client 目录运行 `node scripts/verify-breakout.mjs`，通过 FastAPI 测试客户端把离线行情交给实际图表桥接插件。默认使用 sdk/.venv，也可以用 HIVELOGIC_PYTHON 指定解释器。运行 `node --test scripts/test-confirmation.mjs` 验证无新报价时的收盘重算与参数隔离。以上检查不涉及桌面窗口像素。

## 15.3 策略与面板

[突破策略](../workspace/strategies/breakout.py)保留参数 `period`。[放量突破](../workspace/strategies/volume_breakout.py)将回看根数与放量倍数组成一组。脚本使用 `ctx.inputs.breakout.window` 和 `ctx.inputs.breakout.ratio`，回测请求使用 `breakout.window` 与 `breakout.ratio`，原先的 `window`、`ratio` 需改名。预热根数随回看根数变化。

每根收盘时通过 `ctx.record` 记录观察值和条件，通过 `ctx.trade` 返回交易意图。当前策略绘图支持 `ctx.plot.line(前高, "前高")`，每根每个名称最多写一个有限数值，省略或传入 `None` 会断线。点击成交时，线上的圆点对应决策所在的 K 线，箭头对应下一根开盘。

修改参数后重新运行才会更新报告和图层。取消勾选「策略图层」只隐藏本次报告的线，独立指标保持原样。回测请求传入 `collectPlots: false` 可关闭图层数据采集，撮合规则不变。

## 15.4 绘图覆盖

- [Vegas](../workspace/indicators/vegas.py) 的 `lookback` 可以写成多个整数字段组成的元组。预检取最大值作为前序根数，再加当前根。填充引用同一次计算的两条线。
- [WaveTrend](../workspace/indicators/wavetrend.py) 演示 `ctx.plot.dots`、`area` 和 `level`。[ADX](../workspace/indicators/adx_di.py) 的水平线随阈值参数更新。可用 `key` 保持原来的序列标识。
- 指标支持客户端的 1m、5m、15m、1h、4h、1d 周期。研究与回测仍限定 15m、1h 现货。
- [MACD](../workspace/indicators/macd.py) 的线、柱和交叉点接受逐根颜色序列。[Supertrend](../workspace/indicators/supertrend.py) 将相同方式用于填充。[UT Bot](../workspace/indicators/ut_bot.py) 用 `ctx.plot.bar_color` 着色，传入 `None` 保留原蜡烛颜色。
- [ICT Killzones](../workspace/indicators/ict_killzones.py) 演示时间坐标、延伸方向、标签和表格。静态标签的文字颜色与底色相同时，客户端交由图表库自动选择对比色。
- Demo SMA 与 Vegas 当前全量重算，已验证末根替换和追加的结果。桌面验收在 BTC 和 ETH 两个标签页分别运行 Vegas，参数相互独立。

### 长样本测量

本机将 tests.baseline15.cases 的 768 根行情循环扩展为连续的 10,000 根 1h K 线，沿用该模块的参数覆盖。预热一次，取后五次 SDK 计算耗时中位数。输出为 series、meta、palette、drawings 的紧凑 JSON 总字节，计时不含序列化、传输或渲染。

| 指标 | 毫秒 | 字节 |
| --- | ---: | ---: |
| Demo SMA | 23.66 | 146261 |
| Vegas | 22.77 | 890147 |
| 收盘突破 | 33.62 | 59804 |
| ADX | 26.59 | 548752 |
| WaveTrend | 22.21 | 565883 |
| MACD | 24.83 | 682157 |
| Squeeze Momentum | 71.97 | 268346 |
| Williams Vix Fix | 48.08 | 786630 |
| Supertrend | 29.48 | 499850 |
| UT Bot | 23.99 | 160435 |
| SR Channels | 117.72 | 536924 |
| ICT Killzones | 50.25 | 65123 |

## 15.5 新建与迁移

客户端 0.2.0 要求 SDK 0.3.0 或更新版本。升级后在所选虚拟环境中执行 `python -m hivelogic.doctor`，确认 sdkVersion。已有工作区的文件不会自动改写。

从「指标 → 新建指标」选择简单均线或收盘突破。勾选「参数声明」可在参数面板调整回看根数。确认预览后选择「创建并打开」，在编辑器保存，再打开指标列表中的开关。下面是一个可直接运行的例子。

```python
from hivelogic import Color, IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import sma


class Params(Inputs):
    period = Int(20, min=1, label="回看根数")


@indicator("我的均线", lookback=Params.period)
def calculate(ctx: IndicatorContext[Params]) -> None:
    average = sma(list(ctx.bars.close), ctx.inputs.period)
    ctx.plot.line(average, "SMA", color=Color.BLUE)
```

旧版 META 和无装饰器入口已停用。建议另建文件，对照[均线](../workspace/indicators/demo.py)或[突破策略](../workspace/strategies/breakout.py)迁移计算逻辑，再核对原始信号和参数。

- 保留原来的指标 id、参数名和类型，便于恢复实例。参数写在 Inputs 子类，标题、历史需求和主副图位置写在装饰器。无参数时省略 Params 和泛型。
- 指标通过 ctx.plot 或 ctx.draw 输出，不再返回序列字典。策略在 on_bar 返回交易意图或 None。
- 旧指标配置含无法解析的字段时，查看日志中的参数诊断。回测面板列出未沿用的旧策略字段。重命名或分组后请核对默认值并重新设置。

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

- 策略提供同步 on_bar(ctx)，返回 ctx.trade.enter_long、ctx.trade.exit_long 创建的意图或 None。传入无状态模块或为每次运行新建的策略实例。账户金额与数量使用 Decimal，行情价格为 float。手续费与滑点按比例传入，买入加滑点，卖出减滑点。全仓现货允许小数数量，未模拟交易所精度、部分成交或盘口。末端持仓按收盘估值，不强平。
- warmup 根仅作为历史供计算，不触发回调。直接调用 fn(ctx.bars, ...) 复用算法。默认逐根重算，适用于小样本对账，长历史优化后置。
- 用 hivelogic.backtest.check_prefixes(bars, fn) 比较全量与每个可见前缀，发现历史回写即报错。此检查仅覆盖给定样本。进程内运行可信脚本，不隔离外部数据访问或用户模块全局状态。

## S3.1 · 在桌面运行自己的策略

使用已更新的 SDK 和客户端，在工作区 `strategies/` 下放一个 Python 文件。打开 Binance 或 OKX 现货 15m、1h 图，从左侧「策略」点击对应文件的「基础回测」。只运行可信脚本。读取参数时只解析声明，执行回测时才导入策略。

最简策略只需要一个带类型注解的入口。

```python
from hivelogic import Intent, StrategyContext, strategy


@strategy("突破上一根")
def on_bar(ctx: StrategyContext) -> Intent | None:
    if len(ctx.bars) < 2:
        return None
    if not ctx.position.active and ctx.bars[-1].close > ctx.bars[-2].high:
        return ctx.trade.enter_long(reason="收盘突破上一根最高价")
    if ctx.position.active and ctx.bars[-1].close < ctx.bars[-2].low:
        return ctx.trade.exit_long(reason="收盘跌破上一根最低价")
    return None
```

- 使用 `StrategyContext[Params]` 声明参数，通过 `ctx.inputs.period` 读取。预热可写成 `@strategy("突破", warmup=Params.period)`，范围为 0–100，默认 0。预热根可供读取，预热结束后才开始评估。图表模式取最多 300 根已收盘 K 线，含预热。本地历史另取预热。
- [突破](../workspace/strategies/breakout.py)按 period 预热。[放量突破](../workspace/strategies/volume_breakout.py)按 window 预热，要求突破且当前成交量至少为此前 window 根均量的 ratio 倍。两个样例都复用 library/patterns.py。已有外部工作区不会被覆盖。
- 同一图表按策略文件分别保留报告。点击成交可回图定位，点击成交理由查看决策根。源码或公共库变更后手动重跑。短版本号标识策略与公共库的源码内容。
- S1 的指标、事件与买入意图一致性检查仅用于原样例回归。通用入口不加载同名指标和研究脚本，事件后续表现留给 Research。

## S1.5 · 阅读基础回测报告

- 「绩效概览」按每根收盘权益统计。净损益等于期末权益减初始资金，包含已实现损益和未平仓浮动损益。交易费用与滑点已经计入，无需再次扣除。买入持有从预热结束后的首根开盘投入全部资金，采用相同的买入成本和期末估值规则。
- 最大回撤从初始资金和历次收盘权益的最高点计算，金额取最大百分比回撤对应的峰谷差。盘中极值不计入。蓝线为权益，红线为回撤，两者独立缩放。悬停查看数值，点击曲线或峰谷时间定位对应 K 线。
- 「交易记录」按一次买入和一次卖出配对。净盈利笔数除以全部已平仓笔数得到胜率，持平也计入分母。盈亏比按平均盈利与平均亏损绝对值计算，盈利因子用总额。没有样本或分母为零时显示长横线。
- 「成交明细」分别列出买卖两侧，包含尚未平仓的买入。所有时间按当前图表时区显示。研究脚本可调用 `hivelogic.performance.performance(replay, bars)`，传入运行时的同一份行情。

## S2 · 本地历史

打开 OKX 现货图，选择 1h 或 15m，进入「策略 → breakout.py → 基础回测」，将「图表行情」切为「本地历史 · OKX」。填写统计根数和向前偏移，点击「运行回测」。例如 1h、720 根、偏移 0 覆盖最近 30 天的完整小时，偏移 720 则检查此前 30 天。15m 周期用 672 根覆盖 7 天。每次手动运行重新确定最近收盘边界，报告中的时间为统计区间，预热另取。

- 当前每次最多统计 1,000 根。首次按需下载，后续只补缺口。网络中断后重新运行可续补。缺口、预热不足和快照校验失败都会阻止出报告。图表只提供品种、周期与定位，未加载的历史区间可能无法直接定位。
- 数据位于 Electron userData 目录的 history.sqlite，工作区内不写行情库。鼠标停在报告的行情快照编号上可查看完整 ID。用 `hivelogic.history.read_snapshot(path, snapshot_id)` 传入数据库 Path 和完整 ID，读取已保存的来源、区间、预热和 bars。当前不会自动刷新已缓存的已收盘行情。完整实验存档另行规划。
- 安装可编辑 SDK 后在 client 运行 `node scripts/test-history.mjs` 验证缓存和 Python 回放，可用 PYTHON 指定解释器。

## S3.2 · 运行与查阅

- 「补齐历史」计入预热，「运行中」仅统计参与决策的 K 线。读取策略声明和实际运行分别有 30 秒超时，历史补数计入实际运行时间。补数超时后可重试，已写入的完整行情页继续复用。
- 点击「取消回测」停止当前任务。调整参数、重跑、取消、超时或失败时，上次成功的报告仍可查阅。按报告中的实际参数、样本范围和版本核对。
- 交易记录和成交明细每页 50 条，表格按需读取。曲线绘制保留分段极值，悬停、定位和统计使用完整数据。关闭报告后临时明细会释放，固定报告只在本次会话保留。

## S3.3 · 查看逐根决策

运行 `volume_breakout.py` 后打开「决策记录」。每根参与回测的 K 线占一行，每页 50 行。第一列上方是 K 线开盘标签，点击可定位，下方是收盘确认时间。账户取该根收盘时的状态。执行结果中的时间可跳到下一根实际成交的位置。连续行情中，两个时刻可以相同，所属 K 线相邻。

在 `on_bar` 中按需记录已经算好的变量。例如在判断价格突破后记录以下两行。

```python
ctx.record.observe(前高=setup.resistance[-1], 收盘=ctx.bars[-1].close)
ctx.record.check(**{"价格突破": price_ok})
```

- `observe` 接受有限的 int、float、Decimal 或 None。`check` 接受 True、False 或 None。同一根内多次调用会合并字段，重名保留最后一次值。
- 报告按本次运行中出现过的字段展示。某根缺失的观测值显示「—」，缺失或跳过的条件显示「未评估」。例如未突破时跳过放量判断，突破但量不足时显示「放量确认 ✗ 不成立」。
- 无需添加记录语句也能查看账户、意图和执行结果。交易理由取自意图的 `reason`。Python 可从 `Replay.steps` 读取逐根的 `observations` 和 `checks`。每个 Step 的 `fill` 来自上一根意图，报告通过 `signal_time` 将成交关联回原决策。

## S3.4 · 基础仓位与对账

「回测配置 → 账户与默认仓位」可选择全仓、固定报价币金额或可用资金比例。金额和比例均包含买入手续费。修改后点击「运行回测」才会使用新值。报告说明保留本次运行的默认规则，「成交明细」和「决策记录」展示每笔实际采用的来源和申请值。

```python
# 任选一种默认规则。省略两项时全仓。
result = run(bars, breakout, warmup=3, default_percent=0.5)
result = run(bars, breakout, warmup=3, default_amount=500.5)
```

策略可在单次买入时覆盖默认值。例如以下三种写法可分别用于不同的入场条件。

```python
ctx.trade.enter_long(reason="突破")                  # 本次运行的默认规则
ctx.trade.enter_long(percent=0.3, reason="试仓")     # 可用现金的 30%，含费
ctx.trade.enter_long(quantity=2, reason="定量买入")  # 2 单位标的资产
```

在 `on_bar` 中用 `return` 返回选定的意图。比例取值大于 0 且不超过 1，数量为有限正数，两者互斥。只支持一次建仓，`ctx.trade.exit_long` 仍一次卖出全部持仓。平仓后现金包含建仓时留存的余款。

按下一根开盘计入滑点后的价格换算买入数量。指定数量时，按实际价格加手续费核对资金。余额不足则整笔拒绝，无手续费、无成交。决策行显示拒绝时间和所需金额，SDK 在执行根的 `step.rejection` 记录拒绝，`signal_time` 指向决策根。

## S3.5 · 新建策略

打开「策略 → ＋ 新建策略」。名称写入 @strategy 装饰器，文件名可以使用中文或英文，省略扩展名会自动补上 `.py`。默认模板用当前收盘与上一根收盘比较。区间突破模板用此前的最高价和最低价判断进出场，不包含当前 K 线。

- 勾选「参数声明」后，回测可调整回看根数。收盘涨跌与 N 根前比较，区间突破使用前 N 根的价格区间。
- 「观测值」和「条件记录」分别生成 `ctx.record.observe` 和 `ctx.record.check`。「交易理由」为意图加入 `reason`。使用当前 SDK 时可直接调用 `ctx.trade.enter_long()` 和 `ctx.trade.exit_long()`，省略的理由为空。
- 「创建并打开」将预览写入 `strategies/`，同名文件不会被覆盖。之后直接修改 Python 文件，保存后点击策略列表里的「基础回测」。也可继续使用外部编辑器。

在 client 目录运行 `npm run test:wizard` 可验证 32 种策略和 4 种指标组合，默认使用 ../sdk/.venv/bin/python，可通过 PYTHON 指定已安装当前 SDK 的解释器。

## S3.6 · 回测配置 Dock

- 点击左侧「＋ → 回测配置」，选择策略、修改草稿，再点击底部「运行回测」。也可从策略列表点「基础回测」，首次直接运行并打开配置。已有活动报告时回到原报告。报告标题下的「回测配置」按钮可重新打开面板。
- 每张图表的每个策略分别保留会话草稿。切图、移动或关闭配置标签不影响运行。重置策略参数只恢复策略声明的默认值。初始资金与金额以报价币计，单边费率和滑点用百分数填写，例如 0.1 表示 0.1%。
- 报告展示上次成功运行的实际值。改动草稿后可先固定原报告，再从配置面板选择同一策略并运行，保留两份结果。固定报告只在本次会话中有效。

## S3.7 · 从成交复查决策

运行 `volume_breakout.py`，在「决策记录」中把「价格突破」设为「成立」，把「放量确认」设为「不成立」。筛选同时应用于整次回测的所有统计根。将条件切换到「未评估」可查看跳过判断或没有记录值的时刻。观测值按列展示，悬停可看原始精度。

- 在已加载的来源图表上移动十字光标，列表跟随相同开盘时间的记录并自动翻页。光标所在根不在结果中时显示提示。点击记录固定选择，点击「恢复跟随」解除。移动光标不重新执行策略。
- 点击「交易记录」的入场或出场理由，或「成交明细」中的决策来源，清除条件筛选并固定到原决策。点击成交时间可在图表定位买卖点。决策根的收盘账户和下一根开盘的执行结果分列展示。一次运行中，每个决策根最多发出一个意图，成交与决策通过开盘时间和方向组成的意图标识关联。
- 「运行信息」读取当次结果，包括源码摘要、实际参数、行情来源、运行时区、账户和成本、撮合假设、Python 解释器和 SDK 版本。图表行情没有独立历史快照，本地历史显示已有快照编号。源码摘要用于核对版本，不保存源码副本。
