// Guards against shipping a page whose inline JavaScript no longer parses
// (a syntax error silently kills the whole page: nothing loads, nothing is clickable).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";

const dir = new URL("../public/", import.meta.url);
for (const file of readdirSync(dir).filter((f) => f.endsWith(".html"))) {
  test(`${file}: every inline <script> parses`, () => {
    const html = readFileSync(new URL(file, dir), "utf8").replace(/<!--[\s\S]*?-->/g, ""); // ignore commented-out code
    const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    blocks.forEach((code, i) => {
      assert.doesNotThrow(() => new vm.Script(code, { filename: `${file}#script${i}` }), `${file} script #${i} has a syntax error`);
    });
  });
  test(`${file}: loads the shared theme`, () => {
    const html = readFileSync(new URL(file, dir), "utf8");
    assert.match(html, /theme\.css/);
  });
}
