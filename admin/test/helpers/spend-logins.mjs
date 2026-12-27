/**
 * Spend's story with four logins (issues #1605 and #1606): the fleet's own runs, whose plan's runs are on two logins of one provider, and
 * some of which the credit that comes with a plan paid for. Every number is made up.
 */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loginsFixture } from "./logins-fixture.mjs";
import { fleetPayload, fleetRecords } from "./spend-fleet.mjs";

const DAY = 86_400_000;
/** The fleet's records, every plan run on a login: each fifth on the credit of the first, each third on the second login. */
export function loginRecords() {
  let n = 0;
  return fleetRecords().map((r) => {
    if (r.provider !== "anthropic") return r;
    n += 1;
    const own = n % 3 === 0, id = own ? "claude-own" : "claude-team", host = own ? "mini2" : "mini1", logins = [{ provider: "anthropic", id, why: own ? "automation" : "default" }];
    if (n % 5 !== 0) return { ...r, host, logins };
    const { costNotional: _c, ...tokens } = r.tokens, { notionalProviders: _n, ...rest } = r;
    const settledMicros = Math.round(tokens.cost * 1e6);
    return { ...rest, host, logins, tokens, dollars: null, planCredit: { login: id, start: NOW - 20 * DAY, end: NOW + 10 * DAY, reservedMicros: 4_000_000, settledMicros, basis: "metered" } };
  });
}
/** What `drawSpend` takes for that story: `change` alters the published status first, as in `loginsFixture`. */
export async function loginSpend({ view = "spend", role = "operator", change = () => {}, records = loginRecords(), ...more } = {}) {
  const { status, text } = loginsFixture(NOW, change);
  return { role, plans: status, loginText: text, payload: await fleetPayload(view, { role, records }), ...more };
}
