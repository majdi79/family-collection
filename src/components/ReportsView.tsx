import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, FileSpreadsheet, MessageCircle, Printer, Search, UserCheck } from 'lucide-react';
import {
  ActivityLogEntry,
  FamilyMember,
  MonthlyPayment,
  RamadanMemberSetting,
  RamadanPayment,
  SupervisorScope,
  UserFund,
  UserRole,
} from '../types';
import {
  addMonths,
  BEREAVEMENT_FUND_NAME,
  BEREAVEMENT_MONTHLY_DEDUCTION,
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  getCurrentMonthKey,
  getMonthsBetween,
  getStatusLabelArabic,
  isMemberApplicableForMonth,
  isMemberApplicableForRamadanMonth,
  RAMADAN_DEFAULT_AMOUNT,
  RAMADAN_FUND_NAME,
  resolveMemberMonthEntry,
  resolveMemberRamadanEntry,
  sanitizePhoneForWhatsApp,
} from '../utils/format';
import {
  BereavementMemberSummaryRow,
  BereavementMonthSummaryRow,
  buildBereavementReportMessage,
  buildDetailedReportMessage,
  buildGroupReportMessage,
  buildIndividualReportMessage,
  buildRamadanReportMessage,
  DetailedMonthSummary,
  getWhatsAppUrl,
  GroupPeriodMemberSummary,
  RamadanMemberPeriodSummary,
  RamadanMonthSummaryRow,
  RemainingBalanceFundScope,
} from '../utils/whatsapp';
import { ROLE_LABELS } from '../utils/permissions';
import type { AdminWhatsAppContact, ManagementSubscriber } from '../supabase';
import {
  BereavementDeductionFilter,
  BereavementFundReportSection,
} from './BereavementFundReportSection';
import { ContactManagementButtons } from './ContactManagementButtons';
import { DetailedReportSection, DetailedStatusFilter } from './DetailedReportSection';
import {
  ManagementEnrollmentBanner,
  ManagementRoleBadge,
  ManagementRoleKey,
} from './ManagementEnrollmentBanner';
import { RamadanFundReportSection } from './RamadanFundReportSection';
import { RemainingBalancesReportSection } from './RemainingBalancesReportSection';

interface ReportsViewProps {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  ramadanPayments?: RamadanPayment[];
  ramadanSettings?: RamadanMemberSetting[];
  activityLogs: ActivityLogEntry[];
  selectedMonth: string;
  canExportExcel: boolean;
  canViewGroupReports?: boolean;
  canSendWhatsAppReports?: boolean;
  canSendRamadanWhatsAppReports?: boolean;
  isPersonalScopeOnly?: boolean;
  linkedMemberId?: string | null;
  adminContact?: AdminWhatsAppContact | null;
  currentUserName?: string;
  currentUserRole?: UserRole;
  supervisorScope?: SupervisorScope;
  currentUserPhone?: string;
  memberRoleMap?: Record<string, ManagementRoleKey>;
  unenrolledManagementSubscribers?: ManagementSubscriber[];
  canEnrollManagement?: boolean;
  onEnrollManagementSubscribers?: (params: {
    monthlyAmount: number;
    startMonth: string;
  }) => Promise<void>;
  initialReportMode?: ReportMode;
  initialRemainingFundScope?: RemainingBalanceFundScope;
  initialReportModeNonce?: number;
  onNotify: (msg: string) => void;
}

export type ReportMode =
  | 'monthly'
  | 'period'
  | 'remaining'
  | 'individual'
  | 'detailed'
  | 'bereavement'
  | 'ramadan'
  | 'my-report';

