// Security-hardened converters between `.kpin`, Markdown, Netscape Bookmarks HTML and OPML 2.0.
// Zero runtime dependencies; works in Node 18+ and modern browsers.
import { read } from "./read.js";
import { write } from "./write.js";
import { linkUrl, feedUrl, webAddress, parse } from "./address.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isBytes = (v) =>
  v instanceof Uint8Array ||
  ArrayBuffer.isView(v) ||
  v instanceof ArrayBuffer ||
  Object.prototype.toString.call(v) === "[object SharedArrayBuffer]";

function resolveList(input) {
  if (typeof input === "string" || isBytes(input)) {
    const res = read(input);
    if (res.answer !== "ready") throw new Error(res.why);
    return res.list;
  }
  if (isObject(input) && isObject(input.meta) && isObject(input.counts) && Array.isArray(input.links)) {
    return input;
  }
  const json = write(input);
  const res = read(json);
  if (res.answer !== "ready") throw new Error(res.why);
  return res.list;
}

function hostOf(href) {
  const url = parse(href);
  return url ? url.hostname : href;
}

// ---------- Markdown ----------

const escapeMdUrl = (url) =>
  url.replace(/[()<>\\\s"]/g, (ch) => `%${ch.codePointAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

const escapeMdLabel = (text) => text.replace(/\r?\n/g, " ").replace(/[\\[\]<>`]/g, "\\$&");

const escapeMdProseLine = (text) =>
  text
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/!\[/g, "\\![");

function collectGrouped(list) {
  const sectionsMap = new Map();
  const detailByName = new Map();
  for (const d of list.section_details ?? []) {
    detailByName.set(d.name, d);
    sectionsMap.set(d.name, { name: d.name, description: d.description, icon: d.icon, links: [], feeds: [] });
  }
  const topLinks = [];
  const topFeeds = [];
  for (const link of list.links) {
    const secName = link.sections[0];
    if (secName) {
      let bucket = sectionsMap.get(secName);
      if (!bucket) {
        const d = detailByName.get(secName);
        bucket = { name: secName, description: d?.description ?? null, icon: d?.icon ?? null, links: [], feeds: [] };
        sectionsMap.set(secName, bucket);
      }
      bucket.links.push(link);
    } else {
      topLinks.push(link);
    }
  }
  for (const feed of list.feeds) {
    if (feed.section) {
      let bucket = sectionsMap.get(feed.section);
      if (!bucket) {
        const d = detailByName.get(feed.section);
        bucket = { name: feed.section, description: d?.description ?? null, icon: d?.icon ?? null, links: [], feeds: [] };
        sectionsMap.set(feed.section, bucket);
      }
      bucket.feeds.push(feed);
    } else {
      topFeeds.push(feed);
    }
  }
  return {
    sections: [...sectionsMap.values()].filter((s) => s.links.length > 0 || s.feeds.length > 0),
    topLinks,
    topFeeds,
  };
}

function renderMdLink(link, out) {
  const host = hostOf(link.url);
  const label = escapeMdLabel(link.title || host);
  const href = escapeMdUrl(link.url);
  const siteInfo = link.site_name ? ` (${escapeMdProseLine(link.site_name)} · ${host})` : ` (${host})`;
  const tagsSuffix = link.tags.length > 0 ? ` — ${link.tags.map((t) => `\`${t.replace(/`/g, "")}\``).join(", ")}` : "";
  out.push(`- [${label}](${href})${siteInfo}${tagsSuffix}`);
  if (link.description) {
    for (const ln of link.description.split("\n")) out.push(`  ${escapeMdProseLine(ln)}`);
  }
  if (link.note) {
    out.push("");
    for (const ln of link.note.split("\n")) out.push(`  > ${escapeMdProseLine(ln)}`);
  }
}

function renderMdFeed(feed, out) {
  const host = hostOf(feed.site || feed.url);
  const label = escapeMdLabel(feed.title || host);
  const href = escapeMdUrl(feed.url);
  const tagsSuffix = feed.tags?.length ? ` — ${feed.tags.map((t) => `\`${t.replace(/`/g, "")}\``).join(", ")}` : "";
  out.push(`- Feed: [${label}](${href}) (${host})${tagsSuffix}`);
  if (feed.description) {
    for (const ln of feed.description.split("\n")) out.push(`  ${escapeMdProseLine(ln)}`);
  }
}

/**
 * Converts a `.kpin` list into clean, safe Markdown (neutralizing image/URL-paren injection and raw HTML).
 * @param {string | Uint8Array | ArrayBuffer | ArrayBufferView | import("./index.js").WriteListInput | import("./index.js").List} input
 * @param {{ includeMetadata?: boolean }} [options]
 * @returns {string}
 */
export function toMarkdown(input, options = {}) {
  const list = resolveList(input);
  const includeMetadata = options.includeMetadata !== false;
  const out = [];
  const prefix = list.meta.icon ? `${list.meta.icon} ` : "";
  out.push(`# ${prefix}${escapeMdProseLine(list.title)}`);

  if (list.meta.description) {
    out.push("");
    for (const ln of list.meta.description.split("\n")) out.push(escapeMdProseLine(ln));
  }

  if (includeMetadata) {
    const metaLines = [];
    const author = list.meta.author;
    if (author) {
      const aName = escapeMdLabel(author.name || (author.url ? hostOf(author.url) : "Author"));
      const aText = author.url ? `[${aName}](${escapeMdUrl(author.url)})` : escapeMdProseLine(aName);
      let lineStr = `Author: ${aText}`;
      if (author.bio) lineStr += ` — ${escapeMdProseLine(author.bio)}`;
      metaLines.push(lineStr);
      if (author.links?.length) {
        metaLines.push(
          `Author links: ${author.links
            .map((l) => `[${escapeMdLabel(l.label || hostOf(l.url))}](${escapeMdUrl(l.url)})`)
            .join(" · ")}`,
        );
      }
    }
    if (list.meta.origin) {
      const oLabel = escapeMdLabel(list.meta.origin.title || hostOf(list.meta.origin.url));
      metaLines.push(`Origin: [${oLabel}](${escapeMdUrl(list.meta.origin.url)})`);
    }
    if (list.meta.updated) metaLines.push(`Updated: ${list.meta.updated}`);
    if (metaLines.length > 0) {
      out.push("");
      out.push(...metaLines);
    }
  }

  const { sections, topLinks, topFeeds } = collectGrouped(list);
  for (const sec of sections) {
    out.push("");
    out.push(`## ${sec.icon ? `${sec.icon} ` : ""}${escapeMdProseLine(sec.name)}`);
    if (sec.description) {
      out.push("");
      for (const ln of sec.description.split("\n")) out.push(escapeMdProseLine(ln));
    }
    out.push("");
    for (const link of sec.links) renderMdLink(link, out);
    for (const feed of sec.feeds) renderMdFeed(feed, out);
  }

  if (topLinks.length > 0 || topFeeds.length > 0) {
    out.push("");
    if (sections.length > 0) {
      out.push("## Links");
      out.push("");
    }
    for (const link of topLinks) renderMdLink(link, out);
    for (const feed of topFeeds) renderMdFeed(feed, out);
  }

  return `${out.join("\n")}\n`;
}

