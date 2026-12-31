/**
 * The words a call about a request carries (issue #1736): what the person said, why a request is no longer needed, and where the work was
 * done. Judged in one place for a session and for a person, and light, since the action table reads it.
 */
import { makeRedactor } from "@edgehero/pi-dispatch/redact-secrets";

/** The console's action behind each act of a grant, and the grant's word for it. */
export const REQUEST_GRANT_OF_ACTION = Object.freeze({ "question-withdraw": "withdraw" });
/** The acts a grant can name on this console, in the order its form shows them. */
export const REQUEST_ACTS = Object.freeze(["withdraw"]);
export const REQUEST_ACT_WORDS = Object.freeze({ withdraw: "withdraw a request", answer: "answer a question", report: "report a To do", tick: "tick its steps" });
export const ON_WORD_OF_MAX = 500;
export const WHY_MAX = 300;
export const LINK_MAX = 300;
const redact = makeRedactor({});

/** The three fields of an act's words, for its action's `fields`. */
export const REQUEST_SAID_FIELDS = Object.freeze(["onWordOf", "why", "link"]);
/** What a reader does not see: the audit log would write each out in eight characters or more, and then cut the end of what was said. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}\p{Cs}\u2065\u2800\u115f\u1160\u3164\uffa0\ufff0-\ufff8\u{e0000}-\u{e0fff}]+/gu;
/** A link that says where the work was done: an https address without a sign-in in it, or a forge's own reference (`acme/api#12`). */
function linkOf(text) {
  if (/^(?:[a-z]+:)?[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)+[#!][1-9][0-9]{0,9}$/.test(text)) return text;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.username === "" && url.password === "" ? url.href : null;
  } catch { return null; }
}

/**
 * What a call says in words, `{ said }` or `{ refusal }`: `onWordOf` what the person said, `why` a request goes and `link` where it was
 * done. A session must send the first, and `why` with a withdrawal; a person may send any. Too long is refused, never cut: half of what
 * somebody said can say the opposite.
 */
export function saidOfBody(body, { session = false, act = null } = {}) {
  const said = {};
  for (const [key, max, name] of [["onWordOf", ON_WORD_OF_MAX, "what the person said (onWordOf)"], ["why", WHY_MAX, "the reason (why)"], ["link", LINK_MAX, "the link"]]) {
    const raw = body?.[key];
    if (raw === undefined || raw === null || raw === "") continue;
    if (typeof raw !== "string") return { refusal: `${name} must be text. Nothing was changed.` };
    const text = redact(raw).replace(HIDDEN, " ").replace(/ {2,}/g, " ").trim();
    if (text === "") continue;
    // An address is kept as it is asked for, which can be longer than it was typed.
    const kept = key === "link" ? linkOf(text) : text;
    if (kept === null) return { refusal: "The link is an https address, or an issue or pull request like acme/api#12. Nothing was changed." };
    if (kept.length > max) return { refusal: `${name} is longer than ${max} characters.${key === "link" ? "" : " Quote the part that says it."} Nothing was changed.` };
    said[key] = kept;
  }
  if (session && said.onWordOf === undefined) return { refusal: "A session acts on a person's words alone: quote what they said (onWordOf, or --on-word-of in a terminal). Nothing was changed." };
  if (session && act === "withdraw" && said.why === undefined) return { refusal: "Say why the request is no longer needed (why, or --reason in a terminal). Nothing was changed." };
  return { said };
}
