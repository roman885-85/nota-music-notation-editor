"use client"

import { memo, useEffect, useMemo, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { toMei } from "@/lib/nota/mei"
import { restoreTexts } from "@/lib/nota/text-proxy"
import type { NotaDoc } from "@/lib/nota/types"
import { ZOOM_MAX, ZOOM_MIN } from "./touch-ui"
import { renderMei } from "./verovio"
import { CursorGeometry, cursorAt, occurrenceAt, scrollBoxOf, type PlayCursor } from "./play-cursor"

/**
 * Перетягнута нота (власник 25.11: «перетягувати ноти по нотному стану»): угору-вниз — висота на стільки ступенів
 * гами; вліво-вправо — час: нота стає туди, де починається подія target (у тому самому такті, будь-якого нотоносця).
 */
export type NoteDrag = { id: string; axis: "y"; steps: number } | { id: string; axis: "x"; target: string }

/**
 * Контекстне меню нот (власник 25.11: «правою кнопкою на партитурі — меню швидких дій: поставити ноту сюди,
 * видалити паузу, додати паузу…»): де показати меню, подія під курсором (на нотоносці під курсором — найближча на ньому)
 * і місце на нотоносці — такт, нотоносець і на скільки ступенів нижче верхньої лінії (для «поставити ноту сюди»).
 */
export type ScoreContext = { x: number; y: number; id: string | null; staff: { m: number; s: number; steps: number } | null; sign: string | null }

/**
 * Ноти Nota на екрані: Verovio малює SVG під ширину блоку (на телефоні —
 * менше тактів у рядку й крупніше). Натиск на ноту повідомляє її
 * ідентифікатор (див. eventId у lib/nota/score.ts); виділені й ті, що
 * звучать, підсвічуються класами.
 */
export function ScoreView({
  doc,
  selected = [],
  playing = [],
  onPick,
  zoom = 100,
  lines = false,
  followPlaying = true,
  cursor = null,
  className = "",
  onDrag,
  onContext,
  onZoom,
}: {
  doc: NotaDoc
  /** Ідентифікатори виділених подій або нот акорду. */
  selected?: string[]
  playing?: string[]
  onPick?: (id: string, event: MouseEvent) => void
  /** Відсотки масштабу. */
  zoom?: number
  /** «Рядки як у нотах» — записані переноси рядків (components/nota/view-prefs.ts). */
  lines?: boolean
  followPlaying?: boolean
  /**
   * Курсор місця гри, як у Songsterr (components/nota/play-cursor.ts): риска йде тактом, такт підсвічено, прокрутка —
   * за рядками. Задано — стеження за нотою (followPlaying) не діє: його робить курсор. null — курсора немає.
   */
  cursor?: (PlayCursor & { position: number }) | null
  className?: string
  /** Перетягування нот (редактор): мишею — будь-яку, пальцем — виділену (інакше палець не гортав би ноти). */
  onDrag?: (d: NoteDrag) => void
  /** Контекстне меню (редактор): права кнопка миші, на дотик — довге натискання. */
  onContext?: (c: ScoreContext) => void
  /** Щипок двома пальцями (сенсорний екран, власник 29.11): новий масштаб нот, відсотки. */
  onZoom?: (zoom: number) => void
}) {
  const t = useT()
  const boxRef = useRef<HTMLDivElement>(null)
  // Поки людина щось робить — стеження за нотою не заважає їй (див. FOLLOW_PAUSE_MS).
  const followPausedUntil = useRef(0)
  // Курсор місця гри: риска, такт, розміри нот і стан стеження (play-cursor.ts).
  const frameRef = useRef<HTMLDivElement>(null)
  const lineRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const geoRef = useRef<(CursorGeometry & { w: number; h: number }) | null>(null)
  const follow = useRef({ on: true, force: false, sys: null as Element | null, idx: -1, t: 0, ours: 0, occ: 0 })
  const cursorRef = useRef(cursor)
  cursorRef.current = cursor
  const cursorOn = !!cursor
  const [width, setWidth] = useState(0)
  const [pages, setPages] = useState<string[] | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  // На вузькому екрані — лише скорочені назви партій ліворуч, щоб у рядок влазило більше тактів.
  const narrow = width > 0 && width < 640
  // Справжні тексти складів і назв партій: Verovio отримує латинські замінники тієї ж ширини (див. text-proxy.ts).
  const { mei, texts } = useMemo(() => {
    const texts = new Map<string, string>()
    try {
      return { mei: toMei(doc, { labels: narrow ? "abbr" : "full", texts }), texts }
    } catch (err) {
      setError(String((err as Error).message))
      return { mei: "", texts }
    }
  }, [doc, narrow])

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      // Перемальовуємо лише при помітній зміні ширини: смуга прокрутки чи напис на кнопці
      // зсувають ширину на кілька пікселів — через це ноти не мають мерехтіти й губити підсвічування.
      const w = el.clientWidth
      setWidth((prev) => (Math.abs(prev - w) < 60 ? prev : w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!mei || !width) return
    let cancelled = false
    setBusy(true)
    const phone = width < 640
    const scale = Math.round((phone ? 36 : width < 1100 ? 42 : 46) * (zoom / 100))
    // Коротка пауза: під час набору нот не малюємо на кожне натискання.
    const timer = setTimeout(() => {
      renderMei(mei, { width, scale, compact: phone, lines })
        .then((p) => {
          if (cancelled) return
          setPages(p.map((svg) => restoreTexts(svg, texts)))
          setError("")
        })
        .catch((err: Error) => !cancelled && setError(err.message))
        .finally(() => !cancelled && setBusy(false))
    }, pages ? 60 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mei, texts, width, zoom, lines])

  // Підсвічування: класи на групах SVG з нашими ідентифікаторами.
  useEffect(() => {
    const el = boxRef.current
    if (!el || !pages) return
    el.querySelectorAll(".nota-sel").forEach((n) => n.classList.remove("nota-sel"))
    for (const id of selected) findAll(el, id).forEach((n) => n.classList.add("nota-sel"))
  }, [selected, pages])

  useEffect(() => {
    const el = boxRef.current
    if (!el || !pages) return
    el.querySelectorAll(".nota-play").forEach((n) => n.classList.remove("nota-play"))
    let first: Element | null = null
    for (const id of playing)
      findAll(el, id).forEach((n) => {
        n.classList.add("nota-play")
        first ??= n
      })
    if (first && followPlaying && !cursorOn && Date.now() >= followPausedUntil.current) keepInView(first as Element)
  }, [playing, pages, followPlaying, cursorOn])

  // ── Курсор місця гри (як у Songsterr) ──
  useEffect(() => {
    geoRef.current = null
  }, [pages, width, zoom, lines])
  // «Грати» після паузи чи зупинки — одразу до курсора (Songsterr: «pause and press Play»).
  const cursorPlaying = !!cursor?.playing
  useEffect(() => {
    if (!cursorPlaying) return
    follow.current.on = true
    follow.current.force = true
  }, [cursorPlaying])
  const cursorTimeline = cursor?.timeline ?? null
  const cursorPosition = cursor && !cursor.playing ? cursor.position : -1
  useEffect(() => {
    const line = lineRef.current
    const bar = barRef.current
    const frame = frameRef.current
    const box = boxRef.current
    const hide = () => {
      if (line) line.style.opacity = "0"
      if (bar) bar.style.opacity = "0"
    }
    if (!cursorOn || !cursorTimeline || !pages || !line || !bar || !frame || !box) {
      hide()
      return
    }
    let raf = 0
    const f = follow.current
    const step = () => {
      const cur = cursorRef.current
      if (!cur) return hide()
      const fr = frame.getBoundingClientRect()
      let geo = geoRef.current
      // Ноти перемалювались чи блок змінив розмір — міряємо наново.
      if (!geo || geo.w !== Math.round(fr.width) || geo.h !== Math.round(fr.height)) {
        geo = Object.assign(new CursorGeometry(box, frame, findAll), { w: Math.round(fr.width), h: Math.round(fr.height) })
        geoRef.current = geo
      }
      const t = cur.now()
      f.occ = occurrenceAt(cur.timeline, t, f.occ)
      const at = f.occ >= 0 ? cursorAt(geo, cur.timeline, f.occ, t) : null
      if (!at) hide()
      else {
        const { m } = at
        line.style.opacity = "1"
        line.style.transform = `translate(${at.x - 1.5}px, ${m.top - 8}px)`
        line.style.height = `${m.bottom - m.top + 16}px`
        bar.style.opacity = "1"
        bar.style.transform = `translate(${m.left}px, ${m.top - 8}px)`
        bar.style.width = `${m.right - m.left}px`
        bar.style.height = `${m.bottom - m.top + 16}px`
        const sys = m.system
        if (sys && (sys !== f.sys || f.force)) {
          const idx = geo.systems.indexOf(sys)
          // Стеження вимкнула прокрутка людини — вертається на зміні рядка, якщо гра стрибнула назад або з рядка, який
          // щойно лишили, видно хоч половину.
          if (!f.on && f.sys && sys !== f.sys && (t < f.t - 0.3 || idx < f.idx || halfVisible(f.sys))) f.on = true
          if (f.on && cur.playing) {
            f.ours = performance.now() + 1200
            showLines(sys, geo.systems[idx + 1] ?? null, f.force)
          }
          f.sys = sys
          f.idx = idx
          f.force = false
        }
      }
      f.t = t
      if (cur.playing) raf = requestAnimationFrame(step)
    }
    step()
    return () => cancelAnimationFrame(raf)
  }, [cursorOn, cursorPlaying, cursorTimeline, cursorPosition, pages])
  // Людина гортає сама (коліщатко, палець, смуга прокрутки, клавіші) — стеження стає (і через п'ять секунд не вертається).
  useEffect(() => {
    if (!cursorOn) return
    const tops = new WeakMap<object, number>()
    const off = () => {
      if (performance.now() >= follow.current.ours) follow.current.on = false
    }
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) follow.current.on = false
    }
    const scroll = (e: Event) => {
      const target = e.target === document ? document : (e.target as Element)
      const top = target === document ? window.scrollY : (target as Element).scrollTop
      const was = tops.get(target)
      tops.set(target, top)
      // Лише вертикальна прокрутка: клавіатура фортепіано гортається вбік сама.
      if (was !== undefined && Math.abs(was - top) >= 1) off()
    }
    const opts = { passive: true, capture: true } as const
    window.addEventListener("wheel", wheel, opts)
    window.addEventListener("scroll", scroll, opts)
    return () => {
      window.removeEventListener("wheel", wheel, opts)
      window.removeEventListener("scroll", scroll, opts)
    }
  }, [cursorOn])

  /**
   * Рух людини зупиняє стеження на кілька секунд. Інакше під час гри сторінка
   * весь час їде за нотою — і темп, тональність чи гучність неможливо
   * натиснути: кнопка тікає з-під пальця. Слухаємо лише те, що робить саме
   * людина (коліщатко, дотик, клавіші, натиск), — власна плавна прокрутка
   * таких подій не породжує й себе не глушить.
   */
  useEffect(() => {
    const mark = () => {
      followPausedUntil.current = Date.now() + FOLLOW_PAUSE_MS
    }
    const opts = { passive: true, capture: true } as const
    for (const ev of USER_EVENTS) window.addEventListener(ev, mark, opts)
    return () => {
      for (const ev of USER_EVENTS) window.removeEventListener(ev, mark, opts)
    }
  }, [])

  // ── Перетягування ноти ──
  const drag = useRef<Drag | null>(null)
  /** Щойно перетягнули — натиск, що прийде слідом, не вибирає іншу ноту. */
  const dragged = useRef(false)
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  // ── Контекстне меню: права кнопка; на дотик — довге натискання (iPhone подію contextmenu не шле) ──
  const longPress = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; pointerId: number } | null>(null)
  const cancelLongPress = () => {
    if (longPress.current) clearTimeout(longPress.current.timer)
    longPress.current = null
  }
  const openContext = (x: number, y: number, target: Element | null) => {
    const root = boxRef.current
    if (!onContext || !root) return
    const staff = staffAt(root, x, y)
    let id: string | null = null
    const fret = target?.closest("[data-id^='Y']")?.getAttribute("data-id")?.match(/^Y(e[\d_]+)f(\d+)$/)
    const syl = target?.closest("[data-id^='Y']")?.getAttribute("data-id")?.match(/^Y(e[\d_]+)v(\d+)$/)
    const hit = target?.closest("[data-id^='e'], g[id^='e']")
    const hitId = hit?.getAttribute("data-id") ?? hit?.getAttribute("id") ?? ""
    if (fret) id = `${fret[1]}n${fret[2]}`
    else if (syl) id = syl[1]
    else if (/^e\d+_\d+_\d+_\d+/.test(hitId)) id = hitId
    else id = noteHeadAt(root, x, y)
    // Знак під курсором: склад слів; на ноті — лише те, що в ній самій (знак альтерації, штрих); повз ноти — знак
    // у кількох пікселях від курсора (тонку лігу чи риску влучити точно важко).
    let sign = syl ? `Zsyl-${syl[1]}-v${syl[2]}` : fret ? null : id ? signAt(root, target, id) : signNear(root, x, y)
    if (sign && /^Zclef-m\d+$/.test(sign) && staff) sign = `${sign}-s${staff.s}`
    // Знак ноти (динаміка під нею, ліга, штрих) — меню цієї ноти, хоч би курсор був далі від неї.
    const owner = sign ? /^Z[a-zA-Z]+-(e[\d_]+(?:n\d+)?)/.exec(sign)?.[1] : undefined
    // Знак тріолі — її перша нота (сама тріоль подією не виділяється).
    if (owner) id = sign?.startsWith("Ztup-") ? `${owner}_0` : owner
    // Повз ноту й знак: найближча подія на нотоносці під курсором, а без нього — у тому ж рядку.
    else if (!id && !sign) id = (staff && nearestOnStaff(root, staff.m, staff.s, x, y)) || nearestEvent(root, x, y)
    onContext({ x, y, id, staff, sign })
  }
  const onContextMenu = (e: React.MouseEvent) => {
    if (!onContext) return
    e.preventDefault()
    cancelLongPress()
    drag.current = null
    openContext(e.clientX, e.clientY, e.target as Element)
  }

  /** Пальці на нотах зараз: другий палець — щипок (масштаб), тоді ні меню, ні перетягування. */
  const fingers = useRef(new Set<number>())
  const abortDrag = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    d.el.style.transform = ""
    d.el.classList.remove("nota-drag")
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "touch") {
      fingers.current.add(e.pointerId)
      if (fingers.current.size > 1) {
        cancelLongPress()
        abortDrag()
        return
      }
    }
    if (onContext && e.pointerType !== "mouse") {
      cancelLongPress()
      const target = e.target as Element
      const { clientX: x, clientY: y, pointerId } = e
      longPress.current = {
        x,
        y,
        pointerId,
        timer: setTimeout(() => {
          longPress.current = null
          drag.current = null
          dragged.current = true
          setTimeout(() => (dragged.current = false), 600)
          openContext(x, y, target)
        }, 550),
      }
    }
    if (!onDrag || e.button !== 0) return
    let g = (e.target as Element).closest("g.note, g.chord") as SVGGraphicsElement | null
    // Пальцем голівку ноти влучити важко: дотик поруч із виділеною нотою (до 24 px) — теж її перетягування.
    if (e.pointerType !== "mouse" && boxRef.current && (!g || !g.classList.contains("nota-sel"))) g = selectedNear(boxRef.current, e.clientX, e.clientY, 24) ?? g
    const id = g?.getAttribute("data-id") ?? g?.id ?? ""
    if (!g || !/^e\d+_\d+_\d+_\d+(?:_\d+)?(?:n\d+)?$/.test(id)) return
    const event = id.replace(/n\d+$/, "")
    if (e.pointerType !== "mouse" && !selectedRef.current.some((x) => x === id || x === event)) return
    drag.current = { id, el: g, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, axis: null, space: staffSpace(g), columns: measureColumns(g), selfX: headX(g), target: null, steps: 0 }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const lp = longPress.current
    if (lp && e.pointerId === lp.pointerId && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 8) cancelLongPress()
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    const dx = e.clientX - d.x0
    const dy = e.clientY - d.y0
    if (!d.axis) {
      if (Math.hypot(dx, dy) < 6) return
      d.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y"
      boxRef.current?.setPointerCapture?.(e.pointerId)
      d.el.classList.add("nota-drag")
    }
    e.preventDefault()
    const ctm = d.el.getScreenCTM()
    if (d.axis === "y") {
      d.steps = Math.round(-dy / (d.space / 2))
      const ty = (-d.steps * d.space) / 2 / (ctm?.d || 1)
      d.el.style.transform = `translate(0px, ${ty}px)`
    } else {
      const x = d.selfX + dx
      let best: { id: string; x: number } | null = null
      for (const c of d.columns) if (!best || Math.abs(c.x - x) < Math.abs(best.x - x)) best = c
      d.target = best?.id ?? null
      const tx = ((best?.x ?? d.selfX) - d.selfX) / (ctm?.a || 1)
      d.el.style.transform = `translate(${tx}px, 0px)`
    }
  }
  const endDrag = (e: React.PointerEvent, cancel = false) => {
    fingers.current.delete(e.pointerId)
    if (longPress.current?.pointerId === e.pointerId) cancelLongPress()
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    drag.current = null
    d.el.style.transform = ""
    d.el.classList.remove("nota-drag")
    if (!d.axis) return
    dragged.current = true
    setTimeout(() => (dragged.current = false), 400)
    if (cancel || !onDrag) return
    if (d.axis === "y" && d.steps) onDrag({ id: d.id, axis: "y", steps: d.steps })
    if (d.axis === "x" && d.target && d.target !== d.id.replace(/n\d+$/, "")) onDrag({ id: d.id, axis: "x", target: d.target })
  }
  // Палець на виділеній ноті тягне її, а не гортає сторінку (обробник не пасивний — інакше preventDefault не діє).
  useEffect(() => {
    const el = boxRef.current
    if (!el || !onDrag) return
    const stop = (ev: TouchEvent) => {
      if (drag.current) ev.preventDefault()
    }
    el.addEventListener("touchmove", stop, { passive: false })
    return () => el.removeEventListener("touchmove", stop)
  }, [onDrag])
  // ── Щипок двома пальцями — масштаб нот ──
  // Поки пальці рухаються — ноти лише збільшуються картинкою (перемальовувати щокадру дорого), коли відпустили —
  // новий масштаб (ноти перемальовуються з іншою кількістю тактів у рядку). Сторінку браузер при цьому не збільшує:
  // у нот touch-action: pan-x pan-y (nota.css), а рух двох пальців тут не прокручує.
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const onZoomRef = useRef(onZoom)
  onZoomRef.current = onZoom
  const badgeRef = useRef<HTMLSpanElement>(null)
  const pinch = useRef<{ d0: number; z0: number; z: number } | null>(null)
  useEffect(() => {
    const el = boxRef.current
    if (!el || !onZoom) return
    const dist = (l: TouchList) => Math.hypot(l[0].clientX - l[1].clientX, l[0].clientY - l[1].clientY)
    const clampZoom = (z: number) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z))
    const start = (ev: TouchEvent) => {
      if (ev.touches.length !== 2) return
      cancelLongPress()
      abortDrag()
      const r = el.getBoundingClientRect()
      const mx = (ev.touches[0].clientX + ev.touches[1].clientX) / 2 - r.left
      const my = (ev.touches[0].clientY + ev.touches[1].clientY) / 2 - r.top
      pinch.current = { d0: Math.max(24, dist(ev.touches)), z0: zoomRef.current, z: zoomRef.current }
      el.style.transformOrigin = `${mx}px ${my}px`
    }
    const move = (ev: TouchEvent) => {
      const p = pinch.current
      if (!p || ev.touches.length < 2) return
      if (ev.cancelable) ev.preventDefault()
      p.z = clampZoom((p.z0 * dist(ev.touches)) / p.d0)
      el.style.transform = `scale(${p.z / p.z0})`
      const badge = badgeRef.current
      if (badge) {
        badge.textContent = `${Math.round(p.z / 5) * 5}%`
        badge.style.display = "block"
      }
    }
    const end = (ev: TouchEvent) => {
      const p = pinch.current
      if (!p || ev.touches.length >= 2) return
      pinch.current = null
      el.style.transform = ""
      el.style.transformOrigin = ""
      if (badgeRef.current) badgeRef.current.style.display = "none"
      // Пальці, що лишилися, — не натиск на ноту.
      dragged.current = true
      setTimeout(() => (dragged.current = false), 400)
      const z = Math.round(p.z / 5) * 5
      if (z !== p.z0) onZoomRef.current?.(z)
    }
    el.addEventListener("touchstart", start, { passive: true })
    el.addEventListener("touchmove", move, { passive: false })
    el.addEventListener("touchend", end)
    el.addEventListener("touchcancel", end)
    return () => {
      el.removeEventListener("touchstart", start)
      el.removeEventListener("touchmove", move)
      el.removeEventListener("touchend", end)
      el.removeEventListener("touchcancel", end)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!onZoom])
  // Escape — скасувати перетягування.
  useEffect(() => {
    const esc = (ev: KeyboardEvent) => {
      const d = drag.current
      if (ev.key !== "Escape" || !d) return
      drag.current = null
      d.el.style.transform = ""
      d.el.classList.remove("nota-drag")
      if (d.axis) {
        dragged.current = true
        setTimeout(() => (dragged.current = false), 400)
      }
    }
    window.addEventListener("keydown", esc, true)
    return () => window.removeEventListener("keydown", esc, true)
  }, [])

  const onClick = (event: React.MouseEvent) => {
    if (dragged.current) {
      dragged.current = false
      return
    }
    if (!onPick) return
    const target = event.target as Element
    // Цифра табулатури («Y{подія}f{номер у акорді}», lib/nota/mei.ts) — вибираємо саме цю ноту акорду.
    const fret = target.closest("[data-id^='Y']")?.getAttribute("data-id")?.match(/^Y(e[\d_]+)f(\d+)$/)
    if (fret) {
      onPick(`${fret[1]}n${fret[2]}`, event.nativeEvent)
      return
    }
    // Склад під нотою («Y{нота}v{куплет}») — вибираємо його ноту.
    const syl = target.closest("[data-id^='Y']")?.getAttribute("data-id")?.match(/^Y(e[\d_]+)v\d+$/)
    if (syl) {
      onPick(syl[1], event.nativeEvent)
      return
    }
    const hit = target.closest("[data-id^='e'], g[id^='e']")
    const id = hit?.getAttribute("data-id") ?? hit?.getAttribute("id") ?? noteHeadAt(boxRef.current!, event.clientX, event.clientY)
    if (id && /^e\d+_\d+_\d+_\d+/.test(id)) {
      onPick(id, event.nativeEvent)
      return
    }
    // Натиск повз ноту — найближча нота в тому ж рядку.
    const near = nearestEvent(boxRef.current!, event.clientX, event.clientY)
    if (near) onPick(near, event.nativeEvent)
  }

  return (
    <div ref={frameRef} className={`nota-score relative ${className}`}>
      {/* Курсор місця гри: такт, що звучить, і риска (під нотами — не заважає натискати на них). */}
      <div ref={barRef} className="nota-cursor-bar pointer-events-none absolute left-0 top-0 z-0 rounded-md opacity-0 print:hidden" aria-hidden="true" />
      <div ref={lineRef} className="nota-cursor pointer-events-none absolute left-0 top-0 z-[2] w-[3px] rounded-full opacity-0 print:hidden" aria-hidden="true" />
      <div
        ref={boxRef}
        onClick={onClick}
        onPointerDown={onDrag || onContext ? onPointerDown : undefined}
        onPointerMove={onDrag || onContext ? onPointerMove : undefined}
        onPointerUp={onDrag || onContext ? (e) => endDrag(e) : undefined}
        onPointerCancel={onDrag || onContext ? (e) => endDrag(e, true) : undefined}
        onContextMenu={onContext ? onContextMenu : undefined}
        className={`relative z-[1] w-full select-none [&_svg]:h-auto [&_svg]:w-full ${onDrag ? "nota-can-drag" : ""} ${onContext ? "nota-ctx" : ""} ${onZoom ? "nota-pinch" : ""}`}
        aria-label={t("Ноти")}
      >
        {pages && <SvgPages pages={pages} />}
      </div>
      {onZoom && (
        <span
          ref={badgeRef}
          className="pointer-events-none fixed left-1/2 top-1/3 z-[150] hidden -translate-x-1/2 rounded-xl bg-foreground/85 px-4 py-2 text-lg font-semibold tabular-nums text-background shadow-lg"
          aria-hidden="true"
        />
      )}
      {!pages && !error && (
        <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t("Малюємо ноти…")}
        </div>
      )}
      {busy && pages && <Loader2 className="absolute right-2 top-2 h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />}
      {error && <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{t("Не вдалося намалювати ноти: {a}", { a: error })}</p>}
    </div>
  )
}

