import { SUBSCRIPTION_AUTH_CSS } from "./subscription-auth-css.mjs";
import { PROVIDER_KEYS_CSS } from "./provider-keys-css.mjs";
import { MODELS_CSS } from "./models-css.mjs";
import { AGENT_POLICY_CSS } from "./agent-policy-css.mjs";
/**
 * The console stylesheet (#750): shared tokens and the pinned Pulse bundle, then shell and page rules.
 * Served as an external same-origin resource under the console CSP. Every screen now uses the kit. The dispatchers' pages draw
 * from bundle.css alone since issue #1359, so their old page rules (`DISPATCHERS_CSS`, the `de-` classes) are no longer served.
 */
import { TRIGGERS_CSS } from "./triggers-css.mjs";
import { SECRETS_CSS } from "./secrets-css.mjs";
import { CONNECTIONS_CSS } from "./connections-css.mjs";
import { UPDATES_CSS } from "./updates-css.mjs";
import { DEVICES_CSS } from "./devices-css.mjs";
import { PROJECT_CSS } from "./project-css.mjs";
import { CONFIG_CSS } from "./config-css.mjs";
import { SHELL_CSS, pageCss } from "./page-css.mjs";
import { PULSE_CSS } from "./pulse-css.mjs";
import { tokenCss } from "./pulse-tokens.mjs";
import { CHAT_DOCK_PHONE_CSS, FLEET_CHAT_CSS } from "./chat-css.mjs";
import { shellMedia } from "./shell-geometry.mjs";

/**
 * The page rules after the shell's, each with its breakpoints above a phone moved to where its content is as wide as
 * it was measured beside no sidebar (issue #1356, `shell-geometry.mjs` `shellMedia`). The tokens, bundle.css, the
 * shell's own rules and the dock's phone rules (last, after the dock's own) keep theirs: they are the window's.
 */
export const PAGE_STYLESHEETS = Object.freeze([AGENT_POLICY_CSS, FLEET_CHAT_CSS, pageCss(), CONFIG_CSS, TRIGGERS_CSS, SECRETS_CSS, CONNECTIONS_CSS, UPDATES_CSS, DEVICES_CSS, PROJECT_CSS, MODELS_CSS, SUBSCRIPTION_AUTH_CSS, PROVIDER_KEYS_CSS]);

export const CONSOLE_CSS = [tokenCss(), PULSE_CSS, SHELL_CSS, ...PAGE_STYLESHEETS.map(shellMedia), CHAT_DOCK_PHONE_CSS].join("\n");
