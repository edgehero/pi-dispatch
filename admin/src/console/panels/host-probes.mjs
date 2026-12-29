/**
 * A machine's health probes (issue #1316, `p-whc-probes`, what a line of the WorkHostCalm card opens): which names it
 * declares, and on this console's own machine which script answers to each, with add, change and remove. Each is a person's
 * `host-env-set` or `host-env-unset` of `PI_HEALTH_PROBES`, the whole value at once with the one the page was drawn from: the preview names
 * what is added, changed or removed, and refuses where the file moved since (`probe-change.mjs`).
 *
 * WHO SEES WHAT. A name is a closed word every reader has: the machine's row advertises it. A path is a path of that machine: an
 * operator's, and this machine's only (`fleet.healthProbes`). Another machine's paths are asked of nobody here. Its probes are changed
 * from another console only where that machine names the folders its scripts live in (`PI_SCRIPT_ROOTS`, `DES-SCRIPT-ROOTS`), on its Settings.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { PROBES_KEY, probesText } from "../probe-change.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, deploymentUnread, hostAskBlocked } from "./common.mjs";
import { acts, note } from "./fleet-parts.mjs";
import { fold, said, says } from "./machine-parts.mjs";

export const HOST_PROBE_WORDS = Object.freeze({
  title: "Health probes",
  sub: "this machine only",
  what: "A health target names a probe; this says which script answers to it here. A name no machine declares leaves its targets not known, never met.",
  none: "This machine declares no probe.",
  unknown: "Not known: its worker publishes no list of what it can do.",
  rowUnread: "Not known: its row could not be read this time.",
  elsewhere: "Which script answers is said on that machine alone: on the page of its own console, or as PI_HEALTH_PROBES in its .env. Restart its worker after a change.",
  ownUnread: "Which script answers to each is not known this time. Reload to try again.",
  noGrant: "This console was not given the right to change its own machine, so a probe is set there: PI_HEALTH_PROBES, as name:/absolute/path, then restart its worker.",
  readOnly: "This console is read-only, so it changes no machine's settings.",
  unread: "The deployment could not be read, so this page changes no machine's settings. Reload to try again.",
  refused: "The value it holds now is refused by the worker, which does not start with it:",
  waits: "its worker does not know this yet: restart it",
  stays: "its worker still has it until it restarts",
});

const KEY = PROBES_KEY;
/** The names a machine's row advertises (`h:<name>`), or null where it says nothing of what it can do. */
export const probeNamesOf = (row) => (Array.isArray(row?.caps) && row.capsSeen !== false && row.notRead !== true ? [...new Set(row.caps.filter((c) => typeof c === "string" && c.startsWith("h:")).map((c) => c.slice(2)))].sort() : null);

const box = ({ id, name, label, value = null, hint }) => ui.field({ label, id, hint, control: ui.input({ id, name, type: "text", value, code: true, describedBy: `${id}-hint` }) });
/** One probe as the form sends it: its name, its script and the others as they are, joined by the page's script to the one value. */
const probeForm = ({ host, seen, rest, probe = null, at, label }) => html`<form class="act wf-cardform" data-action="host-env-set" data-structured="probe" autocomplete="off"><input type="hidden" name="host" value="${host}"><input type="hidden" name="key" value="${KEY}"><input type="hidden" name="rest" value="${probesText(rest)}" data-sends-empty><input type="hidden" name="seen" value="${probesText(seen)}" data-sends-empty>${probe === null ? box({ id: `${at}-name`, name: "name", label: "Name", hint: "Letters, digits, dots, dashes and underscores, as a health target names it." }) : html`<input type="hidden" name="name" value="${probe.name}">`}${box({ id: `${at}-path`, name: "path", label: "Script", value: probe?.path ?? null, hint: "Its absolute path on this machine. It prints one number." })}${acts([ui.btn({ type: "submit", kind: ["sm"], icon: "eye", label })])}</form>`;

function changeForms(host, probes) {
  const others = (name) => probes.filter((p) => p.name !== name);
  const remove = (p) => {
    const rest = others(p.name);
    return ui.actForm({ action: rest.length === 0 ? "host-env-unset" : "host-env-set", hidden: [["host", host], ["key", KEY], ...(rest.length === 0 ? [] : [["value", probesText(rest)]]), ["seen", probesText(probes)]], label: `Remove ${p.name}` });
  };
  return {
    of: (p, i) => html`${fold(`Change ${p.name}`, null, probeForm({ host, seen: probes, rest: others(p.name), probe: p, at: `ho-probe-${i + 1}`, label: "Preview the change" }))}${acts([remove(p)])}`,
    add: fold("Add a probe", null, probeForm({ host, seen: probes, rest: probes, at: "ho-probe-new", label: "Preview the new probe" })),
  };
}

export function hostProbes(v) {
  const host = v.query?.name;
  if (typeof host !== "string" || !v.data?.host) return null;
  const W = HOST_PROBE_WORDS;
  const names = probeNamesOf(v.data.host);
  const own = v.role === "operator" && v.data.hostProbes?.host === host ? v.data.hostProbes : null;
  const card = (body) => wfCard({ title: W.title, sub: W.sub, body: html`${body}${note(W.what)}` });
  if (own === null) return card(html`${names === null ? note(v.data.host.notRead === true ? W.rowUnread : W.unknown) : names.length === 0 ? note(W.none) : html`<ul class="wf-next">${names.map((n) => said(null, n))}</ul>`}${v.role === "operator" ? note(v.data.snapshot?.doctorSelf === host ? W.ownUnread : W.elsewhere) : null}`);
  const why = !canAct(v) ? W.readOnly : deploymentUnread(v) ? W.unread : hostAskBlocked(v, host) !== null || v.data.setupGranted !== true ? W.noGrant : null;
  // A value the worker refuses is not taken apart here: a form that sent the rest of it back would drop what it could not read.
  if (own.state !== "read") return card(says("failed", ui.mark("fix"), html`${W.refused} ${own.why}. Change it whole in ${KEY}, on the machine.`));
  const forms = why === null ? changeForms(host, own.probes) : null;
  const late = (p) => (names !== null && !names.includes(p.name) ? W.waits : null);
  const gone = names === null ? [] : names.filter((n) => !own.probes.some((p) => p.name === n));
  const rows = [
    ...own.probes.map((p, i) => html`<ul class="wf-next">${said(null, p.name, [html`<span class="code">${p.path}</span>`, late(p)])}</ul>${forms === null ? null : forms.of(p, i)}`),
    ...(gone.length === 0 ? [] : [html`<ul class="wf-next">${gone.map((n) => said(null, n, [`not declared any more: ${W.stays}`]))}</ul>`]),
  ];
  return card(html`${rows.length === 0 ? note(W.none) : rows}${forms === null ? note(why) : forms.add}`);
}
