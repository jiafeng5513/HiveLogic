# Agent 框架引入评估：CrewAI / AutoGen / MetaGPT / LangGraph

> 评估日期：2026-09-05
> 上游文档：[dojoagents_reference_analysis.md](./dojoagents_reference_analysis.md) 第十节待办（对照其第 124 行结论：借鉴分层设计模式而非整体引入依赖）
> 结论：**当前不引入任何框架；对 LangGraph 保持开放，待 DojoAgents 经验充分融合后复评。**

---

## 一、结论

1. **AutoGen / MetaGPT / CrewAI：排除**（理由见第二节，分别为官方弃用、事实停更、场景错位 + 依赖过重）。
2. **LangGraph：暂不引入，但保持开放态度**。它是四家中唯一技术合格的候选（v1.0 LTS、依赖克制、StateGraph 模型匹配），但现阶段引入的收益兑不了现（见第三节绑定成本）。
3. **复评时点**：待 DojoAgents 借鉴经验（Agent Loop 多轮工具化、Harness 护栏、ConfigStore、SSE 流式等，见分析文档第十节剩余待办）充分融合进 HiveLogic 之后，重新评估 LangGraph。届时两个前提可能改变：① 编排核心已从业务代码中解耦，迁移成本下降；② 若届时出现真正的动态编排需求（运行时任务图、中断恢复、复杂 HITL），LangGraph 的增量将值回票价。
4. 在此之前，缺失能力（token 级流式、orchestrator 拆分、审批流、并行组泛化）作为**独立小任务**逐个补齐，不寄希望于框架打包解决（见第四节）。

---

## 二、四家框架现状核查（2026-09 时点）

| 框架 | 现状 | 判定 |
|---|---|---|
| **AutoGen** | **已进入维护模式**。微软官方将 AutoGen 与 Semantic Kernel 合并为 **Microsoft Agent Framework**（2026-02 达 RC，现已 1.0 GA），AutoGen 只收安全补丁、不再加功能；社区分叉 AG2 又二次分裂为 `ag2` v1.0（全新协议框架，非兼容升级）与 `ag2-classic`（冷冻旧 API）。其 GroupChat 对话式模型与固定 DAG 分析 pipeline 天然错位 | **排除**——引入即登上已宣布弃用的船 |
| **MetaGPT** | **事实性停更**。PyPI 最新 0.8.2（2024-03），仓库动态停在 2025-03，团队已转向商业产品 MGX。定位为"软件公司 SOP 模拟"，与金融分析 pipeline 错位 | **排除** |
| **CrewAI** | 活跃（v1.15.20），但：① 56 个直接依赖，chromadb/lancedb/pdfplumber/OTel 全家桶为强制依赖，对 Electron 桌面打包是灾难；② Agent/Task/Crew 的"角色扮演"抽象面向开放式协作，Process 仅 sequential/hierarchical 两种，表达不了现有"并行组 + debate + 预算降级 + 风控硬改写"语义；③ prompt 黑盒、调试困难是社区长期痛点 | **排除**——收益/成本比最差 |
| **LangGraph** | **唯一合格**。v1.0 于 2025-10 发布并指定为 LTS（ACTIVE 至 2.0，其后至少 1 年维护），当前 1.2.x；直接依赖仅 6 个（langchain-core / langgraph-checkpoint / langgraph-prebuilt / langgraph-sdk / pydantic / xxhash），相对克制；StateGraph（state/nodes/edges + checkpoint）表达"DAG + 条件分支 + 并行 fan-out"是自然模型；Uber/LinkedIn/Klarna 等生产采用 | **候选，暂不引入，保持开放** |

---

## 三、收益 vs 绑定成本（以 LangGraph 为例论证）

### 3.1 前提事实：现有体系已是"领域特化框架"

对 `server/src/agent/` 的盘点显示，现有自研体系已具备绝大多数任务层框架能力：

- 工具注册 / schema 生成 / 按 agent 过滤 / 危险工具分级隐藏（ToolRegistry + @tool，22 个工具）
- ReAct 工具循环：步数上限、墙钟超时、步预算守卫、单步多工具线程并行、错误缓存（runner.py）
- 编排：quick/deep/autonomous 三模式、technical+intel 并行预执行、deep 模式惰性插入 skill agents
- **远超框架默认值的降级体系**：管线超时 → 段预算守卫（剩余 <15s 跳段）→ 非关键 stage 容错 → 从已完成 opinion 自动合成 partial dashboard
- debate（多空多轮 + 裁决）、风险三视角辩论、**风控对决策的硬性改写**（veto/降仓直接重写 dashboard 字段）
- 记忆/置信度校准、技能 YAML 热加载 + 市场 regime 路由 + 胜率加权聚合、DecisionLog 闭环验证
- LLM 治理：litellm 多 key Router、4 层模型 tier、fallback 链、thinking 模型适配、usage 持久化

