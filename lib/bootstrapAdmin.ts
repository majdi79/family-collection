import fs from 'fs';
import path from 'path';

const SYNTHETIC_EMAIL_DOMAIN = '@familyfund.local';
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDENTITY_TOOLKIT_SIGNUP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp';

export type BootstrapAdminStatus =
  | 'created'
  | 'already_exists'
  | 'not_configured'
  | 'invalid_config'
  | 'missing_api_key'
  | 'provider_disabled'
  | 'api_key_blocked'
  | 'error';

export interface BootstrapAdminResult {
  configured: boolean;
  initialized: boolean;
  status: BootstrapAdminStatus;
  errorCode?: string;
}

// Per-instance cache so we never repeatedly call Identity Toolkit once initialized
let cachedResult: BootstrapAdminResult | null = null;
let inFlightPromise: Promise<BootstrapAdminResult> | null = null;

function resolveFirebaseApiKey(): string {
  const fromEnv = (
    process.env.FIREBASE_API_KEY ||
    process.env.VITE_FIREBASE_API_KEY ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { apiKey?: unknown };
      if (typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
        return parsed.apiKey.trim();
      }
    }
  } catch {
    // Fallback config file unavailable in this runtime
  }
  return '';
}

function normalizeAdminEmail(rawUsername: string): string | null {
  const cleaned = rawUsername.trim().toLowerCase();
  if (!cleaned) return null;
  if (cleaned.includes('@')) {
    return EMAIL_PATTERN.test(cleaned) ? cleaned : null;
  }
  if (!USERNAME_PATTERN.test(cleaned)) {
    return null;
  }
  return `${cleaned}${SYNTHETIC_EMAIL_DOMAIN}`;
}

/**
 * Idempotently initializes the default administrator account in Firebase Auth
 * from server-only environment variables (ADMIN_DEFAULT_USERNAME & ADMIN_DEFAULT_PASSWORD).
 *
 * Security guarantees:
 * - Never exposes credentials to the client or logs them.
 * - Uses Firebase's atomic insert-only `accounts:signUp` endpoint: if the account
 *   already exists (`EMAIL_EXISTS`), it is never duplicated and its password is
 *   never overwritten.
 */
export function bootstrapDefaultAdmin(): Promise<BootstrapAdminResult> {
  if (cachedResult && cachedResult.initialized) {
    return Promise.resolve(cachedResult);
  }
  if (inFlightPromise) {
    return inFlightPromise;
  }

  inFlightPromise = runBootstrap().finally(() => {
    inFlightPromise = null;
  });
  return inFlightPromise;
}

function resolveTrustedReferer(): string | null {
  const candidates = [
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '',
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  ];

  for (const raw of candidates) {
    const trimmed = (raw || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return `${parsed.origin}/`;
      }
    } catch {
      // Ignore malformed env URL
    }
  }
  return null;
}

async function runBootstrap(): Promise<BootstrapAdminResult> {
  const rawUsername = (process.env.ADMIN_DEFAULT_USERNAME || '').trim();
  const rawPassword = process.env.ADMIN_DEFAULT_PASSWORD || '';

  if (!rawUsername && !rawPassword) {
    return {
      configured: false,
      initialized: false,
      status: 'not_configured',
    };
  }

  const email = normalizeAdminEmail(rawUsername);
  if (!email || rawPassword.length < 6) {
    return {
      configured: true,
      initialized: false,
      status: 'invalid_config',
    };
  }

  const apiKey = resolveFirebaseApiKey();
  if (!apiKey) {
    return {
      configured: true,
      initialized: false,
      status: 'missing_api_key',
    };
  }

  const endpoint = new URL(IDENTITY_TOOLKIT_SIGNUP_URL);
  endpoint.searchParams.set('key', apiKey);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const trustedReferer = resolveTrustedReferer();
  if (trustedReferer) {
    headers.Referer = trustedReferer;
  }

  try {
    const response = await fetch(endpoint.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        email,
        password: rawPassword,
        returnSecureToken: false,
      }),
    });

    if (response.ok) {
      const result: BootstrapAdminResult = {
        configured: true,
        initialized: true,
        status: 'created',
      };
      cachedResult = result;
      return result;
    }

    const body = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const errorMessage = String(body?.error?.message || '');

    if (errorMessage === 'EMAIL_EXISTS') {
      // Account already exists — preserve existing password and prevent duplicates
      const result: BootstrapAdminResult = {
        configured: true,
        initialized: true,
        status: 'already_exists',
      };
      cachedResult = result;
      return result;
    }

    if (errorMessage === 'OPERATION_NOT_ALLOWED' || errorMessage === 'CONFIGURATION_NOT_FOUND') {
      return {
        configured: true,
        initialized: false,
        status: 'provider_disabled',
        errorCode: errorMessage,
      };
    }

    if (
      errorMessage.includes('API_KEY_HTTP_REFERRER_BLOCKED') ||
      errorMessage.includes('API_KEY_INVALID') ||
      errorMessage.includes('referer')
    ) {
      return {
        configured: true,
        initialized: false,
        status: 'api_key_blocked',
        errorCode: errorMessage,
      };
    }

    return {
      configured: true,
      initialized: false,
      status: 'error',
      errorCode: errorMessage || `HTTP_${response.status}`,
    };
  } catch {
    return {
      configured: true,
      initialized: false,
      status: 'error',
      errorCode: 'NETWORK_ERROR',
    };
  }
}
