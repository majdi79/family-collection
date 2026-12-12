import {
  ActivityLogEntry,
  FamilyMember,
  MonthlyPayment,
  RamadanMemberSetting,
  RamadanPayment,
  UserFund,
} from '../types';
import {
  BEREAVEMENT_FUND_NAME,
  BEREAVEMENT_MONTHLY_DEDUCTION,
  computeBereavementSplit,
  formatMonthArabic,
  getCurrentMonthKey,
  getMonthsBetween,
  getStatusLabelArabic,
  isMemberApplicableForMonth,
  isMemberApplicableForRamadanMonth,
  RAMADAN_DEFAULT_AMOUNT,
  RAMADAN_FUND_NAME,
  resolveMemberMonthEntry,
  resolveMemberRamadanConfig,
  resolveMemberRamadanEntry,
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
      buildCell(`استقطاع دعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`صافي الصندوق (${fund.currency})`, 'String', 'Header'),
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
          buildCell(entry.bereavementPaid, 'Number'),
          buildCell(entry.netFundPaid, 'Number'),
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
      buildCell(`المستقطع لـ ${BEREAVEMENT_FUND_NAME} (${fund.currency})`, 'String', 'Header'),
      buildCell(
        periodEntries.reduce((sum, e) => sum + e.bereavementPaid, 0),
        'Number'
      ),
    ]),
    buildRow([
      buildCell(`صافي ${fund.fundName} بعد الخصم (${fund.currency})`, 'String', 'Header'),
      buildCell(
        periodEntries.reduce((sum, e) => sum + e.netFundPaid, 0),
        'Number'
      ),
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
      buildCell(`إجمالي المحصّل قبل الخصم (${fund.currency})`, 'String', 'Header'),
      buildCell(totalPaid, 'Number'),
    ]),
    buildRow([
      buildCell(`حصة ${BEREAVEMENT_FUND_NAME} المحصّلة (${fund.currency})`, 'String', 'Header'),
      buildCell(
        detailedEntries.reduce((s, e) => s + e.bereavementPaid, 0),
        'Number'
      ),
    ]),
    buildRow([
      buildCell(`صافي ${fund.fundName} بعد الخصم (${fund.currency})`, 'String', 'Header'),
      buildCell(
        detailedEntries.reduce((s, e) => s + e.netFundPaid, 0),
        'Number'
      ),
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

export interface ExportBereavementReportToExcelParams {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  fromMonth: string;
  toMonth: string;
  memberFilterId?: string;
  deductionFilter?: 'all' | 'deducted' | 'pending';
  searchQuery?: string;
}

/**
 * Exports a dedicated 4-sheet Excel report specifically for "صندوق دعم حالات الوفاة"
 * (2 BHD monthly deduction per subscriber) and its reconciliation with the main family fund.
 */
export function exportBereavementReportToExcel(
  params: ExportBereavementReportToExcelParams
): void {
  const {
    fund,
    members,
    payments,
    fromMonth,
    toMonth,
    memberFilterId = 'all',
    deductionFilter = 'all',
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

  const entries: ReturnType<typeof resolveMemberMonthEntry>[] = [];
  rangeMonths.forEach((mKey) => {
    scopedMembers.forEach((member) => {
      const payment = paymentLookup.get(`${member.id}_${mKey}`);
      if (!isMemberApplicableForMonth(member, mKey, payment)) return;
      const entry = resolveMemberMonthEntry(member, mKey, payment);
      if (deductionFilter === 'deducted' && entry.bereavementPaid < entry.bereavementExpected) {
        return;
      }
      if (deductionFilter === 'pending' && entry.bereavementRemaining <= 0) {
        return;
      }
      if (normalizedQuery) {
        const haystack = `${member.name} ${member.relation} ${member.phone} ${formatMonthArabic(mKey)} ${mKey}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return;
      }
      entries.push(entry);
    });
  });

  const totalGrossExpected = entries.reduce((s, e) => s + e.expectedAmount, 0);
  const totalGrossPaid = entries.reduce((s, e) => s + e.paidAmount, 0);
  const totalBereavementExpected = entries.reduce((s, e) => s + e.bereavementExpected, 0);
  const totalBereavementPaid = entries.reduce((s, e) => s + e.bereavementPaid, 0);
  const totalBereavementRemaining = entries.reduce((s, e) => s + e.bereavementRemaining, 0);
  const totalNetExpected = entries.reduce((s, e) => s + e.netFundExpected, 0);
  const totalNetPaid = entries.reduce((s, e) => s + e.netFundPaid, 0);
  const bereavementRate =
    totalBereavementExpected > 0
      ? Math.min(100, Math.round((totalBereavementPaid / totalBereavementExpected) * 100))
      : 0;
  const uniqueSubscribers = new Set(entries.map((e) => e.member.id)).size;

  // Sheet 1: Bereavement Fund Executive Summary
  const summaryRows: string[] = [
    buildRow([buildCell(`تقرير ${BEREAVEMENT_FUND_NAME}`, 'String', 'Header')]),
    buildRow([
      buildCell('الصندوق الأساسي', 'String', 'Header'),
      buildCell(fund.fundName),
    ]),
    buildRow([
      buildCell('قيمة الاستقطاع الشهري لكل مشترك', 'String', 'Header'),
      buildCell(`${BEREAVEMENT_MONTHLY_DEDUCTION} ${fund.currency}`),
    ]),
    buildRow([
      buildCell('الفترة', 'String', 'Header'),
      buildCell(
        fromMonth === toMonth
          ? formatMonthArabic(fromMonth)
          : `من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`
      ),
    ]),
    buildRow([
      buildCell('عدد الأشهر المشمولة', 'String', 'Header'),
      buildCell(rangeMonths.length, 'Number'),
    ]),
    buildRow([
      buildCell('عدد المشتركين المشمولين', 'String', 'Header'),
      buildCell(uniqueSubscribers, 'Number'),
    ]),
    buildRow([
      buildCell(`المقرر لـ ${BEREAVEMENT_FUND_NAME} (${fund.currency})`, 'String', 'Header'),
      buildCell(totalBereavementExpected, 'Number'),
    ]),
    buildRow([
      buildCell(`المحصّل في ${BEREAVEMENT_FUND_NAME} (${fund.currency})`, 'String', 'Header'),
      buildCell(totalBereavementPaid, 'Number'),
    ]),
    buildRow([
      buildCell(`المتبقي لـ ${BEREAVEMENT_FUND_NAME} (${fund.currency})`, 'String', 'Header'),
      buildCell(totalBereavementRemaining, 'Number'),
    ]),
    buildRow([
      buildCell('نسبة تحصيل استقطاع دعم الوفاة (%)', 'String', 'Header'),
      buildCell(bereavementRate, 'Number'),
    ]),
    buildRow([
      buildCell(`إجمالي الاشتراكات العامة المطلوبة (${fund.currency})`, 'String', 'Header'),
      buildCell(totalGrossExpected, 'Number'),
    ]),
    buildRow([
      buildCell(`إجمالي الاشتراكات العامة المحصّلة (${fund.currency})`, 'String', 'Header'),
      buildCell(totalGrossPaid, 'Number'),
    ]),
    buildRow([
      buildCell(`صافي ${fund.fundName} المقرر بعد الخصم (${fund.currency})`, 'String', 'Header'),
      buildCell(totalNetExpected, 'Number'),
    ]),
    buildRow([
      buildCell(`صافي ${fund.fundName} المحصّل بعد الخصم (${fund.currency})`, 'String', 'Header'),
      buildCell(totalNetPaid, 'Number'),
    ]),
  ];

  // Sheet 2: Monthly & Cumulative Bereavement Breakdown
  const monthRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('رمز الشهر', 'String', 'Header'),
      buildCell('عدد المشتركين', 'String', 'Header'),
      buildCell('المستقطع منهم بالكامل', 'String', 'Header'),
      buildCell(`إجمالي المحصّل العام (${fund.currency})`, 'String', 'Header'),
      buildCell(`المقرر لدعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`المحصّل لدعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي لدعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`الرصيد التراكمي لدعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`صافي ${fund.fundName} (${fund.currency})`, 'String', 'Header'),
    ]),
  ];

  let cumulativeBereavement = 0;
  rangeMonths.forEach((mKey) => {
    const mEntries = entries.filter((e) => e.monthKey === mKey);
    if (mEntries.length === 0) return;
    const mGrossPaid = mEntries.reduce((s, e) => s + e.paidAmount, 0);
    const mBerExpected = mEntries.reduce((s, e) => s + e.bereavementExpected, 0);
    const mBerPaid = mEntries.reduce((s, e) => s + e.bereavementPaid, 0);
    const mBerRemaining = mEntries.reduce((s, e) => s + e.bereavementRemaining, 0);
    const mNetPaid = mEntries.reduce((s, e) => s + e.netFundPaid, 0);
    const deductedCount = mEntries.filter(
      (e) => e.bereavementExpected > 0 && e.bereavementRemaining <= 0
    ).length;
    cumulativeBereavement = Math.round((cumulativeBereavement + mBerPaid) * 1000) / 1000;

    monthRows.push(
      buildRow([
        buildCell(formatMonthArabic(mKey)),
        buildCell(mKey),
        buildCell(mEntries.length, 'Number'),
        buildCell(deductedCount, 'Number'),
        buildCell(mGrossPaid, 'Number'),
        buildCell(mBerExpected, 'Number'),
        buildCell(mBerPaid, 'Number'),
        buildCell(mBerRemaining, 'Number'),
        buildCell(cumulativeBereavement, 'Number'),
        buildCell(mNetPaid, 'Number'),
      ])
    );
  });

  // Sheet 3: Per-Subscriber Bereavement Contributions
  const subscriberRows: string[] = [
    buildRow([
      buildCell('المشترك', 'String', 'Header'),
      buildCell('صلة القرابة', 'String', 'Header'),
      buildCell('رقم الهاتف', 'String', 'Header'),
      buildCell(`الاشتراك الشهري (${fund.currency})`, 'String', 'Header'),
      buildCell(`الاستقطاع الشهري لدعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell('عدد الأشهر', 'String', 'Header'),
      buildCell('الأشهر المستقطعة', 'String', 'Header'),
      buildCell(`إجمالي المدفوع العام (${fund.currency})`, 'String', 'Header'),
      buildCell(`المقرر لدعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`المحصّل لدعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي لدعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`الصافي لصندوق العائلة (${fund.currency})`, 'String', 'Header'),
    ]),
  ];

  scopedMembers.forEach((member) => {
    const mEntries = entries.filter((e) => e.member.id === member.id);
    if (mEntries.length === 0) return;
    const monthlySplit = computeBereavementSplit(member.monthlyAmount, member.monthlyAmount);
    const mGrossPaid = mEntries.reduce((s, e) => s + e.paidAmount, 0);
    const mBerExpected = mEntries.reduce((s, e) => s + e.bereavementExpected, 0);
    const mBerPaid = mEntries.reduce((s, e) => s + e.bereavementPaid, 0);
    const mBerRemaining = mEntries.reduce((s, e) => s + e.bereavementRemaining, 0);
    const mNetPaid = mEntries.reduce((s, e) => s + e.netFundPaid, 0);
    const deductedMonths = mEntries.filter(
      (e) => e.bereavementExpected > 0 && e.bereavementRemaining <= 0
    ).length;

    subscriberRows.push(
      buildRow([
        buildCell(member.name),
        buildCell(member.relation || '-'),
        buildCell(member.phone || '-'),
        buildCell(member.monthlyAmount, 'Number'),
        buildCell(monthlySplit.bereavementExpected, 'Number'),
        buildCell(mEntries.length, 'Number'),
        buildCell(deductedMonths, 'Number'),
        buildCell(mGrossPaid, 'Number'),
        buildCell(mBerExpected, 'Number'),
        buildCell(mBerPaid, 'Number'),
        buildCell(mBerRemaining, 'Number'),
        buildCell(mNetPaid, 'Number'),
      ])
    );
  });

  // Sheet 4: Detailed Monthly Ledger
  const detailRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('رمز الشهر', 'String', 'Header'),
      buildCell('المشترك', 'String', 'Header'),
      buildCell(`المقرر العام (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع العام (${fund.currency})`, 'String', 'Header'),
      buildCell(`مقرر دعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`محصّل دعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`متبقي دعم الوفاة (${fund.currency})`, 'String', 'Header'),
      buildCell(`صافي الصندوق (${fund.currency})`, 'String', 'Header'),
      buildCell('حالة الاشتراك', 'String', 'Header'),
    ]),
  ];

  entries.forEach((entry) => {
    detailRows.push(
      buildRow([
        buildCell(formatMonthArabic(entry.monthKey)),
        buildCell(entry.monthKey),
        buildCell(entry.member.name),
        buildCell(entry.expectedAmount, 'Number'),
        buildCell(entry.paidAmount, 'Number'),
        buildCell(entry.bereavementExpected, 'Number'),
        buildCell(entry.bereavementPaid, 'Number'),
        buildCell(entry.bereavementRemaining, 'Number'),
        buildCell(entry.netFundPaid, 'Number'),
        buildCell(getStatusLabelArabic(entry.status)),
      ])
    );
  });

  const sheets: string[] = [
    buildWorksheet('ملخص صندوق دعم الوفاة', summaryRows),
    buildWorksheet('ملخص الأشهر والتراكمي', monthRows),
    buildWorksheet('استقطاعات المشتركين', subscriberRows),
    buildWorksheet('السجل التفصيلي للاستقطاع', detailRows),
  ];

  downloadWorkbookXml(
    sheets,
    fromMonth === toMonth
      ? `bereavement-support-fund-${fromMonth}.xls`
      : `bereavement-support-fund-${fromMonth}-to-${toMonth}.xls`
  );
}

