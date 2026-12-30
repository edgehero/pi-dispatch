/**
 * Setting pi-dispatch up (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`): the WorkSetupCalm card's one question at `/setup`, the WorkFirstRunCalm
 * card's five at `/setup/talk`, and the line Home has while it is not done. Each question is one panel, the only one that says something: the
 * others stand empty, so a live update takes the page from one to the next. What is read is `data.setupTalk` (`setup-talk-read.mjs`).
 *
 * NO WORD OF PI-DISPATCH'S OWN stands on them: a person who begins knows no starter, trigger, worker or proxy.
 */
import { TALK_ASKS, TALK_MAX, TALK_PICKS } from "../../setup-talk.mjs";
import { diffHtmlOf } from "../diff-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { githubAppReasonWords } from "../github-app-words.mjs";
import { docsHref } from "../../words.mjs";
import { FORGE_NAMES, LOOK_WORDS, UNREADY_WORDS } from "../setup-talk-words.mjs";
import { GOOGLE_TERMS } from "../../provider-help.mjs";
import { providerInventoryView } from "../../provider-inventory.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { startSaid } from "../task-start-part.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, plural, settingHosts } from "./common.mjs";
import { forgeForm } from "./connections-edit.mjs";
import { note, operatorOf } from "./fleet-parts.mjs";
import { isFirstRun, workUnderWay } from "./first-run.mjs";
import { providerKeyEditor } from "./provider-keys.mjs";

const PLANS = Object.freeze({
  anthropic: Object.freeze({ name: "Claude", at: "your plan at Anthropic", site: "claude.ai", step: "It shows a code. Bring it back here" }),
  openai: Object.freeze({ name: "ChatGPT", at: "your plan at OpenAI", site: "chatgpt.com", step: "Bring back the address it ends on" }),
  "google-ai-ultra": Object.freeze({ name: "Google AI Ultra", at: "a few more steps, at Google", site: "google.com", step: "Bring back the address it ends on" }),
});
export const SETUP_LOGIN_CHOICES = Object.freeze(Object.keys(PLANS));

/** What the pages say, for the ledger, the docs and the tests. */
export const SETUP_TALK_WORDS = Object.freeze({
  login: "Which subscription may pi use?",
  loginSub: "Add one, or more. You pay for it already, so pi works on it at no extra cost.",
  key: "I have an API key instead",
  keySub: "Every call it makes is paid. pi keeps to a limit for each day, and you set it at the end.",
  name: "Hi, I'm pi. What shall I call you?",
  nameSub: "I work for you in the background, and I ask when I am unsure.",
  jobsSub: "Pick as many as you like. You can add more later.",
  where: "Where does that work live?",
  own: "Or say it in your own words",
  tab: "That tab stays empty. That is right",
  tabWhy: "Copy its whole address, and paste it here. It holds a code that GitHub accepts once.",
  may: "It may read and write code, issues and pull requests, and read checks. It may not change a workflow file.",
  undo: "Undo takes all of it away again.",
  byItself: "Done. This now runs by itself",
  task: "Done. Shall I begin with one of these?",
  asks: "When pi needs you, it stops and asks. Your answer lets it go on.",
  viewer: "Someone is setting pi-dispatch up. You see what it does here as soon as it works.",
  made: "It is set up already",
  madeWhy: "What stands here is changed on its own pages.",
});

const talkOf = (view) => view.data?.setupTalk ?? null;
const answers = (view) => operatorOf(view) && canAct(view) && !talkOf(view)?.unread;
const here = "/setup/talk";
/** The step the talk stands at for this view, or null where it asks nothing. */
export function talkStep(view) {
  const t = talkOf(view);
  if (t === null || !answers(view)) return null;
  if (t.state === "made") return t.halfway ? "halfway" : view.query?.started ? "started" : "task";
  if (t.state !== "open") return null;
  return t.talk?.step ?? "name";
}
const onStep = (step, render) => (view) => (talkStep(view) === step ? render(view, talkOf(view)) : html``);
const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
/** At most `most` of a list by name, the rest counted: a page stays short whatever a person calls their repositories. */
const few = (items, most = 2) => (items.length <= most ? listed(items) : `${items.slice(0, most).join(", ")} and ${items.length - most} more`);
/** The first words of a title or a sentence of a person's, up to `max` characters; whoever draws it keeps the whole beside it. */
const clipped = (s, max = 48) => (s.length <= max ? s : `${s.slice(0, max + 1).replace(/\s+\S*$/, "").slice(0, max)}…`);
/** How many words of `body` a person has in front of them: what is folded, and what a screen reader alone says, is not. */
const wordsOf = (body) => String(body).replace(/<details[^]*?<\/details>/g, " ").replace(/<span class="sr">[^]*?<\/span>/g, " ").replace(/<[^>]+>/g, " ").trim().split(/\s+/).length;
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const nameOfYou = (view) => { const t = talkOf(view)?.talk; return t?.names?.[view.name ?? ""] ?? t?.names?.[t?.by ?? ""] ?? null; };

// ---- the parts both pages are made of --------------------------------------------------------------------------------------------

/** One question: the page's title, a line under it, and what answers it. */
const ask = (title, sub, body) => html`<div class="wf-card wlc-p"><h1>${title}</h1>${sub === null ? null : html`<p class="wlc-s">${sub}</p>`}${body}</div>`;
/** An answer's form: `question` and more fields unseen, whatever is inside it, and a press that writes it down and draws the next question. */
const say = (question, inside, { hidden = [], cls = null, lands = here } = {}) => html`<form class="act${cls === null ? "" : ` ${cls}`}" data-action="setup-talk-say" data-at-once data-lands="${lands}" autocomplete="off"><input type="hidden" name="question" value="${question}">${hidden.map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}${inside}</form>`;
const submit = (label, more = {}) => ui.btn({ type: "submit", label, ...more });
const acts = (...buttons) => html`<div class="tk__acts">${buttons}</div>`;
/** The field under every question for a person's own words, with its button. */
const words = (name, label, { value = null, max = 280, button = "Send", kind = null, icon = "comment" } = {}) => html`<div class="wlc-w"><input type="text" name="${name}" maxlength="${max}" autocomplete="off" placeholder="${label}" aria-label="${label}"${value === null ? null : html` value="${value}"`}>${submit(button, { kind, icon })}</div>`;
const pick = ({ list, value, label, icon = null, on = false }) => html`<label class="wlc-o"><input type="checkbox" name="${list}" value="${value}" data-in-list="${list}"${on ? html` checked` : null}>${icon === null ? null : ui.icon(icon, { size: "sm" })}<span>${label}</span></label>`;
const group = (label, boxes) => html`<div class="wlc-c2" role="group" aria-label="${label}">${boxes}</div>`;
const more = (label, body, { live = false } = {}) => html`<details class="wlc-d"${live ? html` data-live-fold` : null}><summary>${label}</summary><div class="wlc-d__b">${body}</div></details>`;
const plain = (rows) => ui.lineList(rows.map(([mark, title, small]) => ({ mark, title, small })), { say: true });
const step = (icon, title, small, inside = null) => html`<li><i class="st-i">${ui.icon(icon, { size: "sm" })}</i><span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}${inside}</span></li>`;

