/**
 * What changed just before several runs stopped (issue #1580): the writes in this console's audit log between the last run that got through
 * and the first that stopped, those that set, upgraded or edited something a job depends on. An operator's read alone. A change made
 * by hand in a file is in no log, and the page says so.
 */
/** Every kind of write the console makes: whether it sets, upgrades or edits something that a job needs to start and run. One without a mark is shown. */
const kinds = (text) => text.split(/\s+/).filter(Boolean);
export const FAULT_CHANGE_KINDS = Object.freeze({
  yes: Object.freeze(kinds(`
    trigger-add trigger-edit trigger-delete trigger-off trigger-on trigger-run-set trigger-put-back trigger-arm main-set triggers-copy triggers-put-back answer-rule-set watch-set watch-rule-set watch-source-set dispatcher-set
    setting-set setting-unset host-env-set host-env-unset host-setting-set host-setting-unset project-add project-edit project-delete project-bundle-set project-bundle-unset
    secret-profile-add secret-profile-remove secret-bundle-add secret-bundle-remove host-secret-add host-secret-replace host-webhook-secret setup-provider-key setup-provider-key-replace host-auth-login host-auth-logout host-mcp-login host-mcp-logout host-agent-login host-agent-logout
    host-auth-add host-auth-edit host-auth-remove host-auth-default host-auth-next host-auth-credit host-auth-credit-count host-auth-credit-stop host-auth-extra host-auth-extra-stop host-auth-link host-auth-unlink login-choose login-group plan-credit-use
    github-app-write github-app-installation github-app-share github-app-end package-canary package-adopt package-undo model-role-edit model-pool-edit model-agent-edit starter-apply starter-undo starter-upgrade starter-rollback
    sandbox-prepare sandbox-pin sandbox-host-set project-any-site egress-allow egress-block egress-remove egress-answer todo-site egress-start host-proxy-reload host-proxy-rules setup-egress-start valkey-listen setup-talk-github setup-talk-apply setup-talk-undo setup-ready-again
    host-restart host-leftover-remove host-import-pi host-upgrade host-pi-update host-canary host-restore host-rename host-name host-retire host-image-pull host-image-adopt host-disk-clean
    setup-worker-install setup-worker-start setup-worker-stop setup-worker-restart setup-worker-uninstall setup-receiver-install setup-receiver-start setup-receiver-stop setup-receiver-restart setup-receiver-uninstall receiver-restart
    fleet-upgrade-start fleet-upgrade-stop fleet-upgrade-go-on fleet-upgrade-end fleet-upgrade-back fleet-upgrade-rerun
    host-global-write host-endpoint-set host-forge-connect host-key-send host-own-password host-join-drop integration-add integration-remove mcp-server-add setting-everywhere`)),
  no: Object.freeze(kinds(`
    run-enqueue cancel-active cancel-held held-cancel-all cancel-queued start-now held-change cooldown-clear failed-retry failed-remove failed-retry-all failed-remove-all run-fork trigger-fire roadmap-update-now run-rerun
    parked-answer question-answer todo-report todo-tick todo-hold todo-release question-withdraw approval-end answer-withdraw council-take-over steer steer-withdraw change-approve change-take-back fleet-pause fleet-resume
    fleet-resume-deployment queue-pause queue-resume resident-pause resident-resume resident-restart resident-message resident-message-withdraw artifact-pin artifact-unpin request-pass model-pool-check dispatcher-pause dispatcher-resume
    workflow-pause workflow-resume workflow-cancel dispatcher-start-mark dispatcher-start-on dispatcher-start-off dispatcher-starts-stop dispatcher-starts-resume dispatcher-proposal-dismiss merge-gate-stop merge-gate-resume roadmap-move roadmap-add roadmap-make roadmap-pin roadmap-unpin roadmap-apply roadmap-dismiss roadmap-view roadmap-drive-on
    roadmap-drive-off roadmap-drive-stop roadmap-drive-resume list-add list-edit list-delete list-move list-pin list-unpin project-view-set project-view-delete project-view-default project-view-propose project-view-adopt
    project-view-dismiss project-view-repository task-create task-add task-give task-given-away task-start start-elsewhere start-other-model task-tell plan-create plan-close plan-task-again task-draft task-draft-stop plan-draft plan-draft-stop steps-draft steps-draft-stop folder-task-create folder-task-again folder-task-apply folder-task-put-back folder-task-drop parts-draft parts-draft-stop
    pause-windows-set trigger-name pause-window-add pause-window-edit pause-window-delete limit-add limit-edit limit-delete roadmap-settings council-settings council-undo council-mandate council-notes council-narrow
    council-decide-on council-decide-off envelope-set priorities-set allocation-revert board-freeze board-unfreeze board-clear board-revert board-adopt zero-touch-group zero-touch-name zero-touch-instruction zero-touch-undo
    zero-touch-draft zero-touch-draft-stop zero-touch-settings zero-touch-settle sandbox-end device-remove sessions-end-all resident-add resident-edit resident-delete main-test main-let-go merge-floor-add merge-grant-person learned-later fleet-chat-declare merge-grant-on merge-grant-shadow envelope-rebase health-set task-end follow-up-stop
    follow-up-resume notify-off notify-on agent-grant-set agent-grant-stop settled-drop settled-project-drop settled-rule-change decision-answer decision-undo goal-make goal-change goal-help goal-reached goal-end goal-task goal-place goal-unmake goals-organise goals-organise-stop goals-keep goals-leave goals-undo goals-may part-mark question-keep question-free todo-photo task-picture week-photo subscription-login-cancel setup-console-install setup-console-start fault-try fault-go-on finish-set answer-draft-drop standing-answer-add knowledge-adopt knowledge-dismiss
    knowledge-reconfirm setup-talk-say setup-doctor setup-viewer-add setup-viewer-withdraw setup-viewer-revoke host-doctor host-backup host-log-read host-venue-check host-agent-try host-metrics-timer host-retire-gone host-join-line host-jobs-move host-image-list dollar-counter-restore
    portfolio-manager-setup split-remove plan-save plan-remove model-checks-save trigger-fire-elsewhere resident-log-read host-auth-usage host-auth-trial github-app-create github-app-callback console-restart change-applied
    change-taken-back host-settings-read host-global-read host-bundle-try host-updates-look`)),
});
const NOT = new Set(FAULT_CHANGE_KINDS.no);
export const FAULT_CHANGES_SHOWN = 6;
const DAY_MS = 24 * 3600_000;
const PAGES = 4, PER_PAGE = 499;

