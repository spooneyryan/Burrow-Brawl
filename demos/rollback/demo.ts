// Snapshot + restore buy immediate local input. Every prediction is checked later.
import { createCoop } from "@ccllc/coop";
import { coopUrl, fingerprintOf } from "@ccllc/coop/determinism";

const hostButton = document.querySelector("#host"); const lag = document.querySelector("#lag"); const canvas = document.querySelector("#game"); const output = document.querySelector("#output");
if (!(hostButton instanceof HTMLButtonElement) || !(lag instanceof HTMLInputElement) || !(canvas instanceof HTMLCanvasElement) || !(output instanceof HTMLElement)) throw new Error("Demo host is incomplete");
const context = canvas.getContext("2d"); if (!context) throw new Error("Canvas is unavailable");
const surface = canvas; const draw = context; const outputElement = output;
let state = { tick: 0, positions: { host: 180, guest: 540 } }; let direction = 1;
addEventListener("keydown", (event) => { if (event.code === "ArrowLeft") direction = -1; if (event.code === "ArrowRight") direction = 1; });
const session = createCoop<number>({ url: coopUrl(), token: "builder-rollback-v1", hooks: {
  localInput() { return direction; }, start() { state = { tick: 0, positions: { host: 180, guest: 540 } }; },
  step(inputs) { state.tick += 1; state.positions.host += Number(inputs[0]) * 2; state.positions.guest += Number(inputs[1]) * 2; }, isFinished() { return false; },
  snapshot() { return structuredClone(state); }, restore(snapshot) { state = structuredClone(snapshot as typeof state); }, fingerprint() { return fingerprintOf([state.tick, state.positions.host, state.positions.guest]); },
}, on: { status(text) { output.textContent = text; } } });
session.lagMs = Number(lag.value); lag.addEventListener("input", () => { session.lagMs = Number(lag.value); });
hostButton.addEventListener("click", () => session.host({ name: "Rollback lab", levelName: "Snapshot proof", payload: null, seed: 42 }));
function frame(now: number) { session.pump(now); draw.clearRect(0, 0, surface.width, surface.height); draw.fillStyle = "#65d6c3"; draw.fillRect(state.positions.host, 90, 32, 32); draw.fillStyle = "#ff7a61"; draw.fillRect(state.positions.guest, 140, 32, 32); outputElement.textContent = (session.running ? "running" : outputElement.textContent) + " · rollbacks " + session.stats.rollbacks + " · re-simulated " + session.stats.resimulated; requestAnimationFrame(frame); }
requestAnimationFrame(frame);
