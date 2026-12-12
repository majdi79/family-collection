import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import {
  AccountStatus,
  ActivityLogEntry,
  DEFAULT_REMINDER_TEMPLATE,
  FamilyMember,
  FIELD_LIMITS,
  FIXED_CURRENCY,
  ImportSummary,
  MonthlyPayment,
  PasswordRecoveryRequest,
  PaymentAttachment,
  PaymentReceiptSubmission,
  PaymentStatus,
  RamadanMemberSetting,
  RamadanPayment,
  ReceiptFundType,
  SupervisorScope,
  UserFund,
  UserProfile,
  UserRole,
} from './types';
import {
  checkStrongPassword,
  computePaymentStatus,
  isValidBahrainPhone,
  looksLikePhoneIdentifier,
  normalizeBahrainPhone,
  normalizePhoneInput,
} from './utils/format';
import { normalizeSupervisorScope, normalizeUserRole } from './utils/permissions';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export const STORAGE_BUCKET = 'fund-attachments';

const SYNTHETIC_EMAIL_DOMAIN = '@familyfund.local';
const PHONE_AUTH_EMAIL_DOMAIN = '@users.familyfund.app';
const REMEMBERED_IDENTIFIER_STORAGE_KEY = 'family_fund_last_username';

function requireClient(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'إعدادات Supabase غير مكتملة. يرجى إضافة VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY في متغيرات البيئة.'
    );
  }
  return supabase;
}

export function normalizeUsernameInput(raw: string): string {
  return raw.trim().toLowerCase();
}

export function phoneToAuthEmail(normalizedPhone: string): string {
  const digits = normalizedPhone.replace(/\D/g, '');
  return `phone.${digits}${PHONE_AUTH_EMAIL_DOMAIN}`;
}

export function usernameToAuthEmail(usernameOrEmail: string): string {
  const cleaned = normalizeUsernameInput(usernameOrEmail);
  if (cleaned.includes('@')) return cleaned;
  return `${cleaned}${SYNTHETIC_EMAIL_DOMAIN}`;
}

export function extractDisplayUsername(user: User | null, profile?: UserProfile | null): string {
  if (profile?.phone) return profile.phone;
  if (profile?.username) return profile.username;
  if (!user) return '';
  const metaPhone =
    typeof user.user_metadata?.phone === 'string' ? user.user_metadata.phone.trim() : '';
  if (metaPhone) return metaPhone;
  if (user.phone) return user.phone;
  const metaUsername =
    typeof user.user_metadata?.username === 'string' ? user.user_metadata.username.trim() : '';
  if (metaUsername) return metaUsername;
  const email = user.email || '';
  if (email.endsWith(SYNTHETIC_EMAIL_DOMAIN)) {
    return email.slice(0, -SYNTHETIC_EMAIL_DOMAIN.length);
  }
  if (email.endsWith(PHONE_AUTH_EMAIL_DOMAIN)) {
    const digits = email.slice(0, -PHONE_AUTH_EMAIL_DOMAIN.length).replace(/\D/g, '');
    if (digits) return `+${digits}`;
  }
  return email || 'user';
}

export function hasRealEmailAddress(user: User | null): boolean {
  const email = user?.email || '';
  return Boolean(
    email && !email.endsWith(SYNTHETIC_EMAIL_DOMAIN) && !email.endsWith(PHONE_AUTH_EMAIL_DOMAIN)
  );
}

export function saveRememberedUsername(identifier: string): void {
  try {
    const cleaned = identifier.trim();
    if (cleaned) {
      window.localStorage.setItem(REMEMBERED_IDENTIFIER_STORAGE_KEY, cleaned);
    }
  } catch {
    // ignore storage restriction
  }
}

export function getRememberedUsername(): string | null {
  try {
    return window.localStorage.getItem(REMEMBERED_IDENTIFIER_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearRememberedUsername(): void {
  try {
    window.localStorage.removeItem(REMEMBERED_IDENTIFIER_STORAGE_KEY);
  } catch {
    // ignore storage restriction
  }
}

export interface AuthActionError {
  message: string;
}

export function mapAuthErrorToArabic(err: unknown): AuthActionError {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (lower.includes('invalid login credentials')) {
    return { message: 'رقم الجوال أو كلمة المرور غير صحيحة.' };
  }
  if (lower.includes('email not confirmed') || lower.includes('phone not confirmed')) {
    return { message: 'هذا الحساب بانتظار التفعيل من قِبل مدير النظام.' };
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return { message: 'رقم الجوال هذا مسجل مسبقاً. يرجى تسجيل الدخول.' };
  }
  if (lower.includes('password should be at least') || lower.includes('weak password')) {
    return {
      message: `كلمة المرور يجب أن تتكون من ${FIELD_LIMITS.PASSWORD_MIN} خانات على الأقل (أرقام أو حروف).`,
    };
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return { message: 'تم إرسال عدة محاولات متكررة. يرجى الانتظار قليلاً ثم المحاولة.' };
  }
  if (lower.includes('totp') || lower.includes('invalid mfa') || lower.includes('invalid code')) {
    return { message: 'رمز تطبيق المصادقة غير صحيح أو منتهي الصلاحية.' };
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return { message: 'تعذّر الاتصال بخادم Supabase. تحقق من اتصال الإنترنت وإعدادات المشروع.' };
  }

  return { message: raw || 'حدث خطأ أثناء تنفيذ العملية. يرجى المحاولة مجدداً.' };
}

// ============================================================================
// Free Bahrain Phone (+973) + Password Authentication (Zero Paid SMS)
// ============================================================================

export async function signInWithPhoneOrUsernamePassword(
  rawIdentifier: string,
  password: string
): Promise<User> {
  const client = requireClient();
  const trimmed = rawIdentifier.trim();
  if (!trimmed) {
    throw new Error('يرجى إدخال رقم الجوال البحريني أو اسم المستخدم.');
  }

  if (looksLikePhoneIdentifier(trimmed)) {
    const normalizedPhone = normalizeBahrainPhone(trimmed);
    if (!isValidBahrainPhone(normalizedPhone)) {
      throw new Error('يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).');
    }

    // 1) Try native Supabase Auth phone + password first
    const nativeRes = await client.auth.signInWithPassword({
      phone: normalizedPhone,
      password,
    });
    if (!nativeRes.error && nativeRes.data.user) {
      saveRememberedUsername(normalizedPhone);
      return nativeRes.data.user;
    }

    // 2) Try phone-as-username email alias backed by Supabase email/password auth
    const aliasEmail = phoneToAuthEmail(normalizedPhone);
    const aliasRes = await client.auth.signInWithPassword({
      email: aliasEmail,
      password,
    });
    if (!aliasRes.error && aliasRes.data.user) {
      saveRememberedUsername(normalizedPhone);
      return aliasRes.data.user;
    }

    throw aliasRes.error || nativeRes.error || new Error('رقم الجوال أو كلمة المرور غير صحيحة.');
  }

  // Legacy username or email account support (backward compatible for existing users)
  const email = usernameToAuthEmail(trimmed);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    throw error || new Error('اسم المستخدم أو كلمة المرور غير صحيحة.');
  }
  saveRememberedUsername(normalizeUsernameInput(trimmed));
  return data.user;
}

export interface PhoneRegistrationResult {
  phone: string;
  accountStatus: AccountStatus;
  authChannel: 'native_phone' | 'phone_alias';
  signedIn: boolean;
  message: string;
}

function isSmsOrPhoneProviderUnavailableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('sms') ||
    msg.includes('phone') ||
    msg.includes('provider') ||
    msg.includes('disabled') ||
    msg.includes('twilio') ||
    msg.includes('unsupported')
  );
}

/**
 * Registers a user with Full Name + normalized Bahrain mobile (+973) + Strong Password.
 * Attempts native Supabase Auth phone+password signUp() when supported without SMS provider;
 * automatically falls back to secure server-side phone-as-username enrollment (/api/auth/register)
 * when hosted Supabase requires paid SMS provider credentials.
 * All self-registered accounts start with account_status = 'pending' until approved by an admin.
 */
