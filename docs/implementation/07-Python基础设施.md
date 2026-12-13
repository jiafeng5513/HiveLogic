# Python 基础设施深化（SDK / 基库 / 环境管理）

日期：2026-12-13（Asia/Shanghai）  
依据：[01-重启.md](./01-重启.md) §6（运行环境，2026-12-13 修订）、[03-Python指标运行时.md](./03-Python指标运行时.md)（P1–P2 指标闭环）、产品侧目标（契约模版、类 STL 基库、环境管理器）。  
进度汇总见 [02-总体规划.md](./02-总体规划.md)；未完成项见 [05-未完成清单.md](./05-未完成清单.md)。

**状态：** 阶段 A / B **编码进行中**（2026-12-13）：`python/` 已更名为 `sdk/`；契约 / `ta` / doctor / 设置页环境管理已落地初版。

---

## 1. 目标与验收

把 `hivelogic` 从「轻量加载器 + FastAPI」提升为可依赖的基础设施：脚本契约可校验、常用指标可复用、客户端能选择解释器并安装/升级核心包。

### 环境产品口径（2026-12-13 拍板）

1. **不做任何 Python 解释器的二次分发**（安装包不捆绑 CPython；也不下载/嵌入官方发行版）。  
2. 设置里提供：**解释器选择器** + **安装/升级 `hivelogic` 核心包的向导**。  
3. **门禁：** 未选择版本合适的解释器，或所选环境未安装合格的 `hivelogic`（及 runtime 所需依赖）时，**所有 Python 相关功能不可运行**（不 spawn 指标进程、不算脚本、不上 Python 线）；图表与其余客户端功能照常。  
4. 我们分发的是 **SDK（pip 包 / wheel）与客户端**，不是解释器。

### 阶段 A+B 验收句

1. Vegas 通过 `hivelogic.ta.ema` 上图，行为与现网一致。  
2. 故意破坏 META 的脚本 → 日志/诊断可读，且不拖垮进程。  
3. 有 `sdk/.venv` 则自动选中；无则提示无环境并引导设置页；doctor 不通过时 Python 功能全关；向导安装/升级核心包（及一键创建 venv）后可变绿并可算指标。  
4. 仍禁止 `PYTHONPATH` 注入；安装只进虚拟环境。对系统/全局 Python：**警告并禁止安装**（仍可选中做 doctor；可用作创建 venv 的 base；见 §6.3）。  
5. 阶段 A 的 `ta` 仅含验证用基础件（见 §5.4），不以十大成品指标 API 为交付目标。

---

## 2. 背景与现状

| 能力 | 现状（P1/H1/P2 已验收） | 本主线要补的 |
| --- | --- | --- |
| 脚本契约 | 约定式 `META` + `calculate` / 可选 `update`；runtime 仅检查 `calculate` 可调用 | schema 校验、Protocol、可选 helper、返回形态抽检 |
| 基库 | Vegas 内联 `_ema`；包内无 `ta` | `hivelogic.ta`（SMA/EMA/…）+ numpy；对外自有 API，算法可参考开源但不暴露第三方品牌 |
| 策略 | `workspace/strategies/` 占位 + 列表 UI | Protocol 桩 + 校验入口；**不接图表/回测** |
| 环境 | 仓内 `.venv` + 失败时自动 `pip install -e`；单路径发现 | doctor、解释器选择器、安装向导、**未就绪则禁用 Python 功能** |
| 解释器分发 | 无 | **明确不做**（取消原 P3 embedded） |
| C++ / 原生 | 无 | **明确后置** |

与 PyCharm 的异同：同样由用户指定解释器、不自带 CPython；不同点是用户脚本与指标进程都依赖我们的核心包，故必须有 **doctor + 安装向导 + 功能门禁**，而不能假定「有 Python 就能跑」。

关键代码落点（现状）：

| 路径 | 职责 |
| --- | --- |
| `sdk/hivelogic/runtime.py` | 加载脚本、META、calculate/update |
| `sdk/hivelogic/server.py` | FastAPI `/health` `/v1/meta` `/v1/calculate` |
| `client/src/main/pythonRuntime.ts` | 发现 `sdk/` 包根、venv、spawn、看护 |
| `workspace/indicators/demo.py` / `vegas.py` | 样例脚本 |

---

## 3. 设计原则

