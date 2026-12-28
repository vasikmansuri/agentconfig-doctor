import { describe, expect, it } from 'vitest';
import { isCredentialFileName } from '../../src/discovery/credential-files.js';
import type { CredentialFile } from '../../src/types/index.js';
import { analyze, byRule, json } from '../helpers.js';

const files = (...paths: string[]): CredentialFile[] =>
  paths.map((p) => ({ path: p.replace(/\/$/, ''), directory: p.endsWith('/') }));

const settings = (deny: string[] = []) => json({ permissions: { deny } });

function acd013(tree: Record<string, string>, credentialFiles: CredentialFile[]) {
  return byRule(analyze(tree, { credentialFiles }), 'ACD013');
}

describe('isCredentialFileName', () => {
  it.each([
    '.env',
    '.env.local',
    '.env.production',
    'server.pem',
    'tls.key',
    'client.p12',
    'id_rsa',
    'id_ed25519',
    '.npmrc',
    '.pypirc',
    '.netrc',
    'credentials.json',
    'service-account-prod.json',
  ])('recognises %s', (name) => expect(isCredentialFileName(name)).toBe(true));

  it.each([
    '.env.example',
    '.env.sample',
    '.env.template',
    'id_rsa.pub',
    'env.ts',
    'keys.md',
    'package.json',
  ])('ignores %s', (name) => expect(isCredentialFileName(name)).toBe(false));
});

describe('ACD013 credential files readable by the agent', () => {
  it('reports a .env file when the settings have no Read deny rule', () => {
    const findings = acd013({ '.claude/settings.json': settings() }, files('.env'));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      file: '.claude/settings.json',
      severity: 'medium',
      evidence: 'Read(./.env)',
    });
    expect(findings[0]!.message).toContain('"Read(./.env)"');
    expect(findings[0]!.remediation).toContain('sandbox.filesystem.denyRead');
  });

  it.each([
    ['Read(./.env)'],
    ['Read(.env)'],
    ['Read(**/.env)'],
    ['Read(/.env)'],
    ['Read(//**/.env)'],
    ['Read'],
    ['Read(./.env*)'],
  ])('accepts %s as covering .env', (rule) => {
    expect(acd013({ '.claude/settings.json': settings([rule]) }, files('.env'))).toEqual([]);
  });

  it('applies gitignore depth rules: bare names match nested files, ./ does not', () => {
    const nested = files('packages/api/.env');
    expect(acd013({ '.claude/settings.json': settings(['Read(.env)']) }, nested)).toEqual([]);
    expect(acd013({ '.claude/settings.json': settings(['Read(./.env)']) }, nested)).toHaveLength(1);
  });

  it('covers .env.* files and directories with glob rules', () => {
    const tree = {
      '.claude/settings.json': settings(['Read(./.env)', 'Read(./.env.*)', 'Read(./secrets/**)']),
    };
    expect(acd013(tree, files('.env', '.env.local', 'secrets/'))).toEqual([]);
    expect(
      acd013({ '.claude/settings.json': settings(['Read(./.env)']) }, files('secrets/'))[0]!
        .evidence,
    ).toBe('Read(./secrets/**)');
  });

  it('honours negated rules (last match wins)', () => {
    const tree = { '.claude/settings.json': settings(['Read(.env*)', 'Read(!.env.local)']) };
    expect(acd013(tree, files('.env', '.env.local')).map((f) => f.evidence)).toEqual([
      'Read(./.env.local)',
    ]);
  });

  it('ignores Edit, Bash, absolute and home-directory rules', () => {
    const tree = {
      '.claude/settings.json': settings([
        'Edit(./.env)',
        'Bash(cat .env)',
        'Read(~/.env)',
        'Read(//Users/someone/project/.env)',
      ]),
    };
    expect(acd013(tree, files('.env'))).toHaveLength(1);
  });

  it('combines settings.json and settings.local.json of one project', () => {
    const tree = {
      '.claude/settings.json': settings(),
      '.claude/settings.local.json': settings(['Read(./.env)']),
    };
    expect(acd013(tree, files('.env'))).toEqual([]);
  });

  it('assigns each file to the closest project with settings', () => {
    const tree = {
      '.claude/settings.json': settings(['Read(./.env)']),
      'apps/web/.claude/settings.json': settings(),
    };
    const findings = acd013(tree, files('.env', 'apps/web/.env'));
    expect(findings.map((f) => [f.file, f.evidence])).toEqual([
      ['apps/web/.claude/settings.json', 'Read(./.env)'],
    ]);
  });

  it('reports nothing without Claude Code settings or credential files', () => {
    expect(acd013({ 'CLAUDE.md': 'Use the API.' }, files('.env'))).toEqual([]);
    expect(acd013({ '.claude/settings.json': settings() }, [])).toEqual([]);
  });
});
