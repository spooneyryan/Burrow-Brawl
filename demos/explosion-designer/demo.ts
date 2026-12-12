// An explosion designer over the burst module: presets, live sliders, and
// the SAME document drawn two ways at once — smooth vector shapes on the
// left, pixel-snapped and palette-quantized on the right. That is the
// module's central claim made visible: bake, not branch. One recipe, one
// frame, several emitters.
//
// The module owns everything that decides what an explosion IS. This page
// owns the sliders, the two canvases, and the export buttons.
import { createLoop } from "@ccllc/arcade/core";
import {
  advanceBurst,
  bakeBurstSheet,
  burstDuration,
  burstFrame,
  burstPresetNames,
  burstToSvg,
  createBurstPreset,
  createBurstRuntime,
  drawBurst,
  normalizeBurst,
} from "@ccllc/arcade/burst";

const presetBar = document.querySelector("#burst-presets");
const smoothCanvas = document.querySelector("#burst-smooth");
const pixelCanvas = document.querySelector("#burst-pixel");
const sheetCanvas = document.querySelector("#burst-sheet");
const output = document.querySelector("#output");
const fireButton = document.querySelector("#burst-fire");
const svgButton = document.querySelector("#burst-svg");
const bakeButton = document.querySelector("#burst-bake");
const sliders = {
  count: document.querySelector("#burst-count"),
  speed: document.querySelector("#burst-speed"),
  gravity: document.querySelector("#burst-gravity"),
  life: document.querySelector("#burst-life"),
  grid: document.querySelector("#burst-grid"),
};
if (!(smoothCanvas instanceof HTMLCanvasElement) || !(pixelCanvas instanceof HTMLCanvasElement) ||
    !(sheetCanvas instanceof HTMLCanvasElement) || !(output instanceof HTMLElement) ||
    !(presetBar instanceof HTMLElement) || !(fireButton instanceof HTMLButtonElement) ||
    !(svgButton instanceof HTMLButtonElement) || !(bakeButton instanceof HTMLButtonElement)) {
  throw new Error("Demo host is incomplete");
}
// Fresh consts carry the narrowed element types into the closures below.
const outputLine = output;
const smooth = smoothCanvas;
const pixel = pixelCanvas;
const sheet = sheetCanvas;
const smoothCtx = smooth.getContext("2d");
const pixelCtx = pixel.getContext("2d");
const sheetCtx = sheet.getContext("2d");
if (!smoothCtx || !pixelCtx || !sheetCtx) throw new Error("This browser has no 2D canvas");

let burst = createBurstPreset("Blast");
let grid = 3;
let note = "Blast · click a field to set one off";
const live = [createBurstRuntime(burst)].slice(0, 0);

// -- presets, from the module's own list rather than a copy of it --
const presetButtons = burstPresetNames().map((name) => {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = name;
  button.addEventListener("click", () => choose(name));
  presetBar.append(button);
  return { name, button };
});

function readSliders() {
  return {
    count: Number(sliders.count instanceof HTMLInputElement ? sliders.count.value : 24),
    speed: Number(sliders.speed instanceof HTMLInputElement ? sliders.speed.value : 120),
    gravity: Number(sliders.gravity instanceof HTMLInputElement ? sliders.gravity.value : 240),
    life: Number(sliders.life instanceof HTMLInputElement ? sliders.life.value : 55) / 100,
  };
}

function showSliders() {
  // The sliders describe the FIRST moving layer, which is the one an
  // author is nearly always tuning; a full editor gets a layer list.
  const layer = burst.layers.find((entry) => entry.kind === "spark" || entry.kind === "smoke" || entry.kind === "shard")
    ?? burst.layers[0];
  if (!layer) return;
  if (sliders.count instanceof HTMLInputElement) sliders.count.value = String(layer.count);
  if (sliders.speed instanceof HTMLInputElement) sliders.speed.value = String(Math.round(layer.speed));
  if (sliders.gravity instanceof HTMLInputElement) sliders.gravity.value = String(Math.round(layer.gravity));
  if (sliders.life instanceof HTMLInputElement) sliders.life.value = String(Math.round(layer.life * 100));
  if (sliders.grid instanceof HTMLInputElement) sliders.grid.value = String(grid);
}