1. **契约校验，不强制继承。** 保持 `META` + 函数形态；用 TypedDict / Protocol + 加载时 schema，而不是强制 `class MyIndicator(IndicatorBase)`。  
2. **展示用 TC 内置，组合用 Python 基库。** 图上点选的 EMA 等仍归 TradeCanvas；自定义指标/策略里组合均线走 `from hivelogic.ta import ema`。二者不要混比数值。  
3. **正式 pip 包，禁止 PYTHONPATH 偷注入。**  
4. **Runtime 与脚本共用用户选定的同一解释器。** 降低双 env 复杂度。  
5. **不二次分发解释器；Python 能力可降级关闭。** 客户端与行情不依赖 Python 进程存活。  
6. **预埋钩子走白名单。** 如 `META.hooks` 或模块级 `on_param_change`；禁止任意反射调用。  
7. **`hivelogic.ta` 对外自控。** 阶段 A 以自研 NumPy 薄实现钉语义；可借鉴开源算法作参考/对照，不把 `pandas-ta` / `TA-Lib` 等作为用户可见依赖。

---

## 4. 架构

```text
  客户端（Electron）
    设置：解释器选择器 · 核心包安装向导 · doctor 状态
    pythonRuntime：仅在「环境合格」时 spawn
           │
           │ 用户自备的解释器（venv / uv / conda / 本机 Python）
           ▼
    hivelogic SDK（pip 安装进该环境）
      meta 校验 · ta 基库 · doctor · server
           │
           ▼
    工作区 indicators/*.py
    （strategies 仅契约桩）

  环境不合格 → 不 spawn → 所有 Python 功能不可用；图表仍可用
```

```mermaid
flowchart LR
  subgraph sdk [SDK层]
    Contract[META契约校验]
    TA[hivelogic.ta]
    Probe[hivelogic doctor]
  end
  subgraph env [环境层用户自备]
    Selector[解释器选择器]
    Check[能力检查]
    Install[核心包安装向导]
  end
  subgraph client [客户端]
    Gate[Python功能门禁]
    Runtime[pythonRuntime看护]
    EnvUI[设置页]
  end
  Selector --> Check
  Probe --> Check
  Check --> Gate
  Gate -->|合格| Runtime
  Install --> Selector
  Contract --> Runtime
  TA --> Contract
  EnvUI --> Selector
  EnvUI --> Install
```

---

## 5. 阶段 A — SDK 契约与基库

**目标：** 用户脚本 `from hivelogic import …` / `from hivelogic.ta import ema` 成为正式 API；加载失败有清晰 diagnostics。

### 5.1 仓库目录与包结构

**包根目录命名（2026-12-13）：** 仓内顶层由现有 `python/` **更名为 `sdk/`**。  
理由：该树是可 `pip install -e` 的核心包源码，不是解释器；与「不二次分发 Python」、设置里选择解释器的产品口径一致，也避免和 `client/.../python/`（TS 编排层）混淆。

```text
HiveLogic/
├── sdk/                             # 原 python/；唯一 SDK 包根
│   ├── pyproject.toml               # name = hivelogic（PyPI/import 名不变）
│   ├── README.md
│   ├── uv.lock                      # 或 requirements.lock（稍后）
│   ├── .venv/                       # gitignore；开发默认解释器
│   ├── hivelogic/                   # import hivelogic
│   │   ├── __init__.py
│   │   ├── meta.py
│   │   ├── protocol.py
│   │   ├── helpers.py
│   │   ├── doctor.py
│   │   ├── runtime.py
│   │   ├── server.py
│   │   └── ta/
│   └── tests/
├── workspace/indicators|strategies/ # 用户/样例脚本（非包代码）
└── client/                          # 发现 sdk/、选择器、spawn
```

| 模块 | 职责 |
| --- | --- |
| `sdk/hivelogic/meta.py` | META schema 校验（placement、inputs kind、plots、fills、hooks） |
| `sdk/hivelogic/protocol.py` | `IndicatorProtocol` / `StrategyProtocol`（文档与类型用；不强制继承） |
| `sdk/hivelogic/helpers.py` | 可选 `@indicator` / 薄 helper（lookback、series 对齐）；非硬门槛 |
| `sdk/hivelogic/ta/` | `sma` / `ema` / `rma` / `rsi` / `atr` / `bollinger` 等 |
| `sdk/hivelogic/runtime.py` | 接入 META 校验 + calculate 返回长度/缺 key 抽检 |
| `sdk/hivelogic/doctor.py` | `python -m hivelogic.doctor` |

