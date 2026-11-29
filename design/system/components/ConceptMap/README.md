A guide card, not a console screen: one picture of how the pieces fit, read left to right.

**How a person uses it.**
- **What starts work.** Triggers (cron, label, comment, issue and pull request rules, written by hand), the CLI, and the watch rules (#735) and proposed dispatchers (only the latter are drawn dashed).
- **Queue and host.** The queue holds a job until a slot is free. A worker on a host takes it after the caps are checked, and a venue runs it in one container.
- **The run.** It becomes a run with a record, and ends completed, failed, refused or parked, or waits for approval of a named action (#649).
- **Where a person steps in.** Each outcome points at what a person does next: steer or cancel while it runs, merge the pull request (always theirs), open the sandbox, re-run, answer the question, send a drafted answer (#772, proposed), decide an approval (#649).
- **What is counted.** Spend against caps, reserved before any model call, and touches (Zero touch, #770, proposed).
- **Beside the jobs.** A resident (#1136, planned): an operator's own code in one long-running container, which its worker supervises outside the slots. It will read its own copy of the lifecycle feed of job starts and ends, which each host writes today, and may share exchange folders with one partner that holds the other kind of credential.
- **The legend** says what solid, dashed blue, dashed grey, dashed yellow, a violet edge and a tint mean. Every planned or proposed box also says so in words, with its issue.
- **On a phone** the map becomes the same content as a list, in the same six groups.

**Panels.** `p-cm-map`.

**Fixture note.** No sample data: the map names kinds of things, not runs.
