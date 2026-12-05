# DojoAgents / DojoSDK 分析报告（含数据源调查）

> 编写日期：2026-12-03  
> 分析对象：本地仓库 `DojoAgents`、`DojoSDK`，以及公开文档 / Hugging Face / 第三方数据源站点  
> 目的：梳理项目数据架构，评估自建实时数据服务的难点与可行数据源组合

---

## 1. 执行摘要

DojoAgents 是面向个人投资的全市场 AI 助手框架；其金融只读取数并不内建行情库，而是通过 **DojoSDK** 统一接入：

1. **默认离线模式**：从 Hugging Face（或 ModelScope）下载 Parquet 快照，本地查询；
2. **可选在线模式**：调用 Dojo HTTP `qdata` API（默认 `https://api.flowhale.ai`），需 API Key。

对本类项目而言，**最大工程难点确实是数据获取与持续更新**，而不是 Agent Loop 本身。原因包括：

- 需同时覆盖 **美股 / A 股 / 港股**；
- 数据类型横跨 **实时报价、K 线、复权、基本面、板块体系、新闻、公司事件、研究衍生指标**；
- 开源侧默认提供的是 **日更级离线快照**，不是完整实时链路；
- 公开的 Dojo HTTP API **没有自助开通与公开价目表**；
- 第三方源（如 TickFlow）能补行情，但 **新闻 / 事件 / 板块 taxonomy / 外汇 / 归因产物** 仍需另配。

**一句话结论**：DojoAgents 适合“开箱用 HF 离线数据做研究型 Agent”；若要自建生产级实时数据面，需要 **行情源 + 新闻源 + 事件日历源 + 板块/研究衍生层 + qdata 协议适配层** 的组合工程。开源社区已有大量“多源聚合中间层”（OpenBB / AKShare / stock-sdk 等），能降低接入成本，但通常**不能替代**有授权的生产级实时数据本身。

---

## 2. 项目定位与组件关系

### 2.1 DojoAgents

- 角色：Agent 运行时 + Dashboard + 工具/技能/网关；
- 金融取数主路径：`dojo.sdk.*`（经 `dojoagents/tools/dojo_sdk_tool.py` → `AsyncDojo`）；
- Dashboard 另有 domain services / `DojoDataGateway`，服务 UI，但 Agent Task 的目标主路径仍是 SDK；
- 本地用户数据（组合、session、配置）落在 `~/.dojo/`，**不来自 HF**。

### 2.2 DojoSDK

- 角色：Dojo 金融数据官方 Python 客户端（PyPI: `dojosdk`）；
- 双后端：
  - Online：HTTP `/api/qdata/v1/...`
  - Offline：HF / ModelScope Parquet 快照 + Polars 有界查询；
- 对 K 线等大数据集：SDK 拥有快照同步、过滤、条数限制、复权；DojoAgents **禁止**再自建全市场 K 线镜像。

### 2.3 开源情况

