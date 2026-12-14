# Python 指标运行时开发计划

日期：2026-12-09（Asia/Shanghai）  
依据：[01-重启.md](./01-重启.md) §2–§3、§6、§9；进度汇总见 [02-总体规划.md](./02-总体规划.md)。

本文把「图表只负责画、Python 只负责算」落实为可执行的架构、契约、分期与验收标准。产品边界变更仍以重启文档为准。

**进度：** P1 / H1 / P2 已于 2026-12-09 **完成并肉眼验收**；环境/SDK 深化由 [07-Python基础设施.md](./07-Python基础设施.md) 承接（B 已基本验收；A 待肉眼）。**H2（本地 OHLC / 行情中台）已升为下一阶段优先**（2026-12-14；见 [05](./05-未完成清单.md) §2），开做前可单开实施规格。

---

## 1. 目标与验收

**验收句：** 在工作区里改 Python 指标脚本，图上立刻看到对齐的线。 — **已达成**。

P1 最小成功标准（均已勾）：

- [x] Electron 能启动并看护独立 Python 进程；状态栏显示运行中 / 已停止。
- [x] `workspace/indicators/` 下样例（demo / Vegas）经进程计算后画上 TradeCanvas。
- [x] 拖图、缩放、回看 **不** 触发 Python 重算。
- [x] Monaco 保存后触发重算；脚本异常回日志并可跳到行号。

---

## 2. 核心原则

1. **图表是纯渲染器，Python 是近线计算器。**  
   不要在 TradeCanvas 的 `calculate` 里同步 `await` Python；拖图会卡死或闪空。
2. **行情唯一真相源在图表侧；Python 不另拉 K 线。**  
   看盘 OHLC 由 TradeCanvas 的交易所 Adapter（当前为 `BinanceAdapter`）写入图表内存；指标重算时由编排层把**同一份** `bars` 推给 Python。禁止指标进程为画线再直连交易所，避免双时间轴、补史不同步、收盘判定不一致。
3. **中间层 = 缓存序列 + 薄 TS 适配器。**  
   适配器对 TC 表现为普通自定义指标，但只读已算好的、按 bar time 对齐的 series。
4. **内置指标继续用 TradeCanvas。**  
   EMA / 布林 / RSI 等库已有的，不在 Python 里重写，避免数值对不齐。
5. **Python 只做自有体系与共用逻辑。**  
   与策略、研究、AI 共用的指标走 Python；第一版不做完整 Pine（无 `request.security`、无复杂绘图对象）。
6. **进程隔离。**  
   Python 崩溃不得拖垮看盘；界面与行情在 Electron / TC 侧保持可用。

---

## 3. 架构

```text
交易所公开行情（当前：Binance REST 历史 + WS kline）
        │  TradeCanvas BinanceAdapter
        ▼
TradeCanvas ChartWidget（内存 OHLC = 唯一真相源）
        │
        │  编排层在「保存 · 参数变更 · 新K / tick · 向前补史」时
        │  抽出当前品种/周期的 bars，连同 inputs 发给进程
        ▼
Electron 主进程（spawn + 看护）──► Python 进程（SDK + FastAPI / WebSocket）
        │                              │
        │                              │  META + 按 time 对齐的 series + diagnostics
        │                              ▼
        │                    结果缓存（按 bar time 对齐）
        │                              │
        │                              ▼
        └──────────────► TS 适配器（假 Indicator）
                           读缓存 → 画线 / replaceIndicator
                           拖图 · 缩放 · 回看：只读缓存，零重算
```

通信：本机 WebSocket（或等价 IPC）即可；请求带 `requestId`，响应带回 `series` 与 `diagnostics`。

**与「行情服务」的边界：** [01-重启.md](./01-重启.md) 里 embedded 环境提到的「行情服务 / 本地行情库」是以后中台能力（落库、多源、研究共用），**不是** P1 指标算数的输入路径。指标闭环复用图表已有的 OHLC；不要把「给指标喂 bars」做成 Python 再订一份交易所流。

