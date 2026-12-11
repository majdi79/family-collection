import { FamilyMember, SupervisorScope } from '../types';
import {
  BEREAVEMENT_FUND_NAME,
  BEREAVEMENT_MONTHLY_DEDUCTION,
  computeBereavementSplit,
  formatAmount,
  formatMonthArabic,
  getStatusLabelArabic,
  RAMADAN_DEFAULT_AMOUNT,
  RAMADAN_FUND_NAME,
  ResolvedMonthEntry,
  ResolvedRamadanEntry,
  sanitizePhoneForWhatsApp,
} from './format';

export function getWhatsAppUrl(message: string, phone?: string): string {
  const encoded = encodeURIComponent(message);
  if (phone) {
    const digits = sanitizePhoneForWhatsApp(phone);
    if (digits.length >= 7) {
      return `https://wa.me/${digits}?text=${encoded}`;
    }
  }
  return `https://wa.me/?text=${encoded}`;
}

export function buildPersonalReminderMessage(params: {
  template: string;
  memberName: string;
  fundName: string;
  monthKey: string;
  expectedAmount: number;
  paidAmount: number;
  currency: string;
}): string {
  const remaining = Math.max(0, Math.round((params.expectedAmount - params.paidAmount) * 1000) / 1000);
  return params.template
    .replaceAll('{الاسم}', params.memberName)
    .replaceAll('{اسم_الصندوق}', params.fundName)
    .replaceAll('{الشهر}', formatMonthArabic(params.monthKey))
    .replaceAll('{المبلغ_المقرر}', formatAmount(params.expectedAmount, params.currency))
    .replaceAll('{المدفوع}', formatAmount(params.paidAmount, params.currency))
    .replaceAll('{المتبقي}', formatAmount(remaining, params.currency));
}

export function buildGroupUnpaidReminderMessage(params: {
  fundName: string;
  monthKey: string;
  entries: ResolvedMonthEntry[];
  currency: string;
}): string {
  const unpaidEntries = params.entries.filter((e) => e.remainingAmount > 0);
  const totalRemaining = unpaidEntries.reduce((sum, e) => sum + e.remainingAmount, 0);
  const lines: string[] = [
    `*تذكير باشتراكات ${params.fundName}*`,
    `الشهر: ${formatMonthArabic(params.monthKey)}`,
    '——————————————',
    'السلام عليكم جميعاً، تذكير لطيف للإخوة الذين لم يُكملوا اشتراك هذا الشهر:',
    '',
  ];

  unpaidEntries.forEach((entry, index) => {
    const statusNote =
      entry.status === 'partial'
        ? ` (متبقي ${formatAmount(entry.remainingAmount, params.currency)} من ${formatAmount(entry.expectedAmount, params.currency)})`
        : ` (${formatAmount(entry.remainingAmount, params.currency)})`;
    lines.push(`${index + 1}. ${entry.member.name}${statusNote}`);
  });

  lines.push('');
  lines.push(`*إجمالي المتبقي:* ${formatAmount(totalRemaining, params.currency)}`);
  lines.push('جزاكم الله خيراً وبارك فيكم.');
  return lines.join('\n');
}

export interface GroupPeriodMemberSummary {
  member: FamilyMember;
  monthsCount: number;
  paidMonthsCount: number;
  expectedTotal: number;
  paidTotal: number;
  remainingTotal: number;
  bereavementExpectedTotal?: number;
  bereavementPaidTotal?: number;
  bereavementRemainingTotal?: number;
  netFundExpectedTotal?: number;
  netFundPaidTotal?: number;
}

export type ManagementRoleTag = 'admin' | 'supervisor';

function formatMemberNameWithRole(
  member: FamilyMember,
  memberRoles?: Record<string, ManagementRoleTag>
): string {
  const role = memberRoles?.[member.id];
  if (role === 'admin') return `${member.name} (مدير النظام)`;
  if (role === 'supervisor') return `${member.name} (مشرف الصندوق)`;
  return member.name;
}

