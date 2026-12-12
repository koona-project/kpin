#!/usr/bin/env node
// kpin validate | convert: CLI for `.kpin` validation, schema checking and safe format conversion.
import { readFileSync, writeFileSync, existsSync, openSync, readSync, closeSync } from "node:fs";
import { read, write, line, cleanForWrite, MAX_BYTES, TITLE_LEN, REVISION, SPEC } from "../src/index.js";
import { toMarkdown, toBookmarksHtml, fromBookmarksHtml, toOpml, fromOpml } from "../src/convert.js";

const MAX_CONVERT_INPUT_BYTES = 32 * 1024 * 1024;

const USAGE = `Usage:
  kpin validate [--json] [--schema] [--quiet] <file...>   (- reads stdin)
  kpin convert <in> --to <kpin|html|opml|md> [--from <kpin|html|opml>] [--out <file>] [--title <title>] [--minify]

Reads each .kpin file as a reader of the .kpin list format ${SPEC} does (reader rules of
revision ${REVISION}) and prints its answer: ready, not_a_list, needs_newer_app,
other_app, too_big or empty, with the counts of a ready list and every item or
detail that was skipped, and why.

Validate options:
  --json     one JSON document on stdout: { "revision", "files": [ ... ] }
  --schema   also check each file against schema-1.json (needs the packages
             ajv and ajv-formats installed beside kpin)
  --quiet    print only files that are not ready (or not schema-valid)

Convert options:
  --to       target format: kpin, html, opml or md (required)
  --from     source format: kpin, html or opml (auto-detected if omitted)
  --out      write output to file instead of stdout
  --title    override list title
  --minify   write compact single-line JSON when converting to kpin

Exit status: 0 on success, 1 on read/validation/conversion error, 2 for a usage error.`;

function fail(message) {
  process.stderr.write(`${message}\n\n${USAGE}\n`);
  process.exit(2);
}

/**
 * The bytes of a file, or of stdin for `-`, read to the end, at most one past the limit: a bigger
 * file is too big whatever it holds. Read in chunks rather than by the size the file system
 * reports, which is 0 for a pipe, `/dev/stdin` or a process substitution.
 */
function bytesOf(path, limit = MAX_BYTES) {
  if (path === "-" && process.stdin.isTTY) {
    process.stderr.write("kpin: reading input from stdin (end it with Ctrl-D, or Ctrl-Z then Enter on Windows)\n");
  }
  const fd = path === "-" ? 0 : openSync(path, "r");
  try {
    const chunk = Buffer.allocUnsafe(64 * 1024);
    const chunks = [];
    let total = 0;
    while (total <= limit) {
      let n;
      try {
        n = readSync(fd, chunk, 0, chunk.length, null);
      } catch (error) {
        if (error.code !== "EAGAIN") throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
        continue;
      }
      if (n === 0) break;
      chunks.push(Buffer.from(chunk.subarray(0, n)));
      total += n;
    }
    return total > limit ? new Uint8Array(limit + 1) : Buffer.concat(chunks, total);
  } finally {
    if (fd !== 0) closeSync(fd);
  }
}

async function schemaChecker() {
  let Ajv, addFormats;
  try {
    ({ default: Ajv } = await import("ajv/dist/2020.js"));
    ({ default: addFormats } = await import("ajv-formats"));
  } catch {
    fail("--schema needs ajv and ajv-formats: npm install ajv@8 ajv-formats@3");
  }
  const ajv = new Ajv({ allErrors: true });
  addFormats(ajv);
  const rootSchema = new URL("../../schema-1.json", import.meta.url);
  const checkout = existsSync(rootSchema) && existsSync(new URL("../../conformance/cases.json", import.meta.url));
  const schema = checkout ? rootSchema : new URL("../schema-1.json", import.meta.url);
  const validate = ajv.compile(JSON.parse(readFileSync(schema, "utf8")));
  return (bytes) => {
    let doc;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      doc = JSON.parse(text);
    } catch {
      return { valid: false, errors: ["not UTF-8 JSON"] };
    }
    const valid = validate(doc);
    return { valid, errors: valid ? [] : validate.errors.map((e) => `${e.instancePath || "/"} ${e.message}`) };
  };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WHY = {
  repeated: "a repeat of an earlier page",
  not_web: "not an http or https address",
  invalid: "no usable address",
  unknown_type: "an item type this reader does not know",
  not_an_object: "not an object",
  unknown_field: "a field this reader does not know",
};

const label = (path) => (path === "-" ? "(stdin)" : path);

