# Phase 2 plan: protect secrets the agent can reach

Status: draft, 2026-12-24. Covers releases 0.2.0 to 0.6.0. Not a commitment; the README roadmap stays the public summary.

## 1. Where the project stands

| Area               | State                                                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Released           | 0.1.2 on npm. Tags `v0.1.0` to `v0.1.2` have GitHub Releases (created 2026-12-24).                                                                          |
| Ready, not merged  | Stacked PRs #17 (SARIF) → #18 (skills, commands, subagents) → #19 (plugins), rebased on `main` on 2026-12-24.                                               |
| Outside PRs        | #26 (docs: `~/.claude.json` is not scannable yet) and #28 (fix for #25, changes requested: accept the bare map only inside plugins).                        |
| Open issues        | #20 `--since`, #21 GitHub Action, #22 Gemini CLI, #24 `~/.claude.json`, #25 ACD005 false positives on official plugin files, and #39 to #46 from this plan. |
| Dependency updates | Dependabot PRs #14, #29, #30.                                                                                                                               |
| Done               | #38 redaction fix (PR #47), dev-dependency audit fix (PR #48).                                                                                              |

## 2. What the investigation found

### 2.1 Redaction bug: dotted GitLab tokens are only partly hidden

GitLab tokens with dot-separated segments (`glpat-<payload>.<nn>.<suffix>`) are detected, but the `gitlab-token` pattern stops at the first dot. Everything after it is printed:

```text
input   https://user:glpat-<38 chars>.01.<9 chars>@gitlab.com/org/repo.git
output  https://user:glpat-****.01.<9 chars, visible>@gitlab.com/org/repo.git
```

Reproduced with synthetic tokens built from fragments against `dist/` at commit `1d5579e`. This breaks the promise in `docs/security-model.md` that secrets are redacted in all output. The visible part is probably a checksum rather than key material, but GitLab's token page does not document the format ([token prefixes](https://docs.gitlab.com/security/tokens/#token-prefixes)), so treat it as sensitive.

**Fix:** in `findSecrets`, after a `distinctivePrefix` pattern matches, extend the match over directly following `.<[A-Za-z0-9_-]+>` segments, so every vendor token is redacted to its end and not only GitLab's. The fingerprint hashes the matched value, so these findings get new fingerprints: say so in the changelog, because existing baselines will show them as new once.

### 2.2 Token formats ACD001 misses

Synthetic tokens with these prefixes went through unredacted: `glrt-`, `gldt-` (GitLab), `gsk_`, `xai-`, `ya29.`, `SG.`, `dckr_pat_`, `pypi-`, `dop_v1_`, `lin_api_`, `sbp_`, `tvly-`, `pplx-`, `ntn_`, `figd_`, `ATATT`, and Azure `AccountKey=` connection strings. Many of these are exactly the keys people put in MCP server `env` blocks. ACD004 catches some of them by variable name, but not in prose, headers or URLs, and `scrubSecrets` does not redact them anywhere.

### 2.3 Secrets an agent can read that the scanner never looks at

A common case: a repository cloned with a token in its remote URL (`https://user:<token>@host/org/repo.git`). When an agent runs `git remote -v`, the token is printed into the agent's context and transcript. The token sits in `.git/config`. AgentConfig Doctor never reads that file because `.git` is an ignored directory. The same gap exists for:

