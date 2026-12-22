import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { NextActionType } from '@stripe/link-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Storage } from '../auth/storage';

const execFileAsync = promisify(execFile);

const CLI_PATH = new URL('../../dist/cli.js', import.meta.url).pathname;
const CLI_VERSION = JSON.parse(
  fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
).version;
const CLI_USER_AGENT = `link-cli/${CLI_VERSION}`;
const CLI_TIMEOUT_MS = 10_000;
const TEST_AUTH_DIR = fs.mkdtempSync(
  path.join(os.tmpdir(), 'link-cli-cli-test-'),
);
const TEST_AUTH_FILE = path.join(TEST_AUTH_DIR, 'config.json');
const storage = new Storage({ configPath: TEST_AUTH_FILE });

// Do not inherit agent attribution from the developer's shell or CI runner.
const EMPTY_AGENT_ENV = {
  ANTIGRAVITY_CLI_ALIAS: '',
  CLAUDECODE: '',
  CLINE_ACTIVE: '',
  CODEX_SANDBOX: '',
  CODEX_THREAD_ID: '',
  CODEX_SANDBOX_NETWORK_DISABLED: '',
  CODEX_CI: '',
  CURSOR_AGENT: '',
  GEMINI_CLI: '',
  OPENCODE: '',
  OPENCLAW_SHELL: '',
  CLAUDE_CODE_ENTRYPOINT: '',
  CODEX_INTERNAL_ORIGINATOR_OVERRIDE: '',
};

const AGENT_CASES: {
  name: string;
  env: Record<string, string>;
  userAgent: string;
}[] = [
  { name: 'unknown agent', env: {}, userAgent: CLI_USER_AGENT },
  {
    name: 'Claude Code',
    env: { CLAUDECODE: '1' },
    userAgent: `${CLI_USER_AGENT} AIAgent/claude_code`,
  },
  {
    name: 'Cursor',
    env: { CURSOR_AGENT: '1' },
    userAgent: `${CLI_USER_AGENT} AIAgent/cursor`,
  },
  {
    name: 'Codex CLI',
    env: { CODEX_THREAD_ID: 'test-thread-id' },
    userAgent: `${CLI_USER_AGENT} AIAgent/codex_cli`,
  },
  {
    name: 'Claude host fallback',
    env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' },
    userAgent: `${CLI_USER_AGENT} AIAgent/claude_code`,
  },
  {
    name: 'Codex host fallback',
    env: { CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 'codex-desktop' },
    userAgent: `${CLI_USER_AGENT} AIAgent/codex_cli`,
  },
];

const AUTH_TOKENS = {
  access_token: 'test_access_token_1234567890',
  refresh_token: 'test_refresh_token_1234567890',
  expires_in: 3600,
  token_type: 'Bearer',
};

interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function parseJson(raw: string): unknown {
  return JSON.parse(raw.trim());
}

beforeEach(() => {
  storage.clearAll();
  storage.setTokens(AUTH_TOKENS);
});

afterAll(() => {
  storage.clearAll();
  fs.rmSync(TEST_AUTH_DIR, { recursive: true, force: true });
});

// ─── Production mode tests (real HTTP against local mock server) ────────────

const PROD_AUTH_TOKENS = {
  access_token: 'prod_test_access_token',
  refresh_token: 'prod_test_refresh_token',
  expires_in: 3600,
  token_type: 'Bearer',
};

// Must be >= 100 characters to satisfy schema validation
const VALID_CONTEXT =
  'Office supplies for the team. This includes pens, paper, notebooks, and other stationery for daily office use.';

const BASE_REQUEST = {
  id: 'lsrq_prod_001',
  merchant_name: 'Test Merchant',
  merchant_url: 'https://example.com',
  context: VALID_CONTEXT,
  amount: 5000,
  line_items: [{ name: 'Widget', unit_amount: 5000, quantity: 1 }],
  totals: [{ type: 'total', display_text: 'Total', amount: 5000 }],
  payment_details: 'pd_prod_test',
  status: 'created',
  created_at: '2026-03-10T00:00:00Z',
  updated_at: '2026-03-10T00:00:00Z',
};

interface RequestLog {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let server: http.Server;
let serverPort: number;
let lastRequest: RequestLog;
let requests: RequestLog[];
let nextResponse: { status: number; body: unknown };
let responseQueue: (typeof nextResponse)[] = [];
let responsesByUrl: Record<
  string,
  { status: number; body: unknown; headers?: Record<string, string> }
> = {};

// ─── Second mock server for merchant endpoints ─────────────────────────────
let merchantServer: http.Server;
let merchantPort: number;
let merchantRequests: RequestLog[];
let merchantResponses: {
  status: number;
  headers?: Record<string, string>;
  body: string;
}[];

function setMerchantResponse(
  status: number,
  body: string,
  headers?: Record<string, string>,
) {
  merchantResponses.push({ status, headers, body });
}

function setNextResponse(status: number, body: unknown) {
  nextResponse = { status, body };
}

function setResponseForUrl(
  url: string,
  status: number,
  body: unknown,
  headers?: Record<string, string>,
) {
  responsesByUrl[url] = { status, body, headers };
}

async function runProdCli(...args: string[]): Promise<CliResult> {
  return runProdCliWithEnv({}, ...args);
}

async function runInvestmentCli(...args: string[]): Promise<CliResult> {
  return runProdCliWithEnv({ FI_INVESTMENTS: '1' }, ...args);
}

async function runShell(command: string): Promise<CliResult> {
  try {
    const { stdout, stderr } = await execFileAsync('bash', ['-c', command], {
      timeout: CLI_TIMEOUT_MS,
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
      exitCode: e.code ?? 1,
    };
  }
}

async function runProdCliWithEnv(
  extraEnv: Record<string, string>,
  ...args: string[]
): Promise<CliResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'node',
      [CLI_PATH, ...args],
      {
        env: {
          ...process.env,
          ...EMPTY_AGENT_ENV,
          FI_INVESTMENTS: '',
          LINK_API_BASE_URL: `http://127.0.0.1:${serverPort}`,
          LINK_AUTH_BASE_URL: `http://127.0.0.1:${serverPort}`,
          LINK_AUTH_FILE: TEST_AUTH_FILE,
          XDG_DATA_HOME: '/tmp/link-cli-test-empty',
          ...extraEnv,
        },
        timeout: CLI_TIMEOUT_MS,
      },
    );
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
      exitCode: e.code ?? 1,
    };
  }
}

