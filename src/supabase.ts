import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import {
  ActivityLogEntry,
  DEFAULT_REMINDER_TEMPLATE,
  FamilyMember,
  FIELD_LIMITS,
  FIXED_CURRENCY,
  ImportSummary,
  MonthlyPayment,
  PaymentAttachment,
  PaymentStatus,
  UserFund,
  UserProfile,
  UserRole,
} from './types';
import { computePaymentStatus, normalizePhoneInput } from './utils/format';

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
const REMEMBERED_USERNAME_STORAGE_KEY = 'family_fund_last_username';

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

export function usernameToAuthEmail(usernameOrEmail: string): string {
  const cleaned = normalizeUsernameInput(usernameOrEmail);
  if (cleaned.includes('@')) return cleaned;
  return `${cleaned}${SYNTHETIC_EMAIL_DOMAIN}`;
}

export function extractDisplayUsername(user: User | null, profile?: UserProfile | null): string {
  if (profile?.username) return profile.username;
  if (!user) return '';
  const metaUsername =
    typeof user.user_metadata?.username === 'string' ? user.user_metadata.username.trim() : '';
  if (metaUsername) return metaUsername;
  if (user.phone) return user.phone;
  const email = user.email || '';
  if (email.endsWith(SYNTHETIC_EMAIL_DOMAIN)) {
    return email.slice(0, -SYNTHETIC_EMAIL_DOMAIN.length);
  }
  return email || 'user';
}

export function hasRealEmailAddress(user: User | null): boolean {
  const email = user?.email || '';
  return Boolean(email && !email.endsWith(SYNTHETIC_EMAIL_DOMAIN));
}

export function isPhoneAuthenticatedUser(user: User | null): boolean {
  if (!user) return false;
  if (user.phone && !user.email) return true;
  const providers = Array.isArray(user.app_metadata?.providers)
    ? (user.app_metadata.providers as string[])
    : [];
  return providers.includes('phone') && !providers.includes('email');
}

export function saveRememberedUsername(username: string): void {
  try {
    const cleaned = username.trim();
    if (cleaned) {
      window.localStorage.setItem(REMEMBERED_USERNAME_STORAGE_KEY, cleaned);
    }
  } catch {
    // ignore storage restriction
  }
}

export function getRememberedUsername(): string | null {
  try {
    return window.localStorage.getItem(REMEMBERED_USERNAME_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearRememberedUsername(): void {
  try {
    window.localStorage.removeItem(REMEMBERED_USERNAME_STORAGE_KEY);
  } catch {
    // ignore storage restriction
  }
}

export function formatPhoneToE164(countryCode: string, localOrFullPhone: string): string {
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  const ascii = localOrFullPhone
    .replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)))
    .trim();

  if (ascii.startsWith('+')) {
    return '+' + ascii.slice(1).replace(/\D/g, '');
  }
  if (ascii.startsWith('00')) {
    return '+' + ascii.slice(2).replace(/\D/g, '');
  }

  let national = ascii.replace(/\D/g, '');
  if (countryCode && national.startsWith('0') && national.length > 7) {
    national = national.slice(1);
  }
  const code = countryCode.replace(/[^\d+]/g, '');
  return `${code}${national}`;
}

export function isValidE164Phone(e164: string): boolean {
  return /^\+[1-9]\d{6,14}$/.test(e164);
}

export interface AuthActionError {
  message: string;
}

export function mapAuthErrorToArabic(err: unknown): AuthActionError {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (lower.includes('invalid login credentials')) {
    return { message: 'اسم المستخدم أو كلمة المرور غير صحيحة.' };
  }
  if (lower.includes('email not confirmed')) {
    return { message: 'يرجى تأكيد بريدك الإلكتروني أولاً عبر الرابط المرسل إليك.' };
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return { message: 'اسم المستخدم أو البريد الإلكتروني مسجل مسبقاً. جرّب تسجيل الدخول.' };
  }
  if (lower.includes('password should be at least') || lower.includes('weak password')) {
    return {
      message: `كلمة المرور قصيرة جداً. يجب أن تكون ${FIELD_LIMITS.PASSWORD_MIN} أحرف على الأقل.`,
    };
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return { message: 'تم إرسال عدة محاولات متكررة. يرجى الانتظار قليلاً ثم المحاولة.' };
  }
  if (lower.includes('phone') && (lower.includes('disabled') || lower.includes('provider'))) {
    return {
      message:
        'تسجيل الدخول برقم الهاتف غير مفعّل في إعدادات Supabase Auth لهذا المشروع بعد. يمكنك الدخول باسم المستخدم وكلمة المرور أو تفعيل مزود SMS.',
    };
  }
  if (lower.includes('token has expired') || lower.includes('otp') || lower.includes('invalid token')) {
    return { message: 'رمز التحقق غير صحيح أو انتهت صلاحيته.' };
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return { message: 'تعذّر الاتصال بخادم Supabase. تحقق من اتصال الإنترنت وإعدادات المشروع.' };
  }

  return { message: raw || 'حدث خطأ أثناء تنفيذ العملية. يرجى المحاولة مجدداً.' };
}

// ============================================================================
// Authentication Operations
// ============================================================================

export async function signInWithUsernamePassword(
  usernameOrEmail: string,
  password: string
): Promise<User> {
  const client = requireClient();
  const email = usernameToAuthEmail(usernameOrEmail);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    throw error || new Error('تعذّر تسجيل الدخول.');
  }
  saveRememberedUsername(normalizeUsernameInput(usernameOrEmail));
  return data.user;
}

