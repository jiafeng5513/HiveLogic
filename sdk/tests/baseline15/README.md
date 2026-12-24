# 计划 15.0 · 迁移前的 SDK 行为与性能基线

基准版本为 `847107d`。从该提交单独导出的 workspace 与本地采集结果逐字节一致。样本名单见 [cases.py](cases.py)，只运行受版本管理的 12 个指标和 2 个策略。另存一份行情，共 15 个 gzip 压缩的 JSON 文件。

## 如何复查

在 sdk 目录运行以下命令，使用已安装项目依赖的 Python。

```sh
python -m pytest -q tests/baseline15
python -m tests.baseline15.capture ../baseline15-candidate --repeats 7
```

第一条命令在临时目录采集候选值，失败时显示首个差异的字段路径和数组位置。第二条用于手动复测耗时，输出路径必须尚不存在。用 Python 的 `gzip.open` 和 `json.load` 可检查任一文件。迁移时只调整 [适配代码](cases.py)，保留 expected 中的旧结果。发现旧逻辑缺陷时先记录差异与原因，再单独审查基线变更。

## 输入与比较规则

- 合成行情从 2025-03-01 00:00 UTC 开始，共 768 根 1h K 线。市场标识为 OKX 现货 BTC-USDT，图表时区 Asia/Shanghai。样本跨越纽约夏令时切换，包含趋势、震荡、放量和末根突破。默认截止于末根收盘。
- 指标使用默认参数，另为 williams_vix_fix 开启 hp、sd，为 sr_channels 开启 showPivots、showBroken、ma1Enabled、ma2Enabled、probeVertical。保留有效参数、时间轴、逐根数值和空位、线与填充、参考线、样式和绘图对象顺序。先解析颜色再比较，允许调色板重新编号。
- demo 和 vegas 分别追加末根及替换末根，结果应与全量计算一致。breakout 另测收盘前 1 毫秒、收盘确认和冲高回落。末根只有在收盘确认突破时才出现标记。
- 策略采用最后 300 根，默认参数，预热 3 根、决策 297 根。初始资金 1001，单边手续费 0.1%，滑点 0.05%。报告排除 runtime 和 revision，保留决策理由、拒单、成交、权益与绩效。两套策略最后一笔意图都缺少下一根开盘价，breakout 另有 49 次已持仓拒单。
- 浮点数用 math.isclose，相对容差 1e-10，绝对容差 1e-8。时间戳、空位、布尔值、状态与十进制金额字符串精确匹配。测试覆盖 SDK 输出，图表实际像素与交互留待桌面验收。

| 策略 | 成交 | 已平仓 | 盈 / 亏 | 净损益 | 最大回撤 |
| --- | ---: | ---: | ---: | ---: | ---: |
| breakout | 20 | 10 | 5 / 5 | 35.3117 | 1.0124% |
| volume_breakout | 10 | 5 | 2 / 3 | 20.8676 | 0.7103% |

## 首次测量

macOS arm64，Python 3.15.2，NumPy 2.5.5。每个脚本先跑一次，再取同进程 7 次墙钟耗时的中位数。指标走 run_calculate，策略走 study。计时排除行情生成、指标输出整理、JSON 编码和写盘。字节数为对照数据压缩前的紧凑 UTF-8 JSON 大小。该表用于同环境复测，不设跨机器耗时门槛。

| 样本 | 中位数（ms） | 字节 |
| --- | ---: | ---: |
| demo | 0.45 | 21960 |
| vegas | 0.32 | 60631 |
| breakout 指标 | 2.53 | 15592 |
| adx_di | 1.01 | 52512 |
| wavetrend | 0.54 | 53208 |
| macd | 0.56 | 80615 |
| squeeze_momentum | 4.29 | 43243 |
| williams_vix_fix | 2.38 | 75041 |
| supertrend | 0.74 | 63585 |
| ut_bot | 0.54 | 29736 |
| sr_channels | 5.86 | 51495 |
| ict_killzones | 2.85 | 28037 |
| breakout 策略 | 109.98 | 183165 |
| volume_breakout 策略 | 93.09 | 163398 |
