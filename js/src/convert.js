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
    .replace(/\\/g, "\\\\")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/!\[/g, "\\![");

function renderMdTag(tag) {
  let maxRun = 0;
  let cur = 0;
  for (const ch of tag) {
    if (ch === "`") {
      cur++;
      if (cur > maxRun) maxRun = cur;
    } else {
      cur = 0;
    }
  }
  const fence = "`".repeat(maxRun + 1);
  const pad = tag.startsWith("`") || tag.endsWith("`") ? " " : "";
  return `${fence}${pad}${tag}${pad}${fence}`;
}

function collectGrouped(list) {
  const sectionsMap = new Map();
  const detailByName = new Map();
  for (const d of list.section_details ?? []) {
    if (!detailByName.has(d.name)) detailByName.set(d.name, d);
    if (!sectionsMap.has(d.name)) {
      sectionsMap.set(d.name, { name: d.name, description: d.description, icon: d.icon, links: [], feeds: [] });
    }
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
  const tagsSuffix = link.tags.length > 0 ? ` — ${link.tags.map(renderMdTag).join(", ")}` : "";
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
  const tagsSuffix = feed.tags?.length ? ` — ${feed.tags.map(renderMdTag).join(", ")}` : "";
  out.push(`- Feed: [${label}](${href}) (${host})${tagsSuffix}`);
  if (feed.description) {
    for (const ln of feed.description.split("\n")) out.push(`  ${escapeMdProseLine(ln)}`);
  }
}

function formatAuthorRef(author) {
  if (author.url) {
    const label = escapeMdLabel(author.name || hostOf(author.url));
    return `[${label}](${escapeMdUrl(author.url)})`;
  }
  return escapeMdProseLine((author.name || "Author").replace(/\r?\n/g, " "));
}

/**
 * Converts a `.kpin` list into clean, safe Markdown (neutralizing image/URL-paren injection and raw HTML).
 * @param {import("./convert.js").ConvertInput} input
 * @param {import("./convert.js").MarkdownOptions} [options]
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
      let lineStr = `Author: ${formatAuthorRef(author)}`;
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
    if (list.meta.authors?.length) {
      const coAuthors = list.meta.authors.map((a) => {
        let entry = formatAuthorRef(a);
        if (a.bio) entry += ` — ${escapeMdProseLine(a.bio)}`;
        if (a.links?.length) {
          entry += ` (${a.links.map((l) => `[${escapeMdLabel(l.label || hostOf(l.url))}](${escapeMdUrl(l.url)})`).join(" · ")})`;
        }
        return entry;
      });
      metaLines.push(`Authors: ${coAuthors.join(", ")}`);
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

function findTagEnd(str, start) {
  let quote = 0;
  let slashIdx = -1;
  for (let i = start; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    if (quote) {
      if (ch === quote) {
        quote = 0;
        slashIdx = -1;
      }
    } else if (ch === 34 || ch === 39) {
      quote = ch;
      slashIdx = -1;
    } else if (ch === 62) {
      return { end: i, slashIdx };
    } else if (ch === 47) {
      slashIdx = i;
    } else if (ch !== 32 && ch !== 9 && ch !== 10 && ch !== 13) {
      slashIdx = -1;
    }
  }
  return null;
}

function stripDelimited(str, openTok, closeTok, transform) {
  let out = "";
  let pos = 0;
  while (pos < str.length) {
    const start = str.indexOf(openTok, pos);
    if (start < 0) {
      out += str.slice(pos);
      break;
    }
    out += str.slice(pos, start);
    const end = str.indexOf(closeTok, start + openTok.length);
    if (end < 0) {
      if (transform) out += transform(str.slice(start + openTok.length));
      break;
    }
    if (transform) out += transform(str.slice(start + openTok.length, end));
    pos = end + closeTok.length;
  }
  return out;
}

function stripIgnoredHtml(html) {
  const openRe = /<(script|style)(?=[\s/>])/gi;
  let out = "";
  let pos = 0;
  let m;
  while ((m = openRe.exec(html)) !== null) {
    if (m.index < pos) continue;
    out += html.slice(pos, m.index);
    const open = findTagEnd(html, m.index + m[0].length);
    if (!open) {
      pos = html.length;
      break;
    }
    if (open.slashIdx >= 0) {
      pos = open.end + 1;
      openRe.lastIndex = pos;
      continue;
    }
    const closeRe = m[1].toLowerCase() === "script" ? /<\/script\s*>/gi : /<\/style\s*>/gi;
    closeRe.lastIndex = open.end + 1;
    const closeMatch = closeRe.exec(html);
    if (!closeMatch) {
      pos = html.length;
      break;
    }
    pos = closeMatch.index + closeMatch[0].length;
    openRe.lastIndex = pos;
  }
  out += html.slice(pos);
  return out;
}

function stripTagsLinear(raw, breakOnPara = false) {
  let out = "";
  let pos = 0;
  while (pos < raw.length) {
    const lt = raw.indexOf("<", pos);
    if (lt < 0) {
      out += raw.slice(pos);
      break;
    }
    out += raw.slice(pos, lt);
    if (lt + 1 >= raw.length || !/[A-Za-z/!?]/.test(raw[lt + 1])) {
      out += "<";
      pos = lt + 1;
      continue;
    }
    const open = findTagEnd(raw, lt + 1);
    if (!open) {
      out += raw.slice(lt);
      break;
    }
    if (breakOnPara) {
      const inner = raw.slice(lt + 1, open.end).trimStart();
      if (/^(?:br|\/?p)(?=[\s/>]|$)/i.test(inner)) out += "\n";
    }
    pos = open.end + 1;
  }
  return out;
}

function extractSimpleTagText(html, tagName) {
  const openRe = new RegExp(`<${tagName}(?=[\\s/>])`, "gi");
  const closeRe = new RegExp(`<\\/${tagName}\\s*>`, "gi");
  const m = openRe.exec(html);
  if (!m) return null;
  const open = findTagEnd(html, m.index + m[0].length);
  if (!open || open.slashIdx >= 0) return null;
  closeRe.lastIndex = open.end + 1;
  const closeMatch = closeRe.exec(html);
  if (!closeMatch) return null;
  const text = decodeEntities(stripTagsLinear(html.slice(open.end + 1, closeMatch.index))).trim();
  return text || null;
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
  const stripped = stripIgnoredHtml(html);

  const docTitle = extractSimpleTagText(stripped, "title") ?? extractSimpleTagText(stripped, "h1");

  const folderStack = [];
  let pendingFolder = null;
  let lastLink = null;
  let lastSection = null;
  const topItems = [];
  const sectionMap = new Map();

  // Linear quote-aware tokenizer handles literal `>` in attributes and unclosed `<DD>` cleanly.
  const tagRe = /<\/?(dl|dt|h3|a|dd)(?=[\s/>])/gi;
  const matches = [];
  let m;
  while ((m = tagRe.exec(stripped)) !== null) {
    const open = findTagEnd(stripped, m.index + m[0].length);
    if (!open) break;
    matches.push({
      head: m[1].toLowerCase(),
      isClose: stripped.charCodeAt(m.index + 1) === 47,
      attrsRaw: stripped.slice(m.index + m[0].length, open.end),
      index: m.index,
      end: open.end + 1,
    });
    tagRe.lastIndex = open.end + 1;
  }

  const ddBetween = (fromIdx, nextIdx) =>
    decodeEntities(stripTagsLinear(stripped.slice(fromIdx, nextIdx), true)).trim();

  const findClosing = (fromPos, tagName) => {
    for (let j = fromPos + 1; j < matches.length; j++) {
      const cand = matches[j];
      if (cand.isClose && cand.head === tagName) return cand;
      if (cand.head === "dl" || cand.head === "dt" || cand.head === "dd" || cand.head === "h3" || cand.head === "a") break;
    }
    return null;
  };

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const { head, isClose } = cur;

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
    } else if (head === "dt" && !isClose) {
      lastLink = null;
      lastSection = null;
    } else if (head === "h3" && !isClose) {
      const attrs = parseAttrs(cur.attrsRaw);
      const closeMatch = findClosing(i, "h3");
      const rawName = closeMatch ? ddBetween(cur.end, closeMatch.index) : "";
      const isRootAttr = attrs.personal_toolbar_folder === "true";
      const isRootName = folderStack.filter((f) => f.name !== null).length === 0 && BROWSER_ROOT_FOLDERS.has(rawName.toLowerCase());
      pendingFolder = { name: isRootAttr || isRootName || !rawName ? null : rawName, description: null, isRoot: isRootAttr || isRootName };
      lastSection = pendingFolder;
      lastLink = null;
    } else if (head === "a" && !isClose) {
      const attrs = parseAttrs(cur.attrsRaw);
      const closeMatch = findClosing(i, "a");
      const titleText = closeMatch ? ddBetween(cur.end, closeMatch.index) : "";
      const href = attrs.href ?? "";
      const taken = linkUrl(href);
      if (!("url" in taken)) {
        lastLink = null;
        lastSection = null;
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
    }
  }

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
    const secDesc = sec.description ? ` description="${escapeXml(sec.description)}"` : "";
    out.push(`    <outline text="${secName}" title="${secName}"${secDesc}>`);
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

function extractOpmlHeadTitle(cleanXml) {
  const headOpen = /<head(?=[\s/>])/i.exec(cleanXml);
  if (!headOpen) return null;
  const open = findTagEnd(cleanXml, headOpen.index + headOpen[0].length);
  if (!open || open.slashIdx >= 0) return null;
  const headCloseRe = /<\/head\s*>/gi;
  headCloseRe.lastIndex = open.end + 1;
  const headClose = headCloseRe.exec(cleanXml);
  if (!headClose) return null;
  return extractSimpleTagText(cleanXml.slice(open.end + 1, headClose.index), "title");
}

function extractOpmlBody(cleanXml) {
  const bodyOpen = /<body(?=[\s/>])/i.exec(cleanXml);
  if (!bodyOpen) return cleanXml;
  const open = findTagEnd(cleanXml, bodyOpen.index + bodyOpen[0].length);
  if (!open || open.slashIdx >= 0) return cleanXml;
  const bodyCloseRe = /<\/body\s*>/gi;
  bodyCloseRe.lastIndex = open.end + 1;
  const bodyClose = bodyCloseRe.exec(cleanXml);
  return bodyClose ? cleanXml.slice(open.end + 1, bodyClose.index) : cleanXml.slice(open.end + 1);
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
  const withoutCdata = stripDelimited(stripXmlIllegal(xml), "<![CDATA[", "]]>", (inner) => escapeXml(inner));
  const cleanXml = stripDelimited(withoutCdata, "<!--", "-->");

  const headTitle = extractOpmlHeadTitle(cleanXml);
  const body = extractOpmlBody(cleanXml);

  const folderStack = [];
  const topItems = [];
  const sectionMap = new Map();
  const outlineRe = /<(\/?)outline(?=[\s/>])/gi;
  let m;

  while ((m = outlineRe.exec(body)) !== null) {
    const isClose = m[1] === "/";
    const open = findTagEnd(body, m.index + m[0].length);
    if (!open) break;
    const selfClose = open.slashIdx >= 0;
    const rawAttrs = selfClose ? body.slice(m.index + m[0].length, open.slashIdx) : body.slice(m.index + m[0].length, open.end);
    outlineRe.lastIndex = open.end + 1;

    if (isClose) {
      if (folderStack.length > 0) folderStack.pop();
      continue;
    }

    const attrs = parseAttrs(rawAttrs);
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
      const secName = folderStack.map((f) => f.name).filter(Boolean).join(" / ");
      if (secName) {
        let sec = sectionMap.get(secName);
        if (!sec) {
          const topNamed = [...folderStack].reverse().find((f) => f.name !== null);
          sec = { name: secName, ...(topNamed?.description ? { description: topNamed.description } : {}), items: [] };
          sectionMap.set(secName, sec);
        }
        sec.items.push(emitted);
      } else {
        topItems.push(emitted);
      }
    }

    if (!selfClose) {
      folderStack.push(emitted ? { name: null, description: null } : { name: label || null, description: desc || null });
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
