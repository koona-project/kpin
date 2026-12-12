// Tests for `@koona/kpin/pack`: deflate-raw + base64url round-trip, #pack= handling, limits & zip-bomb guard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { encodePack, decodePack, readPack, KpinPackError, MAX_PACK_URL_CHARS } from "../src/pack.js";

test("encodePack and readPack round-trip a bundle with optional #pack= prefix", async () => {
  const packed = await encodePack(
    {
      title: "Compact links",
      items: [
        { type: "link", url: "https://example.org/a", title: "Alpha", note: "Curator note" },
        { type: "feed", url: "https://example.org/feed.xml", title: "Feed", tags: ["news"] },
      ],
    },
    { maxChars: MAX_PACK_URL_CHARS },
  );
  assert.ok(packed.startsWith("1."));
  assert.ok(packed.length <= MAX_PACK_URL_CHARS);

  const ans = await readPack(`#pack=${packed}`);
  assert.equal(ans.answer, "ready");
  assert.equal(ans.list.title, "Compact links");
  assert.equal(ans.list.version, "1.1");
  assert.equal(ans.list.links[0].note, "Curator note");
  assert.deepEqual(ans.list.feeds[0].tags, ["news"]);
});

test("encodePack enforces maxChars budget", async () => {
  const items = Array.from({ length: 80 }, (_, i) => ({ type: "link", url: `https://example.org/long-path-segment-${i}?item=${i}` }));
  await assert.rejects(
    () => encodePack({ title: "Big", items }, { maxChars: 120 }),
    (e) => e instanceof KpinPackError && e.code === "pack_too_large",
  );
});

test("decodePack aborts compressed payloads exceeding streaming maxBytes zip-bomb ceiling", async () => {
  // 300 KB of repetitive JSON compresses to a few hundred bytes, simulating a zip bomb above the 256 KB URL limit.
  const bomb = Buffer.from(" ".repeat(300 * 1024));
  const compressed = deflateRawSync(bomb, { level: 9 });
  const encoded = `1.${compressed.toString("base64url")}`;
  assert.ok(encoded.length < 1500);

  await assert.rejects(
    () => decodePack(encoded),
    (e) => e instanceof KpinPackError && e.code === "decompress_limit",
  );
});

test("decodePack rejects unsupported pack version, invalid base64url and invalid UTF-8", async () => {
  await assert.rejects(() => decodePack("2.abc"), (e) => e instanceof KpinPackError && e.code === "unsupported_version");
  await assert.rejects(() => decodePack("1.bad!char"), (e) => e instanceof KpinPackError && e.code === "invalid_pack");
  const badUtf8 = deflateRawSync(Buffer.from([0xff, 0xfe, 0xfd]));
  await assert.rejects(
    () => decodePack(`1.${badUtf8.toString("base64url")}`),
    (e) => e instanceof KpinPackError && e.code === "invalid_utf8",
  );
});

test("encodePack supports SharedArrayBuffer, strips credentials via writeOptions, and decodePack guards oversized base64url before decoding", async () => {
  const doc = JSON.stringify({
    format: "koona",
    app: "pin",
    kind: "list",
    version: "1.0",
    title: "Shared",
    items: [{ type: "link", url: "https://user:secret@example.org/p" }],
  });
  const encodedBytes = new TextEncoder().encode(doc);
  const shared = new SharedArrayBuffer(encodedBytes.length);
  new Uint8Array(shared).set(encodedBytes);
  const packed = await encodePack(shared, { writeOptions: { version: "1.1" } });
  const unpacked = await decodePack(packed);
  assert.ok(!unpacked.includes("user:secret"));
  assert.equal(JSON.parse(unpacked).version, "1.1");

  const huge = `1.${"A".repeat(3_000_000)}`;
  await assert.rejects(() => decodePack(huge), (e) => e instanceof KpinPackError && e.code === "decompress_limit");
});
