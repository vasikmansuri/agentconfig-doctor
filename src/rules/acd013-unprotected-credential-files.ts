import type { CredentialFile, JsonDocument } from '../types/index.js';
import { globToRegExp } from '../util/glob.js';
import {
  getSettings,
  isSettingsDocument,
  parsePermissionRule,
  projectDirOf,
  stringsAt,
} from './settings-model.js';
import { findingFor, type Rule, type RuleFinding } from './types.js';

const DOCS = 'https://code.claude.com/docs/en/permissions';

interface ReadPattern {
  negated: boolean;
  matches(rel: string): boolean;
}

/**
 * Turns the specifier of a `Read(...)` deny rule into a matcher for paths
 * relative to the project directory. Read rules use gitignore syntax
 * (https://code.claude.com/docs/en/permissions, "How path patterns match"):
 * a bare name matches at any depth; `./path` and `path` are relative to the
 * working directory and `/path` to the settings source, both taken to be the
 * project directory here; a pattern that starts with `//**` and a slash matches
 * anywhere. Absolute and `~/`
 * paths cannot be related to project files, so they cover nothing.
 */
function readPattern(specifier: string | undefined): ReadPattern | undefined {
  if (specifier === undefined) return { negated: false, matches: () => true };
  let spec = specifier.trim();
  const negated = spec.startsWith('!');
  if (negated) spec = spec.slice(1);
  if (spec === '' || spec === '**' || spec === './**' || spec === '/**' || spec === '//**') {
    return { negated, matches: () => true };
  }
  let anchored = false;
  if (spec.startsWith('//**/')) spec = spec.slice('//**/'.length);
  else if (spec.startsWith('//') || spec.startsWith('~')) return undefined;
  else if (spec.startsWith('/')) [spec, anchored] = [spec.slice(1), true];
  else if (spec.startsWith('./')) [spec, anchored] = [spec.slice(2), true];
  const re = globToRegExp(spec, { anchored });
  return { negated, matches: (rel) => re.test(rel) };
}

/** True when the Read deny rules leave `rel` (a file, or a directory and its contents) blocked. */
function isCovered(patterns: readonly ReadPattern[], file: CredentialFile, rel: string): boolean {
  // A directory counts as covered when a file directly inside it is.
  const probe = file.directory ? `${rel}/x` : rel;
  let covered = false;
  for (const p of patterns) if (p.matches(probe) || p.matches(rel)) covered = !p.negated;
  return covered;
}

function suggestedRule(file: CredentialFile, rel: string): string {
  return file.directory ? `Read(./${rel}/**)` : `Read(./${rel})`;
}

export const unprotectedCredentialFiles: Rule = {
  id: 'ACD013',
  name: 'unprotected-credential-files',
  title: 'Credential file readable by the agent',
  severity: 'medium',
  description:
    'Reports credential files (.env, private keys, .npmrc, credentials.json, secrets/ and similar, recognised by name only) in a project with Claude Code settings when no permissions.deny Read rule covers them.',
  appliesTo: ['claude-settings'],
  why: `Without a Read deny rule, Claude Code's file tools can read the file, and its content then enters the session and its transcript. Claude Code documents Read deny rules for exactly this (${DOCS}). Deny rules in user-level or managed settings are not visible to this scan.`,
  remediation: `Add a Read deny rule for the file to "permissions.deny" in the project's .claude/settings.json. Read deny rules also block Bash commands Claude Code recognises, such as cat, but not every route: a script that opens the file itself can still read it. To block those too, enable the Bash sandbox and list the path in "sandbox.filesystem.denyRead" (https://code.claude.com/docs/en/sandbox-setup).`,
  check(ctx) {
    if (ctx.credentialFiles.length === 0) return [];
    const projects = new Map<string, (JsonDocument & { kind: 'claude-settings' })[]>();
    for (const doc of ctx.documents) {
      if (!isSettingsDocument(doc)) continue;
      const dir = projectDirOf(doc.path);
      projects.set(dir, [...(projects.get(dir) ?? []), doc]);
    }
    if (projects.size === 0) return [];

    // Each credential file belongs to the deepest project directory that contains it.
    const owner = (path: string) =>
      [...projects.keys()]
        .filter((dir) => dir === '' || path.startsWith(`${dir}/`))
        .sort((a, b) => b.length - a.length)[0];

    const findings: RuleFinding[] = [];
    for (const [dir, docs] of projects) {
      const patterns = docs
        .flatMap((doc) => stringsAt(getSettings(doc), ['permissions', 'deny']))
        .map((entry) => parsePermissionRule(entry.value))
        .filter((rule) => rule?.tool === 'Read')
        .map((rule) => readPattern(rule?.specifier))
        .filter((p): p is ReadPattern => p !== undefined);
      // Report on settings.json, which is shared, when the project has one.
      const target =
        docs.find((d) => d.path.endsWith('/settings.json') || d.path === '.claude/settings.json') ??
        docs[0]!;
      for (const file of ctx.credentialFiles) {
        if (owner(file.path) !== dir) continue;
        const rel = dir === '' ? file.path : file.path.slice(dir.length + 1);
        if (isCovered(patterns, file, rel)) continue;
        const rule = suggestedRule(file, rel);
        findings.push(
          findingFor(target, {
            severity: 'medium',
            confidence: 'medium',
            message: `${file.directory ? 'Directory' : 'Credential file'} "${file.path}" is not covered by a Read deny rule, so Claude Code's file tools can read it. Add "${rule}" to permissions.deny.`,
            evidence: rule,
            location: target.locate(['permissions', 'deny']) ?? target.locate(['permissions']),
            key: `unprotected:${file.path}`,
          }),
        );
      }
    }
    return findings;
  },
};