| 组件 | 是否开源 | 说明 |
| --- | --- | --- |
| DojoAgents | 是 | Apache-2.0（GitHub: Alpha-Dojo/DojoAgents） |
| DojoSDK 客户端 | 是 | 公开仓库 Alpha-Dojo/DojoSDK；根目录 `LICENSE` 为 Apache-2.0（`pyproject.toml` 写 MIT，存在不一致，以 LICENSE 为准） |
| AlphaDojo HF 数据集 | 公开可下载 | `AlphaDojo/*` dataset |
| Dojo/AlphaDojo 在线 API 与数据生产流水线 | 非完整开源 | 服务端与上游生产不在开源仓库内 |
| AlphaDojo 托管产品 | 可免费试用产品面 | [alphadojo.ai](https://alphadojo.ai/) ≠ 开发者 qdata Key 自助门户 |

---

## 3. 数据架构详解

### 3.1 两条主路径

```text
[路径 A：默认离线]
HF / ModelScope datasets
        │
        ▼
DojoSDK SnapshotResolver
  (~/.cache/huggingface/hub/... + dojosdk/snapshots/...)
        │
        ▼
AsyncDojo / dojo.sdk.* / Dashboard Gateway
        │
        ▼
DojoAgents Agent / Dashboard

[路径 B：在线]
Dojo HTTP API (api.flowhale.ai 或自建兼容服务)
        │  Bearer DOJO_API_KEY
        ▼
AsyncDojo(online=True)
        │
        ▼
DojoAgents
```

配置要点（`~/.dojo/agents.yaml` / `DojoSDKConfig`）：

- `dojosdk.offline.enabled`：默认 `true`（离线不需要 Dojo HTTP Key）
- `dojosdk.offline.cache_dir`：默认 `~/.cache/huggingface/hub`
- `dojosdk.offline.backend`：`auto` | `huggingface` | `modelscope`
- `dojosdk.api_key` / `DOJO_API_KEY`：在线模式必需
- `dojosdk.base_url` / `DOJO_BASE_URL`：默认 `https://api.flowhale.ai`

### 3.2 HF 离线注册表（DojoAgents 启动会确保的端点）

来自 `DEFAULT_DOJOSDK_STARTUP_PATHS` / `HF_REGISTRY`：

| API Path | HF 仓库 | 典型文件 |
| --- | --- | --- |
| `/api/qdata/v1/benchmark/kline` | `AlphaDojo/dojo_benchmark_kline` | `data.parquet` + `benchmark.parquet` |
| `/api/qdata/v1/benchmark/catalog` | 同上 | `benchmark.parquet` |
| `/api/qdata/v1/sector/info` | `dojo_sector_info` | `data.parquet` |
| `/api/qdata/v1/stock/ystock_info` | `dojo_stock_info` | `data.parquet` |
| `/api/qdata/v1/stocks/current_quote` | `dojo_quote` | `data.parquet` |
| `/api/qdata/v1/stock/kline` | `dojo_stock_kline` | `data.parquet` 或分区 `bucket=*/part-*.parquet` + `manifest.json` |
| `/api/qdata/v1/stock/fin_indicators` | `dojo_fin_indicators` | `data.parquet` |
| `/api/qdata/v1/stock/event_remind` | `dojo_event_remind` | `data.parquet` |
| `/api/qdata/v1/stock/main_income` | `dojo_main_income` | `data.parquet` |
| `/api/qdata/v1/forex/kline` | `dojo_forex_kline` | `data.parquet` |
| `/api/qdata/v1/sector/symbol_relations` | `dojo_sector_symbol_relations` | `data.parquet` |
| `/api/qdata/v1/stocks/news` | `dojo_stock_news` | `data.parquet` |
| `/api/qdata/v1/sector/precomputed/*` | `dojo_sector_precomputed` | `constituents/sector_daily/ticker_daily.parquet` |
| `/api/qdata/v1/analysis/market_dynamics` | `dojo_market_dynamics` | `data.parquet` |
| `/api/qdata/v1/analysis/attribution_factor` | `dojo_attribution_factor` | `data.parquet` |

### 3.3 本地缓存格式

**主体格式：Apache Parquet（`.parquet`）**，辅以 JSON 元数据。

两层缓存：

1. **Hugging Face Hub 原始缓存**  
   `~/.cache/huggingface/hub/datasets--AlphaDojo--<repo>/snapshots/<commit>/...`
2. **DojoSDK 自管快照**  
   `~/.cache/huggingface/hub/dojosdk/snapshots/<backend>/<repo>/`  
   - `active.json`  
   - `revisions/<revision>-<token>-<manifest>/...`  
   - `.staging/...`

特性：原子发布、revision 身份（HF 用 commit SHA）、查询租约、显式 GC；不会自动删除 HF 公共缓存。

### 3.4 是否“全部数据都来自 HF”？

**否。**

| 数据类型 | 来源 |
| --- | --- |
| 市场快照（默认） | HF / ModelScope |
| 在线实时/准实时 | Dojo HTTP API（需 Key）或自建兼容服务 |
| 用户组合 / session / 配置 / memory | 本地 `~/.dojo/` |
| LLM 推理 | 各模型供应商 API |
| 预计算板块包 | 可由 CLI 生成后经 SDK 消费；也可来自 HF 的 precomputed 数据集 |

### 3.5 更新频率

- **代码中无硬编码 SLA**（无“保证每日 X 点更新”）。
- 观测（2026-12-03）：多数 `AlphaDojo/*` 数据集约 **日更量级**；`dojo_sector_precomputed` 更频繁；taxonomy 类（如 `dojo_sector_symbol_relations`）更新更稀疏。
- 客户端：Dashboard 启动时若非 `local_files_only`，会对 startup paths 执行 `sync_offline_snapshots(check_remote=True)`；**不是进程内持续重下 HF**。
- `stock_quote_refresh_seconds: 15` 是 UI/服务刷新间隔，不是 HF 发布频率。

### 3.6 Dojo HTTP API 付费与申请

- 在线模式需要 `DOJO_API_KEY`；匿名模式仅允许公开研究列表读取。
- 开源文档 **未公布价目表、未提供自助申请门户**。
- README 的“免费使用 AlphaDojo”指托管产品试用，不等于开发者 qdata Key。
- 获取途径现状：联系社区（Discord / 微信）或官方支持；勿与无关的 `docs.dojo.tech`（支付公司）混淆。
- **本地离线模式可直接使用，无需该 Key。**

---

## 4. 自建实时数据服务：需要哪些能力

若目标是替代/增强官方在线 API，自建服务应对齐 DojoSDK 的 **`/api/qdata/v1/...` 契约**，并把 `dojosdk.base_url` 指过去、关闭 offline。

### 4.1 按优先级的数据能力

#### P0（实时/准实时，决定“活不活”）

1. 个股报价 `stocks/current_quote`（三市场）
2. 个股 K 线 `stock/kline`（至少日 K；盘中体验需分钟线）
3. 基准指数 `benchmark/kline` + `catalog`

#### P1（体验与研究完整性）

4. 新闻 `stocks/news`
5. 公司事件 `stock/event_remind`
6. 证券画像 `ystock_info`
7. 复权因子 / 公司行动支撑字段
8. 外汇 `forex/kline`（若保留该工具）

#### P2（基本面与结构）

9. 财务指标 `fin_indicators`
10. 主营构成 `main_income`
11. 板块 taxonomy `sector/info`
12. 板块成分关系 `sector/symbol_relations`

#### P3（可自建派生）

13. `sector/precomputed/*`（由行情 + 板块关系计算）
14. `analysis/market_dynamics`、`attribution_factor`（研究流水线产物，非行情标配）

### 4.2 MVP 最小集

若只想先做到“比 HF 更实时”：

1. `current_quote`
2. `stock/kline`（1D，最好再加分钟）
3. `benchmark/kline` + catalog
4. `ystock_info`（可先用静态）
5. 板块关系可暂时继续吃 HF 快照

### 4.3 实现注意

- 协议与字段映射成本高（symbol 方言、响应 envelope、分页）；
- 在线 K 线按 symbol 并发拉取，无离线 snapshot metadata；
- 合规：A/港 Level-1 及转发许可往往比技术更难；
- “实时”主要压在 quote / 盘中 bar / 新闻；财务与 taxonomy 日更通常够用。

---

## 5. 数据源调查

### 5.1 TickFlow（行情候选主源）

来源：[tickflow.org/pricing](https://tickflow.org/pricing/)、[docs.tickflow.org](https://docs.tickflow.org/zh-Hans)

#### 能提供

| 能力 | A 股/ETF/指数 | 美股 | 港股 |
| --- | --- | --- | --- |
| 实时行情 | ✅ | ✅ | ✅ |
| 日/周/月 K + 复权 | ✅ | ✅ | ✅ |
| 除权因子 | ✅ | ✅（Starter） | ✅（Starter） |
| 分钟 K / 分时 | ✅（Pro+） | ❌ | ❌ |
| 五档深度 | ✅ | ❌ | ❌ |
| WebSocket | ✅（Expert） | 定价页未见对等 | 定价页未见对等 |
| 财务三表/指标/股本 | ✅（Expert/单项） | 定价页无对等单项 | 定价页无对等单项 |
| 标的元数据 / 标的池 | ✅ | ✅ | ✅ |

套餐印象（月付，以定价页为准，可能变动）：

- A 股：Free / Starter ¥49 / Pro ¥99 / Expert ¥199
- 美股 Starter：¥99
- 港股 Starter：¥69

#### 明确不提供（官方 FAQ）

- 公司行动事件接口（分红送转配股合并等事件日历）
- ST / 停复牌历史、行业迁移历史等

#### 相对 Dojo 的缺口

- 无新闻、无事件提醒、无 L1/L2/L3 板块体系、无外汇、无主营构成、无归因/市场动态；
- 美港分钟线弱；
- 协议是 `/v1/...`，不是 Dojo `qdata`，必须自建适配层。

**结论**：TickFlow 适合作为 **行情/日 K 上游**，不足以单独喂饱 DojoAgents。

---

### 5.2 新闻数据源调查

#### 国际 / 多市场

| 源 | 优点 | 局限 | 参考 |
| --- | --- | --- | --- |
| **EODHD News** | ticker 过滤；支持 US/HK/SHG/SHE；含 sentiment | 免费额度紧；商用需授权 | [News API](https://eodhd.com/financial-apis/stock-market-financial-news-api) |
| **Finnhub Company News** | 免费档易上手；结构清晰 | 免费偏北美；扩市场收费 | Finnhub pricing/docs |
| **Massive/Polygon + Benzinga** | 美股新闻生态成熟 | 偏美；Benzinga 全文另计费 | Massive pricing |
| **Alpha Vantage NEWS_SENTIMENT** | 情绪字段完整 | 新闻在 Premium | alphavantage.co |
| **MarketNewsAPI** | REST + WS + MCP | 英文为主 | marketnewsapi.com |
| **NewsData.io Finance** | 多交易所 ticker 标识 | 中文深度未必够 | newsdata.io |
| **HeliusOne H1** | 多源聚合、区域过滤 | 商业询价 | heliusone.com |

#### 中文 / A 股港股更强

| 源 | 能力 | 备注 |
| --- | --- | --- |
| **Tushare** | 新闻快讯、长篇通讯、上市公司公告 | 新闻/公告常需单独权限包 |
| **同花顺开放 API** | 快讯、资讯详情、公告解读、个股分时新闻 | [接口总览](https://fuyao.aicubes.cn/docs/api-reference/overview/) |
| **东方财富公开接口** | 财经新闻等 | 免费但 IP 限流，生产慎用 |
| **Gildata / 财搭子等** | 中文舆情与公司新闻 | 商用询价；第三方评测对中港较好 |

**新闻选型建议**：

- 多市场省事：EODHD  
- 中文深度：Tushare 或同花顺  
- 美股原型：Finnhub 免费档  

---

### 5.3 事件数据源调查（财报 / 分红 / 拆股 / 会议等）

对应 Dojo `stock/event_remind`，应优先结构化日历，而不是从新闻 NLP 抽取。

#### 多市场一体化

| 源 | 事件类型 | 市场 | 参考 |
| --- | --- | --- | --- |
| **长桥 Longbridge Finance Calendar** | report/dividend/split/ipo/meeting/merge/macro… | US/HK/CN | [文档](https://open.longbridge.com/docs/api/finance_calendar) |
| **TickDB Calendar** | 分红等分接口日历 | US/HK/CN | [股息日历](https://docs.tickdb.ai/zh-Hans/rest/fundamentals/api_calendar_dividend) |
| **Futu / Moomoo Earnings Calendar** | 财报（含预期与实际） | HK/US/CN… | 单次窗口常 ≤7 天 |
| **FocusAlpha Company Calendar** | earnings/dividend_ex/split/ipo/meeting… | 含 CN/HK 披露口径 | focusalpha docs |
| **EODHD Calendar** | earnings/dividends/splits 等 | 全球 | 常与新闻同体系 |

#### A 股专项

| 源 | 能力 |
| --- | --- |
| **Tushare** | 分红送股、财报披露日期、业绩预告/快报、全量公告 |
| **AShareAPI Calendar** | 分红、解禁、财报、IPO、会议、配股等 |

#### 美股便宜入门（覆盖窄）

- Alpha Vantage Earnings Calendar（免费但额度低）
- Finnhub Earnings Calendar（免费偏个人用途）
- FMP / Benzinga Earnings（更细，约数十美元/月）

**事件选型建议**：

- 主源：Longbridge 或 TickDB（天然三市场）  
- A 股补强：Tushare 公告/分红/披露日  

---

### 5.4 推荐数据源组合（面向 DojoAgents 自建）

#### 方案 A：最低成本 MVP（研究/个人）

| 层级 | 源 |
| --- | --- |
| 行情 + 日 K | TickFlow Free/Starter（或继续 HF + 少量实时） |
| 新闻 | Finnhub（美）+ Tushare/东财（A，注意条款） |
| 事件 | Alpha Vantage/Finnhub（美）+ Tushare（A） |
| 板块/归因 | 继续使用 HF 快照 |

适合验证 Agent 流程，不适合商用分发。

#### 方案 B：生产向（推荐）

| 层级 | 源 | 用途 |
| --- | --- | --- |
| 行情主源 | **TickFlow**（三市场报价 + 日 K + 复权；A 股可加分钟/深度） | `current_quote` / `kline` / 部分 benchmark |
| 新闻主源 | **EODHD News** 或 **同花顺 + EODHD** | `stocks/news` |
| 事件主源 | **Longbridge Calendar** 或 **TickDB** + Tushare 公告 | `event_remind` |
| 基本面 | TickFlow Financials（A）+ 其他基本面源补美港 | `fin_indicators` |
| 板块 taxonomy | 自建 / 采购，或暂用 HF `dojo_sector_*` | sector.* |
| 派生层 | 自研 precompute / attribution | precomputed / analysis.* |
| 适配层 | 自建 qdata 兼容网关 | 对 DojoAgents 透明 |

#### 方案 C：最大化复用开源现状

- 保持 DojoAgents **offline=true**；
- 仅把 TickFlow 用于 Dashboard 的 live quote 旁路（若自行改代码）；
- 或定期把外部数据写成 Parquet，推到兼容 HF 布局 / SDK snapshot。

该方案改动路径不同，但可降低协议适配量。

---

## 6. 开源数据中间层项目调查

开源社区里，有一批项目专门试图降低「多市场、多源、接口碎片化」的成本。它们与 TickFlow / EODHD 等**商业数据源**不同：多数是 **接入与聚合中间层**，不是自有授权数据工厂。

### 6.1 先分清两类问题

| 问题 | 开源中间层能否解决 | 说明 |
| --- | --- | --- |
| 把东财/腾讯/新浪/yfinance/akshare/tushare 收成一套 API | ✅ 较擅长 | 统一契约、fallback、MCP/工具暴露 |
| 稳定、可授权的真·实时 Level-1 | ❌ 通常不能 | 公开源常有秒～分钟延迟，且商用条款受限 |
| 高质量可转售中英新闻 / 公司事件日历 | ⚠️ 部分接口有，质量与版权参差 | 生产仍常需商用源 |
| Dojo L1/L2/L3 板块 + precompute + attribution | ❌ 基本没有现成等价物 | 需自建或继续用 HF |
| 与 DojoSDK `qdata` 开箱兼容 | ❌ | 仍需自建适配网关 |

**一句话**：开源社区大量在做「数据接入中间层」；很少能开源替代「有牌照/有授权的生产级数据本身」。

### 6.2 统一数据平台（最成熟）

| 项目 | 规模/许可（约） | 定位 | 对 DojoAgents 的意义 |
| --- | --- | --- | --- |
| [OpenBB](https://github.com/OpenBB-finance/OpenBB) | ~76k★ | “connect once, consume everywhere”：Python / REST / MCP，可插拔 provider | 最接近「数据中台」架构范本；A/港需 [openbb_akshare](https://github.com/finanalyzer/openbb_akshare) / Tushare 扩展 |
| [AKShare](https://github.com/akfamily/akshare) | ~23k★，MIT | 中文圈最全开源财经接口库；可经 [AKTools](https://github.com/akfamily/aktools) 暴露 HTTP/MCP | 行情/新闻/宏观/日历接口极多，常被上层聚合器当底座 |

OpenBB 官方也承认：原生全球 provider 对 A/港深度不足，社区用 AKShare/Tushare 扩展补齐（见 [OpenBB 博客](https://openbb.co/blog/extending-openbb-for-a-share-and-hong-kong-stock-analysis-with-akshare-and-tushare/)）。

### 6.3 多源兜底聚合层（直接针对“数据难”）

| 项目 | 特点 | 局限 |
| --- | --- | --- |
| [stockdata-hub](https://github.com/weijia/stockdata-hub) | 统一 DataFrame 契约；akshare/mootdx/腾讯/新浪/东财/iTick 等按优先级 fallback；支持分钟线 | 体量较小；偏库而非完整服务 |
| [FinFlux](https://github.com/FLIER001/FinFlux) | 融多项目能力：行情、新闻、公告、三表、资金流；provider 路由 + 溯源信封 | 项目较新，生产成熟度需自验 |
| [stock-sdk](https://github.com/chengzuopeng/stock-sdk) | ~2k★；前端/Node 零依赖 SDK + CLI + MCP；A/港/美统一符号 | 公开源有延迟；非撮合实时 |
| [stock-data-mcp](https://github.com/openstockdata/stock-data-mcp) | Agent/MCP 向；Efinance→Akshare→Tushare、YFinance→AlphaVantage 故障转移；含新闻工具 | 依赖各公开/半公开源稳定性 |
| [stockhub-mcp](https://github.com/TimWu0101/stockhub-mcp) | 零配置多源降级，约 43 工具 | 同上，偏个人/原型 |
| [Yquoter](https://github.com/Yquoter/Yquoter) | 统一接口 + 可插拔 `DataSource`；明确声明内置爬虫仅个人学习 | 生产应自带授权源，项目本身只做接口层 |

### 6.4 量化研究数据管道

| 项目 | 特点 |
| --- | --- |
| [Microsoft Qlib](https://github.com/microsoft/qlib) | 研究型特征/回测平台；带 Baostock 等采集与二进制落盘，**不是**实时行情中台 |
| Baostock / mootdx 等 | 更偏单一源采集库，常被上面聚合层吞进去 |

### 6.5 “开源客户端 + 商业数据”边界项目

| 项目 | 注意 |
| --- | --- |
| [TickDB](https://github.com/tickdb/tickdb-unified-realtime-marketdata-api) | 统一实时行情 API 文档/客户端开源，数据服务本身偏商业 |
| [EasyQuotes](https://github.com/easyquotes/easyquotes) | SDK/REST/MCP 体验完整，但核心多是托管数据服务 |
| [free-quote](https://github.com/CTradeExchange/free-quote) | 更像 AllTick 接入示例，不是自建数据湖 |

选型时不要把「GitHub 上有 README」等同于「数据本身开源可商用」。

### 6.6 开源中间层 vs 商业源：对照表

| 能力 | OpenBB/AKShare 系 | stock-sdk / FinFlux / MCP 聚合器 | TickFlow 等商业行情 | EODHD/同花顺/长桥等 |
| --- | --- | --- | --- | --- |
| 统一多源接口 | ✅ | ✅ | ✅（单厂商统一） | 各厂商自有 API |
| A/港/美日 K | ✅（深度不一） | ✅（深度不一） | ✅ | ✅（看厂商） |
| 准实时报价 | ⚠️ 公开源延迟 | ⚠️ 公开源延迟 | ✅ 更强 | ✅ 视产品 |
| 分钟线（美港） | ⚠️ | ⚠️ | 弱/无 | 视产品 |
| 新闻 | 部分有 | 部分有 | ❌（TickFlow） | ✅ 更专 |
| 事件日历 | 部分有 | 弱 | ❌（TickFlow 明确不做） | ✅ 更专 |
| 板块 L1/L2/L3 + precompute | ❌ 无 Dojo 等价物 | ❌ | ❌ | ❌（需自建） |
| Dojo `qdata` 兼容 | ❌ | ❌ | ❌ | ❌ |
| 商用再分发 | 通常不行/需自审条款 | 通常不行 | 看合同 | 看合同 |

### 6.7 接到 DojoAgents 的推荐用法

1. **快速验证 Agent**：用 `AKShare` / `stock-sdk` / `stock-data-mcp` 当实验上游，自写薄适配到少量 `dojo.sdk.*` 或 Dashboard 旁路。  
2. **可演进数据层**：借鉴 **OpenBB provider 架构**，或复用 `stockdata-hub` / `FinFlux` 的多源路由；对外只暴露一层 **Dojo qdata 兼容网关**。  
3. **生产实时**：`开源聚合层（可选） + TickFlow/EODHD/长桥等授权源 + qdata 网关`；不要指望纯公开爬虫长期扛生产。  

推荐目标架构（开源中间层入位后）：

```text
公开源聚合（AKShare / stock-sdk / FinFlux ...）──┐
授权行情（TickFlow ...）──────────────────────┼──► Normalize / Fallback
授权新闻/事件（EODHD / 同花顺 / Longbridge ...）─┘
                    │
                    ▼
         Dojo qdata Compatible Gateway
                    │
                    ▼
         DojoAgents / DojoSDK (online)
```

---

## 7. 难度分析：为什么“数据获取”是最大瓶颈

### 7.1 技术难度

1. **多市场异构**：交易时段、代码规则、复权口径、涨跌停、币种不同；  
2. **多数据类型耦合**：报价离开复权/股本会错；板块离开成分关系无法算贡献；Agent 离开新闻/事件会“只会看价”；  
3. **时效分层**：秒级 quote、分钟 bar、日更基本面、不规则公告，调度与一致性复杂；  
4. **协议适配**：无论 TickFlow、开源聚合器还是新闻 API，都不是 Dojo qdata 原生协议；  
5. **体量**：全市场日 K / 新闻历史是 TB 级工程问题（索引、分区、物化限制）。

### 7.2 非技术难度（往往更大）

1. **授权与转售限制**：多数个人套餐与公开源禁止再分发；做 SaaS 必须商用合同；  
2. **A/港行情牌照与合规**；  
3. **中文新闻版权**；  
4. **官方在线 API 不透明**：无自助 Key，导致“接官方实时”路径不确定；  
5. **数据质量 SLA**：修订财报、延期财报日、重复新闻、错误 ticker 标注需要治理；  
6. **开源中间层的错觉**：统一了接口 ≠ 拥有了稳定可商用数据。

### 7.3 相对容易的部分

- DojoAgents / DojoSDK 客户端与 Agent 工具编排已开源可改；  
- 离线 Parquet 路径已打通，可先跑通产品；  
- 板块预计算、归因等可后置，不必 Day 1 外购；  
- 开源聚合层可显著降低「每个源写一套适配」的工程量。

---

## 8. 对 DojoAgents 的影响与建议

### 8.1 若目标是“用起来做研究”

1. 保持默认离线 HF；  
2. 配置 LLM Key；  
3. 接受数据约日更；  
4. 不依赖官方 qdata Key。

### 8.2 若目标是“自建实时数据底座”

建议分阶段：

1. **阶段 0（可选）**：用 OpenBB / AKShare / stock-sdk 做联调与字段摸底；  
2. **阶段 1**：qdata 网关骨架 + TickFlow 映射 `current_quote` / `stock/kline` / `benchmark`；  
3. **阶段 2**：接入事件日历（Longbridge/TickDB）与新闻（EODHD/同花顺）；  
4. **阶段 3**：基本面与画像对齐；  
5. **阶段 4**：板块 taxonomy + precompute；  
6. **阶段 5**：attribution / market_dynamics 研究流水线。

每阶段都要做：symbol 规范化、字段契约测试、限流与缓存、授权审查。

### 8.3 架构建议

```text
上游源（开源聚合层可选 + TickFlow / 新闻 / 事件 / 基本面）
        │
        ▼
Ingest + Normalize（统一 symbol、时区、复权）
        │
        ├── Hot Store（报价、分钟线）
        ├── Warm Store（日 K、新闻、事件）
        └── Derived Jobs（板块预计算、归因）
                │
                ▼
Dojo qdata Compatible API  ←── DojoAgents / DojoSDK
```

不要让 DojoAgents 直连多家上游；应收敛到 **一个 qdata 兼容面**。

---

## 9. 关键结论清单

1. DojoSDK 是金融数据客户端与离线快照引擎；客户端开源，在线服务与数据工厂不完全开源。  
2. DojoAgents 默认从 HF/ModelScope 拉 **Parquet** 快照；缓存分 Hub 原始层 + SDK snapshot 层。  
3. 并非所有数据都来自 HF；本地用户态与 LLM 独立；在线 API 是另一条路。  
4. HF 数据集观测上多为日更；无代码级硬保证。  
5. Dojo HTTP API 需 Key，公开渠道无自助申请与价目表；离线模式不需要。  
6. 自建实时服务的核心难点是 **多源数据获取、授权与协议适配**。  
7. TickFlow 可覆盖大量行情需求，但缺新闻/事件/板块体系等。  
8. 新闻与事件需另配：EODHD/同花顺/Tushare（新闻）+ Longbridge/TickDB/Tushare（事件）是较务实组合。  
9. 开源侧有 OpenBB、AKShare、stock-sdk、FinFlux、各类 MCP 聚合器等，擅长 **统一接入与 fallback**，不能替代授权实时数据与 Dojo 研究衍生层。  
10. 务实路径：开源中间层降工程成本 + 商业/授权源保质量 + 自建 qdata 网关对接 DojoAgents。  

---

## 10. 参考链接

### 本仓库 / 相关项目

- DojoAgents: 本地 `/Users/anna/WorkSpace/Projects/DojoAgents`
- DojoSDK: 本地 `/Users/anna/WorkSpace/Projects/DojoSDK`
- 文档：`docs/site/zh/reference/dojo-sdk.md`、`docs/site/zh/design/kline-snapshot-queries.md`
- HF 组织：https://huggingface.co/AlphaDojo

### 第三方商业 / 半商业数据

- TickFlow 定价：https://tickflow.org/pricing/
- TickFlow 文档：https://docs.tickflow.org/zh-Hans
- EODHD News：https://eodhd.com/financial-apis/stock-market-financial-news-api
- Longbridge Calendar：https://open.longbridge.com/docs/api/finance_calendar
- TickDB Dividend Calendar：https://docs.tickdb.ai/zh-Hans/rest/fundamentals/api_calendar_dividend
- Tushare 公告：https://tushare.pro/document/2?doc_id=176
- 同花顺 API 总览：https://fuyao.aicubes.cn/docs/api-reference/overview/
- AlphaDojo：https://alphadojo.ai/

### 开源数据中间层

- OpenBB：https://github.com/OpenBB-finance/OpenBB
- OpenBB × AKShare 扩展：https://github.com/finanalyzer/openbb_akshare
- AKShare：https://github.com/akfamily/akshare
- stock-sdk：https://github.com/chengzuopeng/stock-sdk
- stockdata-hub：https://github.com/weijia/stockdata-hub
- FinFlux：https://github.com/FLIER001/FinFlux
- stock-data-mcp：https://github.com/openstockdata/stock-data-mcp
- stockhub-mcp：https://github.com/TimWu0101/stockhub-mcp
- Yquoter：https://github.com/Yquoter/Yquoter
- Qlib：https://github.com/microsoft/qlib
- TickDB（开源文档/客户端，数据偏商业）：https://github.com/tickdb/tickdb-unified-realtime-marketdata-api
- EasyQuotes：https://github.com/easyquotes/easyquotes

---

## 11. 附录：DojoAgents 金融工具与数据依赖速查

| Agent/SDK 工具倾向 | 数据依赖 | TickFlow | 开源中间层（AKShare/stock-sdk 等） | 需另寻/自建 |
| --- | --- | --- | --- | --- |
| `dojo.sdk.stock.current_quote` | 实时/日终报价 | ✅ | ⚠️ 有，但公开源常延迟 | 生产建议授权源 |
| `dojo.sdk.stock.kline` | OHLCV + 复权 | ✅（美港分钟弱） | ✅ 日 K 较强 | 美港分钟看授权源 |
| `dojo.sdk.benchmark.kline` | 指数 K 线 | 部分（A 股指数强） | 部分 | 美港基准核验 |
| `dojo.sdk.stock.ystock_info` | 画像元数据 | 部分 | 部分 | 补齐字段 |
| `dojo.sdk.stock.fin_indicators` | 财务指标 | 部分（偏 A） | 部分（偏 A） | 美港基本面 |
| `dojo.sdk.stock.main_income` | 主营构成 | ❌ | 弱/不稳定 | ✅ |
| `dojo.sdk.stock.news` | 个股新闻 | ❌ | 部分有 | 生产建议 EODHD/同花顺等 |
| `dojo.sdk.stock.event_remind` | 公司事件 | ❌（官方不做事件接口） | 弱 | ✅ Longbridge/TickDB/Tushare |
| `dojo.sdk.forex.kline` | 外汇 | ❌ | 部分（AKShare 等） | 视需求 |
| `dojo.sdk.sector.info/relations` | 板块体系 | ❌ | ❌ 无 Dojo L1–L3 等价 | ✅ 或继续 HF |
| `dojo.sdk.sector.precomputed_*` | 派生 | 可自算 | ❌ | 自建（依赖板块体系） |
| `dojo.sdk.analysis.*` | 研究产物 | ❌ | ❌ | 自研/HF |

---

*本报告基于 2026-12-03 的代码与公开网页信息整理；后续补充了开源数据中间层调查。第三方价格、星标与套餐可能随时变更，实施前请复核官方页面与授权条款。*
