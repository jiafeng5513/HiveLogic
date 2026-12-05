# 参考项目分析：TradingAgents

> 编写日期：2026-12-04  
> 分析对象：本地仓库 `/Users/anna/WorkSpace/Projects/TradingAgents`  
> 远程：[`TauricResearch/TradingAgents`](https://github.com/TauricResearch/TradingAgents)（`main` = **v1.0.1**）  
> 重点：① 主要功能 ② 技术路线与程序架构  
> 原则：只读勘察；以现行 `src/` 为准。本地 `build/`、`tradingagents.egg-info` 是 **0.x Python/LangGraph 残留**，不是现行架构。

---

## 0. 一句话定位

TradingAgents 1.0 是面向终端的 **多智能体金融研究助手**：提问 → 取数/计算/专家委托 → 带 Sources 的可溯源回答。产品边界写得很清楚：**researches and answers; it does not place trades**（研究与作答，不下单）。

注意：论文标题仍是 multi-agents trading framework（arXiv:2412.20138），但开源产品在 **1.0 已从「模拟交易委员会」转向「Agentic Finance Research」**；不要用旧版印象理解当前仓库。

---

## 1. 主要功能

### 1.1 产品主链路（用户感知）

```text
安装 CLI + 配置模型 / Tauric API Key
        │
        ▼
交互提问（或 -p 单次 / --json 事件流）
        │
        ├─ 可选 Plan 模式：先出研究计划，确认后再跑
        │
        ▼
Main Agent：data tools / compute tools / run_agent / use_skill
        │
        ├─ Equity / Macro / Quant / Risk（独立上下文，可并行）
        └─ 内置或自定义 Skills（Markdown 研究方法）
        │
        ▼
带 [n] 引用的答案 + Sources 列表
        │
        └─ 可选 /export PDF·Markdown；record_decision → 事后结算成 lesson
```

典型入口：

| 入口 | 方式 |
| --- | --- |
| 安装 | `curl …/install.sh \| sh` 或 `npm i -g @tauric/tradingagents` |
| 交互研究 | `tradingagents` |
| 单次问答 | `tradingagents -p "Full analysis of AAPL"` |
| 机器可读 | `tradingagents -p "..." --json --limit question.time=20m` |
| 会话 / 密钥 | `tradingagents sessions`、`key tauric`、`login chatgpt`、`sync on\|off` |

### 1.2 能力清单（有 / 无）

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 多 Agent 协作 | **有** | Main + Equity / Macro / Quant / Risk；`run_agent` 可并行委托 |
| 「牛熊辩论 → Trader」交易委员会（0.x） | **无（现行）** | 仅旧 Python/LangGraph 时代；1.0 改为学科专家 + Skills |
| 观点 / 评级记录 | **弱有** | 用户需要时可给 rating；`record_decision` + 事后价格结算成 lesson；非 OMS |
| 策略回测框架 | **无** | 现行无 backtest 引擎 |
| 数据获取 | **有** | Tauric（深度）/ Yahoo（报价&日线兜底）/ Polymarket（预测市场） |
| 本地计算工具 | **有** | 相关、波动/回撤、组合风险、优化权重、技术指标、DCF 等 |
| Skills 研究流程 | **有** | 16 个内置 skill + 用户可扩展 Markdown |
| Plan 模式 | **有** | Shift+Tab：先计划再执行 |
| 引用 / 溯源 | **有** | 答案 `[n]` + Sources；`EvidenceStore` |
| 会话 / 记忆 | **有** | 本地 resume；可选同步到 Tauric 账户；notes/decisions |
| UI | **有（终端）** | Ink + React TUI；PDF/Markdown 导出 |
| Web / 桌面仪表盘 | **无** | 无服务端 Web UI |
| HTTP API 服务 | **无** | 仅 headless CLI 事件流，不是 REST 服务 |
| 实盘 / 模拟下单 | **无** | 文档与产品边界明确禁止 |
| A 股专用数据链路 | **无** | 无独立 A 股主源/复权体系；深度研究主场偏美股（Tauric） |

### 1.3 覆盖市场与产品边界

- **深度研究主场**：Tauric API（财报、filings、ownership、宏观系列、sector screen、Tauric view 等）——美股导向。
- **Yahoo 兜底**：报价 + 日线；裸 ticker 按美股；另有部分交易所 MIC 映射（港/伦/东证等）——「Yahoo 能解析」≠ 完整全球基本面。
- **工具仪器类型**：`security` / `future` / `fx` / `crypto` / `series`（`src/data/instrument-key.ts`），不等于各市场都有同等深度。
- **预测市场**：Polymarket。
- **与交易终端关系**：正交。无券商连接、无下单、无持仓同步（相对 DSA 的 Futu/IBKR 只读也没有）。

### 1.4 内置 Agents 与 Skills（产品面）

| Agent | 覆盖 |
| --- | --- |
| Equity Research | 报表、filings、预期、估值、ownership、新闻 |
| Macro Strategy | 增长、通胀、利率与曲线、信用、板块、跨资产 |
| Quant Research | 收益、波动、回撤、相关/β、技术指标 |
| Risk Analysis | 什么会亏、如何早期察觉 |

Skills 分区：Companies（snapshot / earnings / filing / full analysis）、Valuation（DCF / relative / scenario）、Markets（macro / brief / comparison / sector / technical）、Risk（portfolio / risk / thesis）。源文件在 `specs/agents/`、`specs/skills/`，编译进 `src/agents/builtin.generated.ts`。

---

## 2. 技术路线与程序架构

### 2.1 技术选型（现行 1.0.x）

| 层 | 选型 |
| --- | --- |
| 语言 | **TypeScript**（Node ≥ 22）；Bun 编译为单文件可执行 |
| 包名 | npm `@tauric/tradingagents`（仓库 `package.json` name 为 `tradingagents`） |
| LLM | Vercel **AI SDK**（`ai` + OpenAI/Anthropic/Google/DeepSeek/OpenRouter 等 provider） |
| CLI UI | **Ink** + React 19 |
| 校验 | Zod、Ajv |
| 数据客户端 | `openapi-fetch`（Tauric）、`yahoo-finance2`、自研 Polymarket client |
| 导出 | pdfkit、marked |
| 编排框架 | **自研** `runAgent` loop + `Engine` / `TurnRuntime`——**不是** LangGraph / CrewAI / LangChain |

相对 0.x：**语言、编排、产品形态全部重写**；旧栈（Python + LangGraph + 固定交易辩论图）仅作历史背景。

技术路线可概括为：

> **终端优先的「主编排 Agent + 可扩展专家/Skills + Capability Router」研究运行时**：强证据链、强可观测事件流、弱执行；深度数据高度耦合 **Tauric 商业 API**。

### 2.2 架构分层

```mermaid
flowchart TB
  subgraph UI["接口层"]
    TUI["CLI Ink/React"]
    HL["Headless -p / --json"]
  end

  subgraph Eng["编排层"]
    Factory["createEngine / factory"]
    Engine["Engine 会话·事件"]
    Turn["TurnRuntime<br/>run_agent / use_skill / ask_user"]
    Loop["runAgent 自研 Agent Loop"]
  end

  subgraph Agents["角色与技能"]
    Main["main Agent"]
    EQ["equity"]
    MA["macro"]
    QU["quant"]
    RI["risk"]
    Skills["16 Skills + 用户 MD"]
  end

  subgraph Tools["工具层"]
    DataT["Data Tools"]
    CompT["Compute Tools"]
    Ev["EvidenceStore"]
  end

  subgraph Data["数据层"]
    Router["router + ROUTES"]
    Tau["Tauric API"]
    Yah["Yahoo"]
    Poly["Polymarket"]
  end

  subgraph Store["本地 ~/.tauric/tradingagents"]
    Sess["sessions/*.jsonl"]
    Mem["memory/"]
    Cfg["config / credentials"]
  end

  TUI --> Factory
  HL --> Factory
  Factory --> Engine
  Engine --> Loop
  Engine --> Turn
  Loop --> Main
  Turn --> EQ & MA & QU & RI
  Main --> Skills
  Main --> DataT & CompT
  DataT --> Router
  Router --> Tau & Yah & Poly
  Engine --> Sess
  Engine --> Mem
  DataT --> Ev
  CompT --> Ev
```

纯文本版：

```text
Ink TUI / headless CLI
        ↓
Engine（会话、委托、记忆、同步）
        ↓
自研 Agent Loop（模型步 + tool call）
        ↓
Main → data/compute | run_agent(专家) | use_skill(方法)
        ↓
Capability Router → Tauric / Yahoo / Polymarket
        ↓
Evidence + 本地 sessions/memory（可选云同步）
```

### 2.3 关键目录职责

| 路径 | 职责 |
| --- | --- |
| `src/cli/` | 入口 `main.tsx`、交互 TUI、子命令、PDF 报告 |
| `src/headless/` | 无 UI 单问与 JSONL 事件流 |
| `src/engine/` | 会话引擎、委托、记忆结算、同步、工厂装配 |
| `src/agents/` | Agent loop、prompt、catalog、用户 agent/skill 解析 |
| `src/tools/` | 数据/计算工具定义与 registry、evidence |
| `src/compute/` | 纯计算（相关、风险、估值、组合优化…） |
| `src/data/` | capabilities、router、tauric/yahoo/polymarket |
| `src/models/` | 多厂商 ModelClient（AI SDK 封装） |
| `src/store/` | 追加日志、文件锁、私密原子写 |
| `src/config/` | `~/.tauric/tradingagents` 路径与配置 |
| `src/contracts/` | 事件、消息、产品常量 |
| `specs/agents\|skills/` | 内置 agent/skill 源 Markdown |
| `docs/` | install / usage / models / configuration |
| `build/`、`tradingagents.egg-info/` | **旧 Python 构建残留**，勿当作现行架构 |

### 2.4 几条关键设计点

**（1）决策如何产出（现行）**

1. 用户问题进入 `Engine.ask` → 主 Agent `runAgent` 循环。  
2. 窄问题：自己调 data/compute；宽问题：`run_agent` 并行专家（独立上下文），报告写回 evidence id。  
3. 固定研究范式：`use_skill` 加载 Markdown 方法。  
4. 最终文本带 evidence 引用 → 引擎编号成 Sources；可选 `record_decision`。

**（2）数据：Capability Router + 链式回退**

- `src/data/routes.ts`：按 capability 选源（如 quotes/priceHistory：tauric → yahoo；filings/statements/news 等常 **仅 tauric**；predictionMarkets **仅 polymarket**）。
- 无 Tauric key 时：Yahoo + Polymarket 仍可用；深度基本面会提示注册。
- 上层只见带 `source`/`notes` 的数据，不绑死单一厂商接口形状。

**（3）LLM：多厂商，工具执行在自家 registry**

- AI SDK 负责模型调用与 tool **声明**；真正执行在 TradingAgents 的 tool registry。
- 支持 Tauric AI、OpenAI/Anthropic/Google/DeepSeek/OpenRouter、自托管 vLLM/Ollama、ChatGPT 订阅登录等。

**（4）存储：本地文件，非数据库**

- 默认 `~/.tauric/tradingagents/`（可用 `TRADINGAGENTS_HOME` 改）：`sessions/`、`memory/`、`config.json`、`credentials.json`、用户 `agents/`/`skills/`。
- Evidence 进程内存储并写入会话日志；可选同步到 Tauric Applications API。

**（5）架构风格结论**

| 维度 | 判断 |
| --- | --- |
| 部署形态 | 单二进制 / npm CLI，**无**常驻 API 服务 |
| 编排 | **自研 Agent Loop** + 专家委托 + Skills |
| 数据 | Capability 路由，深度依赖商业 Tauric API |
| 产品 | 研究对话终端，不是看盘/执行/推送工厂 |
| 与 0.x 差异 | 删除固定「交易委员会」图工作流 |

---

## 3. 对本系统的借鉴与不适用点

### 可借鉴

- **Evidence id + 答案引用 + Sources**：研报/Agent 输出可信度的产品标准
- **Main / Specialist 分工与并行委托预算**（steps/tokens/data calls）
- **Skills 即 Markdown**：研究模板/分析口径可热插拔（与 DSA/HiveLogic 的 YAML skill 同族，但更偏「研究方法」而非「交易话术」）
- **Data capability 接口 + 路由回退**：多源聚合边界清晰，便于自建中台对接
- **Plan 模式与 headless JSONL**：适合自动化编排与可观测性
- **Decision → 事后结算 → lesson**：轻量「观点闭环」（不能替代真回测）

### 不适合照搬

- 以 Tauric 为中心的数据面（A 股/加密本地缓存/券商只读需自建）
- 「只研究不下单」若本系统要终端+执行，必须另做执行层
- Ink TUI 作为唯一 UI（桌面看盘另论）
- 误以为仓库里还有 LangGraph 交易辩论流水线可抄——**1.0 已不在**
- 把 compute 里的组合优化/DCF 当成实盘风控或回测引擎

### 三项目简对照（便于第 5 节填表）

| 维度 | TradingAgents 1.0 | daily_stock_analysis | DojoAgents |
| --- | --- | --- | --- |
| 定位 | 交互式金融研究 CLI | 自选股日报 / 推送 / 工作台 | 全市场 AI 助手 + Dashboard |
| 编排 | 自研 loop + 专家/skills | Pipeline + LLM 报告（+ Agent 问股） | Agent 运行时 + tools/skills |
| 数据 | Tauric 深 + Yahoo/Polymarket | 多市场聚合（A/港/美等） | DojoSDK（HF 离线 / qdata 在线） |
| 市场重心 | 美股深度研究 | 多市场自选（含 A 股） | 美/A/港（SDK 宣称） |
| 下单 | 无 | 无（券商只读可有） | 非 OMS 焦点 |
| 回测 | 无 | 狭义「建议效果」回测 | 非本仓库焦点 |
| UI | 终端 | Web / 桌面 / 推送 | Dashboard |
| 与 HiveLogic | 研究交互与证据链可参考 | 后端血缘更近 | 数据中台 / SDK 分层可参考 |

---

## 4. 元信息

| 项 | 值 |
| --- | --- |
| 本机路径 | `/Users/anna/WorkSpace/Projects/TradingAgents` |
| HEAD | `121265d` — release 1.0.1 |
| License | Apache-2.0 |
| 论文 | arXiv:2412.20138（产品叙事已转向 research） |
| 文档站 | https://tauricresearch.github.io/TradingAgents/ |
| 工作区注意 | 未跟踪的 `build/`、`tradingagents.egg-info/` 为旧 Python 残留 |

---

## 5. 收束

TradingAgents 回答的是「**在终端里把金融问题研究清楚，并且每条数字有出处**」；技术上走 **TypeScript + 自研 Agent Loop + Capability Router + Skills**。对个人交易系统：值得借的是**证据链、专家委托、技能化与数据能力路由**；不要借的是**把它当成交易终端、回测平台，或假设 0.x 辩论交易图仍在主分支**。数据深度若绑死 Tauric，与自建本地中台路径也不应混为一谈。