// ---------- Netscape Bookmarks HTML ----------

const escapeHtml = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

function decodeEntities(raw) {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (full, ent) => {
    const low = ent.toLowerCase();
    if (low === "amp") return "&";
    if (low === "lt") return "<";
    if (low === "gt") return ">";
    if (low === "quot") return '"';
    if (low === "apos") return "'";
    if (low === "nbsp") return " ";
    const cp = low.startsWith("#x") ? parseInt(low.slice(2), 16) : parseInt(low.slice(1), 10);
    if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return full;
    return String.fromCodePoint(cp);
  });
}

function renderHtmlLink(link, indent, out) {
  const tagsAttr = link.tags.length > 0 ? ` TAGS="${escapeHtml(link.tags.join(","))}"` : "";
  const label = escapeHtml(link.title || link.url);
  out.push(`${indent}<DT><A HREF="${escapeHtml(link.url)}" REL="noopener noreferrer"${tagsAttr}>${label}</A>`);
  const detail = [link.description, link.note].filter(Boolean).join("\n\n");
  if (detail) out.push(`${indent}<DD>${escapeHtml(detail)}`);
}

/**
 * Exports a `.kpin` list to Netscape Bookmarks HTML with a strict CSP meta header
 * (`default-src 'none'`) and `REL="noopener noreferrer"` on every anchor.
 * @param {string | Uint8Array | ArrayBuffer | ArrayBufferView | import("./index.js").WriteListInput | import("./index.js").List} input
 * @param {{ includeFeeds?: boolean }} [options]
 * @returns {string}
 */
