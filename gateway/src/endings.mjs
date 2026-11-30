/** What the control store's refusals tell a browser terminal: one rule for an attached session and for its admission. */

// A store that could not be read, or answered with nothing that parses, is no evidence anyone revoked the operator.
const STORE_UNANSWERED = Object.freeze(["control-unavailable", "control-invalid", "intent-invalid"]);
// Four words say more exactly than a revocation how an attachment ended.
const PASSED = Object.freeze(["window-lost", "watch-disabled", "watch-removed", "driver-ended"]);
// The stored reason the store answers for an intent the console revoked because its shell is no longer registered
// (issue #1129). Every kind of answer passes it before the deadline: the sign-in is fine, so it is no session end.
const STORED = Object.freeze(["shell-unregistered"]);
// Two endings say what became of the shell, so they hold for every attachment to it: the console revokes a lost shell's
// watchers with its driver, and the runtime confirms a stopped container to whichever attachment asks.
const OF_THE_SHELL = Object.freeze(["shell-unregistered", "sandbox-ended"]);
// One says what became of this gateway process, so it holds for every attachment on it: stopping the gateway ends its
// sessions in the order they began, a driver before its watches, and those would read that the driver left.
const OF_THIS_PROCESS = Object.freeze(["gateway-stopped"]);

/**
 * Which words each kind of answer passes through, and what any other word ends as. A renewal (`renewAttachment`, at the
 * upgrade, while a watch waits for its roster and in a session) passes the four and reads every other word as the
 * store's refusal of this authority, as it always has. An answer that starts a session (`startDriver`, `readyWatch`)
 * also answers words no renewal does, such as `roster-unseen`, that say nothing of the console, so any other word is
 * unconfirmed authority there. A driver's control passes none of the four: its `driver-ended` says the room is gone,
 * and the driver's own page would read that as another driver leaving. The shell's stored reason passes for all three.
 */
export const GATEWAY_ANSWERS = Object.freeze({
	renewal: Object.freeze({ passed: PASSED, other: "session-ended" }),
	start: Object.freeze({ passed: PASSED, other: "authorization-unavailable" }),
	control: Object.freeze({ passed: Object.freeze([]), other: "authorization-unavailable" }),
});

/**
 * The ending for a store refusal (issues #1039, #1048, #1123). `lapsed` says whether it was read at or after the
 * gateway's own deadline for that authority. The store says `authorization-expired` of a revoked operator and of a
 * lease that ran out alike, and that deadline is never later than the store's expiry, so a refusal read before it is
 * the store's word (`authorization-expired` is the console's revocation, `session-ended`; the shell's stored reason is
 * itself, issue #1129), and one read at or after it is the lapse, `authorization-unavailable`, whatever its word.
 */
export function endingFor(refused, lapsed, answer = GATEWAY_ANSWERS.renewal) {
	if (lapsed || STORE_UNANSWERED.includes(refused)) return "authorization-unavailable";
	if (refused === "authorization-expired") return "session-ended";
	if (STORED.includes(refused)) return refused;
	return answer.passed.includes(refused) ? refused : answer.other;
}

/**
 * The ending of a watch that its driver's end stops on the driver's own gateway process (issue #1132). A watch ends
 * with its driver, `driver-ended`, unless the driver's ending is about the shell or about this gateway process: the
 * watch's own renewal or inspection reads a shell's word too, and the watch's own gateway stopped with the driver's,
 * so it says the same whichever gets there first. Before, it said "The driver disconnected" whenever the driver's came
 * first, and always when the gateway stopped.
 */
export function watchEndingFor(driverEnding) {
	return OF_THE_SHELL.includes(driverEnding) || OF_THIS_PROCESS.includes(driverEnding) ? driverEnding : "driver-ended";
}
