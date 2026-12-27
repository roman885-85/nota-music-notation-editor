// Відеоуроки Nota (власник 25.11: «документацію з користування програмою Nota й відеоуроки»): запис самої програми —
// кадри трансляції вікна (CDP Page.startScreencast) з видимим курсором-стрілкою, підписом унизу, значками клавіш і
// заставкою; озвучка кожного кроку — нейроголос Edge «Поліна» (edge-tts); збирання — ffmpeg (H.264 + AAC).
import { _electron as electron } from "playwright-core"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export const DESK = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
// edge-tts 7.3.1 (у старіших сервіс відповідає 403): з оточення проєкту Home Assistant, де голоси вже перевірено.
const EDGE_TTS = process.env.EDGE_TTS ?? `${process.env.HOME}/Documents/homeassistant/.venv-tts/bin/edge-tts`
const VOICE = process.env.TUT_VOICE ?? "uk-UA-PolinaNeural"
const RATE = process.env.TUT_RATE ?? "-4%"
/** Пробний прогін: без озвучки й очікувань, знімок після кожного кроку (<тека>/<id>/shots). */
export const FAST = process.env.TUT_FAST === "1"
/**
 * Звук уроків. Типово — жодного (власник 26.11: «делай без звука, только субтитры» — синтезований голос з помилками
 * вимови й штучний; на питання про звук самої програми — «совсем без звука»): крок триває стільки, скільки треба, щоб
 * прочитати підпис, відео без звукової доріжки. TUT_AUDIO=voice — як раніше: озвучка (і звук програми, де sound).
 */
export const AUDIO = process.env.TUT_AUDIO === "voice" ? "voice" : "none"
/** Час на прочитання підпису: ~13 знаків на секунду й секунда на погляд, від 2,6 до 15 с. */
export function readTime(text) {
  return Math.min(15, Math.max(2.6, 1.2 + [...(text ?? "")].length / 13))
}
export const W = 1280
export const H = 800

/** Озвучка фрази (кешується за текстом): шлях до mp3 і тривалість у секундах. */
export function speech(text, cacheDir) {
  mkdirSync(cacheDir, { recursive: true })
  const id = createHash("sha1").update(`${VOICE}|${RATE}|${text}`).digest("hex").slice(0, 16)
  const file = join(cacheDir, `${id}.mp3`)
  if (!existsSync(file) || !statSync(file).size) execFileSync(EDGE_TTS, ["--voice", VOICE, `--rate=${RATE}`, "--text", text, "--write-media", file], { stdio: "ignore" })
  if (!statSync(file).size) throw new Error(`озвучка порожня: «${text.slice(0, 40)}…»`)
  const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim())
  return { file, dur }
}