/**
 * Сторінки SVG окремим компонентом: програвач оновлює сторінку десятки разів
 * на секунду, а ноти не повинні перевставлятися (інакше зникає підсвічування).
 */
const SvgPages = memo(function SvgPages({ pages }: { pages: string[] }) {
  return (
    <>
      {pages.map((svg, i) => (
        <div key={i} dangerouslySetInnerHTML={{ __html: svg }} />
      ))}
    </>
  )
})

function findAll(root: HTMLElement, id: string): Element[] {
  const out = [...root.querySelectorAll(`[data-id="${id}"]`)]
  // Цифри табулатури тієї ж ноти (lib/nota/mei.ts: «Y{подія}f{номер у акорді}») — світяться разом із нею.
  const tab = /^(e[\d_]+?)(?:n(\d+))?$/.exec(id)
  if (tab) out.push(...root.querySelectorAll(tab[2] !== undefined ? `[data-id="Y${tab[1]}f${tab[2]}"]` : `[data-id^="Y${tab[1]}f"]`))
  if (out.length) return out
  const el = root.querySelector(`[id="${id}"]`)
  return el ? [el] : []
}

type Drag = {
  id: string
  el: SVGGraphicsElement
  pointerId: number
  x0: number
  y0: number
  axis: "x" | "y" | null
  /** Відстань між лініями нотоносця на екрані (пікселі). */
  space: number
  /** Події того самого такту (усіх нотоносців): ідентифікатор і середина голівки на екрані. */
  columns: { id: string; x: number }[]
  selfX: number
  target: string | null
  steps: number
}

