/**
 * Риска місця гри: рух, підсвічування того, що звучить, і прокрутка за нею — усе поза React, просто на рисунку нот.
 *
 * Рух. Риска й такт їдуть анімацією браузера (Web Animations) за наперед порахованим шляхом до кінця рядка нот: її веде
 * потік, що складає картинку, тож риска йде рівно, навіть коли сторінка на мить зайнята. Сторінка лише звіряє її з
 * годинником гри (lib/nota/seq-clock.ts) і підводить, коли розійшлися.
 *
 * Прокрутка — як у Songsterr (songsterr.com/help, «Playback cursor»; власник 12.12):
 *  - на новий рядок нот сторінка гортається, лише якщо не видно цього рядка й наступного; рядок стає вгору;
 *  - рядок вищий за видиму частину (партитура на багато партій) — сторінка перегортається одразу, і в новому рядку видно
 *    ті самі партії, на які людина дивилась у попередньому;
 *  - людина прогорнула ноти сама — гра йде далі, а ноти не стрибають назад (і через п'ять секунд теж); гортали сторінку,
 *    властивості чи мікшер, а не ноти, — стеження лишається;
 *  - стеження вертається на зміні рядка, якщо гра стрибнула назад або видно рядок, який щойно лишили чи на який перейшли;
 *    а поки риски не видно, над нотами — кнопка «До місця гри»;
 *  - «Грати» після паузи й перемотування — одразу до риски;
 *  - ноти стали ширші чи вужчі, більші чи менші (сховали колонку, масштаб, край вікна) — перед очима те саме місце.
 */
import { CursorGeometry, LINGER, frameAt, occurrenceAt, planStrip, soundingAt, type PlayCursor, type StripFrame, type StripPlan } from "./play-cursor"
import type { PlayClock } from "@/lib/nota/seq-clock"
import type { ScoreRows } from "./score-rows"

/** Блок нот, самі ноти, риска, підсвічений такт, прозоре «скло» над нотами (visibleBand) і кнопка «До місця гри». */
type Parts = { frame: HTMLElement; notes: HTMLElement; line: HTMLElement; bar: HTMLElement; glass: HTMLElement; back: HTMLElement }

/** Ширина риски, пікселі. */
const LINE = 3
/** Кадр видно на екрані десь за стільки мілісекунд після того, як його пораховано. */
const DISPLAY_MS = 16
/** На новий рядок переходимо на стільки секунд раніше: поки сторінка перегорнеться, він якраз і зазвучить. */
const TURN_LEAD = 0.05

export class PlayStrip {
  private cur: PlayCursor | null = null
  private geo: CursorGeometry | null = null
  private plan: StripPlan | null = null
  private raf = 0
  /** Доти (годинник сторінки) крутимо цикл і на паузі: перемотали — ноти ще можуть стати на місце. */
  private until = 0
  private anims: { line: Animation; bar: Animation; rate: number; start: number; origin: number } | null = null
  /** Коли за годинником сторінки п'єса була б на нулі (згладжено): за цим їде анімація. */
  private origin = 0
  private lit = new Map<string, Element[]>()
  // Стеження.
  private follow = true
  /** До риски негайно: «Грати» (можна зсунути й сторінку) чи перемотування (лише самі ноти: повзунок не має тікати). */
  private force: "play" | "seek" | null = null
  private sys: Element | null = null
  private sysAt = -1
  private lastT = 0
  private box: HTMLElement | null | undefined
  private goals = new WeakMap<object, number>()
  private tops = new WeakMap<object, number>()
  /** Рядки нот, які браузер тримає готовими, хоч їх і не видно (наступний). */
  private kept = new Set<HTMLElement>()
  private keepTimer: ReturnType<typeof setTimeout> | undefined
  private resize: ResizeObserver
  /** Розмір блоку нот, за якого стоїть прокрутка (rescale). */
  private width = 0
  private height = 0
  /** Що лишити перед очима після перемальовування (keep): нотоносець такту на висоті y вікна; null — ноти стоять на початку. */
  private hold: { measure: number; staff: number; y: number | null; strip: boolean } | null = null

