# Python 指标运行时开发计划

日期：2026-12-06（Asia/Shanghai）  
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
2. **中间层 = 缓存序列 + 薄 TS 适配器。**  
   适配器对 TC 表现为普通自定义指标，但只读已算好的、按 bar time 对齐的 series。
3. **内置指标继续用 TradeCanvas。**  
   EMA / 布林 / RSI 等库已有的，不在 Python 里重写，避免数值对不齐。
4. **Python 只做自有体系与共用逻辑。**  
   与策略、研究、AI 共用的指标走 Python；第一版不做完整 Pine（无 `request.security`、无复杂绘图对象）。
5. **进程隔离。**  
   Python 崩溃不得拖垮看盘；界面与行情在 Electron / TC 侧保持可用。

---

## 3. 架构

```text
Monaco / 工作区 indicators/*.py
        │  保存 · 参数变更 · 新K / tick · 向前补史
        ▼
Electron 主进程（spawn + 看护）
        ▼
Python 进程（SDK + FastAPI / WebSocket）
        │  META + 按 time 对齐的 series + diagnostics
        ▼
TS 适配器（假 Indicator / defineIndicator 或 IndicatorBase）
        │  读缓存 → 交给 TC 画线 / replaceIndicator
        ▼
TradeCanvas ChartWidget
        ▲
拖图 · 缩放 · 回看：只读缓存，零重算
```

通信：本机 WebSocket（或等价 IPC）即可；请求带 `requestId`，响应带回 `series` 与 `diagnostics`。

---

## 4. 脚本契约（第一版）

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
    """返回与 bars 等长的序列；无值处用 None。"""
    # bars: 含 time/open/high/low/close/volume 的列或行约定由 SDK 定稿
    return {"sma": [...]}
```

进程侧职责：

- 加载 / reload 模块，校验 `META` 与 `calculate`
- 调用计算，将异常映射为「文件 + 行号 + 消息」
- （可选，P2）支持 `update(bars, inputs, prev, from_index)` 做末段增量

**对齐规则：** 序列按下标与传入的 `bars` 对齐，并以 **bar time** 作为缓存失效与补史后的对齐键；禁止只靠「假定下标永不变」。

---

## 5. 计算时机与缓存

| 触发 | 动作 |
| --- | --- |
| 首次挂上指标 | 全量 `calculate` → 写缓存 → 适配器上图 |
| 改参数 / 保存脚本 / 外部改文件 | reload → 全量重算 → `replaceIndicator`（同 id，尽量保留窗格与样式） |
| 向前补更早历史 | 缓存作废或按新 time 范围全量重算（递归类指标通常必须整段） |
| 新 tick / 当前 K 更新 | P1 可全量或只重算末段；P2 优先 `update` + 帧内节流 |
| 拖图、缩放、切 Tab 回看 | **禁止** 调 Python |

缓存键建议：

`scriptHash + params + symbol + timeframe + barTimeRange`

键不匹配则整段作废。算完前继续画旧线，避免闪空。

---

## 6. SDK 与运行环境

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

## 7. 与 TradeCanvas 的接线

- 用 `defineIndicator` 或 `IndicatorBase` 做 **桥接插件**：`calculate` / `update` 只返回缓存中的列，不发起网络/进程调用。
- 新结果到达时用 `chart.replaceIndicator`（或等价 API）替换同 id 实例。
- 主图 / 副图、线颜色等优先来自脚本 `META`；不足时用适配器默认值。
- 右侧参数面板（P1 后半或 P2）：读 `META.inputs`，变更后触发重算。

---

## 8. 分期

### P1 — 最小闭环（当前下一步）

1. SDK 空包 + 进程 `ping` / health；状态栏「Python 运行中」。
2. Electron 主进程 spawn、崩溃重启策略（简单即可）、端口约定。
3. 固定样例：`workspace/indicators/demo.py`（或 SMA）全量计算 → TS 适配器上图。
4. Monaco 保存 → 请求重算；失败写入底部日志。
5. 断言：拖图不打到 Python（可用日志计数或测试钩子验收）。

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

---

## 9. 风险与坑

| 风险 | 应对 |
| --- | --- |
| 适配器 `calculate` 内 await 进程 | 禁止；只读缓存 |
| 只用数组下标对齐 | 以 bar time 为键；补史后校验 |
| Python / TC 各算一套均线 | 共用逻辑用 Python；展示用 TC 内置时不要混比 |
| 第一版范围膨胀到策略/AI | 慢通道后置；P1 只画线 |
| 进程挂掉用户无感 | 状态栏 + 日志；图表降级为无该脚本线 |

---

## 10. 文档关系

| 文档 | 作用 |
| --- | --- |
| [../README.md](../README.md) | docs 目录索引 |
| [01-重启.md](./01-重启.md) | 产品共识（为何用 Python、双解释器、第一版范围） |
| [02-总体规划.md](./02-总体规划.md) | 总进度与里程碑；P1/P2/P3 状态以那里更新 |
| 本文（03） | Python 指标实现架构、契约、分期与验收 |

---

变更记录：

- 2026-12-06：初稿；将架构讨论落实为 P1–P3 开发计划。
- 2026-12-06：归入 `docs/implementation/`，并重编号为 03；与同目录重启/总体规划交叉链接。
