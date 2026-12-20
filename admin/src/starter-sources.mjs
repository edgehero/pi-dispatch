/**
 * Where a starter from outside this release comes from (issue #1193), a person's alone:
 *
 *   folder:/abs/path                          a folder on this computer, read by `readStarterFolder`
 *   github:owner/repo@<40 hex>[:sub/path]     a GitHub repository at one commit, fetched once from codeload.github.com
 *   ...#sha256:<64 hex>                       either, held to the digest of the files read (issue #1324): a read of other
 *                                             files is refused, and nothing is written
 *
 * The repository's archive is fetched at the preview, bounded in time and bytes, unpacked in memory by a reader that
 * refuses every link and every path outside the starter, and its files ride the ticket: the Confirm writes exactly the
 * bytes the person read, and nothing is fetched again. A commit, never a branch or a tag, so what was read is what runs.
 */
import { gunzipSync } from "node:zlib";
import { STARTER_FILE_PATH_RE, STARTER_HALF_FILE_RE, STARTER_LIMITS, caseTwinsOf, halfFileRefusal, starterTextOf } from "@edgehero/pi-dispatch/starter-format";

export const GITHUB_STARTER_MAX_BYTES = 5 * 1024 * 1024;
export const GITHUB_STARTER_UNPACKED_MAX_BYTES = 16 * 1024 * 1024;
export const GITHUB_STARTER_TIMEOUT_MS = 15_000;
const SOURCE_RE = /^github:([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})@([0-9a-f]{40})(?::([A-Za-z0-9_-]{1,64}(?:\/[A-Za-z0-9_-]{1,64}){0,7}))?$/;
/** A pin of the files' digest at a source's end (issue #1324): `starterFilesDigestOf`'s, which the ledger keeps as `filesDigest`. */
const PIN_RE = /#sha256:([0-9a-f]{64})$/;
/** What came after the `@` where it is not a commit: a branch, a tag or a short sha, named in the refusal. */
const NOT_A_COMMIT_RE = /^github:[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}@([^:#\s]{1,100})/;
/** A file in a starter's own folder whose name starts with a dot (issue #1324): refused, since a read of the copy skips it. */
const DOT_FILE_RE = /^(skills|desk)\/[a-z][a-z0-9-]{0,63}\/\./;

/**
 * `{ kind: "folder", path, digest }`, `{ kind: "github", owner, repo, sha, subpath, digest }`, or `{ refused }`. `digest` is the
 * `sha256:<hex>` the source pins after `#sha256:`, or null.
 */
export function parseStarterSource(source) {
  if (typeof source !== "string") return { refused: "A starter's source is folder:<absolute path> or github:<owner>/<repo>@<commit>." };
  const pin = PIN_RE.exec(source);
  const digest = pin ? `sha256:${pin[1]}` : null;
  const bare = pin ? source.slice(0, pin.index) : source;
  if (bare.startsWith("folder:")) {
    const path = bare.slice(7);
    if (!path.startsWith("/") || path.includes("\0") || path.length > 1024 || path.split("/").includes("..")) return { refused: "A starter folder is an absolute path." };
    return { kind: "folder", path, digest };
  }
  const m = SOURCE_RE.exec(bare);
  if (!m || m[1].startsWith(".") || m[2].startsWith(".")) {
    const named = NOT_A_COMMIT_RE.exec(bare)?.[1] ?? null;
    if (named !== null && !/^[0-9a-f]{40}$/.test(named)) return { refused: `${named} is not a commit: name all 40 characters of one, so what you read is what runs. A branch or a tag is never taken.` };
    return { refused: "A repository starter is github:<owner>/<repo>@<the full 40 character commit>, with :<folder> when the starter is in one." };
  }
  return { kind: "github", owner: m[1], repo: m[2], sha: m[3], subpath: m[4] ?? "", digest };
}

/** The body, read to its end or refused past `max` bytes. */
async function boundedBody(res, max) {
  const declared = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > max) return { refused: `the archive is larger than ${max} bytes` };
  if (!res.body?.getReader) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > max ? { refused: `the archive is larger than ${max} bytes` } : { buf };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return { refused: `the archive is larger than ${max} bytes` };
    }
    chunks.push(Buffer.from(value));
  }
  return { buf: Buffer.concat(chunks) };
}

