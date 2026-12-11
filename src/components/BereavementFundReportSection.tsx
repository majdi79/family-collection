import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  HeartHandshake,
  Layers,
  ListChecks,
  MessageCircle,
  Printer,
  Users,
} from 'lucide-react';
import { UserFund } from '../types';
import {
  BEREAVEMENT_FUND_NAME,
  BEREAVEMENT_MONTHLY_DEDUCTION,
  formatAmount,
  formatMonthArabic,
  getStatusLabelArabic,
  ResolvedMonthEntry,
} from '../utils/format';
import {
  BereavementMemberSummaryRow,
  BereavementMonthSummaryRow,
} from '../utils/whatsapp';
import type { AdminWhatsAppContact } from '../supabase';
import { ContactManagementButtons } from './ContactManagementButtons';
import { ManagementRoleBadge, ManagementRoleKey } from './ManagementEnrollmentBanner';

export type BereavementDeductionFilter = 'all' | 'deducted' | 'pending';
type BereavementSubView = 'by-member' | 'by-month' | 'ledger';

interface BereavementFundReportSectionProps {
  fund: UserFund;
  fromMonth: string;
  toMonth: string;
  rangeMonths: string[];
  entries: ResolvedMonthEntry[];
  monthSummaries: BereavementMonthSummaryRow[];
  memberSummaries: BereavementMemberSummaryRow[];
  deductionFilter: BereavementDeductionFilter;
  memberFilterLabel: string;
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
  memberRoleMap?: Record<string, ManagementRoleKey>;
  onCopy: () => void;
  onExportExcel: () => void;
}

