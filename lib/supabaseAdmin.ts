import crypto from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export type ServerUserRole = 'admin' | 'supervisor' | 'member' | 'viewer';
export type ServerSupervisorScope = 'monthly' | 'ramadan' | 'both';
export type ServerAccountStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'deactivated';

export interface ServerProfile {
  id: string;
  username: string;
  email: string | null;
  full_name: string;
  phone: string;
  role: ServerUserRole;
  supervisor_scope: ServerSupervisorScope;
  account_status: ServerAccountStatus;
  is_active: boolean;
  approved_by: string | null;
  approved_at: string | null;
  status_reason: string;
  must_change_password: boolean;
  linked_member_id: string | null;
  sessions_revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

const VALID_ROLES: ServerUserRole[] = ['admin', 'supervisor', 'member', 'viewer'];
const VALID_SUPERVISOR_SCOPES: ServerSupervisorScope[] = ['monthly', 'ramadan', 'both'];
const VALID_ACCOUNT_STATUSES: ServerAccountStatus[] = [
  'pending',
  'approved',
  'rejected',
  'suspended',
  'deactivated',
];
const SYNTHETIC_EMAIL_DOMAIN = '@familyfund.local';
const PHONE_AUTH_EMAIL_DOMAIN = '@users.familyfund.app';
const MONTH_KEY_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const DATE_STR_RE = /^(|[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const BAHRAIN_E164_RE = /^\+973[1-9][0-9]{7}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PROFILE_SELECT_FIELDS =
  'id, username, email, full_name, phone, role, account_status, is_active, approved_by, approved_at, status_reason, must_change_password, linked_member_id, sessions_revoked_at, created_at, updated_at';

const RECOVERY_SAFE_SELECT_FIELDS =
  'id, user_id, submitted_full_name, submitted_phone, verification_code, verification_code_hint, identity_note, status, resolved_by, resolved_at, resolution_note, failed_attempts, max_attempts, expires_at, created_at';

const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const BOOTSTRAP_LEASE_TTL_SECONDS = 120;

// In-memory fallback rate limiter (used only if DB rate-limit RPC is unavailable)
const rateLimitStore = new Map<string, number[]>();

export function extractClientIp(
  headers: Record<string, string | string[] | undefined> | undefined
): string {
  if (!headers) return 'unknown';
  const forwarded = headers['x-forwarded-for'];
  const firstForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (firstForwarded && typeof firstForwarded === 'string') {
    const first = firstForwarded.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = headers['x-real-ip'];
  const firstReal = Array.isArray(realIp) ? realIp[0] : realIp;
  if (firstReal && typeof firstReal === 'string') {
    return firstReal.trim().slice(0, 64);
  }
  return 'unknown';
}

function checkRateLimit(bucketKey: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const cutoff = now - windowMs;
  const entries = (rateLimitStore.get(bucketKey) ?? []).filter((ts) => ts > cutoff);
  if (entries.length >= maxRequests) {
    rateLimitStore.set(bucketKey, entries);
    return false;
  }
  entries.push(now);
  rateLimitStore.set(bucketKey, entries);
  // Keep memory bounded in long-lived server processes
  if (rateLimitStore.size > 2000) {
    for (const [k, list] of rateLimitStore.entries()) {
      if (list.every((ts) => ts <= cutoff)) {
        rateLimitStore.delete(k);
      }
    }
  }
  return true;
}

/**
 * Durable PostgreSQL-backed rate limiter safe across stateless Vercel serverless instances.
 * Falls back to in-memory sliding window only if the DB RPC is not yet installed.
 */
async function checkDurableRateLimit(
  adminClient: SupabaseClient | null,
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<boolean> {
  if (adminClient) {
    try {
      const { data, error } = await adminClient.rpc('check_api_rate_limit', {
        p_bucket_key: bucketKey,
        p_max_requests: maxRequests,
        p_window_seconds: windowSeconds,
      });
      if (!error && data) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row && typeof row === 'object' && typeof (row as Record<string, unknown>).allowed === 'boolean') {
          return (row as Record<string, unknown>).allowed === true;
        }
      }
    } catch {
      // Fall back to in-memory limiter if patch migration is not yet applied
    }
  }
  return checkRateLimit(bucketKey, maxRequests, windowSeconds * 1000);
}

function normalizeServerRole(raw: unknown): ServerUserRole {
  const val = String(raw || '').toLowerCase();
  if (val === 'admin' || val === 'supervisor' || val === 'member' || val === 'viewer') {
    return val;
  }
  return 'viewer';
}

function normalizeServerSupervisorScope(raw: unknown): ServerSupervisorScope {
  const val = String(raw || '').toLowerCase();
  if (val === 'monthly' || val === 'ramadan' || val === 'both') {
    return val;
  }
  return 'both';
}

function hasServerFundSupervision(
  actor: Pick<ServerProfile, 'role' | 'supervisor_scope'>,
  targetFund: 'monthly' | 'ramadan'
): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role !== 'supervisor') return false;
  return actor.supervisor_scope === 'both' || actor.supervisor_scope === targetFund;
}

function supervisorScopeLabelAr(scope: ServerSupervisorScope): string {
  if (scope === 'monthly') return 'صندوق الجمع الشهري فقط';
  if (scope === 'ramadan') return 'صندوق الجمع لشهر رمضان فقط';
  return 'الصندوقين معاً (الشهري ورمضان)';
}

async function trySyncProfileSupervisorScope(
  adminClient: SupabaseClient,
  userId: string,
  scope: ServerSupervisorScope
): Promise<void> {
  try {
    await adminClient
      .from('profiles')
      .update({ supervisor_scope: scope })
      .eq('id', userId);
  } catch {
    // Gracefully ignore when profiles.supervisor_scope column is not migrated yet;
    // auth.users.app_metadata.supervisor_scope remains the tamper-proof server store.
  }
}

export function getSupabaseServerConfig(): {
  url: string;
  serviceRoleKey: string;
  anonKey: string;
} {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  return { url, serviceRoleKey, anonKey };
}

export function createSupabaseAdminClient(): SupabaseClient | null {
  const { url, serviceRoleKey } = getSupabaseServerConfig();
  if (!url || !serviceRoleKey) {
    return null;
  }
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function createSupabaseAnonVerifyClient(): SupabaseClient | null {
  const { url, anonKey } = getSupabaseServerConfig();
  if (!url || !anonKey) {
    return null;
  }
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function normalizeIdentifier(raw: string): string {
  return raw.trim().toLowerCase();
}

function normalizePhoneText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
  const ascii = raw
    .replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(persianDigits.indexOf(d)));
  return ascii.replace(/[^0-9+\-\s()]/g, '').slice(0, 24).trim();
}

export function normalizeBahrainPhoneServer(raw: unknown): string {
  const ascii = normalizePhoneText(raw);
  const compact = ascii.replace(/[\s\-()]/g, '');
  if (!compact) return '';

  let digits = compact;
  if (digits.startsWith('+')) {
    digits = digits.slice(1);
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  digits = digits.replace(/\D/g, '');

  if (digits.startsWith('973') && digits.length === 11) {
    return `+${digits}`;
  }
  if (digits.startsWith('0') && digits.length === 9) {
    return `+973${digits.slice(1)}`;
  }
  if (digits.length === 8) {
    return `+973${digits}`;
  }
  if (compact.startsWith('+') || compact.startsWith('00')) {
    return digits ? `+${digits}` : '';
  }
  return digits ? `+973${digits}` : '';
}

function isValidBahrainPhoneServer(phone: string): boolean {
  return BAHRAIN_E164_RE.test(phone);
}

function phoneToAuthEmailServer(normalizedPhone: string): string {
  const digits = normalizedPhone.replace(/\D/g, '');
  return `phone.${digits}${PHONE_AUTH_EMAIL_DOMAIN}`;
}

function identifierToAuthEmail(identifier: string): string {
  const cleaned = normalizeIdentifier(identifier);
  if (cleaned.includes('@')) return cleaned;
  return `${cleaned}${SYNTHETIC_EMAIL_DOMAIN}`;
}

function validateStrongPasswordServer(password: string): string | null {
  if (password.length < 6) {
    return 'كلمة المرور يجب أن تتكون من 6 خانات على الأقل (أرقام أو حروف).';
  }
  if (password.length > 128) {
    return 'كلمة المرور طويلة جداً (الحد الأقصى 128 خانة).';
  }
  return null;
}

function generateStrongTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;
  const chars = [
    upper[crypto.randomInt(0, upper.length)],
    upper[crypto.randomInt(0, upper.length)],
    lower[crypto.randomInt(0, lower.length)],
    lower[crypto.randomInt(0, lower.length)],
    digits[crypto.randomInt(0, digits.length)],
    digits[crypto.randomInt(0, digits.length)],
  ];
  while (chars.length < 12) {
    chars.push(all[crypto.randomInt(0, all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function generateVerificationCode(): string {
  const part = (len: number) => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += RECOVERY_CODE_ALPHABET[crypto.randomInt(0, RECOVERY_CODE_ALPHABET.length)];
    }
    return out;
  };
  return `FC-${part(4)}-${part(4)}`;
}

function normalizeVerificationCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function hashVerificationCode(rawCode: string, salt: string): string {
  return crypto
    .createHash('sha256')
    .update(`${salt}:${normalizeVerificationCode(rawCode)}`)
    .digest('hex');
}

function maskVerificationCode(rawCode: string): string {
  const norm = normalizeVerificationCode(rawCode);
  if (norm.length >= 4) {
    return `FC-****-${norm.slice(-4)}`;
  }
  return 'FC-****';
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Extracts the numeric `iat` claim (Unix epoch seconds) from an already
 * server-verified Supabase JWT access token.
 */
function decodeJwtIssuedAt(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const decoded = JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<
      string,
      unknown
    >;
    const iat = Number(decoded.iat);
    return Number.isFinite(iat) && iat > 0 ? Math.floor(iat) : null;
  } catch {
    return null;
  }
}

function isLastAdminDbError(message?: string | null): boolean {
  const lower = (message || '').toLowerCase();
  return (
    lower.includes('last_active_admin_protected') ||
    lower.includes('last active administrator')
  );
}

function clampAmount(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  if (num > 1_000_000) return 1_000_000;
  return Math.round(num * 1000) / 1000;
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function computeStatus(paidAmount: number, expectedAmount: number): 'paid' | 'partial' | 'unpaid' {
  if (expectedAmount <= 0) return 'paid';
  if (paidAmount >= expectedAmount) return 'paid';
  if (paidAmount > 0) return 'partial';
  return 'unpaid';
}

function normalizeMemberDedupeKey(name: string, phone: string): string {
  const cleanName = name.trim().toLowerCase().replace(/\s+/g, ' ');
  const digits = phone.replace(/\D/g, '');
  return `${cleanName}|${digits}`;
}

function extractBearerToken(authHeader: string | string[] | undefined): string | null {
  const header = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

async function logAdminActivity(
  adminClient: SupabaseClient,
  actor: { id: string | null; full_name: string; username: string; role: string },
  action: 'create' | 'update' | 'delete' | 'backup' | 'restore' | 'migrate' | 'user_manage',
  entityType: string,
  entityId: string | null,
  summary: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await adminClient.from('activity_logs').insert({
    actor_id: actor.id,
    actor_name: actor.full_name || actor.username,
    actor_role: actor.role,
    action,
    entity_type: entityType,
    entity_id: entityId,
    summary,
    metadata,
  });
}

async function isSystemBootstrapped(adminClient: SupabaseClient): Promise<boolean> {
  const [{ data: stateRow }, { count: existingAdmins }] = await Promise.all([
    adminClient.from('system_bootstrap_state').select('initialized').eq('id', 'main').maybeSingle(),
    adminClient
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('account_status', 'approved')
      .eq('is_active', true),
  ]);

  return Boolean(stateRow?.initialized === true || (existingAdmins ?? 0) > 0);
}

// ============================================================================
// Public Self-Registration, Password Recovery & One-Time Atomic Admin Setup
// ============================================================================

export async function handlePhoneRegister(
  body: Record<string, unknown>,
  clientIp = 'unknown'
): Promise<ApiResult> {
  const adminClient = createSupabaseAdminClient();
  const allowed = await checkDurableRateLimit(adminClient, `register:ip:${clientIp}`, 10, 15 * 60);
  if (!allowed) {
    return {
      status: 429,
      body: { error: 'تم تجاوز الحد المسموح لمحاولات التسجيل. يرجى المحاولة بعد 15 دقيقة.' },
    };
  }

  if (!adminClient) {
    return {
      status: 503,
      body: {
        error:
          'إعدادات Supabase Server غير مكتملة. يرجى إضافة SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY في متغيرات البيئة.',
      },
    };
  }

  const fullName = sanitizeText(body.fullName, 80);
  const normalizedPhone = normalizeBahrainPhoneServer(body.phone);
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

  if (fullName.length < 2) {
    return { status: 400, body: { error: 'يرجى إدخال الاسم الكامل (حرفين على الأقل).' } };
  }
  if (!isValidBahrainPhoneServer(normalizedPhone)) {
    return {
      status: 400,
      body: { error: 'يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).' },
    };
  }

  const pwdErr = validateStrongPasswordServer(password);
  if (pwdErr) {
    return { status: 400, body: { error: pwdErr } };
  }
  if (confirmPassword && password !== confirmPassword) {
    return { status: 400, body: { error: 'كلمتا المرور غير متطابقتين.' } };
  }

  const { data: existingPhone } = await adminClient
    .from('profiles')
    .select('id')
    .eq('phone', normalizedPhone)
    .maybeSingle();

  if (existingPhone) {
    return {
      status: 409,
      body: { error: 'رقم الجوال هذا مسجل بالفعل. يرجى تسجيل الدخول أو طلب استعادة كلمة المرور.' },
    };
  }

  const authEmail = phoneToAuthEmailServer(normalizedPhone);

  const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
    email: authEmail,
    password,
    email_confirm: true,
    user_metadata: {
      username: normalizedPhone,
      full_name: fullName,
      phone: normalizedPhone,
      auth_channel: 'phone_password',
    },
    app_metadata: {
      role: 'viewer',
      account_status: 'pending',
      provisioned_by_admin: false,
    },
  });

  if (createErr || !created?.user) {
    const msg = createErr?.message?.toLowerCase() || '';
    if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
      return {
        status: 409,
        body: { error: 'رقم الجوال هذا مسجل بالفعل. يرجى تسجيل الدخول.' },
      };
    }
    return {
      status: 400,
      body: { error: createErr?.message || 'تعذّر إتمام التسجيل. يرجى المحاولة لاحقاً.' },
    };
  }

  const { error: upsertErr } = await adminClient.from('profiles').upsert(
    {
      id: created.user.id,
      username: normalizedPhone,
      email: authEmail,
      full_name: fullName,
      phone: normalizedPhone,
      role: 'viewer',
      account_status: 'pending',
      is_active: false,
      status_reason: '',
      must_change_password: false,
    },
    { onConflict: 'id' }
  );

  if (upsertErr) {
    await adminClient.auth.admin.deleteUser(created.user.id);
    if (upsertErr.message.toLowerCase().includes('unique')) {
      return {
        status: 409,
        body: { error: 'رقم الجوال هذا مسجل بالفعل.' },
      };
    }
    return {
      status: 500,
      body: {
        error:
          'تعذّر حفظ ملف الحساب في قاعدة البيانات. تأكد من تنفيذ ملف الترحيل supabase_admin_setup_migration.sql.',
      },
    };
  }

  await logAdminActivity(
    adminClient,
    { id: created.user.id, full_name: fullName, username: normalizedPhone, role: 'viewer' },
    'user_manage',
    'profiles',
    created.user.id,
    `طلب تسجيل حساب جديد بانتظار الموافقة: ${fullName} (${normalizedPhone})`,
    { phone: normalizedPhone, account_status: 'pending' }
  );

  return {
    status: 201,
    body: {
      registered: true,
      phone: normalizedPhone,
      accountStatus: 'pending',
      message:
        'تم إنشاء طلب التسجيل بنجاح. حسابك الآن بانتظار موافقة مدير النظام قبل التمكن من عرض سجلات الصندوق.',
    },
  };
}

export async function handlePasswordRecoveryRequest(
  body: Record<string, unknown>,
  clientIp = 'unknown'
): Promise<ApiResult> {
  const adminClient = createSupabaseAdminClient();
  const ipAllowed = await checkDurableRateLimit(adminClient, `recovery:ip:${clientIp}`, 6, 15 * 60);
  if (!ipAllowed) {
    return {
      status: 429,
      body: { error: 'تم إرسال عدة طلبات متكررة. يرجى المحاولة بعد قليل.' },
    };
  }

  if (!adminClient) {
    return {
      status: 503,
      body: {
        error: 'خدمة استعادة الحساب غير متاحة حالياً بسبب عدم اكتمال إعدادات الخادم.',
      },
    };
  }

  const fullName = sanitizeText(body.fullName, 80);
  const normalizedPhone = normalizeBahrainPhoneServer(body.phone);
  const identityNote = sanitizeText(body.identityNote, 240);

  if (fullName.length < 2) {
    return { status: 400, body: { error: 'يرجى إدخال الاسم الكامل كما هو مسجل في العائلة.' } };
  }
  if (!isValidBahrainPhoneServer(normalizedPhone)) {
    return {
      status: 400,
      body: { error: 'يرجى إدخال رقم الجوال البحريني المسجل بشكل صحيح (+973XXXXXXXX).' },
    };
  }

  const phoneAllowed = await checkDurableRateLimit(
    adminClient,
    `recovery:phone:${normalizedPhone}`,
    3,
    24 * 60 * 60
  );
  if (!phoneAllowed) {
    return {
      status: 429,
      body: {
        error:
          'تم إرسال الحد الأقصى من طلبات الاستعادة لهذا الرقم خلال 24 ساعة. يرجى التواصل مباشرة مع مدير النظام.',
      },
    };
  }

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: recentCount } = await adminClient
    .from('password_recovery_requests')
    .select('id', { count: 'exact', head: true })
    .eq('submitted_phone', normalizedPhone)
    .gte('created_at', sinceIso);

  if ((recentCount ?? 0) >= 3) {
    return {
      status: 429,
      body: {
        error:
          'تم إرسال الحد الأقصى من طلبات الاستعادة لهذا الرقم خلال 24 ساعة. يرجى التواصل مباشرة مع مدير النظام.',
      },
    };
  }

  const { data: matchedProfile } = await adminClient
    .from('profiles')
    .select('id')
    .eq('phone', normalizedPhone)
    .maybeSingle();

  // Generate high-entropy verification code and store ONLY its salted SHA-256 hash + masked hint
  const rawVerificationCode = generateVerificationCode();
  const codeSalt = crypto.randomBytes(16).toString('hex');
  const codeHash = hashVerificationCode(rawVerificationCode, codeSalt);
  const codeHint = maskVerificationCode(rawVerificationCode);
  const expiresAt = new Date(Date.now() + RECOVERY_TTL_MS).toISOString();

  const { error: insertErr } = await adminClient.from('password_recovery_requests').insert({
    user_id: matchedProfile?.id ?? null,
    submitted_full_name: fullName,
    submitted_phone: normalizedPhone,
    verification_code: codeHint,
    verification_code_hash: codeHash,
    verification_code_salt: codeSalt,
    verification_code_hint: codeHint,
    failed_attempts: 0,
    max_attempts: 5,
    identity_note: identityNote,
    status: 'pending',
    expires_at: expiresAt,
  });

  if (insertErr) {
    return {
      status: 500,
      body: {
        error:
          'تعذّر تسجيل طلب الاستعادة. تأكد من تنفيذ ملف التحديث الأمني supabase_security_patch.sql في Supabase SQL Editor.',
      },
    };
  }

  return {
    status: 201,
    body: {
      submitted: true,
      verificationCode: rawVerificationCode,
      expiresAt,
      phone: normalizedPhone,
      message:
        'تم إرسال طلب استعادة كلمة المرور إلى مدير النظام (صالح لمدة ساعتين). احتفظ برمز التحقق أدناه وأبلغه لمدير النظام للتحقق من هويتك وإصدار كلمة مرور مؤقتة.',
    },
  };
}

/**
 * Returns non-sensitive initial administrator bootstrap availability status.
 * Never reveals ADMIN_BOOTSTRAP_SECRET or internal configuration details.
 */
export async function handleGetBootstrapStatus(): Promise<ApiResult> {
  const adminClient = createSupabaseAdminClient();
  const configuredSecret = (process.env.ADMIN_BOOTSTRAP_SECRET || '').trim();
  const secretConfigured = configuredSecret.length >= 16;

  if (!adminClient) {
    return {
      status: 200,
      body: {
        serverReady: false,
        migrationReady: false,
        initialized: false,
        secretConfigured,
      },
    };
  }

  const [{ data: stateRow, error: stateErr }, { count: existingAdmins }] = await Promise.all([
    adminClient.from('system_bootstrap_state').select('initialized').eq('id', 'main').maybeSingle(),
    adminClient
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('account_status', 'approved')
      .eq('is_active', true),
  ]);

  const migrationReady = !stateErr;
  const initialized = Boolean(stateRow?.initialized === true || (existingAdmins ?? 0) > 0);
  return {
    status: 200,
    body: {
      serverReady: true,
      migrationReady,
      initialized,
      secretConfigured: initialized ? false : secretConfigured,
    },
  };
}

/**
 * Atomic, strictly server-verified one-time initial administrator setup endpoint.
 * - Rate-limited per IP.
 * - Verifies ADMIN_BOOTSTRAP_SECRET with constant-time comparison.
 * - Claims an atomic database row lock (claim_admin_bootstrap_lock) so concurrent
 *   requests cannot initialize more than one administrator.
 * - Permanently disabled after successful initialization.
 */
export async function handleBootstrapAdmin(
  body: Record<string, unknown>,
  clientIp = 'unknown'
): Promise<ApiResult> {
  const adminClient = createSupabaseAdminClient();
  const allowed = await checkDurableRateLimit(adminClient, `bootstrap:ip:${clientIp}`, 5, 15 * 60);
  if (!allowed) {
    return {
      status: 429,
      body: { error: 'تم تجاوز عدد محاولات التهيئة المسموحة. يرجى الانتظار 15 دقيقة.' },
    };
  }

  if (!adminClient) {
    return {
      status: 503,
      body: {
        error: 'إعدادات Supabase Server غير مكتملة (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).',
      },
    };
  }

  // Fast-path check before validating secret to permanently disable after setup
  if (await isSystemBootstrapped(adminClient)) {
    return {
      status: 410,
      body: { error: 'تمت تهيئة مدير النظام الأول مسبقاً وتم تعطيل هذه الصفحة نهائياً.' },
    };
  }

  const configuredSecret = (process.env.ADMIN_BOOTSTRAP_SECRET || '').trim();
  if (configuredSecret.length < 16) {
    return {
      status: 403,
      body: {
        error:
          'متغير البيئة السري ADMIN_BOOTSTRAP_SECRET غير مهيّأ على الخادم (يجب أن يكون 16 حرفاً على الأقل).',
      },
    };
  }

  const providedSecret =
    typeof body.bootstrapSecret === 'string' ? body.bootstrapSecret.trim() : '';
  if (!providedSecret || !timingSafeCompare(configuredSecret, providedSecret)) {
    return { status: 403, body: { error: 'رمز التهيئة السري (ADMIN_BOOTSTRAP_SECRET) غير صحيح.' } };
  }

  const fullName = sanitizeText(body.fullName, 80);
  const normalizedPhone = normalizeBahrainPhoneServer(body.phone);
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

  if (fullName.length < 2) {
    return { status: 400, body: { error: 'يرجى إدخال الاسم الكامل للمدير (حرفين على الأقل).' } };
  }
  if (!isValidBahrainPhoneServer(normalizedPhone)) {
    return {
      status: 400,
      body: { error: 'يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).' },
    };
  }
  const pwdErr = validateStrongPasswordServer(password);
  if (pwdErr) {
    return { status: 400, body: { error: pwdErr } };
  }
  if (!confirmPassword || password !== confirmPassword) {
    return { status: 400, body: { error: 'كلمتا المرور غير متطابقتين.' } };
  }

  // Claim lease-based atomic database bootstrap lock (recovers safely on interrupted serverless calls)
  const { data: lockData, error: lockErr } = await adminClient.rpc('claim_admin_bootstrap_lock', {
    p_ttl_seconds: BOOTSTRAP_LEASE_TTL_SECONDS,
  });

  if (lockErr) {
    return {
      status: 503,
      body: {
        error:
          'يلزم تنفيذ ملف التحديث الأمني supabase_security_patch.sql (أو supabase_setup.sql) في Supabase SQL Editor لتفعيل القفل الذري للتهيئة قبل إنشاء مدير النظام الأول.',
      },
    };
  }

  const lockRow = Array.isArray(lockData) ? lockData[0] : lockData;
  const acquired =
    typeof lockRow === 'boolean'
      ? lockRow
      : Boolean(lockRow && typeof lockRow === 'object' && (lockRow as Record<string, unknown>).acquired === true);
  const lockToken =
    lockRow && typeof lockRow === 'object' && typeof (lockRow as Record<string, unknown>).lock_token === 'string'
      ? String((lockRow as Record<string, unknown>).lock_token)
      : null;
  const lockReason =
    lockRow && typeof lockRow === 'object' && typeof (lockRow as Record<string, unknown>).reason === 'string'
      ? String((lockRow as Record<string, unknown>).reason)
      : '';

  if (!acquired) {
    if (lockReason === 'in_progress') {
      return {
        status: 409,
        body: {
          error:
            'عملية تهيئة مدير النظام قيد التنفيذ حالياً من طلب آخر. في حال انقطاع الاتصال، يرجى الانتظار دقيقتين ثم المحاولة مجدداً.',
        },
      };
    }
    return {
      status: 410,
      body: { error: 'تمت تهيئة مدير النظام الأول مسبقاً وتم تعطيل هذه الصفحة نهائياً.' },
    };
  }

  const releaseLock = async () => {
    if (lockToken) {
      await adminClient.rpc('release_admin_bootstrap_lock', { p_lock_token: lockToken });
    }
  };

  let createdUserId: string | null = null;
  try {
    const authEmail = phoneToAuthEmailServer(normalizedPhone);
    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      email: authEmail,
      password,
      email_confirm: true,
      user_metadata: {
        username: normalizedPhone,
        full_name: fullName,
        phone: normalizedPhone,
        auth_channel: 'phone_password',
      },
      app_metadata: {
        role: 'admin',
        account_status: 'approved',
        provisioned_by_admin: true,
      },
    });

    if (createErr || !created?.user) {
      await releaseLock();
      const msg = createErr?.message?.toLowerCase() || '';
      if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
        return { status: 409, body: { error: 'رقم الجوال هذا مسجل بالفعل في النظام.' } };
      }
      return {
        status: 400,
        body: { error: createErr?.message || 'تعذّر إنشاء حساب المدير الأول.' },
      };
    }