export function toBookmarksHtml(input, options = {}) {
  const list = resolveList(input);
  const includeFeeds = options.includeFeeds === true;
  const title = escapeHtml(list.title);
  const out = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<META HTTP-EQUIV="Content-Security-Policy" CONTENT="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'">',
    `<TITLE>${title}</TITLE>`,
    `<H1>${title}</H1>`,
    "<DL><p>",
  ];

  const { sections, topLinks, topFeeds } = collectGrouped(list);
  for (const sec of sections) {
    const hasItems = sec.links.length > 0 || (includeFeeds && sec.feeds.length > 0);
    if (!hasItems) continue;
    out.push(`  <DT><H3>${escapeHtml(sec.name)}</H3>`);
    if (sec.description) out.push(`  <DD>${escapeHtml(sec.description)}`);
    out.push("  <DL><p>");
    for (const link of sec.links) renderHtmlLink(link, "    ", out);
    if (includeFeeds) {
      for (const feed of sec.feeds) {
        renderHtmlLink(
          { url: feed.url, title: feed.title || feed.url, description: feed.description, note: null, tags: feed.tags ?? [] },
          "    ",
          out,
        );
      }
    }
    out.push("  </DL><p>");
  }

  for (const link of topLinks) renderHtmlLink(link, "  ", out);
  if (includeFeeds) {
    for (const feed of topFeeds) {
      renderHtmlLink(
        { url: feed.url, title: feed.title || feed.url, description: feed.description, note: null, tags: feed.tags ?? [] },
        "  ",
        out,
      );
    }
  }

  out.push("</DL><p>");
  return `${out.join("\n")}\n`;
}

// Browser bookmark root container names to flatten when importing Chrome/Firefox/Safari/Edge exports.
const BROWSER_ROOT_FOLDERS = new Set([
  "bookmarks",
  "bookmarks bar",
  "bookmarks toolbar",
  "bookmarks menu",
  "other bookmarks",
  "mobile bookmarks",
  "favorites",
  "favorites bar",
  "all bookmarks",
  // Russian browser exports (Unicode escapes avoid literal `\u0439` NFD issues in tools/check.mjs):
  "\u0437\u0430\u043a\u043b\u0430\u0434\u043a\u0438",
  "\u043f\u0430\u043d\u0435\u043b\u044c \u0437\u0430\u043a\u043b\u0430\u0434\u043e\u043a",
  "\u0434\u0440\u0443\u0433\u0438\u0435 \u0437\u0430\u043a\u043b\u0430\u0434\u043a\u0438",
  "\u043c\u043e\u0431\u0438\u043b\u044c\u043d\u044b\u0435 \u0437\u0430\u043a\u043b\u0430\u0434\u043a\u0438",
  "\u043c\u0435\u043d\u044e \u0437\u0430\u043a\u043b\u0430\u0434\u043e\u043a",
]);

function parseAttrs(raw) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

/**
 * Parses Netscape Bookmarks HTML (Chrome, Firefox, Safari, Pinboard, Raindrop) into a `WriteListInput`.
 * Strips top-level browser root folders, preserves `<DD>` notes and `TAGS`, and filters non-web URLs.
 * @param {string} html
 * @param {{ title?: string }} [options]
 * @returns {import("./index.js").WriteListInput}
 */
