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
export function isBareServerMap(root: Record<string, unknown>): boolean {
  const values = Object.values(root);
  return values.length > 0 && values.every(looksLikeServerDefinition);
}

function toMcpServers(
  doc: JsonDocument & { kind: 'claude-mcp' | 'cursor-mcp' | 'vscode-mcp' },
  container: Record<string, unknown>,
  prefix: JsonPath,
): McpServer[] {
  return Object.entries(container).map(([name, def]) => {
    const record = isRecord(def) ? def : {};
    return {
      doc,
      name,
      def,
      path: [...prefix, name],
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

/** Returns the server definitions of a parsed MCP document. */
export function getMcpServers(doc: ConfigDocument): McpServer[] {
  if (!isMcpDocument(doc) || !isRecord(doc.value)) return [];
  const key = serversKey(doc.kind);
  const container = doc.value[key];
  if (isRecord(container)) return toMcpServers(doc, container, [key]);
  // Plugin bare-map layout: the top level is the server map (Claude Code only).
  if (doc.kind === 'claude-mcp' && isBareServerMap(doc.value)) {
    return toMcpServers(doc, doc.value, []);
  }
  return [];
}

export function allMcpServers(docs: readonly ConfigDocument[]): McpServer[] {
  return docs.flatMap(getMcpServers);
}

/** Command line as a single string, for pattern matching only (never executed). */
export function commandLine(server: McpServer): string {
  return [server.command ?? '', ...server.args].join(' ').trim();
}

export function basenameOf(command: string): string {
  const base = command.split(/[\\/]/).pop() ?? command;
  return base.toLowerCase();
}