---

## 4. bars 所有权与推送契约

| 项 | 约定 |
| --- | --- |
| 唯一真相源 | 当前 ChartWidget 上该品种 / 周期的 `OHLCBar[]`（与画 K 线同一份） |
| 现网来源 | `ChartPanel` / `GridChartPanel` 装配 `new BinanceAdapter()`；TC 内部 REST 拉历史、WS 推实时；HiveLogic 不自研 DataFeed |
| 发送方 | 客户端「指标编排层」（渲染进程或经主进程转发）；**不是** Python 主动拉取 |
| 触发时打包 | `{ requestId, scriptId, symbol, timeframe, bars, inputs }`（字段名以 SDK 定稿为准） |
| `bars` 字段 | 与 TC `OHLCBar` 对齐：`time`（Unix **毫秒**）、`open` / `high` / `low` / `close` / `volume`；末棒可为未收盘 |
| Python 职责 | 只实现 `calculate`（及以后的 `update`）；P1 **不**订阅交易所、**不**维护独立行情缓存 |
| 对齐键 | **bar time**；补史后须按新 time 范围失效或全量重算，禁止假定下标永不变 |

---

## 5. 脚本契约（第一版）

用户脚本尽量保持简单，例如：

```python
META = {
    "id": "demo_sma",
    "name": "Demo SMA",
    "placement": "overlay",  # overlay | panel
    "lookback": 20,  # H1 可选地板；effective = max(lookback, max(int inputs))
    "inputs": {
        "length": {"default": 20, "kind": "int", "min": 1}
    },
    "plots": [
        {"key": "sma", "title": "SMA"}
    ],
}


def calculate(bars, inputs):
    """bars 由客户端传入（与图表同一份 OHLC）；返回与 bars 等长的序列；无值处用 None。"""
    # bars: [{time, open, high, low, close, volume}, ...]；行列形态由 SDK 定稿
    return {"sma": [...]}
```

**lookback（H1）：** `effective = max(META.lookback?, max(合并后 int 型 inputs))`。编排层在 `calculate` 前 `POST /v1/meta` 取 lookback，再 `loadMoreHistory` 分页凑齐；仍不足则日志 + 图例「历史不足 have/needed」。`historyLimit` / `historyPageSize` 只表示分页窗口。

进程侧职责：

- 加载 / reload 模块，校验 `META` 与 `calculate`
- 暴露 `/v1/meta`（只读 META + lookback，不计入 calculateCount）
- 调用计算，将异常映射为「文件 + 行号 + 消息」
- （P2 已落地）支持可选 `update(bars, inputs, prev, from_index)` 做末段增量；无则回退全量 `calculate`

**对齐规则：** 序列按下标与传入的 `bars` 对齐，并以 **bar time** 作为缓存失效与补史后的对齐键；禁止只靠「假定下标永不变」。

---

## 6. 计算时机与缓存

| 触发 | 动作 |
| --- | --- |
| 首次挂上指标 | 从图表抽出当前 `bars` → 全量 `calculate` → 写缓存 → 适配器上图 |
| 改参数 / 保存脚本 / 外部改文件 | reload → 用**当前图上** bars 全量重算 → `replaceIndicator`（同 id，尽量保留窗格与样式） |
| 向前补更早历史 | 图表侧 bars 变长后，缓存作废或按新 time 范围全量重算（递归类指标通常必须整段） |
| 新 tick / 当前 K 更新 | 编排层带更新后的 bars；优先脚本 `update` + data-update 帧内节流；否则全量 `calculate` |
| 拖图、缩放、切 Tab 回看 | **禁止** 调 Python；也 **禁止** 为此再拉行情 |

缓存键建议：

`scriptHash + params + symbol + timeframe + barTimeRange`

