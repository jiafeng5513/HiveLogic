import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'vite'

test('fill arrows sit beside the candle and point at the fill price', async () => {
  const result = await build({
    configFile: false, logLevel: 'error', publicDir: false,
    plugins: [{
      name: 'fill-marker-entry', enforce: 'pre',
      resolveId(id) {
        if (id === 'fill-test' || id.endsWith('/fill-test') || id.endsWith('\\fill-test')) return '\0fill-test'
        if (id === '@tradecanvas/chart') return '\0chart'
      },
      load(id) {
        if (id === '\0chart') return `
          export function overlayScale(frame) {
            return {
              indexToX: i => 50 + i * 24,
              priceToY: p => 220 - p,
              barWidth: 10,
              visible: { from: 0, to: frame.data.length - 1 }
            }
          }
        `
        if (id === '\0fill-test')
          return `export { hitFillSideArrow, placeFillArrow, placeFillSideArrow, studyFillMarkers } from '/src/renderer/src/components/studyFillMarkers.ts'`
      }
    }],
    build: { write: false, minify: false, lib: { entry: 'fill-test', formats: ['es'] } }
  })
  const chunk = [result].flat()[0].output.find(item => item.isEntry)
  const { hitFillSideArrow, placeFillArrow, placeFillSideArrow, studyFillMarkers } = await import(
    'data:text/javascript;base64,' + Buffer.from(chunk.code).toString('base64')
  )

  const highY = 40, lowY = 80, size = 10, gap = 5, top = 10, bottom = 200
  const buyTip = placeFillArrow('buy', highY, lowY, size, gap, top, bottom)
  const sellTip = placeFillArrow('sell', highY, lowY, size, gap, top, bottom)
  assert.ok(buyTip >= lowY + gap, 'buy triangle stays below the candle')
  assert.ok(sellTip <= highY - gap, 'sell triangle stays above the candle')

  const beside = placeFillSideArrow(50, 10, 120, 10, 3, 2, 198)
  assert.equal(beside.dir, 'left')
  assert.ok(beside.tipX >= 50 + 5 + 3, 'arrow tip stays to the right of the candle body')
  assert.equal(beside.y, 120)

  const flipped = placeFillSideArrow(190, 10, 80, 10, 3, 2, 198)
  assert.equal(flipped.dir, 'right')
  assert.ok(flipped.tipX <= 190 - 5 - 3, 'near the right edge the arrow flips to the left side')

  const plugin = studyFillMarkers([
    { time: 1, price: 101.5, side: 'buy' },
    { time: 2, price: 99, side: 'sell', color: '#459aff', label: '#1 卖' }
  ])
  assert.equal(plugin.plugin.descriptor.id, 'study-fill-markers')
  assert.deepEqual(plugin.marks.map(m => [m.side, m.price, m.label]), [
    ['buy', 101.5, undefined],
    ['sell', 99, '#1 卖']
  ])

  const ops = []
  const ctx = {
    save() {}, restore() {}, beginPath() { ops.push(['begin']) },
    rect() {}, clip() {}, closePath() {},
    moveTo(x, y) { ops.push(['move', x, y]) },
    lineTo(x, y) { ops.push(['line', x, y]) },
    arc(x, y, r) { ops.push(['arc', x, y, r]) },
    fill() { ops.push(['fill']) }, stroke() { ops.push(['stroke']) },
    fillRect() {}, fillText() {}, measureText: text => ({ width: text.length * 7 }),
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: ''
  }
  const axisOps = []
  const axisCtx = {
    save() {}, restore() {},
    fillRect(x, y, w, h) { axisOps.push(['rect', x, y, w, h, axisCtx.fillStyle]) },
    fillText(text, x, y) { axisOps.push(['text', text, x, y, axisCtx.fillStyle]) },
    fillStyle: '', font: '', textAlign: '', textBaseline: ''
  }
  const drawn = studyFillMarkers([
    { time: 1, price: 100, side: 'buy' },
    { time: 2, price: 108, side: 'sell' }
  ])
  drawn.plugin.render(ctx, {
    data: [
      { time: 1, open: 100, high: 104, low: 96, close: 102 },
      { time: 2, open: 108, high: 112, low: 105, close: 107 }
    ],
    viewport: { chartRect: { x: 0, y: 0, width: 200, height: 220 } }
  })
  assert.equal(ops.filter(op => op[0] === 'arc').length, 0)
  const tips = ops.filter(op => op[0] === 'move')
  assert.equal(tips.length, 4)
  const sideTips = tips.filter(op => op[2] === 120 || op[2] === 112)
  const triangleTips = tips.filter(op => op[1] === 50 || op[1] === 74)
  assert.equal(sideTips.length, 2)
  assert.ok(sideTips[0][1] > 50 + 5, 'buy arrow tip is beside the first candle')
  assert.equal(sideTips[0][2], 120, 'buy arrow points at the fill price')
  assert.ok(sideTips[1][1] > 74 + 5, 'sell arrow tip is beside the second candle')
  assert.equal(sideTips[1][2], 112, 'sell arrow points at the fill price')
  const buyLowY = 220 - 96
  const sellHighY = 220 - 112
  assert.equal(triangleTips[0][1], 50)
  assert.ok(triangleTips[0][2] > buyLowY, 'buy triangle stays below the candle low')
  assert.equal(triangleTips[1][1], 74)
  assert.ok(triangleTips[1][2] < sellHighY, 'sell triangle stays above the candle high')

  assert.equal(drawn.hits.length, 2)
  const buyHit = hitFillSideArrow(drawn.hits, { x: sideTips[0][1] + 4, y: 120 + 2 })
  assert.equal(buyHit?.price, 100)
  assert.equal(buyHit?.y, 120)
  assert.equal(hitFillSideArrow(drawn.hits, { x: 10, y: 10 }), undefined)
  assert.equal(drawn.hits[0].color, '#1fa874')
  assert.equal(drawn.axis.plugin.descriptor.layer, 'ui')
  drawn.axis.plugin.render(axisCtx, {
    data: [],
    viewport: { chartRect: { x: 0, y: 0, width: 200, height: 220 }, priceAxisWidth: 70 },
    theme: { font: { sizeSmall: 11, family: 'sans-serif' } }
  })
  assert.equal(axisOps.length, 0)
  drawn.snap = { price: 100, label: '100.00', color: '#1fa874' }
  drawn.axis.plugin.render(axisCtx, {
    data: [],
    viewport: { chartRect: { x: 0, y: 0, width: 200, height: 220 }, priceAxisWidth: 70 },
    theme: { font: { sizeSmall: 11, family: 'sans-serif' } }
  })
  assert.deepEqual(axisOps[0], ['rect', 201, 110, 68, 20, '#1fa874'])
  assert.deepEqual(axisOps[1], ['text', '100.00', 208, 120, '#fff'])
})
