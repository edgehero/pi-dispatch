/**
 * Settings > General and Settings > Notifications (issue #1362, the WorkSettings and WorkSettingsEdit cards): the choices of this
 * browser and the console's switches, every setting of one machine with where it comes from, the pause windows, the scoped limits,
 * and what is not set.
 *
 * ONE MACHINE AT A TIME. Each machine reads its own `.env` and settings.json. This console's own machine is read from its files at
 * every load; another one's settings are asked of its worker by a person (`host-settings-read`), kept ten minutes on this console, and
 * said with their age. What was not read is said as that, never as a default: a guess would be changed as if it were true.
 *
 * ONE FORM AT A TIME. Change is a link that names the setting, the window or the limit in the page's address, and its form stands
 * beside the list. It works with no script, and a page of 180 keys carries one form.
 */
import { capText, isNoLimit, NO_LIMIT_WORDS } from "../../no-limit-words.mjs";
import { DEFAULT_MAX_TURNS } from "@edgehero/pi-dispatch/no-limit";
import { ENV_REGISTRY, envKeyOf } from "@edgehero/pi-dispatch/env-registry";
import { hookRunsView } from "@edgehero/pi-dispatch/hook-runs";
import { KNOWN_KEYS } from "@edgehero/pi-dispatch/runtime-settings";
import { docsHref } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { PROBES_KEY, probesText } from "../probe-change.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { ageText, canAct, deploymentUnread, hostAskBlocked, hostSecretForm, hostSettingForm, settingHosts, shownPath, timeHtml, triggerNameAt, webhookSecretForm, WEBHOOK_SECRET_KEYS } from "./common.mjs";
import { fileTrouble, fileRefused, settingsTrouble } from "./config.mjs";
import { GRANTS_REFUSED, GRANTS_UNREAD } from "./connections.mjs";
import { filesOnlyText, filesSnapshot } from "./config-ui.mjs";
import { acts, list, note, operatorOf, tableOf } from "./fleet-parts.mjs";
import { fold, says } from "./machine-parts.mjs";
import { fleetChatSettingsLine } from "./residents.mjs";

/**
 * The settings of settings.json as the page lists them: the name a person reads, the `.env` key that says the same, and the value that
 * holds where neither is set (`loadConfig`'s own; null = no limit of that kind).
 */
export const SETTING_ROWS = Object.freeze({
  provider: ["Provider", "PI_PROVIDER", "anthropic"],
  model: ["Model", "PI_MODEL", "claude-sonnet-5-5"],
  maxTurns: ["Turns a run at most", "PI_MAX_TURNS", String(DEFAULT_MAX_TURNS)],
  maxTokens: ["Tokens a run at most", "PI_MAX_TOKENS", null],
  maxCostUsd: ["Dollars a run at most", "PI_MAX_COST_USD", null],
  concurrency: ["Jobs at once", "PI_CONCURRENCY", "3"],
  dailyCap: ["Jobs a day", "PI_DAILY_CAP", "25"],
  weeklyCap: ["Jobs a week", "PI_WEEKLY_CAP", null],
  monthlyCap: ["Jobs a month", "PI_MONTHLY_CAP", null],
  dailyTokenCap: ["Tokens a day", "PI_DAILY_TOKEN_CAP", null],
  dailyCostUsd: ["Dollars a day", "PI_DAILY_COST_USD", null],
  weeklyCostUsd: ["Dollars a week", "PI_WEEKLY_COST_USD", null],
  monthlyCostUsd: ["Dollars a month", "PI_MONTHLY_COST_USD", null],
  softHoldPct: ["Hold low-priority work at", "PI_SOFT_HOLD_PCT", null],
});
const ROW_KEYS = Object.freeze([...Object.keys(SETTING_ROWS), ...KNOWN_KEYS.filter((key) => !Object.hasOwn(SETTING_ROWS, key))]);

export const SETTINGS_WORDS = Object.freeze({
  sub: "Every setting is a control. A change is previewed first, and most can be undone.",
  notifySub: "Who hears of it when a job fails.",
  times: "“8m ago” for the last 7 days, the date before that; the exact time when you point at it. This browser alone keeps the choice.",
  live: "Show what pi writes while it works. Each running job keeps up to 2,000 entries in Valkey, until 24 hours after it ends.",
  progress: "Counts and step names of each running job, at most 16 KiB. The run's record and its status comment use them too.",
  look: "Each machine asks the package registry once a day what is newer. It installs nothing.",
  perMachine: "Each machine reads its own .env and settings, so values can differ. Dollar caps are per machine. A change goes to the chosen machine alone.",
  operatorReads: "Only an operator can read another machine's settings.",
  notRead: "What it has set is not read yet. Its worker answers with every value but the secrets, and this console keeps the answer for ten minutes.",
  noTransport: "pi-dispatch sends no messages itself. Each machine runs a script you choose when a job fails for good. Finished work never sends.",
  hook: "The script gets the job, its outcome, the reason and the machine (never a question's text), and is stopped when it takes too long.",
});

/** What the page draws from: the snapshot, or with Valkey down the deployment's files (issue #844). */
const sourceOf = (view) => view.data?.snapshot ?? filesSnapshot(view);
const ownHost = (view) => view?.data?.snapshot?.doctorSelf ?? view?.data?.selfHost ?? null;
/**
 * The machine whose settings are shown: the one asked for, else this console's own. A console that does not know its own name shows an
 * operator the first machine there is to ask; any other reader can ask none, so they read what this console holds.
 */
export const shownHost = (view) => (typeof view?.query?.host === "string" ? view.query.host : ownHost(view) ?? (operatorOf(view) ? settingHosts(view)[0] : null) ?? null);
const isOwn = (view) => shownHost(view) === null || shownHost(view) === ownHost(view);
const hereHref = (view, query, anchor) => {
  const host = typeof view?.query?.host === "string" ? { host: view.query.host } : {};
  const href = hrefOf(view.page, { ...host, ...query });
  return anchor ? `${href}#${anchor}` : href;
};
/** Whether a person may change something here at all. */
const may = (view) => canAct(view) && !deploymentUnread(view);