**编码时迁移：** 目录 `python/` → `sdk/`；`pythonRuntime.ts` 的包根发现改为查找 `sdk/pyproject.toml`；`HIVELOGIC_PYTHON_ROOT` 语义改为指向 SDK 包根（可保留旧变量名作别名）；文档与 README 同步。**import 名与 PyPI 名仍为 `hivelogic`，不改为 `sdk`。**

### 5.2 指标契约（延续 03，强化校验）

用户脚本保持：

```python
META = {
    "id": "demo_sma",
    "name": "Demo SMA",
    "placement": "overlay",  # overlay | panel
    "lookback": 20,
    "inputs": {
        "length": {"default": 20, "kind": "int", "min": 1, "label": "Length"},
    },
    "plots": [{"key": "sma", "title": "SMA"}],
    # 可选：hooks 白名单，如 ["on_param_change"]
}

def calculate(bars, inputs):
    ...
    return {"sma": [...]}  # 与 bars 等长；暖机用 None

def update(bars, inputs, prev, from_index):  # 可选
    ...
```

加载时硬错误（返回 diagnostics，不拖垮进程）示例：

- `calculate` 缺失或不可调用  
- `META.placement` / `inputs[].kind` 非法  
- `plots` 缺 `key` 或重复  
- `fills.between` 引用未知 plot key  
- 返回 series 长度 ≠ `len(bars)`，或缺少 META.plots 声明的 key  

### 5.3 策略契约（仅定接口）

- `StrategyProtocol`：`META` + 建议入口如 `evaluate` / `on_bars`（定稿时写进 protocol 模块注释）。  
- 提供空校验入口；**不接编排层、不接回测、不接下单**。  
- 与指标共享 `hivelogic.ta`，**不要**混用同一个 `calculate` 语义。

### 5.4 `hivelogic.ta` 语义与阶段 A 范围

| 约定 | 说明 |
| --- | --- |
| 输入 | `Sequence[float]`（或 OHLC 相关函数的多列） |
| 输出 | 与输入等长的 `list[float \| None]`；暖机段为 `None` |
| EMA seed | 与现网 Vegas 一致：**前 `period` 根 SMA 作种子**，再递推（TradingView 风格）；单测钉死 |
| 依赖 | `pyproject.toml` 增加 `numpy`；本阶段 **不做** C++/pybind |
| 开源 | 可参考算法与测试对照；**不**把第三方 TA 库作为用户脚本依赖 |

**阶段 A 不做「十大成品指标」全集**，只做**方案验证所需的基础件**：覆盖实现最常用约 10 个技术指标时会反复用到的积木。成品指标（完整 RSI/MACD 面板等）由样例或后续迭代用这些积木组合，不在 A 堆 API 表面。

常用指标 → 所需基础能力（阶段 A 对齐此表）：

| 常见成品 | 主要依赖的基础件 |
| --- | --- |
| SMA | `sma` |
| EMA / MACD | `ema` |
| RSI / ATR / Wilder 系 | `rma`（Wilder 平滑） |
| Bollinger | `sma` + `stdev` |
| Stochastic / 突破类 | `highest` / `lowest`（滚动极值） |
| ATR / 真实波幅 | `true_range`（需 high/low/close） |
| 动量差、变化率 | `change`（或等价 diff） |
| （可选薄封装） | `sma`/`ema` 已覆盖多数均线衍生 |

**阶段 A 必做基础件（建议钉死）：**  
`sma` · `ema` · `rma` · `stdev` · `highest` · `lowest` · `true_range` · `change`  

**阶段 A 不做：** 完整 `rsi`/`macd`/`bollinger`/`atr` 等成品函数（可在单测或注释里示范「如何用积木拼」；正式导出放到验证通过后的小迭代）。

样例迁移：`workspace/indicators/vegas.py` 改为 `from hivelogic.ta import ema`；demo 可改用 `sma`。

### 5.5 测试与锁文件

- 单测：EMA seed、SMA、非法 META、series 长度校验、lookback；基础件暖机长度。  
- 锁文件起步：`uv.lock` 或 `requirements.lock`（与安装向导同源，用于可复现安装核心包）。  

### 5.6 阶段 A 交付清单

- [x] `meta` / `protocol` / `helpers` / 上表基础件 `ta` 落地并接入 runtime  
- [x] numpy 依赖 + 单测通过（`pytest` 9 passed）  
- [x] Vegas / demo 改用基库  
- [x] `sdk/README.md` 补充 import 示例  
- [x] 仓内 `python/` → `sdk/`

---

## 6. 阶段 B — 环境管理（主路径）

