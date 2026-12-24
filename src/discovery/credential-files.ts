/**
 * Credential files recognised by name only. Their content is never read:
 * ACD013 only needs to know that a file with such a name exists.
 */

const EXACT_NAMES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  'credentials.json',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
]);

/** `.env.*` files that hold examples rather than values. */
const ENV_TEMPLATE = /^\.env\.(?:example|sample|template|dist|defaults?)$/i;

const KEY_EXTENSIONS = /\.(?:pem|key|p12|pfx)$/i;

const SERVICE_ACCOUNT = /^service-account[^/]*\.json$/i;

/** Directory names whose contents are treated as credentials. */
export const CREDENTIAL_DIR_NAMES: ReadonlySet<string> = new Set(['secrets']);

/** True when a file name marks a credential file, judged by name only. */
export function isCredentialFileName(name: string): boolean {
  if (EXACT_NAMES.has(name)) return true;
  if (name.startsWith('.env.')) return !ENV_TEMPLATE.test(name);
  return KEY_EXTENSIONS.test(name) || SERVICE_ACCOUNT.test(name);
}
