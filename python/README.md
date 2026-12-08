# HiveLogic Python SDK

本地指标运行时：可 import 的 `hivelogic` 包 + FastAPI 进程（health / calculate）。

## 开发环境

```bash
cd python
python3 -m venv .venv
source .venv/bin/activate
pip install -e .
```

启动服务（Electron 主进程也会这样拉起）：

```bash
hivelogic-server --host 127.0.0.1 --port 18765
# 或: python -m hivelogic.server --host 127.0.0.1 --port 18765
```

环境变量：

| 变量 | 作用 |
| --- | --- |
| `HIVELOGIC_PYTHON_PORT` | 默认端口（未传 `--port` 时） |
| `HIVELOGIC_WORKSPACE` | 工作区路径（日志/诊断用，可选） |
