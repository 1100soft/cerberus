# Provider capabilities

The native `provider_capabilities` command validates the selected account and
routes discovery to its provider. `provider_catalog.rs` normalizes results to
the existing Codex model and usage shapes so the composer, automation editor,
and identity views can share controls. Provider adapters own discovery and
credential selection. Copilot lists models using the saved GitHub identity,
omitting entries disabled by policy. Cursor uses its configured CLI profile or
connected login. Claude uses the installed CLI's connected login.

Claude discovery uses control requests in a temporary workspace with safe
mode and session persistence disabled. It sends no inference prompt. The
optional `get_usage` request is undocumented and can fail independently of
model discovery. Retain a successful catalog in that case and keep the web
usage link available. Periodic discovery is throttled for the non-Codex
providers, with requests coalesced by capability key. The frontend keys these
results by provider, account kind, and account ID.

The catalog is advisory. Claude, Copilot, and Cursor use the provider default
when no model is selected. Offer reasoning levels only when advertised, and
retain saved model choices when discovery is unavailable. Keep configured
model and reasoning choices with their execution account through new turns,
continuations, and retries. The native SDK and CLI adapters own translation
into provider-specific execution parameters.

Verify account isolation, provider defaults, optional effort, failed allowance
lookup, and model propagation with the native catalog and execution tests,
the [capability fixture](../desktop/scripts/check-chatgpt-capabilities.mjs),
the [chat fixture](../desktop/scripts/check-chat.mjs), and the
[WebKit model-picker fixture](../desktop/scripts/check-provider-models.py).
See [Agent operations](../desktop/docs/agent-operations.md) for runtime behavior.
