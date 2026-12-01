import path from 'node:path';
import { z } from 'zod';

const strictBooleanString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  MOCK_MODE: strictBooleanString('true'),

  OWNER_ACCESS_SECRET: z.string().min(8).default('change-me-to-a-long-random-passphrase'),
  SESSION_SECRET: z.string().min(8).default('change-me-to-a-32-char-random-hex-secret'),
  COOKIE_SECURE: z
    .enum(['true', 'false', ''])
    .optional()
    .transform((value) => (value === undefined || value === '' ? undefined : value === 'true')),
  TRUST_PROXY: strictBooleanString('true'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),

  DATA_DIR: z.string().min(1).default('./data'),
  DATABASE_URL: z.string().default(''),

  DEFAULT_CURRENCY: z.string().min(3).max(3).default('GBP'),
  DEFAULT_DELIVERY_ADDRESS: z.string().min(1).default('10 Example High Street, Demo Town'),

  PLAYWRIGHT_HEADLESS: strictBooleanString('true'),
  BROWSER_HEADLESS: z
    .enum(['true', 'false', ''])
    .optional()
    .transform((value) => (value === undefined || value === '' ? undefined : value === 'true')),
  PLAYWRIGHT_PROXY_URL: z.string().default(''),
  PROXY_URL_TEMPLATE: z.string().default(''),
  PROXY_SAVE_BANDWIDTH: z
    .enum(['true', 'false', ''])
    .optional()
    .transform((value) => (value === undefined || value === '' ? undefined : value === 'true')),
  PROXY_BLOCKED_RESOURCE_TYPES: z.string().default('media,font'),
  STORAGE_STATE_DIR: z.string().default(''),
  PLAYWRIGHT_VIEWPORT_WIDTH: z.coerce.number().int().positive().default(1280),
  PLAYWRIGHT_VIEWPORT_HEIGHT: z.coerce.number().int().positive().default(800),
  PLAYWRIGHT_LOCALE: z.string().min(1).default('en-GB'),
  PLAYWRIGHT_TIMEZONE: z.string().min(1).default('Europe/London'),
  PLAYWRIGHT_USER_AGENT: z.string().default(''),
  PLAYWRIGHT_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  DIAGNOSTIC_IP_CHECK_URL: z.string().url().default('https://api.ipify.org?format=json'),

  DELIVERY_ALPHA_BASE_URL: z.string().min(1).default('https://alpha-delivery.example.invalid'),
  DELIVERY_BETA_BASE_URL: z.string().min(1).default('https://beta-eats.example.invalid'),

  INBOX_PROVIDER: z.enum(['mock', 'imap', 'webhook', 'rest-otp']).default('mock'),
  IMAP_HOST: z.string().default(''),
  IMAP_PORT: z.coerce.number().int().positive().default(993),
  IMAP_SECURE: strictBooleanString('true'),
  IMAP_USER: z.string().default(''),
  IMAP_PASS: z.string().default(''),
  IMAP_MAILBOX: z.string().default('INBOX'),
  IMAP_OTP_REGEX: z.string().default('\\b(\\d{4,8})\\b'),
  INBOX_WEBHOOK_URL: z.string().default(''),
  INBOX_WEBHOOK_TOKEN: z.string().default(''),
  EMAIL_ALIAS_PROVIDER: z.enum(['duckduckgo', 'static', 'mock']).default('duckduckgo'),
  DDG_EMAIL_TOKEN: z.string().default(''),
  EMAIL_CATCHALL_DOMAIN: z.string().default(''),
  EMAIL_ALIAS_PREFIX: z.string().min(1).default('opendeliver'),
  OTP_API_BASE_URL: z.string().default(''),
  OTP_API_KEY: z.string().default(''),
  OTP_HTTP_METHOD: z.enum(['GET', 'POST', '']).optional().transform((v) => (v === '' ? undefined : v)),
  OTP_REQUEST_METHOD: z.enum(['GET', 'POST', '']).optional().transform((v) => (v === '' ? undefined : v)),
  OTP_POLL_METHOD: z.enum(['GET', 'POST', '']).optional().transform((v) => (v === '' ? undefined : v)),
  OTP_RELEASE_METHOD: z.enum(['GET', 'POST', '']).optional().transform((v) => (v === '' ? undefined : v)),
  OTP_AUTH_HEADER: z.string().default('Authorization: Bearer {apiKey}'),
  OTP_REQUEST_PATH: z.string().min(1).default('/request'),
  OTP_POLL_PATH: z.string().min(1).default('/poll/{id}'),
  OTP_RELEASE_PATH: z.string().min(1).default('/release/{id}'),
  OTP_ID_JSON_PATH: z.string().min(1).default('id'),
  OTP_PHONE_JSON_PATH: z.string().min(1).default('address'),
  OTP_CODE_JSON_PATH: z.string().min(1).default('code'),
  OTP_CODE_REGEX: z.string().default('\\b(\\d{4,8})\\b'),
  OTP_POLL_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  OTP_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(3_000),

  SCHEDULER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(5_000)
});

type ParsedEnvConfig = z.infer<typeof EnvSchema>;

export type EnvConfig = Omit<
  ParsedEnvConfig,
  'PROXY_SAVE_BANDWIDTH' | 'COOKIE_SECURE' | 'BROWSER_HEADLESS'
> & {
  PROXY_SAVE_BANDWIDTH: boolean;
  COOKIE_SECURE: boolean;
  BROWSER_HEADLESS: boolean;
};

/**
 * Resolves unified persistent paths from DATA_DIR when DATABASE_URL or STORAGE_STATE_DIR
 * are left empty, while preserving explicit overrides (e.g., ':memory:' or 'postgres://...').
 */
export function resolveStoragePaths(
  parsed: Pick<EnvConfig, 'DATA_DIR' | 'DATABASE_URL' | 'STORAGE_STATE_DIR'>
): { dataDir: string; databaseUrl: string; storageStateDir: string } {
  const dataDir = parsed.DATA_DIR.trim() || './data';
  const normalizedPosixDir = dataDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const databaseUrl = parsed.DATABASE_URL.trim()
    ? parsed.DATABASE_URL.trim()
    : `file:${normalizedPosixDir}/opendeliver.db`;
  const storageStateDir = parsed.STORAGE_STATE_DIR.trim()
    ? parsed.STORAGE_STATE_DIR.trim()
    : path.join(dataDir, 'states');

  return { dataDir, databaseUrl, storageStateDir };
}

/**
 * Parse and validate environment variables into a strongly typed EnvConfig.
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): EnvConfig {
  const parsed = EnvSchema.parse(source);
  const resolved = resolveStoragePaths(parsed);
  const proxyConfigured = Boolean(parsed.PROXY_URL_TEMPLATE.trim() || parsed.PLAYWRIGHT_PROXY_URL.trim());
  return {
    ...parsed,
    COOKIE_SECURE: parsed.COOKIE_SECURE ?? parsed.NODE_ENV === 'production',
    BROWSER_HEADLESS: parsed.BROWSER_HEADLESS ?? parsed.PLAYWRIGHT_HEADLESS,
    PROXY_SAVE_BANDWIDTH: parsed.PROXY_SAVE_BANDWIDTH ?? proxyConfigured,
    DATA_DIR: resolved.dataDir,
    DATABASE_URL: resolved.databaseUrl,
    STORAGE_STATE_DIR: resolved.storageStateDir
  };
}
