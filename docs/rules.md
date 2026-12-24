# Rule catalogue

Run `agentconfig-doctor rules` (or `rules --format json`) to see the same information for the installed version.

## Severity levels

| Severity   | Meaning                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `critical` | Likely exploitable or damaging as soon as the file is shared or used: a live-looking vendor credential, a reverse shell, credential exfiltration, disk destruction. |
| `high`     | Grants an agent or tool significant unreviewed capability: download-and-execute, whole-filesystem access, auto-approval of local servers, hard-coded secrets.       |
| `medium`   | Weakens a safety boundary or makes the configuration invalid: plaintext endpoints, invalid MCP definitions, ignored settings, removed deny rules.                   |
| `low`      | Hygiene and supply-chain issues worth fixing: unpinned packages, shell wrappers, case-only name collisions.                                                         |
| `info`     | Context, mostly permission tightening reported by ACD009.                                                                                                           |

Each finding also has a **confidence** (`high`, `medium` or `low`): how likely the match is to be what the rule describes. The `--fail-on` threshold uses severity only.

## Fingerprints

Every finding has a 16-hex-digit `fingerprint` derived from the rule ID, the file path and a rule-specific key (for example the server name and pattern ID). It does not depend on line numbers, so baselines survive unrelated edits.

## Rules

<a id="acd001"></a>

### ACD001 Potential exposed credential (up to critical)

