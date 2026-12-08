# Python 指标运行时开发计划

日期：2026-12-08（Asia/Shanghai）  
依据：[01-重启.md](./01-重启.md) §2–§3、§6、§9；进度汇总见 [02-总体规划.md](./02-总体规划.md)。

本文把「图表只负责画、Python 只负责算」落实为可执行的架构、契约、分期与验收标准。产品边界变更仍以重启文档为准。

---

## 1. 目标与验收

**验收句：** 在工作区里改 Python 指标脚本，图上立刻看到对齐的线。

P1 最小成功标准：

- Electron 能启动并看护独立 Python 进程；状态栏显示运行中 / 已停止。
- `workspace/indicators/` 下至少一个样例（如 SMA / Vegas）经进程计算后画上 TradeCanvas。
- 拖图、缩放、回看 **不** 触发 Python 重算。
- Monaco 保存后触发重算；脚本异常能回到日志（最好带文件与行号）。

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

进程侧职责：

- 加载 / reload 模块，校验 `META` 与 `calculate`
- 调用计算，将异常映射为「文件 + 行号 + 消息」
- （可选，P2）支持 `update(bars, inputs, prev, from_index)` 做末段增量

**对齐规则：** 序列按下标与传入的 `bars` 对齐，并以 **bar time** 作为缓存失效与补史后的对齐键；禁止只靠「假定下标永不变」。

---

## 6. 计算时机与缓存

| 触发 | 动作 |
| --- | --- |
| 首次挂上指标 | 从图表抽出当前 `bars` → 全量 `calculate` → 写缓存 → 适配器上图 |
| 改参数 / 保存脚本 / 外部改文件 | reload → 用**当前图上** bars 全量重算 → `replaceIndicator`（同 id，尽量保留窗格与样式） |
| 向前补更早历史 | 图表侧 bars 变长后，缓存作废或按新 time 范围全量重算（递归类指标通常必须整段） |
| 新 tick / 当前 K 更新 | 编排层带上更新后的 bars（或末段）；P1 可全量或只重算末段；P2 优先 `update` + 帧内节流 |
| 拖图、缩放、切 Tab 回看 | **禁止** 调 Python；也 **禁止** 为此再拉行情 |

缓存键建议：

`scriptHash + params + symbol + timeframe + barTimeRange`

键不匹配则整段作废。算完前继续画旧线，避免闪空。

---

## 7. SDK 与运行环境

| 项 | 第一版（P1） | 随后 |
| --- | --- | --- |
| SDK | 仓库内可 `pip install -e` 的包（如 `hivelogic`） | 随安装包装入 embedded |
| 解释器 | 开发机 / CI 的 venv；Electron 配置路径启动 | 自带 embedded CPython（重启 §6） |
| 依赖 | SDK + 轻量计算（可先 numpy/pandas） | 锁文件与打包环境一致 |
| 外置解释器选择器 | 不做 | 重启 §10 后置 |
| 重型模型（Torch 等） | 不做 | 独立「慢通道」：收盘或手动跑，结果当静态序列贴图 |

环境变量只用于应用根目录、数据目录、端口、工作区覆盖（如 `HIVELOGIC_WORKSPACE`），**不要**用 `PYTHONPATH` 偷注入 SDK。

样例与联调脚本放在仓内 [`workspace/indicators/`](../../workspace/indicators/)，随仓同步。

---

## 8. 与 TradeCanvas 的接线

- 用 `defineIndicator` 或 `IndicatorBase` 做 **桥接插件**：`calculate` / `update` 只返回缓存中的列，不发起网络/进程调用。
- 编排层负责：从 ChartWidget / DataSeries 取出 bars → 请求 Python → 写入缓存 → 触发 `replaceIndicator`（或等价刷新）。
- 新结果到达时用 `chart.replaceIndicator`（或等价 API）替换同 id 实例。
- 主图 / 副图、线颜色等优先来自脚本 `META`；不足时用适配器默认值。
- 右侧参数面板（P1 后半或 P2）：读 `META.inputs`，变更后触发重算。

---

## 9. 分期

### P1 — 最小闭环（基本打通，待细节打磨）

1. ~~SDK 空包 + 进程 `ping` / health；状态栏「Python 运行中」。~~ **已完成**
2. ~~Electron 主进程 spawn、崩溃重启策略（简单即可）、端口约定。~~ **已完成**
3. ~~编排层：从当前图抽出 `bars` → 固定样例 `workspace/indicators/demo.py` 全量计算 → TS 适配器上图。~~ **已完成**（见 §12）
4. ~~Monaco 保存 → 请求重算；失败写入底部日志。~~ **已完成**（基础路径）
5. ~~断言：拖图不打到 Python。~~ **已完成**（bars 指纹去重；补史走 `historyLoad` 才重算）

**明日起可打磨的细节（仍属 P1 收尾 / 切入 P2）：**

