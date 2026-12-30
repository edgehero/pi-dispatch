/**
 * Add a machine with one line (issue #1762, the WorkHostAddCalm card), an operator's page: the line, the machine that came by it and what it
 * may use, the one question of the first time, and what may be wrong once it takes long. The four steps by hand are `host-add.mjs`'s.
 *
 * What is read is `data.joinLines` (`join-lines.mjs` `view`), which reads and makes nothing: a line is made by a press, so a page that is
 * opened, or opened again, lets nobody in. A CODE stands in this console's memory alone; after a restart its line is told without it.
 *
 * WHAT CAME IS WHAT ITS OWN ROW SAYS. That a line was used is the queue's word, and that a machine is here its registry row's.
 */
import { isIPv4 } from "node:net";
import { UPGRADE_VERSION_RE } from "@edgehero/pi-dispatch/setup-contract";
import { JOIN_LINES_MAX } from "@edgehero/pi-dispatch/valkey-machines";
import { PROVIDER_HELP } from "../../provider-help.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { FORGE_NAMES } from "../setup-talk-words.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, deploymentUnread, hostsAsLastRead, hostsUnread, plural, registryReadInPart, rowLastSeen, unreadHostsMore, unreadHostsOf } from "./common.mjs";
import { acts, hostHref, list, note } from "./fleet-parts.mjs";
import { loginsOf } from "./logins.mjs";
import { says } from "./machine-parts.mjs";

/** After this long without a machine the page says what may be wrong. `join-lines.mjs` holds the other times. */
export const JOIN_SLOW_MS = 5 * 60_000;
const RELEASES = "https://github.com/edgehero/pi-dispatch";

/** What the page says, for the ledger, the docs and the tests. */
export const HOST_JOIN_WORDS = Object.freeze({
  title: "Run this on the new machine",
  needs: "A computer or a server with Docker or Podman, on Linux or a Mac.",
  once: "It works once, within an hour, and holds no password.",
  waits: "Waiting for it",
  lost: "This console started again, so it no longer knows the code of this line.",
  undone: "did not get to the end, and took everything away again.",
  let: "Only the first time: let it in",
  vpn: Object.freeze({ what: "A server somewhere else", body: "Put both on one VPN, and choose the address this machine has there.", docs: "docs/multi-host.md#let-another-machine-reach-valkey" }),
  open: "Whoever listens along on that network can read the jobs and the password.",
  use: "What may it use?",
  until: "Until it has one, it takes only work that needs no model.",
  slow: "It has not come after 5 minutes",
  nothing: "This fleet has no login or key here to share. Add one for it on Connections.",
  unread: (what) => `Some ${what} could not be read just now.`,
  taken: "no machine reports by it yet",
  notYou: ". Not you? Take it off: it is out at once",
});

const joinOf = (view) => view.data?.joinLines ?? { cannot: "valkey-unread", unread: true };
/** By hand, on the page's own word, or where a name is asked for: every address the page had before keeps its meaning. */
export const addsByHand = (view) => view.query?.by === "hand" || typeof view.query?.name === "string";
/** The machine whose question is asked again (`?for=`), or null: any machine of the fleet can be sent a key on a later day too. */
export const asksFor = (view) => (!addsByHand(view) && typeof view.query?.for === "string" ? view.query.for : null);
const byLine = (render) => (view) => (addsByHand(view) || asksFor(view) !== null ? html`` : render(view, joinOf(view)));
const canMake = (view, j) => canAct(view) && !deploymentUnread(view) && j.cannot === null && j.address !== null && list(j.waiting).length < JOIN_LINES_MAX;
const makeForm = (label, kind = [], icon = null) => ui.actForm({ action: "host-join-line", label, kind, icon, atOnce: true });
const dropForm = (user, label) => ui.actForm({ action: "host-join-drop", hidden: [["user", user]], label, kind: ["sm", "ghost"] });

/** The one line, as it is typed: the release's own script, this machine's address and the code. */
export const joinCommand = (version, address, code) => `curl -fsSL ${RELEASES}/releases/download/v${version}/install.sh | sh -s -- ${address} ${code}`;

