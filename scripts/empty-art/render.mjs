/*
 * Draws every scene of drawings.js and saves it as components/empty-art/<name>.webp.
 * Needs Google Chrome: the pencil grain is an SVG filter, pre-drawn here so that
 * every browser shows the same picture and none has to compute it.
 *
 *   node scripts/empty-art/render.mjs
 *
 * CHROME_PATH names another Chromium.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"

const WIDTH = 200
const HEIGHT = 136
const SCALE = 3
const COLUMNS = 6

const here = fileURLToPath(new URL(".", import.meta.url))
const out = join(here, "../../components/empty-art")
const chrome = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

const source = readFileSync(join(here, "drawings.js"), "utf8")
const names = [...source.matchAll(/^ {4}(\w+): \{ c:/gm)].map(([, name]) => name)
const rows = Math.ceil(names.length / COLUMNS)

const dir = mkdtempSync(join(tmpdir(), "empty-art-"))
try {
  const page = join(dir, "page.html")
  const sheet = join(dir, "sheet.png")
  writeFileSync(
    page,
    `<!doctype html><meta charset="utf-8"><style>body{margin:0;width:${COLUMNS * WIDTH}px;display:flex;flex-wrap:wrap}main{display:contents}main svg{width:${WIDTH}px;height:${HEIGHT}px;display:block}</style>
<div id="filters"></div><main></main><script>${source}
document.getElementById("filters").innerHTML = EmptyArt.FILTERS
document.querySelector("main").innerHTML = ${JSON.stringify(names)}.map(EmptyArt.draw).join("")</script>`,
  )
  execFileSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--default-background-color=00000000",
      `--force-device-scale-factor=${SCALE}`,
      `--window-size=${COLUMNS * WIDTH},${rows * HEIGHT}`,
      "--virtual-time-budget=4000",
      `--user-data-dir=${join(dir, "profile")}`,
      `--screenshot=${sheet}`,
      `file://${page}`,
    ],
    { stdio: "ignore", timeout: 60_000 },
  )
  mkdirSync(out, { recursive: true })
  await Promise.all(
    names.map((name, i) =>
      sharp(sheet)
        .extract({
          left: (i % COLUMNS) * WIDTH * SCALE,
          top: Math.floor(i / COLUMNS) * HEIGHT * SCALE,
          width: WIDTH * SCALE,
          height: HEIGHT * SCALE,
        })
        .webp({ quality: 82, alphaQuality: 90, effort: 6 })
        .toFile(join(out, `${name}.webp`)),
    ),
  )
  console.log(`${names.length} drawings saved`)
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
