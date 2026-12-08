import { FamilyMember, MonthlyPayment, UserFund } from '../types';
import {
  formatMonthArabic,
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

function buildCell(value: string | number, type: 'String' | 'Number' = 'String', styleId?: string): string {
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

/**
 * Generates a UTF-8 Excel SpreadsheetML (.xls) workbook compatible with Microsoft Excel,
 * LibreOffice Calc, and Google Sheets, with zero vulnerable third-party binary parsers.
 */
export function exportFundWorkbookToExcel(params: {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  selectedMonth: string;
}): void {
  const { fund, members, payments, selectedMonth } = params;

  const memberById = new Map<string, FamilyMember>();
  members.forEach((m) => memberById.set(m.id, m));

  const monthPaymentMap = new Map<string, MonthlyPayment>();
  payments.forEach((p) => {
    if (p.monthKey === selectedMonth) {
      monthPaymentMap.set(p.memberId, p);
    }
  });

  // Sheet 1: Selected Month Ledger
  const monthRows: string[] = [
    buildRow([
      buildCell(`${fund.fundName} - ${formatMonthArabic(selectedMonth)}`, 'String', 'Header'),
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
    .filter((m) => isMemberApplicableForMonth(m, selectedMonth, monthPaymentMap.get(m.id)))
    .forEach((m) => {
      const entry = resolveMemberMonthEntry(m, selectedMonth, monthPaymentMap.get(m.id));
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

  // Sheet 3: Full Payments History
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

  payments.forEach((p) => {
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
    buildWorksheet(`تحصيل ${selectedMonth}`, monthRows),
    buildWorksheet('أفراد العائلة', memberRows),
    buildWorksheet('سجل الدفعات الكامل', paymentRows),
    '</Workbook>',
  ].join('');

  const blob = new Blob(['\uFEFF', workbookXml], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `family-fund-${selectedMonth}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
