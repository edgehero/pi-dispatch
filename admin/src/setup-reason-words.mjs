/** What each reason of a setup operation means to a person: the preview that refuses says it, and Setup lists the ones worth knowing before (#1365). */
import { SETUP_REASONS } from "@edgehero/pi-dispatch/setup-contract";

export const SETUP_REASON_WORDS = Object.freeze(Object.fromEntries(SETUP_REASONS.map(reason => [reason, {
  "setup-busy": "Another setup operation holds the deployment lock. Wait for it. After a crash, inspect its PID and external effects on the host; remove .pi-dispatch-setup.lock only when no setup operation remains.",
  "foreign-service": "A service of that name is there already, and another deployment or a person made it. It is left as it is: remove it in the terminal if it is not needed, then preview again.",
  "unsafe-entry": "The files the service would run can be changed by another account on this machine. Give them to your own account and take away write access from the others, then preview again.",
  "unsafe-dependencies": "The files that start Valkey and the egress proxy were changed outside this console or by another version, or another account can change them, so this console leaves them alone. Run pi-dispatch up in the deployment folder: it shows what it would change.",
  "manager-unavailable": "This machine's service manager (systemd, or launchd on a Mac) does not answer for your account. On Linux, sign in to the machine itself once, or run the worker in a terminal with pi-dispatch worker.",
  "unsupported": "This machine has no service manager that this console can use: Windows, or a service for the whole system. Run the worker with the command under the step.",
  "provider-shadowed": "Another credential source takes precedence; use the host's terminal to review it.",
  "provider-managed": "This provider uses a managed subscription. Review its connection on Connections.",
  "provider-host-auth": "This provider requires its supported host authentication flow. Follow its setup guide; do not paste a general token here.",
  "key-present": "This provider key is already set. Choose Replace key and preview its separate confirmation.",
  "key-missing": "This provider key is not set. Choose Add key and preview it again.",
  "remote-runtime": "The runtime is not proven local to this console; use the worker host's terminal.",
  "proxy-refresh-required": "The proxy needs a replacement or rules refresh; use pi-dispatch up in the terminal.",
  "missing-receiver": "Install the receiver package on this host before starting its service.",
  "process-timeout": "The host operation timed out. Some effects may have landed; inspect the host before retrying.",
  "plan-stale": "The deployment changed since preview. Preview it again.",
  "valkey-by-hand": "No Valkey that pi-dispatch started runs on this machine, or its published ports were set by hand. Change where it listens where it was started, such as the compose file. Nothing was changed.",
  "valkey-no-password": "Valkey has no password of at least 16 characters here, so it is not opened to a network. Run pi-dispatch up, which gives it one. Nothing was changed.",
  "valkey-not-back": "Valkey did not come up on the new address, and the old one was put back where that was possible. Run pi-dispatch doctor on this machine, and pi-dispatch up if Valkey is away.",
  "valkey-closed": "Valkey listens on 127.0.0.1 alone, so no other machine can reach it: it did not come up on the address, or VALKEY_PASSWORD in this machine's .env is not one an address is given to. Run pi-dispatch doctor here, then choose the address again.",
  "invalid-value": "That value cannot be used here. For Valkey's address: one IPv4 address this machine has, on a private network. Nothing was changed.",
}[reason] ?? `Host setup reports ${reason}. Inspect the deployment with pi-dispatch doctor or use its terminal command.`])));