export function buildGroupReportMessage(params: {
  fundName: string;
  fromMonth: string;
  toMonth: string;
  memberSummaries: GroupPeriodMemberSummary[];
  currency: string;
  includeUnpaidList: boolean;
  includePaidList: boolean;
  memberRoles?: Record<string, ManagementRoleTag>;
}): string {
  const isSingleMonth = params.fromMonth === params.toMonth;
  const periodTitle = isSingleMonth
    ? `شهر ${formatMonthArabic(params.fromMonth)}`
    : `من ${formatMonthArabic(params.fromMonth)} إلى ${formatMonthArabic(params.toMonth)}`;

  const totalExpected = params.memberSummaries.reduce((s, r) => s + r.expectedTotal, 0);
  const totalPaid = params.memberSummaries.reduce((s, r) => s + r.paidTotal, 0);
  const totalRemaining = params.memberSummaries.reduce((s, r) => s + r.remainingTotal, 0);
  const rate = totalExpected > 0 ? Math.round((totalPaid / totalExpected) * 100) : 0;

  const fullyPaid = params.memberSummaries.filter((r) => r.remainingTotal <= 0 && r.expectedTotal > 0);
  const withBalance = params.memberSummaries.filter((r) => r.remainingTotal > 0);

  const totalBereavementExpected = params.memberSummaries.reduce(
    (s, r) => s + (r.bereavementExpectedTotal ?? 0),
    0
  );
  const totalBereavementPaid = params.memberSummaries.reduce(
    (s, r) => s + (r.bereavementPaidTotal ?? 0),
    0
  );
  const totalNetPaid = Math.max(
    0,
    Math.round((totalPaid - totalBereavementPaid) * 1000) / 1000
  );

  const lines: string[] = [
    `*تقرير ${params.fundName}*`,
    `الفترة: ${periodTitle}`,
    '——————————————',
    `*ملخص التحصيل:*`,
    `• إجمالي المطلوب: ${formatAmount(totalExpected, params.currency)}`,
    `• إجمالي المحصّل: ${formatAmount(totalPaid, params.currency)} (${rate}%)`,
    ...(totalBereavementExpected > 0
      ? [
          `• مخصوم لـ (${BEREAVEMENT_FUND_NAME} — ${BEREAVEMENT_MONTHLY_DEDUCTION} ${params.currency}/مشترك): ${formatAmount(totalBereavementPaid, params.currency)} من ${formatAmount(totalBereavementExpected, params.currency)}`,
          `• صافي ${params.fundName} بعد الخصم: ${formatAmount(totalNetPaid, params.currency)}`,
        ]
      : []),
    `• المتبقي للتحصيل: ${formatAmount(totalRemaining, params.currency)}`,
    `• الملتزمون بالكامل: ${fullyPaid.length} من ${params.memberSummaries.length}`,
  ];

  if (params.includePaidList && fullyPaid.length > 0) {
    lines.push('');
    lines.push(`*المسددون بالكامل (${fullyPaid.length}):*`);
    fullyPaid.forEach((row) => {
      const displayName = formatMemberNameWithRole(row.member, params.memberRoles);
      lines.push(`✓ ${displayName} — ${formatAmount(row.paidTotal, params.currency)}`);
    });
  }

  if (params.includeUnpaidList && withBalance.length > 0) {
    lines.push('');
    lines.push(`*المتبقي عليهم (${withBalance.length}):*`);
    withBalance.forEach((row) => {
      const displayName = formatMemberNameWithRole(row.member, params.memberRoles);
      const paidNote =
        row.paidTotal > 0
          ? `دفع ${formatAmount(row.paidTotal, params.currency)} · متبقي ${formatAmount(row.remainingTotal, params.currency)}`
          : `متبقي ${formatAmount(row.remainingTotal, params.currency)}`;
      lines.push(`• ${displayName} — ${paidNote}`);
    });
  }

  lines.push('——————————————');
  lines.push('شكراً لتعاون الجميع وبارك الله فيكم.');
  return lines.join('\n');
}