export async function registerWithUsernamePassword(
  usernameOrEmail: string,
  password: string,
  fullName?: string
): Promise<{ user: User | null; needsEmailConfirmation: boolean }> {
  const client = requireClient();
  const normalized = normalizeUsernameInput(usernameOrEmail);
  const email = usernameToAuthEmail(normalized);
  const username = normalized.endsWith(SYNTHETIC_EMAIL_DOMAIN)
    ? normalized.slice(0, -SYNTHETIC_EMAIL_DOMAIN.length)
    : normalized;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: window.location.origin,
      data: {
        username,
        full_name: (fullName || username).trim(),
      },
    },
  });

  if (error) throw error;
  saveRememberedUsername(username);
  return {
    user: data.user,
    needsEmailConfirmation: Boolean(data.user && !data.session),
  };
}

export async function sendPhoneOtp(e164Phone: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.auth.signInWithOtp({
    phone: e164Phone,
    options: { shouldCreateUser: true },
  });
  if (error) throw error;
}

export async function verifyPhoneOtp(e164Phone: string, token: string): Promise<User> {
  const client = requireClient();
  const { data, error } = await client.auth.verifyOtp({
    phone: e164Phone,
    token,
    type: 'sms',
  });
  if (error || !data.user) {
    throw error || new Error('تعذّر التحقق من رمز الهاتف.');
  }
  saveRememberedUsername(e164Phone);
  return data.user;
}

export async function requestPasswordResetByEmail(email: string): Promise<void> {
  const client = requireClient();
  const cleaned = normalizeUsernameInput(email);
  const { error } = await client.auth.resetPasswordForEmail(cleaned, {
    redirectTo: window.location.origin,
  });
  if (error) throw error;
}

export async function changeOwnPassword(newPassword: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export async function signOutUser(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}

// ============================================================================
// Profile & Fund Data Mapping
// ============================================================================

function mapProfileRow(row: Record<string, unknown>): UserProfile {
  const rawRole = String(row.role || 'user');
  const role: UserRole =
    rawRole === 'admin' || rawRole === 'supervisor' ? rawRole : 'user';
  return {
    id: String(row.id),
    username: String(row.username || ''),
    email: row.email ? String(row.email) : null,
    fullName: String(row.full_name || ''),
    phone: String(row.phone || ''),
    role,
    isActive: row.is_active !== false,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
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
  const { data, error } = await client
    .from('profiles')
    .select('id, username, email, full_name, phone, role, is_active, created_at, updated_at')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(`تعذّر قراءة ملف المستخدم من قاعدة البيانات: ${error.message}`);
  }
  if (!data) {
    throw new Error(
      'لم يتم العثور على ملف صلاحيات المستخدم في جدول profiles. تأكد من تنفيذ ملف supabase_setup.sql في Supabase SQL Editor.'
    );
  }
  return mapProfileRow(data as Record<string, unknown>);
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

export async function fetchAllFundData(displayUsername: string): Promise<{
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  attachments: PaymentAttachment[];
  activityLogs: ActivityLogEntry[];
}> {
  const client = requireClient();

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
      monthly_amount: Math.max(0, Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(data.monthlyAmount) || 0)),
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
  const { data: updated, error } = await client
    .from('family_members')
    .update({
      name: data.name.trim().slice(0, FIELD_LIMITS.MEMBER_NAME_MAX),
      phone: normalizePhoneInput(data.phone),
      relation: data.relation.trim().slice(0, FIELD_LIMITS.RELATION_MAX),
      monthly_amount: Math.max(0, Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(data.monthlyAmount) || 0)),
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
  return mapMemberRow(updated as Record<string, unknown>);
}

export async function deleteMemberAndPayments(memberId: string): Promise<void> {
  const client = requireClient();
  // Clean up any private Storage objects belonging to this member first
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
        paid_amount: Math.max(0, Math.min(FIELD_LIMITS.AMOUNT_MAX, Number(params.paidAmount) || 0)),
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
    .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_attachments' }, onChanged)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'activity_logs' }, onChanged)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, onChanged)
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
    const errMsg = typeof json.error === 'string' ? json.error : `خطأ من الخادم (${response.status})`;
    throw new Error(errMsg);
  }
  return json as T;
}

export async function adminListUsers(): Promise<UserProfile[]> {
  const res = await callAuthenticatedApi<{ users: Record<string, unknown>[] }>('/api/admin/users', {
    method: 'GET',
  });
  return (res.users ?? []).map(mapProfileRow);
}

export async function adminCreateUser(payload: {
  username: string;
  password: string;
  fullName: string;
  phone: string;
  role: UserRole;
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
  isActive: boolean;
  fullName: string;
  phone: string;
  newPassword?: string;
}): Promise<UserProfile> {
  const res = await callAuthenticatedApi<{ user: Record<string, unknown> }>('/api/admin/users', {
    method: 'PATCH',
    body: payload,
  });
  return mapProfileRow(res.user);
}

export async function adminDeleteUser(userId: string): Promise<void> {
  await callAuthenticatedApi<{ deleted: boolean }>('/api/admin/users', {
    method: 'DELETE',
    body: { userId },
  });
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
      if (!key || key === REMEMBERED_USERNAME_STORAGE_KEY || key.startsWith('sb-')) continue;

      const raw = window.localStorage.getItem(key);
      if (!raw || (raw[0] !== '{' && raw[0] !== '[')) continue;

      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const obj = parsed as Record<string, unknown>;
          if (Array.isArray(obj.members)) {
            obj.members.forEach((m) => {
              if (m && typeof m === 'object' && typeof (m as Record<string, unknown>).name === 'string') {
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
            if (typeof rec.name === 'string' && ('monthlyAmount' in rec || 'monthly_amount' in rec)) {
              members.push(rec);
              foundInArray = true;
            } else if (('monthKey' in rec || 'month_key' in rec) && ('memberId' in rec || 'member_id' in rec)) {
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
