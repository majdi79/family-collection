import { ActivityLogEntry, FamilyMember, MonthlyPayment, UserFund } from '../types';
import {
  formatMonthArabic,
  getCurrentMonthKey,
  getMonthsBetween,
  getStatusLabelArabic,
  isMemberApplicableForMonth,
  resolveMemberMonthEntry,
} from './format';

function escapeXml(value: string | number | boolean | null | undefined): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function buildCell(
  value: string | number,
  type: 'String' | 'Number' = 'String',
  styleId?: string
): string {
  const styleAttr = styleId ? ` ss:StyleID="${styleId}"` : '';
  return `<Cell${styleAttr}><Data ss:Type="${type}">${escapeXml(value)}</Data></Cell>`;
}

function buildRow(cells: string[]): string {
  return `<Row>${cells.join('')}</Row>`;
}

function buildWorksheet(name: string, rows: string[]): string {
  const safeName = name.replace(/[\\/*?:[\]]/g, '').slice(0, 31) || 'Sheet';
  return `<Worksheet ss:Name="${escapeXml(safeName)}" ss:RightToLeft="1"><Table>${rows.join('')}</Table></Worksheet>`;
}

export interface ExportFundToExcelParams {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  activityLogs?: ActivityLogEntry[];
  monthFilter?: string;
}

/**
 * Generates and downloads a UTF-8 Excel SpreadsheetML (.xls) workbook compatible with
 * Microsoft Excel, LibreOffice Calc, and Google Sheets, without vulnerable binary parsers.
 */
export function exportFundToExcel(params: ExportFundToExcelParams): void {
  const { fund, members, payments, activityLogs = [], monthFilter } = params;
  const targetMonth = monthFilter || getCurrentMonthKey();

  const memberById = new Map<string, FamilyMember>();
  members.forEach((m) => memberById.set(m.id, m));

  const monthPaymentMap = new Map<string, MonthlyPayment>();
  payments.forEach((p) => {
    if (p.monthKey === targetMonth) {
      monthPaymentMap.set(p.memberId, p);
    }
  });

  // Sheet 1: Target Month Ledger
  const monthRows: string[] = [
    buildRow([
      buildCell(`${fund.fundName} - ${formatMonthArabic(targetMonth)}`, 'String', 'Header'),
    ]),
    buildRow([
      buildCell('الاسم', 'String', 'Header'),
      buildCell('صلة القرابة', 'String', 'Header'),
      buildCell('رقم الهاتف', 'String', 'Header'),
      buildCell(`المطلوب (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell('الحالة', 'String', 'Header'),
      buildCell('تاريخ الدفع', 'String', 'Header'),
      buildCell('ملاحظة', 'String', 'Header'),
    ]),
  ];

  members
    .filter((m) => isMemberApplicableForMonth(m, targetMonth, monthPaymentMap.get(m.id)))
    .forEach((m) => {
      const entry = resolveMemberMonthEntry(m, targetMonth, monthPaymentMap.get(m.id));
      monthRows.push(
        buildRow([
          buildCell(m.name),
          buildCell(m.relation),
          buildCell(m.phone),
          buildCell(entry.expectedAmount, 'Number'),
          buildCell(entry.paidAmount, 'Number'),
          buildCell(entry.remainingAmount, 'Number'),
          buildCell(getStatusLabelArabic(entry.status)),
          buildCell(entry.paidDate),
          buildCell(entry.note),
        ])
      );
    });

  // Sheet 2: Family Members Directory
  const memberRows: string[] = [
    buildRow([
      buildCell('الاسم', 'String', 'Header'),
      buildCell('صلة القرابة', 'String', 'Header'),
      buildCell('رقم الواتساب', 'String', 'Header'),
      buildCell(`الاشتراك الشهري (${fund.currency})`, 'String', 'Header'),
      buildCell('بداية الاشتراك', 'String', 'Header'),
      buildCell('الحالة', 'String', 'Header'),
    ]),
  ];

  members.forEach((m) => {
    memberRows.push(
      buildRow([
        buildCell(m.name),
        buildCell(m.relation),
        buildCell(m.phone),
        buildCell(m.monthlyAmount, 'Number'),
        buildCell(m.startMonth),
        buildCell(m.isActive ? 'نشط' : 'موقوف'),
      ])
    );
  });

  // Sheet 3: Payments History (filtered to monthFilter if specified, else full history)
  const filteredPayments = monthFilter
    ? payments.filter((p) => p.monthKey === monthFilter)
    : payments;

  const paymentRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('الفرد', 'String', 'Header'),
      buildCell(`المقرر (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell('الحالة', 'String', 'Header'),
      buildCell('تاريخ الدفع', 'String', 'Header'),
      buildCell('ملاحظة', 'String', 'Header'),
    ]),
  ];

  filteredPayments.forEach((p) => {
    const memberName = memberById.get(p.memberId)?.name || p.memberId;
    paymentRows.push(
      buildRow([
        buildCell(p.monthKey),
        buildCell(memberName),
        buildCell(p.expectedAmount, 'Number'),
        buildCell(p.paidAmount, 'Number'),
        buildCell(getStatusLabelArabic(p.status)),
        buildCell(p.paidDate),
        buildCell(p.note),
      ])
    );
  });

  const sheets: string[] = [
    buildWorksheet(`تحصيل ${targetMonth}`, monthRows),
    buildWorksheet('أفراد العائلة', memberRows),
    buildWorksheet(monthFilter ? `دفعات ${monthFilter}` : 'سجل الدفعات الكامل', paymentRows),
  ];

  // Sheet 4 (Optional): Activity Audit Log
  if (activityLogs.length > 0) {
    const logRows: string[] = [
      buildRow([
        buildCell('التاريخ والوقت', 'String', 'Header'),
        buildCell('المستخدم', 'String', 'Header'),
        buildCell('الإجراء', 'String', 'Header'),
        buildCell('الملخص', 'String', 'Header'),
      ]),
    ];

    activityLogs.forEach((log) => {
      logRows.push(
        buildRow([
          buildCell(log.createdAt ? new Date(log.createdAt).toLocaleString('en-GB') : ''),
          buildCell(log.actorName),
          buildCell(log.action),
          buildCell(log.summary),
        ])
      );
    });

    sheets.push(buildWorksheet('سجل النشاط', logRows));
  }

  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
    ' xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:x="urn:schemas-microsoft-com:office:excel"',
    ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    '<Styles>',
    '<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:ReadingOrder="RightToLeft"/></Style>',
    '<Style ss:ID="Header"><Font ss:Bold="1"/><Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/><Alignment ss:ReadingOrder="RightToLeft"/></Style>',
    '</Styles>',
    ...sheets,
    '</Workbook>',
  ].join('');

  const blob = new Blob(['\uFEFF', workbookXml], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = monthFilter ? `family-fund-${monthFilter}.xls` : `family-fund-full-${targetMonth}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Alias wrapper used by OperationsView for exporting the selected month + full ledger.
 */
export function exportFundWorkbookToExcel(params: {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  selectedMonth: string;
  activityLogs?: ActivityLogEntry[];
}): void {
  exportFundToExcel({
    fund: params.fund,
    members: params.members,
    payments: params.payments,
    activityLogs: params.activityLogs,
    monthFilter: params.selectedMonth,
  });
}

export interface ExportPersonalMemberToExcelParams {
  fund: UserFund;
  member: FamilyMember;
  payments: MonthlyPayment[];
  fromMonth?: string;
  toMonth?: string;
  statusFilter?: 'all' | 'paid' | 'partial' | 'unpaid';
}

/**
 * Exports strictly a single family member's personal record and payment history to Excel (.xls).
 * Never includes other family members' data or system activity logs.
 */
export function exportPersonalMemberToExcel(params: ExportPersonalMemberToExcelParams): void {
  const { fund, member, payments, fromMonth, toMonth, statusFilter = 'all' } = params;
  const currentMonth = getCurrentMonthKey();
  const effectiveFrom = fromMonth || member.startMonth || currentMonth;
  const effectiveTo = toMonth || currentMonth;

  // Enforce strict single-member isolation even if caller passed unfiltered payment rows
  const ownPayments = payments.filter((p) => p.memberId === member.id);
  const paymentByMonth = new Map<string, MonthlyPayment>();
  ownPayments.forEach((p) => {
    paymentByMonth.set(p.monthKey, p);
  });

  const periodMonths = getMonthsBetween(effectiveFrom, effectiveTo);
  const allPeriodEntries = periodMonths
    .filter((mKey) => isMemberApplicableForMonth(member, mKey, paymentByMonth.get(mKey)))
    .map((mKey) => resolveMemberMonthEntry(member, mKey, paymentByMonth.get(mKey)));

  const periodEntries =
    statusFilter === 'all'
      ? allPeriodEntries
      : allPeriodEntries.filter((entry) => entry.status === statusFilter);

  const totalExpected = periodEntries.reduce((sum, e) => sum + e.expectedAmount, 0);
  const totalPaid = periodEntries.reduce((sum, e) => sum + e.paidAmount, 0);
  const totalRemaining = periodEntries.reduce((sum, e) => sum + e.remainingAmount, 0);
  const complianceRate = totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;
  const paidCount = periodEntries.filter((e) => e.status === 'paid').length;
  const partialCount = periodEntries.filter((e) => e.status === 'partial').length;
  const unpaidCount = periodEntries.filter((e) => e.status === 'unpaid').length;

  // Sheet 1: Personal Summary
  const summaryRows: string[] = [
    buildRow([buildCell(`تقرير شخصي مفصل - ${member.name}`, 'String', 'Header')]),
    buildRow([
      buildCell('الصندوق', 'String', 'Header'),
      buildCell(fund.fundName),
    ]),
    buildRow([
      buildCell('الاسم', 'String', 'Header'),
      buildCell(member.name),
    ]),
    buildRow([
      buildCell('صلة القرابة', 'String', 'Header'),
      buildCell(member.relation || '-'),
    ]),
    buildRow([
      buildCell('رقم الهاتف', 'String', 'Header'),
      buildCell(member.phone || '-'),
    ]),
    buildRow([
      buildCell(`الاشتراك الشهري (${fund.currency})`, 'String', 'Header'),
      buildCell(member.monthlyAmount, 'Number'),
    ]),
    buildRow([
      buildCell('بداية الاشتراك', 'String', 'Header'),
      buildCell(member.startMonth),
    ]),
    buildRow([
      buildCell('حالة العضوية', 'String', 'Header'),
      buildCell(member.isActive ? 'نشط' : 'موقوف'),
    ]),
    buildRow([
      buildCell('فترة التقرير', 'String', 'Header'),
      buildCell(
        effectiveFrom === effectiveTo
          ? formatMonthArabic(effectiveFrom)
          : `من ${formatMonthArabic(effectiveFrom)} إلى ${formatMonthArabic(effectiveTo)}`
      ),
    ]),
    buildRow([
      buildCell('تصفية الحالة', 'String', 'Header'),
      buildCell(statusFilter === 'all' ? 'جميع الحالات' : getStatusLabelArabic(statusFilter)),
    ]),
    buildRow([
      buildCell(`إجمالي المطلوب (${fund.currency})`, 'String', 'Header'),
      buildCell(totalExpected, 'Number'),
    ]),
    buildRow([
      buildCell(`إجمالي المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell(totalPaid, 'Number'),
    ]),
    buildRow([
      buildCell(`إجمالي المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell(totalRemaining, 'Number'),
    ]),
    buildRow([
      buildCell('نسبة الالتزام (%)', 'String', 'Header'),
      buildCell(complianceRate, 'Number'),
    ]),
    buildRow([
      buildCell('الأشهر المسددة بالكامل', 'String', 'Header'),
      buildCell(paidCount, 'Number'),
    ]),
    buildRow([
      buildCell('الأشهر المدفوعة جزئياً', 'String', 'Header'),
      buildCell(partialCount, 'Number'),
    ]),
    buildRow([
      buildCell('الأشهر غير المدفوعة', 'String', 'Header'),
      buildCell(unpaidCount, 'Number'),
    ]),
  ];

  // Sheet 2: Personal Period Breakdown (with running cumulative remaining balance)
  const periodRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('رمز الشهر', 'String', 'Header'),
      buildCell(`المقرر (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي التراكمي (${fund.currency})`, 'String', 'Header'),
      buildCell('الحالة', 'String', 'Header'),
      buildCell('تاريخ الدفع', 'String', 'Header'),
      buildCell('ملاحظة', 'String', 'Header'),
    ]),
  ];

  let runningRemaining = 0;
  periodEntries.forEach((entry) => {
    runningRemaining = Math.round((runningRemaining + entry.remainingAmount) * 1000) / 1000;
    periodRows.push(
      buildRow([
        buildCell(formatMonthArabic(entry.monthKey)),
        buildCell(entry.monthKey),
        buildCell(entry.expectedAmount, 'Number'),
        buildCell(entry.paidAmount, 'Number'),
        buildCell(entry.remainingAmount, 'Number'),
        buildCell(runningRemaining, 'Number'),
        buildCell(getStatusLabelArabic(entry.status)),
        buildCell(entry.paidDate),
        buildCell(entry.note),
      ])
    );
  });

  if (periodEntries.length > 0) {
    periodRows.push(
      buildRow([
        buildCell('الإجمالي', 'String', 'Header'),
        buildCell(`${periodEntries.length} شهر`, 'String', 'Header'),
        buildCell(totalExpected, 'Number', 'Header'),
        buildCell(totalPaid, 'Number', 'Header'),
        buildCell(totalRemaining, 'Number', 'Header'),
        buildCell(runningRemaining, 'Number', 'Header'),
        buildCell(`${complianceRate}%`, 'String', 'Header'),
        buildCell('', 'String', 'Header'),
        buildCell('', 'String', 'Header'),
      ])
    );
  }

  // Sheet 3: Full Personal Recorded Payments History
  const allOwnPaymentRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell(`المقرر (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell('الحالة', 'String', 'Header'),
      buildCell('تاريخ الدفع', 'String', 'Header'),
      buildCell('ملاحظة', 'String', 'Header'),
    ]),
  ];

  [...ownPayments]
    .sort((a, b) => b.monthKey.localeCompare(a.monthKey))
    .forEach((p) => {
      allOwnPaymentRows.push(
        buildRow([
          buildCell(p.monthKey),
          buildCell(p.expectedAmount, 'Number'),
          buildCell(p.paidAmount, 'Number'),
          buildCell(getStatusLabelArabic(p.status)),
          buildCell(p.paidDate),
          buildCell(p.note),
        ])
      );
    });

  const sheets: string[] = [
    buildWorksheet('ملخص سجلي المفصل', summaryRows),
    buildWorksheet('تقرير الفترة المفصل', periodRows),
    buildWorksheet('كامل دفعاتي', allOwnPaymentRows),
  ];

  downloadWorkbookXml(
    sheets,
    effectiveFrom === effectiveTo
      ? `my-detailed-report-${effectiveFrom}.xls`
      : `my-detailed-report-${effectiveFrom}-to-${effectiveTo}.xls`
  );
}

export interface ExportDetailedReportToExcelParams {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  fromMonth: string;
  toMonth: string;
  memberFilterId?: string;
  statusFilter?: 'all' | 'paid' | 'partial' | 'unpaid';
  searchQuery?: string;
}

/**
 * Exports a comprehensive 4-sheet detailed financial report for the selected period & filters:
 * 1) Executive Summary
 * 2) Month-by-Month Breakdown
 * 3) Per-Member Detailed Summary
 * 4) Full Transaction Ledger (every member x month entry)
 */
export function exportDetailedReportToExcel(params: ExportDetailedReportToExcelParams): void {
  const {
    fund,
    members,
    payments,
    fromMonth,
    toMonth,
    memberFilterId = 'all',
    statusFilter = 'all',
    searchQuery = '',
  } = params;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const rangeMonths = getMonthsBetween(fromMonth, toMonth);

  const paymentLookup = new Map<string, MonthlyPayment>();
  payments.forEach((p) => {
    paymentLookup.set(`${p.memberId}_${p.monthKey}`, p);
  });

  const scopedMembers = members.filter((m) => {
    if (memberFilterId !== 'all' && m.id !== memberFilterId) return false;
    return true;
  });

  const detailedEntries: ReturnType<typeof resolveMemberMonthEntry>[] = [];
  rangeMonths.forEach((mKey) => {
    scopedMembers.forEach((member) => {
      const payment = paymentLookup.get(`${member.id}_${mKey}`);
      if (!isMemberApplicableForMonth(member, mKey, payment)) return;
      const entry = resolveMemberMonthEntry(member, mKey, payment);
      if (statusFilter !== 'all' && entry.status !== statusFilter) return;
      if (normalizedQuery) {
        const haystack = `${member.name} ${member.relation} ${member.phone} ${entry.note} ${formatMonthArabic(mKey)} ${mKey}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return;
      }
      detailedEntries.push(entry);
    });
  });

  const totalExpected = detailedEntries.reduce((s, e) => s + e.expectedAmount, 0);
  const totalPaid = detailedEntries.reduce((s, e) => s + e.paidAmount, 0);
  const totalRemaining = detailedEntries.reduce((s, e) => s + e.remainingAmount, 0);
  const overallRate = totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;
  const paidEntriesCount = detailedEntries.filter((e) => e.status === 'paid').length;
  const partialEntriesCount = detailedEntries.filter((e) => e.status === 'partial').length;
  const unpaidEntriesCount = detailedEntries.filter((e) => e.status === 'unpaid').length;
  const uniqueMembersInReport = new Set(detailedEntries.map((e) => e.member.id)).size;

  const selectedMemberName =
    memberFilterId === 'all'
      ? 'جميع الأفراد'
      : members.find((m) => m.id === memberFilterId)?.name || 'فرد محدد';

  // Sheet 1: Executive Summary
  const summaryRows: string[] = [
    buildRow([buildCell(`تقرير مفصل - ${fund.fundName}`, 'String', 'Header')]),
    buildRow([
      buildCell('الفترة', 'String', 'Header'),
      buildCell(
        fromMonth === toMonth
          ? formatMonthArabic(fromMonth)
          : `من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`
      ),
    ]),
    buildRow([
      buildCell('عدد الأشهر في الفترة', 'String', 'Header'),
      buildCell(rangeMonths.length, 'Number'),
    ]),
    buildRow([
      buildCell('نطاق الأفراد', 'String', 'Header'),
      buildCell(selectedMemberName),
    ]),
    buildRow([
      buildCell('تصفية الحالة', 'String', 'Header'),
      buildCell(statusFilter === 'all' ? 'جميع الحالات' : getStatusLabelArabic(statusFilter)),
    ]),
    buildRow([
      buildCell('تاريخ الإصدار', 'String', 'Header'),
      buildCell(new Date().toLocaleDateString('en-GB')),
    ]),
    buildRow([
      buildCell('عدد الأفراد المشمولين', 'String', 'Header'),
      buildCell(uniqueMembersInReport, 'Number'),
    ]),
    buildRow([
      buildCell('إجمالي عدد القيود الشهرية', 'String', 'Header'),
      buildCell(detailedEntries.length, 'Number'),
    ]),
    buildRow([
      buildCell(`إجمالي المطلوب (${fund.currency})`, 'String', 'Header'),
      buildCell(totalExpected, 'Number'),
    ]),
    buildRow([
      buildCell(`إجمالي المحصّل (${fund.currency})`, 'String', 'Header'),
      buildCell(totalPaid, 'Number'),
    ]),
    buildRow([
      buildCell(`إجمالي المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell(totalRemaining, 'Number'),
    ]),
    buildRow([
      buildCell('نسبة التحصيل (%)', 'String', 'Header'),
      buildCell(overallRate, 'Number'),
    ]),
    buildRow([
      buildCell('قيود مدفوعة بالكامل', 'String', 'Header'),
      buildCell(paidEntriesCount, 'Number'),
    ]),
    buildRow([
      buildCell('قيود مدفوعة جزئياً', 'String', 'Header'),
      buildCell(partialEntriesCount, 'Number'),
    ]),
    buildRow([
      buildCell('قيود غير مدفوعة', 'String', 'Header'),
      buildCell(unpaidEntriesCount, 'Number'),
    ]),
  ];

  // Sheet 2: Month-by-Month Summary
  const monthSummaryRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('رمز الشهر', 'String', 'Header'),
      buildCell('عدد المشتركين', 'String', 'Header'),
      buildCell('مدفوع', 'String', 'Header'),
      buildCell('جزئي', 'String', 'Header'),
      buildCell('غير مدفوع', 'String', 'Header'),
      buildCell(`المطلوب (${fund.currency})`, 'String', 'Header'),
      buildCell(`المحصّل (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell('نسبة التحصيل (%)', 'String', 'Header'),
    ]),
  ];

  rangeMonths.forEach((mKey) => {
    const mEntries = detailedEntries.filter((e) => e.monthKey === mKey);
    if (mEntries.length === 0) return;
    const mExpected = mEntries.reduce((s, e) => s + e.expectedAmount, 0);
    const mPaid = mEntries.reduce((s, e) => s + e.paidAmount, 0);
    const mRemaining = mEntries.reduce((s, e) => s + e.remainingAmount, 0);
    const mRate = mExpected > 0 ? Math.min(100, Math.round((mPaid / mExpected) * 100)) : 0;
    monthSummaryRows.push(
      buildRow([
        buildCell(formatMonthArabic(mKey)),
        buildCell(mKey),
        buildCell(mEntries.length, 'Number'),
        buildCell(mEntries.filter((e) => e.status === 'paid').length, 'Number'),
        buildCell(mEntries.filter((e) => e.status === 'partial').length, 'Number'),
        buildCell(mEntries.filter((e) => e.status === 'unpaid').length, 'Number'),
        buildCell(mExpected, 'Number'),
        buildCell(mPaid, 'Number'),
        buildCell(mRemaining, 'Number'),
        buildCell(mRate, 'Number'),
      ])
    );
  });

  // Sheet 3: Per-Member Summary
  const memberSummaryRows: string[] = [
    buildRow([
      buildCell('الاسم', 'String', 'Header'),
      buildCell('صلة القرابة', 'String', 'Header'),
      buildCell('رقم الهاتف', 'String', 'Header'),
      buildCell(`الاشتراك الشهري (${fund.currency})`, 'String', 'Header'),
      buildCell('عدد الأشهر', 'String', 'Header'),
      buildCell('مدفوع', 'String', 'Header'),
      buildCell('جزئي', 'String', 'Header'),
      buildCell('غير مدفوع', 'String', 'Header'),
      buildCell(`المطلوب (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell('نسبة الالتزام (%)', 'String', 'Header'),
    ]),
  ];

  scopedMembers.forEach((member) => {
    const mEntries = detailedEntries.filter((e) => e.member.id === member.id);
    if (mEntries.length === 0) return;
    const mExpected = mEntries.reduce((s, e) => s + e.expectedAmount, 0);
    const mPaid = mEntries.reduce((s, e) => s + e.paidAmount, 0);
    const mRemaining = mEntries.reduce((s, e) => s + e.remainingAmount, 0);
    const mRate = mExpected > 0 ? Math.min(100, Math.round((mPaid / mExpected) * 100)) : 0;
    memberSummaryRows.push(
      buildRow([
        buildCell(member.name),
        buildCell(member.relation || '-'),
        buildCell(member.phone || '-'),
        buildCell(member.monthlyAmount, 'Number'),
        buildCell(mEntries.length, 'Number'),
        buildCell(mEntries.filter((e) => e.status === 'paid').length, 'Number'),
        buildCell(mEntries.filter((e) => e.status === 'partial').length, 'Number'),
        buildCell(mEntries.filter((e) => e.status === 'unpaid').length, 'Number'),
        buildCell(mExpected, 'Number'),
        buildCell(mPaid, 'Number'),
        buildCell(mRemaining, 'Number'),
        buildCell(mRate, 'Number'),
      ])
    );
  });

  // Sheet 4: Full Detailed Ledger (Member x Month)
  const ledgerRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('رمز الشهر', 'String', 'Header'),
      buildCell('الفرد', 'String', 'Header'),
      buildCell('صلة القرابة', 'String', 'Header'),
      buildCell(`المقرر (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell('الحالة', 'String', 'Header'),
      buildCell('تاريخ الدفع', 'String', 'Header'),
      buildCell('ملاحظة', 'String', 'Header'),
    ]),
  ];

  detailedEntries.forEach((entry) => {
    ledgerRows.push(
      buildRow([
        buildCell(formatMonthArabic(entry.monthKey)),
        buildCell(entry.monthKey),
        buildCell(entry.member.name),
        buildCell(entry.member.relation || '-'),
        buildCell(entry.expectedAmount, 'Number'),
        buildCell(entry.paidAmount, 'Number'),
        buildCell(entry.remainingAmount, 'Number'),
        buildCell(getStatusLabelArabic(entry.status)),
        buildCell(entry.paidDate),
        buildCell(entry.note),
      ])
    );
  });

  if (detailedEntries.length > 0) {
    ledgerRows.push(
      buildRow([
        buildCell('الإجمالي', 'String', 'Header'),
        buildCell(`${detailedEntries.length} قيد`, 'String', 'Header'),
        buildCell(`${uniqueMembersInReport} فرد`, 'String', 'Header'),
        buildCell('', 'String', 'Header'),
        buildCell(totalExpected, 'Number', 'Header'),
        buildCell(totalPaid, 'Number', 'Header'),
        buildCell(totalRemaining, 'Number', 'Header'),
        buildCell(`${overallRate}%`, 'String', 'Header'),
        buildCell('', 'String', 'Header'),
        buildCell('', 'String', 'Header'),
      ])
    );
  }

  const sheets: string[] = [
    buildWorksheet('ملخص التقرير المفصل', summaryRows),
    buildWorksheet('ملخص الأشهر', monthSummaryRows),
    buildWorksheet('ملخص الأفراد', memberSummaryRows),
    buildWorksheet('التفاصيل الكاملة', ledgerRows),
  ];

  downloadWorkbookXml(
    sheets,
    fromMonth === toMonth
      ? `family-fund-detailed-${fromMonth}.xls`
      : `family-fund-detailed-${fromMonth}-to-${toMonth}.xls`
  );
}

function downloadWorkbookXml(sheets: string[], fileName: string): void {
  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
    ' xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:x="urn:schemas-microsoft-com:office:excel"',
    ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    '<Styles>',
    '<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:ReadingOrder="RightToLeft"/></Style>',
    '<Style ss:ID="Header"><Font ss:Bold="1"/><Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/><Alignment ss:ReadingOrder="RightToLeft"/></Style>',
    '</Styles>',
    ...sheets,
    '</Workbook>',
  ].join('');

  const blob = new Blob(['\uFEFF', workbookXml], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
