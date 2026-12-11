import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileBarChart2,
  FileSpreadsheet,
  MessageCircle,
  Moon,
  Search,
  X,
} from 'lucide-react';
import { FamilyMember, FIELD_LIMITS, PaymentStatus, RamadanPayment, UserFund } from '../types';
import {
  formatAmount,
  formatRamadanYearArabic,
  formatShortDateArabic,
  getCurrentRamadanYear,
  getStatusLabelArabic,
  getTodayIsoDate,
  isMemberApplicableForRamadanYear,
  RAMADAN_DEFAULT_AMOUNT,
  RAMADAN_FUND_NAME,
  ResolvedRamadanEntry,
  resolveMemberRamadanEntry,
  sanitizePhoneForWhatsApp,
} from '../utils/format';
import {
  buildRamadanGroupUnpaidReminderMessage,
  buildRamadanPersonalReminderMessage,
  getWhatsAppUrl,
} from '../utils/whatsapp';
import { ManagementRoleBadge, ManagementRoleKey } from './ManagementEnrollmentBanner';

interface RamadanFundViewProps {
  fund: UserFund;
  members: FamilyMember[];
  ramadanPayments: RamadanPayment[];
  selectedYear: number;
  loading: boolean;
  canRecordPayments: boolean;
  canSendReminders: boolean;
  canExportExcel: boolean;
  isPersonalScopeOnly?: boolean;
  memberRoleMap?: Record<string, ManagementRoleKey>;
  onChangeYear: (year: number) => void;
  onQuickMarkPaid: (entry: ResolvedRamadanEntry) => Promise<void>;
  onSaveRamadanPayment: (data: {
    memberId: string;
    ramadanYear: number;
    expectedAmount: number;
    paidAmount: number;
    paidDate: string;
    note: string;
  }) => Promise<void>;
  onOpenRamadanReport?: () => void;
  onNotify: (msg: string) => void;
}

type StatusFilter = 'all' | PaymentStatus;

