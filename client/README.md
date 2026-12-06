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