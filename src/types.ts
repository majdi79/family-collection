export type PaymentStatus = 'paid' | 'partial' | 'unpaid';

export type ActiveTab = 'ledger' | 'ramadan' | 'members' | 'reminders' | 'reports' | 'operations';

export type UserRole = 'admin' | 'supervisor' | 'member' | 'viewer';

export type SupervisorScope = 'monthly' | 'ramadan' | 'both';

export type AccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended' | 'deactivated';

export type DatabaseConnectionState = 'connecting' | 'connected' | 'error' | 'unconfigured';

export interface UserProfile {
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  phone: string;
  role: UserRole;
  supervisorScope?: SupervisorScope;
  accountStatus: AccountStatus;
  isActive: boolean;
  approvedBy?: string | null;
  approvedAt?: string | null;
  statusReason?: string;
  mustChangePassword?: boolean;
  linkedMemberId?: string | null;
  lastSignInAt?: string | null;
  sessionsRevokedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface PasswordRecoveryRequest {
  id: string;
  userId: string | null;
  submittedFullName: string;
  submittedPhone: string;
  verificationCode: string;
  verificationCodeHint?: string;
  failedAttempts?: number;
  maxAttempts?: number;
  identityNote: string;
  status: 'pending' | 'completed' | 'rejected' | 'expired';
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  resolutionNote?: string;
  expiresAt: string;
  createdAt: string;
  matchedUser?: {
    id: string;
    fullName: string;
    phone: string;
    username: string;
    role: UserRole;
    accountStatus: AccountStatus;
  } | null;
}

export interface UserFund {
  ownerId: string;
  username: string;
  fundName: string;
  currency: string;
  reminderTemplate: string;
  updatedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface FamilyMember {
  id: string;
  ownerId: string;
  externalKey?: string | null;
  name: string;
  phone: string;
  relation: string;
  monthlyAmount: number;
  startMonth: string; // YYYY-MM
  isActive: boolean;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface MonthlyPayment {
  id: string;
  ownerId: string;
  memberId: string;
  monthKey: string; // YYYY-MM
  expectedAmount: number;
  paidAmount: number;
  status: PaymentStatus;
  paidDate: string; // YYYY-MM-DD or ''
  note: string;
  lastRemindedAt?: string | null;
  recordedBy?: string | null;
  updatedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface RamadanMemberSetting {
  memberId: string;
  isEnrolled: boolean;
  monthlyAmount: number;
  updatedBy?: string | null;
  updatedAt?: string;
}

export interface RamadanPayment {
  id: string;
  memberId: string;
  monthKey: string; // YYYY-MM
  expectedAmount: number;
  paidAmount: number;
  status: PaymentStatus;
  paidDate: string; // YYYY-MM-DD or ''
  note: string;
  lastRemindedAt?: string | null;
  recordedBy?: string | null;
  updatedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface PaymentAttachment {
  id: string;
  memberId: string | null;
  paymentId: string | null;
  monthKey: string | null;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  uploadedBy?: string | null;
  createdAt: string;
}

export type ReceiptFundType = 'monthly' | 'ramadan';
export type ReceiptApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface PaymentReceiptSubmission {
  id: string;
  attachmentId: string | null;
  memberId: string;
  memberName: string;
  fundType: ReceiptFundType;
  monthKey: string; // YYYY-MM
  claimedAmount: number;
  approvedAmount: number | null;
  paidDate: string; // YYYY-MM-DD
  note: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  status: ReceiptApprovalStatus;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string;
}

export interface ActivityLogEntry {
  id: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  action: 'create' | 'update' | 'delete' | 'backup' | 'restore' | 'migrate' | 'user_manage';
  entityType: string;
  entityId: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ImportSummary {
  membersCreated: number;
  membersSkipped: number;
  paymentsCreated: number;
  paymentsUpdated: number;
  paymentsSkipped: number;
}

/**
 * Validation constants aligned with supabase_setup.sql and lib/supabaseAdmin.ts
 */
export const FIELD_LIMITS = {
  USERNAME_MIN: 3,
  USERNAME_MAX: 32,
  FULL_NAME_MIN: 2,
  FULL_NAME_MAX: 80,
  PASSWORD_MIN: 6,
  PASSWORD_MAX: 128,
  FUND_NAME_MAX: 80,
  CURRENCY_MAX: 12,
  REMINDER_TEMPLATE_MAX: 600,
  MEMBER_NAME_MAX: 80,
  PHONE_MAX: 24,
  RELATION_MAX: 40,
  AMOUNT_MIN: 0,
  AMOUNT_MAX: 1000000,
  NOTE_MAX: 160,
  STATUS_REASON_MAX: 240,
  ATTACHMENT_TITLE_MAX: 140,
  MAX_ATTACHMENT_BYTES: 10 * 1024 * 1024,
} as const;

export const FIELD_PATTERNS = {
  ID: /^[a-zA-Z0-9_-]+$/,
  USERNAME: /^[a-zA-Z0-9._-]{3,32}$/,
  BAHRAIN_E164: /^\+973[1-9][0-9]{7}$/,
  MONTH_KEY: /^[0-9]{4}-(0[1-9]|1[0-2])$/,
  DATE_STR: /^(|[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$/,
  PHONE: /^[0-9+\-\s()]{0,24}$/,
} as const;

export const DEFAULT_REMINDER_TEMPLATE =
  'السلام عليكم {الاسم}،\nنود تذكيرك بلطف باشتراك {اسم_الصندوق} لشهر {الشهر}.\nالمبلغ المقرر: {المبلغ_المقرر}\nالمتبقي للدفع: {المتبقي}\nجزاك الله خيراً على التزامك وتعاونك.';

export const FIXED_CURRENCY = 'د.ب';
export const FIXED_CURRENCY_LABEL = 'دينار بحريني (د.ب)';