export const RamadanFundView: React.FC<RamadanFundViewProps> = ({
  fund,
  members,
  ramadanPayments,
  selectedYear,
  loading,
  canRecordPayments,
  canSendReminders,
  canExportExcel,
  isPersonalScopeOnly = false,
  memberRoleMap = {},
  onChangeYear,
  onQuickMarkPaid,
  onSaveRamadanPayment,
  onOpenRamadanReport,
  onNotify,
}) => {
  const currentYear = getCurrentRamadanYear();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);

  // Payment editor modal state
  const [editingEntry, setEditingEntry] = useState<ResolvedRamadanEntry | null>(null);
  const [editExpectedAmount, setEditExpectedAmount] = useState<string>(String(RAMADAN_DEFAULT_AMOUNT));
  const [editPaidAmount, setEditPaidAmount] = useState<string>(String(RAMADAN_DEFAULT_AMOUNT));
  const [editPaidDate, setEditPaidDate] = useState<string>(getTodayIsoDate());
  const [editNote, setEditNote] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const yearOptions = useMemo(() => {
    const years = new Set<number>();
    for (let y = Math.min(2024, currentYear - 2); y <= currentYear + 3; y += 1) {
      years.add(y);
    }
    years.add(selectedYear);
    ramadanPayments.forEach((p) => {
      if (Number.isInteger(p.ramadanYear)) years.add(p.ramadanYear);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [currentYear, selectedYear, ramadanPayments]);

  const paymentMapForYear = useMemo(() => {
    const map = new Map<string, RamadanPayment>();
    ramadanPayments.forEach((p) => {
      if (p.ramadanYear === selectedYear) {
        map.set(p.memberId, p);
      }
    });
    return map;
  }, [ramadanPayments, selectedYear]);

  const yearEntries = useMemo(() => {
    return members
      .filter((m) =>
        isMemberApplicableForRamadanYear(m, selectedYear, paymentMapForYear.get(m.id))
      )
      .map((m) => resolveMemberRamadanEntry(m, selectedYear, paymentMapForYear.get(m.id)));
  }, [members, selectedYear, paymentMapForYear]);

  const stats = useMemo(() => {
    const totalExpected = yearEntries.reduce((s, e) => s + e.expectedAmount, 0);
    const totalPaid = yearEntries.reduce((s, e) => s + e.paidAmount, 0);
    const totalRemaining = yearEntries.reduce((s, e) => s + e.remainingAmount, 0);
    const paidCount = yearEntries.filter((e) => e.status === 'paid').length;
    const partialCount = yearEntries.filter((e) => e.status === 'partial').length;
    const unpaidCount = yearEntries.filter((e) => e.status === 'unpaid').length;
    const rate =
      totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;
    return {
      totalExpected,
      totalPaid,
      totalRemaining,
      paidCount,
      partialCount,
      unpaidCount,
      totalCount: yearEntries.length,
      rate,
    };
  }, [yearEntries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return yearEntries.filter((entry) => {
      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
      if (!q) return true;
      return (
        entry.member.name.toLowerCase().includes(q) ||
        entry.member.relation.toLowerCase().includes(q) ||
        entry.member.phone.includes(q) ||
        entry.note.toLowerCase().includes(q)
      );
    });
  }, [yearEntries, searchQuery, statusFilter]);

  const unpaidEntriesCount = useMemo(
    () => yearEntries.filter((e) => e.remainingAmount > 0).length,
    [yearEntries]
  );

  const groupReminderUrl = useMemo(() => {
    if (!canSendReminders || unpaidEntriesCount === 0) return '';
    const msg = buildRamadanGroupUnpaidReminderMessage({
      ramadanYear: selectedYear,
      entries: yearEntries,
      currency: fund.currency,
    });
    return getWhatsAppUrl(msg);
  }, [canSendReminders, unpaidEntriesCount, selectedYear, yearEntries, fund.currency]);

  const personalHistory = useMemo(() => {
    if (!isPersonalScopeOnly || members.length === 0) return [];
    const ownId = members[0].id;
    return [...ramadanPayments]
      .filter((p) => p.memberId === ownId)
      .sort((a, b) => b.ramadanYear - a.ramadanYear);
  }, [isPersonalScopeOnly, members, ramadanPayments]);

  const openEditor = (entry: ResolvedRamadanEntry) => {
    setEditingEntry(entry);
    setEditExpectedAmount(String(entry.expectedAmount));
    setEditPaidAmount(
      String(entry.paidAmount > 0 ? entry.paidAmount : entry.expectedAmount)
    );
    setEditPaidDate(entry.paidDate || getTodayIsoDate());
    setEditNote(entry.note || '');
    setEditError(null);
  };

  const handleQuickPay = async (entry: ResolvedRamadanEntry) => {
    setBusyMemberId(entry.member.id);
    try {
      await onQuickMarkPaid(entry);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تسجيل الدفع.');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    setEditError(null);

    const parsedExpected = Number(editExpectedAmount);
    const parsedPaid = Number(editPaidAmount);
    if (!Number.isFinite(parsedExpected) || parsedExpected < 0 || parsedExpected > 100000) {
      setEditError('يرجى إدخال مبلغ مقرر صحيح.');
      return;
    }
    if (!Number.isFinite(parsedPaid) || parsedPaid < 0 || parsedPaid > 100000) {
      setEditError('يرجى إدخال مبلغ مدفوع صحيح (0 أو أكثر).');
      return;
    }

    setSavingEdit(true);
    try {
      await onSaveRamadanPayment({
        memberId: editingEntry.member.id,
        ramadanYear: editingEntry.ramadanYear,
        expectedAmount: Math.round(parsedExpected * 1000) / 1000,
        paidAmount: Math.round(parsedPaid * 1000) / 1000,
        paidDate: parsedPaid > 0 ? editPaidDate || getTodayIsoDate() : '',
        note: editNote.trim(),
      });
      setEditingEntry(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'تعذّر حفظ دفعة شهر رمضان.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      const { exportRamadanReportToExcel } = await import('../utils/excel');
      exportRamadanReportToExcel({
        fund,
        members,
        ramadanPayments,
        ramadanYear: selectedYear,
        statusFilter,
        searchQuery,
      });
      onNotify(`تم تصدير كشف ${RAMADAN_FUND_NAME} (${selectedYear}) إلى Excel بنجاح.`);
    } catch {
      onNotify('تعذّر تصدير ملف Excel. يرجى المحاولة مجدداً.');
    } finally {
      setExportingExcel(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-16 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-16 border-b border-slate-100 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Ramadan Fund Season Banner & Year Navigator */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
              <Moon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold font-display text-slate-900">
                {RAMADAN_FUND_NAME}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                مساهمة سنوية ثابتة بقيمة{' '}
                <strong className="font-mono text-amber-800" dir="ltr">
                  {formatAmount(RAMADAN_DEFAULT_AMOUNT, fund.currency)}
                </strong>{' '}
                لجميع المشتركين خلال شهر رمضان المبارك (مستقل عن الاشتراك الشهري).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenRamadanReport && !isPersonalScopeOnly && (
              <button
                type="button"
                onClick={onOpenRamadanReport}
                className="h-10 px-3.5 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <FileBarChart2 className="w-4 h-4" />
                <span>تقرير شهر رمضان</span>
              </button>
            )}
            {canExportExcel && yearEntries.length > 0 && (
              <button
                type="button"
                disabled={exportingExcel}
                onClick={() => void handleExportExcel()}
                className="h-10 px-3.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                <span>{exportingExcel ? 'جارٍ التصدير...' : 'تصدير Excel'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Year Switcher Bar */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeYear(Math.max(2020, selectedYear - 1))}
              aria-label="السنة السابقة"
              className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <div className="px-2 text-center min-w-[165px]">
              <div className="text-sm sm:text-base font-bold font-display text-slate-900">
                {formatRamadanYearArabic(selectedYear)}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onChangeYear(Math.min(2099, selectedYear + 1))}
              aria-label="السنة التالية"
              className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {selectedYear !== currentYear && (
              <button
                type="button"
                onClick={() => onChangeYear(currentYear)}
                className="h-10 px-3 text-xs font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                رمضان الحالي ({currentYear})
              </button>
            )}
            <select
              aria-label="اختيار سنة رمضان"
              value={selectedYear}
              onChange={(e) => onChangeYear(Number(e.target.value))}
              className="h-10 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 bg-white focus:outline-none focus:border-teal-700"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {formatRamadanYearArabic(y)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 4-Column Flat KPI Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-x-reverse divide-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500">إجمالي المطلوب</p>
          <p
            className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5"
            dir="ltr"
          >
            {formatAmount(stats.totalExpected, fund.currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {stats.totalCount} {stats.totalCount === 1 ? 'مشترك' : 'مشتركين'} ×{' '}
            <span className="font-mono" dir="ltr">
              {formatAmount(RAMADAN_DEFAULT_AMOUNT, fund.currency)}
            </span>
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-slate-500">إجمالي المحصّل</p>
            <span className="text-xs font-mono font-semibold tabular-nums text-emerald-700">
              {stats.rate}%
            </span>
          </div>
          <p
            className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5"
            dir="ltr"
          >
            {formatAmount(stats.totalPaid, fund.currency)}
          </p>
          <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2.5 overflow-hidden">
            <div
              className="h-full bg-amber-600 rounded-full transition-all duration-300"
              style={{ width: `${stats.rate}%` }}
            />
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500">المتبقي للتحصيل</p>
          <p
            className={`text-xl sm:text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              stats.totalRemaining > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
            dir="ltr"
          >
            {formatAmount(stats.totalRemaining, fund.currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {unpaidEntriesCount > 0
              ? `${unpaidEntriesCount} لم يُكملوا السداد بعد`
              : 'مكتمل التحصيل بالكامل'}
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500">حالة الالتزام</p>
          <div className="mt-2 space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-emerald-700 font-medium">مدفوع بالكامل</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {stats.paidCount}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-amber-700 font-medium">دفع جزئي</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {stats.partialCount}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-red-700 font-medium">لم يدفع</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {stats.unpaidCount}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Filters & Group Reminder Strip */}
      {!isPersonalScopeOnly && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث بالاسم أو صلة القرابة أو رقم الهاتف..."
                className="w-full h-10 pr-10 pl-3 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
              {(
                [
                  { id: 'all', label: `الكل (${stats.totalCount})` },
                  { id: 'paid', label: `مدفوع (${stats.paidCount})` },
                  { id: 'partial', label: `جزئي (${stats.partialCount})` },
                  { id: 'unpaid', label: `لم يدفع (${stats.unpaidCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {canSendReminders && unpaidEntriesCount > 0 && (
            <a
              href={groupReminderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-3.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <MessageCircle className="w-4 h-4" />
              <span>تذكير جماعي لرمضان ({unpaidEntriesCount})</span>
            </a>
          )}
        </div>
      )}

      {/* Subscribers Ledger (Desktop Table + Mobile Cards) */}
      {filteredEntries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-12 text-center space-y-2">
          <h3 className="text-base font-bold font-display text-slate-900">
            {members.length === 0
              ? 'لا يوجد مشتركون مسجلون بعد'
              : 'لا توجد نتائج مطابقة للبحث أو التصفية'}
          </h3>
          <p className="text-xs sm:text-sm text-slate-500">
            {members.length === 0
              ? isPersonalScopeOnly
                ? 'لم يتم ربط حسابك بسجل عائلي بعد.'
                : 'أضف أفراد العائلة أولاً لتظهر مساهمات صندوق الجمع لشهر رمضان تلقائياً.'
              : 'جرّب تغيير حالة التصفية أو مسح عبارة البحث.'}
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-5 py-3.5">المشترك</th>
                  <th className="text-left font-medium px-4 py-3.5">المقرر</th>
                  <th className="text-left font-medium px-4 py-3.5">المدفوع</th>
                  <th className="text-left font-medium px-4 py-3.5">المتبقي</th>
                  <th className="text-right font-medium px-4 py-3.5">الحالة</th>
                  <th className="text-left font-medium px-5 py-3.5">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEntries.map((entry) => {
                  const isBusy = busyMemberId === entry.member.id;
                  const personalMsg = buildRamadanPersonalReminderMessage({
                    memberName: entry.member.name,
                    ramadanYear: selectedYear,
                    expectedAmount: entry.expectedAmount,
                    paidAmount: entry.paidAmount,
                    currency: fund.currency,
                  });
                  const hasPhone = sanitizePhoneForWhatsApp(entry.member.phone).length >= 7;
                  const personalWaUrl = getWhatsAppUrl(personalMsg, entry.member.phone);

                  return (
                    <tr key={entry.member.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{entry.member.name}</span>
                          <ManagementRoleBadge role={memberRoleMap[entry.member.id]} />
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                          {entry.member.relation && <span>{entry.member.relation}</span>}
                          {entry.paidDate && (
                            <span>· تاريخ الدفع: {formatShortDateArabic(entry.paidDate)}</span>
                          )}
                          {entry.note && <span>· {entry.note}</span>}
                        </div>
                      </td>

                      <td
                        className="px-4 py-3.5 text-left font-mono tabular-nums text-slate-700"
                        dir="ltr"
                      >
                        {formatAmount(entry.expectedAmount, fund.currency)}
                      </td>

                      <td
                        className="px-4 py-3.5 text-left font-mono tabular-nums font-semibold text-emerald-700"
                        dir="ltr"
                      >
                        {formatAmount(entry.paidAmount, fund.currency)}
                      </td>

                      <td
                        className={`px-4 py-3.5 text-left font-mono tabular-nums font-semibold ${
                          entry.remainingAmount > 0 ? 'text-red-700' : 'text-slate-400'
                        }`}
                        dir="ltr"
                      >
                        {formatAmount(entry.remainingAmount, fund.currency)}
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        <span
                          className={`inline-flex items-center text-xs font-semibold ${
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

                      <td className="px-5 py-3.5">
                        <div className="flex items-center justify-end gap-1.5">
                          {canRecordPayments && entry.status !== 'paid' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickPay(entry)}
                              className="h-9 px-3 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>
                                {isBusy
                                  ? 'جارٍ التسجيل...'
                                  : `دفع (${formatAmount(entry.expectedAmount, fund.currency)})`}
                              </span>
                            </button>
                          )}

                          {canRecordPayments && (
                            <button
                              type="button"
                              onClick={() => openEditor(entry)}
                              className="h-9 px-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{entry.paidAmount > 0 ? 'تعديل' : 'جزئي'}</span>
                            </button>
                          )}

                          {canSendReminders && entry.remainingAmount > 0 && (
                            <a
                              href={personalWaUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={
                                hasPhone
                                  ? `إرسال تذكير واتساب إلى ${entry.member.name}`
                                  : 'فتح واتساب لإرسال التذكير'
                              }
                              className="h-9 w-9 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 rounded-lg inline-flex items-center justify-center transition-colors shrink-0"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="md:hidden divide-y divide-slate-100">
            {filteredEntries.map((entry) => {
              const isBusy = busyMemberId === entry.member.id;
              const personalMsg = buildRamadanPersonalReminderMessage({
                memberName: entry.member.name,
                ramadanYear: selectedYear,
                expectedAmount: entry.expectedAmount,
                paidAmount: entry.paidAmount,
                currency: fund.currency,
              });
              const personalWaUrl = getWhatsAppUrl(personalMsg, entry.member.phone);

              return (
                <div key={entry.member.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900 text-sm">
                          {entry.member.name}
                        </span>
                        <ManagementRoleBadge role={memberRoleMap[entry.member.id]} />
                      </div>
                      {(entry.member.relation || entry.paidDate) && (
                        <p className="text-xs text-slate-500 mt-0.5">
                          {[
                            entry.member.relation,
                            entry.paidDate ? `دُفع في ${formatShortDateArabic(entry.paidDate)}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      {entry.note && (
                        <p className="text-xs text-slate-500 mt-0.5">{entry.note}</p>
                      )}
                    </div>

                    <span
                      className={`text-xs font-bold shrink-0 ${
                        entry.status === 'paid'
                          ? 'text-emerald-700'
                          : entry.status === 'partial'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {getStatusLabelArabic(entry.status)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-slate-50 rounded-lg p-2.5 text-center">
                    <div>
                      <div className="text-[11px] text-slate-500">المقرر</div>
                      <div className="text-xs font-mono font-semibold text-slate-800 mt-0.5" dir="ltr">
                        {formatAmount(entry.expectedAmount, fund.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">المدفوع</div>
                      <div
                        className="text-xs font-mono font-semibold text-emerald-700 mt-0.5"
                        dir="ltr"
                      >
                        {formatAmount(entry.paidAmount, fund.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">المتبقي</div>
                      <div
                        className={`text-xs font-mono font-semibold mt-0.5 ${
                          entry.remainingAmount > 0 ? 'text-red-700' : 'text-slate-400'
                        }`}
                        dir="ltr"
                      >
                        {formatAmount(entry.remainingAmount, fund.currency)}
                      </div>
                    </div>
                  </div>

                  {(canRecordPayments || (canSendReminders && entry.remainingAmount > 0)) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {canRecordPayments && entry.status !== 'paid' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleQuickPay(entry)}
                          className="flex-1 min-h-[40px] px-3 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Check className="w-4 h-4" />
                          <span>
                            {isBusy
                              ? 'جارٍ التسجيل...'
                              : `تسجيل دفع (${formatAmount(entry.expectedAmount, fund.currency)})`}
                          </span>
                        </button>
                      )}

                      {canRecordPayments && (
                        <button
                          type="button"
                          onClick={() => openEditor(entry)}
                          className="min-h-[40px] px-3 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>{entry.paidAmount > 0 ? 'تعديل' : 'دفع جزئي'}</span>
                        </button>
                      )}

                      {canSendReminders && entry.remainingAmount > 0 && (
                        <a
                          href={personalWaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] px-3 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5"
                        >
                          <MessageCircle className="w-4 h-4" />
                          <span>تذكير</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Personal History Across Years (for member role) */}
      {isPersonalScopeOnly && personalHistory.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-bold font-display text-slate-900">
              سجل مساهماتي في صندوق شهر رمضان للسنوات المسجلة
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-5 py-3">الموسم</th>
                  <th className="text-left font-medium px-4 py-3">المقرر</th>
                  <th className="text-left font-medium px-4 py-3">المدفوع</th>
                  <th className="text-right font-medium px-4 py-3">الحالة</th>
                  <th className="text-right font-medium px-5 py-3">تاريخ الدفع</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {personalHistory.map((p) => (
                  <tr key={p.id}>
                    <td className="px-5 py-3 font-medium text-slate-900">
                      {formatRamadanYearArabic(p.ramadanYear)}
                    </td>
                    <td className="px-4 py-3 text-left font-mono text-slate-600" dir="ltr">
                      {formatAmount(p.expectedAmount, fund.currency)}
                    </td>
                    <td
                      className="px-4 py-3 text-left font-mono font-semibold text-emerald-700"
                      dir="ltr"
                    >
                      {formatAmount(p.paidAmount, fund.currency)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`text-xs font-semibold ${
                          p.status === 'paid'
                            ? 'text-emerald-700'
                            : p.status === 'partial'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {getStatusLabelArabic(p.status)}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right text-xs text-slate-500">
                      {p.paidDate ? formatShortDateArabic(p.paidDate) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Ramadan Payment Editor Modal */}
      {editingEntry && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ramadan-payment-modal-title"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3
                  id="ramadan-payment-modal-title"
                  className="text-base font-bold font-display text-slate-900"
                >
                  تسجيل دفعة {RAMADAN_FUND_NAME}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingEntry.member.name} · {formatRamadanYearArabic(editingEntry.ramadanYear)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                aria-label="إغلاق"
                className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditor} className="p-5 space-y-4">
              {editError && (
                <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl p-3">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    المبلغ المقرر ({fund.currency})
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100000"
                    required
                    value={editExpectedAmount}
                    onChange={(e) => setEditExpectedAmount(e.target.value)}
                    dir="ltr"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    المبلغ المدفوع ({fund.currency})
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100000"
                    required
                    value={editPaidAmount}
                    onChange={(e) => setEditPaidAmount(e.target.value)}
                    dir="ltr"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              {/* Quick Amount Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">تعبئة سريعة:</span>
                {[
                  { label: `مدفوع بالكامل (${RAMADAN_DEFAULT_AMOUNT} ${fund.currency})`, val: RAMADAN_DEFAULT_AMOUNT },
                  { label: `نصف المبلغ (${RAMADAN_DEFAULT_AMOUNT / 2} ${fund.currency})`, val: RAMADAN_DEFAULT_AMOUNT / 2 },
                  { label: 'غير مدفوع (0)', val: 0 },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setEditPaidAmount(String(opt.val))}
                    className="px-2.5 py-1 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors cursor-pointer"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  تاريخ الدفع
                </label>
                <input
                  type="date"
                  value={editPaidDate}
                  onChange={(e) => setEditPaidDate(e.target.value)}
                  dir="ltr"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  ملاحظة (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.NOTE_MAX}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="مثال: تحويل بنفت، دفع نقدي..."
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-teal-700"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="h-10 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="h-10 px-5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {savingEdit ? 'جارٍ الحفظ...' : 'حفظ الدفعة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
