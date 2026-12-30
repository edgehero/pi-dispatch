/**
 * What a machine that is renamed or retired holds of logins (issues #1605 and #1606), for the preview of both: each login it keeps, the
 * work that uses it, and what its plan's included credit has left. A login lives on the machine that signed in, and the count of its
 * credit is that machine's, so neither goes along with a name: a rename and a retirement are refused while one is there, and this says
 * what the person settles first. Of a machine that is gone it is what the other machines' files and the work still say.
 *
 * Ids and amounts alone, no name a person gave: a refusal goes into the audit, which every person here reads. What was not read is said.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { loginsView, planProviderName } from "../logins-view.mjs";
import { readResidentsBlock } from "../residents-view.mjs";
import { subscriptionAuthView } from "../subscription-auth-view.mjs";
import { listed } from "../words.mjs";
import { leftText, spentText } from "./panels/plan-credit-parts.mjs";

const SHOWN = 4;
const cut = (parts) => listed(parts.length > SHOWN + 1 ? [...parts.slice(0, SHOWN), `${parts.length - SHOWN} more`] : parts);
const choiceText = (c) => (c.level === "project" ? `project ${c.id}` : c.level === "automation" ? automationName(c.row, c.index) : `the always-on automation ${c.name}`);

/** What the console reads for it: the logins as the machines publish them, and its own files. Null where the logins were not read. */
export async function readLeavingLogins(ctx) {
  const { rm, paths } = ctx.a;
  if (typeof rm?.readSubscriptionStatusOf !== "function") return undefined;
  const now = ctx.now();
  const status = await rm.readSubscriptionStatusOf({ url: paths.valkeyUrl, now: ctx.now }).catch(() => null);
  if (status === null || status.state === "unavailable") return null;
  const block = readResidentsBlock({ triggersPath: paths.triggersPath, fs: ctx.fs });
  const files = {
    triggers: rm.readTriggers({ triggersPath: paths.triggersPath, fs: ctx.fs }), projects: rm.readProjects({ projectsPath: paths.projectsFile, fs: ctx.fs }),
    residents: block.entries === undefined ? {} : { rows: Object.entries(block.entries).map(([name, entry]) => ({ name, entry })) },
  };
  return loginsView({ auth: subscriptionAuthView(status, { now }), status, files });
}

/** What uses a login, each in words. */
const usesText = (m, login) => [
  ...login.defaultOn.map((host) => `everything on ${host} without a login of its own`),
  ...login.uses.map(choiceText),
  ...m.next.filter((n) => n.provider === login.provider && n.ids.includes(login.id)).map((n) => `the list of next logins on ${n.host}`),
];
function creditText({ credit, creditUnsaid }) {
  if (creditUnsaid !== null) return "Whether its plan comes with an included credit is not known.";
  if (credit === null) return null;
  if (credit.left === null) return `What is left of its included credit of ${spentText(credit.amount)} is not known.`;
  return `Of its included credit ${leftText(credit.left)} of ${spentText(credit.amount)} is left${credit.reserved > 0 ? `, and ${spentText(credit.reserved)} is set aside for runs at work` : ""}.`;
}
const unreadText = (m) => (m.usesUnread.length === 0 ? null : `Whether more work uses it is not known: the ${listed(m.usesUnread)} could not be read.`);

/** The lines of a machine that is there: `m` is `readLeavingLogins`' answer, `op` what is asked. None where it keeps no login. */
export function keptLoginLines(m, host, op) {
  if (m === undefined) return [];
  if (m === null) return ["What its logins are used for could not be read just now."];
  const kept = m.logins.filter((l) => l.host === host);
  if (kept.length === 0) return [];
  return [
    ...kept.slice(0, SHOWN).map((l) => { const uses = usesText(m, l); return [`${l.id} (${l.label}) is used by ${uses.length === 0 ? (m.usesUnread.length === 0 ? "nothing here" : "nothing that could be read") : cut(uses)}.`, creditText(l)].filter(Boolean).join(" "); }),
    ...(kept.length > SHOWN ? [`${kept.length - SHOWN} more of its logins are on Connections.`] : []),
    ...[unreadText(m)].filter(Boolean),
    `A login, and the count of its credit, stay with the machine that signed in: ${op === "rename" ? "neither goes along to a new name" : "neither goes to another machine by itself"}. Where that credit is set up again, it goes on from what was spent.`,
  ];
}

/** The same of a machine that is gone: what another machine's file still says it kept, and what work names that no machine keeps. */
export function goneLoginLines(m, host) {
  if (m === undefined) return [];
  if (m === null) return [`Which logins ${host} kept could not be read. Work that uses one of them ends once this is done.`];
  const told = m.logins.filter((l) => l.host === host);
  const lost = [...new Map(m.choices.filter((c) => c.missing && !c.unknown).map((c) => [`${c.provider}:${c.login}`, c])).values()];
  const ends = "A job that needs it waits about ten minutes and then ends with that reason: it goes to no other login and to no key. Give that work another login";
  return [
    ...told.slice(0, SHOWN).map((l) => { const uses = usesText(m, l); return `${l.id} (${l.label}) was signed in on ${host}${uses.length === 0 ? "" : ` and is used by ${cut(uses)}. ${ends}`}.`; }),
    ...lost.slice(0, SHOWN).map((c) => `No machine that runs keeps ${c.login} (${planProviderName(c.provider)}), which ${cut(m.choices.filter((o) => o.missing && !o.unknown && o.provider === c.provider && o.login === c.login).map(choiceText))} chose. If it was on ${host}, it is gone with it. ${ends}.`),
    ...(told.length + lost.length > 0 ? [unreadText(m), "What was counted of an included credit stays in Valkey, so a login of the same id goes on from it once its credit is set up."].filter(Boolean) : []),
  ];
}
