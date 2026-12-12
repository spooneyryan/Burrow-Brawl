// Keyboard, gamepad, and touch feed the same actions. Two pairs of the stable
// axis API provide independent movement and aim on every supported 2.x package.
import { createLoop } from "@ccllc/arcade/core";
import { createDisplay, createInput } from "@ccllc/arcade/platform";

const canvas = document.querySelector("#game");
const output = document.querySelector("#output");
if (!(canvas instanceof HTMLCanvasElement) || !(output instanceof HTMLElement)) throw new Error("Demo host is incomplete");

const display = createDisplay(canvas, { designWidth: 720, designHeight: 360 });
const input = createInput({ target: canvas, actions: {
  moveLeft: { keys: ["KeyA"], pad: { axis: { index: 0, dir: -1 } } },
  moveRight: { keys: ["KeyD"], pad: { axis: { index: 0, dir: 1 } } },
  moveUp: { keys: ["KeyW"], pad: { axis: { index: 1, dir: -1 } } },
  moveDown: { keys: ["KeyS"], pad: { axis: { index: 1, dir: 1 } } },
  aimLeft: { keys: ["ArrowLeft"], pad: { axis: { index: 2, dir: -1 } } },
  aimRight: { keys: ["ArrowRight"], pad: { axis: { index: 2, dir: 1 } } },
  aimUp: { keys: ["ArrowUp"], pad: { axis: { index: 3, dir: -1 } } },
  aimDown: { keys: ["ArrowDown"], pad: { axis: { index: 3, dir: 1 } } },
  fire: { keys: ["Space"], pad: { buttons: [0] } },
} });
let position = { x: 360, y: 180 };
let lastAim = { x: 1, y: 0 };
let move = { x: 0, y: 0 };
let aim = { x: 0, y: 0 };
let firing = false;
const pendingPresses = new Set();
for (const action of input.actions) input.onPress(action, () => pendingPresses.add(action));

canvas.addEventListener("pointerdown", () => canvas.focus());
for (const button of document.querySelectorAll("[data-hold]")) {
  if (!(button instanceof HTMLButtonElement)) continue;
  const action = button.dataset.hold;
  if (!action) continue;
  const minimumHoldMs = 90;
  let heldSince = 0;
  let releaseTimer = 0;
  const hold = (held = false) => { input.hold(action, held); button.classList.toggle("is-held", held); };
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    window.clearTimeout(releaseTimer);
    heldSince = performance.now();
    button.setPointerCapture(event.pointerId);
    canvas.focus({ preventScroll: true });
    hold(true);
  });
  const release = () => {
    window.clearTimeout(releaseTimer);
    const delay = Math.max(0, minimumHoldMs - (performance.now() - heldSince));
    releaseTimer = window.setTimeout(() => hold(false), delay);
  };
  for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
    button.addEventListener(eventName, release);
  }
}

createLoop({ fixedStep: 1 / 60,
  update(step) {
    input.poll();
    const moveX = input.axis("moveLeft", "moveRight") || (pendingPresses.has("moveRight") ? 1 : 0) - (pendingPresses.has("moveLeft") ? 1 : 0);
    const moveY = input.axis("moveUp", "moveDown") || (pendingPresses.has("moveDown") ? 1 : 0) - (pendingPresses.has("moveUp") ? 1 : 0);
    const moveMagnitude = Math.hypot(moveX, moveY);
    move = moveMagnitude > 1 ? { x: moveX / moveMagnitude, y: moveY / moveMagnitude } : { x: moveX, y: moveY };
    const aimX = input.axis("aimLeft", "aimRight") || (pendingPresses.has("aimRight") ? 1 : 0) - (pendingPresses.has("aimLeft") ? 1 : 0);
    const aimY = input.axis("aimUp", "aimDown") || (pendingPresses.has("aimDown") ? 1 : 0) - (pendingPresses.has("aimUp") ? 1 : 0);
    const aimMagnitude = Math.hypot(aimX, aimY);
    aim = aimMagnitude > 1 ? { x: aimX / aimMagnitude, y: aimY / aimMagnitude } : { x: aimX, y: aimY };
    firing = input.isDown("fire") || pendingPresses.has("fire");
    if (aim.x !== 0 || aim.y !== 0) lastAim = aim;
    position.x = Math.max(25, Math.min(695, position.x + move.x * 220 * step));
    position.y = Math.max(25, Math.min(335, position.y + move.y * 220 * step));
    output.textContent = (document.activeElement === canvas ? "Keyboard ready" : "Click play field for keyboard")
      + " · move " + move.x.toFixed(2) + ", " + move.y.toFixed(2)
      + " · aim " + aim.x.toFixed(2) + ", " + aim.y.toFixed(2)
      + " · position " + Math.round(position.x) + ", " + Math.round(position.y)
      + (firing ? " · FIRE" : "");
    pendingPresses.clear();
  },
  render() {
    display.clear("#07111f");
    const draw = display.context;
    draw.strokeStyle = "#ffb35c"; draw.lineWidth = firing ? 8 : 3;
    draw.beginPath(); draw.moveTo(position.x, position.y); draw.lineTo(position.x + lastAim.x * 72, position.y + lastAim.y * 72); draw.stroke();
    draw.fillStyle = firing ? "#ffb35c" : "#65d6c3";
    draw.fillRect(position.x - 18, position.y - 18, 36, 36);
    draw.fillStyle = "#e9f0ff"; draw.beginPath(); draw.arc(position.x + lastAim.x * 82, position.y + lastAim.y * 82, 5, 0, Math.PI * 2); draw.fill();
  },
}).start();
