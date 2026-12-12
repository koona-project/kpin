// Reading a `.kpin` file as the spec's "How a reader answers a file" and "Payload of pin / list"
// say: one answer per file, then the metadata, sections, links and feeds, with what was skipped
// counted. A reader of 1.1: it knows MINOR 1.
import {
  line,
  description,
  tag,
  emojiIcon,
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

/** A file is at most 2 MB, checked before it is parsed. */
export const MAX_BYTES = 2 * 1024 * 1024;
/** Items across all sections and the top level. */
export const MAX_ITEMS = 5000;
/** Entries of `sections`, with a name or without. */
export const MAX_SECTIONS = 200;
/** Tags per link or feed, with those of its repeats. */
export const TAGS_PER_ITEM = 20;
export const TAGS_PER_LINK = TAGS_PER_ITEM;
/** Links in an author's `links` array (1.1). */
export const AUTHOR_LINKS_MAX = 5;
/** Co-authors in `authors` (1.1). */
export const MAX_AUTHORS = 10;
/** The version this reader knows. */
export const READER_MAJOR = 1;
export const READER_MINOR = 1;

const AUTHOR_LEN = 120;
const SECTION_LEN = 120;

const ENVELOPE_KEYS = new Set([
  "$schema",
  "format",
  "app",
  "kind",
  "version",
  "generator",
  "id",
  "title",
  "description",
  "icon",
  "author",
  "authors",
  "license",
  "language",
  "updated",
  "homepage",
  "origin",
  "self_url",
  "sections",
  "items",
]);
const AUTHOR_KEYS = new Set(["name", "url", "bio", "links"]);
const AUTHOR_LINK_KEYS = new Set(["label", "url"]);
const ORIGIN_KEYS = new Set(["title", "url"]);
const SECTION_KEYS = new Set(["name", "description", "icon", "items"]);
const LINK_KEYS = new Set(["type", "url", "title", "description", "note", "site_name", "tags"]);
const FEED_KEYS = new Set(["type", "url", "site", "title", "description", "tags"]);

class Refusal {
  constructor(answer, why, app) {
    this.answer = answer;
    this.why = why;
    this.app = app;
  }
}
const refuse = (answer, why, app) => {
  throw new Refusal(answer, why, app);
};

const own = (object, key) => (Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const string = (object, key) => {
  const value = own(object, key);
  return typeof value === "string" ? value : undefined;
};
const textOf = (object, key, max) => {
  const value = string(object, key);
  return value === undefined ? null : line(value, max);
};
const descriptionOf = (object, key) => {
  const value = string(object, key);
  return value === undefined ? null : description(value, DESCRIPTION_LEN);
};

/** Arrays and objects nest at most this deep, the file's own object being the first level. */
export const MAX_DEPTH = 127;

const isNumberChar = (c) => (c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x2b || c === 0x2e || c === 0x65 || c === 0x45;

function hexVal(c) {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return 0;
}

const hex4 = (text, p) =>
  (hexVal(text.charCodeAt(p)) << 12) |
  (hexVal(text.charCodeAt(p + 1)) << 8) |
  (hexVal(text.charCodeAt(p + 2)) << 4) |
  hexVal(text.charCodeAt(p + 3));

/**
 * Why a JSON text (one `JSON.parse` has accepted) is not one the format allows, or `undefined`
 * when it is: a string (keys included) that is no Unicode text, a number out of a double's range,
 * or arrays and objects nested more than {@link MAX_DEPTH} levels deep. Scans directly in-place
 * with zero substring allocations or nested `JSON.parse` calls.
 */
function outOfBounds(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22) {
      let p = i + 1;
      let high = false;
      while (p < text.length) {
        const u = text.charCodeAt(p);
        if (u === 0x22) break;
        if (u === 0x5c) {
          if (text.charCodeAt(p + 1) === 0x75) {
            const code = hex4(text, p + 2);
            if (code >= 0xd800 && code <= 0xdbff) {
              if (high) return "a string holds a surrogate without its pair";
              high = true;
            } else if (code >= 0xdc00 && code <= 0xdfff) {
              if (!high) return "a string holds a surrogate without its pair";
              high = false;
            } else if (high) {
              return "a string holds a surrogate without its pair";
            }
            p += 6;
            continue;
          }
          if (high) return "a string holds a surrogate without its pair";
          p += 2;
          continue;
        }
        if (u >= 0xd800 && u <= 0xdbff) {
          if (high) return "a string holds a surrogate without its pair";
          high = true;
        } else if (u >= 0xdc00 && u <= 0xdfff) {
          if (!high) return "a string holds a surrogate without its pair";
          high = false;
        } else if (high) {
          return "a string holds a surrogate without its pair";
        }
        p++;
      }
      if (high) return "a string holds a surrogate without its pair";
      i = p;
    } else if (c === 0x5b || c === 0x7b) {
      if (++depth > MAX_DEPTH) return `arrays and objects nest more than ${MAX_DEPTH} levels deep`;
    } else if (c === 0x5d || c === 0x7d) {
      depth--;
    } else if (c === 0x2d || (c >= 0x30 && c <= 0x39)) {
      let end = i;
      while (end < text.length && isNumberChar(text.charCodeAt(end))) end++;
      if (!Number.isFinite(Number(text.slice(i, end)))) return "a number is out of the range of a double";
      i = end - 1;
    }
  }
  return undefined;
}

/** `[a-z][a-z0-9-]{0,31}`: `app` and `kind`. */
export const isName = (s) => /^[a-z][a-z0-9-]{0,31}$/.test(s);
/** A plain decimal number: no sign, no leading zero (`0` alone is fine). */
const isPlain = (s) => /^(0|[1-9][0-9]*)$/.test(s);

/** `[MAJOR, MINOR]` of a version this reader opens; refuses any other. */
function version(raw) {
  const dot = raw.indexOf(".");
  if (dot < 0) refuse("not_a_list", `version ${JSON.stringify(raw)} is not MAJOR.MINOR`);
  const major = raw.slice(0, dot);
  const minor = raw.slice(dot + 1);
  if (!isPlain(major) || !isPlain(minor)) refuse("not_a_list", `version ${JSON.stringify(raw)} is not MAJOR.MINOR`);
  if (major === "0") refuse("not_a_list", "there is no MAJOR 0");
  if (major !== String(READER_MAJOR)) refuse("needs_newer_app", `version ${raw}: MAJOR ${major} is newer than ${READER_MAJOR}`);
  if (minor.length > 4) refuse("not_a_list", `version ${JSON.stringify(raw)}: version 1 has MINORs 0 to 9999`);
  return [READER_MAJOR, Number(minor)];
}

/** `[a-z0-9][a-z0-9-]{0,63}`, the list's slug: at most 64 characters by its pattern. */
export const slug = (raw) => (/^[a-z0-9][a-z0-9-]{0,63}$/.test(raw) ? raw : null);

/** A BCP 47 tag, loosely: 2-3 letters, then `-` parts of 2-8 letters or digits. */
export function language(raw) {
  const [first, ...parts] = raw.split("-");
  const ok = /^[A-Za-z]{2,3}$/.test(first) && parts.every((p) => /^[A-Za-z0-9]{2,8}$/.test(p));
  return ok ? raw : null;
}

/** `YYYY-MM-DD` exactly, a real date of the proleptic Gregorian calendar. */
export function date(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return null;
  const [year, month, day] = m.slice(1).map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return days !== undefined && day >= 1 && day <= days ? raw : null;
}

const unknownKeys = (object, known) => Object.keys(object).filter((key) => !known.has(key));

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** The text of the input, refused when it is too big or not UTF-8. */
function textOfInput(input) {
  if (typeof input === "string") {
    if (utf8Length(input) > MAX_BYTES) refuse("too_big", `more than ${MAX_BYTES} bytes`);
    return input;
  }
  let bytes;
  const tagName = Object.prototype.toString.call(input);
  if (input instanceof Uint8Array) bytes = input;
  else if (tagName === "[object ArrayBuffer]" || tagName === "[object SharedArrayBuffer]") bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else throw new TypeError("read() takes a string, a Uint8Array, an ArrayBuffer or a SharedArrayBuffer");
  if (bytes.length > MAX_BYTES) refuse("too_big", `${bytes.length} bytes, more than ${MAX_BYTES}`);
  if (Object.prototype.toString.call(bytes.buffer) === "[object SharedArrayBuffer]") bytes = bytes.slice();
  try {
    return decoder.decode(bytes);
  } catch {
    return refuse("not_a_list", "the bytes are not UTF-8");
  }
}

/**
 * Reads a `.kpin` file: its text, or its bytes as they came (a file, a download). Every file gets
 * one answer, and a list that is `ready` comes with what was read out of it.
 * @param {string | Uint8Array | ArrayBuffer | SharedArrayBuffer | ArrayBufferView} input
 * @returns {import("./index.js").Answer}
 */
export function read(input) {
  try {
    return { answer: "ready", list: readList(textOfInput(input)) };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const answer = { answer: error.answer, why: error.why };
    if (error.answer === "other_app") answer.app = error.app;
    return answer;
  }
}

function readAuthor(raw, at, newer, detail) {
  if (!isObject(raw)) return null;
  if (newer) detail(at, unknownKeys(raw, AUTHOR_KEYS));
  const name = textOf(raw, "name", AUTHOR_LEN);
  const url = webAddress(own(raw, "url"));
  const bio = textOf(raw, "bio", BIO_LEN);
  const links = [];
  const seenLinks = new Set();
  const rawLinks = own(raw, "links");
  if (Array.isArray(rawLinks)) {
    rawLinks.forEach((entry, k) => {
      if (!isObject(entry)) return;
      if (newer) detail(`${at}.links[${k}]`, unknownKeys(entry, AUTHOR_LINK_KEYS));
      const linkHref = webAddress(own(entry, "url"));
      if (linkHref === null) return;
      const key = repeatKey(linkHref) ?? linkHref;
      if (seenLinks.has(key) || links.length >= AUTHOR_LINKS_MAX) return;
      seenLinks.add(key);
      links.push({ label: textOf(entry, "label", AUTHOR_LINK_LABEL_LEN), url: linkHref });
    });
  }
  if (name === null && url === null && bio === null && links.length === 0) return null;
  return { name, url, bio, links };
}

function readOrigin(raw, newer, detail) {
  if (!isObject(raw)) return null;
  if (newer) detail("origin", unknownKeys(raw, ORIGIN_KEYS));
  const url = webAddress(own(raw, "url"));
  if (url === null) return null;
  return { title: textOf(raw, "title", TITLE_LEN), url };
}

function readTags(rawItem) {
  const tags = [];
  const rawTags = own(rawItem, "tags");
  if (Array.isArray(rawTags)) {
    for (const raw of rawTags) {
      const name = typeof raw === "string" ? tag(raw) : null;
      if (name !== null && !tags.includes(name) && tags.length < TAGS_PER_ITEM) tags.push(name);
    }
  }
  return tags;
}

function mergeTags(target, incoming) {
  for (const name of incoming) {
    if (target.length === TAGS_PER_ITEM) break;
    if (!target.includes(name)) target.push(name);
  }
}

function readList(text) {
  if (text.startsWith("\uFEFF")) text = text.slice(1);
  let root;
  try {
    root = JSON.parse(text);
  } catch {
    refuse("not_a_list", "not JSON");
  }
  const out = outOfBounds(text);
  if (out !== undefined) refuse("not_a_list", out);
  if (!isObject(root)) refuse("not_a_list", "not a JSON object");
  if (own(root, "format") !== "koona") refuse("not_a_list", 'format is not "koona"');
  const app = string(root, "app");
  if (app === undefined || !isName(app)) refuse("not_a_list", "app is missing or not a valid name");
  if (app !== "pin") refuse("other_app", `the list is for app "${app}"`, app);
  const kind = string(root, "kind");
  if (kind === undefined || !isName(kind)) refuse("not_a_list", "kind is missing or not a valid name");
  if (kind !== "list") refuse("needs_newer_app", `kind "${kind}" is not one this reader knows`);
  const rawVersion = string(root, "version");
  if (rawVersion === undefined) refuse("not_a_list", "version is missing or not a string");
  const [major, minor] = version(rawVersion);
  const newer = minor > READER_MINOR;
  const title = textOf(root, "title", TITLE_LEN);
  if (title === null) refuse("not_a_list", "title is missing, not a string or empty once cleaned");

  const rawSections = own(root, "sections");
  let sections = [];
  if (Array.isArray(rawSections)) {
    if (!rawSections.every(isObject)) refuse("not_a_list", "an entry of sections is not an object");
    sections = rawSections;
  } else if (rawSections !== undefined && rawSections !== null) {
    refuse("not_a_list", "sections is neither an array nor null");
  }
  if (sections.length > MAX_SECTIONS) refuse("too_big", `${sections.length} entries of sections, more than ${MAX_SECTIONS}`);
  const itemsOf = (object, where) => {
    const items = own(object, "items");
    if (items === undefined || items === null) return [];
    if (!Array.isArray(items)) refuse("not_a_list", `${where} is neither an array nor null`);
    return items;
  };
  const groups = sections.map((section, i) => ({
    name: textOf(section, "name", SECTION_LEN),
    description: descriptionOf(section, "description"),
    icon: emojiIcon(own(section, "icon")),
    items: itemsOf(section, `sections[${i}].items`),
    at: `sections[${i}].items`,
  }));
  groups.push({ name: null, description: null, icon: null, items: itemsOf(root, "items"), at: "items" });
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  if (total > MAX_ITEMS) refuse("too_big", `${total} items, more than ${MAX_ITEMS}`);
  if (total === 0) refuse("empty", "no items");

  const skipped = [];
  const counts = { links: 0, feeds: 0, repeated: 0, not_web: 0, invalid: 0, skipped_items: 0, skipped_details: 0 };
  const detail = (at, fields) => {
    for (const field of fields) {
      counts.skipped_details++;
      skipped.push({ at, reason: "unknown_field", field });
    }
  };
  if (newer) {
    detail("", unknownKeys(root, ENVELOPE_KEYS));
    sections.forEach((section, i) => detail(`sections[${i}]`, unknownKeys(section, SECTION_KEYS)));
  }

  const author = readAuthor(own(root, "author"), "author", newer, detail);
  const authors = [];
  const rawAuthors = own(root, "authors");
  if (Array.isArray(rawAuthors)) {
    rawAuthors.forEach((entry, i) => {
      const parsed = readAuthor(entry, `authors[${i}]`, newer, detail);
      if (parsed !== null && authors.length < MAX_AUTHORS) authors.push(parsed);
    });
  }
  const origin = readOrigin(own(root, "origin"), newer, detail);
  const optional = (key, take) => {
    const value = string(root, key);
    return value === undefined ? null : take(value);
  };
  const namedSections = groups.filter((group) => group.name !== null);
  const seenSectionDetails = new Set();
  const section_details = [];
  for (const group of namedSections) {
    if (seenSectionDetails.has(group.name)) continue;
    seenSectionDetails.add(group.name);
    section_details.push({
      name: group.name,
      description: group.description,
      icon: group.icon,
    });
  }
  const list = {
    title,
    version: `${major}.${minor}`,
    newer,
    sections: namedSections.length,
    section_details,
    meta: {
      description: descriptionOf(root, "description"),
      author,
      authors,
      license: textOf(root, "license", LICENSE_LEN),
      language: optional("language", language),
      updated: optional("updated", date),
      homepage: webAddress(own(root, "homepage")),
      origin,
      self_url: selfUrl(own(root, "self_url")),
      id: optional("id", slug),
      icon: emojiIcon(own(root, "icon")),
      generator: textOf(root, "generator", GENERATOR_LEN),
    },
    counts,
    links: [],
    feeds: [],
    skipped,
  };

  const linkAt = new Map();
  const feedAt = new Map();
  for (const group of groups) {
    group.items.forEach((item, i) => {
      const at = `${group.at}[${i}]`;
      if (!isObject(item)) {
        counts.skipped_items++;
        list.skipped.push({ at, reason: "not_an_object" });
        return;
      }
      const type = own(item, "type");
      if (type === "link") {
        if (newer) detail(at, unknownKeys(item, LINK_KEYS));
        readLink(list, linkAt, item, group.name, at);
      } else if (type === "feed") {
        if (newer) detail(at, unknownKeys(item, FEED_KEYS));
        readFeed(list, feedAt, item, group.name, at);
      } else {
        counts.skipped_items++;
        list.skipped.push({ at, reason: "unknown_type", ...(typeof type === "string" ? { type } : {}) });
      }
    });
  }
  counts.links = list.links.length;
  counts.feeds = list.feeds.length;
  return list;
}

function skip(list, at, reason, url) {
  list.counts[reason]++;
  list.skipped.push({ at, reason, ...(url === undefined ? {} : { url }) });
}

function readLink(list, seen, item, section, at) {
  const raw = string(item, "url");
  if (raw === undefined) return skip(list, at, "invalid");
  const taken = linkUrl(raw);
  if ("skip" in taken) return skip(list, at, taken.skip, raw);
  const url = taken.url;
  const tags = readTags(item);
  const key = repeatKey(url) ?? url;
  const first = seen.get(key);
  if (first !== undefined) {
    mergeTags(first.tags, tags);
    if (section !== null && !first.sections.includes(section)) first.sections.push(section);
    return skip(list, at, "repeated", url);
  }
  const link = {
    url,
    title: textOf(item, "title", ITEM_TITLE_LEN),
    description: descriptionOf(item, "description"),
    note: descriptionOf(item, "note"),
    site_name: textOf(item, "site_name", SITE_NAME_LEN),
    tags,
    sections: section === null ? [] : [section],
  };
  seen.set(key, link);
  list.links.push(link);
}

function readFeed(list, seen, item, section, at) {
  const raw = string(item, "url");
  if (raw === undefined) return skip(list, at, "invalid");
  const taken = feedUrl(raw);
  if ("skip" in taken) return skip(list, at, taken.skip, raw);
  const tags = readTags(item);
  const first = seen.get(taken.url);
  if (first !== undefined) {
    mergeTags(first.tags, tags);
    return skip(list, at, "repeated", taken.url);
  }
  const feed = {
    url: taken.url,
    title: textOf(item, "title", ITEM_TITLE_LEN),
    site: webAddress(own(item, "site")),
    description: descriptionOf(item, "description"),
    tags,
    section,
  };
  seen.set(taken.url, feed);
  list.feeds.push(feed);
}
