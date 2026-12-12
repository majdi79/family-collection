import React, { useMemo, useState } from 'react';
import {
  CalendarPlus,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  FileBarChart2,
  FileCheck2,
  FileSpreadsheet,
  MessageCircle,
  Moon,
  Printer,
  Search,
  SlidersHorizontal,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  FamilyMember,
  FIELD_LIMITS,
  PaymentReceiptSubmission,
  PaymentStatus,
  RamadanMemberSetting,
  RamadanPayment,
  UserFund,
} from '../types';
import {
  addMonths,
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  getAdvancePaymentSummary,
  getCurrentMonthKey,
  getStatusLabelArabic,
  getTodayIsoDate,
  isMemberApplicableForRamadanMonth,
  RAMADAN_DEFAULT_AMOUNT,
  RAMADAN_FUND_NAME,
  ResolvedRamadanEntry,
  resolveMemberRamadanConfig,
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
  ramadanSettings: RamadanMemberSetting[];
  selectedMonth: string;
  loading: boolean;
  canRecordPayments: boolean;
  canSendReminders: boolean;
  canExportExcel: boolean;
  isPersonalScopeOnly?: boolean;
  memberRoleMap?: Record<string, ManagementRoleKey>;
  onChangeMonth: (monthKey: string) => void;
  onQuickMarkPaid: (entry: ResolvedRamadanEntry) => Promise<void>;
  onSaveRamadanPayment: (data: {
    memberId: string;
    monthKey: string;
    expectedAmount: number;
    paidAmount: number;
    paidDate: string;
    note: string;
    updateMemberDefaultAmount?: boolean;
  }) => Promise<void>;
  onSaveRamadanSettings: (
    settings: { memberId: string; isEnrolled: boolean; monthlyAmount: number }[]
  ) => Promise<void>;
  onOpenRamadanReport?: () => void;
  onOpenRemainingReport?: () => void;
  onOpenAdvancePayment?: (memberId?: string) => void;
  onOpenUploadReceipt?: (monthKey?: string) => void;
  onOpenReviewReceipts?: (submissionId?: string | null) => void;
  ownMemberId?: string | null;
  receiptSubmissions?: PaymentReceiptSubmission[];
  onNotify: (msg: string) => void;
}

type StatusFilter = 'all' | PaymentStatus;

interface DraftMemberConfig {
  isEnrolled: boolean;
  monthlyAmount: string;
}

