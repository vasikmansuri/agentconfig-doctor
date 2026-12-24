/**
 * Minimal, read-only reading of git config files (`.git/config`,
 * `.gitmodules`). Only the settings that can carry credentials are located;
 * nothing else in the file is interpreted, and git itself is never run.
 */

/** Settings whose values are URLs (or headers) that can embed credentials, by section. */
const CREDENTIAL_KEYS: Record<string, readonly string[]> = {
  remote: ['url', 'pushurl'],
  submodule: ['url'],
  url: ['insteadof', 'pushinsteadof'],
  http: ['extraheader'],
};

/** Sections whose subsection name is itself a URL, e.g. `[url "https://user:token@host/"]`. */
const URL_SUBSECTIONS = new Set(['url', 'http']);

const SECTION = /^\s*\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\\n]|\\.)*)")?\s*\]/;
const ENTRY = /^\s*([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*?)\s*$/;

/**
 * Character ranges `[start, end)` of git config values that can hold
 * credentials: remote and submodule URLs, `insteadOf` rewrites, URL
 * subsection names and `http.extraHeader`.
 */
export function gitCredentialRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let section = '';
  let offset = 0;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const header = SECTION.exec(line);
    if (header) {
      // `[remote.origin]` (old syntax) names the section before the first dot.
      section = (header[1] ?? '').split('.')[0]!.toLowerCase();
      const sub = header[2];
      if (sub !== undefined && URL_SUBSECTIONS.has(section)) {
        const start = offset + line.indexOf('"') + 1;
        ranges.push([start, start + sub.length]);
      }
    } else {
      const entry = ENTRY.exec(line);
      const key = entry?.[1]?.toLowerCase();
      const value = entry?.[2];
      if (key && value && CREDENTIAL_KEYS[section]?.includes(key)) {
        const start = offset + line.lastIndexOf(value);
        ranges.push([start, start + value.length]);
      }
    }
    offset += rawLine.length + 1;
  }
  return ranges;
}

/** True for `.gitmodules`, which is committed with the repository. */
export function isCommittedGitConfig(posixPath: string): boolean {
  return posixPath === '.gitmodules' || posixPath.endsWith('/.gitmodules');
}
