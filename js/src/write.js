// Writer and slug helper for `.kpin` 1.x files: NFC/whitespace hygiene, credential
// stripping, deduplication, dynamic 1.0/1.1 version selection and strict limit checks.
import {
  line,
  description,
  tag,
  emojiIcon,
  cleanForWrite,
  stripLoneSurrogates,
  TITLE_LEN,
  ITEM_TITLE_LEN,
  DESCRIPTION_LEN,
  BIO_LEN,
  AUTHOR_LINK_LABEL_LEN,
  SITE_NAME_LEN,
  LICENSE_LEN,
  GENERATOR_LEN,
} from "./text.js";
import { linkUrl, feedUrl, webAddress, selfUrl, repeatKey, utf8Length } from "./address.js";
import {
  MAX_BYTES,
  MAX_ITEMS,
  MAX_SECTIONS,
  TAGS_PER_ITEM,
  AUTHOR_LINKS_MAX,
  MAX_AUTHORS,
  slug as validSlug,
  language as validLanguage,
  date as validDate,
} from "./read.js";

const SECTION_LEN = 120;
const AUTHOR_LEN = 120;
const SCHEMA_URL = "https://koona.app/pin/schema/list-1.json";

const CYRILLIC = {
  "\u0430": "a", "\u0431": "b", "\u0432": "v", "\u0433": "g", "\u0434": "d", "\u0435": "e",
  "\u0451": "yo", "\u0436": "zh", "\u0437": "z", "\u0438": "i", "\u0439": "y", "\u043a": "k",
  "\u043b": "l", "\u043c": "m", "\u043d": "n", "\u043e": "o", "\u043f": "p", "\u0440": "r",
  "\u0441": "s", "\u0442": "t", "\u0443": "u", "\u0444": "f", "\u0445": "kh", "\u0446": "ts",
  "\u0447": "ch", "\u0448": "sh", "\u0449": "shch", "\u044a": "", "\u044b": "y", "\u044c": "",
  "\u044d": "e", "\u044e": "yu", "\u044f": "ya",
  "\u0454": "ye", "\u0456": "i", "\u0457": "yi", "\u0491": "g", "\u045e": "u",
  "\u0452": "dj", "\u0458": "j", "\u0459": "lj", "\u045a": "nj", "\u045b": "c", "\u045f": "dz",
};

/**
 * Error thrown by {@link write} and {@link buildDocument} when a list violates required fields or format limits.
 */
