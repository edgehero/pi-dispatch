/** Settings > Secrets (the WorkSecurity card, #751), with source facts kept separate from browser-only resolver inputs. */
import { PROFILE_SOURCE_TEXT, PROFILE_ROOTS_TEXT, profileHostsText, bundleDeclaredText, bundleEndpointsText } from "../../read-model.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { RELOAD_TEXT, canAct, hostAskBlocked, plural, runLink, settingHosts, timeHtml, triggerNameAt, unreadText, exactTimeHtml } from "./common.mjs";
import { note, tableOf } from "./fleet-parts.mjs";
import { says } from "./machine-parts.mjs";
import { actForm, field } from "./config-ui.mjs";
import { hrefOf } from "../addresses.mjs";

const viewOf = (ctx) => ctx.data?.secrets ?? null;
const cell = (body) => html`<span class="secret-cell">${body}</span>`;
const code = (v) => html`<span class="code">${v}</span>`;
const state = (text, failed = false, ok = false) => html`<span class="secret-state ${failed ? "tone-failed" : ok ? "tone-ok" : "tone-idle"}">${ui.icon(failed ? "failed" : ok ? "done" : "info", { size: "sm" })}<span>${text}</span></span>`;
/**
 * Under a bundle's project that could not be looked up (issue #988), one word per case: the projects file "could not
 * be read" or "does not load" (the view's own word for it), or there is none, which is not a read that failed. Nothing
 * where the bundle names no project: that is said beside it.
 */
const projectsNote = (v, b) => (v.unread?.projects ? html`<small>projects.json ${v.unread.projects}</small>` : b.project ? html`<small>there is no projects file</small>` : null);
const unread = () => html`<p class="muted">The deployment could not be read. Reload to try again; secret declarations and their state are unknown.</p>`;
/**
 * Over a view drawn from the files and the `.env` alone (issue #962): the declarations are there, and what only Valkey
 * holds is said as not known. No change is offered, as on every card drawn from the files (`FILES_ONLY_TEXT`).
 */
export const SECRETS_FILES_ONLY_TITLE = "What runs received and which hosts serve a profile are not known";
export const SECRETS_FILES_ONLY_TEXT = "Valkey could not be read, so this shows what the settings overlay, the triggers file and the .env declare, and offers no change. Reload to try again.";
/** The same in the words of the cause (issue #1073): `SECRETS_FILES_ONLY_TEXT` for a Valkey that did not answer. */
export const secretsFilesOnlyText = (ctx) => unreadText(ctx, { then: "so this shows what the settings overlay, the triggers file and the .env declare, and offers no change", retry: RELOAD_TEXT });
/** In a row's place for a run fact where no run was read: never "no run in view". */
export const SECRETS_RUN_UNREAD = "not known: the runs could not be read";
/** Where a source of the list could not be read, so its count is not one: never "0". */
export const SECRETS_COUNT_UNREAD = "not known";
/** The profiles table with no row where a source was not read: `trouble` is `secretCountTrouble`'s phrase. */
export const secretsProfilesUnreadText = (trouble) => `Not known: ${trouble}, so no profile in view is not none declared.`;
/** In a row's Triggers or Projects cell where the file that says it was not read: never "none". */
export const SECRETS_CELL_UNREAD = "not known";
const filesOnly = (v) => v?.filesKnown === true && (v.agent === true ? v.available !== true : v.fleetKnown !== true);
/**
 * A source of a name the `.env` declares, or names, over a settings overlay that gave none (issue #1073): the overlay
 * may declare it too, or declare it where the `.env` does not, so the page says so in place of "declared in no source"
 * and of a source it could not check for a second declaration.
 */
