import { PAGES } from "../../src/console/pages.mjs";

/**
 * Every drawn state of a page, read by somebody else (issue #1361). A state's file is of one role; `drawnAs("agent", draw)` draws the
 * same state as an agent's token or a viewer reads it, so a test over all of them needs no second list of states. A page that is an
 * operator's alone is never drawn for another: the console refuses it before it draws (`roleMeets`).
 */
let reader = null;
export const readerOf = (page, role) => (reader === null || PAGES[page]?.auth === "operator" ? role : reader);
export async function drawnAs(role, draw) {
  reader = role;
  try { return String(await draw()); } finally { reader = null; }
}