export async function registerWithPhonePassword(params: {
  fullName: string;
  phone: string;
  password: string;
  confirmPassword: string;
}): Promise<PhoneRegistrationResult> {
  const client = requireClient();
  const fullName = params.fullName.trim();
  const normalizedPhone = normalizeBahrainPhone(params.phone);

  if (fullName.length < FIELD_LIMITS.FULL_NAME_MIN) {
    throw new Error('يرجى إدخال الاسم الكامل (حرفين على الأقل).');
  }
  if (!isValidBahrainPhone(normalizedPhone)) {
    throw new Error('يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).');
  }
  const strength = checkStrongPassword(params.password);
  if (!strength.isValid) {
    throw new Error(strength.errorMessage || 'كلمة المرور غير قوية بما يكفي.');
  }
  if (params.password !== params.confirmPassword) {
    throw new Error('كلمتا المرور غير متطابقتين.');
  }

  // Step 1: Attempt native Supabase Auth signUp({ phone, password }) if project supports it without SMS
  const nativeAttempt = await client.auth.signUp({
    phone: normalizedPhone,
    password: params.password,
    options: {
      data: {
        full_name: fullName,
        phone: normalizedPhone,
        username: normalizedPhone,
      },
    },
  });

  if (!nativeAttempt.error && nativeAttempt.data.user && nativeAttempt.data.session) {
    saveRememberedUsername(normalizedPhone);
    return {
      phone: normalizedPhone,
      accountStatus: 'pending',
      authChannel: 'native_phone',
      signedIn: true,
      message:
        'تم إنشاء حسابك بنجاح. حسابك الآن بانتظار موافقة مدير النظام قبل السماح بالوصول إلى سجلات الصندوق.',
    };
  }

  // If native phone signup failed specifically because phone is already registered, do not fall back
  const nativeMsg = (nativeAttempt.error?.message || '').toLowerCase();
  if (nativeMsg.includes('already registered') || nativeMsg.includes('already exists')) {
    throw new Error('رقم الجوال هذا مسجل بالفعل. يرجى تسجيل الدخول.');
  }

  // Step 2: Hosted Supabase requires SMS provider or phone confirmation -> use secure phone-as-username server enrollment
  if (
    !nativeAttempt.error ||
    isSmsOrPhoneProviderUnavailableError(nativeAttempt.error) ||
    !nativeAttempt.data.session
  ) {
    const response = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName,
        phone: normalizedPhone,
        password: params.password,
        confirmPassword: params.confirmPassword,
      }),
    });

    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const errMsg =
        typeof json.error === 'string'
          ? json.error
          : 'تعذّر إتمام التسجيل. يرجى التحقق من البيانات والمحاولة لاحقاً.';
      throw new Error(errMsg);
    }

    saveRememberedUsername(normalizedPhone);

    // Sign in so the user sees their live Arabic pending-approval status screen immediately
    let signedIn = false;
    const loginAfter = await client.auth.signInWithPassword({
      email: phoneToAuthEmail(normalizedPhone),
      password: params.password,
    });
    if (!loginAfter.error && loginAfter.data.session) {
      signedIn = true;
    }

    return {
      phone: normalizedPhone,
      accountStatus: 'pending',
      authChannel: 'phone_alias',
      signedIn,
      message:
        typeof json.message === 'string'
          ? json.message
          : 'تم تسجيل طلبك بنجاح وبانتظار موافقة مدير النظام.',
    };
  }

  throw nativeAttempt.error;
}

export async function submitPasswordRecoveryRequest(params: {
  fullName: string;
  phone: string;
  identityNote?: string;
}): Promise<{ verificationCode: string; phone: string; message: string }> {
  const fullName = params.fullName.trim();
  const normalizedPhone = normalizeBahrainPhone(params.phone);

  if (fullName.length < FIELD_LIMITS.FULL_NAME_MIN) {
    throw new Error('يرجى إدخال الاسم الكامل.');
  }
  if (!isValidBahrainPhone(normalizedPhone)) {
    throw new Error('يرجى إدخال رقم جوال بحريني صحيح (+973XXXXXXXX).');
  }

  const response = await fetch('/api/auth/recovery-request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName,
      phone: normalizedPhone,
      identityNote: (params.identityNote || '').trim(),
    }),
  });

  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(
      typeof json.error === 'string' ? json.error : 'تعذّر إرسال طلب استعادة كلمة المرور.'
    );
  }

  return {
    verificationCode: String(json.verificationCode || ''),
    phone: String(json.phone || normalizedPhone),
    message: String(
      json.message || 'تم إرسال الطلب لمدير النظام للتحقق من الهوية وإعادة تعيين كلمة المرور.'
    ),
  };
}

export async function changeOwnPassword(newPassword: string): Promise<void> {
  const strength = checkStrongPassword(newPassword);
  if (!strength.isValid) {
    throw new Error(strength.errorMessage || 'كلمة المرور الجديدة لا تستوفي شروط القوة.');
  }
  await callAuthenticatedApi<{ changed: boolean }>('/api/account/change-password', {
    method: 'POST',
    body: {
      newPassword,
      confirmPassword: newPassword,
    },
  });
}

export async function changeOwnPasswordVerified(params: {
  currentPassword: string;
  newPassword: string;
  user: User | null;
  profile: UserProfile | null;
}): Promise<void> {
  if (!params.currentPassword) {
    throw new Error('يرجى إدخال كلمة المرور الحالية للتأكيد.');
  }
  const strength = checkStrongPassword(params.newPassword);
  if (!strength.isValid) {
    throw new Error(strength.errorMessage || 'كلمة المرور الجديدة لا تستوفي شروط القوة.');
  }
  if (params.currentPassword === params.newPassword) {
    throw new Error('كلمة المرور الجديدة يجب أن تختلف عن كلمة المرور الحالية.');
  }

  await callAuthenticatedApi<{ changed: boolean }>('/api/account/change-password', {
    method: 'POST',
    body: {
      currentPassword: params.currentPassword,
      newPassword: params.newPassword,
      confirmPassword: params.newPassword,
    },
  });
}

export async function signOutUser(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}

// ============================================================================
// Free Authenticator App TOTP Multi-Factor Authentication (Zero SMS Cost)
// ============================================================================

export interface TotpFactorSummary {
  id: string;
  friendlyName: string;
  status: string;
  createdAt?: string;
}

export interface TotpEnrollmentResult {
  factorId: string;
  qrCode: string;
  secret: string;
  uri: string;
}

export async function getMfaAssuranceLevel(): Promise<{
  currentLevel: 'aal1' | 'aal2' | null;
  nextLevel: 'aal1' | 'aal2' | null;
}> {
  const client = requireClient();
  const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) {
    return { currentLevel: null, nextLevel: null };
  }
  return {
    currentLevel: (data.currentLevel as 'aal1' | 'aal2' | null) ?? null,
    nextLevel: (data.nextLevel as 'aal1' | 'aal2' | null) ?? null,
  };
}

export async function listTotpFactors(): Promise<TotpFactorSummary[]> {
  const client = requireClient();
  const { data, error } = await client.auth.mfa.listFactors();
  if (error || !data) return [];
  const allTotp = data.totp ?? [];
  return allTotp.map((f) => ({
    id: f.id,
    friendlyName: f.friendly_name || 'تطبيق المصادقة',
    status: f.status,
    createdAt: f.created_at,
  }));
}

