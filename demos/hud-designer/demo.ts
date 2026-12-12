// A HUD over the hud module: five presets, the values a game would send,
// and a stylesheet box that restyles the live HUD without touching a node.
//
// The module owns what a HUD IS -- the readouts, the slots, the tokens,
// the DOM and its hooks, and the rules for author CSS. This page owns a
// tiny fake game (a ship, a starfield, a score that drifts) and the buttons
// that move its numbers. Values reach the HUD from the render pass, after
// the fixed step and never inside it: a HUD is presentation.
import { createLoop } from "@ccllc/arcade/core";
import { type HudValues, HUD_HOOKS, createHudPreset, defineHudFormat, hudPresetNames, mountHud, newHudDocument, normalizeHud, sanitizeHudCss } from "@ccllc/arcade/hud";

const presetBar = document.querySelector("#hud-presets");
const canvas = document.querySelector("#hud-canvas");
const overlay = document.querySelector("#hud-overlay");
const cssBox = document.querySelector("#hud-css");
const output = document.querySelector("#output");
if (!(canvas instanceof HTMLCanvasElement) || !(overlay instanceof HTMLElement) ||
    !(cssBox instanceof HTMLTextAreaElement) || !(output instanceof HTMLElement)) {
  throw new Error("The HUD demo page is missing its elements.");
}
const draw = canvas.getContext("2d");
if (!draw) throw new Error("This browser has no 2D canvas.");
const format = defineHudFormat({ report: (name, data) => console.debug(name, data) });

// -- the fake game: what a real one exposes after each step --------------
const game = { score: 0, hiscore: 0, wave: 1, lives: 3, health: 100, ammo: 8, time: 0, bonus: 0, flash: 0, message: "READY", messageFor: 2 };
const reset = () => Object.assign(game, { score: 0, wave: 1, lives: 3, health: 100, ammo: 8, time: 0, bonus: 0, flash: 0, message: "READY", messageFor: 2 });
const hit = () => { game.health = Math.max(0, game.health - 20); game.flash = 0.25; if (game.health === 0) loseLife(); };
const loseLife = () => { game.lives = Math.max(0, game.lives - 1); game.health = 100; game.message = game.lives ? "OUCH" : "GAME OVER"; game.messageFor = 1.5; };
const nextWave = () => { game.wave += 1; game.bonus += 500; game.ammo = 8; game.message = "WAVE " + game.wave; game.messageFor = 2; };
document.querySelector("#hud-score")?.addEventListener("click", () => { game.score += 250; });
document.querySelector("#hud-hit")?.addEventListener("click", hit);
document.querySelector("#hud-life")?.addEventListener("click", loseLife);
document.querySelector("#hud-wave")?.addEventListener("click", nextWave);
document.querySelector("#hud-reset")?.addEventListener("click", reset);

// Every id any preset uses, so switching presets always finds its values.
// A real game sends only the ids its own HUD document has.
const values = (): HudValues => ({
  score: Math.round(game.score), hiscore: Math.round(game.hiscore), wave: game.wave, lives: game.lives,
  health: [game.health, 100], ammo: game.ammo, time: game.time, bonus: game.bonus,
  ball: game.lives, multiplier: game.wave, coins: Math.floor(game.score / 100) % 100,
  hearts: game.lives, world: "WORLD " + game.wave + "-1", objective: "Reach the gate",
  message: game.messageFor > 0 ? game.message : "",
});

// -- the HUD --------------------------------------------------------------
let hud = createHudPreset("Arcade");
const view = mountHud(overlay, hud, { report: (name, data) => console.debug(name, data) });
const only = (all: HudValues): HudValues => Object.fromEntries(hud.fields.filter((field) => field.id in all).map((field) => [field.id, all[field.id]]));

// An arrow, not a function declaration: a hoisted function loses the
// narrowing of cssBox above, which strict mode then reports.
const choose = (name: string): void => {
  hud = createHudPreset(name);
  cssBox.value = hud.css;
  view.apply(hud);
  for (const button of presetBar?.querySelectorAll("button") ?? []) button.disabled = button.textContent === name;
};
for (const name of hudPresetNames()) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = name;
  button.addEventListener("click", () => choose(name));
  presetBar?.append(button);
}
choose("Arcade");

document.querySelector("#hud-apply")?.addEventListener("click", () => {
  const verdict = sanitizeHudCss(cssBox.value);
  if (verdict.rejected.length) {
    output.textContent = "CSS refused: " + verdict.rejected.join(", ");
    return;
  }
  hud = normalizeHud({ ...hud, css: verdict.css });
  view.apply(hud);
  output.textContent = "CSS applied. Hooks: " + HUD_HOOKS.slice(0, 10).map((hook) => hook.hook).join("  ");
});
document.querySelector("#hud-export")?.addEventListener("click", () => {
  // A saved document is the definition inside the format's envelope.
  output.textContent = "Saved " + format.download({ ...newHudDocument(format, hud.name), ...hud }, hud.name);
});

// -- the loop: fixed steps for the game, the HUD fed from render -----------
const stars = Array.from({ length: 70 }, (_, index) => ({ x: (index * 97) % 640, y: (index * 61) % 360, z: 1 + (index % 3) }));
createLoop({
  update(dt) {
    game.time += dt;
    game.score += dt * 40; // a float: a 1/120 s step times 40 rounds to nothing
    game.hiscore = Math.max(game.hiscore, game.score);
    game.messageFor = Math.max(0, game.messageFor - dt);
    game.flash = Math.max(0, game.flash - dt);
    for (const star of stars) { star.x -= dt * 40 * star.z; if (star.x < 0) star.x += 640; }
  },
  render() {
    draw.fillStyle = game.flash > 0 ? "#3a1020" : "#0b0d14";
    draw.fillRect(0, 0, 640, 360);
    draw.fillStyle = "#9ab";
    for (const star of stars) draw.fillRect(star.x, star.y, star.z, star.z);
    const y = 180 + Math.sin(game.time * 1.7) * 60;
    draw.fillStyle = "#ffd166";
    draw.beginPath(); draw.moveTo(70, y - 12); draw.lineTo(110, y); draw.lineTo(70, y + 12); draw.closePath(); draw.fill();
    view.update(only(values()));
    if (!output.textContent?.startsWith("CSS")) output.textContent = "HUD " + hud.name + " · " + hud.fields.length + " readouts · score " + Math.round(game.score);
  },
}).start();
