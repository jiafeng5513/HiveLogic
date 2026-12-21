# HiveLogic Client

Electron + Vue 3 + TradeCanvas 桌面客户端（按 [`docs/implementation/01-重启.md`](../docs/implementation/01-重启.md)）。

## 开发

```bash
cd client
npm install
npm run dev
```

开发态启动优先打开仓库根目录的 [`../workspace`](../workspace)（覆盖上次工作区；可用 `HIVELOGIC_WORKSPACE` 覆盖）。  
Release 仍恢复上次工作区，否则进起始页；「新建工作区」会从同一模板复制参考内容。主图默认通过 Binance 公开行情加载 `BTCUSDT` / `1h`。

## 客户端检查

在 client 目录运行 `npm run typecheck` 检查主进程、预加载、构建配置和 Vue 渲染进程。运行 `npm run build` 验证打包。

`npm run test:dock` 在 Node 和 jsdom 中挂载底部 Dock 与回测组件，模拟图表、行情和窗口尺寸变化，检查折叠、最大化、交易聚焦、跨图恢复、固定报告、跨区移动和布局恢复。编辑器测试使用模拟 Monaco，验证同一实例、视图状态恢复调用和延迟保存。无需启动 Electron 或访问交易所。实际像素布局、原生拖动和图表绘制仍需在可启动桌面窗口的环境中按[计划 13](../docs/implementation/13-工作区布局与Dock系统改造.md)验收。
