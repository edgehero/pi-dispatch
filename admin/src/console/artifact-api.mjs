/**
 * `GET /api/artifact?id=<run>&name=<file>[&host=<host>]` (issue #920, `REQ-FORGE-JOB-ARTIFACTS`, `REQ-CONSOLE-SECURITY`):
 * one file a forge job kept in /artifacts, from this host's store or (issue #942) from the store of the host that kept
 * it, to a signed-in operator or viewer. The first agent-written bytes the console serves, so every line here is about
 * what a browser may do with them. `resident=<name>` in place of `id` (issue #1162) names one of a resident's pages, the
 * files its `/pages` folder left in the same store, served by every rule below. `week=<project>.<Monday>` (issue #1668) names the picture
 * of a project's week, and `ask=<question id>.<start of its digest>` (issue #1704) one an always-on automation shows with its question; every one
 * of both is an operator's.
 *
 *   - Never to an agent token, although an agent passes every viewer route (`roleRefusal`): a run's files are for the
 *     people who review it, and an agent reading them would be another way for one job's output to reach another.
 *     Refused before anything is read here or asked of another host.
 *   - The name is looked up in the run's manifest, never joined from the request (`artifactFile`, read-model.mjs), and
 *     the file is opened without following a link and must be the manifest's size.
 *   - The type is the manifest's, judged by content when the file was kept: only the four image types and plain text are
 *     sent inline, everything else as `application/octet-stream` and an attachment, so an SVG is never rendered as one
 *     (it was kept as text or binary in the first place).
 *   - An HTML page is rendered only where this console's host says so (`PI_ARTIFACTS_RENDER_HTML=1`, issue #1162), and
 *     only a file kept as text whose first bytes, after an optional byte order mark and whitespace, are `<!doctype html`
 *     in any case (`htmlDocument`, judged on this host's bytes or the first chunk another host sent). It is sent as
 *     `text/html` under `ARTIFACT_HTML_CSP`, a sandbox with no `allow-*` token, so it may draw itself with inline CSS and
 *     inline images and may run, load and send nothing. With the setting off, or any other file, it is plain text as
 *     before. The manifest's type stays `text/plain` either way, so an older console reading the same store still takes it.
 *   - Every other answer carries `ARTIFACT_CSP`, a sandbox with nothing allowed and no style, so even a browser that
 *     decided to render a file as a page would run no script, load nothing and post nowhere on the console's origin. The
 *     console's other security headers (nosniff, no-store, same-origin resource policy, no framing) stay as every route
 *     sets them, and an HTML answer repeats nosniff.
 *   - A file a request of the run named (issue #1405: an image in its details) is an OPERATOR'S: anyone else is refused, here
 *     and in the frame, this host's and another's, before a byte of it is read or asked for. The redactor reads text and
 *     not pixels, so what such a picture shows was cleaned by nobody. The mark is the manifest's and the rule the reader's
 *     (`artifactFile`, `hostArtifactFile`), which answer `{ operators: true }` unless told that an operator asks. The run's
 *     record has a say beside the mark (issue #1271: `requestAsks`, asked for anyone but an operator): a run that ran on two
 *     hosts keeps files on both, and where the record says its request shows images and the manifest served from does not
 *     account for them, or the record is there and cannot be read, every file of that manifest is an operator's.
 *   - A read is not audited, as a transcript's is not (`INT-CONSOLE-AUDIT-LOG` names writes, sign-ins and refusals).
 *
 * `GET /api/artifact/frame` (issue #1192, `INT-ARTIFACTS-STORE-CONTRACT` "Inside the console"): the same file, by the same
 * query and every rule above, for the frame the console's `/runs/kept` page and an Overview pin draw it in. It differs in
 * three things and no other:
 *   - it is the ONE answer the console lets a page of its own frame (`frame-ancestors 'self'`, `x-frame-options:
 *     SAMEORIGIN`); every other answer keeps `frame-ancestors 'none'` and `DENY`;
 *   - it serves text alone (a page or plain text): an image is drawn by the page itself from `/api/artifact`, and any other
 *     file is refused with a sentence, never sent as an attachment into a frame;
 *   - with `PI_ARTIFACTS_SCRIPTS=1` beside `PI_ARTIFACTS_RENDER_HTML=1`, an HTML document runs its own inline scripts under
 *     `ARTIFACT_SCRIPTS_CSP`. Sealed twice: the frame carries `sandbox="allow-scripts"` and never `allow-same-origin`,
 *     and this answer's own policy carries the same sandbox, so the page is an opaque origin even when the frame's
 *     address is opened by itself in a tab. It reads no console cookie or storage, calls no console route with a
 *     person's session, and loads, fetches, posts and navigates to nothing by address (the console's own `frame-src
 *     'self'` also stops the frame navigating itself elsewhere). Browsers leave WebRTC and DNS prefetch outside every
 *     policy, so a page could tell a server that it was opened; it holds nothing of the console's to send.
 * Every answer of this route's handler, a refusal too, is text a person reads inside the frame, under the frame's own
 * headers: a JSON error under the console's `frame-ancestors 'none'` would draw as a blocked frame that says nothing.
 * The server's own refusals before any handler runs (a session that ended, a refused Host, a store it cannot read) stay
 * JSON under `DENY`, so such a frame draws blank and closed, and the page around it says the session ended.
 * A load the framed page started itself (`Sec-Fetch-Site: cross-site`, its origin being opaque) is refused, so a page
 * cannot put another kept file in its own place.
 *
 * ANOTHER HOST'S FILE (issue #942, `INT-ARTIFACTS-CHANNEL`): asked for where `host` names a host other than this one, and
 * then of that host alone (issue #1271): two hosts can keep a file of one run under one name, each its own, so this host's is
 * never sent for a link that names another. Without `host`, this host's store is the only one read
 * (`hostArtifactFile`, read-model.mjs, asks a live host). Every rule above
 * holds, and one more: the bytes are the manifest's. The entry (name, type, size, sha256) is the one in the manifest
 * this console asked that host for and validated, looked up by the request's name, so nothing a chunk's reply says
 * sets a header. The headers go once the first chunk has arrived, the bytes a chunk at a time as they arrive, each held
 * to its expected offset and length under a running sha256, and the LAST chunk only once the digest and the count of
 * every byte are the manifest's. Anything else destroys the connection, so a browser never receives a complete answer
 * that is not the manifest's file: it sees a body shorter than its length, which it treats as a failed download.
 * Nothing is kept on this host's disk. A request that the host cannot answer is answered before any header, with a
 * fixed sentence that names nothing from the request.
 */
