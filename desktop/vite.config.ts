import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { fileURLToPath } from "node:url"

/**
 * Сторінка вікна програми. Код редактора береться з сайту (components/nota,
 * lib/nota — «@/…» веде в корінь репозиторію), а мова й посилання — власні
 * (src/renderer/shims): без Next.js.
 */
const here = fileURLToPath(new URL(".", import.meta.url))
const repo = fileURLToPath(new URL("..", import.meta.url))

export default defineConfig({
  root: here,
  base: "/",
  publicDir: ".assets",
  plugins: [react(), tailwindcss()],
  // Свій набір (Tailwind — плагіном вище): інакше Vite підхопив би postcss.config.mjs сайту.
  css: { postcss: { plugins: [] } },
  resolve: {
    alias: [
      { find: "@/components/i18n/lang-provider", replacement: `${here}src/renderer/shims/lang-provider.tsx` },
      { find: "@/components/i18n/link", replacement: `${here}src/renderer/shims/link.tsx` },
      { find: /^@\//, replacement: repo },
      // Кодувальник MP3 імпортується зі спільного коду (lib/nota/audio-export.ts),
      // а бібліотеки для нього шукаються поруч із тим файлом — у node_modules
      // кореня. На складанні GitHub ставляться лише залежності програми, тож
      // показуємо дорогу до своєї копії явно.
      { find: "@breezystack/lamejs", replacement: `${here}node_modules/@breezystack/lamejs` },
    ],
    // Код сайту лежить поза desktop/ — його бібліотеки беремо звідси, одну копію.
    dedupe: ["react", "react-dom", "lucide-react", "spessasynth_lib", "spessasynth_core", "tailwind-merge", "clsx", "@moonwave99/fretboard.js", "svguitar", "@tombatossals/chords-db", "@coderline/alphatab", "opus-decoder", "@wasm-audio-decoders/common"],
  },
  build: {
    outDir: "dist/renderer",
    emptyOutDir: true,
    target: "chrome138",
    chunkSizeWarningLimit: 4000,
    reportCompressedSize: false,
  },
  // Потоки-робітники живих нот (lib/nota/live/worker.ts) — модулями, як і сторінка.
  worker: { format: "es" },
  server: { fs: { allow: [repo] } },
})
