# 15 · Python SDK 声明体系与开发体验重构

**已完成，15.2 已通过人工验收，15.3 策略与面板已通过桌面验收，15.4 绘图覆盖已通过桌面验收，15.5 双向导与入口切换已通过自动化回归和 macOS 桌面验证，细节优化留待后续处理。** 对照仓库版本 `847107d`。下文代码描述目标体验，不能直接在该版本运行。产品取舍见[产品理念](../strategy/产品理念.md)，算法复用见[计划 12](./12-Python个人算法库与策略基础架构设计.md)，内置编辑器见[计划 16](./16-Python编辑器与语言智能服务.md)。

## 1. 用一个真实任务验收

我想把「收盘突破」的黄色标签改成 K 线下方的三角形。我记得在哪个文件里，却记不住图形的名字。打开文件，找到 `ctx.plot.marker`，从签名看到形状、位置和颜色。输入 `Shape.` 就能选到三角形。接着，我想把同一条规则用于策略，回测时把周期从 3 改成 20。点击一笔交易，图上的前高线应该来自这次回测实际使用的 20 根 K 线。

**不查文档、不问 AI，也能发现可用选项，完成一次参数声明和一次绘图修改。** 本计划用外部 Python 编辑器和静态检查验证这个目标。内置编辑器的同等体验由计划 16 验收。

## 2. 用户写下的代码

以下两个文件各自独立，都调用现有的 [library.patterns](../../workspace/library/patterns.py)。入口、分组、绘图方式已确定。两个入口已通过静态读取和类型检查。[收盘突破](../../workspace/indicators/breakout.py)已接入图表，保留黄色标签供基线对照。下例演示改成三角形，策略执行已在 15.3 接入。

### 指标 · 只标记已确认的突破

```python
from hivelogic import (
    Color, IndicatorContext, Inputs, Int, Position, Shape, indicator,
)
from library.patterns import valid_breakout


class Params(Inputs):
    period = Int(3, min=1, max=100, label="突破周期")


@indicator("收盘突破", overlay=True, lookback=Params.period)
def calculate(ctx: IndicatorContext[Params]) -> None:
    signal = valid_breakout(ctx.bars.closed, ctx.inputs.period)
    ctx.plot.marker(
        signal, "突破",
        shape=Shape.TRIANGLE_UP, position=Position.BELOW_BAR,
        color=Color.YELLOW,
    )
```

### 策略 · 把参与判断的前高画出来

```python
from hivelogic import Inputs, Int, Intent, StrategyContext, strategy
from library.patterns import breakout_details


class Params(Inputs):
    period = Int(3, min=1, max=100, label="回看根数")


@strategy("突破策略", warmup=Params.period)
def on_bar(ctx: StrategyContext[Params]) -> Intent | None:
    setup = breakout_details(ctx.bars, ctx.inputs.period)
    high = setup.resistance[-1]
    signal = setup.signal[-1]
    ctx.plot.line(high, "前高")
    ctx.record.observe(前高=high, 收盘=ctx.bars.close[-1])
    ctx.record.check(突破=signal)

    if ctx.position.active and len(ctx.bars) >= 2:
        if ctx.bars[-1].close < ctx.bars[-2].low:
            return ctx.trade.exit_long(reason="跌破上一根最低价")
    if signal is True:
        return ctx.trade.enter_long(reason="收盘突破前高")
    return None
```

示例说明调用方式。正式迁移保留全部决策记录、重复进场意图和拒单行为。无参数的脚本可省略 Params，向导生成的最小入口仍有类型提示。

## 3. 参数归谁，能力放在哪

**算法共享，参数由使用它的脚本决定。** Vegas、布林带和放量突破都可以是普通函数。策略一次声明自己要调的全部参数，无需加载三个图表指标，也无需修改它们的默认值。注释与研究心得留在策略源码里。

