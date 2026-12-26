// Draws the still pictures of the Suika project from assets/suika/fruit.svg, with a box from one of the bot's games
// (tools/suika-box.json: kind, x, y, radius and angle of every fruit):
//   assets/suika/ladder.svg, ladder-phone.svg   the fruit in order of size, in one row and in two
//   assets/suika/box.svg                        a box for the Projects page
//   assets/img/share-suika.png                  the preview when the page is shared (needs Edge or Chrome, and Python with
//                                               Pillow to make the file small)
// Run it again when the fruit change, then raise the ?v= numbers where the pictures are used.
// Usage: node tools/suika-pictures.mjs
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url)), SUIKA = join(ROOT, "assets/suika");
const RADII = [18.375, 23.625, 33, 36, 45.75, 58.5, 68.25, 83.625, 94.125, 115.875, 135];
const file = readFileSync(join(SUIKA, "fruit.svg"), "utf8");
const defs = file.match(/<defs>.*?<\/defs>/s)[0];
const symbols = [...file.matchAll(/<symbol id="([a-z]+)".*?<\/symbol>/gs)], names = symbols.map(m => m[1]).filter(n => n !== "light");
const f = n => +n.toFixed(1);

/** An SVG with these fruit: [{ kind, x, y, r, angle }], and only the drawings it needs. */
function svg(viewBox, fruit, before = "") {
  const kinds = new Set(fruit.map(o => names[o.kind]).concat("light"));
  const use = (id, turn = "") => `<use href="#${id}" width="200" height="200"${turn}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.map(f).join(" ")}">${defs}${symbols.filter(m => kinds.has(m[1])).map(m => m[0]).join("")}${before}${
    fruit.map(({ kind, x, y, r, angle = 0 }) => `<g transform="translate(${f(x - r)} ${f(y - r)}) scale(${(r / 100).toFixed(4)})">${
      use(names[kind], angle ? ` transform="rotate(${f(angle * 180 / Math.PI)} 100 100)"` : "")}${use("light")}</g>`).join("")}</svg>\n`;
}

function save(path, text) {
  writeFileSync(join(ROOT, path), text);
  console.log(`${path}: ${Math.round(statSync(join(ROOT, path)).size / 1024)} KB`);
}

/** The fruit in order. power: how much of the difference in size to keep. */
function ladder(rows, power, gap) {
  const size = RADII.map(r => (r / 135) ** power * 100), wide = row => row.reduce((sum, k) => sum + 2 * size[k], 0);
  const width = Math.max(...rows.map(row => wide(row) + gap * (row.length - 1)));
  const fruit = [];
  let top = 0;
  for (const row of rows) {
    const high = 2 * Math.max(...row.map(k => size[k])), space = (width - wide(row)) / (row.length - 1);
    let x = 0;
    for (const kind of row) { fruit.push({ kind, r: size[kind], x: x + size[kind], y: top + high - size[kind] }); x += 2 * size[kind] + space; }
    top += high + gap * 1.4;
  }
  return svg([0, 0, width, top - gap * 1.4], fruit);
}

const count = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
save("assets/suika/ladder.svg", ladder([count(0, 11)], .62, 26));
save("assets/suika/ladder-phone.svg", ladder([count(0, 7), count(7, 11)], .5, 22));

const fruit = JSON.parse(readFileSync(join(ROOT, "tools/suika-box.json"), "utf8")).map(([kind, x, y, r, angle]) => ({ kind, x, y, r, angle }));
const walls = colour => `<path d="M51.5 24V711.5H602.5V24" fill="none" stroke="${colour}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`;
save("assets/suika/box.svg", svg([46, 12, 562, 705], fruit, `<path d="M57 70H597" stroke="#c97b78" stroke-width="2" stroke-dasharray="10 9"/>` + walls("#7f9799")));

// The preview: the bottom of the box, filling the picture.
const high = 556 * 630 / 1200, picture = svg([49, 715 - high, 556, high], fruit, walls("#a9bdca"));
const browser = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find(existsSync);
const folder = mkdtempSync(join(tmpdir(), "suika-"));
writeFileSync(join(folder, "share.html"), `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#172e33}svg{display:block;width:1200px;height:630px}</style>${picture}`);
execFileSync(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${join(folder, "profile")}`, "--force-device-scale-factor=1",
  "--window-size=1200,630", `--screenshot=${join(ROOT, "assets/img/share-suika.png")}`, pathToFileURL(join(folder, "share.html")).href], { stdio: "ignore", timeout: 40_000 });
execFileSync("python", ["-c", "import sys; from PIL import Image; Image.open(sys.argv[1]).convert('RGB').quantize(256, method=Image.Quantize.MAXCOVERAGE, dither=Image.Dither.FLOYDSTEINBERG).save(sys.argv[1], optimize=True)",
  join(ROOT, "assets/img/share-suika.png")]);
console.log(`assets/img/share-suika.png: ${Math.round(statSync(join(ROOT, "assets/img/share-suika.png")).size / 1024)} KB`);
try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* the browser is still letting go of it */ }