/** `read({ limit, before, positions })` is the log's own (`readConsoleAudit`), the newest first. */
export async function faultChangesOf({ read, fault }) {
  const from = fault.goodAt ?? fault.since - DAY_MS;
  const rows = [];
  const answer = (more) => ({ rows: rows.slice(0, FAULT_CHANGES_SHOWN), more: more || rows.length > FAULT_CHANGES_SHOWN });
  let before = null;
  try {
    for (let page = 0; page < PAGES; page++) {
      const got = await read({ limit: PER_PAGE, before, positions: true });
      if (!Array.isArray(got?.rows) || typeof got.unreadable === "string") return { unread: true };
      for (const entry of got.rows) {
        const at = Date.parse(entry?.at ?? "");
        if (at < from) return answer(false);
        // A write has two rows, what was asked and that it landed.
        if (!(at <= fault.since) || entry.action !== "write-applied" || typeof entry.kind !== "string" || NOT.has(entry.kind)) continue;
        rows.push({ at, what: `${entry.kind.charAt(0).toUpperCase()}${entry.kind.slice(1).replaceAll("-", " ")}${typeof entry.target === "string" && entry.target !== "" ? ` ${entry.target}` : ""}`.slice(0, 160), who: typeof entry.actor?.name === "string" ? entry.actor.name : null });
      }
      if (got.rows.length < PER_PAGE) return answer(false);
      before = got.positions?.at(-1) ?? null;
      if (before === null) return answer(true);
    }
    return answer(true);
  } catch { return { unread: true }; }
}