  constructor(
    private el: Parts,
    private index: () => ScoreRows,
  ) {
    this.resize = new ResizeObserver(() => {
      // Нижче стали ще рядки (велика партитура малюється в міру готовності) — нота, якої досі не було видно, могла вже
      // звучати.
      for (const [id, els] of this.lit) if (!els.length) this.lit.delete(id)
      this.rescale()
      this.geo = null
      this.plan = null
      this.box = undefined
      this.still()
      if (this.cur) this.step()
    })
    this.resize.observe(el.frame)
    window.addEventListener("scroll", this.onScroll, PASSIVE)
  }

  destroy(): void {
    this.show(null)
    this.resize.disconnect()
    window.removeEventListener("scroll", this.onScroll, PASSIVE)
  }

  /** Стан програвача змінився (null — місце гри не показувати). */
  show(cur: PlayCursor | null): void {
    const was = this.cur
    this.cur = cur
    if (!cur) return this.clear()
    const goes = (c: PlayCursor | null) => !!c && (c.playing || c.loading)
    // «Грати» після паузи чи зупинки (Songsterr: «pause and press Play») і перемотування (і ще до першого «Грати»: досі
    // риска ставала там, а ноти лишались на початку) — одразу до риски.
    if (goes(cur) && !goes(was)) this.force = "play"
    else if (was?.seeks !== cur.seeks) this.force ??= "seek"
    if (this.force) this.follow = true
    if (was?.timeline !== cur.timeline) this.plan = null
    this.until = performance.now() + 1500
    this.box = undefined
    this.still()
    this.step()
    this.offerBack()
  }

  /** «До місця гри»: ноти — до риски, і далі за нею. */
  toPlace(): void {
    this.follow = true
    this.force = "play"
    this.step()
    this.offerBack()
  }

  /** Котрий рядок нот зараз перед очима — посередині видимої частини. */
  rowInView(): number {
    const band = this.visibleBand()
    return Math.max(0, nearest(this.index().elements.map((p) => p.getBoundingClientRect()), (band.top + band.bottom) / 2))
  }

  /**
   * Зараз ноти перемалюють іншими рядками чи більшими: запам'ятати, на що людина дивиться, — такт риски, якщо її видно,
   * інакше такт посередині. Після малювання (drawn) він стоятиме там само.
   */
  keep(): void {
    this.hold = null
    const band = this.visibleBand()
    const box = this.scroller()
    if (!box || band.bottom - band.top < 48) return
    const mid = (band.top + band.bottom) / 2
    const strip = !!this.cur && !!this.sys && this.seen(this.sys)
    const sys = strip ? this.sys : this.systemAt(mid)
    if (!sys) return
    const rows = staves(sys)
    const staff = nearest(rows, mid)
    if (staff < 0) return
    let measure = Number(/^m(\d+)$/.exec(sys.querySelector("g.measure")?.getAttribute("data-id") ?? "")?.[1] ?? NaN)
    if (strip) {
      const { timeline, clock } = this.cur!
      const { t, from } = clock()
      measure = timeline.measures[occurrenceAt(timeline, Math.max(t, from))]?.index ?? measure
    }
    if (Number.isFinite(measure)) this.hold = { measure, staff, y: box.scrollTop < 8 ? null : (rows[staff].top + rows[staff].bottom) / 2, strip }
  }

  /** Ноти перемальовано. */
  drawn(): void {
    this.unlight()
    this.geo = null
    this.plan = null
    this.sys = null
    this.letGo()
    this.box = undefined
    const { hold } = this
    this.hold = null
    if (hold) {
      const sys = this.index().systemOf(hold.measure)
      const rows = sys ? staves(sys) : []
      const row = rows[hold.staff] ?? rows[0]
      const box = this.scroller()
      if (row && box && hold.y !== null) this.scroll(box, box.scrollTop + (row.top + row.bottom) / 2 - hold.y, "instant")
      // Риску було видно — хай буде видно весь її рядок.
      if (hold.strip) this.force ??= "seek"
    }
    this.width = this.el.frame.offsetWidth
    this.height = this.el.frame.offsetHeight
    this.still()
    if (this.cur) this.step()
  }

