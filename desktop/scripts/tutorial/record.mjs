// Записати відеоуроки Nota: node scripts/tutorial/record.mjs <тека-виходу> [id уроку …]
//   (спершу npm run build; потрібні ffmpeg і edge-tts — шлях у EDGE_TTS). Кадри й часова шкала — у <тека>/<id>/,
//   готове відео — <тека>/<id>.mp4 і постер <id>.jpg.
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { AUDIO, FAST, assemble, lessonIntro, lessonTexts, recordLesson, speech } from "./lib.mjs"
import { LESSONS } from "./lessons.mjs"
import "./lessons-guitar.mjs"

const [out, ...only] = process.argv.slice(2)
if (!out) {
  console.log("node scripts/tutorial/record.mjs <тека-виходу> [id уроку …]")
  process.exit(1)
}
mkdirSync(out, { recursive: true })
const cacheDir = join(out, "tts")
const summary = []
for (const lesson of LESSONS.filter((l) => !only.length || only.includes(l.id))) {
  process.stdout.write(`▶ ${lesson.id} … `)
  // Озвучка — наперед (кеш за текстом).
  const intro = lesson.sub !== undefined ? lessonIntro(lesson) : null
  if (!FAST && AUDIO === "voice") for (const text of await lessonTexts(lesson.run, intro)) speech(text, cacheDir)
  const rec = await recordLesson({ id: lesson.id, doc: lesson.doc, run: lesson.run, setup: lesson.setup, intro, outDir: out, cacheDir, sound: !!lesson.sound })
  if (FAST) {
    console.log(`пробний прогін: кроків ${rec.timeline.steps.length}, знімки — ${join(rec.work, "shots")}`)
    continue
  }
  const res = assemble(rec, join(out, `${lesson.id}.mp4`))
  console.log(`${res.dur.toFixed(1)} с, кадрів ${rec.timeline.frames.length}`)
  summary.push({ id: lesson.id, title: lesson.title, dur: res.dur, steps: res.steps })
}
writeFileSync(join(out, "lessons.json"), JSON.stringify(summary, null, 1))