export const SECRETS_OVERLAY_UNKNOWN = "whether the settings overlay declares it is not known";
/** The same of a name the `.env` declares: it may be declared twice, which the worker refuses. */
export const SECRETS_OVERLAY_UNKNOWN_TOO = "whether the settings overlay declares it too is not known";
const profileSource = (v, p) => (v.settingsKnown !== false ? PROFILE_SOURCE_TEXT[p.source] ?? "Source unknown"
  : p.source === "env" ? `${PROFILE_SOURCE_TEXT.env}; ${SECRETS_OVERLAY_UNKNOWN_TOO}` : p.source === "undeclared" ? `named by a trigger, ${v.profileState?.envSeen === false ? "PI_SECRET_PROFILES is not visible here" : "not declared in PI_SECRET_PROFILES"}, and ${SECRETS_OVERLAY_UNKNOWN}` : PROFILE_SOURCE_TEXT[p.source] ?? "Source unknown");
const resolverSource = (v, r) => (r.source === "env" ? (v.settingsKnown !== false ? "PI_SECRET_BUNDLES" : `PI_SECRET_BUNDLES; ${SECRETS_OVERLAY_UNKNOWN_TOO}`) : r.source === "ambiguous" ? "both sources, ambiguous" : "settings overlay");
/** A bundle's resolver in words, with the overlay's part said as not known where the overlay gave none. */
const bundleResolverText = (v, b) => (b.declared === "overlay-unread" ? `not declared in PI_SECRET_BUNDLES; ${SECRETS_OVERLAY_UNKNOWN}: the settings overlay ${v.unread?.settings ?? "could not be read"}` : b.declared === "env" && v.settingsKnown === false ? `${bundleDeclaredText(b)}; ${SECRETS_OVERLAY_UNKNOWN_TOO}` : bundleDeclaredText(b));
/** The view for a card's controls: none over the files alone. */
const acting = (ctx, v) => (filesOnly(v) ? { ...ctx, readOnly: true } : ctx);
const lastRun = (v) => html`<span class="muted">${v.fleetKnown === true ? "no run in view" : SECRETS_RUN_UNREAD}</span>`;
const triggerLinks = (view, list, more = 0) => list.length ? html`${list.map((i, n) => html`${n ? ", " : ""}<a class="link" href="${hrefOf("trigger", { index: i })}">${triggerNameAt(view, i, String(i + 1))}</a>`)}${more ? ` and ${more} more` : null}` : "none";
/** Issue #1293 (PR 5): where a resolver the host's .env declares is changed: its key's row on Connections, never a file. */
const envChange = (key) => html`<a class="link faint" href="${hrefOf("config", { change: key })}#p-wse2-change">${key} in Settings</a>`;
const remove = (kind, name, ctx, label = "Remove") => canAct(ctx) ? actForm(`secret-${kind}-remove`, { hidden: [["name", name]], label: html`${label}<span class="sr"> ${kind === "profile" ? "profile" : "bundle resolver"} ${name}</span>`, danger: true }) : null;

export function secretsHeadline(ctx) {
  const v = viewOf(ctx);
  const categories = [
    ["malformed-", "declaration that does not parse", "declarations that do not parse"],
    ["ambiguous-profile-", "profile declared twice", "profiles declared twice"],
    ["ambiguous-bundle-", "bundle resolver declared twice", "bundle resolvers declared twice"],
    ["empty-roots", "empty resolver roots list", "empty resolver roots lists"],
    ["outside-profile-", "profile outside the resolver roots", "profiles outside the resolver roots"],
    ["outside-bundle-", "bundle resolver outside the roots", "bundle resolvers outside the roots"],
    ["missing-profile-", "undeclared profile", "undeclared profiles"],
    ["missing-bundle-", "bundle without a declared resolver", "bundles without a declared resolver"],
    ["unserved-", "profile no live host serves", "profiles no live host serves"],
  ];
  const summary = categories.map(([prefix, one, many]) => { const count = (v?.problems ?? []).filter((p) => p.key.startsWith(prefix)).length; return count ? `${count} ${count === 1 ? one : many}` : null; }).filter(Boolean).join(", ");
  return html`Names and states only. ${!v?.filesKnown ? "Declarations and their state could not be read." : filesOnly(v) ? "Run and host facts could not be read. " : null}${!v?.filesKnown ? null : v.problems.length ? `${v.problems.length} ${v.problems.length === 1 ? "problem" : "problems"}: ${summary}.` : "No problem found in the facts this console can read."}`;
}