// ---- what one machine has set -------------------------------------------------------------------------------------------------

/**
 * The machine's settings as they are known here: `{ read, at, file, env, set, pending }`. `file` its settings.json by key and `env` its
 * `.env` by key, both as text; `set` the keys it has without showing their value. `read` false where nothing is known.
 */
export function knownSettings(view) {
  if (isOwn(view)) {
    const settings = sourceOf(view)?.settings ?? null;
    const overlay = settings && !settings.invalid && settings.overlay && typeof settings.overlay === "object" ? settings.overlay : null;
    const rows = view.data?.connections?.environment ?? null;
    // An operator's page reads the whole file (`ownSettings`). Any other reader has the keys Connections shows, and the rest are not known.
    const whole = view.data?.ownSettings ?? null;
    if (whole !== null) return { read: true, own: true, at: null, file: overlay === null ? null : Object.fromEntries(Object.entries(overlay).map(([k, v]) => [k, String(v)])), env: whole.env, set: whole.set, unread: whole.unread, pending: [], trouble: settings === null ? null : settingsTrouble(settings, sourceOf(view)) };
    const listed = new Set(list(rows).map((row) => row.key));
    const env = {}, set = [], unread = Object.keys(ENV_REGISTRY).filter((key) => !listed.has(key));
    for (const row of list(rows)) {
      // An agent's copy names the key and holds no word on its value.
      if (typeof row.value !== "string" || row.value.startsWith("unknown")) unread.push(row.key);
      else if (row.value === "set" || row.value === "present") set.push(row.key);
      else if (!row.value.startsWith("not set")) env[row.key] = row.value;
    }
    return { read: overlay !== null || rows !== null, own: true, at: null, file: overlay === null ? null : Object.fromEntries(Object.entries(overlay).map(([k, v]) => [k, String(v)])), env: rows === null ? null : env, set, unread, pending: [], trouble: settings === null ? null : settingsTrouble(settings, sourceOf(view)) };
  }
  const answer = view.data?.machineSettings ?? null;
  if (answer === null) return { read: false, own: false, at: null, file: null, env: null, set: [], unread: [], pending: [], trouble: null };
  const plain = (text) => { try { return String(JSON.parse(text)); } catch { return null; } };
  const file = answer.shown.overlay === null ? null : Object.fromEntries(Object.entries(answer.shown.overlay).map(([k, v]) => [k, plain(v)]).filter(([, v]) => v !== null));
  return { read: true, own: false, at: answer.at, file, env: answer.shown.env, set: answer.shown.set, unread: answer.shown.unread, pending: restartedSince(view, answer.at) ? [] : answer.shown.pending, trouble: file === null ? "Its settings file does not load; doctor on that machine names what to fix." : null };
}

/** Whether the shown machine's worker started after `at`: what waited for a restart then has had it. */
function restartedSince(view, at) {
  const started = Number(list(sourceOf(view)?.hostBudgets).find((h) => h?.name === shownHost(view))?.startedAt);
  return Number.isFinite(started) && started > at;
}

const USD = new Set(["maxCostUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"]);
/** A setting's value as a person reads it. */
export function settingWords(key, value) {
  if (value === null || value === undefined) return "not set";
  if (key === "maxTurns" && isNoLimit(value)) return "No limit";
  if (USD.has(key)) return capText(value);
  return key === "softHoldPct" ? `${value}%` : value;
}
/** One setting of the machine: its value now and where that comes from; `from` null where it is not known. */
export function settingNow(known, key) {
  const [, envKey, shipped] = SETTING_ROWS[key] ?? [key, null, null];
  if (known.file !== null && Object.hasOwn(known.file, key)) return { value: known.file[key], from: "settings" };
  // A settings file that does not load, or a `.env` that could not be read, may hold it: then the value is not known, never the default.
  if (known.file === null || known.env === null || known.unread.includes(envKey)) return { value: undefined, from: null };
  if (envKey !== null && Object.hasOwn(known.env, envKey)) return { value: known.env[envKey], from: ".env" };
  if (envKey !== null && known.set.includes(envKey)) return { value: undefined, from: ".env" };
  return { value: shipped, from: shipped === null ? "" : "default" };
}

function machinePicker(view) {
  const hosts = settingHosts(view);
  if (!operatorOf(view) || hosts.length < 2) return null;
  const at = shownHost(view);
  return html`<nav class="seg" aria-label="Machine">${hosts.map((name) => html`<a href="${hrefOf(view.page, name === ownHost(view) ? null : { host: name })}"${name === at ? html` aria-current="page"` : null}>${name}</a>`)}</nav>`;
}
/** Read another machine's settings: a person's request to its worker, or why none can be sent. */
function readIt(view, known) {
  if (known.own) return null;
  if (!operatorOf(view)) return note(SETTINGS_WORDS.operatorReads);
  const host = shownHost(view);
  const blocked = view.readOnly ? "This console is read-only, so it asks no machine for its settings." : deploymentUnread(view) ? "The deployment could not be read, so this page asks no machine. Reload to try again." : hostAskBlocked(view, host);
  if (blocked !== null) return note(blocked);
  const label = known.at === null ? `Read ${host}'s settings` : "Read them again";
  return html`${known.at === null ? says(null, ui.mark(), html`<b>${host}.</b> ${SETTINGS_WORDS.notRead}`) : note(html`${host} answered ${timeHtml(known.at)}. This console forgets it after ten minutes.`)}${acts([ui.actForm({ action: "host-settings-read", hidden: [["host", host]], label, icon: "eye" })])}`;
}

// ---- General ------------------------------------------------------------------------------------------------------------------