/** `p-whac-line`: the line that waits, or the button that makes one. */
export const joinLine = byLine((view, j) => {
  const undone = Number.isFinite(j.undone) ? says("attention", ui.mark("fix"), html`The line of ${clockHtml(j.undone, view.now)} ${HOST_JOIN_WORDS.undone}${list(j.waiting).length === 0 ? " The last line in its window says why." : null}`) : null;
  // What it needs is said while nothing else has to be: 25 words is all that a part of a page says in sentences (design rule 27).
  const card = (...body) => wfCard({ title: HOST_JOIN_WORDS.title, cls: "jn", body: html`${undone !== null || list(j.waiting).some((line) => line.code === null) || list(j.waiting).length >= JOIN_LINES_MAX ? null : html`<p class="wlc-s">${HOST_JOIN_WORDS.needs}</p>`}${undone}${body}${joinTell(view)}` });
  if (j.cannot !== null) return wfCard({ title: "No line can be made here", cls: "jn", body: html`<p class="wlc-s">${j.words ?? "Where the queue listens could not be read."}</p>${acts([ui.btn({ kind: ["primary"], label: "Do it by hand", href: hrefOf("host-add", { by: "hand" }) })])}` });
  if (j.address === null) return html``;
  const lines = [...list(j.waiting)].reverse(), version = view.data?.consoleVersion;
  if (typeof version !== "string" || !UPGRADE_VERSION_RE.test(version)) return card(note("Which release this console runs is not known, so no line can name one."));
  const read = ui.outLink({ href: `${RELEASES}/blob/v${version}/install.sh`, label: "Read the script first", btn: ["ghost"] });
  if (lines.length === 0) return card(undone === null ? note(HOST_JOIN_WORDS.once) : null, acts([canMake(view, j) ? makeForm(list(j.came).length > 0 || undone !== null ? "Make another line" : "Make the line", ["primary"]) : null, read]));
  const one = lines.length === 1;
  const copied = (line, i, more) => html`<div data-do-command><pre class="wlc-t jn-t" tabindex="0" role="region" aria-label="${one ? "The line to run" : `Line ${i + 1}, to run`}"><span>${joinCommand(version, j.address, "")}<span class="jn-c">${line.code}</span></span></pre>${acts([html`<button class="btn${one ? " btn--primary" : " btn--sm"}" type="button" data-do-copy>${ui.icon("layers", { size: "sm" })}<span>Copy${one ? null : html`<span class="sr"> line ${i + 1}</span>`}</span></button>`, more])}</div>`;
  const again = canMake(view, j) ? makeForm("Make another line", ["sm"], "plus") : null, waits = (said) => html`<p class="jn-w">${ui.mark("run", { beside: true })}<span><b>${one ? HOST_JOIN_WORDS.waits : "Waiting for them"}</b><small>${said}</small></span></p>`;
  if (one) {
    const [line] = lines;
    return card(line.code === null ? note(HOST_JOIN_WORDS.lost) : copied(line, 0, read), waits(html`${undone === null ? "The line" : "It"} works once, until ${clockHtml(line.until, view.now)}.`), acts([again, canAct(view) ? dropForm(line.user, "Take this line back") : null]));
  }
  // The oldest first: a line that somebody else makes comes under the one a person is about to copy, and never in its place. Of more than two
  // the newest stands open when the page is opened; from then on each is as its reader has it.
  const each = lines.map((line, i) => { const back = canAct(view) ? dropForm(line.user, html`Take it back<span class="sr">: line ${i + 1}</span>`) : null; return html`<details class="wf-fold jn-l" data-keep="${line.user}" data-live-fold${lines.length === 2 || i === lines.length - 1 ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>Line ${i + 1}, until ${clockHtml(line.until, view.now)}</b></summary>${line.code === null ? html`${note(HOST_JOIN_WORDS.lost)}${acts([back])}` : copied(line, i, back)}</details>`; });
  return card(...each, waits(lines.length < JOIN_LINES_MAX ? "Each works once, for one machine." : undone === null ? "No more can wait: take one back to make another." : "Take one back to make another."), acts([again, read]));
});

