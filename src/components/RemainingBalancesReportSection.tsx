import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CalendarRange,
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Layers,
  MessageCircle,
  Moon,
  Printer,
  Search,
  Wallet,
} from 'lucide-react';
import {
  FamilyMember,
  MonthlyPayment,
  RamadanMemberSetting,
  RamadanPayment,
  SupervisorScope,
  UserFund,
  UserRole,
} from '../types';
import {
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  getTodayIsoDate,
  isMemberApplicableForMonth,
  isMemberApplicableForRamadanMonth,
  RAMADAN_FUND_NAME,
  resolveMemberMonthEntry,
  resolveMemberRamadanEntry,
  sanitizePhoneForWhatsApp,
} from '../utils/format';
import {
  buildGroupPeriodRemainingReportMessage,
  buildSubscriberPeriodRemainingReminderMessage,
  getRemainingFundScopeLabel,
  getWhatsAppUrl,
  RemainingBalanceFundScope,
  SubscriberPeriodRemainingRow,
  UnpaidMonthBreakdownItem,
} from '../utils/whatsapp';
import { SUPERVISOR_SCOPE_LABELS } from '../utils/permissions';
import { ManagementRoleBadge, ManagementRoleKey } from './ManagementEnrollmentBanner';

type SortOption = 'remaining-desc' | 'months-desc' | 'name-asc';

interface RemainingBalancesReportSectionProps {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  ramadanPayments: RamadanPayment[];
  ramadanSettings: RamadanMemberSetting[];
  fromMonth: string;
  toMonth: string;
  rangeMonths: string[];
  currentUserRole?: UserRole;
  supervisorScope?: SupervisorScope;
  initialFundScope?: RemainingBalanceFundScope;
  initialScopeNonce?: number;
  canExportExcel: boolean;
  canSendMonthlyReminders: boolean;
  canSendRamadanReminders: boolean;
  memberRoleMap: Record<string, ManagementRoleKey>;
  onSelectIndividualMember?: (memberId: string) => void;
  onNotify: (msg: string) => void;
}

