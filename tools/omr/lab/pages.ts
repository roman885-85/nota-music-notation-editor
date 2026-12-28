/**
 * Сторінки PNG → MusicXML тим самим кодом, що в браузері, але в Node (для замірів точності на сотнях сторінок):
 *   node lab/run.mjs pages.ts <тека виходу> [--threads 2] [--geo] [--pieces 1] <сторінка.png>…
 * Моделі — з public/omr. --geo — записати й геометрію сторінки (нотоносці, прочитані знаки).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { basename, join } from "node:path"
import { gunzipSync } from "node:zlib"
import { loadCv, setCvLoader } from "../homr-web/homr/cv.ts"
import { bgr } from "../homr-web/homr/image.ts"
import { NumberReader } from "../homr-web/homr/numberRecognition.ts"
import { createSession, setOrt } from "../homr-web/homr/onnx.ts"
import { tileReader } from "../homr-web/homr/segmentation/inferenceSegnet.ts"
import { StaffRelationModel } from "../homr-web/homr/staffRelations.ts"
import { Staff2Score } from "../homr-web/homr/transformer/staff2score.ts"
import { serialize } from "../homr-web/homr/xml.ts"
import { CHARS, FILES } from "../src/files.ts"
import { readPage } from "../src/page.ts"

process.env.ORT_TELEMETRY_DISABLED = "1"
declare const LAB: string
const require = createRequire(join(LAB, "x.js"))
const args = process.argv.slice(2)
const t = args.indexOf("--threads")
const threads = t < 0 ? 2 : Number(args.splice(t, 2)[1])
const n = args.indexOf("--pieces")
const pieces = n < 0 ? undefined : Number(args.splice(n, 2)[1])
const g = args.indexOf("--geo")
if (g >= 0) args.splice(g, 1)
const [out, ...files] = args
mkdirSync(out, { recursive: true })
setCvLoader(() => new Promise((done) => require("@techstark/opencv-js").then((cv: never) => done({ cv }))))
const ort = require("onnxruntime-node")
const create = ort.InferenceSession.create.bind(ort.InferenceSession)
ort.InferenceSession.create = (b: Uint8Array, o: object) => create(b, { ...o, intraOpNumThreads: threads, interOpNumThreads: 1 })
setOrt(ort)
const { createCanvas, loadImage } = require("@napi-rs/canvas")
await loadCv()
const model = (f: { name: string }) => createSession(new Uint8Array(gunzipSync(readFileSync(join(LAB, "../../../public/omr", f.name)))), ["cpu"])
const text = await model(FILES.text)
const reader = new Staff2Score(await model(FILES.encoder), await model(FILES.decoder))
const models = {
  tile: tileReader(await model(FILES.segmentation)),
  staff: (image: Parameters<typeof reader.predict>[0]) => reader.predict(image),
  staffRelations: new StaffRelationModel(await model(FILES.staffRelations)),
  staffPieces: new StaffRelationModel(await model(FILES.staffPieces)),
  numbers: new NumberReader(await model(FILES.numbers)),
  text: async (line: Float32Array, width: number) => {
    const data = new Float32Array(3 * line.length)
    for (let c = 0; c < 3; c++) for (let i = 0; i < line.length; i++) data[c * line.length + i] = line[i] * 2 - 1
    const o = (await text.run({ x: { data, dims: [1, 3, 48, width], type: "float32" } }))[text.outputNames[0]]
    return { data: o.data as Float32Array, steps: o.dims[1], classes: o.dims[2] }
  },
  chars: CHARS,
  pieces,
}
for (const file of files) {
  const name = basename(file).replace(/\.[^.]+$/, "")
  if (existsSync(join(out, `${name}.musicxml`))) continue
  try {
    const img = await loadImage(readFileSync(file))
    const c = createCanvas(img.width, img.height)
    const x = c.getContext("2d")
    x.fillStyle = "white"
    x.fillRect(0, 0, img.width, img.height)
    x.drawImage(img, 0, 0)
    const page = await readPage(bgr(x.getImageData(0, 0, img.width, img.height)), models)
    page.xml.forEach((xml, k) => writeFileSync(join(out, `${name}${k ? `.${k + 1}` : ""}.musicxml`), serialize(xml, { declaration: true })))
    if (g >= 0)
      writeFileSync(
        join(out, `${name}.json`),
        JSON.stringify({ ...page, xml: undefined, staffs: page.staffs.map((s) => ({ ...s, symbols: s.symbols.map((e) => [e.rhythm, e.pitch, e.lift, e.articulation, e.slur, e.position, ...(e.imageCoordinates ?? [])]) })) }),
      )
    console.log(`${name}: нотоносців ${page.staffs.length}; ${Object.entries(page.seconds).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ")}`)
  } catch (error) {
    console.log(`${name}: ✗ ${(error as Error).message}`)
    writeFileSync(join(out, `${name}.fail`), String((error as Error).stack))
  }
}
