import {
  FamilyMember,
  MonthlyPayment,
  PaymentStatus,
  RamadanMemberSetting,
  RamadanPayment,
} from '../types';

export const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

export function getCurrentMonthKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addMonths(monthKey: string, delta: number): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr) - 1;
  const date = new Date(year, month + delta, 1);
  const nextY = date.getFullYear();
  const nextM = String(date.getMonth() + 1).padStart(2, '0');
  return `${nextY}-${nextM}`;
}

export function formatMonthArabic(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const monthIndex = Number(monthStr) - 1;
  if (monthIndex < 0 || monthIndex > 11 || !yearStr) {
    return monthKey;
  }
  return `${ARABIC_MONTHS[monthIndex]} ${yearStr}`;
}

export function getMonthsBetween(fromMonth: string, toMonth: string): string[] {
  if (!fromMonth || !toMonth) return [];
  const start = fromMonth <= toMonth ? fromMonth : toMonth;
  const end = fromMonth <= toMonth ? toMonth : fromMonth;
  const months: string[] = [];
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < 120) {
    months.push(cursor);
    cursor = addMonths(cursor, 1);
    guard += 1;
  }
  return months;
}

export function formatNumber(amount: number): string {
  const rounded = Math.round(amount * 1000) / 1000;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 3,
    maximumFractionDigits: 3,
  }).format(rounded);
}

export function formatAmount(amount: number, currency: string): string {
  return `${formatNumber(amount)} ${currency}`;
}

/**
 * Strips formatting from a phone number to produce digits suitable for https://wa.me/<digits>
 */
export function sanitizePhoneForWhatsApp(phone: string): string {
  let cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('00')) {
    cleaned = cleaned.slice(2);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }
  return cleaned.replace(/\D/g, '');
}

/**
 * Cleans user phone input to match Firestore pattern ^[0-9+\-\s()]{0,24}$
 */
export function normalizePhoneInput(raw: string): string {
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
  const normalized = raw
    .replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(persianDigits.indexOf(d)));
  return normalized.replace(/[^0-9+\-\s()]/g, '').slice(0, 24).trim();
}

/**
 * Normalizes Bahrain mobile inputs (e.g. "33123456", "033123456", "97333123456",
 * "00973 3312-3456", "+973 3312 3456") into international E.164 "+973XXXXXXXX".
 */
export function normalizeBahrainPhone(raw: string): string {
  const ascii = normalizePhoneInput(raw);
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

export function isValidBahrainPhone(normalized: string): boolean {
  return /^\+973[1-9][0-9]{7}$/.test(normalized);
}

/**
 * Detects whether a login identifier is a phone number rather than a legacy username/email.
 */
export function looksLikePhoneIdentifier(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('@')) return false;
  const ascii = normalizePhoneInput(trimmed);
  if (/[a-zA-Z]/.test(trimmed)) return false;
  const digits = ascii.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export interface PasswordStrengthReport {
  isValid: boolean;
  hasMinLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasDigit: boolean;
  errorMessage: string | null;
}

export function checkStrongPassword(password: string): PasswordStrengthReport {
  const hasMinLength = password.length >= 6 && password.length <= 128;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);

  let errorMessage: string | null = null;
  if (password.length < 6) {
    errorMessage = 'كلمة المرور يجب أن تتكون من 6 خانات على الأقل (أرقام أو حروف).';
  } else if (password.length > 128) {
    errorMessage = 'كلمة المرور طويلة جداً (الحد الأقصى 128 خانة).';
  }

  return {
    isValid: errorMessage === null,
    hasMinLength,
    hasUpper,
    hasLower,
    hasDigit,
    errorMessage,
  };
}

export function computePaymentStatus(paidAmount: number, expectedAmount: number): PaymentStatus {
  if (expectedAmount <= 0) {
    return paidAmount > 0 ? 'paid' : 'paid';
  }
  if (paidAmount >= expectedAmount) return 'paid';
  if (paidAmount > 0) return 'partial';
  return 'unpaid';
}

export function getStatusLabelArabic(status: PaymentStatus): string {
  switch (status) {
    case 'paid':
      return 'مدفوع';
    case 'partial':
      return 'دفع جزئي';
    case 'unpaid':
      return 'لم يدفع';
  }
}

export const BEREAVEMENT_FUND_NAME = 'صندوق دعم حالات الوفاة';
export const BEREAVEMENT_MONTHLY_DEDUCTION = 2;

