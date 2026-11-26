/** Значок тривалості (нота з головкою, штилем і прапорцями) — шрифтові 𝅝 𝅗𝅥 у багатьох системах майже не видно. */
export function NoteIcon({ base, className = "h-6 w-5" }: { base: number; className?: string }) {
  const hollow = base <= 2
  const flags = base >= 8 ? Math.log2(base) - 2 : 0
  return (
    <svg viewBox="0 0 20 28" className={className} aria-hidden="true">
      <ellipse cx="7" cy="22" rx="5.2" ry="3.6" transform="rotate(-20 7 22)" fill={hollow ? "none" : "currentColor"} stroke="currentColor" strokeWidth={hollow ? 1.8 : 0} />
      {base >= 2 && <line x1="11.6" y1="21" x2="11.6" y2="3" stroke="currentColor" strokeWidth="1.6" />}
      {Array.from({ length: flags }, (_, k) => (
        <path key={k} d={`M11.6 ${3 + k * 5} q6 3 5 10`} fill="none" stroke="currentColor" strokeWidth="1.8" />
      ))}
    </svg>
  )
}