- 去掉或可选化对照用内置 EMA canary
- 参数面板读 `META.inputs` 并驱动重算
- 报错跳转到 Monaco 行号
- 末棒增量 `update` + 帧内节流（少打全量 Python）
- `replaceIndicator` 后样式 / 图例体验再压一遍
- 第二个真样例（如 Vegas）做肉眼与数值对照

### P2 — 热更新与增量

1. `fs.watch` 外部改文件与编辑器保存走同一重算路径。
2. 末棒 `update` + 帧内节流；补史失效策略打磨。
3. 参数面板绑定 `META.inputs`。
4. 报错定位到 Monaco 行号；`replaceIndicator` 保留窗格体验。
5. 再补一个「真」样例（如 Vegas），用于肉眼与数值验收。

### P3 — 打包运行时

1. 随安装包提供 embedded 解释器与锁死依赖。
2. 看护、升级与（macOS）签名公证。
3. 外置解释器选择器仍可更后。

### 明确不做（本计划范围内）

- 完整 Pine 兼容、跨品种 `request.security`
- 策略回测、下单、持仓
- 在适配器热路径里同步调用 Python
- 用 Python 重写 TC 已有内置指标
- 指标进程为画线直连交易所或维护第二套 K 线缓存（与图表分叉）
- 把「本地行情中台 / 落库」绑进 P1 指标闭环的输入路径

---

## 10. 风险与坑

| 风险 | 应对 |
| --- | --- |
| 适配器 `calculate` 内 await 进程 | 禁止；只读缓存 |
| 只用数组下标对齐 | 以 bar time 为键；补史后校验 |
| Python 再订一份行情 | 禁止；bars 只来自图表编排层推送 |
| Python / TC 各算一套均线 | 共用逻辑用 Python；展示用 TC 内置时不要混比 |
| 第一版范围膨胀到策略/AI / 行情中台 | 慢通道与落库后置；P1 只画线 |
| 进程挂掉用户无感 | 状态栏 + 日志；图表降级为无该脚本线 |

---

## 11. 文档关系

| 文档 | 作用 |
| --- | --- |
| [../README.md](../README.md) | docs 目录索引 |
| [01-重启.md](./01-重启.md) | 产品共识（为何用 Python、双解释器、第一版范围） |
| [02-总体规划.md](./02-总体规划.md) | 总进度与里程碑；P1/P2/P3 状态以那里更新 |
| 本文（03） | Python 指标实现架构、契约、分期与验收 |

---

## 12. 2026-12-08 联调关键修复（P1 画线闭环）

当日把「能算」推进到「能稳定画线」，并修掉拖图闪空与历史方向不延伸。关键点如下，便于明日打磨时对照。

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
| 向前补更早历史 | **是** | TC `prependBars` **不发** `dataUpdate`，只发 `historyLoad`；`GridChartPanel` 监听 `historyLoad`（`state==='loaded' && count>0`）→ `schedulePythonRecalculate('history-load')` |
| 保存脚本 / 切脚本 / 品种周期变更 | **是** | 既有 force 原因集合 |

**教训：** 补史与「盘中 dataUpdate」不是同一事件；P1 验收「拖图不重算」时，必须把「向左加载历史后的重算」单独接上，否则黄线停在初始 `historyLimit`（当前 500）左端。

### 12.5 对齐规则（引擎重算时）

桥接 `calculate` 收到的 bars 可能是全量 series，也可能是非 time-aligned 时的 display 窗口：

1. 首尾 time + 长度一致 → 按下标用缓存  
2. 否则按 **归一化 bar time** 映射  
3. 仍无命中 → 本地 SMA 兜底（仅诊断 / 保底可见）

`update()` 走同一套全量映射（P1 安全；P2 再做真增量）。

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

### 12.7 当前验收快照（2026-12-08 晚）

- [x] Python 进程可启动；状态栏运行中  
- [x] `demo_sma` 黄线与内置 EMA 蓝线同时可见  
- [x] 拖图 / 缩放黄线不消失，且不无故增加 `calculateCount`  
- [x] 向历史方向拖动并加载更多 K 线后，黄线随 `history-load` 向左延伸  
- [ ] 参数面板 / 去 canary / 报错跳转 / Vegas 样例 — **明日细节**

---

变更记录：

- 2026-12-06：初稿；将架构讨论落实为 P1–P3 开发计划。
- 2026-12-06：归入 `docs/implementation/`，并重编号为 03；与同目录重启/总体规划交叉链接。
- 2026-12-08：补充 bars 所有权与推送契约；明确图表侧为唯一行情真相源，Python 不另拉 K 线；区分「行情中台」与指标输入路径。
- 2026-12-08：P1 开始落地——`python/hivelogic` SDK + server、Electron spawn/IPC、编排推 bars、桥接指标上图、Monaco 保存重算。
- 2026-12-08（晚）：联调修复写入 §12——IPv4/TDZ、实例级桥接与强制重算、活实例/幽灵 setup、指纹去重与 `historyLoad` 补史；P1 画线闭环基本打通，细节待续。