function human(file) {
  const out = [];
  const { result: r } = file;
  const name = label(file.path);
  if (file.error) out.push(`${name}: cannot read: ${file.error}`);
  else if (r.answer !== "ready") out.push(`${name}: ${r.answer}${r.app ? ` (${r.app})` : ""}: ${r.why}`);
  else {
    const { list } = r;
    const c = list.counts;
    out.push(`${name}: ready: "${list.title}", version ${list.version}${list.newer ? ` (newer than ${SPEC})` : ""}`);
    out.push(`  ${plural(c.links, "link")}, ${plural(c.feeds, "feed")}, ${plural(list.sections, "section")}`);
    const skipped = [
      c.repeated && `${c.repeated} repeated`,
      c.not_web && `${c.not_web} not web`,
      c.invalid && `${c.invalid} invalid`,
      c.skipped_items && plural(c.skipped_items, "unknown item"),
      c.skipped_details && plural(c.skipped_details, "unknown detail"),
    ].filter(Boolean);
    if (skipped.length) out.push(`  skipped: ${skipped.join(", ")}`);
    for (const s of list.skipped) {
      const what = s.field ? ` "${s.field}"` : s.type ? ` "${s.type}"` : s.url ? ` ${JSON.stringify(s.url)}` : "";
      out.push(`    ${s.at || "(the list)"}${what}: ${WHY[s.reason]}`);
    }
  }
  if (file.schema) out.push(file.schema.valid ? "  schema: valid" : `  schema: not valid\n${file.schema.errors.map((e) => `    ${e}`).join("\n")}`);
  return out.join("\n");
}

async function runValidate(rest) {
  const flags = new Set();
  const paths = [];
  let stopFlags = false;
  for (const arg of rest) {
    if (!stopFlags && (arg === "--help" || arg === "-h")) {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }
    if (!stopFlags && arg === "--") {
      stopFlags = true;
      continue;
    }
    if (!stopFlags && arg.startsWith("--")) {
      if (!["--json", "--schema", "--quiet"].includes(arg)) fail(`Unknown option: ${arg}`);
      flags.add(arg);
    } else if (!stopFlags && arg.startsWith("-") && arg !== "-") {
      fail(`Unknown option: ${arg}`);
    } else {
      paths.push(arg);
    }
  }
  if (paths.length === 0) fail("No file given.");
  if (paths.filter((p) => p === "-").length > 1) fail("- (stdin) can be given once: there is one stdin to read.");
  const check = flags.has("--schema") ? await schemaChecker() : null;

  const files = paths.map((path) => {
    let bytes;
    try {
      bytes = bytesOf(path);
    } catch (error) {
      return { path, error: error.code ?? error.message, ok: false };
    }
    const result = read(bytes);
    const file = { path, result };
    if (check) file.schema = bytes.length > MAX_BYTES ? { valid: false, errors: [`not checked: more than ${MAX_BYTES} bytes`] } : check(bytes);
    file.ok = result.answer === "ready" && (!file.schema || file.schema.valid);
    return file;
  });

  if (flags.has("--json")) {
    const shown = files.map(({ path, error, result, schema, ok }) => ({ path, ...(path === "-" ? { stdin: true } : {}), ok, ...(error ? { error } : result), ...(schema ? { schema } : {}) }));
    process.stdout.write(`${JSON.stringify({ revision: REVISION, files: shown }, null, 2)}\n`);
  } else {
    for (const file of files) if (!flags.has("--quiet") || !file.ok) process.stdout.write(`${human(file)}\n`);
  }
  return files.every((f) => f.ok) ? 0 : 1;
}

const VALID_FROM = new Set(["kpin", "html", "opml"]);
const VALID_TO = new Set(["kpin", "html", "opml", "md"]);

function detectFormat(path, text) {
  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("{")) return "kpin";
  if (/NETSCAPE-Bookmark-file/i.test(trimmed)) return "html";
  if (/<opml\b/i.test(trimmed)) return "opml";
  if (/<(?:DL|A\s+HREF)\b/i.test(trimmed)) return "html";
  const low = path.toLowerCase();
  if (low.endsWith(".kpin") || low.endsWith(".json")) return "kpin";
  if (low.endsWith(".opml") || low.endsWith(".xml")) return "opml";
  if (low.endsWith(".html") || low.endsWith(".htm")) return "html";
  return null;
}

