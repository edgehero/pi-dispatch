/**
 * What an agent's session may do with a person's requests, said by that person on Settings > Access (issue #1736, `REQ-AGENT-REQUESTS`):
 *
 *   agent-grant-set    One agent token may read the requests of the projects named and do the acts ticked, until a day at most 90 days on.
 *                      Given again it takes the place of the one before: nothing is added to a grant that stands.
 *   agent-grant-stop   The grant goes, and the token's next call is refused.
 *
 * A person's alone (`action-policy.mjs`): no token, tool, card or page gives, widens or renews one. Both are written on the token's own
 * entry in the console's tokens file, against the entry and the text the preview read (`setRequestGrant`), so one made anew under the
 * name in between gets nothing. Neither starts or spends anything.
 */
import { createHash } from "node:crypto";
import { REQUEST_GRANT_ANSWERS_MAX, REQUEST_GRANT_DAYS_MAX, REQUEST_GRANT_PROJECTS_MAX, REQUEST_GRANT_USD_MAX, TOKEN_NAME_RE, requestGrantOf } from "@edgehero/pi-dispatch/console-tokens";
import { GOALS_PROPOSALS_DAY } from "../agent-goals.mjs";
import { GRANT_ACTS, REQUEST_ACTS, REQUEST_ACT_WORDS, REQUEST_COUNTED } from "../request-words.mjs";

export const GRANT_ACTION_NAMES = Object.freeze(["agent-grant-set", "agent-grant-stop"]);
export const GRANT_DAYS_DEFAULT = 30;
/** What the form suggests for a day. */
export const GRANT_ANSWERS_DEFAULT = 10;
export const GRANT_USD_DEFAULT = 20;
const refuse = (refusal, status = 409, field = null) => ({ refusal, status, ...(field === null ? {} : { field }) });
const UNREAD = "The tokens file could not be read, so nothing was changed. Run pi-dispatch doctor on this console's machine.";
const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const digest = (grant) => (grant === null ? null : createHash("sha256").update(JSON.stringify(grant)).digest("hex").slice(0, 16));
export const grantDay = (iso) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
/** The same in the fewest words, for a page that has a line for each session: "read, answer and withdraw requests". */
export const grantBrief = (grant) => `${listed(["read", ...REQUEST_ACTS.filter((a) => grant.actions.includes(a))])} requests${grant.actions.includes("propose") ? " and propose goals" : ""}`;
/** What a grant lets its session do, in the middle of a sentence. */
export const grantSays = (grant) => (grant.actions.length === 0 ? "read the requests" : `read the requests and ${listed(GRANT_ACTS.filter((a) => grant.actions.includes(a)).map((a) => REQUEST_ACT_WORDS[a]))}`);

/** The agent token `name` as the file holds it now, with the text a write is judged against: `{ entry, grant, text }` or a refusal. */
function agentOf(name, ctx) {
  if (typeof name !== "string" || !TOKEN_NAME_RE.test(name)) return refuse("name must be the name of an agent's token", 400, "name");
  const read = ctx.a.requestGrants.snapshot();
  if (!read?.file) return refuse(UNREAD, 503);
  const entry = read.file.tokens.find((t) => t.name === name);
  if (entry?.role !== "agent") return refuse(`${name} is not the token of an agent here. Read the page again.`);
  return { entry, grant: requestGrantOf(read.file, name), held: read.file.carry?.extras?.[name]?.requestGrant !== undefined, text: read.text };
}
/** One line of the audit log holds `AUDIT_NOTE_MAX` characters: the projects that don't fit are counted, never cut in silence. */
const AUDIT_NOTE_MAX = 200;
export function auditOf(grant) {
  const head = `may ${grantSays(grant)} until ${grant.until.slice(0, 10)}${grant.ownerDecisions ? ", owner decisions too" : ""}${grant.answersADay === null ? "" : `, ${grant.answersADay} ${grant.answersADay === 1 ? "answer" : "answers"} and $${grant.usdADay.toFixed(2)} a day`}, in `;
  for (let n = grant.projects.length; n > 0; n -= 1) {
    const left = grant.projects.length - n, line = `${head}${grant.projects.slice(0, n).join(", ")}${left > 0 ? ` and ${left} more` : ""}`;
    if (line.length <= AUDIT_NOTE_MAX) return line;
  }
  return `${head}${grant.projects.length} projects`;
}
/** The strings of a ticked list, or null for anything else. */
const picked = (value) => { const list = typeof value === "string" ? [value] : value === undefined ? [] : value; return Array.isArray(list) && list.every((v) => typeof v === "string") ? [...new Set(list)] : null; };

