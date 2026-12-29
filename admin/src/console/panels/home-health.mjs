/**
 * The health targets that are off, as one line under Home's line of health (issue #1316, the WorkHomeCalm card's `p-whc-work`): each with its
 * project and for how long. A read that failed is said. A target that is not known for a moment says nothing here, and one that has not
 * been known for a day does, since nobody would hear of it otherwise. Nothing is ever called healthy: no line is only that none is off.
 */
import { html } from "../html.mjs";
import { hrefOf } from "../addresses.mjs";
import { ageText, count, plural } from "./common.mjs";

/** How long a target may be not known before Home says it. */
export const HOME_HEALTH_UNKNOWN_MS = 24 * 60 * 60_000;
/** The most targets the line names; the rest are a count. */
export const HOME_HEALTH_MAX = 3;
const MEASURED = Object.freeze({ "ci-red-hours": "red CI", "open-items": "open issues", "oldest-open-days": "the oldest open issue" });
const measured = (t) => MEASURED[t.measure] ?? (t.probe === null ? "a probe" : `probe ${t.probe}`);

export function homeHealthLine(health, now) {
  if (health === undefined || health === null) return null;
  const say = (words) => html`<p class="fl__h tone-attention"><span class="dot"></span><span>${words}</span></p>`;
  if (health.state !== "read") return say("Health targets: not read this time, so one that is off may be missing.");
  const all = Object.entries(health.projects).flatMap(([project, p]) => p.targets.map((t) => ({ ...t, project })));
  const off = all.filter((t) => t.state === "off").sort((a, b) => (a.offSince ?? Infinity) - (b.offSince ?? Infinity));
  const dark = all.filter((t) => t.state === "unknown" && t.unknown?.since !== null && t.unknown !== null && now - t.unknown.since >= HOME_HEALTH_UNKNOWN_MS).sort((a, b) => a.unknown.since - b.unknown.since);
  const named = (rows, since) => html`${rows.slice(0, HOME_HEALTH_MAX).map((t, i) => html`${i > 0 ? "; " : null}<a class="link" href="${hrefOf("project-home", { id: t.project })}#p-wp-health">${t.project}</a>, ${measured(t)}, ${since(t) === null ? "since when is not known" : `for ${ageText(Math.max(0, now - since(t)))}`}`)}${rows.length > HOME_HEALTH_MAX ? `; and ${count(rows.length - HOME_HEALTH_MAX)} more` : null}.`;
  const lines = [
    off.length === 0 ? null : say(html`<b>${plural(off.length, "health target")} ${off.length === 1 ? "is" : "are"} off:</b> ${named(off, (t) => t.offSince)}`),
    dark.length === 0 ? null : say(html`<b>${plural(dark.length, "health target")} ${dark.length === 1 ? "is" : "are"} not known:</b> ${named(dark, (t) => t.unknown.since)}`),
  ].filter((l) => l !== null);
  return lines.length === 0 ? null : html`${lines}`;
}
