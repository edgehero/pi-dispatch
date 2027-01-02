/**
 * doctor's lines for the commands that write a roadmap (issue #1848, `REQ-ROADMAP-COMMAND`): each schedule whose command its project
 * does not name runs and is refused, free, every time (`roadmap-command-not-allowed`), so doctor says it before the first one. Facts of
 * the two files alone; that the command is there, and is the deployment's own, only its job can tell.
 */
import { ROADMAP_COMMAND_RE, commandNameOf, roadmapTakesCommand } from "./projects.mjs";

/** The schedules that keep a roadmap with a command, as `{ label, project, command }`. */
export const roadmapCommandsOf = (triggers, labelOf) => triggers.flatMap((t, index) => (t.on.type === "cron" && t.run.roadmap !== undefined && t.run.command !== undefined ? [{ label: labelOf(t, index), project: t.run.roadmap.project, command: t.run.command }] : []));

/** One line for each, or none where `projects` is null: the file did not load, which its own line says. */
export function roadmapCommandChecks({ commands, projects }) {
	if (projects === null) return [];
	return commands.map(({ label, project, command }) => {
		const name = commandNameOf(command);
		const entry = projects.find((p) => p.id === project);
		if (roadmapTakesCommand(entry?.roadmap, command)) return { ok: true, label: `${label}: the command "${name}" writes the roadmap of ${project}` };
		return { ok: false, warn: true, label: `${label}: every run is refused before it starts: ${entry === undefined ? `projects.json has no project ${project}` : `${project} does not let the command "${name}" write its roadmap`}`, fix: `${ROADMAP_COMMAND_RE.test(name) ? "" : `give the command a name of letters, digits, ".", "_" and "-" that starts with a letter or a digit, as projects.json takes no other; then `}add "command": "${ROADMAP_COMMAND_RE.test(name) ? name : "<its name>"}" to the roadmap of ${project} in projects.json, or have the schedule run a flow` };
	});
}