export async function enrollTotpFactor(friendlyName = 'صندوق العائلة'): Promise<TotpEnrollmentResult> {
  const client = requireClient();

  // Remove any stale unverified TOTP factors so enrollment succeeds cleanly
  const { data: existing } = await client.auth.mfa.listFactors();
  const staleUnverified = (existing?.all ?? []).filter(
    (f) => f.factor_type === 'totp' && f.status !== 'verified'
  );
  for (const factor of staleUnverified) {
    await client.auth.mfa.unenroll({ factorId: factor.id });
  }

  const { data, error } = await client.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName,
    issuer: 'صندوق العائلة',
  });

  if (error || !data?.totp) {
    throw new Error(error?.message || 'تعذّر بدء تفعيل تطبيق المصادقة.');
  }

  const rawQr = String(data.totp.qr_code || '');
  const safeQr = rawQr.startsWith('data:image/svg+xml;') ? rawQr : '';

  return {
    factorId: data.id,
    qrCode: safeQr,
    secret: String(data.totp.secret || ''),
    uri: String(data.totp.uri || ''),
  };
}

export async function verifyTotpCode(factorId: string, rawCode: string): Promise<void> {
  const client = requireClient();
  const cleanCode = normalizePhoneInput(rawCode).replace(/\D/g, '');
  if (cleanCode.length !== 6) {
    throw new Error('يرجى إدخال الرمز المكوّن من 6 أرقام من تطبيق المصادقة.');
  }
  const { error } = await client.auth.mfa.challengeAndVerify({
    factorId,
    code: cleanCode,
  });
  if (error) {
    throw new Error('رمز تطبيق المصادقة غير صحيح أو منتهي الصلاحية.');
  }
}

export async function unenrollTotpFactor(factorId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.auth.mfa.unenroll({ factorId });
  if (error) {
    throw new Error(error.message || 'تعذّر إيقاف المصادقة الثنائية.');
  }
}

// ============================================================================
// Profile & Fund Data Mapping
// ============================================================================

function mapAccountStatus(raw: unknown, isActiveFallback: boolean): AccountStatus {
  const val = String(raw || '');
  if (
    val === 'pending' ||
    val === 'approved' ||
    val === 'rejected' ||
    val === 'suspended' ||
    val === 'deactivated'
  ) {
    return val;
  }
  return isActiveFallback ? 'approved' : 'suspended';
}

