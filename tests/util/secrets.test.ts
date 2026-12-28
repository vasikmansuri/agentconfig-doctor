import { describe, expect, it } from 'vitest';
import {
  findSecrets,
  isPlaceholderValue,
  isVariableReference,
  redactLiteral,
  redactSecret,
  scrubSecrets,
  SECRET_PATTERNS,
} from '../../src/util/secrets.js';
import { fake } from '../helpers.js';

const cases: [string, string][] = [
  ['github-token', fake.github()],
  ['github-fine-grained-token', fake.githubFineGrained()],
  ['gitlab-token', fake.gitlab()],
  ['gitlab-other-token', fake.gitlabOther('rt')],
  ['anthropic-api-key', fake.anthropic()],
  ['openai-api-key', fake.openai()],
  ['aws-access-key-id', fake.aws()],
  ['slack-token', fake.slack()],
  ['stripe-live-key', fake.stripeLive()],
  ['stripe-test-key', fake.stripeTest()],
  ['google-api-key', fake.google()],
  ['npm-token', fake.npm()],
  ['huggingface-token', fake.huggingface()],
  ['notion-token', fake.notion()],
  ['tavily-api-key', fake.tavily()],
  ['perplexity-api-key', fake.perplexity()],
  ['pypi-token', fake.pypi()],
  ['supabase-secret-key', fake.supabaseSecret()],
  ['jwt', fake.jwt()],
  ['private-key', fake.privateKey()],
  ['slack-webhook', fake.slackWebhook()],
];

describe('findSecrets', () => {
  it.each(cases)('detects %s', (id, secret) => {
    const matches = findSecrets(`{"value": "${secret}"}`);
    expect(matches.map((m) => m.pattern.id)).toContain(id);
  });

  it('covers every pattern with a positive test', () => {
    const tested = new Set([
      ...cases.map(([id]) => id),
      'aws-secret-access-key',
      'url-credentials',
      'bearer-token',
      'gitlab-session-cookie',
      'azure-storage-account-key',
    ]);
    for (const p of SECRET_PATTERNS) expect(tested.has(p.id), p.id).toBe(true);
  });

  it('detects an AWS secret access key assignment', () => {
    const text = `aws_secret_access_key = ${'Qz7Wx3Kp9Lm2/+Ab'.repeat(3).slice(0, 40)}`;
    expect(findSecrets(text).map((m) => m.pattern.id)).toContain('aws-secret-access-key');
  });

  it('detects passwords in URLs but not variable references', () => {
    expect(findSecrets('postgres://admin:Hunter2Hunter2@db.internal:5432/x')[0]?.secret).toBe(
      'Hunter2Hunter2',
    );
    expect(findSecrets('postgres://admin:${DB_PASSWORD}@db.internal/x')).toHaveLength(0);
    expect(findSecrets('postgres://admin:$DB_PASSWORD@db.internal/x')).toHaveLength(0);
  });

  it('detects literal bearer tokens but not references', () => {
    expect(findSecrets('Bearer Zq8Ww2Lk5Pp7Rt3Yu1Io9As4')[0]?.pattern.id).toBe('bearer-token');
    expect(findSecrets('Bearer ${API_TOKEN}')).toHaveLength(0);
    expect(findSecrets('Bearer ${input:token}')).toHaveLength(0);
  });

  it('ignores placeholders and documentation examples', () => {
    expect(findSecrets('sk-ant-your-key-goes-here-xxxxxxxxxxxx')).toHaveLength(0);
    expect(findSecrets(['AKIA', 'IOSFODNN7EXAMPLE'].join(''))).toHaveLength(0);
    expect(findSecrets('postgres://user:<password>@localhost/db')).toHaveLength(0);
    expect(findSecrets('postgres://user:****@localhost/db')).toHaveLength(0);
  });

  it('does not flag ordinary configuration text', () => {
    expect(findSecrets('{"command": "npx", "args": ["-y", "@scope/server@1.2.3"]}')).toHaveLength(
      0,
    );
    expect(findSecrets('sk-short')).toHaveLength(0);
    expect(findSecrets('task-runner-for-the-project')).toHaveLength(0);
  });

  it('detects distinctive vendor tokens glued to other text, but not generic prefixes', () => {
    expect(findSecrets(`prefixJ${fake.github()}`).map((m) => m.pattern.id)).toEqual([
      'github-token',
    ]);
    expect(findSecrets(`name${fake.npm()}`).map((m) => m.pattern.id)).toEqual(['npm-token']);
    expect(findSecrets('task-runner-for-the-project-abc')).toHaveLength(0);
  });

  it('does not report Anthropic keys as OpenAI keys', () => {
    expect(findSecrets(fake.anthropic()).map((m) => m.pattern.id)).toEqual(['anthropic-api-key']);
  });

  it('returns non-overlapping matches in order', () => {
    const matches = findSecrets(`${fake.github()} and ${fake.npm()}`);
    expect(matches).toHaveLength(2);
    expect(matches[0]!.start).toBeLessThan(matches[1]!.start);
  });
});