键不匹配则整段作废。算完前继续画旧线，避免闪空。

---

## 7. SDK 与运行环境

| 项 | 第一版（P1） | 随后 |
| --- | --- | --- |
| SDK | 仓库内可 `pip install -e` 的包（如 `hivelogic`） | 正式 pip/wheel；设置内安装向导（见 [07](./07-Python基础设施.md)） |
| 解释器 | 开发机 / CI 的 venv；Electron 配置路径启动 | **用户自备**；设置内选择器；不合格则 Python 功能关闭；**不**捆绑 CPython |
| 依赖 | SDK + 轻量计算（可先 numpy/pandas） | 锁文件与向导安装同源 |
| 解释器选择器 / doctor | 不做（P1） | [07](./07-Python基础设施.md) 阶段 B |
| 重型模型（Torch 等） | 不做 | 用户自备环境；我们只检 SDK |

环境变量只用于应用根目录、数据目录、端口、工作区覆盖（如 `HIVELOGIC_WORKSPACE`），**不要**用 `PYTHONPATH` 偷注入 SDK。

样例与联调脚本放在仓内 [`workspace/indicators/`](../../workspace/indicators/)，随仓同步。

---

## 8. 与 TradeCanvas 的接线

- 用 `defineIndicator` 或 `IndicatorBase` 做 **桥接插件**：`calculate` / `update` 只返回缓存中的列，不发起网络/进程调用。
- 编排层负责：从 ChartWidget / DataSeries 取出 bars → 请求 Python → 写入缓存 → 触发 `replaceIndicator`（或等价刷新）。
- 新结果到达时用 `chart.replaceIndicator`（或等价 API）替换同 id 实例。
- 主图 / 副图、线颜色等优先来自脚本 `META`；不足时用适配器默认值。
- 图例齿轮设置对话框：`META.inputs` → TC `descriptor.inputs`；确认后 `indicatorChange(params)` → 编排层带新 inputs 调 Python 重算（已接通并验收）。
- 参数面板：`ParamsPanel` 读活实例同一套 `META.inputs`；可创建于**左栏 Dock**（`params`）；品牌菜单「打开参数面板」接通左栏（已验收）。

---

## 9. 分期

### P1 — 最小闭环 — **完成并验收（2026-12-09）**

1. ~~SDK 空包 + 进程 `ping` / health；状态栏「Python 运行中」。~~  
2. ~~Electron 主进程 spawn、崩溃重启策略、端口约定。~~  
3. ~~编排层：抽 `bars` → demo/Vegas 计算 → TS 桥接上图。~~（见 §12）  
4. ~~Monaco 保存 → 重算；失败写日志并可跳行。~~  
5. ~~拖图不打到 Python。~~（指纹去重；补史走 `historyLoad`）  
6. ~~收尾：去 canary；图例/replaceIndicator 体验；Vegas 样例。~~

### H1 — lookback 驱动补史 — **完成并验收（2026-12-09）**

对齐 TradingView：按**可见区 + 指标暖机**向 datafeed 要够多的 bars（`countBack` 思路），再计算；用户左拖只是补史的一种触发，不是唯一触发。

**目标模型：**

```text
META / inputs → lookback N
      ↓
图表数据层（TC + Adapter；将来可插 H2 本地库）
      ↓  bars.length ≥ N + 缓冲  或  明确 noData
编排层 → Python calculate → 序列缓存 → 桥接上图
缺史时：图例/状态提示，禁止整段 None 却无反馈
```

**交付与验收：**

1. ~~契约：`META.lookback` + `max(合并 int inputs)`；`resolve_lookback` / `/v1/meta`。~~  
2. ~~编排：`pythonReadMeta` → `ensureLookbackBars` → `calculate`。~~  
3. ~~`historyLimit` / `historyPageSize` 仅作分页窗口（1000）。~~  
4. ~~UX：日志 + 图例「历史不足 have/needed」。~~  
5. ~~冷启动 Vegas 576/676；周期 >1000 多页补史或到顶提示；拖图不无故打 Python。~~ **均已肉眼确认**

