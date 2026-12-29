# HiveLogic 项目协作说明

## macOS 上调试和验收 Electron

在本项目的 macOS 受限沙箱中，Electron 曾在 AppKit 注册应用时（`_RegisterApplication`、`NSApplication init`）以 `SIGABRT` 退出，触发系统崩溃弹窗。隐藏窗口和离屏渲染也会初始化 AppKit。

- 需要启动 Electron 时，从第一次运行就申请在沙箱外执行对应命令（Codex 使用 `sandbox_permissions: "require_escalated"`）。例如在 `client/` 运行 `npm run dev`、`npm run verify:courses`、`npm run verify:learning` 或 `npm run verify:workbench`。不要先在受限沙箱里试跑。
- 普通构建、类型检查和不启动 Electron 的单元测试继续在沙箱内运行。将这些步骤与 Electron 启动命令分开执行。
- 若无法获得权限，不要在沙箱内反复启动 Electron。继续完成可运行的检查，明确记录未验收项。若沙箱外仍崩溃，检查终端输出和 `~/Library/Logs/DiagnosticReports/Electron-*.ips`，按实际调用栈排查。
