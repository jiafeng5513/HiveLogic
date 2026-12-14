# 参考项目分析：DeepSeek Harness（DSH）

> 编写日期：2026-12-14（Asia/Shanghai）  
> 远程：[`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness)  
> 文档：https://deepseek-harness.github.io/deepseek-harness/  
> 产品页：https://www.deepseek.com/en/harness/  
> 关联战略：[5-智能体技术路线.md](./5-智能体技术路线.md)  
> 原则：只读调研；结论服务于 HiveLogic 工作台 Copilot，不作为立即嵌库依据。

---

## 0. 一句话定位

DeepSeek Harness（`dsh`）是 DeepSeek 开源的 **通用 Agent Harness**：「一切皆插件」（Cordis）、自带 agent-loop、工具、会话持久化、权限审批，以及 Web / 桌面 / CLI 等 profile。它是**编码助手型运行时底座**，不是交易终端，也不是金融多智能体研究产品。

状态：官方标明 **developer preview**，迭代快，**会有破坏性变更**。许可证：MIT。

注意：仓内旧文里的 **DSA** = `daily_stock_analysis`；**DSH** = DeepSeek Harness。二者无关。

---

## 1. 主要能力（与 HiveLogic 相关的切片）

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| Agent 创建 / resume / followup / steer / cancel | 有 | `dsh-agent` + `dsh-agent-loop` |
| 模型请求 → 流式响应 → 工具执行 → 会话落盘 | 有 | 标准 call-model / run-tools 循环 |
| 内置工具 | 有 | 文件编辑、shell、web search、HTTP fetch、子 Agent、任务/目标跟踪等 |
| 写操作人工审批 / 工作区沙箱 | 有 | base profile 默认策略；写文件限工作区、危险操作询问 |
| 多厂商模型 | 有 | 默认 DeepSeek；可配其他 / OpenAI 兼容端点 |
| Web UI / 桌面 / headless / SDK / ACP profile | 有 | `npx @deepseek-ai/dsh web` 等 |
| 专业 K 线看盘 / 图表标注 | **无** | 非产品范围 |
| 交易 / 回测 / 行情中台 | **无** | 非产品范围 |

### 1.1 与「把应用变成 Agent 的手」相关的生态点

社区/生态存在 **frontend-tools** 一类桥接：应用（浏览器 / Electron / Tauri）经回环 WebSocket 向 DSH 注册私有工具，模型调用转发回应用执行；写工具可走 DSH 审批通道。这与「图表 API 必须在渲染进程执行」同构，是 HiveLogic **若未来旁路接入 DSH** 时最相关的对接面，而不是把 Cordis 嵌进客户端。

---

## 2. 对本系统的启示

### 2.1 值得借鉴

- turn / step 生命周期、取消与 inbox 语义
- 工具注册表 + 写操作审批 + 工作区沙箱
- 会话持久化与 resume
- 「应用侧持有真实工具实现、harness 只编排」的分层（尤其 frontend-tools 思路）

### 2.2 不适用 / 不建议默认做的

- 把整个 DSH + Cordis **嵌成** HiveLogic 唯一 Agent 运行时（体积、破坏性变更、与现有 Electron 壳双栈）
- 绑死 DeepSeek 一家模型
- 指望 DSH 提供看盘、画线、Python 指标契约——这些必须是 HiveLogic 自有 Facade
- 用 DSH 替代已规划的 Demo+ / 回测 / H2 主线顺序

### 2.3 与默认路线的关系

见 [5-智能体技术路线.md](./5-智能体技术路线.md)：

- **MVP**：Electron/TS 薄 agent loop + `Chart` / `Workspace` / `Market` Facade  
- **可选后期**：旁路进程跑 DSH，经 frontend-tools（或等价协议）挂载同一套 Facade  
- **不默认**：DSH 内嵌为内核

---

## 3. 与其它参考的相对位置

| 参考 | 相对 DSH |
| --- | --- |
| OpenBB Copilot | 更接近「终端内侧栏分析助手」产品位；DSH 更偏通用 harness |
| vscode Copilot Chat | 更接近「编码 Agent UX」可读实现；DSH 更偏可插拔运行时与权限 |
| TradingView-MCP | 能力清单（控图）可学；实现路径（CDP）不可学；与 DSH 正交 |
| TradingAgents | 金融研究 Skills / 证据链可学；不是 harness 底座 |
| DSA / Dojo | 数据与批处理；与 DSH、与工作台 Copilot 主线都弱相关 |

---

## 变更记录

- 2026-12-14：初稿。定位、能力切片、借与不借、与 HiveLogic 默认薄循环 / 可选旁路关系。
