/**
 * What a comment means while the forge's comment automation is switched off (issue #1359): it goes on with what was begun and
 * starts nothing. The owner's rule is that work already begun goes on as if nothing changed, and a comment is how a person
 * talks to it: a message to a run that takes them, the answer to a question it asked before it ended.
 *
 * So the forge's own comment route decides, as it does while the automation is on: who may speak, what the phrase is, which
 * comment may steer (issue #646), which phrase-free reply a marked issue takes (issue #625). Only its meaning is narrowed here.
 * What it would queue is a REPLY (`parkedReply`) and never a start: the worker binds it to an open question on the item, or
 * gives it to a run that really waits there, and refuses it before any spend where neither is so. A live run's inbox takes a
 * message before that, and the job kept behind such a message (`fallbackJobOf`) is this same reply.
 *
 * One reply is enough however many sandboxes the automation would race, and a date in the comment is dropped with the start
 * it would have moved.
 */

/** `route(group)` as the filter's comment route decides it, or, where the forge's comment automation is off, as a reply alone. */
export function routeCommentOrAnswer(group, route) {
	const off = group?.answers;
	if (!off || group.comment) return route(group);
	const asked = route({ ...group, comment: off });
	return asked.enqueue ? { ...asked, parkedReply: true, replicas: undefined, deferredStart: undefined } : asked;
}
