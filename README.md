# HiveLogic

本仓库已重启。当前 `main` 是新的起点。

此前的代码保存在 [`legacy`](https://github.com/jiafeng5513/HiveLogic/tree/legacy) 分支。

文档见 [`docs/`](./docs/README.md)：[`strategy/`](./docs/strategy/)（战略规划）与 [`implementation/`](./docs/implementation/)（实施细节）。当前 Python 基础设施见 [`docs/implementation/07-Python基础设施.md`](./docs/implementation/07-Python基础设施.md)。

## 客户端

```bash
cd client
npm install
npm run dev
```

开发态默认打开仓库内 [`workspace/`](./workspace)（测试指标/策略放这里，可随仓同步）。也可用环境变量 `HIVELOGIC_WORKSPACE` 指定其它目录。

## Python SDK（`sdk/`）

```bash
cd sdk
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
pytest
```

- **import / PyPI 名：** `hivelogic`（文件夹名是 `sdk`，不是包名）
- Electron：若存在 `sdk/.venv` 会自动选中；否则状态栏提示未配置，请到设置 → Python 环境管理创建 venv / 安装包
- 也可用 `HIVELOGIC_PYTHON` 指定解释器；`HIVELOGIC_SDK_ROOT`（或旧名 `HIVELOGIC_PYTHON_ROOT`）指向含 `pyproject.toml` 的 SDK 根
- 不二次分发 Python 解释器；禁止往系统 Python 安装核心包