export function secretsProblems(ctx) {
  const v = viewOf(ctx);
  if (!v?.filesKnown) return ui.banner({ status: "attention", title: "Secret declarations are unknown", body: unread(), block: true });
  const only = filesOnly(v) ? ui.banner({ status: "attention", title: SECRETS_FILES_ONLY_TITLE, body: secretsFilesOnlyText(ctx), block: true }) : null;
  const p = v.problems[0];
  if (!p) return html`${only}`;
  ctx = acting(ctx, v);
  return html`${only}${ui.banner({ status: "failed", title: p.title, body: typeof p.sentence === "string" ? `${p.sentence} ${p.fix}` : SECRETS_AGENT_PROBLEM_TEXT, actions: p.action ? remove(p.action.action === "secret-profile-remove" ? "profile" : "bundle", p.action.name, ctx, "Remove from the overlay") : null })}`;
}

// ---- an agent's view (issue #1073) -------------------------------------------------------------------------------------

/**
 * An agent's /config/secrets draws the agent-safe projection `dispatch_secrets` returns (`modelSecrets`, marked
 * `agent`): names, sources, roots words, trigger rows, projects and variable counts. It said "Declarations and their
 * state could not be read" on a healthy deployment, since an agent's copy of the data holds no `secrets` at all. What
 * the projection leaves out (a run's last resolve, the hosts that serve a profile, a problem's sentence) is said as not
 * in this view, never as none.
 */
export const SECRETS_AGENT_TEXT = "A run's last resolve, the hosts that serve a profile and the variables' names are not in this agent view.";
export const SECRETS_AGENT_PROBLEM_TEXT = "This agent view names the problem. An operator's view of this page says why and what to change.";
/** A bundle's `declared` word as an agent's view says it: the source, with no roots judgement the projection does not carry. */
const AGENT_DECLARED = Object.freeze({
  env: "PI_SECRET_BUNDLES", overlay: "the settings overlay", "overlay-outside-roots": "the settings overlay, outside the resolver roots: refused",
  ambiguous: "both sources: refused", "env-malformed": "PI_SECRET_BUNDLES does not parse: refused", missing: "no declared resolver: refused",
  unseen: "not in the settings overlay; PI_SECRET_BUNDLES is not visible here", "overlay-unread": `not in PI_SECRET_BUNDLES; ${SECRETS_OVERLAY_UNKNOWN}`,
});
const agentProfiles = (ctx, v) => {
  const rows = (v.profiles ?? []).map((p) => ({ mark: p.refused ? "failed" : null, cells: [
    { html: code(p.name), id: true },
    { html: state(p.source === "unknown" ? `not known: ${SECRETS_OVERLAY_UNKNOWN}` : profileSource(v, p), p.source === "ambiguous"), wide: true },
    { html: state(p.roots === null ? ["undeclared", "unknown"].includes(p.source) ? "no declared resolver in view" : "not bounded (an env resolver)" : PROFILE_ROOTS_TEXT[p.roots] ?? "Roots judgement unknown", ["outside", "empty"].includes(p.roots), p.roots === "inside"), wide: true },
    triggerLinks(ctx, p.triggers ?? []),
    cell(html`${(p.projects ?? []).map((id, n) => html`${n ? ", " : ""}<a class="link" href="${hrefOf("project", { id: id })}">${id}</a>`)}${p.anyRepo ? html`<small>any (a webhook trigger)</small>` : (p.projects ?? []).length ? null : "none in view"}`),
  ] }));
  const whole = v.settingsKnown !== false && v.triggersKnown !== false;
  return wfCard({ title: "Secret profiles", sub: `${whole ? `${rows.length} in view` : rows.length ? `at least ${rows.length} in view` : `${SECRETS_COUNT_UNREAD}: a source was not read`} · names only`, end: "Resolver paths and references stay in their source files", body: html`${v.settingsKnown === false ? html`<p class="secret-note">The settings overlay was not read; its profile declarations are unknown.</p>` : null}${ui.tbl({ caption: "Secret profiles", heads: ["Profile", "Source", "Resolver roots", "Triggers", "Projects"], rows, stack: true, empty: whole ? "No secret profiles are declared or named by the triggers in view." : secretsProfilesUnreadText("a source was not read") })}<p class="secret-note">${SECRETS_AGENT_TEXT}</p>` });
};
const agentBundles = (ctx, v) => {
  const resolvers = (v.bundleResolvers ?? []).length ? html`<ul class="secret-resolvers">${v.bundleResolvers.map((r) => html`<li>${code(r.name)} <span class="muted">(${r.format ?? "format unknown"}, ${resolverSource(v, r)})</span>${r.refused ? html`<small>Refused: the worker will not run it.</small>` : null}</li>`)}</ul>` : html`<p class="secret-note">No bundle resolver is declared in the sources this view read.</p>`;
  const bound = (v.projects ?? []).filter((p) => p.bundle !== null);
  const rows = bound.map((p) => ({ mark: ["overlay-outside-roots", "ambiguous", "env-malformed", "missing"].includes(p.declared) ? "failed" : null, cells: [
    { html: code(p.bundle), id: true },
    html`<a class="link" href="${hrefOf("project", { id: p.project })}">${p.project}</a>`,
    { html: cell(html`${code(p.profile ?? "unknown")}<small>${AGENT_DECLARED[p.declared] ?? "declaration not known"}</small>`), wide: true },
    p.forkReviews ? "yes" : "no",
    triggerLinks(ctx, p.optedOut ?? []),
    Number.isInteger(p.variables) ? `${p.variables} in the newest run` : v.available === true ? "no run in view" : SECRETS_RUN_UNREAD,
  ] }));
  const triggersRead = v.triggersKnown !== false;
  return wfCard({ title: "Secret bundles", sub: triggersRead ? `${rows.length} bound to a project` : `${SECRETS_COUNT_UNREAD}: the triggers file was not read`, end: "Variable counts only, from the newest run", body: html`<p class="secret-note">Bundle resolvers, from both declaration sources:</p>${resolvers}${triggersRead ? ui.tbl({ caption: "Secret bundles", heads: ["Bundle", "Project", "Resolver", "Fork reviews", "Opted out", "Last received"], rows, stack: true, empty: "The triggers file binds no project secret bundle." }) : html`<p class="secret-note">The triggers file was not read; bundle bindings are unknown.</p>`}` });
};