    createdUserId = created.user.id;
    const nowIso = new Date().toISOString();
    const { data: savedProfile, error: upsertErr } = await adminClient
      .from('profiles')
      .upsert(
        {
          id: created.user.id,
          username: normalizedPhone,
          email: authEmail,
          full_name: fullName,
          phone: normalizedPhone,
          role: 'admin',
          account_status: 'approved',
          is_active: true,
          approved_at: nowIso,
          status_reason: 'Initial administrator initialized securely',
          must_change_password: false,
        },
        { onConflict: 'id' }
      )
      .select(PROFILE_SELECT_FIELDS)
      .single();

    if (upsertErr) {
      await adminClient.auth.admin.deleteUser(created.user.id);
      await releaseLock();
      return { status: 500, body: { error: `تعذّر حفظ ملف المدير: ${upsertErr.message}` } };
    }

    if (lockToken) {
      await adminClient.rpc('finalize_admin_bootstrap_lock', {
        p_admin_id: created.user.id,
        p_lock_token: lockToken,
      });
    }

    await logAdminActivity(
      adminClient,
      { id: created.user.id, full_name: fullName, username: normalizedPhone, role: 'admin' },
      'user_manage',
      'profiles',
      created.user.id,
      `تهيئة أول مدير للنظام وإغلاق نقطة الإعداد الأولي: ${fullName} (${normalizedPhone})`,
      { phone: normalizedPhone, role: 'admin', bootstrap_locked: true }
    );

    return {
      status: 201,
      body: {
        initialized: true,
        phone: normalizedPhone,
        username: normalizedPhone,
        user: savedProfile ?? {
          id: created.user.id,
          username: normalizedPhone,
          email: authEmail,
          full_name: fullName,
          phone: normalizedPhone,
          role: 'admin',
          account_status: 'approved',
          is_active: true,
          must_change_password: false,
        },
        message:
          'تمت تهيئة حساب مدير النظام الأول بنجاح وتم تعطيل صفحة الإعداد الأولي نهائياً. يمكنك تسجيل الدخول الآن.',
      },
    };
  } catch (err) {
    if (createdUserId) {
      await adminClient.auth.admin.deleteUser(createdUserId).catch(() => {});
    }
    await releaseLock().catch(() => {});
    return {
      status: 500,
      body: {
        error:
          err instanceof Error
            ? `حدث خطأ غير متوقع أثناء تهيئة المدير: ${err.message}`
            : 'حدث خطأ غير متوقع أثناء تهيئة المدير.',
      },
    };
  }
}

// ============================================================================
// Authenticated Request Guard (Enforces Approval, Password-Change & Role)
// ============================================================================

export async function authenticateRequest(
  authHeader: string | string[] | undefined,
  allowedRoles: ServerUserRole[],
  options: { allowMustChangePassword?: boolean } = {}
): Promise<{ adminClient: SupabaseClient; actor: ServerProfile } | { failure: ApiResult }> {
  const token = extractBearerToken(authHeader);
  if (!token) {
    return {
      failure: {
        status: 401,
        body: { error: 'يلزم تسجيل الدخول للوصول إلى هذه الخدمة.' },
      },
    };
  }

  const adminClient = createSupabaseAdminClient();
  if (!adminClient) {
    return {
      failure: {
        status: 503,
        body: {
          error:
            'إعدادات Supabase Server غير مكتملة. يرجى إضافة SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY في متغيرات البيئة.',
        },
      },
    };
  }

  const { data: userData, error: userErr } = await adminClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    return {
      failure: {
        status: 401,
        body: { error: 'انتهت صلاحية الجلسة أو رمز التحقق غير صالح.' },
      },
    };
  }

  const { data: profile, error: profileErr } = await adminClient
    .from('profiles')
    .select(PROFILE_SELECT_FIELDS)
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profileErr || !profile) {
    return {
      failure: {
        status: 403,
        body: { error: 'لم يتم العثور على ملف صلاحيات المستخدم في قاعدة البيانات.' },
      },
    };
  }

  const appMetaScope =
    userData.user.app_metadata && typeof userData.user.app_metadata === 'object'
      ? (userData.user.app_metadata as Record<string, unknown>).supervisor_scope
      : undefined;

  const typedProfile: ServerProfile = {
    ...(profile as Omit<ServerProfile, 'role' | 'supervisor_scope'>),
    role: normalizeServerRole((profile as Record<string, unknown>).role),
    supervisor_scope: normalizeServerSupervisorScope(
      appMetaScope ?? (profile as Record<string, unknown>).supervisor_scope
    ),
  };

  // Immediate JWT revocation enforcement: reject access tokens issued before sessions_revoked_at
  if (typedProfile.sessions_revoked_at) {
    const revokedMs = Date.parse(typedProfile.sessions_revoked_at);
    if (!Number.isNaN(revokedMs)) {
      const revokedEpoch = Math.ceil(revokedMs / 1000);
      const tokenIat = decodeJwtIssuedAt(token);
      if (tokenIat === null || tokenIat < revokedEpoch) {
        return {
          failure: {
            status: 401,
            body: {
              error:
                'تم إنهاء هذه الجلسة من قِبل مدير النظام. يرجى تسجيل الدخول مجدداً للمتابعة.',
              code: 'SESSION_REVOKED',
            },
          },
        };
      }
    }
  }

  if (typedProfile.account_status !== 'approved' || !typedProfile.is_active) {
    const statusMsg =
      typedProfile.account_status === 'pending'
        ? 'حسابك ما زال بانتظار موافقة مدير النظام.'
        : typedProfile.account_status === 'rejected'
          ? 'تم رفض طلب تسجيل هذا الحساب.'
          : typedProfile.account_status === 'deactivated'
            ? 'هذا الحساب غير مفعّل حالياً. يرجى التواصل مع مدير النظام.'
            : 'هذا الحساب معلّق حالياً. يرجى التواصل مع مدير النظام.';
    return {
      failure: {
        status: 403,
        body: { error: statusMsg },
      },
    };
  }

  // Backend enforcement of mandatory password change (not just UI!)
  if (typedProfile.must_change_password && !options.allowMustChangePassword) {
    return {
      failure: {
        status: 403,
        body: {
          error: 'يجب تعيين كلمة مرور شخصية جديدة قبل تنفيذ أي عملية في النظام.',
          code: 'PASSWORD_CHANGE_REQUIRED',
        },
      },
    };
  }

  if (!allowedRoles.includes(typedProfile.role)) {
    return {
      failure: {
        status: 403,
        body: { error: 'ليست لديك الصلاحية الكافية لتنفيذ هذا الإجراء.' },
      },
    };
  }

  return { adminClient, actor: typedProfile };
}

// ============================================================================
// Personal Account Self-Update & Server-Enforced Password Change
// ============================================================================

async function verifyUserCurrentPassword(
  actor: ServerProfile,
  currentPassword: string
): Promise<{ ok: boolean; error?: string; serviceUnavailable?: boolean }> {
  const verifyClient = createSupabaseAnonVerifyClient();
  if (!verifyClient) {
    return {
      ok: false,
      serviceUnavailable: true,
      error: 'إعدادات التحقق من كلمة المرور غير مكتملة على الخادم (VITE_SUPABASE_ANON_KEY).',
    };
  }

  const emailsToTry = Array.from(
    new Set(
      [
        actor.email || '',
        actor.phone ? phoneToAuthEmailServer(actor.phone) : '',
        actor.username && !actor.username.startsWith('+')
          ? identifierToAuthEmail(actor.username)
          : '',
      ].filter(Boolean)
    )
  );

  for (const email of emailsToTry) {
    const { data, error } = await verifyClient.auth.signInWithPassword({
      email,
      password: currentPassword,
    });
    if (!error && data.user?.id === actor.id) {
      return { ok: true };
    }
  }

  if (actor.phone && isValidBahrainPhoneServer(actor.phone)) {
    const { data, error } = await verifyClient.auth.signInWithPassword({
      phone: actor.phone,
      password: currentPassword,
    });
    if (!error && data.user?.id === actor.id) {
      return { ok: true };
    }
  }

  return { ok: false, error: 'كلمة المرور الحالية غير صحيحة.' };
}

/**
 * Authenticated endpoint (/api/account/admin-contact).
 * Returns ONLY active approved administrators' and supervisors' display names, roles, and WhatsApp phones
 * so authenticated users can message the system administrator or fund supervisor via WhatsApp
 * without weakening profiles RLS.
 */
export async function handleGetAdminContact(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor', 'member', 'viewer']);
  if ('failure' in auth) return auth.failure;

  const { data, error } = await auth.adminClient
    .from('profiles')
    .select('id, role, full_name, phone')
    .in('role', ['admin', 'supervisor'])
    .eq('account_status', 'approved')
    .eq('is_active', true)
    .neq('phone', '')
    .order('created_at', { ascending: true })
    .limit(12);

  if (error) {
    return {
      status: 500,
      body: { error: 'تعذّر جلب بيانات التواصل مع الإدارة.' },
    };
  }

  const supervisorRows = (data ?? []).filter(
    (row) => row && row.id !== auth.actor.id && row.role === 'supervisor'
  );
  const supervisorScopeById = new Map<string, ServerSupervisorScope>();
  if (supervisorRows.length > 0) {
    await Promise.all(
      supervisorRows.map(async (row) => {
        try {
          const { data: userRes } = await auth.adminClient.auth.admin.getUserById(String(row.id));
          const metaScope =
            userRes?.user?.app_metadata &&
            typeof userRes.user.app_metadata === 'object'
              ? (userRes.user.app_metadata as Record<string, unknown>).supervisor_scope
              : undefined;
          supervisorScopeById.set(String(row.id), normalizeServerSupervisorScope(metaScope));
        } catch {
          supervisorScopeById.set(String(row.id), 'both');
        }
      })
    );
  }

  const seenPhones = new Set<string>();
  const contacts: Array<{
    role: 'admin' | 'supervisor';
    name: string;
    phone: string;
    supervisorScope?: ServerSupervisorScope;
  }> = [];

  for (const row of data ?? []) {
    if (!row || row.id === auth.actor.id) continue;
    const role = row.role === 'admin' ? 'admin' : row.role === 'supervisor' ? 'supervisor' : null;
    if (!role) continue;
    const rawPhone = typeof row.phone === 'string' ? row.phone : '';
    const normalizedPhone = normalizeBahrainPhoneServer(rawPhone) || normalizePhoneText(rawPhone);
    const digits = normalizedPhone.replace(/\D/g, '');
    if (digits.length < 7 || seenPhones.has(digits)) continue;
    seenPhones.add(digits);
    const defaultLabel = role === 'admin' ? 'مدير النظام' : 'مشرف الصندوق';
    const name = sanitizeText(row.full_name, 80) || defaultLabel;
    if (role === 'supervisor') {
      const supervisorScope = supervisorScopeById.get(String(row.id)) ?? 'both';
      contacts.push({ role, name, phone: normalizedPhone, supervisorScope });
    } else {
      contacts.push({ role, name, phone: normalizedPhone });
    }
  }

  // Sort admins first, then monthly supervisors, then both-funds supervisors, then ramadan supervisors
  const scopeSortOrder: Record<ServerSupervisorScope, number> = {
    monthly: 1,
    both: 2,
    ramadan: 3,
  };
  contacts.sort((a, b) => {
    if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
    if (a.role === 'supervisor' && b.role === 'supervisor') {
      return (
        scopeSortOrder[a.supervisorScope ?? 'both'] -
        scopeSortOrder[b.supervisorScope ?? 'both']
      );
    }
    return 0;
  });

  const primaryAdmin = contacts.find((c) => c.role === 'admin') || null;
  const primarySupervisor = contacts.find((c) => c.role === 'supervisor') || null;

  return {
    status: 200,
    body: {
      adminName: primaryAdmin?.name || 'مدير النظام',
      adminPhone: primaryAdmin?.phone || '',
      supervisorName: primarySupervisor?.name || '',
      supervisorPhone: primarySupervisor?.phone || '',
      contacts,
    },
  };
}