```python
class VegasParams(Inputs):
    fast = Int(12, min=1, label="短期均线")
    first = Int(144, min=1, label="第一通道快线")
    second = Int(169, min=1, label="第一通道慢线")
    third = Int(576, min=1, label="第二通道快线")
    fourth = Int(676, min=1, label="第二通道慢线")


class BollParams(Inputs):
    period = Int(20, min=1, label="周期")
    std = Float(2.0, min=0, label="标准差倍数")


class BreakoutParams(Inputs):
    period = Int(20, min=1, label="突破周期")
    ratio = Float(1.5, min=0, label="放量倍数")


class Params(Inputs):
    vegas = Group(VegasParams, label="Vegas 趋势过滤")
    boll = Group(BollParams, label="布林带")
    breakout = Group(BreakoutParams, label="放量突破")
    max_holding = Int(48, min=1, label="最长持仓根数")
```

- 先支持同文件、一级可折叠分组与普通字段混排。面板按声明顺序展示。用字段路径区分 `boll.period` 和 `breakout.period`，中文标签可以改名。
- 声明、实例值、单次运行输入分开保存。改草稿不改变上次报告。重新运行按实际值解析预热，记录完整分组参数。恢复默认仅影响当前实例，保留源码。
- 整数、浮点、布尔、文本、选项与颜色按样例需求提供。默认值与覆盖值执行同一套类型、范围、有限数和选项校验。错误指出脚本、字段路径和原因。未知字段不可静默丢弃。
- 用泛型描述符或等效的标准类型声明验证 `Int` 的实例值为 `int`，`Group(BollParams)` 的实例值为 `BollParams`。不能依靠运行时动态属性或 `Any` 假装支持补全。若类级预热引用不能同时满足类型推导与声明读取，先验证替代签名。

| 入口 | 可用能力 | 运行边界 |
| --- | --- | --- |
| IndicatorContext | bars、inputs、market、plot、draw | 批量处理可见行情，响应实时更新 |
| StrategyContext | 以上能力及 position、account、trade、record | 逐根决策，交易方法只生成 Intent，撮合器决定成交 |
| ResearchContext | 未来共用 bars、inputs、market，按需提供 report 等 | 默认完整已收盘研究样本，独立研究执行器另行实施 |

各 Context 组合公共对象，不建通用大基类。交易用 `ctx.trade.enter_long()`，观测用 `ctx.record.observe()`。指标不可访问交易能力。保留现有策略按可见前缀计算与核对的能力。公共函数优先接收 Bars、Series 和普通参数，返回序列或类型化 Result，不要求传入整个 Context。

## 4. 一根尚未收盘的 K 线

假设 14:35 查看 1H 图。指标的 `bars.close[-1]` 是 14:00 这根的最新价，`bars.closed.close[-1]` 是 13:00 这根的收盘价。15:00 确认后，14:00 这根进入已收盘集合。若数据本来就全已收盘，不能再丢最后一根。

| 写法 | 表达的意图 |
| --- | --- |
| `valid_breakout(bars.closed, n)` | 未确认行情完全不参与计算 |
| `valid_breakout(bars, n) & bars.confirmed` | 使用完整可见序列计算，仅显示已确认位置 |
| `valid_breakout(bars, n) & ~bars.confirmed` | 只显示盘中候选信号，允许随价格消失 |

后两种屏蔽输出的位置。若算法利用全样本计算阈值，屏蔽最后一个输出仍可能影响之前的值。验收需覆盖这种差异及缺失值传播。

- 现有 [Bars](../../sdk/hivelogic/bars.py) 对研究样本执行收盘校验。给实时指标单独提供受控构造路径，复用序列接口，保持回测和历史快照入口的严格校验。确认状态依据行情源及周期边界统一计算，不要求用户脚本读取系统时钟。
- 时间轴携带市场、周期和开盘时间。已收盘子序列按时间对齐到图表，缺失位置留空。普通列表须与目标时间轴等长，跨市场、错周期及无法定位的输入给出诊断。
- 回测在每一步只构造当时已确认的行情前缀。预热只供计算，统计区间、意图时间和成交规则沿用[计划 10](./10-策略回测.md)。不引入逐 Tick 回测或 Pine 式变量回滚。

