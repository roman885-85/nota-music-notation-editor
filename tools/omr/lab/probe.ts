/** Відповіді моделей на пробну картинку, пораховані процесором → src/probe.json:  node lab/run.mjs probe.ts */
import { readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { createSession, setOrt } from "../homr-web/homr/onnx.ts"
import { tileReader } from "../homr-web/homr/segmentation/inferenceSegnet.ts"
import { Encoder } from "../homr-web/homr/transformer/encoderInference.ts"
import { transform } from "../homr-web/homr/transformer/staff2score.ts"
import { FILES } from "../src/files.ts"
import { answers, apart } from "../src/probe.ts"

process.env.ORT_TELEMETRY_DISABLED = "1"
declare const LAB: string
setOrt(createRequire(join(LAB, "x.js"))("onnxruntime-node"))
const model = (f: { name: string }) => createSession(new Uint8Array(gunzipSync(readFileSync(join(LAB, "../../../public/omr", f.name)))), ["cpu"])
const encoder = new Encoder(await model(FILES.encoder))
const got = await answers({ tile: tileReader(await model(FILES.segmentation)), encode: (image) => encoder.generate(transform(image), [1, 1, image.height, image.width]) })
const was = apart(got)
writeFileSync(join(LAB, "../src/probe.json"), `${JSON.stringify(got)}\n`)
console.log(`класів: ${new Set(got.classes).size}, чисел: ${got.values.length}; від записаного раніше різниться на ${(100 * was.classes).toFixed(1)} % і ${(100 * was.values).toFixed(1)} %`)
