import React, { useState } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  Layers,
  ListChecks,
  MessageCircle,
  Moon,
  Printer,
  Users,
} from 'lucide-react';
import { UserFund } from '../types';
import {
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  getStatusLabelArabic,
  getTodayIsoDate,
  RAMADAN_DEFAULT_AMOUNT,
  RAMADAN_FUND_NAME,
  ResolvedRamadanEntry,
} from '../utils/format';
import { RamadanMemberPeriodSummary, RamadanMonthSummaryRow } from '../utils/whatsapp';
import type { AdminWhatsAppContact } from '../supabase';
import { ContactManagementButtons } from './ContactManagementButtons';
import { ManagementRoleBadge, ManagementRoleKey } from './ManagementEnrollmentBanner';

type RamadanReportSubView = 'by-member' | 'by-month' | 'ledger';

interface RamadanFundReportSectionProps {
  fund: UserFund;
  fromMonth: string;
  toMonth: string;
  rangeMonths: string[];
  entries: ResolvedRamadanEntry[];
  monthSummaries: RamadanMonthSummaryRow[];
  memberSummaries: RamadanMemberPeriodSummary[];
  statusFilterLabel: string;
  includePaidList: boolean;
  includeUnpaidList: boolean;
  onChangeIncludePaidList: (val: boolean) => void;
  onChangeIncludeUnpaidList: (val: boolean) => void;
  canExportExcel: boolean;
  canSendWhatsAppReports: boolean;
  exportingExcel: boolean;
  whatsappText: string;
  whatsappUrl: string;
  copied: boolean;
  adminContact: AdminWhatsAppContact | null;
  senderName: string;
  memberRoleMap: Record<string, ManagementRoleKey>;
  onCopy: () => void;
  onExportExcel: () => void;
}