function applySliders() {
  const values = readSliders();
  if (sliders.grid instanceof HTMLInputElement) grid = Number(sliders.grid.value) || 1;
  const target = burst.layers.find((entry) => entry.kind === "spark" || entry.kind === "smoke" || entry.kind === "shard")
    ?? burst.layers[0];
  if (!target) return;
  // Edited through normalize, so the sliders cannot put the document into
  // a state a saved file could not also be in.
  burst = normalizeBurst({
    ...burst,
    layers: burst.layers.map((layer) => (layer === target
      ? { ...layer, count: values.count, speed: values.speed, gravity: values.gravity, life: values.life }
      : layer)),
  });
  note = burst.name + " · " + values.count + " particles, " + burstDuration(burst).toFixed(2) + "s";
}

for (const slider of Object.values(sliders)) {
  if (slider instanceof HTMLInputElement) slider.addEventListener("input", () => { applySliders(); fire(); });
}

// Defaults rather than type annotations throughout: this source is emitted
// as both .js and .ts, so annotations are unavailable and a default is what
// the strict build infers from.
function choose(name = "Blast") {
  burst = createBurstPreset(name);
  for (const entry of presetButtons) entry.button.disabled = entry.name === name;
  showSliders();
  note = burst.name + " · " + burstDuration(burst).toFixed(2) + "s";
  fire();
}

function fire(x = 160, y = 140) {
  live.push(createBurstRuntime(burst, x, y));
  if (live.length > 6) live.shift();
}

fireButton.addEventListener("click", () => fire());
for (const canvas of [smooth, pixel]) {
  canvas.addEventListener("pointerdown", (event) => {
    const rect = canvas.getBoundingClientRect();
    fire((event.clientX - rect.left) * (320 / rect.width), (event.clientY - rect.top) * (260 / rect.height));
  });
}

svgButton.addEventListener("click", () => {
  // The frame on screen, as a standalone vector file.
  const svg = burstToSvg(burst, 0.12, { size: 128 });
  outputLine.textContent = svg.length + " bytes of SVG for the frame at 0.12s:\n\n" + svg.slice(0, 600) +
    (svg.length > 600 ? "\n…" : "");
});

bakeButton.addEventListener("click", () => {
  const baked = bakeBurstSheet(burst, {
    createCanvas: (width, height) => {
      const made = document.createElement("canvas");
      made.width = width;
      made.height = height;
      return made;
    },
    fps: 20,
    size: 64,
    pixelGrid: grid,
    palette: burst.palette,
  });
  sheet.width = Math.min(1280, baked.canvas.width);
  sheet.height = baked.size;
  sheetCtx.clearRect(0, 0, sheet.width, sheet.height);
  sheetCtx.drawImage(baked.canvas, 0, 0);
  outputLine.textContent = "Baked " + baked.frames + " frames at " + baked.size + "px, " +
    baked.fps + "fps — " + baked.duration.toFixed(2) + "s of explosion as one texture. " +
    "A game blits a cell per frame instead of drawing " + burst.layers.length + " layers of particles.";
});

// One painter, called twice. The two canvases differ ONLY in the options
// handed to drawBurst, which is the module's whole claim in four lines:
// same document, same frame, two looks.
const paint = (ctx = smoothCtx, isPixel = false) => {
  ctx.fillStyle = "#07111f";
  ctx.fillRect(0, 0, 320, 260);
  for (const runtime of live) {
    drawBurst(ctx, burstFrame(runtime), isPixel ? { pixelGrid: grid, palette: burst.palette } : {});
  }
};

choose("Blast");

createLoop({
  fixedStep: 1 / 60,
  update(step) {
    for (let index = live.length - 1; index >= 0; index -= 1) {
      const runtime = live[index];
      if (!runtime) continue;
      if (!advanceBurst(runtime, step)) live.splice(index, 1);
    }
  },
  render() {
    paint(smoothCtx, false);
    paint(pixelCtx, true);
    outputLine.textContent = note + " · " + live.length + " playing";
  },
}).start();
