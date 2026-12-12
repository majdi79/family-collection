import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  Check,
  Layers,
  Minus,
  Moon,
  Plus,
  Wallet,
  X,
} from 'lucide-react';
import {
  FamilyMember,
  FIELD_LIMITS,
  MonthlyPayment,
  PaymentStatus,
  RamadanMemberSetting,
  RamadanPayment,
  UserFund,
} from '../types';
import {
  addMonths,
  computePaymentStatus,
  formatAmount,
  formatMonthArabic,
  getTodayIsoDate,
  RAMADAN_FUND_NAME,
  resolveMemberMonthEntry,
  resolveMemberRamadanConfig,
  resolveMemberRamadanEntry,
} from '../utils/format';

export type AdvanceTargetFund = 'monthly' | 'ramadan' | 'both';
type AllocationMethod = 'months' | 'amount';

export interface PlannedMonthlyAdvanceItem {
  monthKey: string;
  expectedAmount: number;
  previousPaid: number;
  addedAmount: number;
  newPaidAmount: number;
  newStatus: PaymentStatus;
  existingPayment?: MonthlyPayment;
}

export interface PlannedRamadanAdvanceItem {
  monthKey: string;
  expectedAmount: number;
  previousPaid: number;
  addedAmount: number;
  newPaidAmount: number;
  newStatus: PaymentStatus;
  existingPayment?: RamadanPayment;
}

interface AdvancePaymentModalProps {
  open: boolean;
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  ramadanPayments: RamadanPayment[];
  ramadanSettings: RamadanMemberSetting[];
  initialMemberId?: string | null;
  initialStartMonth: string;
  initialTargetFund?: AdvanceTargetFund;
  canRecordMonthlyPayments: boolean;
  canRecordRamadanPayments: boolean;
  onClose: () => void;
  onSaveAdvancePayments: (payload: {
    member: FamilyMember;
    targetFund: AdvanceTargetFund;
    paidDate: string;
    note: string;
    monthlyItems: Array<{
      monthKey: string;
      expectedAmount: number;
      paidAmount: number;
      paidDate: string;
      note: string;
      existingPayment?: MonthlyPayment;
    }>;
    ramadanItems: Array<{
      monthKey: string;
      expectedAmount: number;
      paidAmount: number;
      paidDate: string;
      note: string;
    }>;
  }) => Promise<void>;
}

const MONTH_COUNT_PRESETS = [
  { count: 2, label: 'شهران (2)' },
  { count: 3, label: '3 أشهر' },
  { count: 6, label: '6 أشهر' },
  { count: 12, label: 'سنة (12 شهراً)' },
];

const ADVANCE_NOTE_PRESETS = [
  'دفع مقدم',
  'دفع مقدم - تحويل بنكي',
  'دفع مقدم - بنفت',
  'دفع مقدم - نقداً',
];

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

