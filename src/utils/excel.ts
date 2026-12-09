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
}

/**
 * Exports strictly a single family member's personal record and payment history to Excel (.xls).
 * Never includes other family members' data or system activity logs.
 */
export function exportPersonalMemberToExcel(params: ExportPersonalMemberToExcelParams): void {
  const { fund, member, payments, fromMonth, toMonth } = params;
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
  const periodEntries = periodMonths
    .filter((mKey) => isMemberApplicableForMonth(member, mKey, paymentByMonth.get(mKey)))
    .map((mKey) => resolveMemberMonthEntry(member, mKey, paymentByMonth.get(mKey)));

  const totalExpected = periodEntries.reduce((sum, e) => sum + e.expectedAmount, 0);
  const totalPaid = periodEntries.reduce((sum, e) => sum + e.paidAmount, 0);
  const totalRemaining = periodEntries.reduce((sum, e) => sum + e.remainingAmount, 0);

  // Sheet 1: Personal Summary
  const summaryRows: string[] = [
    buildRow([buildCell(`تقرير شخصي - ${member.name}`, 'String', 'Header')]),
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
      buildCell('الحالة', 'String', 'Header'),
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
  ];

  // Sheet 2: Personal Period Breakdown
  const periodRows: string[] = [
    buildRow([
      buildCell('الشهر', 'String', 'Header'),
      buildCell('رمز الشهر', 'String', 'Header'),
      buildCell(`المقرر (${fund.currency})`, 'String', 'Header'),
      buildCell(`المدفوع (${fund.currency})`, 'String', 'Header'),
      buildCell(`المتبقي (${fund.currency})`, 'String', 'Header'),
      buildCell('الحالة', 'String', 'Header'),
      buildCell('تاريخ الدفع', 'String', 'Header'),
      buildCell('ملاحظة', 'String', 'Header'),
    ]),
  ];

  periodEntries.forEach((entry) => {
    periodRows.push(
      buildRow([
        buildCell(formatMonthArabic(entry.monthKey)),
        buildCell(entry.monthKey),
        buildCell(entry.expectedAmount, 'Number'),
        buildCell(entry.paidAmount, 'Number'),
        buildCell(entry.remainingAmount, 'Number'),
        buildCell(getStatusLabelArabic(entry.status)),
        buildCell(entry.paidDate),
        buildCell(entry.note),
      ])
    );
  });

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
    buildWorksheet('ملخص سجلي', summaryRows),
    buildWorksheet('تقرير الفترة', periodRows),
    buildWorksheet('كامل دفعاتي', allOwnPaymentRows),
  ];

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
  link.download =
    effectiveFrom === effectiveTo
      ? `my-record-${effectiveFrom}.xls`
      : `my-record-${effectiveFrom}-to-${effectiveTo}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