export function buildIndividualReportMessage(params: {
  fundName: string;
  member: FamilyMember;
  fromMonth: string;
  toMonth: string;
  entries: ResolvedMonthEntry[];
  currency: string;
  memberRoleLabel?: string;
}): string {
  const isSingleMonth = params.fromMonth === params.toMonth;
  const periodTitle = isSingleMonth
    ? `شهر ${formatMonthArabic(params.fromMonth)}`
    : `من ${formatMonthArabic(params.fromMonth)} إلى ${formatMonthArabic(params.toMonth)}`;

  const totalExpected = params.entries.reduce((s, e) => s + e.expectedAmount, 0);
  const totalPaid = params.entries.reduce((s, e) => s + e.paidAmount, 0);
  const totalRemaining = params.entries.reduce((s, e) => s + e.remainingAmount, 0);
  const memberDisplayName = params.memberRoleLabel
    ? `${params.member.name} (${params.memberRoleLabel})`
    : params.member.name;

  const totalBereavementPaid = params.entries.reduce((s, e) => s + e.bereavementPaid, 0);
  const totalNetPaid = params.entries.reduce((s, e) => s + e.netFundPaid, 0);
  const monthlySplit = computeBereavementSplit(
    params.member.monthlyAmount,
    params.member.monthlyAmount
  );

  const lines: string[] = [
    `السلام عليكم *${memberDisplayName}*،`,
    `إليك كشف اشتراكاتك في *${params.fundName}*`,
    `الفترة: ${periodTitle}`,
    '——————————————',
    `• الاشتراك الشهري المقرر: ${formatAmount(params.member.monthlyAmount, params.currency)} (منها ${formatAmount(monthlySplit.bereavementExpected, params.currency)} لـ ${BEREAVEMENT_FUND_NAME})`,
    `• إجمالي المطلوب للفترة: ${formatAmount(totalExpected, params.currency)}`,
    `• إجمالي المدفوع: ${formatAmount(totalPaid, params.currency)} (وفاة: ${formatAmount(totalBereavementPaid, params.currency)} · صافي الصندوق: ${formatAmount(totalNetPaid, params.currency)})`,
    `• الرصيد المتبقي: ${formatAmount(totalRemaining, params.currency)}`,
  ];

  if (params.entries.length > 0) {
    lines.push('');
    lines.push('*تفاصيل الأشهر:*');
    params.entries.forEach((entry) => {
      const marker = entry.status === 'paid' ? '✓' : entry.status === 'partial' ? '◐' : '○';
      const detail =
        entry.status === 'paid'
          ? `${formatAmount(entry.paidAmount, params.currency)} (${getStatusLabelArabic(entry.status)})`
          : entry.status === 'partial'
            ? `مدفوع ${formatAmount(entry.paidAmount, params.currency)} · متبقي ${formatAmount(entry.remainingAmount, params.currency)}`
            : `غير مدفوع (${formatAmount(entry.expectedAmount, params.currency)})`;
      lines.push(`${marker} ${formatMonthArabic(entry.monthKey)}: ${detail}`);
    });
  }

  lines.push('——————————————');
  lines.push(
    totalRemaining <= 0
      ? 'جميع اشتراكاتك مكتملة لهذه الفترة، جزاك الله خيراً.'
      : `المتبقي للسداد: ${formatAmount(totalRemaining, params.currency)}، شاكرين لك تعاونك الدائم.`
  );
  return lines.join('\n');
}