export const AdvancePaymentModal: React.FC<AdvancePaymentModalProps> = ({
  open,
  fund,
  members,
  payments,
  ramadanPayments,
  ramadanSettings,
  initialMemberId,
  initialStartMonth,
  initialTargetFund,
  canRecordMonthlyPayments,
  canRecordRamadanPayments,
  onClose,
  onSaveAdvancePayments,
}) => {
  const defaultFund: AdvanceTargetFund = useMemo(() => {
    if (initialTargetFund === 'monthly' && canRecordMonthlyPayments) return 'monthly';
    if (initialTargetFund === 'ramadan' && canRecordRamadanPayments) return 'ramadan';
    if (
      initialTargetFund === 'both' &&
      canRecordMonthlyPayments &&
      canRecordRamadanPayments
    ) {
      return 'both';
    }
    if (canRecordMonthlyPayments) return 'monthly';
    return 'ramadan';
  }, [initialTargetFund, canRecordMonthlyPayments, canRecordRamadanPayments]);

  const activeMembers = useMemo(
    () => members.filter((m) => m.isActive || m.id === initialMemberId),
    [members, initialMemberId]
  );

  const [targetFund, setTargetFund] = useState<AdvanceTargetFund>(defaultFund);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [allocationMethod, setAllocationMethod] = useState<AllocationMethod>('months');
  const [startMonth, setStartMonth] = useState<string>(initialStartMonth);
  const [monthsCount, setMonthsCount] = useState<number>(3);
  const [lumpSumAmount, setLumpSumAmount] = useState<string>('');
  const [skipAlreadyPaid, setSkipAlreadyPaid] = useState<boolean>(true);
  const [paidDate, setPaidDate] = useState<string>(getTodayIsoDate());
  const [note, setNote] = useState<string>('دفع مقدم');
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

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

  const selectedMember = useMemo(
    () => activeMembers.find((m) => m.id === selectedMemberId) || activeMembers[0] || null,
    [activeMembers, selectedMemberId]
  );

  // Find the first month >= baseMonth that still has remaining > 0 for the chosen fund
  const findFirstUnpaidMonth = (
    member: FamilyMember | null,
    baseMonth: string,
    fundChoice: AdvanceTargetFund
  ): string => {
    if (!member) return baseMonth;
    const minMonth = member.startMonth > baseMonth ? member.startMonth : baseMonth;
    const setting = ramadanSettingByMember.get(member.id);

    let cursor = minMonth;
    for (let i = 0; i < 36; i++) {
      let hasUnpaid = false;
      if (fundChoice === 'monthly' || fundChoice === 'both') {
        const entry = resolveMemberMonthEntry(
          member,
          cursor,
          monthlyLookup.get(`${member.id}_${cursor}`)
        );
        if (entry.remainingAmount > 0) hasUnpaid = true;
      }
      if (fundChoice === 'ramadan' || fundChoice === 'both') {
        const cfg = resolveMemberRamadanConfig(member, setting);
        if (cfg.isEnrolled || fundChoice === 'ramadan') {
          const entry = resolveMemberRamadanEntry(
            member,
            cursor,
            setting,
            ramadanLookup.get(`${member.id}_${cursor}`)
          );
          if (entry.remainingAmount > 0) hasUnpaid = true;
        }
      }
      if (hasUnpaid) return cursor;
      cursor = addMonths(cursor, 1);
    }
    return minMonth;
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    const nextFund = defaultFund;
    setTargetFund(nextFund);
    const targetMember =
      (initialMemberId && activeMembers.find((m) => m.id === initialMemberId)) ||
      activeMembers[0] ||
      null;
    setSelectedMemberId(targetMember?.id || '');
    setAllocationMethod('months');
    setMonthsCount(3);
    setSkipAlreadyPaid(true);
    setPaidDate(getTodayIsoDate());
    setNote('دفع مقدم');
    const smartStart = findFirstUnpaidMonth(targetMember, initialStartMonth, nextFund);
    setStartMonth(smartStart);

    if (targetMember) {
      const setting = ramadanSettingByMember.get(targetMember.id);
      const ramadanCfg = resolveMemberRamadanConfig(targetMember, setting);
      const perMonth =
        nextFund === 'monthly'
          ? targetMember.monthlyAmount
          : nextFund === 'ramadan'
            ? ramadanCfg.monthlyAmount
            : round3(targetMember.monthlyAmount + ramadanCfg.monthlyAmount);
      setLumpSumAmount(String(round3(perMonth * 3)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMemberId, initialStartMonth, defaultFund]);

  const ramadanMemberConfig = useMemo(() => {
    if (!selectedMember) return { isEnrolled: false, monthlyAmount: 0 };
    return resolveMemberRamadanConfig(
      selectedMember,
      ramadanSettingByMember.get(selectedMember.id)
    );
  }, [selectedMember, ramadanSettingByMember]);

  // Compute planned month-by-month allocations
  const plan = useMemo(() => {
    const monthlyItems: PlannedMonthlyAdvanceItem[] = [];
    const ramadanItems: PlannedRamadanAdvanceItem[] = [];

    if (!selectedMember || !startMonth) {
      return {
        monthlyItems,
        ramadanItems,
        distinctMonths: [] as string[],
        totalAddedMonthly: 0,
        totalAddedRamadan: 0,
        totalAddedAll: 0,
        unallocatedRemainder: 0,
      };
    }

    const setting = ramadanSettingByMember.get(selectedMember.id);
    const includeMonthly = targetFund === 'monthly' || targetFund === 'both';
    const includeRamadan =
      targetFund === 'ramadan' ||
      (targetFund === 'both' && ramadanMemberConfig.isEnrolled);

    if (allocationMethod === 'months') {
      const clampedCount = Math.max(1, Math.min(36, Math.floor(monthsCount) || 1));
      let cursor = startMonth;
      let collectedMonths = 0;
      let guard = 0;

      while (collectedMonths < clampedCount && guard < 60) {
        guard += 1;
        const mExisting = monthlyLookup.get(`${selectedMember.id}_${cursor}`);
        const mEntry = resolveMemberMonthEntry(selectedMember, cursor, mExisting);

        const rExisting = ramadanLookup.get(`${selectedMember.id}_${cursor}`);
        const rEntry = resolveMemberRamadanEntry(selectedMember, cursor, setting, rExisting);

        const mNeeds = includeMonthly ? mEntry.remainingAmount : 0;
        const rNeeds = includeRamadan ? rEntry.remainingAmount : 0;

        if (skipAlreadyPaid && mNeeds <= 0 && rNeeds <= 0) {
          cursor = addMonths(cursor, 1);
          continue;
        }

        if (includeMonthly && (mNeeds > 0 || !skipAlreadyPaid)) {
          const newPaid = Math.max(mEntry.paidAmount, mEntry.expectedAmount);
          const added = round3(Math.max(0, newPaid - mEntry.paidAmount));
          if (added > 0 || !skipAlreadyPaid) {
            monthlyItems.push({
              monthKey: cursor,
              expectedAmount: mEntry.expectedAmount,
              previousPaid: mEntry.paidAmount,
              addedAmount: added,
              newPaidAmount: newPaid,
              newStatus: computePaymentStatus(newPaid, mEntry.expectedAmount),
              existingPayment: mExisting,
            });
          }
        }

        if (includeRamadan && (rNeeds > 0 || !skipAlreadyPaid)) {
          const newPaid = Math.max(rEntry.paidAmount, rEntry.expectedAmount);
          const added = round3(Math.max(0, newPaid - rEntry.paidAmount));
          if (added > 0 || !skipAlreadyPaid) {
            ramadanItems.push({
              monthKey: cursor,
              expectedAmount: rEntry.expectedAmount,
              previousPaid: rEntry.paidAmount,
              addedAmount: added,
              newPaidAmount: newPaid,
              newStatus: computePaymentStatus(newPaid, rEntry.expectedAmount),
              existingPayment: rExisting,
            });
          }
        }

        collectedMonths += 1;
        cursor = addMonths(cursor, 1);
      }

      const distinctSet = new Set<string>();
      monthlyItems.forEach((i) => distinctSet.add(i.monthKey));
      ramadanItems.forEach((i) => distinctSet.add(i.monthKey));
      const totalAddedMonthly = round3(monthlyItems.reduce((s, i) => s + i.addedAmount, 0));
      const totalAddedRamadan = round3(ramadanItems.reduce((s, i) => s + i.addedAmount, 0));

      return {
        monthlyItems,
        ramadanItems,
        distinctMonths: Array.from(distinctSet).sort(),
        totalAddedMonthly,
        totalAddedRamadan,
        totalAddedAll: round3(totalAddedMonthly + totalAddedRamadan),
        unallocatedRemainder: 0,
      };
    }

    // Method 2: Distribute Lump-Sum Amount across upcoming months (up to 36 months)
    let budget = Math.max(0, round3(Number(lumpSumAmount) || 0));
    let cursor = startMonth;
    let guard = 0;

    while (budget > 0 && guard < 36) {
      guard += 1;

      if (includeMonthly && budget > 0) {
        const mExisting = monthlyLookup.get(`${selectedMember.id}_${cursor}`);
        const mEntry = resolveMemberMonthEntry(selectedMember, cursor, mExisting);
        if (mEntry.remainingAmount > 0) {
          const alloc = round3(Math.min(budget, mEntry.remainingAmount));
          if (alloc > 0) {
            const newPaid = round3(mEntry.paidAmount + alloc);
            monthlyItems.push({
              monthKey: cursor,
              expectedAmount: mEntry.expectedAmount,
              previousPaid: mEntry.paidAmount,
              addedAmount: alloc,
              newPaidAmount: newPaid,
              newStatus: computePaymentStatus(newPaid, mEntry.expectedAmount),
              existingPayment: mExisting,
            });
            budget = round3(Math.max(0, budget - alloc));
          }
        }
      }

      if (includeRamadan && budget > 0) {
        const rExisting = ramadanLookup.get(`${selectedMember.id}_${cursor}`);
        const rEntry = resolveMemberRamadanEntry(selectedMember, cursor, setting, rExisting);
        if (rEntry.remainingAmount > 0) {
          const alloc = round3(Math.min(budget, rEntry.remainingAmount));
          if (alloc > 0) {
            const newPaid = round3(rEntry.paidAmount + alloc);
            ramadanItems.push({
              monthKey: cursor,
              expectedAmount: rEntry.expectedAmount,
              previousPaid: rEntry.paidAmount,
              addedAmount: alloc,
              newPaidAmount: newPaid,
              newStatus: computePaymentStatus(newPaid, rEntry.expectedAmount),
              existingPayment: rExisting,
            });
            budget = round3(Math.max(0, budget - alloc));
          }
        }
      }

      cursor = addMonths(cursor, 1);
    }

    const distinctSet = new Set<string>();
    monthlyItems.forEach((i) => distinctSet.add(i.monthKey));
    ramadanItems.forEach((i) => distinctSet.add(i.monthKey));
    const totalAddedMonthly = round3(monthlyItems.reduce((s, i) => s + i.addedAmount, 0));
    const totalAddedRamadan = round3(ramadanItems.reduce((s, i) => s + i.addedAmount, 0));

    return {
      monthlyItems,
      ramadanItems,
      distinctMonths: Array.from(distinctSet).sort(),
      totalAddedMonthly,
      totalAddedRamadan,
      totalAddedAll: round3(totalAddedMonthly + totalAddedRamadan),
      unallocatedRemainder: budget,
    };
  }, [
    selectedMember,
    startMonth,
    targetFund,
    allocationMethod,
    monthsCount,
    lumpSumAmount,
    skipAlreadyPaid,
    monthlyLookup,
    ramadanLookup,
    ramadanSettingByMember,
    ramadanMemberConfig.isEnrolled,
  ]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedMember) {
      setError('يرجى اختيار المشترك أولاً.');
      return;
    }
    if (plan.monthlyItems.length === 0 && plan.ramadanItems.length === 0) {
      setError('لا توجد أشهر مستحقة للتسجيل ضمن الخيارات المحددة.');
      return;
    }

    const cleanNote = note.trim() || 'دفع مقدم';
    const cleanDate = paidDate || getTodayIsoDate();

    setSaving(true);
    try {
      await onSaveAdvancePayments({
        member: selectedMember,
        targetFund,
        paidDate: cleanDate,
        note: cleanNote,
        monthlyItems: plan.monthlyItems.map((item) => ({
          monthKey: item.monthKey,
          expectedAmount: item.expectedAmount,
          paidAmount: item.newPaidAmount,
          paidDate: cleanDate,
          note: cleanNote,
          existingPayment: item.existingPayment,
        })),
        ramadanItems: plan.ramadanItems.map((item) => ({
          monthKey: item.monthKey,
          expectedAmount: item.expectedAmount,
          paidAmount: item.newPaidAmount,
          paidDate: cleanDate,
          note: cleanNote,
        })),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ الدفعات المقدمة.');
    } finally {
      setSaving(false);
    }
  };

  const firstPlannedMonth = plan.distinctMonths[0];
  const lastPlannedMonth = plan.distinctMonths[plan.distinctMonths.length - 1];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-0 sm:p-4 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="advance-payment-modal-title"
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        {/* Modal Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 inline-flex items-center justify-center shrink-0">
              <CalendarPlus className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2
                id="advance-payment-modal-title"
                className="text-base sm:text-lg font-bold font-display text-slate-900 truncate"
              >
                تسجيل دفع مقدم لأشهر مقبلة
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                سداد اشتراك عدة أشهر قادمة دفعة واحدة مع توزيع تلقائي دقيق لكل شهر
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="إغلاق"
            className="min-h-[42px] min-w-[42px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
          {error && (
            <div className="text-xs sm:text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
              {error}
            </div>
          )}

          {/* Fund Target Switcher */}
          {canRecordMonthlyPayments && canRecordRamadanPayments && (
            <div>
              <span className="block text-xs font-semibold text-slate-600 mb-2">
                الصندوق المشمول بالدفع المقدم
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setTargetFund('monthly');
                    const nextStart = findFirstUnpaidMonth(
                      selectedMember,
                      initialStartMonth,
                      'monthly'
                    );
                    setStartMonth(nextStart);
                  }}
                  className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    targetFund === 'monthly'
                      ? 'bg-teal-700 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  <span>صندوق الجمع الشهري</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTargetFund('ramadan');
                    const nextStart = findFirstUnpaidMonth(
                      selectedMember,
                      initialStartMonth,
                      'ramadan'
                    );
                    setStartMonth(nextStart);
                  }}
                  className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    targetFund === 'ramadan'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5 shrink-0" />
                  <span>{RAMADAN_FUND_NAME}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTargetFund('both');
                    const nextStart = findFirstUnpaidMonth(
                      selectedMember,
                      initialStartMonth,
                      'both'
                    );
                    setStartMonth(nextStart);
                  }}
                  className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    targetFund === 'both'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>الصندوقين معاً</span>
                </button>
              </div>
            </div>
          )}

          {/* Subscriber & Start Month */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                المشترك
              </label>
              <select
                value={selectedMember?.id || ''}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedMemberId(nextId);
                  const nextMember = activeMembers.find((m) => m.id === nextId) || null;
                  const nextStart = findFirstUnpaidMonth(
                    nextMember,
                    initialStartMonth,
                    targetFund
                  );
                  setStartMonth(nextStart);
                }}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:border-teal-700"
              >
                {activeMembers.map((m) => {
                  const rCfg = resolveMemberRamadanConfig(m, ramadanSettingByMember.get(m.id));
                  const amtLabel =
                    targetFund === 'monthly'
                      ? formatAmount(m.monthlyAmount, fund.currency)
                      : targetFund === 'ramadan'
                        ? formatAmount(rCfg.monthlyAmount, fund.currency)
                        : `${formatAmount(m.monthlyAmount + (rCfg.isEnrolled ? rCfg.monthlyAmount : 0), fund.currency)}`;
                  return (
                    <option key={m.id} value={m.id}>
                      {m.name} ({amtLabel} / شهر)
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                بداية الدفع المقدم (من شهر)
              </label>
              <input
                type="month"
                value={startMonth}
                onChange={(e) => {
                  if (e.target.value) setStartMonth(e.target.value);
                }}
                dir="ltr"
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums text-slate-900 bg-white focus:outline-none focus:border-teal-700"
              />
            </div>
          </div>

          {targetFund === 'both' && selectedMember && !ramadanMemberConfig.isEnrolled && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs text-amber-950">
              ملاحظة: المشترك <strong>{selectedMember.name}</strong> غير مدرج حالياً في{' '}
              {RAMADAN_FUND_NAME}، لذا سيتم احتساب الدفع المقدم على صندوق الجمع الشهري فقط.
            </div>
          )}

          {/* Allocation Method Switcher: By Months Count vs By Lump-Sum Amount */}
          <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">طريقة تحديد الدفعة المقدمة</span>
              <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                <button
                  type="button"
                  onClick={() => setAllocationMethod('months')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    allocationMethod === 'months'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  بعدد الأشهر المقبلة
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAllocationMethod('amount');
                    if (!lumpSumAmount || Number(lumpSumAmount) <= 0) {
                      setLumpSumAmount(String(plan.totalAddedAll || 30));
                    }
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    allocationMethod === 'amount'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  بتوزيع مبلغ مقطوع
                </button>
              </div>
            </div>

            {allocationMethod === 'months' ? (
              <div className="space-y-3">
                {/* Quick Presets */}
                <div className="flex flex-wrap items-center gap-2">
                  {MONTH_COUNT_PRESETS.map((preset) => (
                    <button
                      key={preset.count}
                      type="button"
                      onClick={() => setMonthsCount(preset.count)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        monthsCount === preset.count
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Custom Stepper + Skip Paid Checkbox */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-slate-600">عدد الأشهر:</span>
                    <div className="inline-flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setMonthsCount((c) => Math.max(1, c - 1))}
                        aria-label="إنقاص شهر"
                        className="w-9 h-9 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={36}
                        value={monthsCount}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) {
                            setMonthsCount(Math.max(1, Math.min(36, Math.floor(v))));
                          }
                        }}
                        dir="ltr"
                        className="w-14 h-9 text-center font-mono font-bold text-sm text-slate-900 border-x border-slate-200 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setMonthsCount((c) => Math.min(36, c + 1))}
                        aria-label="زيادة شهر"
                        className="w-9 h-9 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipAlreadyPaid}
                      onChange={(e) => setSkipAlreadyPaid(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>تخطي الأشهر المسددة مسبقاً وتمديد الفترة تلقائياً</span>
                  </label>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-600">
                  إجمالي المبلغ المدفوع مقدماً ({fund.currency})
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.5"
                  min={0.5}
                  max={FIELD_LIMITS.AMOUNT_MAX}
                  value={lumpSumAmount}
                  onChange={(e) => setLumpSumAmount(e.target.value)}
                  placeholder="مثال: 60"
                  dir="ltr"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-base font-mono font-bold tabular-nums text-left text-slate-900 focus:outline-none focus:border-teal-700"
                />
                <p className="text-[11px] text-slate-500">
                  سيتم توزيع المبلغ تلقائياً بالترتيب على الأشهر المقبلة ابتداءً من{' '}
                  <strong>{formatMonthArabic(startMonth)}</strong> (واستكمال أي شهر مدفوع جزئياً أولاً).
                </p>
                {plan.unallocatedRemainder > 0 && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    ملاحظة: يتبقى مبلغ{' '}
                    <strong className="font-mono" dir="ltr">
                      {formatAmount(plan.unallocatedRemainder, fund.currency)}
                    </strong>{' '}
                    يتجاوز سقف الـ 36 شهراً المقبلة المسموح بها في الدفعة الواحدة.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Live Summary Banner */}
          <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-emerald-950">
                ملخص الدفعة المقدمة ({plan.distinctMonths.length}{' '}
                {plan.distinctMonths.length === 1 ? 'شهر' : 'أشهر'})
              </div>
              <div className="text-xs text-emerald-800">
                {firstPlannedMonth && lastPlannedMonth ? (
                  firstPlannedMonth === lastPlannedMonth ? (
                    <span>شهر {formatMonthArabic(firstPlannedMonth)}</span>
                  ) : (
                    <span>
                      من <strong>{formatMonthArabic(firstPlannedMonth)}</strong> حتى{' '}
                      <strong>{formatMonthArabic(lastPlannedMonth)}</strong>
                    </span>
                  )
                ) : (
                  <span>لا توجد أشهر محددة</span>
                )}
              </div>
              {targetFund === 'both' && plan.totalAddedAll > 0 && (
                <div className="text-[11px] text-emerald-900 pt-0.5">
                  الشهري:{' '}
                  <strong className="font-mono" dir="ltr">
                    {formatAmount(plan.totalAddedMonthly, fund.currency)}
                  </strong>{' '}
                  · رمضان:{' '}
                  <strong className="font-mono" dir="ltr">
                    {formatAmount(plan.totalAddedRamadan, fund.currency)}
                  </strong>
                </div>
              )}
            </div>

            <div className="text-right sm:text-left shrink-0">
              <span className="text-[11px] text-emerald-800 block">إجمالي المبلغ المطلوب دفعه الآن</span>
              <span
                className="text-xl font-extrabold font-mono tabular-nums text-emerald-800"
                dir="ltr"
              >
                {formatAmount(plan.totalAddedAll, fund.currency)}
              </span>
            </div>
          </div>

          {/* Month-by-Month Preview List */}
          {plan.distinctMonths.length > 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">
                  تفصيل الأشهر المشمولة ({plan.distinctMonths.length})
                </span>
                <span className="text-[11px] text-slate-500">المبلغ المضاف ← الحالة بعد الحفظ</span>
              </div>
              <div className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                {plan.distinctMonths.map((mKey) => {
                  const mItem = plan.monthlyItems.find((i) => i.monthKey === mKey);
                  const rItem = plan.ramadanItems.find((i) => i.monthKey === mKey);
                  const monthAdded = round3(
                    (mItem?.addedAmount || 0) + (rItem?.addedAmount || 0)
                  );
                  const isPartialResult =
                    mItem?.newStatus === 'partial' || rItem?.newStatus === 'partial';

                  return (
                    <div
                      key={mKey}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-bold text-slate-900">
                          {formatMonthArabic(mKey)}
                        </span>
                        {((mItem && mItem.previousPaid > 0) ||
                          (rItem && rItem.previousPaid > 0)) && (
                          <span className="text-[11px] text-amber-700 mr-2">
                            (استكمال دفعة سابقة)
                          </span>
                        )}
                        {targetFund === 'both' && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {mItem
                              ? `الشهري: +${formatAmount(mItem.addedAmount, fund.currency)}`
                              : ''}
                            {mItem && rItem ? ' · ' : ''}
                            {rItem
                              ? `رمضان: +${formatAmount(rItem.addedAmount, fund.currency)}`
                              : ''}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5">
                        <span
                          className="font-mono font-bold tabular-nums text-slate-900"
                          dir="ltr"
                        >
                          +{formatAmount(monthAdded, fund.currency)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md font-semibold text-[11px] inline-flex items-center gap-1 ${
                            isPartialResult
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          {!isPartialResult && <Check className="w-3 h-3" />}
                          <span>{isPartialResult ? 'دفع جزئي' : 'مدفوع'}</span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Payment Date & Note */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                تاريخ الدفع
              </label>
              <input
                type="date"
                value={paidDate}
                onChange={(e) => setPaidDate(e.target.value)}
                dir="ltr"
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                ملاحظة السداد (تُحفظ مع كل شهر)
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="مثال: دفع مقدم - تحويل بنكي"
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-teal-700"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ADVANCE_NOTE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setNote(preset)}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                  note === preset
                    ? 'bg-teal-100 text-teal-900 font-semibold'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          {/* Sticky Submit Actions */}
          <div className="pt-2 flex items-center gap-3 sticky bottom-0 bg-white pb-safe">
            <button
              type="submit"
              disabled={saving || plan.distinctMonths.length === 0}
              className="flex-1 h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <CalendarPlus className="w-4 h-4 shrink-0" />
              <span>
                {saving
                  ? 'جارٍ تسجيل الأشهر المقدمة...'
                  : `تأكيد تسجيل الدفع المقدم (${plan.distinctMonths.length} ${
                      plan.distinctMonths.length === 1 ? 'شهر' : 'أشهر'
                    })`}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-5 h-12 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-xl transition-colors cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
