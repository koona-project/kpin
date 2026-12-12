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

test("convert review regressions: backslash+image bypass, ReDoS bounds, quoted >, tag fencing, co-authors & section descriptions", () => {
  // 1. Backslash before ![ must not allow 0-click Markdown image injection
  const md = toMarkdown({
    title: "Esc\\![img](https://evil.example/px.png)",
    author: { name: "<script>alert(1)</script>" },
    authors: [{ name: "CoAuthor", url: "https://co.example/", bio: "B" }],
    section_details: undefined,
    sections: [
      {
        name: "Tools",
        description: "First tools description",
        items: [{ type: "link", url: "https://a.example/", tags: ["`", "a`b"] }],
      },
      {
        name: "Tools",
        items: [{ type: "link", url: "https://b.example/" }],
      },
    ],
  });
  assert.ok(md.includes("\\\\\\![img](https://evil.example/px.png)"), md);
  // Nameless-URL author should not be double-escaped
  assert.ok(md.includes("Author: &lt;script&gt;alert(1)&lt;/script&gt;\n"), md);
  assert.ok(!md.includes("\\&lt;script"), md);
  // Backtick fencing per CommonMark
  assert.ok(md.includes("`` ` ``"), md);
  assert.ok(md.includes("``a`b``"), md);
  // 1.1 co-authors preserved
  assert.ok(md.includes("Authors: [CoAuthor](https://co.example/) — B"), md);
  // Duplicate section name does not overwrite first section's description
  assert.ok(md.includes("First tools description"), md);

  // 2. OPML preserves section description and handles quoted '>' cleanly + rejects cubic ReDoS fast
  const opml = toOpml({
    title: "Feeds",
    sections: [{ name: "Sec", description: "Sec desc", items: [{ type: "feed", url: "https://ex.org/rss.xml" }] }],
  });
  assert.match(opml, /description="Sec desc"/);
  const parsedOpml = fromOpml(
    `<opml version="2.0"><head><title>T</title></head><body><outline text="A"><outline text="F > 1" xmlUrl="https://ex.org/1.xml"/><outline text="F2" xmlUrl="https://ex.org/2.xml"/></outline></body></opml>`,
  );
  assert.equal(parsedOpml.sections?.[0].name, "A");
  assert.equal(parsedOpml.sections?.[0].items.length, 2);

  const t0 = performance.now();
  fromOpml("<head><title></title>".repeat(500));
  fromBookmarksHtml("<script>".repeat(500) + "<A HREF=\"https://x.example/\">X</A></script >");
  assert.ok(performance.now() - t0 < 250, "pathological inputs should finish linearly");

  // 3. </script > whitespace bypass, '>' inside attributes, <p> inside <DD>
  const html = fromBookmarksHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
    <script><A HREF="https://evil.example/">Bad</A></script >
    <DL><p>
      <DT><A TITLE="a > b" HREF="https://good.example/">Safe</A>
      <DD>Para 1<p>Para 2
      <DD>Para 3
    </DL><p>`);
  assert.equal(html.items?.length, 1);
  assert.equal(html.items?.[0].url, "https://good.example/");
  assert.match(html.items?.[0].description ?? "", /Para 1\nPara 2\nPara 3/);

  // 4. Prose '<', self-closing <script/>, and unclosed OPML <!-- comment
  const proseHtml = fromBookmarksHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
    <script src="x.js"/>
    <DL><p>
      <DT><A HREF="https://cmp.example/">a &lt; b and 1 < 2 and 3 > 2</A>
      <DD>Check a < b and c > d
    </DL>`);
  assert.equal(proseHtml.items?.length, 1);
  assert.equal(proseHtml.items?.[0].title, "a < b and 1 < 2 and 3 > 2");
  assert.equal(proseHtml.items?.[0].description, "Check a < b and c > d");

  const unclosedCommentOpml = fromOpml(
    `<opml version="2.0"><body><outline text="OK" xmlUrl="https://ok.example/rss.xml"/><!-- <outline xmlUrl="https://evil.example/rss.xml"/></body></opml>`,
  );
  assert.deepEqual(
    unclosedCommentOpml.items?.map((i) => i.url),
    ["https://ok.example/rss.xml"],
  );
});
