# 参考项目分析：daily_stock_analysis（DSA）

> 编写日期：2026-12-04  
> 分析对象：本地仓库 `/Users/anna/WorkSpace/Projects/daily_stock_analysis`  
> 远程：[`ZhuLinsen/daily_stock_analysis`](https://github.com/ZhuLinsen/daily_stock_analysis)（`main`，约 `v3.35.0+`）  
> 重点：① 主要功能 ② 技术路线与程序架构  
> 原则：只读勘察；与本系统关系写在文末，不把 DSA 的全量能力当成建设范围。

---

## 0. 一句话定位

DSA 是**多市场自选股的 AI 决策报告与推送系统**：抓行情/新闻 → 技术面与上下文聚合 → LLM 生成「决策仪表盘」→ 推送到企微/飞书/Telegram 等，并提供 Web/桌面工作台与 Agent 问股。它**不是**交易终端，也**不做**实盘下单。

证据：根目录 `README.md` 标题与导语；`AGENTS.md` §3「抓取数据 → 技术/新闻分析 → LLM 分析 → 报告 → 推送」。

---

## 1. 主要功能

### 1.1 产品主链路（用户感知）

```text
配置自选股 + LLM Key（+ 可选数据源/通知）
        │
        ▼
拉取行情 / K 线 / 基本面 / 新闻舆情
        │
        ▼
规则技术面 + 上下文包（大盘、跨资产、护栏）
        │
        ▼
LLM 生成决策报告（评分、趋势、买卖点、风险、清单）
        │
        ▼
落库 + 推送（企微/飞书/TG/…）+ Web/Bot 可追问
```

典型入口：

| 入口 | 命令 / 方式 |
| --- | --- |
| 跑一轮分析 | `python main.py` |
| 本地定时 | `python main.py --schedule` |
| 云端定时 | GitHub Actions「每日股票分析」 |
| Web 工作台 | `python main.py --webui` / `--webui-only` |
| 仅 API | `python main.py --serve-only` 或 `uvicorn server:app` |
| 大盘复盘 / ETF 轮动 / 回测 | `--market-review` / `--etf-rotation` / `--backtest` |
| 持仓只读导入 | `--portfolio futu\|ibkr` |
| Docker / Electron 桌面 | `docker/`、`apps/dsa-desktop/` |

### 1.2 能力清单（有 / 无）

| 能力 | 状态 | 说明与证据 |
| --- | --- | --- |
| AI 决策报告 | **有** | 核心结论、评分、趋势、买卖点、风险、催化、操作清单（`README` 功能表） |
| 多市场行情聚合 | **有** | A / 港 / 美 / 日 / 韩 / 台 + ETF；边界见 `docs/market-support.md` |
| 技术面指标 | **有** | `src/stock_analyzer.py`、`src/quant_factors.py`（MA/MACD/RSI/量能等） |
| 新闻与情报 | **有** | `search_service` + SerpAPI/Tavily/Brave/SearXNG 等；可选社媒情绪（美股） |
| Agent 策略问股 | **有** | 多轮追问；`strategies/*.yaml` 自然语言策略 skill（约 20 种内置） |
| Web / 桌面工作台 | **有** | `apps/dsa-web`（React）；`apps/dsa-desktop`（Electron 壳 + 本地后端） |
| 自动化与多渠道推送 | **有** | Actions / Docker / 本地 schedule；企微、飞书、TG、Discord、Slack、邮件、钉钉 |
| 本地持仓账本 | **有** | `portfolio_service`；用于记账、快照、告警 |
| 券商接入 | **有（只读）** | Futu / IBKR 导入持仓与流水；**不解锁交易、不下单** |
| 回测 | **有（狭义）** | 评估历史 AI「操作建议」效果（`backtest_engine`），**不是**通用策略回测框架 |
| 选股 / Screening | **有** | `screening*` 服务与文档 |
| 大盘复盘 / ETF 轮动 | **有** | CLI 与 `src/core/` 对应模块 |
| Bot / MCP | **有** | `bot/`；`python -m src.mcp_server` |
| 加密货币作为交易市场 | **无** | crypto 仅出现在跨资产宏观上下文，不是自选分析标的域 |
| 实盘 / 模拟下单 OMS | **无** | 免责声明 + DecisionSignal「只记录建议」；broker 只读 |

### 1.3 覆盖市场与产品边界

- **主市场**：股票与 ETF（多地区），不是加密现货终端。
- **与交易的关系**：产出是报告、建议信号与本地账本；**执行层缺席**。
- **与 HiveLogic 的亲缘**：HiveLogic 的 server 明显继承/迁入了 DSA 系后端（同名 `stock_analysis.db`、YAML strategies、`GeminiAnalyzer`/pipeline、portfolio、backtest 语义）；DSA 更偏「研报工厂 + 推送」，HiveLogic 在此之上叠了桌面看盘与本地行情缓存。

---

## 2. 技术路线与程序架构

### 2.1 技术选型

| 层 | 选型 |
| --- | --- |
| 语言 | Python 3.10+（分析与 API）；TypeScript/React（Web）；Electron（桌面壳） |
| 依赖管理 | 以 `requirements.txt` 为主；`pyproject.toml` 偏工具配置 |
| API | FastAPI + uvicorn（`api/app.py`、`server.py`） |
| 存储 | SQLite（默认 `./data/stock_analysis.db`）+ SQLAlchemy 2.x |
| 行情源 | AkShare / Tushare / Pytdx / Baostock / YFinance / Longbridge / TickPlus / efinance / futu 等；免费源可零配置，稳定性不保证 |
| LLM | **不强制安装 litellm 包**；自研 HTTPX + SSE 原生传输；配置名保留 `LITELLM_*` 兼容面；多厂商 Key + 渠道 fallback |
| 调度 | CLI 单次、`schedule` 本地定时、GitHub Actions、服务内 task queue |
| 测试 | `tests/` 体量大；CI 分片 pytest + web/desktop gate（见 `AGENTS.md`） |

技术路线可概括为：

> **分层单体 + 数据源策略 fallback + 日更 Pipeline +（可选）Agent 工具调用**，共享同一 SQLite 与配置面；多入口（CLI / Actions / Web / Desktop / Bot）复用同一后端。

### 2.2 架构分层

```mermaid
flowchart TB
  subgraph Entry["入口层"]
    CLI["main.py"]
    GHA["GitHub Actions"]
    API["FastAPI api/"]
    Web["apps/dsa-web"]
    Desk["apps/dsa-desktop"]
    Bot["bot/"]
    MCP["MCP 只读"]
  end

  subgraph Orch["编排层"]
    Pipe["StockAnalysisPipeline"]
    Sched["scheduler"]
    Agent["AgentOrchestrator + Skills"]
  end

  subgraph Data["数据层"]
    DFM["DataFetcherManager"]
    Fetchers["*Fetcher / FundamentalAdapter"]
    Search["新闻搜索"]
    Cross["跨资产 / 舆情 / 情报"]
  end

  subgraph Analysis["分析层"]
    Tech["stock_analyzer / quant_factors"]
    Ctx["Context Pack + guardrails"]
    LLM["GeminiAnalyzer / GenerationBackend"]
  end

  subgraph Persist["存储与输出"]
    DB["SQLite"]
    Notify["notification_sender/*"]
  end

  CLI --> Pipe
  GHA --> Pipe
  Web --> API
  Desk --> API
  API --> Pipe
  API --> Agent
  Bot --> Agent
  Pipe --> DFM --> Fetchers
  Pipe --> Tech --> Ctx --> LLM
  Pipe --> DB
  Pipe --> Notify
  Agent --> Fetchers
  Agent --> LLM
```

纯文本版：

```text
CLI / GHA / Bot / Electron
        ↓
FastAPI + 静态 Web
        ↓
Pipeline  |  Agent  |  Services（持仓/回测/选股…）
        ↓
DataFetcherManager（策略 + 失败切换） | Search | Cross-asset
        ↓
技术面 + Context Pack + LLM
        ↓
SQLite  +  多渠道通知
```

### 2.3 关键目录职责

| 路径 | 职责 |
| --- | --- |
| `main.py` | 总入口：分析、定时、WebUI、回测、持仓导入 |
| `server.py` / `webui.py` | 启动 FastAPI |
| `api/` | REST：`/api/v1/*`（analysis、agent、portfolio、backtest、screening…） |
| `data_provider/` | Fetcher 策略模式与多源切换（核心抽象在 `base.py`） |
| `src/core/pipeline.py` | 日更分析主流水线（取列表 → 线程池并发 → 汇总 → 通知） |
| `src/analyzer.py` | LLM 分析器（多模型路由风格） |
| `src/stock_analyzer.py` | 规则技术面 |
| `src/llm/` | 原生传输、`GenerationBackend` |
| `src/agent/` | 工具调用 Agent、skills、orchestrator |
| `src/services/` | 持仓、回测、选股、任务队列、告警等 |
| `src/storage.py` | ORM / 迁移 / SQLite 访问 |
| `src/brokers/` | Futu / IBKR **只读** |
| `src/notification*` | 推送编排与各渠道 |
| `strategies/` | 自然语言策略 YAML（运行时作 skill） |
| `bot/` | 多平台机器人命令分发 |
| `apps/dsa-web` | 工作台前端 |
| `apps/dsa-desktop` | Electron：拉起本地后端并加载 UI |
| `apps/dsa-site` | 文档站 |
| `docker/`、`.github/workflows/` | 部署与日更 CI |
| `tests/` | 契约与回归 |

### 2.4 几条关键设计点

**（1）数据层：策略模式 + 自动降级**

- `BaseFetcher` + `DataFetcherManager`（`data_provider/base.py` 开篇即写明 Strategy Pattern）
- 失败切换下一源、流控、指数退避；列名标准化（`date/open/high/low/close/volume/...`）
- 有 `TUSHARE_TOKEN` 等时动态抬高对应源优先级
- 免费爬虫源可零配置，但官方也承认稳定性不保证 → 长期跑建议 token 型源

**（2）日更主路径是 Pipeline，不是微服务**

- `StockAnalysisPipeline` 协调：取数 → 技术面 → 搜索/上下文 → LLM → 落库 → 通知
- 股票级并发用线程池；单股取消/诊断有独立上下文
- Context Pack + 多道 guardrail（大盘阶段、决策动作、狙击价合理性等）再喂模型，减少「裸 prompt」

**（3）问股路径是 Agent + YAML Skill**

- 与 HiveLogic 同源思路：产品叫「策略」，代码里是 `skill`，`instructions` 注入 system prompt
- 适合扩展分析口径；**不是**可执行信号引擎

**（4）LLM：配置兼容 litellm，运行时尽量轻依赖**

- 文档明确默认原生 HTTPX/SSE，避免重型 SDK 抖动
- 仍支持多 Key、多渠道、本地 Ollama 等

**（5）UI 角色**

- Web/Desktop 是**分析工作台与配置面**，不是看盘终端
- Electron 只是本地后端 + UI 的壳；图表/实时行情不是产品主叙事

**（6）架构风格结论**

| 维度 | 判断 |
| --- | --- |
| 部署形态 | 分层**单体**（可 Docker / Actions 无服务器） |
| 日更 | **Pipeline** |
| 交互问股 | **Agent 工具调用** |
| 数据 | **多 Fetcher fallback**，本地 SQLite 为事实落点之一 |
| 体量风险 | `pipeline.py` / `analyzer.py` / `storage.py` / `config.py` 等为超大模块；功能面很宽（Bot、分享图、选股、桌面…） |

---

## 3. 对本系统的借鉴与不适用点

### 可借鉴

- 多源 `FetcherManager` + 失败切换 / 质量元数据思路（个人中台同样需要）
- Analysis Context Pack：先聚合证据与护栏，再调用 LLM
- 通知与入口插件化，但不让辅助通道阻断主分析
- YAML skill 降低「分析口径」扩展成本（若本系统策略定位是 AI 辅助）
- 配置与文档契约（改环境变量必须同步 `.env.example` / docs）的工程纪律

### 不适合照搬

- 产品目标是**报告与推送**，不是本地量化终端的看盘 / 执行闭环
- 回测语义是「评 AI 建议」，不能当策略回测引擎蓝本
- 市场域以股票为主；加密现货最小闭环不能直接套其数据假设
- 功能面过宽，个人系统若全量跟会导致复杂度失控
- 券商模块只有只读导入，没有订单生命周期可抄

### 与 HiveLogic 的关系（便于第 2、5 节对照）

| 维度 | DSA | HiveLogic（已有盘点） |
| --- | --- | --- |
| 核心产物 | 日更决策报告 + 推送 | 桌面看盘 + 本地数据/Agent |
| 后端血统 | 源头 | 大量 DSA 系模块迁入/同源 |
| 图表 | 非主路径 | TradingView 主路径 |
| 策略 | YAML skill | 同为 YAML skill |
| 行情本地化 | 分析库为主 | 另有 `market_cache.db` 与加密 WS |

---

## 4. 元信息

| 项 | 值 |
| --- | --- |
| 本机路径 | `/Users/anna/WorkSpace/Projects/daily_stock_analysis` |
| License | MIT |
| 论文 | arXiv `2608.26990` |
| 关联选股项目 | [AlphaSift](https://github.com/ZhuLinsen/alphasift)（README 推荐，非本仓库） |

---

## 5. 收束

DSA 回答的是「**每天自动把自选股变成可推送的 AI 决策报告**」；技术上走 **Python 分层单体 + 多源 fallback + Pipeline/Agent**。对个人交易系统：值得借的是**数据降级、上下文打包、分析与推送解耦**；不要借的是**把它当成交易终端或可执行策略平台**，也不要在未选定市场域前照搬其股票多市场复杂度。