export const RemainingBalancesReportSection: React.FC<RemainingBalancesReportSectionProps> = ({
  fund,
  members,
  payments,
  ramadanPayments,
  ramadanSettings,
  fromMonth,
  toMonth,
  rangeMonths,
  currentUserRole,
  supervisorScope = 'both',
  initialFundScope,
  initialScopeNonce = 0,
  canExportExcel,
  canSendMonthlyReminders,
  canSendRamadanReminders,
  memberRoleMap,
  onSelectIndividualMember,
  onNotify,
}) => {
  const defaultFundScope: RemainingBalanceFundScope =
    initialFundScope ||
    (currentUserRole === 'supervisor' ? supervisorScope : 'monthly');

  const [fundScope, setFundScope] = useState<RemainingBalanceFundScope>(defaultFundScope);
  const [onlyWithRemaining, setOnlyWithRemaining] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortOption>('remaining-desc');
  const [showWhatsAppPanel, setShowWhatsAppPanel] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);

  useEffect(() => {
    if (initialFundScope) {
      setFundScope(initialFundScope);
    }
  }, [initialFundScope, initialScopeNonce]);

  const canSendCurrentScopeReminders =
    fundScope === 'monthly'
      ? canSendMonthlyReminders
      : fundScope === 'ramadan'
        ? canSendRamadanReminders
        : canSendMonthlyReminders || canSendRamadanReminders;

  const monthlyLookup = useMemo(() => {
    const map = new Map<string, MonthlyPayment>();
    payments.forEach((p) => map.set(`${p.memberId}_${p.monthKey}`, p));
    return map;
  }, [payments]);

  const ramadanSettingByMember = useMemo(() => {
    const map = new Map<string, RamadanMemberSetting>();
    ramadanSettings.forEach((s) => map.set(s.memberId, s));
    return map;
  }, [ramadanSettings]);

  const ramadanLookup = useMemo(() => {
    const map = new Map<string, RamadanPayment>();
    ramadanPayments.forEach((p) => map.set(`${p.memberId}_${p.monthKey}`, p));
    return map;
  }, [ramadanPayments]);

  const allSubscriberRows: SubscriberPeriodRemainingRow[] = useMemo(() => {
    const rows: SubscriberPeriodRemainingRow[] = [];

    members.forEach((member) => {
      let monthlyMonthsCount = 0;
      let monthlyPaidMonthsCount = 0;
      let monthlyExpected = 0;
      let monthlyPaid = 0;
      let monthlyRemaining = 0;
      const monthlyUnpaidMonths: UnpaidMonthBreakdownItem[] = [];

      let ramadanMonthsCount = 0;
      let ramadanPaidMonthsCount = 0;
      let ramadanExpected = 0;
      let ramadanPaid = 0;
      let ramadanRemaining = 0;
      const ramadanUnpaidMonths: UnpaidMonthBreakdownItem[] = [];

      const setting = ramadanSettingByMember.get(member.id);

      rangeMonths.forEach((mKey) => {
        if (fundScope === 'monthly' || fundScope === 'both') {
          const mPayment = monthlyLookup.get(`${member.id}_${mKey}`);
          if (isMemberApplicableForMonth(member, mKey, mPayment)) {
            const entry = resolveMemberMonthEntry(member, mKey, mPayment);
            monthlyMonthsCount += 1;
            if (entry.status === 'paid') monthlyPaidMonthsCount += 1;
            monthlyExpected = Math.round((monthlyExpected + entry.expectedAmount) * 1000) / 1000;
            monthlyPaid = Math.round((monthlyPaid + entry.paidAmount) * 1000) / 1000;
            monthlyRemaining =
              Math.round((monthlyRemaining + entry.remainingAmount) * 1000) / 1000;

            if (entry.remainingAmount > 0 && entry.status !== 'paid') {
              monthlyUnpaidMonths.push({
                monthKey: mKey,
                expectedAmount: entry.expectedAmount,
                paidAmount: entry.paidAmount,
                remainingAmount: entry.remainingAmount,
                status: entry.status === 'partial' ? 'partial' : 'unpaid',
              });
            }
          }
        }

        if (fundScope === 'ramadan' || fundScope === 'both') {
          const rPayment = ramadanLookup.get(`${member.id}_${mKey}`);
          if (isMemberApplicableForRamadanMonth(member, mKey, setting, rPayment)) {
            const entry = resolveMemberRamadanEntry(member, mKey, setting, rPayment);
            ramadanMonthsCount += 1;
            if (entry.status === 'paid') ramadanPaidMonthsCount += 1;
            ramadanExpected = Math.round((ramadanExpected + entry.expectedAmount) * 1000) / 1000;
            ramadanPaid = Math.round((ramadanPaid + entry.paidAmount) * 1000) / 1000;
            ramadanRemaining =
              Math.round((ramadanRemaining + entry.remainingAmount) * 1000) / 1000;

            if (entry.remainingAmount > 0 && entry.status !== 'paid') {
              ramadanUnpaidMonths.push({
                monthKey: mKey,
                expectedAmount: entry.expectedAmount,
                paidAmount: entry.paidAmount,
                remainingAmount: entry.remainingAmount,
                status: entry.status === 'partial' ? 'partial' : 'unpaid',
              });
            }
          }
        }
      });

      const activeMonthsCount =
        fundScope === 'monthly'
          ? monthlyMonthsCount
          : fundScope === 'ramadan'
            ? ramadanMonthsCount
            : Math.max(monthlyMonthsCount, ramadanMonthsCount);

      if (activeMonthsCount === 0) return;

      const activePaidMonthsCount =
        fundScope === 'monthly'
          ? monthlyPaidMonthsCount
          : fundScope === 'ramadan'
            ? ramadanPaidMonthsCount
            : Math.min(monthlyPaidMonthsCount, ramadanPaidMonthsCount);

      const distinctUnpaidMonthKeys = new Set<string>();
      if (fundScope === 'monthly' || fundScope === 'both') {
        monthlyUnpaidMonths.forEach((m) => distinctUnpaidMonthKeys.add(m.monthKey));
      }
      if (fundScope === 'ramadan' || fundScope === 'both') {
        ramadanUnpaidMonths.forEach((m) => distinctUnpaidMonthKeys.add(m.monthKey));
      }

      const totalExpected =
        fundScope === 'monthly'
          ? monthlyExpected
          : fundScope === 'ramadan'
            ? ramadanExpected
            : Math.round((monthlyExpected + ramadanExpected) * 1000) / 1000;

      const totalPaid =
        fundScope === 'monthly'
          ? monthlyPaid
          : fundScope === 'ramadan'
            ? ramadanPaid
            : Math.round((monthlyPaid + ramadanPaid) * 1000) / 1000;

      const totalRemaining =
        fundScope === 'monthly'
          ? monthlyRemaining
          : fundScope === 'ramadan'
            ? ramadanRemaining
            : Math.round((monthlyRemaining + ramadanRemaining) * 1000) / 1000;

      rows.push({
        member,
        monthlyMonthsCount,
        monthlyPaidMonthsCount,
        monthlyUnpaidMonths,
        monthlyExpected,
        monthlyPaid,
        monthlyRemaining,
        ramadanMonthsCount,
        ramadanPaidMonthsCount,
        ramadanUnpaidMonths,
        ramadanExpected,
        ramadanPaid,
        ramadanRemaining,
        activeMonthsCount,
        activePaidMonthsCount,
        totalUnpaidMonthsCount: distinctUnpaidMonthKeys.size,
        totalExpected,
        totalPaid,
        totalRemaining,
      });
    });

    return rows;
  }, [
    members,
    rangeMonths,
    fundScope,
    monthlyLookup,
    ramadanLookup,
    ramadanSettingByMember,
  ]);

  const summaryStats = useMemo(() => {
    const totalExpected =
      Math.round(allSubscriberRows.reduce((s, r) => s + r.totalExpected, 0) * 1000) / 1000;
    const totalPaid =
      Math.round(allSubscriberRows.reduce((s, r) => s + r.totalPaid, 0) * 1000) / 1000;
    const totalRemaining =
      Math.round(allSubscriberRows.reduce((s, r) => s + r.totalRemaining, 0) * 1000) / 1000;
    const monthlyRemainingTotal =
      Math.round(allSubscriberRows.reduce((s, r) => s + r.monthlyRemaining, 0) * 1000) / 1000;
    const ramadanRemainingTotal =
      Math.round(allSubscriberRows.reduce((s, r) => s + r.ramadanRemaining, 0) * 1000) / 1000;
    const subscribersWithRemaining = allSubscriberRows.filter((r) => r.totalRemaining > 0).length;
    const fullyPaidCount = allSubscriberRows.filter(
      (r) => r.totalRemaining <= 0 && r.totalExpected > 0
    ).length;
    const rate =
      totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;

    return {
      totalExpected,
      totalPaid,
      totalRemaining,
      monthlyRemainingTotal,
      ramadanRemainingTotal,
      subscribersWithRemaining,
      fullyPaidCount,
      totalSubscribers: allSubscriberRows.length,
      rate,
    };
  }, [allSubscriberRows]);

  const filteredAndSortedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allSubscriberRows.filter((row) => {
      if (onlyWithRemaining && row.totalRemaining <= 0) return false;
      if (!q) return true;
      const haystack = `${row.member.name} ${row.member.relation} ${row.member.phone}`.toLowerCase();
      return haystack.includes(q);
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'remaining-desc') {
        if (b.totalRemaining !== a.totalRemaining) return b.totalRemaining - a.totalRemaining;
        if (b.totalUnpaidMonthsCount !== a.totalUnpaidMonthsCount) {
          return b.totalUnpaidMonthsCount - a.totalUnpaidMonthsCount;
        }
        return a.member.name.localeCompare(b.member.name, 'ar');
      }
      if (sortBy === 'months-desc') {
        if (b.totalUnpaidMonthsCount !== a.totalUnpaidMonthsCount) {
          return b.totalUnpaidMonthsCount - a.totalUnpaidMonthsCount;
        }
        if (b.totalRemaining !== a.totalRemaining) return b.totalRemaining - a.totalRemaining;
        return a.member.name.localeCompare(b.member.name, 'ar');
      }
      return a.member.name.localeCompare(b.member.name, 'ar');
    });
  }, [allSubscriberRows, onlyWithRemaining, searchQuery, sortBy]);

  const displayedTotals = useMemo(() => {
    const expected =
      Math.round(filteredAndSortedRows.reduce((s, r) => s + r.totalExpected, 0) * 1000) / 1000;
    const paid =
      Math.round(filteredAndSortedRows.reduce((s, r) => s + r.totalPaid, 0) * 1000) / 1000;
    const remaining =
      Math.round(filteredAndSortedRows.reduce((s, r) => s + r.totalRemaining, 0) * 1000) / 1000;
    const monthlyRemaining =
      Math.round(filteredAndSortedRows.reduce((s, r) => s + r.monthlyRemaining, 0) * 1000) / 1000;
    const ramadanRemaining =
      Math.round(filteredAndSortedRows.reduce((s, r) => s + r.ramadanRemaining, 0) * 1000) / 1000;
    return { expected, paid, remaining, monthlyRemaining, ramadanRemaining };
  }, [filteredAndSortedRows]);

  const groupWhatsAppText = useMemo(
    () =>
      buildGroupPeriodRemainingReportMessage({
        mainFundName: fund.fundName,
        fundScope,
        fromMonth,
        toMonth,
        rows: [...allSubscriberRows].sort((a, b) => b.totalRemaining - a.totalRemaining),
        currency: fund.currency,
        onlyWithRemaining,
        memberRoles: memberRoleMap,
      }),
    [
      fund.fundName,
      fund.currency,
      fundScope,
      fromMonth,
      toMonth,
      allSubscriberRows,
      onlyWithRemaining,
      memberRoleMap,
    ]
  );

  const handleCopyText = async (id: string, text: string, successMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onNotify(successMsg);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onNotify('تعذّر النسخ التلقائي، يرجى النسخ يدوياً.');
    }
  };

  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      const { exportRemainingBalancesToExcel } = await import('../utils/excel');
      exportRemainingBalancesToExcel({
        fund,
        fromMonth,
        toMonth,
        fundScope,
        onlyWithRemaining,
        rows: filteredAndSortedRows,
      });
      onNotify('تم تصدير كشف المبالغ المتبقية للفترة إلى Excel بنجاح.');
    } catch {
      onNotify('تعذّر تصدير ملف Excel. يرجى المحاولة مجدداً.');
    } finally {
      setExportingExcel(false);
    }
  };

  const isSingleMonth = fromMonth === toMonth;
  const periodLabel = isSingleMonth
    ? `شهر ${formatMonthArabic(fromMonth)}`
    : `الفترة من ${formatMonthArabic(fromMonth)} إلى ${formatMonthArabic(toMonth)}`;
  const printedAtLabel = formatShortDateArabic(getTodayIsoDate());
  const scopeTitle = getRemainingFundScopeLabel(fundScope, fund.fundName);

  const renderUnpaidMonthsBadges = (row: SubscriberPeriodRemainingRow) => {
    if (row.totalRemaining <= 0) {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md">
          <Check className="w-3.5 h-3.5" />
          <span>مسدد بالكامل ({row.activeMonthsCount} {row.activeMonthsCount === 1 ? 'شهر' : 'أشهر'})</span>
        </span>
      );
    }

    return (
      <div className="space-y-1.5">
        {(fundScope === 'monthly' || fundScope === 'both') && row.monthlyUnpaidMonths.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {fundScope === 'both' && (
              <span className="text-[11px] font-bold text-teal-900 ml-1">الجمع الشهري:</span>
            )}
            {row.monthlyUnpaidMonths.map((item) => (
              <span
                key={`m_${item.monthKey}`}
                className={`text-[11px] px-2 py-0.5 rounded-md border font-medium ${
                  item.status === 'partial'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {formatMonthArabic(item.monthKey)}
                {item.status === 'partial'
                  ? ` (متبقي ${formatAmount(item.remainingAmount, fund.currency)})`
                  : ''}
              </span>
            ))}
          </div>
        )}

        {(fundScope === 'ramadan' || fundScope === 'both') && row.ramadanUnpaidMonths.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {fundScope === 'both' && (
              <span className="text-[11px] font-bold text-amber-900 ml-1">رمضان:</span>
            )}
            {row.ramadanUnpaidMonths.map((item) => (
              <span
                key={`r_${item.monthKey}`}
                className={`text-[11px] px-2 py-0.5 rounded-md border font-medium ${
                  item.status === 'partial'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {formatMonthArabic(item.monthKey)}
                {item.status === 'partial'
                  ? ` (متبقي ${formatAmount(item.remainingAmount, fund.currency)})`
                  : ''}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Fund Scope + Filter & Actions Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold font-display text-slate-900">
                نطاق احتساب المبالغ المتبقية
              </h3>
              {currentUserRole === 'supervisor' && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-teal-900">
                  نطاق إشرافك: {SUPERVISOR_SCOPE_LABELS[supervisorScope]}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              اختر الصندوق لعرض إجمالي المبالغ المتبقية للدفع على كل مشترك خلال الفترة المحددة ({rangeMonths.length}{' '}
              {rangeMonths.length === 1 ? 'شهر' : 'أشهر'}).
            </p>
          </div>

          {/* Fund Scope Switcher */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl self-start">
            <button
              type="button"
              onClick={() => setFundScope('monthly')}
              className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                fundScope === 'monthly'
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span>صندوق الجمع الشهري</span>
            </button>

            <button
              type="button"
              onClick={() => setFundScope('ramadan')}
              className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                fundScope === 'ramadan'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <Moon className="w-3.5 h-3.5 shrink-0" />
              <span>{RAMADAN_FUND_NAME}</span>
            </button>

            <button
              type="button"
              onClick={() => setFundScope('both')}
              className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                fundScope === 'both'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>الصندوقين معاً (الإجمالي)</span>
            </button>
          </div>
        </div>

        {/* Search, Remaining Toggle, Sort & Export Actions */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 flex-1">
            {/* Filter Toggle: Remaining Only vs All */}
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start shrink-0">
              <button
                type="button"
                onClick={() => setOnlyWithRemaining(true)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  onlyWithRemaining
                    ? 'bg-white text-red-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                المتبقي عليهم فقط ({summaryStats.subscribersWithRemaining})
              </button>
              <button
                type="button"
                onClick={() => setOnlyWithRemaining(false)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  !onlyWithRemaining
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                جميع المشتركين ({summaryStats.totalSubscribers})
              </button>
            </div>

            {/* Search Input */}
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باسم المشترك أو رقم الجوال..."
                className="w-full h-10 pr-9 pl-3 rounded-lg border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 bg-white"
              />
            </div>

            {/* Sort Selector */}
            <div className="relative sm:w-52 shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="ترتيب الكشف"
                className="w-full h-10 pr-8 pl-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 bg-white"
              >
                <option value="remaining-desc">الأعلى مبلغاً متبقياً</option>
                <option value="months-desc">الأكثر أشهراً غير مسددة</option>
                <option value="name-asc">الترتيب الأبجدي</option>
              </select>
            </div>
          </div>

          {/* Export / Print / WhatsApp Summary Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canSendCurrentScopeReminders && (
              <button
                type="button"
                onClick={() => setShowWhatsAppPanel((prev) => !prev)}
                className={`h-10 px-3.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  showWhatsAppPanel
                    ? 'bg-emerald-800 text-white'
                    : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                }`}
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>ملخص واتساب</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => window.print()}
              className="h-10 px-3.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-slate-700 shrink-0" />
              <span>طباعة / PDF</span>
            </button>

            {canExportExcel && (
              <button
                type="button"
                disabled={exportingExcel || filteredAndSortedRows.length === 0}
                onClick={() => void handleExportExcel()}
                className="h-10 px-3.5 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <FileSpreadsheet className="w-4 h-4 text-teal-800 shrink-0" />
                <span>{exportingExcel ? 'جارٍ التصدير...' : 'تصدير Excel'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Group WhatsApp Summary Drawer */}
      {showWhatsAppPanel && canSendCurrentScopeReminders && (
        <div className="bg-white border border-emerald-200 rounded-xl p-4 sm:p-5 space-y-3 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold font-display text-slate-900">
                معاينة كشف المبالغ المتبقية للمشاركة عبر واتساب
              </h4>
              <p className="text-xs text-slate-500">
                يعرض إجمالي المبالغ المتبقية على كل مشترك عن {periodLabel} ({scopeTitle}).
              </p>
            </div>
          </div>

          <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-4 text-slate-800 max-h-72 overflow-y-auto">
            {groupWhatsAppText}
          </pre>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={getWhatsAppUrl(groupWhatsAppText)}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>فتح في واتساب</span>
            </a>

            <button
              type="button"
              onClick={() =>
                void handleCopyText(
                  'group-summary',
                  groupWhatsAppText,
                  'تم نسخ كشف المبالغ المتبقية للفترة بنجاح.'
                )
              }
              className="h-10 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              {copiedId === 'group-summary' ? (
                <Check className="w-4 h-4 text-emerald-700" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>{copiedId === 'group-summary' ? 'تم النسخ' : 'نسخ النص'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Printable Report Container */}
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
                <span className="w-7 h-7 rounded-lg bg-red-100 text-red-800 inline-flex items-center justify-center shrink-0 no-print">
                  <CalendarRange className="w-4 h-4" />
                </span>
                <h3 className="text-base sm:text-lg font-bold font-display text-slate-900">
                  كشف المبالغ الإجمالية المتبقية للدفع لكل مشترك
                </h3>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                    fundScope === 'ramadan'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : fundScope === 'both'
                        ? 'bg-slate-100 border-slate-300 text-slate-900'
                        : 'bg-teal-50 border-teal-200 text-teal-900'
                  }`}
                >
                  {scopeTitle}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                {periodLabel} · {rangeMonths.length} {rangeMonths.length === 1 ? 'شهر' : 'أشهر'} ·{' '}
                {onlyWithRemaining ? 'المشتركون المتبقي عليهم مبالغ' : 'جميع المشتركين'}
              </p>
            </div>
          </div>

          <div className="text-xs text-slate-600 sm:text-left shrink-0 space-y-0.5">
            <div>
              الصندوق: <strong className="text-slate-900">{fund.fundName}</strong>
            </div>
            <div>
              تاريخ الإصدار: <strong className="text-slate-900">{printedAtLabel}</strong>
            </div>
          </div>
        </div>

        {/* 4-Column KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200">
          <div className="p-4 bg-red-50/40">
            <p className="text-xs font-semibold text-slate-700">إجمالي المبالغ المتبقية للفترة</p>
            <p
              className={`text-lg sm:text-2xl font-extrabold font-mono tabular-nums mt-1 ${
                summaryStats.totalRemaining > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
              dir="ltr"
            >
              {formatAmount(summaryStats.totalRemaining, fund.currency)}
            </p>
            {fundScope === 'both' && summaryStats.totalRemaining > 0 ? (
              <p className="text-[11px] text-slate-600 mt-1">
                شهري:{' '}
                <span className="font-mono font-semibold" dir="ltr">
                  {formatAmount(summaryStats.monthlyRemainingTotal, fund.currency)}
                </span>{' '}
                · رمضان:{' '}
                <span className="font-mono font-semibold" dir="ltr">
                  {formatAmount(summaryStats.ramadanRemainingTotal, fund.currency)}
                </span>
              </p>
            ) : (
              <p className="text-[11px] text-slate-500 mt-1">
                {summaryStats.totalRemaining > 0 ? 'مجموع المتبقي للسداد' : 'مكتمل السداد بالكامل'}
              </p>
            )}
          </div>

          <div className="p-4">
            <p className="text-xs text-slate-500">المشتركون المتبقي عليهم</p>
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {summaryStats.subscribersWithRemaining}{' '}
              <span className="text-xs font-normal text-slate-400">
                / {summaryStats.totalSubscribers}
              </span>
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              المسددون بالكامل: {summaryStats.fullyPaidCount} مشترك
            </p>
          </div>

          <div className="p-4">
            <p className="text-xs text-slate-500">إجمالي المطلوب للفترة</p>
            <p
              className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 mt-1"
              dir="ltr"
            >
              {formatAmount(summaryStats.totalExpected, fund.currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              خلال {rangeMonths.length} {rangeMonths.length === 1 ? 'شهر' : 'أشهر'}
            </p>
          </div>

          <div className="p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-500">إجمالي المحصّل للفترة</p>
              <span className="text-xs font-mono font-semibold tabular-nums text-emerald-700">
                {summaryStats.rate}%
              </span>
            </div>
            <p
              className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1"
              dir="ltr"
            >
              {formatAmount(summaryStats.totalPaid, fund.currency)}
            </p>
            <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden no-print">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                style={{ width: `${summaryStats.rate}%` }}
              />
            </div>
          </div>
        </div>

        {/* Empty State */}
        {filteredAndSortedRows.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-2.5">
            <CheckCircle2 className="w-10 h-10 text-emerald-700 mx-auto" />
            <h4 className="text-base font-bold font-display text-slate-900">
              {searchQuery.trim()
                ? 'لا توجد نتائج مطابقة للبحث'
                : onlyWithRemaining
                  ? 'لا توجد أي مبالغ متبقية على المشتركين في هذه الفترة'
                  : 'لا توجد اشتراكات مستحقة خلال هذه الفترة'}
            </h4>
            <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
              {searchQuery.trim()
                ? 'جرّب تعديل كلمة البحث أو مسحها لعرض بقية المشتركين.'
                : onlyWithRemaining && summaryStats.totalSubscribers > 0
                  ? 'جميع المشتركين أتمّوا سداد مستحقاتهم بالكامل خلال الفترة المحددة. يمكنك اختيار «جميع المشتركين» لعرض الكشف الكامل.'
                  : 'اختر فترة زمنية أخرى من الأعلى لعرض السجلات المستحقة.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop & Print Table */}
            <div className="hidden md:block print:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-right font-semibold px-4 py-3 w-10">#</th>
                    <th className="text-right font-semibold px-4 py-3">المشترك</th>
                    <th className="text-right font-semibold px-4 py-3">
                      الأشهر غير المكتملة ({rangeMonths.length}{' '}
                      {rangeMonths.length === 1 ? 'شهر' : 'أشهر'})
                    </th>
                    <th className="text-left font-semibold px-3 py-3">إجمالي المطلوب</th>
                    <th className="text-left font-semibold px-3 py-3">إجمالي المدفوع</th>
                    {fundScope === 'both' && (
                      <>
                        <th className="text-left font-semibold px-3 py-3">متبقي الشهري</th>
                        <th className="text-left font-semibold px-3 py-3">متبقي رمضان</th>
                      </>
                    )}
                    <th className="text-left font-semibold px-4 py-3 bg-red-50/50 text-red-900">
                      إجمالي المتبقي للدفع
                    </th>
                    {canSendCurrentScopeReminders && (
                      <th className="text-center font-semibold px-4 py-3 no-print">
                        تذكير بالفترة
                      </th>
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filteredAndSortedRows.map((row, index) => {
                    const personalReminderMsg =
                      row.totalRemaining > 0
                        ? buildSubscriberPeriodRemainingReminderMessage({
                            mainFundName: fund.fundName,
                            fundScope,
                            fromMonth,
                            toMonth,
                            row,
                            currency: fund.currency,
                          })
                        : '';
                    const hasPhone = sanitizePhoneForWhatsApp(row.member.phone).length >= 7;
                    const waUrl =
                      row.totalRemaining > 0
                        ? getWhatsAppUrl(personalReminderMsg, row.member.phone)
                        : '';

                    return (
                      <tr key={row.member.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3.5 text-xs font-mono text-slate-400">
                          {index + 1}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {onSelectIndividualMember ? (
                              <button
                                type="button"
                                onClick={() => onSelectIndividualMember(row.member.id)}
                                className="font-bold text-slate-900 hover:text-teal-800 hover:underline text-right cursor-pointer"
                              >
                                {row.member.name}
                              </button>
                            ) : (
                              <span className="font-bold text-slate-900">{row.member.name}</span>
                            )}
                            <ManagementRoleBadge role={memberRoleMap[row.member.id]} />
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                            {row.member.relation && <span>{row.member.relation}</span>}
                            {row.member.phone && (
                              <span className="font-mono tabular-nums" dir="ltr">
                                {row.member.phone}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 align-top max-w-md">
                          {row.totalRemaining > 0 && (
                            <div className="text-xs font-semibold text-slate-700 mb-1">
                              {row.totalUnpaidMonthsCount}{' '}
                              {row.totalUnpaidMonthsCount === 1 ? 'شهر متبقٍ' : 'أشهر متبقية'} من{' '}
                              {row.activeMonthsCount}
                            </div>
                          )}
                          {renderUnpaidMonthsBadges(row)}
                        </td>

                        <td
                          className="px-3 py-3.5 align-top text-left font-mono tabular-nums text-slate-600 whitespace-nowrap"
                          dir="ltr"
                        >
                          {formatAmount(row.totalExpected, fund.currency)}
                        </td>

                        <td
                          className="px-3 py-3.5 align-top text-left font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap"
                          dir="ltr"
                        >
                          {formatAmount(row.totalPaid, fund.currency)}
                        </td>

                        {fundScope === 'both' && (
                          <>
                            <td
                              className={`px-3 py-3.5 align-top text-left font-mono tabular-nums whitespace-nowrap ${
                                row.monthlyRemaining > 0
                                  ? 'text-red-700 font-semibold'
                                  : 'text-slate-400'
                              }`}
                              dir="ltr"
                            >
                              {formatAmount(row.monthlyRemaining, fund.currency)}
                            </td>
                            <td
                              className={`px-3 py-3.5 align-top text-left font-mono tabular-nums whitespace-nowrap ${
                                row.ramadanRemaining > 0
                                  ? 'text-amber-800 font-semibold'
                                  : 'text-slate-400'
                              }`}
                              dir="ltr"
                            >
                              {formatAmount(row.ramadanRemaining, fund.currency)}
                            </td>
                          </>
                        )}

                        <td
                          className={`px-4 py-3.5 align-top text-left font-mono tabular-nums text-base font-extrabold whitespace-nowrap bg-red-50/25 ${
                            row.totalRemaining > 0 ? 'text-red-700' : 'text-emerald-700'
                          }`}
                          dir="ltr"
                        >
                          {formatAmount(row.totalRemaining, fund.currency)}
                        </td>

                        {canSendCurrentScopeReminders && (
                          <td className="px-4 py-3.5 align-top text-center no-print">
                            {row.totalRemaining > 0 ? (
                              <div className="inline-flex items-center justify-center gap-1.5">
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={
                                    hasPhone
                                      ? `إرسال تذكير بإجمالي المتبقي إلى ${row.member.name}`
                                      : 'فتح واتساب واختيار جهة الاتصال'
                                  }
                                  className="h-9 px-3 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>تذكير</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyText(
                                      `row-${row.member.id}`,
                                      personalReminderMsg,
                                      `تم نسخ تذكير الفترة لـ ${row.member.name}`
                                    )
                                  }
                                  title="نسخ نص التذكير"
                                  aria-label={`نسخ نص التذكير لـ ${row.member.name}`}
                                  className="h-9 w-9 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                                >
                                  {copiedId === `row-${row.member.id}` ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs text-emerald-700 font-semibold">مكتمل</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>

                <tfoot className="bg-slate-50 border-t-2 border-slate-200 text-xs sm:text-sm font-bold">
                  <tr>
                    <td colSpan={3} className="px-4 py-3.5 text-right text-slate-900">
                      الإجمالي للمشتركين المعروضين ({filteredAndSortedRows.length} مشترك)
                    </td>
                    <td
                      className="px-3 py-3.5 text-left font-mono tabular-nums text-slate-900 whitespace-nowrap"
                      dir="ltr"
                    >
                      {formatAmount(displayedTotals.expected, fund.currency)}
                    </td>
                    <td
                      className="px-3 py-3.5 text-left font-mono tabular-nums text-emerald-700 whitespace-nowrap"
                      dir="ltr"
                    >
                      {formatAmount(displayedTotals.paid, fund.currency)}
                    </td>
                    {fundScope === 'both' && (
                      <>
                        <td
                          className="px-3 py-3.5 text-left font-mono tabular-nums text-red-700 whitespace-nowrap"
                          dir="ltr"
                        >
                          {formatAmount(displayedTotals.monthlyRemaining, fund.currency)}
                        </td>
                        <td
                          className="px-3 py-3.5 text-left font-mono tabular-nums text-amber-800 whitespace-nowrap"
                          dir="ltr"
                        >
                          {formatAmount(displayedTotals.ramadanRemaining, fund.currency)}
                        </td>
                      </>
                    )}
                    <td
                      className="px-4 py-3.5 text-left font-mono tabular-nums text-base font-extrabold text-red-700 bg-red-50/50 whitespace-nowrap"
                      dir="ltr"
                    >
                      {formatAmount(displayedTotals.remaining, fund.currency)}
                    </td>
                    {canSendCurrentScopeReminders && <td className="no-print" />}
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile Subscriber Cards (Full touch accessibility, zero horizontal clipping) */}
            <div className="md:hidden print:hidden divide-y divide-slate-200 no-print">
              {filteredAndSortedRows.map((row, index) => {
                const personalReminderMsg =
                  row.totalRemaining > 0
                    ? buildSubscriberPeriodRemainingReminderMessage({
                        mainFundName: fund.fundName,
                        fundScope,
                        fromMonth,
                        toMonth,
                        row,
                        currency: fund.currency,
                      })
                    : '';
                const hasPhone = sanitizePhoneForWhatsApp(row.member.phone).length >= 7;
                const waUrl =
                  row.totalRemaining > 0
                    ? getWhatsAppUrl(personalReminderMsg, row.member.phone)
                    : '';

                return (
                  <div key={row.member.id} className="p-4 space-y-3">
                    {/* Header Row: Name + Prominent Total Remaining Badge */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-mono text-slate-400">{index + 1}.</span>
                          {onSelectIndividualMember ? (
                            <button
                              type="button"
                              onClick={() => onSelectIndividualMember(row.member.id)}
                              className="text-base font-bold text-slate-900 hover:text-teal-800 text-right cursor-pointer"
                            >
                              {row.member.name}
                            </button>
                          ) : (
                            <span className="text-base font-bold text-slate-900">
                              {row.member.name}
                            </span>
                          )}
                          <ManagementRoleBadge role={memberRoleMap[row.member.id]} />
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                          {row.member.relation && <span>{row.member.relation}</span>}
                          {row.member.phone && (
                            <span className="font-mono tabular-nums" dir="ltr">
                              {row.member.phone}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-left shrink-0 bg-red-50/70 border border-red-200 rounded-xl px-3 py-1.5">
                        <div className="text-[10px] font-medium text-red-900 text-right">
                          إجمالي المتبقي
                        </div>
                        <div
                          className={`text-base font-extrabold font-mono tabular-nums ${
                            row.totalRemaining > 0 ? 'text-red-700' : 'text-emerald-700'
                          }`}
                          dir="ltr"
                        >
                          {formatAmount(row.totalRemaining, fund.currency)}
                        </div>
                      </div>
                    </div>

                    {/* Financial Breakdown Grid */}
                    <div
                      className={`grid gap-2 bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 text-xs ${
                        fundScope === 'both' ? 'grid-cols-2' : 'grid-cols-2'
                      }`}
                    >
                      <div>
                        <span className="text-slate-500 block text-[11px]">إجمالي المطلوب</span>
                        <span
                          className="font-mono font-semibold tabular-nums text-slate-900"
                          dir="ltr"
                        >
                          {formatAmount(row.totalExpected, fund.currency)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[11px]">إجمالي المدفوع</span>
                        <span
                          className="font-mono font-semibold tabular-nums text-emerald-700"
                          dir="ltr"
                        >
                          {formatAmount(row.totalPaid, fund.currency)}
                        </span>
                      </div>

                      {fundScope === 'both' && (
                        <>
                          <div className="pt-1.5 border-t border-slate-200/70">
                            <span className="text-slate-500 block text-[11px]">
                              متبقي الجمع الشهري
                            </span>
                            <span
                              className={`font-mono font-bold tabular-nums ${
                                row.monthlyRemaining > 0 ? 'text-red-700' : 'text-slate-500'
                              }`}
                              dir="ltr"
                            >
                              {formatAmount(row.monthlyRemaining, fund.currency)}
                            </span>
                          </div>
                          <div className="pt-1.5 border-t border-slate-200/70">
                            <span className="text-slate-500 block text-[11px]">
                              متبقي صندوق رمضان
                            </span>
                            <span
                              className={`font-mono font-bold tabular-nums ${
                                row.ramadanRemaining > 0 ? 'text-amber-800' : 'text-slate-500'
                              }`}
                              dir="ltr"
                            >
                              {formatAmount(row.ramadanRemaining, fund.currency)}
                            </span>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Unpaid Months Chips */}
                    <div className="space-y-1">
                      {row.totalRemaining > 0 && (
                        <div className="text-xs font-semibold text-slate-700">
                          الأشهر المتبقية ({row.totalUnpaidMonthsCount} من {row.activeMonthsCount}):
                        </div>
                      )}
                      {renderUnpaidMonthsBadges(row)}
                    </div>

                    {/* Mobile Touch Action Buttons */}
                    {canSendCurrentScopeReminders && row.totalRemaining > 0 && (
                      <div className="flex items-center gap-2 pt-1">
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 min-h-[42px] px-3.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <MessageCircle className="w-4 h-4 shrink-0" />
                          <span>
                            {hasPhone
                              ? 'تذكير واتساب بإجمالي الفترة'
                              : 'فتح واتساب للتذكير'}
                          </span>
                        </a>

                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              `mob-${row.member.id}`,
                              personalReminderMsg,
                              `تم نسخ تذكير الفترة لـ ${row.member.name}`
                            )
                          }
                          className="min-h-[42px] px-3 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                        >
                          {copiedId === `mob-${row.member.id}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedId === `mob-${row.member.id}` ? 'تم النسخ' : 'نسخ'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
