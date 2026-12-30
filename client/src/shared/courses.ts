import type { Drawing, Tool } from './lessonDrawings'

export interface Chapter { id: string; title: string; file: string }
export interface Progress {
  version: string
  chapter: string
  section: string
  completed: string[]
  visited?: string[]
  review?: string[]
  lastReadAt?: string
}
export interface ExerciseSummary { chapter: string; compatible: boolean; updatedAt?: string }
export interface Course {
  exercises?: ExerciseSummary[]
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
export interface Exercise {
  schema: 1
  id: string
  stage: string
  parent?: string
  inherit?: boolean
  revision: number
  tools: Tool[]
  dataDigest: string
  reference?: boolean
  next?: string[]
}
export interface ExerciseKey {
  course: string; version: string; chapter: string; exercise: string; stage: string
  exerciseRevision: number; dataDigest: string
}
export type ExerciseRequest =
  | { action: 'resetExercise'; key: ExerciseKey; confirm?: string }
  | { action: 'readExercise'; key: ExerciseKey }
  | { action: 'revealExercise'; key: ExerciseKey; target: string; expected: number; allowBlank: boolean }
  | { action: 'saveExercise' | 'saveExerciseDraft'; key: ExerciseKey; expected: number; drawings: Drawing[] }
export type Attempt = { drawings: Drawing[]; at: string }
export type Reference = { drawings: Drawing[]; targetTime?: number }
export interface ExerciseResult {
  revision: number; drawings: Drawing[]; draft?: string; firstAttempt?: Attempt
  resetPlan?: { stages: string[]; token: string }
  reference?: Reference; blocks?: LessonBlock[]; revealError?: string
}
export type RevealRequest = Extract<ExerciseRequest, { action: 'revealExercise' }>
export interface LessonChart {
  compareOnly?: boolean
  exercise?: Exercise
  exerciseError?: string
  title: string
  timeframe: string
  bars: LessonBar[]
  history?: { market: string; symbol: string; provider: string; url: string; license: string }
  view?: { start: number; end: number }
  markers?: { time: number; label: string }[]
}
export type LessonBlock =
  | { kind: 'entry'; exercise: string; stage: string }
  | { kind: 'markdown'; text: string; separate?: boolean }
  | { kind: 'chart'; chart: LessonChart; reveal?: boolean }
  | { kind: 'image'; alt: string; src: string }
  | { kind: 'example'; title: string; file: string; source: string }
  | { kind: 'answer'; title: string; text: string }
  | { kind: 'anchor'; title: string; anchor: string }
  | { kind: 'error'; message: string }
export interface Catalogue { invalidInstalled?: string[]; available: Course[]; installed: Course[]; errors: string[] }
export type CourseRequest =
  | ExerciseRequest
  | { action: 'previewReveal'; key: ExerciseKey; target: string }
  | { action: 'startExercise'; id: string; chapter: string; exercise: string; stage: string; preview: boolean }
  | { action: 'list' | 'preview' }
  | { action: 'previewChapter'; chapter?: string }
  | { action: 'add' | 'remove' | 'reset'; id: string }
  | { action: 'save'; id: string; progress: Progress; reading?: boolean; complete?: boolean }
  | { action: 'setReview'; id: string; chapter: string; value: boolean }
  | { action: 'exerciseSummary'; id: string }
  | { action: 'extract'; id: string; chapter: string; file: string; name: string; source: string }
  | { action: 'read'; id: string; chapter?: string }
export interface Lesson { course: Course; chapter: Chapter; blocks: LessonBlock[] }
export type CourseResponse = Catalogue | Lesson | { summaries: ExerciseSummary[] } | { saved: boolean } | ExerciseResult