// ---- this machine, which gets ready by itself --------------------------------------------------------------------------------------

const PARTS = Object.freeze([["queue", "Its queue", "what waits, and in which order"], ["proxy", "The network proxy", "every job goes out through it"], ["worker", "The worker", "it starts the jobs"], ["image", "The box that jobs run in", "over a gigabyte to download"]]);
/** `p-wsuc-self`: one small line while it gets ready, which opens to its four parts; nothing once it is. */
export function setupSelf(view) {
  const t = talkOf(view), m = t?.machine ?? null;
  if (m === null || !operatorOf(view) || !["open", "made"].includes(t.state) || m.ready >= m.of || m.failed !== null) return html``;
  const share = Math.round((m.ready / m.of) * 100);
  const parts = PARTS.map(([id, title, small]) => { const state = m.parts?.[id]?.state; return { mark: state === "ready" ? ui.mark("ready") : state === "working" ? ui.icon("running", { size: "sm" }) : ui.icon("clock", { size: "sm" }), title, small: state === "working" && id === "image" ? "downloading, over a gigabyte" : small }; });
  return html`<details class="wlc-g" data-live-fold><summary><svg height="6" width="120" role="img" aria-label="${m.ready} of ${m.of} parts are ready"><rect class="wlc-b0" width="100%" height="6" rx="3"/><rect class="wlc-b1" width="${share}%" height="6" rx="3"/></svg><span>${t.host} is getting ready, ${m.ready} of ${m.of}</span></summary><div class="wf-card">${ui.lineList(parts, { say: true })}${note("Your one yes in the terminal is for these four. Nobody waits for them: the questions go on meanwhile.")}</div></details>`;
}
/** `p-wsuc-stuck`: what did not start, in a sentence, with the one button that tries again. The only other thing on the page. */
export function setupStuck(view) {
  const t = talkOf(view), m = t?.machine ?? null;
  if (m === null || !operatorOf(view) || !["open", "made"].includes(t.state)) return html``;
  const deaf = m.failed === null && typeof m.listen === "string" && m.listen.startsWith("failed-");
  if (m.failed === null && !deaf) return html``;
  const forge = FORGE_NAMES[t.talk?.place?.forge] ?? "your forge";
  const { part, reason } = m.failed ?? {};
  const told = deaf ? [`${t.host} does not hear from ${forge} yet`, "A label or a comment there starts nothing until it does. Start on this page works."] : (UNREADY_WORDS[reason] ?? UNREADY_WORDS[part] ?? UNREADY_WORDS.stopped)(t.host, m.engine === "podman" ? "Podman" : "Docker");
  const saw = typeof m.saw === "string" && m.saw !== "" ? more("What it saw", html`<pre class="wlc-t">${m.saw}</pre>`, { live: true }) : null;
  return html`<div class="wf-card"><div class="su-n"><div><h2>${told[0]}</h2><p>${told[1]}</p></div>${canAct(view) ? ui.actForm({ action: "setup-ready-again", label: "Try again", icon: "rerun", kind: ["sm"], atOnce: true }) : null}</div>${saw}</div>`;
}

// ---- Set up: a subscription, or more -----------------------------------------------------------------------------------------------

/** Whether `/setup` is its one question and not the list: while nothing stands. Who may not answer reads there that it is being set up. */
export const setupIsQuiet = (view) => talkOf(view)?.state === "open" && (!operatorOf(view) || canAct(view)) && view.query?.by !== "hand";
const beingSetUp = () => ask("pi-dispatch is being set up", SETUP_TALK_WORDS.viewer, acts(ui.btn({ href: hrefOf("overview"), label: "Open Home", kind: ["primary"] })));
const quietPart = (part, render) => (view) => (setupIsQuiet(view) && !operatorOf(view) ? (part === "login" ? beingSetUp() : html``) : setupIsQuiet(view) && (view.query?.login ? "signin" : view.query?.by === "key" ? "key" : "login") === part ? render(view, talkOf(view)) : html``);
const signedOf = (t, provider) => (Array.isArray(t.logins?.logins) ? t.logins.logins : []).filter((l) => l.provider === provider && l.signedIn);

