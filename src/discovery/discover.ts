import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CredentialFile, DiscoveredFile, SkippedFile } from '../types/index.js';
import { createMatcher } from '../util/glob.js';
import { classifyPath, DEFAULT_IGNORED_DIRS } from './classify.js';
import { CREDENTIAL_DIR_NAMES, isCredentialFileName } from './credential-files.js';

export const DEFAULT_MAX_FILE_SIZE = 1024 * 1024; // 1 MiB
export const DEFAULT_MAX_ENTRIES = 200_000;
const MAX_DEPTH = 40;

export interface DiscoveryOptions {
  include?: readonly string[];
  exclude?: readonly string[];
  maxFileSize?: number;
  maxEntries?: number;
  /**
   * Read `.git/config` inside each `.git` directory the walk meets (default
   * true). Only that one file is read; the walk never descends into `.git`.
   */
  gitConfig?: boolean;
}

export interface DiscoveryResult {
  /** Real (symlink-resolved) absolute path of the scan root directory. */
  root: string;
  files: DiscoveredFile[];
  skipped: SkippedFile[];
  /** Credential files and directories found by name (never read). */
  credentialFiles: CredentialFile[];
  /** True when the directory walk stopped early at `maxEntries`. */
  truncated: boolean;
}

/** An error caused by user input (bad path, unsupported file). Maps to exit code 2. */
export class InputError extends Error {
  override name = 'InputError';
}

export function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

export function isWithin(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  if (rel === '') return true;
  return !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..';
}

const byPath = (a: { path: string }, b: { path: string }) =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

/**
 * Finds supported agent configuration files under `target`. Never follows a
 * symlink to a location outside the scan root, never descends into symlinked
 * directories (avoids cycles), and skips oversized files.
 */