/** Середина голівки ноти (акорду) на екрані: туди, а не на штиль чи склад, рівняємо. */
function headX(g: Element): number {
  const head = g.querySelector(".notehead") ?? g
  const r = head.getBoundingClientRect()
  return r.left + r.width / 2
}

/** Відстань між лініями нотоносця на екрані: лінії — шляхи просто в g.staff (Verovio). */
function staffSpace(g: Element): number {
  const staff = g.closest("g.staff")
  const ys = staff ? [...staff.querySelectorAll(":scope > path")].map((p) => p.getBoundingClientRect().top).sort((a, b) => a - b) : []
  if (ys.length >= 5) return (ys[ys.length - 1] - ys[0]) / (ys.length - 1)
  const head = g.querySelector(".notehead")?.getBoundingClientRect()
  return head && head.height > 2 ? head.height : 10
}

/** Місця подій такту (ноти, акорди, паузи всіх нотоносців), куди можна поставити ноту, — без пауз на весь такт. */
function measureColumns(g: Element): { id: string; x: number }[] {
  const measure = g.closest("g.measure")
  if (!measure) return []
  const seen = new Map<string, number>()
  measure.querySelectorAll("g.note, g.chord, g.rest").forEach((el) => {
    const id = (el.getAttribute("data-id") ?? el.id).replace(/n\d+$/, "")
    if (!/^e\d+_\d+_\d+_\d+(?:_\d+)?$/.test(id) || seen.has(id)) return
    // нота акорду — місце акорду
    if (el.matches("g.note") && el.parentElement?.closest("g.chord")) return
    seen.set(id, headX(el))
  })
  return [...seen].map(([id, x]) => ({ id, x }))
}