describe('redaction', () => {
  it('keeps at most the public prefix', () => {
    const secret = fake.github();
    const [m] = findSecrets(secret);
    const redacted = redactSecret(secret, m!.pattern);
    expect(redacted).toBe('ghp_****');
    expect(redacted).not.toContain(secret.slice(4, 10));
  });

  it('never reveals more than half of a value', () => {
    expect(redactSecret('abcd', { ...SECRET_PATTERNS[1]!, keepPrefix: 10 })).toBe('ab****');
  });

  it('reveals nothing for patterns without a public prefix', () => {
    expect(redactSecret('Hunter2Hunter2')).toBe('****');
    expect(redactLiteral('topsecretvalue')).toBe('**** (14 chars)');
  });

  it('keeps only the header of a private key', () => {
    const [m] = findSecrets(fake.privateKey());
    expect(redactSecret(m!.secret, m!.pattern)).toBe('-----BEGIN RSA PRIVATE KEY-----****');
  });

  it('scrubs every secret from arbitrary text', () => {
    const secrets = cases.map(([, s]) => s);
    const scrubbed = scrubSecrets(secrets.join(' | '));
    for (const s of secrets) expect(scrubbed).not.toContain(s);
    expect(scrubSecrets('nothing to see')).toBe('nothing to see');
  });
});

describe('vendor tokens with dot-separated segments', () => {
  const dotted = fake.gitlabDotted();
  const tail = dotted.slice(dotted.indexOf('.'));

  it('matches the whole token, including every segment', () => {
    const [m] = findSecrets(`{"token": "${dotted}"}`);
    expect(m!.pattern.id).toBe('gitlab-token');
    expect(m!.secret).toBe(dotted);
  });

  it('redacts the segments too, in a remote URL with credentials', () => {
    const url = `https://some.user:${dotted}@gitlab.com/org/repo.git`;
    const scrubbed = scrubSecrets(url);
    expect(scrubbed).toBe('https://some.user:glpat-****@gitlab.com/org/repo.git');
    expect(scrubbed).not.toContain(tail);
    expect(findSecrets(url)).toHaveLength(1);
  });

  it('does not consume a dot that ends a sentence', () => {
    const plain = fake.gitlab();
    expect(scrubSecrets(`The token is ${plain}. Rotate it.`)).toBe(
      'The token is glpat-****. Rotate it.',
    );
    expect(scrubSecrets(`${plain}.`)).toBe('glpat-****.');
  });

  it('stops at characters that cannot be part of a token', () => {
    expect(scrubSecrets(`${dotted}/path`)).toBe('glpat-****/path');
    expect(scrubSecrets(`"${dotted}",`)).toBe('"glpat-****",');
    expect(scrubSecrets(`${fake.gitlab()}..x`)).toBe('glpat-****..x');
  });

  it('leaves patterns without a distinctive prefix unchanged', () => {
    const [m] = findSecrets(fake.jwt());
    expect(m!.secret).toBe(fake.jwt());
    expect(findSecrets('postgres://admin:Hunter2Hunter2@db.internal/x')[0]?.secret).toBe(
      'Hunter2Hunter2',
    );
  });

  it('never shows more than the public prefix', () => {
    const [m] = findSecrets(dotted);
    expect(redactSecret(m!.secret, m!.pattern)).toBe('glpat-****');
  });
});

