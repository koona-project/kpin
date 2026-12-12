// Tests for write(), buildDocument(), slugify(), cleanForWrite(), emojiIcon(), and dynamic 1.0/1.1 versioning.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  read,
  write,
  buildDocument,
  slugify,
  emojiIcon,
  cleanForWrite,
  KpinWriteError,
  MAX_ITEMS,
} from "../src/index.js";

const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
const validateSchema = ajv.compile(JSON.parse(readFileSync(new URL("../../schema-1.json", import.meta.url), "utf8")));

test("slugify transliterates Cyrillic, strips Latin diacritics and enforces 64-char slug rules", () => {
  assert.equal(slugify("\u0414\u0438\u0437\u0430\u0439\u043d-\u0441\u0438\u0441\u0442\u0435\u043c\u044b 2026!"), "dizayn-sistemy-2026");
  assert.equal(slugify("Caf\u00E9 & Cr\u00E8me \u2014 Rust"), "cafe-creme-rust");
  assert.equal(slugify("\u0401\u0436\u0438\u043a \u0457\u0436\u0430\u043a \u0452\u0430\u043a"), "yozhik-yizhak-djak");
  assert.equal(slugify("   ---   "), null);
  const longSlug = slugify(`${"a".repeat(63)}-tail`);
  assert.equal(longSlug, "a".repeat(63));
});

test("emojiIcon allows single emoji / ZWJ / flags and drops text or multiple emoji", () => {
  assert.equal(emojiIcon(" \uD83E\uDD80 "), "\uD83E\uDD80");
  assert.equal(emojiIcon("\uD83D\uDC69\u200D\uD83D\uDCBB"), "\uD83D\uDC69\u200D\uD83D\uDCBB");
  assert.equal(emojiIcon("\uD83C\uDDE9\uD83C\uDDEA"), "\uD83C\uDDE9\uD83C\uDDEA");
  assert.equal(emojiIcon("1\uFE0F\u20E3"), "1\uFE0F\u20E3");
  assert.equal(emojiIcon("abc"), null);
  assert.equal(emojiIcon("\uD83E\uDD80\uD83D\uDCDA"), null);
  assert.equal(emojiIcon(""), null);
});

test("write() automatically selects 1.0 when only 1.0 fields are present and 1.1 when 1.1 features are used", () => {
  const v10 = buildDocument({
    title: "Plain 1.0",
    author: { name: "Curator", url: "https://user:pass@example.org/" },
    items: [{ type: "link", url: "https://example.org/a", tags: ["Rust"] }],
  });
  assert.equal(v10.version, "1.0");
  assert.equal(v10.usesV11, false);
  assert.equal(validateSchema(v10.document), true, ajv.errorsText(validateSchema.errors));
  assert.equal(v10.document.author.url, "https://example.org/");

  const v11 = buildDocument({
    title: "Rich 1.1",
    icon: "\uD83D\uDCD0",
    self_url: "https://addme.dev/p/rich.kpin",
    author: { name: "Alex", bio: "Designer", links: [{ label: "Web", url: "https://alex.example/" }] },
    sections: [
      {
        name: "Feeds",
        description: "Weekly digests",
        items: [{ type: "feed", url: "https://example.org/feed.xml", tags: ["News"] }],
      },
    ],
    items: [{ type: "link", url: "https://tr.designtokens.org/", note: "Use for tokens", site_name: "W3C" }],
  });
  assert.equal(v11.version, "1.1");
  assert.equal(v11.usesV11, true);
  assert.equal(validateSchema(v11.document), true, ajv.errorsText(validateSchema.errors));

  // Forcing version: "1.0" cleanly strips 1.1 fields
  const downgraded = buildDocument(v11.document, { version: "1.0" });
  assert.equal(downgraded.version, "1.0");
  assert.equal(downgraded.document.icon, undefined);
  assert.equal(downgraded.document.self_url, undefined);
});

test("write() applies NFC normalization, tab/CR cleanup, deduplication and round-trips through read()", () => {
  const nfdCafe = "Cafe\u0301\twith\rCR";
  assert.equal(cleanForWrite(nfdCafe), "Caf\u00E9 with\nCR");
  const json = write({
    title: "Cafe\u0301\tList",
    id: slugify("Cafe\u0301 List"),
    description: "First line\rSecond\tline",
    items: [
      { type: "link", url: "https://example.org/p?utm_source=x", tags: ["a"], note: "Note\u00ADkept" },
      { type: "link", url: "https://www.example.org/p", tags: ["b"] },
    ],
  });
  const parsed = JSON.parse(json);
  assert.equal(parsed.title, "Caf\u00E9 List");
  assert.equal(parsed.description, "First line\nSecond line");
  assert.deepEqual(parsed.items[0].tags, ["a", "b"]);
  assert.equal(validateSchema(parsed), true, ajv.errorsText(validateSchema.errors));

  const ans = read(json);
  assert.equal(ans.answer, "ready");
  assert.equal(ans.list.counts.links, 1);
  assert.deepEqual(ans.list.links[0].tags, ["a", "b"]);
  assert.equal(ans.list.links[0].note, "Notekept");

  // Re-writing a read() List preserves structure
  const rewritten = write(ans.list);
  assert.equal(validateSchema(JSON.parse(rewritten)), true);
});

test("write() throws typed KpinWriteError on invalid title, empty list or limit violations", () => {
  assert.throws(() => write({ title: "  \u200B  ", items: [{ type: "link", url: "https://e.example/" }] }), (e) => e instanceof KpinWriteError && e.code === "invalid_title");
  assert.throws(() => write({ title: "Empty", items: [{ type: "link", url: "javascript:alert(1)" }] }), (e) => e instanceof KpinWriteError && e.code === "empty");
  const many = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ type: "link", url: `https://example.org/${i}` }));
  assert.throws(() => write({ title: "Too many", items: many }), (e) => e instanceof KpinWriteError && e.code === "too_many_items");
});

test("write() strips unpaired surrogates, keeps NFD/tab-cleaned URLs accurate, and enforces strict emojiIcon grammar", () => {
  const out = write({
    title: "Hello \uD800 World",
    items: [
      { type: "link", url: "https://example.org/a\tb" },
      { type: "link", url: "https://example.org/Cafe\u0301" },
    ],
  });
  const ans = read(out);
  assert.equal(ans.answer, "ready");
  assert.equal(ans.list.title, "Hello World");
  assert.equal(ans.list.links[0].url, "https://example.org/ab");
  assert.equal(ans.list.links[1].url, "https://example.org/Cafe\u0301");
  assert.throws(
    () => write({ title: " \uD800 ", items: [{ type: "link", url: "https://example.org/" }] }),
    (e) => e instanceof KpinWriteError && e.code === "invalid_title",
  );

  // Strict emojiIcon grammar
  assert.equal(emojiIcon("\u{1F44D}\uFE0F\uFE0F"), null);
  assert.equal(emojiIcon("\u{1F44D}\u{1F3FB}\u{1F3FC}"), null);
  assert.equal(emojiIcon("\u{1F44D}\uFE0F\u{1F3FB}"), null);
  assert.equal(emojiIcon("\u{1F44D}\u{1F3FB}\uFE0F"), "\u{1F44D}\u{1F3FB}\uFE0F");
  assert.equal(emojiIcon("\uD83D\uDC4D\u200D\uD83D\uDCBB"), "\uD83D\uDC4D\u200D\uD83D\uDCBB");
});
