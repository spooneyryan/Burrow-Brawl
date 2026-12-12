// Synthesized definitions are tiny data; the player caches their rendered audio.
import { createSfxPlayer, createSfxPreset, sfxDuration } from "@ccllc/arcade/sfx";

const coinButton = document.querySelector("#primary");
const laserButton = document.querySelector("#secondary");
const output = document.querySelector("#output");
if (!(coinButton instanceof HTMLButtonElement) || !(laserButton instanceof HTMLButtonElement) || !(output instanceof HTMLElement)) throw new Error("Demo host is incomplete");
const player = createSfxPlayer();
const sounds = { Coin: createSfxPreset("Coin"), Laser: createSfxPreset("Laser") };
const outputElement = output;

coinButton.addEventListener("click", async () => {
  // resume belongs inside the click: browsers deliberately gate audio on a gesture.
  await player.resume(); player.play(sounds.Coin);
  outputElement.textContent = "Coin · " + sounds.Coin.wave + " · " + sfxDuration(sounds.Coin).toFixed(2) + " seconds";
});
laserButton.addEventListener("click", async () => {
  await player.resume(); player.play(sounds.Laser);
  outputElement.textContent = "Laser · " + sounds.Laser.wave + " · " + sfxDuration(sounds.Laser).toFixed(2) + " seconds";
});
