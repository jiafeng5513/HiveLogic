# HiveLogic 文档

**迷茫时先读[《产品理念 · 为什么要做这件事》](./strategy/产品理念.md)。** 决定是否扩展功能时看[功能边界](./strategy/1-功能边界.md)，安排下一步看[待办事项](./待办事项.md)。

## 按任务查阅

| 想了解什么 | 从哪里开始 |
| --- | --- |
| 外部 Codex 如何操作 HiveLogic | [人与智能体共用的研究工作台](./strategy/6-人与智能体共用的研究工作台.md) → [计划 20 · 应用接口与 MCP](./implementation/20-HiveLogic应用接口与MCP.md) |
| 当前做到哪一步 | [总体规划](./implementation/02-总体规划.md)记录里程碑，[待办事项](./待办事项.md)跟踪尚未验收的工作 |
| 接手编辑器和快捷键 | [计划 16 的修复与复验记录](./implementation/16-Python编辑器与语言智能服务.md#修复与复验记录)，再看更新后的人工检查清单 |
| 编写和验证研究脚本 | [算法复用](./implementation/12-Python个人算法库与策略基础架构设计.md) → [SDK 声明](./implementation/15-Python%20SDK%20声明体系与开发体验重构.md) → [回测](./implementation/10-策略回测.md) |
| 体验交互式教材 | 从新标签页进入「教学」。新版参见[三册规划](./蜡烛图三册教材规划.md)与[计划 19 · 初学者体验优化](./implementation/19-三册教材初学者体验优化.md)。旧版及工作台参见[验收记录](./implementation/18-交互式教材与教学工作台.md#第二轮实施与验证)、[教材创作指南](./教材创作指南.md)、[蜡烛图教材内容规划](./蜡烛图教材内容规划.md)、[全书审校记录](./蜡烛图教材审校记录.md)、[第 3～20 章体验清单](./蜡烛图教材用户体验验收清单.md)及[二十章教材](../courses/candlestick-basics/course.json)。[多窗口](./implementation/17-多窗口与多屏工作区.md)仍未排期 |

## 目录分工

| 目录 | 职责 |
| --- | --- |
| [`strategy/`](./strategy/) | 战略与调研：整理大纲、功能边界、现有盘点、参考项目、数据域设想 |
| [`implementation/`](./implementation/) | 实施主线：重启共识、总体规划与进度、子系统开发计划 |
| [`pine_scripts/`](./pine_scripts/) | [指标](./pine_scripts/indicators/)与[策略](./pine_scripts/strategy/)参考样本，配合计划 09、11 阅读 |

## 战略（strategy）

当前方向以产品理念和功能边界为准。早期调研保留当时背景。

| 文档 | 说明 |
| --- | --- |
| [产品理念](./strategy/产品理念.md) | 产品出发点与取舍依据 |
| [0-个人交易系统整理大纲.md](./strategy/0-个人交易系统整理大纲.md) | 早期整理骨架 |
| [1-功能边界.md](./strategy/1-功能边界.md) | 研究流程、个人算法库与本期范围 |
| [2-现有功能盘点.md](./strategy/2-现有功能盘点.md) | 重启前仓库功能盘点 |
| [3-参考项目-大纲.md](./strategy/3-参考项目-大纲.md) | 参考项目对照总览（含 2026-12-14 Agent 向补记） |
| [3-参考项目-*.md](./strategy/) | 各参考项目专文（含 [OpenBB](./strategy/3-参考项目-OpenBB.md)、[DeepSeek Harness](./strategy/3-参考项目-DeepSeekHarness.md)） |
| [4-数据源和数据中台.md](./strategy/4-数据源和数据中台.md) | 数据域规划（待补） |
| [5-智能体技术路线.md](./strategy/5-智能体技术路线.md) | 工作台 Copilot 的技术路线与早期调研 |
| [人与智能体共用的研究工作台](./strategy/6-人与智能体共用的研究工作台.md) | 统一助手、三个入口、上下文、记忆、用户技能与长期改进方向 |

## 实施（implementation）

[实施目录](./implementation/README.md)按编号索引各计划。编号用于引用，排期以未完成清单为准。

| 文档 | 说明 |
| --- | --- |
| [01-重启.md](./implementation/01-重启.md) | 图表客户端与 Python 运行时的产品共识 |
| [02-总体规划.md](./implementation/02-总体规划.md) | 总进度、已完成里程碑（P1～W1 / S1–S2+ ✅） |
| [03-Python指标运行时.md](./implementation/03-Python指标运行时.md) | Python 指标架构、契约、P1–P3 分期与验收 |
| [04-页面布局优化.md](./implementation/04-页面布局优化.md) | L1 页面布局（已完成）与窗口壳说明 |
| [06-标的筛选器.md](./implementation/06-标的筛选器.md) | S1/S2/S2+ 标的列表 / 多源筛选 / TradFi |
| [07-Python基础设施.md](./implementation/07-Python基础设施.md) | SDK / `ta` / 解释器选择与核心包向导（A/B 已验收） |
| [08-bugfix.md](./implementation/08-bugfix.md) | 2026-12-14 已确认缺陷（已全部修复） |
| [09-自定义指标能力对齐.md](./implementation/09-自定义指标能力对齐.md) | **Demo+ 计划**：自定义指标的画法、绘图对象、时段与对照样例 |
| [10-策略回测.md](./implementation/10-策略回测.md) | 同一规则的图上确认、历史事件与模拟成交 |
| [11-策略脚本调查](./implementation/11-策略脚本调查.md) | 八份社区策略的能力需求 |
| [12-Python 个人算法库与策略基础架构设计](./implementation/12-Python个人算法库与策略基础架构设计.md) | 公共算法、时间约束、执行和复现 |
| [13-工作区布局与 Dock 系统改造](./implementation/13-工作区布局与Dock系统改造.md) | 中央主文档区、底部 Dock、报告关联与受限跨区移动 |
| [计划 14](./implementation/14-仓位管理与交易风险控制.md) | 仓位管理与交易风险控制 |
| [计划 15](./implementation/15-Python%20SDK%20声明体系与开发体验重构.md) | Python SDK 声明、类型化参数、统一上下文与脚本迁移，已完成 |
| [计划 16](./implementation/16-Python编辑器与语言智能服务.md) | Python 编辑器与语言智能服务（16.0～16.7 已实现，16.8 人工通过 17 项，部分通过 3 项（17、19、20）） |
| [计划 17](./implementation/17-多窗口与多屏工作区.md) | 多窗口与多屏工作区（初步规划） |
| [计划 18](./implementation/18-交互式教材与教学工作台.md) | 交互式教材与教学工作台。已支持历史与模拟图表、进度、附件和创作预览，Mac 整机断网已通过，MacBook 触控板体验正常，待独立用户走查 |
| [计划 19](./implementation/19-三册教材初学者体验优化.md) | 学习中心、分步练习和三册回归 |
| [计划 20](./implementation/20-HiveLogic应用接口与MCP.md) | 20.1～20.6 已验收，见[双平台稳定性记录](./implementation/20.6-稳定性验收.md)和[21 个工具的开发者交接](./implementation/20.6-MCP开发者交接.md) |
| [计划 21](./implementation/21-原生AI助手与研究技能.md) | 原生 AI 助手与研究技能，[21.1 模型设置](./implementation/21.1-模型与供应商设置验收.md)已实测 DeepSeek 和 Kimi Code，Kimi 开放平台待验 |

新文档：调研/边界进 `strategy/`；正在落地的共识、进度与子系统计划进 `implementation/`。交叉引用用相对路径。
