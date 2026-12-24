/**
 * A `node:test` reporter that writes, for every test file of one `node --test` run, how many tests the file RAN and how
 * many of their results ARRIVED (issues #266 and #1589). `test-count-check.mjs` reads it and says what a difference means.
 *
 * `node --test` runs each file in a child process that sends its results over its stdout. As it ends, the child also sends
 * its own total (`test:summary`, with the file's name): counted where the tests ran, so a result frame lost on the way is
 * in that total and is not among the results. The parent hands on a file's results whole and in one piece, with the
 * file's total after them, so what arrived since the last total is this file's. A test's own `file` is not used for it: a
 * test a helper declares names the helper.
 *
 * One JSON line per file, `{ file, ran, arrived }`, then `{ end: true, files, tests }`, where `tests` is the run's own total,
 * which holds only what arrived. A run that died leaves no end line. The file it is written to is this reporter's
 * `--test-reporter-destination`, outside the suite's `$TMPDIR`, which issue #351's count watches.
 */
export default async function* testCounts(source) {
	let arrived = 0;
	let files = 0;
	for await (const { type, data } of source) {
		if (type === "test:pass" || type === "test:fail") {
			if (data.details?.type !== "suite") arrived++; // a `describe` is no test, in the runner's own count too
			continue;
		}
		if (type !== "test:summary") continue;
		if (typeof data.file === "string") {
			files++;
			yield `${JSON.stringify({ file: data.file, ran: data.counts.tests, arrived })}\n`;
			arrived = 0;
		} else yield `${JSON.stringify({ end: true, files, tests: data.counts.tests })}\n`;
	}
}