import { createHash } from "node:crypto";
import { ARTIFACTS_CHUNK_BYTES } from "@edgehero/pi-dispatch/artifacts-channel";
import { htmlDocument } from "@edgehero/pi-dispatch/artifacts-record";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { isProjectViewId, PAGE_SHA_RE } from "@edgehero/pi-dispatch/project-view";
import { isProjectId } from "@edgehero/pi-dispatch/projects";
import { isGivenPicture } from "../given-view.mjs";
import { CUSTOM_VIEW_OFF, customViewOff } from "./project-view-custom.mjs";

export { htmlDocument };

/** The types sent inline; anything else is an attachment. */
export const ARTIFACT_INLINE_TYPES = Object.freeze(["image/png", "image/jpeg", "image/gif", "image/webp", "text/plain"]);

/** The policy every artifact answer carries: a sandboxed document that may run, load and send nothing. */
export const ARTIFACT_CSP = "sandbox; default-src 'none'; img-src 'self'; style-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
/**
 * The policy a rendered HTML page carries (issue #1162): the same sandbox with no `allow-*` token (no script, form, popup
 * or same origin), its own inline styles and `data:` images, and nothing else from anywhere.
 */
export const ARTIFACT_HTML_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

/**
 * The frame's policies (issue #1192): `ARTIFACT_CSP` and `ARTIFACT_HTML_CSP` with `frame-ancestors 'self'`, so the
 * console's own pages may frame them, and `ARTIFACT_SCRIPTS_CSP` for a page whose scripts run: the sandbox with
 * `allow-scripts` alone, scripts and styles inline only, `data:` images, and nothing by address.
 *
 * Text in the frame takes inline styles, where `ARTIFACT_CSP` takes none: a `text/plain` answer (nosniff) holds no markup
 * of its author's, and the one inline style is the browser's own viewer's, which wraps the lines. Without it Chrome
 * draws each line whole, so a pin 150 pixels high showed a sentence cut at its frame's edge.
 */