describe('GitLab token prefixes', () => {
  // Every prefix in https://docs.gitlab.com/security/tokens/#token-prefixes
  // except glpat-, which has its own pattern.
  const kinds = [
    'oas',
    'dt',
    'rt',
    'rtr',
    'cbt',
    'jsrt',
    'ptt',
    'ft',
    'imt',
    'agent',
    'wt',
    'soat',
    'ffct',
    'hcat',
  ];

  it.each(kinds)('detects gl%s- tokens', (kind) => {
    const token = fake.gitlabOther(kind);
    const [m] = findSecrets(`{"env": {"GITLAB_TOKEN": "${token}"}}`);
    expect(m!.pattern.id).toBe('gitlab-other-token');
    expect(m!.secret).toBe(token);
  });

  it.each(kinds)('keeps only the gl%s- prefix when redacting', (kind) => {
    const token = fake.gitlabOther(kind);
    const [m] = findSecrets(token);
    expect(redactSecret(m!.secret, m!.pattern)).toBe(`gl${kind}-****`);
    expect(scrubSecrets(`token ${token} here`)).toBe(`token gl${kind}-**** here`);
  });

  it('does not report unknown prefixes, short payloads or the bare prefix', () => {
    const payload = fake.gitlabOther('rt').slice('glrt-'.length);
    expect(findSecrets(['gl', 'xyz-', payload].join(''))).toHaveLength(0);
    expect(findSecrets(['gl', 'rt-', 'Qz7Wx3Kp9'].join(''))).toHaveLength(0);
    expect(findSecrets('Runner tokens start with glrt- or glrtr-.')).toHaveLength(0);
  });

  it('reads glrtr- as one prefix, not glrt- followed by r', () => {
    const [m] = findSecrets(fake.gitlabOther('rtr'));
    expect(redactSecret(m!.secret, m!.pattern)).toBe('glrtr-****');
  });

  it('redacts a runner token in a remote URL, including dotted segments', () => {
    const token = `${fake.gitlabOther('dt')}.01.${'k3m9q2x7a'}`;
    const url = `https://deploy:${token}@gitlab.com/org/repo.git`;
    expect(findSecrets(url)).toHaveLength(1);
    expect(scrubSecrets(url)).toBe('https://deploy:gldt-****@gitlab.com/org/repo.git');
  });

  it('detects the session cookie and redacts the whole value', () => {
    const cookie = fake.gitlabSession();
    const value = cookie.slice(cookie.indexOf('=') + 1);
    const header = `Cookie: ${cookie}; other=1`;
    const [m] = findSecrets(header);
    expect(m!.pattern.id).toBe('gitlab-session-cookie');
    expect(m!.secret).toBe(value);
    const scrubbed = scrubSecrets(header);
    expect(scrubbed).not.toContain(value);
    expect(scrubbed).toContain('_gitlab_session=');
  });

  it('ignores session cookie placeholders and references', () => {
    expect(findSecrets('_gitlab_session=${GITLAB_SESSION}')).toHaveLength(0);
    expect(findSecrets('_gitlab_session=<your-session-cookie>')).toHaveLength(0);
    expect(findSecrets('_gitlab_session=short')).toHaveLength(0);
  });
});