// Let the child-process deadline settle before Vitest starts the next test.
describe('production mode', { timeout: CLI_TIMEOUT_MS + 5_000 }, () => {
  beforeAll(async () => {
    merchantServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        merchantRequests.push({
          method: req.method ?? '',
          url: req.url ?? '',
          headers: req.headers,
          body,
        });
        const next = merchantResponses.shift() ?? { status: 200, body: '{}' };
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...next.headers,
        };
        res.writeHead(next.status, headers);
        res.end(next.body);
      });
    });

    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        lastRequest = {
          method: req.method ?? '',
          url: req.url ?? '',
          headers: req.headers,
          body,
        };
        requests.push(lastRequest);

        const urlOverride = responsesByUrl[req.url ?? ''];
        const response = urlOverride ?? responseQueue.shift() ?? nextResponse;
        res.writeHead(response.status, {
          'Content-Type': 'application/json',
          ...response.headers,
        });
        res.end(JSON.stringify(response.body));
      });
    });

    await Promise.all([
      new Promise<void>((resolve) => {
        merchantServer.listen(0, '127.0.0.1', () => {
          const addr = merchantServer.address() as { port: number };
          merchantPort = addr.port;
          resolve();
        });
      }),
      new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address() as { port: number };
          serverPort = addr.port;
          resolve();
        });
      }),
    ]);
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((resolve) => server.close(() => resolve())),
      new Promise<void>((resolve) => merchantServer.close(() => resolve())),
    ]);
  });

  beforeEach(() => {
    requests = [];
    responsesByUrl = {};
    responseQueue = [];
    merchantRequests = [];
    merchantResponses = [];
    storage.setTokens(PROD_AUTH_TOKENS);
    setNextResponse(200, BASE_REQUEST);
  });

  describe('spend-request simulation fixtures', () => {
    const warning =
      'Simulation only: no spend request or verification session was created; URLs are synthetic.\n';

    it.each([
      'ssn_verification',
      'visa_otp',
      'no_next_action',
      'reauthorize_additional_scope',
    ])(
      'returns %s with the existing session without calling payment APIs',
      async (scenario) => {
        const before = fs.readFileSync(TEST_AUTH_FILE, 'utf8');
        const result = await runProdCliWithEnv(
          { LINK_ACCESS_TOKEN: '' },
          'spend-request',
          'simulate',
          '--scenario',
          scenario,
          '--format',
          'json',
        );
        expect(result.exitCode).toBe(0);
        const output = JSON.parse(result.stdout);
        expect(output).toHaveLength(1);
        expect(output[0]).toHaveProperty('next_action');
        expect(result.stderr).toBe(warning);
        expect(requests).toHaveLength(0);
        expect(fs.readFileSync(TEST_AUTH_FILE, 'utf8')).toBe(before);
        if (scenario === 'visa_otp')
          expect(output[0].next_action.type).toBe('partner_auth_challenge');
        if (scenario === 'no_next_action')
          expect(output[0].next_action).toBeNull();
        if (scenario === 'reauthorize_additional_scope')
          expect(output[0].next_action).not.toHaveProperty('action_url');
      },
    );

    it('lists one complete catalog envelope in stable order', async () => {
      const result = await runProdCli(
        'spend-request',
        'simulate',
        '--list-scenarios',
        '--format',
        'json',
      );
      expect(result.exitCode).toBe(0);
      const output = JSON.parse(result.stdout);
      expect(output).toHaveLength(1);
      expect(output[0].catalog_version).toBe(1);
      expect(output[0].data).toHaveLength(34);
      expect(output[0].data[0].id).toBe('ssn_verification');
      expect(
        output[0].data.find(
          (row: { id: string }) => row.id === 'partner_auth_challenge',
        ).aliases,
      ).toEqual(['visa_otp']);
      expect(result.stderr).toBe(warning);
      expect(requests).toHaveLength(0);
    });

    it('requires login but accepts a configured token', async () => {
      storage.clearAll();
      const denied = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: '' },
        'spend-request',
        'simulate',
        '--scenario',
        'ssn_verification',
        '--format',
        'json',
      );
      expect(denied.exitCode).toBe(1);
      expect(denied.stdout).toContain('NOT_AUTHENTICATED');
      expect(denied.stderr).not.toContain('Simulation only');
      const allowed = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: 'test-configured-token' },
        'spend-request',
        'simulate',
        '--scenario',
        'ssn_verification',
        '--format',
        'json',
      );
      expect(allowed.exitCode).toBe(0);
      expect(requests).toHaveLength(0);
    });

    it.each([
      [],
      ['--scenario', 'x', '--list-scenarios'],
      ['--scenario', ''],
      ['--scenario', 'unknown'],
      ['--scenario', 'ssn_verification', '--test'],
      ['--scenario', 'ssn_verification', 'lsrq_example'],
    ])(
      'rejects invalid selectors and unsupported inputs: %j',
      async (...flags) => {
        const result = await runProdCli(
          'spend-request',
          'simulate',
          ...flags,
          '--format',
          'json',
        );
        expect(result.exitCode).toBe(1);
        expect(result.stderr).not.toContain('Simulation only');
        expect(requests).toHaveLength(0);
      },
    );

    it('documents only the parent-scoped command', async () => {
      const help = await runProdCli('spend-request', 'simulate', '--help');
      expect(help.stdout).toContain('Testing only');
      expect(help.stdout).toContain('--list-scenarios');
      const old = await runProdCli(
        'next-action',
        'simulate',
        '--scenario',
        'ssn_verification',
        '--format',
        'json',
      );
      expect(old.exitCode).toBe(1);
      expect(old.stderr).not.toContain('Simulation only');
    });
  });

  describe('request agent attribution', () => {
    it.each(AGENT_CASES)(
      'uses the expected User-Agent for $name on Link API requests',
      async ({ env, userAgent }) => {
        setNextResponse(200, { data: [] });

        const result = await runProdCliWithEnv(
          env,
          'spend-request',
          'list',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const request = requests.find((r) => r.url === '/spend_requests');
        expect(request).toBeDefined();
        expect(request?.headers['user-agent']).toBe(userAgent);
      },
    );

    it.each(AGENT_CASES)(
      'uses the expected User-Agent for $name on device authentication',
      async ({ env, userAgent }) => {
        storage.clearTokens();
        setResponseForUrl('/device/code', 200, {
          device_code: 'test_device_code',
          user_code: 'apple-grape',
          verification_uri: 'https://app.link.com/device/setup',
          verification_uri_complete:
            'https://app.link.com/device/setup?code=apple-grape',
          expires_in: 300,
          interval: 1,
        });

        const result = await runProdCliWithEnv(
          env,
          'auth',
          'login',
          '--client-name',
          'Test Agent',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const request = requests.find((r) => r.url === '/device/code');
        expect(request).toBeDefined();
        expect(request?.headers['user-agent']).toBe(userAgent);
      },
    );

    it.each(AGENT_CASES)(
      'uses the expected User-Agent for $name on token refresh',
      async ({ env, userAgent }) => {
        setResponseForUrl('/device/token', 200, PROD_AUTH_TOKENS);

        const result = await runProdCliWithEnv(
          env,
          'auth',
          'login',
          '--client-name',
          'Test Agent',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const request = requests.find((r) => r.url === '/device/token');
        expect(request).toBeDefined();
        expect(new URLSearchParams(request?.body).get('grant_type')).toBe(
          'refresh_token',
        );
        expect(request?.headers['user-agent']).toBe(userAgent);
      },
    );
  });

  describe('spend-request create', () => {
    it.each([false, true])(
      'passes callback context unchanged with delegated approval=%s',
      async (approve) => {
        const callbackUrl =
          'https://agent.example.com/link/callback?return=%2fcheckout';
        const nonce = ' opaque+nonce ';
        const result = await runProdCli(
          'spend-request',
          'create',
          '--merchant-name',
          'Test Merchant',
          '--merchant-url',
          'https://example.com',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '100',
          '--completion-callback-url',
          callbackUrl,
          '--nonce',
          nonce,
          ...(approve ? ['--approve'] : []),
          '--no-request-approval',
          '--json',
        );
        expect(result.exitCode).toBe(0);
        expect(lastRequest.url).toBe(
          approve ? '/spend_requests/create_delegated' : '/spend_requests',
        );
        expect(JSON.parse(lastRequest.body)).toMatchObject({
          completion_callback_url: callbackUrl,
          nonce,
        });
        expect(requests).toHaveLength(1);
      },
    );

    it.each([
      ['--completion-callback-url', 'https://agent.example.com/link/callback'],
      ['--nonce', 'nonce'],
    ])('rejects an unpaired callback flag %s before HTTP', async (...flags) => {
      const result = await runProdCli(
        'spend-request',
        'create',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '100',
        ...flags,
        '--json',
      );
      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain(
        'must be supplied together',
      );
      expect(requests).toHaveLength(0);
    });

    it.each([
      { currency: undefined, approve: false },
      { currency: undefined, approve: true },
      { currency: 'jpy', approve: false },
      { currency: 'usd', approve: false },
    ])(
      'serializes currency $currency with delegated approval=$approve',
      async ({ currency, approve }) => {
        const result = await runProdCli(
          'spend-request',
          'create',
          '--merchant-name',
          'Test Merchant',
          '--merchant-url',
          'https://example.com',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '100',
          '--line-item',
          'name:Widget,unit_amount:100,quantity:1',
          '--total',
          'type:total,display_text:Total,amount:100',
          ...(currency === undefined ? [] : ['--currency', currency]),
          ...(approve ? ['--approve'] : []),
          '--no-request-approval',
          '--json',
        );
        expect(result.exitCode).toBe(0);
        expect(lastRequest.url).toBe(
          approve ? '/spend_requests/create_delegated' : '/spend_requests',
        );
        const body = JSON.parse(lastRequest.body);
        if (currency === undefined) expect(body).not.toHaveProperty('currency');
        else expect(body.currency).toBe(currency);
        expect(body.amount).toBe(100);
        expect(body.line_items[0].unit_amount).toBe(100);
        expect(body.totals[0].amount).toBe(100);
        expect(requests).toHaveLength(1);
      },
    );

    it.each(['jp', 'usdd'])(
      'rejects explicit currency with invalid length: %s',
      async (currency) => {
        const result = await runProdCli(
          'spend-request',
          'create',
          '--merchant-name',
          'Test Merchant',
          '--merchant-url',
          'https://example.com',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '100',
          '--currency',
          currency,
          '--json',
        );
        expect(result.exitCode).toBe(1);
        expect(result.stdout + result.stderr).toContain('3');
        expect(requests).toHaveLength(0);
      },
    );

    it('sends POST to /spend_requests with correct headers and body', async () => {
      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--idempotency-key',
        '550e8400-e29b-41d4-a716-446655440000',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--line-item',
        'name:Widget,unit_amount:5000,quantity:1',
        '--total',
        'type:total,display_text:Total,amount:5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('POST');
      expect(lastRequest.url).toBe('/spend_requests');
      expect(lastRequest.headers['content-type']).toBe('application/json');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );

      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.payment_details).toBe('pd_prod_test');
      expect(sentBody.idempotency_key).toBe(
        '550e8400-e29b-41d4-a716-446655440000',
      );
      expect(sentBody.amount).toBe(5000);
      expect(sentBody).not.toHaveProperty('completion_callback_url');
      expect(sentBody).not.toHaveProperty('nonce');
      expect(sentBody.approve).toBeUndefined();
      expect(sentBody.use_approval_policy).toBeUndefined();
      expect(sentBody).not.toHaveProperty('currency');
      expect(sentBody.merchant_name).toBe('Test Merchant');
      expect(sentBody.line_items).toEqual([
        { name: 'Widget', unit_amount: 5000, quantity: 1 },
      ]);
      expect(sentBody.totals).toEqual([
        { type: 'total', display_text: 'Total', amount: 5000 },
      ]);
      expect(result.stdout + result.stderr).not.toContain(
        '550e8400-e29b-41d4-a716-446655440000',
      );
    });

    it('omits idempotency_key when --idempotency-key is absent', async () => {
      const result = await runProdCli(
        'spend-request',
        'create',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(lastRequest.body).idempotency_key).toBeUndefined();
    });

    it.each([
      ['', 'must not be empty'],
      ['a'.repeat(256), 'at most 255 UTF-8 bytes'],
      ['é'.repeat(128), 'at most 255 UTF-8 bytes'],
    ])('rejects invalid idempotency key %#', async (key, expectedMessage) => {
      const result = await runProdCli(
        'spend-request',
        'create',
        '--idempotency-key',
        key,
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain(expectedMessage);
      expect(requests).toHaveLength(0);
    });

    it('returns the API response as JSON output', async () => {
      setNextResponse(200, { ...BASE_REQUEST, id: 'lsrq_from_api' });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--line-item',
        'name:Widget,unit_amount:5000,quantity:1',
        '--total',
        'type:total,display_text:Total,amount:5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output[0].id).toBe('lsrq_from_api');
    });

    it.each([
      { explicitCard: false, approve: false, useApprovalPolicy: false },
      { explicitCard: true, approve: false, useApprovalPolicy: false },
      { explicitCard: false, approve: true, useApprovalPolicy: false },
      { explicitCard: true, approve: true, useApprovalPolicy: false },
      { explicitCard: false, approve: false, useApprovalPolicy: true },
      { explicitCard: true, approve: false, useApprovalPolicy: true },
      { explicitCard: true, approve: true, useApprovalPolicy: true },
    ])(
      'sends card creation with explicitCard=$explicitCard, approve=$approve, useApprovalPolicy=$useApprovalPolicy',
      async ({ explicitCard, approve, useApprovalPolicy }) => {
        const result = await runProdCli(
          'spend-request',
          'create',
          '--merchant-name',
          'Test Merchant',
          '--merchant-url',
          'https://example.com',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '5000',
          '--network-id',
          'net_prod_abc',
          ...(explicitCard ? ['--credential-type', 'card'] : []),
          ...(approve ? ['--approve'] : []),
          ...(useApprovalPolicy ? ['--use-approval-policy'] : []),
          '--no-request-approval',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        expect(lastRequest.method).toBe('POST');
        expect(lastRequest.url).toBe(
          approve || useApprovalPolicy
            ? '/spend_requests/create_delegated'
            : '/spend_requests',
        );
        const sentBody = JSON.parse(lastRequest.body);
        expect(sentBody.approve).toBeUndefined();
        expect(sentBody.use_approval_policy).toBe(
          useApprovalPolicy ? true : undefined,
        );
        expect(sentBody).toMatchObject({
          credential_type: 'card',
          network_id: 'net_prod_abc',
          merchant_name: 'Test Merchant',
          merchant_url: 'https://example.com',
        });
      },
    );

    it('requires network_id for shared payment token creation', async () => {
      const result = await runProdCli(
        'spend-request',
        'create',
        '--credential-type',
        'shared_payment_token',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain(
        'network-id is required when credential-type is shared_payment_token',
      );
      expect(requests).toHaveLength(0);
    });

    it('sends credential_type and network_id in HTTP POST body', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        credential_type: 'shared_payment_token',
        network_id: 'net_prod_abc',
      });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--credential-type',
        'shared_payment_token',
        '--network-id',
        'net_prod_abc',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.credential_type).toBe('shared_payment_token');
      expect(sentBody.network_id).toBe('net_prod_abc');

      const output = parseJson(result.stdout) as Record<string, unknown>[];
      const request = output[0];
      expect(request.credential_type).toBe('shared_payment_token');
      expect(request.network_id).toBe('net_prod_abc');
    });

    it('sends the Link Pay Token credential type in HTTP POST body', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        credential_type: 'link_pay_token',
        merchant_name: 'Canonical Merchant',
        merchant_url: 'https://canonical.example',
      });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--credential-type',
        'link_pay_token',
        '--merchant-account-id',
        'acct_lpt_target',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody).toMatchObject({
        payment_details: 'pd_prod_test',
        credential_type: 'link_pay_token',
        merchant_account_id: 'acct_lpt_target',
      });
      expect(sentBody.merchant_name).toBeUndefined();
      expect(sentBody.merchant_url).toBeUndefined();
      expect(JSON.parse(result.stdout)[0].credential_type).toBe(
        'link_pay_token',
      );
    });

    it('creates a deferred LPT request without merchant identifiers', async () => {
      const approvalUrl = 'https://app.link.com/approve/lsrq_prod_001';
      setNextResponse(200, {
        ...BASE_REQUEST,
        credential_type: 'link_pay_token',
        status: 'pending_approval',
        approval_url: approvalUrl,
      });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--credential-type',
        'link_pay_token',
        '--merchant-name',
        'Test Merchant',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(requests).toHaveLength(1);
      expect(lastRequest.url).toBe('/spend_requests');
      expect(JSON.parse(lastRequest.body)).toMatchObject({
        credential_type: 'link_pay_token',
        merchant_name: 'Test Merchant',
        request_approval: true,
      });
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody).not.toHaveProperty('merchant_account_id');
      expect(sentBody).not.toHaveProperty('network_id');
      expect(sentBody).not.toHaveProperty('merchant_url');
      expect(JSON.parse(result.stdout)[0].approval_url).toBe(approvalUrl);
    });

    it('creates a delegated deferred LPT request with an optional merchant URL', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        credential_type: 'link_pay_token',
        status: 'approved',
      });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--credential-type',
        'link_pay_token',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--approve',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(requests).toHaveLength(1);
      expect(lastRequest.url).toBe('/spend_requests/create_delegated');
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody).toMatchObject({
        credential_type: 'link_pay_token',
        merchant_name: 'Test Merchant',
        merchant_url: 'https://example.com',
      });
      expect(sentBody).not.toHaveProperty('merchant_account_id');
      expect(sentBody).not.toHaveProperty('network_id');
      expect(sentBody).not.toHaveProperty('request_approval');
      expect(JSON.parse(result.stdout)[0].status).toBe('approved');
    });

    it.each([
      { flags: [], endpoint: '/spend_requests' },
      {
        flags: ['--approve', '--no-request-approval'],
        endpoint: '/spend_requests/create_delegated',
      },
    ])(
      'preserves backend rejection of deferred LPT creation at $endpoint',
      async ({ flags, endpoint }) => {
        setNextResponse(400, {
          error: {
            code: 'invalid_request',
            message: 'Deferred merchant binding is not enabled.',
          },
        });

        const result = await runProdCli(
          'spend-request',
          'create',
          '--credential-type',
          'link_pay_token',
          '--merchant-name',
          'Test Merchant',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '5000',
          ...flags,
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(1);
        expect(lastRequest.url).toBe(endpoint);
        expect(result.stdout + result.stderr).toContain(
          'Deferred merchant binding is not enabled.',
        );
      },
    );

    it.each([
      { flags: [], endpoint: '/spend_requests' },
      {
        flags: ['--approve', '--no-request-approval'],
        endpoint: '/spend_requests/create_delegated',
      },
    ])(
      'returns the original missing merchant ID error when deferred LPT creation is denied at $endpoint',
      async ({ flags, endpoint }) => {
        setNextResponse(400, {
          error: {
            message:
              'network_id is required when credential_type is link_pay_token',
          },
        });

        const result = await runProdCli(
          'spend-request',
          'create',
          '--credential-type',
          'link_pay_token',
          '--merchant-name',
          'Test Merchant',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '5000',
          ...flags,
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(1);
        expect(lastRequest.url).toBe(endpoint);
        expect(parseJson(result.stdout || result.stderr)).toEqual({
          code: 'INVALID_INPUT',
          message:
            'merchant-account-id is required when credential-type is link_pay_token',
        });
      },
    );

    it.each([
      { status: 403, message: 'Client is not authorized', bound: false },
      { status: 400, message: 'Invalid payment details', bound: false },
      {
        status: 400,
        message:
          'network_id is required when credential_type is link_pay_token',
        bound: true,
      },
    ])(
      'does not normalize an unrelated LPT rejection: $status $message (bound=$bound)',
      async ({ status, message, bound }) => {
        setNextResponse(status, { error: { message } });
        const merchantFlags = bound
          ? ['--merchant-account-id', 'acct_lpt_target']
          : ['--merchant-name', 'Test Merchant'];
        const result = await runProdCli(
          'spend-request',
          'create',
          '--credential-type',
          'link_pay_token',
          ...merchantFlags,
          '--context',
          VALID_CONTEXT,
          '--amount',
          '5000',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(1);
        const output = parseJson(result.stdout || result.stderr) as {
          message: string;
        };
        expect(output.message).toContain(message);
        expect(output.message).not.toContain('merchant-account-id is required');
      },
    );

    it.each([
      { approvalFlags: ['--approve'], useApprovalPolicy: false },
      { approvalFlags: ['--use-approval-policy'], useApprovalPolicy: true },
      {
        approvalFlags: ['--approve', '--use-approval-policy'],
        useApprovalPolicy: true,
      },
      {
        approvalFlags: ['--approve', '--no-use-approval-policy'],
        useApprovalPolicy: false,
      },
    ])('creates delegated LPT with $approvalFlags', async (approvalCase) => {
      const { approvalFlags, useApprovalPolicy } = approvalCase;
      setNextResponse(200, {
        ...BASE_REQUEST,
        status: 'approved',
        merchant_name: 'Canonical Merchant',
        merchant_url: 'https://canonical.example',
        credential_type: 'link_pay_token',
        merchant_account_id: 'acct_lpt_target',
      });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--idempotency-key',
        'delegated-key',
        '--credential-type',
        'link_pay_token',
        '--merchant-account-id',
        'acct_lpt_target',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '3500',
        ...approvalFlags,
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(requests).toHaveLength(1);
      expect(lastRequest.url).toBe('/spend_requests/create_delegated');

      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody).toMatchObject({
        idempotency_key: 'delegated-key',
        payment_details: 'pd_prod_test',
        credential_type: 'link_pay_token',
        merchant_account_id: 'acct_lpt_target',
      });
      expect(sentBody.approve).toBeUndefined();
      expect(sentBody.use_approval_policy).toBe(
        useApprovalPolicy ? true : undefined,
      );
      expect(sentBody.request_approval).toBeUndefined();
      expect(sentBody.merchant_name).toBeUndefined();
      expect(sentBody.merchant_url).toBeUndefined();

      const output = parseJson(result.stdout) as Record<string, unknown>[];
      const request = output[0];
      expect(request.status).toBe('approved');
      expect(request._next).toBeUndefined();
      expect(request.instruction).toBeUndefined();
    });

    it.each(['--approve', '--use-approval-policy'])(
      'rejects delegated LPT with %s without --no-request-approval',
      async (approvalFlag) => {
        const result = await runProdCli(
          'spend-request',
          'create',
          '--payment-method-id',
          'pd_prod_test',
          '--credential-type',
          'link_pay_token',
          '--merchant-account-id',
          'acct_lpt_target',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '3500',
          approvalFlag,
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(result.stdout + result.stderr).toContain(
          `${approvalFlag} with Link Pay Token requires --no-request-approval`,
        );
        expect(requests).toHaveLength(0);
      },
    );

    const LPT_ARGS = [
      '--credential-type',
      'link_pay_token',
      '--merchant-account-id',
      'acct_lpt_target',
    ];
    const invalidLptCreateCases = [
      {
        name: 'merchant-account-id without credential-type link_pay_token',
        args: ['--merchant-account-id', 'acct_lpt_target'],
        message: 'merchant-account-id requires credential-type link_pay_token',
      },
      {
        name: 'no merchant identity',
        args: ['--credential-type', 'link_pay_token'],
        message:
          'merchant-account-id is required when credential-type is link_pay_token',
      },
      {
        name: 'blank merchant-account-id',
        args: [
          '--credential-type',
          'link_pay_token',
          '--merchant-account-id',
          '   ',
        ],
        message:
          'merchant-account-id is required when credential-type is link_pay_token',
      },
      {
        name: 'blank merchant-account-id despite merchant-name',
        args: [
          '--credential-type',
          'link_pay_token',
          '--merchant-account-id',
          '   ',
          '--merchant-name',
          'Test Merchant',
        ],
        message:
          'merchant-account-id is required when credential-type is link_pay_token',
      },
      {
        name: 'blank merchant-name without merchant-account-id',
        args: ['--credential-type', 'link_pay_token', '--merchant-name', '   '],
        message:
          'merchant-account-id is required when credential-type is link_pay_token',
      },
      {
        name: 'network-id',
        args: [...LPT_ARGS, '--network-id', 'net_lpt_target'],
        message: 'network-id cannot be used with Link Pay Token',
      },
      {
        name: 'test mode',
        args: [...LPT_ARGS, '--test'],
        message: 'test cannot be used with Link Pay Token',
      },
      {
        name: 'the removed execution-method flag',
        args: [
          '--execution-method',
          'link_pay_token',
          '--merchant-account-id',
          'acct_lpt_target',
        ],
        message:
          '--execution-method has been removed. Use --credential-type link_pay_token',
      },
      {
        name: 'the removed execution-method flag in --flag=value form',
        args: ['--execution-method=link_pay_token', ...LPT_ARGS],
        message:
          '--execution-method has been removed. Use --credential-type link_pay_token',
      },
      {
        name: 'agent-provided merchant identity',
        args: [...LPT_ARGS, '--merchant-name', 'Agent-provided Merchant'],
        message:
          'merchant-name and merchant-url cannot be used with Link Pay Token',
      },
    ];

    for (const invalidCase of invalidLptCreateCases) {
      it(`rejects Link Pay Token requests with ${invalidCase.name}`, async () => {
        const result = await runProdCli(
          'spend-request',
          'create',
          '--payment-method-id',
          'pd_prod_test',
          ...invalidCase.args,
          '--context',
          VALID_CONTEXT,
          '--amount',
          '5000',
          '--no-request-approval',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(result.stdout + result.stderr).toContain(invalidCase.message);
        expect(requests).toHaveLength(0);
      });
    }

    it('merges repeatable --metadata flags into a metadata object in POST body', async () => {
      setNextResponse(200, BASE_REQUEST);

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--metadata',
        'order_id:ord_123',
        '--metadata',
        'team:growth',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.metadata).toEqual({
        order_id: 'ord_123',
        team: 'growth',
      });
    });

    it('parses a single --metadata flag with comma-separated pairs', async () => {
      setNextResponse(200, BASE_REQUEST);

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--metadata',
        'order_id:ord_123,team:growth',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.metadata).toEqual({
        order_id: 'ord_123',
        team: 'growth',
      });
    });

    it('does not include metadata in POST body when --metadata is omitted', async () => {
      setNextResponse(200, BASE_REQUEST);

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.metadata).toBeUndefined();
    });

    it.each(['1800000000', '2027-01-15T08:00:00Z'])(
      'sends Unix seconds in POST body for --expires-at %s',
      async (expiresAt) => {
        setNextResponse(200, { ...BASE_REQUEST, expires_at: 1800000000 });

        const result = await runProdCli(
          'spend-request',
          'create',
          '--payment-method-id',
          'pd_prod_test',
          '--merchant-name',
          'Test Merchant',
          '--merchant-url',
          'https://example.com',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '5000',
          '--expires-at',
          expiresAt,
          '--no-request-approval',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const sentBody = JSON.parse(lastRequest.body);
        expect(sentBody.expires_at).toBe(1800000000);
        expect(JSON.parse(result.stdout)[0].expires_at).toBe(
          '2027-01-15T08:00:00Z',
        );
      },
    );

    it('does not include expires_at in POST body when --expires-at is omitted', async () => {
      setNextResponse(200, BASE_REQUEST);

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.expires_at).toBeUndefined();
    });

    it.each([
      ['1500', 1500],
      ['0', 0],
    ])(
      'sends buffer_amount in POST body for --buffer-amount %s',
      async (flag, expected) => {
        setNextResponse(200, {
          ...BASE_REQUEST,
          buffer_amount: expected,
          buffer_source: 'manually_set',
        });

        const result = await runProdCli(
          'spend-request',
          'create',
          '--payment-method-id',
          'pd_prod_test',
          '--merchant-name',
          'Test Merchant',
          '--merchant-url',
          'https://example.com',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '5000',
          '--buffer-amount',
          flag,
          '--no-request-approval',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        expect(JSON.parse(lastRequest.body).buffer_amount).toBe(expected);
        const output = JSON.parse(result.stdout)[0];
        expect(output.buffer_amount).toBe(expected);
        expect(output.buffer_source).toBe('manually_set');
      },
    );

    it('does not include buffer_amount in POST body when --buffer-amount is omitted', async () => {
      setNextResponse(200, BASE_REQUEST);

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(lastRequest.body).buffer_amount).toBeUndefined();
    });

    it('sends recurring terms in POST body when --recurring-interval is used', async () => {
      setNextResponse(200, BASE_REQUEST);

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--recurring-interval',
        'month',
        '--recurring-interval-count',
        '2',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.recurring).toEqual({
        interval: 'month',
        interval_count: 2,
      });
    });

    it('rejects --recurring-interval-count without --recurring-interval', async () => {
      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--recurring-interval-count',
        '2',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain(
        'recurring-interval is required with recurring-interval-count',
      );
      expect(requests).toHaveLength(0);
    });

    it('sends test flag in POST body when --test is used', async () => {
      setNextResponse(200, BASE_REQUEST);

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--test',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.test).toBe(true);
    });

    it('does not send test flag in POST body when --test is not used', async () => {
      setNextResponse(200, BASE_REQUEST);

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '--merchant-name',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.test).toBeUndefined();
    });

    it('sends request_approval in create body and returns a polling hint for pending approval', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        status: 'pending_approval',
        approval_url: 'https://app.link.com/approve/lsrq_prod_001',
      });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '-m',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--line-item',
        'name:Widget,unit_amount:5000,quantity:1',
        '--total',
        'type:total,display_text:Total,amount:5000',
        '--request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      // POST to create — returns immediately, no polling
      expect(requests[0].method).toBe('POST');
      expect(requests[0].url).toBe('/spend_requests');
      const sentBody = JSON.parse(requests[0].body);
      expect(sentBody.request_approval).toBe(true);

      // Single result with _next polling hint
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output.length).toBe(1);
      expect(output[0].approval_url).toBe(
        'https://app.link.com/approve/lsrq_prod_001',
      );
      const next = output[0]._next as Record<string, unknown>;
      expect(next.command).toContain('spend-request retrieve');
      expect(next.command).toContain('--interval');
      expect(next.until).toBe('status changes from pending_approval');
    });

    it.each(['submitted', 'future_status'])(
      'returns a created request with status %s without an approval polling hint',
      async (status) => {
        setNextResponse(200, { ...BASE_REQUEST, status });
        const result = await runProdCli(
          'spend-request',
          'create',
          '--merchant-name',
          'Test Merchant',
          '--merchant-url',
          'https://example.com',
          '--context',
          VALID_CONTEXT,
          '--amount',
          '5000',
          '--request-approval',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const output = parseJson(result.stdout) as Record<string, unknown>[];
        expect(output[0].status).toBe(status);
        expect(output[0]._next).toBeUndefined();
        expect(requests).toHaveLength(1);
      },
    );

    it('surfaces support_url on identity_verification_failed error', async () => {
      setNextResponse(403, {
        error: {
          code: 'identity_verification_failed',
          message:
            'Unable to verify your identity, please reach out to support to re-enable Link for agentic payments.',
          support_url: 'https://support.link.com',
        },
      });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '-m',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('https://support.link.com');
    });

    it('surfaces API error messages', async () => {
      setNextResponse(422, { error: { message: 'Invalid payment details' } });
      const idempotencyKey = 'error-path-key-that-must-not-be-echoed';

      const result = await runProdCli(
        'spend-request',
        'create',
        '--idempotency-key',
        idempotencyKey,
        '--payment-method-id',
        'pd_bad',
        '-m',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--line-item',
        'name:Widget,unit_amount:5000,quantity:1',
        '--total',
        'type:total,display_text:Total,amount:5000',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('Invalid payment details');
      expect(output).not.toContain(idempotencyKey);
    });

    it('surfaces the duplicate spend request on spend_request_rate_limited error', async () => {
      setNextResponse(429, {
        error: {
          code: 'spend_request_rate_limited',
          message:
            'You cannot submit duplicate spend requests within a short period of time. Please try again later.',
          retry_after: 1699999999,
          duplicate_spend_request: {
            ...BASE_REQUEST,
            id: 'lsrq_duplicate',
            status: 'created',
          },
        },
      });

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_prod_test',
        '-m',
        'Test Merchant',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.code).toBe('spend_request_rate_limited');
      expect(String(output.message)).toContain('lsrq_duplicate');
      expect(String(output.message)).toContain('created');
    });
  });

  describe('spend-request update', () => {
    it('sends POST to /spend-requests/:id with update params', async () => {
      setNextResponse(200, { ...BASE_REQUEST, payment_details: 'pd_updated' });

      const result = await runProdCli(
        'spend-request',
        'update',
        'lsrq_prod_001',
        '--payment-method-id',
        'pd_updated',
        '--merchant-url',
        'https://updated.com',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('POST');
      expect(lastRequest.url).toBe('/spend_requests/lsrq_prod_001');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );

      const sentBody = JSON.parse(lastRequest.body);
      expect(sentBody.payment_details).toBe('pd_updated');
      expect(sentBody.merchant_url).toBe('https://updated.com');
    });

    it('sends buffer_amount in the update body for --buffer-amount', async () => {
      setNextResponse(200, { ...BASE_REQUEST, buffer_amount: 0 });

      const result = await runProdCli(
        'spend-request',
        'update',
        'lsrq_prod_001',
        '--buffer-amount',
        '0',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toBe('/spend_requests/lsrq_prod_001');
      expect(JSON.parse(lastRequest.body)).toEqual({ buffer_amount: 0 });
    });

    it.each([
      { approvalFlags: ['--approve'], useApprovalPolicy: false },
      { approvalFlags: ['--use-approval-policy'], useApprovalPolicy: true },
      {
        approvalFlags: ['--approve', '--use-approval-policy'],
        useApprovalPolicy: true,
      },
      {
        approvalFlags: ['--approve', '--no-use-approval-policy'],
        useApprovalPolicy: false,
      },
    ])('uses delegated update with $approvalFlags', async (approvalCase) => {
      const { approvalFlags, useApprovalPolicy } = approvalCase;
      setNextResponse(200, {
        ...BASE_REQUEST,
        amount: 6000,
        approval_url: 'https://app.link.com/approve/lsrq_prod_001',
      });

      const result = await runProdCli(
        'spend-request',
        'update',
        'lsrq_prod_001',
        '--amount',
        '6000',
        ...approvalFlags,
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('POST');
      expect(lastRequest.url).toBe(
        '/spend_requests/lsrq_prod_001/update_delegated',
      );
      expect(JSON.parse(lastRequest.body)).toEqual({
        amount: 6000,
        ...(useApprovalPolicy ? { use_approval_policy: true } : {}),
      });
    });

    it('surfaces API errors for update', async () => {
      setNextResponse(409, {
        error: { message: 'Cannot update request in pending_approval status' },
      });

      const result = await runProdCli(
        'spend-request',
        'update',
        'lsrq_prod_001',
        '--payment-method-id',
        'pd_new',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('pending_approval');
    });
  });

  describe('spend-request request-approval', () => {
    it('sends POST to /spend-requests/:id/request_approval, outputs approval_url immediately then polls', async () => {
      setNextResponse(200, {
        id: BASE_REQUEST.id,
        approval_link: 'https://app.link.com/approve/lsrq_prod_001',
      });

      const result = await runProdCli(
        'spend-request',
        'request-approval',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      // POST to request_approval — returns immediately, no polling
      expect(requests[0].method).toBe('POST');
      expect(requests[0].url).toBe(
        '/spend_requests/lsrq_prod_001/request_approval',
      );
      expect(requests[0].headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );

      // Single result with _next polling hint
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output.length).toBe(1);
      expect(output[0].approval_url).toBe(
        'https://app.link.com/approve/lsrq_prod_001',
      );
      const next = output[0]._next as Record<string, unknown>;
      expect(next.command).toContain('spend-request retrieve');
      expect(next.command).toContain('--interval');
    });

    it('surfaces support_url on identity_verification_failed error', async () => {
      setNextResponse(403, {
        error: {
          code: 'identity_verification_failed',
          message:
            'Unable to verify your identity, please reach out to support to re-enable Link for agentic payments.',
          support_url: 'https://support.link.com',
        },
      });

      const result = await runProdCli(
        'spend-request',
        'request-approval',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('https://support.link.com');
    });

    it('surfaces API errors for request-approval', async () => {
      setNextResponse(400, {
        error: { message: 'request already in pending_approval status' },
      });

      const result = await runProdCli(
        'spend-request',
        'request-approval',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('pending_approval');
    });
  });

  describe('test-helpers spend-request approve', () => {
    it('requires LINK_TEST_HELPERS', async () => {
      const result = await runProdCliWithEnv(
        { LINK_TEST_HELPERS: '' },
        'test-helpers',
        'spend-request',
        'approve',
        'lsrq_prod_001',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(1);
      expect(requests).toHaveLength(0);
    });

    it('approves the test request by ID and returns its ID and status', async () => {
      const approved = { id: 'lsrq_prod_001', status: 'approved' };
      setNextResponse(200, approved);

      const result = await runProdCliWithEnv(
        { LINK_TEST_HELPERS: '1' },
        'test-helpers',
        'spend-request',
        'approve',
        'lsrq_prod_001',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(0);
      expect(parseJson(result.stdout)).toEqual(approved);
      expect(lastRequest.method).toBe('POST');
      expect(lastRequest.url).toBe(
        '/test_helpers/spend_requests/lsrq_prod_001/approve',
      );
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );
      expect(lastRequest.body).toBe('');
    });
  });

  describe('spend-request cancel', () => {
    it('sends POST to /spend_requests/:id/cancel with auth header and no body', async () => {
      setNextResponse(200, { ...BASE_REQUEST, status: 'canceled' });

      const result = await runProdCli(
        'spend-request',
        'cancel',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('POST');
      expect(lastRequest.url).toBe('/spend_requests/lsrq_prod_001/cancel');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );
      expect(lastRequest.body).toBe('');
    });

    it('returns the canceled spend request', async () => {
      setNextResponse(200, { ...BASE_REQUEST, status: 'canceled' });

      const result = await runProdCli(
        'spend-request',
        'cancel',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.status).toBe('canceled');
      expect(output.id).toBe('lsrq_prod_001');
    });

    it('surfaces API errors for cancel (409 terminal state)', async () => {
      setNextResponse(409, {
        error: {
          message:
            'Spend request is in a terminal state and cannot be canceled',
        },
      });

      const result = await runProdCli(
        'spend-request',
        'cancel',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('terminal state');
    });
  });

  describe('spend-request list', () => {
    it('sends GET to /spend_requests and returns the API response as JSON output', async () => {
      const requests_list = [
        { ...BASE_REQUEST, id: 'lsrq_001', status: 'approved' },
        { ...BASE_REQUEST, id: 'lsrq_002', status: 'pending_approval' },
        { ...BASE_REQUEST, id: 'lsrq_003', status: 'created' },
      ];
      setNextResponse(200, { data: requests_list });

      const result = await runProdCli('spend-request', 'list', '--json');

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/spend_requests');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );
      const output = parseJson(result.stdout) as unknown[];
      expect(output).toHaveLength(3);
      expect((output[0] as Record<string, unknown>).id).toBe('lsrq_001');
      expect((output[0] as Record<string, unknown>).status).toBe('approved');
    });

    it('returns an empty array when there are no active spend requests', async () => {
      setNextResponse(200, { data: [] });

      const result = await runProdCli('spend-request', 'list', '--json');

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as unknown[];
      expect(output).toHaveLength(0);
    });

    it('surfaces API errors for list', async () => {
      setNextResponse(403, { error: { message: 'Forbidden' } });

      const result = await runProdCli('spend-request', 'list', '--json');

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('Forbidden');
    });

    it('exits non-zero with auth error when not logged in', async () => {
      storage.clearAll();

      const result = await runProdCli('spend-request', 'list', '--json');

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(/not logged in|auth|login|token/i);
    });

    it('unwraps data envelope so output is a flat array, not an object with a data key', async () => {
      const requests_list = [
        { ...BASE_REQUEST, id: 'lsrq_flat_001', status: 'approved' },
      ];
      setNextResponse(200, { data: requests_list });

      const result = await runProdCli('spend-request', 'list', '--json');

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout);
      expect(Array.isArray(output)).toBe(true);
      const arr = output as Record<string, unknown>[];
      expect(arr[0].id).toBe('lsrq_flat_001');
      expect((output as Record<string, unknown>).data).toBeUndefined();
    });
  });

  describe('spend-request retrieve', () => {
    describe('next-action snapshot', () => {
      const nextAction = {
        type: 'partner_auth_challenge',
        resolution: 'auto_resume',
        display_message: 'Complete verification',
        action_url:
          'https://example.com/verify?nonce=a%2Bb&callback=%2Fdone#step',
        expires_at: '2026-11-05T12:00:00Z',
      };

      it.each(
        (
          [
            'partner_auth_challenge',
            'credit_file_match_ca',
            'rfc_verification_mx',
            'doc_upload_ca',
          ] satisfies readonly NextActionType[]
        ).flatMap((type) =>
          ['requires_action', 'failed'].map((status) => ({ type, status })),
        ),
      )(
        'projects $type from $status through the authenticated GET',
        async ({ type, status }) => {
          const projectedAction = {
            ...nextAction,
            type,
            resolution:
              type === 'partner_auth_challenge'
                ? 'auto_resume'
                : 'create_new_spend_request_after_completion',
            action_url: `https://app.link.com/finish_setup?verify=${type}&nonce=a%2Bb&callback=%2Fdone#step`,
          };
          setNextResponse(200, {
            ...BASE_REQUEST,
            status,
            status_details: {
              [status]: { code: 'verification', next_action: projectedAction },
            },
            shared_payment_token: { id: 'secret-token' },
            card: {
              id: 'card_secret',
              brand: 'Visa',
              exp_month: 12,
              exp_year: 2027,
              number: '4000009990001984',
            },
          });
          const result = await runProdCli(
            'spend-request',
            'retrieve',
            BASE_REQUEST.id,
            '--next-action',
            '--format',
            'json',
          );
          expect(result.exitCode).toBe(0);
          expect(parseJson(result.stdout)).toEqual([
            { next_action: projectedAction },
          ]);
          expect(result.stdout).not.toContain('secret-token');
          expect(result.stdout).not.toContain('card_secret');
          expect(result.stdout).not.toContain('4000009990001984');
          expect(requests).toHaveLength(1);
          expect(lastRequest.method).toBe('GET');
          expect(lastRequest.url).toBe(`/spend_requests/${BASE_REQUEST.id}`);
          expect(lastRequest.headers.authorization).toBe(
            `Bearer ${PROD_AUTH_TOKENS.access_token}`,
          );
          expect(result.stderr).not.toContain(projectedAction.action_url);
        },
      );

      it('returns one null item when no current action exists', async () => {
        setNextResponse(200, {
          ...BASE_REQUEST,
          status: 'approved',
          status_details: { requires_action: { next_action: nextAction } },
        });
        const result = await runProdCli(
          'spend-request',
          'retrieve',
          BASE_REQUEST.id,
          '--next-action',
          '--format',
          'json',
        );
        expect(result.exitCode).toBe(0);
        expect(parseJson(result.stdout)).toEqual([{ next_action: null }]);
        expect(requests).toHaveLength(1);
      });

      it('preserves sanitization and URL query/fragment in the compiled CLI', async () => {
        setNextResponse(200, {
          ...BASE_REQUEST,
          status: 'requires_action',
          status_details: {
            requires_action: {
              next_action: {
                ...nextAction,
                display_message: '\u001b[31mVerify\u001b[0m\u0007',
              },
            },
          },
        });
        const result = await runProdCli(
          'spend-request',
          'retrieve',
          BASE_REQUEST.id,
          '--next-action',
          '--format',
          'json',
        );
        expect(result.exitCode).toBe(0);
        expect(parseJson(result.stdout)).toEqual([
          { next_action: { ...nextAction, display_message: 'Verify' } },
        ]);
      });

      it.each([
        ['--include', 'card'],
        ['--output-file', '/tmp/unused-card.json'],
        ['--force'],
        ['--interval', '-1'],
        ['--max-attempts', '1'],
      ])('rejects incompatible %j without HTTP', async (...extra) => {
        const result = await runProdCli(
          'spend-request',
          'retrieve',
          BASE_REQUEST.id,
          '--next-action',
          ...extra,
          '--format',
          'json',
        );
        expect(result.exitCode).toBe(1);
        expect(parseJson(result.stdout)).toHaveProperty(
          'code',
          'INVALID_INPUT',
        );
        expect(requests).toHaveLength(0);
      });

      it('retains NOT_FOUND rather than returning a null action for 404', async () => {
        setNextResponse(404, { error: { message: 'Missing' } });
        const result = await runProdCli(
          'spend-request',
          'retrieve',
          BASE_REQUEST.id,
          '--next-action',
          '--format',
          'json',
        );
        expect(result.exitCode).toBe(1);
        expect(parseJson(result.stdout)).toHaveProperty('code', 'NOT_FOUND');
      });

      it.each([403, 500])('retains API errors for HTTP %s', async (status) => {
        setNextResponse(status, {
          error: { code: 'test_error', message: 'Test failure' },
        });
        const result = await runProdCli(
          'spend-request',
          'retrieve',
          BASE_REQUEST.id,
          '--next-action',
          '--format',
          'json',
        );
        expect(result.exitCode).toBe(1);
        expect(parseJson(result.stdout)).toHaveProperty('code');
        expect(result.stdout).not.toContain('next_action');
      });

      it('retains authentication errors before retrieving', async () => {
        storage.clearAll();
        const result = await runProdCli(
          'spend-request',
          'retrieve',
          BASE_REQUEST.id,
          '--next-action',
          '--format',
          'json',
        );
        expect(result.exitCode).toBe(1);
        expect(parseJson(result.stdout)).toHaveProperty(
          'code',
          'NOT_AUTHENTICATED',
        );
        expect(requests).toHaveLength(0);
      });

      it.skipIf(process.platform === 'win32')(
        'handles human TTY implicit and explicit formats without Ink',
        async () => {
          setNextResponse(200, {
            ...BASE_REQUEST,
            status: 'requires_action',
            status_details: { requires_action: { next_action: nextAction } },
          });
          async function runTty(explicit: boolean) {
            const argv = [
              process.execPath,
              CLI_PATH,
              'spend-request',
              'retrieve',
              BASE_REQUEST.id,
              '--next-action',
              ...(explicit ? ['--format', 'json'] : []),
            ];
            const runner = new URL('./fixtures/run-in-pty.py', import.meta.url)
              .pathname;
            try {
              const result = await execFileAsync('python3', [runner, ...argv], {
                env: {
                  ...process.env,
                  ...EMPTY_AGENT_ENV,
                  LINK_API_BASE_URL: `http://127.0.0.1:${serverPort}`,
                  LINK_AUTH_BASE_URL: `http://127.0.0.1:${serverPort}`,
                  LINK_AUTH_FILE: TEST_AUTH_FILE,
                  XDG_DATA_HOME: '/tmp/link-cli-test-empty',
                },
                timeout: CLI_TIMEOUT_MS,
              });
              return { stdout: result.stdout, exitCode: 0 };
            } catch (err) {
              const failure = err as {
                stdout?: string;
                stderr?: string;
                code?: number;
              };
              return {
                stdout: failure.stdout ?? '',
                exitCode: failure.code ?? 1,
              };
            }
          }
          const implicit = await runTty(false);
          expect(implicit.exitCode).toBe(1);
          expect(implicit.stdout).toContain('INVALID_INPUT');
          expect(implicit.stdout).toContain(
            'Use --next-action with --format json',
          );
          expect(requests).toHaveLength(0);
          const explicit = await runTty(true);
          expect(explicit.exitCode).toBe(0);
          expect(parseJson(explicit.stdout)).toEqual([
            { next_action: nextAction },
          ]);
          expect(requests).toHaveLength(1);
        },
      );
    });

    it('sends GET to /spend-requests/:id', async () => {
      const result = await runProdCli(
        'spend-request',
        'retrieve',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/spend_requests/lsrq_prod_001');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );
    });

    it('returns spend request with card details after approval', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        status: 'approved',
        card: {
          id: 'card_001',
          brand: 'Visa',
          exp_month: 12,
          exp_year: 2027,
          number: '4000009990001984',
        },
      });

      const result = await runProdCli(
        'spend-request',
        'retrieve',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      const request = output[0];
      expect(request.status).toBe('approved');
      const card = request.card as Record<string, unknown>;
      expect(card.brand).toBe('Visa');
      expect(card.exp_month).toBe(12);
      expect(card.exp_year).toBe(2027);
      expect(card.number).toBe('4000009990001984');
    });

    it('returns metadata in JSON output when present', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        metadata: { order_id: 'ord_123', team: 'growth' },
      });

      const result = await runProdCli(
        'spend-request',
        'retrieve',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output[0].metadata).toEqual({
        order_id: 'ord_123',
        team: 'growth',
      });
    });

    it('returns card with billing_address and valid_until when present', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        status: 'approved',
        card: {
          id: 'card_002',
          brand: 'Visa',
          exp_month: 12,
          exp_year: 2027,
          number: '4000009990001984',
          cvc: '123',
          billing_address: {
            name: 'Jane Doe',
            line1: '123 Main St',
            line2: 'Apt 4',
            city: 'San Francisco',
            state: 'CA',
            postal_code: '94111',
            country: 'US',
          },
          valid_until: '2025-06-15T06:13:20Z',
        },
      });

      const result = await runProdCli(
        'spend-request',
        'retrieve',
        'lsrq_prod_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      const request = output[0];
      expect(request.status).toBe('approved');
      const card = request.card as Record<string, unknown>;
      expect(card.number).toBe('4000009990001984');
      expect(card.valid_until).toBe('2025-06-15T06:13:20Z');
      const billingAddress = card.billing_address as Record<string, unknown>;
      expect(billingAddress.name).toBe('Jane Doe');
      expect(billingAddress.line1).toBe('123 Main St');
      expect(billingAddress.line2).toBe('Apt 4');
      expect(billingAddress.city).toBe('San Francisco');
      expect(billingAddress.state).toBe('CA');
      expect(billingAddress.postal_code).toBe('94111');
      expect(billingAddress.country).toBe('US');
    });

    it('reports not found on 404', async () => {
      setNextResponse(404, {});

      const result = await runProdCli(
        'spend-request',
        'retrieve',
        'lsrq_nonexistent',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('not found');
    });

    it('exits non-zero when polling attempts are exhausted without a status change', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        status: 'pending_approval',
        approval_url: 'https://app.link.com/approve/lsrq_prod_001',
      });

      const result = await runProdCli(
        'spend-request',
        'retrieve',
        'lsrq_prod_001',
        '--interval',
        '1',
        '--max-attempts',
        '1',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.code).toBe('POLLING_TIMEOUT');
      expect(output.message).toContain('pending_approval');
      expect(output.message).toContain('max attempts');
    });

    it('exits non-zero when polling times out without a status change', async () => {
      setNextResponse(200, {
        ...BASE_REQUEST,
        status: 'pending_approval',
        approval_url: 'https://app.link.com/approve/lsrq_prod_001',
      });

      const result = await runProdCli(
        'spend-request',
        'retrieve',
        'lsrq_prod_001',
        '--interval',
        '1',
        '--timeout',
        '0',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.code).toBe('POLLING_TIMEOUT');
      expect(output.message).toContain('pending_approval');
      expect(output.message).toContain('timeout');
    });

    it.each(['approved', 'submitted', 'future_status'])(
      'returns immediately when the first retrieved status is %s',
      async (status) => {
        setNextResponse(200, {
          ...BASE_REQUEST,
          status,
        });

        const result = await runProdCli(
          'spend-request',
          'retrieve',
          'lsrq_prod_001',
          '--interval',
          '1',
          '--max-attempts',
          '1',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const output = parseJson(result.stdout) as Record<string, unknown>[];
        expect(output[0].status).toBe(status);
        expect(requests).toHaveLength(1);
      },
    );

    it.each([
      ['pending_approval', 'submitted'],
      ['pending_approval', 'future_status'],
      ['created', 'pending_approval'],
      ['pending_approval', 'requires_action'],
      ['requires_action', 'submitted'],
    ])('returns when %s changes to %s', async (fromStatus, toStatus) => {
      const waiting = {
        ...BASE_REQUEST,
        status: fromStatus,
        status_details: {
          requires_action: {
            next_action: {
              type: 'three_d_secure',
              resolution: 'auto_resume',
              display_message: 'Complete 3D Secure verification.',
              action_url: 'https://app.link.com/verify',
            },
          },
        },
      };
      responseQueue = [
        { status: 200, body: waiting },
        {
          status: 200,
          body: { ...waiting, updated_at: '2026-09-15T00:00:00Z' },
        },
      ];
      setNextResponse(200, { ...waiting, status: toStatus });

      const result = await runProdCli(
        'spend-request',
        'retrieve',
        'lsrq_prod_001',
        '--interval',
        '0.01',
        '--max-attempts',
        '3',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output.map((request) => request.status)).toEqual([
        fromStatus,
        fromStatus,
        toStatus,
      ]);
      expect(requests).toHaveLength(3);
      if (toStatus === 'requires_action') {
        expect(output[2]._next).toEqual({
          command:
            'spend-request retrieve lsrq_prod_001 --interval 2 --max-attempts 300',
          argv: {
            command: 'spend-request',
            args: [
              'retrieve',
              'lsrq_prod_001',
              '--interval',
              '2',
              '--max-attempts',
              '300',
            ],
          },
          shell: 'posix',
          until: 'status changes from requires_action',
        });
      }
    });
  });

  describe('payment-methods list', () => {
    it.each([false, true])(
      'returns saved-card details with legacy expiry present: %s',
      async (legacyExpiry) => {
        const method = {
          id: 'pd_123',
          type: 'CARD',
          is_default: true,
          name: 'Visa',
          card_details: {
            brand: 'visa',
            last4: '4242',
            ...(legacyExpiry ? { exp_month: 12, exp_year: 2028 } : {}),
          },
        };
        setResponseForUrl('/payment-details', 200, {
          payment_details: [method],
        });

        const result = await runProdCli('payment-methods', 'list', '--json');

        expect(result.exitCode).toBe(0);
        expect(parseJson(result.stdout)).toEqual([method]);
      },
    );
  });

  describe('payment-methods retrieve', () => {
    it('retrieves a payment method by ID', async () => {
      setResponseForUrl('/payment-details/pd_123', 200, {
        id: 'pd_123',
        type: 'CARD',
        is_default: true,
        name: 'Visa',
        card_details: { brand: 'visa', last4: '4242' },
      });

      const result = await runProdCli(
        'payment-methods',
        'retrieve',
        'pd_123',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/payment-details/pd_123');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );
      expect(parseJson(result.stdout)).toMatchObject({
        id: 'pd_123',
        card_details: { brand: 'visa', last4: '4242' },
      });
    });

    it('returns NOT_FOUND when the payment method does not exist', async () => {
      setResponseForUrl('/payment-details/pd_missing', 404, {
        error: { message: 'Payment details not found' },
      });

      const result = await runProdCli(
        'payment-methods',
        'retrieve',
        'pd_missing',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      expect(parseJson(result.stdout)).toEqual({
        code: 'NOT_FOUND',
        message: 'Payment method pd_missing not found',
      });
    });

    it('rejects unauthenticated requests before hitting the API', async () => {
      storage.clearTokens();

      const result = await runProdCli(
        'payment-methods',
        'retrieve',
        'pd_123',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.code).toBe('NOT_AUTHENTICATED');
      expect(
        requests.find((request) => request.url === '/payment-details/pd_123'),
      ).toBeUndefined();
    });
  });

  describe('payment-methods update', () => {
    const updatedPaymentMethod = {
      id: 'pd_123',
      type: 'CARD',
      is_default: true,
      name: 'Visa',
      nickname: 'Work card',
      card_details: { brand: 'visa', last4: '4242' },
    };

    it('updates a nickname and returns the updated payment method', async () => {
      setResponseForUrl('/payment-details/pd_123', 200, updatedPaymentMethod);

      const result = await runProdCli(
        'payment-methods',
        'update',
        'pd_123',
        '--nickname',
        'Work card',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('POST');
      expect(lastRequest.url).toBe('/payment-details/pd_123');
      expect(JSON.parse(lastRequest.body)).toEqual({ nickname: 'Work card' });
      expect(parseJson(result.stdout)).toEqual(updatedPaymentMethod);
    });

    it('preserves an explicit empty nickname', async () => {
      setResponseForUrl('/payment-details/pd_123', 200, {
        ...updatedPaymentMethod,
        nickname: null,
      });

      const result = await runProdCli(
        'payment-methods',
        'update',
        'pd_123',
        '--nickname',
        '',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(lastRequest.body)).toEqual({ nickname: '' });
    });

    it.each([true, false])(
      'updates is_default to %s without sending nickname',
      async (isDefault) => {
        setResponseForUrl('/payment-details/pd_123', 200, {
          ...updatedPaymentMethod,
          is_default: isDefault,
        });

        const result = await runProdCli(
          'payment-methods',
          'update',
          'pd_123',
          '--is-default',
          String(isDefault),
          '--format',
          'json',
        );

        expect(result.exitCode).toBe(0);
        expect(JSON.parse(lastRequest.body)).toEqual({ is_default: isDefault });
        expect(parseJson(result.stdout)).toMatchObject({
          is_default: isDefault,
        });
      },
    );

    it('combines nickname clearing with default clearing', async () => {
      setResponseForUrl('/payment-details/pd_123', 200, {
        ...updatedPaymentMethod,
        is_default: false,
        nickname: null,
      });

      const result = await runProdCli(
        'payment-methods',
        'update',
        'pd_123',
        '--nickname',
        '',
        '--is-default',
        'false',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(lastRequest.body)).toEqual({
        nickname: '',
        is_default: false,
      });
    });

    it('requires an update field before making an HTTP request', async () => {
      const result = await runProdCli(
        'payment-methods',
        'update',
        'pd_123',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(1);
      expect(requests).toHaveLength(0);
      expect(result.stdout + result.stderr).toContain('nickname');
    });

    it('rejects an invalid default value before making an HTTP request', async () => {
      const result = await runProdCli(
        'payment-methods',
        'update',
        'pd_123',
        '--is-default',
        'yes',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(1);
      expect(requests).toHaveLength(0);
    });

    it.each([
      [403, 'Nickname updates are unavailable'],
      [404, 'Payment method not found'],
    ])('surfaces a %s update error', async (status, message) => {
      setResponseForUrl('/payment-details/pd_123', status, {
        error: { message },
      });

      const result = await runProdCli(
        'payment-methods',
        'update',
        'pd_123',
        '--nickname',
        'Work',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain(message);
    });
  });

  describe('shipping-address list', () => {
    it('sends GET to /shipping_addresses and returns the API response as JSON output', async () => {
      setResponseForUrl('/shipping_addresses', 200, {
        shipping_addresses: [
          {
            id: 'shad_abc123',
            is_default: true,
            nickname: 'Home',
            address: {
              name: 'Jane Doe',
              line_1: '123 Main St',
              line_2: 'Apt 4B',
              locality: 'San Francisco',
              dependent_locality: null,
              administrative_area: 'CA',
              postal_code: '94105',
              sorting_code: null,
              country_code: 'US',
            },
          },
          {
            id: 'shad_def456',
            is_default: false,
            nickname: null,
            address: null,
          },
        ],
      });

      const result = await runProdCli('shipping-address', 'list', '--json');

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/shipping_addresses');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );

      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output[0].id).toBe('shad_abc123');
      expect(output[0].nickname).toBe('Home');
      expect(output[1].id).toBe('shad_def456');
      expect(output[1].nickname).toBeNull();
      expect(output[1].address).toBeNull();
    });

    it('rejects unauthenticated requests before hitting the API', async () => {
      storage.clearTokens();

      const result = await runProdCli('shipping-address', 'list', '--json');

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('Not authenticated');
      const shippingAddressRequest = requests.find(
        (r) => r.url === '/shipping_addresses',
      );
      expect(shippingAddressRequest).toBeUndefined();
    });
  });

  const SAMPLE_TRANSACTION = {
    id: 'lbctxn_001',
    source_id: null,
    amount: -979,
    currency: 'usd',
    created_date: '2026-06-08',
    description: 'Chase',
    origin: 'external_connection',
    category: 'credit_card_payment',
    status: 'succeeded',
  };

  describe('insights commands', () => {
    it('discovers insight types with their authorization remediation', async () => {
      const page = {
        data: [
          {
            id: 'top_brand_by_transaction_count_per_category_t180d',
            description: 'Top brands',
            authorization_remediation: {
              authorization_details: [
                { type: 'source', actions: ['read_link_transactions'] },
              ],
            },
          },
        ],
        has_more: false,
      };
      setNextResponse(200, page);

      const result = await runProdCli(
        'insights',
        'list-available-types',
        '--limit',
        '1',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/insights/available_types?limit=1');
      expect(parseJson(result.stdout)).toEqual(page);
    });

    it('lists filtered insights and retains unknown value types in JSON output', async () => {
      const page = {
        data: [
          {
            id: 'top_brand_by_transaction_count_per_category_t180d',
            description: 'Top brands',
            status: 'ready',
            as_of: 1790723779,
            data: [
              {
                label: 'Future metric',
                value: { type: 'percentile', percentile: { value: 92 } },
              },
            ],
          },
        ],
        has_more: false,
      };
      setNextResponse(200, page);

      const result = await runProdCli(
        'insights',
        'list',
        '--insight',
        'top_brand_by_transaction_count_per_category_t180d',
        '--insight',
        'another_insight',
        '--limit',
        '5',
        '--starting-after',
        'earlier',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const url = new URL(lastRequest.url, 'https://api.link.com');
      expect(url.pathname).toBe('/insights');
      expect(url.searchParams.getAll('insights[]')).toEqual([
        'top_brand_by_transaction_count_per_category_t180d',
        'another_insight',
      ]);
      expect(url.searchParams.get('limit')).toBe('5');
      expect(url.searchParams.get('starting_after')).toBe('earlier');
      expect(parseJson(result.stdout)).toEqual(page);
    });
  });

  describe('transactions list', () => {
    it('preserves full, sparse, unknown and omitted investment details in one complete JSON page', async () => {
      const page = {
        data: [
          {
            ...SAMPLE_TRANSACTION,
            id: 'lbctxn_full',
            investment_details: {
              type: 'reinvest',
              quantity_decimal: '0.1000000001',
              unit_price: 1234,
              fees: 7,
            },
          },
          {
            ...SAMPLE_TRANSACTION,
            id: 'lbctxn_sparse',
            investment_details: { type: 'buy' },
          },
          {
            ...SAMPLE_TRANSACTION,
            id: 'lbctxn_unknown',
            investment_details: null,
          },
          { ...SAMPLE_TRANSACTION, id: 'lbctxn_old' },
        ],
        has_more: true,
      };
      setNextResponse(200, page);
      const result = await runProdCli('transactions', 'list', '--json');
      expect(result.exitCode).toBe(0);
      expect(parseJson(result.stdout)).toEqual(page);
      expect(
        requests.filter((request) => request.url.startsWith('/transactions')),
      ).toHaveLength(1);
    });

    it('GETs the Link API endpoint with bearer auth', async () => {
      setResponseForUrl('/transactions', 200, {
        data: [SAMPLE_TRANSACTION],
        has_more: true,
      });

      const result = await runProdCli('transactions', 'list', '--json');

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/transactions');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );

      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.has_more).toBe(true);
      expect(Array.isArray(output.data)).toBe(true);
      const data = output.data as Record<string, unknown>[];
      expect(data).toHaveLength(1);
      expect(data[0].id).toBe('lbctxn_001');
      expect(data[0].source_id).toBeNull();
      expect(data[0].created_date).toBe('2026-06-08');
      expect(output.transactions).toBeUndefined();
    });

    it('forwards pagination and filter flags into the query string', async () => {
      setNextResponse(200, { data: [] });

      const result = await runProdCli(
        'transactions',
        'list',
        '--limit',
        '5',
        '--starting-after',
        'lbctxn_cursor',
        '--ending-before',
        'lbctxn_prev',
        '--start-date',
        '2026-04-01',
        '--end-date',
        '2026-04-30',
        '--category',
        'other_services',
        '--origin',
        'external_connection',
        '--source',
        'csmrpd_a',
        '--source',
        'csmrpd_b',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toContain('/transactions?');
      expect(lastRequest.url).toContain('limit=5');
      expect(lastRequest.url).toContain('starting_after=lbctxn_cursor');
      expect(lastRequest.url).toContain('ending_before=lbctxn_prev');
      expect(lastRequest.url).toContain('date_start=2026-04-01');
      expect(lastRequest.url).toContain('date_end=2026-04-30');
      expect(lastRequest.url).toContain('category=other_services');
      expect(lastRequest.url).toContain('origin=external_connection');
      expect(lastRequest.url).toContain('sources%5B%5D=csmrpd_a');
      expect(lastRequest.url).toContain('sources%5B%5D=csmrpd_b');
      expect(lastRequest.url).not.toContain('start_date');
      expect(lastRequest.url).not.toContain('end_date');
      expect(lastRequest.url).not.toContain('transaction_category');
    });

    it('accepts --verbose as a global flag', async () => {
      setResponseForUrl('/transactions', 200, { data: [] });

      const result = await runProdCli(
        '--verbose',
        'transactions',
        'list',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toBe('/transactions');
    });

    it('rejects unauthenticated requests before hitting the API', async () => {
      storage.clearTokens();

      const result = await runProdCli('transactions', 'list', '--json');

      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.code).toBe('NOT_AUTHENTICATED');
      expect(String(output.message)).toMatch(/auth login/i);
      const txnRequest = requests.find((r) => r.url === '/transactions');
      expect(txnRequest).toBeUndefined();
    });

    it('shows transactions in root help as beta', async () => {
      const result = await runProdCli('--help');

      expect(result.exitCode).toBe(0);
      expect(result.stdout + result.stderr).toContain('[beta]');
      expect(result.stdout + result.stderr).toContain('transactions');
    });
  });

  const SAMPLE_SOURCE = {
    id: 'csmrpd_001',
    name: 'Checking 1234',
    type: 'bank_account',
    capabilities: {
      transactions: { status: 'eligible' },
    },
    external_connection: { status: 'active' },
  };

  describe('experimental investment discovery', () => {
    it('keeps experimental instructions out of shared shipped skills and mirrors', () => {
      for (const file of [
        'skills/financial-insights/SKILL.md',
        'skills/create-payment-credential/SKILL.md',
        'packages/integrations/eve/extension/skills/financial-insights/SKILL.md',
        'packages/integrations/eve/extension/skills/create-payment-credential/SKILL.md',
        'packages/integrations/mastra/skills/financial-insights/SKILL.md',
      ]) {
        const markdown = fs.readFileSync(
          new URL(`../../../../${file}`, import.meta.url),
          'utf8',
        );
        expect(markdown, file).not.toMatch(
          /holdings list|tax-lots list|read_holdings|sources list[^\n]*--category/,
        );
      }
    });

    it.each(['', '1', 'true'])(
      'exposes commands and schemas only when gate %j is enabled',
      async (gate) => {
        const enabled = gate !== '';
        const env = { FI_INVESTMENTS: gate };
        for (const args of [['--help'], ['--schema'], ['--llms-full']]) {
          const result = await runProdCliWithEnv(env, ...args);
          expect(result.exitCode, args.join(' ')).toBe(0);
          expect(result.stdout.includes('holdings')).toBe(enabled);
          expect(result.stdout.includes('tax-lots')).toBe(enabled);
          if (!enabled) expect(result.stdout).not.toContain('read_holdings');
        }
        for (const output of ['--help', '--schema']) {
          const sources = await runProdCliWithEnv(
            env,
            'sources',
            'list',
            output,
          );
          expect(sources.exitCode).toBe(0);
          expect(/category/.test(sources.stdout)).toBe(enabled);
          for (const command of ['login', 'upgrade']) {
            const auth = await runProdCliWithEnv(env, 'auth', command, output);
            expect(auth.exitCode).toBe(0);
            expect(auth.stdout.includes('read_holdings')).toBe(enabled);
          }
          for (const command of ['holdings', 'tax-lots']) {
            const investment = await runProdCliWithEnv(
              env,
              command,
              'list',
              output,
            );
            expect(investment.exitCode).toBe(
              enabled || output === '--help' ? 0 : 1,
            );
            if (!enabled && output === '--help') {
              expect(investment.stdout).not.toMatch(/holdings|tax-lots/);
            }
          }
        }
        expect(requests).toHaveLength(0);
      },
    );

    it.each([
      ['holdings', 'list', '--source', 'src_test'],
      ['tax-lots', 'list', '--holding', 'holding_test'],
      ['sources', 'list', '--category', 'investment'],
    ])(
      'rejects gate-off %s commands and options before any API call',
      async (...args) => {
        const result = await runProdCli(...args, '--json');
        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
      },
    );

    it.each(['login', 'upgrade'])(
      'omits hidden action guidance from invalid gate-off auth %s input',
      async (command) => {
        const result = await runProdCli(
          'auth',
          command,
          '--source-actions',
          'read_unknown',
          '--json',
        );
        expect(result.exitCode).toBe(1);
        expect(result.stdout + result.stderr).toContain('read_balances');
        expect(result.stdout + result.stderr).not.toContain('read_holdings');
        expect(requests).toHaveLength(0);
      },
    );
  });

  describe('sources list', () => {
    it.each(['investment', 'future_category'])(
      'passes through category %s and returns the complete page',
      async (category) => {
        const page = {
          data: [{ ...SAMPLE_SOURCE, category, subcategory: null }],
          has_more: true,
        };
        setNextResponse(200, page);
        const result = await runInvestmentCli(
          'sources',
          'list',
          '--category',
          category,
          '--limit',
          '1',
          '--json',
        );
        expect(result.exitCode).toBe(0);
        expect(lastRequest.url).toBe(`/sources?category=${category}&limit=1`);
        expect(parseJson(result.stdout)).toEqual(page);
        expect(
          requests.filter((request) => request.url.startsWith('/sources')),
        ).toHaveLength(1);
      },
    );

    it('GETs the Link API endpoint with bearer auth', async () => {
      setResponseForUrl('/sources', 200, {
        data: [SAMPLE_SOURCE],
        has_more: true,
      });

      const result = await runProdCli('sources', 'list', '--json');

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/sources');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );

      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.has_more).toBe(true);
      expect(Array.isArray(output.data)).toBe(true);
      const data = output.data as Record<string, unknown>[];
      expect(data).toHaveLength(1);
      expect(data[0].id).toBe('csmrpd_001');
      expect(data[0].type).toBe('bank_account');
    });

    it('forwards pagination flags into the query string', async () => {
      setNextResponse(200, {
        data: [],
      });

      const result = await runProdCli(
        'sources',
        'list',
        '--limit',
        '5',
        '--starting-after',
        'csmrpd_cursor',
        '--ending-before',
        'csmrpd_prev',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toContain('/sources?');
      expect(lastRequest.url).toContain('limit=5');
      expect(lastRequest.url).toContain('starting_after=csmrpd_cursor');
      expect(lastRequest.url).toContain('ending_before=csmrpd_prev');
    });

    it('rejects unauthenticated requests before hitting the API', async () => {
      storage.clearTokens();

      const result = await runProdCli('sources', 'list', '--json');

      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.code).toBe('NOT_AUTHENTICATED');
      expect(String(output.message)).toMatch(/auth login/i);
      const sourcesRequest = requests.find((r) => r.url === '/sources');
      expect(sourcesRequest).toBeUndefined();
    });

    it('shows sources in root help as beta', async () => {
      const result = await runProdCli('--help');

      expect(result.exitCode).toBe(0);
      expect(result.stdout + result.stderr).toContain('[beta]');
      expect(result.stdout + result.stderr).toContain('sources');
    });
  });

  describe('approval-policy retrieve', () => {
    it('GETs and returns the approval policy', async () => {
      const policy = {
        rules: [
          {
            action: 'spend_request_create',
            limits: {
              per_purchase: { amount: 5000, currency: 'usd' },
            },
            allowed_payment_methods: ['csmrpd_2', 'csmrpd_1'],
          },
        ],
      };
      setResponseForUrl('/approval-policy', 200, policy);

      const result = await runProdCli('approval-policy', 'retrieve', '--json');

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/approval-policy');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );
      expect(parseJson(result.stdout)).toEqual(policy);
    });

    it('surfaces the configured-policy not-found error', async () => {
      setResponseForUrl('/approval-policy', 404, {
        error: {
          message: 'No approval policy has been configured',
          code: 'approval_policy_not_found',
        },
      });

      const result = await runProdCli('approval-policy', 'retrieve', '--json');

      expect(result.exitCode).toBe(1);
      expect(parseJson(result.stdout)).toMatchObject({
        message:
          'Failed to retrieve approval policy (404): No approval policy has been configured',
      });
    });

    it('rejects unauthenticated requests before hitting the API', async () => {
      storage.clearTokens();

      const result = await runProdCli('approval-policy', 'retrieve', '--json');

      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.code).toBe('NOT_AUTHENTICATED');
      expect(
        requests.find((request) => request.url === '/approval-policy'),
      ).toBeUndefined();
    });
  });

  const SAMPLE_BALANCE = {
    source_id: 'csmrpd_001',
    type: 'cash',
    cash: { available: { usd: 12500 } },
    current: 13000,
    currency: 'usd',
    as_of: '2026-07-14T00:00:00Z',
  };

  const SAMPLE_HOLDING = {
    id: 'fchold_1',
    source_id: 'csmrpd_1',
    description: null,
    security_name: null,
    total_market_value: { usd: 12500 },
    quantity: 0.25,
    as_of_date: null,
    position_type: 'long',
    type: 'crypto',
  };
  describe('holdings list', () => {
    it('returns one complete page with exact source and cursor flags without traversal', async () => {
      const page = { data: [SAMPLE_HOLDING], has_more: true };
      setNextResponse(200, page);
      const result = await runInvestmentCli(
        'holdings',
        'list',
        '--source',
        'csmrpd_1',
        '--limit',
        '1',
        '--starting-after',
        'fchold_earlier',
        '--format',
        'json',
      );
      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toBe(
        '/holdings?source=csmrpd_1&limit=1&starting_after=fchold_earlier',
      );
      expect(lastRequest.method).toBe('GET');
      expect(parseJson(result.stdout)).toEqual(page);
      expect(requests).toHaveLength(1);
    });
    it('accepts the reverse cursor and returns an empty page', async () => {
      const page = { data: [], has_more: false };
      setNextResponse(200, page);
      const result = await runInvestmentCli(
        'holdings',
        'list',
        '--source',
        'csmrpd_1',
        '--ending-before',
        'fchold_later',
        '--json',
      );
      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toBe(
        '/holdings?source=csmrpd_1&ending_before=fchold_later',
      );
      expect(parseJson(result.stdout)).toEqual(page);
      expect(requests).toHaveLength(1);
    });
    it.each(
      [
        [],
        ['--source', ''],
        ['--source', 'csmrpd_1', '--limit', '0'],
        ['--source', 'csmrpd_1', '--limit', '101'],
        ['--source', 'csmrpd_1', '--limit', '1.5'],
        [
          '--source',
          'csmrpd_1',
          '--starting-after',
          'a',
          '--ending-before',
          'b',
        ],
      ].map((flags) => [flags] as const),
    )(
      'validates required source, bounds and exclusive cursors through incur: %j',
      async (flags) => {
        const result = await runInvestmentCli(
          'holdings',
          'list',
          ...flags,
          '--json',
        );
        expect(result.exitCode).toBe(1);
        expect(parseJson(result.stdout)).toMatchObject({
          code: 'VALIDATION_ERROR',
        });
        expect(requests).toHaveLength(0);
      },
    );
    it('preserves missing-permission details and safe upgrade continuation without device auth', async () => {
      setNextResponse(403, {
        error: {
          code: 'missing_permissions',
          message: '\x1b[2JHoldings\rdenied',
          authorization_remediation: {
            authorization_details: [
              { type: 'source', actions: ['read_holdings'] },
            ],
          },
        },
      });
      const result = await runInvestmentCli(
        'holdings',
        'list',
        '--source',
        'csmrpd_1',
        '--json',
      );
      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout);
      expect(output).toMatchObject({
        code: 'missing_permissions',
        message: 'Holdingsdenied',
        cta: {
          commands: [
            { command: 'link-cli auth upgrade --source-actions read_holdings' },
          ],
        },
      });
      expect(JSON.stringify(output)).toContain(
        'auth upgrade --source-actions read_holdings',
      );
      expect(result.stdout + result.stderr).not.toContain('\x1b[2J');
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe('/holdings?source=csmrpd_1');
      expect(requests.some((request) => request.url.includes('/device/'))).toBe(
        false,
      );
    });
    it.each([
      'holdings_not_supported',
      'holdings_not_ready',
      'holdings_retrieval_failed',
    ])('keeps %s distinct from empty and missing access', async (code) => {
      setNextResponse(409, { error: { code } });
      const result = await runInvestmentCli(
        'holdings',
        'list',
        '--source',
        'csmrpd_1',
        '--json',
      );
      expect(result.exitCode).toBe(1);
      expect(parseJson(result.stdout)).toMatchObject({ code, message: code });
      expect(result.stdout + result.stderr).not.toContain('auth upgrade');
      expect(requests).toHaveLength(1);
    });
    it('does not expose raw bodies or create remediation from malformed details', async () => {
      setNextResponse(403, {
        error: {
          code: 'missing_permissions',
          secret: 'PRIVATE_PAYLOAD',
          authorization_remediation: { scope: 'invalid' },
        },
      });
      const result = await runInvestmentCli(
        'holdings',
        'list',
        '--source',
        'csmrpd_1',
        '--json',
      );
      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).not.toContain('PRIVATE_PAYLOAD');
      expect(result.stdout + result.stderr).not.toContain('auth upgrade');
    });
    it('uses a safe generic message for non-JSON API errors', async () => {
      let count = 0;
      const rawServer = http.createServer((_req, res) => {
        count += 1;
        res.writeHead(502);
        res.end('PRIVATE_NON_JSON_PAYLOAD');
      });
      await new Promise<void>((resolve) =>
        rawServer.listen(0, '127.0.0.1', resolve),
      );
      try {
        const port = (rawServer.address() as { port: number }).port;
        const result = await runProdCliWithEnv(
          {
            FI_INVESTMENTS: '1',
            LINK_API_BASE_URL: `http://127.0.0.1:${port}`,
          },
          'holdings',
          'list',
          '--source',
          'csmrpd_1',
          '--json',
        );
        expect(result.exitCode).toBe(1);
        expect(parseJson(result.stdout)).toMatchObject({
          code: 'api_error',
          message: 'Failed to list holdings (502)',
        });
        expect(result.stdout + result.stderr).not.toContain(
          'PRIVATE_NON_JSON_PAYLOAD',
        );
        expect(count).toBe(1);
      } finally {
        await new Promise<void>((resolve) => rawServer.close(() => resolve()));
      }
    });
    it.skipIf(process.platform === 'win32').each([false, true])(
      'finishes human listing with one request and expected exit status (denied=%s)',
      async (denied) => {
        // Human startup checks npm metadata before registering commands.
        setResponseForUrl('/@stripe%2Flink-cli', 200, {
          name: '@stripe/link-cli',
          'dist-tags': { latest: CLI_VERSION },
          versions: { [CLI_VERSION]: { version: CLI_VERSION } },
        });
        setNextResponse(
          denied ? 403 : 200,
          denied
            ? {
                error: {
                  code: 'missing_permissions',
                  message: 'Holdings denied',
                  authorization_remediation: {
                    authorization_details: [
                      { type: 'source', actions: ['read_holdings'] },
                    ],
                  },
                },
              }
            : { data: [SAMPLE_HOLDING], has_more: true },
        );
        const runner = new URL('./fixtures/run-in-pty.py', import.meta.url)
          .pathname;
        let result: CliResult;
        try {
          const output = await execFileAsync(
            'python3',
            [
              runner,
              process.execPath,
              CLI_PATH,
              'holdings',
              'list',
              '--source',
              'csmrpd_1',
            ],
            {
              env: {
                ...process.env,
                ...EMPTY_AGENT_ENV,
                FI_INVESTMENTS: '1',
                LINK_API_BASE_URL: `http://127.0.0.1:${serverPort}`,
                LINK_AUTH_BASE_URL: `http://127.0.0.1:${serverPort}`,
                LINK_AUTH_FILE: TEST_AUTH_FILE,
                XDG_DATA_HOME: '/tmp/link-cli-test-empty',
                npm_config_registry: `http://127.0.0.1:${serverPort}`,
              },
              timeout: CLI_TIMEOUT_MS,
            },
          );
          result = {
            stdout: output.stdout,
            stderr: output.stderr,
            exitCode: 0,
          };
        } catch (error) {
          const output = error as {
            stdout?: string;
            stderr?: string;
            code?: number;
          };
          result = {
            stdout: output.stdout ?? '',
            stderr: output.stderr ?? '',
            exitCode: output.code ?? 1,
          };
        }
        expect(result.exitCode).toBe(denied ? 1 : 0);
        expect(result.stdout).toContain(
          denied ? 'auth upgrade --source-actions read_holdings' : 'Holding ID',
        );
        if (!denied) {
          expect(result.stdout).toContain('Security');
          expect(result.stdout).toContain('Quantity');
          expect(result.stdout).toContain('Market value');
          expect(result.stdout).not.toContain('Snapshot date: unknown');
        }
        const holdingsRequests = requests.filter((request) =>
          request.url.startsWith('/holdings'),
        );
        expect(holdingsRequests).toHaveLength(1);
        expect(holdingsRequests[0]?.url).toBe('/holdings?source=csmrpd_1');
        expect(
          requests.some((request) => request.url.includes('/device/')),
        ).toBe(false);
      },
    );
    it('requires authentication before requesting holdings', async () => {
      storage.clearTokens();
      const result = await runInvestmentCli(
        'holdings',
        'list',
        '--source',
        'csmrpd_1',
        '--json',
      );
      expect(result.exitCode).toBe(1);
      expect(parseJson(result.stdout)).toMatchObject({
        code: 'NOT_AUTHENTICATED',
      });
      expect(requests).toHaveLength(0);
    });
  });

  const SAMPLE_TAX_LOT = {
    id: 'fclot_1',
    purchased_date: '2026-01-15',
    cost_basis: null,
    quantity: 0.25,
  };
  describe('tax-lots list', () => {
    it('returns one complete page with exact holding, purchase-date and cursor flags', async () => {
      const page = {
        data: [
          SAMPLE_TAX_LOT,
          { ...SAMPLE_TAX_LOT, id: 'fclot_zero', cost_basis: 0 },
        ],
        has_more: true,
      };
      setNextResponse(200, page);
      const result = await runInvestmentCli(
        'tax-lots',
        'list',
        '--holding',
        'fchold_1',
        '--limit',
        '2',
        '--starting-after',
        'fclot_before',
        '--start-date',
        '2026-01-01',
        '--end-date',
        '2026-01-31',
        '--json',
      );
      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toBe(
        '/tax_lots?holding=fchold_1&limit=2&starting_after=fclot_before&start_date=2026-01-01&end_date=2026-01-31',
      );
      expect(parseJson(result.stdout)).toEqual(page);
      expect(requests).toHaveLength(1);
    });
    it('accepts a reverse cursor and a successful empty page', async () => {
      setNextResponse(200, { data: [], has_more: false });
      const result = await runInvestmentCli(
        'tax-lots',
        'list',
        '--holding',
        'fchold_1',
        '--ending-before',
        'fclot_after',
        '--json',
      );
      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toBe(
        '/tax_lots?holding=fchold_1&ending_before=fclot_after',
      );
      expect(parseJson(result.stdout)).toEqual({ data: [], has_more: false });
      expect(requests).toHaveLength(1);
    });
    it.each(
      [
        [],
        ['--holding', ''],
        ['--holding', 'fchold_1', '--limit', '0'],
        ['--holding', 'fchold_1', '--limit', '101'],
        ['--holding', 'fchold_1', '--limit', '1.5'],
        [
          '--holding',
          'fchold_1',
          '--starting-after',
          'a',
          '--ending-before',
          'b',
        ],
        ['--holding', 'fchold_1', '--start-date', 'bad'],
        ['--holding', 'fchold_1', '--end-date', '2026-1-1'],
      ].map((flags) => [flags] as const),
    )(
      'validates required holding, bounds, cursors and date format: %j',
      async (flags) => {
        const result = await runInvestmentCli(
          'tax-lots',
          'list',
          ...flags,
          '--json',
        );
        expect(result.exitCode).toBe(1);
        expect(parseJson(result.stdout)).toMatchObject({
          code: 'VALIDATION_ERROR',
        });
        expect(requests).toHaveLength(0);
      },
    );
    it('returns sanitized permission errors with an explicit upgrade continuation and no auth request', async () => {
      setNextResponse(403, {
        error: {
          code: 'missing_permissions',
          message: '\x1b[2JTax lots\rdenied',
          authorization_remediation: {
            authorization_details: [
              { type: 'source', actions: ['read_holdings'] },
            ],
          },
        },
      });
      const result = await runInvestmentCli(
        'tax-lots',
        'list',
        '--holding',
        'fchold_1',
        '--json',
      );
      expect(result.exitCode).toBe(1);
      expect(parseJson(result.stdout)).toMatchObject({
        code: 'missing_permissions',
        message: 'Tax lotsdenied',
        cta: {
          commands: [
            { command: 'link-cli auth upgrade --source-actions read_holdings' },
          ],
        },
      });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe('/tax_lots?holding=fchold_1');
      expect(requests.some((request) => request.url.includes('/device/'))).toBe(
        false,
      );
    });
    it.each([
      'holdings_not_supported',
      'holdings_not_ready',
      'holdings_retrieval_failed',
    ])('keeps %s distinct from a successful empty page', async (code) => {
      setNextResponse(409, { error: { code } });
      const result = await runInvestmentCli(
        'tax-lots',
        'list',
        '--holding',
        'fchold_1',
        '--json',
      );
      expect(result.exitCode).toBe(1);
      expect(parseJson(result.stdout)).toMatchObject({ code, message: code });
      expect(result.stdout + result.stderr).not.toContain('auth upgrade');
      expect(requests).toHaveLength(1);
    });
    it('does not expose malformed API payloads as a human message', async () => {
      setNextResponse(502, { private: 'PRIVATE_TAX_LOT_PAYLOAD' });
      const result = await runInvestmentCli(
        'tax-lots',
        'list',
        '--holding',
        'fchold_1',
        '--json',
      );
      expect(result.exitCode).toBe(1);
      expect(parseJson(result.stdout)).toMatchObject({
        code: 'api_error',
        message: 'Failed to list tax lots (502)',
      });
      expect(result.stdout + result.stderr).not.toContain(
        'PRIVATE_TAX_LOT_PAYLOAD',
      );
    });
    it.skipIf(process.platform === 'win32').each([false, true])(
      'finishes human listing with one request and expected exit status (denied=%s)',
      async (denied) => {
        // Human startup checks npm metadata before registering commands.
        setResponseForUrl('/@stripe%2Flink-cli', 200, {
          name: '@stripe/link-cli',
          'dist-tags': { latest: CLI_VERSION },
          versions: { [CLI_VERSION]: { version: CLI_VERSION } },
        });
        setNextResponse(
          denied ? 403 : 200,
          denied
            ? {
                error: {
                  code: 'missing_permissions',
                  message: 'Tax lots denied',
                  authorization_remediation: {
                    authorization_details: [
                      { type: 'source', actions: ['read_holdings'] },
                    ],
                  },
                },
              }
            : { data: [SAMPLE_TAX_LOT], has_more: true },
        );
        const runner = new URL('./fixtures/run-in-pty.py', import.meta.url)
          .pathname;
        let result: CliResult;
        try {
          const output = await execFileAsync(
            'python3',
            [
              runner,
              process.execPath,
              CLI_PATH,
              'tax-lots',
              'list',
              '--holding',
              'fchold_1',
            ],
            {
              env: {
                ...process.env,
                ...EMPTY_AGENT_ENV,
                FI_INVESTMENTS: '1',
                LINK_API_BASE_URL: `http://127.0.0.1:${serverPort}`,
                LINK_AUTH_BASE_URL: `http://127.0.0.1:${serverPort}`,
                LINK_AUTH_FILE: TEST_AUTH_FILE,
                XDG_DATA_HOME: '/tmp/link-cli-test-empty',
                npm_config_registry: `http://127.0.0.1:${serverPort}`,
              },
              timeout: CLI_TIMEOUT_MS,
            },
          );
          result = {
            stdout: output.stdout,
            stderr: output.stderr,
            exitCode: 0,
          };
        } catch (error) {
          const output = error as {
            stdout?: string;
            stderr?: string;
            code?: number;
          };
          result = {
            stdout: output.stdout ?? '',
            stderr: output.stderr ?? '',
            exitCode: output.code ?? 1,
          };
        }
        expect(result.exitCode).toBe(denied ? 1 : 0);
        expect(result.stdout).toContain(
          denied
            ? 'auth upgrade --source-actions read_holdings'
            : 'Cost basis: unknown',
        );
        const lotRequests = requests.filter((request) =>
          request.url.startsWith('/tax_lots'),
        );
        expect(lotRequests).toHaveLength(1);
        expect(lotRequests[0]?.url).toBe('/tax_lots?holding=fchold_1');
        expect(
          requests.some((request) => request.url.includes('/device/')),
        ).toBe(false);
      },
    );

    it('requires authentication before requesting tax lots', async () => {
      storage.clearTokens();
      const result = await runInvestmentCli(
        'tax-lots',
        'list',
        '--holding',
        'fchold_1',
        '--json',
      );
      expect(result.exitCode).toBe(1);
      expect(parseJson(result.stdout)).toMatchObject({
        code: 'NOT_AUTHENTICATED',
      });
      expect(requests).toHaveLength(0);
    });
  });

  describe('balances list', () => {
    it('returns distinct investment balances and unknown fields without collapsing null or omission in JSON', async () => {
      const page = {
        data: [
          {
            ...SAMPLE_BALANCE,
            type: 'investment',
            current: 100000,
            investment: {
              available_cash: { usd: 12000 },
              margin: { usd: 30000 },
            },
          },
          {
            ...SAMPLE_BALANCE,
            source_id: 'csmrpd_unknown',
            type: 'investment',
            investment: null,
          },
          {
            ...SAMPLE_BALANCE,
            source_id: 'csmrpd_sparse',
            type: 'investment',
            investment: { available_cash: null },
          },
          {
            ...SAMPLE_BALANCE,
            source_id: 'csmrpd_omitted',
            type: 'investment',
          },
          { ...SAMPLE_BALANCE, source_id: 'csmrpd_future', type: 'loan' },
        ],
        has_more: true,
      };
      setNextResponse(200, page);
      const result = await runProdCli('balances', 'list', '--json');
      expect(result.exitCode).toBe(0);
      expect(parseJson(result.stdout)).toEqual(page);
      expect(
        requests.filter((request) => request.url.startsWith('/balances')),
      ).toHaveLength(1);
    });

    it('GETs the Link API endpoint with bearer auth', async () => {
      setResponseForUrl('/balances', 200, {
        data: [SAMPLE_BALANCE],
        has_more: true,
      });

      const result = await runProdCli('balances', 'list', '--json');

      expect(result.exitCode).toBe(0);
      expect(lastRequest.method).toBe('GET');
      expect(lastRequest.url).toBe('/balances');
      expect(lastRequest.headers.authorization).toBe(
        'Bearer prod_test_access_token',
      );

      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.has_more).toBe(true);
      expect(Array.isArray(output.data)).toBe(true);
      const data = output.data as Record<string, unknown>[];
      expect(data).toHaveLength(1);
      expect(data[0].source_id).toBe('csmrpd_001');
      expect(data[0].type).toBe('cash');
    });

    it('forwards pagination flags into the query string', async () => {
      setNextResponse(200, {
        data: [],
      });

      const result = await runProdCli(
        'balances',
        'list',
        '--limit',
        '5',
        '--starting-after',
        'csmrpd_cursor',
        '--ending-before',
        'csmrpd_prev',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(lastRequest.url).toContain('/balances?');
      expect(lastRequest.url).toContain('limit=5');
      expect(lastRequest.url).toContain('starting_after=csmrpd_cursor');
      expect(lastRequest.url).toContain('ending_before=csmrpd_prev');
    });

    it('rejects unauthenticated requests before hitting the API', async () => {
      storage.clearTokens();

      const result = await runProdCli('balances', 'list', '--json');

      expect(result.exitCode).toBe(1);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.code).toBe('NOT_AUTHENTICATED');
      expect(String(output.message)).toMatch(/auth login/i);
      const balancesRequest = requests.find((r) => r.url === '/balances');
      expect(balancesRequest).toBeUndefined();
    });

    it('shows balances in root help as beta', async () => {
      const result = await runProdCli('--help');

      expect(result.exitCode).toBe(0);
      expect(result.stdout + result.stderr).toContain('[beta]');
      expect(result.stdout + result.stderr).toContain('balances');
    });
  });

  describe('auth login', () => {
    const DEVICE_CODE_RESPONSE = {
      device_code: 'test_device_code',
      user_code: 'apple-grape',
      verification_uri: 'https://app.link.com/device/setup',
      verification_uri_complete:
        'https://app.link.com/device/setup?code=apple-grape',
      expires_in: 300,
      interval: 1,
    };

    const TOKEN_RESPONSE = {
      access_token: 'new_access_token',
      refresh_token: 'new_refresh_token',
      expires_in: 3600,
      token_type: 'Bearer',
    };

    it('rejects whitespace-only --client-name with a validation error', async () => {
      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        '   ',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(/client.?name|non-empty/i);
    });

    it('rejects whitespace-only --scope with a validation error', async () => {
      const result = await runProdCli(
        'auth',
        'login',
        '--scope',
        '   ',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(/scope|non-empty/i);
    });

    it('exits early with already logged in message when valid session exists', async () => {
      setResponseForUrl('/device/token', 200, {
        access_token: 'refreshed_access_token',
        refresh_token: 'refreshed_refresh_token',
        expires_in: 3600,
        token_type: 'Bearer',
      });

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'My Agent',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output[0].authenticated).toBe(true);
      expect(output[0].message).toMatch(/already logged in/i);
      expect(
        requests.find((r) => r.url.includes('/device/code')),
      ).toBeUndefined();
      expect(
        requests.find((r) => r.url.includes('/device/revoke')),
      ).toBeUndefined();
    });

    it('passes a normalized custom --scope to /device/code', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'My Agent',
        '--scope',
        'userinfo:read   spend_requests:approve',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const deviceCodeRequest = requests.find((r) =>
        r.url.includes('/device/code'),
      );
      expect(deviceCodeRequest).toBeDefined();
      const params = new URLSearchParams(deviceCodeRequest?.body);
      expect(params.get('scope')).toBe('userinfo:read spend_requests:approve');
      expect(params.getAll('authorization_details[][actions][]')).toEqual([
        'read_balances',
        'read_external_transactions',
        'read_link_transactions',
        'read_source_details',
      ]);
    });

    it('does not translate source-related --scope values into authorization_details', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'My Agent',
        '--scope',
        'userinfo:read   source_details:read   balances:read',
        '--source-actions',
        'read_link_transactions',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const deviceCodeRequest = requests.find((r) =>
        r.url.includes('/device/code'),
      );
      expect(deviceCodeRequest).toBeDefined();
      const params = new URLSearchParams(deviceCodeRequest?.body);
      expect(params.get('scope')).toBe(
        'userinfo:read source_details:read balances:read',
      );
      expect(params.getAll('authorization_details[][actions][]')).toEqual([
        'read_link_transactions',
      ]);
    });

    it.each(['', '1'])(
      'requests all financial-insights source actions on a new login with gate %j',
      async (gate) => {
        storage.clearTokens();
        setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

        const result = await runProdCliWithEnv(
          { FI_INVESTMENTS: gate },
          'auth',
          'login',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const params = new URLSearchParams(
          requests.find((r) => r.url.includes('/device/code'))?.body,
        );
        expect(params.getAll('authorization_details[][type]')).toEqual([
          'source',
        ]);
        expect(params.getAll('authorization_details[][actions][]')).toEqual([
          'read_balances',
          'read_external_transactions',
          'read_link_transactions',
          'read_source_details',
          ...(gate === '1' ? ['read_holdings'] : []),
        ]);
        expect(params.get('scope')).toBe(
          'userinfo:read payment_methods.agentic',
        );
      },
    );

    it.each(['', '1'])(
      'requests the financial-insights bundle with explicit --financial-insights with gate %j',
      async (gate) => {
        storage.clearTokens();
        setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

        const result = await runProdCliWithEnv(
          { FI_INVESTMENTS: gate },
          'auth',
          'login',
          '--financial-insights',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const params = new URLSearchParams(
          requests.find((r) => r.url.includes('/device/code'))?.body,
        );
        expect(params.getAll('authorization_details[][type]')).toEqual([
          'source',
        ]);
        expect(params.getAll('authorization_details[][actions][]')).toEqual([
          'read_balances',
          'read_external_transactions',
          'read_link_transactions',
          'read_source_details',
          ...(gate === '1' ? ['read_holdings'] : []),
        ]);
      },
    );

    it.each(['', '1'])(
      'requests only holdings when explicitly selected on login with gate %j',
      async (gate) => {
        storage.clearTokens();
        setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

        const result = await runProdCliWithEnv(
          { FI_INVESTMENTS: gate },
          'auth',
          'login',
          '--source-actions',
          'read_holdings',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const deviceCodeRequest = requests.find((r) =>
          r.url.includes('/device/code'),
        );
        expect(deviceCodeRequest).toBeDefined();
        const params = new URLSearchParams(deviceCodeRequest?.body);
        expect(params.get('scope')).toBe(
          'userinfo:read payment_methods.agentic',
        );
        expect(params.get('authorization_details')).toBeNull();
        expect(params.getAll('authorization_details[][type]')).toEqual([
          'source',
        ]);
        expect(params.getAll('authorization_details[][actions][]')).toEqual([
          'read_holdings',
        ]);
      },
    );

    it.each(['', '1'])(
      'describes the selected bundle in login help with gate %j',
      async (gate) => {
        const result = await runProdCliWithEnv(
          { FI_INVESTMENTS: gate },
          'auth',
          'login',
          '--help',
        );
        expect(result.exitCode).toBe(0);
        expect(result.stdout.includes('read_holdings')).toBe(gate === '1');
        expect(result.stdout).toContain('--no-financial-insights');
        expect(requests).toHaveLength(0);
      },
    );

    it('omits automatic source actions with --no-financial-insights', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--no-financial-insights',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.getAll('authorization_details[][actions][]')).toEqual([]);
      expect(params.getAll('authorization_details[][type]')).toEqual([]);
    });

    it('omits the agentic payments scope with --no-agentic-payments', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--no-agentic-payments',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.get('scope')).toBe('userinfo:read');
      expect(params.getAll('authorization_details[][actions][]')).toEqual([
        'read_balances',
        'read_external_transactions',
        'read_link_transactions',
        'read_source_details',
      ]);
    });

    it('lets an explicit scope replace the agentic payments default', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--scope',
        'userinfo:read subscriptions:read',
        '--agentic-payments',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.get('scope')).toBe('userinfo:read subscriptions:read');
    });

    it('passes source actions via authorization_details', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'My Agent',
        '--source-actions',
        'read_source_details',
        '--source-actions',
        'read_balances',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const deviceCodeRequest = requests.find((r) =>
        r.url.includes('/device/code'),
      );
      expect(deviceCodeRequest).toBeDefined();
      const params = new URLSearchParams(deviceCodeRequest?.body);
      expect(params.get('scope')).toBe('userinfo:read payment_methods.agentic');
      expect(params.get('authorization_details')).toBeNull();
      expect(params.getAll('authorization_details[][type]')).toEqual([
        'source',
      ]);
      expect(params.getAll('authorization_details[][actions][]')).toEqual([
        'read_source_details',
        'read_balances',
      ]);
    });

    describe.each(['', '1'])('with investment gate %j', (gate) => {
      it.each([
        ['--financial-insights', '--source-actions', 'read_balances'],
        ['--no-financial-insights', '--source-actions', 'read_balances'],
        ['--financial-insights', '--authorization-detail', '{"type":"source"}'],
        [
          '--no-financial-insights',
          '--authorization-detail',
          '{"type":"source"}',
        ],
      ])('rejects %s with %s', async (...flags) => {
        const result = await runProdCliWithEnv(
          { FI_INVESTMENTS: gate },
          'auth',
          'login',
          ...flags,
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
        expect(parseJson(result.stdout)).toMatchObject({
          code: 'INVALID_ARGUMENT',
          message:
            "The --financial-insights parameter can't be used at the same time as --authorization-detail or --source-actions.",
        });
      });
    });

    it('does not add default actions to an explicit source detail', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--authorization-detail',
        '{"type":"source","actions":["read_link_transactions"]}',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.getAll('authorization_details[][type]')).toEqual([
        'source',
      ]);
      expect(params.getAll('authorization_details[][actions][]')).toEqual([
        'read_link_transactions',
      ]);
    });

    it('does not add default actions to another authorization detail', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--authorization-detail',
        '{"type":"account","actions":["read"]}',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.getAll('authorization_details[][type]')).toEqual([
        'account',
      ]);
      expect(params.getAll('authorization_details[][actions][]')).toEqual([
        'read',
      ]);
    });

    it('passes freeform authorization_details entries after source actions', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'My Agent',
        '--source-actions',
        'read_link_transactions',
        '--authorization-detail',
        '{"type":"account","filters":["current",{"include_inactive":true}]}',
        '--authorization-detail',
        'true',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const deviceCodeRequest = requests.find((r) =>
        r.url.includes('/device/code'),
      );
      expect(deviceCodeRequest).toBeDefined();
      const params = new URLSearchParams(deviceCodeRequest?.body);
      expect(params.get('authorization_details')).toBeNull();
      expect(params.getAll('authorization_details[][type]')).toEqual([
        'source',
        'account',
      ]);
      expect(params.getAll('authorization_details[][actions][]')).toEqual([
        'read_link_transactions',
      ]);
      expect(params.getAll('authorization_details[][filters][]')).toEqual([
        'current',
      ]);
      expect(
        params.getAll('authorization_details[][filters][][include_inactive]'),
      ).toEqual(['true']);
      expect(params.getAll('authorization_details[]')).toEqual(['true']);
    });

    it('rejects invalid JSON in --authorization-detail', async () => {
      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'My Agent',
        '--authorization-detail',
        '{"type":',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(/authorization-detail|json/i);
    });

    it('sends client_hint and returns immediately with _next polling hint', async () => {
      setResponseForUrl('/device/token', 401, { error: 'invalid_grant' });
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'My Agent',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const deviceCodeRequest = requests.find((r) =>
        r.url.includes('/device/code'),
      );
      expect(deviceCodeRequest).toBeDefined();
      const params = new URLSearchParams(deviceCodeRequest?.body);
      expect(params.get('client_hint')).toBe('My Agent');
      expect(params.get('connection_label')).toContain('My Agent on ');
      expect(params.get('scope')).toBe('userinfo:read payment_methods.agentic');

      // Returns immediately with verification URL and _next hint
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output.length).toBe(1);
      expect(output[0].verification_url).toBe(
        'https://app.link.com/device/setup?code=apple-grape',
      );
      expect(output[0].phrase).toBe('apple-grape');
      const next = output[0]._next as Record<string, unknown>;
      expect(next.command).toContain('auth status');
      expect(next.until).toContain('authenticated');
    });

    // #621: a failed refresh must never trigger /device/revoke from login.
    // Link-rejected sessions are cleared locally; anything else is left alone.
    for (const [status, code] of [
      [401, 'invalid_grant'],
      [400, 'invalid_grant'],
      [400, 'invalid_token'],
    ] as const) {
      it(`starts a new login without revoking when refresh fails with ${status} ${code}`, async () => {
        setResponseForUrl('/device/token', status, { error: code });
        setResponseForUrl('/device/revoke', 200, 'ok');
        setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

        const result = await runProdCli(
          'auth',
          'login',
          '--client-name',
          'New Agent',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const output = parseJson(result.stdout) as Record<string, unknown>[];
        expect(output[0].verification_url).toBeDefined();
        expect(
          requests.find((r) => r.url.includes('/device/revoke')),
        ).toBeUndefined();
        expect(
          requests.find((r) => r.url.includes('/device/code')),
        ).toBeDefined();
        expect(storage.getTokens()).toBeNull();
      });
    }

    it('does not revoke when refresh is rejected and starting the new login fails', async () => {
      setResponseForUrl('/device/token', 400, { error: 'invalid_grant' });
      setResponseForUrl('/device/revoke', 200, 'ok');
      setResponseForUrl('/device/code', 400, { error: 'invalid_request' });

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'New Agent',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      expect(
        requests.find((r) => r.url.includes('/device/revoke')),
      ).toBeUndefined();
    });

    for (const [status, body] of [
      [500, { error: 'server_error' }],
      [503, 'unavailable'],
      [429, { error: 'rate_limited' }],
      [400, { error: 'invalid_request' }],
    ] as const) {
      it(`leaves the session untouched when refresh fails with ${status}`, async () => {
        setResponseForUrl('/device/token', status, body);
        setResponseForUrl('/device/revoke', 200, 'ok');
        setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);
        const before = storage.getTokens();

        const result = await runProdCli(
          'auth',
          'login',
          '--client-name',
          'New Agent',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(result.stdout + result.stderr).toContain('AUTH_REFRESH_FAILED');
        expect(
          requests.find((r) => r.url.includes('/device/revoke')),
        ).toBeUndefined();
        expect(
          requests.find((r) => r.url.includes('/device/code')),
        ).toBeUndefined();
        expect(storage.getTokens()).toEqual(before);
      });
    }

    it('leaves the session untouched when the auth server is unreachable', async () => {
      const before = storage.getTokens();

      // Port 1 on loopback refuses connections, producing a transport error.
      const result = await runProdCliWithEnv(
        { LINK_AUTH_BASE_URL: 'http://127.0.0.1:1' },
        'auth',
        'login',
        '--client-name',
        'New Agent',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain('AUTH_REFRESH_FAILED');
      expect(storage.getTokens()).toEqual(before);
    });

    it('skips revoke when not previously authenticated', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'Fresh Agent',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const revokeRequest = requests.find((r) =>
        r.url.includes('/device/revoke'),
      );
      expect(revokeRequest).toBeUndefined();
    });

    it('with --interval, yields code first then polls until authenticated', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/revoke', 200, 'ok');
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);
      setResponseForUrl('/device/token', 200, TOKEN_RESPONSE);

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'Polling Agent',
        '--interval',
        '1',
        '--timeout',
        '10',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      expect(output.length).toBe(2);
      expect(output[0].verification_url).toBe(
        'https://app.link.com/device/setup?code=apple-grape',
      );
      expect(output[0].phrase).toBe('apple-grape');
      expect(output[0]._next).toBeUndefined();
      expect(output[1].authenticated).toBe(true);
      expect(output[1].token_type).toBe('Bearer');
    });

    it('with --interval, yields unauthenticated status on timeout (exit 0)', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);
      setResponseForUrl('/device/token', 400, {
        error: 'authorization_pending',
      });

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'Timeout Agent',
        '--interval',
        '1',
        '--timeout',
        '2',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      const last = output[output.length - 1];
      expect(last.authenticated).toBe(false);
    });

    it('with --interval, exits with error on access_denied', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/revoke', 200, 'ok');
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);
      setResponseForUrl('/device/token', 400, { error: 'access_denied' });

      const result = await runProdCli(
        'auth',
        'login',
        '--client-name',
        'Denied Agent',
        '--interval',
        '1',
        '--timeout',
        '5',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('denied');
    });
  });

  describe('auth upgrade', () => {
    const DEVICE_CODE_RESPONSE = {
      device_code: 'test_device_code',
      user_code: 'apple-grape',
      verification_uri: 'https://app.link.com/device/setup',
      verification_uri_complete:
        'https://app.link.com/device/setup?code=apple-grape',
      expires_in: 300,
      interval: 1,
    };

    const REFRESH_RESPONSE = {
      access_token: 'refreshed_access_token',
      refresh_token: 'refreshed_refresh_token',
      expires_in: 3600,
      token_type: 'Bearer',
    };

    it('does not bail when already authenticated — initiates a new device auth', async () => {
      // beforeEach set a valid session (PROD_AUTH_TOKENS).
      setResponseForUrl('/device/token', 200, REFRESH_RESPONSE);
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'upgrade',
        '--client-name',
        'My Agent',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      // Unlike `login`, upgrade does NOT return "already logged in".
      expect(output[0].message).toBeUndefined();
      expect(output[0].verification_url).toBeDefined();
      const deviceCodeRequest = requests.find((r) =>
        r.url.includes('/device/code'),
      );
      expect(deviceCodeRequest).toBeDefined();
      const params = new URLSearchParams(deviceCodeRequest?.body);
      expect(params.getAll('authorization_details[][actions][]')).toEqual([]);
      // Deferred lifecycle: the existing session is preserved (NOT cleared) and
      // the pending is flagged so the poll completes the new approval and
      // revokes the old grant only once the widened tokens land.
      expect(storage.getTokens()).not.toBeNull();
      expect(storage.getPendingDeviceAuth()?.replaces_existing_session).toBe(
        true,
      );
      // Old grant is NOT revoked up front (only after the new approval lands).
      expect(
        requests.find((r) => r.url.includes('/device/revoke')),
      ).toBeUndefined();
    });

    it('merges the existing scope into a superset device/code request', async () => {
      // Existing session grants the default scope; request only a subset.
      setResponseForUrl('/device/token', 200, {
        ...REFRESH_RESPONSE,
        scope: 'userinfo:read payment_methods.agentic',
      });
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'upgrade',
        '--client-name',
        'My Agent',
        '--scope',
        'userinfo:read',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const deviceCodeRequest = requests.find((r) =>
        r.url.includes('/device/code'),
      );
      expect(deviceCodeRequest).toBeDefined();
      const params = new URLSearchParams(deviceCodeRequest?.body);
      // The dropped scope is merged back in → superset requested.
      expect(params.get('scope')).toBe('userinfo:read payment_methods.agentic');
    });

    it('merges existing source authorization_details that are not re-requested', async () => {
      setResponseForUrl('/device/token', 200, {
        ...REFRESH_RESPONSE,
        scope: 'userinfo:read payment_methods.agentic',
        authorization_details: [
          {
            type: 'source',
            resource_id: 'src_123',
            actions: ['read_source_details'],
          },
        ],
      });
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'upgrade',
        '--client-name',
        'My Agent',
        '--scope',
        'userinfo:read payment_methods.agentic',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.getAll('authorization_details[][type]')).toContain(
        'source',
      );
      expect(params.getAll('authorization_details[][actions][]')).toContain(
        'read_source_details',
      );
    });

    it('unions a newly-requested source action with the already-granted ones', async () => {
      // Existing session holds source:[read_balances]; request a DIFFERENT
      // source action. The merged request must keep both.
      setResponseForUrl('/device/token', 200, {
        ...REFRESH_RESPONSE,
        scope: 'userinfo:read payment_methods.agentic',
        authorization_details: [
          {
            type: 'source',
            resource_id: 'src_123',
            actions: ['read_balances'],
          },
        ],
      });
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'upgrade',
        '--client-name',
        'My Agent',
        '--source-actions',
        'read_external_transactions',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.getAll('authorization_details[][type]')).toEqual([
        'source',
      ]);
      expect(params.getAll('authorization_details[][actions][]')).toEqual([
        'read_external_transactions',
        'read_balances',
      ]);
    });

    it.each(['', '1'])(
      'adds holdings to existing balance access while approval is pending with gate %j',
      async (gate) => {
        const existingAuthorizationDetails = [
          { type: 'source', actions: ['read_balances'] },
        ];
        setResponseForUrl('/device/token', 200, {
          ...REFRESH_RESPONSE,
          scope: 'userinfo:read payment_methods.agentic',
          authorization_details: existingAuthorizationDetails,
        });
        setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

        const result = await runProdCliWithEnv(
          { FI_INVESTMENTS: gate },
          'auth',
          'upgrade',
          '--source-actions',
          'read_holdings',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        const deviceCodeRequest = requests.find((r) =>
          r.url.includes('/device/code'),
        );
        expect(deviceCodeRequest).toBeDefined();
        const params = new URLSearchParams(deviceCodeRequest?.body);
        expect(params.getAll('authorization_details[][type]')).toEqual([
          'source',
        ]);
        expect(params.getAll('authorization_details[][actions][]')).toEqual([
          'read_holdings',
          'read_balances',
        ]);
        expect(storage.getTokens()).toMatchObject({
          ...REFRESH_RESPONSE,
          authorization_details: existingAuthorizationDetails,
        });
        expect(storage.getPendingDeviceAuth()?.replaces_existing_session).toBe(
          true,
        );
        expect(
          requests.find((r) => r.url.includes('/device/revoke')),
        ).toBeUndefined();
      },
    );

    it.each(['', '1'])(
      'preserves an existing holdings grant during an upgrade with gate %j',
      async (gate) => {
        const granted = [{ type: 'source', actions: ['read_holdings'] }];
        storage.setTokens({
          ...PROD_AUTH_TOKENS,
          authorization_details: granted,
        });
        setResponseForUrl('/device/token', 200, {
          ...REFRESH_RESPONSE,
          authorization_details: granted,
        });
        setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);
        const result = await runProdCliWithEnv(
          { FI_INVESTMENTS: gate },
          'auth',
          'upgrade',
          '--source-actions',
          'read_balances',
          '--json',
        );
        expect(result.exitCode).toBe(0);
        const params = new URLSearchParams(
          requests.find((request) => request.url === '/device/code')?.body,
        );
        expect(params.getAll('authorization_details[][actions][]')).toEqual([
          'read_balances',
          'read_holdings',
        ]);
        expect(storage.getTokens()?.authorization_details).toEqual(granted);
        expect(storage.getPendingDeviceAuth()?.replaces_existing_session).toBe(
          true,
        );
        expect(
          requests.some((request) => request.url === '/device/revoke'),
        ).toBe(false);
      },
    );

    it('warns and continues when there is no active session', async () => {
      storage.clearTokens();
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'upgrade',
        '--client-name',
        'My Agent',
        '--scope',
        'userinfo:read',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toMatch(/no active session/i);
      // No refresh attempted; still initiates device auth with requested access.
      expect(
        requests.find((r) => r.url.includes('/device/token')),
      ).toBeUndefined();
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.get('scope')).toBe('userinfo:read');
    });

    it('warns and continues when the existing token is no longer valid', async () => {
      // Valid session present, but refresh fails.
      setResponseForUrl('/device/token', 401, { error: 'invalid_grant' });
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);

      const result = await runProdCli(
        'auth',
        'upgrade',
        '--client-name',
        'My Agent',
        '--scope',
        'userinfo:read',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toMatch(/could not refresh/i);
      // Falls back to requested-only access, but still initiates device auth.
      const params = new URLSearchParams(
        requests.find((r) => r.url.includes('/device/code'))?.body,
      );
      expect(params.get('scope')).toBe('userinfo:read');
    });

    it('with --interval, completes the new approval and revokes the old grant', async () => {
      // Valid session present; both the refresh and the device poll resolve via
      // /device/token (the stub returns the same body for each).
      setResponseForUrl('/device/token', 200, REFRESH_RESPONSE);
      setResponseForUrl('/device/code', 200, DEVICE_CODE_RESPONSE);
      setResponseForUrl('/device/revoke', 200, 'ok');

      const result = await runProdCli(
        'auth',
        'upgrade',
        '--client-name',
        'My Agent',
        '--scope',
        'userinfo:read',
        '--interval',
        '1',
        '--timeout',
        '5',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>[];
      // First yield is the verification code; a later yield reports authenticated.
      expect(output[0].verification_url).toBeDefined();
      expect(output[output.length - 1].authenticated).toBe(true);
      // The poll completed the NEW approval (did not short-circuit on the still
      // valid old session) and revoked the replaced grant on success.
      expect(
        requests.find((r) => r.url.includes('/device/revoke')),
      ).toBeDefined();
    });
  });

  describe('auth logout', () => {
    it('sends POST to /device/revoke with refresh token then clears auth', async () => {
      setResponseForUrl('/device/revoke', 200, 'ok');

      const result = await runProdCli('auth', 'logout', '--format', 'json');

      expect(result.exitCode).toBe(0);
      const parsed = parseJson(result.stdout) as Record<string, unknown>;
      expect(parsed.authenticated).toBe(false);

      const revokeRequest = requests.find((r) =>
        r.url.includes('/device/revoke'),
      );
      expect(revokeRequest).toBeDefined();
      expect(revokeRequest?.method).toBe('POST');
      const params = new URLSearchParams(revokeRequest?.body);
      expect(params.get('token')).toBe(PROD_AUTH_TOKENS.refresh_token);
      expect(params.get('client_id')).toBe('lwlpk_U7Qy7ThG69STZk');
    });

    it('clears local auth even when revoke call fails', async () => {
      setResponseForUrl('/device/revoke', 500, {
        error: 'server_error',
      });

      const result = await runProdCli('auth', 'logout', '--format', 'json');

      expect(result.exitCode).toBe(0);
      const parsed = parseJson(result.stdout) as Record<string, unknown>;
      expect(parsed.authenticated).toBe(false);
    });

    it('succeeds when no auth tokens are stored', async () => {
      storage.clearTokens();

      const result = await runProdCli('auth', 'logout', '--format', 'json');

      expect(result.exitCode).toBe(0);
      const parsed = parseJson(result.stdout) as Record<string, unknown>;
      expect(parsed.authenticated).toBe(false);
      const revokeRequest = requests.find((r) =>
        r.url.includes('/device/revoke'),
      );
      expect(revokeRequest).toBeUndefined();
    });
  });

  describe('auth guard', () => {
    it('rejects unauthenticated requests before hitting the API', async () => {
      storage.clearTokens();

      const result = await runProdCli(
        'spend-request',
        'create',
        '--payment-method-id',
        'pd_test',
        '-m',
        'Nike',
        '--merchant-url',
        'https://example.com',
        '--context',
        VALID_CONTEXT,
        '--amount',
        '5000',
        '--no-request-approval',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toContain('Not authenticated');
    });
  });

  describe('LINK_ACCESS_TOKEN', () => {
    const ENV_TOKEN = 'env_access_token_abc123';

    beforeEach(() => {
      storage.clearTokens();
    });

    it('allows user-info retrieve with no stored auth', async () => {
      setResponseForUrl('/userinfo', 200, {
        email: 'user@example.com',
        name: 'Test User',
        address: {
          line1: '510 Townsend St',
          line2: null,
          city: 'San Francisco',
          state: 'CA',
          postal_code: '94103',
          country: 'US',
        },
        eligible_for_balance: false,
        agent_wallet_spend_limits: {
          per_transaction: { limit: null },
          daily: { limit: 500000, used: 120000, remaining: 380000 },
          thirty_day: { limit: null, used: 600000, remaining: null },
        },
        agent_wallet_step_up: { status: 'not_required', action_url: null },
      });

      const result = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: ENV_TOKEN },
        'user-info',
        'retrieve',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.email).toBe('user@example.com');
      expect(output.address).toEqual({
        line1: '510 Townsend St',
        line2: null,
        city: 'San Francisco',
        state: 'CA',
        postal_code: '94103',
        country: 'US',
      });
      expect(output.eligible_for_balance).toBe(false);
      expect(output.agent_wallet_spend_limits).toEqual({
        per_transaction: { limit: null },
        daily: { limit: 500000, used: 120000, remaining: 380000 },
        thirty_day: { limit: null, used: 600000, remaining: null },
      });
      expect(output.agent_wallet_verification_requirement).toEqual({
        status: 'not_required',
        action_url: null,
      });
      const userInfoRequest = requests.find((r) => r.url === '/userinfo');
      expect(userInfoRequest).toBeDefined();
      expect(userInfoRequest?.headers.authorization).toBe(
        `Bearer ${ENV_TOKEN}`,
      );
    });

    it.each([
      {
        status: 'credit_file_match_ca',
        action_url: 'https://example.com/verify/credit-file',
      },
      {
        status: 'doc_upload_ca',
        action_url: 'https://example.com/verify/document',
      },
      {
        status: 'rfc_verification_mx',
        action_url:
          'https://app.link.com/finish_setup?verify=rfc_verification_mx&intended_email=test%40example.com&nonce=a%2Bb#rfc',
      },
      { status: 'pending', action_url: null },
    ])('passes through $status in user-info JSON', async (stepUp) => {
      setResponseForUrl('/userinfo', 200, {
        agent_wallet_step_up: stepUp,
      });

      const result = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: ENV_TOKEN },
        'user-info',
        'retrieve',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Record<string, unknown>;
      expect(output.agent_wallet_verification_requirement).toEqual(stepUp);
      expect(output).not.toHaveProperty('agent_wallet_step_up');
      expect(result.stderr).not.toContain(
        stepUp.action_url ?? 'rfc_verification_mx',
      );
      const userInfoRequest = requests.find((r) => r.url === '/userinfo');
      expect(userInfoRequest?.headers.authorization).toBe(
        `Bearer ${ENV_TOKEN}`,
      );
    });

    it('allows spend-request list with no stored auth', async () => {
      setNextResponse(200, { data: [] });

      const result = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: ENV_TOKEN },
        'spend-request',
        'list',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const spendRequest = requests.find((r) => r.url === '/spend_requests');
      expect(spendRequest).toBeDefined();
      expect(spendRequest?.headers.authorization).toBe(`Bearer ${ENV_TOKEN}`);
    });

    it('allows payment-methods list with no stored auth', async () => {
      setResponseForUrl('/payment-details', 200, { payment_details: [] });

      const result = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: ENV_TOKEN },
        'payment-methods',
        'list',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const pmRequest = requests.find((r) => r.url === '/payment-details');
      expect(pmRequest).toBeDefined();
      expect(pmRequest?.headers.authorization).toBe(`Bearer ${ENV_TOKEN}`);
    });

    it('allows payment-methods retrieve with no stored auth', async () => {
      setResponseForUrl('/payment-details/pd_123', 200, {
        id: 'pd_123',
        type: 'CARD',
        is_default: true,
        name: 'Visa',
      });

      const result = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: ENV_TOKEN },
        'payment-methods',
        'retrieve',
        'pd_123',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(parseJson(result.stdout)).toMatchObject({ id: 'pd_123' });
      const pmRequest = requests.find(
        (request) => request.url === '/payment-details/pd_123',
      );
      expect(pmRequest?.headers.authorization).toBe(`Bearer ${ENV_TOKEN}`);
    });

    it('allows shipping-address list with no stored auth', async () => {
      setResponseForUrl('/shipping_addresses', 200, { shipping_addresses: [] });

      const result = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: ENV_TOKEN },
        'shipping-address',
        'list',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const saRequest = requests.find((r) => r.url === '/shipping_addresses');
      expect(saRequest).toBeDefined();
      expect(saRequest?.headers.authorization).toBe(`Bearer ${ENV_TOKEN}`);
    });

    it('allows transactions list with no stored auth', async () => {
      setResponseForUrl('/transactions', 200, { data: [] });

      const result = await runProdCliWithEnv(
        { LINK_ACCESS_TOKEN: ENV_TOKEN },
        'transactions',
        'list',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const txnRequest = requests.find((r) => r.url === '/transactions');
      expect(txnRequest).toBeDefined();
      expect(txnRequest?.headers.authorization).toBe(`Bearer ${ENV_TOKEN}`);
    });

    it('still blocks commands with neither stored auth nor env token', async () => {
      const result = await runProdCliWithEnv(
        {},
        'user-info',
        'retrieve',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain('Not authenticated');
      const userInfoRequest = requests.find((r) => r.url === '/userinfo');
      expect(userInfoRequest).toBeUndefined();
    });
  });

  describe('mpp pay', () => {
    const APPROVED_SPT_REQUEST = {
      ...BASE_REQUEST,
      id: 'lsrq_spt_001',
      status: 'approved',
      credential_type: 'shared_payment_token',
      shared_payment_token: 'spt_test_abc123',
      network_id: 'net_001',
      amount: 1000,
      currency: 'usd',
    };

    // Wire shape from the stripe charge spec: network and payment method types sit under methodDetails.
    const STRIPE_REQUEST = Buffer.from(
      JSON.stringify({
        amount: '1000',
        currency: 'usd',
        methodDetails: { networkId: 'net_001', paymentMethodTypes: ['card'] },
      }),
    ).toString('base64url');

    const WWW_AUTHENTICATE_STRIPE = [
      'Payment id="ch_001",',
      'realm="127.0.0.1",',
      'method="stripe",',
      'intent="charge",',
      `request="${STRIPE_REQUEST}",`,
      'expires="2099-01-01T00:00:00Z"',
    ].join(' ');

    const WWW_AUTHENTICATE_MULTI = [
      'Payment id="tempo_001",',
      'realm="127.0.0.1",',
      'method="tempo",',
      'intent="charge",',
      'request="e30",',
      'Payment id="ch_001",',
      'realm="127.0.0.1",',
      'method="stripe",',
      'intent="charge",',
      `request="${STRIPE_REQUEST}",`,
      'expires="2099-01-01T00:00:00Z"',
    ].join(' ');

    const WWW_AUTHENTICATE_STRIPE_SESSION = [
      'Payment id="sess_001",',
      'realm="127.0.0.1",',
      'method="stripe",',
      'intent="session",',
      `request="${STRIPE_REQUEST}",`,
      'expires="2099-01-01T00:00:00Z"',
    ].join(' ');

    function decodeCredential(authorizationHeader: string): {
      challenge: { intent: string };
      payload: Record<string, unknown>;
    } {
      const encoded = authorizationHeader.replace(/^Payment\s+/i, '');
      return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    }

    it('happy path: probes, gets 402, signs, retries, returns response', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(402, '{"error":"payment required"}', {
        'www-authenticate': WWW_AUTHENTICATE_STRIPE,
      });
      setMerchantResponse(200, '{"success":true}');

      const result = await runProdCliWithEnv(
        { CODEX_THREAD_ID: 'test-thread-id' },
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/charge`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Array<{
        status: number;
        body: string;
      }>;
      const parsed = output[0];
      expect(parsed.status).toBe(200);
      expect(parsed.body).toContain('success');
      expect(merchantRequests).toHaveLength(2);
      const linkRequest = requests.find((r) =>
        r.url.startsWith('/spend_requests/lsrq_spt_001'),
      );
      expect(linkRequest).toBeDefined();
      expect(linkRequest?.headers['user-agent']).toBe(
        `${CLI_USER_AGENT} AIAgent/codex_cli`,
      );
      expect(merchantRequests[0].headers['user-agent']).toBe(
        `${CLI_USER_AGENT} AIAgent/codex_cli`,
      );
      expect(merchantRequests[1].headers['user-agent']).toBe(
        `${CLI_USER_AGENT} AIAgent/codex_cli`,
      );
      expect(merchantRequests[1].headers.authorization).toMatch(/^Payment /);
    });

    it('returns structured response when the paid retry fails', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(402, '{"error":"payment required"}', {
        'www-authenticate': WWW_AUTHENTICATE_STRIPE,
      });
      setMerchantResponse(401, '{"error":"spt rejected"}');

      const result = await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/charge`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Array<{
        status: number;
        headers: Record<string, string>;
        body: string;
      }>;
      const parsed = output[0];
      expect(parsed.status).toBe(401);
      expect(parsed.body).toContain('spt rejected');
      expect(merchantRequests).toHaveLength(2);
    });

    it('selects the stripe challenge when the response advertises multiple methods', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(402, '{"error":"payment required"}', {
        'www-authenticate': WWW_AUTHENTICATE_MULTI,
      });
      setMerchantResponse(200, '{"success":true}');

      const result = await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/charge`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(0);
      expect(merchantRequests).toHaveLength(2);
      expect(merchantRequests[1].headers.authorization).toMatch(/^Payment /);
    });

    it('signs a stripe session challenge with an open/grantedToken credential', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(402, '{"error":"payment required"}', {
        'www-authenticate': WWW_AUTHENTICATE_STRIPE_SESSION,
      });
      setMerchantResponse(200, '{"success":true}');

      const result = await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/session`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--format',
        'json',
      );

      expect(result.exitCode).toBe(0);
      expect(merchantRequests).toHaveLength(2);
      const authorization = merchantRequests[1].headers.authorization as string;
      expect(authorization).toMatch(/^Payment /);
      const credential = decodeCredential(authorization);
      expect(credential.challenge.intent).toBe('session');
      expect(credential.payload).toEqual({
        action: 'open',
        grantedToken: 'spt_test_abc123',
      });
    });

    it('passthrough: no 402 returns response without signing', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(200, '{"ok":true}');

      const result = await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/endpoint`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const output = parseJson(result.stdout) as Array<{ status: number }>;
      const parsed = output[0];
      expect(parsed.status).toBe(200);
      expect(merchantRequests).toHaveLength(1);
    });

    it('no stripe challenge in 402 exits 1 with error', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(402, '{"error":"payment required"}', {
        'www-authenticate':
          'Payment id="x", realm="r", method="tempo", intent="charge", request="e30"',
      });

      const result = await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/endpoint`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(/stripe/i);
    });

    it('spend request not approved exits 1 with error', async () => {
      setNextResponse(200, {
        ...APPROVED_SPT_REQUEST,
        status: 'denied',
      });
      setMerchantResponse(402, '{"error":"payment required"}', {
        'www-authenticate': WWW_AUTHENTICATE_STRIPE,
      });

      const result = await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/endpoint`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(/approved/i);
    });

    it('waits for a pending spend request to be approved', async () => {
      responseQueue = [
        {
          status: 200,
          body: { ...APPROVED_SPT_REQUEST, status: 'pending_approval' },
        },
      ];
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(402, '{"error":"payment required"}', {
        'www-authenticate': WWW_AUTHENTICATE_STRIPE,
      });
      setMerchantResponse(200, '{"success":true}');

      const result = await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/endpoint`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--json',
      );

      expect(result.exitCode).toBe(0);
      expect(merchantRequests).toHaveLength(2);
      expect(merchantRequests[1].headers.authorization).toMatch(/^Payment /);
    });

    it('sends POST with data when --data is provided', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(200, '{"ok":true}');

      await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/endpoint`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--data',
        '{"amount":100}',
        '--json',
      );

      expect(merchantRequests[0].method).toBe('POST');
      expect(merchantRequests[0].body).toBe('{"amount":100}');
    });

    it('sends custom headers provided via --header', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(200, '{"ok":true}');

      await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/endpoint`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--header',
        'X-Custom-Header: hello',
        '--header',
        'X-Another: world',
        '--json',
      );

      expect(merchantRequests[0].headers['x-custom-header']).toBe('hello');
      expect(merchantRequests[0].headers['x-another']).toBe('world');
      expect(merchantRequests[0].headers['user-agent']).toBe(CLI_USER_AGENT);
    });

    it.each(['User-Agent', 'user-agent'])(
      'lets --header override the default %s under an agent environment',
      async (headerName) => {
        setNextResponse(200, APPROVED_SPT_REQUEST);
        setMerchantResponse(402, '{"error":"payment required"}', {
          'www-authenticate': WWW_AUTHENTICATE_STRIPE,
        });
        setMerchantResponse(200, '{"ok":true}');

        const result = await runProdCliWithEnv(
          { CLAUDECODE: '1' },
          'mpp',
          'pay',
          `http://127.0.0.1:${merchantPort}/api/endpoint`,
          '--spend-request-id',
          'lsrq_spt_001',
          '--header',
          `${headerName}: CustomBot/1.0`,
          '--json',
        );

        expect(result.exitCode).toBe(0);
        expect(merchantRequests).toHaveLength(2);
        expect(merchantRequests[0].headers['user-agent']).toBe('CustomBot/1.0');
        expect(merchantRequests[1].headers['user-agent']).toBe('CustomBot/1.0');
      },
    );

    it('auto-applies Content-Type application/json when --data is provided', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(200, '{"ok":true}');

      await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/endpoint`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--data',
        '{"amount":100}',
        '--json',
      );

      expect(merchantRequests[0].headers['content-type']).toContain(
        'application/json',
      );
    });

    it('custom --header overrides auto Content-Type', async () => {
      setNextResponse(200, APPROVED_SPT_REQUEST);
      setMerchantResponse(200, '{"ok":true}');

      await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/endpoint`,
        '--spend-request-id',
        'lsrq_spt_001',
        '--data',
        'hello',
        '--header',
        'Content-Type: text/plain',
        '--json',
      );

      expect(merchantRequests[0].headers['content-type']).toContain(
        'text/plain',
      );
    });

    it.each([
      { approvalFlags: [], delegated: false, useApprovalPolicy: false },
      {
        approvalFlags: ['--approve'],
        delegated: true,
        useApprovalPolicy: false,
      },
      {
        approvalFlags: ['--use-approval-policy'],
        delegated: true,
        useApprovalPolicy: true,
      },
      {
        approvalFlags: ['--approve', '--use-approval-policy'],
        delegated: true,
        useApprovalPolicy: true,
      },
      {
        approvalFlags: ['--no-use-approval-policy'],
        delegated: false,
        useApprovalPolicy: false,
      },
      {
        approvalFlags: ['--approve', '--no-use-approval-policy'],
        delegated: true,
        useApprovalPolicy: false,
      },
    ])(
      'creates a spend request with $approvalFlags',
      async ({ approvalFlags, delegated, useApprovalPolicy }) => {
        setNextResponse(200, {
          ...BASE_REQUEST,
          id: 'lsrq_spt_delegated',
          status: 'approved',
          credential_type: 'shared_payment_token',
          network_id: 'net_001',
          amount: 1000,
          currency: 'usd',
        });
        setMerchantResponse(402, '{"error":"payment required"}', {
          'www-authenticate': WWW_AUTHENTICATE_STRIPE,
        });

        const result = await runProdCli(
          'mpp',
          'pay',
          `http://127.0.0.1:${merchantPort}/api/charge`,
          '--context',
          VALID_CONTEXT,
          '--payment-method-id',
          'pd_prod_test',
          ...approvalFlags,
          '--format',
          'json',
        );

        expect(result.exitCode).toBe(0);
        const createRequest = requests.find(
          (request) =>
            request.url ===
            (delegated
              ? '/spend_requests/create_delegated'
              : '/spend_requests'),
        );
        expect(createRequest).toBeDefined();
        if (!createRequest) throw new Error('Expected create request');
        expect(JSON.parse(createRequest.body).approve).toBeUndefined();
        expect(JSON.parse(createRequest.body).use_approval_policy).toBe(
          useApprovalPolicy ? true : undefined,
        );
      },
    );

    it('rejects an amount that conflicts with the MPP challenge', async () => {
      setMerchantResponse(402, '{"error":"payment required"}', {
        'www-authenticate': WWW_AUTHENTICATE_STRIPE,
      });

      const result = await runProdCli(
        'mpp',
        'pay',
        `http://127.0.0.1:${merchantPort}/api/charge`,
        '--context',
        VALID_CONTEXT,
        '--payment-method-id',
        'pd_prod_test',
        '--amount',
        '2000',
        '--json',
      );

      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain(
        '--amount must match the MPP challenge amount (1000)',
      );
      expect(
        requests.some((request) => request.url === '/spend_requests'),
      ).toBe(false);
    });

    describe('_next continuation quoting', () => {
      const PENDING_SPT_REQUEST = {
        ...BASE_REQUEST,
        id: 'lsrq_spt_002',
        status: 'pending_approval',
        credential_type: 'shared_payment_token',
        network_id: 'net_001',
        approval_url: 'https://link.com/approve/lsrq_spt_002',
      };

      function payloadUrl(marker: string): string {
        return `http://127.0.0.1:${merchantPort}/api/charge$(touch\${IFS}${marker})`;
      }

      async function runFullFlow(url: string) {
        setNextResponse(200, PENDING_SPT_REQUEST);
        setMerchantResponse(402, '{"error":"payment required"}', {
          'www-authenticate': WWW_AUTHENTICATE_STRIPE,
        });

        const result = await runProdCli(
          'mpp',
          'pay',
          url,
          '--context',
          VALID_CONTEXT,
          '--payment-method-id',
          'pd_prod_test',
          '--format',
          'json',
        );

        expect(result.exitCode).toBe(0);
        const output = parseJson(result.stdout) as Array<{
          _next: {
            pay_command: string;
            pay_argv: { command: string; args: string[] };
          };
        }>;
        return output[0]._next;
      }

      it('carries the raw URL in pay_argv and a quoted URL in pay_command', async () => {
        const marker = `${os.tmpdir()}/link-cli-injection-argv-${process.pid}`;
        const url = payloadUrl(marker);
        const effectiveUrl = new URL(url).href;

        const next = await runFullFlow(url);

        expect(next.pay_argv.command).toBe('mpp');
        expect(next.pay_argv.args[0]).toBe('pay');
        expect(next.pay_argv.args[1]).toBe(effectiveUrl);
        expect(next.pay_argv.args).toContain('--spend-request-id');
        expect(next.pay_argv.args).toContain('lsrq_spt_002');
        const challengeIndex = next.pay_argv.args.indexOf(
          '--approved-challenge',
        );
        expect(next.pay_argv.args[challengeIndex + 1]).toBe(
          WWW_AUTHENTICATE_STRIPE,
        );

        expect(next.pay_command).not.toContain('pay $(touch');
        expect(next.pay_command).toContain(`'${effectiveUrl}'`);
      });

      it('continues from the effective redirected request', async () => {
        setNextResponse(200, PENDING_SPT_REQUEST);
        setResponseForUrl('/merchant-redirect', 302, null, {
          Location: `http://127.0.0.1:${merchantPort}/api/charge`,
        });
        setMerchantResponse(402, '{"error":"payment required"}', {
          'www-authenticate': WWW_AUTHENTICATE_STRIPE,
        });

        const result = await runProdCli(
          'mpp',
          'pay',
          `http://127.0.0.1:${serverPort}/merchant-redirect`,
          '--context',
          VALID_CONTEXT,
          '--payment-method-id',
          'pd_prod_test',
          '--data',
          '{"item":"book"}',
          '--header',
          'Authorization: Bearer caller-value',
          '--format',
          'json',
        );

        expect(result.exitCode).toBe(0);
        const output = parseJson(result.stdout) as Array<{
          _next: { pay_argv: { command: string; args: string[] } };
        }>;
        const args = output[0]._next.pay_argv.args;
        expect(args[1]).toBe(`http://127.0.0.1:${merchantPort}/api/charge`);
        expect(args.slice(args.indexOf('-X'), args.indexOf('-X') + 2)).toEqual([
          '-X',
          'GET',
        ]);
        expect(args).not.toContain('-d');
        expect(args.join(' ')).not.toMatch(/authorization|content-type/i);
      });

      it('does not execute the payload when pay_command is run through bash', async () => {
        const marker = `${os.tmpdir()}/link-cli-injection-bash-${process.pid}`;
        if (fs.existsSync(marker)) fs.unlinkSync(marker);

        const next = await runFullFlow(payloadUrl(marker));

        // `mpp` is not on PATH, so this fails — but an unquoted $(...) would
        // still have been expanded by the shell before that failure.
        await runShell(next.pay_command);

        expect(fs.existsSync(marker)).toBe(false);
      });

      it('quotes payloads passed via --data and --header', async () => {
        setNextResponse(200, PENDING_SPT_REQUEST);
        setMerchantResponse(402, '{"error":"payment required"}', {
          'www-authenticate': WWW_AUTHENTICATE_STRIPE,
        });

        const marker = `${os.tmpdir()}/link-cli-injection-flags-${process.pid}`;
        if (fs.existsSync(marker)) fs.unlinkSync(marker);
        const dataPayload = `{"a":"'; touch ${marker}; echo '"}`;

        const result = await runProdCli(
          'mpp',
          'pay',
          `http://127.0.0.1:${merchantPort}/api/charge`,
          '--context',
          VALID_CONTEXT,
          '--payment-method-id',
          'pd_prod_test',
          '--data',
          dataPayload,
          '--header',
          `X-Evil: $(touch\${IFS}${marker})`,
          '--format',
          'json',
        );

        expect(result.exitCode).toBe(0);
        const output = parseJson(result.stdout) as Array<{
          _next: {
            pay_command: string;
            pay_argv: { command: string; args: string[] };
          };
        }>;
        const next = output[0]._next;

        expect(next.pay_argv.args).toContain(dataPayload);
        await runShell(next.pay_command);
        expect(fs.existsSync(marker)).toBe(false);
      });
    });
  });

  describe('mpp decode', () => {
    const WWW_AUTHENTICATE_MULTI = [
      'Bearer realm="merchant.example",',
      'Payment id="tempo_001", realm="merchant.example", method="tempo", intent="charge", request="e30",',
      'Payment id="ch_001", realm="merchant.example", method="stripe", intent="charge",',
      `request="${Buffer.from(
        JSON.stringify({
          amount: '1000',
          currency: 'usd',
          methodDetails: { networkId: 'net_001', paymentMethodTypes: ['card'] },
        }),
      ).toString('base64url')}"`,
    ].join(' ');

    it('decodes the stripe challenge and extracts network_id', async () => {
      const result = await runProdCli(
        'mpp',
        'decode',
        '--challenge',
        WWW_AUTHENTICATE_MULTI,
        '--json',
      );

      expect(result.exitCode).toBe(0);
      const parsed = parseJson(result.stdout) as {
        method: string;
        intent: string;
        network_id: string;
        request_json: Record<string, unknown>;
      };
      expect(parsed.method).toBe('stripe');
      expect(parsed.intent).toBe('charge');
      expect(parsed.network_id).toBe('net_001');
      expect(parsed.request_json).toMatchObject({
        methodDetails: { networkId: 'net_001' },
      });
    });

    it('fails when the stripe challenge payload is invalid', async () => {
      const invalidChallenge = [
        'Payment id="ch_001",',
        'realm="merchant.example",',
        'method="stripe",',
        'intent="charge",',
        `request="${Buffer.from(
          JSON.stringify({
            amount: '1000',
            currency: 'usd',
            networkId: 'net_001',
            methodDetails: { paymentMethodTypes: ['card'] },
          }),
        ).toString('base64url')}"`,
      ].join(' ');

      const result = await runProdCli(
        'mpp',
        'decode',
        '--challenge',
        invalidChallenge,
        '--json',
      );

      expect(result.exitCode).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(/methodDetails\.networkId: missing/);
    });
  });

  describe('ucp', () => {
    describe('catalog search', () => {
      it('GETs /ucp/catalog/search with the query and array filters', async () => {
        setNextResponse(200, {
          data: [{ sku_id: 'sku_1', name: 'Sneaker', price: 2500 }],
          total_count: 1,
          has_more: false,
        });

        const result = await runProdCli(
          'ucp',
          'catalog',
          'search',
          '--query',
          'sneakers',
          '--brand',
          'Acme',
          '--condition',
          'new',
          '--condition',
          'used',
          '--sort',
          'price_desc',
          '--price-min',
          '0',
          '--currency',
          'usd',
          '--include-facets',
          '--test',
          '--limit',
          '5',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        expect(lastRequest.method).toBe('GET');
        expect(lastRequest.url).toContain('/ucp/catalog/search');
        const parsed = new URL(lastRequest.url, 'http://localhost');
        expect(parsed.searchParams.get('query')).toBe('sneakers');
        expect(lastRequest.url).toContain('brand%5B%5D=Acme');
        expect(parsed.searchParams.getAll('condition[]')).toEqual([
          'new',
          'used',
        ]);
        expect(parsed.searchParams.get('sort')).toBe('price_desc');
        expect(parsed.searchParams.get('price_min')).toBe('0');
        expect(parsed.searchParams.get('currency')).toBe('usd');
        expect(parsed.searchParams.get('include_facets')).toBe('true');
        expect(parsed.searchParams.get('test')).toBe('true');
        expect(parsed.searchParams.get('offset')).toBe('0');
        expect(parsed.searchParams.get('limit')).toBe('5');
        expect(lastRequest.headers.authorization).toBe(
          'Bearer prod_test_access_token',
        );

        const output = parseJson(result.stdout) as Record<string, unknown>;
        const data = output.data as Record<string, unknown>[];
        expect(data[0].sku_id).toBe('sku_1');

        storage.clearAll();
        const denied = await runProdCliWithEnv(
          { LINK_ACCESS_TOKEN: '' },
          'ucp',
          'catalog',
          'search',
          '--query',
          'sneakers',
          '--json',
        );
        expect(denied.exitCode).toBe(1);
        expect(parseJson(denied.stdout)).toMatchObject({
          code: 'NOT_AUTHENTICATED',
        });
        expect(requests).toHaveLength(1);
      });

      it('maps --business to the business search parameter', async () => {
        setNextResponse(200, {
          data: [],
          total_count: 0,
          has_more: false,
        });

        const result = await runProdCli(
          'ucp',
          'catalog',
          'search',
          '--query',
          'sneakers',
          '--business',
          'np_1',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        expect(lastRequest.url).toContain('business=np_1');
      });

      it('maps --id to the sku search parameter', async () => {
        setNextResponse(200, {
          data: [],
          total_count: 0,
          has_more: false,
        });

        const result = await runProdCli(
          'ucp',
          'catalog',
          'search',
          '--query',
          'sneakers',
          '--id',
          'sku_1',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        expect(lastRequest.url).toContain('sku=sku_1');
      });

      it.each([
        ['--sku', 'sku_1'],
        ['--material', 'cotton'],
        ['--gender', 'unisex'],
        ['--availability', 'in_stock'],
        ['--group-by', 'merchant'],
        ['--sort', 'rating_desc'],
        ['--sort', 'unknown'],
        ['--condition', 'unknown'],
      ])('rejects unsupported %s without a request', async (option, value) => {
        const result = await runProdCli(
          'ucp',
          'catalog',
          'search',
          '--query',
          'sneakers',
          option,
          value,
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
      });

      it('rejects the removed --network-id search option', async () => {
        const result = await runProdCli(
          'ucp',
          'catalog',
          'search',
          '--query',
          'sneakers',
          '--network-id',
          'np_1',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
      });

      it('errors when no query is provided even when a filter is provided', async () => {
        const result = await runProdCli(
          'ucp',
          'catalog',
          'search',
          '--brand',
          'Acme',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
        const output = parseJson(result.stdout) as Record<string, unknown>;
        expect(output.code).toBe('VALIDATION_ERROR');
      });

      it('rejects missing queries and prices without currency', async () => {
        const missing = await runProdCli('ucp', 'catalog', 'search', '--json');
        expect(missing.exitCode).toBe(1);
        expect(parseJson(missing.stdout)).toMatchObject({
          code: 'VALIDATION_ERROR',
        });

        for (const option of ['--price-min', '--price-max']) {
          const result = await runProdCli(
            'ucp',
            'catalog',
            'search',
            '--query',
            'shoes',
            option,
            '0',
            '--json',
          );
          expect(result.exitCode).toBe(1);
          expect(parseJson(result.stdout)).toMatchObject({
            code: 'INVALID_INPUT',
            message: '--currency is required with --price-min or --price-max',
          });
        }
        expect(requests).toHaveLength(0);
      });
    });

    describe('checkout create', () => {
      it('POSTs business and parsed line items to /ucp/checkout', async () => {
        setNextResponse(200, {
          id: 'dcs_1',
          status: 'ready_for_complete',
          currency: 'usd',
          totals: [{ type: 'total', amount: 5500 }],
        });

        const result = await runProdCli(
          'ucp',
          'checkout',
          'create',
          '--business',
          'np_1',
          '--line-item',
          'id:sku_1,quantity:2',
          '--json',
        );

        expect(result.exitCode).toBe(0);
        expect(lastRequest.method).toBe('POST');
        expect(lastRequest.url).toBe('/ucp/checkout');
        const body = JSON.parse(lastRequest.body);
        expect(body.business).toBe('np_1');
        expect(body.line_items).toEqual([
          { item: { id: 'sku_1' }, quantity: 2 },
        ]);
        expect(body).not.toHaveProperty('currency');
        expect(body).not.toHaveProperty('fulfillment_details');

        const output = parseJson(result.stdout) as Record<string, unknown>;
        expect(output.id).toBe('dcs_1');
        expect(output.instruction).toContain('--network-id np_1');
        expect(output.instruction).toContain(
          'Both `--spend-request-id` and `--business` are required',
        );
        // Agent mode includes a _next hint to complete the checkout.
        expect((output._next as Record<string, unknown>).command).toBe(
          "ucp checkout complete dcs_1 --spend-request-id '<spend_request_id>' --business np_1",
        );
      });

      it('rejects a line item with a non-positive quantity', async () => {
        const result = await runProdCli(
          'ucp',
          'checkout',
          'create',
          '--business',
          'np_1',
          '--line-item',
          'id:sku_1,quantity:0',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
        const output = parseJson(result.stdout) as Record<string, unknown>;
        expect(output.code).toBe('INVALID_INPUT');
      });

      it('rejects the removed sku_id line-item key', async () => {
        const result = await runProdCli(
          'ucp',
          'checkout',
          'create',
          '--business',
          'np_1',
          '--line-item',
          'sku_id:sku_1,quantity:1',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
        const output = parseJson(result.stdout) as Record<string, unknown>;
        expect(output.code).toBe('INVALID_INPUT');
        expect(output.message).toContain('requires an id');
      });

      it('rejects the removed --network-id checkout option', async () => {
        const result = await runProdCli(
          'ucp',
          'checkout',
          'create',
          '--network-id',
          'np_1',
          '--line-item',
          'id:sku_1,quantity:1',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
      });
    });

    describe('checkout update', () => {
      it.each([
        {
          flags: ['--buyer', 'email:jane@example.com'],
          sections: { buyer: { email: 'jane@example.com' } },
        },
        {
          flags: ['--fulfillment', '{"methods":[]}'],
          sections: { fulfillment: { methods: [] } },
        },
      ])('PUTs $flags without line items', async ({ flags, sections }) => {
        const checkout = { id: 'checkout_1', status: 'ready_for_complete' };
        setNextResponse(200, checkout);
        const result = await runProdCli(
          'ucp',
          'checkout',
          'update',
          '--id',
          'checkout_1',
          '--business',
          'np_1',
          ...flags,
          '--json',
        );
        expect(result.exitCode).toBe(0);
        expect(requests).toHaveLength(1);
        expect(lastRequest.method).toBe('PUT');
        expect(lastRequest.url).toBe('/ucp/checkout/checkout_1');
        expect(JSON.parse(lastRequest.body)).toEqual({
          business: 'np_1',
          ...sections,
        });
        expect(parseJson(result.stdout)).toEqual(checkout);
      });

      it('PUTs supplied checkout sections to the encoded checkout path', async () => {
        const fulfillment = {
          methods: [
            {
              id: 'shipping',
              type: 'shipping',
              selected_destination_id: 'home',
              destinations: [{ id: 'home', address_country: 'US' }],
              groups: [{ id: 'group_1', selected_option_id: 'express' }],
            },
          ],
        };
        const checkout = {
          id: 'checkout/1',
          status: 'ready_for_complete',
          fulfillment,
        };
        setNextResponse(200, checkout);
        const result = await runProdCli(
          'ucp',
          'checkout',
          'update',
          '--id',
          'checkout/1',
          '--business',
          'np_1',
          '--line-item',
          'id:sku_1',
          '--buyer',
          'email:jane@example.com,phone_number:+1234567890',
          '--fulfillment',
          JSON.stringify(fulfillment),
          '--json',
        );
        expect(result.exitCode).toBe(0);
        expect(requests).toHaveLength(1);
        expect(lastRequest.method).toBe('PUT');
        expect(lastRequest.url).toBe('/ucp/checkout/checkout%2F1');
        expect(JSON.parse(lastRequest.body)).toEqual({
          business: 'np_1',
          line_items: [{ item: { id: 'sku_1' }, quantity: 1 }],
          buyer: { email: 'jane@example.com', phone_number: '+1234567890' },
          fulfillment,
        });
        expect(parseJson(result.stdout)).toEqual(checkout);
      });
    });

    describe('checkout complete', () => {
      it.each(['completed', 'complete_in_progress'])(
        'returns the completion API response with status %s without monitoring payment',
        async (status) => {
          setNextResponse(200, {
            id: 'dcs_1',
            status,
            order: { id: 'order_confirmed' },
          });

          const result = await runProdCli(
            'ucp',
            'checkout',
            'complete',
            'dcs_1',
            '--spend-request-id',
            'lsrq_1',
            '--business',
            'np_1',
            '--json',
          );

          expect(result.exitCode).toBe(0);
          expect(requests).toHaveLength(1);
          expect(lastRequest.method).toBe('POST');
          expect(lastRequest.url).toBe('/ucp/checkout/dcs_1/complete');
          expect(JSON.parse(lastRequest.body)).toEqual({
            spend_request_id: 'lsrq_1',
            business: 'np_1',
          });

          const output = parseJson(result.stdout) as Record<string, unknown>;
          expect(output.status).toBe(status);
        },
      );

      it('surfaces an upstream card error', async () => {
        setNextResponse(402, {
          error: { code: 'card_declined', message: 'Your card was declined.' },
        });

        const result = await runProdCli(
          'ucp',
          'checkout',
          'complete',
          'dcs_1',
          '--spend-request-id',
          'lsrq_1',
          '--business',
          'np_1',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        const combined = result.stdout + result.stderr;
        expect(combined).toContain('Your card was declined.');
      });

      it('requires a spend request ID', async () => {
        const result = await runProdCli(
          'ucp',
          'checkout',
          'complete',
          'dcs_1',
          '--business',
          'np_1',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
      });

      it('requires a business', async () => {
        const result = await runProdCli(
          'ucp',
          'checkout',
          'complete',
          'dcs_1',
          '--spend-request-id',
          'lsrq_1',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
      });

      it('rejects the removed shared payment token option', async () => {
        const result = await runProdCli(
          'ucp',
          'checkout',
          'complete',
          'dcs_1',
          '--shared-payment-token',
          'spt_1',
          '--business',
          'np_1',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
      });
    });

    describe('checkout cancel', () => {
      it.each([['checkout/1'], ['--id', 'checkout/1']])(
        'POSTs business to the encoded cancel path using %j',
        async (...idArgs) => {
          const checkout = {
            id: 'checkout/1',
            status: 'canceled',
            totals: [{ type: 'total', amount: 5500 }],
            messages: [],
            ucp: { version: '2026-01-23' },
          };
          setNextResponse(200, checkout);
          const result = await runProdCli(
            'ucp',
            'checkout',
            'cancel',
            ...idArgs,
            '--business',
            'np_1',
            '--json',
          );
          expect(result.exitCode).toBe(0);
          expect(requests).toHaveLength(1);
          expect(lastRequest.method).toBe('POST');
          expect(lastRequest.url).toBe('/ucp/checkout/checkout%2F1/cancel');
          expect(lastRequest.headers.authorization).toBe(
            'Bearer prod_test_access_token',
          );
          expect(JSON.parse(lastRequest.body)).toEqual({ business: 'np_1' });
          expect(parseJson(result.stdout)).toEqual(checkout);
        },
      );

      it('surfaces cancellation errors', async () => {
        setNextResponse(409, {
          error: { message: 'Checkout cannot be canceled' },
        });
        const result = await runProdCli(
          'ucp',
          'checkout',
          'cancel',
          'checkout_1',
          '--business',
          'np_1',
          '--json',
        );
        expect(result.exitCode).toBe(1);
        expect(result.stdout + result.stderr).toContain(
          'Checkout cannot be canceled',
        );
      });

      it('requires authentication before canceling', async () => {
        storage.clearTokens();
        const result = await runProdCli(
          'ucp',
          'checkout',
          'cancel',
          'checkout_1',
          '--business',
          'np_1',
          '--json',
        );
        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
        expect(result.stdout + result.stderr).toContain('Not authenticated');
      });
    });

    describe('checkout retrieve', () => {
      it('retrieves before payment using --id and business without a spend request', async () => {
        const checkout = {
          id: 'checkout_1',
          status: 'incomplete',
          messages: [{ code: 'missing_fulfillment' }],
        };
        setNextResponse(200, checkout);
        const result = await runProdCli(
          'ucp',
          'checkout',
          'retrieve',
          '--id',
          'checkout_1',
          '--business',
          'np_1',
          '--json',
        );
        expect(result.exitCode).toBe(0);
        expect(requests).toHaveLength(1);
        expect(lastRequest.method).toBe('GET');
        expect(lastRequest.url).toBe('/ucp/checkout/checkout_1?business=np_1');
        expect(parseJson(result.stdout)).toEqual(checkout);
      });

      it('returns checkout only without retrieving or surfacing payment details', async () => {
        const checkout = { id: 'dcs_1', status: 'complete_in_progress' };
        setNextResponse(200, {
          ...checkout,
          spend_request: {
            id: 'lsrq_1',
            shared_payment_token: { id: 'sensitive-token' },
          },
        });
        const result = await runProdCli(
          'ucp',
          'checkout',
          'retrieve',
          'dcs_1',
          '--business',
          'np_1',
          '--json',
        );
        expect(result.exitCode).toBe(0);
        expect(requests).toHaveLength(1);
        expect(lastRequest.method).toBe('GET');
        expect(lastRequest.url).toBe('/ucp/checkout/dcs_1?business=np_1');
        expect(parseJson(result.stdout)).toEqual(checkout);
        expect(result.stdout).not.toMatch(
          /spend_request|lsrq_1|sensitive-token/,
        );
      });

      it.each([
        ['a missing checkout ID', ['ucp', 'checkout', 'retrieve']],
        ['an empty checkout ID', ['ucp', 'checkout', 'retrieve', '']],
        [
          'the removed --poll option',
          ['ucp', 'checkout', 'retrieve', 'dcs_1', '--poll'],
        ],
        [
          'the removed --spend-request-id option',
          [
            'ucp',
            'checkout',
            'retrieve',
            'dcs_1',
            '--spend-request-id',
            'lsrq_1',
          ],
        ],
        [
          'the removed --timeout option',
          ['ucp', 'checkout', 'retrieve', 'dcs_1', '--timeout', '10'],
        ],
      ])('rejects %s without making a request', async (_, args) => {
        const result = await runProdCli(
          ...args,
          '--business',
          'np_1',
          '--json',
        );

        expect(result.exitCode).toBe(1);
        expect(requests).toHaveLength(0);
      });
    });
  });
});