/** `p-whac-let`: the first time only, whether another machine may reach this one. It opens an address, so it goes through the danger preview. */
export const joinLet = byLine((view, j) => {
  if (j.cannot !== null || j.address !== null) return html``;
  const [first = null, ...rest] = list(j.addresses).filter((a) => isIPv4(a)), self = view.data?.valkeyAt?.self ?? "this machine", can = canAct(view) && !deploymentUnread(view);
  const field = ui.field({ label: "Its address there", id: "jn-address", hint: rest.length > 0 ? `This machine also has ${rest.join(", ")}.` : "An address of this machine on a private network, one that stays.", control: ui.input({ id: "jn-address", name: "address", value: rest[0] ?? "", maxlength: 15, needed: true, autocomplete: "off", spellcheck: false }) });
  const other = ui.actForm({ action: "valkey-listen", label: "Let them in there", kind: first === null ? ["primary"] : ["sm"], fields: field });
  return wfCard({ title: HOST_JOIN_WORDS.let, help: HOST_JOIN_WORDS.vpn, body: html`<p class="pg-say">May other machines on your network reach ${self}?</p>${first === null ? note("Which address it has on your network was not found.") : html`<p class="ask1__t">It then listens at ${first} too, and still asks for its password.</p>`}${!can ? null : first === null ? other : html`${acts([ui.actForm({ action: "valkey-listen", hidden: [["address", first]], label: "Let them in", kind: ["primary"], icon: "done" })])}<details class="wl-open" data-live-fold><summary class="btn btn--sm">Another address</summary>${other}</details>`}${says("attention", ui.mark("fix"), HOST_JOIN_WORDS.open)}` });
});

/** `p-whac-stuck`: what may be wrong with a line nobody has used for a while. */
export const joinStuck = byLine((view, j) => {
  if (j.cannot !== null || j.address === null || !list(j.waiting).some((line) => view.now - line.at >= JOIN_SLOW_MS)) return html``;
  const self = view.data?.valkeyAt?.self ?? "this machine";
  return wfCard({ title: HOST_JOIN_WORDS.slow, body: html`${ui.lineList([
    { mark: "terminal", title: "Read the last line in its window", small: "it says what is missing, in one sentence" },
    { mark: "globe", title: `${self} does not answer at ${j.address}`, small: "a firewall between them, or another network" },
    // Where no more can wait there is nothing to make, and each line above has the time it ends at.
    list(j.waiting).length < JOIN_LINES_MAX ? { mark: "clock", title: "The line was used, or is too old", small: "make a new one" } : null,
  ], { say: true })}${canMake(view, j) ? acts([makeForm("Make a new line", ["sm"], "rerun")]) : null}${note(html`No Docker or Podman there? Install one, and run the line again. On Windows, run it in WSL 2, or <a class="link" href="${hrefOf("host-add", { by: "hand" })}">do it by hand</a>.`)}` });
});

// ---- the machine that came -----------------------------------------------------------------------------------------------------

const rowsOf = (view) => list(view.data?.snapshot?.hostBudgets).filter((h) => typeof h?.name === "string");
const cores = (h) => { const has = Number(h.budgetFrom?.cpuTotalCenti ?? h.budgetCpuCenti); return has > 0 ? `${Number((has / 100).toFixed(1))} cores` : null; };
const memory = (h) => { const has = Number(h.budgetFrom?.memTotalMiB ?? h.budgetMemMiB); return has > 0 ? `${Math.round(has / 1024)} GB` : null; };
const slots = (h) => (Number(h.concurrency) > 0 ? `room for ${plural(Number(h.concurrency), "job")} at once` : null);
/** Whether another machine's row than `h` may be missing or old: then only the rows that were read were compared. A read in part that names `h` alone read every other. */
export function othersInPart(view, h) {
  const s = view.data?.snapshot;
  if (!s || hostsUnread(s) || hostsAsLastRead(s)) return true;
  if (!registryReadInPart(s)) return false;
  const unread = unreadHostsOf(s);
  return unread.length === 0 || unreadHostsMore(s) > 0 || unread.some((u) => u.name !== h.name);
}
/** The words of a list: "its clock, projects and limits". */
const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
/** What a machine is held to the others by, in the words of this page. The first two hold up every change to a schedule while they differ. */
const SAME_KEYS = Object.freeze([["clock", "tz"], ["triggers file", "fpCron"], ["release", "version"], ["projects", "fpProjects"], ["limits", "fpUsd"]]);
/** How it compares with the others, where every row that was read says: `{ same }`, `{ differs: [words] }`, or null for not known. */
function besideOthers(view, h) {
  const others = rowsOf(view).filter((r) => r.name !== h.name && !rowLastSeen(view.data?.snapshot, r));
  if (others.length === 0) return null;
  if (SAME_KEYS.some(([, key]) => typeof h[key] !== "string" || others.some((r) => typeof r[key] !== "string"))) return null;
  const differs = SAME_KEYS.filter(([, key]) => others.some((r) => r[key] !== h[key])).map(([word]) => word);
  if (differs.length > 0) return { differs };
  return { same: othersInPart(view, h) ? "the machines that could be read" : others.length === 1 ? others[0].name : "the other machines" };
}
function sizeOf(view, h) {
  const size = [cores(h), memory(h), slots(h)].filter((x) => x !== null), beside = besideOthers(view, h);
  return {
    size: size.length === 0 ? null : size.join(", "),
    said: beside === null ? "It reports." : beside.same ? `It has the same release, clock, files and limits as ${beside.same}.`
      : `Not the same as the others: its ${listed(beside.differs)}.${beside.differs.some((word) => ["clock", "triggers file"].includes(word)) ? " No schedule changes until it is." : ""}`,
    differs: beside?.differs ? ui.btn({ kind: ["sm"], label: "See what differs", href: hrefOf("host-add", { name: h.name }) }) : null,
  };
}

