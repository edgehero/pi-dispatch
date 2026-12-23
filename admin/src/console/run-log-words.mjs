/**
 * The raw log's words and address (issue #1360, `INT-CONSOLE-RUN-LOG`), for the page that offers it, the route that serves it
 * and the script that asks. A module with no import, so the browser's copy and the page's cannot drift.
 */

/** Where a run's captured log is read. An operator's route alone: `run-log-api.mjs`. */
export const RUN_LOG_PATH = "/api/run-log";

/** The address of `id`'s log, the id percent-encoded. */
export const runLogHref = (id) => `${RUN_LOG_PATH}?id=${encodeURIComponent(id)}`;

/** How many of a log's last lines are read, as `/dispatch logs` reads without a number. */
export const RUN_LOG_LINES = 200;

export const RUN_LOG_WORDS = Object.freeze({
  title: "Raw log",
  button: `Read its last ${RUN_LOG_LINES} lines`,
  // What a reader must know before they open it: whose words are in it, and that nothing vouches for it.
  holds: "It may hold issue text, what people wrote and what its tools printed. This deployment's own keys and known token shapes are blanked out. A secret that only the job held can still stand in it.",
  none: "This machine holds no captured log of this run. A worker writes one only where its machine captures them (the setting PI_CAPTURE_JOB_LOGS, off by default), and it goes with the run history.",
  unread: "Whether this machine holds its raw log could not be read; its folder did not answer.",
});