/** Виділена нота (група ноти чи акорду) не далі за max px від точки — для дотику пальцем поруч із нею. */
function selectedNear(root: Element, x: number, y: number, max: number): SVGGraphicsElement | null {
  let best: { el: SVGGraphicsElement; d: number } | null = null
  root.querySelectorAll<SVGGraphicsElement>("g.note.nota-sel, g.chord.nota-sel").forEach((el) => {
    const r = el.getBoundingClientRect()
    const dx = Math.max(r.left - x, 0, x - r.right)
    const dy = Math.max(r.top - y, 0, y - r.bottom)
    const d = Math.hypot(dx, dy)
    if (d <= max && (!best || d < best.d)) best = { el, d }
  })
  return (best as { el: SVGGraphicsElement; d: number } | null)?.el ?? null
}

/** Скільки стеження мовчить після дії людини. */
const FOLLOW_PAUSE_MS = 5000
const USER_EVENTS = ["wheel", "touchmove", "pointerdown", "keydown"] as const

/** Найближча область прокрутки над нотами (якщо ноти в своєму вікні). */
function scrollBox(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 4) return p
  }
  return null
}

/**
 * Яка смуга нот справді видна людині: перетин області нот (чи вікна) з екраном мінус те, що лежить поверх —
 * прилипла панель редактора, шапка сайту, палітра внизу на телефоні. Міряємо точками по висоті: чи зверху в них
 * лежать самі ноти. Найдовша така смуга — видна частина.
 */