const agentOf = (view) => view?.role === "agent";
/** A switch of one `.env` key on this console's own machine: what it is now, and a form that turns it the other way. */
function switchRow(view, known, { key, title, words, onByDefault }) {
  const raw = known.env === null || known.unread.includes(key) ? undefined : known.env[key] ?? null;
  const on = raw === undefined ? null : raw === null ? onByDefault : raw !== "0" && raw !== "0 (off)";
  const host = shownHost(view);
  const control = may(view) && host !== null && hostAskBlocked(view, host) === null && on !== null
    ? ui.actForm({ action: "host-env-set", hidden: [["host", host], ["key", key], ["value", on ? "0" : "1"], ["restart", "drained"]], label: on ? "Turn off" : "Turn on" })
    : null;
  return html`<li class="setr"><span><span class="setr__t"><b>${title}</b>${on === null ? ui.badge("idle", "not known") : ui.badge(on ? "ok" : "idle", on ? "on" : "off")}</span><small>${words}</small></span>${control}</li>`;
}

export function generalSettings(view) {
  const known = knownSettings(view);
  const host = shownHost(view);
  return wfCard({
    title: "General",
    body: html`${deploymentUnread(view) ? says("attention", ui.mark("fix"), filesOnlyText(view)) : null}<ul class="setl"><li class="setr" data-times-choice hidden><span><b>Times</b><small>${SETTINGS_WORDS.times}</small></span><div class="seg" role="group" aria-label="Times"><button type="button" data-times="ago" aria-pressed="true">Relative</button><button type="button" data-times="exact" aria-pressed="false">Exact</button></div></li>${[
      agentOf(view) ? null : switchRow(view, known, { key: "PI_LIVE_TRANSCRIPTS", title: "Live transcripts", words: SETTINGS_WORDS.live, onByDefault: true }),
      agentOf(view) ? null : switchRow(view, known, { key: "PI_RUN_PROGRESS", title: "Run progress", words: SETTINGS_WORDS.progress, onByDefault: true }),
      agentOf(view) ? null : switchRow(view, known, { key: "PI_UPDATES_LOOK", title: "Look for updates daily", words: SETTINGS_WORDS.look, onByDefault: false }),
    ]}</ul>${host === null || !known.read || agentOf(view) ? null : note(`The switches are ${host}'s. Turning one waits until its jobs finish, then its worker restarts.`)}${fleetChatSettingsLine(view)}`,
  });
}

/** The keys of `.env` a page of settings lists apart from the fourteen above, by what reads them. */
const ENV_GROUPS = Object.freeze([
  ["Runs and limits", (k) => /^PI_(JOB_|TASK_|CHAIN_|HOST_|WAIT_|DEFERRED|LOCK_|SCHEDULER|MERGE_GATE|ALLOWED|QUOTA)/.test(k)],
  ["Scripts, secrets and agents", (k) => /^PI_(SECRET|RENEWABLE|SCRIPT|ON_FAILURE|HEALTH|DISPATCH|FORWARD|AUTH)/.test(k) || k === "ANTHROPIC_API_KEY"],
  ["What is kept", (k) => /^PI_(LOG|CAPTURE|LIVE|RUN_|OUTCOMES|LIFECYCLE|CONSOLE_AUDIT|SWEEP|DISK|BUILD|DOCTOR|SANDBOX|ARTIFACTS|SESSION|CHECKPOINTS|BACKUP|RESIDENT|JOBS_DIR)/.test(k)],
  ["Forges and webhooks", (k) => /^(GITHUB|GITLAB|FORGEJO|AZURE|WEBHOOK|RECEIVER|POLL|MERGE_APP)/.test(k)],
  ["This console and its Valkey", (k) => /^PI_CONSOLE|VALKEY|^PI_WORKER_NAME$/.test(k)],
  ["Everything else", () => true],
]);
const LISTED_ABOVE = new Set(Object.values(SETTING_ROWS).map(([, envKey]) => envKey));
export function envGroups() {
  const left = Object.keys(ENV_REGISTRY).filter((key) => !LISTED_ABOVE.has(key));
  return ENV_GROUPS.map(([title, takes]) => { const keys = left.filter(takes); for (const key of keys) left.splice(left.indexOf(key), 1); return [title, keys]; }).filter(([, keys]) => keys.length > 0);
}
/** Whether this page may change a key on the machine it shows. */
const changeable = (view, key) => { const e = envKeyOf(key); return e !== null && e.class !== "never" && (e.class === "remote" || isOwn(view) || typeof e.scripts === "function"); };
const changeLink = (view, key, label) => html`<a class="btn btn--sm btn--ghost" href="${hereHref(view, { change: key }, "p-wse2-change")}">${label}</a>`;

function envTable(view, known, title, keys) {
  const valueOf = (key) => {
    if (known.env === null || known.unread.includes(key)) return html`<span class="muted">not known</span>`;
    if (Object.hasOwn(known.env, key)) return html`<span class="code">${known.env[key]}</span>`;
    return known.set.includes(key) ? "set, not shown" : html`<span class="muted">not set</span>`;
  };
  const differs = new Set(known.own ? list(view.data?.connections?.environment).filter((e) => e.disagrees).map((e) => e.key) : []);
  const rows = keys.map((key) => [
    html`<span class="wt__t"><span class="code">${key}</span><br><small class="muted">${ENV_REGISTRY[key].sentence}</small>${known.pending.includes(key) ? html`<br><small class="tone-attention tinted">its worker uses this from its next restart</small>` : null}${differs.has(key) ? html`<br><small class="tone-attention tinted">the console was started with another value; the services read the .env</small>` : null}</span>`,
    valueOf(key),
    ...(may(view) ? [changeable(view, key) ? changeLink(view, key, known.env !== null && Object.hasOwn(known.env, key) || known.set.includes(key) ? "Change" : "Set") : html`<small class="muted">${envKeyOf(key).class === "never" ? "never from a browser" : "on that machine's own console"}</small>`] : []),
  ]);
  const count = keys.filter((key) => known.env !== null && Object.hasOwn(known.env, key) || known.set.includes(key)).length;
  const unread = keys.filter((key) => known.unread.includes(key)).length;
  return fold(title, known.env === null || unread === keys.length ? "not read" : unread > 0 ? `${count} set, ${unread} not known` : `${count} of ${keys.length} set`, tableOf(title, ["Key", "Value", ...(may(view) ? [{ name: "Change" }] : [])], rows, { stack: true }), { open: keys.includes(view.query?.change) });
}