export function buildContactAdminMessage(params: {
  fundName: string;
  senderName: string;
  recipientRole?: 'admin' | 'supervisor';
  recipientName?: string;
  supervisorScope?: SupervisorScope;
  fundContext?: 'monthly' | 'ramadan' | 'all';
  fromMonth?: string;
  toMonth?: string;
}): string {
  const effectiveFundTopic: 'monthly' | 'ramadan' | 'general' =
    params.fundContext === 'ramadan' || params.supervisorScope === 'ramadan'
      ? 'ramadan'
      : params.fundContext === 'monthly' || params.supervisorScope === 'monthly'
        ? 'monthly'
        : 'general';

  let roleGreeting: string;
  let subjectLine: string;

  if (params.recipientRole === 'supervisor') {
    if (effectiveFundTopic === 'ramadan') {
      roleGreeting = `مشرف *${RAMADAN_FUND_NAME}*`;
      subjectLine = `أنا *${params.senderName}*، أود التواصل معك بخصوص اشتراكي في *${RAMADAN_FUND_NAME}*.`;
    } else if (effectiveFundTopic === 'monthly') {
      roleGreeting = `مشرف *صندوق الجمع الشهري* (${params.fundName})`;
      subjectLine = `أنا *${params.senderName}*، أود التواصل معك بخصوص اشتراكي في *صندوق الجمع الشهري*.`;
    } else {
      roleGreeting = `مشرف *${params.fundName}*`;
      subjectLine = `أنا *${params.senderName}*، أود التواصل معك بخصوص اشتراكي في الصندوق.`;
    }
  } else {
    roleGreeting = `مدير *${params.fundName}*`;
    subjectLine =
      effectiveFundTopic === 'ramadan'
        ? `أنا *${params.senderName}*، أود التواصل معك بخصوص اشتراكي في *${RAMADAN_FUND_NAME}*.`
        : effectiveFundTopic === 'monthly'
          ? `أنا *${params.senderName}*، أود التواصل معك بخصوص اشتراكي في *صندوق الجمع الشهري*.`
          : `أنا *${params.senderName}*، أود التواصل معك بخصوص اشتراكي في الصندوق.`;
  }

  const namedGreeting = params.recipientName ? `${roleGreeting} (${params.recipientName})` : roleGreeting;
  const lines: string[] = [
    `السلام عليكم ${namedGreeting}،`,
    subjectLine,
  ];

  if (params.fromMonth && params.toMonth) {
    const periodLabel =
      params.fromMonth === params.toMonth
        ? `شهر ${formatMonthArabic(params.fromMonth)}`
        : `الفترة من ${formatMonthArabic(params.fromMonth)} إلى ${formatMonthArabic(params.toMonth)}`;
    lines.push(`الفترة المعنية: ${periodLabel}`);
  }

  return lines.join('\n');
}

export interface DetailedMonthSummary {
  monthKey: string;
  membersCount: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  expectedTotal: number;
  paidTotal: number;
  remainingTotal: number;
  rate: number;
  bereavementExpectedTotal?: number;
  bereavementPaidTotal?: number;
  netFundPaidTotal?: number;
}