export class KpinWriteError extends Error {
  /**
   * @param {"invalid_title" | "empty" | "too_big" | "too_many_sections" | "too_many_items"} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "KpinWriteError";
    this.code = code;
  }
}

/**
 * Turns any human title (Latin, diacritics or Cyrillic) into a valid `.kpin` `id` slug
 * (`^[a-z0-9][a-z0-9-]{0,63}$`), or `null` when nothing usable remains.
 * @param {string} raw
 * @returns {string | null}
 */
export function slugify(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = line(raw.normalize("NFC"), 512);
  if (cleaned === null) return null;
  let out = "";
  for (const ch of cleaned.toLowerCase()) {
    out += Object.prototype.hasOwnProperty.call(CYRILLIC, ch) ? CYRILLIC[ch] : ch;
  }
  const ascii = out
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  return validSlug(ascii);
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Passes URL inputs through without NFC/tab rewriting, rejecting unpaired UTF-16 surrogates. */
function cleanUrlInput(raw) {
  if (typeof raw !== "string") return null;
  return stripLoneSurrogates(raw) === raw ? raw : null;
}

function cleanLineField(raw, max) {
  if (typeof raw !== "string") return null;
  return line(cleanForWrite(raw), max);
}

function cleanDescField(raw, max = DESCRIPTION_LEN) {
  if (typeof raw !== "string") return null;
  return description(cleanForWrite(raw), max);
}

function cleanTagsList(rawTags) {
  const tags = [];
  if (!Array.isArray(rawTags)) return tags;
  for (const raw of rawTags) {
    if (typeof raw !== "string") continue;
    const cleaned = tag(cleanForWrite(raw));
    if (cleaned !== null && !tags.includes(cleaned) && tags.length < TAGS_PER_ITEM) tags.push(cleaned);
  }
  return tags;
}

function mergeTagsList(target, incoming) {
  for (const t of incoming) {
    if (target.length >= TAGS_PER_ITEM) break;
    if (!target.includes(t)) target.push(t);
  }
}

function normalizeAuthor(raw, at, allowV11, warnings) {
  if (!isObject(raw)) return null;
  const name = cleanLineField(raw.name, AUTHOR_LEN);
  const rawUrl = cleanUrlInput(raw.url);
  const url = rawUrl !== null ? webAddress(rawUrl) : null;
  if (typeof raw.url === "string" && raw.url.trim() !== "" && url === null) {
    warnings.push({ at, reason: "invalid", url: stripLoneSurrogates(raw.url) });
  }
  const bio = allowV11 ? cleanLineField(raw.bio, BIO_LEN) : null;
  const links = [];
  const seen = new Set();
  if (allowV11 && Array.isArray(raw.links)) {
    raw.links.forEach((entry, k) => {
      if (!isObject(entry)) return;
      const rawHref = cleanUrlInput(entry.url);
      const href = rawHref !== null ? webAddress(rawHref) : null;
      if (href === null) {
        if (typeof entry.url === "string") warnings.push({ at: `${at}.links[${k}]`, reason: "invalid", url: stripLoneSurrogates(entry.url) });
        return;
      }
      const key = repeatKey(href) ?? href;
      if (seen.has(key) || links.length >= AUTHOR_LINKS_MAX) return;
      seen.add(key);
      const label = cleanLineField(entry.label, AUTHOR_LINK_LABEL_LEN);
      links.push(label !== null ? { label, url: href } : { url: href });
    });
  }
  const out = {};
  if (name !== null) out.name = name;
  if (url !== null) out.url = url;
  if (bio !== null) out.bio = bio;
  if (links.length > 0) out.links = links;
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeOrigin(raw, warnings) {
  if (!isObject(raw)) return null;
  const rawUrl = cleanUrlInput(raw.url);
  const url = rawUrl !== null ? webAddress(rawUrl) : null;
  if (url === null) {
    if (typeof raw.url === "string") warnings.push({ at: "origin", reason: "invalid", url: stripLoneSurrogates(raw.url) });
    return null;
  }
  const title = cleanLineField(raw.title, TITLE_LEN);
  return title !== null ? { title, url } : { url };
}

function normalizeLink(item, seenLinks, at, allowV11, warnings) {
  const rawUrl = isObject(item) ? cleanUrlInput(item.url) : null;
  if (rawUrl === null) {
    warnings.push({ at, reason: "invalid" });
    return null;
  }
  const taken = linkUrl(rawUrl);
  if ("skip" in taken) {
    warnings.push({ at, reason: taken.skip, url: rawUrl });
    return null;
  }
  const tags = cleanTagsList(item.tags);
  const key = repeatKey(taken.url) ?? taken.url;
  const existing = seenLinks.get(key);
  if (existing !== undefined) {
    if (tags.length > 0) {
      if (!existing.tags) existing.tags = [];
      mergeTagsList(existing.tags, tags);
    }
    warnings.push({ at, reason: "repeated", url: taken.url });
    return null;
  }
  const link = { type: "link", url: taken.url };
  const title = cleanLineField(item.title, ITEM_TITLE_LEN);
  const desc = cleanDescField(item.description);
  const note = allowV11 ? cleanDescField(item.note) : null;
  const siteName = allowV11 ? cleanLineField(item.site_name, SITE_NAME_LEN) : null;
  if (title !== null) link.title = title;
  if (desc !== null) link.description = desc;
  if (note !== null) link.note = note;
  if (siteName !== null) link.site_name = siteName;
  if (tags.length > 0) link.tags = tags;
  seenLinks.set(key, link);
  return link;
}

function normalizeFeed(item, seenFeeds, at, allowV11, warnings) {
  const rawUrl = isObject(item) ? cleanUrlInput(item.url) : null;
  if (rawUrl === null) {
    warnings.push({ at, reason: "invalid" });
    return null;
  }
  const taken = feedUrl(rawUrl);
  if ("skip" in taken) {
    warnings.push({ at, reason: taken.skip, url: rawUrl });
    return null;
  }
  const tags = allowV11 ? cleanTagsList(item.tags) : [];
  const existing = seenFeeds.get(taken.url);
  if (existing !== undefined) {
    if (allowV11 && tags.length > 0) {
      if (!existing.tags) existing.tags = [];
      mergeTagsList(existing.tags, tags);
    }
    warnings.push({ at, reason: "repeated", url: taken.url });
    return null;
  }
  const feed = { type: "feed", url: taken.url };
  const rawSite = cleanUrlInput(item.site);
  const site = rawSite !== null ? webAddress(rawSite) : null;
  const title = cleanLineField(item.title, ITEM_TITLE_LEN);
  const desc = allowV11 ? cleanDescField(item.description) : null;
  if (site !== null) feed.site = site;
  if (title !== null) feed.title = title;
  if (desc !== null) feed.description = desc;
  if (tags.length > 0) feed.tags = tags;
  seenFeeds.set(taken.url, feed);
  return feed;
}

/**
 * Validates, cleans, deduplicates and builds a canonical `.kpin` JSON object and string.
 * Supports both writer inputs (`sections`, `items`) and `read().list` outputs (`meta`, `links`, `feeds`).
 * @param {import("./index.js").WriteListInput | import("./index.js").List} input
 * @param {import("./index.js").WriteOptions} [options]
 * @returns {import("./index.js").BuiltDocument}
 */
export function buildDocument(input, options = {}) {
  if (!isObject(input)) throw new KpinWriteError("invalid_title", "input must be an object");
  const mode = options.version ?? "auto";
  const allowV11 = mode !== "1.0";
  const meta = isObject(input.meta) ? input.meta : null;
  const warnings = [];

  const title = cleanLineField(input.title, TITLE_LEN);
  if (title === null) throw new KpinWriteError("invalid_title", "title is required and must contain a visible character");

  const getField = (key) => (input[key] !== undefined ? input[key] : meta ? meta[key] : undefined);

  const generator = cleanLineField(options.generator ?? getField("generator"), GENERATOR_LEN);
  const rawId = getField("id");
  const id = typeof rawId === "string" ? validSlug(cleanLineField(rawId, 64) ?? "") : null;
  if (typeof rawId === "string" && rawId.trim() !== "" && id === null) {
    warnings.push({ at: "id", reason: "invalid" });
  }
  const desc = cleanDescField(getField("description"));
  const icon = allowV11 ? emojiIcon(getField("icon")) : null;
  const author = normalizeAuthor(getField("author"), "author", allowV11, warnings);
  const authors = [];
  const rawAuthors = getField("authors");
  if (allowV11 && Array.isArray(rawAuthors)) {
    rawAuthors.forEach((entry, i) => {
      if (authors.length >= MAX_AUTHORS) return;
      const parsed = normalizeAuthor(entry, `authors[${i}]`, true, warnings);
      if (parsed !== null) authors.push(parsed);
    });
  }
  const license = cleanLineField(getField("license"), LICENSE_LEN);
  const rawLang = cleanLineField(getField("language"), 64);
  const lang = rawLang !== null ? validLanguage(rawLang) : null;
  if (rawLang !== null && lang === null) warnings.push({ at: "language", reason: "invalid" });
  const rawUpdated = cleanLineField(getField("updated"), 32);
  const updated = rawUpdated !== null ? validDate(rawUpdated) : null;
  if (rawUpdated !== null && updated === null) warnings.push({ at: "updated", reason: "invalid" });
  const rawHomepage = getField("homepage");
  const cleanHomepage = cleanUrlInput(rawHomepage);
  const homepage = cleanHomepage !== null ? webAddress(cleanHomepage) : null;
  if (typeof rawHomepage === "string" && rawHomepage.trim() !== "" && homepage === null) {
    warnings.push({ at: "homepage", reason: "invalid", url: stripLoneSurrogates(rawHomepage) });
  }
  const origin = allowV11 ? normalizeOrigin(getField("origin"), warnings) : null;
  const rawSelfUrl = getField("self_url");
  const cleanSelfUrl = allowV11 ? cleanUrlInput(rawSelfUrl) : null;
  const self_url = cleanSelfUrl !== null ? selfUrl(cleanSelfUrl) : null;
  if (allowV11 && typeof rawSelfUrl === "string" && rawSelfUrl.trim() !== "" && self_url === null) {
    warnings.push({ at: "self_url", reason: "invalid", url: stripLoneSurrogates(rawSelfUrl) });
  }

  const sectionMap = new Map();
  const topItems = [];
  const seenLinks = new Map();
  const seenFeeds = new Map();

  function ensureSection(name, rawDesc, rawIcon) {
    let sec = sectionMap.get(name);
    if (!sec) {
      sec = {
        name,
        description: allowV11 ? cleanDescField(rawDesc) : null,
        icon: allowV11 ? emojiIcon(rawIcon) : null,
        items: [],
      };
      sectionMap.set(name, sec);
    }
    return sec;
  }

  function pushItem(targetArray, item, at) {
    if (!isObject(item)) {
      warnings.push({ at, reason: "invalid" });
      return;
    }
    const kind = item.type ?? ("sections" in item || !("site" in item) ? "link" : "feed");
    if (kind === "link") {
      const normalized = normalizeLink(item, seenLinks, at, allowV11, warnings);
      if (normalized) targetArray.push(normalized);
    } else if (kind === "feed") {
      const normalized = normalizeFeed(item, seenFeeds, at, allowV11, warnings);
      if (normalized) targetArray.push(normalized);
    } else {
      warnings.push({ at, reason: "unknown_type" });
    }
  }

  if (Array.isArray(input.sections) || Array.isArray(input.items)) {
    const rawSections = Array.isArray(input.sections) ? input.sections : [];
    rawSections.forEach((sec, i) => {
      if (!isObject(sec) || !Array.isArray(sec.items)) return;
      const secName = cleanLineField(sec.name, SECTION_LEN);
      const target = secName === null ? topItems : ensureSection(secName, sec.description, sec.icon).items;
      const prefix = secName === null ? `sections[${i}].items` : `sections[${i}].items`;
      sec.items.forEach((item, j) => pushItem(target, item, `${prefix}[${j}]`));
    });
    const rawItems = Array.isArray(input.items) ? input.items : [];
    rawItems.forEach((item, i) => pushItem(topItems, item, `items[${i}]`));
  } else if (Array.isArray(input.links) || Array.isArray(input.feeds)) {
    if (Array.isArray(input.section_details)) {
      for (const detail of input.section_details) {
        if (!isObject(detail)) continue;
        const name = cleanLineField(detail.name, SECTION_LEN);
        if (name !== null) ensureSection(name, detail.description, detail.icon);
      }
    }
    const links = Array.isArray(input.links) ? input.links : [];
    links.forEach((l, i) => {
      const firstSec = Array.isArray(l.sections) && typeof l.sections[0] === "string" ? cleanLineField(l.sections[0], SECTION_LEN) : null;
      const target = firstSec !== null ? ensureSection(firstSec, null, null).items : topItems;
      pushItem(target, { ...l, type: "link" }, `links[${i}]`);
    });
    const feeds = Array.isArray(input.feeds) ? input.feeds : [];
    feeds.forEach((f, i) => {
      const secName = typeof f.section === "string" ? cleanLineField(f.section, SECTION_LEN) : null;
      const target = secName !== null ? ensureSection(secName, null, null).items : topItems;
      pushItem(target, { ...f, type: "feed" }, `feeds[${i}]`);
    });
  }

  const emittedSections = [];
  for (const sec of sectionMap.values()) {
    if (sec.items.length === 0) continue;
    const outSec = { name: sec.name };
    if (sec.description !== null) outSec.description = sec.description;
    if (sec.icon !== null) outSec.icon = sec.icon;
    outSec.items = sec.items;
    emittedSections.push(outSec);
  }

  if (emittedSections.length > MAX_SECTIONS) {
    throw new KpinWriteError("too_many_sections", `${emittedSections.length} sections exceeds limit of ${MAX_SECTIONS}`);
  }
  const totalItems = topItems.length + emittedSections.reduce((sum, s) => sum + s.items.length, 0);
  if (totalItems === 0) throw new KpinWriteError("empty", "list must contain at least one valid item");
  if (totalItems > MAX_ITEMS) throw new KpinWriteError("too_many_items", `${totalItems} items exceeds limit of ${MAX_ITEMS}`);

  const usesV11 =
    icon !== null ||
    authors.length > 0 ||
    origin !== null ||
    self_url !== null ||
    (author !== null && (author.bio !== undefined || author.links !== undefined)) ||
    emittedSections.some((s) => s.description !== undefined || s.icon !== undefined) ||
    emittedSections.some((s) => s.items.some((it) => it.note !== undefined || it.site_name !== undefined || (it.type === "feed" && (it.description !== undefined || it.tags !== undefined)))) ||
    topItems.some((it) => it.note !== undefined || it.site_name !== undefined || (it.type === "feed" && (it.description !== undefined || it.tags !== undefined)));

  const version = mode === "1.0" ? "1.0" : mode === "1.1" ? "1.1" : usesV11 ? "1.1" : "1.0";

  const document = {};
  if (options.includeSchema) document.$schema = SCHEMA_URL;
  document.format = "koona";
  document.app = "pin";
  document.kind = "list";
  document.version = version;
  if (generator !== null) document.generator = generator;
  if (id !== null) document.id = id;
  document.title = title;
  if (desc !== null) document.description = desc;
  if (icon !== null) document.icon = icon;
  if (author !== null) document.author = author;
  if (authors.length > 0) document.authors = authors;
  if (license !== null) document.license = license;
  if (lang !== null) document.language = lang;
  if (updated !== null) document.updated = updated;
  if (homepage !== null) document.homepage = homepage;
  if (origin !== null) document.origin = origin;
  if (self_url !== null) document.self_url = self_url;
  if (emittedSections.length > 0) document.sections = emittedSections;
  if (topItems.length > 0) document.items = topItems;

  const pretty = options.pretty !== false;
  const json = pretty ? `${JSON.stringify(document, null, 2)}\n` : JSON.stringify(document);
  if (utf8Length(json) > MAX_BYTES) {
    throw new KpinWriteError("too_big", `serialized list exceeds ${MAX_BYTES} bytes`);
  }

  return { document, json, version, usesV11, warnings };
}

/**
 * Serializes a list or parsed {@link List} into canonical `.kpin` JSON (selecting `"1.0"` or `"1.1"`
 * automatically when `options.version` is omitted or `"auto"`).
 * @param {import("./index.js").WriteListInput | import("./index.js").List} input
 * @param {import("./index.js").WriteOptions} [options]
 * @returns {string}
 */
export function write(input, options = {}) {
  return buildDocument(input, options).json;
}