/** `p-wsuc-login`: the question, a line for each provider. Go on comes with the first sign-in, or a key. */
export const setupLoginAsk = quietPart("login", (view, t) => {
  const some = SETUP_LOGIN_CHOICES.some((id) => signedOf(t, id).length > 0) || t.keys.length > 0;
  const rows = SETUP_LOGIN_CHOICES.map((id) => {
    const plan = PLANS[id], on = signedOf(t, id), at = on.length === 0 ? plan.at : on.length === 1 ? `${on[0].name ?? on[0].plan ?? plan.name}, signed in` : `${on.length} plans, signed in`;
    const href = `${hrefOf("setup", { login: id, ...(on.length > 0 ? { another: "1" } : {}) })}`;
    return html`<li><span><b>${plan.name}</b><small${on.length > 0 ? html` class="wlc-in"` : null}>${on.length > 0 ? ui.icon("done", { size: "sm" }) : null}${at}</small></span>${ui.btn({ href, label: html`${on.length > 0 ? "Add another" : "Sign in"}<span class="sr"> ${on.length > 0 ? "plan of" : "with"} ${plan.name}</span>`, icon: on.length > 0 ? "plus" : "plug", kind: on.length > 0 ? ["ghost"] : [] })}</li>`;
  });
  const unread = t.logins?.refusal ? note(LOOK_WORDS["logins-unread"]()) : null;
  const go = some ? acts(ui.btn({ href: here, label: t.talk === null ? "Go on" : "Go on where you were", icon: "chev-r", kind: ["primary"] })) : null;
  return ask(SETUP_TALK_WORDS.login, SETUP_TALK_WORDS.loginSub, html`<ul class="wlc-l">${rows}</ul>${unread}${go}<p class="wlc-k">${t.keys.length > 0 ? html`${plural(t.keys.length, "API key")} set. ` : null}<a class="link" href="${hrefOf("setup", { by: "key" })}">${SETUP_TALK_WORDS.key}</a></p>`);
});
/** `p-wsuc-signin`: the steps of one sign-in, which this console's own machine runs: no queue and no worker is needed for it. */
export const setupSignIn = quietPart("signin", (view, t) => {
  const id = view.query.login, plan = PLANS[id], another = view.query.another === "1";
  const terms = id !== "google-ai-ultra" ? null : html`<p class="wlc-s">${GOOGLE_TERMS.text} ${ui.outLink({ href: GOOGLE_TERMS.url, label: GOOGLE_TERMS.label })}</p><label class="wf-check"><input type="checkbox" data-setup-login-terms> I accept these terms</label>`;
  const start = html`<div data-host-login-start>${ui.btn({ label: "Open the sign-in page", icon: "globe", kind: ["primary"], id: "su-login-start" })}</div><div class="lgn-in__live" data-host-login-live hidden aria-live="polite"></div>`;
  return ask(another ? `Add another ${plan.name} plan` : `Sign in with ${plan.name}`, null, html`${terms}<div data-host-login-box data-setup-login="${id}" data-host="${t.host}"${another ? html` data-another` : null}><ol class="nt-s">${step("globe", `Sign in at ${plan.site}`, "in a new tab, as you always do", start)}${step("key", plan.step, id === "anthropic" ? null : `only from another computer: on ${t.host} itself it goes on by itself`, html`<div class="lgn-in__live" data-host-login-ask></div>`)}${step("done", `${t.host} checks it`, "then it stands on the page, and you can add another", html`<div class="lgn-in__live" data-host-login-end aria-live="polite"></div>`)}</ol></div>${terms === null ? note(`${t.host} keeps the sign-in, and this page never sees it.`) : null}${acts(ui.btn({ href: hrefOf("setup"), label: "Back", kind: ["ghost"] }))}`);
});
/** `p-wsuc-key`: a key in place of a subscription, in its own write-only box. */
export const setupKeyAsk = quietPart("key", (view) => {
  const keys = providerInventoryView(view.data?.setup?.providerKeys ?? null);
  // With no box to put one in, only why not is said.
  return ask("Which API key may pi use?", keys.state === "unknown" ? null : SETUP_TALK_WORDS.keySub, html`${providerKeyEditor(view, keys)}${acts(ui.btn({ href: hrefOf("setup"), label: "Back", kind: ["ghost"] }))}`);
});

// ---- the talk ----------------------------------------------------------------------------------------------------------------------

export const TALK_WAY = Object.freeze({ name: 1, jobs: 2, where: 3, look: 4, task: 5, started: 5, done: 5 });
/** `p-wfrc-way`: how far the talk is, five dots in the top line. */
export function talkWay(view) {
  const way = TALK_WAY[talkStep(view)] ?? 0;
  return way === 0 ? html`` : html`<ol class="wlc-way" aria-label="Question ${way} of 5">${[1, 2, 3, 4, 5].map((n) => html`<li${n === way ? html` class="wlc-on" aria-current="step"` : n < way ? html` class="wlc-was"` : null}></li>`)}</ol>`;
}
const placeSaid = (t) => {
  const { forge, repos, folder } = t.talk.place;
  const on = forge === null ? null : `${FORGE_NAMES[forge]}${repos.length === 0 ? "" : repos.length > 3 ? `, ${repos.length} repositories` : `, in ${listed(repos.map((r) => r.split("/").at(-1)))}`}`;
  return listed([on, folder === null ? null : `the folder ${folder.split("/").at(-1)}`].filter(Boolean));
};
/** `p-wfrc-said`: the last two questions with their answers, small. An answer is a button that opens its question again. */
export function talkSaid(view) {
  const now = talkStep(view), t = talkOf(view);
  if (!["jobs", "where", "look"].includes(now) || t.talk === null) return html``;
  const you = nameOfYou(view), hello = you === null ? "Hello." : `Hello ${you}.`;
  const turns = [
    ["name", `${SETUP_TALK_WORDS.name.replace("What shall", `${SETUP_TALK_WORDS.nameSub} What shall`)}`, you],
    ["jobs", `${hello} What may I take off your hands?`, listed([...t.talk.picks.map((k, i) => (i === 0 ? TALK_PICKS[k].label : lower(TALK_PICKS[k].label))), ...(t.talk.own === null ? [] : [t.talk.own])])],
    ["where", SETUP_TALK_WORDS.where, placeSaid(t)],
  ].slice(0, TALK_WAY[now] - 1).slice(-2).filter(([, , answer]) => typeof answer === "string" && answer !== "");
  return turns.length === 0 ? html`` : html`<ul class="wlc-m">${turns.map(([at, asked, answer]) => html`<li><span class="brandpill__m" aria-hidden="true">pi</span><p>${asked}</p></li><li class="wlc-you">${say("back", html`<button type="submit" title="Change it">${answer}<span class="sr">. Change it</span></button>`, { hidden: [["step", at]] })}</li>`)}</ul>`;
}
/** `p-wfrc-name` */
export const talkName = onStep("name", (view) => ask(SETUP_TALK_WORDS.name, SETUP_TALK_WORDS.nameSub, say("name", words("text", "Your name", { value: nameOfYou(view), max: TALK_MAX.name, button: "That is me", kind: ["primary"], icon: null }))));
/** `p-wfrc-jobs` */
export const talkJobs = onStep("jobs", (view, t) => {
  const you = nameOfYou(view), keys = Object.keys(TALK_PICKS), on = t.talk?.picks ?? [], own = t.talk?.own ?? null;
  const box = (k) => pick({ list: "picks", value: k, label: TALK_PICKS[k].label, icon: TALK_PICKS[k].icon, on: on.includes(k) });
  const rest = keys.filter((k) => TALK_PICKS[k].more);
  const said = own === null ? null : note(html`I keep “${own}” for later: ask me again once this is set up, and I draft it. Pick what may start now.`);
  const other = html`<details class="wlc-d"${rest.some((k) => on.includes(k)) || own !== null ? html` open` : null}><summary>Something else</summary><div class="wlc-d__b">${group("More", rest.map(box))}${words("text", SETUP_TALK_WORDS.own, { max: TALK_MAX.own })}</div></details>`;
  return ask(`${you === null ? "Hello." : `Hello ${you}.`} What may I take off your hands?`, SETUP_TALK_WORDS.jobsSub, say("jobs", html`${group("Pick", keys.filter((k) => !TALK_PICKS[k].more).map(box))}${said}${acts(html`<button class="btn btn--primary" type="submit" data-counts-picks>${on.length === 0 ? "Pick one" : PICKED[on.length] ?? "These"}</button>`)}${other}`));
});
/** What the button of the picks says for how many of them; the script says it anew as they change. */
export const PICKED = Object.freeze([null, "This one", "These two", "These three", "These four", "These five", "These six"]);