function visibleBand(box: HTMLElement | null, x: number): { top: number; bottom: number } {
  const area = box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
  const top = Math.max(area.top, 0)
  const bottom = Math.min(area.bottom, window.innerHeight)
  let best = { top, bottom: top }
  let run: { top: number; bottom: number } | null = null
  for (let y = top + 2; y < bottom; y += 14) {
    const hit = document.elementFromPoint(x, y)
    const ours = !!hit && (box ? box.contains(hit) : !!hit.closest(".nota-score"))
    if (ours) {
      run ??= { top: y, bottom: y }
      run.bottom = y
    } else if (run) {
      if (run.bottom - run.top > best.bottom - best.top) best = run
      run = null
    }
  }
  if (run && run.bottom - run.top > best.bottom - best.top) best = run
  return best
}

/**
 * Прокрутити так, щоб нота була на екрані (без стрибків, якщо вже видно).
 * Якщо ноти мають власну область прокрутки — рухаємо лише її: сторінка
 * стоїть, і кнопки програвача лишаються на місці.
 *
 * Видно — лише те, що нічим не закрите (visibleBand). До 25.11.2026 межею була вся область нот, і коли сторінку
 * прогорнуто так, що верх нот під прилиплою панеллю редактора, на початку другого куплету нота ставала саме туди —
 * «не завжди видно місце програвання, особливо на переході з першого куплету на наступні» (власник). Якщо область
 * нот далі не прокручується (нота в самому верху чи низу), сторінка зсувається рівно на решту.
 */