const OVERLAY = () => {
  if (document.getElementById("tut-cursor")) return
  const css = document.createElement("style")
  css.textContent = `
    #tut-cursor { position: fixed; left: -60px; top: -60px; width: 30px; height: 30px; z-index: 2147483647; pointer-events: none; }
    #tut-cursor svg { width: 30px; height: 30px; filter: drop-shadow(0 1px 2px rgba(0,0,0,.45)); }
    .tut-ring { position: fixed; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; border: 3px solid #dc2626;
      background: rgba(220,38,38,.18); z-index: 2147483646; pointer-events: none; animation: tut-ring .55s ease-out forwards; }
    .tut-ring.right { border-color: #2563eb; background: rgba(37,99,235,.18); }
    @keyframes tut-ring { from { transform: scale(.4); opacity: 1 } to { transform: scale(1.35); opacity: 0 } }
    #tut-caption { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); max-width: 84%; padding: 12px 22px;
      border-radius: 14px; background: rgba(24,16,10,.86); color: #fff; font: 600 23px/1.35 Jost, system-ui, sans-serif;
      text-align: center; z-index: 2147483645; pointer-events: none; display: none; box-shadow: 0 6px 24px rgba(0,0,0,.25); }
    #tut-keys { position: fixed; right: 26px; bottom: 96px; display: flex; gap: 8px; z-index: 2147483645; pointer-events: none; }
    #tut-keys kbd { font: 700 26px/1 Jost, system-ui, sans-serif; padding: 12px 16px; border-radius: 10px; background: #fff;
      color: #1c1410; border: 2px solid #1c1410; box-shadow: 0 4px 0 #1c1410; }
    #tut-title { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; flex-direction: column;
      gap: 14px; background: rgba(250,246,240,.94); z-index: 2147483644; pointer-events: none; text-align: center; }
    #tut-title b { font: 700 46px/1.2 "Cormorant Garamond", Georgia, serif; color: #5b3a24; }
    #tut-title span { font: 500 24px/1.3 Jost, system-ui, sans-serif; color: #6b5a4c; }`
  document.head.appendChild(css)
  const cur = document.createElement("div")
  cur.id = "tut-cursor"
  cur.innerHTML = `<svg viewBox="0 0 24 24"><path d="M4 2 L4 19 L8.6 14.9 L11.6 21.6 L14.4 20.4 L11.4 13.8 L17.6 13.8 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>`
  document.body.appendChild(cur)
  for (const id of ["tut-caption", "tut-keys", "tut-title"]) {
    const el = document.createElement("div")
    el.id = id
    document.body.appendChild(el)
  }
  const move = (e) => {
    cur.style.left = `${e.clientX - 4}px`
    cur.style.top = `${e.clientY - 2}px`
  }
  addEventListener("mousemove", move, true)
  addEventListener("pointermove", move, true)
  addEventListener(
    "mousedown",
    (e) => {
      const ring = document.createElement("div")
      ring.className = `tut-ring${e.button === 2 ? " right" : ""}`
      ring.style.left = `${e.clientX}px`
      ring.style.top = `${e.clientY}px`
      document.body.appendChild(ring)
      setTimeout(() => ring.remove(), 700)
    },
    true,
  )
  window.__tut = {
    caption(text, top) {
      const el = document.getElementById("tut-caption")
      el.textContent = text ?? ""
      el.style.display = text ? "block" : "none"
      // Угорі — коли внизу кнопки вікна (діалогу), які підпис закрив би.
      el.style.top = top ? "18px" : ""
      el.style.bottom = top ? "auto" : ""
    },
    keys(list) {
      const el = document.getElementById("tut-keys")
      el.innerHTML = ""
      for (const k of list ?? []) {
        const kbd = document.createElement("kbd")
        kbd.textContent = k
        el.appendChild(kbd)
      }
    },
    title(head, sub) {
      const el = document.getElementById("tut-title")
      if (!head) {
        el.style.display = "none"
        return
      }
      el.innerHTML = ""
      const b = document.createElement("b")
      b.textContent = head
      const s = document.createElement("span")
      s.textContent = sub ?? ""
      el.append(b, s)
      el.style.display = "flex"
    },
  }
}

const ORD = ["", "перший", "другий", "третій", "четвертий", "п'ятий", "шостий", "сьомий", "восьмий", "дев'ятий", "десятий",
  "одинадцятий", "дванадцятий", "тринадцятий", "чотирнадцятий", "п'ятнадцятий", "шістнадцятий", "сімнадцятий", "вісімнадцятий",
  "дев'ятнадцятий", "двадцятий"]
const ordinal = (n) => (n <= 20 ? ORD[n] : n % 10 === 0 ? (n === 30 ? "тридцятий" : n === 40 ? "сороковий" : String(n)) : `${n < 30 ? "двадцять" : n < 40 ? "тридцять" : "сорок"} ${ORD[n % 10]}`)
/** Заставка уроку: «Урок 8. Ритм» / підзаголовок / озвучка «Урок восьмий. Ритм: тріолі…». */
export function lessonIntro(lesson) {
  const no = Number.parseInt(lesson.id, 10)
  return { head: `Урок ${no}. ${lesson.short ?? lesson.title}`, sub: lesson.sub ?? "", say: `Урок ${ordinal(no)}. ${lesson.spoken ?? lesson.title}.` }
}

/**
 * Звук програми у відео (уроки гітари: підтяжка, слайд, бій треба чути). Звук програми в записі вимкнено
 * (setAudioMuted — щоб не грав у кімнаті), тож знімаємо його всередині сторінки: усе, що йде у вихід звуку,
 * паралельно йде в ScriptProcessor, той складає зразки зі своїм часом відтворення (playbackTime), а час контексту
 * переводиться в годинник комп'ютера через getOutputTimestamp — тим самим годинником міряються кадри й кроки.
 * Двигун звуку (lib/songbook-synth.ts getEngine) створюється при першому звуці — після цього гачка.
 */
