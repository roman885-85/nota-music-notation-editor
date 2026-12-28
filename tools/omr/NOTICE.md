# Music recognition of the Nota editor (nota-omr)

Reads printed sheet music — notes and the words under them — into MusicXML, on the device of the person who opens the
file. Source code: https://github.com/roman885-85/nota-music-notation-editor, folder `tools/omr`.

Uses homr (https://github.com/liebharc/homr), licensed under AGPL-3.0.

| Part | Authors | Licence |
| --- | --- | --- |
| `worker.js` and its chunks: homr, its TypeScript port homr-web (commit 81e5d14) and the changes of the Nota editor (December 2026, listed in `README.md` of that folder) | Christian Liebhardt and the homr contributors, https://github.com/liebharc/homr; Claudia Matosa, https://github.com/claudiamatosa/homr-web; the Nota editor | AGPL-3.0 with the homr app permission — `LICENSE`, `LICENSE_EXCEPTION.md` |
| Models `segmentation`, `encoder`, `decoder`, `staff-relations`, `staff-pieces`, `numbers` | homr model weights by the homr contributors, https://github.com/liebharc/homr. Changed by the Nota editor: stored as 8-bit integers with scales; the decoder runs its whole loop inside the model | CC BY-SA 4.0 — `LICENSE_WEIGHTS.md` |
| Model `text-eslav`: eslav_PP-OCRv5_rec_mobile | PaddlePaddle Authors, https://github.com/PaddlePaddle/PaddleOCR. Changed by the Nota editor: stored as 8-bit integers with scales | Apache-2.0 |
| `ort-….wasm`, ONNX Runtime Web | Microsoft Corporation, https://github.com/microsoft/onnxruntime | MIT |
| `opencv-….js`, OpenCV.js | OpenCV team, https://opencv.org; build by TechStark, https://github.com/TechStark/opencv-js | Apache-2.0 |
| `pdfjs-…/` and PDF.js in the chunks | Mozilla and contributors, https://github.com/mozilla/pdf.js; licences of its fonts, decoders and colour profiles are inside the folder | Apache-2.0 |
| UTIF.js in the chunks | Photopea, https://github.com/photopea/UTIF.js | MIT |