export interface BereavementAllocation {
  bereavementExpected: number;
  bereavementPaid: number;
  bereavementRemaining: number;
  netFundExpected: number;
  netFundPaid: number;
  netFundRemaining: number;
}

function roundCurrency(val: number): number {
  return Math.round(val * 1000) / 1000;
}

/**
 * Splits a single member's monthly subscription into:
 * - 2 BHD monthly deduction allocated to "صندوق دعم حالات الوفاة" (capped at expectedAmount)
 * - Remaining net amount allocated to the main family fund
 */
export function computeBereavementSplit(
  expectedAmount: number,
  paidAmount: number
): BereavementAllocation {
  const safeExpected = Math.max(0, expectedAmount);
  const safePaid = Math.max(0, paidAmount);
  const bereavementExpected =
    safeExpected > 0 ? roundCurrency(Math.min(BEREAVEMENT_MONTHLY_DEDUCTION, safeExpected)) : 0;
  const bereavementPaid = roundCurrency(Math.min(bereavementExpected, safePaid));
  const bereavementRemaining = roundCurrency(Math.max(0, bereavementExpected - bereavementPaid));
  const netFundExpected = roundCurrency(Math.max(0, safeExpected - bereavementExpected));
  const netFundPaid = roundCurrency(Math.max(0, safePaid - bereavementPaid));
  const netFundRemaining = roundCurrency(Math.max(0, netFundExpected - netFundPaid));

  return {
    bereavementExpected,
    bereavementPaid,
    bereavementRemaining,
    netFundExpected,
    netFundPaid,
    netFundRemaining,
  };
}

export interface ResolvedMonthEntry extends BereavementAllocation {
  member: FamilyMember;
  monthKey: string;
  payment?: MonthlyPayment;
  expectedAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: PaymentStatus;
  paidDate: string;
  note: string;
}

/**
 * Determines whether a member should appear in a specific month's billing calculations.
 * A member appears if they have an existing payment record for that month, OR if they are active and started on or before that month.
 */
export function isMemberApplicableForMonth(
  member: FamilyMember,
  monthKey: string,
  payment?: MonthlyPayment
): boolean {
  if (payment) return true;
  if (!member.isActive) return false;
  return member.startMonth <= monthKey;
}

export function resolveMemberMonthEntry(
  member: FamilyMember,
  monthKey: string,
  payment?: MonthlyPayment
): ResolvedMonthEntry {
  const expectedAmount = payment ? payment.expectedAmount : member.monthlyAmount;
  const paidAmount = payment ? payment.paidAmount : 0;
  const remainingAmount = Math.max(0, roundCurrency(expectedAmount - paidAmount));
  const status: PaymentStatus = payment
    ? payment.status
    : expectedAmount <= 0
      ? 'paid'
      : 'unpaid';
  const split = computeBereavementSplit(expectedAmount, paidAmount);

  return {
    member,
    monthKey,
    payment,
    expectedAmount,
    paidAmount,
    remainingAmount,
    status,
    paidDate: payment?.paidDate ?? '',
    note: payment?.note ?? '',
    ...split,
  };
}

export function formatShortDateArabic(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const [y, m, d] = parts;
  const monthIdx = Number(m) - 1;
  if (monthIdx < 0 || monthIdx > 11) return isoDate;
  return `${Number(d)} ${ARABIC_MONTHS[monthIdx]} ${y}`;
}

export const RAMADAN_FUND_NAME = 'صندوق الجمع لشهر رمضان';
export const RAMADAN_DEFAULT_AMOUNT = 10;

export interface ResolvedRamadanMemberConfig {
  isEnrolled: boolean;
  monthlyAmount: number;
}

export function resolveMemberRamadanConfig(
  member: FamilyMember,
  setting?: RamadanMemberSetting
): ResolvedRamadanMemberConfig {
  if (setting) {
    return {
      isEnrolled: Boolean(setting.isEnrolled),
      monthlyAmount:
        Number.isFinite(setting.monthlyAmount) && setting.monthlyAmount >= 0
          ? roundCurrency(setting.monthlyAmount)
          : RAMADAN_DEFAULT_AMOUNT,
    };
  }
  return {
    isEnrolled: member.isActive,
    monthlyAmount: RAMADAN_DEFAULT_AMOUNT,
  };
}