  /**
   * Ширина нот змінилась (сховали колонку, тягнуть край вікна), а перемалюють їх трохи згодом: поки що ті самі рядки лише
   * розтягнулись чи стиснулись. Перед очима — те саме місце: рядок риски, якщо його було видно, інакше середина.
   */
  private rescale(): void {
    const { frame } = this.el
    const was = this.height
    const same = Math.abs(frame.offsetWidth - this.width) < 1
    this.width = frame.offsetWidth
    this.height = frame.offsetHeight
    const box = this.scroller()
    if (same || !was || !box) return
    const top = this.tops.get(box) ?? box.scrollTop
    const view = box.clientHeight
    const pad = frame.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    const row = this.cur && this.plan ? { top: this.plan.top, bottom: this.plan.top + this.plan.height } : null
    const strip = !!row && Math.min(row.bottom + pad, top + view) - Math.max(row.top + pad, top) >= Math.min(row.bottom - row.top, view) / 2
    let at = top + view / 2 - pad
    if (strip) at = Math.max(row.top, Math.min(row.bottom, at))
    if (top >= 8) this.scroll(box, top + at * (this.height / was - 1), "instant")
    if (strip) this.force ??= "seek"
  }

  private clear(): void {
    cancelAnimationFrame(this.raf)
    clearTimeout(this.keepTimer)
    this.stopMotion()
    this.unlight()
    this.el.line.style.opacity = this.el.bar.style.opacity = "0"
    this.el.back.style.display = "none"
    this.plan = null
    this.sys = null
    this.letGo()
  }

  /** Рядків, готових заздалегідь (keepNext), більше не треба. */
  private letGo(): void {
    for (const p of this.kept) p.style.contentVisibility = ""
    this.kept.clear()
  }

  private step = (): void => {
    cancelAnimationFrame(this.raf)
    const cur = this.cur
    if (!cur) return
    const clock = cur.clock()
    // Перші миті після «Грати» чути ще те, що було до місця старту (тишу): риска чекає на ньому.
    const t = Math.max(clock.t, clock.from)
    this.geo ??= new CursorGeometry(this.index(), this.el.frame)
    const at = occurrenceAt(cur.timeline, t + TURN_LEAD * clock.rate)
    if (!this.plan || at < this.plan.first || at > this.plan.last) {
      this.plan = planStrip(this.geo, cur.timeline, at)
      this.stopMotion()
    }
    this.light(cur, t)
    const { line, bar } = this.el
    line.style.opacity = bar.style.opacity = this.plan ? "1" : "0"
    if (this.plan) {
      if (clock.rate && clock.t >= clock.from) this.move(this.plan, clock)
      else this.stand(this.plan, t)
      const { system } = this.plan
      if (system && (system !== this.sys || this.force)) this.arrive(cur, system, t, at)
    }
    this.lastT = t
    if (cur.playing || performance.now() < this.until) this.raf = requestAnimationFrame(this.step)
  }

  // ── Рух ──

  private stopMotion(): void {
    this.anims?.line.cancel()
    this.anims?.bar.cancel()
    this.anims = null
  }

  /** Гра стоїть: риска на своєму місці. */
  private stand(plan: StripPlan, t: number): void {
    this.stopMotion()
    const line = frameAt(plan.line, t)
    const bar = frameAt(plan.bar, t)
    this.size(plan, bar.w)
    this.el.line.style.transform = moved(line, plan, LINE)
    this.el.bar.style.transform = moved(bar, plan, bar.w)
  }

  /** Гра йде: рухає браузер, а ми звіряємо його з годинником гри. */
  private move(plan: StripPlan, { t, from, rate }: PlayClock): void {
    const origin = performance.now() - DISPLAY_MS - (t / rate) * 1000
    let a = this.anims
    // Годинник звуку трохи тремтить (до кількох мілісекунд) — згладжуємо; перемотали чи звук затнувся — ставимо одразу.
    this.origin = !a || a.rate !== rate || Math.abs(origin - this.origin) > 60 ? origin : this.origin + (origin - this.origin) * 0.1
    if (!a || a.rate !== rate) {
      this.stopMotion()
      const bar = frameAt(plan.bar, t)
      this.size(plan, bar.w)
      const end = plan.line[plan.line.length - 1].t
      // Від місця старту, а не від початку такту: перший кадр екрана трохи давніший за цю мить — риска не має ступити назад.
      const start = Math.min(Math.max(plan.line[0].t, from), end)
      const span = Math.max(0.001, end - start)
      const timing = { duration: (span / rate) * 1000, fill: "both" } as const
      const frames = (list: StripFrame[], w: number) =>
        [frameAt(list, start), ...list.filter((f) => f.t > start)].map((f) => ({ offset: Math.max(0, Math.min(1, (f.t - start) / span)), transform: moved(f, plan, w) }))
      a = this.anims = { line: this.el.line.animate(frames(plan.line, LINE), timing), bar: this.el.bar.animate(frames(plan.bar, bar.w), timing), rate, start, origin: NaN }
    }
    if (!(Math.abs(a.origin - this.origin) < 8)) {
      a.origin = this.origin
      a.line.startTime = a.bar.startTime = this.origin + (a.start / rate) * 1000
    }
  }