**明确不在 H1：** Python 直连交易所；本地 OHLC 落库（→ H2）。

### P2 — 热更新与增量 — **完成并验收（2026-12-09）**

1. ~~`fs.watch` 外部改文件与编辑器保存同一重算路径。~~（主进程 watch + 自写忽略）  
2. ~~末棒 `update` + data-update 帧内节流；桥接局部 `update`。~~  
3. ~~参数：齿轮 + 右侧面板均绑 `META.inputs` 并触发重绘。~~  
4. ~~报错定位 Monaco；`replaceIndicator` 保留窗格。~~  
5. ~~样例 demo / Vegas（含可选 `update`）。~~

### P3 — 打包 embedded 解释器 → **取消**

原「安装包自带 CPython」已取消（体积与二次分发；见 [07 §7](./07-Python基础设施.md)）。环境与 SDK 深化改为：

- **阶段 A**：SDK 契约校验 + `hivelogic.ta` 基库  
- **阶段 B**：解释器选择器 + 核心包安装向导 + doctor 门禁  

细节与验收以 [07-Python基础设施.md](./07-Python基础设施.md) 为准；本文 bars/脚本闭环契约不变。

### H2 — 本地 OHLC 缓存 / 行情中台（下一阶段优先）

- Adapter（或薄中台）按 `symbol × timeframe` 先读本地再打交易所；多图格共用同一份历史。  
- 加速、少限流、研究/回放预备；**输入契约不变**：编排层仍从「图表侧已加载 bars」推给 Python。  
- **不**替代 H1：本地不够时仍走同一套 lookback → 补史。

### 明确不做（本计划范围内）

- 完整 Pine 兼容、跨品种 `request.security`
- 策略回测、下单、持仓
- 在适配器热路径里同步调用 Python
- 用 Python 重写 TC 已有内置指标
- 指标进程为画线直连交易所或维护第二套 K 线缓存（与图表分叉）
- 把「本地行情中台 / 落库」绑进 P1/H1 指标闭环的唯一输入路径

---

## 10. 风险与坑

| 风险 | 应对 |
| --- | --- |
| 适配器 `calculate` 内 await 进程 | 禁止；只读缓存 |
| 只用数组下标对齐 | 以 bar time 为键；补史后校验 |
| Python 再订一份行情 | 禁止；bars 只来自图表编排层推送 |
| Python / TC 各算一套均线 | 共用逻辑用 Python；展示用 TC 内置时不要混比 |
| 第一版范围膨胀到策略/AI / 行情中台 | 慢通道与落库后置；画线先 H1，落库归 H2 |
| 用更大 `historyLimit` 冒充 lookback | 禁止当作终态；H1 必须把需求与分页窗口解耦 |
| 进程挂掉用户无感 | 状态栏 + 日志；图表降级为无该脚本线 |

---

## 11. 文档关系

| 文档 | 作用 |
| --- | --- |
| [../README.md](../README.md) | docs 目录索引 |
| [01-重启.md](./01-重启.md) | 产品共识（为何用 Python、双解释器、第一版范围） |
| [02-总体规划.md](./02-总体规划.md) | 总进度与里程碑；P1/P2/P3 状态以那里更新 |
| 本文（03） | Python 指标实现架构、契约、P1–P2 分期与验收 |
| [07-Python基础设施.md](./07-Python基础设施.md) | SDK / `ta` / 解释器选择与核心包向导（当前主线） |

---

## 12. 2026-12-08 联调关键修复（P1 画线闭环）

当日把「能算」推进到「能稳定画线」，并修掉拖图闪空与历史方向不延伸。关键点如下（历史记录；P1/H1/P2 已于 2026-12-09 验收关闭）。

### 12.1 环境与宿主

