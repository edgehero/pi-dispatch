/**
 * A machine's health probes (issue #1316, the WorkHost card's `p-who-probes`): which names it
 * declares, and on this console's own machine which script answers to each, with add, change and remove. Each is a person's
 * `host-env-set` or `host-env-unset` of `PI_HEALTH_PROBES`, the whole value at once with the one the page was drawn from: the preview names
 * what is added, changed or removed, and refuses where the file moved since (`probe-change.mjs`).
 *
 * WHO SEES WHAT. A name is a closed word every reader has: the machine's row advertises it. A path is a path of that machine: an
 * operator's, and this machine's only (`fleet.healthProbes`). Another machine's paths are asked of nobody, and no
 * other machine's request changes them: the key names scripts its host runs, so `env-registry.mjs` keeps it to that host, as PI_WAIT_PROFILES.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { PROBES_KEY, probesText } from "../probe-change.mjs";
import { canAct, deploymentUnread, editor, hostAskBlocked } from "./common.mjs";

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
const probeForm = ({ host, seen, rest, probe = null, at, label }) => html`<form class="act" data-action="host-env-set" data-structured="probe" autocomplete="off"><input type="hidden" name="host" value="${host}"><input type="hidden" name="key" value="${KEY}"><input type="hidden" name="rest" value="${probesText(rest)}" data-sends-empty><input type="hidden" name="seen" value="${probesText(seen)}" data-sends-empty>${probe === null ? box({ id: `${at}-name`, name: "name", label: "Name", hint: "Letters, digits, dots, dashes and underscores, as a health target names it." }) : html`<input type="hidden" name="name" value="${probe.name}">`}${box({ id: `${at}-path`, name: "path", label: "Script", value: probe?.path ?? null, hint: "Its absolute path on this machine. It prints one number." })}${ui.btn({ type: "submit", kind: ["sm"], icon: "eye", label })}</form>`;

function changeForms(host, probes) {
  const others = (name) => probes.filter((p) => p.name !== name);
  const remove = (p) => {
    const rest = others(p.name);
    return ui.actForm({ action: rest.length === 0 ? "host-env-unset" : "host-env-set", hidden: [["host", host], ["key", KEY], ...(rest.length === 0 ? [] : [["value", probesText(rest)]]), ["seen", probesText(probes)]], label: `Remove ${p.name}` });
  };
  return {
    of: (p, i) => html`${editor(`Change ${p.name}`, probeForm({ host, seen: probes, rest: others(p.name), probe: p, at: `ho-probe-${i + 1}`, label: "Preview the change" }))}${remove(p)}`,
    add: html`<p class="sect-h">Add a probe</p>${probeForm({ host, seen: probes, rest: probes, at: "ho-probe-new", label: "Preview the new probe" })}`,
  };
}

export function hostProbes(v) {
  const host = v.query?.name;
  if (typeof host !== "string" || !v.data?.host) return null;
  const W = HOST_PROBE_WORDS;
  const names = probeNamesOf(v.data.host);
  const own = v.role === "operator" && v.data.hostProbes?.host === host ? v.data.hostProbes : null;
  const card = (body) => ui.card({ title: W.title, sub: W.sub, body: html`<p class="hd-p muted">${W.what}</p>${body}` });
  if (own === null) return card(html`${names === null ? html`<p class="hd-p">${v.data.host.notRead === true ? W.rowUnread : W.unknown}</p>` : names.length === 0 ? html`<p class="hd-p">${W.none}</p>` : html`<ul class="plain hd-p">${names.map((n) => html`<li class="mono">${n}</li>`)}</ul>`}${v.role === "operator" ? html`<p class="hd-p muted">${v.data.snapshot?.doctorSelf === host ? W.ownUnread : W.elsewhere}</p>` : null}`);
  const why = !canAct(v) ? W.readOnly : deploymentUnread(v) ? W.unread : hostAskBlocked(v, host) !== null || v.data.setupGranted !== true ? W.noGrant : null;
  // A value the worker refuses is not taken apart here: a form that sent the rest of it back would drop what it could not read.
  if (own.state !== "read") return card(html`<p class="hd-p tinted tone-failed">${W.refused} ${own.why}. Change it whole in ${KEY}, on the machine.</p>`);
  const forms = why === null ? changeForms(host, own.probes) : null;
  const late = (p) => (names !== null && !names.includes(p.name) ? html`<br><span class="muted">${W.waits}</span>` : null);
  const gone = names === null ? [] : names.filter((n) => !own.probes.some((p) => p.name === n));
  const row = (name, words, acts = null) => html`<p class="sect-h">${name}</p><p class="hd-p">${words}</p>${acts === null ? null : html`<div class="hd-p">${acts}</div>`}`;
  const rows = [
    ...own.probes.map((p, i) => row(p.name, html`<span class="mono">${p.path}</span>${late(p)}`, forms === null ? null : forms.of(p, i))),
    ...gone.map((n) => row(n, html`<span class="muted">not declared any more: ${W.stays}</span>`)),
  ];
  return card(html`${rows.length === 0 ? html`<p class="hd-p">${W.none}</p>` : rows}${forms === null ? html`<p class="hd-p muted">${why}</p>` : forms.add}`);
}