## 5. 绘图与复盘

```python
colors = [None if v is None else Color.GREEN if v >= 0 else Color.RED
          for v in hist]
ctx.plot.histogram(hist, "动能", color=colors)

upper = ctx.plot.line(bb.upper, "上轨")
lower = ctx.plot.line(bb.lower, "下轨")
ctx.plot.fill(upper, lower, color=Color.BLUE, opacity=0.15)
```

- `ctx.plot` 处理序列和水平参考线，覆盖线、阶梯、点、面积、柱、标记、填充、背景与 K 线着色。`marker` 统一接受 Shape、Position、color 等具名参数。固定颜色与逐点颜色共用 color，保留缺失值，不要求用户管理调色板。优先使用 Python 表达式，不为每种图形或条件包装函数。
- 绘图返回类型化引用。填充引用同一输出中的合法边界，拒绝跨运行引用。`ctx.draw` 处理按时间、价格定位的线段、矩形和标签等对象。先覆盖现有样例，新增对象按需求评估。
- 指标传序列，策略在同一 on_bar 中传当前标量。SDK 逐根收集，未调用的根留空，禁止沿用前值。建议同一脚本实例内使用稳定名称或显式 id 区分图层，同名冲突给出诊断。先验证循环绘图与条件分支，再确定自动命名规则。
- 策略图层归属运行结果，独立指标归属指标实例。切换报告、重新运行和关闭时切换或清理对应图层，旧任务不得覆盖新结果。图层开关只影响展示。对同一输入比较开启、隐藏及禁用采集时的意图、成交、权益和回撤，必须一致。绘图不得参与撮合，也不可从箭头反推交易。

## 6. 从现状迁移

**一次迁移仓库脚本，不维护旧 META 入口。** 保留有用的图表、行情与回测能力。内部模型可以重设，通信字段按需要调整。以能解释一次结果为准，避免先拼回旧字典再完整解析。

| 当前落点 | 改造与核验 |
| --- | --- |
| [runtime.py](../../sdk/hivelogic/runtime.py)、[meta.py](../../sdk/hivelogic/meta.py)、[protocol.py](../../sdk/hivelogic/protocol.py) | 将脚本描述与计算输出分开。运行前取得名称、位置、参数和历史需求，运行后收集图层和数据。打开参数面板无需调用 calculate 或 on_bar。先验证同文件声明的静态读取范围，无法解析时给出定位，禁止为读参数执行任意表达式。 |
| [study.py](../../sdk/hivelogic/study.py)、[backtest.py](../../sdk/hivelogic/backtest.py) | 共用参数校验和解析结果，替换字典取值和扁平操作。核对预热、仓位、手续费、滑点、决策记录与策略图层。 |
| [orchestrator.ts](../../client/src/renderer/src/python/orchestrator.ts)、[bridgeIndicator.ts](../../client/src/renderer/src/python/bridgeIndicator.ts) | 保留运行前的行情需求计算。运行后按实际图层生成图表描述，必要时在桥接处转换调色板。核对序列缓存、图例、独立对象、参数更新与布局恢复。 |
| [客户端初始化](../../client/src/main/index.ts)、[脚本模板](../../client/src/shared/scriptTemplate.ts) | 迁移首次启动示例与向导生成源码。新增指标向导，复用预览、文件名校验与创建流程。策略向导保留可选参数、观测、条件与理由。创建后只维护普通 Python 文件，不覆盖同名文件。 |

旧脚本明确提示迁移，给出新示例位置，禁止自动重写用户文件。旧工作区配置优先保留能匹配的实例和参数，无法映射时报告具体字段。同步更新 SDK README、模板测试、诊断文案和协议测试。若调整通信结构，同步更新两端并诊断版本不匹配。

