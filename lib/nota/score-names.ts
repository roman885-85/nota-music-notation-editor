/**
 * Назви інструментів ліворуч від нотоносців — так, як їх друкують у партитурах різних країн. Розпізнавання часто
 * помиляється в них на літеру («Flanti.», «Corno imglese», «Violonello»), і тоді партія не впізнається: грає голосом і
 * не в тому строї. Окремо від решти, бо потрібні й читачеві нот (tools/omr), який іде в браузер.
 */

const NAMES = [
  // італійською
  "flauto flauti piccolo piccoli ottavino oboi corno corni inglese clarinetto clarinetti basso bassi piccola fagotto fagotti contrafagotto",
  "tromba trombe cornetta cornetti trombone tromboni tenore tenori timpani triangolo tamburino tamburo piatti cassa campanelli campane",
  "arpa arpe violino violini viola viole violoncello violoncelli contrabasso contrabassi soprano soprani contralto contralti canto coro organo",
  "pianoforte celesta silofono",
  // англійською
  "flute flutes oboes english horns clarinet clarinets bassoon bassoons contrabassoon trumpet trumpets trombones cornet cornets saxophone",
  "saxophones percussion cymbals triangle tambourine glockenspiel xylophone vibraphone marimba chimes harp violin violins violas cello cellos",
  "double basses contrabass guitar electric acoustic piano organ drums celeste harpsichord accordion mandolin banjo choir chorus voice voices",
  "tenor baritone",
  // німецькою
  "flöte flöten oboen englischhorn klarinette klarinetten bassklarinette fagott fagotte kontrafagott hörner trompete trompeten posaune posaunen",
  "pauken becken triangel harfe violine violinen bratsche bratschen violoncelle kontrabass kontrabaß kontrabässe klavier orgel",
  // французькою
  "flûte flûtes hautbois clarinette clarinettes basson bassons trompette trompettes timbales cymbales harpe violon violons violoncelles",
  "contrebasse contrebasses",
  // українською й російською
  "флейта флейти флейты гобой гобої гобои англійський английский ріжок рожок кларнет кларнети кларнеты фагот фаготи фаготы контрафагот",
  "валторна валторни валторны труба труби трубы тромбон тромбони тромбоны литаври литавры ударні ударные арфа скрипка скрипки альти альты",
  "віолончель віолончелі виолончель виолончели контрабас контрабаси контрабасы сопрано тенор баритон",
].flatMap((line) => line.split(" "))
const KNOWN = new Set(NAMES)

/** Відстань Левенштейна: скільки літер треба замінити, додати чи прибрати. */
export function letterDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]
}

/** Назва з виправленими словами: «Clarimetto basso im B.» → «Clarinetto basso in B.»; незнайомих слів не чіпає. */
export function fixScoreName(name: string): string {
  return name
    // «im B.», «m F.» — це «in» перед строєм.
    .replace(/(?<!\p{L})(?:[ilI1][mn]|m)(?=\s+(?:[A-H]|Es|As|B[b♭])(?!\p{L}))/gu, "in")
    .replace(/\p{L}[\p{L}10]{4,}/gu, (word) => {
      const low = word.toLowerCase().replace(/1/g, "l").replace(/0/g, "o")
      let to = low
      if (!KNOWN.has(low)) {
        let least = low.length < 7 ? 2 : 3
        for (const one of NAMES) {
          if (one.length < 5 || Math.abs(one.length - low.length) >= least) continue
          const d = letterDistance(low, one)
          // Однаково близькі — та, що такої самої довжини: літеру частіше плутають, ніж гублять.
          if (d < least || (d === least && to.length !== low.length && one.length === low.length)) [least, to] = [d, one]
        }
      }
      if (to === word.toLowerCase()) return word
      if (word === word.toUpperCase()) return to.toUpperCase()
      return /^\p{Lu}/u.test(word) ? to[0].toUpperCase() + to.slice(1) : to
    })
}
