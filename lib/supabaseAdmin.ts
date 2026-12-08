import { createClient, SupabaseClient } from '@supabase/supabase-js';

export type ServerUserRole = 'admin' | 'supervisor' | 'user';

export interface ServerProfile {
  id: string;
  username: string;
  email: string | null;
  full_name: string;
  phone: string;
  role: ServerUserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

const VALID_ROLES: ServerUserRole[] = ['admin', 'supervisor', 'user'];
const SYNTHETIC_EMAIL_DOMAIN = '@familyfund.local';
const MONTH_KEY_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const DATE_STR_RE = /^(|[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function identifierToAuthEmail(identifier: string): string {
  const cleaned = normalizeIdentifier(identifier);
  if (cleaned.includes('@')) return cleaned;
  return `${cleaned}${SYNTHETIC_EMAIL_DOMAIN}`;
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

function normalizePhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  const ascii = raw.replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)));
  return ascii.replace(/[^0-9+\-\s()]/g, '').slice(0, 24).trim();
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
  actor: ServerProfile,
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
    .select('id, username, email, full_name, phone, role, is_active, created_at, updated_at')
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
  if (!typedProfile.is_active) {
    return {
      failure: {
        status: 403,
        body: { error: 'هذا الحساب معطّل حالياً. يرجى التواصل مع مدير النظام.' },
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

export async function handleListUsers(
  authHeader: string | string[] | undefined
): Promise<ApiResult> {
  const auth = await authenticateRequest(authHeader, ['admin']);
  if ('failure' in auth) return auth.failure;

  const { data, error } = await auth.adminClient
    .from('profiles')
    .select('id, username, email, full_name, phone, role, is_active, created_at, updated_at')
    .order('created_at', { ascending: true });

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

  const rawIdentifier = typeof body.username === 'string' ? normalizeIdentifier(body.username) : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const fullName = sanitizeText(body.fullName, 80);
  const phone = normalizePhone(body.phone);
  const role =
    typeof body.role === 'string' && VALID_ROLES.includes(body.role as ServerUserRole)
      ? (body.role as ServerUserRole)
      : 'user';

  if (!rawIdentifier) {
    return { status: 400, body: { error: 'يرجى إدخال اسم المستخدم أو البريد الإلكتروني.' } };
  }
  if (rawIdentifier.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawIdentifier)) {
      return { status: 400, body: { error: 'صيغة البريد الإلكتروني غير صحيحة.' } };
    }
  } else if (!USERNAME_RE.test(rawIdentifier)) {
    return {
      status: 400,
      body: {
        error: 'اسم المستخدم يجب أن يتكون من 3 إلى 32 حرفاً إنجليزياً أو أرقاماً بدون مسافات.',
      },
    };
  }

  if (password.length < 6) {
    return { status: 400, body: { error: 'كلمة المرور يجب أن تتكون من 6 أحرف على الأقل.' } };
  }

  const email = identifierToAuthEmail(rawIdentifier);
  const username = rawIdentifier.endsWith(SYNTHETIC_EMAIL_DOMAIN)
    ? rawIdentifier.slice(0, -SYNTHETIC_EMAIL_DOMAIN.length)
    : rawIdentifier;

  const { data: existingProfile } = await auth.adminClient
    .from('profiles')
    .select('id')
    .eq('username', username)
    .maybeSingle();

  if (existingProfile) {
    return { status: 409, body: { error: 'اسم المستخدم هذا مسجل بالفعل.' } };
  }

  const { data: created, error: createErr } = await auth.adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      username,
      full_name: fullName || username,
    },
    app_metadata: {
      role,
      provisioned_by_admin: true,
    },
  });

  if (createErr || !created?.user) {
    const msg = createErr?.message?.toLowerCase() || '';
    if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
      return { status: 409, body: { error: 'هذا البريد الإلكتروني أو اسم المستخدم مسجل بالفعل.' } };
    }
    return {
      status: 400,
      body: { error: createErr?.message || 'تعذّر إنشاء حساب المستخدم الجديد.' },
    };
  }

  const { data: profileRow, error: upsertErr } = await auth.adminClient
    .from('profiles')
    .upsert(
      {
        id: created.user.id,
        username,
        email,
        full_name: fullName || username,
        phone,
        role,
        is_active: true,
      },
      { onConflict: 'id' }
    )
    .select('id, username, email, full_name, phone, role, is_active, created_at, updated_at')
    .single();

  if (upsertErr) {
    return { status: 500, body: { error: `تم إنشاء الحساب لكن تعذّر حفظ الصلاحية: ${upsertErr.message}` } };
  }

  await logAdminActivity(
    auth.adminClient,
    auth.actor,
    'user_manage',
    'profiles',
    created.user.id,
    `إنشاء مستخدم جديد: ${username} (${role})`,
    { target_username: username, role }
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
    .select('id, username, role, is_active, full_name, phone')
    .eq('id', userId)
    .maybeSingle();

  if (targetErr || !target) {
    return { status: 404, body: { error: 'المستخدم غير موجود.' } };
  }

  const nextRole: ServerUserRole =
    typeof body.role === 'string' && VALID_ROLES.includes(body.role as ServerUserRole)
      ? (body.role as ServerUserRole)
      : (target.role as ServerUserRole);

  const nextActive = typeof body.isActive === 'boolean' ? body.isActive : Boolean(target.is_active);
  const nextFullName =
    typeof body.fullName === 'string' ? sanitizeText(body.fullName, 80) : target.full_name;
  const nextPhone =
    typeof body.phone === 'string' ? normalizePhone(body.phone) : target.phone;
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  const removingAdminPrivileges =
    target.role === 'admin' && target.is_active && (nextRole !== 'admin' || !nextActive);

  if (removingAdminPrivileges) {
    const { count } = await auth.adminClient
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('is_active', true);

    if ((count ?? 0) <= 1) {
      return {
        status: 400,
        body: { error: 'لا يمكن تعطيل أو تخفيض صلاحية آخر مدير نظام نشط.' },
      };
    }
  }

  if (newPassword) {
    if (newPassword.length < 6) {
      return { status: 400, body: { error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.' } };
    }
    const { error: pwdErr } = await auth.adminClient.auth.admin.updateUserById(userId, {
      password: newPassword,
    });
    if (pwdErr) {
      return { status: 500, body: { error: `تعذّر تحديث كلمة المرور: ${pwdErr.message}` } };
    }
  }

  const { data: updated, error: updateErr } = await auth.adminClient
    .from('profiles')
    .update({
      role: nextRole,
      is_active: nextActive,
      full_name: nextFullName,
      phone: nextPhone,
    })
    .eq('id', userId)
    .select('id, username, email, full_name, phone, role, is_active, created_at, updated_at')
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
    `تحديث مستخدم: ${target.username} (${nextRole} · ${nextActive ? 'نشط' : 'معطّل'})`,
    { target_username: target.username, role: nextRole, is_active: nextActive, password_reset: Boolean(newPassword) }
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
    .select('id, username, role, is_active')
    .eq('id', userId)
    .maybeSingle();

  if (!target) {
    return { status: 404, body: { error: 'المستخدم غير موجود.' } };
  }

  if (target.role === 'admin' && target.is_active) {
    const { count } = await auth.adminClient
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('is_active', true);

    if ((count ?? 0) <= 1) {
      return { status: 400, body: { error: 'لا يمكن حذف آخر مدير نظام نشط.' } };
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
    `حذف حساب مستخدم: ${target.username}`,
    { target_username: target.username }
  );

  return { status: 200, body: { deleted: true } };
}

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

  if (settingsRes.error || membersRes.error || paymentsRes.error || attachmentsRes.error || logsRes.error) {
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
  const rawPayments = Array.isArray(payload.payments) ? (payload.payments as IncomingPaymentInput[]) : [];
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
    const phone = normalizePhone(item.phone);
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
    const rawNameRef = typeof item.memberName === 'string' ? item.memberName.trim().toLowerCase() : '';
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