function keepInView(el: Element) {
  const r = el.getBoundingClientRect()
  const box = scrollBox(el)
  const band = visibleBand(box, r.left + r.width / 2)
  const h = band.bottom - band.top
  // Нот майже не видно — людина відгорнула сторінку від них; не тягнемо її назад.
  if (h < Math.max(48, r.height * 1.5)) return
  if (r.top > band.top + h * 0.1 && r.bottom < band.top + h * 0.8) return
  const delta = r.top - (band.top + h * 0.25)
  if (!box) {
    window.scrollBy({ top: delta, behavior: "smooth" })
    return
  }
  const max = box.scrollHeight - box.clientHeight
  const inside = Math.max(0, Math.min(max, box.scrollTop + delta))
  const moved = inside - box.scrollTop
  if (Math.abs(moved) >= 1) box.scrollBy({ top: moved, behavior: "smooth" })
  // Область нот уже в самому верху (низу), а нота все одно закрита панеллю чи за краєм екрана — сторінку зсуваємо
  // рівно настільки, щоб нота стала видна (і лише тоді: видну ноту сторінка не женеться).
  const top = r.top - moved
  const bottom = r.bottom - moved
  const rest = top < band.top + 4 ? top - (band.top + 8) : bottom > band.bottom - 4 ? Math.min(bottom - (band.bottom - 8), top - (band.top + 8)) : 0
  if (Math.abs(rest) >= 4) window.scrollBy({ top: rest, behavior: "smooth" })
}

/** З рядка нот видно хоч половину (Songsterr: стеження вертається, якщо видно половину рядка, який щойно лишили). */
function halfVisible(sys: Element): boolean {
  const r = sys.getBoundingClientRect()
  if (!r.height) return false
  const band = visibleBand(scrollBoxOf(sys), r.left + Math.min(40, r.width / 2))
  return Math.min(r.bottom, band.bottom) - Math.max(r.top, band.top) >= r.height / 2
}

/**
 * Курсор перейшов на новий рядок нот: гортати, лише якщо не видно цього рядка й наступного (Songsterr), і тоді — рядок
 * угору, щоб далі вмістилось, скільки вміщається. force — «Грати» після паузи: до курсора, навіть якщо ноти відгорнуто.
 */
function showLines(cur: Element, next: Element | null, force: boolean) {
  const r = cur.getBoundingClientRect()
  const box = scrollBoxOf(cur)
  const band = visibleBand(box, r.left + Math.min(40, r.width / 2))
  const h = band.bottom - band.top
  if (h < Math.max(48, r.height * 0.5)) {
    if (force) cur.scrollIntoView({ block: "center", behavior: "smooth" })
    return
  }
  const n = next?.getBoundingClientRect()
  if (r.top >= band.top + 2 && (n ?? r).bottom <= band.bottom - 2) return
  // Рядок вищий за видиму смугу разом із наступним — він сам угору; поточний і так весь видно — не чіпаємо, якщо
  // наступного немає (кінець п'єси).
  if (!n && r.top >= band.top + 2 && r.bottom <= band.bottom - 2) return
  const delta = r.top - (band.top + 8)
  if (!box) {
    window.scrollBy({ top: delta, behavior: "smooth" })
    return
  }
  const max = box.scrollHeight - box.clientHeight
  const inside = Math.max(0, Math.min(max, box.scrollTop + delta))
  const moved = inside - box.scrollTop
  if (Math.abs(moved) >= 1) box.scrollBy({ top: moved, behavior: "smooth" })
  // Область нот уже вгорі (внизу), а рядок чи наступний за ним усе одно закриті — решту зсуває сторінка (не далі,
  // ніж до верху видимої смуги для поточного рядка).
  const top = r.top - moved
  const bottom = (n ?? r).bottom - moved
  const rest = top < band.top + 4 ? top - (band.top + 8) : bottom > band.bottom - 4 ? Math.min(bottom - (band.bottom - 8), top - (band.top + 8)) : 0
  if (Math.abs(rest) >= 4) window.scrollBy({ top: rest, behavior: "smooth" })
}

