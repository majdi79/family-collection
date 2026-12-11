import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileSpreadsheet,
  Layers,
  ListChecks,
  MessageCircle,
  Printer,
  Table2,
  Users,
} from 'lucide-react';
import { FamilyMember, PaymentStatus, UserFund } from '../types';
import {
  BEREAVEMENT_FUND_NAME,
  BEREAVEMENT_MONTHLY_DEDUCTION,
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  getStatusLabelArabic,
  ResolvedMonthEntry,
} from '../utils/format';
import { DetailedMonthSummary, GroupPeriodMemberSummary } from '../utils/whatsapp';
import type { AdminWhatsAppContact } from '../supabase';
import { ContactManagementButtons } from './ContactManagementButtons';
import { ManagementRoleBadge, ManagementRoleKey } from './ManagementEnrollmentBanner';

export type DetailedStatusFilter = 'all' | PaymentStatus;
type DetailedSubView = 'by-member' | 'ledger' | 'by-month';

interface DetailedReportSectionProps {
  fund: UserFund;
  personalOnly: boolean;
  selectedMember: FamilyMember | null;
  fromMonth: string;
  toMonth: string;
  rangeMonths: string[];
  entries: ResolvedMonthEntry[];
  monthSummaries: DetailedMonthSummary[];
  memberSummaries: GroupPeriodMemberSummary[];
  statusFilter: DetailedStatusFilter;
  memberFilterLabel: string;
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

function getStatusBadgeClass(status: PaymentStatus): string {
  if (status === 'paid') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (status === 'partial') {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  return 'bg-red-50 text-red-700 border-red-200';
}

export const DetailedReportSection: React.FC<DetailedReportSectionProps> = ({
  fund,
  personalOnly,
  selectedMember,
  fromMonth,
  toMonth,
  rangeMonths,
  entries,
  monthSummaries,
  memberSummaries,
  statusFilter,
  memberFilterLabel,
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
  const [subView, setSubView] = useState<DetailedSubView>('by-member');
  const [collapsedMemberIds, setCollapsedMemberIds] = useState<Record<string, boolean>>({});
  const [showWhatsAppPanel, setShowWhatsAppPanel] = useState(false);

  const summaryStats = useMemo(() => {
    const expected = entries.reduce((s, e) => s + e.expectedAmount, 0);
    const paid = entries.reduce((s, e) => s + e.paidAmount, 0);
    const remaining = entries.reduce((s, e) => s + e.remainingAmount, 0);
    const bereavementExpected = entries.reduce((s, e) => s + e.bereavementExpected, 0);
    const bereavementPaid = entries.reduce((s, e) => s + e.bereavementPaid, 0);
    const netFundPaid = entries.reduce((s, e) => s + e.netFundPaid, 0);
    const rate = expected > 0 ? Math.min(100, Math.round((paid / expected) * 100)) : 0;
    const paidCount = entries.filter((e) => e.status === 'paid').length;
    const partialCount = entries.filter((e) => e.status === 'partial').length;
    const unpaidCount = entries.filter((e) => e.status === 'unpaid').length;
    const uniqueMembers = new Set(entries.map((e) => e.member.id)).size;
    return {
      expected,
      paid,
      remaining,
      bereavementExpected,
      bereavementPaid,
      netFundPaid,
      rate,
      paidCount,
      partialCount,
      unpaidCount,
      uniqueMembers,
    };
  }, [entries]);

  const personalRowsWithRunningBalance = useMemo(() => {
    if (!personalOnly) return [];
    let runningRemaining = 0;
    return entries.map((entry) => {
      runningRemaining = Math.round((runningRemaining + entry.remainingAmount) * 1000) / 1000;
      return {
        ...entry,
        runningRemaining,
      };
    });
  }, [personalOnly, entries]);

  const groupedByMember = useMemo(() => {
    if (personalOnly) return [];
    const map = new Map<
      string,
      {
        member: FamilyMember;
        entries: ResolvedMonthEntry[];
        expected: number;
        paid: number;
        remaining: number;
        paidCount: number;
        partialCount: number;
        unpaidCount: number;
        rate: number;
      }
    >();

    entries.forEach((entry) => {
      const existing = map.get(entry.member.id);
      if (existing) {
        existing.entries.push(entry);
        existing.expected += entry.expectedAmount;
        existing.paid += entry.paidAmount;
        existing.remaining += entry.remainingAmount;
        if (entry.status === 'paid') existing.paidCount += 1;
        else if (entry.status === 'partial') existing.partialCount += 1;
        else existing.unpaidCount += 1;
      } else {
        map.set(entry.member.id, {
          member: entry.member,
          entries: [entry],
          expected: entry.expectedAmount,
          paid: entry.paidAmount,
          remaining: entry.remainingAmount,
          paidCount: entry.status === 'paid' ? 1 : 0,
          partialCount: entry.status === 'partial' ? 1 : 0,
          unpaidCount: entry.status === 'unpaid' ? 1 : 0,
          rate: 0,
        });
      }
    });

    return Array.from(map.values()).map((group) => ({
      ...group,
      rate: group.expected > 0 ? Math.min(100, Math.round((group.paid / group.expected) * 100)) : 0,
    }));
  }, [personalOnly, entries]);

  const periodLabel =
    fromMonth === toMonth
      ? `شهر ${formatMonthArabic(fromMonth)}`
      : `الفترة من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`;

  const statusFilterLabel =
    statusFilter === 'all' ? 'جميع الحالات' : getStatusLabelArabic(statusFilter);

  const allCollapsed =
    groupedByMember.length > 0 && groupedByMember.every((g) => collapsedMemberIds[g.member.id]);

  const toggleAllMembers = () => {
    if (allCollapsed) {
      setCollapsedMemberIds({});
    } else {
      const next: Record<string, boolean> = {};
      groupedByMember.forEach((g) => {
        next[g.member.id] = true;
      });
      setCollapsedMemberIds(next);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Action Bar for Detailed Report (Hidden on print) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
        {!personalOnly ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'by-member', label: 'تفصيل حسب الفرد', icon: Users },
                { id: 'ledger', label: 'جدول المعاملات الكامل', icon: Table2 },
                { id: 'by-month', label: 'ملخص الأشهر', icon: Layers },
              ] as const
            ).map((viewTab) => {
              const Icon = viewTab.icon;
              return (
                <button
                  key={viewTab.id}
                  type="button"
                  onClick={() => setSubView(viewTab.id)}
                  className={`min-h-[38px] px-3 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    subView === viewTab.id
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{viewTab.label}</span>
                </button>
              );
            })}
            {subView === 'by-member' && groupedByMember.length > 1 && (
              <button
                type="button"
                onClick={toggleAllMembers}
                className="min-h-[38px] px-3 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                {allCollapsed ? 'توسيع الكل' : 'طي الكل'}
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <ListChecks className="w-4 h-4 text-teal-700 shrink-0" />
            <span>عرض تفصيلي كامل لسجلك الشخصي مع الرصيد التراكمي وتواريخ الدفع</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {canExportExcel && (
            <button
              type="button"
              disabled={exportingExcel || entries.length === 0}
              onClick={onExportExcel}
              className="min-h-[40px] px-3.5 bg-teal-50 hover:bg-teal-100 disabled:opacity-50 border border-teal-200 text-teal-900 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>
                {exportingExcel
                  ? 'جارٍ التجهيز...'
                  : personalOnly
                    ? 'تصدير تقريري المفصل (Excel)'
                    : 'تصدير التقرير المفصل (Excel)'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-3.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>طباعة / حفظ PDF</span>
          </button>

          {canSendWhatsAppReports ? (
            <button
              type="button"
              onClick={() => setShowWhatsAppPanel((prev) => !prev)}
              className={`min-h-[40px] px-3.5 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                showWhatsAppPanel
                  ? 'bg-emerald-800 text-white'
                  : 'bg-emerald-700 hover:bg-emerald-800 text-white'
              }`}
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>{showWhatsAppPanel ? 'إخفاء معاينة واتساب' : 'مشاركة عبر واتساب'}</span>
            </button>
          ) : (
            <ContactManagementButtons
              adminContact={adminContact}
              fundName={fund.fundName}
              senderName={senderName}
              fundContext="monthly"
              fromMonth={fromMonth}
              toMonth={toMonth}
              variant="inline"
            />
          )}
        </div>
      </div>

      {/* Collapsible WhatsApp Share Drawer (Strictly Admin/Supervisor ONLY) */}
      {canSendWhatsAppReports && showWhatsAppPanel && (
        <div className="bg-white border border-emerald-200 rounded-xl p-4 sm:p-5 space-y-3 no-print">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold font-display text-slate-900">
                ملخص التقرير المفصل الجاهز لواتساب
              </h4>
              <p className="text-xs text-slate-500">
                يمكنك نسخ النص أو إرساله مباشرة عبر واتساب.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCopy}
                className="min-h-[38px] px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'تم النسخ' : 'نسخ النص'}</span>
              </button>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[38px] px-3.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>إرسال عبر واتساب</span>
              </a>
            </div>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-4 text-slate-800 max-h-64 overflow-y-auto">
            {whatsappText}
          </pre>
        </div>
      )}

      {/* Full Print-Ready Detailed Report Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-container">
        {/* Report Document Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold font-display text-slate-900">
              {personalOnly && selectedMember
                ? `التقرير الشخصي المفصل — ${selectedMember.name}`
                : `التقرير المالي المفصل — ${fund.fundName}`}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{periodLabel}</span>
              <span>·</span>
              <span>
                {rangeMonths.length} {rangeMonths.length === 1 ? 'شهر' : 'أشهر'}
              </span>
              {!personalOnly && (
                <>
                  <span>·</span>
                  <span>النطاق: {memberFilterLabel}</span>
                </>
              )}
              {statusFilter !== 'all' && (
                <>
                  <span>·</span>
                  <span>الحالة: {statusFilterLabel}</span>
                </>
              )}
            </p>
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums" dir="ltr">
            تاريخ الإصدار: {new Date().toLocaleDateString('en-GB')}
          </div>
        </div>

        {/* Personal Member Metadata Strip */}
        {personalOnly && selectedMember && (
          <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-slate-500 block">الاشتراك الشهري</span>
              <span className="font-bold font-mono tabular-nums text-slate-900" dir="ltr">
                {formatAmount(selectedMember.monthlyAmount, fund.currency)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">بداية الاشتراك</span>
              <span className="font-semibold text-slate-900">
                {formatMonthArabic(selectedMember.startMonth)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">صلة القرابة</span>
              <span className="font-semibold text-slate-900">{selectedMember.relation || '—'}</span>
            </div>
            <div>
              <span className="text-slate-500 block">حالة العضوية</span>
              <span className="font-semibold text-slate-900">
                {selectedMember.isActive ? 'نشط' : 'موقوف'}
              </span>
            </div>
          </div>
        )}

        {/* Executive KPI Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200 bg-slate-50">
          <div className="p-3.5 text-center">
            <p className="text-[11px] text-slate-500">إجمالي المطلوب</p>
            <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
              {formatAmount(summaryStats.expected, fund.currency)}
            </p>
          </div>
          <div className="p-3.5 text-center">
            <p className="text-[11px] text-slate-500">
              {personalOnly ? 'إجمالي المدفوع' : 'إجمالي المحصّل'} ({summaryStats.rate}%)
            </p>
            <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-700 mt-1" dir="ltr">
              {formatAmount(summaryStats.paid, fund.currency)}
            </p>
          </div>
          <div className="p-3.5 text-center">
            <p className="text-[11px] text-slate-500">إجمالي المتبقي</p>
            <p
              className={`text-sm sm:text-base font-bold font-mono tabular-nums mt-1 ${
                summaryStats.remaining > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
              dir="ltr"
            >
              {formatAmount(summaryStats.remaining, fund.currency)}
            </p>
          </div>
          <div className="p-3.5 text-center">
            <p className="text-[11px] text-slate-500">
              {personalOnly ? 'الأشهر المسددة' : 'القيود المسددة'}
            </p>
            <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-700 mt-1">
              {summaryStats.paidCount}
            </p>
          </div>
          <div className="p-3.5 text-center">
            <p className="text-[11px] text-slate-500">دفع جزئي</p>
            <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-amber-700 mt-1">
              {summaryStats.partialCount}
            </p>
          </div>
          <div className="p-3.5 text-center">
            <p className="text-[11px] text-slate-500">غير مدفوع</p>
            <p
              className={`text-sm sm:text-base font-bold font-mono tabular-nums mt-1 ${
                summaryStats.unpaidCount > 0 ? 'text-red-700' : 'text-slate-700'
              }`}
            >
              {summaryStats.unpaidCount}
            </p>
          </div>
        </div>

        {/* 2 BHD Bereavement Deduction & Net Main Fund Summary Bar */}
        <div className="px-5 py-2.5 bg-teal-50/50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-700">
            مخصوم لـ <strong>{BEREAVEMENT_FUND_NAME}</strong> ({formatAmount(BEREAVEMENT_MONTHLY_DEDUCTION, fund.currency)}/مشترك شهرياً):{' '}
            <strong className="font-mono text-teal-800" dir="ltr">
              {formatAmount(summaryStats.bereavementPaid, fund.currency)}
            </strong>{' '}
            <span className="text-slate-500">
              من{' '}
              <span className="font-mono" dir="ltr">
                {formatAmount(summaryStats.bereavementExpected, fund.currency)}
              </span>
            </span>
          </span>
          <span className="text-slate-700">
            صافي <strong>{fund.fundName}</strong> بعد الخصم:{' '}
            <strong className="font-mono text-emerald-700" dir="ltr">
              {formatAmount(summaryStats.netFundPaid, fund.currency)}
            </strong>
          </span>
        </div>

        {/* Empty State */}
        {entries.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-sm font-semibold text-slate-800">
              لا توجد قيود مطابقة لمعايير التصفية الحالية
            </p>
            <p className="text-xs text-slate-500">
              جرّب توسيع الفترة الزمنية أو تغيير تصفية الحالة أو البحث.
            </p>
          </div>
        ) : personalOnly ? (
          /* Personal Detailed Table with Running Balance */
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">الشهر</th>
                  <th className="text-left font-semibold px-3 py-3">المقرر</th>
                  <th className="text-left font-semibold px-3 py-3">المدفوع</th>
                  <th className="text-left font-semibold px-3 py-3">المتبقي</th>
                  <th className="text-left font-semibold px-3 py-3">المتبقي التراكمي</th>
                  <th className="text-right font-semibold px-3 py-3">الحالة</th>
                  <th className="text-right font-semibold px-3 py-3">تاريخ الدفع</th>
                  <th className="text-right font-semibold px-4 py-3">الملاحظة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {personalRowsWithRunningBalance.map((entry) => (
                  <tr key={entry.monthKey} className="hover:bg-slate-50/60 print-avoid-break">
                    <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                      {formatMonthArabic(entry.monthKey)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600 whitespace-nowrap" dir="ltr">
                      {formatAmount(entry.expectedAmount, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap" dir="ltr">
                      {formatAmount(entry.paidAmount, fund.currency)}
                    </td>
                    <td
                      className={`px-3 py-3 text-left font-mono tabular-nums font-semibold whitespace-nowrap ${
                        entry.remainingAmount > 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                      dir="ltr"
                    >
                      {formatAmount(entry.remainingAmount, fund.currency)}
                    </td>
                    <td
                      className={`px-3 py-3 text-left font-mono tabular-nums whitespace-nowrap ${
                        entry.runningRemaining > 0 ? 'text-red-700 font-semibold' : 'text-slate-500'
                      }`}
                      dir="ltr"
                    >
                      {formatAmount(entry.runningRemaining, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md border ${getStatusBadgeClass(
                          entry.status
                        )}`}
                      >
                        {getStatusLabelArabic(entry.status)}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right text-xs text-slate-600 whitespace-nowrap">
                      {entry.paidDate ? formatShortDateArabic(entry.paidDate) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-slate-600 max-w-[220px]">
                      {entry.note || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-semibold text-xs">
                <tr>
                  <td className="px-4 py-3 text-slate-900">
                    الإجمالي ({personalRowsWithRunningBalance.length}{' '}
                    {personalRowsWithRunningBalance.length === 1 ? 'شهر' : 'أشهر'})
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-900" dir="ltr">
                    {formatAmount(summaryStats.expected, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                    {formatAmount(summaryStats.paid, fund.currency)}
                  </td>
                  <td
                    className={`px-3 py-3 text-left font-mono tabular-nums ${
                      summaryStats.remaining > 0 ? 'text-red-700' : 'text-slate-700'
                    }`}
                    dir="ltr"
                  >
                    {formatAmount(summaryStats.remaining, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-700" dir="ltr">
                    {formatAmount(summaryStats.remaining, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-right text-teal-800" colSpan={3}>
                    نسبة الالتزام: {summaryStats.rate}%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : subView === 'by-member' ? (
          /* Group Detailed View 1: Grouped by Member */
          <div className="divide-y divide-slate-200">
            {groupedByMember.map((group) => {
              const isCollapsed = Boolean(collapsedMemberIds[group.member.id]);
              return (
                <div key={group.member.id} className="print-avoid-break">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedMemberIds((prev) => ({
                        ...prev,
                        [group.member.id]: !prev[group.member.id],
                      }))
                    }
                    className="w-full px-5 py-3.5 bg-slate-50/80 hover:bg-slate-100/70 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-right cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="text-slate-400 no-print">
                        {isCollapsed ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronUp className="w-4 h-4" />
                        )}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">{group.member.name}</span>
                          <ManagementRoleBadge role={memberRoleMap[group.member.id]} />
                          {group.member.relation && (
                            <span className="text-xs text-slate-500">({group.member.relation})</span>
                          )}
                          {!group.member.isActive && (
                            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                              موقوف
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span>الاشتراك: {formatAmount(group.member.monthlyAmount, fund.currency)}</span>
                          <span>
                            الأشهر: {group.entries.length} (مسدد {group.paidCount}
                            {group.partialCount > 0 ? ` · جزئي ${group.partialCount}` : ''}
                            {group.unpaidCount > 0 ? ` · غير مدفوع ${group.unpaidCount}` : ''})
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs">
                      <div className="text-left">
                        <span className="text-slate-500 block text-[10px]">المطلوب</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-800" dir="ltr">
                          {formatAmount(group.expected, fund.currency)}
                        </span>
                      </div>
                      <div className="text-left">
                        <span className="text-slate-500 block text-[10px]">المدفوع ({group.rate}%)</span>
                        <span className="font-mono tabular-nums font-semibold text-emerald-700" dir="ltr">
                          {formatAmount(group.paid, fund.currency)}
                        </span>
                      </div>
                      <div className="text-left">
                        <span className="text-slate-500 block text-[10px]">المتبقي</span>
                        <span
                          className={`font-mono tabular-nums font-bold ${
                            group.remaining > 0 ? 'text-red-700' : 'text-slate-400'
                          }`}
                          dir="ltr"
                        >
                          {formatAmount(group.remaining, fund.currency)}
                        </span>
                      </div>
                    </div>
                  </button>

                  {!isCollapsed && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs sm:text-sm">
                        <thead className="bg-white border-y border-slate-100 text-[11px] text-slate-500">
                          <tr>
                            <th className="text-right font-medium px-5 py-2.5">الشهر</th>
                            <th className="text-left font-medium px-3 py-2.5">المقرر</th>
                            <th className="text-left font-medium px-3 py-2.5">المدفوع</th>
                            <th className="text-left font-medium px-3 py-2.5">المتبقي</th>
                            <th className="text-right font-medium px-3 py-2.5">الحالة</th>
                            <th className="text-right font-medium px-3 py-2.5">تاريخ الدفع</th>
                            <th className="text-right font-medium px-5 py-2.5">الملاحظة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {group.entries.map((entry) => (
                            <tr key={`${entry.member.id}_${entry.monthKey}`} className="hover:bg-slate-50/50">
                              <td className="px-5 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                                {formatMonthArabic(entry.monthKey)}
                              </td>
                              <td className="px-3 py-2.5 text-left font-mono tabular-nums text-slate-600 whitespace-nowrap" dir="ltr">
                                {formatAmount(entry.expectedAmount, fund.currency)}
                              </td>
                              <td className="px-3 py-2.5 text-left font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap" dir="ltr">
                                {formatAmount(entry.paidAmount, fund.currency)}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-left font-mono tabular-nums font-semibold whitespace-nowrap ${
                                  entry.remainingAmount > 0 ? 'text-red-700' : 'text-slate-400'
                                }`}
                                dir="ltr"
                              >
                                {formatAmount(entry.remainingAmount, fund.currency)}
                              </td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-md border ${getStatusBadgeClass(
                                    entry.status
                                  )}`}
                                >
                                  {getStatusLabelArabic(entry.status)}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-right text-xs text-slate-600 whitespace-nowrap">
                                {entry.paidDate ? formatShortDateArabic(entry.paidDate) : '—'}
                              </td>
                              <td className="px-5 py-2.5 text-right text-xs text-slate-600 max-w-[240px]">
                                {entry.note || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : subView === 'ledger' ? (
          /* Group Detailed View 2: Full Flat Transactions Ledger */
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">الشهر</th>
                  <th className="text-right font-semibold px-3 py-3">الفرد</th>
                  <th className="text-left font-semibold px-3 py-3">المقرر</th>
                  <th className="text-left font-semibold px-3 py-3">المدفوع</th>
                  <th className="text-left font-semibold px-3 py-3">المتبقي</th>
                  <th className="text-right font-semibold px-3 py-3">الحالة</th>
                  <th className="text-right font-semibold px-3 py-3">تاريخ الدفع</th>
                  <th className="text-right font-semibold px-4 py-3">الملاحظة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map((entry) => (
                  <tr key={`${entry.member.id}_${entry.monthKey}`} className="hover:bg-slate-50/60 print-avoid-break">
                    <td className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap">
                      {formatMonthArabic(entry.monthKey)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{entry.member.name}</span>
                        <ManagementRoleBadge role={memberRoleMap[entry.member.id]} />
                      </div>
                      {entry.member.relation && (
                        <div className="text-[11px] text-slate-500">{entry.member.relation}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-left font-mono tabular-nums text-slate-600 whitespace-nowrap" dir="ltr">
                      {formatAmount(entry.expectedAmount, fund.currency)}
                    </td>
                    <td className="px-3 py-2.5 text-left font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap" dir="ltr">
                      {formatAmount(entry.paidAmount, fund.currency)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-left font-mono tabular-nums font-semibold whitespace-nowrap ${
                        entry.remainingAmount > 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                      dir="ltr"
                    >
                      {formatAmount(entry.remainingAmount, fund.currency)}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-md border ${getStatusBadgeClass(
                          entry.status
                        )}`}
                      >
                        {getStatusLabelArabic(entry.status)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right text-xs text-slate-600 whitespace-nowrap">
                      {entry.paidDate ? formatShortDateArabic(entry.paidDate) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-xs text-slate-600 max-w-[220px]">
                      {entry.note || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-semibold text-xs">
                <tr>
                  <td className="px-4 py-3 text-slate-900" colSpan={2}>
                    الإجمالي ({entries.length} قيد · {summaryStats.uniqueMembers} فرد)
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-900" dir="ltr">
                    {formatAmount(summaryStats.expected, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                    {formatAmount(summaryStats.paid, fund.currency)}
                  </td>
                  <td
                    className={`px-3 py-3 text-left font-mono tabular-nums ${
                      summaryStats.remaining > 0 ? 'text-red-700' : 'text-slate-700'
                    }`}
                    dir="ltr"
                  >
                    {formatAmount(summaryStats.remaining, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-right text-teal-800" colSpan={3}>
                    نسبة التحصيل: {summaryStats.rate}%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          /* Group Detailed View 3: Month-by-Month Summary */
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">الشهر</th>
                  <th className="text-center font-semibold px-3 py-3">المشتركون</th>
                  <th className="text-center font-semibold px-2.5 py-3">مدفوع</th>
                  <th className="text-center font-semibold px-2.5 py-3">جزئي</th>
                  <th className="text-center font-semibold px-2.5 py-3">غير مدفوع</th>
                  <th className="text-left font-semibold px-3 py-3">المطلوب</th>
                  <th className="text-left font-semibold px-3 py-3">المحصّل</th>
                  <th className="text-left font-semibold px-3 py-3">المتبقي</th>
                  <th className="text-right font-semibold px-4 py-3">نسبة التحصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthSummaries.map((m) => (
                  <tr key={m.monthKey} className="hover:bg-slate-50/60 print-avoid-break">
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                      {formatMonthArabic(m.monthKey)}
                    </td>
                    <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-700">
                      {m.membersCount}
                    </td>
                    <td className="px-2.5 py-3 text-center font-mono tabular-nums text-emerald-700 font-semibold">
                      {m.paidCount}
                    </td>
                    <td className="px-2.5 py-3 text-center font-mono tabular-nums text-amber-700 font-semibold">
                      {m.partialCount}
                    </td>
                    <td className="px-2.5 py-3 text-center font-mono tabular-nums text-red-700 font-semibold">
                      {m.unpaidCount}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600 whitespace-nowrap" dir="ltr">
                      {formatAmount(m.expectedTotal, fund.currency)}
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap" dir="ltr">
                      {formatAmount(m.paidTotal, fund.currency)}
                    </td>
                    <td
                      className={`px-3 py-3 text-left font-mono tabular-nums font-semibold whitespace-nowrap ${
                        m.remainingTotal > 0 ? 'text-red-700' : 'text-slate-400'
                      }`}
                      dir="ltr"
                    >
                      {formatAmount(m.remainingTotal, fund.currency)}
                    </td>
                    <td className="px-4 py-3 min-w-[130px]">
                      <div className="flex items-center gap-2">
                        <svg
                          viewBox="0 0 100 8"
                          preserveAspectRatio="none"
                          className="flex-1 h-2 rounded-full overflow-hidden"
                          aria-hidden="true"
                        >
                          <rect x="0" y="0" width="100" height="8" rx="4" className="fill-slate-100" />
                          <rect
                            x="0"
                            y="0"
                            width={m.rate}
                            height="8"
                            rx="4"
                            className={
                              m.rate >= 100
                                ? 'fill-emerald-600'
                                : m.rate >= 60
                                  ? 'fill-teal-600'
                                  : 'fill-amber-500'
                            }
                          />
                        </svg>
                        <span className="font-mono tabular-nums text-xs font-semibold text-slate-700 w-9 text-left" dir="ltr">
                          {m.rate}%
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-semibold text-xs">
                <tr>
                  <td className="px-4 py-3 text-slate-900">
                    الإجمالي ({monthSummaries.length} {monthSummaries.length === 1 ? 'شهر' : 'أشهر'})
                  </td>
                  <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-700">
                    {entries.length}
                  </td>
                  <td className="px-2.5 py-3 text-center font-mono tabular-nums text-emerald-700">
                    {summaryStats.paidCount}
                  </td>
                  <td className="px-2.5 py-3 text-center font-mono tabular-nums text-amber-700">
                    {summaryStats.partialCount}
                  </td>
                  <td className="px-2.5 py-3 text-center font-mono tabular-nums text-red-700">
                    {summaryStats.unpaidCount}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-900" dir="ltr">
                    {formatAmount(summaryStats.expected, fund.currency)}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                    {formatAmount(summaryStats.paid, fund.currency)}
                  </td>
                  <td
                    className={`px-3 py-3 text-left font-mono tabular-nums ${
                      summaryStats.remaining > 0 ? 'text-red-700' : 'text-slate-700'
                    }`}
                    dir="ltr"
                  >
                    {formatAmount(summaryStats.remaining, fund.currency)}
                  </td>
                  <td className="px-4 py-3 text-right text-teal-800 font-mono tabular-nums">
                    {summaryStats.rate}%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Member count footnote for print & clarity */}
      {!personalOnly && memberSummaries.length > 0 && (
        <p className="text-[11px] text-slate-500 text-center no-print">
          يشمل هذا التقرير المفصل {summaryStats.uniqueMembers} فرداً بإجمالي {entries.length} قيداً شهرياً خلال الفترة المحددة.
        </p>
      )}
    </div>
  );
};
