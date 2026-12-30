/** How the hours of a rule read, the same in a preview and on a page: a pause window's, and a login group's (issue #1778). */
const SHORT = Object.freeze({ mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" });
/** A window's hours as a setting says them: `20:00 to 04:00`, with its days and its zone where they are not every day and UTC. */
export const windowText = (w) => `${w.from} to ${w.to}${Array.isArray(w.days) && w.days.length > 0 && w.days.length < 7 ? ` on ${w.days.map((d) => SHORT[d] ?? d).join(", ")}` : ""}${w.tz === undefined || w.tz === "UTC" ? "" : `, ${w.tz}`}`;
