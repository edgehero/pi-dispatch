/**
 * The console's static files and the one way they are answered (issue #1220).
 *
 * Every console response carries `cache-control: no-store` (headers.mjs), and until #1220 these did too: a browser kept
 * no copy, so the fleet chat's 241 KB bundle and the console's own script were fetched whole again on every page.
 * These files hold no session, person or deployment data, and their bytes change only with a release, so here,
 * and only here, `no-store` becomes `no-cache` with a validator: the browser keeps its copy and asks again on each
 * use, and a copy that still matches is answered 304 with no body.
 *
 * A strong ETag of the bytes, computed once when the module loads, rather than a versioned address: the script's own
 * address is in every page the console draws (and in the goldens that pin those pages byte for byte), so a version in
 * it would change every page on every edit of the script, while an ETag changes exactly when the bytes do. Every other
 * security header stays as the dispatcher set it before the route ran (CSP, nosniff, the frame and opener rules).
 */
import { createHash } from "node:crypto";
import { CHAT_SCRIPT } from "./chat-assets.generated.mjs";
import { CONSOLE_SCRIPT } from "./script.mjs";
import { CONSOLE_CSS } from "./style.mjs";
import { TIMELINE_CSS, TIMELINE_SCRIPT } from "./timeline-assets.generated.mjs";
import { BOARD_SCRIPT } from "./board-assets.generated.mjs";

/** What a static answer says about keeping it: keep a copy, ask before each use. */
export const STATIC_CACHE_CONTROL = "no-cache";

/** One static file: its bytes, its media type and the validator of exactly those bytes. */
export function staticAsset(body, mime) {
  const bytes = Buffer.from(String(body), "utf8");
  const etag = `"${createHash("sha256").update(bytes).digest("base64url")}"`;
  return Object.freeze({ body: bytes, mime, etag });
}

/** The console's static files by path. Each is served by `answerStatic`, never by a handler of its own. */
export const STATIC_ASSETS = Object.freeze({
  "/static/console.js": staticAsset(CONSOLE_SCRIPT, "text/javascript; charset=utf-8"),
  "/static/console.css": staticAsset(CONSOLE_CSS, "text/css; charset=utf-8"),
  // Issue #1191: the fleet chat's browser bytes, loaded by the chat page's and the dock's own script.
  "/static/chat.js": staticAsset(CHAT_SCRIPT, "text/javascript; charset=utf-8"),
  "/static/timeline.js": staticAsset(TIMELINE_SCRIPT, "text/javascript; charset=utf-8"),
  "/static/timeline.css": staticAsset(TIMELINE_CSS, "text/css; charset=utf-8"),
  // Issue #1294: the roadmap board's drag (SortableJS and board-client.mjs), loaded on an operator's Roadmap tab alone.
  "/static/board.js": staticAsset(BOARD_SCRIPT, "text/javascript; charset=utf-8"),
});

/**
 * Whether an `If-None-Match` value names `etag`. The comparison is the weak one RFC 9110 gives this header: a `W/`
 * prefix is ignored, a list matches when any member does, and `*` matches any current file. Anything malformed
 * matches nothing, so the full answer is sent.
 */
export function ifNoneMatchHolds(value, etag) {
  if (typeof value !== "string" || value.length === 0 || value.length > 4096) return false;
  for (const raw of value.split(",")) {
    const tag = raw.trim();
    if (tag === "*") return true;
    if ((tag.startsWith("W/") ? tag.slice(2) : tag) === etag) return true;
  }
  return false;
}

/**
 * Answer one static file: 304 with no body when the browser's copy matches, else 200 with the bytes. Both carry the
 * ETag and `no-cache`, which replaces the dispatcher's `no-store` for these answers alone. A HEAD gets the same headers
 * and Node sends no body.
 */
export function answerStatic(req, res, asset) {
  res.setHeader("cache-control", STATIC_CACHE_CONTROL);
  res.setHeader("etag", asset.etag);
  if (ifNoneMatchHolds(req.headers["if-none-match"], asset.etag)) {
    res.writeHead(304);
    res.end();
    return;
  }
  res.writeHead(200, { "content-type": asset.mime });
  res.end(asset.body);
}