| 问题 | 处理 |
| --- | --- |
| Vite 绑在 `[::1]`，Electron 加载失败 / 黑屏 | `electron.vite.config.ts` 固定 `server.host: '127.0.0.1'` |
| `ChartWidgetGrid` 构造期 `onChartAdd` 读 `grid` 触发 TDZ，多图格卡在「图表加载中」 | 回调内不读构造中的 `grid`；host 提前注册；数据就绪后再绑 Python |

### 12.2 桥接插件与上图（为何只有蓝 EMA、没有黄线）

| 问题 | 处理 |
| --- | --- |
| 模块级 series 缓存在 HMR / 双模块副本下对不上，`calculate` 读空 | 序列挂在**插件实例**上（`setSeries`）；`livePlugins` WeakMap 按 chart+scriptId 复用同一实例 |
| `addIndicator` 后 `getIndicatorOutput` 仍空 | 注册后 `updateIndicator` + 必要时 `indicatorEngine.recalculateAll(indicatorBars())` 强制走 `calculate` |
| 对照验证 | 临时加内置 EMA(20) canary：蓝线证明 overlay 通路正常；黄线证明桥接通路 |
| 输出形态 | `IndicatorBase` + `writePoint` / `IndicatorValueMap`；`plots[].key` 与 Python `series` 键一致（如 `sma`） |
| 兜底 | 缓存对不齐时本地 SMA(20) 仍可画线，避免「完全空白」难诊断 |

**教训：** TradeCanvas 自定义指标必须是活的 `IndicatorPlugin` 实例；仅 `register` 不够，实例的 `calculate` 必须被引擎用**当前 indicator bars** 跑过，且返回的 `series`/`values` 都要按 plot key 填好。

### 12.3 实例生命周期与幽灵 setup

| 问题 | 处理 |
| --- | --- |
| `getIndicatorSetup()` 含布局 `unrestoredIndicators` 幽灵，日志出现多个 `demo_sma:tc_demo_sma_N` | 只认 `indicatorEngine.getActiveIndicators()`（或 `getIndicatorConfig` 非空）为活实例；清掉本 script 的 unrestored 幽灵 |
| 每次重算 remove+readd，拖图时黄线消失 | **原地** `setSeries` → `replaceIndicator` / `updateIndicator`，只保留一个活实例；禁止为刷新拆掉重建 |

### 12.4 计算时机（拖图 vs 补史）

| 触发 | 是否打 Python | 实现要点 |
| --- | --- | --- |
| 拖图 / 缩放 / 同 bars 的重复 `dataUpdate` | **否** | `barsFingerprint(length, first.time, last.time, last.close, volume)`；相同则直接 return |
| 向前补更早历史 | **是** | TC `prependBars` **不发** `dataUpdate`，只发 `historyLoad`；`GridChartPanel` 监听 `historyLoad`（读 `ev.payload`，`state==='loaded' && count>0`）→ `schedulePythonRecalculate('history-load')` |
| 保存脚本 / 切脚本 / 品种周期变更 | **是** | 既有 force 原因集合 |
| 冷启动 / 参数 lookback 大于已有 K 线 | **是** | **H1：** `/v1/meta` → effective lookback → `loadMoreHistory` 分页；不足则图例「历史不足」 |

**教训：** 补史与「盘中 dataUpdate」不是同一事件。Vegas 长周期曾因默认窗口 < lookback 静默空白；H1 把需求与分页窗口解耦（见 §9 · H1）。

### 12.5 对齐规则（引擎重算时）

桥接 `calculate` 收到的 bars 可能是全量 series，也可能是非 time-aligned 时的 display 窗口：

1. 首尾 time + 长度一致 → 按下标用缓存  
2. 否则按 **归一化 bar time** 映射  
3. 仍无命中 → 本地 SMA 兜底（仅诊断 / 保底可见）