  /** Розміри, від яких рахують рух: висота рядка нот і ширина такту (далі такт лише розтягується). */
  private size(plan: StripPlan, width: number): void {
    const { line, bar } = this.el
    line.style.height = bar.style.height = `${plan.height}px`
    bar.style.width = `${width}px`
  }

  // ── Ноти, що звучать ──

  private light(cur: PlayCursor, t: number): void {
    const ids = new Set(soundingAt(cur.timeline, t, LINGER).map((e) => e.id))
    for (const [id, els] of this.lit)
      if (!ids.has(id)) {
        for (const el of els) el.classList.remove("nota-play")
        this.lit.delete(id)
      }
    for (const id of ids)
      if (!this.lit.has(id)) {
        const els = this.index().find(id)
        for (const el of els) el.classList.add("nota-play")
        this.lit.set(id, els)
      }
  }

  private unlight(): void {
    for (const els of this.lit.values()) for (const el of els) el.classList.remove("nota-play")
    this.lit.clear()
  }

  // ── Стеження ──

  /** Риска стала на рядок нот (новий чи той самий — на вимогу). */
  private arrive(cur: PlayCursor, sys: Element, t: number, occurrence: number): void {
    const idx = this.index().systems.indexOf(sys)
    const left = this.sys
    if (!this.follow && left && left !== sys && (t < this.lastT - 0.3 || idx < this.sysAt || this.seen(left) || this.seen(sys))) this.follow = true
    if (this.force || (this.follow && cur.playing)) this.bring(sys, this.index().systems[idx + 1] ?? null, this.force === "play")
    this.sys = sys
    this.sysAt = idx
    this.force = null
    this.offerBack()
    clearTimeout(this.keepTimer)
    this.keepTimer = setTimeout(() => this.keepNext(cur, sys, occurrence), 250)
  }

  /** Рядок нот — перед очі; page — можна зсунути й саму сторінку, якщо нот на екрані нема. */
  private bring(sys: Element, next: Element | null, page: boolean): void {
    const box = this.scroller()
    const r = sys.getBoundingClientRect()
    const area = box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
    let band = this.visibleBand()
    const whole = band.bottom - band.top >= Math.max(48, Math.min(r.height, area.bottom - area.top) * 0.5)
    if (!whole) {
      // Нот майже не видно: сторінку відгорнуто до мікшера чи властивостей. Її саму не чіпаємо (крім «Грати»), а у
      // своїй області ноти їдуть за грою — повернуться до них, і риска буде перед очима.
      if (page && box) box.scrollIntoView({ block: "center", behavior: "smooth" })
      else if (page) this.scroll(null, window.scrollY + r.top - Math.max(8, (window.innerHeight - r.height) / 2), "smooth")
      if (!box) return
      band = area
    }
    const top = box ? box.scrollTop : window.scrollY
    if (r.height > (band.bottom - band.top) * 0.95) {
      const by = this.turnBy(sys, r, band)
      if (by) this.scroll(box, top + by, "instant")
      return
    }
    const last = next?.getBoundingClientRect() ?? r
    if (r.top >= band.top + 2 && last.bottom <= band.bottom - 2) return
    const by = this.scroll(box, top + r.top - (band.top + 8), "smooth")
    if (!box || !whole) return
    // Область нот уже вгорі (внизу), а рядок чи наступний за ним усе одно закриті — решту зсуває сторінка (не далі,
    // ніж до верху видимої смуги для поточного рядка).
    const a = r.top - by
    const b = last.bottom - by
    const rest = a < band.top + 4 ? a - (band.top + 8) : b > band.bottom - 4 ? Math.min(b - (band.bottom - 8), a - (band.top + 8)) : 0
    if (Math.abs(rest) >= 4) this.scroll(null, window.scrollY + rest, "smooth")
  }

