# dojoagents_reference 文档索引

> 本目录汇集从 DojoAgents 借鉴分析出发、衍生出的所有 HiveLogic 发展规划文档。
> 维护规则：从 `dojoagents_reference_analysis.md` 衍生的计划文件一律放本目录。

## 文档谱系

```
dojoagents_reference_analysis.md        【L0 出发点】DojoAgents 借鉴分析（十节）
│                                       第九节提出三大方向：数据 → Agent → UI
│
├─【数据方向】已展开
│   │
│   └─ 00_data_inventory.md             【L1 盘点】HiveLogic 数据现状盘点
│       │                               （行情 fetcher / 故障转移 / 持久化 / 新闻管线）
│       ├─ 01_market_data_gateway_plan.md    【L2 计划】行情数据收敛（统一数据网关）
│       ├─ 02_news_pipeline_refactor_plan.md 【L2 计划】新闻/搜索管线重构
│       ├─ 03_data_asset_plan.md             【L2 计划】数据资产化：板块分类/预计算/持久化与主数据治理
│       └─ 04_deployment_topology_plan.md    【L2 计划】部署拓扑：个人服务器化（7×24 数据底座）
│
├─【Agent 方向】框架评估已完成，其余待展开
│   │
│   └─ 05_agent_framework_evaluation.md    【L2 评估】Agent 框架引入评估（CrewAI/AutoGen/MetaGPT/LangGraph）
│                                           结论：不引入；LangGraph 保持开放，融合 DojoAgents 经验后复评
│
└─【UI 方向】待展开（见分析文档第十节待办：SSE 流式 / 活动可视化）
```

## 三大方向状态

| 方向 | 状态 | 现有文档 | 下一步 |
|---|---|---|---|
| 数据 | **已盘点，计划就绪** | 00（盘点）、01（行情）、02（新闻）、03（资产化）、04（部署拓扑） | 启动顺序见 03/04 的协同章节（01 P1-2 → 04 P0+P1 → 03 → 01 P3，02 可并行） |
| Agent | 框架评估完成，其余待展开 | 05（框架评估：不引入，LangGraph 保持开放待复评） | Agent Loop 拆解、Harness 护栏落地、ConfigStore |
| UI | 待展开 | — | SSE 流式协议、Agent 活动可视化 |

## 编号规则

- 编号仅表示**数据方向内的文档顺序**（00 盘点 → 01/02 细化计划），新文档顺延（03、04…）
- Agent / UI 方向展开时在 README 中另立谱系分支，编号继续全局顺延
- 文档间的上下游关系以各文档头部的 `上游文档 / 衍生计划` 引用为准

## 核心脉络（一段话版）

从 DojoAgents 借鉴分析（第九节）得出核心诊断：**HiveLogic 的短板是数据工程而非数据源**——不需要完美数据源，需要"把混乱源头变成稳定资产"的管线。数据盘点（00）证实了这一诊断：同一能力存在 2-3 套并行实现。因此数据方向的工作性质是**收敛**：行情数据收敛为统一网关（01），新闻/搜索双管线收敛为统一存储+统一治理（02）。数据底座沉淀后，再依次展开 Agent 和 UI 方向。