/** One line for each login of the fleet that this machine could have of its own, and for each key or git account this one can send it. */
function mayUse(view, j, h) {
  const row = (mark, title, small, button) => ({ mark, title, small, button });
  const ready = html`<span class="jn-ok">${ui.icon("done", { size: "sm" })}It has it</span>`, can = canAct(view) && !deploymentUnread(view);
  const read = loginsOf(view), { logins } = read, unread = read.unread || read.partial === true, self = view.data?.valkeyAt?.self ?? null;
  const seen = new Set(), rows = [];
  for (const login of list(logins)) {
    if (seen.has(login.id) || login.host === null) continue;
    seen.add(login.id);
    const own = logins.find((l) => l.id === login.id && l.host === h.name), first = logins.find((l) => l.id === login.id && l.host !== h.name) ?? login;
    // A name of any length does not make a button wider than a phone.
    const label = h.name.length > 20 ? html`Sign in there<span class="sr">: ${h.name}, to ${first.title}</span>` : html`Sign in for ${h.name}<span class="sr">, to ${first.title}</span>`;
    const end = own?.state === "connected" ? ready : !can ? null
      : own !== undefined ? ui.btn({ kind: ["sm"], icon: "plug", label, href: `${hrefOf("connections-sign-in", { host: h.name, connection: login.id })}#p-wsia-steps` })
        // Google asks which client signs it in and a person's word on its terms: its own form has both.
        : first.provider === "google-ai-ultra" ? ui.btn({ kind: ["sm"], icon: "plug", label, href: hrefOf("connections-subscriptions") })
          : ui.actForm({ action: "host-auth-add", hidden: [["connection", login.id], ["provider", first.provider], ["host", h.name]], label, icon: "plug" });
    rows.push(row("plug", first.title === first.id ? first.label : first.title, own !== undefined && own.state !== "connected" ? "added there, and still to sign in" : "a sign-in of its own, on the same plan", end));
  }
  // This machine sends itself nothing.
  // `credProviders` names every provider it can work with: also by a plan it is signed in to, which is no key, and an endpoint that asks for none.
  const signedIn = (name) => list(logins).some((l) => l.host === h.name && l.provider === name && l.state === "connected");
  const from = self ?? "this machine", sent = list(j.sent?.[h.name]);
  for (const s of h.name === self ? [] : list(j.sendable)) {
    const has = (s.kind === "provider" && list(h.credProviders).includes(s.name) && !signedIn(s.name)) || sent.includes(s.id);
    const what = s.kind === "forge" ? `${FORGE_NAMES[s.name] ?? s.name}, with ${from}'s account` : `The ${PROVIDER_HELP[s.name]?.label ?? s.name} key`;
    rows.push(row(s.kind === "forge" ? "git" : "key", what, `${from} sends it, sealed to ${h.name}`, has ? ready : can ? ui.actForm({ action: "host-key-send", hidden: [["host", h.name], ["id", s.id]], label: html`Send it<span class="sr">: ${what}</span>` }) : null));
  }
  // A provider it can work with by itself, with a key of its own or with none, that this machine can't send it or that is its own.
  for (const name of list(h.credProviders)) if (!signedIn(name) && (h.name === self || !list(j.sendable).some((s) => s.kind === "provider" && s.name === name))) rows.push(row("key", PROVIDER_HELP[name]?.label ?? name, "set up on the machine itself", ready));
  const missing = unread || j.sendUnread ? note(HOST_JOIN_WORDS.unread([unread ? "logins" : null, j.sendUnread ? "keys" : null].filter((x) => x !== null).join(" and "))) : null, whole = !unread && !j.sendUnread;
  const none = rows.length > 0 ? null : acts([ui.btn({ kind: ["sm"], label: "Open Connections", href: hrefOf("connections") })]);
  return html`${rows.length > 0 ? ui.lineList(rows, { say: true }) : whole ? note(h.name === self ? `${h.name} has no login or key yet. Add one for it on Connections.` : HOST_JOIN_WORDS.nothing) : null}${missing}${none}${unread || rows.some((r) => r.button === ready) || list(h.credProviders).length > 0 ? null : note(HOST_JOIN_WORDS.until)}`;
}