export interface ExportRamadanReportToExcelParams {
  fund: UserFund;
  members: FamilyMember[];
  ramadanPayments: RamadanPayment[];
  ramadanSettings?: RamadanMemberSetting[];
  fromMonth: string;
  toMonth: string;
  statusFilter?: 'all' | 'paid' | 'partial' | 'unpaid';
  searchQuery?: string;
}

/**
 * Exports a dedicated 4-sheet Excel report for "صندوق الجمع لشهر رمضان" (monthly 10 BHD default + custom per-subscriber amounts).
 */
export function exportRamadanReportToExcel(params: ExportRamadanReportToExcelParams): void {
  const {
    fund,
    members,
    ramadanPayments,
    ramadanSettings = [],
    fromMonth,
    toMonth,
    statusFilter = 'all',
    searchQuery = '',
  } = params;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const rangeMonths = getMonthsBetween(fromMonth, toMonth);

  const settingByMember = new Map<string, RamadanMemberSetting>();
  ramadanSettings.forEach((s) => settingByMember.set(s.memberId, s));

  const paymentLookup = new Map<string, RamadanPayment>();
  ramadanPayments.forEach((p) => {
    paymentLookup.set(`${p.memberId}_${p.monthKey}`, p);
  });

  const entries: ReturnType<typeof resolveMemberRamadanEntry>[] = [];
  rangeMonths.forEach((mKey) => {
    members.forEach((member) => {
      const setting = settingByMember.get(member.id);
      const payment = paymentLookup.get(`${member.id}_${mKey}`);
      if (!isMemberApplicableForRamadanMonth(member, mKey, setting, payment)) return;
      const entry = resolveMemberRamadanEntry(member, mKey, setting, payment);
      if (statusFilter !== 'all' && entry.status !== statusFilter) return;
      if (normalizedQuery) {
        const haystack = `${member.name} ${member.relation} ${member.phone} ${entry.note} ${formatMonthArabic(mKey)} ${mKey}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return;
      }
      entries.push(entry);
    });
  });

  const totalExpected = entries.reduce((s, e) => s + e.expectedAmount, 0);
  const totalPaid = entries.reduce((s, e) => s + e.paidAmount, 0);
  const totalRemaining = entries.reduce((s, e) => s + e.remainingAmount, 0);
  const rate =
    totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;
  const paidCount = entries.filter((e) => e.status === 'paid').length;
  const partialCount = entries.filter((e) => e.status === 'partial').length;
  const unpaidCount = entries.filter((e) => e.status === 'unpaid').length;
  const uniqueMembersCount = new Set(entries.map((e) => e.member.id)).size;

  const periodLabel =
    fromMonth === toMonth
      ? formatMonthArabic(fromMonth)
      : `من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`;

  // Sheet 1: Executive Summary
  const summaryRows: string[] = [
    buildRow([buildCell(`تقرير ${RAMADAN_FUND_NAME} - ${periodLabel}`, 'String', 'Header')]),
    buildRow([buildCell('الصندوق الأساسي', 'String', 'Header'), buildCell(fund.fundName)]),
    buildRow([buildCell('الفترة', 'String', 'Header'), buildCell(periodLabel)]),
    buildRow([
      buildCell('الاشتراك الشهري الافتراضي', 'String', 'Header'),
      buildCell(`${RAMADAN_DEFAULT_AMOUNT} ${fund.currency}`),
    ]),
    buildRow([
      buildCell('عدد الأشهر في الفترة', 'String', 'Header'),
      buildCell(rangeMonths.length, 'Number'),
    ]),
    buildRow([
      buildCell('عدد المشتركين في جمع رمضان', 'String', 'Header'),
      buildCell(uniqueMembersCount, 'Number'),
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
    buildRow([buildCell('نسبة التحصيل (%)', 'String', 'Header'), buildCell(rate, 'Number')]),
    buildRow([buildCell('قيود مدفوعة بالكامل', 'String', 'Header'), buildCell(paidCount, 'Number')]),
    buildRow([buildCell('قيود بدفع جزئي', 'String', 'Header'), buildCell(partialCount, 'Number')]),
    buildRow([buildCell('قيود لم تُدفع بعد', 'String', 'Header'), buildCell(unpaidCount, 'Number')]),
  ];

  // Sheet 2: Monthly & Cumulative Summary
  const monthRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('رمز الشهر', 'String', 'Header'),
      buildCell('عدد المشتركين', 'String', 'Header'),
      buildCell('مدفوع', 'String', 'Header'),
      buildCell('جزئي', 'String', 'Header'),
      buildCell('لم يدفع', 'String', 'Header'),
      buildCell(`المطلوب (${fund.currency})`, 'String', 'Header'),
      buildCell(`المحصّل (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell(`المحصّل التراكمي (${fund.currency})`, 'String', 'Header'),
    ]),
  ];

  let cumulativePaid = 0;
  rangeMonths.forEach((mKey) => {
    const mEntries = entries.filter((e) => e.monthKey === mKey);
    if (mEntries.length === 0) return;
    const mExpected = mEntries.reduce((s, e) => s + e.expectedAmount, 0);
    const mPaid = mEntries.reduce((s, e) => s + e.paidAmount, 0);
    const mRemaining = mEntries.reduce((s, e) => s + e.remainingAmount, 0);
    cumulativePaid = Math.round((cumulativePaid + mPaid) * 1000) / 1000;

    monthRows.push(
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
        buildCell(cumulativePaid, 'Number'),
      ])
    );
  });

  // Sheet 3: Per-Subscriber Summary
  const subscriberRows: string[] = [
    buildRow([
      buildCell('المشترك', 'String', 'Header'),
      buildCell('صلة القرابة', 'String', 'Header'),
      buildCell('رقم الهاتف', 'String', 'Header'),
      buildCell(`المبلغ الشهري المقرر (${fund.currency})`, 'String', 'Header'),
      buildCell('عدد الأشهر', 'String', 'Header'),
      buildCell('الأشهر المسددة', 'String', 'Header'),
      buildCell(`إجمالي المطلوب (${fund.currency})`, 'String', 'Header'),
      buildCell(`إجمالي المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell(`إجمالي المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell('نسبة الالتزام (%)', 'String', 'Header'),
    ]),
  ];

  members.forEach((member) => {
    const mEntries = entries.filter((e) => e.member.id === member.id);
    if (mEntries.length === 0) return;
    const cfg = resolveMemberRamadanConfig(member, settingByMember.get(member.id));
    const mExpected = mEntries.reduce((s, e) => s + e.expectedAmount, 0);
    const mPaid = mEntries.reduce((s, e) => s + e.paidAmount, 0);
    const mRemaining = mEntries.reduce((s, e) => s + e.remainingAmount, 0);
    const mRate = mExpected > 0 ? Math.min(100, Math.round((mPaid / mExpected) * 100)) : 0;

    subscriberRows.push(
      buildRow([
        buildCell(member.name),
        buildCell(member.relation || '-'),
        buildCell(member.phone || '-'),
        buildCell(cfg.monthlyAmount, 'Number'),
        buildCell(mEntries.length, 'Number'),
        buildCell(mEntries.filter((e) => e.status === 'paid').length, 'Number'),
        buildCell(mExpected, 'Number'),
        buildCell(mPaid, 'Number'),
        buildCell(mRemaining, 'Number'),
        buildCell(mRate, 'Number'),
      ])
    );
  });

  // Sheet 4: Detailed Monthly Ledger
  const detailRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('رمز الشهر', 'String', 'Header'),
      buildCell('المشترك', 'String', 'Header'),
      buildCell(`المقرر (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell('الحالة', 'String', 'Header'),
      buildCell('تاريخ الدفع', 'String', 'Header'),
      buildCell('ملاحظة', 'String', 'Header'),
    ]),
  ];

  entries.forEach((entry) => {
    detailRows.push(
      buildRow([
        buildCell(formatMonthArabic(entry.monthKey)),
        buildCell(entry.monthKey),
        buildCell(entry.member.name),
        buildCell(entry.expectedAmount, 'Number'),
        buildCell(entry.paidAmount, 'Number'),
        buildCell(entry.remainingAmount, 'Number'),
        buildCell(getStatusLabelArabic(entry.status)),
        buildCell(entry.paidDate),
        buildCell(entry.note),
      ])
    );
  });

  const sheets: string[] = [
    buildWorksheet('ملخص صندوق شهر رمضان', summaryRows),
    buildWorksheet('ملخص الأشهر والتراكمي', monthRows),
    buildWorksheet('ملخص المشتركين', subscriberRows),
    buildWorksheet('السجل التفصيلي الشهري', detailRows),
  ];

  downloadWorkbookXml(
    sheets,
    fromMonth === toMonth
      ? `ramadan-collection-fund-${fromMonth}.xls`
      : `ramadan-collection-fund-${fromMonth}-to-${toMonth}.xls`
  );
}

export interface ExportRemainingBalancesToExcelParams {
  fund: UserFund;
  fromMonth: string;
  toMonth: string;
  fundScope: 'monthly' | 'ramadan' | 'both';
  onlyWithRemaining: boolean;
  rows: Array<{
    member: FamilyMember;
    monthlyMonthsCount: number;
    monthlyPaidMonthsCount: number;
    monthlyUnpaidMonths: Array<{ monthKey: string; remainingAmount: number }>;
    monthlyExpected: number;
    monthlyPaid: number;
    monthlyRemaining: number;
    ramadanMonthsCount: number;
    ramadanPaidMonthsCount: number;
    ramadanUnpaidMonths: Array<{ monthKey: string; remainingAmount: number }>;
    ramadanExpected: number;
    ramadanPaid: number;
    ramadanRemaining: number;
    activeMonthsCount: number;
    activePaidMonthsCount: number;
    totalUnpaidMonthsCount: number;
    totalExpected: number;
    totalPaid: number;
    totalRemaining: number;
  }>;
}

export function exportRemainingBalancesToExcel(params: ExportRemainingBalancesToExcelParams): void {
  const { fund, fromMonth, toMonth, fundScope, onlyWithRemaining, rows } = params;
  const periodLabel =
    fromMonth === toMonth
      ? formatMonthArabic(fromMonth)
      : `من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`;

  const scopeLabel =
    fundScope === 'monthly'
      ? `صندوق الجمع الشهري (${fund.fundName})`
      : fundScope === 'ramadan'
        ? RAMADAN_FUND_NAME
        : `الصندوق الشهري + ${RAMADAN_FUND_NAME}`;

  const rangeMonths = getMonthsBetween(fromMonth, toMonth);
  const totalExpected = rows.reduce((s, r) => s + r.totalExpected, 0);
  const totalPaid = rows.reduce((s, r) => s + r.totalPaid, 0);
  const totalRemaining = rows.reduce((s, r) => s + r.totalRemaining, 0);
  const withRemainingCount = rows.filter((r) => r.totalRemaining > 0).length;
  const rate =
    totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;

  // Sheet 1: Summary
  const summaryRows: string[] = [
    buildRow([buildCell(`كشف المبالغ المتبقية للدفع - ${periodLabel}`, 'String', 'Header')]),
    buildRow([buildCell('نطاق الصندوق', 'String', 'Header'), buildCell(scopeLabel)]),
    buildRow([buildCell('الفترة المحددة', 'String', 'Header'), buildCell(periodLabel)]),
    buildRow([
      buildCell('عدد الأشهر في الفترة', 'String', 'Header'),
      buildCell(rangeMonths.length, 'Number'),
    ]),
    buildRow([
      buildCell('نوع العرض', 'String', 'Header'),
      buildCell(onlyWithRemaining ? 'المشتركون المتبقي عليهم مبالغ فقط' : 'جميع المشتركين'),
    ]),
    buildRow([
      buildCell('عدد المشتركين في الكشف', 'String', 'Header'),
      buildCell(rows.length, 'Number'),
    ]),
    buildRow([
      buildCell('عدد المشتركين المتبقي عليهم', 'String', 'Header'),
      buildCell(withRemainingCount, 'Number'),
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
      buildCell(`إجمالي المبالغ المتبقية للدفع (${fund.currency})`, 'String', 'Header'),
      buildCell(totalRemaining, 'Number'),
    ]),
    buildRow([buildCell('نسبة التحصيل (%)', 'String', 'Header'), buildCell(rate, 'Number')]),
    buildRow([
      buildCell('تاريخ الإصدار', 'String', 'Header'),
      buildCell(new Date().toLocaleDateString('en-GB')),
    ]),
  ];

  // Sheet 2: Per-Subscriber Remaining Balances
  const headerCells: string[] = [
    buildCell('المشترك', 'String', 'Header'),
    buildCell('صلة القرابة', 'String', 'Header'),
    buildCell('رقم الهاتف', 'String', 'Header'),
    buildCell('عدد الأشهر المتبقية', 'String', 'Header'),
    buildCell('تفصيل الأشهر غير المكتملة', 'String', 'Header'),
    buildCell(`إجمالي المطلوب (${fund.currency})`, 'String', 'Header'),
    buildCell(`إجمالي المدفوع (${fund.currency})`, 'String', 'Header'),
    ...(fundScope === 'both'
      ? [
          buildCell(`متبقي الجمع الشهري (${fund.currency})`, 'String', 'Header'),
          buildCell(`متبقي صندوق رمضان (${fund.currency})`, 'String', 'Header'),
        ]
      : []),
    buildCell(`إجمالي المتبقي للدفع (${fund.currency})`, 'String', 'Header'),
  ];

  const subscriberRows: string[] = [buildRow(headerCells)];

  rows.forEach((row) => {
    const unpaidMonthsTextParts: string[] = [];
    if (fundScope === 'monthly' || fundScope === 'both') {
      if (row.monthlyUnpaidMonths.length > 0) {
        const list = row.monthlyUnpaidMonths.map((m) => formatMonthArabic(m.monthKey)).join('، ');
        unpaidMonthsTextParts.push(fundScope === 'both' ? `شهري: ${list}` : list);
      }
    }
    if (fundScope === 'ramadan' || fundScope === 'both') {
      if (row.ramadanUnpaidMonths.length > 0) {
        const list = row.ramadanUnpaidMonths.map((m) => formatMonthArabic(m.monthKey)).join('، ');
        unpaidMonthsTextParts.push(fundScope === 'both' ? `رمضان: ${list}` : list);
      }
    }

    subscriberRows.push(
      buildRow([
        buildCell(row.member.name),
        buildCell(row.member.relation || '-'),
        buildCell(row.member.phone || '-'),
        buildCell(row.totalUnpaidMonthsCount, 'Number'),
        buildCell(unpaidMonthsTextParts.join(' | ') || 'مسدد بالكامل'),
        buildCell(row.totalExpected, 'Number'),
        buildCell(row.totalPaid, 'Number'),
        ...(fundScope === 'both'
          ? [
              buildCell(row.monthlyRemaining, 'Number'),
              buildCell(row.ramadanRemaining, 'Number'),
            ]
          : []),
        buildCell(row.totalRemaining, 'Number'),
      ])
    );
  });

  const sheets: string[] = [
    buildWorksheet('ملخص المتبقي للفترة', summaryRows),
    buildWorksheet('إجمالي المتبقي لكل مشترك', subscriberRows),
  ];

  downloadWorkbookXml(
    sheets,
    fromMonth === toMonth
      ? `remaining-balances-${fundScope}-${fromMonth}.xls`
      : `remaining-balances-${fundScope}-${fromMonth}-to-${toMonth}.xls`
  );
}