/**
 * Нотоносець під курсором: такт, наскрізний номер нотоносця (з ідентифікаторів подій усередині) і на скільки ступенів
 * нижче верхньої лінії (лінія чи проміжок — один ступінь; вище — від'ємне). Далі чотирьох проміжків від ліній — ні.
 */
function staffAt(root: HTMLElement, x: number, y: number): ScoreContext["staff"] {
  let best: { m: number; s: number; steps: number; d: number } | null = null
  root.querySelectorAll("g.staff").forEach((st) => {
    const lines = [...st.querySelectorAll(":scope > path")].map((p) => p.getBoundingClientRect()).filter((r) => r.width > 0)
    // Лише п'ятилінійний нотоносець: у табулатурі (6 чи 4 струни) й однолінійних ударних висоти за місцем немає.
    if (lines.length !== 5) return
    if (x < Math.min(...lines.map((r) => r.left)) || x > Math.max(...lines.map((r) => r.right))) return
    const ys = lines.map((r) => r.top + r.height / 2).sort((a, b) => a - b)
    const top = ys[0]
    const bottom = ys[ys.length - 1]
    const space = (bottom - top) / (ys.length - 1)
    const d = y < top ? top - y : y > bottom ? y - bottom : 0
    if (!(space > 0) || d > space * 4) return
    const ev = /^e(\d+)_(\d+)_/.exec(firstEventId(st))
    if (!ev) return
    if (!best || d < best.d) best = { m: Number(ev[1]), s: Number(ev[2]), steps: Math.round((y - top) / (space / 2)), d }
  })
  const b = best as { m: number; s: number; steps: number; d: number } | null
  return b ? { m: b.m, s: b.s, steps: b.steps } : null
}

/**
 * Знак під курсором (lib/nota/score-signs.ts): свій ідентифікатор «Z…» з рисунку нот, а те, що малює сам Verovio
 * (ключ, ключові знаки, розмір, тактова риска, ліга, знак альтерації, штрих), — за видом елемента: такт — з групи такту,
 * нотоносець — з подій у ньому, ліга — нота біля її початку, знак альтерації й штрих — нота, в якій вони.
 */
function signAt(root: HTMLElement, target: Element | null, eventId: string | null): string | null {
  if (!target || !root.contains(target)) return null
  const own = target.closest("[data-id^='Z'], g[id^='Z']")
  // Вольта й тріоль обгортають такти й ноти: натиск на ноту в них — це нота, а не вольта.
  const inner = target.closest("g.note, g.rest, g.chord, g.mRest, g.measure")
  if (own && !(inner && inner !== own && own.contains(inner))) return own.getAttribute("data-id") || own.id
  const g = target.closest("g.clef, g.keySig, g.meterSig, g.barLine, g.tie, g.accid, g.artic, g.fermata, g.mRpt")
  if (!g) return null
  const cls = g.classList
  if (cls.contains("accid")) return eventId ? `Zaccid-${eventId}` : null
  if (cls.contains("artic")) return eventId ? `Zart-${eventId.replace(/n\d+$/, "")}` : null
  // Звичайна фермата — атрибут ноти, а малюється окремо над нею: нота чи пауза під нею.
  if (cls.contains("fermata")) {
    const r = g.getBoundingClientRect()
    const id = eventBelow(root, r.left + r.width / 2, r.bottom)
    return id ? `Zart-${id}-fermata` : null
  }
  if (cls.contains("tie")) {
    const r = g.getBoundingClientRect()
    const id = noteNear(root, r.left, r.top + r.height / 2)
    return id ? `Ztie-${id}` : null
  }
  const measure = g.closest("g.measure")
  const mm = /^m(\d+)$/.exec(measure?.getAttribute("data-id") || measure?.id || "")
  if (!mm || !measure) return null
  const m = Number(mm[1])
  const staffNo = /^e\d+_(\d+)_/.exec(firstEventId(g.closest("g.staff")))?.[1]
  if (cls.contains("clef")) return `Zclef-m${m}${staffNo !== undefined ? `-s${staffNo}` : ""}`
  if (cls.contains("keySig")) return `Zkey-m${m}`
  if (cls.contains("meterSig")) return `Ztime-m${m}`
  if (cls.contains("mRpt")) return `Zmrpt-m${m}`
  // Риска: ліва (початок повтору) — межа перед тактом, права — після нього.
  const r = g.getBoundingClientRect()
  const box = measure.getBoundingClientRect()
  return `Zbar-m${m}${r.left + r.width / 2 < box.left + box.width / 2 ? "-L" : ""}`
}

/** Перша подія (нота, пауза) в групі рисунку — її ідентифікатор «e<такт>_<нотоносець>_…». */
function firstEventId(g: Element | null): string {
  if (!g) return ""
  for (const el of g.querySelectorAll("[data-id^='e']")) {
    const id = el.getAttribute("data-id") ?? ""
    if (/^e\d+_\d+_\d+_\d+/.test(id)) return id
  }
  return ""
}

/**
 * Знак біля точки. Спершу те, що намальовано в самій точці й у 2–4 пікселях навколо (тонку лігу чи риску влучити точно
 * важко); лінії й знаки шрифту — раніше за текст (рамка тексту ширша за букви й накриває лігу під написом). Далі —
 * компактний знак (динаміка, педаль, ключ, ключові знаки, ремарка…), у рамку якого потрапив курсор.
 */