export function everySetting(view) {
  if (agentOf(view)) return wfCard({ title: "Every setting", body: note("What is set is not in an agent's read. Ask a person.") });
  const known = knownSettings(view);
  const waits = known.pending.length > 0 ? says("attention", ui.mark("fix"), html`<b>${known.pending.length === 1 ? "One change waits" : `${known.pending.length} changes wait`} for a restart.</b> ${shownHost(view)}'s worker still uses the old ${known.pending.length === 1 ? "value" : "values"}. <a class="link" href="${hrefOf("host-settings", { name: shownHost(view) })}#p-whs-services">Restart it</a>`) : null;
  const rows = ROW_KEYS.map((key) => {
    const now = settingNow(known, key);
    return [
      html`<b>${(SETTING_ROWS[key] ?? [key])[0]}</b> <small class="code muted">${key}</small>`,
      now.value === undefined ? html`<span class="muted">${now.from === null ? "not known" : "set, not shown"}</span>` : now.value === null ? html`<span class="muted">not set</span>` : settingWords(key, now.value),
      now.from === null ? "" : now.from,
      ...(may(view) ? [changeLink(view, key, now.value === null ? "Set" : "Change")] : []),
    ];
  });
  return wfCard({
    title: "Every setting",
    body: html`${machinePicker(view)}${readIt(view, known)}${known.trouble === null ? null : says("attention", ui.mark("fix"), known.trouble)}${known.own || known.read
      ? html`${waits}${tableOf("Every setting", ["Setting", "Value", "From", ...(may(view) ? [{ name: "Change" }] : [])], rows, { stack: true })}${note(SETTINGS_WORDS.perMachine)}<h3 class="wf-h3">The .env file</h3>${envGroups().map(([title, keys]) => envTable(view, known, title, keys))}`
      : null}`,
  });
}

/** The health probes a machine has, as this page read them: this one's from its reader, another's from what it answered. */
function probesDrawn(view, known, host) {
  if (isOwn(view)) return view.data?.hostProbes?.host === host ? view.data.hostProbes : { state: "unread" };
  return known.read && known.env !== null && !known.unread.includes(PROBES_KEY) && !known.set.includes(PROBES_KEY) ? { state: "read", text: known.env[PROBES_KEY] ?? "" } : { state: "unread" };
}

/** What a change of `key` applies to, before its preview says it exactly. */
const appliesTo = (key) => (Object.hasOwn(SETTING_ROWS, key) || KNOWN_KEYS.includes(key) ? "jobs that start after Confirm; a running job keeps what it started with" : envKeyOf(key)?.restart === "live" ? "its next use; nothing restarts" : "what starts after a restart, which you choose here");

