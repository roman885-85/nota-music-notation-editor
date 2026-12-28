/** Повідомлення між воркером розпізнавання і його помічниками (зі сторінкою — ../../../lib/nota/omr-protocol.ts). */
export type { OmrAnswer as Answer, OmrAsk as Ask, OmrErrorKind, OmrResult } from "../../../lib/nota/omr-protocol.ts"

export type ReadingModel = "segmentation" | "encoder" | "decoder"
export type PlainImage = { width: number; height: number; channels: 1 | 3; data: Uint8Array }

/** Помічникові: спершу моделі, далі — по одному завданню. */
export type HelperTask =
  /** Плитка сторінки → клас кожної точки. */
  | { type: "tile"; gray: Uint8Array }
  /** Картинка нотоносця → прочитані знаки. */
  | { type: "staff"; image: PlainImage }
  /** Те саме, коли першу половину вже порахувала відеокарта. */
  | { type: "context"; data: Float32Array; dims: number[] }
export type HelperAsk = { type: "helper"; runtime: ArrayBuffer; models: Partial<Record<ReadingModel, ArrayBuffer>> } | HelperTask
export type HelperAnswer = { type: "value"; value?: unknown } | { type: "failed"; message: string }
