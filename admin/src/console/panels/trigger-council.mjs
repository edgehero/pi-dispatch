/**
 * When it asks (issue #1242, the WorkAutomationEdit card's `p-wae-council`): whether its project's council looks at an automation's
 * requests before they reach a person. A person's switch (`run.council`, through `trigger-run-set`): off only sends the person
 * more, so the press applies at once, with its Undo; on opens a preview, since the members' providers read each request.
 *
 * Drawn where it says something: the fleet has a project with a council, or this automation leaves one out already. Not for a watch
 * rule or a command, whose runs ask nothing, and not for an agent, whose copy of a trigger does not hold it.
 */
import { councilOn } from "@edgehero/pi-dispatch/council-settings";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered } from "./common.mjs";

export const TRIGGER_COUNCIL_WORDS = Object.freeze({
  title: "When it asks",
  what: "it votes on this automation's requests with named choices before they reach you",
  whatViewer: "it votes on this automation's requests with named choices before they reach a person",
  foot: "Off: every request of this automation comes straight to you. What a council may decide is its project's, under the project's Settings.",
  footViewer: "Off: every request of this automation comes straight to a person. What a council may decide is its project's.",
});

/** What the card says: `{ on, acts, projects }`, the projects whose council is on by name, or null where it is not drawn. */
function settingOf(v) {
  const t = v?.data?.triggerDetail?.trigger ?? v?.data?.triggerGets?.trigger ?? null;
  if (t === null || v.role === "agent" || t.type === "watch" || t.command) return null;
  const projects = (Array.isArray(v.data?.snapshot?.projects?.projects) ? v.data.snapshot.projects.projects : []).filter((p) => councilOn(p?.council)).map((p) => p.id);
  if (projects.length === 0 && t.council !== false) return null;
  return { on: t.council !== false, projects, acts: changesOffered(v) && typeof v.data?.triggerGets?.pageDigest === "string" && Number.isSafeInteger(v.query?.index) };
}
/** Whose council looks first, one said as one and several as several: one sentence for the switch and for the closed part's line. */
const looksFirst = (projects) => (projects.length === 0 || projects.length > 3 ? "its project's council looks first" : `${listed(projects.map((id) => `${id}'s`))} council${projects.length === 1 ? " looks" : "s look"} first`);

export function triggerCouncil(v) {
  const body = councilBody(v);
  return body === null ? null : ui.card({ title: TRIGGER_COUNCIL_WORDS.title, body });
}

/** The switch and its foot, the card's body, or null where it is not drawn. */
function councilBody(v) {
  const s = settingOf(v);
  if (s === null) return null;
  const { on, acts, projects } = s;
  const operator = v.role === "operator";
  const whose = looksFirst(projects).replace(/^its project's/, "Its project's");
  const digest = v.data?.triggerGets?.pageDigest;
  const label = "The council looks first";
  const sw = acts ? ui.switchHtml({ action: "trigger-run-set", hidden: [["index", v.query.index, "int"], ["pageDigest", digest], ["key", "council"], ["value", on ? "false" : "true", "json"]], on, label }) : ui.switchHtml({ on, label });
  const W = TRIGGER_COUNCIL_WORDS;
  return html`<ul class="setl"><li class="setr"><span><b>${whose}</b><small>${operator ? W.what : W.whatViewer}</small></span>${sw}</li></ul><p class="wf-sys__l">${operator ? W.foot : W.footViewer}</p>`;
}

/**
 * When it asks as the Edit tab's part draws it (issue #1359): its line and its body, or null where the card is not drawn. The switch
 * stays its own press, at once or after a preview, as on the card above.
 */
export function triggerCouncilPart(v) {
  const s = settingOf(v);
  if (s === null) return null;
  const body = councilBody(v);
  return { line: s.on ? looksFirst(s.projects) : "every request comes straight to you", body };
}
