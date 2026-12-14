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

export function triggerCouncil(v) {
  const t = v?.data?.triggerDetail?.trigger ?? v?.data?.triggerGets?.trigger ?? null;
  if (t === null || v.role === "agent" || t.type === "watch" || t.command) return null;
  const projects = Array.isArray(v.data?.snapshot?.projects?.projects) ? v.data.snapshot.projects.projects : [];
  const with_ = projects.filter((p) => councilOn(p?.council)).map((p) => p.id);
  if (with_.length === 0 && t.council !== false) return null;
  const on = t.council !== false;
  const operator = v.role === "operator";
  const whose = with_.length === 0 || with_.length > 3 ? "Its project's council looks first" : `${listed(with_.map((id) => `${id}'s`))} council${with_.length === 1 ? " looks" : "s look"} first`;
  const digest = v.data?.triggerGets?.pageDigest;
  const acts = changesOffered(v) && typeof digest === "string" && Number.isSafeInteger(v.query?.index);
  const label = "The council looks first";
  const sw = acts ? ui.switchHtml({ action: "trigger-run-set", hidden: [["index", v.query.index, "int"], ["pageDigest", digest], ["key", "council"], ["value", on ? "false" : "true", "json"]], on, label }) : ui.switchHtml({ on, label });
  const W = TRIGGER_COUNCIL_WORDS;
  return ui.card({ title: W.title, body: html`<ul class="setl"><li class="setr"><span><b>${whose}</b><small>${operator ? W.what : W.whatViewer}</small></span>${sw}</li></ul><p class="wf-sys__l">${operator ? W.foot : W.footViewer}</p>` });
}