  /**
   * Рядок вищий за видиму частину: на скільки перегорнути, щоб у ньому було видно ті самі партії, на які людина дивиться
   * зараз. 0 — цей рядок і так перед очима.
   */
  private turnBy(sys: Element, r: DOMRect, band: { top: number; bottom: number }): number {
    const mid = (band.top + band.bottom) / 2
    if (r.top < mid && r.bottom > mid) return 0
    const from = this.systemAt(mid)
    const seen = from ? staves(from) : []
    const here = staves(sys)
    if (!seen.length || seen.length !== here.length) return r.top - (band.top + 8)
    const i = nearest(seen, mid)
    return here[i].top - seen[i].top
  }

  /** Рядок нот на висоті y вікна: спершу сторінка рисунка (її розмір відомий і без розкладання), тоді рядок у ній. */
  private systemAt(y: number): Element | undefined {
    const pages = this.index().elements
    const page = pages[nearest(pages.map((p) => p.getBoundingClientRect()), y)]
    const systems = [...(page?.querySelectorAll("g.system") ?? [])]
    return systems[nearest(systems.map((s) => s.getBoundingClientRect()), y)]
  }

  /** Рядок видно: хоч половину його — чи пів видимої частини нот, якщо рядок вищий за неї. */
  private seen(sys: Element): boolean {
    const r = sys.getBoundingClientRect()
    const band = this.visibleBand()
    const h = band.bottom - band.top
    return h > 0 && r.height > 0 && Math.min(r.bottom, band.bottom) - Math.max(r.top, band.top) >= Math.min(r.height, h) / 2
  }

  /** Людина прогорнула ноти, гра йде далі, а риски не видно — кнопка «До місця гри» внизу видимої частини нот. */
  private offerBack(): void {
    const { back } = this.el
    let place: { x: number; y: number } | null = null
    if (this.cur?.playing && !this.follow && this.sys) {
      const r = this.sys.getBoundingClientRect()
      const band = this.visibleBand()
      const f = this.el.frame.getBoundingClientRect()
      if (band.bottom - band.top > 80 && Math.min(r.bottom, band.bottom) - Math.max(r.top, band.top) < 24) place = { x: f.left + f.width / 2, y: band.bottom - 16 }
    }
    back.style.display = place ? "" : "none"
    if (place) back.style.transform = `translate(${place.x}px, ${place.y}px) translate(-50%, -100%)`
  }

  /**
   * Наступний рядок нот — готовим заздалегідь: те, що за екраном, браузер не розкладає й не малює (nota.css .nota-page),
   * і перегортання чекало б на нього.
   */
  private keepNext(cur: PlayCursor, sys: Element, occurrence: number): void {
    const { measures } = cur.timeline
    const index = this.index()
    let k = occurrence
    while (k < measures.length && index.systemOf(measures[k].index) === sys) k++
    const next = k < measures.length ? index.systemOf(measures[k].index) : null
    const page = (s: Element | null) => this.index().elements.find((p) => s && p.contains(s))
    const now = page(sys)
    const then = page(next)
    if (then) {
      then.style.contentVisibility = "visible"
      this.kept.add(then)
    }
    for (const p of this.kept) {
      const b = p.getBoundingClientRect()
      if (p === now || p === then || (b.bottom > -window.innerHeight && b.top < window.innerHeight * 2)) continue
      p.style.contentVisibility = ""
      this.kept.delete(p)
    }
  }

  // ── Прокрутка ──

  /** Область прокрутки нот (null — ноти гортаються разом зі сторінкою). */
  private scroller(): HTMLElement | null {
    return (this.box ??= scrollBoxOf(this.el.frame))
  }