export const RamadanFundReportSection: React.FC<RamadanFundReportSectionProps> = ({
  fund,
  fromMonth,
  toMonth,
  rangeMonths,
  entries,
  monthSummaries,
  memberSummaries,
  statusFilterLabel,
  includePaidList,
  includeUnpaidList,
  onChangeIncludePaidList,
  onChangeIncludeUnpaidList,
  canExportExcel,
  canSendWhatsAppReports,
  exportingExcel,
  whatsappText,
  whatsappUrl,
  copied,
  adminContact,
  senderName,
  memberRoleMap,
  onCopy,
  onExportExcel,
}) => {
  const isSingleMonth = fromMonth === toMonth;
  const [subView, setSubView] = useState<RamadanReportSubView>('by-member');
  const [showWhatsAppPanel, setShowWhatsAppPanel] = useState(false);

  const effectiveSubView: RamadanReportSubView =
    isSingleMonth && subView === 'by-month' ? 'by-member' : subView;

  const totalExpected = memberSummaries.reduce((s, r) => s + r.expectedTotal, 0);
  const totalPaid = memberSummaries.reduce((s, r) => s + r.paidTotal, 0);
  const totalRemaining = memberSummaries.reduce((s, r) => s + r.remainingTotal, 0);
  const rate =
    totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;
  const fullyPaidCount = memberSummaries.filter(
    (r) => r.remainingTotal <= 0 && r.expectedTotal > 0
  ).length;
  const partialCount = entries.filter((e) => e.status === 'partial').length;
  const pendingCount = memberSummaries.filter((r) => r.remainingTotal > 0).length;

  const periodLabel = isSingleMonth
    ? `شهر ${formatMonthArabic(fromMonth)}`
    : `الفترة من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`;
  const printedAtLabel = formatShortDateArabic(getTodayIsoDate());

  // Map single-month details (paidDate, status, note) per member for rich print rows
  const singleMonthEntryByMember = new Map<string, ResolvedRamadanEntry>();
  if (isSingleMonth) {
    entries.forEach((e) => singleMonthEntryByMember.set(e.member.id, e));
  }

  return (
    <div className="space-y-5">
      {/* Action & View Switcher Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setSubView('by-member')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              effectiveSubView === 'by-member'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>كشف المشتركين ({memberSummaries.length})</span>
          </button>

          {!isSingleMonth && (
            <button
              type="button"
              onClick={() => setSubView('by-month')}
              className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                effectiveSubView === 'by-month'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>ملخص الأشهر والتراكمي</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSubView('ledger')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              effectiveSubView === 'ledger'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ListChecks className="w-3.5 h-3.5" />
            <span>السجل التفصيلي ({entries.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="h-10 px-4 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>طباعة تقرير شهر رمضان / PDF</span>
          </button>

          {canExportExcel && (
            <button
              type="button"
              disabled={exportingExcel || entries.length === 0}
              onClick={onExportExcel}
              className="h-10 px-3.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>
                {exportingExcel ? 'جارٍ التصدير...' : 'تصدير إلى Excel (.xls)'}
              </span>
            </button>
          )}

          {canSendWhatsAppReports && (
            <button
              type="button"
              onClick={() => setShowWhatsAppPanel((prev) => !prev)}
              className={`h-10 px-3.5 border text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                showWhatsAppPanel
                  ? 'bg-emerald-700 border-emerald-700 text-white'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
              }`}
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>مشاركة عبر واتساب</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible WhatsApp Share Panel */}
      {canSendWhatsAppReports && showWhatsAppPanel && (
        <div className="bg-white border border-emerald-200 rounded-xl p-4 sm:p-5 space-y-3.5 no-print">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                رسالة تقرير {RAMADAN_FUND_NAME} عبر واتساب
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                معاينة جاهزة للإرسال إلى مجموعة العائلة بملخص التحصيل الشهري أو التراكمي.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includePaidList}
                  onChange={(e) => onChangeIncludePaidList(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>إظهار قائمة المسددين</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeUnpaidList}
                  onChange={(e) => onChangeIncludeUnpaidList(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>إظهار المتبقي عليهم</span>
              </label>
            </div>
          </div>

          <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-4 text-slate-800 max-h-72 overflow-y-auto">
            {whatsappText}
          </pre>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4" />
              <span>فتح في واتساب</span>
            </a>
            <button
              type="button"
              onClick={onCopy}
              className="h-10 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {copied ? (
                <Check className="w-4 h-4 text-emerald-700" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>{copied ? 'تم النسخ' : 'نسخ النص'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Full-Width Printable Ramadan Report Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-container">
        {/* Official Report Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <img
              src="/logo.png"
              alt="شعار صندوق العائلة"
              className="w-11 h-11 rounded-lg object-contain shrink-0 hidden print:block"
            />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-amber-100 text-amber-800 inline-flex items-center justify-center shrink-0 no-print">
                  <Moon className="w-4 h-4" />
                </span>
                <h3 className="text-base sm:text-lg font-bold font-display text-slate-900">
                  تقرير {RAMADAN_FUND_NAME}
                </h3>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900">
                  الافتراضي {formatAmount(RAMADAN_DEFAULT_AMOUNT, fund.currency)} شهرياً
                </span>
              </div>
              <p className="text-xs text-slate-600">
                {periodLabel} · {rangeMonths.length}{' '}
                {rangeMonths.length === 1 ? 'شهر' : 'أشهر'} · الحالة: {statusFilterLabel}
              </p>
            </div>
          </div>

          <div className="text-xs text-slate-600 sm:text-left shrink-0 space-y-0.5">
            <div>
              الصندوق: <strong className="text-slate-900">{fund.fundName}</strong>
            </div>
            <div>
              تاريخ التقرير: <strong className="text-slate-900">{printedAtLabel}</strong>
            </div>
          </div>
        </div>

        {/* 4-Column KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200">
          <div className="p-4">
            <p className="text-xs text-slate-500">إجمالي المطلوب</p>
            <p
              className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 mt-1"
              dir="ltr"
            >
              {formatAmount(totalExpected, fund.currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {memberSummaries.length} {memberSummaries.length === 1 ? 'مشترك' : 'مشتركين'} في
              جمع رمضان
            </p>
          </div>

          <div className="p-4 bg-emerald-50/40">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-emerald-900">إجمالي المحصّل</p>
              <span className="text-xs font-mono font-bold text-emerald-800">{rate}%</span>
            </div>
            <p
              className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1"
              dir="ltr"
            >
              {formatAmount(totalPaid, fund.currency)}
            </p>
            <p className="text-[11px] text-emerald-800/80 mt-1">
              مسددون بالكامل: {fullyPaidCount}
            </p>
          </div>

          <div className="p-4">
            <p className="text-xs text-slate-500">المتبقي للتحصيل</p>
            <p
              className={`text-lg sm:text-xl font-bold font-mono tabular-nums mt-1 ${
                totalRemaining > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
              dir="ltr"
            >
              {formatAmount(totalRemaining, fund.currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {pendingCount > 0 ? `${pendingCount} متبقي عليهم` : 'مكتمل التحصيل'}
            </p>
          </div>

          <div className="p-4">
            <p className="text-xs text-slate-500">ملخص الالتزام</p>
            <div className="mt-1.5 space-y-0.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-emerald-700 font-medium">مدفوع بالكامل</span>
                <span className="font-mono font-bold text-slate-900">{fullyPaidCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-amber-700 font-medium">دفع جزئي (دفعات)</span>
                <span className="font-mono font-bold text-slate-900">{partialCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-red-700 font-medium">متبقي عليهم</span>
                <span className="font-mono font-bold text-slate-900">{pendingCount}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Multi-Month Cumulative Breakdown Table (shown in 'by-month' tab, and always printed on multi-month period reports) */}
        {!isSingleMonth && monthSummaries.length > 0 && (
          <div
            className={
              effectiveSubView === 'by-month'
                ? 'border-b border-slate-200'
                : 'hidden print:block border-b border-slate-200'
            }
          >
            <div className="px-5 py-2.5 bg-amber-50/60 border-b border-slate-200 text-xs font-bold text-amber-950">
              ملخص التحصيل الشهري والرصيد التراكمي لصندوق شهر رمضان
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-medium px-5 py-2.5">الشهر</th>
                    <th className="text-center font-medium px-3 py-2.5">المسددون</th>
                    <th className="text-left font-medium px-3 py-2.5">المطلوب</th>
                    <th className="text-left font-medium px-3 py-2.5">المحصّل</th>
                    <th className="text-left font-medium px-3 py-2.5">المتبقي</th>
                    <th className="text-left font-medium px-5 py-2.5">الرصيد التراكمي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthSummaries.map((m) => (
                    <tr key={m.monthKey}>
                      <td className="px-5 py-2.5 font-medium text-slate-900">
                        {formatMonthArabic(m.monthKey)}
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono text-slate-600">
                        {m.paidCount}/{m.subscribersCount}
                      </td>
                      <td
                        className="px-3 py-2.5 text-left font-mono text-slate-700"
                        dir="ltr"
                      >
                        {formatAmount(m.expectedTotal, fund.currency)}
                      </td>
                      <td
                        className="px-3 py-2.5 text-left font-mono font-semibold text-emerald-700"
                        dir="ltr"
                      >
                        {formatAmount(m.paidTotal, fund.currency)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-left font-mono font-semibold ${
                          m.remainingTotal > 0 ? 'text-red-700' : 'text-slate-400'
                        }`}
                        dir="ltr"
                      >
                        {formatAmount(m.remainingTotal, fund.currency)}
                      </td>
                      <td
                        className="px-5 py-2.5 text-left font-mono font-bold text-amber-800"
                        dir="ltr"
                      >
                        {formatAmount(m.cumulativePaid, fund.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
                  <tr>
                    <td className="px-5 py-2.5">الإجمالي ({monthSummaries.length} أشهر)</td>
                    <td className="px-3 py-2.5 text-center font-mono">{rate}%</td>
                    <td className="px-3 py-2.5 text-left font-mono" dir="ltr">
                      {formatAmount(totalExpected, fund.currency)}
                    </td>
                    <td
                      className="px-3 py-2.5 text-left font-mono text-emerald-700"
                      dir="ltr"
                    >
                      {formatAmount(totalPaid, fund.currency)}
                    </td>
                    <td className="px-3 py-2.5 text-left font-mono text-red-700" dir="ltr">
                      {formatAmount(totalRemaining, fund.currency)}
                    </td>
                    <td
                      className="px-5 py-2.5 text-left font-mono text-amber-800"
                      dir="ltr"
                    >
                      {formatAmount(totalPaid, fund.currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Per-Subscriber Summary Table (default view + always included in print unless ledger tab active) */}
        {(effectiveSubView === 'by-member' || effectiveSubView === 'by-month') && (
          <div className={effectiveSubView === 'by-member' ? '' : 'hidden print:block'}>
            {!isSingleMonth && (
              <div className="px-5 py-2.5 bg-slate-50/80 border-b border-slate-200 text-xs font-bold text-slate-700">
                كشف اشتراكات المشتركين خلال الفترة
              </div>
            )}
            {memberSummaries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد بيانات لمشتركي {RAMADAN_FUND_NAME} خلال الفترة المحددة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-medium px-4 py-3 w-10">#</th>
                      <th className="text-right font-medium px-4 py-3">المشترك</th>
                      <th className="text-left font-medium px-3 py-3">المقرر الشهري</th>
                      <th className="text-left font-medium px-3 py-3">المطلوب</th>
                      <th className="text-left font-medium px-3 py-3">المدفوع</th>
                      <th className="text-left font-medium px-3 py-3">المتبقي</th>
                      <th className="text-right font-medium px-4 py-3">الحالة / الالتزام</th>
                      {isSingleMonth && (
                        <th className="text-right font-medium px-4 py-3">تاريخ الدفع</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {memberSummaries.map((row, idx) => {
                      const singleEntry = isSingleMonth
                        ? singleMonthEntryByMember.get(row.member.id)
                        : undefined;
                      const rowStatus = singleEntry
                        ? singleEntry.status
                        : row.remainingTotal <= 0 && row.expectedTotal > 0
                          ? 'paid'
                          : row.paidTotal > 0
                            ? 'partial'
                            : 'unpaid';

                      return (
                        <tr key={row.member.id}>
                          <td className="px-4 py-3 font-mono text-xs text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">
                                {row.member.name}
                              </span>
                              <ManagementRoleBadge role={memberRoleMap[row.member.id]} />
                            </div>
                            {(row.member.relation || singleEntry?.note) && (
                              <div className="text-xs text-slate-500 mt-0.5">
                                {[row.member.relation, singleEntry?.note]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                          </td>
                          <td
                            className="px-3 py-3 text-left font-mono tabular-nums text-slate-600"
                            dir="ltr"
                          >
                            {formatAmount(row.configuredMonthlyAmount, fund.currency)}
                          </td>
                          <td
                            className="px-3 py-3 text-left font-mono tabular-nums text-slate-700"
                            dir="ltr"
                          >
                            {formatAmount(row.expectedTotal, fund.currency)}
                          </td>
                          <td
                            className="px-3 py-3 text-left font-mono tabular-nums font-semibold text-emerald-700"
                            dir="ltr"
                          >
                            {formatAmount(row.paidTotal, fund.currency)}
                          </td>
                          <td
                            className={`px-3 py-3 text-left font-mono tabular-nums font-semibold ${
                              row.remainingTotal > 0 ? 'text-red-700' : 'text-slate-400'
                            }`}
                            dir="ltr"
                          >
                            {formatAmount(row.remainingTotal, fund.currency)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <span
                              className={`text-xs font-semibold ${
                                rowStatus === 'paid'
                                  ? 'text-emerald-700'
                                  : rowStatus === 'partial'
                                    ? 'text-amber-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {isSingleMonth
                                ? getStatusLabelArabic(rowStatus)
                                : `${row.paidMonthsCount} من ${row.monthsCount} ${
                                    row.monthsCount === 1 ? 'شهر' : 'أشهر'
                                  }`}
                            </span>
                          </td>
                          {isSingleMonth && (
                            <td className="px-4 py-3 text-right text-xs text-slate-500">
                              {singleEntry?.paidDate
                                ? formatShortDateArabic(singleEntry.paidDate)
                                : '—'}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
                    <tr>
                      <td className="px-4 py-3" colSpan={3}>
                        الإجمالي ({memberSummaries.length}{' '}
                        {memberSummaries.length === 1 ? 'مشترك' : 'مشتركين'})
                      </td>
                      <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">
                        {formatAmount(totalExpected, fund.currency)}
                      </td>
                      <td
                        className="px-3 py-3 text-left font-mono tabular-nums text-emerald-700"
                        dir="ltr"
                      >
                        {formatAmount(totalPaid, fund.currency)}
                      </td>
                      <td
                        className="px-3 py-3 text-left font-mono tabular-nums text-red-700"
                        dir="ltr"
                      >
                        {formatAmount(totalRemaining, fund.currency)}
                      </td>
                      <td
                        className="px-4 py-3 text-right font-mono text-emerald-700"
                        colSpan={isSingleMonth ? 2 : 1}
                      >
                        نسبة التحصيل: {rate}%
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Detailed Monthly Ledger Table */}
        {effectiveSubView === 'ledger' && (
          <div>
            {entries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد سجلات مطابقة خلال الفترة المحددة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-medium px-4 py-3">الشهر</th>
                      <th className="text-right font-medium px-4 py-3">المشترك</th>
                      <th className="text-left font-medium px-3 py-3">المطلوب</th>
                      <th className="text-left font-medium px-3 py-3">المدفوع</th>
                      <th className="text-left font-medium px-3 py-3">المتبقي</th>
                      <th className="text-right font-medium px-3 py-3">الحالة</th>
                      <th className="text-right font-medium px-4 py-3">تاريخ الدفع</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((entry) => (
                      <tr key={`${entry.member.id}_${entry.monthKey}`}>
                        <td className="px-4 py-3 text-xs font-medium text-slate-700 whitespace-nowrap">
                          {formatMonthArabic(entry.monthKey)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900">
                              {entry.member.name}
                            </span>
                            <ManagementRoleBadge role={memberRoleMap[entry.member.id]} />
                          </div>
                          {entry.note && (
                            <div className="text-xs text-slate-500 mt-0.5">{entry.note}</div>
                          )}
                        </td>
                        <td
                          className="px-3 py-3 text-left font-mono tabular-nums text-slate-700"
                          dir="ltr"
                        >
                          {formatAmount(entry.expectedAmount, fund.currency)}
                        </td>
                        <td
                          className="px-3 py-3 text-left font-mono tabular-nums font-semibold text-emerald-700"
                          dir="ltr"
                        >
                          {formatAmount(entry.paidAmount, fund.currency)}
                        </td>
                        <td
                          className={`px-3 py-3 text-left font-mono tabular-nums font-semibold ${
                            entry.remainingAmount > 0 ? 'text-red-700' : 'text-slate-400'
                          }`}
                          dir="ltr"
                        >
                          {formatAmount(entry.remainingAmount, fund.currency)}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <span
                            className={`text-xs font-semibold ${
                              entry.status === 'paid'
                                ? 'text-emerald-700'
                                : entry.status === 'partial'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                            }`}
                          >
                            {getStatusLabelArabic(entry.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-slate-500 whitespace-nowrap">
                          {entry.paidDate ? formatShortDateArabic(entry.paidDate) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
                    <tr>
                      <td className="px-4 py-3" colSpan={2}>
                        الإجمالي ({entries.length} سجل)
                      </td>
                      <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">
                        {formatAmount(totalExpected, fund.currency)}
                      </td>
                      <td
                        className="px-3 py-3 text-left font-mono tabular-nums text-emerald-700"
                        dir="ltr"
                      >
                        {formatAmount(totalPaid, fund.currency)}
                      </td>
                      <td
                        className="px-3 py-3 text-left font-mono tabular-nums text-red-700"
                        dir="ltr"
                      >
                        {formatAmount(totalRemaining, fund.currency)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-emerald-700" colSpan={2}>
                        نسبة التحصيل: {rate}%
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Print-Only Signature Footer */}
        <div className="print-only px-5 py-6 border-t border-slate-200 bg-white print-avoid-break">
          <div className="grid grid-cols-2 gap-8 text-xs text-slate-600 pt-2">
            <div className="space-y-6">
              <div className="font-semibold text-slate-800">مشرف الصندوق</div>
              <div className="border-b border-dashed border-slate-400 w-44" />
            </div>
            <div className="space-y-6 text-left">
              <div className="font-semibold text-slate-800">مدير النظام</div>
              <div className="border-b border-dashed border-slate-400 w-44 mr-auto" />
            </div>
          </div>
        </div>
      </div>

      {/* Contact management for non-admin/viewer roles */}
      {!canSendWhatsAppReports && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 no-print">
          <ContactManagementButtons
            adminContact={adminContact}
            fundName={fund.fundName}
            senderName={senderName}
            fundContext="ramadan"
            fromMonth={fromMonth}
            toMonth={toMonth}
            variant="stacked"
            emptyMessage="أرقام التواصل عبر واتساب لمدير النظام أو مشرف صندوق شهر رمضان غير متوفرة حالياً."
          />
        </div>
      )}
    </div>
  );
};