function runConvert(rest) {
  let fromFmt = null;
  let toFmt = null;
  let outPath = null;
  let title = null;
  let minify = false;
  const positional = [];
  let stopFlags = false;

  const takeValue = (opt, val, allowDashPrefix = false) => {
    if (val === undefined || (!allowDashPrefix && val.startsWith("-"))) fail(`Missing value for ${opt}`);
    return val;
  };

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!stopFlags && (arg === "--help" || arg === "-h")) {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }
    if (!stopFlags && arg === "--") {
      stopFlags = true;
      continue;
    }
    if (!stopFlags && arg === "--minify") {
      minify = true;
    } else if (!stopFlags && (arg.startsWith("--to=") || arg.startsWith("--from=") || arg.startsWith("--out=") || arg.startsWith("--title="))) {
      const eq = arg.indexOf("=");
      const opt = arg.slice(0, eq);
      const val = arg.slice(eq + 1);
      if (opt === "--to") toFmt = takeValue(opt, val);
      else if (opt === "--from") fromFmt = takeValue(opt, val);
      else if (opt === "--out") outPath = takeValue(opt, val);
      else title = val;
    } else if (!stopFlags && (arg === "--to" || arg === "--from" || arg === "--out" || arg === "--title")) {
      const val = takeValue(arg, rest[++i], arg === "--title");
      if (arg === "--to") toFmt = val;
      else if (arg === "--from") fromFmt = val;
      else if (arg === "--out") outPath = val;
      else title = val;
    } else if (!stopFlags && arg.startsWith("-")) {
      if (arg === "-") positional.push(arg);
      else fail(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  if (positional.length !== 1) fail("convert expects exactly one input file (or - for stdin).");
  if (!toFmt || !VALID_TO.has(toFmt)) fail(`--to must be one of: ${[...VALID_TO].join(", ")}`);
  if (fromFmt !== null && !VALID_FROM.has(fromFmt)) fail(`--from must be one of: ${[...VALID_FROM].join(", ")}`);

  let cleanTitle = null;
  if (title !== null) {
    cleanTitle = line(cleanForWrite(title), TITLE_LEN);
    if (cleanTitle === null) {
      process.stderr.write("--title must contain a visible character\n");
      return 1;
    }
  }

  const inPath = positional[0];
  const byteCap = fromFmt === "kpin" ? MAX_BYTES : MAX_CONVERT_INPUT_BYTES;
  let bytes;
  try {
    bytes = bytesOf(inPath, byteCap);
  } catch (error) {
    process.stderr.write(`${label(inPath)}: cannot read: ${error.code ?? error.message}\n`);
    return 1;
  }
  if (bytes.length > byteCap) {
    process.stderr.write(`${label(inPath)}: too_big: more than ${byteCap} bytes\n`);
    return 1;
  }

  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    process.stderr.write(`${label(inPath)}: not valid UTF-8 text\n`);
    return 1;
  }

  const detected = fromFmt ?? detectFormat(inPath, text);
  if (!detected) {
    process.stderr.write(`${label(inPath)}: could not detect input format (use --from kpin|html|opml)\n`);
    return 1;
  }
  if (detected === "kpin" && bytes.length > MAX_BYTES) {
    process.stderr.write(`${label(inPath)}: too_big: more than ${MAX_BYTES} bytes\n`);
    return 1;
  }

  let listOrInput;
  try {
    if (detected === "kpin") {
      const ans = read(bytes);
      if (ans.answer !== "ready") {
        process.stderr.write(`${label(inPath)}: ${ans.answer}: ${ans.why}\n`);
        return 1;
      }
      listOrInput = cleanTitle !== null ? { ...ans.list, title: cleanTitle } : ans.list;
    } else if (detected === "html") {
      listOrInput = fromBookmarksHtml(text, cleanTitle !== null ? { title: cleanTitle } : {});
    } else {
      listOrInput = fromOpml(text, cleanTitle !== null ? { title: cleanTitle } : {});
    }

    let output;
    if (toFmt === "kpin") output = write(listOrInput, { pretty: !minify });
    else if (toFmt === "md") output = toMarkdown(listOrInput);
    else if (toFmt === "html") output = toBookmarksHtml(listOrInput);
    else output = toOpml(listOrInput);

    if (outPath) writeFileSync(outPath, output, "utf8");
    else process.stdout.write(output);
    return 0;
  } catch (error) {
    process.stderr.write(`${label(inPath)}: convert failed: ${error.message}\n`);
    return 1;
  }
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (command === "validate") return runValidate(rest);
  if (command === "convert") return runConvert(rest);
  fail(command ? `Unknown command: ${command}` : "No command given.");
}

process.exitCode = await main(process.argv.slice(2));
