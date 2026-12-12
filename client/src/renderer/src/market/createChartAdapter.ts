import { BinanceAdapter } from '@tradecanvas/chart'
import { binanceAdapterEndpoints, type ExchangeId, type ProductKind } from './types'
import { createOkxAdapter } from './okxAdapter'

/** Build the TradeCanvas DataAdapter for an exchange × product. */
export function createChartAdapter(exchange: ExchangeId, product: ProductKind) {
  if (exchange === 'okx') return createOkxAdapter()
  return new BinanceAdapter(binanceAdapterEndpoints(product))
}
