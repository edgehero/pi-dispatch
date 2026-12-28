// A roadmap put in Valkey as a deployment has it, by the store itself, so no test makes up the shape of the record it reads (issue #1674: two readers looked for the lanes at the
// record's top, and every test of theirs wrote them there).
import { makeRoadmapStore } from "../../src/roadmap-store.mjs";
import { emptyRoadmap } from "../../src/roadmap-plan.mjs";

export async function storeRoadmap(redis, project, { lanes = {}, ...more }, now = Date.now()) {
	const store = makeRoadmapStore({ redis, audit: { append() {} } });
	const base = emptyRoadmap(project);
	const got = await store.write(project, { roadmap: { ...base, ...more, lanes: { ...base.lanes, ...lanes } }, expectedId: (await store.current(project))?.id ?? null, writer: { kind: "roadmap-job", jobId: "test" }, row: { outcome: "applied" }, now });
	if (got.outcome !== "applied") throw new Error(`the roadmap was not stored: ${got.outcome}`);
}
