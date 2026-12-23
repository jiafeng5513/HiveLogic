<script setup lang="ts">
import { computed } from 'vue'
import type { StudyReport, StudyRequest } from '@shared/ipc'

const props = defineProps<{
  report: StudyReport
  request: StudyRequest
  zone: string
  sizing: string
  stamp: (time: number) => string
}>()
const sections = computed(() => {
  const { report: r, request: req, stamp } = props
  const { performance: p, runtime } = r
  const percent = (value: string) => Number(value).toLocaleString('zh-CN', {
    style: 'percent', maximumSignificantDigits: 12
  })
  return [
    { title: '策略与参数', rows: [
      ['策略文件', runtime.strategyPath], ['源码摘要', r.revision],
      ['实际参数', JSON.stringify(r.inputs, null, 2)]
    ] },
    { title: '行情与时间', rows: [
      ['市场', [req.exchange, req.product, req.symbol, req.timeframe].join(' · ')],
      ['行情来源', req.history ? '本地历史 · OKX' : '图表已收盘行情'],
      ['行情快照', r.snapshotId ?? '图表行情未保存独立快照'],
      ['运行时区', props.zone], ['请求时间', stamp(req.asOfMs)],
      ['预热', r.warmup ? stamp(runtime.firstBar) + ' 起，共 ' + r.warmup + ' 根' : '无'],
      ['首根开盘', stamp(r.decisionIndex[0].time)],
      ['末根收盘', stamp(p.curve[p.curve.length - 1].time)],
      ['统计根数', r.decisionCount]
    ] },
    { title: '账户与撮合', rows: [
      ['初始资金', p.initial + ' 报价币'], ['默认仓位', props.sizing + '，策略指定优先'],
      ['单边费率', percent(p.feeRate)], ['单边滑点', percent(p.slippage)],
      ['成交规则', '收盘后决策，下一根开盘按买高卖低计滑点。现货只做多，一次建仓、全部平仓。资金不足拒绝。'],
      ['数量与估值', '允许小数数量，未模拟最小订单和部分成交。持仓按收盘估值，期末不强平。']
    ] },
    { title: '运行环境', rows: [
      ['系统', runtime.platform], ['Python', runtime.python],
      ['解释器', runtime.interpreter], ['HiveLogic SDK', runtime.sdk]
    ] }
  ]
})
</script>

<template>
  <div class="run-info">
    <section v-for="group in sections" :key="group.title">
      <h3>{{ group.title }}</h3>
      <dl>
        <template v-for="[key, value] in group.rows" :key="key">
          <dt>{{ key }}</dt><dd>{{ value }}</dd>
        </template>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.run-info { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 16px 28px; padding: 8px 14px 18px; user-select: text }
h3 { font-size: 13px; margin: 0 0 8px; padding-bottom: 6px; border-bottom: 1px solid var(--border) }
dl { display: grid; grid-template-columns: 6em minmax(0, 1fr); gap: 6px 10px; margin: 0; line-height: 1.5 }
dt { color: var(--text-muted) }
dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere }
</style>