export const RamadanFundView: React.FC<RamadanFundViewProps> = ({
  fund,
  members,
  ramadanPayments,
  ramadanSettings,
  selectedMonth,
  loading,
  canRecordPayments,
  canSendReminders,
  canExportExcel,
  isPersonalScopeOnly = false,
  memberRoleMap = {},
  onChangeMonth,
  onQuickMarkPaid,
  onSaveRamadanPayment,
  onSaveRamadanSettings,
  onOpenRamadanReport,
  onOpenRemainingReport,
  onOpenAdvancePayment,
  onOpenUploadReceipt,
  onOpenReviewReceipts,
  ownMemberId = null,
  receiptSubmissions = [],
  onNotify,
}) => {
  const currentMonth = getCurrentMonthKey();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);

  const ramadanReceipts = useMemo(
    () => receiptSubmissions.filter((s) => s.fundType === 'ramadan'),
    [receiptSubmissions]
  );

  const pendingRamadanReceiptsCount = useMemo(
    () => ramadanReceipts.filter((s) => s.status === 'pending').length,
    [ramadanReceipts]
  );

  const monthReceiptByMember = useMemo(() => {
    const map = new Map<string, PaymentReceiptSubmission>();
    ramadanReceipts.forEach((s) => {
      if (s.monthKey !== selectedMonth) return;
      const existing = map.get(s.memberId);
      if (!existing) {
        map.set(s.memberId, s);
      } else if (existing.status !== 'pending' && s.status === 'pending') {
        map.set(s.memberId, s);
      }
    });
    return map;
  }, [ramadanReceipts, selectedMonth]);

  // Payment editor modal state
  const [editingEntry, setEditingEntry] = useState<ResolvedRamadanEntry | null>(null);
  const [editExpectedAmount, setEditExpectedAmount] = useState<string>(
    String(RAMADAN_DEFAULT_AMOUNT)
  );
  const [editPaidAmount, setEditPaidAmount] = useState<string>(String(RAMADAN_DEFAULT_AMOUNT));
  const [editPaidDate, setEditPaidDate] = useState<string>(getTodayIsoDate());
  const [editNote, setEditNote] = useState<string>('');
  const [updateDefaultAmount, setUpdateDefaultAmount] = useState<boolean>(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Subscribers & Monthly Amounts Manager Modal state
  const [subscribersModalOpen, setSubscribersModalOpen] = useState(false);
  const [subscribersSearch, setSubscribersSearch] = useState('');
  const [draftConfigs, setDraftConfigs] = useState<Record<string, DraftMemberConfig>>({});
  const [savingConfigs, setSavingConfigs] = useState(false);
  const [configsError, setConfigsError] = useState<string | null>(null);

  const settingByMember = useMemo(() => {
    const map = new Map<string, RamadanMemberSetting>();
    ramadanSettings.forEach((s) => map.set(s.memberId, s));
    return map;
  }, [ramadanSettings]);

  const paymentMapForMonth = useMemo(() => {
    const map = new Map<string, RamadanPayment>();
    ramadanPayments.forEach((p) => {
      if (p.monthKey === selectedMonth) {
        map.set(p.memberId, p);
      }
    });
    return map;
  }, [ramadanPayments, selectedMonth]);

  const enrolledMembersCount = useMemo(() => {
    return members.filter((m) => resolveMemberRamadanConfig(m, settingByMember.get(m.id)).isEnrolled)
      .length;
  }, [members, settingByMember]);

  const monthEntries = useMemo(() => {
    return members
      .filter((m) =>
        isMemberApplicableForRamadanMonth(
          m,
          selectedMonth,
          settingByMember.get(m.id),
          paymentMapForMonth.get(m.id)
        )
      )
      .map((m) =>
        resolveMemberRamadanEntry(
          m,
          selectedMonth,
          settingByMember.get(m.id),
          paymentMapForMonth.get(m.id)
        )
      );
  }, [members, selectedMonth, settingByMember, paymentMapForMonth]);

  const stats = useMemo(() => {
    const totalExpected = monthEntries.reduce((s, e) => s + e.expectedAmount, 0);
    const totalPaid = monthEntries.reduce((s, e) => s + e.paidAmount, 0);
    const totalRemaining = monthEntries.reduce((s, e) => s + e.remainingAmount, 0);
    const paidCount = monthEntries.filter((e) => e.status === 'paid').length;
    const partialCount = monthEntries.filter((e) => e.status === 'partial').length;
    const unpaidCount = monthEntries.filter((e) => e.status === 'unpaid').length;
    const rate =
      totalExpected > 0 ? Math.min(100, Math.round((totalPaid / totalExpected) * 100)) : 0;
    return {
      totalExpected,
      totalPaid,
      totalRemaining,
      paidCount,
      partialCount,
      unpaidCount,
      totalCount: monthEntries.length,
      rate,
    };
  }, [monthEntries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return monthEntries.filter((entry) => {
      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
      if (!q) return true;
      return (
        entry.member.name.toLowerCase().includes(q) ||
        entry.member.relation.toLowerCase().includes(q) ||
        entry.member.phone.includes(q) ||
        entry.note.toLowerCase().includes(q)
      );
    });
  }, [monthEntries, searchQuery, statusFilter]);

  const unpaidEntriesCount = useMemo(
    () => monthEntries.filter((e) => e.remainingAmount > 0).length,
    [monthEntries]
  );

  const groupReminderUrl = useMemo(() => {
    if (!canSendReminders || unpaidEntriesCount === 0) return '';
    const msg = buildRamadanGroupUnpaidReminderMessage({
      monthKey: selectedMonth,
      entries: monthEntries,
      currency: fund.currency,
    });
    return getWhatsAppUrl(msg);
  }, [canSendReminders, unpaidEntriesCount, selectedMonth, monthEntries, fund.currency]);

  const personalMemberConfig = useMemo(() => {
    if (!isPersonalScopeOnly || members.length === 0) return null;
    const m = members[0];
    return resolveMemberRamadanConfig(m, settingByMember.get(m.id));
  }, [isPersonalScopeOnly, members, settingByMember]);

  const personalHistory = useMemo(() => {
    if (!isPersonalScopeOnly || members.length === 0) return [];
    const ownId = members[0].id;
    return [...ramadanPayments]
      .filter((p) => p.memberId === ownId)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }, [isPersonalScopeOnly, members, ramadanPayments]);

  // Open Subscribers & Custom Amounts Modal
  const openSubscribersModal = () => {
    const initial: Record<string, DraftMemberConfig> = {};
    members.forEach((m) => {
      const cfg = resolveMemberRamadanConfig(m, settingByMember.get(m.id));
      initial[m.id] = {
        isEnrolled: cfg.isEnrolled,
        monthlyAmount: String(cfg.monthlyAmount),
      };
    });
    setDraftConfigs(initial);
    setSubscribersSearch('');
    setConfigsError(null);
    setSubscribersModalOpen(true);
  };

  const filteredModalMembers = useMemo(() => {
    const q = subscribersSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.relation.toLowerCase().includes(q) ||
        m.phone.includes(q)
    );
  }, [members, subscribersSearch]);

  const draftSummary = useMemo(() => {
    let selectedCount = 0;
    let totalMonthly = 0;
    members.forEach((m) => {
      const draft = draftConfigs[m.id];
      if (draft?.isEnrolled) {
        selectedCount += 1;
        const n = Number(draft.monthlyAmount);
        if (Number.isFinite(n) && n > 0) totalMonthly += n;
      }
    });
    return {
      selectedCount,
      totalMonthly: Math.round(totalMonthly * 1000) / 1000,
    };
  }, [members, draftConfigs]);

  const handleSaveSubscribersModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfigsError(null);

    const changed: { memberId: string; isEnrolled: boolean; monthlyAmount: number }[] = [];
    for (const m of members) {
      const draft = draftConfigs[m.id];
      if (!draft) continue;
      const parsedAmount = Number(draft.monthlyAmount);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || parsedAmount > 1000000) {
        setConfigsError(`يرجى إدخال مبلغ شهري صالح للمشترك «${m.name}».`);
        return;
      }
      const rounded = Math.round(parsedAmount * 1000) / 1000;
      const current = resolveMemberRamadanConfig(m, settingByMember.get(m.id));
      const hasExplicitSetting = settingByMember.has(m.id);
      if (
        !hasExplicitSetting ||
        current.isEnrolled !== draft.isEnrolled ||
        current.monthlyAmount !== rounded
      ) {
        changed.push({
          memberId: m.id,
          isEnrolled: draft.isEnrolled,
          monthlyAmount: rounded,
        });
      }
    }

    if (changed.length === 0) {
      setSubscribersModalOpen(false);
      onNotify('لم يتم إجراء تغييرات جديدة.');
      return;
    }

    setSavingConfigs(true);
    try {
      await onSaveRamadanSettings(changed);
      setSubscribersModalOpen(false);
    } catch (err) {
      setConfigsError(
        err instanceof Error ? err.message : 'تعذّر حفظ إعدادات مشتركي شهر رمضان.'
      );
    } finally {
      setSavingConfigs(false);
    }
  };

  const openEditor = (entry: ResolvedRamadanEntry) => {
    setEditingEntry(entry);
    setEditExpectedAmount(String(entry.expectedAmount));
    setEditPaidAmount(String(entry.paidAmount > 0 ? entry.paidAmount : entry.expectedAmount));
    setEditPaidDate(entry.paidDate || getTodayIsoDate());
    setEditNote(entry.note || '');
    setUpdateDefaultAmount(false);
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
    if (!Number.isFinite(parsedExpected) || parsedExpected < 0 || parsedExpected > 1000000) {
      setEditError('يرجى إدخال مبلغ مقرر صحيح.');
      return;
    }
    if (!Number.isFinite(parsedPaid) || parsedPaid < 0 || parsedPaid > 1000000) {
      setEditError('يرجى إدخال مبلغ مدفوع صحيح (0 أو أكثر).');
      return;
    }

    const roundedExpected = Math.round(parsedExpected * 1000) / 1000;
    const roundedPaid = Math.round(parsedPaid * 1000) / 1000;

    setSavingEdit(true);
    try {
      await onSaveRamadanPayment({
        memberId: editingEntry.member.id,
        monthKey: editingEntry.monthKey,
        expectedAmount: roundedExpected,
        paidAmount: roundedPaid,
        paidDate: roundedPaid > 0 ? editPaidDate || getTodayIsoDate() : '',
        note: editNote.trim(),
        updateMemberDefaultAmount: updateDefaultAmount,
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
        ramadanSettings,
        fromMonth: selectedMonth,
        toMonth: selectedMonth,
        statusFilter,
        searchQuery,
      });
      onNotify(
        `تم تصدير كشف ${RAMADAN_FUND_NAME} لشهر ${formatMonthArabic(selectedMonth)} إلى Excel بنجاح.`
      );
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

  const printedAtLabel = formatShortDateArabic(getTodayIsoDate());

  return (
    <div className="space-y-6">
      {/* Official Print-Only Report Header */}
      <div className="print-only border-b-2 border-slate-300 pb-4 mb-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/logo.png"
              alt="شعار صندوق العائلة"
              className="w-12 h-12 rounded-lg object-contain shrink-0"
            />
            <div>
              <p className="text-xs font-semibold text-slate-600">{fund.fundName}</p>
              <h2 className="text-xl font-bold font-display text-slate-900 mt-0.5">
                تقرير {RAMADAN_FUND_NAME}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                الشهر: <strong className="text-slate-900">{formatMonthArabic(selectedMonth)}</strong>
                {statusFilter !== 'all' ? ` · الحالة: ${getStatusLabelArabic(statusFilter)}` : ''}
              </p>
            </div>
          </div>
          <div className="text-left text-xs text-slate-600 space-y-0.5 shrink-0">
            <div>
              تاريخ الطباعة: <strong className="text-slate-900">{printedAtLabel}</strong>
            </div>
            <div>
              عدد المشتركين: <strong className="font-mono text-slate-900">{stats.totalCount}</strong>
            </div>
            <div>
              نسبة التحصيل: <strong className="font-mono text-emerald-700">{stats.rate}%</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Ramadan Monthly Fund Banner & Month Navigator */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
              <Moon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold font-display text-slate-900">
                {RAMADAN_FUND_NAME}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                جمع شهري بقيمة{' '}
                <strong className="font-mono text-amber-800" dir="ltr">
                  {formatAmount(RAMADAN_DEFAULT_AMOUNT, fund.currency)}
                </strong>{' '}
                شهرياً لجميع المشتركين (مستقل عن الاشتراك الشهري)
                {!isPersonalScopeOnly && members.length > 0 && (
                  <>
                    {' '}
                    · المشتركون حالياً:{' '}
                    <strong className="text-slate-900">
                      {enrolledMembersCount} من {members.length}
                    </strong>
                  </>
                )}
                {isPersonalScopeOnly && personalMemberConfig && (
                  <>
                    {' '}
                    · حالتك:{' '}
                    <strong
                      className={
                        personalMemberConfig.isEnrolled ? 'text-emerald-700' : 'text-slate-600'
                      }
                    >
                      {personalMemberConfig.isEnrolled
                        ? `مشترك (${formatAmount(personalMemberConfig.monthlyAmount, fund.currency)} شهرياً)`
                        : 'غير مشترك في جمع شهر رمضان'}
                    </strong>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {ownMemberId && onOpenUploadReceipt && (
              <button
                type="button"
                onClick={() => onOpenUploadReceipt(selectedMonth)}
                className="h-10 px-3.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>رفع رصيد الدفع (صورة / PDF)</span>
              </button>
            )}
            {canRecordPayments && onOpenReviewReceipts && ramadanReceipts.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenReviewReceipts(null)}
                className={`h-10 px-3.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap border ${
                  pendingRamadanReceiptsCount > 0
                    ? 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-950'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                }`}
              >
                <FileCheck2 className="w-4 h-4 shrink-0 text-amber-700" />
                <span>أرصدة الدفع</span>
                {pendingRamadanReceiptsCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[11px] font-mono font-bold rounded-full bg-amber-600 text-white">
                    {pendingRamadanReceiptsCount}
                  </span>
                )}
              </button>
            )}
            {canRecordPayments && !isPersonalScopeOnly && members.length > 0 && onOpenAdvancePayment && (
              <button
                type="button"
                onClick={() => onOpenAdvancePayment()}
                className="h-10 px-3.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <CalendarPlus className="w-4 h-4 shrink-0" />
                <span>دفع مقدم لأشهر مقبلة</span>
              </button>
            )}
            {canRecordPayments && !isPersonalScopeOnly && members.length > 0 && (
              <button
                type="button"
                onClick={openSubscribersModal}
                className="h-10 px-3.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>تحديد المشتركين وتعديل المبالغ</span>
              </button>
            )}
            {onOpenRemainingReport && !isPersonalScopeOnly && (
              <button
                type="button"
                onClick={onOpenRemainingReport}
                className="h-10 px-3.5 bg-red-50 hover:bg-red-100 border border-red-200 text-red-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <CalendarRange className="w-4 h-4 text-red-700" />
                <span>المبالغ المتبقية لفترة</span>
              </button>
            )}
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
            <button
              type="button"
              onClick={() => window.print()}
              className="h-10 px-3.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-slate-700" />
              <span>طباعة التقرير</span>
            </button>
            {canExportExcel && monthEntries.length > 0 && (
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

        {/* Month Navigator Bar */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeMonth(addMonths(selectedMonth, -1))}
              aria-label="الشهر السابق"
              className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <div className="px-2 text-center min-w-[140px]">
              <div className="text-sm sm:text-base font-bold font-display text-slate-900">
                {formatMonthArabic(selectedMonth)}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onChangeMonth(addMonths(selectedMonth, 1))}
              aria-label="الشهر التالي"
              className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {selectedMonth !== currentMonth && (
              <button
                type="button"
                onClick={() => onChangeMonth(currentMonth)}
                className="h-10 px-3 text-xs font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                الشهر الحالي
              </button>
            )}
            <input
              type="month"
              aria-label="اختيار الشهر"
              value={selectedMonth}
              onChange={(e) => {
                if (e.target.value) onChangeMonth(e.target.value);
              }}
              dir="ltr"
              className="h-10 px-3 rounded-lg border border-slate-200 text-xs font-mono tabular-nums text-slate-700 bg-white focus:outline-none focus:border-teal-700"
            />
          </div>
        </div>
      </div>

      {/* 4-Column Flat KPI Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-x-reverse divide-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500">إجمالي المطلوب للشهر</p>
          <p
            className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5"
            dir="ltr"
          >
            {formatAmount(stats.totalExpected, fund.currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {stats.totalCount} {stats.totalCount === 1 ? 'مشترك' : 'مشتركين'} في جمع رمضان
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
              ? `${unpaidEntriesCount} لم يُكملوا السداد هذا الشهر`
              : 'مكتمل التحصيل لهذا الشهر'}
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
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 no-print">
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
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-12 text-center space-y-3">
          <h3 className="text-base font-bold font-display text-slate-900">
            {members.length === 0
              ? 'لا يوجد مشتركون مسجلون بعد'
              : monthEntries.length === 0
                ? isPersonalScopeOnly
                  ? 'لست مدرجاً ضمن مشتركي صندوق شهر رمضان لهذا الشهر'
                  : 'لا يوجد مشتركون محددون في صندوق شهر رمضان لهذا الشهر'
                : 'لا توجد نتائج مطابقة للبحث أو التصفية'}
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
            {members.length === 0
              ? isPersonalScopeOnly
                ? 'لم يتم ربط حسابك بسجل عائلي بعد.'
                : 'أضف أفراد العائلة أولاً لتظهر اشتراكات صندوق الجمع لشهر رمضان تلقائياً.'
              : monthEntries.length === 0 && canRecordPayments && !isPersonalScopeOnly
                ? 'يمكنك اختيار المشتركين في جمع شهر رمضان وتحديد مبلغ كل مشترك من زر «تحديد المشتركين وتعديل المبالغ».'
                : 'جرّب تغيير الشهر أو حالة التصفية أو مسح عبارة البحث.'}
          </p>
          {monthEntries.length === 0 && canRecordPayments && !isPersonalScopeOnly && members.length > 0 && (
            <button
              type="button"
              onClick={openSubscribersModal}
              className="h-10 px-4 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>تحديد المشتركين وتعديل المبالغ</span>
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-container">
          {/* Desktop & Print Table */}
          <div className="hidden md:block print:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-5 py-3.5">المشترك</th>
                  <th className="text-left font-medium px-4 py-3.5">المبلغ الشهري المقرر</th>
                  <th className="text-left font-medium px-4 py-3.5">المدفوع</th>
                  <th className="text-left font-medium px-4 py-3.5">المتبقي</th>
                  <th className="text-right font-medium px-4 py-3.5">الحالة</th>
                  <th className="text-left font-medium px-5 py-3.5 no-print">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEntries.map((entry) => {
                  const isBusy = busyMemberId === entry.member.id;
                  const personalMsg = buildRamadanPersonalReminderMessage({
                    memberName: entry.member.name,
                    monthKey: selectedMonth,
                    expectedAmount: entry.expectedAmount,
                    paidAmount: entry.paidAmount,
                    currency: fund.currency,
                  });
                  const hasPhone = sanitizePhoneForWhatsApp(entry.member.phone).length >= 7;
                  const personalWaUrl = getWhatsAppUrl(personalMsg, entry.member.phone);
                  const advanceSummary = getAdvancePaymentSummary(
                    entry.member.id,
                    selectedMonth,
                    ramadanPayments
                  );
                  const monthReceipt = monthReceiptByMember.get(entry.member.id);
                  const isOwnSubscriberRow = Boolean(
                    ownMemberId && entry.member.id === ownMemberId
                  );

                  return (
                    <tr key={entry.member.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{entry.member.name}</span>
                          <ManagementRoleBadge role={memberRoleMap[entry.member.id]} />
                          {advanceSummary.latestPaidMonth && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 no-print">
                              مدفوع مقدماً حتى {formatMonthArabic(advanceSummary.latestPaidMonth)}
                            </span>
                          )}
                          {monthReceipt?.status === 'pending' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 text-amber-900 no-print">
                              <Clock className="w-3 h-3" />
                              <span>رصيد بانتظار موافقة المشرف</span>
                            </span>
                          )}
                          {monthReceipt?.status === 'approved' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 no-print">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>رصيد معتمد</span>
                            </span>
                          )}
                          {monthReceipt?.status === 'rejected' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-red-800 no-print">
                              <XCircle className="w-3 h-3" />
                              <span>رصيد مرفوض</span>
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                          {entry.member.relation && <span>{entry.member.relation}</span>}
                          {entry.paidDate && (
                            <span>· تاريخ الدفع: {formatShortDateArabic(entry.paidDate)}</span>
                          )}
                          {entry.note && <span>· {entry.note}</span>}
                        </div>
                        {monthReceipt?.status === 'rejected' && monthReceipt.reviewNote && (
                          <div className="text-[11px] text-red-700 mt-0.5 no-print">
                            سبب الرفض: {monthReceipt.reviewNote}
                          </div>
                        )}
                      </td>

                      <td
                        className="px-4 py-3.5 text-left font-mono tabular-nums text-slate-700"
                        dir="ltr"
                      >
                        <div>{formatAmount(entry.expectedAmount, fund.currency)}</div>
                        {entry.expectedAmount !== RAMADAN_DEFAULT_AMOUNT && (
                          <div className="text-[11px] font-sans text-amber-700" dir="rtl">
                            مبلغ مخصص
                          </div>
                        )}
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

                      <td className="px-5 py-3.5 no-print">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {canRecordPayments &&
                            monthReceipt?.status === 'pending' &&
                            onOpenReviewReceipts && (
                              <button
                                type="button"
                                onClick={() => onOpenReviewReceipts(monthReceipt.id)}
                                className="h-9 px-3 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <FileCheck2 className="w-3.5 h-3.5" />
                                <span>مراجعة الرصيد</span>
                              </button>
                            )}

                          {isOwnSubscriberRow && onOpenUploadReceipt && (
                            <button
                              type="button"
                              onClick={() => onOpenUploadReceipt(selectedMonth)}
                              className="h-9 px-3 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              <span>
                                {monthReceipt?.status === 'rejected'
                                  ? 'إعادة رفع الرصيد'
                                  : 'رفع رصيد الدفع'}
                              </span>
                            </button>
                          )}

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

                          {canRecordPayments && onOpenAdvancePayment && (
                            <button
                              type="button"
                              onClick={() => onOpenAdvancePayment(entry.member.id)}
                              title="تسجيل دفع مقدم لأشهر مقبلة"
                              className="h-9 px-2.5 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <CalendarPlus className="w-3.5 h-3.5 text-teal-700" />
                              <span>مقدم</span>
                            </button>
                          )}

                          {canRecordPayments && (
                            <button
                              type="button"
                              onClick={() => openEditor(entry)}
                              className="h-9 px-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>تعديل المبلغ / الدفع</span>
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
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
                <tr>
                  <td className="px-5 py-3">
                    الإجمالي ({filteredEntries.length}{' '}
                    {filteredEntries.length === 1 ? 'مشترك' : 'مشتركين'})
                  </td>
                  <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                    {formatAmount(
                      filteredEntries.reduce((s, e) => s + e.expectedAmount, 0),
                      fund.currency
                    )}
                  </td>
                  <td
                    className="px-4 py-3 text-left font-mono tabular-nums text-emerald-700"
                    dir="ltr"
                  >
                    {formatAmount(
                      filteredEntries.reduce((s, e) => s + e.paidAmount, 0),
                      fund.currency
                    )}
                  </td>
                  <td
                    className="px-4 py-3 text-left font-mono tabular-nums text-red-700"
                    dir="ltr"
                  >
                    {formatAmount(
                      filteredEntries.reduce((s, e) => s + e.remainingAmount, 0),
                      fund.currency
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-emerald-700">
                    {stats.rate}% تحصيل
                  </td>
                  <td className="px-5 py-3 no-print" />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Mobile Card List (hidden on print so clean full table prints) */}
          <div className="md:hidden divide-y divide-slate-100 no-print">
            {filteredEntries.map((entry) => {
              const isBusy = busyMemberId === entry.member.id;
              const personalMsg = buildRamadanPersonalReminderMessage({
                memberName: entry.member.name,
                monthKey: selectedMonth,
                expectedAmount: entry.expectedAmount,
                paidAmount: entry.paidAmount,
                currency: fund.currency,
              });
              const personalWaUrl = getWhatsAppUrl(personalMsg, entry.member.phone);
              const advanceSummary = getAdvancePaymentSummary(
                entry.member.id,
                selectedMonth,
                ramadanPayments
              );
              const monthReceipt = monthReceiptByMember.get(entry.member.id);
              const isOwnSubscriberRow = Boolean(
                ownMemberId && entry.member.id === ownMemberId
              );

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
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        {advanceSummary.latestPaidMonth && (
                          <span className="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800">
                            مدفوع مقدماً حتى {formatMonthArabic(advanceSummary.latestPaidMonth)}
                          </span>
                        )}
                        {monthReceipt?.status === 'pending' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 text-amber-900">
                            <Clock className="w-3 h-3" />
                            <span>رصيد بانتظار موافقة المشرف</span>
                          </span>
                        )}
                        {monthReceipt?.status === 'approved' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>رصيد معتمد</span>
                          </span>
                        )}
                        {monthReceipt?.status === 'rejected' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-red-800">
                            <XCircle className="w-3 h-3" />
                            <span>رصيد مرفوض</span>
                          </span>
                        )}
                      </div>
                      {monthReceipt?.status === 'rejected' && monthReceipt.reviewNote && (
                        <p className="text-[11px] text-red-700 mt-1">
                          سبب الرفض: {monthReceipt.reviewNote}
                        </p>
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
                      <div
                        className="text-xs font-mono font-semibold text-slate-800 mt-0.5"
                        dir="ltr"
                      >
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

                  {(canRecordPayments ||
                    (isOwnSubscriberRow && Boolean(onOpenUploadReceipt)) ||
                    (canSendReminders && entry.remainingAmount > 0)) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {canRecordPayments &&
                        monthReceipt?.status === 'pending' &&
                        onOpenReviewReceipts && (
                          <button
                            type="button"
                            onClick={() => onOpenReviewReceipts(monthReceipt.id)}
                            className="flex-1 min-w-[135px] min-h-[42px] px-3 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <FileCheck2 className="w-4 h-4 shrink-0" />
                            <span>مراجعة الرصيد</span>
                          </button>
                        )}

                      {isOwnSubscriberRow && onOpenUploadReceipt && (
                        <button
                          type="button"
                          onClick={() => onOpenUploadReceipt(selectedMonth)}
                          className="flex-1 min-w-[140px] min-h-[42px] px-3 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Upload className="w-4 h-4 shrink-0" />
                          <span>
                            {monthReceipt?.status === 'rejected'
                              ? 'إعادة رفع الرصيد'
                              : 'رفع رصيد الدفع'}
                          </span>
                        </button>
                      )}

                      {canRecordPayments && entry.status !== 'paid' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleQuickPay(entry)}
                          className="flex-1 min-w-[130px] min-h-[42px] px-3 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Check className="w-4 h-4 shrink-0" />
                          <span>
                            {isBusy
                              ? 'جارٍ التسجيل...'
                              : `دفع (${formatAmount(entry.expectedAmount, fund.currency)})`}
                          </span>
                        </button>
                      )}

                      {canRecordPayments && onOpenAdvancePayment && (
                        <button
                          type="button"
                          onClick={() => onOpenAdvancePayment(entry.member.id)}
                          className="flex-1 min-w-[105px] min-h-[42px] px-3 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <CalendarPlus className="w-4 h-4 shrink-0 text-teal-700" />
                          <span>دفع مقدم</span>
                        </button>
                      )}

                      {canRecordPayments && (
                        <button
                          type="button"
                          onClick={() => openEditor(entry)}
                          className="flex-1 min-w-[96px] min-h-[42px] px-3 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Edit3 className="w-3.5 h-3.5 shrink-0" />
                          <span>تعديل</span>
                        </button>
                      )}

                      {canSendReminders && entry.remainingAmount > 0 && (
                        <a
                          href={personalWaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-w-[88px] min-h-[42px] px-3 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <MessageCircle className="w-4 h-4 shrink-0" />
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

      {/* Personal History Across Months (for member role) */}
      {isPersonalScopeOnly && personalHistory.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-bold font-display text-slate-900">
              سجل دفعاتي في صندوق الجمع لشهر رمضان
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-5 py-3">الشهر</th>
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
                      {formatMonthArabic(p.monthKey)}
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

      {/* Modal 1: Select Subscribers & Edit Custom Monthly Amount per Subscriber */}
      {subscribersModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ramadan-subscribers-modal-title"
        >
          <div className="w-full sm:max-w-2xl bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h3
                    id="ramadan-subscribers-modal-title"
                    className="text-base font-bold font-display text-slate-900"
                  >
                    تحديد مشتركي جمع شهر رمضان وتعديل المبالغ
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    حدد الأشخاص المشتركين في {RAMADAN_FUND_NAME} وعدّل المبلغ الشهري لكل مشترك على
                    حدة.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSubscribersModalOpen(false)}
                aria-label="إغلاق"
                className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSubscribersModal} className="flex flex-col min-h-0 flex-1">
              <div className="p-4 border-b border-slate-100 space-y-3 shrink-0 bg-slate-50/70">
                {configsError && (
                  <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl p-3">
                    {configsError}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={subscribersSearch}
                      onChange={(e) => setSubscribersSearch(e.target.value)}
                      placeholder="ابحث باسم المشترك..."
                      className="w-full h-9 pr-9 pl-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-teal-700"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftConfigs((prev) => {
                          const next = { ...prev };
                          members.forEach((m) => {
                            next[m.id] = {
                              isEnrolled: m.isActive,
                              monthlyAmount:
                                prev[m.id]?.monthlyAmount ?? String(RAMADAN_DEFAULT_AMOUNT),
                            };
                          });
                          return next;
                        });
                      }}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      تحديد جميع النشطين
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftConfigs((prev) => {
                          const next = { ...prev };
                          members.forEach((m) => {
                            next[m.id] = {
                              isEnrolled: false,
                              monthlyAmount:
                                prev[m.id]?.monthlyAmount ?? String(RAMADAN_DEFAULT_AMOUNT),
                            };
                          });
                          return next;
                        });
                      }}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      إلغاء تحديد الكل
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftConfigs((prev) => {
                          const next = { ...prev };
                          members.forEach((m) => {
                            next[m.id] = {
                              isEnrolled: prev[m.id]?.isEnrolled ?? m.isActive,
                              monthlyAmount: String(RAMADAN_DEFAULT_AMOUNT),
                            };
                          });
                          return next;
                        });
                      }}
                      className="px-2.5 py-1.5 text-xs bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-900 font-medium rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      تعيين {RAMADAN_DEFAULT_AMOUNT} {fund.currency} للجميع
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-4">
                {filteredModalMembers.map((member) => {
                  const draft = draftConfigs[member.id] ?? {
                    isEnrolled: member.isActive,
                    monthlyAmount: String(RAMADAN_DEFAULT_AMOUNT),
                  };
                  return (
                    <div
                      key={member.id}
                      className={`py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        !draft.isEnrolled ? 'opacity-65' : ''
                      }`}
                    >
                      <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={draft.isEnrolled}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setDraftConfigs((prev) => ({
                              ...prev,
                              [member.id]: {
                                ...draft,
                                isEnrolled: checked,
                              },
                            }));
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-amber-600 focus:ring-amber-600 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {member.name}
                            </span>
                            <ManagementRoleBadge role={memberRoleMap[member.id]} />
                            {!member.isActive && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                موقوف
                              </span>
                            )}
                          </div>
                          {member.relation && (
                            <p className="text-xs text-slate-500">{member.relation}</p>
                          )}
                        </div>
                      </label>

                      <div className="flex items-center gap-2 shrink-0 mr-7 sm:mr-0">
                        <label
                          htmlFor={`ramadan-amt-${member.id}`}
                          className="text-xs text-slate-500 whitespace-nowrap"
                        >
                          المبلغ الشهري:
                        </label>
                        <input
                          id={`ramadan-amt-${member.id}`}
                          type="number"
                          step="0.5"
                          min="0"
                          max="1000000"
                          disabled={!draft.isEnrolled}
                          value={draft.monthlyAmount}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraftConfigs((prev) => ({
                              ...prev,
                              [member.id]: {
                                ...draft,
                                monthlyAmount: val,
                              },
                            }));
                          }}
                          dir="ltr"
                          className="w-24 h-9 px-2.5 rounded-lg border border-slate-300 disabled:bg-slate-100 disabled:text-slate-400 text-sm font-mono tabular-nums text-left focus:outline-none focus:border-teal-700"
                        />
                        <span className="text-xs text-slate-500">{fund.currency}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="px-5 py-4 pb-safe border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                <div className="text-xs text-slate-600">
                  المشتركون المختارون:{' '}
                  <strong className="text-slate-900 font-mono">{draftSummary.selectedCount}</strong>{' '}
                  · الإجمالي الشهري المقرر:{' '}
                  <strong className="text-amber-800 font-mono" dir="ltr">
                    {formatAmount(draftSummary.totalMonthly, fund.currency)}
                  </strong>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSubscribersModalOpen(false)}
                    className="h-10 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={savingConfigs}
                    className="h-10 px-5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
                  >
                    {savingConfigs ? 'جارٍ الحفظ...' : 'حفظ المشتركين والمبالغ'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Per-Month Payment & Amount Editor */}
      {editingEntry && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ramadan-payment-modal-title"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3
                  id="ramadan-payment-modal-title"
                  className="text-base font-bold font-display text-slate-900"
                >
                  تعديل دفعة ومبلغ {RAMADAN_FUND_NAME}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingEntry.member.name} · {formatMonthArabic(editingEntry.monthKey)}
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

            <form onSubmit={handleSaveEditor} className="p-5 pb-safe space-y-4 overflow-y-auto flex-1">
              {editError && (
                <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl p-3">
                  {editError}
                </div>
              )}

              {onOpenAdvancePayment && (
                <div className="bg-teal-50/80 border border-teal-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-xs text-teal-950">
                    هل يرغب المشترك في السداد مقدماً لعدة أشهر مقبلة؟
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = editingEntry.member.id;
                      setEditingEntry(null);
                      onOpenAdvancePayment(targetId);
                    }}
                    className="h-8 px-3 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>دفع مقدم لأشهر مقبلة</span>
                  </button>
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
                    max="1000000"
                    required
                    value={editExpectedAmount}
                    onChange={(e) => {
                      setEditExpectedAmount(e.target.value);
                      const nextVal = Number(e.target.value);
                      if (
                        Number.isFinite(nextVal) &&
                        nextVal !== editingEntry.configuredMonthlyAmount
                      ) {
                        setUpdateDefaultAmount(true);
                      }
                    }}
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
                    max="1000000"
                    required
                    value={editPaidAmount}
                    onChange={(e) => setEditPaidAmount(e.target.value)}
                    dir="ltr"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              {/* Option to persist edited expected amount as subscriber's recurring monthly Ramadan amount */}
              <label className="flex items-start gap-2.5 bg-amber-50/70 border border-amber-200 rounded-xl p-3 text-xs text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={updateDefaultAmount}
                  onChange={(e) => setUpdateDefaultAmount(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-amber-700 focus:ring-amber-600 shrink-0"
                />
                <span>
                  اعتماد المبلغ المقرر (
                  <strong className="font-mono" dir="ltr">
                    {formatAmount(Number(editExpectedAmount) || 0, fund.currency)}
                  </strong>
                  ) كمبلغ شهري ثابت لهذا المشترك في الأشهر القادمة لصندوق رمضان
                </span>
              </label>

              {/* Quick Amount Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">تعبئة سريعة للمدفوع:</span>
                {(() => {
                  const targetAmt = Number(editExpectedAmount) || RAMADAN_DEFAULT_AMOUNT;
                  return [
                    {
                      label: `مدفوع بالكامل (${formatAmount(targetAmt, fund.currency)})`,
                      val: targetAmt,
                    },
                    {
                      label: `نصف المبلغ (${formatAmount(targetAmt / 2, fund.currency)})`,
                      val: Math.round((targetAmt / 2) * 1000) / 1000,
                    },
                    { label: 'غير مدفوع (0)', val: 0 },
                  ];
                })().map((opt) => (
                  <button
                    key={opt.label}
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