/** `p-wfrc-where`: where the work lives, then what that place still has to say. The words have a form of their own: Enter there would press GitHub. */
const whereIs = (part, render) => onStep("where", (view, t) => ((t.left ?? "where") === part ? render(view, t) : html``));
export const talkWhere = whereIs("where", (view, t) => ask(SETUP_TALK_WORDS.where, null, html`${say("where", html`<div class="wlc-b">${Object.entries(FORGE_NAMES).map(([id, name]) => submit(name, { icon: "git", name: "forge", value: id }))}${submit(`A folder on ${t.host}`, { icon: "folder", name: "forge", value: "folder" })}</div>`)}${say("where", words("text", SETUP_TALK_WORDS.own, { max: 1024 }))}`));
const elsewhere = say("back", submit("Another place", { kind: ["ghost"] }), { hidden: [["step", "where"]] });
/** `p-wfrc-hub`: GitHub, in one press: pi's own App, its key on this machine, and the repositories chosen there. */
export const talkHub = whereIs("connect", (view, t) => {
  if (t.talk.place.forge !== "github") return html``;
  const at = t.github ?? null, stopped = at?.step === "stopped", waits = at !== null && !stopped, slug = at?.slug ?? t.talk.place.app ?? null;
  // The App is there and what followed it ended: only its repositories are left, so no second one is offered.
  const there = !waits && typeof t.talk.place.app === "string";
  const install = typeof slug === "string" ? ui.outLink({ href: `https://github.com/apps/${slug}/installations/new`, label: "Choose them on GitHub", btn: "primary" }) : null;
  const create = html`<form class="act" data-action="setup-talk-github" data-at-once autocomplete="off">${submit("Create on GitHub", { icon: "globe", kind: install === null ? ["primary"] : ["ghost"] })}${more("For an organization", html`<div class="wlc-w"><input type="text" name="org" maxlength="39" autocomplete="off" placeholder="its name on GitHub" aria-label="The organization's name on GitHub"></div>`)}</form>`;
  const why = stopped ? html`<p class="wlc-s" role="status">${githubAppReasonWords(at.reason, { host: t.host, holder: null })}</p>` : null;
  const page = (short, bare = false) => ask("Make pi its own GitHub App", null, html`${why}<ol class="nt-s">${there ? step("done", "pi's App is there", slug) : step("git", "GitHub opens in a new tab", short ? null : "Press its one green button there.", waits && at.step !== "waiting" ? null : create)}${step("folder", "Choose the repositories", short ? null : "on GitHub too. You can change them later.", install)}${there ? step("done", "Then go on here", null, say("connected", submit("I chose them"))) : step("done", "The talk goes on by itself", short ? null : at?.step === "reading" ? "pi reads what it may open" : "once pi has read what it may open")}</ol>${bare || why !== null ? null : note(`${SETUP_TALK_WORDS.may} ${t.host} keeps its key.`)}<div class="wlc-r">${elsewhere}${at?.reason === "set-already" || there ? ui.btn({ href: hrefOf("connections"), label: "Connections", kind: ["ghost"] }) : null}</div>`);
  // Why it stopped can take a few sentences, and then they are what a person needs: what it may do was said before that, and what stands under each step goes next.
  return [page(false), page(true)].find((p) => wordsOf(p) <= 78) ?? page(true, true);
});
/** `p-wfrc-other`: the address of the tab that stayed empty, from a browser on another computer. */
export const talkOther = whereIs("connect", (view, t) => {
  const at = t.github;
  if (t.talk.place.forge !== "github" || at?.step !== "waiting") return html``;
  return html`<details class="wlc-d wlc-d--on"><summary>My browser is on another computer</summary><div class="wf-card"><h2>${SETUP_TALK_WORDS.tab}</h2><p class="wlc-s">${SETUP_TALK_WORDS.tabWhy}</p><form class="act" data-action="github-app-callback" autocomplete="off"><input type="hidden" name="id" value="${at.id}"><div class="wlc-w"><input type="text" name="address" maxlength="2048" autocomplete="off" placeholder="Paste the address" aria-label="The address of that tab">${submit("Hand it over")}</div></form></div></details>`;
});
/** `p-wfrc-git`: GitLab, Forgejo or Azure DevOps, by an address and a token of its own box. */
export const talkGit = whereIs("connect", (view, t) => {
  const { forge } = t.talk.place;
  if (forge === "github") return html``;
  const name = FORGE_NAMES[forge], known = settingHosts(view).includes(t.host), wait = !known ? note(`${t.host} is still getting ready. It takes the token itself, so this waits for it, and goes on by itself then.`) : null;
  const go = say("connected", submit("It is connected", { kind: known ? ["ghost"] : [] }));
  return ask(`Connect ${name}`, `pi needs its address, and a token of an account of its own.`, html`${wait}${known ? forgeForm(view, forge, t.host) : null}<div class="wlc-r">${go}${elsewhere}</div>`);
});
/** `p-wfrc-repos`: which of many repositories. A few are taken as they are and never asked. */
export const talkRepos = whereIs("repositories", (view, t) => {
  const { found, repos, more: left, forge } = t.talk.place, box = (r) => pick({ list: "repos", value: r, label: r, on: repos.includes(r) }), first = found.slice(0, 8), rest = found.slice(8);
  if (found.length === 0) {
    const open = forge === "github" ? ui.outLink({ href: t.talk.place.app ? `https://github.com/apps/${t.talk.place.app}/installations/new` : "https://github.com/settings/installations", label: "Choose them on GitHub", btn: "primary" }) : null;
    return ask("pi may open no repository yet", forge === "github" ? "Choose one or more on GitHub. An archived one does not count." : `Give pi's account on ${FORGE_NAMES[forge]} a repository to work in.`, html`${open === null ? null : acts(open)}<div class="wlc-r">${say("connected", submit("Read them again", { icon: "rerun" }))}${elsewhere}</div>`);
  }
  return ask(forge === "azure" ? "Which one may I work in?" : "Which of these may I work in?", `${plural(found.length, "repository", "repositories")} on ${FORGE_NAMES[forge]}${left > 0 ? `, and ${left} more that this list has no room for` : ""}. ${forge === "azure" ? "Pick one." : `Pick at most ${TALK_MAX.repos}.`}`, say("repositories", html`${group("Repositories", first.map(box))}${rest.length === 0 ? null : more(`${rest.length} more`, group("More repositories", rest.map(box)))}${acts(submit(forge === "azure" ? "Work in this one" : "Work in these", { kind: ["primary"] }))}`));
});
/** `p-wfrc-folder` */
export const talkFolder = whereIs("folder", (view, t) => ask(`Which folder on ${t.host}?`, "pi works in one that keeps its history with git, so nothing gets lost.", html`${say("folder", words("path", "The whole path of the folder", { max: 1024, button: "This one", kind: ["primary"], icon: "folder" }))}<div class="wlc-r">${elsewhere}</div>`));
/** `p-wfrc-more`: the one question more that posts or a digest ask. */
const extraAsk = (view, t) => {
  if (!Object.hasOwn(TALK_ASKS, t.left ?? "")) return html``;
  const q = TALK_ASKS[t.left];
  return ask(q.title, q.sub, say("extra", html`<textarea class="wlc-x" name="text" rows="5" maxlength="${TALK_MAX.extra}" aria-label="${q.title}">${t.talk.extra[t.left] ?? ""}</textarea>${acts(submit("Send", { kind: ["primary"] }), submit("Later", { kind: ["ghost"] }))}${note(`You can change it later in ${q.file}, in that folder.`)}`, { hidden: [["ask", t.left]] }));
};
export const talkMore = onStep("where", extraAsk);

