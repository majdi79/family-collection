import crypto from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export type ServerUserRole = 'admin' | 'supervisor' | 'user';
export type ServerAccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export interface ServerProfile {
  id: string;
  username: string;
  email: string | null;
  full_name: string;
  phone: string;
  role: ServerUserRole;
  account_status: ServerAccountStatus;
  is_active: boolean;
  approved_by: string | null;
  approved_at: string | null;
  status_reason: string;
  must_change_password: boolean;
  created_at: string;
  updated_at: string;
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

const VALID_ROLES: ServerUserRole[] = ['admin', 'supervisor', 'user'];
const VALID_ACCOUNT_STATUSES: ServerAccountStatus[] = [
  'pending',
  'approved',
  'rejected',
  'suspended',
];
const SYNTHETIC_EMAIL_DOMAIN = '@familyfund.local';
const PHONE_AUTH_EMAIL_DOMAIN = '@users.familyfund.app';
const MONTH_KEY_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const DATE_STR_RE = /^(|[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const BAHRAIN_E164_RE = /^\+973[1-9][0-9]{7}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PROFILE_SELECT_FIELDS =
  'id, username, email, full_name, phone, role, account_status, is_active, approved_by, approved_at, status_reason, must_change_password, created_at, updated_at';

export function getSupabaseServerConfig(): {
  url: string;
  serviceRoleKey: string;
} {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceRoleKey };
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
  if (password.length < 8) {
    return 'كلمة المرور يجب أن تتكون من 8 أحرف على الأقل.';
  }
  if (password.length > 128) {
    return 'كلمة المرور طويلة جداً (الحد الأقصى 128 حرفاً).';
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'كلمة المرور يجب أن تحتوي على حرف إنجليزي كبير (A-Z)، وحرف صغير (a-z)، ورقم واحد على الأقل.';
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
  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function generateVerificationCode(): string {
  return `FC-${crypto.randomInt(1000, 10000)}`;
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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
  action: 'backup' | 'restore' | 'migrate' | 'user_manage',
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

// ============================================================================
// Public Self-Registration, Password Recovery Request & One-Time Admin Init
// ============================================================================

export async function handlePhoneRegister(body: Record<string, unknown>): Promise<ApiResult> {
  const adminClient = createSupabaseAdminClient();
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

  // Enforce unique Bahrain phone number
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

  // Create user via Supabase Auth Admin API using phone-as-username email alias (zero SMS cost, no plaintext password)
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
      role: 'user',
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
      role: 'user',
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
      body: { error: 'تعذّر حفظ ملف الحساب في قاعدة البيانات. تأكد من تنفيذ سكربت الترحيل SQL.' },
    };
  }

  await logAdminActivity(
    adminClient,
    { id: created.user.id, full_name: fullName, username: normalizedPhone, role: 'user' },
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
  body: Record<string, unknown>
): Promise<ApiResult> {
  const adminClient = createSupabaseAdminClient();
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

  // Rate limit: max 3 pending requests per phone in last 24 hours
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

  // Silently match profile without exposing whether phone exists in response
  const { data: matchedProfile } = await adminClient
    .from('profiles')
    .select('id')
    .eq('phone', normalizedPhone)
    .maybeSingle();

  const verificationCode = generateVerificationCode();

  const { error: insertErr } = await adminClient.from('password_recovery_requests').insert({
    user_id: matchedProfile?.id ?? null,
    submitted_full_name: fullName,
    submitted_phone: normalizedPhone,
    verification_code: verificationCode,
    identity_note: identityNote,
    status: 'pending',
  });

  if (insertErr) {
    return {
      status: 500,
      body: {
        error: 'تعذّر تسجيل طلب الاستعادة. تأكد من تنفيذ ملف الترحيل supabase_phone_auth_migration.sql.',
      },
    };
  }

  return {
    status: 201,
    body: {
      submitted: true,
      verificationCode,
      phone: normalizedPhone,
      message:
        'تم إرسال طلب استعادة كلمة المرور إلى مدير النظام. يرجى التواصل مع المدير وتزويده برمز التحقق أدناه لتأكيد هويتك واستلام كلمة مرور مؤقتة.',
    },
  };
}

/**
 * Secure one-time initial administrator initialization endpoint.
 * Protected by server-only ADMIN_BOOTSTRAP_SECRET and permanently locked
 * as soon as any approved administrator exists.
 */
export async function handleBootstrapAdmin(body: Record<string, unknown>): Promise<ApiResult> {
  const adminClient = createSupabaseAdminClient();
  if (!adminClient) {
    return {
      status: 503,
      body: {
        error: 'إعدادات Supabase Server غير مكتملة (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).',
      },
    };
  }

  const configuredSecret = (process.env.ADMIN_BOOTSTRAP_SECRET || '').trim();
  if (configuredSecret.length < 16) {
    return {
      status: 403,
      body: {
        error:
          'تهيئة المدير عبر الواجهة غير مفعّلة. لتهيئة أول مدير، نفّذ استعلام الترقية في Supabase SQL Editor أو عيّن متغير ADMIN_BOOTSTRAP_SECRET بطول 16 حرفاً على الأقل.',
      },
    };
  }

  const providedSecret = typeof body.bootstrapSecret === 'string' ? body.bootstrapSecret.trim() : '';
  if (!providedSecret || !timingSafeCompare(configuredSecret, providedSecret)) {
    return { status: 403, body: { error: 'رمز التهيئة غير صحيح.' } };
  }

  const { count: existingAdmins } = await adminClient
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'admin')
    .eq('account_status', 'approved')
    .eq('is_active', true);

  if ((existingAdmins ?? 0) > 0) {
    return {
      status: 403,
      body: { error: 'تمت تهيئة مدير النظام مسبقاً ولا يمكن إعادة استخدام هذه الأداة.' },
    };
  }

  const fullName = sanitizeText(body.fullName, 80);
  const normalizedPhone = normalizeBahrainPhoneServer(body.phone);
  const password = typeof body.password === 'string' ? body.password : '';

  if (fullName.length < 2) {
    return { status: 400, body: { error: 'يرجى إدخال الاسم الكامل للمدير.' } };
  }
  if (!isValidBahrainPhoneServer(normalizedPhone)) {
    return { status: 400, body: { error: 'يرجى إدخال رقم جوال بحريني صحيح (+973XXXXXXXX).' } };
  }
  const pwdErr = validateStrongPasswordServer(password);
  if (pwdErr) {
    return { status: 400, body: { error: pwdErr } };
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
      role: 'admin',
      account_status: 'approved',
      provisioned_by_admin: true,
    },
  });

  if (createErr || !created?.user) {
    return {
      status: 400,
      body: { error: createErr?.message || 'تعذّر إنشاء حساب المدير الأول.' },
    };
  }

  const nowIso = new Date().toISOString();
  const { error: upsertErr } = await adminClient.from('profiles').upsert(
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
  );

  if (upsertErr) {
    await adminClient.auth.admin.deleteUser(created.user.id);
    return { status: 500, body: { error: `تعذّر حفظ ملف المدير: ${upsertErr.message}` } };
  }

  await logAdminActivity(
    adminClient,
    { id: created.user.id, full_name: fullName, username: normalizedPhone, role: 'admin' },
    'user_manage',
    'profiles',
    created.user.id,
    `تهيئة أول مدير للنظام: ${fullName} (${normalizedPhone})`,
    { phone: normalizedPhone, role: 'admin' }
  );

  return {
    status: 201,
    body: {
      initialized: true,
      phone: normalizedPhone,
      message: 'تمت تهيئة حساب مدير النظام الأول بنجاح. يمكنك تسجيل الدخول الآن.',
    },
  };
}

// ============================================================================
// Authenticated Request Guard (Enforces Approved Status + Role)
// ============================================================================

export async function authenticateRequest(
  authHeader: string | string[] | undefined,
  allowedRoles: ServerUserRole[]
): Promise<{ adminClient: SupabaseClient; actor: ServerProfile } | { failure: ApiResult }> {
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

  const token = extractBearerToken(authHeader);
  if (!token) {
    return {
      failure: {
        status: 401,
        body: { error: 'يلزم تسجيل الدخول للوصول إلى هذه الخدمة.' },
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

  const typedProfile = profile as ServerProfile;
  if (typedProfile.account_status !== 'approved' || !typedProfile.is_active) {
    const statusMsg =
      typedProfile.account_status === 'pending'
        ? 'حسابك ما زال بانتظار موافقة مدير النظام.'
        : typedProfile.account_status === 'rejected'
          ? 'تم رفض طلب تسجيل هذا الحساب.'
          : 'هذا الحساب معلّق حالياً. يرجى التواصل مع مدير النظام.';
    return {
      failure: {
        status: 403,
        body: { error: statusMsg },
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
// Admin User Management & Approval Handlers
// ============================================================================

export async function handleListUsers(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const { data, error } = await auth.adminClient
    .from('profiles')
    .select(PROFILE_SELECT_FIELDS)
    .order('created_at', { ascending: false });

  if (error) {
    return { status: 500, body: { error: `تعذّر تحميل قائمة المستخدمين: ${error.message}` } };
  }

  return { status: 200, body: { users: data ?? [] } };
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
  const role =
    typeof body.role === 'string' && VALID_ROLES.includes(body.role as ServerUserRole)
      ? (body.role as ServerUserRole)
      : 'user';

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
        must_change_password: true,
      },
      { onConflict: 'id' }
    )
    .select(PROFILE_SELECT_FIELDS)
    .single();

  if (upsertErr) {
    return {
      status: 500,
      body: { error: `تم إنشاء الحساب لكن تعذّر حفظ الصلاحية: ${upsertErr.message}` },
    };
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    created.user.id,
    `إنشاء واعتماد مستخدم جديد: ${fullName} (${phone || username} · ${role})`,
    { target_username: username, phone, role, account_status: 'approved' }
  );

  return { status: 201, body: { user: profileRow } };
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

  const nextRole: ServerUserRole =
    typeof body.role === 'string' && VALID_ROLES.includes(body.role as ServerUserRole)
      ? (body.role as ServerUserRole)
      : (target.role as ServerUserRole);

  let nextAccountStatus: ServerAccountStatus = target.account_status as ServerAccountStatus;
  if (
    typeof body.accountStatus === 'string' &&
    VALID_ACCOUNT_STATUSES.includes(body.accountStatus as ServerAccountStatus)
  ) {
    nextAccountStatus = body.accountStatus as ServerAccountStatus;
  } else if (typeof body.isActive === 'boolean') {
    nextAccountStatus = body.isActive ? 'approved' : 'suspended';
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

  let nextPhone = target.phone || '';
  if (typeof body.phone === 'string' && body.phone.trim() !== target.phone) {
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
  }

  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  const removingAdminPrivileges =
    target.role === 'admin' &&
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
        body: { error: 'لا يمكن تعليق أو رفض أو تخفيض صلاحية آخر مدير نظام معتمد.' },
      };
    }
  }

  let mustChangePassword = Boolean(target.must_change_password);
  if (newPassword) {
    const pwdErr = validateStrongPasswordServer(newPassword);
    if (pwdErr) {
      return { status: 400, body: { error: pwdErr } };
    }
    const { error: pwdErrUpdate } = await auth.adminClient.auth.admin.updateUserById(userId, {
      password: newPassword,
    });
    if (pwdErrUpdate) {
      return { status: 500, body: { error: `تعذّر تحديث كلمة المرور: ${pwdErrUpdate.message}` } };
    }
    mustChangePassword = true;
  }

  const updatePayload: Record<string, unknown> = {
    role: nextRole,
    account_status: nextAccountStatus,
    is_active: nextActive,
    full_name: nextFullName,
    phone: nextPhone,
    status_reason: nextActive ? '' : nextStatusReason,
    must_change_password: mustChangePassword,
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
    return { status: 500, body: { error: `تعذّر تحديث بيانات المستخدم: ${updateErr.message}` } };
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    userId,
    `تحديث حساب ${target.full_name || target.username}: ${nextRole} · ${nextAccountStatus}${newPassword ? ' (إعادة تعيين كلمة المرور)' : ''}`,
    {
      target_username: target.username,
      role: nextRole,
      account_status: nextAccountStatus,
      is_active: nextActive,
      password_reset: Boolean(newPassword),
    }
  );

  return { status: 200, body: { user: updated } };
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

  const { data: requests, error } = await auth.adminClient
    .from('password_recovery_requests')
    .select('*')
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
      profileMap.set(String(p.id), p as Record<string, unknown>);
    });
  }

  const enriched = (requests ?? []).map((r) => {
    const matched = r.user_id ? profileMap.get(String(r.user_id)) || null : null;
    return {
      ...r,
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

  if (!UUID_RE.test(requestId) || !action) {
    return { status: 400, body: { error: 'معرّف الطلب أو الإجراء غير صالح.' } };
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
      { phone: reqRow.submitted_phone, verification_code: reqRow.verification_code }
    );

    return { status: 200, body: { resolved: true, status: 'rejected' } };
  }

  // Approve recovery: locate target user by user_id or current phone lookup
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

  await auth.adminClient
    .from('password_recovery_requests')
    .update({
      user_id: targetUserId,
      status: 'completed',
      resolved_by: auth.actor.id,
      resolved_at: nowIso,
      resolution_note: resolutionNote || 'تم التحقق من هوية العضو وتعيين كلمة مرور مؤقتة',
    })
    .eq('id', requestId);

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'password_recovery_requests',
    requestId,
    `اعتماد استعادة كلمة المرور بعد التحقق من الهوية للرقم ${reqRow.submitted_phone}`,
    {
      target_user_id: targetUserId,
      phone: reqRow.submitted_phone,
      verification_code: reqRow.verification_code,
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

  return importRecordsSafely(auth.adminClient, auth.actor, body, {
    overwriteExistingPayments: false,
    logAction: 'migrate',
  });
}