export function buildDetailedReportMessage(params: {
  fundName: string;
  fromMonth: string;
  toMonth: string;
  monthSummaries: DetailedMonthSummary[];
  memberSummaries: GroupPeriodMemberSummary[];
  currency: string;
  statusFilterLabel?: string;
  memberFilterLabel?: string;
  memberRoles?: Record<string, ManagementRoleTag>;
}): string {
  const isSingleMonth = params.fromMonth === params.toMonth;
  const periodTitle = isSingleMonth
    ? `شهر ${formatMonthArabic(params.fromMonth)}`
    : `من ${formatMonthArabic(params.fromMonth)} إلى ${formatMonthArabic(params.toMonth)}`;

  const totalExpected = params.monthSummaries.reduce((s, m) => s + m.expectedTotal, 0);
  const totalPaid = params.monthSummaries.reduce((s, m) => s + m.paidTotal, 0);
  const totalRemaining = params.monthSummaries.reduce((s, m) => s + m.remainingTotal, 0);
  const rate = totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;

  const lines: string[] = [
    `*التقرير المفصل — ${params.fundName}*`,
    `الفترة: ${periodTitle}`,
  ];

  if (params.memberFilterLabel && params.memberFilterLabel !== 'جميع الأفراد') {
    lines.push(`الفرد: ${params.memberFilterLabel}`);
  }
  if (params.statusFilterLabel && params.statusFilterLabel !== 'جميع الحالات') {
    lines.push(`الحالة: ${params.statusFilterLabel}`);
  }

  const totalBereavementExpected = params.monthSummaries.reduce(
    (s, m) => s + (m.bereavementExpectedTotal ?? 0),
    0
  );
  const totalBereavementPaid = params.monthSummaries.reduce(
    (s, m) => s + (m.bereavementPaidTotal ?? 0),
    0
  );
  const totalNetPaid = Math.max(
    0,
    Math.round((totalPaid - totalBereavementPaid) * 1000) / 1000
  );

  lines.push(
    '——————————————',
    `*الملخص المالي:*`,
    `• إجمالي المطلوب: ${formatAmount(totalExpected, params.currency)}`,
    `• إجمالي المحصّل: ${formatAmount(totalPaid, params.currency)} (${rate}%)`,
    ...(totalBereavementExpected > 0
      ? [
          `• استقطاع ${BEREAVEMENT_FUND_NAME} (${BEREAVEMENT_MONTHLY_DEDUCTION} ${params.currency}/مشترك): ${formatAmount(totalBereavementPaid, params.currency)} من ${formatAmount(totalBereavementExpected, params.currency)}`,
          `• صافي ${params.fundName} بعد الخصم: ${formatAmount(totalNetPaid, params.currency)}`,
        ]
      : []),
    `• إجمالي المتبقي: ${formatAmount(totalRemaining, params.currency)}`
  );

  if (params.monthSummaries.length > 0) {
    lines.push('', `*تفصيل الأشهر (${params.monthSummaries.length}):*`);
    params.monthSummaries.forEach((m) => {
      lines.push(
        `• ${formatMonthArabic(m.monthKey)}: محصّل ${formatAmount(m.paidTotal, params.currency)} من ${formatAmount(m.expectedTotal, params.currency)} (${m.rate}%) · مسدد ${m.paidCount}/${m.membersCount}`
      );
    });
  }

  if (params.memberSummaries.length > 0) {
    lines.push('', `*ملخص الأفراد (${params.memberSummaries.length}):*`);
    params.memberSummaries.forEach((row) => {
      const displayName = formatMemberNameWithRole(row.member, params.memberRoles);
      const statusPart =
        row.remainingTotal <= 0
          ? `✓ مكتمل (${formatAmount(row.paidTotal, params.currency)})`
          : `مدفوع ${formatAmount(row.paidTotal, params.currency)} · متبقي ${formatAmount(row.remainingTotal, params.currency)}`;
      lines.push(`• ${displayName}: ${statusPart}`);
    });
  }

  lines.push('——————————————', 'شكراً لتعاون الجميع وبارك الله فيكم.');
  return lines.join('\n');
}

export interface BereavementMonthSummaryRow {
  monthKey: string;
  subscribersCount: number;
  deductedSubscribersCount: number;
  grossPaidTotal: number;
  bereavementExpectedTotal: number;
  bereavementPaidTotal: number;
  bereavementRemainingTotal: number;
  netFundPaidTotal: number;
  cumulativeBereavementPaid: number;
}

export interface BereavementMemberSummaryRow {
  member: FamilyMember;
  monthsCount: number;
  deductedMonthsCount: number;
  grossPaidTotal: number;
  bereavementExpectedTotal: number;
  bereavementPaidTotal: number;
  bereavementRemainingTotal: number;
  netFundPaidTotal: number;
}

