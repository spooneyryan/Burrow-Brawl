import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the builder selection remains readable", async () => {
  const selection = JSON.parse(await readFile(new URL("../builder-selection.json", import.meta.url), "utf8"));
  assert.equal(selection.generatedBy, "GameBase Project Builder");
  assert.ok(Array.isArray(selection.requestedFeatures));
});