export const BereavementFundReportSection: React.FC<BereavementFundReportSectionProps> = ({
  fund,
  fromMonth,
  toMonth,
  rangeMonths,
  entries,
  monthSummaries,
  memberSummaries,
  deductionFilter,
  memberFilterLabel,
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
  memberRoleMap = {},
  onCopy,
  onExportExcel,
}) => {
  const [subView, setSubView] = useState<BereavementSubView>(
    rangeMonths.length > 1 ? 'by-month' : 'by-member'
  );
  const [showWhatsAppPanel, setShowWhatsAppPanel] = useState(false);

  const stats = useMemo(() => {
    const grossExpected = entries.reduce((s, e) => s + e.expectedAmount, 0);
    const grossPaid = entries.reduce((s, e) => s + e.paidAmount, 0);
    const bereavementExpected = entries.reduce((s, e) => s + e.bereavementExpected, 0);
    const bereavementPaid = entries.reduce((s, e) => s + e.bereavementPaid, 0);
    const bereavementRemaining = entries.reduce((s, e) => s + e.bereavementRemaining, 0);
    const netFundExpected = entries.reduce((s, e) => s + e.netFundExpected, 0);
    const netFundPaid = entries.reduce((s, e) => s + e.netFundPaid, 0);
    const rate =
      bereavementExpected > 0
        ? Math.min(100, Math.round((bereavementPaid / bereavementExpected) * 100))
        : 0;
    const deductedEntriesCount = entries.filter(
      (e) => e.bereavementExpected > 0 && e.bereavementRemaining <= 0
    ).length;
    const uniqueSubscribers = new Set(entries.map((e) => e.member.id)).size;

    return {
      grossExpected,
      grossPaid,
      bereavementExpected,
      bereavementPaid,
      bereavementRemaining,
      netFundExpected,
      netFundPaid,
      rate,
      deductedEntriesCount,
      uniqueSubscribers,
    };
  }, [entries]);

  const periodLabel =
    fromMonth === toMonth
      ? `شهر ${formatMonthArabic(fromMonth)}`
      : `الفترة من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`;

  const deductionFilterLabel =
    deductionFilter === 'deducted'
      ? 'تم تحصيل الاستقطاع'
      : deductionFilter === 'pending'
        ? 'لم يُحصّل بعد'
        : 'جميع الحالات';

  return (
    <div className="space-y-5">
      {/* Action & View Switcher Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setSubView('by-member')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'by-member'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>استقطاعات المشتركين</span>
          </button>
          <button
            type="button"
            onClick={() => setSubView('by-month')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'by-month'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>ملخص الأشهر والرصيد التراكمي</span>
          </button>
          <button
            type="button"
            onClick={() => setSubView('ledger')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'ledger'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ListChecks className="w-3.5 h-3.5" />
            <span>السجل التفصيلي ({entries.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExportExcel && (
            <button
              type="button"
              disabled={exportingExcel || entries.length === 0}
              onClick={onExportExcel}
              className="h-10 px-3.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>
                {exportingExcel
                  ? 'جارٍ التصدير...'
                  : 'تصدير تقرير دعم الوفاة إلى Excel (.xls)'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="h-10 px-3.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>طباعة / PDF</span>
          </button>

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
              <span>مشاركة التقرير عبر واتساب</span>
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
                رسالة تقرير {BEREAVEMENT_FUND_NAME} عبر واتساب
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                جاهزة للإرسال إلى مجموعة العائلة أو الإدارة مع مطابقة الاستقطاع وصافي الصندوق.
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
                <span>إظهار المستقطع منهم</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeUnpaidList}
                  onChange={(e) => onChangeIncludeUnpaidList(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>إظهار غير المحصّل منهم</span>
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

      {/* Printable Bereavement Report Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-container">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-teal-100 text-teal-800 inline-flex items-center justify-center shrink-0">
                <HeartHandshake className="w-4 h-4" />
              </span>
              <h3 className="text-base sm:text-lg font-bold font-display text-slate-900">
                تقرير {BEREAVEMENT_FUND_NAME}
              </h3>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-teal-800">
                استقطاع {formatAmount(BEREAVEMENT_MONTHLY_DEDUCTION, fund.currency)} شهرياً من كل مشترك
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {periodLabel} · {rangeMonths.length} {rangeMonths.length === 1 ? 'شهر' : 'أشهر'} ·{' '}
              النطاق: {memberFilterLabel} · الحالة: {deductionFilterLabel}
            </p>
          </div>

          <div className="text-xs text-slate-500 sm:text-left shrink-0">
            <div>الصندوق الأساسي: {fund.fundName}</div>
            <div className="mt-0.5">
              المشتركون المشمولون: <strong className="text-slate-800">{stats.uniqueSubscribers}</strong>
            </div>
          </div>
        </div>

        {/* 4-Card KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200">
          <div className="p-4">
            <p className="text-xs text-slate-500">المقرر لصندوق دعم الوفاة</p>
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
              {formatAmount(stats.bereavementExpected, fund.currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              بواقع {formatAmount(BEREAVEMENT_MONTHLY_DEDUCTION, fund.currency)} لكل اشتراك شهري
            </p>
          </div>

          <div className="p-4 bg-teal-50/40">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-teal-900">المحصّل في صندوق دعم الوفاة</p>
              <span className="text-xs font-mono font-bold text-teal-800">{stats.rate}%</span>
            </div>
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-teal-800 mt-1" dir="ltr">
              {formatAmount(stats.bereavementPaid, fund.currency)}
            </p>
            <p className="text-[11px] text-teal-900/75 mt-1">
              {stats.deductedEntriesCount} من {entries.length} اشتراك شهري محصّل
            </p>
          </div>

          <div className="p-4">
            <p className="text-xs text-slate-500">المتبقي غير المحصّل للصندوق</p>
            <p
              className={`text-lg sm:text-xl font-bold font-mono tabular-nums mt-1 ${
                stats.bereavementRemaining > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
              dir="ltr"
            >
              {formatAmount(stats.bereavementRemaining, fund.currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              يُحصّل تلقائياً فور سداد المشترك لاشتراكه
            </p>
          </div>

          <div className="p-4 bg-slate-50/60">
            <p className="text-xs text-slate-500">صافي {fund.fundName} بعد الخصم</p>
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1" dir="ltr">
              {formatAmount(stats.netFundPaid, fund.currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              من إجمالي محصّل عام{' '}
              <span className="font-mono font-semibold text-slate-700" dir="ltr">
                {formatAmount(stats.grossPaid, fund.currency)}
              </span>
            </p>
          </div>
        </div>

        {/* Tables */}
        {entries.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            لا توجد قيود مطابقة للفترة أو معايير التصفية المحددة.
          </div>
        ) : subView === 'by-member' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-5 py-3">المشترك</th>
                  <th className="text-center font-medium px-3 py-3">الأشهر (المحصّلة/الكل)</th>
                  <th className="text-left font-medium px-3 py-3">إجمالي المدفوع العام</th>
                  <th className="text-left font-medium px-3 py-3">المقرر لدعم الوفاة</th>
                  <th className="text-left font-medium px-3 py-3">المحصّل لدعم الوفاة</th>
                  <th className="text-left font-medium px-3 py-3">المتبقي لدعم الوفاة</th>
                  <th className="text-left font-medium px-5 py-3">صافي {fund.fundName}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {memberSummaries.map((row) => (
                  <tr key={row.member.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{row.member.name}</span>
                        <ManagementRoleBadge role={memberRoleMap[row.member.id]} />
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        اشتراك شهري:{' '}
                        <span className="font-mono" dir="ltr">
                          {formatAmount(row.member.monthlyAmount, fund.currency)}
                        </span>
                        {row.member.relation ? ` · ${row.member.relation}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-center font-mono text-xs text-slate-700">
                      {row.deductedMonthsCount} / {row.monthsCount}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                      {formatAmount(row.grossPaidTotal, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                      {formatAmount(row.bereavementExpectedTotal, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums font-bold text-teal-800" dir="ltr">
                      {formatAmount(row.bereavementPaidTotal, fund.currency)}
                    </td>
                    <td
                      className={`px-3 py-3 text-left font-mono tabular-nums font-semibold ${
                        row.bereavementRemainingTotal > 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                      dir="ltr"
                    >
                      {formatAmount(row.bereavementRemainingTotal, fund.currency)}
                    </td>
                    <td className="px-5 py-3 text-left font-mono tabular-nums font-semibold text-emerald-700" dir="ltr">
                      {formatAmount(row.netFundPaidTotal, fund.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-xs sm:text-sm">
                <tr>
                  <td className="px-5 py-3 text-slate-900">
                    الإجمالي ({memberSummaries.length} مشترك)
                  </td>
                  <td className="px-3 py-3 text-center font-mono text-slate-700">
                    {stats.deductedEntriesCount} / {entries.length}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-800" dir="ltr">
                    {formatAmount(stats.grossPaid, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-800" dir="ltr">
                    {formatAmount(stats.bereavementExpected, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-teal-800" dir="ltr">
                    {formatAmount(stats.bereavementPaid, fund.currency)}
                  </td>
                  <td
                    className={`px-3 py-3 text-left font-mono tabular-nums ${
                      stats.bereavementRemaining > 0 ? 'text-red-700' : 'text-slate-600'
                    }`}
                    dir="ltr"
                  >
                    {formatAmount(stats.bereavementRemaining, fund.currency)}
                  </td>
                  <td className="px-5 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                    {formatAmount(stats.netFundPaid, fund.currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : subView === 'by-month' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-5 py-3">الشهر</th>
                  <th className="text-center font-medium px-3 py-3">المشتركون (المحصّل/الكل)</th>
                  <th className="text-left font-medium px-3 py-3">إجمالي المحصّل العام</th>
                  <th className="text-left font-medium px-3 py-3">المقرر لدعم الوفاة</th>
                  <th className="text-left font-medium px-3 py-3">المحصّل لدعم الوفاة</th>
                  <th className="text-left font-medium px-3 py-3">المتبقي لدعم الوفاة</th>
                  <th className="text-left font-medium px-3 py-3">التراكمي لدعم الوفاة</th>
                  <th className="text-left font-medium px-5 py-3">صافي {fund.fundName}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthSummaries.map((m) => (
                  <tr key={m.monthKey} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-semibold text-slate-900">
                      {formatMonthArabic(m.monthKey)}
                    </td>
                    <td className="px-3 py-3 text-center font-mono text-xs text-slate-700">
                      {m.deductedSubscribersCount} / {m.subscribersCount}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                      {formatAmount(m.grossPaidTotal, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                      {formatAmount(m.bereavementExpectedTotal, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums font-bold text-teal-800" dir="ltr">
                      {formatAmount(m.bereavementPaidTotal, fund.currency)}
                    </td>
                    <td
                      className={`px-3 py-3 text-left font-mono tabular-nums font-semibold ${
                        m.bereavementRemainingTotal > 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                      dir="ltr"
                    >
                      {formatAmount(m.bereavementRemainingTotal, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums font-bold text-slate-900 bg-teal-50/40" dir="ltr">
                      {formatAmount(m.cumulativeBereavementPaid, fund.currency)}
                    </td>
                    <td className="px-5 py-3 text-left font-mono tabular-nums font-semibold text-emerald-700" dir="ltr">
                      {formatAmount(m.netFundPaidTotal, fund.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-xs sm:text-sm">
                <tr>
                  <td className="px-5 py-3 text-slate-900">
                    الإجمالي ({monthSummaries.length} {monthSummaries.length === 1 ? 'شهر' : 'أشهر'})
                  </td>
                  <td className="px-3 py-3 text-center font-mono text-slate-700">
                    {stats.deductedEntriesCount} / {entries.length}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-800" dir="ltr">
                    {formatAmount(stats.grossPaid, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-800" dir="ltr">
                    {formatAmount(stats.bereavementExpected, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-teal-800" dir="ltr">
                    {formatAmount(stats.bereavementPaid, fund.currency)}
                  </td>
                  <td
                    className={`px-3 py-3 text-left font-mono tabular-nums ${
                      stats.bereavementRemaining > 0 ? 'text-red-700' : 'text-slate-600'
                    }`}
                    dir="ltr"
                  >
                    {formatAmount(stats.bereavementRemaining, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-teal-900 bg-teal-50/60" dir="ltr">
                    {formatAmount(stats.bereavementPaid, fund.currency)}
                  </td>
                  <td className="px-5 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                    {formatAmount(stats.netFundPaid, fund.currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-5 py-3">الشهر</th>
                  <th className="text-right font-medium px-4 py-3">المشترك</th>
                  <th className="text-left font-medium px-3 py-3">المدفوع العام</th>
                  <th className="text-left font-medium px-3 py-3">استقطاع دعم الوفاة</th>
                  <th className="text-left font-medium px-3 py-3">متبقي دعم الوفاة</th>
                  <th className="text-left font-medium px-3 py-3">صافي {fund.fundName}</th>
                  <th className="text-right font-medium px-5 py-3">حالة الاشتراك</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map((entry) => (
                  <tr
                    key={`${entry.member.id}_${entry.monthKey}`}
                    className="hover:bg-slate-50/70"
                  >
                    <td className="px-5 py-3 text-slate-700 whitespace-nowrap">
                      {formatMonthArabic(entry.monthKey)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{entry.member.name}</span>
                        <ManagementRoleBadge role={memberRoleMap[entry.member.id]} />
                      </div>
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                      {formatAmount(entry.paidAmount, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums font-bold text-teal-800" dir="ltr">
                      {formatAmount(entry.bereavementPaid, fund.currency)}
                    </td>
                    <td
                      className={`px-3 py-3 text-left font-mono tabular-nums font-semibold ${
                        entry.bereavementRemaining > 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                      dir="ltr"
                    >
                      {formatAmount(entry.bereavementRemaining, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums font-semibold text-emerald-700" dir="ltr">
                      {formatAmount(entry.netFundPaid, fund.currency)}
                    </td>
                    <td className="px-5 py-3 text-right">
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Viewer contact management bar when user has read-only group access without WhatsApp report broadcast */}
      {!canSendWhatsAppReports && adminContact && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 no-print">
          <ContactManagementButtons
            adminContact={adminContact}
            fundName={fund.fundName}
            senderName={senderName}
            fundContext="monthly"
            fromMonth={fromMonth}
            toMonth={toMonth}
            variant="inline"
          />
        </div>
      )}
    </div>
  );
};