function signNear(root: HTMLElement, x: number, y: number): string | null {
  const signsAt = (px: number, py: number, text: boolean): string | null => {
    for (const el of document.elementsFromPoint(px, py)) {
      if (!root.contains(el) || el === root) break
      if (!!el.closest("text") !== text) continue
      const ev = el.closest("[data-id^='e'], g[id^='e']")
      const id = ev?.getAttribute("data-id") ?? ev?.getAttribute("id") ?? null
      const sign = signAt(root, el, id && /^e\d+_\d+_\d+_\d+/.test(id) ? id : null)
      if (sign) return sign
    }
    return null
  }
  // У самій точці — будь-який знак (лінія чи текст).
  const here = signsAt(x, y, false) ?? signsAt(x, y, true)
  if (here) return here
  // Навколо, ближчі точки раніше: спершу лінії й знаки шрифту в усіх точках, тоді текст.
  const around: [number, number][] = []
  for (let d = 1; d <= 4; d++) around.push([0, -d], [0, d], [-d, 0], [d, 0])
  around.push([-2, -2], [2, 2], [-2, 2], [2, -2], [-3, -3], [3, 3], [-3, 3], [3, -3])
  for (const text of [false, true])
    for (const [dx, dy] of around) {
      const sign = signsAt(x + dx, y + dy, text)
      if (sign) return sign
    }
  let best: string | null = null
  let bestArea = Infinity
  root.querySelectorAll("[data-id^='Z'], g.clef, g.keySig, g.meterSig, g.fermata, g.accid").forEach((g) => {
    const id = g.getAttribute("data-id") || g.id
    // Розтягнуті знаки (ліга, вилка, вольта, октавна лінія, тріоль) — лише по самій лінії, не по рамці.
    if (/^Z(sl|sld|tie|hp|end|ott|gl|tup|lv)-/.test(id)) return
    const r = g.getBoundingClientRect()
    if (!r.width || x < r.left - 2 || x > r.right + 2 || y < r.top - 2 || y > r.bottom + 2) return
    const area = r.width * r.height
    if (area < bestArea) {
      const sign = signAt(root, g.querySelector("use, path, text, rect, polygon") ?? g, null)
      if (sign) {
        bestArea = area
        best = sign
      }
    }
  })
  return best
}

/** Подія (нота, акорд, пауза) прямо під точкою: найближча по горизонталі серед тих, що нижче. */
function eventBelow(root: HTMLElement, x: number, y: number): string | null {
  let best: string | null = null
  let bestD = Infinity
  root.querySelectorAll("g.note, g.chord, g.rest, g.mRest").forEach((g) => {
    const id = (g.getAttribute("data-id") ?? g.id).replace(/n\d+$/, "")
    if (!/^e\d+_\d+_\d+_\d+(?:_\d+)?$/.test(id)) return
    const r = g.getBoundingClientRect()
    if (r.bottom < y - 2) return
    const d = Math.abs(r.left + r.width / 2 - x) + Math.max(0, r.top - y) * 0.2
    if (d < bestD) {
      bestD = d
      best = id
    }
  })
  return best
}

/** Голівка ноти, найближча до точки (x, y): ліга починається біля своєї ноти. */
/**
 * Нота, в рамку голівки якої влучила точка. Лінія нотоносця й додаткова лінія лежать поверх голівки, тож натиск точно
 * по ноті на лінії влучав у лінію: нота акорду губилась (меню й виділення — для всього акорду). Знайдено 25.11 під час
 * запису уроків.
 */
function noteHeadAt(root: HTMLElement, x: number, y: number): string | null {
  for (const g of root.querySelectorAll("g.note")) {
    const id = g.getAttribute("data-id") ?? g.id
    if (!/^e\d+_\d+_\d+_\d+/.test(id)) continue
    const h = g.querySelector(".notehead")?.getBoundingClientRect()
    if (h && x >= h.left - 1 && x <= h.right + 1 && y >= h.top - 1 && y <= h.bottom + 1) return id
  }
  return null
}

function noteNear(root: HTMLElement, x: number, y: number): string | null {
  let best: string | null = null
  let bestD = Infinity
  root.querySelectorAll("g.note").forEach((g) => {
    const id = g.getAttribute("data-id") ?? g.id
    if (!/^e\d+_\d+_\d+_\d+/.test(id)) return
    const h = (g.querySelector(".notehead") ?? g).getBoundingClientRect()
    const d = Math.hypot(h.left + h.width / 2 - x, h.top + h.height / 2 - y)
    if (d < bestD) {
      bestD = d
      best = id
    }
  })
  return best
}

/**
 * Подія такту m на нотоносці s, найближча до x (нота, акорд, пауза). Кілька голосів в одному місці (сопрано й альт на
 * одному нотоносці) — ближча по висоті до курсора.
 */
function nearestOnStaff(root: HTMLElement, m: number, s: number, x: number, y: number): string | null {
  let best: string | null = null
  let bestD = Infinity
  root.querySelectorAll("g.note, g.rest, g.mRest, g.chord").forEach((g) => {
    const id = (g.getAttribute("data-id") ?? g.id).replace(/n\d+$/, "")
    const p = /^e(\d+)_(\d+)_\d+_\d+(?:_\d+)?$/.exec(id)
    if (!p || Number(p[1]) !== m || Number(p[2]) !== s) return
    const r = g.getBoundingClientRect()
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0
    const d = Math.abs(r.left + r.width / 2 - x) + dy * 0.25
    if (d < bestD) {
      bestD = d
      best = id
    }
  })
  return best
}

function nearestEvent(root: HTMLElement, x: number, y: number): string | null {
  let best: string | null = null
  let bestD = Infinity
  root.querySelectorAll("g.note, g.rest, g.mRest, g.chord").forEach((g) => {
    const id = g.getAttribute("data-id") ?? g.id
    if (!/^e\d+_\d+_\d+_\d+(_\d+)?$/.test(id)) return
    const r = g.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    const d = Math.abs(cx - x) + Math.abs(cy - y) * 2
    if (d < bestD) {
      bestD = d
      best = id
    }
  })
  return bestD < 120 ? best : null
}
