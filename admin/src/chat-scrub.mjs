/**
 * Issue #1191: the fleet chat's text as the console's pages draw text. A leaf beside `panel.mjs`, so the chat's routes,
 * its service and its page's panels all take it without taking each other.
 */
import { scrubControlsPerLine } from "./panel.mjs";

/**
 * `value` with every string scrubbed as the console's pages scrub text, line by line (`scrubControlsPerLine`: a control
 * character, a direction override and an invisible one each become a space, and a line feed stays), at any depth: what
 * a page is handed of a message, a streamed part or a conversation, so the browser's renderer, which draws text as it
 * is given, draws the same as the page's own HTML. Issue #1292: the line feed stays because a message keeps its line
 * breaks (`.fc-said`) and the fleet chat's answers are read as markdown, whose lists and code blocks are lines; it was
 * a space before, so every answer drew as one line. Deeper than 32 levels is left as null.
 */
export function scrubDeep(value, depth = 0) {
  if (depth > 32) return null;
  if (typeof value === "string") return scrubControlsPerLine(value);
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth + 1));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubDeep(v, depth + 1)]));
  return value;
}