export const ARTIFACT_FRAME_CSP = "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
export const ARTIFACT_HTML_FRAME_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
export const ARTIFACT_SCRIPTS_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

/**
 * What a request for another host's file is answered with before any byte (issue #942), by the reader's or the
 * channel's word: `[status, sentence]`, the sentence fixed, so it names no host, run or file the request gave.
 */
export const HOST_ARTIFACT_REFUSALS = Object.freeze({
  missing: Object.freeze([404, "the host that keeps this run's files keeps no such file"]),
  "not-running": Object.freeze([503, "the host that keeps this file is not running now"]),
  "no-answer": Object.freeze([503, "the host that keeps this file did not answer in time, or runs an earlier version that cannot send files"]),
  busy: Object.freeze([503, "the host that keeps this file is busy sending other files; try again shortly"]),
  full: Object.freeze([503, "this console is already fetching as many files from other hosts as it takes at once; try again shortly"]),
  changed: Object.freeze([503, "the file on the host that keeps it is no longer the one its manifest lists"]),
  unreadable: Object.freeze([503, "the file could not be read on the host that keeps it"]),
  // Issue #1162: a resident's page asked of a host whose release cannot send one.
  earlier: Object.freeze([503, "that host runs an earlier version, which cannot send this file"]),
});

/**
 * The headers for a file of `type` named `name` (the name is held to the artifact charset, so it needs no quoting). `html`
 * is the caller's decision (issue #1162: the setting on, and `htmlDocument` of a file kept as text): only then is it
 * `text/html` under `ARTIFACT_HTML_CSP`, and `html` on any other type changes nothing.
 */
export function artifactHeaders({ type, name, length, html = false }) {
  if (html === true && type === "text/plain") {
    return {
      "content-type": "text/html; charset=utf-8",
      "content-length": String(length),
      "content-disposition": `inline; filename="${name}"`,
      "content-security-policy": ARTIFACT_HTML_CSP,
      "x-content-type-options": "nosniff",
    };
  }
  const inline = ARTIFACT_INLINE_TYPES.includes(type);
  return {
    "content-type": type === "text/plain" ? "text/plain; charset=utf-8" : inline ? type : "application/octet-stream",
    "content-length": String(length),
    "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
    "content-security-policy": ARTIFACT_CSP,
  };
}

/**
 * The headers of a frame's answer (issue #1192), or null for a type the frame does not take (anything but text). `html`
 * as `artifactHeaders` takes it; `scripts` is this host's `PI_ARTIFACTS_SCRIPTS`, which only an HTML document uses.
 */
export function artifactFrameHeaders({ type, name, length, html = false, scripts = false }) {
  if (type !== "text/plain") return null;
  const page = html === true;
  return {
    "content-type": page ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
    "content-length": String(length),
    "content-disposition": `inline; filename="${name}"`,
    "content-security-policy": page ? (scripts === true ? ARTIFACT_SCRIPTS_CSP : ARTIFACT_HTML_FRAME_CSP) : ARTIFACT_FRAME_CSP,
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
  };
}

/** What the frame says to a load that a framed page started rather than the console's own page (issue #1192). */
export const ARTIFACT_FRAME_ELSEWHERE = "a kept page is opened from its own page on this console, never by another page";

/** What the frame says for a file that is not text: the page draws an image itself, and anything else is a download. */
export const ARTIFACT_FRAME_NOT_TEXT = "this file is not text, so it is not drawn here; download it from its page";

/**
 * A frame's refusal (issue #1192): the sentence as plain text under the frame's own headers, so it reads inside the frame
 * where a JSON error under the console's `frame-ancestors 'none'` would draw nothing.
 */
