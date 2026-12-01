import type { ConfigDocument, ConfigKind, JsonDocument, JsonPath } from '../types/index.js';
import { MCP_KINDS } from '../types/index.js';
import { isRecord } from '../util/text.js';

export type Transport = 'stdio' | 'http' | 'sse' | 'ws' | 'unknown';

export interface McpServer {
  doc: JsonDocument;
  name: string;
  /** Raw server definition (may be any JSON type when invalid). */
  def: unknown;
  path: JsonPath;
  transport: Transport;
  command?: string | undefined;
  args: string[];
  env: Record<string, unknown>;
  url?: string | undefined;
  headers: Record<string, unknown>;
}

export function serversKey(kind: ConfigKind): 'servers' | 'mcpServers' {
  return kind === 'vscode-mcp' ? 'servers' : 'mcpServers';
}

export function isMcpDocument(
  doc: ConfigDocument,
): doc is JsonDocument & { kind: 'claude-mcp' | 'cursor-mcp' | 'vscode-mcp' } {
  return doc.format === 'json' && MCP_KINDS.includes(doc.kind);
}

/** Fields that mark a top-level entry as a server definition in the bare-map layout. */
const SERVER_DEFINITION_FIELDS = [
  'command',
  'url',
  'type',
  'args',
  'env',
  'headers',
  'envFile',
  'cwd',
] as const;

/** True when a value is shaped like an MCP server definition. */
export function looksLikeServerDefinition(value: unknown): boolean {
  return isRecord(value) && SERVER_DEFINITION_FIELDS.some((field) => field in value);
}

/**
 * True when the top level of a document is itself the server map: the
 * "bare map" layout Anthropic's official plugins ship in their `.mcp.json`
 * files, with no wrapper object.
 */
export function isBareServerMap(rootValue: Record<string, unknown>): boolean {
  const values = Object.values(rootValue);
  return values.length > 0 && values.every(looksLikeServerDefinition);
}

const PLUGIN_MANIFEST_SUFFIX = '/.claude-plugin/plugin.json';

/**
 * True when `doc` sits in a Claude Code plugin root: a directory that also
 * holds a `.claude-plugin/plugin.json` manifest, as evidenced by a
 * claude-plugin-manifest document in the same scan. The bare-map layout is
 * only accepted there; a bare map anywhere else is reported as a missing
 * wrapper, because at a project root it more likely means no servers load.
 */
export function isAtPluginRoot(doc: ConfigDocument, docs: readonly ConfigDocument[]): boolean {
  const dir = doc.path.includes('/') ? doc.path.slice(0, doc.path.lastIndexOf('/')) : '';
  return docs.some((other) => {
    if (other.kind !== 'claude-plugin-manifest') return false;
    if (other.path === '.claude-plugin/plugin.json') return dir === '';
    return (
      other.path.endsWith(PLUGIN_MANIFEST_SUFFIX) &&
      other.path.slice(0, -PLUGIN_MANIFEST_SUFFIX.length) === dir
    );
  });
}

export function normaliseTransport(type: unknown, def: Record<string, unknown>): Transport {
  if (typeof type === 'string') {
    const t = type.toLowerCase();
    if (t === 'stdio') return 'stdio';
    if (t === 'http' || t === 'streamable-http') return 'http';
    if (t === 'sse') return 'sse';
    if (t === 'ws') return 'ws';
    return 'unknown';
  }
  if (typeof def.url === 'string') return 'http';
  if (typeof def.command === 'string') return 'stdio';
  return 'unknown';
}

/**
 * JSON paths of the server maps a document defines: the top-level servers
 * object of an MCP file, inline `mcpServers` in a plugin manifest, and inline
 * `mcpServers` in marketplace plugin entries. Paths and bundles referenced by
 * a manifest are not followed.
 */
function serverContainers(doc: JsonDocument, docs: readonly ConfigDocument[]): JsonPath[] {
  if (!isRecord(doc.value)) return [];
  if (isMcpDocument(doc)) {
    // Bare-map layout: the top level is the server map. Only accepted at a
    // plugin root (see isAtPluginRoot); otherwise the wrapper is missing.
    if (
      doc.kind === 'claude-mcp' &&
      !isRecord(doc.value[serversKey(doc.kind)]) &&
      isBareServerMap(doc.value) &&
      isAtPluginRoot(doc, docs)
    ) {
      return [[]];
    }
    return [[serversKey(doc.kind)]];
  }
  if (doc.kind === 'claude-plugin-manifest') return [['mcpServers']];
  if (doc.kind === 'claude-marketplace' && Array.isArray(doc.value.plugins)) {
    return doc.value.plugins.map((_, i): JsonPath => ['plugins', i, 'mcpServers']);
  }
  return [];
}

function valueAt(root: unknown, path: JsonPath): unknown {
  let value = root;
  for (const segment of path) {
    if (Array.isArray(value) && typeof segment === 'number') value = value[segment];
    else if (isRecord(value) && typeof segment === 'string') value = value[segment];
    else return undefined;
  }
  return value;
}

/** Returns the server definitions of a parsed MCP document or plugin file. */
export function getMcpServers(
  doc: ConfigDocument,
  docs: readonly ConfigDocument[] = [doc],
): McpServer[] {
  if (doc.format !== 'json') return [];
  return serverContainers(doc, docs).flatMap((containerPath) => {
    const container = valueAt(doc.value, containerPath);
    return isRecord(container) ? serversIn(doc, container, containerPath) : [];
  });
}

function serversIn(
  doc: JsonDocument,
  container: Record<string, unknown>,
  containerPath: JsonPath,
): McpServer[] {
  return Object.entries(container).map(([name, def]) => {
    const record = isRecord(def) ? def : {};
    return {
      doc,
      name,
      def,
      path: [...containerPath, name],
      transport: normaliseTransport(record.type, record),
      command: typeof record.command === 'string' ? record.command : undefined,
      args: Array.isArray(record.args)
        ? record.args.filter((a): a is string => typeof a === 'string')
        : [],
      env: isRecord(record.env) ? record.env : {},
      url: typeof record.url === 'string' ? record.url : undefined,
      headers: isRecord(record.headers) ? record.headers : {},
    };
  });
}

export function allMcpServers(docs: readonly ConfigDocument[]): McpServer[] {
  return docs.flatMap((doc) => getMcpServers(doc, docs));
}

/** Command line as a single string, for pattern matching only (never executed). */
export function commandLine(server: McpServer): string {
  return [server.command ?? '', ...server.args].join(' ').trim();
}

export function basenameOf(command: string): string {
  const base = command.split(/[\\/]/).pop() ?? command;
  return base.toLowerCase();
}
