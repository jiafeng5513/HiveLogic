import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(process.argv[2] || '../courses/candlestick-basics')
const id = basename(root)
const code = await build({
  stdin: { contents: "export * from './src/main/courses.ts'; export * from './src/shared/learningCenter.ts'", resolveDir: process.cwd() }, platform: 'node', format: 'esm', bundle: true, write: false
})
const { addCourse, readCourseDirectory, checkRoutes } = await import('data:text/javascript;base64,' +
  Buffer.from(code.outputFiles[0].contents).toString('base64'))
const local = await mkdtemp(join(tmpdir(), 'hive-course-check-'))
try {
  const { course } = await readCourseDirectory(root, undefined, id)
  checkRoutes(course)
  for (const chapter of course.chapters) {
    const { blocks } = await readCourseDirectory(root, chapter.id, id, 'all')
    const errors = blocks.filter(b => b.kind === 'error')
    console.log(chapter.file, blocks.filter(b => b.kind === 'chart').length + ' 图')
    for (const error of errors) console.error(error.message)
    if (errors.length) process.exitCode = 1
  }
  if (!process.exitCode) {
    await addCourse(dirname(root), local, id)
    console.log(course.title, course.version, '校验和临时复制通过')
  }
} catch (e) {
  console.error(root, e.message)
  process.exitCode = 1
} finally {
  await rm(local, { recursive: true, force: true })
}