const AUDIO_TAP = () => {
  const connect = AudioNode.prototype.connect
  const buses = new Map()
  const rec = { rate: 0, chunks: [], first: null, ctx: null }
  window.__tutAudio = rec
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = connect.call(this, dest, ...rest)
    if (dest instanceof AudioDestinationNode && !buses.has(this.context) && !rec.ctx) {
      const ctx = this.context
      const bus = ctx.createGain()
      const proc = ctx.createScriptProcessor(4096, 2, 2)
      rec.rate = ctx.sampleRate
      rec.ctx = ctx
      proc.onaudioprocess = (e) => {
        const l = e.inputBuffer.getChannelData(0)
        const rr = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : l
        const out = new Int16Array(l.length * 2)
        for (let i = 0; i < l.length; i++) {
          out[2 * i] = Math.max(-32768, Math.min(32767, Math.round(l[i] * 32767)))
          out[2 * i + 1] = Math.max(-32768, Math.min(32767, Math.round(rr[i] * 32767)))
        }
        if (rec.first === null) rec.first = e.playbackTime
        rec.chunks.push(out)
      }
      connect.call(bus, proc)
      connect.call(proc, ctx.destination)
      buses.set(ctx, bus)
    }
    const bus = dest instanceof AudioDestinationNode ? buses.get(this.context) : null
    if (bus && this !== bus) connect.call(this, bus)
    return r
  }
}

/** Знятий звук програми: зразки (16 біт, стерео) і мить першого зразка за годинником комп'ютера; null — звуку не було. */
async function takeAppAudio(win) {
  return win.evaluate(() => {
    const rec = window.__tutAudio
    if (!rec || !rec.ctx || !rec.chunks.length) return null
    const ts = rec.ctx.getOutputTimestamp()
    const wall = (performance.timeOrigin + ts.performanceTime) / 1000
    const start = wall + (rec.first - ts.contextTime)
    const total = rec.chunks.reduce((n, c) => n + c.length, 0)
    const all = new Int16Array(total)
    let at = 0
    for (const c of rec.chunks) {
      all.set(c, at)
      at += c.length
    }
    const bytes = new Uint8Array(all.buffer)
    let bin = ""
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    return { start, rate: rec.rate, data: btoa(bin) }
  })
}