function mapProfileRow(row: Record<string, unknown>): UserProfile {
  const role: UserRole = normalizeUserRole(row.role);
  const supervisorScope: SupervisorScope = normalizeSupervisorScope(row.supervisor_scope);
  const isActive = row.is_active === true;
  const accountStatus = mapAccountStatus(row.account_status, isActive);
  return {
    id: String(row.id),
    username: String(row.username || ''),
    email: row.email ? String(row.email) : null,
    fullName: String(row.full_name || ''),
    phone: String(row.phone || ''),
    role,
    supervisorScope,
    accountStatus,
    isActive: isActive && accountStatus === 'approved',
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    statusReason: row.status_reason ? String(row.status_reason) : '',
    mustChangePassword: row.must_change_password === true,
    linkedMemberId: row.linked_member_id ? String(row.linked_member_id) : null,
    lastSignInAt: row.last_sign_in_at ? String(row.last_sign_in_at) : null,
    sessionsRevokedAt: row.sessions_revoked_at ? String(row.sessions_revoked_at) : null,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapRecoveryRequestRow(row: Record<string, unknown>): PasswordRecoveryRequest {
  const rawStatus = String(row.status || 'pending');
  const status: PasswordRecoveryRequest['status'] =
    rawStatus === 'completed' || rawStatus === 'rejected' || rawStatus === 'expired'
      ? rawStatus
      : 'pending';

  const matchedRaw =
    row.matched_user && typeof row.matched_user === 'object'
      ? (row.matched_user as Record<string, unknown>)
      : null;

  const maskedCode = String(row.verification_code_hint || row.verification_code || 'FC-****');
  return {
    id: String(row.id),
    userId: row.user_id ? String(row.user_id) : null,
    submittedFullName: String(row.submitted_full_name || ''),
    submittedPhone: String(row.submitted_phone || ''),
    verificationCode: maskedCode,
    verificationCodeHint: maskedCode,
    failedAttempts: Number(row.failed_attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 5),
    identityNote: String(row.identity_note || ''),
    status,
    resolvedBy: row.resolved_by ? String(row.resolved_by) : null,
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    resolutionNote: row.resolution_note ? String(row.resolution_note) : '',
    expiresAt: String(row.expires_at || ''),
    createdAt: String(row.created_at || ''),
    matchedUser: matchedRaw
      ? {
          id: String(matchedRaw.id),
          fullName: String(matchedRaw.full_name || ''),
          phone: String(matchedRaw.phone || ''),
          username: String(matchedRaw.username || ''),
          role: normalizeUserRole(matchedRaw.role),
          accountStatus: mapAccountStatus(matchedRaw.account_status, true),
        }
      : null,
  };
}

function mapFundRow(row: Record<string, unknown>, username: string): UserFund {
  return {
    ownerId: 'main',
    username,
    fundName: String(row.fund_name || 'صندوق العائلة'),
    currency: FIXED_CURRENCY,
    reminderTemplate: String(row.reminder_template || DEFAULT_REMINDER_TEMPLATE),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapMemberRow(row: Record<string, unknown>): FamilyMember {
  return {
    id: String(row.id),
    ownerId: String(row.created_by || 'main'),
    externalKey: row.external_key ? String(row.external_key) : null,
    name: String(row.name || ''),
    phone: String(row.phone || ''),
    relation: String(row.relation || ''),
    monthlyAmount: Number(row.monthly_amount || 0),
    startMonth: String(row.start_month || ''),
    isActive: row.is_active !== false,
    createdBy: row.created_by ? String(row.created_by) : null,
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapPaymentRow(row: Record<string, unknown>): MonthlyPayment {
  const rawStatus = String(row.status || 'unpaid');
  const status: PaymentStatus =
    rawStatus === 'paid' || rawStatus === 'partial' ? rawStatus : 'unpaid';
  return {
    id: String(row.id),
    ownerId: String(row.recorded_by || 'main'),
    memberId: String(row.member_id),
    monthKey: String(row.month_key),
    expectedAmount: Number(row.expected_amount || 0),
    paidAmount: Number(row.paid_amount || 0),
    status,
    paidDate: String(row.paid_date || ''),
    note: String(row.note || ''),
    lastRemindedAt: row.last_reminded_at ? String(row.last_reminded_at) : null,
    recordedBy: row.recorded_by ? String(row.recorded_by) : null,
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapAttachmentRow(row: Record<string, unknown>): PaymentAttachment {
  return {
    id: String(row.id),
    memberId: row.member_id ? String(row.member_id) : null,
    paymentId: row.payment_id ? String(row.payment_id) : null,
    monthKey: row.month_key ? String(row.month_key) : null,
    title: String(row.title || ''),
    fileName: String(row.file_name || ''),
    mimeType: String(row.mime_type || ''),
    fileSize: Number(row.file_size || 0),
    storagePath: String(row.storage_path || ''),
    uploadedBy: row.uploaded_by ? String(row.uploaded_by) : null,
    createdAt: String(row.created_at || ''),
  };
}

function mapActivityLogRow(row: Record<string, unknown>): ActivityLogEntry {
  const rawAction = String(row.action || 'update');
  const validActions = [
    'create',
    'update',
    'delete',
    'backup',
    'restore',
    'migrate',
    'user_manage',
  ] as const;
  const action = (validActions as readonly string[]).includes(rawAction)
    ? (rawAction as ActivityLogEntry['action'])
    : 'update';

  return {
    id: String(row.id),
    actorId: row.actor_id ? String(row.actor_id) : null,
    actorName: String(row.actor_name || 'النظام'),
    actorRole: String(row.actor_role || 'system'),
    action,
    entityType: String(row.entity_type || ''),
    entityId: row.entity_id ? String(row.entity_id) : null,
    summary: String(row.summary || ''),
    metadata:
      row.metadata && typeof row.metadata === 'object'
        ? (row.metadata as Record<string, unknown>)
        : {},
    createdAt: String(row.created_at || ''),
  };
}

// ============================================================================
// Database Read / Write Operations
// ============================================================================

export async function fetchUserProfile(userId: string): Promise<UserProfile> {
  const client = requireClient();
  const [profileRes, authUserRes] = await Promise.all([
    client
      .from('profiles')
      .select(
        'id, username, email, full_name, phone, role, account_status, is_active, approved_by, approved_at, status_reason, must_change_password, linked_member_id, sessions_revoked_at, created_at, updated_at'
      )
      .eq('id', userId)
      .maybeSingle(),
    client.auth.getUser(),
  ]);

  if (profileRes.error) {
    throw new Error(`تعذّر قراءة ملف المستخدم من قاعدة البيانات: ${profileRes.error.message}`);
  }
  if (!profileRes.data) {
    throw new Error(
      'تعذّر التحقق من الجلسة النشطة أو ملف المستخدم (قد تكون الجلسة قد أُنهيت من قِبل مدير النظام). يرجى تسجيل الدخول مجدداً.'
    );
  }
  const appMeta = authUserRes.data?.user?.app_metadata as Record<string, unknown> | undefined;
  const row = {
    ...(profileRes.data as Record<string, unknown>),
    ...(appMeta?.supervisor_scope ? { supervisor_scope: appMeta.supervisor_scope } : {}),
  };
  return mapProfileRow(row);
}

export async function fetchFundSettings(displayUsername: string): Promise<UserFund> {
  const client = requireClient();
  const { data, error } = await client
    .from('fund_settings')
    .select('id, fund_name, currency, reminder_template, updated_by, created_at, updated_at')
    .eq('id', 'main')
    .maybeSingle();

  if (error) {
    throw new Error(`تعذّر تحميل إعدادات الصندوق: ${error.message}`);
  }
  if (!data) {
    return {
      ownerId: 'main',
      username: displayUsername,
      fundName: 'صندوق العائلة',
      currency: FIXED_CURRENCY,
      reminderTemplate: DEFAULT_REMINDER_TEMPLATE,
    };
  }
  return mapFundRow(data as Record<string, unknown>, displayUsername);
}

export async function updateFundSettings(
  userId: string,
  data: { fundName: string; reminderTemplate: string }
): Promise<void> {
  const client = requireClient();
  const { error } = await client
    .from('fund_settings')
    .update({
      fund_name: data.fundName.trim().slice(0, FIELD_LIMITS.FUND_NAME_MAX),
      currency: FIXED_CURRENCY,
      reminder_template:
        data.reminderTemplate.trim().slice(0, FIELD_LIMITS.REMINDER_TEMPLATE_MAX) ||
        DEFAULT_REMINDER_TEMPLATE,
      updated_by: userId,
    })
    .eq('id', 'main');

  if (error) {
    throw new Error(`تعذّر حفظ إعدادات الصندوق: ${error.message}`);
  }
}

export async function fetchAllFundData(
  displayUsername: string,
  scope?: {
    isPersonalScopeOnly?: boolean;
    linkedMemberId?: string | null;
  }
): Promise<{
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  attachments: PaymentAttachment[];
  activityLogs: ActivityLogEntry[];
}> {
  const client = requireClient();

  if (scope?.isPersonalScopeOnly) {
    const fund = await fetchFundSettings(displayUsername);
    const linkedMemberId = scope.linkedMemberId?.trim() || null;

    if (!linkedMemberId) {
      return {
        fund,
        members: [],
        payments: [],
        attachments: [],
        activityLogs: [],
      };
    }

    const [membersRes, paymentsRes, attachmentsRes] = await Promise.all([
      client.from('family_members').select('*').eq('id', linkedMemberId),
      client
        .from('monthly_payments')
        .select('*')
        .eq('member_id', linkedMemberId)
        .order('month_key', { ascending: false }),
      client
        .from('payment_attachments')
        .select('*')
        .eq('member_id', linkedMemberId)
        .order('created_at', { ascending: false }),
    ]);

    if (membersRes.error) {
      throw new Error(`تعذّر تحميل بيانات سجلك العائلي: ${membersRes.error.message}`);
    }
    if (paymentsRes.error) {
      throw new Error(`تعذّر تحميل سجل دفعاتك الشهرية: ${paymentsRes.error.message}`);
    }
    if (attachmentsRes.error) {
      throw new Error(`تعذّر تحميل سجل مرفقاتك: ${attachmentsRes.error.message}`);
    }

    return {
      fund,
      members: (membersRes.data ?? [])
        .map((r) => mapMemberRow(r as Record<string, unknown>))
        .filter((m) => m.id === linkedMemberId),
      payments: (paymentsRes.data ?? [])
        .map((r) => mapPaymentRow(r as Record<string, unknown>))
        .filter((p) => p.memberId === linkedMemberId),
      attachments: (attachmentsRes.data ?? [])
        .map((r) => mapAttachmentRow(r as Record<string, unknown>))
        .filter((a) => a.memberId === linkedMemberId),
      activityLogs: [],
    };
  }

  const [fund, membersRes, paymentsRes, attachmentsRes, logsRes] = await Promise.all([
    fetchFundSettings(displayUsername),
    client.from('family_members').select('*').order('name', { ascending: true }),
    client.from('monthly_payments').select('*').order('month_key', { ascending: false }),
    client.from('payment_attachments').select('*').order('created_at', { ascending: false }),
    client
      .from('activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(120),
  ]);

  if (membersRes.error) {
    throw new Error(`تعذّر تحميل قائمة أفراد العائلة: ${membersRes.error.message}`);
  }
  if (paymentsRes.error) {
    throw new Error(`تعذّر تحميل سجل الدفعات الشهرية: ${paymentsRes.error.message}`);
  }
  if (attachmentsRes.error) {
    throw new Error(`تعذّر تحميل سجل المرفقات: ${attachmentsRes.error.message}`);
  }
  if (logsRes.error) {
    throw new Error(`تعذّر تحميل سجل النشاط: ${logsRes.error.message}`);
  }

  return {
    fund,
    members: (membersRes.data ?? []).map((r) => mapMemberRow(r as Record<string, unknown>)),
    payments: (paymentsRes.data ?? []).map((r) => mapPaymentRow(r as Record<string, unknown>)),
    attachments: (attachmentsRes.data ?? []).map((r) =>
      mapAttachmentRow(r as Record<string, unknown>)
    ),
    activityLogs: (logsRes.data ?? []).map((r) =>
      mapActivityLogRow(r as Record<string, unknown>)
    ),
  };
}

export async function createMember(
  userId: string,
  data: {
    name: string;
    phone: string;
    relation: string;
    monthlyAmount: number;
    startMonth: string;
    isActive: boolean;
  }
): Promise<FamilyMember> {
  const client = requireClient();
  const { data: inserted, error } = await client
    .from('family_members')
    .insert({
      name: data.name.trim().slice(0, FIELD_LIMITS.MEMBER_NAME_MAX),
      phone: normalizePhoneInput(data.phone),
      relation: data.relation.trim().slice(0, FIELD_LIMITS.RELATION_MAX),
      monthly_amount: Math.max(
        0,
        Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(data.monthlyAmount) || 0)
      ),
      start_month: data.startMonth,
      is_active: data.isActive,
      created_by: userId,
      updated_by: userId,
    })
    .select('*')
    .single();

  if (error || !inserted) {
    throw new Error(`تعذّر إضافة الفرد: ${error?.message || 'خطأ غير معروف'}`);
  }
  return mapMemberRow(inserted as Record<string, unknown>);
}

export async function updateMember(
  userId: string,
  memberId: string,
  data: {
    name: string;
    phone: string;
    relation: string;
    monthlyAmount: number;
    startMonth: string;
    isActive: boolean;
  }
): Promise<FamilyMember> {
  const client = requireClient();
  const normalizedAmount = Math.max(
    0,
    Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(data.monthlyAmount) || 0)
  );
  const { data: updated, error } = await client
    .from('family_members')
    .update({
      name: data.name.trim().slice(0, FIELD_LIMITS.MEMBER_NAME_MAX),
      phone: normalizePhoneInput(data.phone),
      relation: data.relation.trim().slice(0, FIELD_LIMITS.RELATION_MAX),
      monthly_amount: normalizedAmount,
      start_month: data.startMonth,
      is_active: data.isActive,
      updated_by: userId,
    })
    .eq('id', memberId)
    .select('*')
    .single();

  if (error || !updated) {
    throw new Error(`تعذّر تحديث بيانات الفرد: ${error?.message || 'خطأ غير معروف'}`);
  }

  // Keep existing unpaid monthly records (paid_amount = 0, e.g. from prior reminders) in sync with the new scheduled monthly amount
  const nextUnpaidStatus = computePaymentStatus(0, normalizedAmount);
  await client
    .from('monthly_payments')
    .update({
      expected_amount: normalizedAmount,
      status: nextUnpaidStatus,
      updated_by: userId,
    })
    .eq('member_id', memberId)
    .eq('paid_amount', 0);

  return mapMemberRow(updated as Record<string, unknown>);
}

export async function deleteMemberAndPayments(memberId: string): Promise<void> {
  const client = requireClient();
  const { data: attachments } = await client
    .from('payment_attachments')
    .select('storage_path')
    .eq('member_id', memberId);

  if (attachments && attachments.length > 0) {
    const paths = attachments.map((a) => String(a.storage_path)).filter(Boolean);
    if (paths.length > 0) {
      await client.storage.from(STORAGE_BUCKET).remove(paths);
    }
  }

  const { error } = await client.from('family_members').delete().eq('id', memberId);
  if (error) {
    throw new Error(`تعذّر حذف الفرد: ${error.message}`);
  }
}

export async function saveMonthlyPayment(
  userId: string,
  params: {
    memberId: string;
    monthKey: string;
    expectedAmount: number;
    paidAmount: number;
    paidDate: string;
    note: string;
    existingPayment?: MonthlyPayment;
  }
): Promise<MonthlyPayment> {
  const client = requireClient();
  const status = computePaymentStatus(params.paidAmount, params.expectedAmount);
  const { data: saved, error } = await client
    .from('monthly_payments')
    .upsert(
      {
        member_id: params.memberId,
        month_key: params.monthKey,
        expected_amount: Math.max(
          0,
          Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(params.expectedAmount) || 0)
        ),
        paid_amount: Math.max(
          0,
          Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(params.paidAmount) || 0)
        ),
        status,
        paid_date: status === 'unpaid' ? '' : params.paidDate,
        note: params.note.trim().slice(0, FIELD_LIMITS.NOTE_MAX),
        last_reminded_at: params.existingPayment?.lastRemindedAt ?? null,
        recorded_by: params.existingPayment?.recordedBy ?? userId,
        updated_by: userId,
      },
      { onConflict: 'member_id,month_key' }
    )
    .select('*')
    .single();

  if (error || !saved) {
    throw new Error(`تعذّر حفظ حالة الدفع: ${error?.message || 'خطأ غير معروف'}`);
  }
  return mapPaymentRow(saved as Record<string, unknown>);
}

export async function saveBatchMonthlyPayments(
  userId: string,
  params: {
    memberId: string;
    items: Array<{
      monthKey: string;
      expectedAmount: number;
      paidAmount: number;
      paidDate: string;
      note: string;
      existingPayment?: MonthlyPayment;
    }>;
  }
): Promise<MonthlyPayment[]> {
  if (params.items.length === 0) return [];
  const client = requireClient();

  const payloads = params.items.map((item) => {
    const expected = Math.max(
      0,
      Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(item.expectedAmount) || 0)
    );
    const paid = Math.max(0, Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(item.paidAmount) || 0));
    const status = computePaymentStatus(paid, expected);
    return {
      member_id: params.memberId,
      month_key: item.monthKey,
      expected_amount: expected,
      paid_amount: paid,
      status,
      paid_date: status === 'unpaid' ? '' : item.paidDate,
      note: item.note.trim().slice(0, FIELD_LIMITS.NOTE_MAX),
      last_reminded_at: item.existingPayment?.lastRemindedAt ?? null,
      recorded_by: item.existingPayment?.recordedBy ?? userId,
      updated_by: userId,
    };
  });

  const { data: savedRows, error } = await client
    .from('monthly_payments')
    .upsert(payloads, { onConflict: 'member_id,month_key' })
    .select('*');

  if (error) {
    throw new Error(`تعذّر حفظ الدفعات المقدمة: ${error.message}`);
  }
  return (savedRows ?? []).map((row) => mapPaymentRow(row as Record<string, unknown>));
}

export async function recordReminderSent(
  userId: string,
  member: FamilyMember,
  monthKey: string,
  existingPayment?: MonthlyPayment
): Promise<void> {
  const client = requireClient();
  const expectedAmount = existingPayment ? existingPayment.expectedAmount : member.monthlyAmount;
  const paidAmount = existingPayment ? existingPayment.paidAmount : 0;
  const status = existingPayment
    ? existingPayment.status
    : computePaymentStatus(paidAmount, expectedAmount);

  const { error } = await client.from('monthly_payments').upsert(
    {
      member_id: member.id,
      month_key: monthKey,
      expected_amount: expectedAmount,
      paid_amount: paidAmount,
      status,
      paid_date: existingPayment?.paidDate ?? '',
      note: existingPayment?.note ?? '',
      last_reminded_at: new Date().toISOString(),
      recorded_by: existingPayment?.recordedBy ?? userId,
      updated_by: userId,
    },
    { onConflict: 'member_id,month_key' }
  );

  if (error) {
    throw new Error(error.message);
  }
}

// ============================================================================
// Private Storage Attachments (Receipts & Documents)
// ============================================================================

const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export async function uploadPaymentAttachment(
  userId: string,
  params: {
    file: File;
    title: string;
    memberId?: string | null;
    paymentId?: string | null;
    monthKey?: string | null;
  }
): Promise<PaymentAttachment> {
  const client = requireClient();

  if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(params.file.type)) {
    throw new Error('نوع الملف غير مدعوم. الأنواع المسموحة: JPG، PNG، WEBP، PDF.');
  }
  if (params.file.size <= 0 || params.file.size > FIELD_LIMITS.MAX_ATTACHMENT_BYTES) {
    throw new Error('حجم الملف يجب ألا يتجاوز 10 ميجابايت.');
  }

  const ext = params.file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const uniqueName = `${crypto.randomUUID()}.${ext}`;
  const folder = params.monthKey || 'general';
  const storagePath = `${folder}/${uniqueName}`;

  const { error: uploadErr } = await client.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, params.file, {
      contentType: params.file.type,
      upsert: false,
    });

  if (uploadErr) {
    throw new Error(`تعذّر رفع الملف إلى المخزن السحابي: ${uploadErr.message}`);
  }

  const { data: inserted, error: dbErr } = await client
    .from('payment_attachments')
    .insert({
      member_id: params.memberId || null,
      payment_id: params.paymentId || null,
      month_key: params.monthKey || null,
      title: params.title.trim().slice(0, FIELD_LIMITS.ATTACHMENT_TITLE_MAX) || params.file.name,
      file_name: params.file.name.slice(0, 255),
      mime_type: params.file.type,
      file_size: params.file.size,
      storage_path: storagePath,
      uploaded_by: userId,
    })
    .select('*')
    .single();

  if (dbErr || !inserted) {
    await client.storage.from(STORAGE_BUCKET).remove([storagePath]);
    throw new Error(`تعذّر حفظ بيانات المرفق: ${dbErr?.message || 'خطأ غير معروف'}`);
  }

  return mapAttachmentRow(inserted as Record<string, unknown>);
}

export async function createAttachmentSignedUrl(storagePath: string): Promise<string> {
  const client = requireClient();
  const { data, error } = await client.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(storagePath, 300);

  if (error || !data?.signedUrl) {
    throw new Error(`تعذّر إنشاء رابط التحميل الآمن: ${error?.message || 'غير متوفر'}`);
  }
  return data.signedUrl;
}

export async function deletePaymentAttachment(attachment: PaymentAttachment): Promise<void> {
  const client = requireClient();
  const { error: dbErr } = await client
    .from('payment_attachments')
    .delete()
    .eq('id', attachment.id);

  if (dbErr) {
    throw new Error(`تعذّر حذف سجل المرفق: ${dbErr.message}`);
  }

  await client.storage.from(STORAGE_BUCKET).remove([attachment.storagePath]);
}

// ============================================================================
// Realtime Subscriptions
// ============================================================================

export function subscribeFundRealtime(onChanged: () => void): () => void {
  if (!supabase) return () => {};

  const channel = supabase
    .channel('family-fund-realtime-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'fund_settings' }, onChanged)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'family_members' }, onChanged)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'monthly_payments' }, onChanged)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'ramadan_payments' }, onChanged)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'ramadan_member_settings' },
      onChanged
    )
    .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_attachments' }, onChanged)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'activity_logs' }, onChanged)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, onChanged)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'password_recovery_requests' },
      onChanged
    )
    .subscribe();

  return () => {
    void supabase?.removeChannel(channel);
  };
}

