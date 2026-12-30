import { CONSOLE_SCRIPT } from "../../src/console/script.mjs";
import { Event, fakeStorage, runConsoleScript } from "./script-dom.mjs";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const BAR = '<div class="confirm"><button type="button" data-confirm>Yes</button></div>';

/** Where the browser goes once the form of `action` on the page `markup` was previewed and confirmed, the confirm answering `body` (issue #1724). */
export async function wentTo(action, markup, url, body = {}) {
  const fetch = (to) => Promise.resolve({ status: 200, ok: true, headers: { get: () => null }, json: () => Promise.resolve(String(to).endsWith("/preview") ? { ticket: "t".repeat(43), html: BAR, confirmLabel: "Yes" } : { ok: true, html: "", change: { summary: "x" }, ...body }) });
  const world = runConsoleScript(CONSOLE_SCRIPT, markup, { url, fetch, sessionStorage: fakeStorage() });
  const form = world.document.querySelector(`form[data-action="${action}"]`);
  world.submit(form, form.querySelector("button[type=submit]") ?? world.document.querySelector(`button[form="${form.getAttribute("id")}"]`));
  await settle();
  world.document.querySelector("[data-confirm]").dispatchEvent(new Event("click", { bubbles: true }));
  for (let i = 0; i < 4; i += 1) await settle();
  return world.location.assigned;
}
