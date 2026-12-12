/**
 * Issue #1409: the thinking level a job asks pi for, and what the runner records of it.
 *
 * Two inputs, never both (config.mjs refuses that): a managed fork's PI_THINKING_LEVEL, a person's choice for one frozen
 * model that `assertThinkingLevel` (fork.mjs) refuses a model for, and a trigger's PI_RUN_THINKING_LEVEL, a REQUEST that
 * pi's `createAgentSession` clamps to the model this attempt runs (`clampThinkingLevel` at the pin: the level itself where
 * the model has it, else the nearest above, else the nearest below, and `off` for a model without reasoning). So each
 * model a fallback list reaches runs at its own nearest level, and the exit line says which level ran.
 */

/** The level this job asks pi for: a fork's chosen one, else its trigger's, else null (pi's own default, as before). */
export function requestedThinkingLevel(cfg) {
	return cfg?.thinkingLevel ?? cfg?.runThinkingLevel ?? null;
}

/**
 * The level a resumed transcript holds, or null when it holds no level entry. pi restores that entry when no level is
 * passed, and records none of its own on such a transcript when one is (createAgentSession appends a level only to a
 * fresh session or to one with no entry), so this is what `recordRunThinkingLevel` compares against.
 */
export function transcriptThinkingLevel(sessionManager) {
	if (!sessionManager.getBranch().some((entry) => entry.type === "thinking_level_change")) return null;
	return sessionManager.buildSessionContext().thinkingLevel;
}

/**
 * A trigger's level on a resumed transcript: pi runs it but does not write it down, so the transcript would go on saying
 * the earlier level, and the next resume, the live transcript and a later fork of this run would read the wrong one.
 * Appended only when it differs from the entry the transcript holds (`before`), so a run at the same level adds nothing.
 * Returns whether it appended. A fork records its own settings (fork.mjs `recordForkSettings`).
 */
export function recordRunThinkingLevel(sessionManager, { before, effective }) {
	if (before === null || before === undefined || before === effective) return false;
	sessionManager.appendThinkingLevelChange(effective);
	return true;
}

/** The exit line's `thinkingLevel` (the level the session started at), only on a job that asked for one, so every other line is byte-identical. */
export function thinkingExitField(requested, effective) {
	return requested !== null && typeof effective === "string" ? { thinkingLevel: effective } : {};
}
