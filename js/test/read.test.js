// Edges of read() the suite does not reach: values a repeated key replaces, and the kinds of
// bytes it takes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { read, selfUrl } from "../src/index.js";

const list = (extra) => `{"format":"koona","app":"pin","kind":"list","version":"1.0","title":"T",${extra}"items":[{"type":"link","url":"https://e.example/"}]}`;
const nested = (levels) => `${"[".repeat(levels)}${"]".repeat(levels)}`;

test("a value a repeated key replaced still stands in the file", () => {
  // JSON.parse keeps only the last; a reader that parses every value (Koona Pin's) refuses the first.
  for (const [what, first] of [
    ["a number out of range", "1e400"],
    ["a lone surrogate", '"\\ud800"'],
    ["a lone surrogate in a key", '{"\\udc00":1}'],
    ["an escaped high then unescaped non-low", '"\\ud800a"'],
    ["two escaped high surrogates in a row", '"\\ud800\\ud801"'],
    ["nesting past 127 levels", nested(127)],
  ]) {
    assert.equal(read(list(`"x":${first},"x":1,`)).answer, "not_a_list", what);
  }
  // At the limits, and with pairs and escapes that are fine, the file is read.
  assert.equal(read(list(`"x":${nested(126)},"x":1,`)).answer, "ready");
  assert.equal(read(list(`"x":"\\ud83d\\ude00 \\" \\\\ \\u0041","y":[1.7976931348623157e308,-0,1e-400],`)).answer, "ready");
  // A raw lone surrogate, which only a string given to read() can hold.
  assert.equal(read(list(`"x":"\uD800",`)).answer, "not_a_list");
});

test("selfUrl requires https and publicHost and drops credentials", () => {
  assert.equal(selfUrl("https://user:pw@addme.dev/p/list.kpin"), "https://addme.dev/p/list.kpin");
  assert.equal(selfUrl("http://addme.dev/p/list.kpin"), null);
  assert.equal(selfUrl("https://localhost/list.kpin"), null);
  assert.equal(selfUrl("https://127.0.0.1/list.kpin"), null);
  assert.equal(selfUrl("https://192.168.1.5/list.kpin"), null);
  assert.equal(selfUrl("ftp://addme.dev/list.kpin"), null);
});

test("read() takes a string, bytes, an ArrayBuffer, a SharedArrayBuffer or any view", () => {
  const bytes = new TextEncoder().encode(list(""));
  const shared = new SharedArrayBuffer(bytes.length);
  new Uint8Array(shared).set(bytes);
  for (const input of [list(""), bytes, bytes.buffer, shared, new Uint8Array(shared), new DataView(bytes.buffer)]) {
    assert.equal(read(input).answer, "ready", Object.prototype.toString.call(input));
  }
  assert.throws(() => read(42), TypeError);
});

test("read() deduplicates section_details by first seen section name", () => {
  const doc = JSON.stringify({
    format: "koona",
    app: "pin",
    kind: "list",
    version: "1.1",
    title: "Dup sections",
    sections: [
      { name: "Tools", description: "First desc", items: [{ type: "link", url: "https://a.example/" }] },
      { name: "Tools", items: [{ type: "link", url: "https://b.example/" }] },
    ],
  });
  const ans = read(doc);
  assert.equal(ans.answer, "ready");
  assert.equal(ans.list.sections, 2);
  assert.equal(ans.list.section_details.length, 1);
  assert.equal(ans.list.section_details[0].description, "First desc");
});