describe('API keys common in MCP server env blocks', () => {
  const keys: [string, () => string, string][] = [
    ['notion-token', fake.notion, 'ntn_****'],
    ['tavily-api-key', fake.tavily, 'tvly-****'],
    ['perplexity-api-key', fake.perplexity, 'pplx-****'],
  ];

  it.each(keys)(
    'detects %s in an MCP env block and redacts it to the prefix',
    (id, make, redacted) => {
      const key = make();
      const text = `{"env": {"API_KEY": "${key}"}}`;
      const [m] = findSecrets(text);
      expect(m!.pattern.id).toBe(id);
      expect(m!.secret).toBe(key);
      expect(redactSecret(m!.secret, m!.pattern)).toBe(redacted);
      expect(scrubSecrets(text)).toBe(`{"env": {"API_KEY": "${redacted}"}}`);
    },
  );

  it.each(keys)('detects %s in a bearer header and in prose', (id, make, redacted) => {
    const key = make();
    expect(findSecrets(`Authorization: Bearer ${key}`).map((m) => m.pattern.id)).toEqual([id]);
    expect(scrubSecrets(`Use ${key}.`)).toBe(`Use ${redacted}.`);
  });

  it('ignores the documented placeholders, model IDs and short values', () => {
    for (const text of [
      'tvly-YOUR_API_KEY',
      'NOTION_API_KEY=ntn_...',
      'pplx-1234567890abcdef',
      'model: pplx-decider-latest',
      'model: pplx-7b-online-chat-model-v2',
      ['nt', 'n_', 'short123'].join(''),
      'tvly-${TAVILY_API_KEY}',
    ]) {
      expect(findSecrets(text), text).toEqual([]);
    }
  });

  it('does not treat other ntn_ or pplx- identifiers with underscores as keys', () => {
    expect(findSecrets('const ntn_settings_for_workspace_page = 1')).toEqual([]);
  });
});

describe('PyPI, Supabase and Azure Storage credentials', () => {
  it('detects PyPI tokens of the documented minimum length and redacts to the prefix', () => {
    const token = fake.pypi();
    const [m] = findSecrets(`password = ${token}`);
    expect(m!.pattern.id).toBe('pypi-token');
    expect(redactSecret(m!.secret, m!.pattern)).toBe('pypi-****');
    expect(findSecrets(token.slice(0, 'pypi-'.length + 84))).toEqual([]);
    expect(findSecrets('pip install pypi-simple-index')).toEqual([]);
  });

  it('detects Supabase secret keys but not publishable keys', () => {
    const key = fake.supabaseSecret();
    const [m] = findSecrets(`SUPABASE_SECRET_KEY=${key}`);
    expect(m!.pattern.id).toBe('supabase-secret-key');
    expect(redactSecret(m!.secret, m!.pattern)).toBe('sb_secret_****');
    expect(findSecrets(['sb_', 'publishable_', 'Qz7Wx3Kp9Lm2Qz7Wx3Kp9Lm2'].join(''))).toEqual([]);
    expect(findSecrets('sb_secret_...')).toEqual([]);
  });

  it('detects an Azure Storage account key and redacts only the key', () => {
    const key = fake.azureAccountKey();
    const conn = `DefaultEndpointsProtocol=https;AccountName=prodacct;AccountKey=${key};EndpointSuffix=core.windows.net`;
    const [m] = findSecrets(conn);
    expect(m!.pattern.id).toBe('azure-storage-account-key');
    expect(m!.secret).toBe(key);
    const scrubbed = scrubSecrets(conn);
    expect(scrubbed).not.toContain(key);
    expect(scrubbed).toContain('AccountName=prodacct;AccountKey=');
    expect(scrubbed).toContain(';EndpointSuffix=core.windows.net');
  });

  it('ignores Azure placeholders and the storage emulator account', () => {
    const key = fake.azureAccountKey();
    expect(findSecrets('AccountKey=<account-key>')).toEqual([]);
    expect(findSecrets('AccountName=myAccountName;AccountKey=myAccountKey')).toEqual([]);
    expect(findSecrets(`AccountName=devstoreaccount1;AccountKey=${key}`)).toEqual([]);
  });
});

describe('value helpers', () => {
  it('recognises variable references', () => {
    for (const v of [
      '${API_KEY}',
      '${env:API_KEY}',
      '${input:token}',
      'Bearer ${TOKEN}',
      '$TOKEN',
      '{{TOKEN}}',
    ]) {
      expect(isVariableReference(v), v).toBe(true);
    }
    expect(isVariableReference('literal')).toBe(false);
  });

  it('recognises placeholders', () => {
    for (const v of [
      '',
      'xxxx',
      '****',
      '<your token>',
      'your-api-key',
      'CHANGEME',
      'placeholder-value',
    ]) {
      expect(isPlaceholderValue(v), v).toBe(true);
    }
    expect(isPlaceholderValue('Qz7Wx3Kp9Lm2')).toBe(false);
  });
});