Matches documented vendor token formats (GitHub classic and fine-grained, GitLab personal, project, group, deploy, runner, CI/CD job, trigger, feed, OAuth application, agent, workspace, SCIM, feature-flag and health-check tokens plus `_gitlab_session` cookies as listed in GitLab's [token prefix table](https://docs.gitlab.com/security/tokens/#token-prefixes), AWS key IDs and secret-key assignments, Anthropic, OpenAI-style `sk-`, Slack tokens and webhooks, Stripe live and test keys, Google API keys, npm, Hugging Face, and Notion `ntn_` ([source](https://developers.notion.com/guides/authorization/credential-security)), Tavily `tvly-` ([source](https://docs.tavily.com/documentation/quickstart)) and Perplexity `pplx-` ([source](https://docs.perplexity.ai/docs/admin/api-key-management)) API keys, PyPI `pypi-` tokens ([source](https://docs.pypi.org/api/secrets/)), Supabase `sb_secret_` keys ([source](https://supabase.com/docs/guides/api/api-keys)) and Azure Storage `AccountKey=` values in connection strings ([source](https://learn.microsoft.com/en-us/azure/storage/common/storage-configure-connection-string); the storage emulator account `devstoreaccount1` is skipped)), PEM private keys, JWTs, passwords embedded in URLs (`scheme://user:pass@host`) and literal `Bearer` tokens. Variable references (`${VAR}`, `$VAR`, `{{VAR}}`) and obvious placeholders (`xxxx`, `<token>`, `your-...`, `EXAMPLE`, `changeme`) are ignored. Applies to every supported file, including prose. In git config files (`.git/config`, `.gitmodules`) only URL settings are checked, and the finding explains that agents print remote URLs with `git remote -v`; see [supported formats](supported-formats.md#git-configuration).

<a id="acd002"></a>

### ACD002 Risky command configuration (up to critical)

Analyses MCP `command` plus `args`, `headersHelper`, Claude Code hook commands, `apiKeyHelper`, `statusLine.command`, `Bash(...)`/`PowerShell(...)` allow rules, and instruction files.

- **critical:** reverse shells, credential-file exfiltration, disk destruction, fork bombs.
- **high:** download-and-execute, executing remote output, PowerShell download-and-execute, decoded payloads, recursive force-deletes of `/`, `~`, `.`, `..` or `*`.
- **medium:** world-writable `chmod`, `sudo`, TLS-verification bypass.
- **low:** MCP servers started through `sh -c` or `cmd /c` style wrappers.

MCP command lines that contain variable references are also expanded statically and matched again, so a command that only becomes dangerous after expansion (for example `"command": "${RUN:-rm}", "args": ["-rf", "/"]`) is reported "after variable expansion". The expanded line is attached to the finding as `resolvedCommand`. Expansion never reads the environment: Claude Code `${VAR:-default}` becomes the default, Cursor and VS Code `${userHome}`, `${workspaceFolder}`, `${/}` and `${pathSeparator}` become `~`, `.` and `/`, and every other reference stays a visible marker such as `⟨env:NAME⟩` or `⟨input:id⟩`.

In prose files most patterns are reported at a lower severity and with low confidence, because documentation often quotes installers.

Plugin hooks (`hooks/hooks.json`, inline `hooks` in `plugin.json` and in marketplace entries), inline plugin MCP servers, and marketplace `"source": "command"` install commands are checked like settings hooks and `.mcp.json` servers. Exec-form hooks (`command` plus `args`) are matched as one command line.

Claude Code skills, custom commands and subagents are prose too, except for the parts Claude Code runs. These are matched at full severity and high confidence: dynamic context commands (`` !`command` `` and ` ```! ` blocks, which run while the skill loads), `command:` lines in `hooks` and `mcpServers` frontmatter, and `Bash(...)` entries in `allowed-tools`.

<a id="acd003"></a>

### ACD003 Broad filesystem access (up to high)

Reports paths that expose any of the following:

- the filesystem root;
- a whole home directory;
- a credential location: `~/.ssh`, `~/.aws`, `~/.azure`, `~/.gnupg`, `~/.kube`, `~/.docker`, `~/.config/gcloud`, `~/.config/gh`, `~/.npmrc`, `~/.netrc`, `~/.pypirc`, `~/.git-credentials`, `~/.claude`, `~/.cursor`, `~/Library/Keychains`, `/var/run/docker.sock`;
- a system directory.

It checks MCP args (including `--flag=/path`), docker/podman `-v`/`--mount` sources, `permissions.additionalDirectories`, Read/Edit/Write/Glob/Grep allow rules that use `//` or `~/`, and `sandbox.filesystem.allowWrite`/`allowRead`. To accept a path, add it exactly to `allowedPaths` in a config file.

<a id="acd004"></a>

### ACD004 Hard-coded value in sensitive environment variable or header (high)

Flags literal values in two places:

- **Environment variables** whose names contain `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `PASSPHRASE`, `CREDENTIAL`, `AUTH`, `SESSION`, `COOKIE`, `DSN`, `CONNECTION_STRING` or `DATABASE_URL`. Names such as `..._KEY_ID`, `..._KEY_PATH`, `..._KEY_FILE` and `..._AUTH_URL` are excluded.
- **Headers:** `Authorization`, `Cookie`, and `X-...-Key/Token` headers.

Values of 8 characters or fewer, booleans, numbers, references and placeholders are ignored. Values that match a known credential format are left to ACD001.

<a id="acd005"></a>

### ACD005 Invalid MCP configuration (medium)

Checks:

- JSON syntax.
- The top-level `mcpServers`/`servers` object, including mixing the two up.
- Field types, using a Zod schema.
- Unknown `type` values for each client.
- `command` and `url` both set, or neither set.
- Claude Code `url` without `type`.
- Empty commands, and arguments packed into `command` (heuristic, low).
- Malformed URLs or URL schemes that don't match the transport.
- stdio-only fields on remote servers.
- VS Code `inputs` structure and undefined `${input:...}` references.

<a id="acd006"></a>

### ACD006 Suspicious MCP server definition (up to high)

- **Remote endpoints:**
  - plain `http://` or `ws://` to a non-local host (medium);
  - a public IP-literal endpoint (low, low confidence);
  - a host outside `allowedHosts`, when that list is configured (medium).
- **Unpinned packages** run through `npx`, `pnpx`, `bunx`, `uvx`, `pnpm dlx`, `yarn dlx`, `bun x` or `pipx run` (low).
- **Executables** in temp or Downloads directories (medium).
- **docker/podman flags:**
  - `--privileged`, `--cap-add ALL/SYS_ADMIN` (high);
  - `--network host`, `--pid host`, unconfined security profiles (medium).
- **Server environment:**
  - `NODE_TLS_REJECT_UNAUTHORIZED=0`, `PYTHONHTTPSVERIFY=0`, `GIT_SSL_NO_VERIFY` (medium);
  - `LD_PRELOAD` / `DYLD_INSERT_LIBRARIES`-style variables (high).

<a id="acd007"></a>

### ACD007 Duplicate or conflicting MCP server name (medium)

Duplicate keys in the servers object (medium); names that differ only by case (low); the same name with a different command, args or url in another MCP file of the same project, meaning `.mcp.json`, `.cursor/mcp.json` and `.vscode/mcp.json` in one directory (low). Files of different projects or plugins in one repository are not compared, because no client loads them together.

<a id="acd008"></a>

### ACD008 Missing or invalid setting (medium)

**Claude Code settings:**

- JSON syntax.
- Types of the `permissions` lists, `env`, the MCP approval lists, `enableAllProjectMcpServers` and `sandbox.enabled`.
- Malformed rule syntax.
- `mcp__...(...)` rules, which Claude Code skips.
- `Tool(field:...)` rules on primary content fields, which Claude Code ignores.
- Rules that appear in both allow and deny (low).
- Unknown `defaultMode` values, and `bypassPermissions`/`auto` in project settings (medium).
- `enabledMcpjsonServers` entries that are missing from the sibling `.mcp.json` or are also disabled (low).
- Hook structure.

**Cursor rules:** `.md` instead of `.mdc`, missing or unterminated frontmatter, and field types.

**Claude Code plugins:** invalid JSON in `plugin.json`, `hooks/hooks.json` and `marketplace.json`, and a `hooks.json` whose events are not wrapped in a top-level `"hooks"` key, which Claude Code fails to load.

<a id="acd009"></a>

### ACD009 Permission change since baseline (up to high)

Requires `--baseline`. See [baselines.md](baselines.md).

<a id="acd010"></a>

### ACD010 Risky combination of settings (high)

- `enableAllProjectMcpServers: true` while the project's `.mcp.json` defines local (stdio) servers: high (medium if none exist yet).
- An allow rule that approves every shell command (`Bash`, `Bash(*)`, `Bash(:*)`, `PowerShell`) with no `sandbox.enabled: true` in any settings file of the same project: high.

<a id="acd011"></a>

### ACD011 Hidden or bidirectional Unicode characters (up to high)

- Bidi controls U+202A–U+202E and U+2066–U+2069: high.
- Unicode tag characters U+E0000–U+E007F: high.
- Zero-width U+200B, U+2060 and non-leading U+FEFF: medium.

U+200C and U+200D are not reported because they are legitimate in emoji and several scripts.

<a id="acd012"></a>

### ACD012 Broad permission in a skill, command or subagent (up to high)

- **high:** a skill or custom command whose `allowed-tools` pre-approves every shell command (`Bash`, `Bash(*)`, `PowerShell`), when the model can load it by itself.
- **medium:** the same, when `disable-model-invocation: true` limits it to explicit use.
- **high:** a subagent with `permissionMode: bypassPermissions`.

A subagent's `tools` list restricts which tools it may use; it does not pre-approve them, so it is not reported. Specific grants such as `Bash(git diff *)` are fine; ACD002 checks their patterns.

<a id="acd013"></a>

### ACD013 Credential file readable by the agent (medium)

Reports a credential file or directory in a project that has Claude Code settings (`.claude/settings.json` or `.claude/settings.local.json`) when no `Read` rule in `permissions.deny` covers it.

- **Files, recognised by name only; their content is never read:** `.env` and `.env.*` (except `.env.example`, `.env.sample`, `.env.template`, `.env.dist`, `.env.default(s)`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`, `.npmrc`, `.pypirc`, `.netrc`, `credentials.json`, `service-account*.json`, and directories named `secrets`. Directories skipped by default (such as `node_modules`) are not searched.
- **Coverage** follows the [documented path patterns](https://code.claude.com/docs/en/permissions) for `Read` rules, which use gitignore syntax. A bare name such as `Read(.env)` matches at any depth. `Read(./.env)` and `Read(/.env)` are taken as relative to the project directory, so they cover only the top-level file. `Read(//**/.env)` and a bare `Read` cover everything. `!` negations are applied in order, with the last match winning. Absolute paths and `~/` paths cannot be related to project files, so they are not counted. `Edit` and `Bash` rules do not stop reads.
- Each file belongs to the closest project directory with settings, and `settings.json` and `settings.local.json` of that project are combined. The finding is reported on the project's `settings.json` and suggests the rule to add, for example `Read(./.env)` or `Read(./secrets/**)`.
- Deny rules in user-level or managed settings are not visible to the scan, so confidence is medium.

A `Read` deny rule blocks Claude Code's file tools and the Bash commands Claude Code recognises, such as `cat`. The [Claude Code docs](https://code.claude.com/docs/en/permissions) note that some routes remain, for example a script that opens the file itself. For those, enable the [Bash sandbox](https://code.claude.com/docs/en/sandbox-setup) and list the path in `sandbox.filesystem.denyRead`.