## 7. 用现有脚本验证能力

以 [indicators](../../workspace/indicators/) 和 [strategies](../../workspace/strategies/) 中受版本管理的 12 个指标和 2 个策略为准。本机生成的测试脚本不计入交付。迁移前固定行情、参数、时区和截止时间，保存旧实现输出作测试基准。改写声明与调用，尽量保留算法本身。

| 样例 | 对照重点 |
| --- | --- |
| demo、vegas | 默认参数、多线、全量与现有增量更新结果一致 |
| breakout 指标 | 共享算法、确认时间、收盘标记与未收盘空位 |
| adx_di、wavetrend | 多序列、参考线与副图 |
| macd、squeeze_momentum、williams_vix_fix | 柱值、正负变化、逐根颜色和缺失区间 |
| supertrend、ut_bot | 趋势切换、分段填充、标记及 K 线着色 |
| sr_channels、ict_killzones | 线、框、标签的位置、时段边界与对象清理 |
| breakout、volume_breakout 策略 | 预热、信号、拒单、成交、决策理由、权益、回撤及图层定位 |

按时间戳比较有效值、空位与颜色，浮点容差写在测试中。对照实际渲染含义，不比较调色板索引。新增策略图层单独验收。发现旧样例缺陷时先记录原因，避免把行为变化混入迁移。

## 8. 建议实施顺序与验收

| 阶段 | 可以现场验证的结果 |
| --- | --- |
| 15.0 基线 | 已完成。固定 12 个指标和 2 个策略的离线对照，见[复测方法、回测结果与性能基线](../../sdk/tests/baseline15/README.md)。 |
| 15.1 声明与类型 | 已完成。[声明读取与限制](../../sdk/README.md#151-声明预览)及[静态类型样例](../../sdk/tests/typing/authoring_types.py)覆盖分组、枚举、Result、跨环境诊断、无参数和预热。已用 Pyright 语言服务器核验补全。 |
| 15.2 行情与指标 | 已通过[接口与图表桥接回放](../../client/scripts/verify-breakout.mjs)。盘中回落、收盘确认、全部已收盘与新 K 线追加均已核对。参数编辑与代码编辑焦点已修复，桌面人工验收通过。 |
| 15.3 策略与面板 | 两个策略已迁移。绘图采集开关、交易基线、分组参数与前高定位已通过自动化测试。桌面已验证分组调参重跑、成交与前高定位、独立指标隔离。密集区域的突破标签仍可能遮挡箭头，留待优化。 |
| 15.4 绘图覆盖 | 其余 11 个指标已迁移。12 个指标通过冻结基线与类型检查。Electron 已核对调参、动态颜色、通道填充、时段表格及 BTC / ETH 两个标签页的 Vegas 参数隔离。修复同色标签文字不可见问题。[长样本结果](../../sdk/README.md#154-绘图覆盖)。 |
| 15.5 向导与切换 | 客户端 0.2.0 配套 SDK 0.3.0。已切换首次启动示例与两个向导，停用旧入口。[向导测试](../../client/scripts/test-strategy-wizard.mjs)覆盖 32 种策略和 4 种指标组合。在独立 Electron 工作区验证了带参数均线上图、收盘涨跌策略回测、创建后编辑保存、旧脚本提示和参数改名提示。见[迁移说明](../../sdk/README.md#155-新建与迁移)。 |

阶段顺序服务于开发验证，公开切换前完成整批迁移。运行 SDK 测试、静态类型样例、客户端类型检查、向导与 Dock 回归、构建和桌面复盘。记录自动检查与人工观察各自覆盖的范围。

内置编辑器语言服务已由[计划 16](./16-Python编辑器与语言智能服务.md)接入。**后续独立安排**包括完整 Research、[仓位与风控](./14-仓位管理与交易风险控制.md)、跨文件参数继承和多层参数组。[参数写回源码](../待办事项.md)仅为可选改进，不进入本计划验收。