/** The one form that is open: a setting, a pause window or a scoped limit, beside the list it belongs to. */
export function changeSetting(view) {
  if (!may(view)) return html``;
  if (view.query?.window !== undefined) return ownFiles(view) ? windowForm(view) : html``;
  if (view.query?.limit !== undefined) return ownFiles(view) ? limitForm(view) : html``;
  const key = view.query?.change;
  if (typeof key !== "string") return html``;
  const host = shownHost(view);
  const known = knownSettings(view);
  const cancel = html`<a class="btn btn--sm btn--ghost" href="${hereHref(view, {}, "p-wse2-settings")}">Close</a>`;
  if (KNOWN_KEYS.includes(key)) {
    const now = settingNow(known, key);
    const others = settingHosts(view).filter((name) => name !== host);
    const words = (SETTING_ROWS[key] ?? [key])[0];
    const start = now.value === undefined || now.value === null ? "" : now.value;
    const number = !["provider", "model", "maxTurns"].includes(key) && !USD.has(key);
    const field = (id) => ui.field({ label: "New", id, hint: key === "maxTurns" ? "A number, or none for No limit." : null, control: ui.input({ id, name: "value", type: number ? "number" : "text", value: start, maxlength: 128, autocomplete: "off" }) });
    const named = host === null ? [] : [["host", host]];
    // This console's own file, as an agent's tool writes it; another machine's through its worker.
    const own = isOwn(view);
    const set = ui.actForm({ action: own ? "setting-set" : "host-setting-set", hidden: [...(own ? [] : named), ["key", key]], label: "Preview the change", kind: ["sm", "primary"], fields: field("wse2-value") });
    const everywhere = others.length === 0 ? null : fold("On every machine", `${host} and ${others.length} more`, ui.actForm({ action: "setting-everywhere", hidden: [["key", key]], label: "Preview it on every machine", fields: field("wse2-value-all") }));
    const unset = now.from === "settings" ? ui.actForm({ action: own ? "setting-unset" : "host-setting-unset", hidden: [...(own ? [] : named), ["key", key]], label: "Unset", kind: ["sm", "ghost"] })
      // A value of `.env` is taken out there, by that key's own form.
      : now.from === ".env" && changeable(view, SETTING_ROWS[key][1]) ? html`<a class="btn btn--sm btn--ghost" href="${hereHref(view, { change: SETTING_ROWS[key][1] }, "p-wse2-change")}">Change or unset it in the .env</a>` : null;
    return wfCard({ title: `Change ${words.toLowerCase()}`, body: html`${props([["Now", now.value === undefined ? "not known" : `${settingWords(key, now.value)}${now.from ? `, from ${now.from === "settings" ? "settings.json" : now.from === ".env" ? "the .env" : "the default"}` : ""}`], ["Machine", others.length === 0 ? host ?? "this one" : `${host}; ${others.join(", ")} ${others.length === 1 ? "keeps its" : "keep their"} own`], ["Applies to", appliesTo(key)]])}${set}${everywhere}${key === "maxTurns" ? html`<p class="wf-say">${NO_LIMIT_WORDS.settings}</p>` : null}${acts([unset, cancel])}` });
  }
  const entry = envKeyOf(key);
  if (!entry || !changeable(view, key)) return wfCard({ title: `Change ${key}`, body: html`${says(null, ui.mark(), entry ? (entry.class === "never" ? html`<b>${key} is never changed from a browser:</b> ${entry.reason}.` : html`<b>${key} is changed on its own machine alone:</b> ${entry.reason}.`) : html`<b>${key} is not a setting.</b> The keys are listed beside this.`)}${acts([cancel])}` });
  const has = known.env !== null && Object.hasOwn(known.env, key), isSet = has || known.set.includes(key);
  const nowWords = known.env === null || known.unread.includes(key) ? "not known" : has ? known.env[key] : isSet ? "set, not shown" : "not set";
  const about = props([["Now", nowWords], ["Machine", host ?? "this one"], ["Applies to", appliesTo(key)]]);
  if (entry.secret) {
    const generate = Object.hasOwn(WEBHOOK_SECRET_KEYS, key) ? webhookSecretForm(view, { id: "wse2-gen", key, host, set: known.read ? isSet : null }) : null;
    return wfCard({ title: `${isSet ? "Replace" : "Set"} ${key}`, body: html`<p class="wf-say">${entry.sentence}</p>${about}${note("Write-only: its value is never shown. A new one is sealed to that machine's own key.")}${hostSecretForm(view, { id: "wse2-secret", key, host, set: known.read ? isSet : null })}${generate}${acts([cancel])}` });
  }
  // Every probe stands in one value, so a change is bound to the ones the page was drawn from; with those not read there is no form.
  const drawn = key !== PROBES_KEY ? null : probesDrawn(view, known, host);
  if (drawn !== null && drawn.state !== "read") return wfCard({ title: `Change ${key}`, body: html`<p class="wf-say">${entry.sentence}</p>${says("attention", ui.mark("fix"), drawn.state === "refused" ? `The worker refuses the value it holds now: ${drawn.why}. Change it whole on the machine.` : isOwn(view) ? "It could not be read just now, so it is not changed from here. Reload to try again." : `What ${host} has now is not read yet. Read its settings first.`)}${acts([cancel])}` });
  const consoleKey = entry.component.includes("console") && entry.component.every((c) => c === "console" || c === "cli");
  const extra = drawn === null ? [] : [{ name: "seen", value: drawn.text ?? probesText(drawn.probes), sendsEmpty: true }];
  const values = entry.input === "switch" ? [{ value: "1", label: "On" }, { value: "0", label: "Off" }] : entry.input && typeof entry.input === "object" ? entry.input.choices.map((c) => ({ value: c, label: c })) : null;
  const value = !has ? null : values === null ? known.env[key] : values.find((v) => known.env[key].startsWith(v.value))?.value ?? null;
  const unset = isSet ? ui.actForm({ action: "host-env-unset", hidden: [["host", host], ["key", key], ["restart", consoleKey ? "now" : "drained"], ...extra], label: "Unset", kind: ["sm", "ghost"] }) : null;
  return wfCard({
    title: `Change ${key}`,
    body: html`<p class="wf-say">${entry.sentence}</p>${about}${entry.scripts ? note(`A script ${host} runs outside every sandbox. It must lie in one of the folders that machine's PI_SCRIPT_ROOTS names.`) : null}${hostSettingForm(view, { id: "wse2-env", key, host, values, value, number: entry.input === "number" ? {} : null, label: "New", consoleKey, extra })}${entry.widens ? note(html`${ui.icon("attention", { size: "sm" })} One direction of this lets jobs do more: ${entry.widens.reason}. The preview says so on its own line.`) : null}${acts([unset, cancel])}`,
  });
}

// ---- pause windows and scoped limits ---------------------------------------------------------------------------------------------

