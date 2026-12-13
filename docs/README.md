# HiveLogic 文档

文档按职责分成两套目录，避免早期调研与当前落地计划混在一起。

| 目录 | 职责 |
| --- | --- |
| [`strategy/`](./strategy/) | 战略与调研：整理大纲、功能边界、现有盘点、参考项目、数据域设想 |
| [`implementation/`](./implementation/) | 实施主线：重启共识、总体规划与进度、子系统开发计划 |

## 战略（strategy）

按编号阅读；多为重启前的调研与边界材料。

| 文档 | 说明 |
| --- | --- |
| [0-个人交易系统整理大纲.md](./strategy/0-个人交易系统整理大纲.md) | 早期整理骨架 |
| [1-功能边界.md](./strategy/1-功能边界.md) | 功能边界（待补） |
| [2-现有功能盘点.md](./strategy/2-现有功能盘点.md) | 重启前仓库功能盘点 |
| [3-参考项目-大纲.md](./strategy/3-参考项目-大纲.md) | 参考项目对照总览 |
| [3-参考项目-*.md](./strategy/) | 各参考项目专文 |
| [4-数据源和数据中台.md](./strategy/4-数据源和数据中台.md) | 数据域规划（待补） |

## 实施（implementation）

当前开发以本目录为准，建议按编号顺序读。

| 文档 | 说明 |
| --- | --- |
| [01-重启.md](./implementation/01-重启.md) | 图表客户端与 Python 运行时的产品共识 |
| [02-总体规划.md](./implementation/02-总体规划.md) | 总进度、已完成里程碑（P1～W1 / S1–S2+ ✅） |
| [03-Python指标运行时.md](./implementation/03-Python指标运行时.md) | Python 指标架构、契约、P1–P3 分期与验收 |
| [04-页面布局优化.md](./implementation/04-页面布局优化.md) | L1 页面布局（已完成）与窗口壳说明 |
| [05-未完成清单.md](./implementation/05-未完成清单.md) | 进行中主线 / polish / 远期 / 不做 |
| [06-标的筛选器.md](./implementation/06-标的筛选器.md) | S1/S2/S2+ 标的列表 / 多源筛选 / TradFi |
| [07-Python基础设施.md](./implementation/07-Python基础设施.md) | **当前主线**：SDK / `ta` / 解释器选择与核心包向导 |

新文档：调研/边界进 `strategy/`；正在落地的共识、进度与子系统计划进 `implementation/`。交叉引用用相对路径。