### 3.2 LangGraph 的真实增量（诚实清单）

1. **Checkpoint/持久化**：中断恢复、time-travel 调试
2. **Human-in-the-loop interrupt**：图内断点等待人工输入
3. **Token 级 streaming** + 事件流（现有体系只有 stage 级 SSE 进度事件，确实没有 token 流）
4. **LangSmith 可观测性**（trace 链）
5. 声明式图定义：加节点/分支不必改 orchestrator 的 while 循环

### 3.3 绑定成本（为什么现阶段收益兑不了现）

1. **编排逻辑只占现有代码约 20%**。orchestrator.py（2100+ 行）的大头是 dashboard 归一化（~250 行）、风控改写、partial 合成、DecisionLog——这些**框架一概不管**，迁移后照样要自己写，还得塞进 LangGraph 的 state 模型
2. **litellm 冲突**：现有 LLM 治理全部建立在 litellm 直调上；LangGraph 需经 langchain-core 的 ChatModel 抽象，要么用 langchain-litellm 适配层（多一层间接，且与现有 litellm 版本钉扎可能冲突），要么重写适配层
3. **同步 → async 全链路改写**：LangGraph 是 async-first；现有管线全同步 + 线程池包裹
4. **回归面巨大**：22 个工具、DecisionLog、Dashboard/RiskVerdict schema、3 套提示词架构（quick 链式 / deep 辩论 / autonomous 两阶段）全部重新接线，现有 360 个测试是唯一保护网
5. **调试复杂度上升**：调试对象从"自己的代码"变成"自己的代码 + 框架 internals"——这正是重框架社区抱怨的根源

### 3.4 场景错位

框架的主战场是**开放式对话 agent**（下一步不确定 → 需要灵活图/loop）；HiveLogic 的 `/ask` 是**确定性分析 pipeline**（quick 固定 3 段、deep 固定 4 段 + 辩论，拓扑在编码期已确定）。为静态 DAG 引入图框架，是为用不到的运行时灵活性支付复杂度。Anthropic《Building effective agents》的观点印证：能用 workflow（代码编排）就不要用 agent（自主编排），框架只在真正需要动态性时才值回票价。

---

## 四、过渡路线：不引框架，补齐缺口

| 缺口 | 补齐方式（与框架无关） | 量级 |
|---|---|---|
| token 级流式 | llm_adapter 增加 `stream=True` 路径 + SSE 事件下发（用户体感最强） | 中 |
| orchestrator.py 2100+ 行巨型文件 | 拆分 dashboard 归一化 / 风控改写 / partial 合成为独立模块（纯内部重构，同时为将来可能的 LangGraph 迁移降成本） | 中 |
| HITL / 审批流 | 现有 `requires_approval` 标记已有雏形，在 SSE 层加确认事件即可 | 小 |
| 并行组硬编码（build_parallel_groups 只认 technical/intel） | 改为按依赖声明分组 | 小 |

## 五、LangGraph 复评触发条件（满足任一条即重启评估）

1. **DojoAgents 经验融合完成**：分析文档第十节的 Agent Loop / Harness / ConfigStore / SSE 待办落地，编排核心与业务 schema 解耦——迁移成本前提改变
2. **出现真正的动态编排需求**：agent 运行时需自主决定调用哪些子分析、动态生成任务图（超出当前静态链 + 惰性插入的表达能力）
3. **需要 checkpoint/中断恢复或复杂 HITL**：如盘中长时间分析任务的可恢复性、多轮人工确认介入 pipeline
4. LangGraph 2.0 发布前复评一次（1.0 LTS 窗口内），避免错过演进红利

> 复评时 LangGraph 为第一候选；Microsoft Agent Framework（AutoGen 后继）可作为第二观察对象，但其 .NET/Foundry 生态偏重企业云部署，与单机桌面定位匹配度待验证。

---

## 六、信息来源与时效

- LangGraph v1.0 公告与 LTS 政策：langchain.com 官方博客（2025-10-22）、docs.langchain.com release-policy；PyPI `langgraph` 1.2.x（2026-09 查询）
- AutoGen 维护模式公告：github.com/microsoft/autogen README CAUTION 与 Discussion #7066；Microsoft Agent Framework 迁移指南（learn.microsoft.com，2026-04 更新）与 RC 公告（2026-02-20）
- AG2 分裂：github.com/ag2ai/ag2 README（v1.0 起 `import ag2`，classic 迁至 ag2-classic）
- MetaGPT：PyPI `metagpt` 0.8.2（2024-03 后无新版本）；仓库动态止于 2025-03（MGX 商业化）
- CrewAI：PyPI `crewai` 1.15.20，56 个直接依赖（2026-09 查询）
- 现有体系能力盘点：`server/src/agent/` 全量代码走查（orchestrator.py / runner.py / llm_adapter.py / skills/ / reflection/ 等）