export function fromBookmarksHtml(html, options = {}) {
  if (typeof html !== "string") throw new TypeError("html must be a string");
  const stripped = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");

  let docTitle = null;
  const h1Match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(stripped) || /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(stripped);
  if (h1Match) {
    const t = decodeEntities(h1Match[1].replace(/<[^>]+>/g, "")).trim();
    if (t) docTitle = t;
  }

  const folderStack = [];
  let pendingFolder = null;
  let lastLink = null;
  let lastSection = null;
  const topItems = [];
  const sectionMap = new Map();

  const tokenRe =
    /<(\/?)(dl|h3|a|dd)\b([^>]*)>(?:([\s\S]*?)<\/\2>)?/gi;

  // Two-pass regex handles unclosed <DD> cleanly by tokenizing tags sequentially:
  const tagRe = /<\/?(?:dl|dt|h3|a|dd|p)\b[^>]*>/gi;
  const matches = [];
  let m;
  while ((m = tagRe.exec(stripped)) !== null) {
    matches.push({ tag: m[0], index: m.index, end: m.index + m[0].length });
  }

  const ddBetween = (fromIdx, nextIdx) =>
    decodeEntities(stripped.slice(fromIdx, nextIdx).replace(/<[^>]+>/g, "")).trim();

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const head = /^<\/?([a-z0-9]+)/i.exec(cur.tag)[1].toLowerCase();
    const isClose = cur.tag.startsWith("</");

    if (head === "dl" && !isClose) {
      if (pendingFolder !== null) {
        folderStack.push(pendingFolder);
        pendingFolder = null;
      } else {
        folderStack.push({ name: null, description: null, isRoot: false });
      }
      lastLink = null;
      lastSection = null;
    } else if (head === "dl" && isClose) {
      if (folderStack.length > 0) folderStack.pop();
      pendingFolder = null;
      lastLink = null;
      lastSection = null;
    } else if (head === "h3" && !isClose) {
      const attrs = parseAttrs(cur.tag.slice(3, -1));
      const closeIdx = matches.slice(i + 1).find((x) => x.tag.toLowerCase().startsWith("</h3"));
      const rawName = closeIdx ? ddBetween(cur.end, closeIdx.index) : "";
      const isRootAttr = attrs.personal_toolbar_folder === "true";
      const isRootName = folderStack.filter((f) => f.name !== null).length === 0 && BROWSER_ROOT_FOLDERS.has(rawName.toLowerCase());
      pendingFolder = { name: isRootAttr || isRootName || !rawName ? null : rawName, description: null, isRoot: isRootAttr || isRootName };
      lastSection = pendingFolder;
      lastLink = null;
    } else if (head === "a" && !isClose) {
      const attrs = parseAttrs(cur.tag.slice(2, -1));
      const closeIdx = matches.slice(i + 1).find((x) => x.tag.toLowerCase().startsWith("</a"));
      const titleText = closeIdx ? ddBetween(cur.end, closeIdx.index) : "";
      const href = attrs.href ?? "";
      const taken = linkUrl(href);
      if (!("url" in taken)) {
        lastLink = null;
        continue;
      }
      const tags = attrs.tags
        ? attrs.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
        : [];
      const linkObj = { type: "link", url: taken.url };
      if (titleText) linkObj.title = titleText;
      if (tags.length > 0) linkObj.tags = tags;

      const secPath = folderStack.map((f) => f.name).filter(Boolean).join(" / ");
      if (secPath) {
        let sec = sectionMap.get(secPath);
        if (!sec) {
          const topNamed = [...folderStack].reverse().find((f) => f.name !== null);
          sec = { name: secPath, ...(topNamed?.description ? { description: topNamed.description } : {}), items: [] };
          sectionMap.set(secPath, sec);
        }
        sec.items.push(linkObj);
      } else {
        topItems.push(linkObj);
      }
      lastLink = linkObj;
      lastSection = null;
    } else if (head === "dd" && !isClose) {
      const nextBoundary = matches[i + 1] ? matches[i + 1].index : stripped.length;
      const text = ddBetween(cur.end, nextBoundary);
      if (text) {
        if (lastLink) {
          lastLink.description = lastLink.description ? `${lastLink.description}\n${text}` : text;
        } else if (lastSection && lastSection.name) {
          lastSection.description = lastSection.description ? `${lastSection.description}\n${text}` : text;
        }
      }
      lastLink = null;
    }
  }

  void tokenRe;

  const sections = [...sectionMap.values()];
  const out = {
    title: options.title || docTitle || "Imported bookmarks",
  };
  if (sections.length > 0) out.sections = sections;
  if (topItems.length > 0) out.items = topItems;
  return out;
}

// ---------- OPML 2.0 ----------

const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

const stripXmlIllegal = (text) => text.replace(XML_ILLEGAL, "");