function getCurrentMonthKeyServer(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function phoneDigits(raw: unknown): string {
  const norm = normalizeBahrainPhoneServer(raw) || normalizePhoneText(raw);
  return norm.replace(/\D/g, '');
}

function normalizeArabicNameKey(raw: unknown): string {
  return sanitizeText(raw, 80).replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Authenticated endpoint (/api/account/family-directory).
 * Returns ONLY non-financial subscriber directory fields (id, name, relation, phone, isActive, managementRole)
 * so approved family members ('member' role) can browse all subscribers in the fund
 * WITHOUT exposing monthly_amount, start_month, notes, or any payment records, and without weakening RLS.
 */
export async function handleGetFamilyDirectory(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor', 'member', 'viewer']);
  if ('failure' in auth) return auth.failure;

  const [membersRes, mgmtRes] = await Promise.all([
    auth.adminClient
      .from('family_members')
      .select('id, name, relation, phone, is_active')
      .order('name', { ascending: true }),
    auth.adminClient
      .from('profiles')
      .select('role, phone, linked_member_id')
      .in('role', ['admin', 'supervisor'])
      .eq('account_status', 'approved')
      .eq('is_active', true)
      .limit(50),
  ]);

  if (membersRes.error) {
    return {
      status: 500,
      body: { error: 'تعذّر جلب قائمة المشتركين.' },
    };
  }

  const rawMembers = membersRes.data ?? [];
  const memberIdSet = new Set<string>();
  const memberIdByPhone = new Map<string, string>();

  for (const row of rawMembers) {
    if (!row || typeof row.id !== 'string') continue;
    memberIdSet.add(row.id);
    const digits = phoneDigits(row.phone);
    if (digits.length >= 7 && !memberIdByPhone.has(digits)) {
      memberIdByPhone.set(digits, row.id);
    }
  }

  const roleByMemberId = new Map<string, 'admin' | 'supervisor'>();
  for (const prof of mgmtRes.data ?? []) {
    if (!prof || (prof.role !== 'admin' && prof.role !== 'supervisor')) continue;
    const role: 'admin' | 'supervisor' = prof.role === 'admin' ? 'admin' : 'supervisor';
    let matchedId: string | undefined;
    if (typeof prof.linked_member_id === 'string' && memberIdSet.has(prof.linked_member_id)) {
      matchedId = prof.linked_member_id;
    } else {
      const pDigits = phoneDigits(prof.phone);
      if (pDigits.length >= 7) {
        matchedId = memberIdByPhone.get(pDigits);
      }
    }
    if (matchedId && (!roleByMemberId.has(matchedId) || role === 'admin')) {
      roleByMemberId.set(matchedId, role);
    }
  }

  const directory = rawMembers
    .filter((row) => row && typeof row.id === 'string')
    .map((row) => {
      const id = String(row.id);
      const rawPhone = typeof row.phone === 'string' ? row.phone : '';
      const normalizedPhone = normalizeBahrainPhoneServer(rawPhone) || normalizePhoneText(rawPhone);
      const managementRole = roleByMemberId.get(id);
      return {
        id,
        name: sanitizeText(row.name, 80) || 'مشترك',
        relation: sanitizeText(row.relation, 60),
        phone: normalizedPhone,
        isActive: Boolean(row.is_active),
        ...(managementRole ? { managementRole } : {}),
      };
    });

  return {
    status: 200,
    body: { directory },
  };
}

/**
 * Returns active approved admin and supervisor accounts with their linked_member_id
 * so Monthly, Period, Individual, and Detailed reports can identify and include them as subscribers.
 * Restricted strictly to roles with full-fund visibility (admin, supervisor, viewer); never exposed to 'member'.
 */
export async function handleGetManagementSubscribers(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor', 'viewer']);
  if ('failure' in auth) return auth.failure;

  const { data, error } = await auth.adminClient
    .from('profiles')
    .select('id, role, full_name, phone, linked_member_id')
    .in('role', ['admin', 'supervisor'])
    .eq('account_status', 'approved')
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(50);

  if (error) {
    return {
      status: 500,
      body: { error: 'تعذّر جلب قائمة مدير النظام ومشرف الصندوق.' },
    };
  }

  const subscribers = (data ?? [])
    .filter((row) => row && (row.role === 'admin' || row.role === 'supervisor'))
    .map((row) => {
      const role = row.role === 'admin' ? 'admin' : 'supervisor';
      const rawPhone = typeof row.phone === 'string' ? row.phone : '';
      const normalizedPhone = normalizeBahrainPhoneServer(rawPhone) || normalizePhoneText(rawPhone);
      return {
        profileId: String(row.id),
        fullName:
          sanitizeText(row.full_name, 80) ||
          (role === 'admin' ? 'مدير النظام' : 'مشرف الصندوق'),
        phone: normalizedPhone,
        role,
        linkedMemberId:
          typeof row.linked_member_id === 'string' && UUID_RE.test(row.linked_member_id)
            ? row.linked_member_id
            : null,
      };
    })
    .sort((a, b) => {
      if (a.role === b.role) return 0;
      return a.role === 'admin' ? -1 : 1;
    });

  return {
    status: 200,
    body: { subscribers },
  };
}

/**
 * Enrolls active approved admin & supervisor accounts as subscribing family_members
 * (or links them to an existing matching family_members record) so they automatically appear in
 * Monthly, Period, Individual, and Detailed reports as subscribing members.
 */
export async function handleEnrollManagementSubscribers(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor']);
  if ('failure' in auth) return auth.failure;
  if (!hasServerFundSupervision(auth.actor, 'monthly')) {
    return {
      status: 403,
      body: {
        error:
          'صلاحية الإشراف الخاصة بك مخصصة لصندوق الجمع لشهر رمضان فقط ولا تشمل تعديل سجلات صندوق الجمع الشهري.',
      },
    };
  }

  const requestedIds = Array.isArray(body.profileIds)
    ? body.profileIds
        .filter((id): id is string => typeof id === 'string' && UUID_RE.test(id.trim()))
        .map((id) => id.trim())
    : null;

  const linkMapRaw =
    body.linkMap && typeof body.linkMap === 'object' && !Array.isArray(body.linkMap)
      ? (body.linkMap as Record<string, unknown>)
      : {};

  const [{ data: profilesData, error: profErr }, { data: membersData, error: memErr }] =
    await Promise.all([
      auth.adminClient
        .from('profiles')
        .select('id, role, full_name, phone, linked_member_id')
        .in('role', ['admin', 'supervisor'])
        .eq('account_status', 'approved')
        .eq('is_active', true)
        .order('created_at', { ascending: true })
        .limit(50),
      auth.adminClient
        .from('family_members')
        .select('id, name, phone, monthly_amount, start_month, is_active'),
    ]);

  if (profErr || memErr) {
    return {
      status: 500,
      body: { error: 'تعذّر قراءة بيانات الحسابات أو أفراد العائلة.' },
    };
  }

  const allMembers = membersData ?? [];
  const memberById = new Map<string, (typeof allMembers)[number]>();
  const memberByPhone = new Map<string, (typeof allMembers)[number]>();
  const memberByName = new Map<string, (typeof allMembers)[number]>();

  const amountFreq = new Map<number, number>();
  let earliestStart = '';

  for (const m of allMembers) {
    const mid = String(m.id);
    memberById.set(mid, m);
    const digits = phoneDigits(m.phone);
    if (digits.length >= 7 && !memberByPhone.has(digits)) {
      memberByPhone.set(digits, m);
    }
    const nameKey = normalizeArabicNameKey(m.name);
    if (nameKey && !memberByName.has(nameKey)) {
      memberByName.set(nameKey, m);
    }
    if (m.is_active) {
      const amt = clampAmount(m.monthly_amount);
      if (amt > 0) {
        amountFreq.set(amt, (amountFreq.get(amt) ?? 0) + 1);
      }
      if (typeof m.start_month === 'string' && MONTH_KEY_RE.test(m.start_month)) {
        if (!earliestStart || m.start_month < earliestStart) {
          earliestStart = m.start_month;
        }
      }
    }
  }

  let defaultAmount = 0;
  let bestCount = 0;
  for (const [amt, count] of amountFreq.entries()) {
    if (count > bestCount) {
      bestCount = count;
      defaultAmount = amt;
    }
  }

  const hasExplicitAmount =
    body.monthlyAmount !== undefined &&
    body.monthlyAmount !== null &&
    String(body.monthlyAmount).trim() !== '';
  const monthlyAmount = hasExplicitAmount ? clampAmount(body.monthlyAmount) : defaultAmount;

  const rawStartMonth = typeof body.startMonth === 'string' ? body.startMonth.trim() : '';
  const startMonth = MONTH_KEY_RE.test(rawStartMonth)
    ? rawStartMonth
    : earliestStart || getCurrentMonthKeyServer();

  const targetProfiles = (profilesData ?? []).filter((p) => {
    if (!p || (p.role !== 'admin' && p.role !== 'supervisor')) return false;
    if (requestedIds && requestedIds.length > 0 && !requestedIds.includes(String(p.id))) {
      return false;
    }
    return true;
  });

  let createdCount = 0;
  let linkedCount = 0;
  let alreadyEnrolledCount = 0;
  const enrolledNames: string[] = [];

  for (const prof of targetProfiles) {
    const pid = String(prof.id);
    const role: 'admin' | 'supervisor' = prof.role === 'admin' ? 'admin' : 'supervisor';
    const roleLabel = role === 'admin' ? 'مدير النظام' : 'مشرف الصندوق';
    const displayName = sanitizeText(prof.full_name, 80) || roleLabel;
    const rawPhone = typeof prof.phone === 'string' ? prof.phone : '';
    const normalizedPhone = normalizeBahrainPhoneServer(rawPhone) || normalizePhoneText(rawPhone);

    // 1) Already linked to a valid family_members row
    if (typeof prof.linked_member_id === 'string' && memberById.has(prof.linked_member_id)) {
      alreadyEnrolledCount += 1;
      continue;
    }

    // 2) Explicitly mapped to an existing member row
    const explicitMemberId =
      typeof linkMapRaw[pid] === 'string' && UUID_RE.test(String(linkMapRaw[pid]).trim())
        ? String(linkMapRaw[pid]).trim()
        : '';

    let matchedMember =
      (explicitMemberId ? memberById.get(explicitMemberId) : undefined) ||
      (phoneDigits(normalizedPhone).length >= 7
        ? memberByPhone.get(phoneDigits(normalizedPhone))
        : undefined) ||
      memberByName.get(normalizeArabicNameKey(displayName));

    if (matchedMember) {
      const { error: linkErr } = await auth.adminClient
        .from('profiles')
        .update({ linked_member_id: matchedMember.id })
        .eq('id', pid);
      if (!linkErr) {
        linkedCount += 1;
        enrolledNames.push(`${displayName} (${roleLabel})`);
      }
      continue;
    }

    // 3) Create a new subscribing family_members record and link it
    const { data: insertedMember, error: insertErr } = await auth.adminClient
      .from('family_members')
      .insert({
        name: displayName,
        phone: normalizedPhone,
        relation: roleLabel,
        monthly_amount: monthlyAmount,
        start_month: startMonth,
        is_active: true,
        created_by: auth.actor.id,
        updated_by: auth.actor.id,
      })
      .select('id, name, phone, monthly_amount, start_month, is_active')
      .single();

    if (insertErr || !insertedMember) {
      continue;
    }

    memberById.set(String(insertedMember.id), insertedMember);
    const insDigits = phoneDigits(insertedMember.phone);
    if (insDigits.length >= 7) {
      memberByPhone.set(insDigits, insertedMember);
    }
    memberByName.set(normalizeArabicNameKey(insertedMember.name), insertedMember);

    await auth.adminClient
      .from('profiles')
      .update({ linked_member_id: insertedMember.id })
      .eq('id', pid);

    createdCount += 1;
    enrolledNames.push(`${displayName} (${roleLabel})`);
  }

  if (createdCount > 0 || linkedCount > 0) {
    await logAdminActivity(
      auth.adminClient,
      auth.actor,
      'user_manage',
      'family_members',
      null,
      `إدراج وربط الإدارة كأعضاء مشتركين في التقارير: ${enrolledNames.join('، ')}`,
      { createdCount, linkedCount, alreadyEnrolledCount, monthlyAmount, startMonth }
    );
  }

  const refreshed = await handleGetManagementSubscribers(authHeader);
  const refreshedList =
    refreshed.status === 200 && Array.isArray(refreshed.body.subscribers)
      ? refreshed.body.subscribers
      : [];

  return {
    status: 200,
    body: {
      createdCount,
      linkedCount,
      alreadyEnrolledCount,
      subscribers: refreshedList,
    },
  };
}

// ============================================================================
// Ramadan Monthly Collection Fund ("صندوق الجمع لشهر رمضان" — 10 BHD/month default)
// Supports per-subscriber enrollment (isEnrolled) and custom monthly amounts.
// Uses public.ramadan_payments & public.ramadan_member_settings when available,
// with automatic durable fallback on public.activity_logs so live deployments
// work immediately with zero manual SQL migration required.
// ============================================================================

const RAMADAN_DEFAULT_AMOUNT_SERVER = 10;

interface ServerRamadanMemberSetting {
  memberId: string;
  isEnrolled: boolean;
  monthlyAmount: number;
  updatedBy: string | null;
  updatedAt?: string;
}

interface ServerRamadanPayment {
  id: string;
  memberId: string;
  monthKey: string;
  expectedAmount: number;
  paidAmount: number;
  status: 'paid' | 'partial' | 'unpaid';
  paidDate: string;
  note: string;
  lastRemindedAt: string | null;
  recordedBy: string | null;
  updatedBy: string | null;
  createdAt?: string;
  updatedAt?: string;
}

function isMissingRamadanSchemaError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    ((msg.includes('ramadan_payments') || msg.includes('ramadan_member_settings') || msg.includes('month_key')) &&
      (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find')))
  );
}

function computeServerPaymentStatus(
  paidAmount: number,
  expectedAmount: number
): 'paid' | 'partial' | 'unpaid' {
  if (expectedAmount <= 0) return 'paid';
  if (paidAmount >= expectedAmount) return 'paid';
  if (paidAmount > 0) return 'partial';
  return 'unpaid';
}

function mapRamadanSettingTableRow(row: Record<string, unknown>): ServerRamadanMemberSetting {
  const rawAmount = Number(row.monthly_amount ?? RAMADAN_DEFAULT_AMOUNT_SERVER);
  return {
    memberId: String(row.member_id),
    isEnrolled: row.is_enrolled !== false,
    monthlyAmount:
      Number.isFinite(rawAmount) && rawAmount >= 0 ? rawAmount : RAMADAN_DEFAULT_AMOUNT_SERVER,
    updatedBy: typeof row.updated_by === 'string' ? row.updated_by : null,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

function mapActivityLogToRamadanSetting(
  row: Record<string, unknown>
): ServerRamadanMemberSetting | null {
  const meta =
    row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : null;
  if (!meta) return null;
  const memberId = typeof meta.memberId === 'string' ? meta.memberId : '';
  if (!UUID_RE.test(memberId)) return null;
  const rawAmount = Number(meta.monthlyAmount ?? RAMADAN_DEFAULT_AMOUNT_SERVER);
  return {
    memberId,
    isEnrolled: meta.isEnrolled !== false,
    monthlyAmount:
      Number.isFinite(rawAmount) && rawAmount >= 0 ? rawAmount : RAMADAN_DEFAULT_AMOUNT_SERVER,
    updatedBy: typeof meta.updatedBy === 'string' ? meta.updatedBy : null,
    updatedAt:
      typeof meta.updatedAt === 'string'
        ? meta.updatedAt
        : typeof row.created_at === 'string'
          ? row.created_at
          : undefined,
  };
}

function mapRamadanTableRow(row: Record<string, unknown>): ServerRamadanPayment | null {
  const memberId = String(row.member_id || '');
  const monthKey = typeof row.month_key === 'string' ? row.month_key.trim() : '';
  if (!UUID_RE.test(memberId) || !MONTH_KEY_RE.test(monthKey)) return null;
  const expectedAmount = Number(row.expected_amount ?? RAMADAN_DEFAULT_AMOUNT_SERVER);
  const paidAmount = Number(row.paid_amount ?? 0);
  const statusRaw = String(row.status || '');
  const status: 'paid' | 'partial' | 'unpaid' =
    statusRaw === 'paid' || statusRaw === 'partial' || statusRaw === 'unpaid'
      ? statusRaw
      : computeServerPaymentStatus(paidAmount, expectedAmount);
  return {
    id: String(row.id),
    memberId,
    monthKey,
    expectedAmount: Number.isFinite(expectedAmount) ? expectedAmount : RAMADAN_DEFAULT_AMOUNT_SERVER,
    paidAmount: Number.isFinite(paidAmount) ? paidAmount : 0,
    status,
    paidDate: typeof row.paid_date === 'string' ? row.paid_date : '',
    note: typeof row.note === 'string' ? row.note : '',
    lastRemindedAt: typeof row.last_reminded_at === 'string' ? row.last_reminded_at : null,
    recordedBy: typeof row.recorded_by === 'string' ? row.recorded_by : null,
    updatedBy: typeof row.updated_by === 'string' ? row.updated_by : null,
    createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

function mapActivityLogToRamadanPayment(row: Record<string, unknown>): ServerRamadanPayment | null {
  const meta =
    row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : null;
  if (!meta) return null;
  const memberId = typeof meta.memberId === 'string' ? meta.memberId : '';
  const monthKey = typeof meta.monthKey === 'string' ? meta.monthKey.trim() : '';
  if (!UUID_RE.test(memberId) || !MONTH_KEY_RE.test(monthKey)) {
    return null;
  }
  const expectedAmount = Number(meta.expectedAmount ?? RAMADAN_DEFAULT_AMOUNT_SERVER);
  const paidAmount = Number(meta.paidAmount ?? 0);
  const statusRaw = String(meta.status || '');
  const status: 'paid' | 'partial' | 'unpaid' =
    statusRaw === 'paid' || statusRaw === 'partial' || statusRaw === 'unpaid'
      ? statusRaw
      : computeServerPaymentStatus(paidAmount, expectedAmount);

  return {
    id: String(row.id),
    memberId,
    monthKey,
    expectedAmount: Number.isFinite(expectedAmount) ? expectedAmount : RAMADAN_DEFAULT_AMOUNT_SERVER,
    paidAmount: Number.isFinite(paidAmount) ? paidAmount : 0,
    status,
    paidDate: typeof meta.paidDate === 'string' ? meta.paidDate : '',
    note: typeof meta.note === 'string' ? meta.note : '',
    lastRemindedAt: typeof meta.lastRemindedAt === 'string' ? meta.lastRemindedAt : null,
    recordedBy: typeof meta.recordedBy === 'string' ? meta.recordedBy : null,
    updatedBy: typeof meta.updatedBy === 'string' ? meta.updatedBy : null,
    createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
    updatedAt:
      typeof meta.updatedAt === 'string'
        ? meta.updatedAt
        : typeof row.created_at === 'string'
          ? row.created_at
          : undefined,
  };
}

async function listRamadanMemberSettingsInternal(
  adminClient: SupabaseClient,
  isMemberOnly: boolean,
  linkedMemberId: string | null
): Promise<ServerRamadanMemberSetting[]> {
  let settingsQuery = adminClient.from('ramadan_member_settings').select('*');
  if (isMemberOnly && linkedMemberId) {
    settingsQuery = settingsQuery.eq('member_id', linkedMemberId);
  }
  const { data: tableRows, error: tableErr } = await settingsQuery;
  if (!tableErr) {
    return (tableRows ?? []).map((r) => mapRamadanSettingTableRow(r as Record<string, unknown>));
  }
  if (!isMissingRamadanSchemaError(tableErr)) {
    return [];
  }

  // Fallback on activity_logs (entity_type = 'ramadan_member_setting')
  const { data: logRows, error: logErr } = await adminClient
    .from('activity_logs')
    .select('id, entity_id, metadata, created_at')
    .eq('entity_type', 'ramadan_member_setting')
    .order('created_at', { ascending: false })
    .limit(5000);

  if (logErr) return [];

  const latestByMember = new Map<string, ServerRamadanMemberSetting>();
  for (const row of logRows ?? []) {
    const parsed = mapActivityLogToRamadanSetting(row as Record<string, unknown>);
    if (!parsed) continue;
    if (isMemberOnly && linkedMemberId && parsed.memberId !== linkedMemberId) {
      continue;
    }
    if (!latestByMember.has(parsed.memberId)) {
      latestByMember.set(parsed.memberId, parsed);
    }
  }
  return Array.from(latestByMember.values());
}

async function upsertRamadanMemberSettingInternal(
  adminClient: SupabaseClient,
  actor: { id: string | null; full_name: string; username: string; role: string },
  item: { memberId: string; memberName: string; isEnrolled: boolean; monthlyAmount: number }
): Promise<ServerRamadanMemberSetting> {
  const nowIso = new Date().toISOString();
  const roundedAmount = Math.round(item.monthlyAmount * 1000) / 1000;
  const summaryText = item.isEnrolled
    ? `تحديث اشتراك صندوق شهر رمضان: ${item.memberName} (مشترك · ${roundedAmount} د.ب شهرياً)`
    : `استبعاد ${item.memberName} من صندوق الجمع لشهر رمضان`;

  const metadata = {
    memberId: item.memberId,
    isEnrolled: item.isEnrolled,
    monthlyAmount: roundedAmount,
    updatedBy: actor.id,
    updatedAt: nowIso,
  };

  const { data: upserted, error: upsertErr } = await adminClient
    .from('ramadan_member_settings')
    .upsert(
      {
        member_id: item.memberId,
        is_enrolled: item.isEnrolled,
        monthly_amount: roundedAmount,
        updated_by: actor.id,
        updated_at: nowIso,
      },
      { onConflict: 'member_id' }
    )
    .select('*')
    .single();

  if (!upsertErr && upserted) {
    await logAdminActivity(
      adminClient,
      actor,
      'update',
      'ramadan_member_setting',
      item.memberId,
      summaryText,
      metadata
    );
    return mapRamadanSettingTableRow(upserted as Record<string, unknown>);
  }

  if (upsertErr && !isMissingRamadanSchemaError(upsertErr)) {
    throw new Error(`تعذّر حفظ إعدادات مشترك رمضان: ${upsertErr.message}`);
  }

  // Fallback durable persistence on activity_logs
  const { error: logErr } = await adminClient.from('activity_logs').insert({
    actor_id: actor.id,
    actor_name: actor.full_name || actor.username || 'مدير النظام',
    actor_role: actor.role,
    action: 'update',
    entity_type: 'ramadan_member_setting',
    entity_id: item.memberId,
    summary: summaryText,
    metadata,
  });

  if (logErr) {
    throw new Error(`تعذّر حفظ إعدادات مشترك رمضان: ${logErr.message}`);
  }

  return {
    memberId: item.memberId,
    isEnrolled: item.isEnrolled,
    monthlyAmount: roundedAmount,
    updatedBy: actor.id,
    updatedAt: nowIso,
  };
}

export async function handleListRamadanPayments(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor', 'viewer', 'member']);
  if ('failure' in auth) return auth.failure;

  const isMemberOnly = auth.actor.role === 'member';
  const linkedMemberId =
    typeof auth.actor.linked_member_id === 'string' && UUID_RE.test(auth.actor.linked_member_id)
      ? auth.actor.linked_member_id
      : null;

  if (isMemberOnly && !linkedMemberId) {
    return { status: 200, body: { payments: [], memberSettings: [] } };
  }

  const memberSettingsPromise = listRamadanMemberSettingsInternal(
    auth.adminClient,
    isMemberOnly,
    linkedMemberId
  );

  // Primary table lookup (ramadan_payments with month_key)
  let query = auth.adminClient
    .from('ramadan_payments')
    .select('*')
    .order('month_key', { ascending: false })
    .order('updated_at', { ascending: false });

  if (isMemberOnly && linkedMemberId) {
    query = query.eq('member_id', linkedMemberId);
  }

  const [{ data: tableRows, error: tableErr }, memberSettings] = await Promise.all([
    query,
    memberSettingsPromise,
  ]);

  if (!tableErr) {
    const payments = (tableRows ?? [])
      .map((r) => mapRamadanTableRow(r as Record<string, unknown>))
      .filter((p): p is ServerRamadanPayment => p !== null);
    return { status: 200, body: { payments, memberSettings } };
  }

  if (!isMissingRamadanSchemaError(tableErr)) {
    return {
      status: 500,
      body: { error: `تعذّر تحميل سجل صندوق شهر رمضان: ${tableErr.message}` },
    };
  }

  // Automatic durable fallback on public.activity_logs (entity_type = 'ramadan_payment')
  const { data: logRows, error: logErr } = await auth.adminClient
    .from('activity_logs')
    .select('id, entity_id, metadata, created_at')
    .eq('entity_type', 'ramadan_payment')
    .order('created_at', { ascending: false })
    .limit(5000);

  if (logErr) {
    return {
      status: 500,
      body: { error: `تعذّر تحميل سجل صندوق شهر رمضان: ${logErr.message}` },
    };
  }

  const latestByKey = new Map<string, ServerRamadanPayment>();
  for (const row of logRows ?? []) {
    const parsed = mapActivityLogToRamadanPayment(row as Record<string, unknown>);
    if (!parsed) continue;
    if (isMemberOnly && linkedMemberId && parsed.memberId !== linkedMemberId) {
      continue;
    }
    const key = `${parsed.memberId}_${parsed.monthKey}`;
    if (!latestByKey.has(key)) {
      latestByKey.set(key, parsed);
    }
  }

  return {
    status: 200,
    body: {
      payments: Array.from(latestByKey.values()),
      memberSettings,
    },
  };
}

export async function handleSaveRamadanPayment(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor']);
  if ('failure' in auth) return auth.failure;
  if (!hasServerFundSupervision(auth.actor, 'ramadan')) {
    return {
      status: 403,
      body: {
        error:
          'صلاحية الإشراف الخاصة بك مخصصة لصندوق الجمع الشهري فقط ولا تشمل تعديل صندوق الجمع لشهر رمضان.',
      },
    };
  }

  // Mode 1: Bulk or single update of subscriber Ramadan enrollment & custom monthly amounts
  if (body.mode === 'save-settings') {
    const rawSettings = Array.isArray(body.settings) ? body.settings : [];
    if (rawSettings.length === 0 || rawSettings.length > 500) {
      return { status: 400, body: { error: 'يرجى إرسال قائمة صالحة لإعدادات مشتركي رمضان.' } };
    }

    const validatedItems: { memberId: string; isEnrolled: boolean; monthlyAmount: number }[] = [];
    for (const raw of rawSettings) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { status: 400, body: { error: 'بيانات أحد المشتركين غير صالحة.' } };
      }
      const rec = raw as Record<string, unknown>;
      const memberId = typeof rec.memberId === 'string' ? rec.memberId.trim() : '';
      if (!UUID_RE.test(memberId)) {
        return { status: 400, body: { error: 'معرّف أحد المشتركين غير صالح.' } };
      }
      if (typeof rec.isEnrolled !== 'boolean') {
        return { status: 400, body: { error: 'حالة الاشتراك في صندوق رمضان غير صالحة.' } };
      }
      const rawAmount = Number(rec.monthlyAmount);
      if (!Number.isFinite(rawAmount) || rawAmount < 0 || rawAmount > 1000000) {
        return { status: 400, body: { error: 'المبلغ الشهري لصندوق رمضان غير صالح.' } };
      }
      validatedItems.push({
        memberId,
        isEnrolled: rec.isEnrolled,
        monthlyAmount: Math.round(rawAmount * 1000) / 1000,
      });
    }

    const targetIds = Array.from(new Set(validatedItems.map((i) => i.memberId)));
    const { data: memberRows, error: membersErr } = await auth.adminClient
      .from('family_members')
      .select('id, name')
      .in('id', targetIds);

    if (membersErr) {
      return { status: 500, body: { error: `تعذّر التحقق من قائمة المشتركين: ${membersErr.message}` } };
    }

    const memberNameMap = new Map<string, string>();
    (memberRows ?? []).forEach((m) => {
      memberNameMap.set(String(m.id), sanitizeText(m.name, 80) || 'مشترك');
    });

    const savedSettings: ServerRamadanMemberSetting[] = [];
    try {
      for (const item of validatedItems) {
        if (!memberNameMap.has(item.memberId)) continue;
        const saved = await upsertRamadanMemberSettingInternal(auth.adminClient, auth.actor, {
          memberId: item.memberId,
          memberName: memberNameMap.get(item.memberId) || 'مشترك',
          isEnrolled: item.isEnrolled,
          monthlyAmount: item.monthlyAmount,
        });
        savedSettings.push(saved);
      }
    } catch (err) {
      return {
        status: 500,
        body: { error: err instanceof Error ? err.message : 'تعذّر حفظ إعدادات مشتركي رمضان.' },
      };
    }

    return {
      status: 200,
      body: { memberSettings: savedSettings },
    };
  }

  // Mode 1b: Batch advance payments across multiple upcoming months (up to 36 months)
  if (body.mode === 'save-batch-payments') {
    const batchMemberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
    if (!UUID_RE.test(batchMemberId)) {
      return { status: 400, body: { error: 'معرّف المشترك غير صالح.' } };
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 36) {
      return {
        status: 400,
        body: { error: 'يرجى تحديد ما بين شهر واحد و36 شهراً للدفع المقدم.' },
      };
    }

    const { data: batchMemberRow, error: batchMemberErr } = await auth.adminClient
      .from('family_members')
      .select('id, name')
      .eq('id', batchMemberId)
      .maybeSingle();

    if (batchMemberErr || !batchMemberRow) {
      return { status: 404, body: { error: 'لم يتم العثور على سجل المشترك المطلوب.' } };
    }

    const batchMemberName = sanitizeText(batchMemberRow.name, 80) || 'مشترك';
    const nowIso = new Date().toISOString();

    const validatedBatch: Array<{
      monthKey: string;
      expectedAmount: number;
      paidAmount: number;
      status: 'paid' | 'partial' | 'unpaid';
      paidDate: string;
      note: string;
    }> = [];

    const seenMonths = new Set<string>();
    for (const rawItem of rawItems) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        return { status: 400, body: { error: 'بيانات أحد أشهر الدفع المقدم غير صالحة.' } };
      }
      const rec = rawItem as Record<string, unknown>;
      const mKey = typeof rec.monthKey === 'string' ? rec.monthKey.trim() : '';
      if (!MONTH_KEY_RE.test(mKey)) {
        return { status: 400, body: { error: `صيغة الشهر غير صالحة (${mKey}).` } };
      }
      if (seenMonths.has(mKey)) continue;
      seenMonths.add(mKey);

      const expRaw = Number(rec.expectedAmount ?? RAMADAN_DEFAULT_AMOUNT_SERVER);
      const paidRaw = Number(rec.paidAmount ?? 0);
      if (!Number.isFinite(expRaw) || expRaw < 0 || expRaw > 1000000) {
        return { status: 400, body: { error: 'المبلغ المقرر لأحد الأشهر غير صالح.' } };
      }
      if (!Number.isFinite(paidRaw) || paidRaw < 0 || paidRaw > 1000000) {
        return { status: 400, body: { error: 'المبلغ المدفوع لأحد الأشهر غير صالح.' } };
      }

      const expAmt = Math.round(expRaw * 1000) / 1000;
      const paidAmt = Math.round(paidRaw * 1000) / 1000;
      const itemStatus = computeServerPaymentStatus(paidAmt, expAmt);
      const rawDate = typeof rec.paidDate === 'string' ? rec.paidDate.trim() : '';
      if (!DATE_STR_RE.test(rawDate)) {
        return { status: 400, body: { error: 'صيغة تاريخ الدفع غير صالحة.' } };
      }

      validatedBatch.push({
        monthKey: mKey,
        expectedAmount: expAmt,
        paidAmount: paidAmt,
        status: itemStatus,
        paidDate: itemStatus === 'unpaid' ? '' : rawDate,
        note: sanitizeText(rec.note, 160),
      });
    }

    const totalBatchPaid =
      Math.round(validatedBatch.reduce((s, i) => s + i.paidAmount, 0) * 1000) / 1000;
    const firstMonth = validatedBatch[0]?.monthKey || '';
    const lastMonth = validatedBatch[validatedBatch.length - 1]?.monthKey || firstMonth;
    const batchSummary = `تسجيل دفع مقدم لصندوق شهر رمضان (${validatedBatch.length} ${
      validatedBatch.length === 1 ? 'شهر' : 'أشهر'
    }: ${firstMonth} إلى ${lastMonth}): ${batchMemberName} (إجمالي ${totalBatchPaid} د.ب)`;

    const tablePayloads = validatedBatch.map((item) => ({
      member_id: batchMemberId,
      month_key: item.monthKey,
      expected_amount: item.expectedAmount,
      paid_amount: item.paidAmount,
      status: item.status,
      paid_date: item.paidDate,
      note: item.note,
      recorded_by: auth.actor.id,
      updated_by: auth.actor.id,
      updated_at: nowIso,
    }));

    const { data: upsertedRows, error: batchUpsertErr } = await auth.adminClient
      .from('ramadan_payments')
      .upsert(tablePayloads, { onConflict: 'member_id,month_key' })
      .select('*');

    if (!batchUpsertErr && upsertedRows) {
      await logAdminActivity(
        auth.adminClient,
        auth.actor,
        'update',
        'ramadan_payment_batch',
        batchMemberId,
        batchSummary,
        {
          memberId: batchMemberId,
          monthsCount: validatedBatch.length,
          fromMonth: firstMonth,
          toMonth: lastMonth,
          totalPaid: totalBatchPaid,
        }
      );

      const mappedPayments = (upsertedRows as Record<string, unknown>[])
        .map((r) => mapRamadanTableRow(r))
        .filter((p): p is ServerRamadanPayment => p !== null);

      return {
        status: 200,
        body: { payments: mappedPayments },
      };
    }

    if (batchUpsertErr && !isMissingRamadanSchemaError(batchUpsertErr)) {
      return {
        status: 500,
        body: { error: `تعذّر حفظ الدفعات المقدمة لصندوق شهر رمضان: ${batchUpsertErr.message}` },
      };
    }

    // Fallback durable persistence on activity_logs when ramadan_payments table isn't migrated yet
    const logPayloads = validatedBatch.map((item) => {
      const entityKey = `${batchMemberId}_${item.monthKey}`;
      return {
        actor_id: auth.actor.id,
        actor_name: auth.actor.full_name || auth.actor.username || 'مدير النظام',
        actor_role: auth.actor.role,
        action: 'update',
        entity_type: 'ramadan_payment',
        entity_id: entityKey,
        summary: `تسجيل دفع مقدم لصندوق شهر رمضان (${item.monthKey}): ${batchMemberName} (${item.paidAmount} د.ب)`,
        metadata: {
          memberId: batchMemberId,
          monthKey: item.monthKey,
          expectedAmount: item.expectedAmount,
          paidAmount: item.paidAmount,
          status: item.status,
          paidDate: item.paidDate,
          note: item.note,
          lastRemindedAt: null,
          recordedBy: auth.actor.id,
          updatedBy: auth.actor.id,
          updatedAt: nowIso,
        },
      };
    });

    const { data: insertedLogs, error: batchLogErr } = await auth.adminClient
      .from('activity_logs')
      .insert(logPayloads)
      .select('id, entity_id, metadata, created_at');

    if (batchLogErr || !insertedLogs) {
      return {
        status: 500,
        body: {
          error: `تعذّر حفظ الدفعات المقدمة لصندوق شهر رمضان: ${
            batchLogErr?.message || 'خطأ غير معروف'
          }`,
        },
      };
    }

    const fallbackPayments = (insertedLogs as Record<string, unknown>[])
      .map((r) => mapActivityLogToRamadanPayment(r))
      .filter((p): p is ServerRamadanPayment => p !== null);

    return {
      status: 200,
      body: { payments: fallbackPayments },
    };
  }

  // Mode 2: Save monthly Ramadan payment (YYYY-MM)
  const memberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
  if (!UUID_RE.test(memberId)) {
    return { status: 400, body: { error: 'معرّف المشترك غير صالح.' } };
  }

  const monthKey = typeof body.monthKey === 'string' ? body.monthKey.trim() : '';
  if (!MONTH_KEY_RE.test(monthKey)) {
    return { status: 400, body: { error: 'صيغة الشهر غير صالحة (يجب أن تكون YYYY-MM).' } };
  }

  const rawExpected =
    body.expectedAmount === undefined || body.expectedAmount === null
      ? RAMADAN_DEFAULT_AMOUNT_SERVER
      : Number(body.expectedAmount);
  const rawPaid = Number(body.paidAmount ?? 0);

  if (!Number.isFinite(rawExpected) || rawExpected < 0 || rawExpected > 1000000) {
    return { status: 400, body: { error: 'المبلغ المقرر لرمضان غير صالح.' } };
  }
  if (!Number.isFinite(rawPaid) || rawPaid < 0 || rawPaid > 1000000) {
    return { status: 400, body: { error: 'المبلغ المدفوع غير صالح.' } };
  }

  const expectedAmount = Math.round(rawExpected * 1000) / 1000;
  const paidAmount = Math.round(rawPaid * 1000) / 1000;
  const status = computeServerPaymentStatus(paidAmount, expectedAmount);

  const rawPaidDate = typeof body.paidDate === 'string' ? body.paidDate.trim() : '';
  if (!DATE_STR_RE.test(rawPaidDate)) {
    return { status: 400, body: { error: 'صيغة تاريخ الدفع غير صالحة.' } };
  }
  const paidDate = status === 'unpaid' ? '' : rawPaidDate;
  const note = sanitizeText(body.note, 160);
  const reminderOnly = body.reminderOnly === true;
  const updateMemberDefaultAmount = body.updateMemberDefaultAmount === true;

  // Verify target member exists
  const { data: memberRow, error: memberErr } = await auth.adminClient
    .from('family_members')
    .select('id, name')
    .eq('id', memberId)
    .maybeSingle();

  if (memberErr || !memberRow) {
    return { status: 404, body: { error: 'لم يتم العثور على سجل المشترك المطلوب.' } };
  }

  const nowIso = new Date().toISOString();
  const lastRemindedAt = reminderOnly
    ? nowIso
    : typeof body.lastRemindedAt === 'string' && body.lastRemindedAt
      ? body.lastRemindedAt
      : null;

  const memberName = sanitizeText(memberRow.name, 80) || 'مشترك';
  const summaryText = reminderOnly
    ? `إرسال تذكير صندوق الجمع لشهر رمضان (${monthKey}): ${memberName}`
    : status === 'paid'
      ? `تسجيل دفع صندوق الجمع لشهر رمضان (${monthKey}): ${memberName} (${paidAmount} د.ب)`
      : status === 'partial'
        ? `تسجيل دفع جزئي لصندوق شهر رمضان (${monthKey}): ${memberName} (${paidAmount} من ${expectedAmount} د.ب)`
        : `تحديث حالة صندوق شهر رمضان (${monthKey}): ${memberName} (لم يدفع)`;

  // Optionally persist the edited expected amount as this member's new recurring monthly Ramadan amount
  if (updateMemberDefaultAmount) {
    try {
      await upsertRamadanMemberSettingInternal(auth.adminClient, auth.actor, {
        memberId,
        memberName,
        isEnrolled: true,
        monthlyAmount: expectedAmount,
      });
    } catch {
      // Non-fatal if payment still saves
    }
  }

  const entityKey = `${memberId}_${monthKey}`;
  const metadata = {
    memberId,
    monthKey,
    expectedAmount,
    paidAmount,
    status,
    paidDate,
    note,
    lastRemindedAt,
    recordedBy: auth.actor.id,
    updatedBy: auth.actor.id,
    updatedAt: nowIso,
  };

  // Attempt primary ramadan_payments table upsert first
  const { data: upserted, error: upsertErr } = await auth.adminClient
    .from('ramadan_payments')
    .upsert(
      {
        member_id: memberId,
        month_key: monthKey,
        expected_amount: expectedAmount,
        paid_amount: paidAmount,
        status,
        paid_date: paidDate,
        note,
        last_reminded_at: lastRemindedAt,
        recorded_by: auth.actor.id,
        updated_by: auth.actor.id,
        updated_at: nowIso,
      },
      { onConflict: 'member_id,month_key' }
    )
    .select('*')
    .single();

  if (!upsertErr && upserted) {
    await logAdminActivity(
      auth.adminClient,
      auth.actor,
      'update',
      'ramadan_payment',
      entityKey,
      summaryText,
      metadata
    );
    const mapped = mapRamadanTableRow(upserted as Record<string, unknown>);
    return {
      status: 200,
      body: {
        payment: mapped || {
          id: String((upserted as Record<string, unknown>).id || entityKey),
          ...metadata,
        },
      },
    };
  }

  if (upsertErr && !isMissingRamadanSchemaError(upsertErr)) {
    return {
      status: 500,
      body: { error: `تعذّر حفظ دفعة صندوق شهر رمضان: ${upsertErr.message}` },
    };
  }

  // Fallback durable persistence on activity_logs when ramadan_payments table/month_key isn't migrated yet
  const { data: insertedLog, error: logInsertErr } = await auth.adminClient
    .from('activity_logs')
    .insert({
      actor_id: auth.actor.id,
      actor_name: auth.actor.full_name || auth.actor.username || 'مدير النظام',
      actor_role: auth.actor.role,
      action: 'update',
      entity_type: 'ramadan_payment',
      entity_id: entityKey,
      summary: summaryText,
      metadata,
    })
    .select('id, created_at')
    .single();

  if (logInsertErr || !insertedLog) {
    return {
      status: 500,
      body: {
        error: `تعذّر حفظ دفعة صندوق شهر رمضان: ${logInsertErr?.message || 'خطأ غير معروف'}`,
      },
    };
  }

  const savedPayment: ServerRamadanPayment = {
    id: String(insertedLog.id),
    ...metadata,
    createdAt: typeof insertedLog.created_at === 'string' ? insertedLog.created_at : nowIso,
  };

  return {
    status: 200,
    body: { payment: savedPayment },
  };
}

/**
 * Server-enforced password change endpoint (/api/account/change-password).
 * - Only clears must_change_password AFTER Supabase Auth password update succeeds on the server.
 * - Requires and verifies currentPassword for voluntary password changes.
 * - Prevents direct client bypass of mandatory password change.
 */
export async function handleChangeOwnPassword(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(
    authHeader,
    ['admin', 'supervisor', 'member', 'viewer'],
    { allowMustChangePassword: true }
  );
  if ('failure' in auth) return auth.failure;

  const allowed = await checkDurableRateLimit(
    auth.adminClient,
    `changepw:user:${auth.actor.id}`,
    10,
    15 * 60
  );
  if (!allowed) {
    return {
      status: 429,
      body: { error: 'تم تجاوز الحد المسموح لمحاولات تغيير كلمة المرور. يرجى الانتظار قليلاً.' },
    };
  }

  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

  const pwdErr = validateStrongPasswordServer(newPassword);
  if (pwdErr) {
    return { status: 400, body: { error: pwdErr } };
  }
  if (confirmPassword && newPassword !== confirmPassword) {
    return { status: 400, body: { error: 'كلمتا المرور غير متطابقتين.' } };
  }

  if (!auth.actor.must_change_password) {
    if (!currentPassword) {
      return { status: 400, body: { error: 'يرجى إدخال كلمة المرور الحالية للتأكيد.' } };
    }
    if (currentPassword === newPassword) {
      return {
        status: 400,
        body: { error: 'كلمة المرور الجديدة يجب أن تختلف عن كلمة المرور الحالية.' },
      };
    }
    const verified = await verifyUserCurrentPassword(auth.actor, currentPassword);
    if (!verified.ok) {
      return {
        status: verified.serviceUnavailable ? 503 : 401,
        body: { error: verified.error || 'كلمة المرور الحالية غير صحيحة.' },
      };
    }
  } else if (currentPassword && currentPassword === newPassword) {
    return {
      status: 400,
      body: { error: 'يجب اختيار كلمة مرور جديدة مختلفة عن كلمة المرور المؤقتة.' },
    };
  }

  const { error: updateAuthErr } = await auth.adminClient.auth.admin.updateUserById(
    auth.actor.id,
    { password: newPassword }
  );

  if (updateAuthErr) {
    return {
      status: 400,
      body: { error: `تعذّر تحديث كلمة المرور: ${updateAuthErr.message}` },
    };
  }

  const { error: rpcClearErr } = await auth.adminClient.rpc('admin_clear_must_change_password', {
    p_user_id: auth.actor.id,
  });
  if (rpcClearErr) {
    await auth.adminClient
      .from('profiles')
      .update({ must_change_password: false })
      .eq('id', auth.actor.id);
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    auth.actor.id,
    `تغيير كلمة المرور للحساب الشخصي: ${auth.actor.full_name || auth.actor.phone || auth.actor.username}`,
    {
      self_password_change: true,
      cleared_must_change_password: Boolean(auth.actor.must_change_password),
    }
  );

  return {
    status: 200,
    body: {
      changed: true,
      mustChangePassword: false,
      message: 'تم تحديث كلمة المرور بنجاح.',
    },
  };
}

export async function handleUpdateOwnProfile(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor', 'member', 'viewer']);
  if ('failure' in auth) return auth.failure;

  const fullName = sanitizeText(body.fullName, 80);
  if (fullName.length < 2) {
    return { status: 400, body: { error: 'يرجى إدخال الاسم الكامل (حرفين على الأقل).' } };
  }

  const rawPhoneInput = typeof body.phone === 'string' ? body.phone.trim() : '';
  const requestedNormalizedPhone = rawPhoneInput ? normalizeBahrainPhoneServer(rawPhoneInput) : '';
  const attemptingPhoneChange = Boolean(
    requestedNormalizedPhone && requestedNormalizedPhone !== (auth.actor.phone || '')
  );

  // Non-admin users may ONLY self-update their display full_name (phone, role, linked_member_id,
  // account_status, approval, and session revocation fields are strictly admin-controlled).
  if (attemptingPhoneChange && auth.actor.role !== 'admin') {
    return {
      status: 403,
      body: {
        error: 'تعديل رقم الجوال للحسابات غير الإدارية يتم من خلال مدير النظام فقط.',
      },
    };
  }

  let nextPhone = auth.actor.phone || '';
  let nextUsername = auth.actor.username;
  let nextEmail = auth.actor.email;

  if (attemptingPhoneChange && auth.actor.role === 'admin') {
    if (!isValidBahrainPhoneServer(requestedNormalizedPhone)) {
      return {
        status: 400,
        body: { error: 'يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).' },
      };
    }
    const { data: dup } = await auth.adminClient
      .from('profiles')
      .select('id')
      .eq('phone', requestedNormalizedPhone)
      .neq('id', auth.actor.id)
      .maybeSingle();

    if (dup) {
      return { status: 409, body: { error: 'رقم الجوال هذا مستخدم بالفعل لحساب آخر.' } };
    }

    nextPhone = requestedNormalizedPhone;
    const isPhoneAliasAccount =
      !auth.actor.email || auth.actor.email.endsWith(PHONE_AUTH_EMAIL_DOMAIN);

    if (isPhoneAliasAccount) {
      nextEmail = phoneToAuthEmailServer(requestedNormalizedPhone);
      nextUsername = requestedNormalizedPhone;
    }

    const { error: authUpdateErr } = await auth.adminClient.auth.admin.updateUserById(
      auth.actor.id,
      {
        ...(isPhoneAliasAccount && nextEmail ? { email: nextEmail, email_confirm: true } : {}),
        user_metadata: {
          full_name: fullName,
          phone: nextPhone,
          username: nextUsername,
        },
      }
    );

    if (authUpdateErr) {
      return {
        status: 400,
        body: { error: `تعذّر تحديث رقم الجوال في نظام المصادقة: ${authUpdateErr.message}` },
      };
    }
  } else {
    await auth.adminClient.auth.admin.updateUserById(auth.actor.id, {
      user_metadata: {
        full_name: fullName,
        phone: nextPhone,
        username: nextUsername,
      },
    });
  }

  const updateFields: Record<string, unknown> = {
    full_name: fullName,
  };
  if (attemptingPhoneChange && auth.actor.role === 'admin') {
    updateFields.phone = nextPhone;
    updateFields.username = nextUsername;
    updateFields.email = nextEmail;
  }

  const { data: updated, error: updateErr } = await auth.adminClient
    .from('profiles')
    .update(updateFields)
    .eq('id', auth.actor.id)
    .select(PROFILE_SELECT_FIELDS)
    .single();

  if (updateErr || !updated) {
    return {
      status: 500,
      body: { error: `تعذّر تحديث بيانات الحساب الشخصي: ${updateErr?.message || 'خطأ غير معروف'}` },
    };
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    auth.actor.id,
    `تحديث البيانات الشخصية للحساب: ${fullName} (${nextPhone || nextUsername})`,
    { phone_changed: attemptingPhoneChange, self_update: true }
  );

  return { status: 200, body: { user: updated } };
}

// ============================================================================
// Admin User Management, Approvals, Roles & Session Revocation Handlers
// ============================================================================

export async function handleListUsers(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const [profilesRes, authUsersRes] = await Promise.all([
    auth.adminClient
      .from('profiles')
      .select(PROFILE_SELECT_FIELDS)
      .order('created_at', { ascending: false }),
    auth.adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  if (profilesRes.error) {
    return {
      status: 500,
      body: { error: `تعذّر تحميل قائمة المستخدمين: ${profilesRes.error.message}` },
    };
  }

  const lastSignInMap = new Map<string, string | null>();
  const supervisorScopeMap = new Map<string, ServerSupervisorScope>();
  for (const authUser of authUsersRes.data?.users ?? []) {
    lastSignInMap.set(authUser.id, authUser.last_sign_in_at ?? null);
    const metaScope =
      authUser.app_metadata && typeof authUser.app_metadata === 'object'
        ? (authUser.app_metadata as Record<string, unknown>).supervisor_scope
        : undefined;
    supervisorScopeMap.set(authUser.id, normalizeServerSupervisorScope(metaScope));
  }

  const enriched = (profilesRes.data ?? []).map((row) => ({
    ...row,
    role: normalizeServerRole(row.role),
    supervisor_scope:
      supervisorScopeMap.get(String(row.id)) ??
      normalizeServerSupervisorScope((row as Record<string, unknown>).supervisor_scope),
    last_sign_in_at: lastSignInMap.get(String(row.id)) ?? null,
  }));

  return { status: 200, body: { users: enriched } };
}

export async function handleCreateUser(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const rawPhone = normalizeBahrainPhoneServer(body.phone);
  const rawIdentifier =
    typeof body.username === 'string' ? normalizeIdentifier(body.username) : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const fullName = sanitizeText(body.fullName, 80);
  const role: ServerUserRole =
    typeof body.role === 'string' && VALID_ROLES.includes(body.role as ServerUserRole)
      ? (body.role as ServerUserRole)
      : 'viewer';
  if (
    body.supervisorScope !== undefined &&
    body.supervisorScope !== null &&
    (typeof body.supervisorScope !== 'string' ||
      !VALID_SUPERVISOR_SCOPES.includes(body.supervisorScope as ServerSupervisorScope))
  ) {
    return { status: 400, body: { error: 'نطاق الإشراف المحدد غير صالح.' } };
  }
  const supervisorScope: ServerSupervisorScope =
    role === 'supervisor' ? normalizeServerSupervisorScope(body.supervisorScope) : 'both';
  const linkedMemberId =
    typeof body.linkedMemberId === 'string' && UUID_RE.test(body.linkedMemberId.trim())
      ? body.linkedMemberId.trim()
      : null;
  const mustChangePassword = body.mustChangePassword !== false;

  if (fullName.length < 2) {
    return { status: 400, body: { error: 'يرجى إدخال الاسم الكامل للمستخدم.' } };
  }

  const pwdErr = validateStrongPasswordServer(password);
  if (pwdErr) {
    return { status: 400, body: { error: pwdErr } };
  }

  let email: string;
  let username: string;
  let phone = '';

  if (rawPhone) {
    if (!isValidBahrainPhoneServer(rawPhone)) {
      return {
        status: 400,
        body: { error: 'يرجى إدخال رقم جوال بحريني صحيح (مثال: 33123456 أو +97333123456).' },
      };
    }
    phone = rawPhone;
    username = rawPhone;
    email = phoneToAuthEmailServer(rawPhone);
  } else if (rawIdentifier) {
    if (rawIdentifier.includes('@')) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawIdentifier)) {
        return { status: 400, body: { error: 'صيغة البريد الإلكتروني غير صحيحة.' } };
      }
    } else if (!USERNAME_RE.test(rawIdentifier)) {
      return {
        status: 400,
        body: {
          error: 'أدخل رقم جوال بحريني صحيح أو اسم مستخدم من 3 إلى 32 حرفاً إنجليزياً.',
        },
      };
    }
    email = identifierToAuthEmail(rawIdentifier);
    username = rawIdentifier.endsWith(SYNTHETIC_EMAIL_DOMAIN)
      ? rawIdentifier.slice(0, -SYNTHETIC_EMAIL_DOMAIN.length)
      : rawIdentifier;
  } else {
    return { status: 400, body: { error: 'يرجى إدخال رقم الجوال البحريني للمستخدم.' } };
  }

  if (phone) {
    const { data: existingPhone } = await auth.adminClient
      .from('profiles')
      .select('id')
      .eq('phone', phone)
      .maybeSingle();
    if (existingPhone) {
      return { status: 409, body: { error: 'رقم الجوال هذا مسجل بالفعل لحساب آخر.' } };
    }
  }

  const { data: existingUsername } = await auth.adminClient
    .from('profiles')
    .select('id')
    .eq('username', username)
    .maybeSingle();

  if (existingUsername) {
    return { status: 409, body: { error: 'هذا الحساب مسجل بالفعل.' } };
  }

  const { data: created, error: createErr } = await auth.adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      username,
      full_name: fullName,
      phone,
      auth_channel: phone ? 'phone_password' : 'username_password',
    },
    app_metadata: {
      role,
      supervisor_scope: supervisorScope,
      account_status: 'approved',
      provisioned_by_admin: true,
    },
  });

  if (createErr || !created?.user) {
    const msg = createErr?.message?.toLowerCase() || '';
    if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
      return { status: 409, body: { error: 'رقم الجوال أو اسم المستخدم مسجل بالفعل.' } };
    }
    return {
      status: 400,
      body: { error: createErr?.message || 'تعذّر إنشاء حساب المستخدم الجديد.' },
    };
  }

  const nowIso = new Date().toISOString();
  const { data: profileRow, error: upsertErr } = await auth.adminClient
    .from('profiles')
    .upsert(
      {
        id: created.user.id,
        username,
        email,
        full_name: fullName,
        phone,
        role,
        account_status: 'approved',
        is_active: true,
        approved_by: auth.actor.id,
        approved_at: nowIso,
        status_reason: '',
        must_change_password: mustChangePassword,
        linked_member_id: linkedMemberId,
      },
      { onConflict: 'id' }
    )
    .select(PROFILE_SELECT_FIELDS)
    .single();

  if (upsertErr) {
    await auth.adminClient.auth.admin.deleteUser(created.user.id);
    return {
      status: 500,
      body: { error: `تم إنشاء الحساب لكن تعذّر حفظ الصلاحية: ${upsertErr.message}` },
    };
  }

  await trySyncProfileSupervisorScope(auth.adminClient, created.user.id, supervisorScope);

  let finalLinkedMemberId = linkedMemberId;
  const autoEnrollSubscriber = body.autoEnrollSubscriber === true;

  if (!finalLinkedMemberId && autoEnrollSubscriber && (role === 'admin' || role === 'supervisor')) {
    const roleLabel = role === 'admin' ? 'مدير النظام' : 'مشرف الصندوق';
    const { data: existingMembers } = await auth.adminClient
      .from('family_members')
      .select('id, name, phone, monthly_amount, start_month, is_active');
    const membersList = existingMembers ?? [];
    const targetDigits = phoneDigits(phone);
    const targetNameKey = normalizeArabicNameKey(fullName);

    const matched = membersList.find((m) => {
      const mDigits = phoneDigits(m.phone);
      if (targetDigits.length >= 7 && mDigits === targetDigits) return true;
      return Boolean(targetNameKey && normalizeArabicNameKey(m.name) === targetNameKey);
    });

    if (matched) {
      finalLinkedMemberId = String(matched.id);
    } else {
      const explicitAmt =
        body.subscriberMonthlyAmount !== undefined &&
        body.subscriberMonthlyAmount !== null &&
        String(body.subscriberMonthlyAmount).trim() !== ''
          ? clampAmount(body.subscriberMonthlyAmount)
          : 0;
      const rawStart =
        typeof body.subscriberStartMonth === 'string' ? body.subscriberStartMonth.trim() : '';
      const validStart = MONTH_KEY_RE.test(rawStart) ? rawStart : getCurrentMonthKeyServer();

      const { data: createdMember } = await auth.adminClient
        .from('family_members')
        .insert({
          name: fullName,
          phone,
          relation: roleLabel,
          monthly_amount: explicitAmt,
          start_month: validStart,
          is_active: true,
          created_by: auth.actor.id,
          updated_by: auth.actor.id,
        })
        .select('id')
        .single();

      if (createdMember?.id) {
        finalLinkedMemberId = String(createdMember.id);
      }
    }

    if (finalLinkedMemberId) {
      await auth.adminClient
        .from('profiles')
        .update({ linked_member_id: finalLinkedMemberId })
        .eq('id', created.user.id);
    }
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    created.user.id,
    `إنشاء واعتماد مستخدم جديد: ${fullName} (${phone || username} · ${role}${role === 'supervisor' ? ` · ${supervisorScopeLabelAr(supervisorScope)}` : ''})`,
    {
      target_username: username,
      phone,
      role,
      supervisor_scope: supervisorScope,
      account_status: 'approved',
      must_change_password: mustChangePassword,
      linked_member_id: finalLinkedMemberId,
    }
  );

  return {
    status: 201,
    body: {
      user: {
        ...profileRow,
        supervisor_scope: supervisorScope,
        linked_member_id: finalLinkedMemberId,
        last_sign_in_at: null,
      },
    },
  };
}

