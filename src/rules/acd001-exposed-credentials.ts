import { CONFIG_KINDS } from '../types/index.js';
import { gitCredentialRanges, isCommittedGitConfig } from '../util/git-config.js';
import { findSecrets, redactSecret, type SecretMatch } from '../util/secrets.js';
import { shortHash } from '../util/text.js';
import type { ConfigDocument } from '../types/index.js';
import { findingFor, type Rule } from './types.js';

const GIT_REMEDIATION =
  'Rotate the credential with its provider first: assume it is compromised. Then remove it from the URL, for example "git remote set-url origin https://host/org/repo.git", or edit .gitmodules and run "git submodule sync". Let git get credentials from a credential helper (such as Git Credential Manager or the macOS keychain helper) or from "gh auth login" instead of storing a token in the URL.';

function gitMessage(doc: ConfigDocument, match: SecretMatch): string {
  const what = `${match.pattern.name} pattern found in a git URL setting.`;
  return isCommittedGitConfig(doc.path)
    ? `${what} .gitmodules is committed, so everyone who can read the repository can read the credential. The value is redacted.`
    : `${what} Agents print remote URLs when they run "git remote -v" or "git config --list", which copies the credential into the session and its transcript. The value is redacted.`;
}

export const exposedCredentials: Rule = {
  id: 'ACD001',
  name: 'exposed-credentials',
  title: 'Potential exposed credential',
  severity: 'critical',
  description:
    'Detects strings that match well-known credential formats (cloud, VCS, AI provider, payment and chat tokens, private keys, JWTs, passwords embedded in URLs, literal bearer tokens).',
  appliesTo: CONFIG_KINDS,
  why: 'Agent configuration files are routinely committed, shared, and copied between machines. A credential stored in one is exposed to everyone who can read the repository and to every tool the agent runs.',
  remediation:
    'Remove the value from the file, rotate the credential with its provider (assume it is compromised if it was ever committed), and reference it through an environment variable instead, for example "${API_KEY}" in .mcp.json or "${env:API_KEY}" in .cursor/mcp.json.',
  check(ctx) {
    return ctx.documents.flatMap((doc) => {
      // In git config files only URL settings are checked; the rest is not agent content.
      const ranges = doc.kind === 'git-config' ? gitCredentialRanges(doc.text) : undefined;
      return findSecrets(doc.text)
        .filter((m) => !ranges || ranges.some(([start, end]) => m.start >= start && m.start < end))
        .map((match) =>
          findingFor(doc, {
            severity: match.pattern.severity,
            confidence: match.pattern.confidence,
            message: ranges
              ? gitMessage(doc, match)
              : `${match.pattern.name} pattern found. The value is redacted; verify whether it is a live credential.`,
            evidence: redactSecret(match.secret, match.pattern),
            location: doc.locateOffset(match.start),
            remediation: ranges ? GIT_REMEDIATION : undefined,
            key: `${match.pattern.id}:${shortHash(match.secret)}`,
          }),
        );
    });
  },
};
