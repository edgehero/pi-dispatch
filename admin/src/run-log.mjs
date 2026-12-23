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
 *     the values the deployment's `.env` and this console's environment hold under a secret's name, read again each time
 *     (`runLogSecrets`: the console itself keeps no provider key, so what it holds of the `.env` is not enough), the token shapes
 *     the live transcript knows (`makeRedactor`), and a private key's block, also one whose start or end is outside the window.
 *     The terminal's reader does none of that: whoever reads there holds the machine. It is not a promise: a secret with no
 *     known shape that only the job held (a bundle's) passes, and the page says so.
 *   - Then each line is held to `RUN_LOG_LINE_CHARS` and its control, escape and text-direction characters are replaced
 *     (`scrubControls`, the class the terminal's viewer uses).
 *
 * Nothing here writes, logs or keeps a line, and no error carries one.
 */
import nodeFs from "node:fs";
import { join } from "node:path";
import { sanitizeJobId } from "@edgehero/pi-dispatch/run-history";
import { readDeploymentEnv } from "@edgehero/pi-dispatch/service-env";
import { REDACTED, makeRedactor, secretValuesOf } from "@edgehero/pi-dispatch/redact-secrets";
import { scrubControls } from "./panel.mjs";
import { RUN_LOG_LINES } from "./console/run-log-words.mjs";

/** How much of a log's end is read: a resident's segment log is read by the same measure. */
export const RUN_LOG_TAIL_BYTES = 256 * 1024;
/** The longest line that is sent; what is past it is counted, not sent. */
export const RUN_LOG_LINE_CHARS = 4096;

/** A private key's block: whole, open to the end of what was read, or begun before it. */
const KEY_BLOCK = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g;
const KEY_TAIL = /^(?:(?!-----BEGIN )[\s\S])*?-----END [A-Z ]{0,40}PRIVATE KEY-----/;
/** The variables of a deployment whose values are secrets by their name; a path or an image name would only blank out the log. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASS|CREDENTIAL|AUTH|_PAT$/i;

const logPath = (logsDir, jobId) => join(String(logsDir), `${sanitizeJobId(jobId)}.log`);

const isSecret = (name, value) => SECRET_NAME.test(name) || /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]+@/i.test(value);

/**
 * The values to take out of a raw log on this machine: what `env` and the `.env` of the deployment in `dir` hold under a
 * secret's name, or as a URL with a password. The file is read more widely than any loader does, since a value too many only
 * blanks out more: a line of any key, quoted or not, with and without what follows a `#`. It throws where a file is there and
 * could not be read: a log is then not shown, since nobody knows what to take out. The values are used and dropped; none is
 * returned to a page.
 */
export function runLogSecrets({ dir, env = {}, fs = nodeFs, readEnvFile = readDeploymentEnv }) {
  const values = [];
  const file = readEnvFile({ dir, fs });
  if (file.bytes === null && !file.absent) throw Object.assign(new Error("the deployment's settings could not be read"), { code: "RUN_LOG_SECRETS_UNREAD" });
  for (const line of file.bytes === null ? [] : file.bytes.toString("utf8").split(/\r?\n/)) {
    const [, name, raw] = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
    if (name === undefined) continue;
    const quoted = /^(["'])(.*?)\1/.exec(raw)?.[2] ?? null;
    for (const value of new Set([raw, raw.replace(/\s+#.*$/, ""), ...(quoted === null ? [] : [quoted])])) if (isSecret(name, value)) values.push(value);
  }
  const held = Object.fromEntries(Object.entries(env ?? {}).filter(([name, value]) => typeof value === "string" && isSecret(name, value)));
  return [...new Set(secretValuesOf(held, values))];
}

/** The redactor of a raw log: `values` (`runLogSecrets`), every token shape, any URL's password and a private key's block. */
export function runLogRedactor(values = []) {
  const redact = makeRedactor({ values });
  return (text) => redact(String(text ?? "").replace(KEY_BLOCK, REDACTED).replace(KEY_TAIL, REDACTED));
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
 * The last lines of `jobId`'s log: `{ lines, cut, more }`, `cut` where the read began past the file's first byte (its first,
 * partial line dropped), `more` where lines before these were read and left out; `{ missing: true }` where there is no such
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
  const all = redact(text).split("\n").filter((line) => line.trim() !== "");
  const shown = all.slice(-lines);
  return { lines: shown.map(lineOf), cut, more: all.length > shown.length };
}