function frameSays(ctx, status, sentence) {
  if (ctx.res.headersSent) return;
  const body = Buffer.from(`${sentence}\n`, "utf8");
  ctx.res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "content-length": String(body.length), "content-security-policy": ARTIFACT_FRAME_CSP, "x-content-type-options": "nosniff", "x-frame-options": "SAMEORIGIN" });
  ctx.res.end(body);
}

/**
 * What an agent token is told for either subject, a run's files or a resident's pages (issue #1177): the refusal holds
 * for both, so its words name both.
 */
export const ARTIFACT_AGENT_REFUSAL = "an agent token cannot open a run's or a resident's files; sign in as a person";

/** What anyone but an operator is told for a file a request names (issue #1405): nothing about the file itself. */
export const ARTIFACT_REQUEST_REFUSAL = "this file is part of a request, so only an operator opens it";
/** The same where every file of the run is an operator's, since the request it made could not be read. */
export const ARTIFACT_UNREAD_REFUSAL = "this run's request could not be read, so only an operator opens the files it kept";
/** The same where the run's record leaves open which files its request named, by the reader's `requestDoubt` (issue #1271). */
export const ARTIFACT_DOUBT_REFUSALS = Object.freeze({
  images: "this run's request shows images, and nothing says which of the files kept with this one they are, so only an operator opens them",
  record: "this run's record could not be read, so whether its request named this file is not known, and only an operator opens it; reload to ask again",
});
/** What anyone but an operator is told, by the reader's `{ operators: true, ... }`. */
const operatorsRefusal = (got) => ARTIFACT_DOUBT_REFUSALS[got.requestDoubt] ?? (got.requestUnread === true ? ARTIFACT_UNREAD_REFUSAL : ARTIFACT_REQUEST_REFUSAL);

/** How each subject's file is read: on this host, on another, and what is said where this host has none. */
const FILE_READS = Object.freeze({
  id: { here: "artifactFile", there: "hostArtifactFile", none: "this host keeps no such file for that run" },
  resident: { here: "residentPageFile", there: "hostResidentPageFile", none: "this host keeps no such page for that resident" },
  week: { here: "weekPictureFile", there: "hostWeekPictureFile", none: "this host keeps no such picture for that week" },
  ask: { here: "askPictureFile", there: "hostAskPictureFile", none: "this host keeps no such picture for that question" },
  given: { here: "givenFile", there: "hostGivenFile", none: "this file is not kept any more" },
});

export async function getArtifact(ctx) {
  return serveArtifact(ctx, false);
}

/** `GET /api/artifact/frame` (issue #1192): the same file for the console's own frame (see the header). */
export async function getArtifactFrame(ctx) {
  return serveArtifact(ctx, true);
}

/**
 * Both routes' one path. `frame` picks the frame's headers and its plain-text refusals; the query, the role, the lookup
 * and the other host's transfer are the same, so the frame can serve nothing `/api/artifact` would refuse.
 */