export function secretsProfiles(ctx) {
  const v = viewOf(ctx);
  if (!v?.filesKnown) return wfCard({ title: "Secret profiles", body: unread() });
  if (v.agent === true) return agentProfiles(ctx, v);
  ctx = acting(ctx, v);
  // The list is the names of three sources: with one of them unread, what is drawn is a floor and none drawn is not none.
  const trouble = v.countTrouble?.profiles ?? (v.settingsKnown && v.triggersKnown ? null : "a source could not be read");
  const rows = v.profiles.map((p) => ({ mark: p.refused ? "failed" : null, cells: [
    { html: code(p.name), id: true },
    { html: cell(html`${state(profileSource(v, p), p.source === "ambiguous")}${p.refused && !["ambiguous", "undeclared"].includes(p.source) && !["outside", "empty"].includes(p.roots) ? html`<small>Every secrets job is refused while a declaration does not parse or a name is declared twice.</small>` : null}`), wide: true },
    { html: state(p.roots === null ? p.source === "undeclared" ? "no declared resolver in view" : "not bounded (an env resolver)" : PROFILE_ROOTS_TEXT[p.roots] ?? "Roots judgement unknown", ["outside", "empty"].includes(p.roots), p.roots === "inside"), wide: true },
    p.triggers.length === 0 && !v.triggersKnown ? SECRETS_CELL_UNREAD : triggerLinks(ctx, p.triggers, p.triggersMore),
    cell(html`${p.projects.map((id, n) => html`${n ? ", " : ""}<a class="link" href="${hrefOf("project", { id: id })}">${id}</a>`)}${p.projectsMore ? ` and ${p.projectsMore} more` : null}${p.anyRepo ? html`<small>any (a webhook trigger)</small>` : p.projects.length ? null : !v.triggersKnown ? SECRETS_CELL_UNREAD : v.projectsKnown === false ? `not known: projects.json ${v.unread?.projects ?? "could not be read"}` : "none in view"}`),
    { html: cell(html`${p.last ? html`${state(p.last.outcome === "refused" ? `refused (${p.last.reason ?? "reason unknown"}${p.last.bundled ? "; profile or bundle" : ""})` : p.last.outcome === "resolved" ? "resolved" : "not reached, the run ended before a container", p.last.outcome === "refused", p.last.outcome === "resolved")}<small>${runLink(p.last.jobId, { pulse: true })} · ${timeHtml(Date.parse(p.last.at ?? ""))}</small>` : lastRun(v)}${p.refused ? p.cron.map((c) => html`<small class="secret-refusal">${triggerNameAt(ctx, c.index, `Trigger ${c.index + 1}`)}${c.id ? ` (${c.id})` : ""}: ${c.at === null ? "next fire unknown" : html`next ${exactTimeHtml(c.at)}`}; its run will be refused.</small>`) : null}`), wide: true },
    { html: cell(profileHostsText(p, v.profileState).replace(/^served by: /, "")), wide: true },
    { html: p.inOverlay ? remove("profile", p.name, ctx) : p.source === "env" ? envChange("PI_SECRET_PROFILES") : html`<span class="faint">${p.source === "undeclared" ? "no declaration in view" : "source unknown"}</span>`, act: true },
  ] }));
  const table = ui.tbl({ caption: "Secret profiles", heads: ["Profile", "Source", "Resolver roots", "Triggers", "Projects", "Last resolve", "Served by", { label: "Actions", l: null }], rows, stack: true, empty: trouble === null ? "No secret profiles are declared or named by the triggers in view." : secretsProfilesUnreadText(trouble) });
  return wfCard({ title: "Secret profiles", sub: `${trouble === null ? `${rows.length} in view` : rows.length ? `at least ${rows.length} in view` : `${SECRETS_COUNT_UNREAD}: ${trouble}`} · names only`, end: "Resolver paths and references stay in their source files", body: html`${!v.settingsKnown ? html`<p class="secret-note">The settings overlay ${v.unread?.settings ?? "could not be read"}; its profile declarations are unknown.</p>` : null}${v.profileState.envSeen === false ? html`<p class="secret-note">PI_SECRET_PROFILES is not visible here; the worker's environment declarations are unknown.</p>` : null}${!v.triggersKnown ? html`<p class="secret-note">The triggers file ${v.unread?.triggers ?? "could not be read"}; profile usage is unknown.</p>` : null}${table}` });
}

export function secretsBundles(ctx) {
  const v = viewOf(ctx);
  if (!v?.filesKnown) return wfCard({ title: "Secret bundles", body: unread() });
  if (v.agent === true) return agentBundles(ctx, v);
  ctx = acting(ctx, v);
  const resolvers = v.bundleResolvers.length ? html`<ul class="secret-resolvers">${v.bundleResolvers.map((r) => html`<li>${code(r.name)} <span class="muted">(${r.format ?? "format unknown"}, ${resolverSource(v, r)})</span>${r.roots ? html`<small>${PROFILE_ROOTS_TEXT[r.roots]}</small>` : null}${r.inOverlay ? remove("bundle", r.name, ctx) : envChange("PI_SECRET_BUNDLES")}</li>`)}</ul>` : v.settingsKnown === false ? html`<p class="secret-note">No bundle resolver is declared in PI_SECRET_BUNDLES; whether the settings overlay declares one is not known: it ${v.unread?.settings ?? "could not be read"}.</p>` : html`<p class="secret-note">No bundle resolver is declared in the sources this console can read.</p>`;
  const rows = v.bundles.map((b) => ({ mark: b.refused ? "failed" : b.projectKnown === false ? "attention" : null, cells: [
    { html: code(b.id), id: true },
    cell(html`${b.project ? html`<a class="link" href="${hrefOf("project", { id: b.project })}">${b.project}</a>` : "project unknown"}${b.projectKnown === false ? html`<small>not in projects.json</small>` : b.projectKnown === null ? projectsNote(v, b) : null}`),
    { html: cell(html`${code(b.profile ?? "unknown")}${state(b.roots === "unresolved" ? "declared in the settings overlay; its real path cannot be resolved on this host, so only the worker can judge the roots" : b.roots === "unseen" ? "declared in the settings overlay; the roots are not visible here" : bundleResolverText(v, b), b.refused, !b.refused && v.settingsKnown !== false && (b.declared === "env" || b.declared === "overlay" && b.roots === "inside"))}`), wide: true },
    b.forkReviews ? "yes" : "no",
    { html: bundleEndpointsText(b) || "none", wide: true },
    triggerLinks(ctx, b.optedOut),
    { html: cell(b.last ? html`<span class="secret-names">${b.last.variables.length ? b.last.variables.map(code) : "no variables"}</span><small>${runLink(b.last.jobId, { pulse: true })} · ${timeHtml(Date.parse(b.last.at ?? ""))}</small>` : lastRun(v)), wide: true },
  ] }));
  return wfCard({ title: "Secret bundles", sub: v.triggersKnown ? `${rows.length} bound to a project` : `${SECRETS_COUNT_UNREAD}: the triggers file ${v.unread?.triggers ?? "could not be read"}`, end: "Variable names only, from the newest run", body: html`<p class="secret-note">Bundle resolvers, from both declaration sources:</p>${resolvers}${!v.triggersKnown ? html`<p class="secret-note">The triggers file ${v.unread?.triggers ?? "could not be read"}; bundle bindings are unknown.</p>` : ui.tbl({ caption: "Secret bundles", heads: ["Bundle", "Project", "Resolver", "Fork reviews", "Endpoints", "Opted out", "Last received"], rows, stack: true, empty: "No project has a secret bundle." })}<p class="secret-note">A project's bundle is bound on its own page, under Secret bundle.</p>` });
}

/** What a machine answered of one bundle, in words; the state words are `bundle-try`'s own (`machine-manage.mjs`). */
const TRY_WORDS = Object.freeze({
  refused: "The resolver gave nothing usable. A run on that machine is refused before it spends.",
  unreachable: "The resolver could not be run, or did not end in time. A run on that machine is refused before it spends.",
  reserved: "It gives a name pi-dispatch keeps for itself, so a run on that machine is refused.",
  "resolver-unknown": "That machine declares no resolver of the name this bundle uses.",
  "resolver-twice": "That machine declares the resolver twice, so it runs neither.",
});
/** `p-wse-try` (#1362): resolve one bundle on one machine, now, as a run there would. Its answer is the names, never a value. */
export function secretsTry(ctx) {
  const v = viewOf(ctx);
  const bundles = (v?.agent === true ? [] : v?.bundles ?? []).map((b) => b.id);
  if (ctx.role !== "operator" || bundles.length === 0) return html``;
  const hosts = settingHosts(ctx).filter((name) => hostAskBlocked(ctx, name) === null);
  const tries = ctx.data?.bundleTries ?? [];
  const rows = tries.map((t) => [html`<b class="code">${t.bundle}</b>`, t.host, t.shown.state === "ok" ? html`<span class="wt__t">${ui.badge("ok", plural(t.shown.names.length + t.shown.more, "name"))} ${t.shown.names.map((n, i) => html`${i ? " " : null}${code(n)}`)}${t.shown.more > 0 ? ` and ${t.shown.more} more` : null}</span>` : html`<span class="wt__t">${ui.badge("failed", "no")} ${TRY_WORDS[t.shown.state] ?? TRY_WORDS.refused}</span>`, timeHtml(t.at)]);
  const form = !canAct(ctx) ? note("This console is read-only, so it asks no machine to try one.") : hosts.length === 0 ? says(null, ui.mark(), "No machine takes a request from here now.") : ui.actForm({ action: "host-bundle-try", label: "Try it", icon: "eye", fields: html`<div class="wf-cols wf-cols--even">${ui.field({ label: "Bundle", id: "wse-try-bundle", control: ui.select({ id: "wse-try-bundle", name: "bundle", options: bundles, value: bundles[0] }) })}${ui.field({ label: "Machine", id: "wse-try-host", control: ui.select({ id: "wse-try-host", name: "host", options: hosts, value: hosts[0] }) })}</div>` });
  return wfCard({ title: "Try a bundle", body: html`<p class="wf-say">The machine runs the bundle's resolver as a run's start does, and answers with the names it gives. No value is shown or sent, no run starts, and it costs nothing.</p>${form}${rows.length === 0 ? null : html`${tableOf("What each machine answered", ["Bundle", "Machine", "Answer", "When"], rows, { stack: true })}${note("This console forgets an answer after ten minutes.")}`}` });
}

export function secretsAdd(ctx) {
  const v = viewOf(ctx);
  if (!canAct(acting(ctx, v))) return html``;
  const hint = v?.roots.seen ? `${v.roots.count} ${v.roots.count === 1 ? "root" : "roots"} on this host${v.roots.empty ? "; set and empty, so overlay resolvers are refused" : ""}` : "roots are not visible on this host; only the worker can judge them";
  return wfCard({ title: "Declare a resolver", sub: "writes the settings overlay", body: actForm("secret-profile-add", { structured: "resolver", label: "Preview the profile", fields: html`${field("kind", "What to declare", { options: [{ value: "profile", label: "Profile" }, { value: "bundle", label: "Bundle resolver" }], value: "profile" })}${field("name", "Name", { required: true, max: 64 })}${field("path", "Resolver (absolute path)", { required: true, max: 4096, hint: `Must sit inside PI_SECRET_RESOLVER_ROOTS (${hint}).` })}<div data-resolver-format hidden>${field("format", "Output format", { options: ["dotenv", "json"] })}</div><p class="field__hint" data-resolver-frequency>The worker runs this script as the account it runs as, once per reference before the container starts. Only declare a resolver you trust.</p>` }) });
}

export const SECRET_HELP = Object.freeze([
  ["A trigger's profile", "run.secrets names at most 16 variables. Each reference is resolved before the container starts, through run.secretsProfile or default, once per reference."],
  ["A project's bundle", "A project's own page binds it to a bundle resolver, with the reference the resolver is asked for. It prints dotenv or json once per job start: at most 64 variables, 256 KiB of output and 64 KiB per value. A trigger's explicit run.secrets win on a clash; the run record names the variables received and shadowed."],
  ["When a run goes without its bundle", "A hand run, a chained run, an opted-out trigger (run.secretBundle: false), a pull request from a fork without forkReviews, or a pull request whose head could not be verified. The run's page says which."],
  ["The resolver behind both", "An executable at an absolute path, which an operator declares on this page with Declare a resolver, as a profile or a bundle resolver; the worker's own settings may declare one too, and the profile and bundle lists say where each is declared. It runs on the host as the worker's account. A resolver this page declares must be inside PI_SECRET_RESOLVER_ROOTS. A name declared in both sources refuses every secrets or bundled job. The resolver's own credential never enters the job."],
  ["Where the variables sit", "On local and podman, the job can read every value. On OpenShell venues, a variable with an endpoint is a placeholder that the gateway swaps for its value only in a request to that host. A forge job also receives its forge token, each job its provider's credential when required, and whatever PI_FORWARD_ENV forwards. Connections names their sources."],
  ["Never shown here", "A reference, a secret value, or a resolver's or root's full path. Resolver previews show only each path's last folder. Names and states only."],
]);
export function secretsHelp() {
  return wfCard({ title: "What a run gets", body: html`<dl class="secret-help">${SECRET_HELP.map(([title, text]) => html`<div><dt>${title}</dt><dd>${text}</dd></div>`)}</dl><p><a class="link" href="${hrefOf("connections")}">Open Connections</a> for forge credentials, provider keys and network egress.</p>` });
}
