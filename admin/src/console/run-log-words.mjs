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
  holds: "It may hold issue text, what people wrote and what its tools printed. The keys and passwords this console finds in the deployment's settings (.env) and known token shapes are blanked out. A secret that only the job held can still stand in it.",
  // Said with the log itself where no settings file was there to read.
  keysUnknown: "This console found no settings file (.env) of this deployment on this machine, so it does not know the deployment's keys: they may stand in this log.",
  none: "This machine holds no captured log of this run. A worker writes one only where its machine captures them (the setting PI_CAPTURE_JOB_LOGS, off by default), and it goes with the run history.",
  unread: "Whether this machine holds its raw log could not be read; its folder did not answer.",
});

/** How much of the log an answer holds: `tail` where earlier lines were left out, `altered` where something in it was blanked out or cut, else `whole`. */
export const runLogExtent = ({ cut, more, blanked, shortened }) => (cut || more ? "tail" : blanked || shortened ? "altered" : "whole");

/** What the page says of an answer, beside it: never that it is all of the log where a part of it is not there. */
export function runLogSaid(read) {
  const extent = runLogExtent(read);
  return [
    extent === "tail" ? "Its last lines. Earlier ones are left out." : extent === "whole" ? "All of it." : "From its first line, but not every character.",
    read.blanked ? "What looks like a secret reads [redacted]." : null,
    read.shortened ? "A long line is cut, and says so." : null,
    read.keysKnown === false ? RUN_LOG_WORDS.keysUnknown : null,
  ].filter((sentence) => sentence !== null).join(" ");
}