/**
 * Where a machine that used a line stands, by its own row alone: `here` (it reports, as the user its line made), `starts`, `silent` (it has the
 * settings for a while and does not report), `off` (it joined, and does not report now), or `unknown` where its row could not be read this time.
 */
function whereIs(view, m, joined) {
  // By its user first, which stays when a machine is renamed; its name as its own row has it.
  const s = view.data?.snapshot, rows = rowsOf(view), row = rows.find((r) => m.user !== undefined && r.valkeyUser === m.user) ?? rows.find((r) => r.name === m.name) ?? null;
  if (row !== null && !rowLastSeen(s, row) && row.valkeyUser === m.user) return { is: "here", row, name: row.name };
  if (row !== null ? rowLastSeen(s, row) : !s || hostsUnread(s) || hostsAsLastRead(s) || unreadHostsMore(s) > 0 || unreadHostsOf(s).some((u) => u.name === m.name)) return { is: "unknown", row: null };
  return { is: joined ? "off" : view.now - m.at < JOIN_SLOW_MS ? "starts" : "silent", row: null };
}
/** What each of those says: of the one that leads the end of its heading and a sentence, and in the list of the others. */
const WHERE = Object.freeze({
  here: ["has joined", () => null, "joined"],
  starts: ["has the settings", () => "It starts now, and this page says so once it reports.", "has the settings, and starts now"],
  silent: ["does not report", (view, m) => html`It has the settings since ${clockHtml(m.at, view.now)}. The last line in its window says what is missing.`, "has the settings, and does not report"],
  off: ["has joined", () => "It does not report now. If it is on, the last lines of its log say why.", "joined, and does not report now"],
  unknown: ["used a line", () => "Whether it is here is not known: its row could not be read just now.", "not known: its row was not read"],
});
/** Everybody who used a line, by when, the newest first: `{ user, name, at, line, joined, is, row }`. */
function comersOf(view, j) {
  const all = [...list(j.opened).map((m) => ({ ...m, joined: false })), ...list(j.came).map((m) => ({ ...m, joined: true }))];
  return all.map((m) => ({ ...m, ...(m.name === null ? { is: null, row: null } : whereIs(view, m, m.joined)) })).sort((x, y) => y.at - x.at);
}
/** The end of a button's name where another has the same words before it: ", 2 of 3". */
const nth = (all, m, same) => { const alike = all.filter((o) => same(o, m)); return alike.length < 2 ? "" : `, ${alike.indexOf(m) + 1} of ${alike.length}`; };
const BEFORE = 4;

