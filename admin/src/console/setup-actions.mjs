/** Registration metadata stays separate from private host plans; all effects use the common audited pipeline. */
import { SETUP_ACTION_NAMES, isSetupKeyAction } from "../setup-actions.mjs";
import { diffHtmlOf } from "./confirm-view.mjs";

export const SETUP_HTTP_ACTIONS = SETUP_ACTION_NAMES.map(name => ({
  name, kind: name, paid: false, bulk: false, needs: ["setup"],
  async preview(body, ctx) {
    const params = isSetupKeyAction(name) ? { provider: body.provider, value: body.value } : name.startsWith("setup-viewer-") ? { name: body.name } : {};
    if (isSetupKeyAction(name)) body.value = undefined;
    // Issue #1365: an install shows the service file it writes, an uninstall the one it takes away, whole.
    const { unit, ...got } = await ctx.a.setup.preview(name, params, { session: ctx.session, signal: ctx.signal });
    return unit ? { ...got, diff: diffHtmlOf(unit.gone ? unit.text : "", unit.gone ? "" : unit.text, { file: unit.path }) } : got;
  },
  apply(entry, ctx) { return ctx.a.setup.apply(name, entry, { session: ctx.session }); },
}));
const stopping = name => /-(?:stop|restart|uninstall)$/.test(name);
const inverse = (name, out, result) => {
  if (name === "setup-viewer-add") return result?.invitation ? { action: "setup-viewer-withdraw", body: { name: result.invitation.name } } : null;
  if (/^setup-(?:worker|receiver)-uninstall$/.test(name)) return { action: name.replace(/-uninstall$/, "-install"), body: {} };
  if (name.match(/^setup-(worker|receiver)-(install|start)$/)) return { action: name.replace(/-(install|start)$/, "-stop"), body: {} };
  return null;
};
const undo = name => /-uninstall$/.test(name) ? "Install it again through a fresh confirmation, which writes the same service file. A job it interrupts is not undone, nor what it spent."
  : name === "setup-viewer-add" ? "Take the invitation back on Access while nobody opened it. After that, Revoke lets the person no longer in."
  : name === "setup-viewer-withdraw" ? "Invite the person again: a link that was taken back never works again."
  : name.match(/^setup-(worker|receiver)-(install|start)$/) ? "Preview Stop separately. SIGTERM can interrupt work, including a job admitted after this preview; stopping does not undo spending or remove the unit."
  : isSetupKeyAction(name) ? "No previous credential is retained. Restore a key through a separately confirmed Add or Replace if needed; provider-side revocation is separate. Restarting a worker is a separate confirmed action."
  : name === "setup-egress-start" ? "Use the host terminal to stop the proxy after its workers and attached jobs are stopped; this page cannot prove a destructive stop is safe."
  : name === "setup-doctor" ? "Run doctor again for a newer observation. Its published checks expire; no configuration was changed."
  : name === "setup-viewer-revoke" ? "A new invitation lets the person in again."
  : "Use the corresponding terminal service command after reviewing the interruption and current workload. Money already spent cannot be undone.";
export const SETUP_WRITE_RULES = Object.fromEntries(SETUP_ACTION_NAMES.map(name => [name, {
  fields: isSetupKeyAction(name) ? ["provider", "value"] : name.startsWith("setup-viewer-") ? ["name"] : [],
  danger: stopping(name) || name === "setup-viewer-revoke" || name === "setup-provider-key-replace", atConfirm: name === "setup-viewer-add",
  undo: () => name.match(/^setup-(worker|receiver)-(install|start)$/) ? { bar: undo(name), after: "Use Stop through a fresh confirmation. SIGTERM can interrupt in-flight or newly admitted work; stopping does not undo spending or remove the unit." } : undo(name), inverse: (out, _body, result) => inverse(name, out, result),
  confirmLabel: () => name === "setup-provider-key" ? "Add key" : name === "setup-provider-key-replace" ? "Replace key" : name === "setup-viewer-add" ? "Make the link" : name === "setup-viewer-withdraw" ? "Take it back" : name === "setup-viewer-revoke" ? "Let them no longer in" : /-uninstall$/.test(name) ? "Uninstall it" : stopping(name) ? "Confirm interruption" : "Confirm setup",
  done: () => isSetupKeyAction(name) ? "Saved the selected provider key; a running worker needs a separate restart" : name === "setup-viewer-add" ? "Made an invitation" : name === "setup-viewer-withdraw" ? "Took the invitation back" : name === "setup-viewer-revoke" ? "Revoked: this person can no longer come in" : name === "setup-doctor" ? "Ran doctor; readiness follows its published checks" : /-uninstall$/.test(name) ? "Uninstalled the service" : "Applied host setup; check the live readiness observation",
}]));