async function serveArtifact(ctx, frame) {
  const refuse = (status, sentence) => (frame ? frameSays(ctx, status, sentence) : ctx.json(status, { error: sentence }));
  if (ctx.session?.role === "agent") return refuse(403, ARTIFACT_AGENT_REFUSAL);
  // Issue #1192: the frame is loaded by the console's own page (`same-origin`) or opened by itself (`none`); a load a
  // framed page started (its origin opaque, so `cross-site`) would let one kept page put another in its place and have
  // its buttons' asks named as the first page's. Refused; a browser that sends no such header is not refused for it.
  const site = ctx.req?.headers?.["sec-fetch-site"];
  if (frame && typeof site === "string" && site !== "same-origin" && site !== "none") return refuse(403, ARTIFACT_FRAME_ELSEWHERE);
  const params = ctx.searchParams;
  if (frame && params.has("project")) return serveViewPage(ctx, params, refuse);
  const host = params.get("host");
  // Exactly one subject: a run (`id`), since issue #1162 a resident (`resident`), a project's week (`week`, issue #1668), an automation's question (`ask`, issue #1704), or a file a person gave pi (`given`, issue #1895).
  const subject = ["resident", "week", "ask", "given"].find((key) => params.has(key) && !params.has("id")) ?? "id";
  if ([...params.keys()].some((k) => k !== subject && k !== "name" && k !== "host") || params.getAll(subject).length !== 1 || params.getAll("name").length !== 1 || params.getAll("host").length > 1 || (host !== null && !WORKER_NAME_RE.test(host))) {
    return refuse(400, "name exactly one run id, one resident, one week, one question or one given file, one file name, and at most one host by its worker name");
  }
  const fleet = ctx.deps.pageDeps?.fleet;
  const renderHtml = ctx.deps.config?.renderHtml === true;
  // Issue #1192: scripts only beside the HTML setting, which the config already holds to; checked again here so a
  // config built some other way can never run a script in a page that is not rendered as one.
  const scripts = renderHtml && ctx.deps.config?.scripts === true;
  const headersOf = ({ type, name, length, bytes }) => {
    // Issue #1895: what somebody else may have sent is never opened here, whatever it says it is: a picture that was written anew is shown, and every other file is a download.
    if (subject === "given") return frame ? null : artifactHeaders({ type: isGivenPicture({ type }) ? type : "application/octet-stream", name, length });
    const html = renderHtml && type === "text/plain" && htmlDocument(bytes);
    return frame ? artifactFrameHeaders({ type, name, length, html, scripts }) : artifactHeaders({ type, name, length, html });
  };
  const operator = ctx.session?.role === "operator";
  // What the run's record says of its request, for anyone but an operator, before a byte is read or asked for.
  const asks = operator || subject !== "id" || typeof fleet?.requestAsks !== "function" ? null : await fleet.requestAsks(params.get("id"), host);
  if (host !== null && host !== (typeof fleet?.selfHost === "function" ? fleet.selfHost() : null)) return sendHostArtifact(ctx, fleet, host, { subject, operator, asks, headersOf, refuse });
  const local = fleet?.[FILE_READS[subject].here];
  const got = typeof local === "function" ? local.call(fleet, params.get(subject), params.get("name"), { operator, asks }) : { unreadable: true };
  if (got?.operators === true) return refuse(403, operatorsRefusal(got));
  if (got?.missing) return refuse(404, FILE_READS[subject].none);
  if (!Buffer.isBuffer(got?.bytes)) return refuse(503, "the file could not be read here");
  const headers = headersOf({ type: got.type, name: got.name, length: got.bytes.length, bytes: got.bytes });
  if (headers === null) return refuse(415, ARTIFACT_FRAME_NOT_TEXT);
  if (ctx.res.headersSent) return;
  ctx.res.writeHead(200, headers);
  ctx.res.end(got.bytes);
}

/** What a custom view's frame says of a page its view does not name. */
export const VIEW_PAGE_GONE = "this view names no such page now; reload the page it stands on";

/**
 * A custom view's own page (issue #1329): `?project=<id>&view=<id>&page=<sha256>`, the text that was adopted or that the repository's file held at
 * the commit read, never a file of a run or a resident, which have their address above. Only what that view names now is served, by its hash, under
 * the policy of a page whose scripts run and no other: a custom view that cannot run is not shown as text.
 */
async function serveViewPage(ctx, params, refuse) {
  const [project, view, page] = ["project", "view", "page"].map((k) => params.get(k));
  if ([...params.keys()].sort().join() !== "page,project,view" || !isProjectId(project) || !isProjectViewId(view) || !PAGE_SHA_RE.test(page)) return refuse(400, "name exactly one project, one of its views and that view's page");
  const off = customViewOff(ctx.deps.config, null);
  if (off !== null) return refuse(403, CUSTOM_VIEW_OFF[off]);
  const got = typeof ctx.deps.pageDeps?.fleet?.projectViews?.page !== "function" ? { unreadable: true } : await ctx.deps.pageDeps.fleet.projectViews.page(project, view, page);
  if (got?.unreadable) return refuse(503, "the page could not be read here");
  if (got?.off) return refuse(403, CUSTOM_VIEW_OFF.project);
  if (typeof got?.text !== "string") return refuse(404, VIEW_PAGE_GONE);
  const bytes = Buffer.from(got.text, "utf8");
  if (!htmlDocument(bytes)) return refuse(415, ARTIFACT_FRAME_NOT_TEXT);
  if (ctx.res.headersSent) return;
  ctx.res.writeHead(200, artifactFrameHeaders({ type: "text/plain", name: `${view}.html`, length: bytes.length, html: true, scripts: true }));
  ctx.res.end(bytes);
}

