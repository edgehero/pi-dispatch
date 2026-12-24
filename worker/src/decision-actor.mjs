/**
 * Who a decided request may say decided it, as its readers accept it: the approval store (`exposed`) and the run history
 * (`approvalRecordOf`). `council` (issue #1240) is a project's council, its id the council's own digest. Both stores refuse it at
 * their door (`decide`, `answer`), and their `settle` alone writes it, in the one step a council that decides has (issue #1241).
 */
export const DECISION_ACTOR_KINDS = Object.freeze(["forge", "operator", "panel", "system", "council"]);
/** A decision's actor as a reader accepts it, beside that reader's own rule for an id: a known kind, a council by its 64-hex id. */
export const readableActor = (kind, id) => DECISION_ACTOR_KINDS.includes(kind) && (kind !== "council" || /^[0-9a-f]{64}$/.test(id ?? ""));