- `~/.claude.json`, which "holds your account details, MCP server configurations, per-project state" ([settings docs](https://code.claude.com/docs/en/settings#find-or-create-your-settings-files)). `claude mcp add` writes there by default ("Each command writes to local scope unless you add `--scope project` or `--scope user`", [MCP docs](https://code.claude.com/docs/en/mcp)), and the documented example passes keys with `--env AIRTABLE_API_KEY=YOUR_KEY`. Issue #24 shows the file cannot be scanned even when passed explicitly.
- `.env` and other credential files in the project that the agent may read. Claude Code documents a deny rule for exactly this case: `"deny": ["Read(./.env)", "Read(./.env.*)"]` ([settings docs](https://code.claude.com/docs/en/settings#edit-a-settings-file)). No rule checks whether such a deny exists.

**Phase 2 theme:** move from "secrets written in agent config" to **"secrets the agent can reach"**, without giving up the security model: no execution, no child processes, no network, no reading the real environment, user-level files only when asked.

## 3. Milestones

### M0: clean house, then release 0.2.0

1. Restack the PR chain on the new `main`:
   ```bash
   git fetch origin
   git rebase --onto origin/main 77cf93b feat/sarif-output
   git rebase --onto feat/sarif-output 10149e1 feat/claude-skills-agents-commands
   git rebase --onto feat/claude-skills-agents-commands b3f5389 feat/claude-plugins
   git push --force-with-lease origin feat/sarif-output feat/claude-skills-agents-commands feat/claude-plugins
   ```
   Merge #17, then #18, then #19, changing each next PR's base to `main` before merging it.
2. Approve CI for #28 and review it. Open points:
   - It accepts the bare-map layout (servers at the top level, no `mcpServers` wrapper) for every Claude MCP file. Find the Claude Code docs page that documents this layout for plugins, and consider accepting it only inside a plugin root (the `pluginRoot` context from #19 already exists). Otherwise a project-root `.mcp.json` that Claude Code may not load would pass silently.
   - The empty-URL downgrade to low looks right.
3. #26: merge it now. Replace the note when #24 lands (M2).
4. Merge the Dependabot PRs whose CI passes.
5. Fix the redaction bug (2.1) with tests (positive, negative, edge, redaction).
6. Release 0.2.0: SARIF, skills, commands, subagents, plugins, #25 fix, redaction fix. Create GitHub Releases for `v0.1.0` to `v0.2.0` from the changelog, and add that step to `docs/releasing.md`.

### M1: secret coverage (0.3.0, extends ACD001, no new rule ID)

1. GitLab: add every documented prefix from the [token prefix table](https://docs.gitlab.com/security/tokens/#token-prefixes): `gloas-`, `gldt-`, `glrt-`, `glrtr-`, `glcbt-`, `gljsrt-`, `glptt-`, `glft-`, `glimt-`, `glagent-`, `glwt-`, `glsoat-`, `glffct-`, `glhcat-`, and the `_gitlab_session=` cookie.
2. Other vendors, in this order (keys most often found in MCP `env` blocks first). **Add a pattern only after its format is confirmed in the vendor's own docs**, and put that link in `docs/rules.md` (AGENTS.md: no claims without a source):

   | Priority | Vendor / format                          | Prefix seen in practice                 | Source    |
   | -------- | ---------------------------------------- | --------------------------------------- | --------- |
   | 1        | Groq, xAI, Perplexity, Tavily            | `gsk_`, `xai-`, `pplx-`, `tvly-`        | to verify |
   | 1        | Linear, Notion, Figma, Atlassian         | `lin_api_`, `ntn_`, `figd_`, `ATATT`    | to verify |
   | 2        | Supabase, DigitalOcean, Docker Hub, PyPI | `sbp_`, `dop_v1_`, `dckr_pat_`, `pypi-` | to verify |
   | 2        | SendGrid, Google OAuth access token      | `SG.`, `ya29.`                          | to verify |
   | 3        | Azure storage connection string          | `AccountKey=`                           | to verify |

3. Each pattern sets `keepPrefix` to the public prefix only, uses `distinctivePrefix` when the prefix is unambiguous, and gets tests built from fragments as in `tests/helpers.ts`.
4. Not doing: entropy-based detection. It is noisy in prose, and ACD004 already covers literal values under sensitive names.

### M2: secrets the agent can reach (0.3.0)

**2a. Git remote and submodule URLs** (new config kind `git-config`; ACD001 applies unchanged)

- Read exactly two extra files, and only at roots the scan already visits: `.git/config` when `.git` is a directory, and `.gitmodules`. This is a targeted read, not a descent into `.git`. When `.git` is a file (worktree or submodule), skip it.
- Parse only `url`, `pushurl` and `insteadOf` values under `[remote …]`, `[submodule …]` and `[url …]` sections. Run `findSecrets` on them; the `url-credentials` pattern already catches `user:password@` forms.
- Severity: as ACD001. A credential in `.gitmodules` is worse because that file is committed; mention it in the message.
- Fix text: rotate the token; `git remote set-url origin https://host/org/repo.git`; use a credential helper (macOS Keychain, Git Credential Manager) or `gh auth login`. Explain why it matters for agents: they routinely run `git remote -v` and `git config --list`, which print the URL into the session.
- Option `--no-git-config` for people who do not want `.git/config` read.

**2b. ACD013: credential files the agent can read** (new rule ID)

- Detect files **by name only; never read their content**: `.env`, `.env.*` except `.env.example`/`.env.sample`/`.env.template`, `*.pem`, `*.key`, `*.p12`, `id_rsa*`, `id_ed25519*`, `.npmrc`, `.pypirc`, `.netrc`, `credentials.json`, `service-account*.json`, and directories named `secrets`.
- Report one when the project has Claude Code settings and no `permissions.deny` rule covers it (reuse the rule matcher from ACD008 and ACD009). Default severity medium. Projects with no agent config at all are not reported.
- Fix text: the documented deny example (`Read(./.env)`, `Read(./.env.*)`).
- **Open question to settle before writing the message:** whether `Read` deny rules also stop shell commands such as `cat .env`. If the docs say they do not, the fix text must also recommend the sandbox (`sandbox.filesystem` deny) and must not claim the deny rule is enough.
- Cursor (`.cursorignore`) and other agents: add only with a source link to their ignore-file docs.
- Report file paths only. Never the content.

**2c. `~/.claude.json` (fixes #24)**

- New kind `claude-user-config`, recognised **only when the path is passed explicitly**.
- Read only top-level `mcpServers` and `projects.<path>.mcpServers`; ignore account details and every other key. Shorten the home directory to `~` in finding locations.
- Run the MCP rules (ACD002 to ACD007) and ACD004 on those servers. ACD007 compares only servers of the same project entry.
- The file can exceed the 1 MiB default limit. Raise the limit for this kind only (for example 16 MiB), not globally.
- Verify before release: whether `claude mcp add --env KEY=value` stores the literal value (test with a throwaway `HOME`). This is the main reason the feature matters.

**2d. `scan --user`: check this machine's agent setup**

- Scans a fixed, documented list of user-level files when they exist: `~/.claude.json`, `~/.claude/settings.json`, `~/.cursor/mcp.json`, plus others once their paths are confirmed (VS Code user `mcp.json` per OS, Claude Desktop config, Gemini/Antigravity).
- Never walks the home directory. Prints the list of files it checked and the ones that were missing.

### M3: workflow integration (0.4.0)

1. **Permission diff against another tree (replaces the design in #20).** #20 proposes running `git show`, which would break the "no child processes" rule (CONTRIBUTING.md, `docs/security-model.md`). Instead:
   - `scan --compare-to <dir>` builds the permission snapshot of another directory and compares it with ACD009's existing logic. No git and no processes in the scanner.
   - CI provides the base tree: `git worktree add ../base origin/main`, done by the workflow or the Action, not by the scanner.
   - Update #20 with this design before anyone starts it.
2. **GitHub Action (#21):** composite `action.yml` that runs the matching scoped npm version, takes `path`, `fail-on`, `fail-if-empty`, `config`, `baseline`, `compare-to` and `format`, and uploads SARIF with `github/codeql-action/upload-sarif` (pinned by SHA) when asked.
3. **pre-commit hook:** a `.pre-commit-hooks.yaml` so `pre-commit` users can run the scan before each commit (link the pre-commit docs in the README).

### M4: more agents (0.5.0)

- #22 Gemini CLI: first confirm the claim that Antigravity CLI replaced it, and which paths it still reads.
- Codex CLI uses TOML. That needs a parser, which would be the fourth runtime dependency; decide that explicitly and update the dependency line in `docs/security-model.md`.
- Windsurf, Zed, Continue: one issue each, each with a source link to the format before any code.

### M5: new modules (5.6 ships in 0.6.0; the others ship with the milestone named)

New functionality, each in its own module so it can be reviewed and tested alone. Listed in build order; the last column says which milestone each one fits.

| #   | Module                                    | Location                    | What it adds                                                                                                                                                                                                                                                                                                                                                                           | Fits |
| --- | ----------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 5.1 | Agent adapter registry                    | `src/adapters/`             | One module per agent: its paths, parser, config kinds, variable syntax and docs source. `classify.ts` and `parsers/index.ts` read from the registry instead of hard-coded `if` chains. A refactor with no behaviour change, so every existing test must pass unchanged. Makes each M4 agent a single new file.                                                                         | M3   |
| 5.2 | Markdown reporter                         | `src/reporters/markdown.ts` | `--format markdown` for PR comments and `$GITHUB_STEP_SUMMARY`. Same redaction as other reporters, and escaping of Markdown and HTML in scanned text. The GitHub Action (#21) uses it for the job summary.                                                                                                                                                                             | M3   |
| 5.3 | `explain` command                         | `src/cli/explain.ts`        | `agentconfig-doctor explain ACD013` prints the full rule description, why it matters, the fix and the docs link, offline. Reads from the rule registry, so there is nothing new to keep in sync.                                                                                                                                                                                       | M3   |
| 5.4 | `fix` command                             | `src/fix/`                  | Proposes edits as a diff; writes only with `--write`. First fixes: literal env/header values to `${NAME}` (prints which variables to set and says to rotate the key), deny rules for ACD013 files, `enableAllProjectMcpServers: false`. Uses `jsonc-parser`'s `modify`/`applyEdits` (already a dependency) to keep formatting. Never follows symlinks or writes outside the scan root. | M4   |
| 5.5 | Declarative policy (ACD014)               | `src/policy/`               | Organisation rules in the `--config` file: required deny rules, an allow-list of MCP packages, forbidden server names or hosts, sandbox required. JSON only; no JavaScript rule plugins, so the "no code execution" guarantee holds. Replaces the "custom rule packs" roadmap item.                                                                                                    | M4   |
| 5.6 | Instruction-file injection hints (ACD015) | `src/rules/acd015-*.ts`     | Low-confidence hints in `CLAUDE.md`, `AGENTS.md`, rules and skills: hidden HTML comments that contain instructions, text telling the agent to send files or secrets to a URL, and "ignore previous instructions" phrasing. `docs/security-model.md` lists natural-language prompt injection as out of scope; narrow that statement to what this rule covers.                           | M5   |

Not planned yet: an MCP server mode (`agentconfig-doctor mcp`, so agents could scan before editing config). It adds a long-running process and a new input channel; revisit after 1.0.

## 4. Later, or deliberately not planned

- **Transcript audit (Phase 3 candidate):** find secrets that already reached agent session logs (Claude Code keeps them under `~/.claude/projects/`). Exactly the 2.3 incident, but the data is highly personal. If built: explicit opt-in flag, file and line plus pattern ID only, never content, and the path must be confirmed in the docs first.
- **Live token verification:** never. It needs network access.

## 5. Definition of done for every change

From AGENTS.md and CONTRIBUTING.md:

- `npm run check` passes.
- Positive, negative, edge-case and redaction tests for each rule change. Credential-shaped test values are built from fragments.
- New rule IDs continue from ACD013. Existing IDs are never renumbered or reused.
- Every format claim in `docs/` has a source link; `docs/rules.md`, `docs/supported-formats.md`, `docs/security-model.md` (new files read), README and CHANGELOG updated.
- Still no child processes, no network, no reading the real environment.

## 6. Issues

| Issue | Title                                                           | Milestone |
| ----- | --------------------------------------------------------------- | --------- |
| #38   | Redaction: dotted GitLab tokens are only partly redacted (done) | M0        |
| #39   | Release 0.2.0 and create GitHub Releases for existing tags      | M0        |
| #42   | ACD001: add all documented GitLab token prefixes                | M1        |
| #43   | ACD001: add vendor token formats common in MCP configs          | M1        |
| #40   | Detect credentials in git remote and submodule URLs             | M2        |
| #41   | ACD013: credential files the agent can read without a deny rule | M2        |
| #44   | `scan --user`: check user-level agent config files              | M2        |
| #45   | `--compare-to <dir>` instead of spawning git (redesign of #20)  | M3        |
| #46   | pre-commit hook definition                                      | M3        |
| —     | M5 modules 5.1 to 5.6: not opened yet                           | M3 to M5  |