export const ReportsView: React.FC<ReportsViewProps> = ({
  fund,
  members,
  payments,
  ramadanPayments = [],
  ramadanSettings = [],
  activityLogs,
  selectedMonth,
  canExportExcel,
  canViewGroupReports = true,
  canSendWhatsAppReports = true,
  canSendRamadanWhatsAppReports,
  isPersonalScopeOnly = false,
  linkedMemberId = null,
  adminContact = null,
  currentUserName = '',
  currentUserRole,
  supervisorScope,
  currentUserPhone = '',
  memberRoleMap = {},
  unenrolledManagementSubscribers = [],
  canEnrollManagement = false,
  onEnrollManagementSubscribers,
  initialReportMode,
  initialRemainingFundScope,
  initialReportModeNonce = 0,
  onNotify,
}) => {
  const personalOnly = isPersonalScopeOnly || !canViewGroupReports;
  const currentMonth = getCurrentMonthKey();
  const [mode, setMode] = useState<ReportMode>(
    personalOnly ? 'individual' : initialReportMode || 'monthly'
  );
  const [bereavementPeriodType, setBereavementPeriodType] = useState<'monthly' | 'period'>(
    'monthly'
  );
  const [bereavementMemberFilterId, setBereavementMemberFilterId] = useState<string>('all');
  const [bereavementDeductionFilter, setBereavementDeductionFilter] =
    useState<BereavementDeductionFilter>('all');
  const [bereavementSearchQuery, setBereavementSearchQuery] = useState('');
  const [ramadanPeriodType, setRamadanPeriodType] = useState<'monthly' | 'period'>('monthly');
  const [ramadanStatusFilter, setRamadanStatusFilter] = useState<DetailedStatusFilter>('all');
  const [ramadanSearchQuery, setRamadanSearchQuery] = useState('');
  const [myReportStyle, setMyReportStyle] = useState<'summary' | 'detailed'>('detailed');
  const [manualOwnMemberId, setManualOwnMemberId] = useState<string>('');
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

  useEffect(() => {
    if (!personalOnly && initialReportMode) {
      setMode(initialReportMode);
    }
  }, [personalOnly, initialReportMode, initialReportModeNonce]);

  const effectiveMode: ReportMode = personalOnly
    ? mode === 'detailed'
      ? 'detailed'
      : 'individual'
    : mode;

  // Identify the logged-in user's own subscribing member record.
  // For 'member' role (personalOnly), strictly linkedMemberId only.
  // For admin/supervisor/viewer, uses linkedMemberId first, then exact phone match as convenience.
  const ownSubscribedMember = useMemo(() => {
    if (linkedMemberId) {
      return members.find((m) => m.id === linkedMemberId) || null;
    }
    if (!personalOnly && currentUserPhone) {
      const myDigits = sanitizePhoneForWhatsApp(currentUserPhone);
      if (myDigits.length >= 7) {
        return (
          members.find((m) => sanitizePhoneForWhatsApp(m.phone) === myDigits) || null
        );
      }
    }
    return null;
  }, [linkedMemberId, personalOnly, currentUserPhone, members]);

  const ownMatchedByPhoneOnly = !personalOnly && !linkedMemberId && Boolean(ownSubscribedMember);
  const isMyReportMode = !personalOnly && effectiveMode === 'my-report';
  const showMyReportTab =
    !personalOnly &&
    (currentUserRole === 'admin' || currentUserRole === 'supervisor' || Boolean(ownSubscribedMember));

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
      if (
        bereavementMemberFilterId !== 'all' &&
        !members.some((m) => m.id === bereavementMemberFilterId)
      ) {
        setBereavementMemberFilterId('all');
      }
  }, [
    personalOnly,
    linkedMemberId,
    members,
    selectedMemberId,
    detailedMemberFilterId,
    bereavementMemberFilterId,
  ]);

  const paymentLookup = useMemo(() => {
    const map = new Map<string, MonthlyPayment>();
    payments.forEach((p) => {
      map.set(`${p.memberId}_${p.monthKey}`, p);
    });
    return map;
  }, [payments]);

  const isSingleMonthSelection =
    effectiveMode === 'monthly' ||
    (effectiveMode === 'bereavement' && bereavementPeriodType === 'monthly') ||
    (effectiveMode === 'ramadan' && ramadanPeriodType === 'monthly');
  const effectiveFrom = isSingleMonthSelection ? singleMonth : fromMonth;
  const effectiveTo = isSingleMonthSelection ? singleMonth : toMonth;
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
      let bereavementExpectedTotal = 0;
      let bereavementPaidTotal = 0;
      let bereavementRemainingTotal = 0;
      let netFundExpectedTotal = 0;
      let netFundPaidTotal = 0;

      rangeMonths.forEach((mKey) => {
        const payment = paymentLookup.get(`${member.id}_${mKey}`);
        if (!isMemberApplicableForMonth(member, mKey, payment)) return;
        const entry = resolveMemberMonthEntry(member, mKey, payment);
        monthsCount += 1;
        if (entry.status === 'paid') paidMonthsCount += 1;
        expectedTotal += entry.expectedAmount;
        paidTotal += entry.paidAmount;
        remainingTotal += entry.remainingAmount;
        bereavementExpectedTotal += entry.bereavementExpected;
        bereavementPaidTotal += entry.bereavementPaid;
        bereavementRemainingTotal += entry.bereavementRemaining;
        netFundExpectedTotal += entry.netFundExpected;
        netFundPaidTotal += entry.netFundPaid;
      });

      if (monthsCount > 0) {
        rows.push({
          member,
          monthsCount,
          paidMonthsCount,
          expectedTotal,
          paidTotal,
          remainingTotal,
          bereavementExpectedTotal,
          bereavementPaidTotal,
          bereavementRemainingTotal,
          netFundExpectedTotal,
          netFundPaidTotal,
        });
      }
    });
    return rows;
  }, [personalOnly, members, rangeMonths, paymentLookup]);

  // Individual / My-Report selected member (strictly locked to linkedMemberId when personalOnly is true)
  const selectedMember = useMemo(() => {
    if (personalOnly) {
      if (!linkedMemberId) return null;
      return members.find((m) => m.id === linkedMemberId) || null;
    }
    if (isMyReportMode) {
      if (ownSubscribedMember) return ownSubscribedMember;
      if (manualOwnMemberId) {
        return members.find((m) => m.id === manualOwnMemberId) || null;
      }
      return null;
    }
    return members.find((m) => m.id === selectedMemberId) || null;
  }, [
    personalOnly,
    linkedMemberId,
    isMyReportMode,
    ownSubscribedMember,
    manualOwnMemberId,
    members,
    selectedMemberId,
  ]);

  const isRenderingPersonalDetailed =
    (personalOnly && effectiveMode === 'detailed') ||
    (isMyReportMode && myReportStyle === 'detailed');
  const isRenderingDetailedView = effectiveMode === 'detailed' || isRenderingPersonalDetailed;
  const isIndividualScope =
    effectiveMode === 'individual' || isMyReportMode || personalOnly;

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
    if (personalOnly || isMyReportMode) {
      return selectedMember?.startMonth || currentMonth;
    }
    const validStarts = members
      .map((m) => m.startMonth)
      .filter((m) => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
      .sort();
    return validStarts[0] || currentMonth;
  }, [personalOnly, isMyReportMode, selectedMember, members, currentMonth]);

  const latestAdvancePaidMonth = useMemo(() => {
    const scopedMemberId = isIndividualScope ? selectedMember?.id || null : null;
    if (isIndividualScope && !scopedMemberId) return null;

    let maxMonth: string | null = null;
    const considerRecord = (memberId: string, monthKey: string, paidAmount: number) => {
      if (paidAmount <= 0 || monthKey <= currentMonth) return;
      if (scopedMemberId && memberId !== scopedMemberId) return;
      if (!maxMonth || monthKey > maxMonth) {
        maxMonth = monthKey;
      }
    };

    if (effectiveMode !== 'ramadan') {
      payments.forEach((p) => considerRecord(p.memberId, p.monthKey, p.paidAmount));
    }
    if (effectiveMode === 'ramadan' || effectiveMode === 'remaining') {
      ramadanPayments.forEach((p) => considerRecord(p.memberId, p.monthKey, p.paidAmount));
    }
    return maxMonth;
  }, [isIndividualScope, selectedMember, effectiveMode, payments, ramadanPayments, currentMonth]);

  // Detailed Report Entries (strictly isolated to selectedMember when personalOnly or my-report)
  const detailedEntries = useMemo(() => {
    const normalizedQuery = detailedSearchQuery.trim().toLowerCase();
    if (personalOnly || isMyReportMode) {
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
    isMyReportMode,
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
    if (personalOnly || isMyReportMode) return [];
    const summaries: DetailedMonthSummary[] = [];
    rangeMonths.forEach((mKey) => {
      const mEntries = detailedEntries.filter((e) => e.monthKey === mKey);
      if (mEntries.length === 0) return;
      const expectedTotal = mEntries.reduce((s, e) => s + e.expectedAmount, 0);
      const paidTotal = mEntries.reduce((s, e) => s + e.paidAmount, 0);
      const remainingTotal = mEntries.reduce((s, e) => s + e.remainingAmount, 0);
      const bereavementExpectedTotal = mEntries.reduce((s, e) => s + e.bereavementExpected, 0);
      const bereavementPaidTotal = mEntries.reduce((s, e) => s + e.bereavementPaid, 0);
      const netFundPaidTotal = mEntries.reduce((s, e) => s + e.netFundPaid, 0);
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
        bereavementExpectedTotal,
        bereavementPaidTotal,
        netFundPaidTotal,
      });
    });
    return summaries;
  }, [personalOnly, isMyReportMode, rangeMonths, detailedEntries]);

  const detailedMemberSummaries: GroupPeriodMemberSummary[] = useMemo(() => {
    if (personalOnly || isMyReportMode) return [];
    const map = new Map<string, GroupPeriodMemberSummary>();
    detailedEntries.forEach((entry) => {
      const existing = map.get(entry.member.id);
      if (existing) {
        existing.monthsCount += 1;
        if (entry.status === 'paid') existing.paidMonthsCount += 1;
        existing.expectedTotal += entry.expectedAmount;
        existing.paidTotal += entry.paidAmount;
        existing.remainingTotal += entry.remainingAmount;
        existing.bereavementExpectedTotal =
          (existing.bereavementExpectedTotal ?? 0) + entry.bereavementExpected;
        existing.bereavementPaidTotal =
          (existing.bereavementPaidTotal ?? 0) + entry.bereavementPaid;
        existing.bereavementRemainingTotal =
          (existing.bereavementRemainingTotal ?? 0) + entry.bereavementRemaining;
        existing.netFundExpectedTotal =
          (existing.netFundExpectedTotal ?? 0) + entry.netFundExpected;
        existing.netFundPaidTotal = (existing.netFundPaidTotal ?? 0) + entry.netFundPaid;
      } else {
        map.set(entry.member.id, {
          member: entry.member,
          monthsCount: 1,
          paidMonthsCount: entry.status === 'paid' ? 1 : 0,
          expectedTotal: entry.expectedAmount,
          paidTotal: entry.paidAmount,
          remainingTotal: entry.remainingAmount,
          bereavementExpectedTotal: entry.bereavementExpected,
          bereavementPaidTotal: entry.bereavementPaid,
          bereavementRemainingTotal: entry.bereavementRemaining,
          netFundExpectedTotal: entry.netFundExpected,
          netFundPaidTotal: entry.netFundPaid,
        });
      }
    });
    return Array.from(map.values());
  }, [personalOnly, isMyReportMode, detailedEntries]);

  // Bereavement Support Fund ("صندوق دعم حالات الوفاة") dedicated report entries & summaries
  const bereavementEntries = useMemo(() => {
    if (personalOnly) return [];
    const normalizedQuery = bereavementSearchQuery.trim().toLowerCase();
    const scopedMembers =
      bereavementMemberFilterId === 'all'
        ? members
        : members.filter((m) => m.id === bereavementMemberFilterId);

    const rows: ReturnType<typeof resolveMemberMonthEntry>[] = [];
    rangeMonths.forEach((mKey) => {
      scopedMembers.forEach((member) => {
        const payment = paymentLookup.get(`${member.id}_${mKey}`);
        if (!isMemberApplicableForMonth(member, mKey, payment)) return;
        const entry = resolveMemberMonthEntry(member, mKey, payment);
        if (
          bereavementDeductionFilter === 'deducted' &&
          entry.bereavementPaid < entry.bereavementExpected
        ) {
          return;
        }
        if (bereavementDeductionFilter === 'pending' && entry.bereavementRemaining <= 0) {
          return;
        }
        if (normalizedQuery) {
          const haystack = `${member.name} ${member.relation} ${member.phone} ${formatMonthArabic(mKey)} ${mKey}`.toLowerCase();
          if (!haystack.includes(normalizedQuery)) return;
        }
        rows.push(entry);
      });
    });
    return rows;
  }, [
    personalOnly,
    bereavementSearchQuery,
    bereavementMemberFilterId,
    members,
    rangeMonths,
    paymentLookup,
    bereavementDeductionFilter,
  ]);

  const bereavementMonthSummaries: BereavementMonthSummaryRow[] = useMemo(() => {
    if (personalOnly) return [];
    const summaries: BereavementMonthSummaryRow[] = [];
    let cumulative = 0;
    rangeMonths.forEach((mKey) => {
      const mEntries = bereavementEntries.filter((e) => e.monthKey === mKey);
      if (mEntries.length === 0) return;
      const bereavementExpectedTotal = mEntries.reduce((s, e) => s + e.bereavementExpected, 0);
      const bereavementPaidTotal = mEntries.reduce((s, e) => s + e.bereavementPaid, 0);
      const bereavementRemainingTotal = mEntries.reduce((s, e) => s + e.bereavementRemaining, 0);
      const grossPaidTotal = mEntries.reduce((s, e) => s + e.paidAmount, 0);
      const netFundPaidTotal = mEntries.reduce((s, e) => s + e.netFundPaid, 0);
      const deductedSubscribersCount = mEntries.filter(
        (e) => e.bereavementExpected > 0 && e.bereavementRemaining <= 0
      ).length;
      cumulative = Math.round((cumulative + bereavementPaidTotal) * 1000) / 1000;
      summaries.push({
        monthKey: mKey,
        subscribersCount: mEntries.length,
        deductedSubscribersCount,
        grossPaidTotal,
        bereavementExpectedTotal,
        bereavementPaidTotal,
        bereavementRemainingTotal,
        netFundPaidTotal,
        cumulativeBereavementPaid: cumulative,
      });
    });
    return summaries;
  }, [personalOnly, rangeMonths, bereavementEntries]);

  const bereavementMemberSummaries: BereavementMemberSummaryRow[] = useMemo(() => {
    if (personalOnly) return [];
    const map = new Map<string, BereavementMemberSummaryRow>();
    bereavementEntries.forEach((entry) => {
      const isDeducted = entry.bereavementExpected > 0 && entry.bereavementRemaining <= 0;
      const existing = map.get(entry.member.id);
      if (existing) {
        existing.monthsCount += 1;
        if (isDeducted) existing.deductedMonthsCount += 1;
        existing.grossPaidTotal += entry.paidAmount;
        existing.bereavementExpectedTotal += entry.bereavementExpected;
        existing.bereavementPaidTotal += entry.bereavementPaid;
        existing.bereavementRemainingTotal += entry.bereavementRemaining;
        existing.netFundPaidTotal += entry.netFundPaid;
      } else {
        map.set(entry.member.id, {
          member: entry.member,
          monthsCount: 1,
          deductedMonthsCount: isDeducted ? 1 : 0,
          grossPaidTotal: entry.paidAmount,
          bereavementExpectedTotal: entry.bereavementExpected,
          bereavementPaidTotal: entry.bereavementPaid,
          bereavementRemainingTotal: entry.bereavementRemaining,
          netFundPaidTotal: entry.netFundPaid,
        });
      }
    });
    return Array.from(map.values());
  }, [personalOnly, bereavementEntries]);

  const bereavementMemberFilterLabel = useMemo(() => {
    if (bereavementMemberFilterId === 'all') return 'جميع المشتركين';
    return members.find((m) => m.id === bereavementMemberFilterId)?.name || 'مشترك محدد';
  }, [bereavementMemberFilterId, members]);

  const ramadanSettingByMember = useMemo(() => {
    const map = new Map<string, RamadanMemberSetting>();
    ramadanSettings.forEach((s) => map.set(s.memberId, s));
    return map;
  }, [ramadanSettings]);

  const ramadanPaymentLookup = useMemo(() => {
    const map = new Map<string, RamadanPayment>();
    ramadanPayments.forEach((p) => {
      map.set(`${p.memberId}_${p.monthKey}`, p);
    });
    return map;
  }, [ramadanPayments]);

  const ramadanEntries = useMemo(() => {
    if (personalOnly) return [];
    const normalizedQuery = ramadanSearchQuery.trim().toLowerCase();
    const rows: ReturnType<typeof resolveMemberRamadanEntry>[] = [];
    rangeMonths.forEach((mKey) => {
      members.forEach((member) => {
        const setting = ramadanSettingByMember.get(member.id);
        const payment = ramadanPaymentLookup.get(`${member.id}_${mKey}`);
        if (!isMemberApplicableForRamadanMonth(member, mKey, setting, payment)) return;
        const entry = resolveMemberRamadanEntry(member, mKey, setting, payment);
        if (ramadanStatusFilter !== 'all' && entry.status !== ramadanStatusFilter) return;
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
    ramadanSearchQuery,
    rangeMonths,
    members,
    ramadanSettingByMember,
    ramadanPaymentLookup,
    ramadanStatusFilter,
  ]);

  const ramadanMonthSummaries: RamadanMonthSummaryRow[] = useMemo(() => {
    if (personalOnly) return [];
    const summaries: RamadanMonthSummaryRow[] = [];
    let cumulativePaid = 0;
    rangeMonths.forEach((mKey) => {
      const mEntries = ramadanEntries.filter((e) => e.monthKey === mKey);
      if (mEntries.length === 0) return;
      const expectedTotal = mEntries.reduce((s, e) => s + e.expectedAmount, 0);
      const paidTotal = mEntries.reduce((s, e) => s + e.paidAmount, 0);
      const remainingTotal = mEntries.reduce((s, e) => s + e.remainingAmount, 0);
      cumulativePaid = Math.round((cumulativePaid + paidTotal) * 1000) / 1000;
      summaries.push({
        monthKey: mKey,
        subscribersCount: mEntries.length,
        paidCount: mEntries.filter((e) => e.status === 'paid').length,
        partialCount: mEntries.filter((e) => e.status === 'partial').length,
        unpaidCount: mEntries.filter((e) => e.status === 'unpaid').length,
        expectedTotal,
        paidTotal,
        remainingTotal,
        cumulativePaid,
      });
    });
    return summaries;
  }, [personalOnly, rangeMonths, ramadanEntries]);

  const ramadanMemberSummaries: RamadanMemberPeriodSummary[] = useMemo(() => {
    if (personalOnly) return [];
    const map = new Map<string, RamadanMemberPeriodSummary>();
    ramadanEntries.forEach((entry) => {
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
          configuredMonthlyAmount: entry.configuredMonthlyAmount,
          monthsCount: 1,
          paidMonthsCount: entry.status === 'paid' ? 1 : 0,
          expectedTotal: entry.expectedAmount,
          paidTotal: entry.paidAmount,
          remainingTotal: entry.remainingAmount,
        });
      }
    });
    return Array.from(map.values());
  }, [personalOnly, ramadanEntries]);

  const detailedMemberFilterLabel = useMemo(() => {
    if (personalOnly || isMyReportMode) return selectedMember?.name || '';
    if (detailedMemberFilterId === 'all') return 'جميع الأفراد';
    return members.find((m) => m.id === detailedMemberFilterId)?.name || 'فرد محدد';
  }, [personalOnly, isMyReportMode, selectedMember, detailedMemberFilterId, members]);

  const totals = useMemo(() => {
    if (isIndividualScope) {
      const expected = individualEntries.reduce((s, e) => s + e.expectedAmount, 0);
      const paid = individualEntries.reduce((s, e) => s + e.paidAmount, 0);
      const remaining = individualEntries.reduce((s, e) => s + e.remainingAmount, 0);
      const bereavementExpected = individualEntries.reduce((s, e) => s + e.bereavementExpected, 0);
      const bereavementPaid = individualEntries.reduce((s, e) => s + e.bereavementPaid, 0);
      const netFundPaid = individualEntries.reduce((s, e) => s + e.netFundPaid, 0);
      const rate = expected > 0 ? Math.min(100, Math.round((paid / expected) * 100)) : 0;
      return {
        expected,
        paid,
        remaining,
        rate,
        bereavementExpected,
        bereavementPaid,
        netFundPaid,
      };
    }
    const expected = groupMemberSummaries.reduce((s, r) => s + r.expectedTotal, 0);
    const paid = groupMemberSummaries.reduce((s, r) => s + r.paidTotal, 0);
    const remaining = groupMemberSummaries.reduce((s, r) => s + r.remainingTotal, 0);
    const bereavementExpected = groupMemberSummaries.reduce(
      (s, r) => s + (r.bereavementExpectedTotal ?? 0),
      0
    );
    const bereavementPaid = groupMemberSummaries.reduce(
      (s, r) => s + (r.bereavementPaidTotal ?? 0),
      0
    );
    const netFundPaid = groupMemberSummaries.reduce((s, r) => s + (r.netFundPaidTotal ?? 0), 0);
    const rate = expected > 0 ? Math.min(100, Math.round((paid / expected) * 100)) : 0;
    return {
      expected,
      paid,
      remaining,
      rate,
      bereavementExpected,
      bereavementPaid,
      netFundPaid,
    };
  }, [isIndividualScope, individualEntries, groupMemberSummaries]);

  const enrolledManagementMembers = useMemo(() => {
    if (personalOnly) return [];
    return members
      .filter((m) => Boolean(memberRoleMap[m.id]))
      .sort((a, b) => {
        const ra = memberRoleMap[a.id];
        const rb = memberRoleMap[b.id];
        if (ra === rb) return a.name.localeCompare(b.name, 'ar');
        return ra === 'admin' ? -1 : 1;
      });
  }, [personalOnly, members, memberRoleMap]);

  const includedManagementSummaryNote = useMemo(() => {
    if (personalOnly || isIndividualScope) return '';
    const hasAdmin = groupMemberSummaries.some((r) => memberRoleMap[r.member.id] === 'admin');
    const hasSupervisor = groupMemberSummaries.some(
      (r) => memberRoleMap[r.member.id] === 'supervisor'
    );
    if (hasAdmin && hasSupervisor) {
      return 'يشمل مدير النظام ومشرف الصندوق ضمن الأعضاء المشتركين';
    }
    if (hasAdmin) return 'يشمل مدير النظام ضمن الأعضاء المشتركين';
    if (hasSupervisor) return 'يشمل مشرف الصندوق ضمن الأعضاء المشتركين';
    return '';
  }, [personalOnly, isIndividualScope, groupMemberSummaries, memberRoleMap]);

  const getMemberOptionSuffix = (memberId: string): string => {
    const role = memberRoleMap[memberId];
    const roleText =
      role === 'admin' ? 'مدير النظام' : role === 'supervisor' ? 'مشرف الصندوق' : '';
    const isOwn = ownSubscribedMember?.id === memberId;
    const parts = [roleText, isOwn ? 'حسابي الشخصي' : ''].filter(Boolean);
    return parts.length > 0 ? ` — (${parts.join(' · ')})` : '';
  };

  const whatsappText = useMemo(() => {
    const selectedRole = selectedMember ? memberRoleMap[selectedMember.id] : undefined;
    const selectedRoleLabel =
      selectedRole === 'admin'
        ? 'مدير النظام'
        : selectedRole === 'supervisor'
          ? 'مشرف الصندوق'
          : undefined;

    if (isMyReportMode) {
      if (!selectedMember) return '';
      return buildIndividualReportMessage({
        fundName: fund.fundName,
        member: selectedMember,
        fromMonth: effectiveFrom,
        toMonth: effectiveTo,
        entries: myReportStyle === 'detailed' ? detailedEntries : individualEntries,
        currency: fund.currency,
        memberRoleLabel: selectedRoleLabel,
      });
    }
    if (effectiveMode === 'ramadan') {
      if (personalOnly) return '';
      return buildRamadanReportMessage({
        mainFundName: fund.fundName,
        fromMonth: effectiveFrom,
        toMonth: effectiveTo,
        monthSummaries: ramadanMonthSummaries,
        memberSummaries: ramadanMemberSummaries,
        currency: fund.currency,
        includePaidList,
        includeUnpaidList,
        memberRoles: memberRoleMap,
      });
    }
    if (effectiveMode === 'bereavement') {
      if (personalOnly) return '';
      return buildBereavementReportMessage({
        mainFundName: fund.fundName,
        fromMonth: effectiveFrom,
        toMonth: effectiveTo,
        monthSummaries: bereavementMonthSummaries,
        memberSummaries: bereavementMemberSummaries,
        currency: fund.currency,
        includePaidList,
        includeUnpaidList,
        memberRoles: memberRoleMap,
      });
    }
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
        memberRoles: memberRoleMap,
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
        memberRoleLabel: selectedRoleLabel,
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
      memberRoles: memberRoleMap,
    });
  }, [
    isMyReportMode,
    myReportStyle,
    effectiveMode,
    personalOnly,
    selectedMember,
    memberRoleMap,
    fund.fundName,
    fund.currency,
    effectiveFrom,
    effectiveTo,
    individualEntries,
    detailedEntries,
    groupMemberSummaries,
    detailedMonthSummaries,
    detailedMemberSummaries,
    bereavementMonthSummaries,
    bereavementMemberSummaries,
    ramadanMonthSummaries,
    ramadanMemberSummaries,
    detailedStatusFilter,
    detailedMemberFilterLabel,
    includePaidList,
    includeUnpaidList,
  ]);

  const whatsappUrl =
    (effectiveMode === 'individual' || isMyReportMode) && selectedMember
      ? getWhatsAppUrl(whatsappText, selectedMember.phone)
      : getWhatsAppUrl(whatsappText);

  const hasPersonalPhone =
    (effectiveMode === 'individual' || isMyReportMode) &&
    selectedMember &&
    sanitizePhoneForWhatsApp(selectedMember.phone).length >= 7;

  const senderDisplayName = selectedMember?.name || currentUserName || 'عضو الصندوق';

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
      <div className="space-y-4">
        {!personalOnly && onEnrollManagementSubscribers && (
          <ManagementEnrollmentBanner
            fund={fund}
            members={members}
            unenrolledSubscribers={unenrolledManagementSubscribers}
            canEnroll={canEnrollManagement}
            onEnroll={onEnrollManagementSubscribers}
          />
        )}
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-14 text-center space-y-2">
          <h3 className="text-lg font-bold font-display text-slate-900">لا توجد بيانات لإصدار التقارير</h3>
          <p className="text-sm text-slate-600">
            أضف أفراد العائلة أولاً (أو أدرج مدير النظام ومشرف الصندوق كأعضاء مشتركين أعلاه) لتتمكن من إصدار التقارير الشهرية والفردية ومشاركتها عبر واتساب.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!personalOnly && onEnrollManagementSubscribers && (
        <ManagementEnrollmentBanner
          fund={fund}
          members={members}
          unenrolledSubscribers={unenrolledManagementSubscribers}
          canEnroll={canEnrollManagement}
          onEnroll={onEnrollManagementSubscribers}
        />
      )}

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
                  { id: 'remaining', label: 'المبالغ المتبقية للفترة' },
                  { id: 'individual', label: 'تقرير فردي' },
                  { id: 'detailed', label: 'تقرير مفصل' },
                  { id: 'bereavement', label: BEREAVEMENT_FUND_NAME },
                  { id: 'ramadan', label: 'صندوق شهر رمضان' },
                  ...(showMyReportTab
                    ? [{ id: 'my-report' as const, label: 'تقريري الشخصي' }]
                    : []),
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

          {!isSingleMonthSelection && (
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
                  setToMonth(latestAdvancePaidMonth || currentMonth);
                }}
                className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                منذ البداية
              </button>
              {latestAdvancePaidMonth && (
                <button
                  type="button"
                  onClick={() => {
                    setFromMonth(currentMonth);
                    setToMonth(latestAdvancePaidMonth);
                  }}
                  className="px-2.5 py-1.5 text-xs bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  المدفوع مقدماً (حتى {formatMonthArabic(latestAdvancePaidMonth)})
                </button>
              )}
            </div>
          )}
        </div>

        {/* Admin / Supervisor Personal Subscriber Header */}
        {isMyReportMode && (
          <div className="bg-teal-50/70 border border-teal-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs sm:text-sm font-bold text-teal-950 flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-teal-700 shrink-0" />
                <span>
                  تقريري الشخصي كعضو مشترك
                  {currentUserRole ? ` (${ROLE_LABELS[currentUserRole]})` : ''}
                  {selectedMember ? ` — ${selectedMember.name}` : ''}
                </span>
              </div>
              <p className="text-[11px] text-teal-900/80">
                {ownMatchedByPhoneOnly
                  ? 'تم التعرف على سجل اشتراكك تلقائياً عبر رقم الجوال؛ يمكنك ربطه بشكل دائم من لوحة إدارة المستخدمين.'
                  : !ownSubscribedMember
                    ? 'اختر سجل اشتراكك من القائمة أدناه لإصدار تقريرك فوراً، أو اربطه بشكل دائم من لوحة إدارة المستخدمين.'
                    : 'سجل اشتراكك الشخصي مربوط بحسابك ويمكنك طباعته أو تصديره إلى Excel.'}
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-white border border-teal-200 rounded-lg self-start shrink-0">
              {(
                [
                  { id: 'detailed', label: 'تقرير مفصل' },
                  { id: 'summary', label: 'ملخص' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMyReportStyle(opt.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    myReportStyle === opt.id
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {effectiveMode === 'bereavement' && !personalOnly && (
          <div className="bg-teal-50/70 border border-teal-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs sm:text-sm font-bold text-teal-950">
                تقارير {BEREAVEMENT_FUND_NAME} (استقطاع {formatAmount(BEREAVEMENT_MONTHLY_DEDUCTION, fund.currency)} شهرياً من كل مشترك)
              </div>
              <p className="text-[11px] text-teal-900/80">
                يُخصم {formatAmount(BEREAVEMENT_MONTHLY_DEDUCTION, fund.currency)} شهرياً بشكل تلقائي من اشتراك كل مشترك ويُضاف إلى {BEREAVEMENT_FUND_NAME}، ويُرحّل الباقي كصافي لصندوق العائلة.
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-white border border-teal-200 rounded-lg self-start shrink-0">
              {(
                [
                  { id: 'monthly', label: 'تقرير شهري' },
                  { id: 'period', label: 'فترة محددة / تراكمي' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBereavementPeriodType(opt.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    bereavementPeriodType === opt.id
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {effectiveMode === 'ramadan' && !personalOnly && (
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs sm:text-sm font-bold text-amber-950">
                تقارير {RAMADAN_FUND_NAME} ({formatAmount(RAMADAN_DEFAULT_AMOUNT, fund.currency)} شهرياً افتراضياً مع إمكانية تخصيص المبلغ)
              </div>
              <p className="text-[11px] text-amber-900/80">
                يُظهر حالة تحصيل اشتراكات جمع شهر رمضان الشهرية أو التراكمية للمشتركين المحددين مع إمكانية الطباعة والمشاركة عبر واتساب والتصدير إلى Excel.
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-white border border-amber-200 rounded-lg self-start shrink-0">
              {(
                [
                  { id: 'monthly', label: 'تقرير شهري' },
                  { id: 'period', label: 'فترة محددة / تراكمي' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRamadanPeriodType(opt.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    ramadanPeriodType === opt.id
                      ? 'bg-amber-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div
          className={`grid grid-cols-1 gap-3 ${
            isRenderingDetailedView || effectiveMode === 'bereavement' || effectiveMode === 'ramadan'
              ? 'sm:grid-cols-2 lg:grid-cols-4'
              : 'sm:grid-cols-3'
          }`}
        >
          {isSingleMonthSelection ? (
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

          {effectiveMode === 'ramadan' && !personalOnly && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">حالة السداد</label>
                <select
                  value={ramadanStatusFilter}
                  onChange={(e) => setRamadanStatusFilter(e.target.value as DetailedStatusFilter)}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white"
                >
                  <option value="all">جميع الحالات</option>
                  <option value="paid">مدفوع</option>
                  <option value="partial">جزئي</option>
                  <option value="unpaid">لم يدفع</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  بحث بالاسم أو الملاحظة
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={ramadanSearchQuery}
                    onChange={(e) => setRamadanSearchQuery(e.target.value)}
                    placeholder="ابحث باسم المشترك..."
                    className="w-full h-11 pr-10 pl-3 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>
            </>
          )}

          {isMyReportMode && !ownSubscribedMember && (
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                اختر سجل اشتراكك الشخصي
              </label>
              <select
                value={manualOwnMemberId}
                onChange={(e) => setManualOwnMemberId(e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white"
              >
                <option value="">اختر اسمك من قائمة أفراد العائلة...</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({formatAmount(m.monthlyAmount, fund.currency)})
                  </option>
                ))}
              </select>
            </div>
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
                    {m.name}
                    {getMemberOptionSuffix(m.id)} ({formatAmount(m.monthlyAmount, fund.currency)})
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
                    {m.name}
                    {getMemberOptionSuffix(m.id)} ({formatAmount(m.monthlyAmount, fund.currency)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {isRenderingDetailedView && (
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

          {effectiveMode === 'bereavement' && !personalOnly && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  تصفية حسب المشترك
                </label>
                <select
                  value={bereavementMemberFilterId}
                  onChange={(e) => setBereavementMemberFilterId(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white"
                >
                  <option value="all">جميع المشتركين ({members.length})</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {getMemberOptionSuffix(m.id)} ({formatAmount(m.monthlyAmount, fund.currency)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  حالة تحصيل الاستقطاع
                </label>
                <select
                  value={bereavementDeductionFilter}
                  onChange={(e) =>
                    setBereavementDeductionFilter(e.target.value as BereavementDeductionFilter)
                  }
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white"
                >
                  <option value="all">جميع الحالات</option>
                  <option value="deducted">تم تحصيل الاستقطاع (2 د.ب)</option>
                  <option value="pending">لم يُحصّل بعد</option>
                </select>
              </div>
            </>
          )}
        </div>

        {effectiveMode === 'individual' && !personalOnly && enrolledManagementMembers.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
            <span className="text-xs font-medium text-slate-500">وصول سريع لتقارير الإدارة المشتركة:</span>
            {enrolledManagementMembers.map((mgmtMember) => {
              const roleKey = memberRoleMap[mgmtMember.id];
              const isSelected = selectedMemberId === mgmtMember.id;
              return (
                <button
                  key={mgmtMember.id}
                  type="button"
                  onClick={() => setSelectedMemberId(mgmtMember.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                  }`}
                >
                  <span>{mgmtMember.name}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded ${
                      isSelected
                        ? 'bg-teal-800/80 text-teal-50'
                        : roleKey === 'admin'
                          ? 'bg-teal-100 text-teal-800'
                          : 'bg-indigo-100 text-indigo-800'
                    }`}
                  >
                    {roleKey === 'admin' ? 'مدير النظام' : 'مشرف الصندوق'}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {(isRenderingDetailedView || effectiveMode === 'bereavement') && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={
                effectiveMode === 'bereavement' ? bereavementSearchQuery : detailedSearchQuery
              }
              onChange={(e) =>
                effectiveMode === 'bereavement'
                  ? setBereavementSearchQuery(e.target.value)
                  : setDetailedSearchQuery(e.target.value)
              }
              placeholder={
                effectiveMode === 'bereavement'
                  ? 'ابحث باسم المشترك أو صلة القرابة أو الشهر في صندوق دعم حالات الوفاة...'
                  : personalOnly || isMyReportMode
                    ? 'ابحث بالشهر أو الملاحظة أو التاريخ...'
                    : 'ابحث باسم الفرد أو صلة القرابة أو الملاحظة أو الشهر...'
              }
              className="w-full h-10 pr-10 pl-3 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400"
            />
          </div>
        )}
      </div>

      {isMyReportMode && !selectedMember ? (
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-12 text-center space-y-2">
          <h3 className="text-base font-bold font-display text-slate-900">
            اختر سجل اشتراكك الشخصي لإصدار التقرير
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            لم يتم ربط حسابك بسجل مشترك حتى الآن. اختر اسمك من القائمة أعلاه لإصدار تقريرك فوراً،
            أو أضف نفسك في تبويب «أفراد العائلة» ثم اربط حسابك من «الإدارة والسجل ← إدارة المستخدمين».
          </p>
        </div>
      ) : effectiveMode === 'remaining' && !personalOnly ? (
        <RemainingBalancesReportSection
          fund={fund}
          members={members}
          payments={payments}
          ramadanPayments={ramadanPayments}
          ramadanSettings={ramadanSettings}
          fromMonth={effectiveFrom}
          toMonth={effectiveTo}
          rangeMonths={rangeMonths}
          currentUserRole={currentUserRole}
          supervisorScope={supervisorScope}
          initialFundScope={initialRemainingFundScope}
          initialScopeNonce={initialReportModeNonce}
          canExportExcel={canExportExcel}
          canSendMonthlyReminders={canSendWhatsAppReports}
          canSendRamadanReminders={canSendRamadanWhatsAppReports ?? canSendWhatsAppReports}
          memberRoleMap={memberRoleMap}
          onSelectIndividualMember={(memberId) => {
            setSelectedMemberId(memberId);
            setMode('individual');
          }}
          onNotify={onNotify}
        />
      ) : effectiveMode === 'ramadan' && !personalOnly ? (
        <RamadanFundReportSection
          fund={fund}
          fromMonth={effectiveFrom}
          toMonth={effectiveTo}
          rangeMonths={rangeMonths}
          entries={ramadanEntries}
          monthSummaries={ramadanMonthSummaries}
          memberSummaries={ramadanMemberSummaries}
          statusFilterLabel={
            ramadanStatusFilter === 'all'
              ? 'جميع الحالات'
              : getStatusLabelArabic(ramadanStatusFilter)
          }
          includePaidList={includePaidList}
          includeUnpaidList={includeUnpaidList}
          onChangeIncludePaidList={setIncludePaidList}
          onChangeIncludeUnpaidList={setIncludeUnpaidList}
          canExportExcel={canExportExcel}
          canSendWhatsAppReports={canSendRamadanWhatsAppReports ?? canSendWhatsAppReports}
          exportingExcel={exportingExcel}
          whatsappText={whatsappText}
          whatsappUrl={whatsappUrl}
          copied={copied}
          adminContact={adminContact}
          senderName={senderDisplayName}
          memberRoleMap={memberRoleMap}
          onCopy={handleCopy}
          onExportExcel={async () => {
            setExportingExcel(true);
            try {
              const { exportRamadanReportToExcel } = await import('../utils/excel');
              exportRamadanReportToExcel({
                fund,
                members,
                ramadanPayments,
                ramadanSettings,
                fromMonth: effectiveFrom,
                toMonth: effectiveTo,
                statusFilter: ramadanStatusFilter,
                searchQuery: ramadanSearchQuery,
              });
              onNotify(`تم تصدير تقرير ${RAMADAN_FUND_NAME} إلى Excel بنجاح.`);
            } catch {
              onNotify('تعذّر تصدير ملف Excel. يرجى المحاولة مجدداً.');
            } finally {
              setExportingExcel(false);
            }
          }}
        />
      ) : effectiveMode === 'bereavement' && !personalOnly ? (
        <BereavementFundReportSection
          fund={fund}
          fromMonth={effectiveFrom}
          toMonth={effectiveTo}
          rangeMonths={rangeMonths}
          entries={bereavementEntries}
          monthSummaries={bereavementMonthSummaries}
          memberSummaries={bereavementMemberSummaries}
          deductionFilter={bereavementDeductionFilter}
          memberFilterLabel={bereavementMemberFilterLabel}
          includePaidList={includePaidList}
          includeUnpaidList={includeUnpaidList}
          onChangeIncludePaidList={setIncludePaidList}
          onChangeIncludeUnpaidList={setIncludeUnpaidList}
          canExportExcel={canExportExcel}
          canSendWhatsAppReports={canSendWhatsAppReports}
          exportingExcel={exportingExcel}
          whatsappText={whatsappText}
          whatsappUrl={whatsappUrl}
          copied={copied}
          adminContact={adminContact}
          senderName={senderDisplayName}
          memberRoleMap={memberRoleMap}
          onCopy={handleCopy}
          onExportExcel={async () => {
            setExportingExcel(true);
            try {
              const { exportBereavementReportToExcel } = await import('../utils/excel');
              exportBereavementReportToExcel({
                fund,
                members,
                payments,
                fromMonth: effectiveFrom,
                toMonth: effectiveTo,
                memberFilterId: bereavementMemberFilterId,
                deductionFilter: bereavementDeductionFilter,
                searchQuery: bereavementSearchQuery,
              });
              onNotify(`تم تصدير تقرير ${BEREAVEMENT_FUND_NAME} إلى Excel بنجاح.`);
            } catch {
              onNotify('تعذّر تصدير ملف Excel. يرجى المحاولة مجدداً.');
            } finally {
              setExportingExcel(false);
            }
          }}
        />
      ) : isRenderingDetailedView ? (
        <DetailedReportSection
          fund={fund}
          personalOnly={personalOnly || isMyReportMode}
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
          adminContact={adminContact}
          senderName={senderDisplayName}
          memberRoleMap={memberRoleMap}
          onCopy={handleCopy}
          onExportExcel={async () => {
            setExportingExcel(true);
            try {
              if (personalOnly || isMyReportMode) {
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
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold font-display text-slate-900">
                {isIndividualScope && selectedMember
                  ? personalOnly || isMyReportMode
                    ? `تقريري الشخصي — ${selectedMember.name}`
                    : `تقرير فردي — ${selectedMember.name}`
                  : `تقرير ${fund.fundName}`}
              </h3>
              {isIndividualScope && selectedMember && (
                <ManagementRoleBadge role={memberRoleMap[selectedMember.id]} />
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {effectiveFrom === effectiveTo
                ? `شهر ${formatMonthArabic(effectiveFrom)}`
                : `الفترة من ${formatMonthArabic(effectiveFrom)} إلى ${formatMonthArabic(effectiveTo)}`}
              {` · ${rangeMonths.length} ${rangeMonths.length === 1 ? 'شهر' : 'أشهر'}`}
              {includedManagementSummaryNote ? ` · ${includedManagementSummaryNote}` : ''}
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

          {/* 2 BHD Bereavement Fund Deduction & Net Main Fund Split Strip */}
          <div className="px-5 py-2.5 bg-teal-50/50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-700">
              مخصوم لـ <strong>{BEREAVEMENT_FUND_NAME}</strong> ({formatAmount(BEREAVEMENT_MONTHLY_DEDUCTION, fund.currency)}/مشترك شهرياً):{' '}
              <strong className="font-mono text-teal-800" dir="ltr">
                {formatAmount(totals.bereavementPaid, fund.currency)}
              </strong>{' '}
              <span className="text-slate-500">
                من{' '}
                <span className="font-mono" dir="ltr">
                  {formatAmount(totals.bereavementExpected, fund.currency)}
                </span>
              </span>
            </span>
            <span className="text-slate-700">
              صافي <strong>{fund.fundName}</strong> بعد الخصم:{' '}
              <strong className="font-mono text-emerald-700" dir="ltr">
                {formatAmount(totals.netFundPaid, fund.currency)}
              </strong>
            </span>
          </div>

          {/* Report Breakdown Table */}
          {isIndividualScope ? (
            individualEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                {personalOnly || isMyReportMode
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
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{formatMonthArabic(entry.monthKey)}</span>
                            {entry.monthKey > currentMonth && entry.paidAmount > 0 && (
                              <span className="inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                مدفوع مقدماً
                              </span>
                            )}
                          </div>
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
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{row.member.name}</span>
                          <ManagementRoleBadge role={memberRoleMap[row.member.id]} />
                        </div>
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
                  {isIndividualScope
                    ? 'مشاركة التقرير الشخصي عبر واتساب'
                    : 'مشاركة التقرير عبر واتساب'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {isIndividualScope && selectedMember
                    ? hasPersonalPhone
                      ? `سيتم توجيه التقرير مباشرة إلى رقم واتساب ${selectedMember.name}.`
                      : 'لا يوجد رقم واتساب مسجل لهذا الفرد — سيُفتح واتساب لاختيار جهة الاتصال.'
                    : 'معاينة فورية للنص المنسق الجاهز للإرسال إلى مجموعة العائلة على واتساب.'}
                </p>
              </div>

              {!isIndividualScope && (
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
                تصدير التقرير والتواصل مع الإدارة
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                يمكنك طباعة تقريرك أو تصدير سجلك إلى Excel، أو مراسلة مدير النظام أو مشرف الصندوق مباشرة عبر واتساب لأي استفسار.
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
                    {isIndividualScope && hasPersonalPhone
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
                disabled={exportingExcel || ((personalOnly || isMyReportMode) && !selectedMember)}
                onClick={async () => {
                  setExportingExcel(true);
                  try {
                    if (personalOnly || (isIndividualScope && selectedMember)) {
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
                        personalOnly || isMyReportMode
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
                    : personalOnly || isMyReportMode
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

                <div className="pt-3 border-t border-slate-200">
                  <ContactManagementButtons
                    adminContact={adminContact}
                    fundName={fund.fundName}
                    senderName={senderDisplayName}
                    fundContext="monthly"
                    fromMonth={effectiveFrom}
                    toMonth={effectiveTo}
                    variant="stacked"
                    emptyMessage="أرقام التواصل عبر واتساب لمدير النظام أو مشرف الصندوق الشهري غير متوفرة حالياً."
                  />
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