// ============================================================================
// Authenticated Server-Side API Calls (/api/admin/*)
// ============================================================================

async function callAuthenticatedApi<T>(
  path: string,
  options: { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown }
): Promise<T> {
  const client = requireClient();
  const { data: sessionData } = await client.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('يلزم تسجيل الدخول أولاً.');
  }

  const response = await fetch(path, {
    method: options.method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    if (response.status === 401 && json.code === 'SESSION_REVOKED') {
      await client.auth.signOut().catch(() => {});
    }
    const errMsg = typeof json.error === 'string' ? json.error : `خطأ من الخادم (${response.status})`;
    throw new Error(errMsg);
  }
  return json as T;
}

// ============================================================================
// Initial Administrator Bootstrap & Own-Account API Calls
// ============================================================================

export interface BootstrapStatus {
  serverReady: boolean;
  migrationReady: boolean;
  initialized: boolean;
  secretConfigured: boolean;
}

export async function fetchBootstrapStatus(): Promise<BootstrapStatus> {
  const response = await fetch('/api/auth/bootstrap-admin', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    return {
      serverReady: false,
      migrationReady: false,
      initialized: false,
      secretConfigured: false,
    };
  }
  return {
    serverReady: json.serverReady === true,
    migrationReady: json.migrationReady === true,
    initialized: json.initialized === true,
    secretConfigured: json.secretConfigured === true,
  };
}

