/**
 * What the console reads and writes of residents (issue #1136, `INT-CONSOLE-STATE-API` "Residents and the lifecycle
 * feed", `INT-CONSOLE-AUDIT-LOG` "Residents"), through the worker's own code and nothing else: the console never parses
 * a resident's Valkey keys, its records or its feed copy a second way. One subpath, `@edgehero/pi-dispatch/resident-view`.
 *
 *   Valkey, from any host        `readResidents` (status, pause, lease, segments and a model side's day spend),
 *                                `readResidentPauses` (the row a resume compares), `setResidentPaused` and
 *                                `clearResidentPaused` (a person's pause, and a resume that clears only the row shown),
 *                                `askResidentRestart` and `readResidentRestart` (a person's restart, issue #1191)
 *                                and `askResidentNewLimit` and `readResidentNewLimit` (a new limit after a crash, issue #1906)
 *                                `readResidentAuditHosts` and `readResidentAuditCopy`, every machine's copied audit rows
 *                                (issue #1382)
 *   this host's files            `readResidentAuditRows` (the resident audit file) and `readResidentFeedCopy` (its
 *                                filtered feed copy), each bounded, newest first
 *   the closed words             the states, the pause kinds, the segment reasons and bases, the refusal reasons and the
 *                                audit events, so every surface judges one list, and the age past which a status row is
 *                                what its worker last said (`RESIDENT_STATUS_STALE_MS`)
 *   the egress facts in words    `residentEgressLostText`, the sentence doctor and the CLI say of a status row's
 *                                `egress.lost` too (issue #1152), and `RESIDENT_EGRESS_UNREAD_TEXT`, theirs of its
 *                                `egressUnread` (issue #1158)
 *   where it runs elsewhere      `residentElsewhereOf`, from the lease `readResidents` gives, the rule doctor and the CLI
 *                                judge by too (issue #1153)
 *   a day lost to a crash        `residentDayCrashed` and its words, the rule `resident list` and doctor say it by (issue
 *                                #1889)
 *   the name rule                `residentNameProblem`, so a page refuses a name before any read
 *   its pages on this host       `readResidentPagesManifest`, the store's manifest of a resident's pages, bounded and
 *                                validated (issue #1162)
 *   its living page              `readResidentPage` (Valkey, judged again) and `residentPageItemOf`, an item cell's
 *                                repository, which the card links only where the entry reads it (issue #1164)
 *   its page's questions         `residentPageQuestions`, each question block as its record asks it (issue #1166)
 *   its item reads               `readResidentReadsThisHour`, the hour's count of the items its worker read for it, and
 *                                its bound, `RESIDENT_READS_HOUR_MAX` (issue #1263)
 */

export { RESIDENT_NAME_RE, residentNameProblem } from "./container-names.mjs";
export { RESIDENT_REFUSAL_REASONS, residentEntryDigest } from "./residents.mjs";
export { RESIDENT_AUDIT_EVENTS, RESIDENT_HOLD_BASES, RESIDENT_LOG_CAP_BYTES, RESIDENT_LOG_LINES_SHOWN, RESIDENT_LOG_TAIL_BYTES, RESIDENT_SEGMENT_REASONS, listResidentLogs, readResidentAuditRows, readResidentLogTail } from "./resident-records.mjs";
export { RESIDENT_AUDIT_COPY_DAYS, RESIDENT_AUDIT_COPY_ROWS_MAX, readResidentAuditCopy, readResidentAuditHosts } from "./resident-audit-copy.mjs";
export { RESIDENT_DAY_CRASHED_TEXT, residentDayCrashed, residentDayGiven, residentDayLimit } from "./resident-segments.mjs";
export { readResidentFeedCopy } from "./resident-feed-filter.mjs";
export { FLEET_CHAT_PAUSE_BY, RESIDENT_EGRESS_UNREAD_TEXT, RESIDENT_PAUSE_KINDS, RESIDENT_RESTART_TTL_MS, RESIDENT_SEGMENTS_MAX, RESIDENT_STATES, RESIDENT_STATUS_STALE_MS, askResidentNewLimit, askResidentRestart, clearResidentPaused, parsePausedRow, readResidentPage, readResidentNewLimit, readResidentPauses, readResidentRestart, readResidents, residentEgressLostText, residentPauseKindWords, residentPauseWords, residentElsewhereOf, setResidentPaused } from "./resident-state.mjs";
export { readResidentPagesManifest } from "./resident-pages.mjs";
export { RESIDENT_ITEMS_SHOWN, readResidentItemFiles } from "./resident-forge-read.mjs";
export { RESIDENT_PAGE_BLOCKS, RESIDENT_PAGE_CAPS, RESIDENT_PAGE_MAX_BYTES, RESIDENT_PAGE_QUESTION_BYTES, RESIDENT_PAGE_QUESTIONS_MAX, RESIDENT_PAGE_REFUSALS, RESIDENT_PAGE_TONES, RESIDENT_PAGE_VERSION, residentPageItemOf, residentPageQuestions } from "./resident-page.mjs";
export { RESIDENT_READS_HOUR_MAX, readResidentReadsThisHour } from "./resident-messages.mjs";