export function buildBereavementReportMessage(params: {
  mainFundName: string;
  fromMonth: string;
  toMonth: string;
  monthSummaries: BereavementMonthSummaryRow[];
  memberSummaries: BereavementMemberSummaryRow[];
  currency: string;
  includePaidList?: boolean;
  includeUnpaidList?: boolean;
  memberRoles?: Record<string, ManagementRoleTag>;
}): string {
  const isSingleMonth = params.fromMonth === params.toMonth;
  const periodTitle = isSingleMonth
    ? `شهر ${formatMonthArabic(params.fromMonth)}`
    : `من ${formatMonthArabic(params.fromMonth)} إلى ${formatMonthArabic(params.toMonth)}`;

  const totalBereavementExpected = params.memberSummaries.reduce(
    (s, r) => s + r.bereavementExpectedTotal,
    0
  );
  const totalBereavementPaid = params.memberSummaries.reduce(
    (s, r) => s + r.bereavementPaidTotal,
    0
  );
  const totalBereavementRemaining = params.memberSummaries.reduce(
    (s, r) => s + r.bereavementRemainingTotal,
    0
  );
  const totalGrossPaid = params.memberSummaries.reduce((s, r) => s + r.grossPaidTotal, 0);
  const totalNetFundPaid = params.memberSummaries.reduce((s, r) => s + r.netFundPaidTotal, 0);
  const rate =
    totalBereavementExpected > 0
      ? Math.min(100, Math.round((totalBereavementPaid / totalBereavementExpected) * 100))
      : 0;

  const fullyDeducted = params.memberSummaries.filter(
    (r) => r.bereavementRemainingTotal <= 0 && r.bereavementExpectedTotal > 0
  );
  const pendingDeduction = params.memberSummaries.filter((r) => r.bereavementRemainingTotal > 0);

  const lines: string[] = [
    `*تقرير ${BEREAVEMENT_FUND_NAME}*`,
    `الاستقطاع الشهري: ${formatAmount(BEREAVEMENT_MONTHLY_DEDUCTION, params.currency)} من كل مشترك`,
    `الفترة: ${periodTitle}`,
    '——————————————',
    `*ملخص ${BEREAVEMENT_FUND_NAME}:*`,
    `• المقرر للصندوق: ${formatAmount(totalBereavementExpected, params.currency)}`,
    `• المحصّل الفعلي بالصندوق: ${formatAmount(totalBereavementPaid, params.currency)} (${rate}%)`,
    `• المتبقي غير المحصّل: ${formatAmount(totalBereavementRemaining, params.currency)}`,
    `• عدد المشتركين المشمولين: ${params.memberSummaries.length}`,
    '——————————————',
    `*مطابقة التوزيع مع ${params.mainFundName}:*`,
    `• إجمالي الاشتراكات المحصّلة قبل الخصم: ${formatAmount(totalGrossPaid, params.currency)}`,
    `• حصة ${BEREAVEMENT_FUND_NAME}: ${formatAmount(totalBereavementPaid, params.currency)}`,
    `• صافي ${params.mainFundName} بعد الخصم: ${formatAmount(totalNetFundPaid, params.currency)}`,
  ];

  if (!isSingleMonth && params.monthSummaries.length > 1) {
    lines.push('', `*تفصيل الاستقطاع حسب الأشهر (${params.monthSummaries.length}):*`);
    params.monthSummaries.forEach((m) => {
      lines.push(
        `• ${formatMonthArabic(m.monthKey)}: ${formatAmount(m.bereavementPaidTotal, params.currency)} من ${formatAmount(m.bereavementExpectedTotal, params.currency)} (${m.deductedSubscribersCount}/${m.subscribersCount} مشترك)`
      );
    });
  }

  if (params.includePaidList && fullyDeducted.length > 0) {
    lines.push('', `*المستقطع منهم بالكامل (${fullyDeducted.length}):*`);
    fullyDeducted.forEach((row) => {
      const displayName = formatMemberNameWithRole(row.member, params.memberRoles);
      lines.push(
        `✓ ${displayName} — ${formatAmount(row.bereavementPaidTotal, params.currency)} (${row.deductedMonthsCount} ${row.deductedMonthsCount === 1 ? 'شهر' : 'أشهر'})`
      );
    });
  }

  if (params.includeUnpaidList && pendingDeduction.length > 0) {
    lines.push('', `*لم يُحصّل استقطاعهم بعد (${pendingDeduction.length}):*`);
    pendingDeduction.forEach((row) => {
      const displayName = formatMemberNameWithRole(row.member, params.memberRoles);
      lines.push(
        `• ${displayName} — متبقي ${formatAmount(row.bereavementRemainingTotal, params.currency)}`
      );
    });
  }

  lines.push('——————————————', 'جزاكم الله خيراً وتقبل الله من الجميع.');
  return lines.join('\n');
}

