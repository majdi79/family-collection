import React from 'react';
import { Check, Copy, FileSpreadsheet, MessageCircle, Moon, Printer } from 'lucide-react';
import { UserFund } from '../types';
import {
  formatAmount,
  formatMonthArabic,
  RAMADAN_DEFAULT_AMOUNT,
  RAMADAN_FUND_NAME,
} from '../utils/format';
import { RamadanMemberPeriodSummary, RamadanMonthSummaryRow } from '../utils/whatsapp';
import type { AdminWhatsAppContact } from '../supabase';
import { ContactManagementButtons } from './ContactManagementButtons';
import { ManagementRoleBadge, ManagementRoleKey } from './ManagementEnrollmentBanner';

interface RamadanFundReportSectionProps {
  fund: UserFund;
  fromMonth: string;
  toMonth: string;
  rangeMonths: string[];
  monthSummaries: RamadanMonthSummaryRow[];
  memberSummaries: RamadanMemberPeriodSummary[];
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
  monthSummaries,
  memberSummaries,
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
  const totalExpected = memberSummaries.reduce((s, r) => s + r.expectedTotal, 0);
  const totalPaid = memberSummaries.reduce((s, r) => s + r.paidTotal, 0);
  const totalRemaining = memberSummaries.reduce((s, r) => s + r.remainingTotal, 0);
  const rate =
    totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;
  const fullyPaidCount = memberSummaries.filter(
    (r) => r.remainingTotal <= 0 && r.expectedTotal > 0
  ).length;
  const pendingCount = memberSummaries.filter((r) => r.remainingTotal > 0).length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 7 cols: Print-Ready Ramadan Monthly / Period Report */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden print-container">
        <div className="px-5 py-4 border-b border-slate-200">
          <div className="flex flex-wrap items-center gap-2">
            <Moon className="w-5 h-5 text-amber-700 shrink-0" />
            <h3 className="text-lg font-bold font-display text-slate-900">
              تقرير {RAMADAN_FUND_NAME}
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {isSingleMonth
              ? `شهر ${formatMonthArabic(fromMonth)}`
              : `الفترة من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`}
            {` · ${rangeMonths.length} ${rangeMonths.length === 1 ? 'شهر' : 'أشهر'}`}
            {` · ${memberSummaries.length} مشترك · الافتراضي `}
            <span className="font-mono font-semibold text-slate-700" dir="ltr">
              {formatAmount(RAMADAN_DEFAULT_AMOUNT, fund.currency)}
            </span>
            {' شهرياً'}
          </p>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200 bg-slate-50">
          <div className="p-3.5 text-center">
            <p className="text-xs text-slate-500">إجمالي المطلوب</p>
            <p
              className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1"
              dir="ltr"
            >
              {formatAmount(totalExpected, fund.currency)}
            </p>
          </div>
          <div className="p-3.5 text-center">
            <p className="text-xs text-slate-500">المحصّل ({rate}%)</p>
            <p
              className="text-base font-bold font-mono tabular-nums text-emerald-700 mt-1"
              dir="ltr"
            >
              {formatAmount(totalPaid, fund.currency)}
            </p>
          </div>
          <div className="p-3.5 text-center">
            <p className="text-xs text-slate-500">المتبقي</p>
            <p
              className={`text-base font-bold font-mono tabular-nums mt-1 ${
                totalRemaining > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
              dir="ltr"
            >
              {formatAmount(totalRemaining, fund.currency)}
            </p>
          </div>
        </div>

        {/* Compliance Breakdown Strip */}
        <div className="px-5 py-2.5 bg-amber-50/60 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
          <span>
            مسددون بالكامل: <strong className="font-mono text-emerald-700">{fullyPaidCount}</strong>
          </span>
          <span>
            متبقي عليهم: <strong className="font-mono text-red-700">{pendingCount}</strong>
          </span>
          <span>
            إجمالي المشتركين: <strong className="font-mono text-slate-900">{memberSummaries.length}</strong>
          </span>
        </div>

        {/* Multi-Month Cumulative Breakdown Table */}
        {!isSingleMonth && monthSummaries.length > 1 && (
          <div className="border-b border-slate-200">
            <div className="px-5 py-2.5 bg-slate-50/80 border-b border-slate-100 text-xs font-bold text-slate-700">
              ملخص التحصيل الشهري والتراكمي
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-medium px-5 py-2.5">الشهر</th>
                    <th className="text-center font-medium px-3 py-2.5">المسددون</th>
                    <th className="text-left font-medium px-3 py-2.5">المحصّل</th>
                    <th className="text-left font-medium px-5 py-2.5">التراكمي</th>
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
                        className="px-3 py-2.5 text-left font-mono font-semibold text-emerald-700"
                        dir="ltr"
                      >
                        {formatAmount(m.paidTotal, fund.currency)}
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
              </table>
            </div>
          </div>
        )}

        {/* Per-Subscriber Table */}
        {memberSummaries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            لا توجد بيانات لمشتركي {RAMADAN_FUND_NAME} خلال الفترة المحددة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-5 py-3">المشترك</th>
                  <th className="text-left font-medium px-3 py-3">المطلوب</th>
                  <th className="text-left font-medium px-3 py-3">المدفوع</th>
                  <th className="text-left font-medium px-5 py-3">المتبقي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {memberSummaries.map((row) => (
                  <tr key={row.member.id}>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{row.member.name}</span>
                        <ManagementRoleBadge role={memberRoleMap[row.member.id]} />
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        الشهري:{' '}
                        <span className="font-mono" dir="ltr">
                          {formatAmount(row.configuredMonthlyAmount, fund.currency)}
                        </span>
                        {` · التزام: ${row.paidMonthsCount} من ${row.monthsCount} ${
                          row.monthsCount === 1 ? 'شهر' : 'أشهر'
                        }`}
                      </div>
                    </td>
                    <td
                      className="px-3 py-3 text-left font-mono tabular-nums text-slate-600"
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
                      className={`px-5 py-3 text-left font-mono tabular-nums font-semibold ${
                        row.remainingTotal > 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                      dir="ltr"
                    >
                      {formatAmount(row.remainingTotal, fund.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Right 5 cols: WhatsApp Share + Print + Excel Export */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print">
        {canSendWhatsAppReports ? (
          <>
            <div>
              <h3 className="text-base font-bold font-display text-slate-900">
                مشاركة تقرير {RAMADAN_FUND_NAME} عبر واتساب
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                معاينة جاهزة للإرسال إلى مجموعة العائلة بملخص التحصيل الشهري أو التراكمي.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includePaidList}
                  onChange={(e) => onChangeIncludePaidList(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>إظهار قائمة المسددين</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeUnpaidList}
                  onChange={(e) => onChangeIncludeUnpaidList(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>إظهار المتبقي عليهم</span>
              </label>
            </div>

            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-4 text-slate-800 max-h-80 overflow-y-auto">
              {whatsappText}
            </pre>
          </>
        ) : (
          <div>
            <h3 className="text-base font-bold font-display text-slate-900">
              تصدير وطباعة التقرير
            </h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              يمكنك طباعة تقرير {RAMADAN_FUND_NAME} أو تصديره إلى Excel، أو التواصل مع إدارة
              الصندوق عبر واتساب.
            </p>
          </div>
        )}

        <div className="space-y-2.5">
          {canSendWhatsAppReports && (
            <>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[46px] px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>مشاركة التقرير عبر واتساب</span>
              </a>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onCopy}
                  className="min-h-[44px] px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {copied ? (
                    <Check className="w-4 h-4 text-emerald-700" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>{copied ? 'تم النسخ' : 'نسخ النص'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[44px] px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>طباعة / PDF</span>
                </button>
              </div>
            </>
          )}

          {canExportExcel && (
            <button
              type="button"
              disabled={exportingExcel}
              onClick={onExportExcel}
              className="w-full min-h-[44px] px-4 bg-teal-50 hover:bg-teal-100 disabled:opacity-60 border border-teal-200 text-teal-900 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>
                {exportingExcel
                  ? 'جارٍ تجهيز ملف Excel...'
                  : 'تصدير تقرير صندوق رمضان إلى Excel (.xls)'}
              </span>
            </button>
          )}

          {!canSendWhatsAppReports && (
            <>
              <button
                type="button"
                onClick={() => window.print()}
                className="w-full min-h-[44px] px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة / PDF</span>
              </button>

              <div className="pt-3 border-t border-slate-200">
                <ContactManagementButtons
                  adminContact={adminContact}
                  fundName={fund.fundName}
                  senderName={senderName}
                  fromMonth={fromMonth}
                  toMonth={toMonth}
                  variant="stacked"
                  emptyMessage="أرقام التواصل عبر واتساب لمدير النظام أو مشرف الصندوق غير متوفرة حالياً."
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
