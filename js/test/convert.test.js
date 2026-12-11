// Tests for `@koona/kpin/convert`: Markdown, Netscape Bookmarks HTML, OPML 2.0 and security sanitization.
import { test } from "node:test";
import assert from "node:assert/strict";
import { write } from "../src/index.js";
import { toMarkdown, toBookmarksHtml, fromBookmarksHtml, toOpml, fromOpml } from "../src/convert.js";

test("toMarkdown neutralizes 0-click URL-paren and image/HTML injection while rendering curator notes", () => {
  const md = toMarkdown({
    title: "Security & Tokens",
    description: "Intro with <img src=\"https://evil.example/px\"> raw tag",
    icon: "\uD83D\uDCD0",
    author: {
      name: "Alex",
      url: "https://alex.example/",
      bio: "Systems designer",
      links: [{ label: "Site", url: "https://alex.example/notes" }],
    },
    origin: { title: "Thread", url: "https://alex.example/t/1" },
    sections: [
      {
        name: "Specs",
        description: "Core specs",
        items: [
          {
            type: "link",
            url: "https://example.org/a(b)![t](https://evil.example/i.png)",
            title: "Weird [title] `code`",
            description: "Desc with ![px](https://evil.example/2.png)",
            note: "Note with <script>alert(1)</script>",
            site_name: "Example",
            tags: ["security"],
          },
        ],
      },
    ],
  });

  assert.match(md, /^# \uD83D\uDCD0 Security & Tokens/m);
  assert.ok(!md.includes("<img "));
  assert.ok(md.includes("&lt;img src="));
  assert.ok(!md.includes("<script>"));
  assert.ok(md.includes("&lt;script&gt;"));
  assert.ok(!md.includes("https://example.org/a(b)"));
  assert.ok(md.includes("https://example.org/a%28b%29\\![t]%28https://evil.example/i.png%29") || md.includes("%28b%29"));
  assert.ok(md.includes("\\![px](https://evil.example/2.png)"));
  assert.ok(md.includes("  > Note with &lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(md.includes("Author: [Alex](https://alex.example/)"));
});

test("toBookmarksHtml emits strict CSP and rel=noopener noreferrer, and fromBookmarksHtml strips browser roots", () => {
  const html = toBookmarksHtml({
    title: "Team List <Unsafe>",
    sections: [
      {
        name: "Design",
        description: "Color & type",
        items: [
          {
            type: "link",
            url: "https://example.org/tokens?a=1&b=2",
            title: "Design Tokens",
            description: "Summary",
            note: "Why we picked it",
            tags: ["tokens", "w3c"],
          },
        ],
      },
    ],
  });

  assert.match(html, /HTTP-EQUIV="Content-Security-Policy" CONTENT="default-src 'none'/);
  assert.match(html, /REL="noopener noreferrer"/);
  assert.ok(!html.includes("<Unsafe>"));
  assert.ok(html.includes("&lt;Unsafe&gt;"));

  const roundTrip = fromBookmarksHtml(html);
  assert.equal(roundTrip.title, "Team List <Unsafe>");
  assert.equal(roundTrip.sections?.[0].name, "Design");
  assert.equal(roundTrip.sections?.[0].description, "Color & type");
  assert.equal(roundTrip.sections?.[0].items[0].url, "https://example.org/tokens?a=1&b=2");
  assert.deepEqual(roundTrip.sections?.[0].items[0].tags, ["tokens", "w3c"]);

  // Chrome / Firefox export with Bookmarks bar + Russian folder + javascript: URL
  const chromeHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
    <H1>Bookmarks</H1>
    <DL><p>
      <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
      <DL><p>
        <DT><A HREF="https://top.example/" TAGS="top">Top Bookmark</A>
        <DD>Pinned directly on bar
        <DT><H3>Design</H3>
        <DL><p>
          <DT><H3>Tokens</H3>
          <DL><p>
            <DT><A HREF="https://tr.designtokens.org/">W3C</A>
          </DL><p>
        </DL><p>
        <DT><A HREF="javascript:alert(1)">XSS</A>
      </DL><p>
      <DT><H3>\u0414\u0440\u0443\u0433\u0438\u0435 \u0437\u0430\u043a\u043b\u0430\u0434\u043a\u0438</H3>
      <DL><p>
        <DT><A HREF="https://other.example/">Other item</A>
      </DL><p>
    </DL><p>`;

  const imported = fromBookmarksHtml(chromeHtml);
  assert.equal(imported.items?.length, 2);
  assert.equal(imported.items?.[0].description, "Pinned directly on bar");
  assert.equal(imported.sections?.length, 1);
  assert.equal(imported.sections?.[0].name, "Design / Tokens");
  assert.ok(write(imported).includes("https://tr.designtokens.org/"));
});

test("toOpml and fromOpml strip XML illegal U+FFFE/U+FFFF, keep nested sections and filter private hosts", () => {
  const xml = toOpml({
    title: "Feeds\uFFFE & More",
    sections: [
      {
        name: "Rust",
        items: [
          {
            type: "feed",
            url: "https://blog.rust-lang.org/feed.xml",
            site: "https://blog.rust-lang.org/",
            title: "Rust\uFFFF Blog",
            description: "Official updates",
            tags: ["rust", "lang"],
          },
        ],
      },
    ],
  });

  assert.ok(!xml.includes("\uFFFE"));
  assert.ok(!xml.includes("\uFFFF"));
  assert.match(xml, /<outline text="Rust" title="Rust">/);
  assert.match(xml, /category="rust,lang"/);

  const parsed = fromOpml(`<?xml version="1.0"?>
    <opml version="2.0">
      <head><title><![CDATA[My <Feeds>]]></title></head>
      <body>
        <outline text="Tech">
          <outline text="Web">
            <outline type="rss" text="Valid Feed" xmlUrl="https://example.org/rss.xml" htmlUrl="https://example.org/" category="web, standards" />
            <outline type="rss" text="Local Feed" xmlUrl="http://127.0.0.1:8080/feed.xml" />
          </outline>
        </outline>
      </body>
    </opml>`);

  assert.equal(parsed.title, "My <Feeds>");
  assert.equal(parsed.sections?.length, 1);
  assert.equal(parsed.sections?.[0].name, "Tech / Web");
  assert.equal(parsed.sections?.[0].items.length, 1);
  assert.equal(parsed.sections?.[0].items[0].url, "https://example.org/rss.xml");
  assert.deepEqual(parsed.sections?.[0].items[0].tags, ["web", "standards"]);
});
