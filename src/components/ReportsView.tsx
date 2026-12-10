import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, FileSpreadsheet, MessageCircle, Printer, Search } from 'lucide-react';
import { ActivityLogEntry, FamilyMember, MonthlyPayment, UserFund } from '../types';
import {
  addMonths,
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  getCurrentMonthKey,
  getMonthsBetween,
  getStatusLabelArabic,
  isMemberApplicableForMonth,
  resolveMemberMonthEntry,
  sanitizePhoneForWhatsApp,
} from '../utils/format';
import {
  buildContactAdminMessage,
  buildDetailedReportMessage,
  buildGroupReportMessage,
  buildIndividualReportMessage,
  DetailedMonthSummary,
  getWhatsAppUrl,
  GroupPeriodMemberSummary,
} from '../utils/whatsapp';
import type { AdminWhatsAppContact } from '../supabase';
import { DetailedReportSection, DetailedStatusFilter } from './DetailedReportSection';

interface ReportsViewProps {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  activityLogs: ActivityLogEntry[];
  selectedMonth: string;
  canExportExcel: boolean;
  canViewGroupReports?: boolean;
  canSendWhatsAppReports?: boolean;
  isPersonalScopeOnly?: boolean;
  linkedMemberId?: string | null;
  adminContact?: AdminWhatsAppContact | null;
  currentUserName?: string;
  onNotify: (msg: string) => void;
}

type ReportMode = 'monthly' | 'period' | 'individual' | 'detailed';

