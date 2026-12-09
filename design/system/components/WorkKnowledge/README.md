Project > Knowledge: standing answers with their sources, the ones to re-confirm, and notes pi proposes from an attempt.

**Planned (#1317).** Not built. Drawn in the one layout #1352 decided on 9 Dec.

**How a person uses it.**
- **Standing answers**: question, answer, source, how often used; a mark when its source changed.
- **Proposed by pi**: a note from an attempt with its source; Adopt, Edit then adopt, Dismiss.
- **To re-confirm**: answers whose source changed or whose review date passed (`reviewAfterDays`); Re-confirm or Edit. A stale answer is held back from drafts and the council.

**Panels.** `p-wk-answers`, `p-wk-proposed`, `p-wk-reconfirm`.

**The server provides.** Standing answers and their sources at the default branch, proposals from attempts, use counts (#1317).

**Why it works this way.** Answers that name their source can go stale visibly, so jobs are never told something the repository no longer says.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
