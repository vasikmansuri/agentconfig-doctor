# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/). Rule IDs are part of the public interface and are never reused.

## [Unreleased]

## [0.3.0] - 2026-12-28

### Added

- Claude Code skills (`.claude/skills/<name>/SKILL.md`), custom commands (`.claude/commands/**/*.md`) and subagents (`.claude/agents/**/*.md`) are scanned. ACD001 and ACD011 apply as for other text files.
- ACD002 checks the commands Claude Code runs from these files at full severity: dynamic context commands (`` !`cmd` `` and ` ```! ` blocks), `command:` lines in `hooks` and `mcpServers` frontmatter, and `Bash(...)` entries in `allowed-tools`.
- ACD012 (new): `allowed-tools` that pre-approves every shell command in a skill or command, and subagents with `permissionMode: bypassPermissions`.
- New configuration kinds in reports: `claude-skill`, `claude-command`, `claude-agent`.
- Claude Code plugins: inside a directory with `.claude-plugin/plugin.json`, the plugin's `hooks/hooks.json`, `skills/`, `commands/` and `agents/` are scanned. ACD002 checks plugin hooks, inline manifest hooks and MCP servers, and marketplace `"source": "command"` install commands; ACD003, ACD004 and ACD006 check inline plugin MCP servers. New kinds `claude-plugin-manifest`, `claude-plugin-hooks` and `claude-marketplace`.
- ACD008 reports invalid JSON in plugin files and a plugin `hooks.json` without the `"hooks"` wrapper, which Claude Code fails to load.
- Exec-form hooks (`command` plus `args`) are checked as one command line, in settings and plugins.
- ACD001 detects Notion (`ntn_`), Tavily (`tvly-`) and Perplexity (`pplx-`) API keys, PyPI tokens (`pypi-`), Supabase secret keys (`sb_secret_`) and Azure Storage account keys (`AccountKey=` in connection strings, except the storage emulator account). These are often pasted into MCP server `env` blocks. Each prefix is taken from the vendor's own documentation (linked in `docs/rules.md`). Other prefixes seen in practice (Groq, xAI, Linear, Figma, Atlassian, SendGrid, Google OAuth, Docker Hub, DigitalOcean, Supabase `sbp_`) are not added, because their vendors do not document them.
- Remote and submodule URLs are checked for credentials. The scan reads `.git/config` (only that file inside `.git`) and `.gitmodules`, and ACD001 reports tokens and passwords in `url`, `pushurl`, `insteadOf` and `http.extraHeader` settings. Agents print these URLs when they run `git remote -v`, which copies the token into the session. New kind `git-config`; `--no-git-config` skips `.git/config`.
- ACD013 (new): a credential file (`.env`, private keys, `.npmrc`, `credentials.json`, `secrets/` and similar) in a project with Claude Code settings that no `Read` rule in `permissions.deny` covers. Files are recognised by name and never read. The finding suggests the deny rule to add and points to the Bash sandbox's `denyRead` for routes a deny rule does not cover.

### Fixed

- ACD005 reported false positives on Anthropic's official plugin `.mcp.json` files. The plugin bare-map layout (the server map at the top level, with no `mcpServers` wrapper) is now accepted when the file sits at a plugin root (a directory with a `.claude-plugin/plugin.json` manifest), and its servers are validated and scanned like wrapped ones instead of being reported as "no servers are defined"; a bare map outside a plugin root is still reported as a missing wrapper. An empty-string `url` — a placeholder for a user-configured remote server, as shipped by the official knowledge-work plugins — is now a low-severity note instead of a medium "invalid URL".
- ACD007 no longer compares MCP servers of different projects or plugins in one repository. It now compares `.mcp.json`, `.cursor/mcp.json` and `.vscode/mcp.json` of the same directory, which are the files clients load together.

### Changed

- The `commander` dependency is updated to 15.1.0.

## [0.2.0] - 2026-12-25

### Added

- `--format sarif` for `scan` and `check-mcp`: a SARIF 2.1.0 log for GitHub code scanning, with GitHub `security-severity` scores, line-independent fingerprints and baseline state. Paths are relative to the working directory, so scans of a sub-directory map to the right files. See `docs/sarif.md`.
- `check-mcp --output <file>`.
- ACD001 detects every GitLab token prefix in GitLab's [token prefix table](https://docs.gitlab.com/security/tokens/#token-prefixes), not only `glpat-`: `gloas-`, `gldt-`, `glrt-`, `glrtr-`, `glcbt-`, `gljsrt-`, `glptt-`, `glft-`, `glimt-`, `glagent-`, `glwt-`, `glsoat-`, `glffct-` and `glhcat-` tokens (pattern `gitlab-other-token`), and `_gitlab_session=` cookie values (pattern `gitlab-session-cookie`). Reports show only the prefix.
- Each rule in `docs/rules.md` has a stable anchor (`#acd001` and so on).

### Fixed

- Redaction: vendor tokens followed by dot-separated segments, such as GitLab tokens of the form `glpat-<payload>.<nn>.<suffix>`, were redacted only up to the first dot, so the rest of the token appeared in every report format. Matches now extend over those segments. Findings for such tokens get a new fingerprint, so a baseline reports them once as new and `baseline update` accepts them again.
- The README and GitHub Actions guide ran `npx --yes agentconfig-doctor@0.1.0`. The package is published as `@vasikmansuri/agentconfig-doctor`, and the unscoped name belongs to nobody, so whoever registered it could have run code in workflows copied from the docs. The examples now use `@vasikmansuri/agentconfig-doctor@0.1.2`, and a test keeps registry `npx` calls in the docs scoped.
- The "Running from source" workflow example checked out a tag that does not exist.

### Changed

- The package's funding link points to GitHub Sponsors.

## [0.1.2] - 2026-10-24

### Changed

- The package metadata includes a funding link.

## [0.1.1] - 2026-10-23

### Changed

- Published as `@vasikmansuri/agentconfig-doctor`; the command is still `agentconfig-doctor`.
- README screenshots are no longer included in the package.

## [0.1.0] - 2026-10-23

First public version.

### Added

- ACD002 expands variable references in MCP command lines statically and checks the result, so commands that only become dangerous after expansion are reported. Findings carry a redacted `resolvedCommand` that the HTML, terminal and JSON reports show next to the source location.
- `scan` command for Claude Code (`.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`, `CLAUDE.md`), Cursor (`.cursor/mcp.json`, `.cursor/rules/**/*.mdc`, `.cursorrules`), VS Code (`.vscode/mcp.json`) and `AGENTS.md`.
- Rules ACD001–ACD011: exposed credentials, risky commands, broad filesystem access, hard-coded environment secrets, invalid MCP configuration, suspicious server definitions, duplicate server names, invalid settings, permission changes since a baseline, risky setting combinations, and hidden Unicode.
- Terminal, JSON (schema version 1) and self-contained HTML reports, with secrets redacted in every format.
- `check-mcp`, `rules`, `version`, `baseline create` and `baseline update` commands.
- Baselines with stable fingerprints and permission snapshots.
- Explicit `--config` file support for disabled rules, ignores, allowed paths and allowed hosts.
- Documented exit codes 0–4, plus `--fail-on`, `--fail-if-empty`, `--include`, `--exclude` and `--max-file-size`.
- Safe file handling: symlink boundary checks, size limits, binary detection, and terminal and HTML escaping.

[Unreleased]: https://github.com/vasikmansuri/agentconfig-doctor/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/vasikmansuri/agentconfig-doctor/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/vasikmansuri/agentconfig-doctor/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/vasikmansuri/agentconfig-doctor/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/vasikmansuri/agentconfig-doctor/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/vasikmansuri/agentconfig-doctor/releases/tag/v0.1.0
