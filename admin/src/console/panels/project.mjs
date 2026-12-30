/** What a page of a project says of it beside its own panels: why a count in line is a floor. */
import { waitingFloor } from "./common.mjs";

/**
 * Why the project's in-line count is a floor, from the marks its view carries (issue #1037, `inLineMarks`: the
 * waiting read's own), in the words every reader of the waiting set shares; null over a read that is whole.
 */
export const inLineFloor = (runs) => (runs?.inLineMarks !== null && typeof runs?.inLineMarks === "object" ? waitingFloor({ rows: [], ...runs.inLineMarks }) : null);