/** WAV (PCM 16 біт, стерео) зі знятих зразків. */
function writeWav(file, rate, pcm) {
  const head = Buffer.alloc(44)
  head.write("RIFF", 0)
  head.writeUInt32LE(36 + pcm.length, 4)
  head.write("WAVEfmt ", 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(2, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 4, 28)
  head.writeUInt16LE(4, 32)
  head.writeUInt16LE(16, 34)
  head.write("data", 36)
  head.writeUInt32LE(pcm.length, 40)
  writeFileSync(file, Buffer.concat([head, pcm]))
}

/**
 * Урок: програма з нотами doc (null — нові з шаблону), вікно 1280×800, трансляція кадрів; setup(t) — підготовка до
 * заставки (масштаб, заглушки вікон системи), intro — заставка, run(t) — кроки уроку. sound — у відео й звук
 * програми, з живими інструментами: TUT_SOUNDS — тека з state.json і sounds/ доповнення «Живі інструменти»
 * (копія з <userData>/addons програми Nota; самої теки урок не міняє). scale — щільність пікселів вікна (2 — чіткі
 * знімки й на звичайному екрані); без неї — як на цьому комп'ютері.
 * Повертає часову шкалу (кадри, кроки з озвучкою, звук програми) для збирання відео.
 */
export async function recordLesson({ id, doc, run, setup, intro, outDir, cacheDir, sound = false, scale }) {
  const work = join(outDir, id)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(join(work, "frames"), { recursive: true })
  const TMP = mkdtempSync(join(tmpdir(), "nota-tut-"))
  const userData = join(TMP, "user-data")
  mkdirSync(userData, { recursive: true })
  writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true }))
  const soundsLink = join(userData, "addons", "sounds")
  if (sound && AUDIO === "voice") {
    const src = process.env.TUT_SOUNDS
    if (!src || !existsSync(join(src, "state.json")) || !existsSync(join(src, "sounds"))) throw new Error("урок зі звуком: TUT_SOUNDS — тека з state.json і sounds/ (живі інструменти)")
    mkdirSync(join(userData, "addons"), { recursive: true })
    copyFileSync(join(src, "state.json"), join(userData, "addons", "state.json"))
    symlinkSync(join(src, "sounds"), soundsLink)
  }
  const file = join(TMP, "ноти.nota")
  if (doc) writeFileSync(file, JSON.stringify(doc))
  const app = await electron.launch({
    executablePath: join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
    // Перекрите іншими вікнами вікно Chromium перестає малювати — і трансляція не шле кадрів (урок 4 перших 5 с).
    args: ["--no-sandbox", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", ...(scale ? [`--force-device-scale-factor=${scale}`] : []), `--user-data-dir=${userData}`, DESK],
    cwd: DESK,
  })
  const win = await app.firstWindow()
  const errors = []
  win.on("pageerror", (e) => errors.push(e.message))
  await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const b = BrowserWindow.getAllWindows()[0]
    b.setContentSize(w, h)
    b.webContents.setAudioMuted(true)
  }, [W, H])
  const appMenu = (top, label) =>
    app.evaluate(({ Menu }, [top, label]) => {
      const walk = (items) => {
        for (const i of items) {
          if (i.label === label) return i
          const r = i.submenu && walk(i.submenu.items)
          if (r) return r
        }
      }
      walk(Menu.getApplicationMenu().items.find((i) => i.label === top).submenu.items).click()
    }, [top, label])
  if (doc) {
    await app.evaluate(({ dialog }, open) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [open] })
    }, file)
    await appMenu("Файл", "Відкрити…")
    await win.waitForTimeout(2500)
  }
  await win.evaluate(OVERLAY)
  if (sound && AUDIO === "voice" && !FAST) await win.evaluate(AUDIO_TAP)
  await win.mouse.move(W / 2, H / 2)
  await win.waitForTimeout(600)

  const cdp = await win.context().newCDPSession(win)
  const frames = []
  cdp.on("Page.screencastFrame", async (f) => {
    const name = `f${String(frames.length).padStart(5, "0")}.jpg`
    writeFileSync(join(work, "frames", name), Buffer.from(f.data, "base64"))
    frames.push({ name, t: f.metadata.timestamp })
    await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {})
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show())
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 })
  // Перший кадр — до першого кроку (трансляція шле кадри лише на зміни): легенько перемалювати й дочекатися його.
  for (let k = 0; k < 40 && !frames.length; k++) {
    await win.evaluate((k) => window.__tut.caption(k % 2 ? "\u200b" : ""), k)
    await win.waitForTimeout(150)
  }
  if (!frames.length) throw new Error("трансляція не дала жодного кадру")
  await win.evaluate(() => window.__tut.caption(""))
  await win.waitForTimeout(300)

  const steps = []
  let shot = 0
  const sleep = (ms) => win.waitForTimeout(ms)
  /** Точка на екрані: селектор (середина елемента) чи {x, y}. */
  // Елемент поза вікном чи під іншим (прилипла панель набору, діалог) — плавно прокрутити до нього й поміряти знову:
  // інакше курсор натиснув би те, що зверху (так урок 14 натиснув клавішу фортепіано замість «Грати»).
  const SPOT = ([sel, text, scope, scroll]) => {
    const el = text == null ? document.querySelector(sel) : [...document.querySelectorAll(scope)].find((b) => (b.textContent ?? "").trim().startsWith(text) && b.getBoundingClientRect().width > 0)
    if (!el) return null
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    const hit = x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight ? document.elementFromPoint(x, y) : null
    // Лінія нотоносця (додаткова) лежить поверх голівки — у нотах це не перешкода: програма сама знає, яку ноту натиснули.
    const inScore = !!hit && !!el.closest(".nota-score") && !!hit.closest(".nota-score")
    const open = !!hit && (el.contains(hit) || hit.contains(el) || inScore)
    if (!open && scroll) {
      // На екрані, але під прилиплою панеллю (набір, гриф: буває понад пів вікна) — посередину вільної частини вікна;
      // «посередині вікна» (scrollIntoView) могло лишити його під панеллю (урок 47: клік пішов у підпис стану).
      let cover = hit
      while (cover && cover !== document.body && !/^(sticky|fixed)$/.test(getComputedStyle(cover).position)) cover = cover.parentElement
      if (cover && cover !== document.body && r.bottom > 0 && r.top < innerHeight && !el.closest("aside")) {
        const free = cover.getBoundingClientRect().bottom
        window.scrollBy({ top: y - (free + (innerHeight - free) / 2), behavior: "smooth" })
      } else el.scrollIntoView({ block: el.closest("aside") ? "nearest" : "center", behavior: "smooth" })
      return { scrolled: true }
    }
    return { x, y }
  }
  const spot = async (sel, text, scope) => {
    // Два заходи: після першої прокрутки елемент може опинитися під прилиплою панеллю — тоді ще раз.
    for (let round = 0; round < 2; round++) {
      let p = await win.evaluate(SPOT, [sel, text, scope, true])
      if (!p?.scrolled) return p
      // Плавна прокрутка триває по-різному (довга — понад секунду): міряти, доки елемент не перестане рухатися,
      // інакше курсор натисне за старими координатами (урок 30 так промахнувся повз «+ партія (басовий)»).
      let last = null
      for (let k = 0; k < 25; k++) {
        await win.waitForTimeout(120)
        p = await win.evaluate(SPOT, [sel, text, scope, false])
        if (p && last && Math.abs(p.x - last.x) < 0.5 && Math.abs(p.y - last.y) < 0.5) break
        last = p
      }
    }
    return win.evaluate(SPOT, [sel, text, scope, false])
  }
  const at = async (target) => (typeof target !== "string" ? target : spot(target, null, null))
  const byText = (text, scope = "button") => spot(null, text, scope)
  const t = {
    win,
    app,
    appMenu,
    sleep,
    at,
    byText,
    /** Крок уроку: підпис і озвучка; дії act виконуються під час озвучки, крок триває, доки звучить фраза. */
    async step(say, act, opts = {}) {
      if (FAST) {
        await win.evaluate(([cap, top]) => window.__tut.caption(cap, top), [opts.cap ?? say, !!opts.capTop])
        if (act) await act()
        await sleep(300)
        mkdirSync(join(work, "shots"), { recursive: true })
        const nn = String(++shot).padStart(2, "0")
        await win.screenshot({ path: join(work, "shots", `s${nn}.png`) })
        // Стан нот після кроку: події (нота/пауза/акорд) і знаки — звірити, що дія справді вдалася.
        const dump = await win.evaluate(() =>
          [...document.querySelectorAll('.nota-score [data-id]')]
            .map((e) => `${e.getAttribute("data-id")}:${(e.getAttribute("class") ?? "").split(" ")[0]}`)
            .filter((x) => /^(e|Z|Y)/.test(x))
            .join(" "),
        )
        writeFileSync(join(work, "shots", `s${nn}.txt`), `${opts.cap ?? say}\n${dump}\n`)
        return
      }
      const text = opts.cap ?? say
      // Без звуку — крок триває, доки читається підпис; з озвучкою — доки звучить фраза.
      const voice = AUDIO === "voice" ? speech(say, cacheDir) : { file: null, dur: opts.dur ?? readTime(text) }
      const start = Date.now() / 1000
      t.quietAt = Date.now() + voice.dur * 1000
      await win.evaluate(([cap, top]) => window.__tut.caption(cap, top), [text, !!opts.capTop])
      steps.push({ t: start, audio: voice.file, dur: voice.dur, text })
      if (act) await act()
      const left = voice.dur * 1000 - (Date.now() - start * 1000) + (opts.after ?? 250)
      if (left > 0) await sleep(left)
    },
    /** Дочекатися кінця фрази цього кроку (послухати звук програми — після слів, а не під них). */
    quietAt: 0,
    async quiet(extra = 200) {
      const left = t.quietAt - Date.now() + extra
      if (left > 0) await sleep(left)
    },
    async title(head, sub, say) {
      await win.evaluate(([h, s]) => window.__tut.title(h, s), [head, sub])
      await t.step(say ?? head, null, { cap: "" })
      await win.evaluate(() => window.__tut.title(null))
    },
    async move(target, steps = 28) {
      const p = await at(target)
      if (!p) throw new Error(`немає на екрані: ${target}`)
      await win.mouse.move(p.x, p.y, { steps })
      return p
    },
    async click(target, opts = {}) {
      const p = await t.move(target, opts.steps)
      await sleep(opts.pause ?? 250)
      await win.mouse.click(p.x, p.y, { button: opts.button ?? "left" })
      await sleep(opts.wait ?? 450)
      return p
    },
    async clickText(text, opts = {}) {
      const p = await byText(text, opts.scope)
      if (!p) throw new Error(`немає кнопки «${text}»`)
      return t.click(p, opts)
    },
    async key(combo, label) {
      await win.evaluate((k) => window.__tut.keys(k), label ?? [combo])
      await win.keyboard.press(combo)
      await sleep(650)
      await win.evaluate(() => window.__tut.keys([]))
      await sleep(150)
    },
    async type(text, delay = 70) {
      await win.keyboard.type(text, { delay })
    },
  }
  let failed = null
  try {
    if (setup) await setup(t)
    if (sound && AUDIO === "voice" && !FAST) {
      // Звук наперед (до заставки, у відео не йде): двигун і банки живих інструментів вантажаться секунди —
      // інакше перше «Послухайте» починалося б тишею.
      const play = await win.$('button[title^="Грати з виділеної ноти"]')
      if (play) {
        await play.click()
        await sleep(3500)
        await win.click('[aria-label="Стоп"]').catch(() => {})
        await sleep(400)
      }
    }
    if (intro) {
      // Заставка — до початку озвучки: перший кадр відео вже з нею.
      await win.evaluate(([h, s]) => window.__tut.title(h, s), [intro.head, intro.sub])
      await sleep(600)
      await t.step(intro.say, null, { cap: "", dur: readTime(`${intro.head} ${intro.sub}`) })
      await win.evaluate(() => window.__tut.title(null))
    }
    await run(t)
  } catch (e) {
    failed = e
  }
  await win.evaluate(() => {
    window.__tut.caption("")
    window.__tut.keys([])
  })
  await sleep(700)
  const end = Date.now() / 1000
  await cdp.send("Page.stopScreencast").catch(() => {})
  let appAudio = null
  if (sound && AUDIO === "voice" && !FAST) {
    const got = await takeAppAudio(win).catch((e) => (console.log(`  ⚠ звук програми: ${e.message}`), null))
    if (got) {
      const file = join(work, "app-audio.wav")
      writeWav(file, got.rate, Buffer.from(got.data, "base64"))
      appAudio = { file, start: got.start }
    }
  }
  // Ноти в уроці змінено й не збережено — звичайне закриття чекало б відповіді на «Зберегти зміни?»: вийти одразу.
  // Одразу, без close(): close() показав би модальне вікно, а воно блокує й відкладений вихід (так висіло 5 програм).
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {})
  const pid = app.process().pid
  await new Promise((r) => setTimeout(r, 800))
  try {
    process.kill(pid, 0)
    process.kill(pid, "SIGKILL")
  } catch {}
  // Посилання на теку живих інструментів — прибрати саме посилання (не те, на що воно вказує), потім тимчасову теку.
  if (existsSync(soundsLink)) unlinkSync(soundsLink)
  rmSync(TMP, { recursive: true, force: true })
  if (failed) throw failed
  if (errors.length) console.log(`  ⚠ помилки сторінки: ${errors.slice(0, 2).join(" | ")}`)
  const timeline = { id, frames, steps, end, appAudio }
  writeFileSync(join(work, "timeline.json"), JSON.stringify(timeline, null, 1))
  return { work, timeline }
}