  /** Прокрутити до top; повертає, на скільки зсунеться. Куди їде — пам'ятаємо: ці події прокрутки — не людина. */
  private scroll(box: HTMLElement | null, top: number, behavior: ScrollBehavior): number {
    const el = box ?? document.documentElement
    const from = box ? box.scrollTop : window.scrollY
    const to = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, top))
    if (Math.abs(to - from) < 1) return 0
    this.goals.set(box ?? document, to)
    this.tops.set(box ?? document, from)
    ;(box ?? window).scrollTo({ top: to, behavior })
    return to - from
  }

  /** Де ноти стоять зараз: що змінилося само (перемалювали, інший масштаб), — не прокрутка людини. */
  private still(): void {
    const box = this.scroller()
    this.tops.set(box ?? document, box ? box.scrollTop : window.scrollY)
  }

  /** Ноти прогорнули не ми (коліщатко, палець, смуга прокрутки, клавіші) — людина дивиться деінде. */
  private onScroll = (e: Event): void => {
    const el = e.target as Document | Element
    if (el !== (this.scroller() ?? document)) {
      // Гортали сторінку, а не ноти: кнопка лишається на видимій частині нот.
      if (this.cur && el === document) this.offerBack()
      return
    }
    const top = el === document ? window.scrollY : (el as Element).scrollTop
    const was = this.tops.get(el) ?? top
    this.tops.set(el, top)
    if (!this.cur) return
    const goal = this.goals.get(el)
    if (Math.abs(was - top) < 1 || (goal !== undefined && Math.abs(top - goal) <= Math.abs(was - goal))) return
    this.follow = false
    this.offerBack()
  }

  /**
   * Яка смуга нот справді видна людині: перетин області нот (чи вікна) з екраном мінус те, що лежить поверх — прилипла
   * панель редактора, шапка сайту, палітра внизу на телефоні. Міряємо точками по висоті: чи зверху в них лежать самі
   * ноти. Найдовша така смуга — видна частина. Міряємо біля обох країв: колонка з інструментами, відкрита поверх нот,
   * закриває лише ліву частину рядків — вони й далі перед очима, і ні ноти, ні сторінка не мають від неї від'їжджати
   * (знайдено 27.12 на планшеті: сторінка стрибала вгору). На час виміру над нотами — прозоре «скло»: інакше браузер у
   * кожній точці перебирав би весь рисунок (на 34 партіях — по 5 мс на точку).
   */
  private visibleBand(): { top: number; bottom: number } {
    const { frame, glass } = this.el
    const box = this.scroller()
    const area = box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
    const top = Math.max(area.top, 0)
    const bottom = Math.min(area.bottom, window.innerHeight)
    const f = frame.getBoundingClientRect()
    const inset = Math.min(60, f.width / 2)
    let best = { top, bottom: top }
    glass.style.pointerEvents = "auto"
    for (const x of [f.left + inset, f.right - inset]) {
      let from: number | null = null
      for (let y = top + 2; y < bottom; y += 14) {
        const hit = document.elementFromPoint(x, y)
        // Поля області нот навколо самих нот — теж видно.
        const ours = !!hit && (hit === glass || hit === box || frame.contains(hit))
        from = ours ? (from ?? y) : null
        if (from !== null && y - from > best.bottom - best.top) best = { top: from, bottom: y }
      }
    }
    glass.style.pointerEvents = ""
    return best
  }
}

const PASSIVE = { passive: true, capture: true } as const

/** Місце кадру руху: риска — серединою на x, такт — від x, розтягнутий до своєї ширини від ширини w. */
function moved(f: StripFrame, plan: StripPlan, w: number): string {
  return f.w ? `translate(${f.x}px, ${plan.top}px) scaleX(${f.w / w})` : `translate(${f.x - w / 2}px, ${plan.top}px) scaleX(1)`
}

/** Нотоносці першого такту рядка — згори донизу. */
function staves(sys: Element): DOMRect[] {
  return [...(sys.querySelector("g.measure")?.querySelectorAll(":scope > g.staff") ?? [])].map((s) => s.getBoundingClientRect())
}

/** Котрий із прямокутників на висоті y чи найближчий до неї (за серединою, якщо таких кілька); −1 — жодного. */
function nearest(list: DOMRect[], y: number): number {
  let best = -1
  let least: [number, number] = [Infinity, Infinity]
  list.forEach((r, i) => {
    const far: [number, number] = [Math.max(r.top - y, y - r.bottom, 0), Math.abs((r.top + r.bottom) / 2 - y)]
    if (far[0] < least[0] || (far[0] === least[0] && far[1] < least[1])) [best, least] = [i, far]
  })
  return best
}

/** Найближча область прокрутки над нотами (якщо ноти в своєму вікні). */
function scrollBoxOf(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 4) return p
  }
  return null
}