**目标：** 设置内完成「选解释器 → 检查 → 安装核心包」；不合格则 Python 功能全关。

### 6.1 能力检查「可用」最低标准

同时满足才算 **合格环境**（`doctor.ok == true`）：

1. 用户已在设置中**选定**解释器可执行文件  
2. Python `>=3.11`（与 `pyproject` 一致；建议 3.12+）  
3. `import hivelogic` 成功且 `hivelogic.__version__ >=` 客户端要求的最低版本  
4. 关键依赖可 import（本阶段：`numpy`；跑指标进程还须 FastAPI/uvicorn 等 runtime 依赖）  
5. （可选）架构匹配：arm64 / x86_64  

任一失败 → **不合格** → 不 spawn、不算指标、相关 UI 显示需配置环境。

### 6.2 `python -m hivelogic.doctor`

输出 JSON（字段名定稿时可微调），供 Electron 解析，例如：

```json
{
  "ok": false,
  "python": "3.12.8",
  "executable": "/path/to/python",
  "sdkVersion": null,
  "minSdkRequired": "0.2.0",
  "numpy": false,
  "runtimeDeps": false,
  "arch": "arm64",
  "errors": ["hivelogic_not_installed"]
}
```

### 6.3 Electron（`pythonRuntime` 扩展）

| 能力 | 说明 |
| --- | --- |
| 选择 / 默认 | **若 `sdk/.venv` 已存在**：启动时**自动选中**该解释器（开发与本机有仓内 venv 时省事）。**若不存在**（且用户未另行选定合格解释器）：视为**无 Python 环境**——不 spawn；状态栏/提示引导用户打开**设置 → Python 环境管理**；**不**静默用系统 `python3` 顶上 |
| 探测 | 对**当前选定**解释器跑 `doctor` |
| 安装向导 | 在选定 **venv** 中安装/升级 `hivelogic`（及依赖）。**分发策略（2026-12-13）：** 开发阶段尽量省事——向导默认 `pip install -e <仓内 sdk/>`；**正式发布后**走 **PyPI**（钉版本与 `minSdkRequired` 对齐） |
| 一键创建 venv | 设置「Python 环境」提供：**一键创建 venv**（用户指定或选用本机某个 **base** 解释器 → 在约定路径创建虚拟环境，开发默认建议 `sdk/.venv`；可另选工作区/用户目录）。创建成功后自动选中，并可衔接触发核心包安装。**禁止**把系统 Python 本身当作安装目标（见下） |
| 门禁 | `startPythonRuntime` / calculate / 编排层：doctor 不合格则直接失败或 no-op，并提示去设置 |
| 持久化 | 选定解释器绝对路径 → `.hivelogic/local.json`（本机）；SDK 版本要求可进 `workspace.json`（可选） |
| 禁令 | **禁止**二次分发/捆绑/下载嵌入 CPython；**禁止** `PYTHONPATH` 注入 |
| 系统 Python | **可选择**系统解释器并跑 doctor；**禁止**向其中安装/升级核心包。向导须先**警告**再**拒绝安装**。一键创建 venv 时允许**用**系统 Python 作 *base* 去生成新 venv，但不在系统前缀里 `pip install`。判定启发式：存在 `pyvenv.cfg` / 典型 venv·conda 路径则视为虚拟环境，否则视为系统/全局（细规则实现时钉死） |

收敛目标：**自动选中已有 `sdk/.venv` + 设置内向导（创建 venv / 安装包）**；无 venv 时只引导、不偷偷用系统解释器跑指标。

### 6.4 UI（设置）

- 设置 Tab：「Python 环境」区块（可顺带覆盖原 M5 占位的一部分）。  
- **解释器选择器**：浏览 / 下拉已发现路径 / 显示当前选定。  
- **状态**：doctor 摘要（版本、SDK、缺失项）；绿 = 合格，红 = 不可用。无环境时明确文案并链到本页。  
- **一键创建 venv**：选 base 解释器 → 创建 → 自动选中。  
- **安装向导**：一键安装或升级核心包；展示进度与错误。若当前为系统/全局解释器：先警告，再禁用安装 / 拒绝执行，并提示先「一键创建 venv」或改选已有 venv。  
- 状态栏可显示简略「Python：未配置 / 不可用 / 运行中」，点进设置。

### 6.5 「所有 Python 相关功能」门禁范围

不合格时禁用（非穷尽，落地时对照实现）：

