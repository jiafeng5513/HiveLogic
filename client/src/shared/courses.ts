export interface Chapter { id: string; title: string; file: string }
export interface Progress {
  version: string
  chapter: string
  section: string
  completed: string[]
}
export interface Course {
  progress?: Progress
  id: string
  title: string
  version: string
  description: string
  chapters: Chapter[]
}
export interface LessonBar {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}
export interface LessonChart {
  title: string
  timeframe: string
  bars: LessonBar[]
  history?: { market: string; symbol: string; provider: string; url: string; license: string }
  view?: { start: number; end: number }
  markers?: { time: number; label: string }[]
}
export type LessonBlock =
  | { kind: 'markdown'; text: string }
  | { kind: 'chart'; chart: LessonChart; reveal?: boolean }
  | { kind: 'image'; alt: string; src: string }
  | { kind: 'example'; title: string; file: string; source: string }
  | { kind: 'answer'; title: string; text: string }
  | { kind: 'anchor'; title: string; anchor: string }
  | { kind: 'error'; message: string }
export interface Catalogue { available: Course[]; installed: Course[]; errors: string[] }
export type CourseRequest =
  | { action: 'list' | 'preview' }
  | { action: 'previewChapter'; chapter?: string }
  | { action: 'add' | 'remove' | 'reset'; id: string }
  | { action: 'save'; id: string; progress: Progress }
  | { action: 'extract'; id: string; chapter: string; file: string; name: string; source: string }
  | { action: 'read'; id: string; chapter?: string }
export interface Lesson { course: Course; chapter: Chapter; blocks: LessonBlock[] }
export type CourseResponse = Catalogue | Lesson | { saved: boolean }