/** The refusal for an answer that is not a chunk: the reader's `unavailable` word or the channel's, else unreadable. */
function hostRefusalOf(got) {
  if (got?.missing === true) return "missing";
  if (got?.changed === true) return "changed";
  if (typeof got?.unavailable === "string" && Object.hasOwn(HOST_ARTIFACT_REFUSALS, got.unavailable)) return got.unavailable;
  if (got?.error === "host-busy") return "busy";
  if (got?.error === "host-unavailable") return "no-answer";
  if (got?.error === "host-earlier") return "earlier";
  return "unreadable";
}

/**
 * Whether `got` is the chunk at `offset` of a file of `size` bytes: exactly that offset, exactly
 * `min(ARTIFACTS_CHUNK_BYTES, size - offset)` bytes, and `last` exactly when they end the file.
 */
function chunkAt(got, offset, size) {
  return Buffer.isBuffer(got?.data) && got.offset === offset && got.data.length === Math.min(ARTIFACTS_CHUNK_BYTES, size - offset) && got.last === (offset + got.data.length === size);
}

/** Until `res` can take more, or has closed. */
function drained(res) {
  return new Promise((resolve) => {
    const done = () => {
      res.removeListener("drain", done);
      res.removeListener("close", done);
      resolve();
    };
    res.once("drain", done);
    res.once("close", done);
  });
}

/**
 * Another host's file (see the header). The transfer is closed on every path, once the answer is sent or the browser
 * has gone, which also stops the requests: a closed transfer asks the host for nothing more.
 */
async function sendHostArtifact(ctx, fleet, host, { subject = "id", operator = false, asks = null, headersOf, refuse: say }) {
  const { res, searchParams: params } = ctx;
  let remote = null;
  let gone = res.destroyed === true;
  const left = () => {
    gone = true;
    remote?.close?.();
  };
  res.once("close", left);
  try {
    const ask = fleet?.[FILE_READS[subject].there];
    remote = typeof ask === "function" ? await ask.call(fleet, params.get(subject), params.get("name"), host, { operator, asks }) : { unreadable: true };
    if (gone) return;
    if (remote?.operators === true) return say(403, operatorsRefusal(remote));
    const refuse = (got) => {
      const [status, sentence] = HOST_ARTIFACT_REFUSALS[hostRefusalOf(got)];
      return say(status, sentence);
    };
    if (typeof remote?.chunk !== "function" || typeof remote.entry !== "object" || remote.entry === null) return refuse(remote);
    const { entry } = remote;
    let got = await remote.chunk(0);
    if (gone) return;
    // Before the headers, an answer that is no chunk is refused by its own word, and a chunk that is not the first one
    // of this entry as unreadable.
    if (!chunkAt(got, 0, entry.size)) return refuse(got?.data === undefined ? got : null);
    // The first chunk is the start of the file the manifest validated, so it is what an HTML document is judged by.
    const headers = headersOf({ type: entry.type, name: entry.name, length: entry.size, bytes: got.data });
    if (headers === null) return say(415, ARTIFACT_FRAME_NOT_TEXT);
    if (res.headersSent) return;
    res.writeHead(200, headers);
    const digest = createHash("sha256");
    let offset = 0;
    for (;;) {
      digest.update(got.data);
      offset += got.data.length;
      if (got.last) {
        if (offset === entry.size && digest.digest("hex") === entry.sha256) res.end(got.data);
        else res.destroy();
        return;
      }
      if (!res.write(got.data)) await drained(res);
      if (gone) return;
      got = await remote.chunk(offset);
      if (gone) return;
      if (!chunkAt(got, offset, entry.size)) {
        res.destroy();
        return;
      }
    }
  } finally {
    res.removeListener("close", left);
    remote?.close?.();
  }
}