export async function handleUpdateUser(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
  if (!UUID_RE.test(userId)) {
    return { status: 400, body: { error: 'معرّف المستخدم غير صالح.' } };
  }

  const { data: target, error: targetErr } = await auth.adminClient
    .from('profiles')
    .select(PROFILE_SELECT_FIELDS)
    .eq('id', userId)
    .maybeSingle();

  if (targetErr || !target) {
    return { status: 404, body: { error: 'المستخدم غير موجود.' } };
  }

  const currentRole = normalizeServerRole(target.role);
  const nextRole: ServerUserRole =
    typeof body.role === 'string' && VALID_ROLES.includes(body.role as ServerUserRole)
      ? (body.role as ServerUserRole)
      : currentRole;

  if (
    body.supervisorScope !== undefined &&
    body.supervisorScope !== null &&
    (typeof body.supervisorScope !== 'string' ||
      !VALID_SUPERVISOR_SCOPES.includes(body.supervisorScope as ServerSupervisorScope))
  ) {
    return { status: 400, body: { error: 'نطاق الإشراف المحدد غير صالح.' } };
  }

  const { data: existingAuthUserData } = await auth.adminClient.auth.admin.getUserById(userId);
  const existingAppMeta =
    existingAuthUserData?.user?.app_metadata &&
    typeof existingAuthUserData.user.app_metadata === 'object'
      ? (existingAuthUserData.user.app_metadata as Record<string, unknown>)
      : {};
  const currentScope = normalizeServerSupervisorScope(existingAppMeta.supervisor_scope);
  const nextSupervisorScope: ServerSupervisorScope =
    nextRole === 'supervisor'
      ? body.supervisorScope !== undefined && body.supervisorScope !== null
        ? normalizeServerSupervisorScope(body.supervisorScope)
        : currentScope
      : 'both';

  let nextAccountStatus: ServerAccountStatus = target.account_status as ServerAccountStatus;
  if (
    typeof body.accountStatus === 'string' &&
    VALID_ACCOUNT_STATUSES.includes(body.accountStatus as ServerAccountStatus)
  ) {
    nextAccountStatus = body.accountStatus as ServerAccountStatus;
  } else if (typeof body.isActive === 'boolean') {
    nextAccountStatus = body.isActive ? 'approved' : 'deactivated';
  }

  const nextActive = nextAccountStatus === 'approved';
  const nextFullName =
    typeof body.fullName === 'string' && body.fullName.trim()
      ? sanitizeText(body.fullName, 80)
      : target.full_name;
  const nextStatusReason =
    typeof body.statusReason === 'string'
      ? sanitizeText(body.statusReason, 240)
      : target.status_reason || '';

  let nextLinkedMemberId: string | null = target.linked_member_id ?? null;
  if (body.linkedMemberId !== undefined) {
    if (typeof body.linkedMemberId === 'string' && UUID_RE.test(body.linkedMemberId.trim())) {
      nextLinkedMemberId = body.linkedMemberId.trim();
    } else {
      nextLinkedMemberId = null;
    }
  }

  let nextPhone = target.phone || '';
  let nextUsername = target.username;
  let nextEmail = target.email;
  let phoneChanged = false;

  if (typeof body.phone === 'string' && body.phone.trim() !== (target.phone || '')) {
    const candidate = body.phone.trim() ? normalizeBahrainPhoneServer(body.phone) : '';
    if (candidate && !isValidBahrainPhoneServer(candidate)) {
      return { status: 400, body: { error: 'رقم الجوال البحريني غير صالح (+973XXXXXXXX).' } };
    }
    if (candidate) {
      const { data: dup } = await auth.adminClient
        .from('profiles')
        .select('id')
        .eq('phone', candidate)
        .neq('id', userId)
        .maybeSingle();
      if (dup) {
        return { status: 409, body: { error: 'رقم الجوال هذا مستخدم بالفعل لحساب آخر.' } };
      }
    }
    nextPhone = candidate;
    phoneChanged = true;
    const isPhoneAlias = !target.email || String(target.email).endsWith(PHONE_AUTH_EMAIL_DOMAIN);
    if (candidate && isPhoneAlias) {
      nextUsername = candidate;
      nextEmail = phoneToAuthEmailServer(candidate);
    }
  }

  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const generateTempPassword = body.generateTempPassword === true;
  const effectiveNewPassword = newPassword || (generateTempPassword ? generateStrongTemporaryPassword() : '');

  const removingAdminPrivileges =
    currentRole === 'admin' &&
    target.account_status === 'approved' &&
    target.is_active &&
    (nextRole !== 'admin' || !nextActive);

  if (removingAdminPrivileges) {
    const { count } = await auth.adminClient
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('account_status', 'approved')
      .eq('is_active', true);

    if ((count ?? 0) <= 1) {
      return {
        status: 400,
        body: { error: 'لا يمكن تعليق أو تعطيل أو رفض أو تخفيض صلاحية آخر مدير نظام نشط.' },
      };
    }
  }

  let mustChangePassword = Boolean(target.must_change_password);
  if (effectiveNewPassword) {
    const pwdErr = validateStrongPasswordServer(effectiveNewPassword);
    if (pwdErr) {
      return { status: 400, body: { error: pwdErr } };
    }
    mustChangePassword = true;
  }

  // Sync Supabase Auth record when password, phone, name, role, or status changes
  const authUpdatePayload: Record<string, unknown> = {
    user_metadata: {
      full_name: nextFullName,
      phone: nextPhone,
      username: nextUsername,
    },
    app_metadata: {
      ...existingAppMeta,
      role: nextRole,
      supervisor_scope: nextSupervisorScope,
      account_status: nextAccountStatus,
    },
  };
  if (effectiveNewPassword) {
    authUpdatePayload.password = effectiveNewPassword;
  }
  if (phoneChanged && nextEmail && String(nextEmail).endsWith(PHONE_AUTH_EMAIL_DOMAIN)) {
    authUpdatePayload.email = nextEmail;
    authUpdatePayload.email_confirm = true;
  }

  const { error: authUpdateErr } = await auth.adminClient.auth.admin.updateUserById(
    userId,
    authUpdatePayload
  );
  if (authUpdateErr) {
    return {
      status: 500,
      body: { error: `تعذّر تحديث بيانات المصادقة للمستخدم: ${authUpdateErr.message}` },
    };
  }

  const updatePayload: Record<string, unknown> = {
    role: nextRole,
    account_status: nextAccountStatus,
    is_active: nextActive,
    full_name: nextFullName,
    phone: nextPhone,
    username: nextUsername,
    email: nextEmail,
    status_reason: nextActive ? '' : nextStatusReason,
    must_change_password: mustChangePassword,
    linked_member_id: nextLinkedMemberId,
  };

  if (nextAccountStatus === 'approved' && target.account_status !== 'approved') {
    updatePayload.approved_by = auth.actor.id;
    updatePayload.approved_at = new Date().toISOString();
  }

  const { data: updated, error: updateErr } = await auth.adminClient
    .from('profiles')
    .update(updatePayload)
    .eq('id', userId)
    .select(PROFILE_SELECT_FIELDS)
    .single();

  if (updateErr) {
    if (isLastAdminDbError(updateErr.message)) {
      return {
        status: 400,
        body: { error: 'لا يمكن تعليق أو تعطيل أو رفض أو تخفيض صلاحية آخر مدير نظام نشط.' },
      };
    }
    return { status: 500, body: { error: `تعذّر تحديث بيانات المستخدم: ${updateErr.message}` } };
  }

  await trySyncProfileSupervisorScope(auth.adminClient, userId, nextSupervisorScope);

  let finalProfile: Record<string, unknown> = {
    ...(updated as Record<string, unknown>),
    supervisor_scope: nextSupervisorScope,
  };

  // Optional atomic update/creation of scheduled monthly subscription amount (المبلغ الشهري المقرر)
  const hasMonthlyAmount =
    body.monthlyAmount !== undefined &&
    body.monthlyAmount !== null &&
    String(body.monthlyAmount).trim() !== '';

  if (hasMonthlyAmount) {
    const parsedMonthlyAmount = clampAmount(body.monthlyAmount);
    const roleRelationLabel =
      nextRole === 'admin'
        ? 'مدير النظام'
        : nextRole === 'supervisor'
          ? 'مشرف الصندوق'
          : '';

    if (nextLinkedMemberId) {
      const { error: memUpdErr } = await auth.adminClient
        .from('family_members')
        .update({
          monthly_amount: parsedMonthlyAmount,
          updated_by: auth.actor.id,
        })
        .eq('id', nextLinkedMemberId);

      if (!memUpdErr) {
        const unpaidStatus = parsedMonthlyAmount <= 0 ? 'paid' : 'unpaid';
        await auth.adminClient
          .from('monthly_payments')
          .update({
            expected_amount: parsedMonthlyAmount,
            status: unpaidStatus,
            updated_by: auth.actor.id,
          })
          .eq('member_id', nextLinkedMemberId)
          .eq('paid_amount', 0);
      }
    } else if (body.createSubscriberIfUnlinked === true) {
      const rawStart =
        typeof body.subscriberStartMonth === 'string' ? body.subscriberStartMonth.trim() : '';
      const startMonth = MONTH_KEY_RE.test(rawStart) ? rawStart : getCurrentMonthKeyServer();

      const { data: createdMember } = await auth.adminClient
        .from('family_members')
        .insert({
          name: nextFullName || nextUsername,
          phone: nextPhone,
          relation: roleRelationLabel,
          monthly_amount: parsedMonthlyAmount,
          start_month: startMonth,
          is_active: true,
          created_by: auth.actor.id,
          updated_by: auth.actor.id,
        })
        .select('id')
        .single();

      if (createdMember?.id) {
        nextLinkedMemberId = String(createdMember.id);
        const { data: relinked } = await auth.adminClient
          .from('profiles')
          .update({ linked_member_id: nextLinkedMemberId })
          .eq('id', userId)
          .select(PROFILE_SELECT_FIELDS)
          .single();
        if (relinked) {
          finalProfile = relinked;
        }
      }
    }
  }

  // Automatically revoke active sessions when account is deactivated/suspended/rejected OR password is reset
  if ((!nextActive && target.is_active) || Boolean(effectiveNewPassword)) {
    await auth.adminClient.rpc('admin_revoke_user_sessions', { p_target_user_id: userId });
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    userId,
    `تحديث حساب ${nextFullName || nextUsername}: ${nextRole}${nextRole === 'supervisor' ? ` (${supervisorScopeLabelAr(nextSupervisorScope)})` : ''} · ${nextAccountStatus}${effectiveNewPassword ? ' (إعادة تعيين كلمة المرور)' : ''}`,
    {
      target_username: nextUsername,
      phone: nextPhone,
      role: nextRole,
      supervisor_scope: nextSupervisorScope,
      account_status: nextAccountStatus,
      is_active: nextActive,
      password_reset: Boolean(effectiveNewPassword),
    }
  );

  return {
    status: 200,
    body: {
      user: {
        ...finalProfile,
        supervisor_scope: nextSupervisorScope,
      },
      ...(generateTempPassword ? { temporaryPassword: effectiveNewPassword } : {}),
    },
  };
}