/** `p-whac-then`: who came by a line, the newest first, and the one thing no script can know. */
export function joinThen(view) {
  if (addsByHand(view)) return html``;
  const j = joinOf(view), can = canAct(view), asked = asksFor(view);
  if (asked !== null) {
    const row = rowsOf(view).find((r) => r.name === asked) ?? null, title = `What may ${asked} use?`;
    if (row === null || rowLastSeen(view.data?.snapshot, row)) return wfCard({ title, body: html`${note(row === null && whereIs(view, { name: asked, at: 0 }, true).is === "off" ? "No machine of this name runs now." : "Its row could not be read just now, so what it has is not known. Reload to try again.")}${acts([ui.btn({ kind: ["sm"], label: "Open Fleet", href: hrefOf("fleet") })])}` });
    return wfCard({ title, body: html`${mayUse(view, j, row)}${acts([ui.btn({ kind: ["sm", "ghost"], label: html`Open it<span class="sr">: ${asked}</span>`, href: hostHref(asked) })])}` });
  }
  const all = comersOf(view, j);
  if (all.length === 0) return html``;
  // A line that was used by nobody who said a name stands apart: it is a question, and must not push away the machine that did come.
  const came = all.filter((m) => m.name !== null), unknown = all.filter((m) => m.name === null);
  const minute = (m) => new Date(m.line ?? m.at).toISOString().slice(11, 16), of = (m) => (m.name === null ? `the one that used the line of ${minute(m)} UTC${nth(unknown, m, (x, y) => minute(x) === minute(y))}` : `${m.name}${nth(came, m, (x, y) => x.name === y.name)}`);
  const off = (m) => (can && j.cannot === null ? dropForm(m.user, html`Take it off<span class="sr">: ${of(m)}</span>`) : null);
  const taken = ui.lineList(unknown.map((m) => ({ mark: ui.mark("fix"), title: html`The line of ${clockHtml(m.line ?? m.at, view.now)} was used`, small: `${HOST_JOIN_WORDS.taken}${off(m) === null ? "" : HOST_JOIN_WORDS.notYou}`, button: off(m) })), { say: true });
  if (came.length === 0) return wfCard({ title: "A line was used", body: html`${taken}` });
  // The newest that reports leads, since only that one can be given something; without one, the newest.
  const last = came.find((m) => m.is === "here") ?? came[0], before = came.filter((m) => m !== last), here = last.is === "here";
  const size = here ? sizeOf(view, last.row) : null, [state, says_] = here ? [WHERE.here[0], () => size.said] : WHERE[last.is];
  const head = html`<div class="su-n jn-n"><div><h3>${last.name} ${state}</h3><p>${says_(view, last)}</p></div>${here ? ui.btn({ label: html`Open it<span class="sr">: ${last.name}</span>`, href: hostHref(last.name) }) : null}</div>`;
  const line = (m) => ({
    mark: "fleet", title: m.name, small: html`${WHERE[m.is][2]}; line used ${clockHtml(m.at, view.now)}`, ...(m.joined || m.is === "here" ? { href: hostHref(m.name) } : {}),
    button: html`${m.is === "here" ? ui.btn({ kind: ["sm", "ghost"], label: html`What may it use?<span class="sr"> ${of(m)}</span>`, href: hrefOf("host-add", { for: m.name }) }) : null}${off(m)}`,
  });
  const more = before.slice(BEFORE), joined = came.filter((m) => m.is === "here" || m.joined).length;
  const rest = before.length === 0 ? null : html`<h3 class="wf-h3">${plural(before.length, "other machine")}</h3>${ui.lineList(before.slice(0, BEFORE).map(line), { say: true })}${more.length === 0 ? null : html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>${more.length} more</b></summary>${ui.lineList(more.map(line), { say: true })}</details>`}`;
  return wfCard({ title: joined > 1 ? `${joined} came` : joined === 1 ? "It came" : came.length > 1 ? `${came.length} lines were used` : "A line was used", sub: size?.size ?? null, body: html`${head}${size?.differs ? acts([size.differs]) : null}${here ? html`<h3 class="wf-h3">${HOST_JOIN_WORDS.use}</h3>${mayUse(view, j, last.row)}` : null}${acts([off(last)])}${rest}${taken}` });
}

/**
 * What the page says of who used a line, a sentence each for the script to read aloud in `#live-tell`: whom it is about (`data-of`, the machine's
 * user, so a second line of one name is somebody new) and where that one stands (`data-is`). All in one element, which stands there also
 * with nobody in it, so the script knows a page that was read from one that was not. One whose row was not read this time is named with no words.
 */
export function joinTell(view) {
  if (addsByHand(view) || asksFor(view) !== null) return null;
  const tell = (of, is, words) => html`<i data-live-tell="${words}" data-of="${of}" data-is="${is}"></i>`;
  const j = joinOf(view), said = comersOf(view, j).map((m) => tell(m.user, m.is ?? "used", m.is === "unknown" ? "" : m.name === null ? `The line of ${new Date(m.line ?? m.at).toISOString().slice(11, 16)} UTC was used.` : `${m.name} ${WHERE[m.is][m.is === "here" ? 0 : 2]}.`));
  return html`<span data-live-tells hidden>${said}${Number.isFinite(j.undone) ? tell("undone", j.undone, "A machine that used a line took everything away again.") : null}</span>`;
}

/** The other way to add one, at the head's end. */
export const addHeadEnd = (view) => html`<div class="wf-head__end"><span id="live-tell" class="sr" role="status"></span><a class="link" href="${addsByHand(view) || asksFor(view) !== null ? hrefOf("host-add") : hrefOf("host-add", { by: "hand" })}">${asksFor(view) !== null ? "Add another machine" : addsByHand(view) ? "With one line" : "Do it by hand"}</a></div>`;

export const HOST_JOIN_PANELS = Object.freeze([["p-whac-line", joinLine], ["p-whac-let", joinLet], ["p-whac-stuck", joinStuck], ["p-whac-then", joinThen]]);