export const ReportsView: React.FC<ReportsViewProps> = ({
  fund,
  members,
  payments,
  activityLogs,
  selectedMonth,
  canExportExcel,
  canViewGroupReports = true,
  canSendWhatsAppReports = true,
  isPersonalScopeOnly = false,
  linkedMemberId = null,
  adminContact = null,
  currentUserName = '',
  onNotify,
}) => {
  const personalOnly = isPersonalScopeOnly || !canViewGroupReports;
  const currentMonth = getCurrentMonthKey();
  const [mode, setMode] = useState<ReportMode>(personalOnly ? 'individual' : 'monthly');
  const [singleMonth, setSingleMonth] = useState(selectedMonth);
  const [fromMonth, setFromMonth] = useState(addMonths(selectedMonth, -2));
  const [toMonth, setToMonth] = useState(selectedMonth);
  const [selectedMemberId, setSelectedMemberId] = useState<string>(
    personalOnly ? linkedMemberId || '' : members[0]?.id || ''
  );
  const [detailedMemberFilterId, setDetailedMemberFilterId] = useState<string>('all');
  const [detailedStatusFilter, setDetailedStatusFilter] = useState<DetailedStatusFilter>('all');
  const [detailedSearchQuery, setDetailedSearchQuery] = useState('');
  const [includePaidList, setIncludePaidList] = useState(true);
  const [includeUnpaidList, setIncludeUnpaidList] = useState(true);
  const [copied, setCopied] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  const effectiveMode: ReportMode = personalOnly
    ? mode === 'detailed'
      ? 'detailed'
      : 'individual'
    : mode;

  useEffect(() => {
    setSingleMonth(selectedMonth);
  }, [selectedMonth]);

  useEffect(() => {
    if (personalOnly) {
      setMode((prev) => (prev === 'detailed' ? 'detailed' : 'individual'));
      setSelectedMemberId(linkedMemberId || '');
      return;
    }
    if (!selectedMemberId && members.length > 0) {
      setSelectedMemberId(members[0].id);
    } else if (selectedMemberId && !members.some((m) => m.id === selectedMemberId)) {
      setSelectedMemberId(members[0]?.id || '');
    }
    if (
      detailedMemberFilterId !== 'all' &&
      !members.some((m) => m.id === detailedMemberFilterId)
    ) {
      setDetailedMemberFilterId('all');
    }
  }, [personalOnly, linkedMemberId, members, selectedMemberId, detailedMemberFilterId]);

  const paymentLookup = useMemo(() => {
    const map = new Map<string, MonthlyPayment>();
    payments.forEach((p) => {
      map.set(`${p.memberId}_${p.monthKey}`, p);
    });
    return map;
  }, [payments]);

  const effectiveFrom = effectiveMode === 'monthly' ? singleMonth : fromMonth;
  const effectiveTo = effectiveMode === 'monthly' ? singleMonth : toMonth;
  const rangeMonths = useMemo(
    () => getMonthsBetween(effectiveFrom, effectiveTo),
    [effectiveFrom, effectiveTo]
  );

  // Group / Monthly report rows (disabled for personal-scope member role)
  const groupMemberSummaries: GroupPeriodMemberSummary[] = useMemo(() => {
    if (personalOnly) return [];
    const rows: GroupPeriodMemberSummary[] = [];
    members.forEach((member) => {
      let monthsCount = 0;
      let paidMonthsCount = 0;
      let expectedTotal = 0;
      let paidTotal = 0;
      let remainingTotal = 0;

      rangeMonths.forEach((mKey) => {
        const payment = paymentLookup.get(`${member.id}_${mKey}`);
        if (!isMemberApplicableForMonth(member, mKey, payment)) return;
        const entry = resolveMemberMonthEntry(member, mKey, payment);
        monthsCount += 1;
        if (entry.status === 'paid') paidMonthsCount += 1;
        expectedTotal += entry.expectedAmount;
        paidTotal += entry.paidAmount;
        remainingTotal += entry.remainingAmount;
      });

      if (monthsCount > 0) {
        rows.push({
          member,
          monthsCount,
          paidMonthsCount,
          expectedTotal,
          paidTotal,
          remainingTotal,
        });
      }
    });
    return rows;
  }, [personalOnly, members, rangeMonths, paymentLookup]);

  // Individual report rows (strictly locked to linkedMemberId when personalOnly is true)
  const selectedMember = useMemo(() => {
    if (personalOnly) {
      if (!linkedMemberId) return null;
      return members.find((m) => m.id === linkedMemberId) || null;
    }
    return members.find((m) => m.id === selectedMemberId) || null;
  }, [personalOnly, linkedMemberId, members, selectedMemberId]);

  const individualEntries = useMemo(() => {
    if (!selectedMember) return [];
    return rangeMonths
      .filter((mKey) =>
        isMemberApplicableForMonth(
          selectedMember,
          mKey,
          paymentLookup.get(`${selectedMember.id}_${mKey}`)
        )
      )
      .map((mKey) =>
        resolveMemberMonthEntry(
          selectedMember,
          mKey,
          paymentLookup.get(`${selectedMember.id}_${mKey}`)
        )
      );
  }, [selectedMember, rangeMonths, paymentLookup]);

  const earliestStartMonth = useMemo(() => {
    if (personalOnly) {
      return selectedMember?.startMonth || currentMonth;
    }
    const validStarts = members
      .map((m) => m.startMonth)
      .filter((m) => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
      .sort();
    return validStarts[0] || currentMonth;
  }, [personalOnly, selectedMember, members, currentMonth]);

  // Detailed Report Entries (strictly isolated to selectedMember when personalOnly is true)
  const detailedEntries = useMemo(() => {
    const normalizedQuery = detailedSearchQuery.trim().toLowerCase();
    if (personalOnly) {
      if (!selectedMember) return [];
      return individualEntries.filter((entry) => {
        if (detailedStatusFilter !== 'all' && entry.status !== detailedStatusFilter) return false;
        if (normalizedQuery) {
          const haystack = `${formatMonthArabic(entry.monthKey)} ${entry.monthKey} ${entry.note} ${entry.paidDate}`.toLowerCase();
          if (!haystack.includes(normalizedQuery)) return false;
        }
        return true;
      });
    }

    const scopedMembers =
      detailedMemberFilterId === 'all'
        ? members
        : members.filter((m) => m.id === detailedMemberFilterId);

    const rows: ReturnType<typeof resolveMemberMonthEntry>[] = [];
    rangeMonths.forEach((mKey) => {
      scopedMembers.forEach((member) => {
        const payment = paymentLookup.get(`${member.id}_${mKey}`);
        if (!isMemberApplicableForMonth(member, mKey, payment)) return;
        const entry = resolveMemberMonthEntry(member, mKey, payment);
        if (detailedStatusFilter !== 'all' && entry.status !== detailedStatusFilter) return;
        if (normalizedQuery) {
          const haystack = `${member.name} ${member.relation} ${member.phone} ${entry.note} ${formatMonthArabic(mKey)} ${mKey}`.toLowerCase();
          if (!haystack.includes(normalizedQuery)) return;
        }
        rows.push(entry);
      });
    });
    return rows;
  }, [
    personalOnly,
    selectedMember,
    individualEntries,
    members,
    detailedMemberFilterId,
    detailedStatusFilter,
    detailedSearchQuery,
    rangeMonths,
    paymentLookup,
  ]);

  const detailedMonthSummaries: DetailedMonthSummary[] = useMemo(() => {
    if (personalOnly) return [];
    const summaries: DetailedMonthSummary[] = [];
    rangeMonths.forEach((mKey) => {
      const mEntries = detailedEntries.filter((e) => e.monthKey === mKey);
      if (mEntries.length === 0) return;
      const expectedTotal = mEntries.reduce((s, e) => s + e.expectedAmount, 0);
      const paidTotal = mEntries.reduce((s, e) => s + e.paidAmount, 0);
      const remainingTotal = mEntries.reduce((s, e) => s + e.remainingAmount, 0);
      const rate = expectedTotal > 0 ? Math.min(100, Math.round((paidTotal / expectedTotal) * 100)) : 0;
      summaries.push({
        monthKey: mKey,
        membersCount: mEntries.length,
        paidCount: mEntries.filter((e) => e.status === 'paid').length,
        partialCount: mEntries.filter((e) => e.status === 'partial').length,
        unpaidCount: mEntries.filter((e) => e.status === 'unpaid').length,
        expectedTotal,
        paidTotal,
        remainingTotal,
        rate,
      });
    });
    return summaries;
  }, [personalOnly, rangeMonths, detailedEntries]);

  const detailedMemberSummaries: GroupPeriodMemberSummary[] = useMemo(() => {
    if (personalOnly) return [];
    const map = new Map<string, GroupPeriodMemberSummary>();
    detailedEntries.forEach((entry) => {
      const existing = map.get(entry.member.id);
      if (existing) {
        existing.monthsCount += 1;
        if (entry.status === 'paid') existing.paidMonthsCount += 1;
        existing.expectedTotal += entry.expectedAmount;
        existing.paidTotal += entry.paidAmount;
        existing.remainingTotal += entry.remainingAmount;
      } else {
        map.set(entry.member.id, {
          member: entry.member,
          monthsCount: 1,
          paidMonthsCount: entry.status === 'paid' ? 1 : 0,
          expectedTotal: entry.expectedAmount,
          paidTotal: entry.paidAmount,
          remainingTotal: entry.remainingAmount,
        });
      }
    });
    return Array.from(map.values());
  }, [personalOnly, detailedEntries]);

  const detailedMemberFilterLabel = useMemo(() => {
    if (personalOnly) return selectedMember?.name || '';
    if (detailedMemberFilterId === 'all') return 'جميع الأفراد';
    return members.find((m) => m.id === detailedMemberFilterId)?.name || 'فرد محدد';
  }, [personalOnly, selectedMember, detailedMemberFilterId, members]);

  const totals = useMemo(() => {
    if (effectiveMode === 'individual') {
      const expected = individualEntries.reduce((s, e) => s + e.expectedAmount, 0);
      const paid = individualEntries.reduce((s, e) => s + e.paidAmount, 0);
      const remaining = individualEntries.reduce((s, e) => s + e.remainingAmount, 0);
      const rate = expected > 0 ? Math.min(100, Math.round((paid / expected) * 100)) : 0;
      return { expected, paid, remaining, rate };
    }
    const expected = groupMemberSummaries.reduce((s, r) => s + r.expectedTotal, 0);
    const paid = groupMemberSummaries.reduce((s, r) => s + r.paidTotal, 0);
    const remaining = groupMemberSummaries.reduce((s, r) => s + r.remainingTotal, 0);
    const rate = expected > 0 ? Math.min(100, Math.round((paid / expected) * 100)) : 0;
    return { expected, paid, remaining, rate };
  }, [effectiveMode, individualEntries, groupMemberSummaries]);

  const whatsappText = useMemo(() => {
    if (effectiveMode === 'detailed') {
      if (personalOnly) return '';
      return buildDetailedReportMessage({
        fundName: fund.fundName,
        fromMonth: effectiveFrom,
        toMonth: effectiveTo,
        monthSummaries: detailedMonthSummaries,
        memberSummaries: detailedMemberSummaries,
        currency: fund.currency,
        statusFilterLabel:
          detailedStatusFilter === 'all' ? 'جميع الحالات' : getStatusLabelArabic(detailedStatusFilter),
        memberFilterLabel: detailedMemberFilterLabel,
      });
    }
    if (effectiveMode === 'individual') {
      if (!selectedMember) return '';
      return buildIndividualReportMessage({
        fundName: fund.fundName,
        member: selectedMember,
        fromMonth: effectiveFrom,
        toMonth: effectiveTo,
        entries: individualEntries,
        currency: fund.currency,
      });
    }
    return buildGroupReportMessage({
      fundName: fund.fundName,
      fromMonth: effectiveFrom,
      toMonth: effectiveTo,
      memberSummaries: groupMemberSummaries,
      currency: fund.currency,
      includePaidList,
      includeUnpaidList,
    });
  }, [
    effectiveMode,
    personalOnly,
    selectedMember,
    fund.fundName,
    fund.currency,
    effectiveFrom,
    effectiveTo,
    individualEntries,
    groupMemberSummaries,
    detailedMonthSummaries,
    detailedMemberSummaries,
    detailedStatusFilter,
    detailedMemberFilterLabel,
    includePaidList,
    includeUnpaidList,
  ]);

  const whatsappUrl =
    effectiveMode === 'individual' && selectedMember
      ? getWhatsAppUrl(whatsappText, selectedMember.phone)
      : getWhatsAppUrl(whatsappText);

  const hasPersonalPhone =
    effectiveMode === 'individual' &&
    selectedMember &&
    sanitizePhoneForWhatsApp(selectedMember.phone).length >= 7;

  const hasAdminWhatsApp = Boolean(
    adminContact?.adminPhone && sanitizePhoneForWhatsApp(adminContact.adminPhone).length >= 7
  );

  const contactAdminUrl = useMemo(() => {
    if (!hasAdminWhatsApp || !adminContact) return '';
    const senderName = selectedMember?.name || currentUserName || 'عضو الصندوق';
    const msg = buildContactAdminMessage({
      fundName: fund.fundName,
      senderName,
      fromMonth: effectiveFrom,
      toMonth: effectiveTo,
    });
    return getWhatsAppUrl(msg, adminContact.adminPhone);
  }, [hasAdminWhatsApp, adminContact, selectedMember, currentUserName, fund.fundName, effectiveFrom, effectiveTo]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(whatsappText);
      setCopied(true);
      onNotify('تم نسخ نص التقرير بنجاح.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('تعذّر النسخ التلقائي، يمكنك تحديد النص ونسخه يدوياً.');
    }
  };

  if (personalOnly && !selectedMember) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl px-6 py-14 text-center space-y-2">
        <h3 className="text-lg font-bold font-display text-slate-900">
          لم يتم ربط حسابك بسجل عائلي بعد
        </h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
          يمكن لعضو العائلة الاطلاع على تقريره الشخصي وتصدير سجله فقط بعد أن يقوم مدير النظام بربط
          حسابه بسجله العائلي المعتمد.
        </p>
      </div>
    );
  }

  if (members.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl px-6 py-14 text-center space-y-2">
        <h3 className="text-lg font-bold font-display text-slate-900">لا توجد بيانات لإصدار التقارير</h3>
        <p className="text-sm text-slate-600">
          أضف أفراد العائلة أولاً لتتمكن من إصدار التقارير الشهرية والفردية ومشاركتها عبر واتساب.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Report Configuration Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {personalOnly ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="space-y-0.5">
                <div className="text-sm font-bold text-slate-900">
                  تقريري الشخصي — {selectedMember?.name}
                </div>
                <p className="text-xs text-slate-500">
                  يمكنك الاطلاع على تقريرك وتصدير سجلك الشخصي فقط؛ تقارير بقية المستخدمين غير متاحة لدور عضو العائلة.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start shrink-0">
                {(
                  [
                    { id: 'individual', label: 'ملخص' },
                    { id: 'detailed', label: 'تقرير مفصل' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMode(tab.id)}
                    className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      effectiveMode === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl self-start">
              {(
                [
                  { id: 'monthly', label: 'تقرير شهري' },
                  { id: 'period', label: 'تقرير لفترة محددة' },
                  { id: 'individual', label: 'تقرير فردي' },
                  { id: 'detailed', label: 'تقرير مفصل' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id)}
                  className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    effectiveMode === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {effectiveMode !== 'monthly' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setFromMonth(currentMonth);
                  setToMonth(currentMonth);
                }}
                className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                هذا الشهر
              </button>
              <button
                type="button"
                onClick={() => {
                  setFromMonth(addMonths(currentMonth, -2));
                  setToMonth(currentMonth);
                }}
                className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                آخر 3 أشهر
              </button>
              <button
                type="button"
                onClick={() => {
                  setFromMonth(addMonths(currentMonth, -5));
                  setToMonth(currentMonth);
                }}
                className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                آخر 6 أشهر
              </button>
              <button
                type="button"
                onClick={() => {
                  const year = currentMonth.slice(0, 4);
                  setFromMonth(`${year}-01`);
                  setToMonth(currentMonth);
                }}
                className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                السنة الحالية
              </button>
              <button
                type="button"
                onClick={() => {
                  setFromMonth(earliestStartMonth);
                  setToMonth(currentMonth);
                }}
                className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                منذ البداية
              </button>
            </div>
          )}
        </div>

        <div className={`grid grid-cols-1 gap-3 ${effectiveMode === 'detailed' ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
          {effectiveMode === 'monthly' ? (
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">الشهر المطلوب</label>
              <input
                type="month"
                value={singleMonth}
                onChange={(e) => {
                  if (e.target.value) setSingleMonth(e.target.value);
                }}
                dir="ltr"
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">من شهر</label>
                <input
                  type="month"
                  value={fromMonth}
                  onChange={(e) => {
                    if (e.target.value) setFromMonth(e.target.value);
                  }}
                  dir="ltr"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">إلى شهر</label>
                <input
                  type="month"
                  value={toMonth}
                  onChange={(e) => {
                    if (e.target.value) setToMonth(e.target.value);
                  }}
                  dir="ltr"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
                />
              </div>
            </>
          )}

          {effectiveMode === 'individual' && !personalOnly && (
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">اختر الفرد</label>
              <select
                value={selectedMemberId}
                onChange={(e) => setSelectedMemberId(e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white"
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({formatAmount(m.monthlyAmount, fund.currency)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {effectiveMode === 'detailed' && !personalOnly && (
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">تصفية حسب الفرد</label>
              <select
                value={detailedMemberFilterId}
                onChange={(e) => setDetailedMemberFilterId(e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white"
              >
                <option value="all">جميع الأفراد ({members.length})</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({formatAmount(m.monthlyAmount, fund.currency)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {effectiveMode === 'detailed' && (
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">حالة الدفع</label>
              <select
                value={detailedStatusFilter}
                onChange={(e) => setDetailedStatusFilter(e.target.value as DetailedStatusFilter)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white"
              >
                <option value="all">جميع الحالات</option>
                <option value="paid">مدفوع</option>
                <option value="partial">جزئي</option>
                <option value="unpaid">غير مدفوع</option>
              </select>
            </div>
          )}
        </div>

        {effectiveMode === 'detailed' && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={detailedSearchQuery}
              onChange={(e) => setDetailedSearchQuery(e.target.value)}
              placeholder={
                personalOnly
                  ? 'ابحث بالشهر أو الملاحظة أو التاريخ...'
                  : 'ابحث باسم الفرد أو صلة القرابة أو الملاحظة أو الشهر...'
              }
              className="w-full h-10 pr-10 pl-3 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400"
            />
          </div>
        )}
      </div>

      {effectiveMode === 'detailed' ? (
        <DetailedReportSection
          fund={fund}
          personalOnly={personalOnly}
          selectedMember={selectedMember}
          fromMonth={effectiveFrom}
          toMonth={effectiveTo}
          rangeMonths={rangeMonths}
          entries={detailedEntries}
          monthSummaries={detailedMonthSummaries}
          memberSummaries={detailedMemberSummaries}
          statusFilter={detailedStatusFilter}
          memberFilterLabel={detailedMemberFilterLabel}
          canExportExcel={canExportExcel}
          canSendWhatsAppReports={canSendWhatsAppReports}
          exportingExcel={exportingExcel}
          whatsappText={whatsappText}
          whatsappUrl={whatsappUrl}
          copied={copied}
          hasAdminWhatsApp={hasAdminWhatsApp}
          adminContact={adminContact}
          contactAdminUrl={contactAdminUrl}
          onCopy={handleCopy}
          onExportExcel={async () => {
            setExportingExcel(true);
            try {
              if (personalOnly) {
                if (!selectedMember) {
                  onNotify('لا يوجد سجل مربوط لتصديره.');
                  return;
                }
                const { exportPersonalMemberToExcel } = await import('../utils/excel');
                exportPersonalMemberToExcel({
                  fund,
                  member: selectedMember,
                  payments: payments.filter((p) => p.memberId === selectedMember.id),
                  fromMonth: effectiveFrom,
                  toMonth: effectiveTo,
                  statusFilter: detailedStatusFilter,
                });
                onNotify('تم تصدير تقريرك الشخصي المفصل إلى Excel بنجاح.');
              } else {
                const { exportDetailedReportToExcel } = await import('../utils/excel');
                exportDetailedReportToExcel({
                  fund,
                  members,
                  payments,
                  fromMonth: effectiveFrom,
                  toMonth: effectiveTo,
                  memberFilterId: detailedMemberFilterId,
                  statusFilter: detailedStatusFilter,
                  searchQuery: detailedSearchQuery,
                });
                onNotify('تم تصدير التقرير المفصل إلى Excel بنجاح.');
              }
            } catch {
              onNotify('تعذّر تصدير ملف Excel. يرجى المحاولة مجدداً.');
            } finally {
              setExportingExcel(false);
            }
          }}
        />
      ) : (
      /* Main Report Grid: Left Print-Ready Table / Right WhatsApp Share Panel */
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden print-container">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-lg font-bold font-display text-slate-900">
              {effectiveMode === 'individual' && selectedMember
                ? personalOnly
                  ? `تقريري الشخصي — ${selectedMember.name}`
                  : `تقرير فردي — ${selectedMember.name}`
                : `تقرير ${fund.fundName}`}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {effectiveFrom === effectiveTo
                ? `شهر ${formatMonthArabic(effectiveFrom)}`
                : `الفترة من ${formatMonthArabic(effectiveFrom)} إلى ${formatMonthArabic(effectiveTo)}`}
              {` · ${rangeMonths.length} ${rangeMonths.length === 1 ? 'شهر' : 'أشهر'}`}
            </p>
          </div>

          {/* Report Totals Strip */}
          <div className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200 bg-slate-50">
            <div className="p-3.5 text-center">
              <p className="text-xs text-slate-500">المطلوب</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                {formatAmount(totals.expected, fund.currency)}
              </p>
            </div>
            <div className="p-3.5 text-center">
              <p className="text-xs text-slate-500">المحصّل ({totals.rate}%)</p>
              <p className="text-base font-bold font-mono tabular-nums text-emerald-700 mt-1" dir="ltr">
                {formatAmount(totals.paid, fund.currency)}
              </p>
            </div>
            <div className="p-3.5 text-center">
              <p className="text-xs text-slate-500">المتبقي</p>
              <p
                className={`text-base font-bold font-mono tabular-nums mt-1 ${
                  totals.remaining > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
                dir="ltr"
              >
                {formatAmount(totals.remaining, fund.currency)}
              </p>
            </div>
          </div>

          {/* Report Breakdown Table */}
          {effectiveMode === 'individual' ? (
            individualEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                {personalOnly
                  ? 'لا توجد اشتراكات مستحقة في سجلك خلال الفترة المحددة.'
                  : 'لا توجد اشتراكات مستحقة لهذا الفرد خلال الفترة المحددة.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-medium px-5 py-3">الشهر</th>
                      <th className="text-left font-medium px-4 py-3">المقرر</th>
                      <th className="text-left font-medium px-4 py-3">المدفوع</th>
                      <th className="text-right font-medium px-5 py-3">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {individualEntries.map((entry) => (
                      <tr key={entry.monthKey}>
                        <td className="px-5 py-3 font-medium text-slate-900">
                          <div>{formatMonthArabic(entry.monthKey)}</div>
                          {(entry.paidDate || entry.note) && (
                            <div className="text-xs text-slate-500 font-normal mt-0.5">
                              {[
                                entry.paidDate ? formatShortDateArabic(entry.paidDate) : '',
                                entry.note,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                          {formatAmount(entry.expectedAmount, fund.currency)}
                        </td>
                        <td className="px-4 py-3 text-left font-mono tabular-nums font-semibold text-slate-900" dir="ltr">
                          {formatAmount(entry.paidAmount, fund.currency)}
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
            )
          ) : groupMemberSummaries.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              لا توجد بيانات مستحقة خلال هذه الفترة.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-medium px-5 py-3">الفرد</th>
                    <th className="text-left font-medium px-3 py-3">المطلوب</th>
                    <th className="text-left font-medium px-3 py-3">المدفوع</th>
                    <th className="text-left font-medium px-5 py-3">المتبقي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {groupMemberSummaries.map((row) => (
                    <tr key={row.member.id}>
                      <td className="px-5 py-3">
                        <div className="font-semibold text-slate-900">{row.member.name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          التزام: {row.paidMonthsCount} من {row.monthsCount}{' '}
                          {row.monthsCount === 1 ? 'شهر' : 'أشهر'}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                        {formatAmount(row.expectedTotal, fund.currency)}
                      </td>
                      <td className="px-3 py-3 text-left font-mono tabular-nums font-semibold text-emerald-700" dir="ltr">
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

        {/* Right 5 cols: Admin/Supervisor WhatsApp Share OR Regular User Export + Contact Admin */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print">
          {canSendWhatsAppReports ? (
            <>
              <div>
                <h3 className="text-base font-bold font-display text-slate-900">
                  {effectiveMode === 'individual'
                    ? 'مشاركة التقرير الشخصي عبر واتساب'
                    : 'مشاركة التقرير عبر واتساب'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {effectiveMode === 'individual' && selectedMember
                    ? hasPersonalPhone
                      ? `سيتم توجيه التقرير مباشرة إلى رقم واتساب ${selectedMember.name}.`
                      : 'لا يوجد رقم واتساب مسجل لهذا الفرد — سيُفتح واتساب لاختيار جهة الاتصال.'
                    : 'معاينة فورية للنص المنسق الجاهز للإرسال إلى مجموعة العائلة على واتساب.'}
                </p>
              </div>

              {effectiveMode !== 'individual' && !personalOnly && (
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includePaidList}
                      onChange={(e) => setIncludePaidList(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>إظهار قائمة المسددين</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeUnpaidList}
                      onChange={(e) => setIncludeUnpaidList(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>إظهار المتبقي عليهم</span>
                  </label>
                </div>
              )}

              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-4 text-slate-800 max-h-80 overflow-y-auto">
                {whatsappText}
              </pre>
            </>
          ) : (
            <div>
              <h3 className="text-base font-bold font-display text-slate-900">
                تصدير التقرير والتواصل مع المدير
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                يمكنك طباعة تقريرك أو تصدير سجلك إلى Excel، أو مراسلة مدير الصندوق مباشرة عبر واتساب لأي استفسار.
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
                  <span>
                    {effectiveMode === 'individual' && hasPersonalPhone
                      ? 'إرسال شخصي عبر واتساب'
                      : 'مشاركة التقرير عبر واتساب'}
                  </span>
                </a>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="min-h-[44px] px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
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
                disabled={exportingExcel || (personalOnly && !selectedMember)}
                onClick={async () => {
                  setExportingExcel(true);
                  try {
                    if (personalOnly || (effectiveMode === 'individual' && selectedMember)) {
                      if (!selectedMember) {
                        onNotify('لا يوجد سجل مربوط لتصديره.');
                        return;
                      }
                      const { exportPersonalMemberToExcel } = await import('../utils/excel');
                      exportPersonalMemberToExcel({
                        fund,
                        member: selectedMember,
                        payments: payments.filter((p) => p.memberId === selectedMember.id),
                        fromMonth: effectiveFrom,
                        toMonth: effectiveTo,
                      });
                      onNotify(
                        personalOnly
                          ? 'تم تصدير سجلك الشخصي إلى Excel بنجاح.'
                          : `تم تصدير سجل ${selectedMember.name} إلى Excel بنجاح.`
                      );
                    } else {
                      const { exportFundToExcel } = await import('../utils/excel');
                      exportFundToExcel({
                        fund,
                        members,
                        payments,
                        activityLogs,
                        monthFilter: effectiveMode === 'monthly' ? singleMonth : undefined,
                      });
                      onNotify('تم تصدير ملف Excel بنجاح.');
                    }
                  } catch {
                    onNotify('تعذّر تصدير ملف Excel. يرجى المحاولة مجدداً.');
                  } finally {
                    setExportingExcel(false);
                  }
                }}
                className="w-full min-h-[44px] px-4 bg-teal-50 hover:bg-teal-100 disabled:opacity-60 border border-teal-200 text-teal-900 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4 shrink-0" />
                <span>
                  {exportingExcel
                    ? 'جارٍ تجهيز ملف Excel...'
                    : personalOnly
                      ? 'تصدير سجلي الشخصي إلى Excel (.xls)'
                      : effectiveMode === 'individual' && selectedMember
                        ? `تصدير سجل ${selectedMember.name} إلى Excel (.xls)`
                        : effectiveMode === 'monthly'
                          ? `تصدير شهر ${formatMonthArabic(singleMonth)} إلى Excel (.xls)`
                          : 'تصدير السجل الكامل إلى Excel (.xls)'}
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

                <div className="pt-3 border-t border-slate-200 space-y-2">
                  {hasAdminWhatsApp && adminContact ? (
                    <>
                      <a
                        href={contactAdminUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full min-h-[46px] px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <MessageCircle className="w-4 h-4 shrink-0" />
                        <span>مراسلة مدير الصندوق عبر واتساب</span>
                      </a>
                      <p className="text-[11px] text-slate-500 text-center">
                        المدير: {adminContact.adminName}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500 text-center py-2">
                      رقم واتساب مدير الصندوق غير متوفر حالياً.
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