桥接 `update()`：对齐时从 `from` 局部重写；不对齐则全量 `calculate`。Python 侧可选脚本 `update`（P2 已通）。

### 12.6 关键代码位置

| 路径 | 职责 |
| --- | --- |
| `client/src/renderer/src/python/orchestrator.ts` | 抽 bars、调主进程 calculate、指纹去重、活实例维护、上图 |
| `client/src/renderer/src/python/bridgeIndicator.ts` | `PythonBridgeIndicator`：实例序列、`calculate`/`update`、时间对齐 |
| `client/src/renderer/src/python/seriesCache.ts` | 缓存与 time 归一化 |
| `client/src/renderer/src/components/GridChartPanel.vue` | `dataUpdate` + `historyLoad` 钩子、host 注册、TDZ 规避 |
| `client/electron.vite.config.ts` | Vite `127.0.0.1` |
| `workspace/indicators/demo.py` | P1 样例 SMA |
| `python/hivelogic/` | SDK + FastAPI server |

### 12.7 验收快照（2026-12-09 用户确认）

- [x] Python 进程可启动；状态栏运行中  
- [x] demo / Vegas 上图；冷启动 576/676 可用（H1）  
- [x] 拖图 / 缩放不无故打 Python；补史走 `historyLoad`  
- [x] 报错跳 Monaco；日志行可点  
- [x] `fs.watch` 外部改文件自动重算  
- [x] 周期调到 >1000：多页补史或「历史不足」提示  
- [x] 齿轮 / 参数面板改参触发重绘（面板现位于左栏 Dock）  
- [x] 脚本 `update` + data-update 帧节流  
- [ ] ~~P3 embedded~~ — **取消**（见 [07](./07-Python基础设施.md)）  
- [ ] H2 本地 OHLC / 行情中台 — **下一阶段优先**（见 [05](./05-未完成清单.md)）

---

变更记录：

- 2026-12-06：初稿；将架构讨论落实为 P1–P3 开发计划。
- 2026-12-06：归入 `docs/implementation/`，并重编号为 03；与同目录重启/总体规划交叉链接。
- 2026-12-08：补充 bars 所有权与推送契约；明确图表侧为唯一行情真相源，Python 不另拉 K 线；区分「行情中台」与指标输入路径。
- 2026-12-08：P1 开始落地——`python/hivelogic` SDK + server、Electron spawn/IPC、编排推 bars、桥接指标上图、Monaco 保存重算。
- 2026-12-08（晚）：联调修复写入 §12——IPv4/TDZ、实例级桥接与强制重算、活实例/幽灵 setup、指纹去重与 `historyLoad` 补史；P1 画线闭环基本打通，细节待续。
- 2026-12-09：Vegas 长周期暴露「默认窗口 < lookback」；权宜抬高 `historyLimit` 并粗补史。新增分期 **H1**（lookback 驱动补史，对齐 TV）与后置 **H2**（本地 OHLC）；见 §9 · H1，总体规划里程碑同步。
- 2026-12-09（H1 骨架）：`META.lookback`、`resolve_lookback`、`POST /v1/meta`、IPC `pythonReadMeta`、编排 ensure 分页、图例「历史不足」；Vegas/demo 声明 lookback。
- 2026-12-09（P1 收尾 + P2）：移除 canary；诊断 reveal Monaco + 可点日志；`fs.watch` 指标目录；脚本 `update` + data-update 帧节流；右侧 ParamsPanel 绑活实例 META.inputs。
- 2026-12-09（验收关闭）：用户确认 Monaco 跳行、fs.watch、>1000 补史、拖图不重算、参数面板均通过；P1/H1/P2 标为完成并验收。  
- 2026-12-13：SDK 深化 / 环境管理器规格迁至 [07](./07-Python基础设施.md)；本文保留指标闭环为已验收基线。  
- 2026-12-13：取消 P3 embedded；解释器改用户自备 + 选择器/向导/门禁。