export function buildRamadanPersonalReminderMessage(params: {
  memberName: string;
  monthKey: string;
  expectedAmount: number;
  paidAmount: number;
  currency: string;
}): string {
  const remaining = Math.max(0, Math.round((params.expectedAmount - params.paidAmount) * 1000) / 1000);
  const monthLabel = formatMonthArabic(params.monthKey);
  const lines: string[] = [
    `السلام عليكم *${params.memberName}*،`,
    `تذكير لطيف باشتراك *${RAMADAN_FUND_NAME}* لشهر *${monthLabel}*.`,
    '——————————————',
    `• المبلغ المقرر: ${formatAmount(params.expectedAmount, params.currency)}`,
  ];

  if (params.paidAmount > 0) {
    lines.push(`• المدفوع حتى الآن: ${formatAmount(params.paidAmount, params.currency)}`);
  }
  lines.push(`• المتبقي للسداد: ${formatAmount(remaining, params.currency)}`);
  lines.push('——————————————');
  lines.push('جزاكم الله خيراً وتقبل الله من الجميع.');
  return lines.join('\n');
}

export function buildRamadanGroupUnpaidReminderMessage(params: {
  monthKey: string;
  entries: ResolvedRamadanEntry[];
  currency: string;
}): string {
  const unpaidEntries = params.entries.filter((e) => e.remainingAmount > 0);
  const totalRemaining = unpaidEntries.reduce((sum, e) => sum + e.remainingAmount, 0);
  const monthLabel = formatMonthArabic(params.monthKey);

  const lines: string[] = [
    `*تذكير باشتراكات ${RAMADAN_FUND_NAME}*`,
    `الشهر: ${monthLabel}`,
    '——————————————',
    'السلام عليكم جميعاً، تذكير لطيف للإخوة المشتركين في جمع شهر رمضان الذين لم يُكملوا دفع هذا الشهر:',
    '',
  ];

  unpaidEntries.forEach((entry, index) => {
    const statusNote =
      entry.status === 'partial'
        ? ` (متبقي ${formatAmount(entry.remainingAmount, params.currency)} من ${formatAmount(entry.expectedAmount, params.currency)})`
        : ` (${formatAmount(entry.remainingAmount, params.currency)})`;
    lines.push(`${index + 1}. ${entry.member.name}${statusNote}`);
  });

  lines.push('');
  lines.push(`*إجمالي المتبقي:* ${formatAmount(totalRemaining, params.currency)}`);
  lines.push('جزاكم الله خيراً وبارك فيكم.');
  return lines.join('\n');
}

export interface RamadanMemberPeriodSummary {
  member: FamilyMember;
  configuredMonthlyAmount: number;
  monthsCount: number;
  paidMonthsCount: number;
  expectedTotal: number;
  paidTotal: number;
  remainingTotal: number;
}

export interface RamadanMonthSummaryRow {
  monthKey: string;
  subscribersCount: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  expectedTotal: number;
  paidTotal: number;
  remainingTotal: number;
  cumulativePaid: number;
}

