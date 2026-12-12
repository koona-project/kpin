// `kpin validate`: answers, counts, skips, --json, --schema and the exit status.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/kpin.js", import.meta.url));
const list = (name) => fileURLToPath(new URL(`../../conformance/lists/${name}`, import.meta.url));
const kpin = (...args) => {
  const run = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8" });
  return { status: run.status, out: run.stdout, err: run.stderr };
};

test("a ready list prints its counts and what was skipped, and exits 0", () => {
  const { status, out } = kpin("validate", list("ftp.kpin"));
  assert.equal(status, 0);
  assert.match(out, /ftp\.kpin: ready: "One address is not on the web", version 1\.0/);
  assert.match(out, /1 link, 0 feeds, 0 sections/);
  assert.match(out, /skipped: 1 not web/);
  assert.match(out, /items\[\d\] "ftp:[^"]*": not an http or https address/);
});

test("a file that is not a readable list exits 1, and every file is still reported", () => {
  const { status, out } = kpin("validate", list("valid.kpin"), list("other-app.kpin"), list("cut-off.kpin"));
  assert.equal(status, 1);
  assert.match(out, /valid\.kpin: ready/);
  assert.match(out, /other-app\.kpin: other_app \(note\)/);
  assert.match(out, /cut-off\.kpin: not_a_list: not JSON/);
});

test("--json gives the reader's answer for each file", () => {
  const { status, out } = kpin("validate", "--json", list("repeats.kpin"), list("no-items.kpin"), "no-such-file.kpin");
  assert.equal(status, 1);
  const doc = JSON.parse(out);
  assert.equal(doc.revision, "2026-11");
  const [repeats, empty, missing] = doc.files;
  assert.equal(repeats.ok, true);
  assert.equal(repeats.answer, "ready");
  assert.equal(repeats.list.counts.repeated, 2);
  assert.deepEqual(repeats.list.skipped.map((s) => s.reason), ["repeated", "repeated"]);
  assert.deepEqual([empty.ok, empty.answer], [false, "empty"]);
  assert.deepEqual([missing.ok, missing.error], [false, "ENOENT"]);
});

test("--schema checks the file against the schema too", () => {
  const valid = kpin("validate", "--schema", list("valid.kpin"));
  assert.equal(valid.status, 0);
  assert.match(valid.out, /schema: valid/);
  // Ready to a reader, refused by the schema: --schema makes it a failure.
  const ftp = kpin("validate", "--schema", "--json", list("ftp.kpin"));
  assert.equal(ftp.status, 1);
  const [file] = JSON.parse(ftp.out).files;
  assert.equal(file.answer, "ready");
  assert.equal(file.schema.valid, false);
});

test("a usage error exits 2", () => {
  assert.equal(kpin().status, 2);
  assert.equal(kpin("validate").status, 2);
  assert.equal(kpin("validate", "--nope", list("valid.kpin")).status, 2);
  assert.equal(kpin("--help").status, 0);
});

test("- reads stdin to its end, a pipe included", () => {
  const stdin = (input) => spawnSync(process.execPath, [bin, "validate", "--json", "-"], { input });
  const valid = stdin(readFileSync(list("valid.kpin")));
  assert.equal(valid.status, 0);
  const [file] = JSON.parse(valid.stdout).files;
  assert.deepEqual([file.path, file.stdin, file.list.counts.links], ["-", true, 3]);
  // The text output names it (stdin), not -.
  const text = spawnSync(process.execPath, [bin, "validate", "-"], { input: "{}", encoding: "utf8" });
  assert.match(text.stdout, /^\(stdin\): not_a_list/);
  // Past 2 MB through a pipe is too big, not cut.
  const big = stdin(Buffer.concat([readFileSync(list("valid.kpin")), Buffer.alloc(2 * 1024 * 1024, " ")]));
  assert.equal(JSON.parse(big.stdout).files[0].answer, "too_big");
});

test("- given twice is a usage error: there is one stdin", () => {
  assert.equal(kpin("validate", "-", "-").status, 2);
});