export async function handleRevokeUserSessions(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
  if (!UUID_RE.test(userId)) {
    return { status: 400, body: { error: 'معرّف المستخدم غير صالح.' } };
  }

  const { data: target } = await auth.adminClient
    .from('profiles')
    .select('id, username, full_name, phone')
    .eq('id', userId)
    .maybeSingle();

  if (!target) {
    return { status: 404, body: { error: 'المستخدم غير موجود.' } };
  }

  const { data: revokedCount, error: rpcErr } = await auth.adminClient.rpc(
    'admin_revoke_user_sessions',
    { p_target_user_id: userId }
  );

  if (rpcErr) {
    return {
      status: 500,
      body: {
        error:
          'تعذّر إنهاء الجلسات النشطة. تأكد من تنفيذ ملف الترحيل supabase_admin_setup_migration.sql في Supabase SQL Editor.',
      },
    };
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    userId,
    `إنهاء جميع الجلسات النشطة للحساب: ${target.full_name || target.phone || target.username}`,
    { target_user_id: userId, sessions_revoked: Number(revokedCount ?? 0) }
  );

  return {
    status: 200,
    body: {
      revoked: true,
      sessionsRevoked: Number(revokedCount ?? 0),
    },
  };
}

export async function handleDeleteUser(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
  if (!UUID_RE.test(userId)) {
    return { status: 400, body: { error: 'معرّف المستخدم غير صالح.' } };
  }
  if (userId === auth.actor.id) {
    return { status: 400, body: { error: 'لا يمكنك حذف حسابك الشخصي أثناء تسجيل الدخول به.' } };
  }

  const { data: target } = await auth.adminClient
    .from('profiles')
    .select('id, username, full_name, role, account_status, is_active')
    .eq('id', userId)
    .maybeSingle();

  if (!target) {
    return { status: 404, body: { error: 'المستخدم غير موجود.' } };
  }

  if (target.role === 'admin' && target.account_status === 'approved' && target.is_active) {
    const { count } = await auth.adminClient
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('account_status', 'approved')
      .eq('is_active', true);

    if ((count ?? 0) <= 1) {
      return { status: 400, body: { error: 'لا يمكن حذف آخر مدير نظام معتمد.' } };
    }
  }

  const { error: delErr } = await auth.adminClient.auth.admin.deleteUser(userId);
  if (delErr) {
    if (isLastAdminDbError(delErr.message)) {
      return { status: 400, body: { error: 'لا يمكن حذف آخر مدير نظام معتمد.' } };
    }
    return { status: 500, body: { error: `تعذّر حذف المستخدم: ${delErr.message}` } };
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    userId,
    `حذف حساب مستخدم: ${target.full_name || target.username}`,
    { target_username: target.username }
  );

  return { status: 200, body: { deleted: true } };
}