export async function submitBootstrapAdmin(payload: {
  fullName: string;
  phone: string;
  password: string;
  confirmPassword: string;
  bootstrapSecret: string;
}): Promise<{ user: UserProfile; message: string }> {
  const normalizedPhone = normalizeBahrainPhone(payload.phone);
  const response = await fetch('/api/auth/bootstrap-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: payload.fullName.trim(),
      phone: normalizedPhone,
      password: payload.password,
      confirmPassword: payload.confirmPassword,
      bootstrapSecret: payload.bootstrapSecret.trim(),
    }),
  });

  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(
      typeof json.error === 'string'
        ? json.error
        : `تعذّر تهيئة حساب مدير النظام (${response.status}).`
    );
  }

  saveRememberedUsername(normalizedPhone);
  return {
    user: mapProfileRow((json.user || {}) as Record<string, unknown>),
    message:
      typeof json.message === 'string'
        ? json.message
        : 'تم إنشاء وتفعيل حساب مدير النظام الأول بنجاح.',
  };
}

export async function updateOwnProfile(payload: {
  fullName: string;
  phone?: string;
}): Promise<UserProfile> {
  const normalizedPhone = payload.phone ? normalizeBahrainPhone(payload.phone) : undefined;
  const res = await callAuthenticatedApi<{ user: Record<string, unknown> }>('/api/account/profile', {
    method: 'PATCH',
    body: {
      fullName: payload.fullName.trim(),
      ...(normalizedPhone ? { phone: normalizedPhone } : {}),
    },
  });
  if (normalizedPhone) {
    saveRememberedUsername(normalizedPhone);
  }
  return mapProfileRow(res.user);
}

export async function adminListUsers(): Promise<UserProfile[]> {
  const res = await callAuthenticatedApi<{ users: Record<string, unknown>[] }>('/api/admin/users', {
    method: 'GET',
  });
  return (res.users ?? []).map(mapProfileRow);
}

export async function adminCreateUser(payload: {
  phone: string;
  username?: string;
  password: string;
  fullName: string;
  role: UserRole;
  supervisorScope?: SupervisorScope;
  linkedMemberId?: string | null;
  mustChangePassword?: boolean;
  autoEnrollSubscriber?: boolean;
  subscriberMonthlyAmount?: number;
  subscriberStartMonth?: string;
}): Promise<UserProfile> {
  const res = await callAuthenticatedApi<{ user: Record<string, unknown> }>('/api/admin/users', {
    method: 'POST',
    body: payload,
  });
  return mapProfileRow(res.user);
}

export async function adminUpdateUser(payload: {
  userId: string;
  role: UserRole;
  supervisorScope?: SupervisorScope;
  accountStatus: AccountStatus;
  fullName: string;
  phone: string;
  statusReason?: string;
  linkedMemberId?: string | null;
  newPassword?: string;
  generateTempPassword?: boolean;
  monthlyAmount?: number;
  createSubscriberIfUnlinked?: boolean;
  subscriberStartMonth?: string;
}): Promise<{ user: UserProfile; temporaryPassword?: string }> {
  const res = await callAuthenticatedApi<{
    user: Record<string, unknown>;
    temporaryPassword?: string;
  }>('/api/admin/users', {
    method: 'PATCH',
    body: payload,
  });
  return {
    user: mapProfileRow(res.user),
    ...(typeof res.temporaryPassword === 'string' && res.temporaryPassword
      ? { temporaryPassword: res.temporaryPassword }
      : {}),
  };
}

export async function adminRevokeUserSessions(
  userId: string
): Promise<{ revoked: boolean; sessionsRevoked: number; message?: string }> {
  return callAuthenticatedApi<{ revoked: boolean; sessionsRevoked: number; message?: string }>(
    '/api/admin/sessions',
    {
      method: 'POST',
      body: { userId },
    }
  );
}

export async function adminDeleteUser(userId: string): Promise<void> {
  await callAuthenticatedApi<{ deleted: boolean }>('/api/admin/users', {
    method: 'DELETE',
    body: { userId },
  });
}

export interface ManagementWhatsAppContact {
  role: 'admin' | 'supervisor';
  name: string;
  phone: string;
  supervisorScope?: SupervisorScope;
}

export interface AdminWhatsAppContact {
  adminName: string;
  adminPhone: string;
  supervisorName?: string;
  supervisorPhone?: string;
  admin: ManagementWhatsAppContact | null;
  supervisor: ManagementWhatsAppContact | null;
  contacts: ManagementWhatsAppContact[];
}

