import { describe, expect, it } from 'vitest';
import { gitCredentialRanges, isCommittedGitConfig } from '../../src/util/git-config.js';

const values = (text: string) => gitCredentialRanges(text).map(([s, e]) => text.slice(s, e));

describe('gitCredentialRanges', () => {
  it('finds remote, submodule and rewrite URLs', () => {
    const text = [
      '[core]',
      '\tbare = false',
      '[remote "origin"]',
      '\turl = https://example.com/org/repo.git',
      '\tpushurl = https://push.example.com/org/repo.git',
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
      '[submodule "lib"]',
      '\turl = https://example.com/org/lib.git',
      '[url "https://mirror.example.com/"]',
      '\tinsteadOf = https://example.com/',
      '[http "https://example.com/"]',
      '\textraHeader = X-Test: 1',
    ].join('\n');
    expect(values(text)).toEqual([
      'https://example.com/org/repo.git',
      'https://push.example.com/org/repo.git',
      'https://example.com/org/lib.git',
      'https://mirror.example.com/',
      'https://example.com/',
      'https://example.com/',
      'X-Test: 1',
    ]);
  });

  it('ignores settings that cannot hold a URL credential', () => {
    const text = [
      '[user]',
      '\tname = Someone',
      '[alias]',
      '\turl = https://not-a-remote.example.com/',
      '[branch "main"]',
      '\tremote = origin',
    ].join('\n');
    expect(values(text)).toEqual([]);
  });

  it('handles CRLF line endings, upper-case keys and the old [remote.origin] syntax', () => {
    const text = '[remote.origin]\r\n\tURL = https://example.com/a.git\r\n';
    expect(values(text)).toEqual(['https://example.com/a.git']);
  });

  it('knows which git config file is committed', () => {
    expect(isCommittedGitConfig('.gitmodules')).toBe(true);
    expect(isCommittedGitConfig('vendor/lib/.gitmodules')).toBe(true);
    expect(isCommittedGitConfig('.git/config')).toBe(false);
  });
});
