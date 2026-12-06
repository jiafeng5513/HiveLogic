# HiveLogic

本仓库已重启。当前 `main` 是新的起点。

此前的代码保存在 [`legacy`](https://github.com/jiafeng5513/HiveLogic/tree/legacy) 分支。

文档见 [`docs/`](./docs/README.md)：[`strategy/`](./docs/strategy/)（战略规划）与 [`implementation/`](./docs/implementation/)（实施细节）。

## 客户端

```bash
cd client
npm install
npm run dev
```

开发态默认打开仓库内 [`workspace/`](./workspace)（测试指标/策略放这里，可随仓同步）。也可用环境变量 `HIVELOGIC_WORKSPACE` 指定其它目录。
