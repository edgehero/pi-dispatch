A trigger's grant of automatic merging (#834), in shadow mode: what it allows, what it never allows, what the branch must require, and the person-only preview that writes it.

**How a person uses it.**
- **Automatic merging**: the mode (shadow), whether its runs qualify (cron, task from the file), its paths, file and line limits, the review flow, and the merge identity that stays on the host. Edit the grant and Withdraw it, both previewed.
- **Grant it**: the triggers file diff and a danger preview. A person only: no tool can write it, and nothing in a repository can.
- **Never merged, whatever the paths say**: the floor.
- **What the branch must require**, as doctor read it back, and a warning for another repository whose main requires no approving review, where a grant is refused.
- **Turning shadow off** waits for #834's decision 4 and is not offered.

**Panels.** `p-trigger-merge`, `p-trigger-merge-edit`, `p-trigger-merge-floor`, `p-trigger-merge-branch`, `p-trigger-merge-off`.

**The server provides.** The trigger's `run.autoMerge`, whether its kind qualifies, doctor's read-back of the branch's protection, the merge identity's presence on the host (never its secret), and the preview's diff and ticket.

**Who sees what.** Operators see Edit and Withdraw. Viewers read the grant and its floor. An agent token reads the grant and cannot set it (`TOOL_PROOF_FIELDS`, a person-only mark).

**Why it works this way.** A job's token can merge wherever the branch lets the worker merge, so merging needs something a job never holds: one approving review that only the host's merge identity gives, from deterministic worker code. No model approves anything; the person who wrote the grant is accountable for its rule.

**Assumed until decided** (#834's decisions, with its recommendations):
1. Only `cron` jobs with a task from the file qualify.
2. Manifests and lockfiles are on the floor, so dependency bumps never qualify.
3. A separate merge identity on the host, which no job holds, gives the one approving review.
4. Shadow mode first; turning it off waits for the bar decision 4 sets, so the card offers no way to do it.

Nothing here is built, and nothing changes until #834 amends `CONST-MERGE-NEVER-AUTOMATIC`.

**Fixture note.** Trigger 8, its task, paths and limits are #834's example. acme/web's protection, acme/api's 0 approvals (as #834 found for this repository's own main), ops and the date are sample data.
