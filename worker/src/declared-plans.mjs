/**
 * The subscription plans this machine's file declares (`PI_SUBSCRIPTIONS_FILE`), as the reports that price a run read them: the metrics
 * file (issue #1312) and the week's record (issue #1572). `{ subscriptions, unread, pricing? }`: no file is no plan, and one that does not
 * read is `unread`, never no plan.
 *
 * `loadPricing()` answers the price tables. The caller hands it, and this file names no pricing module: that one loads pi's model libraries,
 * which the console's readers must not reach.
 */
import { readFileSync } from "node:fs";

/** The declared plans, and the rate tables only where there is a plan to price: loading them costs more than the rest. */
export async function declaredPlans(path, { loadPricing }) {
	let text;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		return { subscriptions: [], unread: error?.code !== "ENOENT" };
	}
	try {
		const { parseSubscriptions } = await import("./subscriptions.mjs");
		const { subscriptions } = parseSubscriptions(text, path);
		return { subscriptions, unread: false, ...(subscriptions.length > 0 ? { pricing: await loadPricing() } : {}) };
	} catch {
		return { subscriptions: [], unread: true };
	}
}
