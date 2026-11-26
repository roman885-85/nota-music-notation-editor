/**
 * Маленький розбирач XML для MusicXML і MEI — однаково працює в браузері й
 * на сервері (у Node немає DOMParser, а тягти заради цього бібліотеку не
 * варто). Розуміє елементи, атрибути, текст, CDATA, коментарі, <!DOCTYPE>
 * і <?xml ?>, сутності (&amp; &#x41; …). Простори імен не розрізняє —
 * префікс лишається частиною імені.
 */

export type XmlNode = {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  /** Текст усередині (разом, без дочірніх елементів). */
  text: string
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

function decode(s: string): string {
  if (s.indexOf("&") < 0) return s
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, ent: string) => {
    if (ent[0] === "#") {
      const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[ent] ?? whole
  })
}

export function parseXml(src: string): XmlNode {
  const root: XmlNode = { name: "#document", attrs: {}, children: [], text: "" }
  const stack: XmlNode[] = [root]
  let i = 0
  const len = src.length
  while (i < len) {
    const lt = src.indexOf("<", i)
    if (lt < 0) {
      stack[stack.length - 1].text += decode(src.slice(i))
      break
    }
    if (lt > i) stack[stack.length - 1].text += decode(src.slice(i, lt))
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4)
      i = end < 0 ? len : end + 3
      continue
    }
    if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9)
      stack[stack.length - 1].text += src.slice(lt + 9, end < 0 ? len : end)
      i = end < 0 ? len : end + 3
      continue
    }
    if (src[lt + 1] === "?" || src[lt + 1] === "!") {
      // <?xml … ?>, <!DOCTYPE …> (у DOCTYPE можуть бути [ … ] — пропускаємо з ними)
      let depth = 0
      let j = lt + 2
      for (; j < len; j++) {
        const ch = src[j]
        if (ch === "[") depth++
        else if (ch === "]") depth--
        else if (ch === ">" && depth <= 0) break
      }
      i = j + 1
      continue
    }
    if (src[lt + 1] === "/") {
      const end = src.indexOf(">", lt)
      const name = src.slice(lt + 2, end).trim()
      // закриваємо до елемента з цим ім'ям (терпимо до зайвих закриттів)
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k
          break
        }
      }
      i = end + 1
      continue
    }
    // відкривальний тег
    let j = lt + 1
    while (j < len && !/[\s/>]/.test(src[j])) j++
    const node: XmlNode = { name: src.slice(lt + 1, j), attrs: {}, children: [], text: "" }
    // атрибути
    for (;;) {
      while (j < len && /\s/.test(src[j])) j++
      if (src[j] === ">" || src[j] === "/" || j >= len) break
      let k = j
      while (k < len && !/[\s=/>]/.test(src[k])) k++
      const attr = src.slice(j, k)
      while (k < len && /\s/.test(src[k])) k++
      if (src[k] === "=") {
        k++
        while (k < len && /\s/.test(src[k])) k++
        const q = src[k]
        if (q === '"' || q === "'") {
          const end = src.indexOf(q, k + 1)
          node.attrs[attr] = decode(src.slice(k + 1, end))
          j = end + 1
        } else {
          let e = k
          while (e < len && !/[\s>]/.test(src[e])) e++
          node.attrs[attr] = decode(src.slice(k, e))
          j = e
        }
      } else {
        node.attrs[attr] = ""
        j = k
      }
    }
    const selfClosing = src[j] === "/"
    const close = src.indexOf(">", j)
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
    i = close < 0 ? len : close + 1
  }
  return root
}

/** Перший дочірній елемент з іменем. */
export function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((c) => c.name === name)
}

export function children(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((c) => c.name === name) : []
}

/** Текст дочірнього елемента (обрізаний) або "". */
export function childText(node: XmlNode | undefined, name: string): string {
  return child(node, name)?.text.trim() ?? ""
}

/** Пошук у глибину — перший елемент з іменем. */
export function find(node: XmlNode, name: string): XmlNode | undefined {
  for (const c of node.children) {
    if (c.name === name) return c
    const deep = find(c, name)
    if (deep) return deep
  }
  return undefined
}

export function findAll(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const c of node.children) {
    if (c.name === name) out.push(c)
    findAll(c, name, out)
  }
  return out
}

/** Екранування для запису XML. */
export function esc(s: string | number): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}