export async function discover(
  target: string,
  options: DiscoveryOptions = {},
): Promise<DiscoveryResult> {
  const absolute = path.resolve(target);
  let info;
  try {
    info = await stat(absolute);
  } catch (error) {
    throw new InputError(`Cannot access "${target}": ${errorCode(error)}`);
  }
  const maxFileSize = options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;

  if (info.isFile()) {
    const real = await realpath(absolute);
    const kind =
      classifyPath(toPosix(absolute)) ??
      classifyPath(toPosix(real)) ??
      (await classifyPluginFile(real));
    if (!kind) {
      throw new InputError(
        `"${target}" is not a supported agent configuration file. Run "agentconfig-doctor rules" to see supported formats.`,
      );
    }
    const display = toPosix(path.normalize(target));
    const root = path.dirname(real);
    if (info.size > maxFileSize) {
      return {
        root,
        files: [],
        skipped: [{ path: display, reason: sizeReason(info.size, maxFileSize) }],
        credentialFiles: [],
        truncated: false,
      };
    }
    return {
      root,
      files: [{ path: display, absolutePath: real, kind }],
      skipped: [],
      credentialFiles: [],
      truncated: false,
    };
  }
  if (!info.isDirectory()) {
    throw new InputError(`"${target}" is not a regular file or directory`);
  }

  const root = await realpath(absolute);
  const include = options.include?.length ? createMatcher(options.include) : undefined;
  const exclude = createMatcher(options.exclude ?? []);
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const files: DiscoveredFile[] = [];
  const skipped: SkippedFile[] = [];
  const credentialFiles: CredentialFile[] = [];
  let visited = 0;
  let truncated = false;

  /**
   * Adds `<gitDir>/config` when it is a regular file. A `.git` *file*
   * (worktrees, submodules) never reaches here, and a symlinked config is not
   * followed.
   */
  const addGitConfig = async (gitDir: string): Promise<void> => {
    const rel = `${gitDir}/config`;
    if ((include && !include(rel)) || exclude(rel)) return;
    const abs = path.join(root, rel);
    let info;
    try {
      info = await lstat(abs);
    } catch {
      return; // no config file: nothing to check
    }
    if (info.isSymbolicLink()) {
      skipped.push({ path: rel, reason: 'symlinked git config not followed' });
      return;
    }
    if (!info.isFile()) return;
    if (info.size > maxFileSize) {
      skipped.push({ path: rel, reason: sizeReason(info.size, maxFileSize) });
      return;
    }
    files.push({ path: rel, absolutePath: abs, kind: 'git-config' });
  };

  const walk = async (
    relDir: string,
    depth: number,
    pluginRoot: string | undefined,
  ): Promise<void> => {
    if (truncated) return;
    if (depth > MAX_DEPTH) {
      skipped.push({ path: relDir, reason: `directory nesting exceeds ${MAX_DEPTH} levels` });
      return;
    }
    let entries;
    try {
      entries = await readdir(path.join(root, relDir), { withFileTypes: true });
    } catch (error) {
      skipped.push({ path: relDir || '.', reason: `directory unreadable (${errorCode(error)})` });
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // The nearest directory with a .claude-plugin/plugin.json manifest is the
    // plugin root. A .claude-plugin/ holding only marketplace.json marks a
    // marketplace, whose plugins usually live in sub-directories.
    if (
      entries.some((e) => e.name === '.claude-plugin' && e.isDirectory()) &&
      (await isFile(path.join(root, relDir, '.claude-plugin', 'plugin.json')))
    ) {
      pluginRoot = relDir;
    }

    for (const entry of entries) {
      if (++visited > maxEntries) {
        truncated = true;
        skipped.push({
          path: relDir || '.',
          reason: `stopped after visiting ${maxEntries} entries; narrow the scan path`,
        });
        return;
      }
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const abs = path.join(root, rel);

      if (entry.isDirectory()) {
        if (entry.name === '.git' && options.gitConfig !== false && !exclude(rel)) {
          await addGitConfig(rel);
        }
        if (DEFAULT_IGNORED_DIRS.has(entry.name) || exclude(rel)) continue;
        if (CREDENTIAL_DIR_NAMES.has(entry.name))
          credentialFiles.push({ path: rel, directory: true });
        await walk(rel, depth + 1, pluginRoot);
        continue;
      }

      // Recorded by name only, for ACD013; the file is never opened.
      if (isCredentialFileName(entry.name) && !exclude(rel)) {
        credentialFiles.push({ path: rel, directory: false });
      }
      const kind = classifyPath(rel, { pluginRoot });
      if (entry.isSymbolicLink()) {
        let target: string;
        try {
          target = await realpath(abs);
        } catch {
          if (kind) skipped.push({ path: rel, reason: 'broken symlink' });
          continue;
        }
        const targetIsDir = await isDirectory(target);
        if (!isWithin(root, target)) {
          if (kind || targetIsDir) {
            skipped.push({
              path: rel,
              reason: 'symlink points outside the scan root (not followed)',
            });
          }
          continue;
        }
        if (targetIsDir) {
          if (!DEFAULT_IGNORED_DIRS.has(entry.name) && !exclude(rel)) {
            skipped.push({ path: rel, reason: 'symlinked directory not followed' });
          }
          continue;
        }
      } else if (!entry.isFile()) {
        continue;
      }

      if (!kind) continue;
      if (include && !include(rel)) continue;
      if (exclude(rel)) continue;

      let size: number;
      try {
        size = (await stat(abs)).size;
      } catch (error) {
        skipped.push({ path: rel, reason: `unreadable (${errorCode(error)})` });
        continue;
      }
      if (size > maxFileSize) {
        skipped.push({ path: rel, reason: sizeReason(size, maxFileSize) });
        continue;
      }
      files.push({ path: rel, absolutePath: abs, kind });
    }
  };

  await walk('', 0, undefined);
  files.sort(byPath);
  skipped.sort(byPath);
  credentialFiles.sort(byPath);
  return { root, files, skipped, credentialFiles, truncated };
}

const PLUGIN_COMPONENT_DEPTH = 6;

/**
 * Classifies a single file passed on the command line that may be a plugin
 * component (for example plugin/hooks/hooks.json), by looking for the nearest
 * ancestor directory with a .claude-plugin/plugin.json manifest.
 */
async function classifyPluginFile(file: string): Promise<ReturnType<typeof classifyPath>> {
  let dir = path.dirname(file);
  for (let i = 0; i < PLUGIN_COMPONENT_DEPTH; i++) {
    if (await isFile(path.join(dir, '.claude-plugin', 'plugin.json'))) {
      return classifyPath(toPosix(path.relative(dir, file)), { pluginRoot: '' });
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

export type ReadResult = { ok: true; text: string } | { ok: false; reason: string };

/**
 * Reads a discovered file, re-checking the symlink boundary and size at read
 * time to narrow the window for files that change during the scan.
 */
export async function readDiscoveredFile(
  root: string,
  file: DiscoveredFile,
  maxFileSize = DEFAULT_MAX_FILE_SIZE,
): Promise<ReadResult> {
  try {
    const link = await lstat(file.absolutePath);
    const real = await realpath(file.absolutePath);
    if (link.isSymbolicLink() && !isWithin(root, real)) {
      return { ok: false, reason: 'symlink points outside the scan root (not followed)' };
    }
    const buffer = await readFile(real);
    if (buffer.length > maxFileSize) {
      return { ok: false, reason: sizeReason(buffer.length, maxFileSize) };
    }
    if (buffer.includes(0)) {
      return { ok: false, reason: 'binary content (NUL bytes); not a text config' };
    }
    return { ok: true, text: buffer.toString('utf8') };
  } catch (error) {
    return { ok: false, reason: `unreadable (${errorCode(error)})` };
  }
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

function sizeReason(size: number, max: number): string {
  return `file is ${size} bytes, larger than the ${max}-byte limit (see --max-file-size)`;
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return error instanceof Error ? error.message : String(error);
}
