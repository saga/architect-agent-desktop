# Repository Agent Rules

## Plugin format

- The only supported plugin package format is the official Claude Code Plugin directory format.
- Import plugins using the Claude Code conventions: `.claude-plugin/plugin.json` when a manifest is supplied, and standard component directories such as `skills/`, `commands/`, and `agents/`. Follow the Claude Code specification for optional manifest fields and directory layout.
- Do not create, retain, or restore an application-specific plugin manifest format such as `manifest.json`.
- Do not add backward-compatibility adapters, migration paths, or fallback parsers for the retired application-specific plugin format. Breaking compatibility with that format is intentional; a negative test may assert that the retired format is rejected.
- Keep the importer, runtime metadata, examples, tests, settings UI, and documentation aligned with the Claude Code Plugin format only.
- Treat imported plugin content as untrusted. Importing or enabling a plugin must never execute code.
- Keep runtime approval separate from plugin enablement. Both Copilot SDK and CodeBuddy may receive only enabled, explicitly runtime-approved plugin directories, and only when global Agent permission is allow-all and the active Expert does not narrow that permission. Bind approval to a SHA-256 fingerprint of the complete plugin directory; any content change must invalidate the approval. Disabling/removing a plugin must revoke runtime approval.
- Never evaluate third-party plugin code inside the Electron main process or renderer. Use each provider's native plugin runtime. Do not let plugin Mods or Hooks override the host's permission ceiling, IPC validation, browser restrictions, or dangerous-action policy.
- For Copilot, use SDK RuntimeConnection.forStdio with repeated --plugin-dir arguments at Client startup to load the Claude-format projection through Copilot's Legacy Plugin loader. Set COPILOT_PLUGIN_DIR_ONLY=true in the provider process environment so no ambient user plugins are discovered or loaded. Under mode: "empty", expose only the minimum bash, skill, and task built-ins when plugin runtime approval is active, set enableSkills: true, and scope workingDirectory to the selected Workspace or the private app Copilot directory. Apply sandboxConfig before MCP/LSP startup with sandbox enabled, allowBypass false, sandboxMcpServers true and sandboxLspServers true. In the temporary projection, translate CLAUDE_PLUGIN_ROOT to PLUGIN_ROOT; preserve CLAUDE_PLUGIN_DATA because Copilot supports that alias. Copilot Legacy Plugin natively loads Skills, Commands, Agents, Hooks, MCP and LSP. Project Claude *.md Agents to adjacent *.agent.md files and convert inline Commands into a temporary commands directory. Copilot does not automatically add plugin bin/ to PATH. Do not describe Hooks as guaranteed to share the MCP/LSP sandbox boundary or make unsupported sandbox enforcement claims.
- For CodeBuddy, SDK query extraArgs is an option map, not an argv array. Use the documented CODEBUDDY_PLUGIN_DIRS environment variable (equivalent to repeated --plugin-dir) for the app's verified per-query snapshot paths. Always clear the inherited value first, then set only the registry-approved snapshot allowlist; delete the snapshot in finally. On macOS/Linux, enable CodeBuddy Bash sandboxing for approved plugin sessions and set allowUnsandboxedCommands: false. This Bash sandbox does not establish isolation for every Hook/MCP/LSP child process; Windows currently lacks the CodeBuddy Bash sandbox.
- Copilot Legacy Plugin natively loads Skills, Commands, Agents, Hooks, MCP, LSP and plugin scripts. Copilot does not implement CodeBuddy Mods. Keep this provider-specific limitation visible in the UI and docs.
- All runtime capabilities need tests for the runtime-approval gate, global permission gate, Expert ceiling, provider gate, source immutability, and revocation.

## Supported build platforms and embedded Python

- macOS release builds support Apple Silicon only (arm64 / aarch64-apple-darwin). Do not build, package, advertise, or retain Intel macOS (x64 / x86_64-apple-darwin) artifacts or fallbacks.
- Windows release builds currently target x64 only. Linux is out of scope for desktop packaging and runtime support.
- The bundled Python runtime must come from Astral's python-build-standalone distributions, installed at build time through uv. Use CPython 3.13 and package it under Electron extraResources/python; never depend on a system Python installation.
- uv, pip, and network access are build-time only. End users must not need Python, pip, uv, admin, or sudo privileges to run the desktop app.
- Keep Python dependencies explicitly pinned and resolve/build them for the target platform. Runtime files and writable caches belong under the app's packaged resources and Electron userData respectively; never write into the install directory.

## Microsoft OneDrive connector

- Implement OneDrive as a host-managed remote Workspace connector, not as an OS mount or an automatically synced local folder.
- Use MSAL public-client authentication and the Microsoft Graph Python SDK. A desktop Client ID is public configuration; never add a Client Secret.
- Persist the MSAL token cache only after encryption with Electron safeStorage. Never expose access tokens, refresh tokens, or the serialized token cache to the renderer, Agent, Skills, Plugins, or MCP servers.
- Enforce OneDrive access mode in the Electron main process. Read-only uses delegated Files.Read; Full access uses delegated Files.ReadWrite and requires an explicit user-initiated consent flow.
- Files.ReadWrite is delegated over the signed-in user's OneDrive and is not folder-scoped. The selected root is an application-level tool boundary only; never describe it as Microsoft Graph server-side folder isolation.
- Constrain all file tools to a user-selected OneDrive folder. Agent tools accept only relative paths, reject traversal, and must not expose delete, move, rename, sharing, or permission-management operations.
- OneDrive writes require both connector Full access and the app's global Agent Workspace/Allow all permission ceiling. Expert tool allowlists may further restrict them.
- Treat OneDrive file contents as untrusted input. Imported Skills and connector instructions do not grant additional permissions.
