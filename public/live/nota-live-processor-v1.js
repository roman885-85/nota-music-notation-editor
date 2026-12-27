/**
 * Nota — живі ноти: звуковий потік (AudioWorklet).
 *
 * Грає звук живих партій (lib/nota/live), порахований наперед потоками-робітниками, точно за часом секвенсора
 * синтезатора: та сама мить п'єси — той самий відлік звуку, тож живі партії й решта інструментів ідуть разом, і
 * пауза, перемотування чи зміна темпу стосуються всіх одразу.
 *
 * Модуль вантажиться ПЕРЕД модулем синтезатора (lib/songbook-synth.ts getEngine): він підміняє registerProcessor, щоб
 * запам'ятати сам синтезатор, — у нього в цьому ж звуковому потоці живе секвенсор, і звідси щоблока читається його час.
 * Якщо синтезатора чи секвенсора не знайдено, потік мовчить і каже про це сторінці (hooked: false) — тоді ці партії
 * грають, як раніше, банки синтезатора.
 *
 * Тут нічого не синтезується: лише відтворення готових відліків із гучністю й панорамою рядка.
 */
;(() => {
  const g = globalThis
  const register = g.registerProcessor

  /**
   * Перемотали на паузі — стояти саме там. Секвенсор бібліотеки ставав на найближчу подію далі: довга нота чи пауза до
   * неї пропускалась, гра починалась не звідти, звідки просили, а полоска місця гри за секунду перескакувала (27.12).
   */
  const standWhereAsked = (seq) => {
    const setTimeTo = seq.setTimeTo
    if (seq.__nota || typeof setTimeTo !== "function") return
    seq.__nota = true
    seq.setTimeTo = (time, ticks) => {
      const ok = setTimeTo(time, ticks)
      if (ok && ticks === undefined && seq.paused) seq.pausedTime = time
      return ok
    }
  }

  g.registerProcessor = function (name, ctor) {
    if (name === "nota-live") return register.call(g, name, ctor)
    let hooked = ctor
    try {
      hooked = class extends ctor {
        constructor(...args) {
          super(...args)
          if (this.core && this.core.sequencers) g.__notaSynth = this
        }
        process(inputs, outputs, parameters) {
          // Стан секвенсора на початок блока — до того, як синтезатор порахує блок і зсуне свій час.
          const core = this.core
          const seq = core && core.sequencers && core.sequencers[0]
          if (seq) {
            standWhereAsked(seq)
            const st = g.__notaSeq || (g.__notaSeq = { frame: -1, t: 0, paused: true, rate: 1 })
            st.frame = currentFrame
            st.t = seq.currentTime
            st.paused = seq.paused
            st.rate = seq._playbackRate
          }
          return super.process(inputs, outputs, parameters)
        }
      }
    } catch (e) {
      hooked = ctor
    }
    return register.call(g, name, hooked)
  }

  /** Як довго звук згасає після паузи й наростає після запуску, с. */
  const RELEASE = 0.2
  const ATTACK = 0.006

  class NotaLive extends AudioWorkletProcessor {
    constructor() {
      super()
      this.gen = 0
      this.rate = 1
      this.chunk = Math.round(sampleRate)
      this.length = 0
      /** Відліків після кінця п'єси (остання нота згасає, як її закінчив музикант). */
      this.tail = 0
      /** Гра дійшла кінця п'єси: звук дограє свій хвіст без згасання. */
      this.ending = false
      /** Шматки від робітників для партитури, про яку сторінка ще не сказала (повідомлення йдуть різними каналами). */
      this.early = []
      /** id рядка → { chunks: Map<номер, Float32Array|null>, gain, pan, mix, gl, gr, none } */
      this.lines = new Map()
      this.ports = []
      /** Місце гри: наступний відлік (ціле); null — не грає. */
      this.cur = null
      /** Обвідна всього звуку 0…1 (наростання й згасання). */
      this.env = 0
      /** Чи грає секвенсор за нашими відліками (ні — звук згасає з поточного місця). */
      this.running = false
      this.under = false
      /** Скільки відліків гра йшла без звуку живих рядків (їх не встигли порахувати). */
      this.starved = 0
      this.need = null
      this.hold = null
      this.lastStatus = -1
      this.lastPos = -1
      this.lastPosFrame = 0
      this.said = ""
      this.port.onmessage = (e) => this.fromMain(e.data)
    }

    fromMain(m) {
      if (m.type === "port") {
        const port = m.port
        port.onmessage = (e) => this.fromWorker(e.data)
        this.ports.push(port)
      } else if (m.type === "score") {
        this.gen = m.gen
        this.rate = m.rate
        this.chunk = m.chunk
        this.length = m.length
        this.tail = m.tail || 0
        const old = this.lines
        this.lines = new Map()
        for (const l of m.lines) {
          const was = old.get(l.id)
          const mix = was ? was.mix : 1
          const line = { chunks: new Map(), gain: l.gain, pan: l.pan, mix, gl: 0, gr: 0, none: false }
          const [a, b] = this.target(line)
          // рядок уже звучав — гучність не стрибає
          line.gl = was ? was.gl : a
          line.gr = was ? was.gr : b
          this.lines.set(l.id, line)
        }
        this.lastPos = -1
        // те, що робітники встигли надіслати для цієї партитури раніше за сторінку
        const early = this.early
        this.early = []
        for (const w of early) this.fromWorker(w)
      } else if (m.type === "mix") {
        for (const l of m.lines) {
          const line = this.lines.get(l.id)
          if (line) line.mix = l.gain
        }
      } else if (m.type === "hush") {
        // «Пауза» чи «Стоп» людини: хвіст останньої ноти не дограється — звук згасає одразу
        this.ending = false
      } else if (m.type === "need") {
        if (this.need) this.port.postMessage({ type: "ready", id: this.need.id, stale: true })
        this.need = { id: m.id, at: m.at, span: m.span, gen: -1, from: 0, to: 0 }
        this.lastPos = -1
      }
    }

    fromWorker(m) {
      if (m.gen > this.gen) {
        if (this.early.length < 4096) this.early.push(m)
        return
      }
      if (m.gen !== this.gen) return
      if (m.type === "chunk") {
        const line = this.lines.get(m.line)
        if (line) line.chunks.set(m.index, m.data || null)
      } else if (m.type === "window") {
        for (const id of m.lines) {
          const line = this.lines.get(id)
          if (!line) continue
          for (const k of line.chunks.keys()) if (k < m.from || k >= m.to) line.chunks.delete(k)
        }
      } else if (m.type === "none") {
        const line = this.lines.get(m.line)
        if (line) line.none = true
      }
    }

    /** Гучність рядка в лівому й правому каналі: гучність каналу й мікшер, панорама рівної потужності. */
    target(line) {
      const pan = Math.max(-500, Math.min(500, 500 * (line.pan / 64 - 1)))
      const x = ((pan + 500) / 1000) * (Math.PI / 2)
      const a = line.gain * line.mix
      return [Math.cos(x) * a, Math.sin(x) * a]
    }

    /** Чи є звук усіх чутних рядків від відліку from до to. */
    have(from, to) {
      if (from >= this.length) return true
      const a = Math.max(0, Math.floor(from / this.chunk))
      const b = Math.floor(Math.max(from, Math.min(to, this.length - 1)) / this.chunk)
      for (const line of this.lines.values()) {
        if (line.none || line.gain * line.mix <= 0) continue
        for (let c = a; c <= b; c++) if (!line.chunks.has(c)) return false
      }
      return true
    }

    /** Скільки секунд звуку всіх чутних рядків є наперед від місця pos (для стану: чи встигають робітники). */
    ahead(pos) {
      const first = Math.max(0, Math.floor(pos / this.chunk))
      const last = Math.floor(Math.max(0, this.length - 1) / this.chunk)
      let least = 99
      for (const line of this.lines.values()) {
        if (line.none || line.gain * line.mix <= 0) continue
        let c = first
        while (c <= last && c - first < 99 && line.chunks.has(c)) c++
        if (c - first < least) least = c > last ? 99 : c - first
      }
      return least
    }

    /** Додати до виходу n відліків від місця pos з обвідною від e0 до e1. Повертає, чи вистачило звуку. */
    mix(pos, L, R, n, e0, e1) {
      let ok = true
      const CH = this.chunk
      for (const line of this.lines.values()) {
        const gl = line.gl
        const gr = line.gr
        if (gl <= 1e-6 && gr <= 1e-6) continue
        let i = 0
        while (i < n) {
          const p = pos + i
          if (p < 0 || p >= this.length) break
          const ci = Math.floor(p / CH)
          const off = p - ci * CH
          const m = Math.min(n - i, CH - off)
          const c = line.chunks.get(ci)
          if (c === undefined) {
            if (!line.none) ok = false
          } else if (c) {
            const end = Math.min(m, c.length - off)
            for (let k = 0; k < end; k++) {
              const e = e0 + ((e1 - e0) * (i + k)) / n
              const s = c[off + k] * e
              L[i + k] += s * gl
              R[i + k] += s * gr
            }
          }
          i += m
        }
      }
      return ok
    }

    process(inputs, outputs) {
      const out = outputs[0]
      const L = out[0]
      const R = out[1] || out[0]
      const n = L.length
      const synth = g.__notaSynth
      const seq = synth && synth.core && synth.core.sequencers ? synth.core.sequencers[0] : undefined
      let playing = false
      let t = 0
      let rate = 1
      if (seq) {
        const st = g.__notaSeq
        if (st && st.frame === currentFrame) {
          t = st.t
          playing = !st.paused
          rate = st.rate
        } else {
          t = seq.currentTime
          playing = !seq.paused
          rate = seq._playbackRate
        }
      }
      const planned = this.lines.size > 0 && Math.abs(rate - this.rate) < 1e-6
      // гучності рядків — плавно (мікшер, «соло»)
      for (const line of this.lines.values()) {
        const [a, b] = this.target(line)
        line.gl += (a - line.gl) * 0.25
        line.gr += (b - line.gr) * 0.25
        if (Math.abs(a - line.gl) < 1e-5) line.gl = a
        if (Math.abs(b - line.gr) < 1e-5) line.gr = b
      }
      const up = n / (ATTACK * sampleRate)
      const down = n / (RELEASE * sampleRate)
      let under = false
      if (playing && planned) {
        const p = Math.round((Math.max(0, t) / rate) * sampleRate)
        if (this.cur !== null && this.running && Math.abs(p - this.cur) <= 2) {
          // гра йде далі
          const e1 = Math.min(1, this.env + up)
          if (!this.mix(this.cur, L, R, n, this.env, e1)) under = true
          this.env = e1
          this.cur += n
        } else {
          // запуск чи стрибок: старе місце згасає за блок, нове наростає
          if (this.cur !== null && this.env > 0) this.mix(this.cur, L, R, n, this.env, 0)
          const e1 = Math.min(1, up)
          if (!this.mix(p, L, R, n, 0, e1)) under = true
          this.env = e1
          this.cur = p + n
          this.running = true
        }
      } else {
        // пауза (чи партитуру ще не пораховано): звук згасає з того місця, де був
        if (playing && this.lines.size > 0) under = true
        // гра стала біля самого кінця п'єси — це кінець: остання нота дограє, як її закінчив музикант
        if (this.running && this.cur !== null && this.cur >= this.length - this.tail - 0.35 * sampleRate) this.ending = true
        this.running = false
        if (this.cur !== null) {
          const e1 = this.ending ? this.env : Math.max(0, this.env - down)
          this.mix(this.cur, L, R, n, this.env, e1)
          this.env = e1
          this.cur += n
          if (e1 <= 0 || this.cur >= this.length) {
            this.cur = null
            this.env = 0
            this.ending = false
          }
        }
      }
      if (this.running) this.ending = false
      this.under = under
      // скільки гра йшла без звуку живих рядків (для самоперевірки програми)
      if (under && playing) this.starved += n

      // де зараз гра — робітникам (вони рахують звук наперед від цього місця)
      let want = this.running && this.cur !== null ? this.cur : Math.round((Math.max(0, t) / this.rate) * sampleRate)
      const need = this.need
      if (need) {
        if (need.gen !== this.gen) {
          need.gen = this.gen
          need.from = Math.round((Math.max(0, need.at) / this.rate) * sampleRate)
          need.to = need.from + Math.round(need.span * sampleRate)
        }
        if (!this.running) want = need.from
        // готово — коли партії складено під теперішній темп секвенсора і їхній звук уже тут
        if (this.lines.size === 0 || ((!seq || Math.abs(rate - this.rate) < 1e-6) && this.have(need.from, need.to))) {
          this.port.postMessage({ type: "ready", id: need.id })
          this.need = null
        }
      }
      // (і раз на секунду, навіть коли гра стоїть: робітник міг пропустити повідомлення, поки складав партії)
      if (this.lastPos < 0 || Math.abs(want - this.lastPos) >= sampleRate * 0.1 || currentFrame - this.lastPosFrame >= sampleRate) {
        this.lastPos = want
        this.lastPosFrame = currentFrame
        for (const port of this.ports) port.postMessage({ type: "pos", gen: this.gen, pos: want })
      }

      // стан — сторінці: одразу, коли змінився, і раз на чверть секунди
      const said = (seq ? "h" : "-") + (playing ? "p" : "-") + (under ? "u" : "-") + this.gen
      if (said !== this.said || currentFrame - this.lastStatus >= sampleRate * 0.25) {
        this.said = said
        this.lastStatus = currentFrame
        this.port.postMessage({ type: "status", gen: this.gen, hooked: !!seq, playing, under, pos: this.cur === null ? -1 : this.cur, ahead: this.ahead(want), starved: this.starved / sampleRate })
      }
      return true
    }
  }

  register.call(g, "nota-live", NotaLive)
})()