export interface ResolvedRamadanEntry {
  member: FamilyMember;
  monthKey: string;
  payment?: RamadanPayment;
  isEnrolled: boolean;
  configuredMonthlyAmount: number;
  expectedAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: PaymentStatus;
  paidDate: string;
  note: string;
}

export function isMemberApplicableForRamadanMonth(
  member: FamilyMember,
  monthKey: string,
  setting?: RamadanMemberSetting,
  payment?: RamadanPayment
): boolean {
  if (payment) return true;
  if (!member.isActive) return false;
  const config = resolveMemberRamadanConfig(member, setting);
  if (!config.isEnrolled) return false;
  return member.startMonth <= monthKey;
}

export function resolveMemberRamadanEntry(
  member: FamilyMember,
  monthKey: string,
  setting?: RamadanMemberSetting,
  payment?: RamadanPayment
): ResolvedRamadanEntry {
  const config = resolveMemberRamadanConfig(member, setting);
  const expectedAmount = payment ? payment.expectedAmount : config.monthlyAmount;
  const paidAmount = payment ? payment.paidAmount : 0;
  const remainingAmount = Math.max(0, roundCurrency(expectedAmount - paidAmount));
  const status: PaymentStatus = payment
    ? payment.status
    : computePaymentStatus(paidAmount, expectedAmount);

  return {
    member,
    monthKey,
    payment,
    isEnrolled: config.isEnrolled,
    configuredMonthlyAmount: config.monthlyAmount,
    expectedAmount,
    paidAmount,
    remainingAmount,
    status,
    paidDate: payment?.paidDate ?? '',
    note: payment?.note ?? '',
  };
}

/**
 * Finds the furthest future monthKey (> referenceMonthKey) where a subscriber already has
 * a paid (or partial) payment recorded, plus the count of advance-paid future months.
 */
export function getAdvancePaymentSummary(
  memberId: string,
  referenceMonthKey: string,
  payments: ReadonlyArray<{
    memberId: string;
    monthKey: string;
    paidAmount: number;
    status: PaymentStatus;
  }>
): { latestPaidMonth: string | null; futurePaidMonthsCount: number; futurePartialMonthsCount: number } {
  let latestPaidMonth: string | null = null;
  let futurePaidMonthsCount = 0;
  let futurePartialMonthsCount = 0;

  for (const p of payments) {
    if (p.memberId !== memberId) continue;
    if (p.monthKey <= referenceMonthKey) continue;
    if (p.paidAmount <= 0) continue;

    if (p.status === 'paid') {
      futurePaidMonthsCount += 1;
    } else if (p.status === 'partial') {
      futurePartialMonthsCount += 1;
    }

    if (!latestPaidMonth || p.monthKey > latestPaidMonth) {
      latestPaidMonth = p.monthKey;
    }
  }

  return { latestPaidMonth, futurePaidMonthsCount, futurePartialMonthsCount };
}

const COMPOUND_FIRST_PREFIXES = new Set([
  'عبد',
  'أبو',
  'ابو',
  'أبي',
  'ابي',
  'أم',
  'ام',
  'سيد',
  'السيد',
  'الحاج',
  'حاج',
  'الشيخ',
  'شيخ',
]);

const COMPOUND_LAST_PREFIXES = new Set(['آل', 'ال', 'بن', 'بنت', 'ابن']);

/**
 * Extracts the subscriber's first and last name while keeping Arabic compound
 * name parts intact (e.g., "عبد الله محمد الجمري" -> "عبد الله الجمري").
 */
export function extractFirstAndLastName(rawFullName: string): string {
  const cleaned = (rawFullName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  const tokens = cleaned.split(' ');
  if (tokens.length <= 2) return cleaned;

  const grouped: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const current = tokens[i];
    if (COMPOUND_FIRST_PREFIXES.has(current) && i + 1 < tokens.length) {
      grouped.push(`${current} ${tokens[i + 1]}`);
      i += 2;
    } else {
      grouped.push(current);
      i += 1;
    }
  }

  if (
    grouped.length >= 3 &&
    COMPOUND_LAST_PREFIXES.has(grouped[grouped.length - 2])
  ) {
    const familyPart = `${grouped[grouped.length - 2]} ${grouped[grouped.length - 1]}`;
    grouped.splice(grouped.length - 2, 2, familyPart);
  }

  if (grouped.length <= 2) {
    return grouped.join(' ');
  }

  return `${grouped[0]} ${grouped[grouped.length - 1]}`;
}


