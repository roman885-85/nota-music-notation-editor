// Виконується першим у web-worker.ts: pdf.worker.mjs сам стає «робітником» pdf.js, коли бачить, що він у Web Worker
// (без window, з onmessage), і забирає собі повідомлення. Тут він потрібен як звичайна бібліотека в тому ж потоці
// (globalThis.pdfjsWorker) — тож на час його завантаження window «є»; web-worker.ts прибирає його одразу після.
(globalThis as { window?: unknown }).window ??= globalThis
export {}