export function buildRamadanReportMessage(params: {
  mainFundName: string;
  fromMonth: string;
  toMonth: string;
  monthSummaries: RamadanMonthSummaryRow[];
  memberSummaries: RamadanMemberPeriodSummary[];
  currency: string;
  includePaidList?: boolean;
  includeUnpaidList?: boolean;
  memberRoles?: Record<string, ManagementRoleTag>;
}): string {
  const isSingleMonth = params.fromMonth === params.toMonth;
  const periodTitle = isSingleMonth
    ? `شهر ${formatMonthArabic(params.fromMonth)}`
    : `من ${formatMonthArabic(params.fromMonth)} إلى ${formatMonthArabic(params.toMonth)}`;

  const totalExpected = params.memberSummaries.reduce((s, r) => s + r.expectedTotal, 0);
  const totalPaid = params.memberSummaries.reduce((s, r) => s + r.paidTotal, 0);
  const totalRemaining = params.memberSummaries.reduce((s, r) => s + r.remainingTotal, 0);
  const rate =
    totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;

  const fullyPaid = params.memberSummaries.filter(
    (r) => r.remainingTotal <= 0 && r.expectedTotal > 0
  );
  const withBalance = params.memberSummaries.filter((r) => r.remainingTotal > 0);

  const lines: string[] = [
    `*تقرير ${RAMADAN_FUND_NAME}*`,
    `الصندوق: ${params.mainFundName}`,
    `الفترة: ${periodTitle}`,
    `الاشتراك الافتراضي: ${formatAmount(RAMADAN_DEFAULT_AMOUNT, params.currency)} شهرياً`,
    '——————————————',
    '*ملخص التحصيل:*',
    `• عدد المشتركين في جمع رمضان: ${params.memberSummaries.length}`,
    `• إجمالي المطلوب: ${formatAmount(totalExpected, params.currency)}`,
    `• إجمالي المحصّل: ${formatAmount(totalPaid, params.currency)} (${rate}%)`,
    `• المتبقي للتحصيل: ${formatAmount(totalRemaining, params.currency)}`,
    `• المسددون بالكامل: ${fullyPaid.length} من ${params.memberSummaries.length}`,
  ];

  if (!isSingleMonth && params.monthSummaries.length > 1) {
    lines.push('', `*تفصيل الأشهر (${params.monthSummaries.length}):*`);
    params.monthSummaries.forEach((m) => {
      lines.push(
        `• ${formatMonthArabic(m.monthKey)}: ${formatAmount(m.paidTotal, params.currency)} من ${formatAmount(m.expectedTotal, params.currency)} (${m.paidCount}/${m.subscribersCount} مشترك)`
      );
    });
  }

  if (params.includePaidList && fullyPaid.length > 0) {
    lines.push('', `*المسددون بالكامل (${fullyPaid.length}):*`);
    fullyPaid.forEach((row) => {
      const displayName = formatMemberNameWithRole(row.member, params.memberRoles);
      lines.push(`✓ ${displayName} — ${formatAmount(row.paidTotal, params.currency)}`);
    });
  }

  if (params.includeUnpaidList && withBalance.length > 0) {
    lines.push('', `*المتبقي عليهم (${withBalance.length}):*`);
    withBalance.forEach((row) => {
      const displayName = formatMemberNameWithRole(row.member, params.memberRoles);
      const paidNote =
        row.paidTotal > 0
          ? `دفع ${formatAmount(row.paidTotal, params.currency)} · متبقي ${formatAmount(row.remainingTotal, params.currency)}`
          : `متبقي ${formatAmount(row.remainingTotal, params.currency)}`;
      lines.push(`• ${displayName} — ${paidNote}`);
    });
  }

  lines.push('——————————————', 'تقبل الله طاعاتكم وبارك الله في الجميع.');
  return lines.join('\n');
}