const field = (block, start, length) => block.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
const octal = (block, start, length) => {
  const text = field(block, start, length).trim();
  return /^[0-7]+$/.test(text) ? parseInt(text, 8) : NaN;
};

/** A pax record set's `path`, or null. */
function paxPath(body) {
  for (const line of body.toString("utf8").split("\n")) {
    const m = /^\d+ path=(.*)$/.exec(line);
    if (m) return m[1];
  }
  return null;
}

/**
 * The files of a ustar archive under `subpath` (after its first folder, the archive's own `<repo>-<sha>/`), as
 * `[{ path, text }]` or `{ refused }`. A link, a device, an absolute path or one that climbs is refused; a file outside
 * the starter's four places is skipped (a repository holds more than its starter).
 */
export function starterFilesFromTar(tar, subpath = "") {
  const files = [];
  let total = 0;
  let longPath = null;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const size = octal(header, 124, 12);
    if (!Number.isSafeInteger(size) || size < 0) return { refused: "the archive is not a tar archive" };
    const type = String.fromCharCode(header[156] || 48);
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "g") continue;
    if (type === "x") {
      longPath = paxPath(body);
      continue;
    }
    const prefix = field(header, 345, 155);
    const name = longPath ?? (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100));
    longPath = null;
    if (name.startsWith("/") || name.split("/").includes("..")) return { refused: `the archive names ${name.slice(0, 120)}, outside itself` };
    if (type === "5") continue;
    if (type !== "0") return { refused: `the archive holds a ${type === "1" || type === "2" ? "link" : "special file"}, ${name.slice(0, 120)}` };
    const rel = name.split("/").slice(1).join("/");
    const inside = subpath === "" ? rel : rel.startsWith(`${subpath}/`) ? rel.slice(subpath.length + 1) : null;
    if (inside !== null && DOT_FILE_RE.test(inside)) return { refused: `${inside.slice(0, 120)} starts with a dot, which no copy of a starter reads` };
    if (inside !== null && STARTER_FILE_PATH_RE.test(inside) && STARTER_HALF_FILE_RE.test(inside)) return { refused: halfFileRefusal(inside) };
    if (inside === null || !STARTER_FILE_PATH_RE.test(inside)) continue;
    if (size > STARTER_LIMITS.fileBytes) return { refused: `${inside} is larger than ${STARTER_LIMITS.fileBytes} bytes` };
    const text = starterTextOf(body);
    if (text === null) return { refused: `${inside} is not UTF-8 text` };
    total += size;
    if (total > STARTER_LIMITS.bytes || files.length >= STARTER_LIMITS.files) return { refused: "the starter is larger than its limits" };
    files.push({ path: inside, text });
  }
  // Issue #1324: a path twice, or two that differ only in case: what is written is not what the digest covers.
  const twins = caseTwinsOf(files);
  if (twins) return { refused: twins };
  if (!files.some((f) => f.path === "starter.json")) return { refused: `there is no starter.json${subpath ? ` in ${subpath}` : ""} at that commit` };
  return { files: files.sort((a, b) => (a.path < b.path ? -1 : 1)) };
}

/** The starter's files at the commit: `{ files }` or `{ refused }`, never a throw. */
export async function fetchGithubStarter({ owner, repo, sha, subpath = "" }, { fetchFn = globalThis.fetch, timeoutMs = GITHUB_STARTER_TIMEOUT_MS } = {}) {
  if (typeof fetchFn !== "function") return { refused: "this console cannot fetch" };
  let res;
  try {
    res = await fetchFn(`https://codeload.github.com/${owner}/${repo}/tar.gz/${sha}`, { redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/x-gzip" } });
  } catch (error) {
    return { refused: error?.name === "TimeoutError" ? `GitHub did not answer within ${timeoutMs / 1000} seconds` : "GitHub could not be reached from this console" };
  }
  if (res.status === 404) return { refused: "GitHub has no public repository at that commit" };
  if (res.status !== 200) return { refused: `GitHub answered ${res.status}` };
  const read = await boundedBody(res, GITHUB_STARTER_MAX_BYTES);
  if (read.refused) return read;
  let tar;
  try {
    tar = gunzipSync(read.buf, { maxOutputLength: GITHUB_STARTER_UNPACKED_MAX_BYTES });
  } catch {
    return { refused: "the archive could not be unpacked within its limit" };
  }
  return starterFilesFromTar(tar, subpath);
}
