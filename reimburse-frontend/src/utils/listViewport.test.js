import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  listPageClass,
  listScrollClass,
  listSectionClass,
  listTableScrollClass,
  verticalScrollOwnerCount,
} from "./listViewport.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("list pages grow with their content and do not trap vertical scroll", () => {
  for (const name of [listPageClass, listSectionClass, listScrollClass, listTableScrollClass]) {
    assert.equal(verticalScrollOwnerCount([name]), 0);
    assert.doesNotMatch(name, /\boverflow-hidden\b|\bmin-h-0\b|\bflex-1\b|\bh-full\b|\bmax-h-full\b/);
    assert.doesNotMatch(name, /min-h-48|36rem|h-\[|max-h-\[/);
  }
  assert.match(listTableScrollClass, /\boverflow-x-auto\b/);
});

test("reimbursement list views use the page flow and do not lock the list height", () => {
  for (const file of ["views/Home.vue", "views/ListDetail.vue"]) {
    const source = read(file);
    assert.match(source, /listPageClass/);
    assert.match(source, /listScrollClass/);
    assert.match(source, /listTableScrollClass/);
    assert.doesNotMatch(source, /min-h-0 flex-1|overflow-y-auto|overscroll-y-none|h-full max-h-full/);
    assert.doesNotMatch(source, /min-h-48|36rem|100dvh-12rem/);
  }
});

test("the document scrolls and the shell does not pin chrome", () => {
  const theme = read("styles/theme.css");
  assert.match(theme, /min-height:\s*100vh/);
  assert.doesNotMatch(theme, /height:\s*100dvh/);
  assert.doesNotMatch(theme, /overflow:\s*hidden/);
  const shell = read("layouts/AppShell.vue");
  assert.match(shell, /min-h-screen/);
  assert.doesNotMatch(shell, /\bsticky\b/);
  assert.doesNotMatch(shell, /<main class="[^"]*\boverflow-y-auto\b/);
  assert.doesNotMatch(shell, /\bh-full\b|\bh-dvh\b|overflow-hidden/);
});