export async function fetchAdminWhatsAppContact(): Promise<AdminWhatsAppContact | null> {
  try {
    const res = await callAuthenticatedApi<{
      adminName?: string;
      adminPhone?: string;
      supervisorName?: string;
      supervisorPhone?: string;
      contacts?: Array<{
        role?: string;
        name?: string;
        phone?: string;
        supervisorScope?: string;
      }>;
    }>('/api/account/admin-contact', { method: 'GET' });

    const contacts: ManagementWhatsAppContact[] = [];
    if (Array.isArray(res.contacts)) {
      res.contacts.forEach((item) => {
        const role =
          item?.role === 'admin' ? 'admin' : item?.role === 'supervisor' ? 'supervisor' : null;
        const phone = typeof item?.phone === 'string' ? item.phone.trim() : '';
        if (!role || !phone) return;
        const defaultName = role === 'admin' ? 'مدير النظام' : 'مشرف الصندوق';
        const name = typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : defaultName;
        if (role === 'supervisor') {
          contacts.push({
            role,
            name,
            phone,
            supervisorScope: normalizeSupervisorScope(item?.supervisorScope),
          });
        } else {
          contacts.push({ role, name, phone });
        }
      });
    }

    const fallbackAdminPhone = typeof res.adminPhone === 'string' ? res.adminPhone.trim() : '';
    const fallbackAdminName =
      typeof res.adminName === 'string' && res.adminName.trim()
        ? res.adminName.trim()
        : 'مدير النظام';
    if (fallbackAdminPhone && !contacts.some((c) => c.role === 'admin')) {
      contacts.unshift({ role: 'admin', name: fallbackAdminName, phone: fallbackAdminPhone });
    }

    const fallbackSupPhone =
      typeof res.supervisorPhone === 'string' ? res.supervisorPhone.trim() : '';
    const fallbackSupName =
      typeof res.supervisorName === 'string' && res.supervisorName.trim()
        ? res.supervisorName.trim()
        : 'مشرف الصندوق';
    if (fallbackSupPhone && !contacts.some((c) => c.role === 'supervisor')) {
      contacts.push({
        role: 'supervisor',
        name: fallbackSupName,
        phone: fallbackSupPhone,
        supervisorScope: 'both',
      });
    }

    if (contacts.length === 0) return null;

    const admin = contacts.find((c) => c.role === 'admin') || null;
    const supervisor = contacts.find((c) => c.role === 'supervisor') || null;

    return {
      adminName: admin?.name || fallbackAdminName,
      adminPhone: admin?.phone || '',
      supervisorName: supervisor?.name || '',
      supervisorPhone: supervisor?.phone || '',
      admin,
      supervisor,
      contacts,
    };
  } catch {
    return null;
  }
}

export interface ManagementSubscriber {
  profileId: string;
  fullName: string;
  phone: string;
  role: 'admin' | 'supervisor';
  linkedMemberId: string | null;
}

function mapManagementSubscribers(raw: unknown): ManagementSubscriber[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === 'object' &&
        ((item as Record<string, unknown>).role === 'admin' ||
          (item as Record<string, unknown>).role === 'supervisor')
    )
    .map((item): ManagementSubscriber => {
      const role: 'admin' | 'supervisor' = item.role === 'admin' ? 'admin' : 'supervisor';
      return {
        profileId: String(item.profileId || ''),
        fullName: String(item.fullName || (role === 'admin' ? 'مدير النظام' : 'مشرف الصندوق')),
        phone: String(item.phone || ''),
        role,
        linkedMemberId:
          typeof item.linkedMemberId === 'string' && item.linkedMemberId.trim()
            ? item.linkedMemberId.trim()
            : null,
      };
    })
    .filter((item) => Boolean(item.profileId));
}

export async function fetchManagementSubscribers(): Promise<ManagementSubscriber[]> {
  try {
    const res = await callAuthenticatedApi<{ subscribers?: Array<Record<string, unknown>> }>(
      '/api/account/management-subscribers',
      { method: 'GET' }
    );
    return mapManagementSubscribers(res.subscribers);
  } catch {
    return [];
  }
}

export interface FamilyDirectoryEntry {
  id: string;
  name: string;
  relation: string;
  phone: string;
  isActive: boolean;
  managementRole?: 'admin' | 'supervisor';
}

export async function fetchFamilyDirectory(): Promise<FamilyDirectoryEntry[]> {
  try {
    const res = await callAuthenticatedApi<{ directory?: Array<Record<string, unknown>> }>(
      '/api/account/family-directory',
      { method: 'GET' }
    );
    if (!Array.isArray(res.directory)) return [];
    return res.directory
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string'
      )
      .map((item): FamilyDirectoryEntry => {
        const managementRole =
          item.managementRole === 'admin'
            ? 'admin'
            : item.managementRole === 'supervisor'
              ? 'supervisor'
              : undefined;
        return {
          id: String(item.id),
          name: String(item.name || 'مشترك'),
          relation: typeof item.relation === 'string' ? item.relation : '',
          phone: typeof item.phone === 'string' ? item.phone : '',
          isActive: Boolean(item.isActive),
          ...(managementRole ? { managementRole } : {}),
        };
      })
      .filter((item) => Boolean(item.id));
  } catch {
    return [];
  }
}

export async function enrollManagementSubscribers(params?: {
  profileIds?: string[];
  monthlyAmount?: number;
  startMonth?: string;
  linkMap?: Record<string, string>;
}): Promise<{
  createdCount: number;
  linkedCount: number;
  alreadyEnrolledCount: number;
  subscribers: ManagementSubscriber[];
}> {
  const res = await callAuthenticatedApi<{
    createdCount?: number;
    linkedCount?: number;
    alreadyEnrolledCount?: number;
    subscribers?: Array<Record<string, unknown>>;
  }>('/api/account/management-subscribers', {
    method: 'POST',
    body: params || {},
  });

  return {
    createdCount: Number(res.createdCount || 0),
    linkedCount: Number(res.linkedCount || 0),
    alreadyEnrolledCount: Number(res.alreadyEnrolledCount || 0),
    subscribers: mapManagementSubscribers(res.subscribers),
  };
}

export async function adminListRecoveryRequests(): Promise<PasswordRecoveryRequest[]> {
  const res = await callAuthenticatedApi<{ requests: Record<string, unknown>[] }>(
    '/api/admin/recovery-requests',
    { method: 'GET' }
  );
  return (res.requests ?? []).map(mapRecoveryRequestRow);
}

export async function adminResolveRecoveryRequest(payload: {
  requestId: string;
  action: 'approve' | 'reject';
  verificationCode?: string;
  resolutionNote?: string;
  temporaryPassword?: string;
}): Promise<{ status: string; temporaryPassword?: string; phone?: string }> {
  return callAuthenticatedApi<{ status: string; temporaryPassword?: string; phone?: string }>(
    '/api/admin/recovery-requests',
    {
      method: 'POST',
      body: payload,
    }
  );
}

export async function adminExportBackup(): Promise<Record<string, unknown>> {
  return callAuthenticatedApi<Record<string, unknown>>('/api/admin/backup', {
    method: 'POST',
  });
}

export async function adminRestoreBackup(payload: Record<string, unknown>): Promise<ImportSummary> {
  const res = await callAuthenticatedApi<{ summary: ImportSummary }>('/api/admin/restore', {
    method: 'POST',
    body: payload,
  });
  return res.summary;
}

export async function migrateLegacyLocalData(payload: {
  members: Record<string, unknown>[];
  payments: Record<string, unknown>[];
}): Promise<ImportSummary> {
  const res = await callAuthenticatedApi<{ summary: ImportSummary }>('/api/admin/migrate', {
    method: 'POST',
    body: payload,
  });
  return res.summary;
}

/**
 * Safely scans browser localStorage for any legacy fund records without mutating them,
 * so the user can review and migrate them idempotently to Supabase.
 */
export function scanLegacyLocalStorageData(): {
  members: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  matchedKeys: string[];
} {
  const members: Record<string, unknown>[] = [];
  const payments: Record<string, unknown>[] = [];
  const matchedKeys: string[] = [];

  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || key === REMEMBERED_IDENTIFIER_STORAGE_KEY || key.startsWith('sb-')) continue;

      const raw = window.localStorage.getItem(key);
      if (!raw || (raw[0] !== '{' && raw[0] !== '[')) continue;

      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const obj = parsed as Record<string, unknown>;
          if (Array.isArray(obj.members)) {
            obj.members.forEach((m) => {
              if (
                m &&
                typeof m === 'object' &&
                typeof (m as Record<string, unknown>).name === 'string'
              ) {
                members.push(m as Record<string, unknown>);
              }
            });
            matchedKeys.push(key);
          }
          if (Array.isArray(obj.payments)) {
            obj.payments.forEach((p) => {
              if (p && typeof p === 'object') {
                payments.push(p as Record<string, unknown>);
              }
            });
            if (!matchedKeys.includes(key)) matchedKeys.push(key);
          }
        } else if (Array.isArray(parsed)) {
          let foundInArray = false;
          parsed.forEach((item) => {
            if (!item || typeof item !== 'object') return;
            const rec = item as Record<string, unknown>;
            if (
              typeof rec.name === 'string' &&
              ('monthlyAmount' in rec || 'monthly_amount' in rec)
            ) {
              members.push(rec);
              foundInArray = true;
            } else if (
              ('monthKey' in rec || 'month_key' in rec) &&
              ('memberId' in rec || 'member_id' in rec)
            ) {
              payments.push(rec);
              foundInArray = true;
            }
          });
          if (foundInArray) matchedKeys.push(key);
        }
      } catch {
        // ignore non-JSON keys
      }
    }
  } catch {
    // ignore storage access errors
  }

  return { members, payments, matchedKeys };
}