/**
 * Тексти озвучки уроку без запуску програми: run з «порожніми» кроками — щоб озвучити все наперед (кожен запит до
 * сервісу — 1–3 с, інакше між кроками стояли б паузи на синтез).
 */
export async function lessonTexts(run, intro) {
  const texts = intro ? [intro.say] : []
  const noop = async () => {}
  // t.win / t.app поза кроками (масштаб, заглушки вікон до заставки) — «порожні»: будь-яка властивість і виклик.
  const deep = new Proxy(function () {}, { get: (_, k) => (k === "then" ? undefined : deep), apply: () => Promise.resolve(undefined) })
  const t = new Proxy(
    {
      async step(say) {
        texts.push(say)
      },
      async title(head, sub, say) {
        texts.push(say ?? head)
      },
    },
    { get: (o, k) => (k in o ? o[k] : k === "win" || k === "app" ? deep : noop) },
  )
  await run(t)
  return texts
}

/** Кадри й озвучка → mp4 (H.264, 25 кадр/с, AAC) і заставка-постер jpg; відео починається з першого кроку. */
export function assemble({ work, timeline }, outFile, posterAt = 2.5) {
  const { steps, end } = timeline
  const t0 = steps.length ? steps[0].t - 0.4 : timeline.frames[0]?.t
  // Кадри до початку — лише останній із них, з часом початку.
  const before = timeline.frames.filter((f) => f.t <= t0)
  // Перший кадр пізніше за початок — ставимо його на початок: інакше відео почалось би пізніше за озвучку.
  const after = timeline.frames.filter((f) => f.t > t0)
  const frames = before.length ? [{ ...before[before.length - 1], t: t0 }, ...after] : after.length ? [{ ...after[0], t: t0 }, ...after.slice(1)] : []
  if (!frames.length) throw new Error("немає кадрів")
  const lines = []
  frames.forEach((f, k) => {
    const next = k + 1 < frames.length ? frames[k + 1].t : end
    lines.push(`file '${join(work, "frames", f.name)}'`, `duration ${Math.max(0.001, next - f.t).toFixed(3)}`)
  })
  lines.push(`file '${join(work, "frames", frames[frames.length - 1].name)}'`)
  writeFileSync(join(work, "frames.txt"), lines.join("\n"))
  const silent = join(work, "video.mp4")
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", join(work, "frames.txt"), "-vf", "fps=25,format=yuv420p", "-c:v", "libx264", "-crf", "27", "-preset", "slow", "-movflags", "+faststart", silent])
  if (!steps.some((s) => s.audio)) {
    // Без звуку (типово): лише кадри з підписами — без звукової доріжки.
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", silent, "-c:v", "copy", "-an", "-movflags", "+faststart", outFile])
    execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", String(posterAt), "-i", outFile, "-frames:v", "1", "-q:v", "4", outFile.replace(/\.mp4$/, ".jpg")])
    const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", outFile]).toString().trim())
    return { file: outFile, dur, steps: steps.map((s) => ({ at: +(s.t - t0).toFixed(2), text: s.text })) }
  }
  const args = ["-y", "-v", "error", "-i", silent]
  const chains = []
  steps.forEach((s, k) => {
    args.push("-i", s.audio)
    const ms = Math.max(0, Math.round((s.t - t0) * 1000))
    chains.push(`[${k + 1}:a]aresample=48000,adelay=${ms}|${ms}[a${k}]`)
  })
  const voice = `${steps.map((_, k) => `[a${k}]`).join("")}amix=inputs=${steps.length}:normalize=0:dropout_transition=0`
  const app = timeline.appAudio && existsSync(timeline.appAudio.file) ? timeline.appAudio : null
  let mix = `${chains.join(";")};${voice},apad[a]`
  if (app) {
    // Звук програми — з тієї самої миті, що й кадри; під голосом диктора він стихає (sidechaincompress), між
    // фразами — на повну. Початок раніше за відео (звук до першого кроку) — відрізаємо. Знятий звук тихий (пік
    // близько −16 дБ) — підсилюємо до піку −5 дБ, щоб гітару було чути поряд із голосом.
    const vd = spawnSync("ffmpeg", ["-v", "info", "-i", app.file, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" })
    const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(vd.stderr ?? "")?.[1] ?? "-5")
    const gain = Math.max(0, Math.min(20, -5 - peak))
    args.push("-i", app.file)
    const off = app.start - t0
    const lead = off >= 0 ? `adelay=${Math.round(off * 1000)}|${Math.round(off * 1000)}` : `atrim=start=${(-off).toFixed(3)},asetpts=PTS-STARTPTS`
    mix = `${chains.join(";")};${voice},apad,aformat=channel_layouts=stereo,asplit=2[v1][v2];[${steps.length + 1}:a]aresample=48000,${lead},volume=${gain.toFixed(1)}dB[app];[app][v1]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=350:makeup=1[duck];[v2][duck]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.95,apad[a]`
  }
  args.push("-filter_complex", mix, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", app ? "160k" : "96k", "-ac", app ? "2" : "1", "-shortest", "-movflags", "+faststart", outFile)
  execFileSync("ffmpeg", args)
  execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", String(posterAt), "-i", outFile, "-frames:v", "1", "-q:v", "4", outFile.replace(/\.mp4$/, ".jpg")])
  const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", outFile]).toString().trim())
  return { file: outFile, dur, steps: steps.map((s) => ({ at: +(s.t - t0).toFixed(2), text: s.text })) }
}
