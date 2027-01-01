/**
 * The mix of a model pool, drawn (issue #1683, the WorkPoolMix card): the share a person gave each model, and who draws now. One drawing for
 * every page that shows a pool, in four sizes: in full, while its weights change, in one line, and on a run.
 *
 * COLOUR SAYS WHO PAYS: blue runs on a plan, ink costs dollars, grey is one of which nobody knows it (issue #1868), a dashed outline is left out now. No colour stands for a model: its name
 * does, and its letter where the name has no room. The order is the pool's own and never changes.
 */
import { MODEL_AGENT_NAMES, agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { modelSelectionShares, modelShareText } from "@edgehero/pi-dispatch/model-ref";
import { isPlanName, joinNames, providerPlanOrKey } from "../pool-cost-words.mjs";
import { poolTitleOf, poolTotals } from "../pool-names.mjs";
import { html } from "./html.mjs";

export { poolTitleOf };

export const MIX_NAMES_MAX = 6;
const LEAST_PX = 4;
const list = (v) => (Array.isArray(v) ? v : []);
/** What stops a model, after its name: with a small letter, but for an agent's own name. */
export const midSentence = (stop) => (Object.values(MODEL_AGENT_NAMES).flat().some((agent) => stop.startsWith(`${agentLabel(agent)} `)) ? stop : stop.charAt(0).toLowerCase() + stop.slice(1));
export const letterOf = (i) => String.fromCharCode(65 + i);
/** A model by the last part of its name, and by more of it where two of the names beside it end the same. */
export function shortOf(refs) {
  const all = [...new Set(refs.map(String))], last = (ref) => ref.slice(ref.lastIndexOf("/") + 1), rest = (ref) => ref.slice(ref.indexOf("/") + 1);
  return (one) => { const ref = String(one); return all.filter((r) => last(r) === last(ref)).length < 2 ? last(ref) : all.filter((r) => rest(r) === rest(ref)).length < 2 ? rest(ref) : ref; };
}
const planKind = (ref, on) => (isPlanName(String(ref).split("/")[0], on) ? "plan" : "paid");

/** A share that rounds to 0 is still one a draw can pick: under 1%, and never none. */
const least = (share) => (share === 0 ? 0.4 : share);
/** Whether a model can't be drawn now: what the view says stops it, and never that its share is small. */
const leftOut = (c) => c.shareNow === 0 && (typeof c.leftOut === "boolean" ? c.leftOut : (c.stoppedBy === undefined && c.stoppedCode === undefined) || (c.stoppedBy ?? null) !== null || (c.stoppedCode ?? null) !== null);
/** The models of a pool as the drawing takes them. `rows` are the Models view's candidates; `known` false where who draws now was not read. */
export function mixParts(pool, { known = true } = {}) {
  const weights = poolTotals(pool), rows = list(pool.candidates), refs = rows.map((c) => c.ref), name = shortOf(refs);
  const shares = refs.length === 0 ? new Map() : new Map(modelSelectionShares({ strategy: "random", candidates: refs, ...(weights === null || weights === undefined ? {} : { weights }) }).map((row) => [row.ref, row.share]));
  // An agent's copy says only whether a model runs on a plan (`onPlan`): the plan's own name follows from it.
  const on = (c) => c.payerUnread === true ? "who pays is not known" : c.planOrKey ?? providerPlanOrKey(c.ref.split("/")[0], { subscription: c.onPlan === true });
  return rows.map((c, i) => ({ letter: letterOf(i), ref: c.ref, name: name(c.ref), on: on(c), kind: c.payerUnread === true ? "rest" : c.onExtraUsage ? "paid" : planKind(c.ref, on(c)), set: least(Number.isFinite(c.share) ? c.share : shares.get(c.ref) ?? 0), now: known && Number.isFinite(c.shareNow) ? (leftOut(c) ? 0 : least(c.shareNow)) : null, stop: c.stoppedBy ?? null, ...(c.payerUnread === true ? { payerUnread: true } : {}), ...(c.loginUnread === true ? { loginUnread: true } : {}) }));
}
/** The same of a pool nobody read the state of: a run's record, a proposal. */
export const mixOfRefs = (candidates, weights = null) => mixParts({ candidates: candidates.map((ref) => ({ ref, planOrKey: providerPlanOrKey(ref.split("/")[0], { subscription: false }) })), weights });

const pctText = (n) => modelShareText(n);
/** The segments side by side in whole percents of the bar, none under 4 px of `px`. */
function laid(parts, px) {
  const total = parts.reduce((n, p) => n + p.share, 0) || 1, least = (LEAST_PX / px) * 100;
  const raw = parts.map((p) => (p.share > 0 ? Math.max(least, (100 * p.share) / total) : 0)), sum = raw.reduce((n, w) => n + w, 0) || 1;
  let x = 0;
  return parts.map((p, i) => { const w = (raw[i] / sum) * 100, at = { ...p, x, w }; x += w; return at; });
}
const f2 = (n) => n.toFixed(2);
/** Where a name has no room, its letter, and its share behind it where that fits. */
const lettered = (p, share, y) => html`<text class="mx__c ${mixFit(p.letter, p.w, 6)}" x="${f2(p.x)}%" dx="7" y="${y}">${p.w === 0 ? "" : p.letter}</text><text class="mx__c ${mixFit(`${p.letter} ${share}`, p.w, 6)}" x="${f2(p.x)}%" dx="21" y="${y}">${p.w === 0 ? "" : share}</text>`;
/** Words stand on a segment only where the bar is wide enough for them. The page's style knows how wide it is, so each says the width it needs, in
 * steps (`MIX_FIT` has the rules, `mixFit` in the page's script the same sum), counted with the label beside the bar. */
export const MIX_STEP = 80, MIX_WIDEST = 1120, MIX_CHAR = 8.4, MIX_LABEL = 48;
/** How many letters wide words are: an m and a w take most of two. */
const widthOf = (words) => words.length + 0.7 * (words.match(/[mw]/gi) ?? []).length;
export const mixFit = (words, segment, beside = 20) => { const at = Math.ceil(((widthOf(words) * MIX_CHAR + beside) * (100 / segment) + MIX_LABEL) / MIX_STEP) * MIX_STEP; return at > MIX_WIDEST ? "mx__n--s" : `mx__f--${at}`; };
export const MIX_FIT = Array.from({ length: MIX_WIDEST / MIX_STEP }, (_, i) => (i + 1) * MIX_STEP).map((at) => `@container mix (max-width: ${at - 0.02}px) { .mx__b .mx__f--${at} { display: none; } }`).join("\n");
/** `names`: "over" has the name over its share, "line" both on one line, null the share alone. */
function bar(parts, { h, names = null, label, px = 1030 }) {
  const segments = laid(parts, px).filter((p) => p.w > 0).map((p) => {
    const share = pctText(p.share);
    const words = h <= 20 ? null
      : names === "over" ? html`<text class="mx__n ${mixFit(p.name, p.w)}" x="${f2(p.x)}%" dx="12" y="${h / 2 - 3}">${p.name}</text><text class="mx__v ${mixFit(share, p.w)}" x="${f2(p.x)}%" dx="12" y="${h / 2 + 14}">${share}</text>`
        : html`<text class="mx__v mx__v--one ${mixFit(share, p.w)}" x="${f2(p.x)}%" dx="12" y="${h / 2 + 5}">${names === "line" ? html`<tspan class="${mixFit(`${p.name} ${share}`, p.w)}">${p.name} </tspan>` : null}${share}</text>`;
    const key = h <= 20 || p.letter === "" ? null : lettered(p, share, h / 2 + 4);
    return html`<g class="mx__g--${p.kind}"><title>${p.name}: ${share}</title><rect x="${f2(p.x)}%" width="${f2(p.w)}%" height="${h}" rx="${h > 20 ? 8 : 4}"/>${words}${key}</g>`;
  });
  return html`<svg class="mx__b" height="${h}" role="img" aria-label="${label}">${segments.length > 0 ? segments : html`<g class="mx__g--out"><rect width="100%" height="${h}" rx="${h > 20 ? 8 : 4}"/></g>`}</svg>`;
}
const bandPath = (p, q) => { const [l, r, m, n] = [p.x, p.x + p.w, q.x, q.x + q.w].map(f2); return `M${l} 0 L${r} 0 C${r} 12 ${n} 8 ${n} 20 L${m} 20 C${m} 8 ${l} 12 ${l} 0 Z`; };
/** What each segment of the upper bar becomes in the lower one. */
function bands(top, low, px = 1030) {
  const [a, b] = [laid(top, px), laid(low, px)];
  const paths = a.map((p, i) => html`<path class="mx__w--${b[i].w > 0 ? b[i].kind : "out"}" d="${bandPath(p, b[i])}"/>`);
  return html`<svg class="mx__j" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>`;
}
const spoken = (parts) => parts.filter((p) => p.share > 0).map((p) => `${p.name} ${pctText(p.share)}`).join(", ") || "no model";
/** How much of a mix runs on plans, how much costs dollars and of how much nobody knows it, in whole percent that add up to 100, and who takes the dollars. */
export function splitOf(parts, key = "now") {
  const total = parts.reduce((n, p) => n + (p[key] ?? 0), 0);
  const plan = total === 0 ? 0 : Math.round((100 * parts.filter((p) => p.kind === "plan").reduce((n, p) => n + (p[key] ?? 0), 0)) / total);
  // Where both draw, neither is said to draw nothing.
  const both = new Set(parts.filter((p) => (p[key] ?? 0) > 0).map((p) => p.kind === "plan")).size > 1, said = both ? Math.min(99, Math.max(1, plan)) : plan;
  const unread = total === 0 ? 0 : Math.round((100 * parts.filter((p) => p.kind === "rest").reduce((n, p) => n + (p[key] ?? 0), 0)) / total), paid = total === 0 ? 0 : 100 - said - unread;
  return { none: total === 0, plan: said, paid: Math.max(0, paid), unread: unread + Math.min(0, paid), payer: payerOf(parts) };
}
export const payerOf = (parts) => { const names = [...new Set(parts.filter((p) => p.kind === "paid").map((p) => p.on))]; return names.length === 0 ? "API keys" : names.length > 2 ? "API keys" : joinNames(names); };
const shareAt = (parts, key, kind = (p) => p.kind) => parts.map((p) => ({ letter: p.letter, name: p.name, share: p[key] ?? 0, kind: kind(p) }));
const keyRow = (items) => html`<p class="mx__k">${items.filter(Boolean).map(([kind, body]) => html`<span><i class="mx__i--${kind}"></i><span>${body}</span></span>`)}</p>`;

/** In full: what a person set above, who draws now under it. Where that was not read, what they set stands alone. `most` says beside each kind what a run may cost there. */
export function mixFull(parts, title, { px = 1030, most = null } = {}) {
  const known = parts.every((p) => p.now !== null), gone = parts.filter((p) => p.now === 0);
  const top = shareAt(parts, "set", (p) => (known && p.now === 0 ? "out" : p.kind)), low = shareAt(parts, "now");
  const set = bar(top, { h: 46, names: "over", label: `${title}, as you set it: ${spoken(top)}`, px });
  const { plan, paid, unread, payer } = splitOf(parts, known ? "now" : "set");
  const hasPlan = parts.some((p) => p.kind === "plan"), hasPaid = parts.some((p) => p.kind === "paid");
  const key = keyRow([hasPlan ? ["plan", html`Plans <b>${plan}%</b>${most?.plan ? `, ${most.plan}` : null}`] : null, hasPaid ? ["paid", html`${payer} <b>${paid}%</b>${most?.paid ? `, ${most.paid}` : null}`] : null, parts.some((p) => p.kind === "rest") ? ["rest", html`Who pays is not known <b>${unread}%</b>`] : null, known && gone.length > 0 ? ["out", "Left out"] : null]);
  if (!known) return html`<div class="mx"><span class="mx__l">Set</span>${set}</div>${key}`;
  return html`<div class="mx"><span class="mx__l">Set</span>${set}<span></span>${bands(top, low)}<span class="mx__l">Now</span>${bar(low, { h: 34, label: `${title}, who draws now: ${spoken(low)}${gone.length > 0 ? `. Left out: ${gone.map((p) => p.name).join(", ")}` : ""}` })}</div>${key}`;
}
/**
 * While its weights change: today above, after the change under it, or for a new pool the one bar. Every row has its segment, one that has
 * no share a segment of no width, so the page's script (`redrawMix`) moves what is there as a number is typed and draws nothing itself.
 * `plans` are the providers a plan pays for, for a model that is typed in.
 */
export function mixChange(rows, title, { today = true, plans = [] } = {}) {
  const top = shareAt(rows, "today"), low = shareAt(rows, "after"), px = 1030, h = 46;
  const [was, will] = [splitOf(rows, "today"), splitOf(rows, "after")];
  const after = laid(low, px), before = laid(top, px);
  const segments = after.map((p) => { const share = pctText(p.share); return html`<g class="mx__g--${p.kind}"><rect x="${f2(p.x)}%" width="${f2(p.w)}%" height="${h}" rx="8"/><text class="mx__n ${mixFit(p.name, p.w)}" x="${f2(p.x)}%" dx="12" y="${h / 2 - 3}">${p.name}</text><text class="mx__v ${mixFit(share, p.w)}" x="${f2(p.x)}%" dx="12" y="${h / 2 + 14}">${p.w === 0 ? "" : share}</text>${lettered(p, share, h / 2 + 4)}</g>`; });
  const bar_ = html`<svg class="mx__b" height="${h}" role="img" aria-label="${title} after the change: ${spoken(low)}" data-mix-after>${segments}</svg>`;
  const bands_ = html`<svg class="mx__j" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true" data-mix-bands>${before.map((p, i) => html`<path class="mx__w--${after[i].w > 0 ? after[i].kind : "out"}" data-x="${f2(p.x)}" data-w="${f2(p.w)}" d="${p.w === 0 && after[i].w === 0 ? "" : bandPath(p, after[i])}"/>`)}</svg>`;
  const changed = (key) => (today ? (was[key] === will[key] ? `${was[key]}%` : `${was[key]}% to ${will[key]}%`) : `${will[key]}%`);
  return html`<div data-mix="${title}" data-mix-plans="${plans.join(" ")}"${today ? html` data-mix-was="${was.plan}"` : null}><div class="mx">${today ? html`<span class="mx__l">Today</span>${bar(top, { h: 34, label: `${title} today: ${spoken(top)}` })}<span></span>${bands_}` : null}<span class="mx__l">${today ? "After" : "Mix"}</span>${bar_}</div>${keyRow([["plan", html`Plans <b data-mix-plan>${changed("plan")}</b>`], ["paid", html`API keys <b data-mix-paid>${changed("paid")}</b>`]])}</div>`;
}
/** A line in a list of pools: who draws now, by name where there is room. What is left out stands in the words beside it. */
export function mixNow(parts, title) {
  const known = parts.every((p) => p.now !== null), key = known ? "now" : "set", shown = shareAt(parts, key).map((p) => ({ ...p, letter: "" }));
  return bar(shown, { h: 30, names: "line", label: `${title}, ${known ? "who draws now" : "as you set it"}: ${spoken(shown)}`, px: 520 });
}
/** In one line, where a pool is only named: a thin bar, how many models, and how much of it runs on plans. */
export function mixLine(parts, key = "set") {
  const shown = shareAt(parts, key), { plan, none, unread } = splitOf(parts, key);
  return html`<span class="mx1">${bar(shown, { h: 10, label: spoken(shown), px: 150 })}<small>${parts.length} model${parts.length === 1 ? "" : "s"}, ${none ? "none can run" : `${plan}% on plans${unread > 0 ? `, ${unread}% not known` : ""}`}</small></span>`;
}
/** The thin bar alone, beside a pool's own name. */
export const mixBar = (parts, key = "set") => bar(shareAt(parts, key), { h: 10, label: spoken(shareAt(parts, key)), px: 90 });
/** On a line that names a pool: who draws now as a thin bar alone, or as it was set where that was not read; an empty outline where none can run. */
export function mixThin(parts, title) {
  const known = parts.every((p) => p.now !== null), shown = shareAt(parts, known ? "now" : "set");
  return bar(shown, { h: 10, label: `${title}, ${known ? "who draws now" : "as it is set"}: ${spoken(shown)}`, px: 150 });
}
/** On a run: the pool as it was when it started, with the model it drew. */
export function mixDrawn(parts, ref) {
  const hit = parts.find((p) => p.ref === ref), shown = shareAt(parts, "set", (p) => (p.ref === ref ? p.kind : "rest"));
  const said = hit === undefined ? "" : pctText(hit.set);
  return html`<span class="mx1 mx1--drawn">${bar(shown, { h: 10, label: hit === undefined ? spoken(shown) : `It drew ${hit.name}, which had ${said} then`, px: 150 })}<small>${hit === undefined ? `${parts.length} models` : `drew ${hit.name}, ${said} then`}</small></span>`;
}