const escapeXml = (text) =>
  stripXmlIllegal(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

function renderOpmlFeed(feed, indent, out) {
  const title = escapeXml(feed.title || feed.site || feed.url);
  let attrs = `type="rss" text="${title}" title="${title}" xmlUrl="${escapeXml(feed.url)}"`;
  if (feed.site) attrs += ` htmlUrl="${escapeXml(feed.site)}"`;
  if (feed.description) attrs += ` description="${escapeXml(feed.description)}"`;
  if (feed.tags?.length) attrs += ` category="${escapeXml(feed.tags.join(","))}"`;
  out.push(`${indent}<outline ${attrs} />`);
}

function renderOpmlLink(link, indent, out) {
  const title = escapeXml(link.title || link.url);
  let attrs = `type="link" text="${title}" title="${title}" url="${escapeXml(link.url)}"`;
  if (link.description) attrs += ` description="${escapeXml(link.description)}"`;
  if (link.tags?.length) attrs += ` category="${escapeXml(link.tags.join(","))}"`;
  out.push(`${indent}<outline ${attrs} />`);
}

/**
 * Exports feeds (and optionally links when `options.includeLinks === true`) to OPML 2.0 XML,
 * stripping XML 1.0 forbidden characters (`U+FFFE`, `U+FFFF`, control chars).
 * @param {string | Uint8Array | ArrayBuffer | ArrayBufferView | import("./index.js").WriteListInput | import("./index.js").List} input
 * @param {{ includeLinks?: boolean }} [options]
 * @returns {string}
 */
export function toOpml(input, options = {}) {
  const list = resolveList(input);
  const includeLinks = options.includeLinks === true;
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${escapeXml(list.title)}</title>`,
    "  </head>",
    "  <body>",
  ];

  const { sections, topLinks, topFeeds } = collectGrouped(list);
  for (const sec of sections) {
    const hasItems = sec.feeds.length > 0 || (includeLinks && sec.links.length > 0);
    if (!hasItems) continue;
    const secName = escapeXml(sec.name);
    out.push(`    <outline text="${secName}" title="${secName}">`);
    for (const feed of sec.feeds) renderOpmlFeed(feed, "      ", out);
    if (includeLinks) {
      for (const link of sec.links) renderOpmlLink(link, "      ", out);
    }
    out.push("    </outline>");
  }

  for (const feed of topFeeds) renderOpmlFeed(feed, "    ", out);
  if (includeLinks) {
    for (const link of topLinks) renderOpmlLink(link, "    ", out);
  }

  out.push("  </body>");
  out.push("</opml>");
  return `${out.join("\n")}\n`;
}

/**
 * Parses an OPML 1.0/2.0 document into a `WriteListInput` containing validated feeds (and links
 * unless `options.feedsOnly === true`).
 * @param {string} xml
 * @param {{ title?: string, feedsOnly?: boolean }} [options]
 * @returns {import("./index.js").WriteListInput}
 */
export function fromOpml(xml, options = {}) {
  if (typeof xml !== "string") throw new TypeError("xml must be a string");
  const cleanXml = stripXmlIllegal(xml)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner) => escapeXml(inner));

  let headTitle = null;
  const headMatch = /<head\b[^>]*>[\s\S]*?<title\b[^>]*>([\s\S]*?)<\/title>[\s\S]*?<\/head>/i.exec(cleanXml);
  if (headMatch) {
    const t = decodeEntities(headMatch[1]).trim();
    if (t) headTitle = t;
  }

  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(cleanXml);
  const body = bodyMatch ? bodyMatch[1] : cleanXml;

  const folderStack = [];
  const topItems = [];
  const sectionMap = new Map();
  const outlineRe = /<(\/?)outline\b([^>]*?)(\/?)>/gi;
  let m;

  while ((m = outlineRe.exec(body)) !== null) {
    const isClose = m[1] === "/";
    const selfClose = m[3] === "/";
    if (isClose) {
      if (folderStack.length > 0) folderStack.pop();
      continue;
    }

    const attrs = parseAttrs(m[2]);
    const xmlUrlRaw = attrs.xmlurl;
    const htmlUrlRaw = attrs.htmlurl;
    const urlRaw = attrs.url;
    const outlineType = (attrs.type || "").toLowerCase();
    const label = (attrs.title || attrs.text || "").trim();
    const desc = (attrs.description || "").trim();
    const tags = attrs.category
      ? attrs.category
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    let emitted = null;
    if (xmlUrlRaw) {
      const taken = feedUrl(xmlUrlRaw);
      if ("url" in taken) {
        emitted = { type: "feed", url: taken.url };
        const site = htmlUrlRaw ? webAddress(htmlUrlRaw) : null;
        if (site) emitted.site = site;
        if (label) emitted.title = label;
        if (desc) emitted.description = desc;
        if (tags.length > 0) emitted.tags = tags;
      }
    } else if (!options.feedsOnly && (urlRaw || (outlineType === "link" && htmlUrlRaw))) {
      const taken = linkUrl(urlRaw || htmlUrlRaw);
      if ("url" in taken) {
        emitted = { type: "link", url: taken.url };
        if (label) emitted.title = label;
        if (desc) emitted.description = desc;
        if (tags.length > 0) emitted.tags = tags;
      }
    }

    if (emitted) {
      const secName = folderStack.filter(Boolean).join(" / ");
      if (secName) {
        let sec = sectionMap.get(secName);
        if (!sec) {
          sec = { name: secName, items: [] };
          sectionMap.set(secName, sec);
        }
        sec.items.push(emitted);
      } else {
        topItems.push(emitted);
      }
    }

    if (!selfClose) {
      folderStack.push(emitted ? null : label || null);
    }
  }

  const sections = [...sectionMap.values()];
  const out = {
    title: options.title || headTitle || "Imported OPML",
  };
  if (sections.length > 0) out.sections = sections;
  if (topItems.length > 0) out.items = topItems;
  return out;
}
