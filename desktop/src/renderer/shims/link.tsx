/**
 * Заміна components/i18n/link для програми: посилання на сторінки сайту
 * відкриваються в браузері (програма не переходить зі свого вікна).
 */

import type { AnchorHTMLAttributes } from "react"
import { useLocalePath } from "./lang-provider"

const SITE = "https://baptist.com.ua"

export default function Link({ href, prefetch: _prefetch, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean }) {
  const to = useLocalePath()
  const url = href.startsWith("/") ? `${SITE}${to(href)}` : href
  return <a href={url} target="_blank" rel="noreferrer" {...rest} />
}