const modelName = (ref) => String(ref).split("/").at(-1);
const payerSaid = (look) => (look.payer.kind === "subscription" ? `On your ${PLANS[look.payer.provider]?.name ?? look.payer.provider} plan` : `With your ${look.payer.provider} key`);
/** `p-wfrc-look`: what Set it up writes, in at most five lines. The page is the preview: its button carries the plan's digest. */
export const talkLook = onStep("look", (view, t) => {
  const { plan } = t, you = nameOfYou(view);
  if (!plan) return html``;
  if (plan.refusal) {
    const to = plan.needs === "model" ? ui.btn({ href: hrefOf("setup"), label: "Add one", icon: "plug", kind: ["primary"] }) : plan.needs === null ? null : say("back", submit("Answer it", { kind: ["primary"] }), { hidden: [["step", plan.needs === "jobs" ? "jobs" : "where"]] });
    return ask(plan.needs === "model" ? "pi has nothing to work with yet" : "Not yet", plan.refusal, to === null ? null : acts(to));
  }
  const { look } = plan, made = look.projects.filter((p) => !p.held), held = look.projects.filter((p) => p.held), names = (list) => few(list.map((p) => p.name), list.length > 2 ? 1 : 2);
  const inThem = `In your ${held.length === 1 ? "project" : "projects"}`, from = (list) => listed(list.map((p) => p.member.slice(p.member.startsWith("/") ? 0 : p.member.indexOf(":") + 1)));
  const projects = made.length > 2 ? [`${made.length === 3 ? "Three" : made.length} projects`, names(made)] : made.length > 0 ? [`${made.length === 1 ? "One project" : "Two projects"}, ${names(made)}`, `from ${from(made)}`]
    : held.length > 2 ? [inThem, names(held)] : [`${inThem} ${names(held)}`, `from ${from(held)}`];
  const each = look.does.map((d) => [ui.icon(TALK_PICKS[d.key].icon, { size: "sm" }), ...TALK_PICKS[d.key].line(d.home, d.place)]);
  const doesOf = (short) => (each.length <= 2 && !short ? each : [[ui.icon("done", { size: "sm" }), few(look.does.map((d, i) => (i === 0 ? TALK_PICKS[d.key].label : lower(TALK_PICKS[d.key].label))), 3), "See each one below"]]);
  const models = look.strong === look.cheap ? `${modelName(look.strong)} does all of it` : `${modelName(look.strong)}, and ${modelName(look.cheap)} to sort`;
  const onPlan = look.payer.kind === "subscription";
  const cap = look.cap === 0 ? [ui.icon("shield", { size: "sm" }), "The limits your projects have", "None of them changes"] : [ui.icon("shield", { size: "sm" }), `At most $${look.cap} a day${onPlan ? ", if it ever costs money" : ""}`, onPlan ? null : "Your key pays for it"];
  const linesOf = (short, tight) => plain([[ui.icon("folder", { size: "sm" }), ...(short ? projects.slice(0, 1) : projects)], ...doesOf(short), ...(tells(tight) ? [] : look.cannot.map((c) => [ui.icon("cancel", { size: "sm" }), `${TALK_PICKS[c.key].label} is left out`, whyOf(c.why)])), [ui.icon(onPlan ? "plug" : "key", { size: "sm" }), payerSaid(look), models], cap]);
  const whyOf = (w) => (w === "folder" ? "it works in a folder" : w === "forge" ? "it needs a repository" : `it does not work on ${FORGE_NAMES[look.forge]} yet`);
  const why = ({ key, why: w }) => `${TALK_PICKS[key].label} is left out: ${whyOf(w)}.`;
  // One is a line of the list, with its reason. More of them are named, and each reason stands under Each of them.
  const tells = (tight) => look.cannot.length > (tight ? 0 : 1), reasons = look.cannot.map((c) => note(why(c)));
  const cannot = (tight) => (tells(tight) ? note(`${look.cannot.length} of your picks ${look.cannot.length === 1 ? "is" : "are"} left out.`) : null);
  const waits = t.machine !== null && t.machine.ready < t.machine.of ? note(`The work waits for ${t.host}.`) : null;
  const own = look.own === null ? null : note(html`“${clipped(look.own, 24)}” comes after this.`);
  const clocks = look.does.filter((d) => d.place === "repo" && TALK_PICKS[d.key].runs === "clock"), pickRepo = (key) => say("change", html`<label class="wlc-ch"><span>${TALK_PICKS[key].label}</span><select class="select" name="repo">${t.talk.place.repos.map((r) => html`<option value="${r}"${look.homes[key] === r ? html` selected` : null}>${r}</option>`)}</select></label>${submit("Change", { kind: ["sm"] })}`, { hidden: [["key", key]], cls: "wlc-cf" });
  const capOf = (p) => say("change", html`<label class="wlc-ch"><span>At most a day in ${p.name}, in dollars</span><input type="text" inputmode="decimal" name="usd" maxlength="6" value="${p.usd}"></label>${submit("Change", { kind: ["sm"] })}`, { hidden: [["repo", p.member === look.folder ? "folder" : p.member.slice(p.member.indexOf(":") + 1)]], cls: "wlc-cf" });
  const change = more("Change something", html`<div class="wlc-r">${say("back", submit("What pi may do", { kind: ["sm"], icon: "edit" }), { hidden: [["step", "jobs"]] })}${say("back", submit("Where it lives", { kind: ["sm"], icon: "folder" }), { hidden: [["step", "where"]] })}${ui.btn({ href: hrefOf("setup"), label: "What it works on", icon: "plug", kind: ["sm"] })}${ui.btn({ href: hrefOf("models-edit"), label: "Which models", icon: "config", kind: ["sm"] })}</div>${clocks.length > 0 && t.talk.place.repos.length > 1 ? clocks.map((d) => pickRepo(d.key)) : null}${made.map(capOf)}`);
  const files = more("The lines it writes", look.files.map((f) => diffHtmlOf(f.before, f.after, { file: f.file })), { live: true });
  const places = plain([[ui.icon("folder", { size: "sm" }), "Where it works", from(look.projects)]]);
  const allOf = (short, tight) => (each.length <= 2 && look.projects.length <= 2 && !tells(tight) && !short ? null : more("Each of them", html`${short || look.projects.length > 2 ? places : null}${plain(each)}${tells(tight) ? html`${reasons}${own}` : null}${tight && !tells(tight) ? own : null}`, { live: true }));
  const go = html`<form class="act" data-action="setup-talk-apply" data-at-once data-lands="${here}?done=1" autocomplete="off"><input type="hidden" name="digest" value="${plan.digest}">${submit("Set it up", { kind: ["primary"], icon: "done" })}</form>`;
  // One line for both: a list of a person's own may name others, too few, or both.
  const misses = look.misses ?? [], wider = look.wider ?? [];
  const heardOf = (most) => (look.all ? note("On GitHub a label in any repository of pi's App starts work.")
    : misses.length > 0 ? note(wider.length > 0 ? `pi hears nothing of ${few(misses, most)} yet. A label in ${few(wider, most)} starts work: POLL_REPOS says so.` : `pi hears nothing of ${few(misses, most)} yet: POLL_REPOS names others.`)
      : wider.length > 0 ? note(`A label in ${few(wider, most)} starts work too: POLL_REPOS names ${wider.length === 1 ? "it" : "them"}.`) : hookNote(look.forge));
  const page = (short, tight = false) => ask(`Shall I set this up${you === null ? "" : `, ${you}`}?`, null, html`${linesOf(short, tight)}${cannot(tight)}${tells(tight) || tight ? null : own}${heardOf(tight ? 1 : 2)}${waits}${acts(go)}${allOf(short, tight)}${change}${files}${note(SETUP_TALK_WORDS.undo)}`);
  // Long names, or more to say, and each thing pi does folds under one line: a page is read in one look.
  for (const at of [[false], [true]]) { const drawn = page(...at); if (wordsOf(drawn) <= 78) return drawn; }
  return page(true, true);
});

