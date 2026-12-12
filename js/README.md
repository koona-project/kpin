# @koona/kpin

Reference reader, writer, pack codec, format converters and CLI for the [`.kpin` list format](https://github.com/koona-project/kpin/blob/main/README.md) 1.1, reader rules of revision **2026-11**. Passes the whole [conformance suite](https://github.com/koona-project/kpin/blob/main/conformance).

- ESM with TypeScript types, zero runtime dependencies. Subpaths: `@koona/kpin`, `@koona/kpin/pack`, `@koona/kpin/convert`.
- Runs in Node 18 and later, and in modern browsers.
- Dedicated to the public domain under CC0 1.0, like the spec ([LICENSE.md](https://github.com/koona-project/kpin/blob/main/LICENSE.md)).

## Read and write a list

```js
import { read, write, slugify } from "@koona/kpin";

const json = write({
  title: "Design systems",
  id: slugify("Design systems") ?? undefined,
  author: {
    name: "Curator",
    bio: "Notes on tokens and readable UI.",
    links: [{ label: "Site", url: "https://example.org/" }],
  },
  items: [
    {
      type: "link",
      url: "https://tr.designtokens.org/format/",
      title: "W3C Design Tokens",
      note: "Core reference for semantic token structure.",
    },
  ],
});

const answer = read(json);
if (answer.answer === "ready") {
  const { title, links, feeds, counts } = answer.list;
}
```

`write()` automatically normalizes strings (Unicode NFC, tabs to spaces, bare CR to LF), strips credentials from URLs, deduplicates repeated items, and picks `"version": "1.0"` unless any 1.1 feature is used.

## Serverless `#pack=` URL fragments (`@koona/kpin/pack`)

```js
import { encodePack, decodePack, readPack, MAX_PACK_URL_CHARS } from "@koona/kpin/pack";

const fragment = await encodePack({ title: "Quick bundle", items: [{ type: "link", url: "https://example.org/" }] }, {
  maxChars: MAX_PACK_URL_CHARS,
});
const answer = await readPack(fragment);
```

Uses `deflate-raw` and unpadded `base64url` (`"1.<payload>"`) with a streaming 256 KB decompression ceiling against zip bombs.

## Format converters (`@koona/kpin/convert`)

```js
import { toMarkdown, toBookmarksHtml, fromBookmarksHtml, toOpml, fromOpml } from "@koona/kpin/convert";

const md = toMarkdown(json);
const html = toBookmarksHtml(json); // includes CSP <meta> and rel="noopener noreferrer"
const opml = toOpml(json);
```

## CLI: `validate` and `convert`

```bash
npx @koona/kpin validate list.kpin other.kpin
npx @koona/kpin validate --json --schema list.kpin
npx @koona/kpin convert bookmarks.html --to kpin --out list.kpin
npx @koona/kpin convert list.kpin --to md > list.md
```

Exit status for `validate` and `convert` is `0` on success, `1` on file/validation error, and `2` on a usage error.
