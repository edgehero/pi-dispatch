/**
 * A run's captured raw log, read for the console (issue #1360, `INT-CONSOLE-RUN-LOG`, `REQ-CONSOLE-SECURITY`): whether this machine
 * holds one, and its last lines. `/dispatch logs` (`readLogTail`, read-model.mjs) is the terminal's reader and stays as it was;
 * this one answers a browser, so it holds itself to more:
 *
 *   - The file is `<logs>/<job id>.log` and nothing else: the id goes through the worker's own `sanitizeJobId`, which leaves no
 *     separator, and the route asks only for an id a run record names, so `worker.out` (the worker's own output, which a
 *     service keeps in the same folder) is never read. Opened without following a link and without waiting, and only a
 *     regular file is read.
 *   - At most its last `RUN_LOG_TAIL_BYTES`, read once from the size it had when it was opened: a log that grows is read to that
 *     size, one that shrinks to what is left, one that is deleted to its end, since the file is held open.
 *   - Secrets go first, over the whole window and before any line is cut, so a cut never leaves half a key that no rule knows:
 *     the values the deployment's `.env` and this console's environment hold under a secret's name or hand to jobs, read again each
 *     time (`runLogSecrets`: the console itself keeps no provider key, so what it holds of the `.env` is not enough), the token
 *     shapes the live transcript knows (`makeRedactor`), and a private key's lines, also of one whose start or end is outside
 *     the window. The terminal's reader does none of that: whoever reads there holds the machine. It is not a promise: a
 *     secret with no known shape that only the job held (a bundle's) passes, and so does a value under 8 characters; the page
 *     says so, and says it where no `.env` was there to read.
 *   - Then each line is held to `RUN_LOG_LINE_CHARS` and its control, escape and text-direction characters are replaced
 *     (`scrubControls`, the class the terminal's viewer uses).
 *
 * Nothing here writes, logs or keeps a line, and no error carries one.
 */
import nodeFs from "node:fs";
import { join } from "node:path";
import { sanitizeJobId } from "@edgehero/pi-dispatch/run-history";
import { readDeploymentEnv } from "@edgehero/pi-dispatch/service-env";
import { REDACTED, deploymentSecretValues, makeRedactor } from "@edgehero/pi-dispatch/redact-secrets";
import { scrubControls } from "./panel.mjs";
import { RUN_LOG_LINES } from "./console/run-log-words.mjs";

/** How much of a log's end is read: a resident's segment log is read by the same measure. */
export const RUN_LOG_TAIL_BYTES = 256 * 1024;
/** The longest line that is sent; what is past it is counted, not sent. */
export const RUN_LOG_LINE_CHARS = 4096;