const undoIt = (kind = ["sm", "ghost"]) => ui.actForm({ action: "setup-talk-undo", label: "Undo all of it", kind });
const GUARD_DOC = Object.freeze({ github: "docs/github.md#which-branches-count-as-protected", gitlab: "docs/gitlab.md", forgejo: "docs/forgejo.md", azure: "docs/azure-devops.md#branch-policies-not-a-protected-flag" });
/**
 * Work in a folder alone starts by the clock. A task of a person's own words needs a skill the folder allows for that and a machine that lets
 * runs start there, which a folder has neither of on its first day, so no sentence is asked for that would then be refused.
 */
const onlyClock = (t) => (t?.talk?.place.repos.length ?? 1) === 0 && t.talk.place.folder !== null;
const clockLines = (t) => t.talk.picks.filter((k) => TALK_PICKS[k].folder).map((k) => TALK_PICKS[k].line(t.talk.place.folder.split("/").at(-1), "folder"));
/** GitHub is asked by this machine itself. Another forge tells it, by a webhook a person adds there, and until then a label starts nothing. */
const HOOK_DOC = Object.freeze({ gitlab: "docs/gitlab.md", forgejo: "docs/forgejo.md", azure: "docs/azure-devops.md" });
function hookNote(forge) {
  return Object.hasOwn(HOOK_DOC, forge ?? "") ? note(html`A label on ${FORGE_NAMES[forge]} needs its webhook. ${ui.outLink({ href: docsHref(HOOK_DOC[forge]), label: "How" })}`) : null;
}
/** `p-wfrc-task` too, in place of the first task: a console that ended while it was setting this up. Undo knows the bytes from before, and the answers stay. */
const talkHalfway = onStep("halfway", (view, t) => ask("Setting it up was cut short", `The console on ${t.host} stopped while it wrote. Put the files back, then set it up again: what you said is kept.`, acts(ui.actForm({ action: "setup-talk-undo", label: "Put them back", kind: ["primary"] }))));
/** `p-wfrc-task`: the first task: the newest open issues to start on, or a sentence. */
export const talkTask = onStep("task", (view, t) => {
  const { repo = null, issues } = t, short = repo === null ? null : repo.repo.split("/").at(-1);
  const on = t.talk?.own ?? null, own = on === null ? null : note(html`You also said “${clipped(on, 24)}”. <a class="link" href="${hrefOf("chat")}">Ask pi</a> to draft it.`);
  if (onlyClock(t)) return ask(SETUP_TALK_WORDS.byItself, null, html`${ui.lineList(clockLines(t).map(([title, small]) => ({ mark: ui.icon("clock", { size: "sm" }), title, small })))}${own}<div class="wlc-r">${say("task", submit("Open Home", { kind: ["primary"] }), { lands: "/" })}${undoIt(["ghost"])}</div>`);
  const list = Array.isArray(issues?.issues) ? issues.issues.slice(0, 3) : [], can = repo !== null && repo.starts !== null;
  // An ask no machine takes ends after five minutes, and a job with no image is refused, so none is offered while this machine is not ready for it.
  const m = t.machine, soon = can && m !== null && (m.failed !== null || m.ready < m.of);
  const ref = (i) => `${repo.forge}:${repo.repo}#${i.number}`.toLowerCase();
  const row = (i) => ({ mark: ui.icon("issue", { size: "sm" }), title: i.title.length > 48 ? html`<span title="${i.title}">${clipped(i.title)}</span>` : i.title, small: `${short}#${i.number}`, button: soon ? null : html`<form class="act" data-action="task-start" data-lands="${here}?started=${encodeURIComponent(ref(i))}" autocomplete="off"><input type="hidden" name="item" value="${ref(i)}"><input type="hidden" name="with" value="${repo.starts.with}">${submit(html`Start<span class="sr"> ${short}#${i.number}</span>`, { icon: "play", kind: ["sm"] })}</form>` });
  const closed = can && issues?.guarded === false, shown = can && list.length > 0 && !closed;
  const reading = can && issues === undefined ? html`<p class="wlc-s" role="status">Reading the newest issues of ${short}.</p>` : null;
  const none = can && issues !== undefined && list.length === 0 ? note(issues.refusal ? LOOK_WORDS[issues.refusal]?.(FORGE_NAMES[repo.forge]) ?? LOOK_WORDS.unreachable(FORGE_NAMES[repo.forge]) : issues.unlisted ? `Work items of ${short} are not listed here. Say the task in a sentence.` : repo.others ? "None of them has an open issue." : `${short} has no open issue.`) : null;
  const guard = closed ? html`<div>${ui.banner({ status: "attention", icon: "shield", sm: true, title: `Protect the main branch of ${short} first`, body: `pi starts nothing where it could merge by itself. Protect it on ${FORGE_NAMES[repo.forge]}, and its issues stand here.`, actions: ui.outLink({ href: docsHref(GUARD_DOC[repo.forge]), label: "What counts" }) })}</div>` : null;
  const sentence = html`<form class="act" data-new-task-from action="/tasks/new" method="get" data-live-hold><div class="wlc-w"><input type="text" data-nt-said maxlength="4000" autocomplete="off" placeholder="${shown ? "Or describe a task in a sentence" : "Describe a task in a sentence"}" aria-label="Describe a task in a sentence">${submit("Send", { icon: "comment" })}</div></form>`;
  return ask(shown ? SETUP_TALK_WORDS.task : "Done. What shall I begin with?", shown ? `The newest open issues of ${short}. ${soon ? `Start comes once ${t.host} is ready.` : `Start adds ${repo.starts.label}.`}` : null, html`${shown ? ui.lineList(list.map(row), { say: true }) : null}${reading}${none}${guard}${sentence}${own}${repo === null ? null : hookNote(repo.forge)}<div class="wlc-r">${say("task", submit("Not now, open Home", { kind: ["ghost"] }), { lands: "/" })}${undoIt(["ghost"])}</div>`);
});
/** `p-wfrc-moves`: what happens to the task that was just started, and the one place where it stops for a person. Where nothing started, that and why. */
export const talkMoves = onStep("started", (view, t) => (t.start?.unreadable ? ask("Whether it started is not known", "The queue did not answer just now. This page looks again by itself.", acts(ui.btn({ href: hrefOf("task", { item: view.query.started }), label: "Open its page", kind: ["primary"] }))) : NOT_STARTED.includes(t.start?.ask?.state) ? ask(t.start.ask.state === "unknown" ? "Whether it started is not known" : "It did not start", startSaid(t.start.ask, view).text, acts(ui.btn({ href: here, label: "Pick another", kind: ["primary"] }), ui.btn({ href: hrefOf("task", { item: view.query.started }), label: "Open its page" }))) : ask("What happens now", null, html`${ui.stepRow([{ state: "clock", title: "In line" }, { state: "running", title: "pi works on it", small: "often half an hour" }, { state: "pr", title: "You merge" }, { state: "done", title: "Done" }])}<p class="fr-y">${ui.mark("ask", { you: true })}<span>${SETUP_TALK_WORDS.asks}</span></p>${acts(ui.btn({ href: hrefOf("task", { item: view.query.started }), label: "Watch it work", icon: "eye", kind: ["primary"] }), say("task", submit("Open Home"), { lands: "/" }))}`)));
/** The ends of a start that began no run. */
const NOT_STARTED = ["refused", "expired", "unknown"];
/** `p-wfrc-set`: who may not answer, a deployment that is set up another way, and one whose answers cannot be read. */
export function talkSet(view) {
  if (talkStep(view) !== null) return html``;
  const t = talkOf(view), list = ui.btn({ href: hrefOf("setup", { by: "hand" }), label: "Do it by hand", kind: ["primary"] });
  if (!operatorOf(view)) return t?.state === "open" ? beingSetUp() : ask(SETUP_TALK_WORDS.made, null, acts(ui.btn({ href: hrefOf("overview"), label: "Open Home", kind: ["primary"] })));
  if (view.readOnly) return ask("This console is read-only", "The questions are asked on one that takes changes.", acts(ui.btn({ href: hrefOf("overview"), label: "Open Home", kind: ["primary"] })));
  if (t?.unread) return ask("What you said before could not be read", "It is in setup-talk.json, beside the triggers file. Look at it on the machine, or go on by hand.", acts(list));
  return ask(t?.state === "by-hand" ? SETUP_TALK_WORDS.made : "This console sets nothing up by itself", t?.state === "by-hand" ? SETUP_TALK_WORDS.madeWhy : "On its machine, pi-dispatch up --console asks once whether it may. The list has every step.", acts(list));
}

// ---- Home --------------------------------------------------------------------------------------------------------------------------

/** `p-wfrc-half`: while nothing ran yet, Home's one line to go on with. */
export function homeHalf(view) {
  if (!isFirstRun(view) && talkOf(view)?.state !== "open") return html``;
  const t = talkOf(view), card = (title, text, button) => html`<div class="wf-card"><div class="su-n"><div><h2>${title}</h2><p>${text}</p></div>${button}</div></div>`;
  if (!operatorOf(view)) return card("pi-dispatch is being set up", SETUP_TALK_WORDS.viewer, null);
  if (!canAct(view)) return card("Nothing ran here yet", "This console is read-only, so the steps are done from one that takes changes.", null);
  const go = (href, label) => ui.btn({ href, label, icon: "chev-r", kind: ["primary"] });
  if (t?.state === "open") {
    if (t.talk === null) return card("Set pi-dispatch up", "A subscription, and five questions. It takes a few minutes.", go(hrefOf("setup"), "Begin"));
    const knows = [nameOfYou(view) === null ? null : "your name", t.talk.picks.length > 0 ? "what it may do" : null, t.left === null && t.talk.step === "look" ? "where the work lives" : null].filter(Boolean);
    const open = { name: "what to call you", jobs: "what it may do", where: "where the work lives", look: "your word on it" }[t.talk.step] ?? "a first task";
    return card("Go on with setting up", `${knows.length === 0 ? "" : `pi knows ${listed(knows)}. `}It still asks ${open}.`, go(here, "Go on"));
  }
  if (workUnderWay(view)) return html``;
  if (t?.state === "made" && onlyClock(t)) return card("pi works by itself now", `${clockLines(t)[0]?.[0] ?? "It starts by the clock"}. Its page says when, and what came of it.`, go(hrefOf("automation"), "See it"));
  if (t?.state === "made" && t.halfway) return card("Setting it up was cut short", "Put the files back, then set it up again. What you said is kept.", go(here, "Go on"));
  if (t?.state === "made") return card("Give pi a first task", "Everything is set up. One of your open issues, or a sentence.", go(here, "Go on"));
  return card("Finish setting up", "The list says what is there and what a first task still needs.", go(hrefOf("setup"), "Open the list"));
}
const DAY = 86_400_000;
/** `p-wfrc-won`: the first task that ended, and what can come next: while it is the only one, for a day. */
export function homeWon(view) {
  const t = talkOf(view), runs = view.data?.snapshot?.runs;
  if (t?.state !== "made" || !operatorOf(view) || !Array.isArray(runs) || runs.length !== 1) return html``;
  const [run] = runs, at = (v) => (Number.isFinite(v) ? v : Date.parse(v ?? "")), ended = at(run.endedAt), began = at(run.startedAt), item = workItemOfRun(run);
  if (!Number.isFinite(ended) || view.now - ended > DAY || run.outcome !== "completed") return html``;
  const minutes = Number.isFinite(began) ? Math.max(1, Math.round((ended - began) / 60_000)) : null;
  return wfCard({
    title: "Your first task is done",
    body: html`<p class="ask1__t"><b>${item === null ? "Your task" : item.slice(item.lastIndexOf("/") + 1)}</b> took one run${minutes === null ? "" : ` of ${plural(minutes, "minute")}`}.</p>${acts(ui.btn({ href: item === null ? hrefOf("runs") : hrefOf("task", { item }), label: "See what it made", icon: "eye", kind: ["primary"] }), ui.btn({ href: "/tasks/new", label: "Give it another task", icon: "edit" }))}${ui.lineList([
      { mark: "comment", title: "Hear of it on your phone", small: "messages", href: hrefOf("settings-notifications") }, { mark: "fleet", title: "Let another machine help", small: "add a machine", href: hrefOf("host-add") },
      { mark: "flag", title: "Say what everything works toward", small: "a goal", href: hrefOf("goals") }, { mark: "eye", title: "Let someone look along", small: "an invitation", href: hrefOf("devices") },
    ])}`,
  });
}

export const SETUP_ASK_PANELS = Object.freeze([["p-wsuc-stuck", setupStuck], ["p-wsuc-login", setupLoginAsk], ["p-wsuc-signin", setupSignIn], ["p-wsuc-key", setupKeyAsk], ["p-wsuc-self", setupSelf]]);
export const SETUP_TALK_PANELS = Object.freeze([
  ["p-wfrc-way", talkWay], ["p-wfrc-said", talkSaid], ["p-wsuc-stuck", setupStuck], ["p-wfrc-name", talkName], ["p-wfrc-jobs", talkJobs], ["p-wfrc-where", talkWhere], ["p-wfrc-hub", talkHub], ["p-wfrc-other", talkOther], ["p-wfrc-git", talkGit],
  ["p-wfrc-repos", talkRepos], ["p-wfrc-folder", talkFolder], ["p-wfrc-more", talkMore], ["p-wfrc-look", talkLook], ["p-wfrc-task", (view) => html`${talkHalfway(view)}${talkTask(view)}`], ["p-wfrc-moves", talkMoves], ["p-wfrc-set", talkSet], ["p-wsuc-self", setupSelf],
]);
