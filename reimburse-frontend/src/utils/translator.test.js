import assert from "node:assert/strict";
import test from "node:test";
import { pickLocaleFromBilingual, splitStoredBilingual } from "./translator.js";

test("a size written in Chinese still yields the Indonesian line", () => {
  const stored = "10mm 透明 2050 x 3660 高贵玻璃\nKaca mulia 10mm clear 2050 x 3660";
  assert.equal(
    pickLocaleFromBilingual(stored, "id"),
    "Kaca mulia 10mm clear 2050 x 3660",
  );
  assert.equal(
    pickLocaleFromBilingual(stored, "zh"),
    "10mm 透明 2050 x 3660 高贵玻璃",
  );
});

test("a warehouse item keeps its Indonesian name in Indonesian mode", () => {
  const stored = "Lakban Bening / 透明管道胶带";
  assert.equal(pickLocaleFromBilingual(stored, "id"), "Lakban Bening");
  assert.equal(pickLocaleFromBilingual(stored, "zh"), "透明管道胶带");
  const lines = splitStoredBilingual("高贵玻璃\nKaca 10mm 3610x2150 mulia");
  assert.equal(lines.id, "Kaca 10mm 3610x2150 mulia");
  assert.equal(lines.zh, "高贵玻璃");
});

test("a swapped slash still follows the script, not the left side", () => {
  const stored = "透明胶带 / Lakban Bening";
  assert.equal(pickLocaleFromBilingual(stored, "id"), "Lakban Bening");
  assert.equal(pickLocaleFromBilingual(stored, "zh"), "透明胶带");
});

test("two Indonesian lines stay together", () => {
  const note = "baris satu\nbaris dua";
  assert.equal(splitStoredBilingual(note), null);
  assert.equal(pickLocaleFromBilingual(note, "id"), note);
});
