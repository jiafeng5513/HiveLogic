import type { Catalogue, Course, Chapter } from './courses'

export const trilogy = ['candles-reading', 'price-structure', 'hivelogic-research'] as const
export const legacyId = 'candlestick-basics'
const [a, b, c] = trilogy
export const routes = {
  完整学习: { [a]: '*', [b]: '*', [c]: '*' },
  形态研究: {
    [a]: 'context hammer inverted engulf harami cross midpoint meeting stars island soldiers crows blend window methods tasuki round peaks overlap review',
    [b]: 'swings trend levels double triple shoulders neckline consolidation volume',
    [c]: 'engulf harami stars toolbox'
  },
  头肩专题: { [b]: 'double triple shoulders neckline', [c]: 'failure' },
  编程入门: { [c]: 'start direction ratio range context engulf harami stars toolbox average filters failure question events sweep split provenance signals report audit' }
} as const
export type Route = keyof typeof routes

export function routeChapters(course: Course, route: Route) {
  const mapping: Record<string, string> = routes[route]
  const ids = mapping[course.id]
  if (!ids || !trilogy.some(id => id === course.id)) return []
  if (ids === '*') return course.chapters
  return ids.split(' ').flatMap(id => course.chapters.find(ch => ch.id === id) ?? [])
}

export function checkRoutes(course: Course) {
  if (!trilogy.some(id => id === course.id)) return
  for (const [route, mapping] of Object.entries(routes)) {
    const ids = (mapping as Record<string, string>)[course.id]
    if (!ids || ids === '*') continue
    for (const id of ids.split(' ')) {
      if (!course.chapters.some(ch => ch.id === id)) throw Error(route + ' 缺少章节 ' + course.id + '/' + id)
    }
  }
}

export function chapterState(book: Course, chapter: Chapter) {
  const p = book.progress
  if (p?.completed.includes(chapter.id)) return '已完成'
  return p?.visited?.includes(chapter.id) || p?.chapter === chapter.id ? '学习中' : '未开始'
}

export function learningCenter(books: Catalogue) {
  const main = trilogy.map(id => {
    const installed = books.installed.find(b => b.id === id)
    const template = books.available.find(b => b.id === id)
    const book = books.invalidInstalled?.includes(id) ? undefined : installed ?? template
    return { id, book, installed, template }
  })
  const total = main.reduce((n, { book }) => n + (book?.chapters.length ?? 0), 0)
  const completed = main.reduce((n, { installed }) => n + (installed?.chapters.filter(ch =>
    installed.progress?.completed.includes(ch.id)).length ?? 0), 0)
  const partial = main.some(item => !item.book)
  const recent = books.installed.filter(book => book.progress?.lastReadAt)
    .sort((x, y) => Date.parse(y.progress!.lastReadAt!) - Date.parse(x.progress!.lastReadAt!))[0]
  const reviews = books.installed.flatMap(book => book.chapters
    .filter(ch => book.progress?.review?.includes(ch.id)).map(chapter => ({ book, chapter })))
  const next = main.find(({ book }) => book?.chapters.some(ch => !book.progress?.completed.includes(ch.id)))?.book
  const other = books.installed.filter(book => book.id !== legacyId && !trilogy.some(id => id === book.id))
  return { main, total, completed, recent, reviews, partial, next, other,
    legacy: books.installed.find(book => book.id === legacyId), finished: !partial && completed === total }
}
