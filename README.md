# GitCerberus

GitCerberus is a Tauri desktop workspace for projects, GitHub and Azure DevOps identities, and local agent conversation history. The Project view delegates work to VS Code and Cursor; the Agent pane reads conversations from enabled providers and shows activity where the provider exposes it.

## Project map

| Location | Purpose |
| --- | --- |
| `desktop/src/` | React interface, provider state, and typed Tauri calls |
| `desktop/src-tauri/` | Rust commands, Git/SQLite services, identity storage, provider adapters |
| `desktop/scripts/` | Frontend logic and WebKitGTK regression checks |
| `desktop/docs/` | Current desktop architecture and operations |
| `desktop/docs/refactoring/` | Baseline and staged refactoring programme briefs |
| [`website/index.html`](website/index.html) | Static product site entry point |
| [`legacy/README.md`](legacy/README.md) | Shell implementation and retained entry points |
| `docs/archive/` | Superseded project notes |

Start with [the documentation index](docs/README.md) for current behavior. [HANDOFF.md](HANDOFF.md) records the present working tree, verification, and unresolved integration limits.

The [Cerberus refactoring programme](desktop/docs/refactoring/README.md) links the baseline, code map, and independently reviewable implementation sequence.

Icon sources and regeneration are documented in [Application icon](desktop/docs/branding.md).

## Static site

Open [`website/index.html`](website/index.html) in a browser to preview the
site. It loads [`styles.css`](website/styles.css) for layout and theme and
[`script.js`](website/script.js) for Home and Contact navigation and local
form feedback. The Contact form confirms input in the browser and has no
mailbox integration. [`assets/logo.svg`](website/assets/logo.svg) is used by
both the favicon and the header and is copied from the shared icon source by
the [icon generator](desktop/scripts/generate-icons.mjs).

## Development

Prerequisites: Node.js 20+, Rust stable, Git, and the [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/). On Debian/Ubuntu, WebKitGTK, appindicator and `libdbus-1-dev` development packages are needed for the desktop build. Cerberus uses the system D-Bus library; do not enable the `dbus/vendored` feature, whose build falls back to unsafe fixed-size descriptor sets under high load.

```bash
cd desktop
npm install
npm run dev       # Browser demo on port 3000
npm run build     # Dropdown convention check, TypeScript, production bundle
npm run tauri dev # Desktop app
```

Choose either browser development (`npm run dev`) or desktop development
(`npm run tauri dev`). Tauri starts its own Vite server on port 3000; stop a
standalone browser server before starting Tauri. A port-conflict error means the
new desktop development session did not start, even if an older window is open.

Rust checks:

```bash
cd desktop/src-tauri
cargo test
```

The browser demo uses fixture projects and does not run native Git or provider commands. See [desktop verification](desktop/docs/agent-operations.md#verification) for the WebKitGTK UI checks.

## Identity and agent boundaries

GitHub and Azure DevOps tokens and agent API keys are kept in the OS credential store. Project metadata and identity assignments are kept in the Tauri application-data directory. The UI stores presentation preferences and local chat metadata in localStorage. Provider CLIs and browsers retain their own sessions.

Conversation providers are opt-in. Codex, Cursor, Copilot, and Claude adapters expose different kinds of local history; [the provider matrix](desktop/docs/architecture.md#provider-capabilities) describes what each can and cannot report. A signed-in GitHub identity alone does not install or authenticate the Copilot CLI needed by the current local Copilot adapter.

Provider installation is an explicit in-app action with a displayed command plan. Nothing should install a provider CLI silently.

CI runs desktop checks on Linux, Windows, and macOS for pushes and pull requests.
Manual builds produce installer artifacts; stable version tags run the checks
and package matrix, stage a GitHub release draft with checksums, and request APT
publication. Desktop checks and packaging use reusable workflows prepared for
organization-wide sharing. See
[CI and releases](docs/ci-and-releases.md) for coverage, signing requirements, and
the Android/iOS readiness plan.

Project feedback can share a private GitHub issue repository across projects,
with a separate label per project and project overrides of the shared default.
See [the feedback guide](desktop/docs/issue-feedback.md) for configuration and
Agent/Script tools, including email intake.

[Set up Azure DevOps Services](desktop/docs/azure-devops.md) for Azure Repos, repository events, and Azure Pipelines.
