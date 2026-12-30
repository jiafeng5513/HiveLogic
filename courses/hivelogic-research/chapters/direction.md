# 用 Python 表达一根线

先写下三个动作。读开盘，读收盘，用后者减去前者。若差值是负数，你的程序应当把标记放到哪一根？

```hivelogic-chart
../charts/trace.json
```

## 从数值走到真假

`bar.open` 和 `bar.close` 取出当前根的两个值。`change = bar.close - bar.open` 把差值存进变量。单个等号是赋值，两个等号才是在问两边是否相等。`True` 和 `False` 分别表示真和假。

```python
up = [False] * len(ctx.bars)
for i, bar in enumerate(ctx.bars.closed):
    change = bar.close - bar.open
    up[i] = change > 0
```

第一行给每根预留一个格子。循环每次给出编号 i 和对应价格 bar，编号从 0 开始。冒号下面缩进的两行每次一起执行。若把最后一行退到循环外，三根都收完时它只会写最后一个格子。

| i | 开 | 收 | 差值 | 收高 | 收低 | 相等 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 98 | 99 |  |  |  |  |
| 1 | 101 | 99 |  |  |  |  |
| 2 | 100 | 100 |  |  |  |  |

[查看并提取开收方向](../examples/direction.py)

先在纸上把三列真假分别写成列表，再看源码。第三根还没结束时，最后一个相等标记该怎么填？

```hivelogic-answer
逐列读取
差值是 1、−2、0。都收完时，收高列为真、假、假，收低列为假、真、假，相等列为假、假、真。若最后一根还在变化，三个列表仍各有三格，末格都为假。只给已收盘根执行循环，绘图长度保留完整。
```

## 把方向换成长度

实体为 `abs(change)`。下影为 `min(bar.open, bar.close) - bar.low`，上影为 `bar.high - max(bar.open, bar.close)`。算算第二根和第三根。为什么不能直接用下影除以实体？

```hivelogic-answer
先检查分母
第二根实体 2，上下影各 1。第三根实体 0，上下影各 4。不能除以零。下一章先排除零实体，再用乘法比较。
```
