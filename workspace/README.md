# HiveLogic 默认工作区（开发 + Release 模板）

本目录是仓库内置工作区：

- **开发 / CI**：客户端默认打开这里，便于托管测试用指标与策略并在各机器间同步。
- **Release**：作为「新建工作区」模板复制到用户选择的目录；安装包内只读模板，用户长期编辑落在自己的副本。

## 目录约定

```text
workspace/
  indicators/     # 自定义指标脚本（随仓提交）
  strategies/     # 策略（第一版可空）
  .hivelogic/
    workspace.json  # 可共享元数据（随仓提交）
    local.json      # 本机 UI 会话（W1；gitignore，勿提交）
```

`local.json` 含：workbench 模式/分栏比例、左右 Dock 树、主区 Tab、用户图表布局、启用的指标（相对路径）。

## 环境变量

- `HIVELOGIC_WORKSPACE`：覆盖默认工作区绝对路径（云端 / 本地调试可用）。
