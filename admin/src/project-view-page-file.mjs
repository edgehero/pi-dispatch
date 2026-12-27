/**
 * The file a custom view names (issue #1329, `INT-PROJECT-VIEW`), read for the person who is about to adopt it: `readViewPage`.
 *
 * AS ANYONE MAY OPEN IT. The page is then shown to every reader of the project, so it is read as a viewer reads a kept file: one that a
 * request of the run named (issue #1405) is an operator's alone and never becomes a view.
 *
 * WHAT A PERSON SAW IS WHAT IS KEPT. The answer carries the text and its sha256. A run's file is copied into the view by that hash; an
 * always-on automation's page stays its own, and the view shows whatever it keeps there next.
 */
import { createHash } from "node:crypto";
import { ARTIFACTS_CHUNK_BYTES } from "@edgehero/pi-dispatch/artifacts-channel";
import { htmlDocument } from "@edgehero/pi-dispatch/artifacts-record";
import { PROJECT_VIEW_PAGE_MAX_BYTES } from "@edgehero/pi-dispatch/project-view";

const refuse = (why) => ({ refusal: `${why}; nothing was changed` });

/** The words a page of its own may not be mistaken by: those of the console's own buttons that decide something. */
const DECIDES = Object.freeze(["Approve", "Confirm", "Merge", "Allow"]);
/** Which of them the page's text has where a button or a script would start with one. A hint for the person who looks, never a wall: a page can draw any word. */
export function decidingWords(text) {
  return DECIDES.filter((word) => new RegExp(`(?:[>"'\`]|&gt;)\\s*${word}\\b`, "i").test(text));
}

/** A kept file of another machine, whole: its bytes held to the size and the sha256 its manifest says, or null. */
async function whole(remote) {
  const { entry } = remote;
  const parts = [];
  let offset = 0;
  try {
    if (entry.size > PROJECT_VIEW_PAGE_MAX_BYTES) return { tooLong: true };
    while (offset < entry.size) {
      const got = await remote.chunk(offset);
      if (!Buffer.isBuffer(got?.data) || got.offset !== offset || got.data.length !== Math.min(ARTIFACTS_CHUNK_BYTES, entry.size - offset)) return null;
      parts.push(got.data);
      offset += got.data.length;
    }
  } finally {
    remote.close?.();
  }
  const bytes = Buffer.concat(parts);
  return createHash("sha256").update(bytes).digest("hex") === entry.sha256 ? { bytes } : null;
}

/** The host an always-on automation runs on and the project it belongs to, from the snapshot's rows: `{ host }`, or `{ refusal }`. */
function residentOf(rows, name, project) {
  if (!Array.isArray(rows)) return refuse("which always-on automations there are could not be read");
  const row = rows.find((r) => r?.name === name);
  if ((row?.entry?.project ?? row?.project ?? null) !== project) return refuse(`${name} is no always-on automation of ${project}, whose pages alone may be a view of it`);
  return { host: row.lease?.host ?? row.entry?.worker ?? null };
}

/**
 * `{ text, sha256, host }`, or `{ refusal }`. `page` is a judged spec's, `project` the project the view is of; `fleet` the read model.
 */
export async function readViewPage(fleet, page, { project }) {
  const resident = page.resident !== undefined;
  let host = page.host ?? null;
  if (resident) {
    const snapshot = await fleet.snapshot().catch(() => null);
    const at = residentOf(snapshot?.residents?.rows, page.resident, project);
    if (at.refusal) return at;
    host = at.host;
  }
  const self = fleet.selfHost();
  const local = host === null || host === self;
  const asks = resident ? null : await fleet.requestAsks(page.run, local ? null : host);
  const opts = { operator: false, asks };
  let got = null;
  if (local) got = resident ? fleet.residentPageFile(page.resident, page.name) : fleet.artifactFile(page.run, page.name, opts);
  else {
    got = await (resident ? fleet.hostResidentPageFile(page.resident, page.name, host) : fleet.hostArtifactFile(page.run, page.name, host, opts));
    if (typeof got?.chunk === "function") got = await whole(got) ?? { unreadable: true };
  }
  const what = `${page.name}, ${resident ? `${page.resident}'s page` : `${page.run}'s file`}`;
  const where = host === null ? "this console's machine" : host;
  if (got?.operators === true) return refuse(`${what}, is an operator's alone, since the run's request named it, and a view is everybody's`);
  if (got?.missing) return refuse(`${where} keeps no ${what}${host === null && !resident ? ": name the machine that does" : ""}`);
  if (got?.tooLong || got?.bytes?.length > PROJECT_VIEW_PAGE_MAX_BYTES) return refuse(`${what}, is over ${PROJECT_VIEW_PAGE_MAX_BYTES / 1024} KiB, the most a view's page may be`);
  if (!Buffer.isBuffer(got?.bytes)) return refuse(`${what}, could not be read from ${where}${typeof got?.unavailable === "string" ? " now" : ""}`);
  if (!htmlDocument(got.bytes)) return refuse(`${what}, is no HTML page: one starts with <!doctype html>`);
  const text = got.bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(got.bytes)) return refuse(`${what}, is not UTF-8 text`);
  return { text, sha256: createHash("sha256").update(got.bytes).digest("hex"), host };
}