test("kpin convert transforms between kpin, md, html and opml via files and stdin", () => {
  const mdRun = kpin("convert", list("valid.kpin"), "--to", "md");
  assert.equal(mdRun.status, 0, mdRun.err);
  assert.match(mdRun.out, /^# Rust blogs worth following/m);
  assert.match(mdRun.out, /\[The Rustonomicon\]\(https:\/\/doc\.rust-lang\.org\/nomicon\/\)/);

  const dir = mkdtempSync(join(tmpdir(), "kpin-cli-"));
  try {
    const htmlFile = join(dir, "out.html");
    const toHtml = kpin("convert", list("valid.kpin"), "--to", "html", "--out", htmlFile);
    assert.equal(toHtml.status, 0, toHtml.err);
    const htmlContent = readFileSync(htmlFile, "utf8");
    assert.match(htmlContent, /Content-Security-Policy/);

    const backKpin = kpin("convert", htmlFile, "--to", "kpin", "--minify");
    assert.equal(backKpin.status, 0, backKpin.err);
    const parsed = JSON.parse(backKpin.out);
    assert.equal(parsed.title, "Rust blogs worth following");
    assert.equal(parsed.sections[0].name, "Compiler and language");

    const opmlStdin = `<?xml version="1.0"?><opml version="2.0"><head><title>Feeds</title></head><body><outline text="Folder"><outline text="F" xmlUrl="https://example.org/rss.xml"/></outline><outline text="Top" xmlUrl="https://example.org/top.xml"/></body></opml>`;
    const fromOpmlRun = spawnSync(process.execPath, [bin, "convert", "-", "--to", "kpin", "--title", "Custom Feeds"], {
      input: opmlStdin,
      encoding: "utf8",
    });
    assert.equal(fromOpmlRun.status, 0, fromOpmlRun.stderr);
    const parsedOpml = JSON.parse(fromOpmlRun.stdout);
    assert.equal(parsedOpml.title, "Custom Feeds");
    assert.equal(parsedOpml.sections[0].name, "Folder");
    assert.equal(parsedOpml.sections[0].items[0].url, "https://example.org/rss.xml");
    assert.equal(parsedOpml.items[0].url, "https://example.org/top.xml");

    writeFileSync(join(dir, "bad.txt"), "hello world", "utf8");
    assert.equal(kpin("convert", join(dir, "bad.txt"), "--to", "kpin").status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  assert.equal(kpin("convert", list("valid.kpin")).status, 2);
  assert.equal(kpin("convert", list("valid.kpin"), "--to", "pdf").status, 2);
  assert.equal(kpin("validate", "--help").status, 0);
  assert.equal(kpin("convert", "-h").status, 0);
  assert.equal(kpin("validate", "-q", list("valid.kpin")).status, 2);
  assert.equal(kpin("convert", list("valid.kpin"), "--out", "--minify", "--to", "md").status, 2);

  // --title is sanitized, --to=md works, and invalid title exits 1
  const cleanTitleRun = kpin("convert", list("valid.kpin"), "--to=md", "--title", "Hi\n# Injected");
  assert.equal(cleanTitleRun.status, 0, cleanTitleRun.err);
  assert.match(cleanTitleRun.out, /^# Hi # Injected$/m);
  assert.equal(kpin("convert", list("valid.kpin"), "--to=md", "--title", " \u200B ").status, 1);

  // >2 MB HTML imports cleanly during convert
  const bigHtmlDir = mkdtempSync(join(tmpdir(), "kpin-big-html-"));
  try {
    const bigHtmlPath = join(bigHtmlDir, "big.html");
    const pad = " ".repeat(2_200_000);
    writeFileSync(bigHtmlPath, `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><A HREF="https://example.org/ok">OK</A><!--${pad}--></DL>`, "utf8");
    const bigRun = kpin("convert", bigHtmlPath, "--to=kpin");
    assert.equal(bigRun.status, 0, bigRun.err);
    assert.equal(JSON.parse(bigRun.out).items[0].url, "https://example.org/ok");
  } finally {
    rmSync(bigHtmlDir, { recursive: true, force: true });
  }
});
