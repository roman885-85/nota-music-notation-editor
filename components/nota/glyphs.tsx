/**
 * Нотні знаки для кнопок — малюнками, а не символами шрифту: ♭ і ♮ є не в
 * кожному шрифті, і на різних комп'ютерах виходили то тонкими, то крихітними.
 */

const base = "inline-block shrink-0"

export function SharpIcon({ className = "h-5 w-3" }: { className?: string }) {
  return (
    <svg viewBox="0 0 12 20" className={`${base} ${className}`} aria-hidden="true">
      <path d="M4.2 1.5v17M7.8 1v17" stroke="currentColor" strokeWidth="1.3" fill="none" />
      <path d="M1.5 7.6 10.5 5v2.4L1.5 10zM1.5 13.6 10.5 11v2.4L1.5 16z" fill="currentColor" />
    </svg>
  )
}

export function FlatIcon({ className = "h-5 w-3" }: { className?: string }) {
  return (
    <svg viewBox="0 0 12 20" className={`${base} ${className}`} aria-hidden="true">
      <path d="M3.2 1v17.5" stroke="currentColor" strokeWidth="1.4" fill="none" />
      <path d="M3.2 18.3c3.6-2 6.6-4 6.6-6.9 0-2.6-3-3.1-6.6-.4" stroke="currentColor" strokeWidth="1.9" fill="none" strokeLinejoin="round" />
    </svg>
  )
}

export function NaturalIcon({ className = "h-5 w-3" }: { className?: string }) {
  return (
    <svg viewBox="0 0 12 20" className={`${base} ${className}`} aria-hidden="true">
      <path d="M3.5 1v14.5M8.5 4.5V19" stroke="currentColor" strokeWidth="1.3" fill="none" />
      <path d="M3.5 7.6 8.5 6v2.4L3.5 10zM3.5 13.1 8.5 11.5v2.4l-5 1.6z" fill="currentColor" />
    </svg>
  )
}

export function RestIcon({ className = "h-5 w-3" }: { className?: string }) {
  return (
    <svg viewBox="0 0 12 24" className={`${base} ${className}`} aria-hidden="true">
      <path d="M4 2 L9 8 Q6 10 7 13 L10 17 Q6 15 5 18 Q4 20 6 22 Q2 20 3 17 Q4 14 7 15 L3 10 Q6 8 4 2 Z" fill="currentColor" />
    </svg>
  )
}
