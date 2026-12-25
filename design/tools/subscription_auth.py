"""Subscription cards share the existing Pulse facts, badges and command component."""
from pulse import badge, card, cmd, E

def code(value):
    return f'<span class="code">{E(value)}</span>'

def subscription_commands():
    labels = {"login": "Sign in or reauthenticate", "logout": "Disconnect this connection", "usage": "Refresh quota observations"}
    note = "Run in a terminal on mini1. Sign-in and refresh never run in this browser."
    groups = []
    for action in labels:
        words = ["pi-dispatch", "auth", action, "claude-work"]
        text = " ".join(words)
        arguments = " ".join(f"<span>{E(word)}</span>" for word in words)
        box = cmd(text).replace(f"<code>{E(text)}</code>", f"<code>{arguments}</code>", 1)
        groups.append(f'<div><p class="sa-note">{labels[action]}</p>{box}</div>')
    groups = "".join(groups)
    return f'<div class="sa-commands"><p class="sa-note">{note}</p>{groups}</div>'

SUBSCRIPTION_AUTH_CSS = """
.sa-accounts { display: grid; gap: var(--space-5); }
.sa-account { min-width: 0; }
.sa-account + .sa-account { padding-top: var(--space-4); border-top: 1px solid var(--line); }
.sa-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
.sa-title h3 { margin: 0; font-size: 15px; }
.sa-facts { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 8px 14px; font-size: 13px; line-height: 20px; }
.sa-facts dt { color: var(--ink-muted); }
.sa-facts .badge { max-width: 100%; height: auto; min-height: 24px; padding-top: 3px; padding-bottom: 3px; white-space: normal; line-height: 18px; align-items: flex-start; }
.sa-facts .badge .ic { margin-top: 2px; }
.sa-facts dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.sa-account .code, .sa-account code { white-space: normal; overflow-wrap: anywhere; }
.sa-note { margin-top: 12px; color: var(--ink-muted); font-size: 13px; line-height: 19px; overflow-wrap: anywhere; }
.sa-commands { margin-top: 16px; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.sa-commands > * { min-width: 0; max-width: 100%; }
.sa-commands .cmd { min-width: 0; }
.sa-commands .cmd code { overflow-wrap: anywhere; white-space: normal; }
@media (max-width: 600px) {
  .sa-facts { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .sa-facts dd { margin-bottom: 8px; }
}
"""

# These rules already ship in console/page-css.mjs and connections-css.mjs. The static card needs the same
# account-heading spacing, argv wrapping and padding; otherwise its controls differ from the actual console.
SUBSCRIPTION_REFERENCE_CSS = """
#p-subscription-auth .sa-title h3 { font-size: 13px; margin-top: 20px; }
.sa-commands .cmd { align-items: flex-start; }
.sa-commands .cmd code { padding: 6px 0; }
.sa-commands .cmd code > span { display: inline-block; max-width: 100%; }
"""

def subscription_auth_card():
    guides = '''<div class="pk-help"><details class="pk-guide"><summary>Sign in with ChatGPT on the owning host</summary><div class="pk-links"><a class="btn btn--sm" href="https://github.com/edgehero/pi-dispatch/blob/main/docs/subscription-auth.md" rel="noreferrer noopener" target="_blank">Host connection guide</a><a class="link" href="https://developers.openai.com/siwc/token-sharing-open-source" rel="noreferrer noopener" target="_blank">Official provider guidance</a></div><ol><li>Configure an openai-chatgpt connection and explicit openai binding in the reviewed policy.</li><li>Complete authorization on the owning host. Follow its loopback callback and tunnel instructions.</li></ol><p class="pk-note pk-notice">The console never receives OAuth credentials.</p></details><details class="pk-guide"><summary>Claude subscription and community compatibility</summary><div class="pk-links"><a class="btn btn--sm" href="https://github.com/edgehero/pi-dispatch/blob/main/docs/subscription-auth.md" rel="noreferrer noopener" target="_blank">Host connection guide</a><a class="link" href="https://code.claude.com/docs/en/legal-and-compliance" rel="noreferrer noopener" target="_blank">Official provider guidance</a></div><ol><li>Read the vendor's authentication restrictions before selecting a community route.</li><li>Reviewed, pinned community adapters use their own host sign-in and refresh flow.</li><li>Official claude setup-token is for Claude Code. It is not an API key to paste here.</li></ol><p class="pk-note pk-notice">Community compatibility is not vendor endorsement.</p></details></div>'''
    body = f'''<p class="pk-intro">Subscription credentials stay on the owning host. Use its supported sign-in flow, separately from API keys.</p>{guides}<div class="sa-accounts"><article class="sa-account"><div class="sa-title"><h3>{code("claude-work")}</h3>{badge("ok", "Connected")}</div>
      <dl class="sa-facts"><dt>Provider</dt><dd>anthropic, selected</dd><dt>Adapter</dt><dd>{code("pi-anthropic-oauth@0.3.6")} (community)</dd><dt>Owner host</dt><dd><a href="/fleet/host?name=mini1">mini1</a></dd><dt>Compatibility</dt><dd>{badge("ok", "Pinned artifact verified; job checks remain")}</dd><dt>Access token expiry</dt><dd>2026-10-31 16:00:00 UTC</dd><dt>Last refresh</dt><dd>2026-10-31 15:00:00 UTC</dd><dt>Extra usage</dt><dd>Disabled</dd><dt>Paid overage ceiling</dt><dd>Not authorized for paid overage</dd></dl>
      <p class="sa-note">Credentials stay on the owning host. Connected describes the credential record, not a successful paid request.</p>
      {subscription_commands()}</article></div>'''
    return card("Subscription authentication", body, sub="host-owned credentials, safe status only", id_="p-subscription-auth")
