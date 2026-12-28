/** Файли, які завантажує розпізнавання (перелік із розмірами й сумами — ../files.json), і літери моделі тексту. */
import files from "../files.json"
import chars from "./text-chars.json"

/** Назви OpenCV.js і теки pdf.js — з їхніми версіями; вписує ../build.mjs. */
declare const OPENCV: string
declare const PDFJS: string

export const FILES = files
export const CHARS: readonly string[] = chars
export const opencvFile = () => OPENCV
export const pdfjsFolder = () => `${PDFJS}/`