const write = (entry, ctx) => {
  const { name, identity, grant, text } = entry.payload;
  // Stopping one waits for nothing: whatever else changed in the file since the preview, this grant goes.
  const got = ctx.a.requestGrants.set({ name, identity, grant, ...(grant === null ? {} : { expect: text }) });
  // What was given, in the audit log's own words: the row's digest tells nobody.
  return got?.ok === true ? { ok: true, ...(grant === null ? {} : { auditNote: auditOf(grant) }) } : { invalid: "The tokens file or this token changed after the preview, or the file could not be written. Nothing was changed; read the page again." };
};
const payloadOf = ({ entry, text }, grant) => ({ name: entry.name, identity: { sha256: entry.sha256, createdAt: entry.createdAt }, grant, text });

export const GRANT_ACTIONS = Object.freeze([{
  name: "agent-grant-set", kind: "agent-grant-set", paid: false, bulk: false, needs: ["requestGrants"],
  preview(body, ctx) {
    const { name: asked, projects: of, acts: may, ownerDecisions, days: lasts, answersADay: many, usdADay: much } = body;
    const agent = agentOf(asked, ctx);
    if (agent.refusal) return agent;
    const known = ctx.a.requestGrants.projects();
    if (known === null) return refuse("The projects file could not be read, so nothing was changed. Try again.", 503);
    const projects = picked(of), acts = picked(may);
    if (projects === null || projects.length === 0) return refuse("Tick at least one project.", 400, "projects");
    if (projects.length > REQUEST_GRANT_PROJECTS_MAX) return refuse(`At most ${REQUEST_GRANT_PROJECTS_MAX} projects.`, 400, "projects");
    const strange = projects.find((id) => !known.includes(id));
    if (strange !== undefined) return refuse("One of these projects is no longer there. Read the page again.", 409, "projects");
    if (acts === null || !acts.every((a) => GRANT_ACTS.includes(a))) return refuse(`acts must be of ${GRANT_ACTS.join(", ")}`, 400, "acts");
    if (ownerDecisions !== undefined && typeof ownerDecisions !== "boolean") return refuse("ownerDecisions must be a tick", 400, "ownerDecisions");
    const days = lasts === undefined ? GRANT_DAYS_DEFAULT : lasts;
    if (!Number.isSafeInteger(days) || days < 1 || days > REQUEST_GRANT_DAYS_MAX) return refuse(`A grant lasts 1 to ${REQUEST_GRANT_DAYS_MAX} days.`, 400, "days");
    // Only an act that makes pi go on is counted, so the others carry no limit and none is judged.
    const sends = acts.some((a) => REQUEST_COUNTED.includes(a));
    const answers = many === undefined ? GRANT_ANSWERS_DEFAULT : many;
    const usd = much === undefined ? GRANT_USD_DEFAULT : typeof much === "string" && /^\d{1,6}(?:\.\d{1,2})?$/.test(much.trim()) ? Number(much) : much;
    if (sends && (!Number.isSafeInteger(answers) || answers < 1 || answers > REQUEST_GRANT_ANSWERS_MAX)) return refuse(`1 to ${REQUEST_GRANT_ANSWERS_MAX} answers a day.`, 400, "answersADay");
    if (sends && !(typeof usd === "number" && Number.isFinite(usd) && usd >= 0 && usd <= REQUEST_GRANT_USD_MAX)) return refuse(`0 to ${REQUEST_GRANT_USD_MAX} dollars a day, such as 20 or 2.50.`, 400, "usdADay");
    const at = ctx.now();
    const grant = {
      projects: known.filter((id) => projects.includes(id)), actions: GRANT_ACTS.filter((a) => acts.includes(a)), answersADay: sends ? answers : null, usdADay: sends ? usd : null, ownerDecisions: ownerDecisions === true,
      until: new Date(at + days * 86_400_000).toISOString(), by: ctx.session.name, at: new Date(at).toISOString(),
    };
    const { name } = agent.entry;
    return {
      target: name, payload: payloadOf(agent, grant), plan: { name, grant, before: agent.grant }, beforeDigest: digest(agent.grant), afterDigest: digest(grant), reserve: null,
      summary: [
        `Let ${name} ${grantSays(grant)} for you`,
        `It reads every open request of ${listed(grant.projects)}, in full. Those words may come from an issue or a page.`,
        ...(sends ? [`At most ${answers} ${answers === 1 ? "answer" : "answers"} a day, and the runs they start may cost $${usd.toFixed(2)} a day in all. A run on a subscription counts as an answer alone. A review or a next task that such a run starts has its own limit and is not counted.`, "A paid run with no maximum stays yours, and so do approvals, merges and limits."] : []),
        ...(grant.actions.includes("propose") ? [`It may propose new goals, at most ${GOALS_PROPOSALS_DAY} times a day, and they name none but these projects. None is made before you confirm it on Goals, and it changes no goal that is there.`] : []),
        ...(grant.actions.length > 0 ? ["It must quote what you said each time. pi-dispatch can't check that you said it."] : []),
        ...(grant.actions.some((a) => REQUEST_ACTS.includes(a)) ? [grant.ownerDecisions ? "Owner decisions are in it." : "Owner decisions stay yours."] : []),
        `It ends on ${grantDay(grant.until)}, and you can stop it before.`,
        ...(agent.grant === null ? [] : [`It takes the place of the grant ${agent.grant.by} gave until ${grantDay(agent.grant.until)}.`]),
      ],
    };
  },
  apply: write,
}, {
  name: "agent-grant-stop", kind: "agent-grant-stop", paid: false, bulk: false, needs: ["requestGrants"],
  preview(body, ctx) {
    const agent = agentOf(body?.name, ctx);
    if (agent.refusal) return agent;
    // One this release can't read opens nothing here, and may on another console: it is taken off all the same.
    if (!agent.held) return refuse(`${agent.entry.name} has no grant. Read the page again.`);
    const { name } = agent.entry;
    return { target: name, payload: payloadOf(agent, null), plan: { name, before: agent.grant }, beforeDigest: digest(agent.grant), reserve: null, summary: [`Stop ${name} from handling your requests`, "Its next call is refused. What it did already stays.", "Its token still works for what an agent may always do."] };
  },
  apply: write,
}]);

export const GRANT_WRITE_RULES = Object.freeze({
  "agent-grant-set": {
    fields: ["name", "projects", "acts", "ownerDecisions", "days", "answersADay", "usdADay"], danger: false,
    undo: () => "Stop it on Settings > Access",
    inverse: (out) => ({ action: "agent-grant-stop", body: { name: out.payload.name } }),
    confirmLabel: () => "Let it", done: (out) => `${out.payload.name} may ${grantSays(out.payload.grant)} until ${grantDay(out.payload.grant.until)}`,
  },
  "agent-grant-stop": {
    fields: ["name"], danger: false,
    undo: () => "Give it again on Settings > Access", inverse: () => null,
    confirmLabel: () => "Stop it", done: (out) => `${out.payload.name} no longer handles your requests`,
  },
});