/** The two lines around a private key, a PGP one's too. */
const KEY_MARK = /-----(BEGIN|END) [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** The longest a key's block is taken for one: a key of 16,384 bits is 13 KB. */
const KEY_BLOCK_CHARS = 32 * 1024;
/** What stands between a key's lines, as they are or as `\n` in one line of JSON. */
const GAP = String.raw`(?:\s|\\[nrt])`;
/** A key's lines: whole ones of 40 characters or more, with the shorter one after them. A name, a path or a sentence is none. */
const KEY_LINES = new RegExp(`[A-Za-z0-9+/]{40,}={0,2}(?:${GAP}+[A-Za-z0-9+/]{40,}={0,2})*(?:${GAP}+[A-Za-z0-9+/]{1,39}={0,2}(?=${GAP}|["']|$))?`, "g");
/** The one line of a key that was cut right after it began, or whose end is all that was read: alone on its line. */
const KEY_START = new RegExp(`^${GAP}+[A-Za-z0-9+/]{1,39}={0,2}(?=${GAP}*$|(?:[ \\t\\r]|\\\\[rt])*(?:\\n|\\\\n))`);
/** A line that holds a key's line, and one that can only be the short last one. */
const KEY_LINE = /[A-Za-z0-9+/]{40}/;
const KEY_LAST = /^[ \t]*[A-Za-z0-9+/]{1,39}={0,2}[ \t]*$/;

const logPath = (logsDir, jobId) => join(String(logsDir), `${sanitizeJobId(jobId)}.log`);

/** Every reading of a `.env`'s lines, as `[name, value]`: quoted or not, with and without what follows a `#`, and a quoted value of several lines. */
function settingsOf(text) {
  const lines = text.split(/\r?\n/);
  const found = [];
  for (const [i, line] of lines.entries()) {
    const [, name, raw] = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line) ?? [];
    if (name === undefined) continue;
    const quoted = /^(["'])(.*?)\1/.exec(raw)?.[2] ?? null;
    for (const value of new Set([raw.trim(), raw.replace(/\s#.*$/, "").trim(), ...(quoted === null ? [] : [quoted])])) found.push([name, value]);
    // A quote that is not closed on its line: the value goes on to the line that closes it, where one does.
    const quote = quoted === null ? /^["']/.exec(raw)?.[0] : undefined;
    const end = quote === undefined ? -1 : lines.findIndex((next, at) => at > i && next.includes(quote));
    if (end > i) found.push([name, [raw.slice(1), ...lines.slice(i + 1, end), lines[end].slice(0, lines[end].indexOf(quote))].join("\n")]);
  }
  return found;
}

/**
 * The values to take out of a raw log on this machine: `{ values, known }`, what `env` and the `.env` of the deployment in `dir`
 * hold that is a secret by its name, by its shape, or because the deployment hands it to its jobs (`deploymentSecretValues`,
 * the worker's own list). The file is read more widely than any loader does, since a value too many only blanks out more.
 * `known` is false where no `.env` is there: this console then knows only its own environment's, and the log says so. It
 * throws where a file is there and could not be read: a log is then not shown, since nobody knows what to take out. The
 * values are used and dropped; none is returned to a page.
 */
export function runLogSecrets({ dir, env = {}, fs = nodeFs, readEnvFile = readDeploymentEnv }) {
  const file = readEnvFile({ dir, fs });
  if (file.bytes === null && !file.absent) throw Object.assign(new Error("the deployment's settings could not be read"), { code: "RUN_LOG_SECRETS_UNREAD" });
  const settings = file.bytes === null ? [] : settingsOf(file.bytes.toString("utf8"));
  return { values: deploymentSecretValues([...settings, ...Object.entries(env ?? {})]), known: file.bytes !== null };
}

/**
 * `text` with its private keys taken out. A block with both its lines goes whole. Where one of them is missing, only what reads as a
 * key's lines goes: after a `BEGIN` that nothing ends (a key still being written, or the words alone in a sentence), and right before
 * an `END` that nothing began (`beforeEnd`: `tail` of a key's file, or a read that began inside one). Everything else stays.
 */
function withoutKeyBlocks(text, cut) {
  const marks = [...text.matchAll(KEY_MARK)];
  if (marks.length === 0) return text;
  const lines = (part) => part.replace(KEY_LINES, REDACTED);
  let out = "";
  let at = 0;
  let open = false;
  for (let i = 0; i < marks.length; i += 1) {
    const mark = marks[i];
    const before = text.slice(at, mark.index);
    out += open ? openKey(before, lines) : mark[1] === "END" ? beforeEnd(before, lines, cut && i === 0) : before;
    const next = marks[i + 1];
    const whole = mark[1] === "BEGIN" && next?.[1] === "END" && next.index - mark.index <= KEY_BLOCK_CHARS;
    const last = whole ? next : mark;
    if (whole) i += 1;
    out += REDACTED;
    at = last.index + last[0].length;
    open = mark[1] === "BEGIN" && !whole;
  }
  const rest = text.slice(at);
  return out + (open ? openKey(rest, lines) : rest);
}
/**
 * `part`, the text before an `END` without its `BEGIN`: from that line upwards every line that holds a key's line loses it, up to the first
 * that holds none, so an `END` that only stands in a sentence takes nothing with it. The key's short last line goes with the line above it,
 * and alone where the read began past the file's start (`cut`): the rest of its key can then be what was not read.
 */
function beforeEnd(part, lines, cut) {
  // The lines and, at the odd places, what parts them, also as it stands in one line of JSON.
  const bits = part.split(/(\r?\n|(?:\\r)?\\n)/);
  let at = bits.length - 1;
  const own = bits[at].trim() === "";
  bits[at] = lines(bits[at]);
  at -= 2;
  while (at >= 0 && bits[at].trim() === "") at -= 2;
  if (own && at >= 0 && KEY_LAST.test(bits[at]) && (cut || KEY_LINE.test(bits[at - 2] ?? ""))) {
    bits[at] = REDACTED;
    at -= 2;
  }
  for (; at >= 0 && KEY_LINE.test(bits[at]); at -= 2) bits[at] = lines(bits[at]);
  return bits.join("");
}
const openKey = (part, lines) => lines(part.replace(KEY_START, REDACTED));

/** The redactor of a raw log: `values` (`runLogSecrets`), every token shape, any URL's password and a private key's lines. */
export function runLogRedactor(values = []) {
  const redact = makeRedactor({ values });
  return (text, { cut = false } = {}) => redact(withoutKeyBlocks(String(text ?? ""), cut));
}

/**
 * Whether this machine holds the log of a run: `{ state }`, `here` (with `elsewhere: <host>` where the run's record is of
 * another machine, so the file is an earlier attempt's), `elsewhere` with its `host`, `none`, or `unread` where the folder
 * could not be asked. Only that it is there: never its size, its name or a line.
 */
export function runLogState({ logsDir, record, self = null, fs = nodeFs }) {
  const host = typeof record?.host === "string" && record.host !== "" ? record.host : null;
  const foreign = host !== null && typeof self === "string" && self !== "" && host !== self;
  try {
    if (fs.lstatSync(logPath(logsDir, record?.jobId)).isFile()) return { state: "here", ...(foreign ? { elsewhere: host } : {}) };
  } catch (error) {
    if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") return { state: "unread" };
  }
  return foreign ? { state: "elsewhere", host } : { state: "none" };
}

/** `line` as it is sent: its first `RUN_LOG_LINE_CHARS` characters, never half of a pair, and how many were left out. */
function lineOf(line) {
  if (line.length <= RUN_LOG_LINE_CHARS) return scrubControls(line);
  const at = /[\uD800-\uDBFF]/.test(line[RUN_LOG_LINE_CHARS - 1]) ? RUN_LOG_LINE_CHARS - 1 : RUN_LOG_LINE_CHARS;
  return `${scrubControls(line.slice(0, at))} [${(line.length - at).toLocaleString("en-US")} more characters of this line are not shown]`;
}

/**
 * The last lines of `jobId`'s log: `{ lines, cut, more, blanked, shortened }`, `cut` where the read began past the file's first byte
 * (its first, partial line dropped), `more` where lines before these were read and left out, `blanked` where something was
 * taken out as a secret and `shortened` where a line shown is not whole; `{ missing: true }` where there is no such
 * file, `{ refused: true }` for anything that is not a regular file. Any other failure throws, with no line in its message.
 */
export function readRunLog({ logsDir, jobId, redact = runLogRedactor(), fs = nodeFs, lines = RUN_LOG_LINES }) {
  let fd;
  try {
    fd = fs.openSync(logPath(logsDir, jobId), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  } catch (error) {
    if (error?.code === "ENOENT") return { missing: true };
    // ELOOP, and EMLINK on FreeBSD: a link stands where the log belongs.
    if (error?.code === "ELOOP" || error?.code === "EMLINK") return { refused: true };
    throw error;
  }
  let text;
  let cut;
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { refused: true };
    const length = Math.min(st.size, RUN_LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    let got = 0;
    // One read may answer less than it was asked for; none at all means the file got shorter meanwhile.
    while (got < length) {
      const n = fs.readSync(fd, buffer, got, length - got, st.size - length + got);
      if (n === 0) break;
      got += n;
    }
    cut = length < st.size;
    text = buffer.toString("utf8", 0, got);
  } finally {
    fs.closeSync(fd);
  }
  if (cut) {
    const at = text.indexOf("\n");
    text = at < 0 ? "" : text.slice(at + 1);
  }
  // The runner writes a blank line before each of its events (issue #224); `/dispatch logs` drops them as well.
  const clean = redact(text, { cut });
  const all = clean.split("\n").filter((line) => line.trim() !== "");
  const shown = all.slice(-lines);
  return { lines: shown.map(lineOf), cut, more: all.length > shown.length, blanked: clean !== text, shortened: shown.some((line) => line.length > RUN_LOG_LINE_CHARS) };
}
