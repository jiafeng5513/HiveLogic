export interface Chapter { id: string; title: string; file: string }
export interface Course {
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
  marker?: { time: number; label: string }
}
export type LessonBlock =
  | { kind: 'markdown'; text: string }
  | { kind: 'chart'; chart: LessonChart }
  | { kind: 'error'; message: string }
export interface Catalogue { available: Course[]; installed: Course[]; errors: string[] }
export type CourseRequest =
  | { action: 'list' | 'preview' }
  | { action: 'previewChapter'; chapter?: string }
  | { action: 'add' | 'remove'; id: string }
  | { action: 'read'; id: string; chapter?: string }
export interface Lesson { course: Course; chapter: Chapter; blocks: LessonBlock[] }
export type CourseResponse = Catalogue | Lesson