// ============================================================================
// Admin-Managed Password Recovery Requests Handlers
// ============================================================================

export async function handleListRecoveryRequests(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  // Mark any newly expired pending requests before listing
  await auth.adminClient
    .from('password_recovery_requests')
    .update({ status: 'expired' })
    .eq('status', 'pending')
    .lte('expires_at', new Date().toISOString());

  const { data: requests, error } = await auth.adminClient
    .from('password_recovery_requests')
    .select(RECOVERY_SAFE_SELECT_FIELDS)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    return {
      status: 500,
      body: { error: `تعذّر تحميل طلبات استعادة كلمة المرور: ${error.message}` },
    };
  }

  const userIds = Array.from(
    new Set(
      (requests ?? [])
        .map((r) => (r.user_id ? String(r.user_id) : ''))
        .filter((id) => UUID_RE.test(id))
    )
  );

  const profileMap = new Map<string, Record<string, unknown>>();
  if (userIds.length > 0) {
    const { data: profiles } = await auth.adminClient
      .from('profiles')
      .select('id, full_name, phone, username, role, account_status')
      .in('id', userIds);

    (profiles ?? []).forEach((p) => {
      profileMap.set(String(p.id), {
        ...(p as Record<string, unknown>),
        role: normalizeServerRole((p as Record<string, unknown>).role),
      });
    });
  }

  const enriched = (requests ?? []).map((r) => {
    const matched = r.user_id ? profileMap.get(String(r.user_id)) || null : null;
    const maskedHint = String(r.verification_code_hint || r.verification_code || 'FC-****');
    return {
      ...r,
      verification_code: maskedHint,
      verification_code_hint: maskedHint,
      matched_user: matched,
    };
  });

  return { status: 200, body: { requests: enriched } };
}

export async function handleResolveRecoveryRequest(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
  const action = body.action === 'approve' || body.action === 'reject' ? body.action : '';
  const resolutionNote = sanitizeText(body.resolutionNote, 240);
  const customPassword = typeof body.temporaryPassword === 'string' ? body.temporaryPassword : '';
  const providedCode =
    typeof body.verificationCode === 'string' ? normalizeVerificationCode(body.verificationCode) : '';

  if (!UUID_RE.test(requestId) || !action) {
    return { status: 400, body: { error: 'معرّف الطلب أو الإجراء غير صالح.' } };
  }

  const allowed = await checkDurableRateLimit(
    auth.adminClient,
    `recovery-resolve:${requestId}`,
    10,
    15 * 60
  );
  if (!allowed) {
    return {
      status: 429,
      body: { error: 'تم تجاوز الحد المسموح لمحاولات التحقق من هذا الطلب. يرجى المحاولة لاحقاً.' },
    };
  }

  const { data: reqRow, error: loadErr } = await auth.adminClient
    .from('password_recovery_requests')
    .select('*')
    .eq('id', requestId)
    .maybeSingle();

  if (loadErr || !reqRow) {
    return { status: 404, body: { error: 'طلب الاستعادة غير موجود.' } };
  }
  if (reqRow.status !== 'pending') {
    return { status: 400, body: { error: 'تمت معالجة هذا الطلب مسبقاً.' } };
  }

  const nowIso = new Date().toISOString();
  const maskedHint = String(reqRow.verification_code_hint || 'FC-****');

  // Enforce verification code expiration strictly on the server
  const expiresMs = Date.parse(String(reqRow.expires_at || ''));
  if (!Number.isNaN(expiresMs) && expiresMs <= Date.now()) {
    await auth.adminClient
      .from('password_recovery_requests')
      .update({ status: 'expired' })
      .eq('id', requestId);
    return {
      status: 410,
      body: { error: 'انتهت صلاحية رمز التحقق لهذا الطلب. يرجى الطلب من المستخدم تقديم طلب جديد.' },
    };
  }

  if (action === 'reject') {
    await auth.adminClient
      .from('password_recovery_requests')
      .update({
        status: 'rejected',
        resolved_by: auth.actor.id,
        resolved_at: nowIso,
        resolution_note: resolutionNote || 'تم الرفض لعدم اكتمال التحقق من الهوية',
      })
      .eq('id', requestId);

    await logAdminActivity(
      auth.adminClient,
      auth.actor,
      'user_manage',
      'password_recovery_requests',
      requestId,
      `رفض طلب استعادة كلمة المرور للرقم ${reqRow.submitted_phone}`,
      { phone: reqRow.submitted_phone, verification_code_hint: maskedHint }
    );

    return { status: 200, body: { resolved: true, status: 'rejected' } };
  }

  // Enforce failed-attempt lockout & constant-time salted hash verification before approving
  const failedAttempts = Number(reqRow.failed_attempts ?? 0);
  const maxAttempts = Math.max(1, Number(reqRow.max_attempts ?? 5));
  if (failedAttempts >= maxAttempts) {
    await auth.adminClient
      .from('password_recovery_requests')
      .update({
        status: 'rejected',
        resolved_by: auth.actor.id,
        resolved_at: nowIso,
        resolution_note: 'تم قفل الطلب تلقائياً بعد تجاوز الحد الأقصى لمحاولات رمز التحقق الخاطئة',
      })
      .eq('id', requestId);
    return {
      status: 429,
      body: { error: 'تم قفل هذا الطلب بعد تجاوز الحد الأقصى لمحاولات التحقق الخاطئة.' },
    };
  }

  if (!providedCode) {
    return {
      status: 400,
      body: { error: 'يرجى إدخال رمز التحقق الذي أبلغك به صاحب الطلب قبل اعتماد إعادة التعيين.' },
    };
  }

  const storedHash =
    typeof reqRow.verification_code_hash === 'string' ? reqRow.verification_code_hash : '';
  const storedSalt =
    typeof reqRow.verification_code_salt === 'string' ? reqRow.verification_code_salt : '';

  let codeMatches = false;
  if (storedHash && storedSalt) {
    const computedHash = hashVerificationCode(providedCode, storedSalt);
    codeMatches = timingSafeCompare(storedHash, computedHash);
  } else if (typeof reqRow.verification_code === 'string' && !reqRow.verification_code.includes('*')) {
    codeMatches = timingSafeCompare(normalizeVerificationCode(reqRow.verification_code), providedCode);
  }

  if (!codeMatches) {
    const nextFailed = failedAttempts + 1;
    const lockedOut = nextFailed >= maxAttempts;
    await auth.adminClient
      .from('password_recovery_requests')
      .update({
        failed_attempts: nextFailed,
        ...(lockedOut
          ? {
              status: 'rejected',
              resolved_by: auth.actor.id,
              resolved_at: nowIso,
              resolution_note: 'تم رفض الطلب تلقائياً بعد استنفاد محاولات رمز التحقق',
            }
          : {}),
      })
      .eq('id', requestId);

    return {
      status: lockedOut ? 429 : 400,
      body: {
        error: lockedOut
          ? 'رمز التحقق غير صحيح وتم قفل الطلب لاستنفاد جميع المحاولات المسموحة.'
          : `رمز التحقق غير صحيح. المحاولات المتبقية: ${maxAttempts - nextFailed}.`,
      },
    };
  }

  let targetUserId = reqRow.user_id ? String(reqRow.user_id) : '';
  if (!targetUserId) {
    const { data: matched } = await auth.adminClient
      .from('profiles')
      .select('id')
      .eq('phone', String(reqRow.submitted_phone))
      .maybeSingle();
    if (matched?.id) {
      targetUserId = String(matched.id);
    }
  }

  if (!targetUserId) {
    return {
      status: 404,
      body: { error: 'لا يوجد حساب مسجل مطابق لرقم الجوال المذكور في هذا الطلب.' },
    };
  }

  const temporaryPassword = customPassword || generateStrongTemporaryPassword();
  const pwdErr = validateStrongPasswordServer(temporaryPassword);
  if (pwdErr) {
    return { status: 400, body: { error: pwdErr } };
  }

  const { error: pwdUpdateErr } = await auth.adminClient.auth.admin.updateUserById(targetUserId, {
    password: temporaryPassword,
  });

  if (pwdUpdateErr) {
    return {
      status: 500,
      body: { error: `تعذّر تعيين كلمة المرور المؤقتة: ${pwdUpdateErr.message}` },
    };
  }

  await auth.adminClient
    .from('profiles')
    .update({ must_change_password: true })
    .eq('id', targetUserId);

  // Revoke any old sessions so previously issued JWTs are immediately invalidated
  await auth.adminClient.rpc('admin_revoke_user_sessions', { p_target_user_id: targetUserId });

  await auth.adminClient
    .from('password_recovery_requests')
    .update({
      user_id: targetUserId,
      status: 'completed',
      resolved_by: auth.actor.id,
      resolved_at: nowIso,
      resolution_note: resolutionNote || 'تم التحقق من رمز الهوية وتعيين كلمة مرور مؤقتة',
    })
    .eq('id', requestId);

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'password_recovery_requests',
    requestId,
    `اعتماد استعادة كلمة المرور بعد التحقق من الرمز للرقم ${reqRow.submitted_phone}`,
    {
      target_user_id: targetUserId,
      phone: reqRow.submitted_phone,
      verification_code_hint: maskedHint,
    }
  );

  // Temporary password is returned once in-memory to the verified admin and never persisted in plaintext
  return {
    status: 200,
    body: {
      resolved: true,
      status: 'completed',
      temporaryPassword,
      phone: reqRow.submitted_phone,
    },
  };
}