// ============================================================================
// Ramadan Monthly Collection Fund ("صندوق الجمع لشهر رمضان" — 10 BHD/month)
// ============================================================================

export async function fetchRamadanFundData(): Promise<{
  payments: RamadanPayment[];
  memberSettings: RamadanMemberSetting[];
}> {
  try {
    const res = await callAuthenticatedApi<{
      payments?: RamadanPayment[];
      memberSettings?: RamadanMemberSetting[];
    }>('/api/account/ramadan-payments', { method: 'GET' });
    return {
      payments: Array.isArray(res.payments) ? res.payments : [],
      memberSettings: Array.isArray(res.memberSettings) ? res.memberSettings : [],
    };
  } catch {
    return { payments: [], memberSettings: [] };
  }
}

export async function saveRamadanPayment(params: {
  memberId: string;
  monthKey: string;
  expectedAmount: number;
  paidAmount: number;
  paidDate: string;
  note: string;
  lastRemindedAt?: string | null;
  reminderOnly?: boolean;
  updateMemberDefaultAmount?: boolean;
}): Promise<RamadanPayment> {
  const res = await callAuthenticatedApi<{ payment: RamadanPayment }>(
    '/api/account/ramadan-payments',
    {
      method: 'POST',
      body: params,
    }
  );
  return res.payment;
}

export async function saveBatchRamadanPayments(params: {
  memberId: string;
  items: Array<{
    monthKey: string;
    expectedAmount: number;
    paidAmount: number;
    paidDate: string;
    note: string;
  }>;
}): Promise<RamadanPayment[]> {
  if (params.items.length === 0) return [];
  const res = await callAuthenticatedApi<{ payments?: RamadanPayment[] }>(
    '/api/account/ramadan-payments',
    {
      method: 'POST',
      body: {
        mode: 'save-batch-payments',
        memberId: params.memberId,
        items: params.items,
      },
    }
  );
  return Array.isArray(res.payments) ? res.payments : [];
}

export async function saveRamadanMemberSettings(
  settings: { memberId: string; isEnrolled: boolean; monthlyAmount: number }[]
): Promise<RamadanMemberSetting[]> {
  const res = await callAuthenticatedApi<{ memberSettings?: RamadanMemberSetting[] }>(
    '/api/account/ramadan-payments',
    {
      method: 'POST',
      body: {
        mode: 'save-settings',
        settings,
      },
    }
  );
  return Array.isArray(res.memberSettings) ? res.memberSettings : [];
}

// ============================================================================
// Subscriber Payment Receipt Submissions (Image / PDF) & Supervisor Approval
// ============================================================================

export async function fetchReceiptSubmissions(): Promise<PaymentReceiptSubmission[]> {
  try {
    const res = await callAuthenticatedApi<{ submissions?: PaymentReceiptSubmission[] }>(
      '/api/account/receipt-submissions',
      { method: 'GET' }
    );
    return Array.isArray(res.submissions) ? res.submissions : [];
  } catch {
    return [];
  }
}

export async function submitPaymentReceipt(params: {
  file: File;
  fundType: ReceiptFundType;
  monthKey: string;
  claimedAmount: number;
  paidDate: string;
  note?: string;
  memberId?: string | null;
}): Promise<PaymentReceiptSubmission> {
  const client = requireClient();

  if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(params.file.type)) {
    throw new Error('نوع الملف غير مدعوم. يُسمح فقط بصور (JPG، PNG، WEBP) أو ملف PDF.');
  }
  if (params.file.size <= 0 || params.file.size > FIELD_LIMITS.MAX_ATTACHMENT_BYTES) {
    throw new Error('حجم ملف الرصيد يجب ألا يتجاوز 10 ميجابايت.');
  }

  const prep = await callAuthenticatedApi<{
    submissionId?: string;
    memberId?: string;
    storagePath?: string;
    uploadToken?: string;
  }>('/api/account/receipt-submissions', {
    method: 'POST',
    body: {
      mode: 'prepare-upload',
      fundType: params.fundType,
      monthKey: params.monthKey,
      mimeType: params.file.type,
      fileSize: params.file.size,
      fileName: params.file.name,
      memberId: params.memberId ?? null,
    },
  });

  if (!prep.submissionId || !prep.storagePath || !prep.uploadToken) {
    throw new Error('تعذّر تجهيز رفع ملف الرصيد إلى المخزن السحابي.');
  }

  const { error: uploadErr } = await client.storage
    .from(STORAGE_BUCKET)
    .uploadToSignedUrl(prep.storagePath, prep.uploadToken, params.file, {
      contentType: params.file.type,
    });

  if (uploadErr) {
    throw new Error(`تعذّر رفع ملف الرصيد: ${uploadErr.message}`);
  }

  const confirmed = await callAuthenticatedApi<{ submission?: PaymentReceiptSubmission }>(
    '/api/account/receipt-submissions',
    {
      method: 'POST',
      body: {
        mode: 'confirm-upload',
        submissionId: prep.submissionId,
        storagePath: prep.storagePath,
        fundType: params.fundType,
        monthKey: params.monthKey,
        mimeType: params.file.type,
        fileSize: params.file.size,
        fileName: params.file.name,
        claimedAmount: params.claimedAmount,
        paidDate: params.paidDate,
        note: params.note || '',
        memberId: prep.memberId ?? params.memberId ?? null,
      },
    }
  );

  if (!confirmed.submission) {
    throw new Error('تعذّر تأكيد حفظ رصيد الدفع.');
  }
  return confirmed.submission;
}

export async function fetchReceiptSignedUrl(submissionId: string): Promise<{
  signedUrl: string;
  mimeType: string;
  fileName: string;
}> {
  const res = await callAuthenticatedApi<{
    signedUrl?: string;
    mimeType?: string;
    fileName?: string;
  }>('/api/account/receipt-submissions', {
    method: 'POST',
    body: {
      mode: 'signed-url',
      submissionId,
    },
  });

  if (!res.signedUrl) {
    throw new Error('تعذّر إنشاء رابط عرض ملف الرصيد.');
  }
  return {
    signedUrl: res.signedUrl,
    mimeType: res.mimeType || 'application/pdf',
    fileName: res.fileName || 'receipt',
  };
}

export async function reviewPaymentReceipt(params: {
  submissionId: string;
  decision: 'approved' | 'rejected';
  approvedAmount?: number;
  addToExisting?: boolean;
  paidDate?: string;
  reviewNote?: string;
}): Promise<PaymentReceiptSubmission> {
  const res = await callAuthenticatedApi<{ submission?: PaymentReceiptSubmission }>(
    '/api/account/receipt-submissions',
    {
      method: 'POST',
      body: {
        mode: 'review',
        submissionId: params.submissionId,
        decision: params.decision,
        approvedAmount: params.approvedAmount,
        addToExisting: Boolean(params.addToExisting),
        paidDate: params.paidDate,
        reviewNote: params.reviewNote || '',
      },
    }
  );

  if (!res.submission) {
    throw new Error('تعذّر حفظ قرار مراجعة الرصيد.');
  }
  return res.submission;
}