const DAY_WORDS = Object.freeze({ mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" });
const WEEKDAYS = "mon,tue,wed,thu,fri";
/** When a window holds, in words. */
export function windowWhen(w) {
  const days = list(w?.days);
  const on = days.length === 0 || days.length === 7 ? "every day" : days.join(",") === WEEKDAYS ? "weekdays" : days.join(",") === "sat,sun" ? "weekends" : days.map((d) => DAY_WORDS[d] ?? d).join(", ");
  const dates = w?.dateFrom && w?.dateTo ? (w.dateFrom === w.dateTo ? `, on ${w.dateFrom}` : `, ${w.dateFrom} to ${w.dateTo}`) : w?.dateFrom ? `, from ${w.dateFrom}` : w?.dateTo ? `, until ${w.dateTo}` : "";
  return `${w?.from ?? "?"} to ${w?.to ?? "?"} ${w?.tz ?? "UTC"}, ${on}${dates}`;
}
const scopeWords = (scope) => (scope === "*" ? "everything" : typeof scope === "string" && /^project:/.test(scope) ? `project ${scope.slice(8)}` : shownPath(String(scope ?? "not named")));
const rowAsked = (view, name) => { const at = view.query?.[name]; return at === "add" ? { add: true } : { add: false, index: Number(at) - 1 }; };
const deleteForm = (action, index) => ui.actForm({ action, hidden: [["index", index, "int"]], label: "Delete", kind: ["sm", "ghost"] });

/** Why a file of rows is not drawn, or null. A file that is not there holds none, and that is its answer. */
function rowsTrouble(file, what, s) {
  if (file?.unset || file?.missing) return null;
  return fileTrouble(file, what, s) ?? fileRefused(file, what, s);
}

/**
 * Pause windows and scoped limits stand in a file each machine reads for itself, and this console reads its own machine's alone. A page that
 * asks for no machine shows them, also where the console does not know its own name and shows the first machine's settings above them.
 */
const ownFiles = (view) => typeof view?.query?.host !== "string" || isOwn(view);
const whoseFile = (view) => (ownFiles(view) && !isOwn(view) ? note("Those of the machine this console runs on, whose name it does not know.") : null);
const othersFile = (view, title, what) => wfCard({ title, body: html`${note(`${shownHost(view)} reads a file of its own, which this console does not show. Its ${what} are changed in a console on ${shownHost(view)}.`)}${acts([html`<a class="link" href="${hrefOf("config")}">Those of ${ownHost(view) ?? "this machine"}</a>`])}` });

export function pauseWindows(view) {
  if (!ownFiles(view)) return othersFile(view, "Pause windows", "windows");
  const s = sourceOf(view);
  const file = s?.pauseWindows ?? null;
  const trouble = rowsTrouble(file, "pause-windows file", s);
  const rows = list(file?.windows);
  const body = trouble !== null && rows.length === 0
    ? says("attention", ui.mark("fix"), trouble)
    : html`${trouble === null ? null : says("attention", ui.mark("fix"), trouble)}${rows.length === 0 ? html`<p class="wf-say">No pause window is set, so work starts at any hour.</p>` : tableOf("Pause windows", ["When", "Applies to", ...(may(view) ? [{ name: "Change" }] : [])], rows.map((w, i) => [windowWhen(w), scopeWords(w.scope), ...(may(view) ? [html`<div class="st-acts"><a class="btn btn--sm btn--ghost" href="${hereHref(view, { window: String(i + 1) }, "p-wse2-change")}">Change</a>${deleteForm("pause-window-delete", i)}</div>`] : [])]), { stack: true })}`;
  return wfCard({
    title: "Pause windows",
    body: html`${whoseFile(view)}${body}${note("No new job starts inside a window; what runs goes on. A window for everything also holds councils, merge reviews and model checks.")}${may(view) ? acts([html`<a class="btn btn--sm" href="${hereHref(view, { window: "add" }, "p-wse2-change")}">Add a window</a>`]) : null}`,
  });
}

function windowForm(view) {
  const asked = rowAsked(view, "window");
  const w = asked.add ? {} : list(sourceOf(view)?.pauseWindows?.windows)[asked.index];
  const close = html`<a class="btn btn--sm btn--ghost" href="${hereHref(view, {}, "p-wse2-windows")}">Close</a>`;
  if (w === undefined) return wfCard({ title: "Change a window", body: html`${says(null, ui.mark(), "There is no such window any more. The list beside this is the file as it is now.")}${acts([close])}` });
  const folder = typeof w.scope === "string" && w.scope.startsWith("/");
  const box = (name, label, value, { type = "text", hint = null, code = false } = {}) => ui.field({ label, id: `wse2-w-${name.toLowerCase()}`, hint, control: ui.input({ id: `wse2-w-${name.toLowerCase()}`, name, type, value: value ?? "", autocomplete: "off", code, sendsEmpty: true }) });
  const fields = html`${box("scope", "Applies to", folder ? "" : w.scope, { hint: folder ? `Empty keeps ${shownPath(w.scope)}.` : "* for everything, a repository as owner/name, or a folder.", code: true })}<div class="wf-cols wf-cols--even">${box("from", "From", w.from, { hint: "HH:MM" })}${box("to", "To", w.to, { hint: "HH:MM" })}</div>${box("tz", "Time zone", w.tz, { hint: "Such as Europe/Amsterdam. Empty is UTC." })}<div class="field"><label for="wse2-w-days">Days</label><input class="input" id="wse2-w-days" name="days" type="text" value="${list(w.days).join(", ")}" data-type="list" data-sends-empty maxlength="64" aria-describedby="wse2-w-days-hint" autocomplete="off"><small class="field__hint" id="wse2-w-days-hint">Such as mon, tue. Empty is every day.</small></div><div class="wf-cols wf-cols--even">${box("dateFrom", "First day", w.dateFrom, { type: "date" })}${box("dateTo", "Last day", w.dateTo, { type: "date" })}</div>`;
  return wfCard({ title: asked.add ? "Add a window" : "Change a window", body: html`${asked.add ? null : props([["Now", windowWhen(w)], ["Applies to", scopeWords(w.scope)]])}<form class="act" data-action="${asked.add ? "pause-window-add" : "pause-window-edit"}" data-structured="window" autocomplete="off">${asked.add ? null : html`<input type="hidden" name="index" value="${String(asked.index)}" data-type="int">`}${fields}${ui.btn({ label: asked.add ? "Preview the window" : "Preview the change", kind: ["sm", "primary"], type: "submit" })}</form>${acts([close])}` });
}

/** What a scoped limit's row can hold, in the file's order: the field, its label, how it reads, and its input. */
export const LIMIT_ROWS = Object.freeze([
  ["day", "Jobs a day", (v) => `${v} jobs a day`, "number"], ["week", "Jobs a week", (v) => `${v} jobs a week`, "number"], ["month", "Jobs a month", (v) => `${v} jobs a month`, "number"],
  ["concurrent", "Jobs at once", (v) => `${v} at once`, "number"],
  ["dayUsd", "Dollars a day", (v) => `${capText(v)} a day`, "text"], ["weekUsd", "Dollars a week", (v) => `${capText(v)} a week`, "text"], ["monthUsd", "Dollars a month", (v) => `${capText(v)} a month`, "text"],
  ["memory", "Memory a job", (v) => `${v} memory a job`, "text"], ["cpus", "CPUs a job", (v) => `${v} CPUs a job`, "text"],
  ["hostShare", "Share of a machine", (v) => `at most ${v} of a machine`, "text"], ["minJobs", "Jobs it always has room for", (v) => `room for ${v} at least`, "number"],
]);
export const limitWords = (l) => LIMIT_ROWS.filter(([k]) => l?.[k] !== null && l?.[k] !== undefined).map(([k, , words]) => words(l[k])).join("; ");

export function scopedLimits(view) {
  if (!ownFiles(view)) return othersFile(view, "Scoped limits", "limits");
  const s = sourceOf(view);
  const file = s?.scopedLimits ?? null;
  const trouble = rowsTrouble(file, "scoped-limits file", s);
  const rows = list(file?.limits);
  return wfCard({
    title: "Scoped limits",
    body: html`${whoseFile(view)}${trouble === null ? null : says("attention", ui.mark("fix"), trouble)}${rows.length === 0 ? (trouble === null ? html`<p class="wf-say">No project, repository or folder has a limit of its own.</p>` : null) : tableOf("Scoped limits", ["Applies to", "Limit", ...(may(view) ? [{ name: "Change" }] : [])], rows.map((l, i) => [scopeWords(l.scope), limitWords(l) || "nothing", ...(may(view) ? [html`<div class="st-acts"><a class="btn btn--sm btn--ghost" href="${hereHref(view, { limit: String(i + 1) }, "p-wse2-change")}">Change</a>${deleteForm("limit-delete", i)}</div>`] : [])]), { stack: true })}${note("A folder runs one job at a time, always. A project's own limits are on its Settings too.")}${may(view) ? acts([html`<a class="btn btn--sm" href="${hereHref(view, { limit: "add" }, "p-wse2-change")}">Add a limit</a>`]) : null}`,
  });
}

function limitForm(view) {
  const asked = rowAsked(view, "limit");
  const l = asked.add ? {} : list(sourceOf(view)?.scopedLimits?.limits)[asked.index];
  const close = html`<a class="btn btn--sm btn--ghost" href="${hereHref(view, {}, "p-wse2-limits")}">Close</a>`;
  if (l === undefined) return wfCard({ title: "Change a limit", body: html`${says(null, ui.mark(), "There is no such limit any more. The list beside this is the file as it is now.")}${acts([close])}` });
  const folder = typeof l.scope === "string" && l.scope.startsWith("/");
  const box = ([k, label, , type]) => ui.field({ label, id: `wse2-l-${k.toLowerCase()}`, control: ui.input({ id: `wse2-l-${k.toLowerCase()}`, name: k, type, value: l[k] === null || l[k] === undefined ? "" : String(l[k]), autocomplete: "off", sendsEmpty: true }) });
  const scope = ui.field({ label: "Applies to", id: "wse2-l-scope", hint: folder ? `Empty keeps ${shownPath(l.scope)}.` : "project: and its id, model: and its name (dollars alone), a repository as owner/name, or a folder.", control: ui.input({ id: "wse2-l-scope", name: "scope", type: "text", value: folder ? "" : l.scope ?? "", code: true, autocomplete: "off" }) });
  const common = LIMIT_ROWS.slice(0, 7), sizes = LIMIT_ROWS.slice(7);
  // The form's fields become the one `limit` object its action takes (`data-structured`, the page's script).
  const form = html`<form class="act" data-action="${asked.add ? "limit-add" : "limit-edit"}" data-structured="limit" autocomplete="off">${asked.add ? null : html`<input type="hidden" name="index" value="${String(asked.index)}" data-type="int">`}${scope}<div class="wf-cols wf-cols--even">${common.map(box)}</div>${fold("Size", "memory, CPUs and share", html`<div class="wf-cols wf-cols--even">${sizes.map(box)}</div>`, { open: sizes.some(([k]) => l[k] !== null && l[k] !== undefined) })}${ui.btn({ label: asked.add ? "Preview the limit" : "Preview the change", kind: ["sm", "primary"], type: "submit" })}</form>`;
  return wfCard({ title: asked.add ? "Add a limit" : "Change a limit", body: html`${asked.add ? null : props([["Applies to", scopeWords(l.scope)], ["Now", limitWords(l) || "nothing"]])}${note("Leave a field empty for no limit of that kind.")}${form}${acts([close])}` });
}

/** What is not set, and where settings live. */
export function notSet(view) {
  const known = knownSettings(view);
  const none = known.read ? ROW_KEYS.filter((key) => settingNow(known, key).value === null) : [];
  const where = view.data?.configLocations ?? {};
  const row = (title, words) => html`<li><span><b>${title}</b><small>${words}</small></span></li>`;
  return wfCard({
    title: "Not set, and where settings live",
    body: html`<ul class="wf-next">${none.length === 0 ? null : row(none.map((key) => (SETTING_ROWS[key] ?? [key])[0]).join(", "), "Not set: no limit of that kind holds.")}${row("Settings the console writes", `${isOwn(view) && typeof where.settings === "string" ? where.settings : "settings.json"}, read when a job starts. Unset lets the .env or the default hold again.`)}${row("The .env of each machine", "Read when a service starts, so a change there needs a restart, which its form offers.")}${isOwn(view) && typeof where.triggers === "string" ? row("Automations", `${where.triggers}, changed on Automations`) : null}</ul>${acts([html`<a class="link" href="${hrefOf("automation")}">Automations</a>`, html`<a class="link" href="${hrefOf("projects")}">Projects</a>`, html`<a class="link" href="${hrefOf("fleet")}">Machines</a>`])}`,
  });
}

// ---- Notifications ---------------------------------------------------------------------------------------------------------------

const BAD_DETAILS = Object.freeze({ timeout: "took too long and was stopped", spawn: "could not be started", unresolvable: "was not run: no script that may run is there", "argv-unusable": "was not run: its arguments could not be made" });
/** How one run of the hook ended, in words. */
export function hookResult(run) {
  if (Object.hasOwn(BAD_DETAILS, run.detail)) return { ok: false, words: BAD_DETAILS[run.detail] };
  if (String(run.detail).startsWith("signal-")) return { ok: false, words: `was stopped by ${run.detail === "signal-unknown" ? "a signal" : run.detail.slice(7)}` };
  return run.code === 0 ? { ok: true, words: "exit 0" } : { ok: false, words: run.code === null ? "its exit is not known" : `exit ${run.code}` };
}
const hookLine = (run) => html`${run.outcome === "policy" ? "refused job" : "failed job"}, ${hookResult(run).words}, ${timeHtml(run.at)}`;

/** The other way a person hears of a run: what pi writes on the forge. Always on; an automation can also keep one comment up to date. */
function forgeComments(view, v) {
  const kept = list(v.notify?.triggers);
  const which = v.notify?.triggersUnread === true ? ` Which automations also keep a status comment up to date is ${v.notify.triggersRefused === true ? GRANTS_REFUSED : GRANTS_UNREAD}.` : kept.length === 0 ? "" : html` ${kept.map((i, n) => html`${n ? ", " : null}<a class="link" href="${hrefOf("trigger", { index: i })}">${triggerNameAt(view, i, `automation ${i + 1}`)}</a>`)} also ${kept.length === 1 ? "keeps" : "keep"} one status comment up to date.`;
  return note(html`On a forge, pi writes a comment on the task when a paid run fails or needs you.${which}`);
}

/**
 * The failure script of machine `name`: `{ state: "set" | "not set" | "unknown", path }`, the path an operator's alone. This console's
 * own machine by its own files, or by Connections' read of its `.env` where those were not given; another by what it answered lately.
 */
function failureScript(view, name) {
  const answer = name === ownHost(view) ? view.data?.ownSettings ?? null : view.data?.machineAnswers?.[name]?.shown ?? null;
  if (answer !== null && operatorOf(view)) {
    if (list(answer.unread).includes("PI_ON_FAILURE") || answer.env === null) return { state: "unknown", path: null };
    const path = Object.hasOwn(answer.env, "PI_ON_FAILURE") ? answer.env.PI_ON_FAILURE : null;
    return { state: path !== null || answer.set.includes("PI_ON_FAILURE") ? "set" : "not set", path };
  }
  const row = name === ownHost(view) ? list(view.data?.connections?.environment).find((e) => e.key === "PI_ON_FAILURE") : undefined;
  if (typeof row?.value !== "string" || row.value.startsWith("unknown")) return { state: "unknown", path: null };
  return { state: row.value.startsWith("not set") ? "not set" : "set", path: null };
}

export function notifications(view) {
  const v = view.data?.connections ?? null;
  if (v === null) return wfCard({ title: "Notifications", body: html`<p class="wf-say">${SETTINGS_WORDS.noTransport}</p>${says("attention", ui.mark("fix"), "What the machines have set and how their scripts ended could not be read. Reload to try again.")}` });
  const history = hookRunsView(v.notify?.history);
  const byName = new Map(history.hosts.map((h) => [h.name, h]));
  const own = ownHost(view);
  const names = [...new Set([...settingHosts(view), ...byName.keys()])];
  const scriptOf = (name) => {
    const { state, path } = failureScript(view, name);
    if (path !== null) return html`<span class="code">${path}</span>`;
    if (state !== "unknown") return state;
    return name === own ? html`<span class="muted">not known</span>` : byName.get(name)?.runs?.length > 0 ? "set, as its last runs show" : html`<span class="muted">not read</span>`;
  };
  const lastOf = (name) => { const h = byName.get(name); return h?.unreadable ? "could not be read" : h?.runs?.length > 0 ? hookLine(h.runs[0]) : "none in 7 days"; };
  const failing = names.filter((name) => { const run = byName.get(name)?.runs?.[0]; return run && !hookResult(run).ok; });
  const rows = names.map((name) => [html`<a class="link" href="${hrefOf("host", { name })}">${name}</a>`, scriptOf(name), lastOf(name), ...(may(view) ? [html`<a class="btn btn--sm btn--ghost" href="${hrefOf(view.page, { ...(name === own ? {} : { host: name }), change: "PI_ON_FAILURE" })}#p-wse-script">Change</a>`] : [])]);
  const lasts = names.filter((name) => byName.get(name)?.runs?.length > 0).map((name) => fold(`The last ${byName.get(name).runs.length} on ${name}`, null, html`<ul class="wf-next">${byName.get(name).runs.map((run) => html`<li>${hookResult(run).ok ? ui.mark() : ui.mark("fix")}<span><b>${run.jobId === null ? "a job" : operatorOf(view) ? html`<a class="link" href="${`/run?id=${encodeURIComponent(run.jobId)}`}">${run.jobId}</a>` : run.jobId}</b><small>${hookLine(run)}, for ${run.reason}</small></span></li>`)}</ul>`));
  return wfCard({
    title: "Notifications",
    body: html`<p class="wf-say">${SETTINGS_WORDS.noTransport}</p>${forgeComments(view, v)}${failing.length === 0 ? null : says("attention", ui.mark("fix"), html`<b>The last script on ${failing.join(" and ")} did not end well,</b> so a failure there may have reached nobody.`)}${names.length === 0 ? html`<p class="wf-say">No machine is known here yet.</p>` : tableOf("Notifications", ["Machine", "On a failure", "Last result", ...(may(view) ? [{ name: "Change" }] : [])], rows, { stack: true })}${history.partial ? note("Some machines' results could not be read, so a machine may be missing here.") : null}${note(SETTINGS_WORDS.hook)}${lasts}${note(html`Forge comments need no script: an automation can also keep a status comment up to date on its issue. <a class="link" href="${hrefOf("automation")}">Automations</a>`)}`,
  });
}

/** The failure script of one machine, as a form beside the list. */
export function notifyScript(view) {
  if (!may(view)) return html``;
  const host = shownHost(view);
  if (view.query?.change !== "PI_ON_FAILURE" || host === null) {
    return wfCard({ title: "A script to start from", body: html`<p class="wf-say">The guide has scripts for ntfy, Pushover, Slack and mail that are ready to copy.</p>${acts([ui.outLink({ href: docsHref("docs/notifications.md"), label: "Scripts to copy" })])}` });
  }
  const own = isOwn(view);
  const { state, path: now } = failureScript(view, host);
  const isSet = now !== null || state === "set";
  return wfCard({
    title: `The script on ${host}`,
    body: html`<p class="wf-say">It runs outside every sandbox, as the worker's own account, each time a job on ${host} fails for good.</p>${own ? null : note(`${host} takes a script from here only inside the folders its own PI_SCRIPT_ROOTS names.`)}${hostSettingForm(view, { id: "wse-script", key: "PI_ON_FAILURE", host, value: now, label: "Path on that machine" })}${acts([isSet ? ui.actForm({ action: "host-env-unset", hidden: [["host", host], ["key", "PI_ON_FAILURE"], ["restart", "drained"]], label: "Run no script", kind: ["sm", "ghost"] }) : null, html`<a class="btn btn--sm btn--ghost" href="${hrefOf(view.page)}">Close</a>`])}`,
  });
}