- 启动/看护指标 FastAPI 进程  
- 挂载/重算工作区 Python 指标、参数变更触发的 Python 计算  
- 依赖进程的 meta / lookback 补史链路中的 Python 段  

仍可用：TradeCanvas 内置指标、行情、布局、编辑器打开 `.py` 文件（编辑不等于运行）。

### 6.6 阶段 B 交付清单

- [x] `hivelogic.doctor` CLI + JSON  
- [x] IPC：选解释器 / doctor / 安装升级 / **一键创建 venv** / 持久化（userData `python-env.json`）  
- [x] 设置页选择器 + 创建 venv + 安装向导 + 状态；状态栏可点进设置  
- [x] 启动：存在 `sdk/.venv` 则自动选中；否则不默默用系统 Python  
- [x] 门禁：doctor 不合格时不 spawn  
- [ ] 验收：无环境 → 引导设置；创建 venv + 安装后可算；卸掉 SDK → 标红不可用（待肉眼）  

---

## 7. 已取消：安装包 embedded 解释器（原 P3）

原「随安装包捆绑 CPython + 签名公证」**取消**，理由：安装包体积、二次分发成本与产品定位不符；与「用户自备解释器 + 安装我们的核心包」模型冲突。

若未来出现强离线/管控需求，须**重新开产品讨论**，不在本主线默示恢复。

正式发布后安装源以 **PyPI** 为准。若日后需要离线回退，再单开「应用附带同版本 wheel」讨论；**当前不作为主路径**，以免开发期与发版前增加打包负担。

---

## 8. 明确后置

| 项 | 备注 |
| --- | --- |
| C++ SUT / pybind | 有性能数据再开 |
| 策略回测运行时 / 下单 | 重启 §10 |
| Runtime ≠ 脚本 env 拆分 | 需要时再开；默认同一解释器 |
| Torch / sklearn 重量级路径 | 用户自备含这些库的环境即可；我们只检 SDK |
| 完整 Pine / `request.security` | 仍不做 |
| 捆绑 / 下载嵌入 CPython | **不做**（见 §7） |

---

## 9. 与既有文档的关系

| 文档 | 关系 |
| --- | --- |
| [01-重启.md](./01-重启.md) §6 | 2026-12-13 修订为「不二次分发解释器」；细节以本文为准 |
| [03-Python指标运行时.md](./03-Python指标运行时.md) | 指标闭环与 bars 契约不变；原 P3 embedded 取消，改由本文阶段 B |
| [02-总体规划.md](./02-总体规划.md) | 里程碑与「当前主线」指向本文 |
| [05-未完成清单.md](./05-未完成清单.md) | PyInfra A/B；原 P3 标为取消 |
| [06-标的筛选器.md](./06-标的筛选器.md) | 无阻塞关系 |

**不变契约（继承 03）：** 图表是 OHLC 唯一真相源；Python 不另拉 K；拖图/缩放禁止重算；禁止在 TC `calculate` 里同步 await 进程。

---

## 10. 建议编码顺序（待开工）

1. 阶段 A：`ta` + META 校验 + Vegas 迁移 + 单测  
2. 阶段 B：`doctor` → 选择器/向导 → 门禁  
3. 全程不做解释器二次分发；不做 C++；不做策略回测运行时  

---

## 变更记录

- 2026-12-13：初稿。将「契约模版 / 基库 / 环境管理器」收敛为阶段 A–C 实施规格；代码尚未开工。  
- 2026-12-13：环境口径修订——**不二次分发解释器**；设置内选择器 + 核心包安装向导；不合格则 Python 功能全关；取消原 P3 embedded（阶段 C）。  
- 2026-12-13：系统/全局 Python — 可 doctor；安装向导**警告并禁止**装入；须引导改用 venv。  
- 2026-12-13：核心包分发 — **开发**默认 editable（仓内 `sdk/`）；**发布后**走 PyPI（钉版本与门禁对齐）；跟应用塞 wheel 不作当前主路径。  
- 2026-12-13：仓内包根目录 **`python/` → `sdk/`**（import/PyPI 名仍为 `hivelogic`）；见 §5.1。  
- 2026-12-13：启动自动选中已有 `sdk/.venv`，否则引导设置；设置支持一键创建 venv；阶段 A `ta` 仅基础件（sma/ema/rma/stdev/highest/lowest/true_range/change）用于方案验证。  
- 2026-12-13：**编码落地** — `sdk/` 更名；契约/`ta`/doctor；Electron 环境门禁与设置页；单测 9 passed。肉眼验收待用户确认。