// ============================================================================
// Backup, Restore & Safe Legacy Migration (Preserved Intact)
// ============================================================================

export async function handleBackupExport(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const [settingsRes, membersRes, paymentsRes, attachmentsRes, logsRes] = await Promise.all([
    auth.adminClient.from('fund_settings').select('*').eq('id', 'main').maybeSingle(),
    auth.adminClient.from('family_members').select('*').order('name', { ascending: true }),
    auth.adminClient.from('monthly_payments').select('*').order('month_key', { ascending: false }),
    auth.adminClient.from('payment_attachments').select('*').order('created_at', { ascending: false }),
    auth.adminClient
      .from('activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500),
  ]);

  if (
    settingsRes.error ||
    membersRes.error ||
    paymentsRes.error ||
    attachmentsRes.error ||
    logsRes.error
  ) {
    return {
      status: 500,
      body: {
        error:
          settingsRes.error?.message ||
          membersRes.error?.message ||
          paymentsRes.error?.message ||
          attachmentsRes.error?.message ||
          logsRes.error?.message ||
          'تعذّر إنشاء النسخة الاحتياطية.',
      },
    };
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'backup',
    'fund_settings',
    'main',
    `تصدير نسخة احتياطية (${membersRes.data?.length ?? 0} فرد، ${paymentsRes.data?.length ?? 0} دفعة)`,
    {
      members_count: membersRes.data?.length ?? 0,
      payments_count: paymentsRes.data?.length ?? 0,
    }
  );

  return {
    status: 200,
    body: {
      version: 1,
      exportedAt: new Date().toISOString(),
      exportedBy: auth.actor.username,
      fundSettings: settingsRes.data,
      members: membersRes.data ?? [],
      payments: paymentsRes.data ?? [],
      attachments: attachmentsRes.data ?? [],
      activityLogs: logsRes.data ?? [],
    },
  };
}

interface IncomingMemberInput {
  id?: unknown;
  external_key?: unknown;
  externalKey?: unknown;
  name?: unknown;
  phone?: unknown;
  relation?: unknown;
  monthly_amount?: unknown;
  monthlyAmount?: unknown;
  start_month?: unknown;
  startMonth?: unknown;
  is_active?: unknown;
  isActive?: unknown;
}

interface IncomingPaymentInput {
  member_id?: unknown;
  memberId?: unknown;
  member_external_key?: unknown;
  memberName?: unknown;
  month_key?: unknown;
  monthKey?: unknown;
  expected_amount?: unknown;
  expectedAmount?: unknown;
  paid_amount?: unknown;
  paidAmount?: unknown;
  paid_date?: unknown;
  paidDate?: unknown;
  note?: unknown;
  last_reminded_at?: unknown;
  lastRemindedAt?: unknown;
}

async function importRecordsSafely(
  adminClient: SupabaseClient,
  actor: ServerProfile,
  payload: Record<string, unknown>,
  options: { overwriteExistingPayments: boolean; logAction: 'restore' | 'migrate' }
): Promise<ApiResult> {
  const rawMembers = Array.isArray(payload.members) ? (payload.members as IncomingMemberInput[]) : [];
  const rawPayments = Array.isArray(payload.payments)
    ? (payload.payments as IncomingPaymentInput[])
    : [];
  const rawSettings =
    payload.fundSettings && typeof payload.fundSettings === 'object'
      ? (payload.fundSettings as Record<string, unknown>)
      : null;

  if (rawMembers.length === 0 && rawPayments.length === 0 && !rawSettings) {
    return { status: 400, body: { error: 'ملف البيانات لا يحتوي على أي سجلات صالحة للاستيراد.' } };
  }

  if (rawSettings && options.logAction === 'restore') {
    const nextFundName = sanitizeText(rawSettings.fund_name ?? rawSettings.fundName, 80);
    const nextTemplate = sanitizeText(
      rawSettings.reminder_template ?? rawSettings.reminderTemplate,
      600
    );
    if (nextFundName || nextTemplate) {
      await adminClient
        .from('fund_settings')
        .update({
          ...(nextFundName ? { fund_name: nextFundName } : {}),
          ...(nextTemplate ? { reminder_template: nextTemplate } : {}),
          currency: 'د.ب',
          updated_by: actor.id,
        })
        .eq('id', 'main');
    }
  }

  const { data: existingMembers, error: loadMemErr } = await adminClient
    .from('family_members')
    .select('id, external_key, name, phone');

  if (loadMemErr) {
    return { status: 500, body: { error: `تعذّر قراءة الأعضاء الحاليين: ${loadMemErr.message}` } };
  }

  const byId = new Map<string, string>();
  const byExternalKey = new Map<string, string>();
  const byDedupeKey = new Map<string, string>();
  const byNameOnly = new Map<string, string>();

  (existingMembers ?? []).forEach((m) => {
    byId.set(m.id, m.id);
    if (m.external_key) byExternalKey.set(String(m.external_key), m.id);
    byDedupeKey.set(normalizeMemberDedupeKey(m.name, m.phone || ''), m.id);
    byNameOnly.set(m.name.trim().toLowerCase(), m.id);
  });

  const legacyToUuid = new Map<string, string>();
  let membersCreated = 0;
  let membersSkipped = 0;

  const currentMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;

  for (const item of rawMembers) {
    const name = sanitizeText(item.name, 80);
    if (!name) {
      membersSkipped += 1;
      continue;
    }
    const phone = normalizePhoneText(item.phone);
    const relation = sanitizeText(item.relation, 40);
    const monthlyAmount = clampAmount(item.monthly_amount ?? item.monthlyAmount ?? 0);
    const rawStart = String(item.start_month ?? item.startMonth ?? currentMonth).trim();
    const startMonth = MONTH_KEY_RE.test(rawStart) ? rawStart : currentMonth;
    const isActive =
      typeof item.is_active === 'boolean'
        ? item.is_active
        : typeof item.isActive === 'boolean'
          ? item.isActive
          : true;

    const legacyId = typeof item.id === 'string' ? item.id.trim() : '';
    const externalKeyRaw = String(item.external_key ?? item.externalKey ?? legacyId).trim();
    const externalKey = externalKeyRaw ? externalKeyRaw.slice(0, 120) : null;
    const dedupeKey = normalizeMemberDedupeKey(name, phone);

    const matchedId =
      (legacyId && byId.get(legacyId)) ||
      (externalKey && byExternalKey.get(externalKey)) ||
      byDedupeKey.get(dedupeKey) ||
      null;

    if (matchedId) {
      if (legacyId) legacyToUuid.set(legacyId, matchedId);
      if (externalKey) legacyToUuid.set(externalKey, matchedId);
      membersSkipped += 1;
      continue;
    }

    const insertPayload: Record<string, unknown> = {
      name,
      phone,
      relation,
      monthly_amount: monthlyAmount,
      start_month: startMonth,
      is_active: isActive,
      created_by: actor.id,
      updated_by: actor.id,
    };
    if (legacyId && UUID_RE.test(legacyId)) {
      insertPayload.id = legacyId;
    }
    if (externalKey) {
      insertPayload.external_key = externalKey;
    }

    const { data: inserted, error: insertErr } = await adminClient
      .from('family_members')
      .insert(insertPayload)
      .select('id')
      .single();

    if (insertErr || !inserted) {
      membersSkipped += 1;
      continue;
    }

    membersCreated += 1;
    byId.set(inserted.id, inserted.id);
    if (legacyId) legacyToUuid.set(legacyId, inserted.id);
    if (externalKey) {
      byExternalKey.set(externalKey, inserted.id);
      legacyToUuid.set(externalKey, inserted.id);
    }
    byDedupeKey.set(dedupeKey, inserted.id);
    byNameOnly.set(name.toLowerCase(), inserted.id);
  }

  const { data: existingPayments } = await adminClient
    .from('monthly_payments')
    .select('id, member_id, month_key');

  const existingPaymentSet = new Set<string>();
  (existingPayments ?? []).forEach((p) => {
    existingPaymentSet.add(`${p.member_id}_${p.month_key}`);
  });

  let paymentsCreated = 0;
  let paymentsUpdated = 0;
  let paymentsSkipped = 0;

  for (const item of rawPayments) {
    const rawMemberRef = String(item.member_id ?? item.memberId ?? '').trim();
    const rawExtRef = String(item.member_external_key ?? '').trim();
    const rawNameRef =
      typeof item.memberName === 'string' ? item.memberName.trim().toLowerCase() : '';
    const monthKey = String(item.month_key ?? item.monthKey ?? '').trim();

    if (!MONTH_KEY_RE.test(monthKey)) {
      paymentsSkipped += 1;
      continue;
    }

    const targetMemberId =
      legacyToUuid.get(rawMemberRef) ||
      byId.get(rawMemberRef) ||
      byExternalKey.get(rawMemberRef) ||
      (rawExtRef ? legacyToUuid.get(rawExtRef) || byExternalKey.get(rawExtRef) : undefined) ||
      (rawNameRef ? byNameOnly.get(rawNameRef) : undefined);

    if (!targetMemberId) {
      paymentsSkipped += 1;
      continue;
    }

    const pairKey = `${targetMemberId}_${monthKey}`;
    const alreadyExists = existingPaymentSet.has(pairKey);

    if (alreadyExists && !options.overwriteExistingPayments) {
      paymentsSkipped += 1;
      continue;
    }

    const expectedAmount = clampAmount(item.expected_amount ?? item.expectedAmount ?? 0);
    const paidAmount = clampAmount(item.paid_amount ?? item.paidAmount ?? 0);
    const status = computeStatus(paidAmount, expectedAmount);
    const rawDate = String(item.paid_date ?? item.paidDate ?? '').trim();
    const paidDate = status === 'unpaid' ? '' : DATE_STR_RE.test(rawDate) ? rawDate : '';
    const note = sanitizeText(item.note, 160);
    const remindedRaw = item.last_reminded_at ?? item.lastRemindedAt;
    const lastRemindedAt =
      typeof remindedRaw === 'string' && !Number.isNaN(Date.parse(remindedRaw))
        ? remindedRaw
        : null;

    const { error: upsertPayErr } = await adminClient.from('monthly_payments').upsert(
      {
        member_id: targetMemberId,
        month_key: monthKey,
        expected_amount: expectedAmount,
        paid_amount: paidAmount,
        status,
        paid_date: paidDate,
        note,
        last_reminded_at: lastRemindedAt,
        recorded_by: actor.id,
        updated_by: actor.id,
      },
      { onConflict: 'member_id,month_key' }
    );

    if (upsertPayErr) {
      paymentsSkipped += 1;
      continue;
    }

    existingPaymentSet.add(pairKey);
    if (alreadyExists) {
      paymentsUpdated += 1;
    } else {
      paymentsCreated += 1;
    }
  }

  const summary = {
    membersCreated,
    membersSkipped,
    paymentsCreated,
    paymentsUpdated,
    paymentsSkipped,
  };

  await logAdminActivity(
    adminClient,
    actor,
    options.logAction,
    'family_members',
    null,
    options.logAction === 'restore'
      ? `استعادة نسخة احتياطية (+${membersCreated} فرد، +${paymentsCreated} دفعة، تحديث ${paymentsUpdated})`
      : `ترحيل بيانات محلية (+${membersCreated} فرد، +${paymentsCreated} دفعة، تخطي ${membersSkipped + paymentsSkipped} مكرر)`,
    summary
  );

  return { status: 200, body: { summary } };
}

export async function handleBackupRestore(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  return importRecordsSafely(auth.adminClient, auth.actor, body, {
    overwriteExistingPayments: true,
    logAction: 'restore',
  });
}

export async function handleMigrateLocalData(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor']);
  if ('failure' in auth) return auth.failure;
  if (!hasServerFundSupervision(auth.actor, 'monthly')) {
    return {
      status: 403,
      body: {
        error:
          'صلاحية الإشراف الخاصة بك مخصصة لصندوق الجمع لشهر رمضان فقط ولا تشمل ترحيل بيانات صندوق الجمع الشهري.',
      },
    };
  }

  return importRecordsSafely(auth.adminClient, auth.actor, body, {
    overwriteExistingPayments: false,
    logAction: 'migrate',
  });
}

// ============================================================================
// SUBSCRIBER PAYMENT RECEIPTS (IMAGE / PDF) & SUPERVISOR APPROVAL WORKFLOW
// ============================================================================

const RECEIPT_STORAGE_BUCKET = 'fund-attachments';
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const ALLOWED_RECEIPT_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

type ServerReceiptFundType = 'monthly' | 'ramadan';
type ServerReceiptStatus = 'pending' | 'approved' | 'rejected';

interface ServerReceiptSubmission {
  id: string;
  attachmentId: string | null;
  memberId: string;
  memberName: string;
  fundType: ServerReceiptFundType;
  monthKey: string;
  claimedAmount: number;
  approvedAmount: number | null;
  paidDate: string;
  note: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  status: ServerReceiptStatus;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string;
}

function getTodayIsoDateServer(): string {
  return new Date().toISOString().slice(0, 10);
}

function mapLogRowToReceiptSubmission(
  row: Record<string, unknown>
): ServerReceiptSubmission | null {
  const meta =
    row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : null;
  if (!meta) return null;

  const id =
    typeof row.entity_id === 'string' && UUID_RE.test(row.entity_id)
      ? row.entity_id
      : typeof meta.id === 'string' && UUID_RE.test(meta.id)
        ? meta.id
        : '';
  const memberId =
    typeof meta.memberId === 'string' && UUID_RE.test(meta.memberId) ? meta.memberId : '';
  const monthKey =
    typeof meta.monthKey === 'string' && MONTH_KEY_RE.test(meta.monthKey) ? meta.monthKey : '';
  const storagePath = typeof meta.storagePath === 'string' ? meta.storagePath.trim() : '';

  if (!id || !memberId || !monthKey || !storagePath) return null;

  const fundType: ServerReceiptFundType = meta.fundType === 'ramadan' ? 'ramadan' : 'monthly';
  const rawStatus = String(meta.status || 'pending');
  const status: ServerReceiptStatus =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
  const claimedRaw = Number(meta.claimedAmount ?? 0);
  const claimedAmount =
    Number.isFinite(claimedRaw) && claimedRaw >= 0 ? Math.round(claimedRaw * 1000) / 1000 : 0;
  const approvedRaw =
    meta.approvedAmount === null || meta.approvedAmount === undefined
      ? null
      : Number(meta.approvedAmount);
  const approvedAmount =
    approvedRaw !== null && Number.isFinite(approvedRaw) && approvedRaw >= 0
      ? Math.round(approvedRaw * 1000) / 1000
      : null;

  return {
    id,
    attachmentId:
      typeof meta.attachmentId === 'string' && UUID_RE.test(meta.attachmentId)
        ? meta.attachmentId
        : null,
    memberId,
    memberName: sanitizeText(meta.memberName, 80) || 'مشترك',
    fundType,
    monthKey,
    claimedAmount,
    approvedAmount,
    paidDate:
      typeof meta.paidDate === 'string' && DATE_STR_RE.test(meta.paidDate) ? meta.paidDate : '',
    note: sanitizeText(meta.note, 160),
    fileName: sanitizeText(meta.fileName, 255) || 'receipt',
    mimeType:
      typeof meta.mimeType === 'string' && ALLOWED_RECEIPT_MIME_EXT[meta.mimeType]
        ? meta.mimeType
        : 'application/pdf',
    fileSize: Math.max(0, Number(meta.fileSize || 0)),
    storagePath,
    status,
    submittedBy: typeof meta.submittedBy === 'string' ? meta.submittedBy : '',
    submittedByName: sanitizeText(meta.submittedByName, 80) || 'مشترك',
    submittedAt:
      typeof meta.submittedAt === 'string' && meta.submittedAt
        ? meta.submittedAt
        : String(row.created_at || new Date().toISOString()),
    reviewedBy: typeof meta.reviewedBy === 'string' && meta.reviewedBy ? meta.reviewedBy : null,
    reviewedByName:
      typeof meta.reviewedByName === 'string' && meta.reviewedByName
        ? sanitizeText(meta.reviewedByName, 80)
        : null,
    reviewedAt: typeof meta.reviewedAt === 'string' && meta.reviewedAt ? meta.reviewedAt : null,
    reviewNote: sanitizeText(meta.reviewNote, 160),
  };
}

async function loadLatestReceiptSubmissionsInternal(
  adminClient: SupabaseClient
): Promise<{ submissions: ServerReceiptSubmission[]; error: string | null }> {
  const { data, error } = await adminClient
    .from('activity_logs')
    .select('id, entity_id, metadata, created_at')
    .eq('entity_type', 'payment_receipt')
    .order('created_at', { ascending: false })
    .limit(3000);

  if (error) {
    return { submissions: [], error: error.message };
  }

  const latestById = new Map<string, ServerReceiptSubmission>();
  for (const row of data ?? []) {
    const parsed = mapLogRowToReceiptSubmission(row as Record<string, unknown>);
    if (!parsed) continue;
    if (!latestById.has(parsed.id)) {
      latestById.set(parsed.id, parsed);
    }
  }

  const submissions = Array.from(latestById.values()).sort((a, b) =>
    b.submittedAt.localeCompare(a.submittedAt)
  );
  return { submissions, error: null };
}

export async function handleListReceiptSubmissions(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin', 'supervisor', 'viewer', 'member']);
  if ('failure' in auth) return auth.failure;

  const isMemberOnly = auth.actor.role === 'member';
  const linkedMemberId =
    typeof auth.actor.linked_member_id === 'string' && UUID_RE.test(auth.actor.linked_member_id)
      ? auth.actor.linked_member_id
      : null;

  if (isMemberOnly && !linkedMemberId) {
    return { status: 200, body: { submissions: [] } };
  }

  const { submissions, error } = await loadLatestReceiptSubmissionsInternal(auth.adminClient);
  if (error) {
    return {
      status: 500,
      body: { error: `تعذّر تحميل سجل أرصدة الدفع: ${error}` },
    };
  }

  const scoped = isMemberOnly
    ? submissions.filter((s) => s.memberId === linkedMemberId)
    : submissions;

  return {
    status: 200,
    body: { submissions: scoped },
  };
}

export async function handleMutateReceiptSubmission(
  authHeader: string | string[] | undefined,
  body: Record<string, unknown>
): Promise<ApiResult> {
  const mode = typeof body.mode === 'string' ? body.mode.trim() : '';

  // --------------------------------------------------------------------------
  // MODE 1: Generate short-lived signed read URL to preview/download receipt
  // --------------------------------------------------------------------------
  if (mode === 'signed-url') {
    const auth = await authenticateRequest(authHeader, ['admin', 'supervisor', 'viewer', 'member']);
    if ('failure' in auth) return auth.failure;

    const submissionId = typeof body.submissionId === 'string' ? body.submissionId.trim() : '';
    if (!UUID_RE.test(submissionId)) {
      return { status: 400, body: { error: 'معرّف ملف الرصيد غير صالح.' } };
    }

    const { submissions, error } = await loadLatestReceiptSubmissionsInternal(auth.adminClient);
    if (error) {
      return { status: 500, body: { error: 'تعذّر التحقق من ملف الرصيد.' } };
    }

    const target = submissions.find((s) => s.id === submissionId);
    if (!target) {
      return { status: 404, body: { error: 'لم يتم العثور على ملف الرصيد المطلوب.' } };
    }

    if (auth.actor.role === 'member') {
      if (!auth.actor.linked_member_id || auth.actor.linked_member_id !== target.memberId) {
        return { status: 403, body: { error: 'لا تملك صلاحية عرض هذا الرصيد.' } };
      }
    }

    const { data: signed, error: signErr } = await auth.adminClient.storage
      .from(RECEIPT_STORAGE_BUCKET)
      .createSignedUrl(target.storagePath, 300);

    if (signErr || !signed?.signedUrl) {
      return {
        status: 500,
        body: { error: 'تعذّر إنشاء رابط عرض ملف الرصيد. يرجى المحاولة مجدداً.' },
      };
    }

    return {
      status: 200,
      body: {
        signedUrl: signed.signedUrl,
        mimeType: target.mimeType,
        fileName: target.fileName,
      },
    };
  }

  // --------------------------------------------------------------------------
  // MODE 2 & 3: Prepare signed upload URL & confirm receipt upload
  // --------------------------------------------------------------------------
  if (mode === 'prepare-upload' || mode === 'confirm-upload') {
    const auth = await authenticateRequest(authHeader, ['admin', 'supervisor', 'member']);
    if ('failure' in auth) return auth.failure;

    const fundType: ServerReceiptFundType =
      body.fundType === 'ramadan' ? 'ramadan' : body.fundType === 'monthly' ? 'monthly' : 'monthly';
    if (body.fundType !== 'monthly' && body.fundType !== 'ramadan') {
      return { status: 400, body: { error: 'يرجى تحديد الصندوق (الشهري أو شهر رمضان).' } };
    }

    const monthKey = typeof body.monthKey === 'string' ? body.monthKey.trim() : '';
    if (!MONTH_KEY_RE.test(monthKey)) {
      return { status: 400, body: { error: 'صيغة الشهر غير صالحة.' } };
    }

    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const ext = ALLOWED_RECEIPT_MIME_EXT[mimeType];
    if (!ext) {
      return {
        status: 400,
        body: { error: 'نوع الملف غير مدعوم. يُسمح فقط بصور (JPG، PNG، WEBP) أو ملف PDF.' },
      };
    }

    const fileSize = Number(body.fileSize ?? 0);
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_RECEIPT_BYTES) {
      return {
        status: 400,
        body: { error: 'حجم ملف الرصيد يجب ألا يتجاوز 10 ميجابايت.' },
      };
    }

    const actorLinkedId =
      typeof auth.actor.linked_member_id === 'string' && UUID_RE.test(auth.actor.linked_member_id)
        ? auth.actor.linked_member_id
        : null;
    const requestedMemberId =
      typeof body.memberId === 'string' && UUID_RE.test(body.memberId.trim())
        ? body.memberId.trim()
        : null;

    let targetMemberId: string | null = null;
    if (auth.actor.role === 'member') {
      if (!actorLinkedId) {
        return {
          status: 403,
          body: {
            error:
              'حسابك غير مربوط بعد بسجلك العائلي. تواصل مع مدير النظام لربط حسابك قبل رفع رصيد الدفع.',
          },
        };
      }
      if (requestedMemberId && requestedMemberId !== actorLinkedId) {
        return { status: 403, body: { error: 'يمكنك رفع رصيد الدفع لسجلك الشخصي فقط.' } };
      }
      targetMemberId = actorLinkedId;
    } else {
      targetMemberId = requestedMemberId || actorLinkedId;
      if (!targetMemberId) {
        return { status: 400, body: { error: 'يرجى تحديد المشترك المرتبط برصيد الدفع.' } };
      }
      if (targetMemberId !== actorLinkedId && !hasServerFundSupervision(auth.actor, fundType)) {
        return {
          status: 403,
          body: { error: 'لا تملك صلاحية رفع رصيد دفع بالنيابة عن مشترك في هذا الصندوق.' },
        };
      }
    }

    const { data: memberRow, error: memberErr } = await auth.adminClient
      .from('family_members')
      .select('id, name')
      .eq('id', targetMemberId)
      .maybeSingle();

    if (memberErr || !memberRow) {
      return { status: 404, body: { error: 'لم يتم العثور على سجل المشترك.' } };
    }

    if (mode === 'prepare-upload') {
      // Ensure private bucket exists gracefully
      try {
        await auth.adminClient.storage.createBucket(RECEIPT_STORAGE_BUCKET, {
          public: false,
          fileSizeLimit: MAX_RECEIPT_BYTES,
          allowedMimeTypes: Object.keys(ALLOWED_RECEIPT_MIME_EXT),
        });
      } catch {
        // Already exists
      }

      const submissionId = crypto.randomUUID();
      const storagePath = `receipts/${fundType}/${monthKey}/${targetMemberId}/${submissionId}.${ext}`;

      const { data: signedUpload, error: uploadUrlErr } = await auth.adminClient.storage
        .from(RECEIPT_STORAGE_BUCKET)
        .createSignedUploadUrl(storagePath);

      if (uploadUrlErr || !signedUpload?.token) {
        return {
          status: 500,
          body: {
            error: `تعذّر تجهيز رفع ملف الرصيد: ${uploadUrlErr?.message || 'خدمة التخزين غير متاحة'}`,
          },
        };
      }

      return {
        status: 200,
        body: {
          submissionId,
          memberId: targetMemberId,
          storagePath,
          uploadToken: signedUpload.token,
        },
      };
    }

    // mode === 'confirm-upload'
    const submissionId = typeof body.submissionId === 'string' ? body.submissionId.trim() : '';
    if (!UUID_RE.test(submissionId)) {
      return { status: 400, body: { error: 'معرّف عملية رفع الرصيد غير صالح.' } };
    }

    const expectedStoragePath = `receipts/${fundType}/${monthKey}/${targetMemberId}/${submissionId}.${ext}`;
    const providedStoragePath = typeof body.storagePath === 'string' ? body.storagePath.trim() : '';
    if (providedStoragePath !== expectedStoragePath) {
      return { status: 400, body: { error: 'مسار ملف الرصيد المرفوع غير صالح.' } };
    }

    const claimedRaw = Number(body.claimedAmount ?? 0);
    if (!Number.isFinite(claimedRaw) || claimedRaw <= 0 || claimedRaw > 1000000) {
      return { status: 400, body: { error: 'يرجى إدخال مبلغ دفع صالح أكبر من صفر.' } };
    }
    const claimedAmount = Math.round(claimedRaw * 1000) / 1000;

    const rawPaidDate =
      typeof body.paidDate === 'string' && body.paidDate.trim()
        ? body.paidDate.trim()
        : getTodayIsoDateServer();
    if (!DATE_STR_RE.test(rawPaidDate)) {
      return { status: 400, body: { error: 'صيغة تاريخ الدفع غير صالحة.' } };
    }

    // Verify object was genuinely uploaded to Storage
    const { data: verifySigned, error: verifyErr } = await auth.adminClient.storage
      .from(RECEIPT_STORAGE_BUCKET)
      .createSignedUrl(expectedStoragePath, 60);

    if (verifyErr || !verifySigned?.signedUrl) {
      return {
        status: 400,
        body: { error: 'لم يتم العثور على الملف المرفوع في المخزن السحابي. يرجى إعادة المحاولة.' },
      };
    }

    const memberName = sanitizeText(memberRow.name, 80) || 'مشترك';
    const safeFileName = sanitizeText(body.fileName, 255) || `receipt.${ext}`;
    const note = sanitizeText(body.note, 160);
    const fundLabel =
      fundType === 'ramadan' ? 'صندوق الجمع لشهر رمضان' : 'صندوق الجمع الشهري';
    const attachmentTitle =
      `رصيد دفع (${fundLabel} - ${monthKey}) — ${memberName}`.slice(0, 140);

    let attachmentId: string | null = null;
    const { data: insertedAtt } = await auth.adminClient
      .from('payment_attachments')
      .insert({
        member_id: targetMemberId,
        payment_id: null,
        month_key: monthKey,
        title: attachmentTitle,
        file_name: safeFileName,
        mime_type: mimeType,
        file_size: Math.round(fileSize),
        storage_path: expectedStoragePath,
        uploaded_by: auth.actor.id,
      })
      .select('id')
      .maybeSingle();

    if (insertedAtt && typeof insertedAtt.id === 'string') {
      attachmentId = insertedAtt.id;
    }

    const nowIso = new Date().toISOString();
    const submittedByName =
      sanitizeText(auth.actor.full_name, 80) || auth.actor.username || memberName;

    const submission: ServerReceiptSubmission = {
      id: submissionId,
      attachmentId,
      memberId: targetMemberId,
      memberName,
      fundType,
      monthKey,
      claimedAmount,
      approvedAmount: null,
      paidDate: rawPaidDate,
      note,
      fileName: safeFileName,
      mimeType,
      fileSize: Math.round(fileSize),
      storagePath: expectedStoragePath,
      status: 'pending',
      submittedBy: auth.actor.id,
      submittedByName,
      submittedAt: nowIso,
      reviewedBy: null,
      reviewedByName: null,
      reviewedAt: null,
      reviewNote: '',
    };

    const { error: logErr } = await auth.adminClient.from('activity_logs').insert({
      actor_id: auth.actor.id,
      actor_name: submittedByName,
      actor_role: auth.actor.role,
      action: 'create',
      entity_type: 'payment_receipt',
      entity_id: submissionId,
      summary: `رفع رصيد دفع بانتظار موافقة المشرف (${fundLabel} - ${monthKey}): ${memberName} (${claimedAmount} د.ب)`,
      metadata: submission,
    });

    if (logErr) {
      return {
        status: 500,
        body: { error: `تعذّر تسجيل طلب مراجعة الرصيد: ${logErr.message}` },
      };
    }

    return {
      status: 201,
      body: { submission },
    };
  }

  // --------------------------------------------------------------------------
  // MODE 4: Supervisor / Admin Approval or Rejection of Uploaded Receipt
  // --------------------------------------------------------------------------
  if (mode === 'review') {
    const auth = await authenticateRequest(authHeader, ['admin', 'supervisor']);
    if ('failure' in auth) return auth.failure;

    const submissionId = typeof body.submissionId === 'string' ? body.submissionId.trim() : '';
    if (!UUID_RE.test(submissionId)) {
      return { status: 400, body: { error: 'معرّف رصيد الدفع غير صالح.' } };
    }

    const decision =
      body.decision === 'approved'
        ? 'approved'
        : body.decision === 'rejected'
          ? 'rejected'
          : null;
    if (!decision) {
      return { status: 400, body: { error: 'يرجى تحديد قرار المراجعة (موافقة أو رفض).' } };
    }

    const { submissions, error } = await loadLatestReceiptSubmissionsInternal(auth.adminClient);
    if (error) {
      return { status: 500, body: { error: 'تعذّر قراءة بيانات رصيد الدفع.' } };
    }

    const existing = submissions.find((s) => s.id === submissionId);
    if (!existing) {
      return { status: 404, body: { error: 'لم يتم العثور على رصيد الدفع المطلوب.' } };
    }

    if (!hasServerFundSupervision(auth.actor, existing.fundType)) {
      const targetLabel =
        existing.fundType === 'ramadan' ? 'صندوق الجمع لشهر رمضان' : 'صندوق الجمع الشهري';
      return {
        status: 403,
        body: {
          error: `صلاحية الإشراف الخاصة بك لا تشمل اعتماد أرصدة الدفع في ${targetLabel}.`,
        },
      };
    }

    const reviewNote = sanitizeText(body.reviewNote, 160);
    const addToExisting = Boolean(body.addToExisting);
    const rawPaidDate =
      typeof body.paidDate === 'string' && body.paidDate.trim()
        ? body.paidDate.trim()
        : existing.paidDate || getTodayIsoDateServer();
    if (!DATE_STR_RE.test(rawPaidDate)) {
      return { status: 400, body: { error: 'صيغة تاريخ الدفع غير صالحة.' } };
    }

    let approvedAmount: number | null = null;

    if (decision === 'approved') {
      const amtRaw =
        body.approvedAmount !== undefined && body.approvedAmount !== null
          ? Number(body.approvedAmount)
          : existing.claimedAmount;
      if (!Number.isFinite(amtRaw) || amtRaw <= 0 || amtRaw > 1000000) {
        return { status: 400, body: { error: 'يرجى إدخال مبلغ معتمد صالح أكبر من صفر.' } };
      }
      approvedAmount = Math.round(amtRaw * 1000) / 1000;

      const { data: memberRow, error: memberErr } = await auth.adminClient
        .from('family_members')
        .select('id, name, monthly_amount')
        .eq('id', existing.memberId)
        .maybeSingle();

      if (memberErr || !memberRow) {
        return { status: 404, body: { error: 'لم يتم العثور على سجل المشترك المرتبط بالرصيد.' } };
      }

      const nowIso = new Date().toISOString();
      const paymentNote =
        reviewNote || existing.note || 'سداد بموجب رصيد دفع معتمد من المشرف';

      if (existing.fundType === 'monthly') {
        const { data: existingPay } = await auth.adminClient
          .from('monthly_payments')
          .select('id, expected_amount, paid_amount')
          .eq('member_id', existing.memberId)
          .eq('month_key', existing.monthKey)
          .maybeSingle();

        const expectedAmt =
          existingPay && Number.isFinite(Number(existingPay.expected_amount))
            ? Math.round(Number(existingPay.expected_amount) * 1000) / 1000
            : Math.round(Number(memberRow.monthly_amount || 0) * 1000) / 1000;
        const prevPaid =
          existingPay && Number.isFinite(Number(existingPay.paid_amount))
            ? Number(existingPay.paid_amount)
            : 0;
        const finalPaid =
          Math.round((addToExisting ? prevPaid + approvedAmount : approvedAmount) * 1000) / 1000;
        const nextStatus = computeServerPaymentStatus(finalPaid, expectedAmt);

        const { data: upsertedPay, error: payErr } = await auth.adminClient
          .from('monthly_payments')
          .upsert(
            {
              member_id: existing.memberId,
              month_key: existing.monthKey,
              expected_amount: expectedAmt,
              paid_amount: finalPaid,
              status: nextStatus,
              paid_date: nextStatus === 'unpaid' ? '' : rawPaidDate,
              note: paymentNote.slice(0, 160),
              recorded_by: auth.actor.id,
              updated_by: auth.actor.id,
            },
            { onConflict: 'member_id,month_key' }
          )
          .select('id')
          .single();

        if (payErr) {
          return {
            status: 500,
            body: { error: `تعذّر تسجيل الدفعة الشهرية عند اعتماد الرصيد: ${payErr.message}` },
          };
        }

        if (existing.attachmentId && upsertedPay?.id) {
          await auth.adminClient
            .from('payment_attachments')
            .update({ payment_id: upsertedPay.id })
            .eq('id', existing.attachmentId);
        }
      } else {
        // existing.fundType === 'ramadan'
        const settingsList = await listRamadanMemberSettingsInternal(
          auth.adminClient,
          false,
          null
        );
        const memberSetting = settingsList.find((s) => s.memberId === existing.memberId);
        let expectedAmt = memberSetting
          ? memberSetting.monthlyAmount
          : RAMADAN_DEFAULT_AMOUNT_SERVER;
        let prevPaid = 0;

        const { data: existingRamRow, error: existingRamErr } = await auth.adminClient
          .from('ramadan_payments')
          .select('expected_amount, paid_amount')
          .eq('member_id', existing.memberId)
          .eq('month_key', existing.monthKey)
          .maybeSingle();

        if (!existingRamErr && existingRamRow) {
          expectedAmt = Math.round(Number(existingRamRow.expected_amount || expectedAmt) * 1000) / 1000;
          prevPaid = Number(existingRamRow.paid_amount || 0);
        } else if (existingRamErr && isMissingRamadanSchemaError(existingRamErr)) {
          const { data: fallbackLogs } = await auth.adminClient
            .from('activity_logs')
            .select('id, entity_id, metadata, created_at')
            .eq('entity_type', 'ramadan_payment')
            .eq('entity_id', `${existing.memberId}_${existing.monthKey}`)
            .order('created_at', { ascending: false })
            .limit(1);
          const parsedFallback =
            fallbackLogs && fallbackLogs[0]
              ? mapActivityLogToRamadanPayment(fallbackLogs[0] as Record<string, unknown>)
              : null;
          if (parsedFallback) {
            expectedAmt = parsedFallback.expectedAmount;
            prevPaid = parsedFallback.paidAmount;
          }
        }

        const finalPaid =
          Math.round((addToExisting ? prevPaid + approvedAmount : approvedAmount) * 1000) / 1000;
        const nextStatus = computeServerPaymentStatus(finalPaid, expectedAmt);

        const { error: ramUpsertErr } = await auth.adminClient.from('ramadan_payments').upsert(
          {
            member_id: existing.memberId,
            month_key: existing.monthKey,
            expected_amount: expectedAmt,
            paid_amount: finalPaid,
            status: nextStatus,
            paid_date: nextStatus === 'unpaid' ? '' : rawPaidDate,
            note: paymentNote.slice(0, 160),
            recorded_by: auth.actor.id,
            updated_by: auth.actor.id,
            updated_at: nowIso,
          },
          { onConflict: 'member_id,month_key' }
        );

        if (ramUpsertErr) {
          if (!isMissingRamadanSchemaError(ramUpsertErr)) {
            return {
              status: 500,
              body: {
                error: `تعذّر تسجيل دفعة صندوق شهر رمضان عند اعتماد الرصيد: ${ramUpsertErr.message}`,
              },
            };
          }

          const { error: fallbackInsertErr } = await auth.adminClient
            .from('activity_logs')
            .insert({
              actor_id: auth.actor.id,
              actor_name: auth.actor.full_name || auth.actor.username || 'مشرف الصندوق',
              actor_role: auth.actor.role,
              action: 'update',
              entity_type: 'ramadan_payment',
              entity_id: `${existing.memberId}_${existing.monthKey}`,
              summary: `اعتماد رصيد دفع لصندوق شهر رمضان (${existing.monthKey}): ${existing.memberName} (${finalPaid} د.ب)`,
              metadata: {
                memberId: existing.memberId,
                monthKey: existing.monthKey,
                expectedAmount: expectedAmt,
                paidAmount: finalPaid,
                status: nextStatus,
                paidDate: nextStatus === 'unpaid' ? '' : rawPaidDate,
                note: paymentNote.slice(0, 160),
                lastRemindedAt: null,
                recordedBy: auth.actor.id,
                updatedBy: auth.actor.id,
                updatedAt: nowIso,
              },
            });

          if (fallbackInsertErr) {
            return {
              status: 500,
              body: {
                error: `تعذّر حفظ دفعة صندوق شهر رمضان: ${fallbackInsertErr.message}`,
              },
            };
          }
        }
      }
    }

    const reviewedAt = new Date().toISOString();
    const reviewedByName =
      sanitizeText(auth.actor.full_name, 80) || auth.actor.username || 'مشرف الصندوق';
    const fundLabel =
      existing.fundType === 'ramadan' ? 'صندوق الجمع لشهر رمضان' : 'صندوق الجمع الشهري';

    const updatedSubmission: ServerReceiptSubmission = {
      ...existing,
      status: decision,
      approvedAmount: decision === 'approved' ? approvedAmount : null,
      paidDate: decision === 'approved' ? rawPaidDate : existing.paidDate,
      reviewedBy: auth.actor.id,
      reviewedByName,
      reviewedAt,
      reviewNote,
    };

    const summary =
      decision === 'approved'
        ? `موافقة المشرف على رصيد الدفع (${fundLabel} - ${existing.monthKey}): ${existing.memberName} (${approvedAmount} د.ب)`
        : `رفض رصيد الدفع (${fundLabel} - ${existing.monthKey}): ${existing.memberName}${
            reviewNote ? ` — السبب: ${reviewNote}` : ''
          }`;

    const { error: reviewLogErr } = await auth.adminClient.from('activity_logs').insert({
      actor_id: auth.actor.id,
      actor_name: reviewedByName,
      actor_role: auth.actor.role,
      action: 'update',
      entity_type: 'payment_receipt',
      entity_id: existing.id,
      summary,
      metadata: updatedSubmission,
    });

    if (reviewLogErr) {
      return {
        status: 500,
        body: { error: `تعذّر حفظ قرار مراجعة الرصيد: ${reviewLogErr.message}` },
      };
    }

    return {
      status: 200,
      body: { submission: updatedSubmission },
    };
  }

  return { status: 400, body: { error: 'عملية غير مدعومة على أرصدة الدفع.' } };
}
