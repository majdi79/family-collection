import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Bell,
  CalendarCheck2,
  Check,
  Clock,
  Database,
  Eye,
  EyeOff,
  FileBarChart2,
  KeyRound,
  Lock,
  LogOut,
  MessageCircle,
  Moon,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  User as UserIcon,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { LedgerView } from './components/LedgerView';

const LoginView = lazy(() =>
  import('./components/LoginView').then((m) => ({ default: m.LoginView }))
);
const AdminSetupView = lazy(() =>
  import('./components/AdminSetupView').then((m) => ({ default: m.AdminSetupView }))
);
const MembersView = lazy(() =>
  import('./components/MembersView').then((m) => ({ default: m.MembersView }))
);
const RemindersView = lazy(() =>
  import('./components/RemindersView').then((m) => ({ default: m.RemindersView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const OperationsView = lazy(() =>
  import('./components/OperationsView').then((m) => ({ default: m.OperationsView }))
);
const RamadanFundView = lazy(() =>
  import('./components/RamadanFundView').then((m) => ({ default: m.RamadanFundView }))
);
const MemberModal = lazy(() =>
  import('./components/MemberModal').then((m) => ({ default: m.MemberModal }))
);
const PaymentModal = lazy(() =>
  import('./components/PaymentModal').then((m) => ({ default: m.PaymentModal }))
);
const MemberStatementModal = lazy(() =>
  import('./components/MemberStatementModal').then((m) => ({
    default: m.MemberStatementModal,
  }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const AdvancePaymentModal = lazy(() =>
  import('./components/AdvancePaymentModal').then((m) => ({ default: m.AdvancePaymentModal }))
);
const ReceiptUploadModal = lazy(() =>
  import('./components/ReceiptUploadModal').then((m) => ({ default: m.ReceiptUploadModal }))
);
const ReceiptReviewModal = lazy(() =>
  import('./components/ReceiptReviewModal').then((m) => ({ default: m.ReceiptReviewModal }))
);
import type { AdvanceTargetFund } from './components/AdvancePaymentModal';
import {
  AdminWhatsAppContact,
  changeOwnPassword,
  createAttachmentSignedUrl,
  createMember,
  deleteMemberAndPayments,
  deletePaymentAttachment,
  enrollManagementSubscribers,
  extractDisplayUsername,
  FamilyDirectoryEntry,
  fetchAdminWhatsAppContact,
  fetchAllFundData,
  fetchFamilyDirectory,
  fetchManagementSubscribers,
  fetchRamadanFundData,
  fetchReceiptSignedUrl,
  fetchReceiptSubmissions,
  fetchUserProfile,
  getMfaAssuranceLevel,
  isSupabaseConfigured,
  listTotpFactors,
  ManagementSubscriber,
  mapAuthErrorToArabic,
  recordReminderSent,
  reviewPaymentReceipt,
  saveBatchMonthlyPayments,
  saveBatchRamadanPayments,
  saveMonthlyPayment,
  saveRamadanMemberSettings,
  saveRamadanPayment,
  saveRememberedUsername,
  signOutUser,
  submitPaymentReceipt,
  subscribeFundRealtime,
  supabase,
  updateFundSettings,
  updateMember,
  uploadPaymentAttachment,
  verifyTotpCode,
} from './supabase';
import {
  ActiveTab,
  ActivityLogEntry,
  DatabaseConnectionState,
  DEFAULT_REMINDER_TEMPLATE,
  FamilyMember,
  FIELD_LIMITS,
  FIXED_CURRENCY,
  FIXED_CURRENCY_LABEL,
  MonthlyPayment,
  PaymentAttachment,
  PaymentReceiptSubmission,
  RamadanMemberSetting,
  RamadanPayment,
  ReceiptFundType,
  UserFund,
  UserProfile,
} from './types';
import {
  checkStrongPassword,
  extractFirstAndLastName,
  getCurrentMonthKey,
  getTodayIsoDate,
  isMemberApplicableForMonth,
  resolveMemberMonthEntry,
  ResolvedMonthEntry,
  ResolvedRamadanEntry,
  sanitizePhoneForWhatsApp,
} from './utils/format';
import { getWhatsAppUrl } from './utils/whatsapp';
import { ContactManagementButtons } from './components/ContactManagementButtons';
import {
  ACCOUNT_STATUS_DESCRIPTIONS,
  ACCOUNT_STATUS_LABELS,
  formatRoleDisplayLabel,
  getRolePermissions,
  normalizeSupervisorScope,
  SUPERVISOR_SCOPE_LABELS,
} from './utils/permissions';

const TAB_META: Record<ActiveTab, { label: string; shortLabel: string; title: string }> = {
  ledger: { label: 'التحصيل الشهري', shortLabel: 'التحصيل', title: 'التحصيل الشهري' },
  ramadan: { label: 'صندوق شهر رمضان', shortLabel: 'رمضان', title: 'صندوق الجمع لشهر رمضان' },
  members: { label: 'أفراد العائلة', shortLabel: 'الأفراد', title: 'أفراد العائلة' },
  reminders: { label: 'التذكيرات', shortLabel: 'التذكيرات', title: 'تذكير غير المسددين' },
  reports: { label: 'التقارير', shortLabel: 'التقارير', title: 'التقارير والمشاركة' },
  operations: { label: 'الإدارة والسجل', shortLabel: 'الإدارة', title: 'الإدارة والنسخ والسجل' },
};

export default function App() {
  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);

  const navigateTo = useCallback((path: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setCurrentPath(path);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // TOTP MFA (AAL2) challenge state
  const [mfaChecked, setMfaChecked] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaVerifying, setMfaVerifying] = useState(false);

  // Forced password change state (after admin temporary password reset)
  const [forcedNewPassword, setForcedNewPassword] = useState('');
  const [forcedConfirmPassword, setForcedConfirmPassword] = useState('');
  const [showForcedPassword, setShowForcedPassword] = useState(false);
  const [forcedPasswordError, setForcedPasswordError] = useState<string | null>(null);
  const [forcedPasswordSaving, setForcedPasswordSaving] = useState(false);

  const [dbState, setDbState] = useState<DatabaseConnectionState>(
    isSupabaseConfigured ? 'connecting' : 'unconfigured'
  );
  const [dbError, setDbError] = useState<string | null>(null);

  const [fund, setFund] = useState<UserFund | null>(null);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [payments, setPayments] = useState<MonthlyPayment[]>([]);
  const [ramadanPayments, setRamadanPayments] = useState<RamadanPayment[]>([]);
  const [ramadanSettings, setRamadanSettings] = useState<RamadanMemberSetting[]>([]);
  const [attachments, setAttachments] = useState<PaymentAttachment[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [adminContact, setAdminContact] = useState<AdminWhatsAppContact | null>(null);
  const [managementSubscribers, setManagementSubscribers] = useState<ManagementSubscriber[]>([]);
  const [familyDirectory, setFamilyDirectory] = useState<FamilyDirectoryEntry[]>([]);
  const [receiptSubmissions, setReceiptSubmissions] = useState<PaymentReceiptSubmission[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<ActiveTab>('ledger');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthKey());
  const [requestedReportMode, setRequestedReportMode] = useState<
    'bereavement' | 'ramadan' | 'remaining' | undefined
  >(undefined);
  const [requestedRemainingFundScope, setRequestedRemainingFundScope] = useState<
    'monthly' | 'ramadan' | 'both' | undefined
  >(undefined);
  const [requestedReportModeNonce, setRequestedReportModeNonce] = useState(0);

  // Modals state
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<FamilyMember | null>(null);
  const [paymentModalEntry, setPaymentModalEntry] = useState<ResolvedMonthEntry | null>(null);
  const [statementMember, setStatementMember] = useState<FamilyMember | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [advanceModalState, setAdvanceModalState] = useState<{
    open: boolean;
    memberId: string | null;
    startMonth: string;
    targetFund: AdvanceTargetFund;
  }>({
    open: false,
    memberId: null,
    startMonth: getCurrentMonthKey(),
    targetFund: 'monthly',
  });
  const [receiptUploadModalState, setReceiptUploadModalState] = useState<{
    open: boolean;
    fundType: ReceiptFundType;
    monthKey: string;
  }>({
    open: false,
    fundType: 'monthly',
    monthKey: getCurrentMonthKey(),
  });
  const [receiptReviewModalState, setReceiptReviewModalState] = useState<{
    open: boolean;
    filterFund: 'all' | ReceiptFundType;
    selectedSubmissionId: string | null;
  }>({
    open: false,
    filterFund: 'all',
    selectedSubmissionId: null,
  });

  // Toast feedback & floating entry welcome greeting
  const [toast, setToast] = useState<string | null>(null);
  const [floatingWelcome, setFloatingWelcome] = useState<{
    id: number;
    name: string;
    visible: boolean;
  } | null>(null);
  const welcomeShownForUserRef = useRef<string | null>(null);
  const reloadTimerRef = useRef<number | null>(null);
  const initialSupervisorTabSetForRef = useRef<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Listen to Supabase Auth state
  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      setMfaChecked(true);
      setDataLoading(false);
      setDbState('unconfigured');
      return;
    }

    let mounted = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const sessionUser = data.session?.user ?? null;
      if (sessionUser) {
        saveRememberedUsername(extractDisplayUsername(sessionUser));
      } else {
        setMfaChecked(true);
        setDataLoading(false);
      }
      setUser(sessionUser);
      setAuthReady(true);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryMode(true);
      }
      const nextUser = session?.user ?? null;
      if (nextUser) {
        saveRememberedUsername(extractDisplayUsername(nextUser));
      } else {
        setProfile(null);
        setFund(null);
        setMembers([]);
        setPayments([]);
        setRamadanPayments([]);
        setRamadanSettings([]);
        setAttachments([]);
        setActivityLogs([]);
        setAdminContact(null);
        setManagementSubscribers([]);
        setFamilyDirectory([]);
        setReceiptSubmissions([]);
        setMfaRequired(false);
        setMfaFactorId(null);
        setMfaCode('');
        setMfaError(null);
        setMfaChecked(true);
        setForcedNewPassword('');
        setForcedConfirmPassword('');
        setForcedPasswordError(null);
        initialSupervisorTabSetForRef.current = null;
        welcomeShownForUserRef.current = null;
        setFloatingWelcome(null);
        setDataLoading(false);
      }
      setUser(nextUser);
      setAuthReady(true);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // Check TOTP MFA AAL2 requirement whenever an authenticated user is present
  useEffect(() => {
    if (!authReady) return;
    if (!user || passwordRecoveryMode) {
      setMfaChecked(true);
      setMfaRequired(false);
      setMfaFactorId(null);
      return;
    }

    let cancelled = false;
    setMfaChecked(false);

    void (async () => {
      try {
        const aal = await getMfaAssuranceLevel();
        if (cancelled) return;
        if (aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
          const factors = await listTotpFactors();
          if (cancelled) return;
          const verified = factors.find((f) => f.status === 'verified');
          if (verified) {
            setMfaFactorId(verified.id);
            setMfaRequired(true);
            setDataLoading(false);
            setMfaChecked(true);
            return;
          }
        }
        setMfaRequired(false);
        setMfaFactorId(null);
        setMfaChecked(true);
      } catch {
        if (!cancelled) {
          setMfaRequired(false);
          setMfaFactorId(null);
          setMfaChecked(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user?.id, passwordRecoveryMode]);

  const loadWorkspaceData = useCallback(
    async (authUser: User, showLoadingSkeleton = false) => {
      if (showLoadingSkeleton) setDataLoading(true);
      setDbState('connecting');
      setDbError(null);
      try {
        const userProfile = await fetchUserProfile(authUser.id);
        setProfile(userProfile);

        // Enforce strict administrator approval gate before querying any family records
        if (userProfile.accountStatus !== 'approved' || !userProfile.isActive) {
          setFund(null);
          setMembers([]);
          setPayments([]);
          setRamadanPayments([]);
          setRamadanSettings([]);
          setAttachments([]);
          setActivityLogs([]);
          setFamilyDirectory([]);
          setReceiptSubmissions([]);
          setDbState('connected');
          setDataLoading(false);
          return;
        }

        // Enforce forced password update before unlocking workspace records
        if (userProfile.mustChangePassword) {
          setFund(null);
          setMembers([]);
          setPayments([]);
          setRamadanPayments([]);
          setRamadanSettings([]);
          setAttachments([]);
          setActivityLogs([]);
          setFamilyDirectory([]);
          setReceiptSubmissions([]);
          setDbState('connected');
          setDataLoading(false);
          return;
        }

        const displayName = extractDisplayUsername(authUser, userProfile);
        const rolePerms = getRolePermissions(userProfile.role, userProfile.supervisorScope);
        if (
          userProfile.role === 'supervisor' &&
          normalizeSupervisorScope(userProfile.supervisorScope) === 'ramadan' &&
          initialSupervisorTabSetForRef.current !== userProfile.id
        ) {
          initialSupervisorTabSetForRef.current = userProfile.id;
          setActiveTab('ramadan');
        }
        const [data, ramadanData, contact, mgmtSubs, directoryEntries, receipts] =
          await Promise.all([
            fetchAllFundData(displayName, {
              isPersonalScopeOnly: rolePerms.isPersonalScopeOnly,
              linkedMemberId: userProfile.linkedMemberId ?? null,
            }),
            fetchRamadanFundData().catch(() => ({
              payments: [] as RamadanPayment[],
              memberSettings: [] as RamadanMemberSetting[],
            })),
            fetchAdminWhatsAppContact(),
            rolePerms.isPersonalScopeOnly
              ? Promise.resolve<ManagementSubscriber[]>([])
              : fetchManagementSubscribers(),
            rolePerms.isPersonalScopeOnly
              ? fetchFamilyDirectory()
              : Promise.resolve<FamilyDirectoryEntry[]>([]),
            fetchReceiptSubmissions(),
          ]);
        setFund(data.fund);
        setMembers(data.members);
        setPayments(data.payments);
        setRamadanPayments(ramadanData.payments);
        setRamadanSettings(ramadanData.memberSettings);
        setAttachments(data.attachments);
        setActivityLogs(data.activityLogs);
        setAdminContact(contact);
        setManagementSubscribers(mgmtSubs);
        setFamilyDirectory(directoryEntries);
        setReceiptSubmissions(receipts);
        setDbState('connected');
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'تعذّر الاتصال بقاعدة بيانات Supabase.';
        setDbState('error');
        setDbError(msg);
      } finally {
        setDataLoading(false);
      }
    },
    []
  );

  // Initial data load & Realtime multi-user sync after login & MFA verification
  useEffect(() => {
    if (!authReady || !user || passwordRecoveryMode || !mfaChecked || mfaRequired) return;

    void loadWorkspaceData(user, true);

    const scheduleReload = () => {
      if (reloadTimerRef.current) {
        window.clearTimeout(reloadTimerRef.current);
      }
      reloadTimerRef.current = window.setTimeout(() => {
        void loadWorkspaceData(user, false);
      }, 250);
    };

    const unsubRealtime = subscribeFundRealtime(scheduleReload);

    return () => {
      if (reloadTimerRef.current) {
        window.clearTimeout(reloadTimerRef.current);
      }
      unsubRealtime();
    };
  }, [authReady, user, passwordRecoveryMode, mfaChecked, mfaRequired, loadWorkspaceData]);

  // Keep open PaymentModal entry synced with realtime payments updates
  useEffect(() => {
    if (!paymentModalEntry) return;
    const freshMember = members.find((m) => m.id === paymentModalEntry.member.id);
    if (!freshMember) return;
    const freshPayment = payments.find(
      (p) => p.memberId === freshMember.id && p.monthKey === paymentModalEntry.monthKey
    );
    setPaymentModalEntry(
      resolveMemberMonthEntry(freshMember, paymentModalEntry.monthKey, freshPayment)
    );
  }, [members, payments]);

  const permissions = useMemo(
    () => getRolePermissions(profile?.role, profile?.supervisorScope),
    [profile?.role, profile?.supervisorScope]
  );
  const forcedPasswordStrength = useMemo(
    () => checkStrongPassword(forcedNewPassword),
    [forcedNewPassword]
  );

  // Defense-in-depth personal scoping for member role (strictly linked_member_id only)
  const linkedMemberId = profile?.linkedMemberId ?? null;

  const scopedMembers = useMemo(() => {
    if (!permissions.isPersonalScopeOnly) return members;
    if (!linkedMemberId) return [];
    return members.filter((m) => m.id === linkedMemberId);
  }, [permissions.isPersonalScopeOnly, linkedMemberId, members]);

  // Privacy-safe directory list for 'member' role (all subscribers WITHOUT subscription amounts, start dates, or payments)
  const directoryMembersForView = useMemo<FamilyMember[]>(() => {
    if (!permissions.isPersonalScopeOnly) return scopedMembers;
    if (familyDirectory.length > 0) {
      return familyDirectory.map((entry) => ({
        id: entry.id,
        ownerId: '',
        name: entry.name,
        relation: entry.relation,
        phone: entry.phone,
        monthlyAmount: 0,
        startMonth: '',
        isActive: entry.isActive,
      }));
    }
    return scopedMembers.map((m) => ({
      ...m,
      monthlyAmount: 0,
      startMonth: '',
    }));
  }, [permissions.isPersonalScopeOnly, familyDirectory, scopedMembers]);

  // Map family_members IDs to their admin/supervisor role (explicit linked_member_id first, then exact phone match)
  const { memberRoleMap, unenrolledManagementSubscribers } = useMemo(() => {
    const roleMap: Record<string, 'admin' | 'supervisor'> = {};
    if (permissions.isPersonalScopeOnly) {
      familyDirectory.forEach((entry) => {
        if (entry.managementRole === 'admin' || entry.managementRole === 'supervisor') {
          roleMap[entry.id] = entry.managementRole;
        }
      });
      return { memberRoleMap: roleMap, unenrolledManagementSubscribers: [] as ManagementSubscriber[] };
    }
    if (managementSubscribers.length === 0) {
      return { memberRoleMap: roleMap, unenrolledManagementSubscribers: [] as ManagementSubscriber[] };
    }

    const memberById = new Map<string, FamilyMember>();
    const memberByPhone = new Map<string, FamilyMember>();
    members.forEach((m) => {
      memberById.set(m.id, m);
      const digits = sanitizePhoneForWhatsApp(m.phone);
      if (digits.length >= 7 && !memberByPhone.has(digits)) {
        memberByPhone.set(digits, m);
      }
    });

    const unenrolled: ManagementSubscriber[] = [];

    managementSubscribers.forEach((sub) => {
      let matchedMember: FamilyMember | undefined;
      if (sub.linkedMemberId && memberById.has(sub.linkedMemberId)) {
        matchedMember = memberById.get(sub.linkedMemberId);
      } else {
        const subDigits = sanitizePhoneForWhatsApp(sub.phone);
        if (subDigits.length >= 7) {
          matchedMember = memberByPhone.get(subDigits);
        }
      }

      if (matchedMember) {
        if (!roleMap[matchedMember.id] || sub.role === 'admin') {
          roleMap[matchedMember.id] = sub.role;
        }
      } else {
        unenrolled.push(sub);
      }
    });

    return { memberRoleMap: roleMap, unenrolledManagementSubscribers: unenrolled };
  }, [permissions.isPersonalScopeOnly, familyDirectory, managementSubscribers, members]);

  const handleEnrollManagementSubscribers = useCallback(
    async (params: { monthlyAmount: number; startMonth: string }) => {
      const result = await enrollManagementSubscribers({
        monthlyAmount: params.monthlyAmount,
        startMonth: params.startMonth,
      });
      setManagementSubscribers(result.subscribers);
      if (user) {
        await loadWorkspaceData(user, false);
      }
      if (result.createdCount > 0 || result.linkedCount > 0) {
        const parts: string[] = [];
        if (result.createdCount > 0) parts.push(`إدراج ${result.createdCount} كعضو مشترك`);
        if (result.linkedCount > 0) parts.push(`ربط ${result.linkedCount} بسجل موجود`);
        showToast(`تم ${parts.join(' و')} بنجاح وإظهارهم في جميع التقارير.`);
      } else {
        showToast('جميع حسابات مدير النظام ومشرف الصندوق مدرجة بالفعل ضمن المشتركين.');
      }
    },
    [user, loadWorkspaceData, showToast]
  );

  const scopedPayments = useMemo(() => {
    if (!permissions.isPersonalScopeOnly) return payments;
    if (!linkedMemberId) return [];
    return payments.filter((p) => p.memberId === linkedMemberId);
  }, [permissions.isPersonalScopeOnly, linkedMemberId, payments]);

  const scopedRamadanPayments = useMemo(() => {
    if (!permissions.isPersonalScopeOnly) return ramadanPayments;
    if (!linkedMemberId) return [];
    return ramadanPayments.filter((p) => p.memberId === linkedMemberId);
  }, [permissions.isPersonalScopeOnly, linkedMemberId, ramadanPayments]);

  const scopedRamadanSettings = useMemo(() => {
    if (!permissions.isPersonalScopeOnly) return ramadanSettings;
    if (!linkedMemberId) return [];
    return ramadanSettings.filter((s) => s.memberId === linkedMemberId);
  }, [permissions.isPersonalScopeOnly, linkedMemberId, ramadanSettings]);

  const scopedAttachments = useMemo(() => {
    if (!permissions.isPersonalScopeOnly) return attachments;
    if (!linkedMemberId) return [];
    return attachments.filter((a) => a.memberId === linkedMemberId);
  }, [permissions.isPersonalScopeOnly, linkedMemberId, attachments]);

  const scopedActivityLogs = useMemo(
    () => (permissions.isPersonalScopeOnly ? [] : activityLogs),
    [permissions.isPersonalScopeOnly, activityLogs]
  );

  const ownLinkedMember = useMemo(
    () => (linkedMemberId ? members.find((m) => m.id === linkedMemberId) || null : null),
    [linkedMemberId, members]
  );

  const scopedReceiptSubmissions = useMemo(() => {
    if (!permissions.isPersonalScopeOnly) return receiptSubmissions;
    if (!linkedMemberId) return [];
    return receiptSubmissions.filter((s) => s.memberId === linkedMemberId);
  }, [permissions.isPersonalScopeOnly, linkedMemberId, receiptSubmissions]);

  const ownReceiptSubmissions = useMemo(
    () =>
      linkedMemberId ? receiptSubmissions.filter((s) => s.memberId === linkedMemberId) : [],
    [linkedMemberId, receiptSubmissions]
  );

  const canReviewAnyReceipts =
    permissions.canRecordPayments || permissions.canRecordRamadanPayments;

  const pendingMonthlyReceiptsCount = useMemo(
    () =>
      permissions.canRecordPayments
        ? receiptSubmissions.filter((s) => s.status === 'pending' && s.fundType === 'monthly')
            .length
        : 0,
    [permissions.canRecordPayments, receiptSubmissions]
  );

  const pendingRamadanReceiptsCount = useMemo(
    () =>
      permissions.canRecordRamadanPayments
        ? receiptSubmissions.filter((s) => s.status === 'pending' && s.fundType === 'ramadan')
            .length
        : 0,
    [permissions.canRecordRamadanPayments, receiptSubmissions]
  );

  const pendingReviewableReceiptsCount =
    pendingMonthlyReceiptsCount + pendingRamadanReceiptsCount;

  // Count unpaid/partial members for selected month
  const pendingCount = useMemo(() => {
    const paymentMap = new Map<string, MonthlyPayment>();
    scopedPayments.forEach((p) => {
      if (p.monthKey === selectedMonth) paymentMap.set(p.memberId, p);
    });
    return scopedMembers.reduce((count, m) => {
      const p = paymentMap.get(m.id);
      if (!isMemberApplicableForMonth(m, selectedMonth, p)) return count;
      const resolved = resolveMemberMonthEntry(m, selectedMonth, p);
      return resolved.remainingAmount > 0 ? count + 1 : count;
    }, 0);
  }, [scopedMembers, scopedPayments, selectedMonth]);

  // Resolve current subscriber's full name and first+last name
  const subscriberFullName = useMemo(() => {
    if (!user) return '';
    const fromLinkedMember = ownLinkedMember?.name?.trim() || '';
    if (fromLinkedMember) return fromLinkedMember;
    const fromProfile = profile?.fullName?.trim() || '';
    if (fromProfile) return fromProfile;
    const metaName =
      typeof user.user_metadata?.full_name === 'string'
        ? user.user_metadata.full_name.trim()
        : '';
    if (metaName) return metaName;
    return extractDisplayUsername(user, profile);
  }, [user, ownLinkedMember, profile]);

  const subscriberFirstAndLastName = useMemo(
    () => extractFirstAndLastName(subscriberFullName),
    [subscriberFullName]
  );

  // Trigger floating welcome phrase (مرحبا + first & last name) upon entering the workspace
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      passwordRecoveryMode ||
      !mfaChecked ||
      mfaRequired ||
      dataLoading ||
      !profile ||
      profile.accountStatus !== 'approved' ||
      !profile.isActive ||
      profile.mustChangePassword
    ) {
      return;
    }
    if (welcomeShownForUserRef.current === user.id) return;
    const greetingName = subscriberFirstAndLastName || subscriberFullName;
    if (!greetingName) return;

    welcomeShownForUserRef.current = user.id;
    setFloatingWelcome({
      id: Date.now(),
      name: greetingName,
      visible: false,
    });
  }, [
    authReady,
    user,
    passwordRecoveryMode,
    mfaChecked,
    mfaRequired,
    dataLoading,
    profile,
    subscriberFirstAndLastName,
    subscriberFullName,
  ]);

  // Animate floating welcome entrance & automatic fade-out
  useEffect(() => {
    if (!floatingWelcome?.id) return;

    const enterFrame = window.requestAnimationFrame(() => {
      setFloatingWelcome((prev) => (prev ? { ...prev, visible: true } : null));
    });
    const hideTimer = window.setTimeout(() => {
      setFloatingWelcome((prev) => (prev ? { ...prev, visible: false } : null));
    }, 4500);
    const removeTimer = window.setTimeout(() => {
      setFloatingWelcome(null);
    }, 4850);

    return () => {
      window.cancelAnimationFrame(enterFrame);
      window.clearTimeout(hideTimer);
      window.clearTimeout(removeTimer);
    };
  }, [floatingWelcome?.id]);

  const handleVerifyMfaChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaFactorId) return;
    setMfaError(null);
    setMfaVerifying(true);
    try {
      await verifyTotpCode(mfaFactorId, mfaCode);
      setMfaCode('');
      setMfaRequired(false);
    } catch (err) {
      setMfaError(mapAuthErrorToArabic(err).message);
    } finally {
      setMfaVerifying(false);
    }
  };

  const handleForcedPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setForcedPasswordError(null);
    if (!forcedPasswordStrength.isValid) {
      setForcedPasswordError(
        forcedPasswordStrength.errorMessage || 'كلمة المرور لا تستوفي شروط الأمان.'
      );
      return;
    }
    if (forcedNewPassword !== forcedConfirmPassword) {
      setForcedPasswordError('كلمتا المرور غير متطابقتين.');
      return;
    }
    setForcedPasswordSaving(true);
    try {
      await changeOwnPassword(forcedNewPassword);
      setForcedNewPassword('');
      setForcedConfirmPassword('');
      showToast('تم تعيين كلمة المرور الجديدة بنجاح.');
      await loadWorkspaceData(user, true);
    } catch (err) {
      setForcedPasswordError(mapAuthErrorToArabic(err).message);
    } finally {
      setForcedPasswordSaving(false);
    }
  };

  // Dedicated first-time Administrator Setup Route (/admin-setup, plus /setup-admin alias)
  const normalizedPath = currentPath.replace(/\/+$/, '') || '/';
  if (normalizedPath === '/admin-setup' || normalizedPath === '/setup-admin') {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
            <div className="text-center space-y-2">
              <p className="text-lg font-bold font-display text-slate-900">صندوق العائلة</p>
              <p className="text-sm text-slate-500">جارٍ تحميل صفحة إعداد مدير النظام...</p>
            </div>
          </div>
        }
      >
        <AdminSetupView onGoToLogin={() => navigateTo('/')} />
      </Suspense>
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
        <div className="text-center space-y-2">
          <p className="text-lg font-bold font-display text-slate-900">صندوق العائلة</p>
          <p className="text-sm text-slate-500">جارٍ التحقق من الجلسة...</p>
        </div>
      </div>
    );
  }

  if (!user || passwordRecoveryMode) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
            <div className="text-center space-y-2.5 flex flex-col items-center">
              <img
                src="/logo.png"
                alt="شعار صندوق العائلة"
                className="w-14 h-14 rounded-2xl object-contain"
              />
              <p className="text-lg font-bold font-display text-slate-900">صندوق العائلة</p>
              <p className="text-sm text-slate-500">جارٍ تحميل صفحة الدخول...</p>
            </div>
          </div>
        }
      >
        <LoginView
          passwordRecoveryMode={passwordRecoveryMode}
          onRecoveryComplete={() => {
            setPasswordRecoveryMode(false);
            if (user) void loadWorkspaceData(user, true);
          }}
          onOpenAdminSetup={() => navigateTo('/admin-setup')}
        />
      </Suspense>
    );
  }

  if (!mfaChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
        <div className="text-center space-y-2.5 flex flex-col items-center">
          <img
            src="/logo.png"
            alt="شعار صندوق العائلة"
            className="w-14 h-14 rounded-2xl object-contain"
          />
          <p className="text-lg font-bold font-display text-slate-900">صندوق العائلة</p>
          <p className="text-sm text-slate-500">جارٍ التحقق من حالة الأمان...</p>
        </div>
      </div>
    );
  }

  // Gate 1: Optional Authenticator App TOTP MFA Challenge (AAL2)
  if (mfaRequired && mfaFactorId) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-6" dir="rtl">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2 text-center">
            <div className="w-12 h-12 mx-auto rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center">
              <Smartphone className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold font-display text-slate-900">
              التحقق عبر تطبيق المصادقة
            </h1>
            <p className="text-sm text-slate-500 leading-relaxed">
              أدخل الرمز المكوّن من 6 أرقام من تطبيق المصادقة (مثل Google Authenticator أو Authy) لإكمال تسجيل الدخول.
            </p>
          </div>

          {mfaError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
              <span>{mfaError}</span>
            </div>
          )}

          <form onSubmit={handleVerifyMfaChallenge} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="mfa-code" className="block text-sm font-medium text-slate-700">
                رمز التحقق (6 أرقام)
              </label>
              <input
                id="mfa-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                autoFocus
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="123456"
                dir="ltr"
                className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-center text-xl tracking-[0.4em] font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <button
              type="submit"
              disabled={mfaVerifying}
              className="w-full h-11 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold rounded-xl text-sm transition-colors cursor-pointer"
            >
              {mfaVerifying ? 'جارٍ التحقق...' : 'تأكيد الرمز والدخول'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => void signOutUser()}
            className="w-full h-10 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>
    );
  }

  // Gate 2: Administrator Approval / Account Status Enforcement Gate
  if (profile && (profile.accountStatus !== 'approved' || !profile.isActive)) {
    const status = profile.accountStatus === 'approved' ? 'suspended' : profile.accountStatus;
    const isPending = status === 'pending';
    const isRejected = status === 'rejected';
    const isDeactivated = status === 'deactivated';

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-6" dir="rtl">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                isPending
                  ? 'bg-amber-50 text-amber-700'
                  : isRejected
                  ? 'bg-red-50 text-red-700'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              {isPending ? (
                <Clock className="w-6 h-6" />
              ) : isRejected ? (
                <ShieldAlert className="w-6 h-6" />
              ) : (
                <Lock className="w-6 h-6" />
              )}
            </div>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-500">
                حالة الحساب: {ACCOUNT_STATUS_LABELS[status]}
              </div>
              <h1 className="text-xl font-bold font-display text-slate-900">
                {isPending
                  ? 'حسابك بانتظار موافقة مدير النظام'
                  : isRejected
                  ? 'تم رفض طلب التسجيل'
                  : isDeactivated
                  ? 'تم إلغاء تفعيل حسابك'
                  : 'تم تعليق حسابك مؤقتاً'}
              </h1>
            </div>
          </div>

          <p className="text-sm text-slate-600 leading-relaxed">
            {ACCOUNT_STATUS_DESCRIPTIONS[status]}
          </p>

          {profile.statusReason && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-sm text-slate-700">
              <span className="font-semibold text-slate-900">ملاحظة الإدارة: </span>
              <span>{profile.statusReason}</span>
            </div>
          )}

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5 text-xs text-slate-600">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">الاسم المسجل</span>
              <span className="font-semibold text-slate-900">
                {profile.fullName || profile.username}
              </span>
            </div>
            {profile.phone && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">رقم الجوال</span>
                <span className="font-mono font-semibold text-slate-900" dir="ltr">
                  {profile.phone}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!isRejected && !isDeactivated && (
              <button
                type="button"
                onClick={() => void loadWorkspaceData(user, true)}
                className="h-10 px-4 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg inline-flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>تحديث حالة الحساب</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="h-10 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg inline-flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Gate 3: Mandatory Password Change (issued after admin password recovery or reset)
  if (profile && profile.accountStatus === 'approved' && profile.mustChangePassword) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-6" dir="rtl">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2 text-center">
            <div className="w-12 h-12 mx-auto rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <KeyRound className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold font-display text-slate-900">
              تعيين كلمة مرور شخصية جديدة
            </h1>
            <p className="text-sm text-slate-500 leading-relaxed">
              تم تسجيل دخولك بكلمة مرور مؤقتة من قِبل مدير النظام. لحماية حسابك وسجلات العائلة، يرجى تعيين كلمة مرور جديدة قوية للمتابعة.
            </p>
          </div>

          {forcedPasswordError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
              <span>{forcedPasswordError}</span>
            </div>
          )}

          <form onSubmit={handleForcedPasswordSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="forced-new-pw" className="block text-sm font-medium text-slate-700">
                كلمة المرور الجديدة
              </label>
              <div className="relative">
                <input
                  id="forced-new-pw"
                  type={showForcedPassword ? 'text' : 'password'}
                  required
                  minLength={FIELD_LIMITS.PASSWORD_MIN}
                  maxLength={FIELD_LIMITS.PASSWORD_MAX}
                  autoComplete="new-password"
                  value={forcedNewPassword}
                  onChange={(e) => setForcedNewPassword(e.target.value)}
                  dir="ltr"
                  className="w-full h-11 pr-3.5 pl-11 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
                <button
                  type="button"
                  onClick={() => setShowForcedPassword((v) => !v)}
                  aria-label={showForcedPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showForcedPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="pt-1 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 ${
                    forcedPasswordStrength.hasMinLength ? 'text-emerald-700 font-medium' : 'text-slate-400'
                  }`}
                >
                  <Check className="w-3 h-3" />
                  <span>{FIELD_LIMITS.PASSWORD_MIN} خانات على الأقل (أرقام أو حروف)</span>
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="forced-confirm-pw"
                className="block text-sm font-medium text-slate-700"
              >
                تأكيد كلمة المرور الجديدة
              </label>
              <input
                id="forced-confirm-pw"
                type={showForcedPassword ? 'text' : 'password'}
                required
                minLength={FIELD_LIMITS.PASSWORD_MIN}
                maxLength={FIELD_LIMITS.PASSWORD_MAX}
                autoComplete="new-password"
                value={forcedConfirmPassword}
                onChange={(e) => setForcedConfirmPassword(e.target.value)}
                dir="ltr"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <button
              type="submit"
              disabled={forcedPasswordSaving}
              className="w-full h-11 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold rounded-xl text-sm transition-colors cursor-pointer"
            >
              {forcedPasswordSaving ? 'جارٍ الحفظ...' : 'حفظ كلمة المرور والمتابعة'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => void signOutUser()}
            className="w-full h-10 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>
    );
  }

  if (dbState === 'error' && !profile && dbError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-8 space-y-5">
          <div className="flex items-center gap-3 text-red-700">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <h1 className="text-xl font-bold font-display">تعذّر الاتصال بقاعدة البيانات</h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">{dbError}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void loadWorkspaceData(user, true)}
              className="h-10 px-4 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>إعادة المحاولة</span>
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="h-10 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg inline-flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const displayUsername = extractDisplayUsername(user, profile);

  const activeFund: UserFund = {
    ownerId: 'main',
    username: displayUsername,
    fundName: fund?.fundName || 'صندوق العائلة',
    currency: FIXED_CURRENCY,
    reminderTemplate: fund?.reminderTemplate || DEFAULT_REMINDER_TEMPLATE,
    createdAt: fund?.createdAt,
    updatedAt: fund?.updatedAt,
  };

  // Handlers
  const handleSaveMember = async (data: {
    name: string;
    phone: string;
    relation: string;
    monthlyAmount: number;
    startMonth: string;
    isActive: boolean;
  }): Promise<FamilyMember> => {
    if (!permissions.canManageMembers) {
      throw new Error('صلاحيتك لا تسمح بإضافة أو تعديل أفراد العائلة.');
    }
    let savedMember: FamilyMember;
    if (editingMember) {
      savedMember = await updateMember(user.id, editingMember.id, data);
      showToast(`تم تحديث بيانات ${data.name}.`);
    } else {
      savedMember = await createMember(user.id, data);
      showToast(`تمت إضافة ${data.name} إلى الصندوق.`);
    }
    await loadWorkspaceData(user, false);
    return savedMember;
  };

  const handleDeleteMember = async (member: FamilyMember) => {
    if (!permissions.canManageMembers) {
      throw new Error('صلاحيتك لا تسمح بحذف أفراد العائلة.');
    }
    await deleteMemberAndPayments(member.id);
    showToast(`تم حذف ${member.name} وسجلاته.`);
    await loadWorkspaceData(user, false);
  };

  const handleQuickMarkPaid = async (entry: ResolvedMonthEntry) => {
    if (!permissions.canRecordPayments) {
      showToast('صلاحيتك للعرض فقط ولا تسمح بتسجيل الدفعات.');
      return;
    }
    await saveMonthlyPayment(user.id, {
      memberId: entry.member.id,
      monthKey: entry.monthKey,
      expectedAmount: entry.expectedAmount,
      paidAmount: entry.expectedAmount,
      paidDate: getTodayIsoDate(),
      note: entry.note,
      existingPayment: entry.payment,
    });
    showToast(`تم تسجيل دفع ${entry.member.name} بالكامل.`);
    await loadWorkspaceData(user, false);
  };

  const handleSavePayment = async (data: {
    memberId: string;
    monthKey: string;
    expectedAmount: number;
    paidAmount: number;
    paidDate: string;
    note: string;
  }) => {
    if (!permissions.canRecordPayments) {
      throw new Error('صلاحيتك للعرض فقط ولا تسمح بتسجيل الدفعات.');
    }
    const existingPayment = payments.find(
      (p) => p.memberId === data.memberId && p.monthKey === data.monthKey
    );
    await saveMonthlyPayment(user.id, {
      ...data,
      existingPayment,
    });
    showToast('تم حفظ حالة الدفع بنجاح.');
    await loadWorkspaceData(user, false);
  };

  const handleQuickMarkRamadanPaid = async (entry: ResolvedRamadanEntry) => {
    if (!permissions.canRecordRamadanPayments) {
      showToast('نطاق إشرافك لا يشمل تسجيل دفعات صندوق شهر رمضان.');
      return;
    }
    await saveRamadanPayment({
      memberId: entry.member.id,
      monthKey: entry.monthKey,
      expectedAmount: entry.expectedAmount,
      paidAmount: entry.expectedAmount,
      paidDate: getTodayIsoDate(),
      note: entry.note,
    });
    showToast(`تم تسجيل اشتراك ${entry.member.name} في صندوق شهر رمضان بالكامل.`);
    await loadWorkspaceData(user, false);
  };

  const handleSaveRamadanPayment = async (data: {
    memberId: string;
    monthKey: string;
    expectedAmount: number;
    paidAmount: number;
    paidDate: string;
    note: string;
    updateMemberDefaultAmount?: boolean;
  }) => {
    if (!permissions.canRecordRamadanPayments) {
      throw new Error('نطاق إشرافك لا يشمل تسجيل دفعات صندوق شهر رمضان.');
    }
    await saveRamadanPayment(data);
    showToast(
      data.updateMemberDefaultAmount
        ? 'تم حفظ الدفعة وتحديث المبلغ الشهري المقرر للمشترك في صندوق رمضان.'
        : 'تم حفظ دفعة صندوق شهر رمضان بنجاح.'
    );
    await loadWorkspaceData(user, false);
  };

  const handleSaveRamadanSettings = async (
    settings: { memberId: string; isEnrolled: boolean; monthlyAmount: number }[]
  ) => {
    if (!permissions.canRecordRamadanPayments) {
      throw new Error('نطاق إشرافك لا يشمل تعديل مشتركي صندوق شهر رمضان.');
    }
    await saveRamadanMemberSettings(settings);
    showToast('تم حفظ قائمة مشتركي صندوق شهر رمضان والمبالغ الشهرية بنجاح.');
    await loadWorkspaceData(user, false);
  };

  const handleSaveAdvancePayments = async (payload: {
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
  }) => {
    if (payload.monthlyItems.length > 0 && !permissions.canRecordPayments) {
      throw new Error('صلاحيتك لا تسمح بتسجيل دفعات صندوق الجمع الشهري.');
    }
    if (payload.ramadanItems.length > 0 && !permissions.canRecordRamadanPayments) {
      throw new Error('نطاق إشرافك لا يشمل تسجيل دفعات صندوق شهر رمضان.');
    }

    const tasks: Promise<unknown>[] = [];
    if (payload.monthlyItems.length > 0) {
      tasks.push(
        saveBatchMonthlyPayments(user.id, {
          memberId: payload.member.id,
          items: payload.monthlyItems,
        })
      );
    }
    if (payload.ramadanItems.length > 0) {
      tasks.push(
        saveBatchRamadanPayments({
          memberId: payload.member.id,
          items: payload.ramadanItems,
        })
      );
    }

    await Promise.all(tasks);

    const distinctMonths = new Set<string>();
    payload.monthlyItems.forEach((i) => distinctMonths.add(i.monthKey));
    payload.ramadanItems.forEach((i) => distinctMonths.add(i.monthKey));

    showToast(
      `تم تسجيل الدفع المقدم لـ ${payload.member.name} لعدد ${distinctMonths.size} ${
        distinctMonths.size === 1 ? 'شهر' : 'أشهر'
      } بنجاح.`
    );
    await loadWorkspaceData(user, false);
  };

  const handleLogReminder = async (entry: ResolvedMonthEntry) => {
    if (!permissions.canSendReminders) return;
    try {
      await recordReminderSent(user.id, entry.member, entry.monthKey, entry.payment);
      await loadWorkspaceData(user, false);
    } catch {
      // Reminder link already opened
    }
  };

  const handleSaveSettings = async (data: {
    fundName: string;
    reminderTemplate: string;
  }) => {
    if (!permissions.canEditFundSettings) {
      throw new Error('صلاحيتك لا تسمح بتعديل إعدادات الصندوق.');
    }
    await updateFundSettings(user.id, data);
    showToast('تم حفظ إعدادات الصندوق.');
    await loadWorkspaceData(user, false);
  };

  const handleUploadAttachment = async (params: {
    file: File;
    title: string;
    memberId?: string | null;
    paymentId?: string | null;
    monthKey?: string | null;
  }) => {
    if (!permissions.canUploadAttachments) {
      throw new Error('صلاحيتك لا تسمح برفع المرفقات.');
    }
    await uploadPaymentAttachment(user.id, params);
    showToast('تم رفع المرفق بنجاح.');
    await loadWorkspaceData(user, false);
  };

  const handleDownloadAttachment = async (attachment: PaymentAttachment) => {
    const signedUrl = await createAttachmentSignedUrl(attachment.storagePath);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(signedUrl);
    } catch {
      throw new Error('رابط المرفق غير صالح.');
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error('بروتوكول رابط المرفق غير مدعوم.');
    }
    const link = document.createElement('a');
    link.href = parsedUrl.toString();
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDeleteAttachment = async (attachment: PaymentAttachment) => {
    if (!permissions.canDeleteAttachments) {
      showToast('صلاحيتك لا تسمح بحذف المرفقات.');
      return;
    }
    await deletePaymentAttachment(attachment);
    showToast('تم حذف المرفق.');
    await loadWorkspaceData(user, false);
  };

  const handleSubmitReceipt = async (params: {
    file: File;
    fundType: ReceiptFundType;
    monthKey: string;
    claimedAmount: number;
    paidDate: string;
    note: string;
    memberId: string;
  }) => {
    await submitPaymentReceipt(params);
    showToast('تم رفع رصيد الدفع وإرساله لموافقة المشرف بنجاح.');
    await loadWorkspaceData(user, false);
  };

  const handleReviewReceipt = async (params: {
    submissionId: string;
    decision: 'approved' | 'rejected';
    approvedAmount?: number;
    addToExisting?: boolean;
    paidDate?: string;
    reviewNote?: string;
  }) => {
    await reviewPaymentReceipt(params);
    showToast(
      params.decision === 'approved'
        ? 'تمت الموافقة على ملف الرصيد وتسجيل الدفعة للمشترك بنجاح.'
        : 'تم رفض ملف الرصيد وحفظ ملاحظة المراجعة.'
    );
    await loadWorkspaceData(user, false);
  };

  const allNavItems: { id: ActiveTab; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'ledger', icon: CalendarCheck2 },
    { id: 'ramadan', icon: Moon },
    { id: 'members', icon: Users },
    { id: 'reminders', icon: Bell },
    { id: 'reports', icon: FileBarChart2 },
    { id: 'operations', icon: Database },
  ];

  const navItems = permissions.isPersonalScopeOnly
    ? allNavItems.filter((item) => item.id !== 'reminders')
    : allNavItems;

  const getTabMeta = (tabId: ActiveTab) => {
    if (!permissions.isPersonalScopeOnly) return TAB_META[tabId];
    if (tabId === 'ledger') {
      return { label: 'اشتراكي الشهري', shortLabel: 'اشتراكي', title: 'اشتراكي الشهري' };
    }
    if (tabId === 'ramadan') {
      return { label: 'صندوق شهر رمضان', shortLabel: 'رمضان', title: 'مساهمتي في صندوق شهر رمضان' };
    }
    if (tabId === 'members') {
      return {
        label: 'جميع المشتركين',
        shortLabel: 'المشتركين',
        title: 'قائمة المشتركين (أفراد العائلة)',
      };
    }
    if (tabId === 'reports') {
      return { label: 'تقريري الشخصي', shortLabel: 'تقريري', title: 'تقريري الشخصي والتصدير' };
    }
    if (tabId === 'operations') {
      return { label: 'التصدير والمرفقات', shortLabel: 'المرفقات', title: 'تصدير سجلي ومرفقاتي' };
    }
    return TAB_META[tabId];
  };

  const effectiveTab: ActiveTab = navItems.some((item) => item.id === activeTab)
    ? activeTab
    : 'ledger';

  const activeContactFundContext: 'monthly' | 'ramadan' | 'all' =
    effectiveTab === 'ramadan'
      ? 'ramadan'
      : effectiveTab === 'ledger'
        ? 'monthly'
        : 'all';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row" dir="rtl">
      {/* Desktop Right Sidebar (RTL) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 lg:right-0 bg-white border-l border-slate-200 z-30 no-print">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-200">
          <img
            src="/logo.png"
            alt="شعار صندوق العائلة"
            className="w-9 h-9 rounded-lg object-contain shrink-0"
          />
          <span className="text-xl font-extrabold font-display text-teal-800 truncate">
            {activeFund.fundName}
          </span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1" aria-label="التنقل الرئيسي">
          {navItems.map(({ id, icon: Icon }) => {
            const isActive = effectiveTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full h-11 px-3.5 rounded-xl flex items-center justify-between text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-teal-50 text-teal-900 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className={`w-5 h-5 ${isActive ? 'text-teal-700' : 'text-slate-400'}`} />
                  <span>{getTabMeta(id).label}</span>
                </span>
                {id === 'reminders' && pendingCount > 0 && (
                  <span className="text-xs font-mono font-semibold tabular-nums text-red-700">
                    {pendingCount}
                  </span>
                )}
                {id === 'ledger' && pendingMonthlyReceiptsCount > 0 && (
                  <span
                    title="أرصدة دفع بانتظار موافقة المشرف"
                    className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-mono font-bold tabular-nums"
                  >
                    {pendingMonthlyReceiptsCount}
                  </span>
                )}
                {id === 'ramadan' && pendingRamadanReceiptsCount > 0 && (
                  <span
                    title="أرصدة رمضان بانتظار موافقة المشرف"
                    className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-mono font-bold tabular-nums"
                  >
                    {pendingRamadanReceiptsCount}
                  </span>
                )}
                {id === 'operations' && pendingReviewableReceiptsCount > 0 && (
                  <span
                    title="أرصدة دفع بانتظار المراجعة"
                    className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-mono font-bold tabular-nums"
                  >
                    {pendingReviewableReceiptsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-1.5">
          {profile && (
            <ContactManagementButtons
              adminContact={adminContact}
              fundName={activeFund.fundName}
              senderName={profile.fullName || displayUsername}
              fundContext={activeContactFundContext}
              variant="sidebar"
            />
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="w-full h-10 px-3.5 rounded-lg flex items-center gap-3 text-sm text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Settings className="w-4 h-4 text-slate-400" />
            <span>إعدادات الصندوق</span>
          </button>

          <div className="px-3.5 pt-2 pb-1 flex items-center justify-between gap-2">
            <div className="min-w-0">
              {subscriberFullName && (
                <div
                  className="text-xs font-bold text-slate-900 truncate"
                  title={subscriberFullName}
                >
                  {subscriberFullName}
                </div>
              )}
              <div className="text-[11px] font-mono text-slate-500 truncate" dir="ltr">
                {displayUsername}
              </div>
              {profile && (
                <div className="text-[11px] text-teal-700 font-medium truncate">
                  {formatRoleDisplayLabel(profile.role, profile.supervisorScope)}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => void signOutUser()}
              title="تسجيل الخروج"
              aria-label="تسجيل الخروج"
              className="p-2 text-slate-400 hover:text-red-700 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 lg:pr-64 print:pr-0">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200 h-14 lg:h-16 no-print">
          <div className="max-w-6xl mx-auto h-full px-4 lg:px-8 flex items-center justify-between gap-3 lg:gap-4">
            <div className="min-w-0 flex items-center gap-2.5">
              <img
                src="/logo.png"
                alt="شعار صندوق العائلة"
                className="w-8 h-8 rounded-lg object-contain shrink-0 lg:hidden"
              />
              <div className="min-w-0 flex flex-col justify-center">
                <h1 className="text-sm lg:text-lg font-bold font-display text-slate-900 truncate leading-tight">
                  <span className="lg:hidden">{activeFund.fundName}</span>
                  <span className="hidden lg:inline">{getTabMeta(effectiveTab).title}</span>
                </h1>
                {subscriberFullName && (
                  <div
                    className="lg:hidden flex items-center gap-1 text-xs font-semibold text-teal-800 truncate leading-tight mt-0.5"
                    title={subscriberFullName}
                  >
                    <UserIcon className="w-3 h-3 text-teal-700 shrink-0" />
                    <span className="truncate">{subscriberFullName}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="hidden lg:flex items-center gap-2.5 text-xs text-slate-500 whitespace-nowrap min-w-0">
              {subscriberFullName && (
                <>
                  <span
                    className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900 max-w-[280px]"
                    title={subscriberFullName}
                  >
                    <UserIcon className="w-4 h-4 text-teal-700 shrink-0" />
                    <span className="truncate">{subscriberFullName}</span>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                </>
              )}
              {!permissions.isPersonalScopeOnly && (
                <>
                  <span>{scopedMembers.filter((m) => m.isActive).length} فرد نشط</span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                </>
              )}
              <span>{FIXED_CURRENCY_LABEL}</span>
              {profile && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 text-teal-800 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{formatRoleDisplayLabel(profile.role, profile.supervisorScope)}</span>
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {permissions.canManageMembers && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMember(null);
                    setMemberModalOpen(true);
                  }}
                  className="h-9 lg:h-10 px-3 lg:px-4 bg-teal-700 hover:bg-teal-800 text-white text-xs lg:text-sm font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>إضافة فرد</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="إعدادات الصندوق"
                className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <Settings className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => void signOutUser()}
                aria-label="تسجيل الخروج"
                className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-red-700 rounded-lg cursor-pointer"
              >
                <LogOut className="w-5 h-5" />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 lg:px-8 py-5 lg:py-7 pb-8 lg:pb-10 space-y-5">
          {permissions.isPersonalScopeOnly && !dataLoading && (
            <div className="bg-teal-50/80 border border-teal-200 rounded-xl px-4 py-3 text-xs text-teal-900 flex flex-wrap items-center justify-between gap-2.5 no-print">
              <span>
                <strong>نطاق الوصول الشخصي (عضو عائلة):</strong> يمكنك الاطلاع على قائمة جميع
                المشتركين (بدون بيانات اشتراكاتهم)، ورفع رصيد الدفع (صورة أو PDF) لاعتماده من المشرف،
                ومتابعة اشتراكك وتقريرك الشخصي.
                {scopedMembers.length === 0 &&
                  ' إذا لم يظهر سجل اشتراكك بعد، تواصل مع مدير النظام لربط حسابك بسجلك العائلي المعتمد.'}
              </span>
              <ContactManagementButtons
                adminContact={adminContact}
                fundName={activeFund.fundName}
                senderName={profile?.fullName || displayUsername}
                fundContext={activeContactFundContext}
                variant="inline"
              />
            </div>
          )}

          {profile?.role === 'supervisor' &&
            !dataLoading &&
            (() => {
              const scope = normalizeSupervisorScope(profile.supervisorScope);
              const viewingUnassignedMonthly =
                scope === 'ramadan' &&
                (effectiveTab === 'ledger' ||
                  effectiveTab === 'members' ||
                  effectiveTab === 'reminders');
              const viewingUnassignedRamadan = scope === 'monthly' && effectiveTab === 'ramadan';
              if (!viewingUnassignedMonthly && !viewingUnassignedRamadan) return null;

              return (
                <div className="bg-sky-50/90 border border-sky-200 rounded-xl px-4 py-3 text-xs text-sky-950 flex flex-wrap items-center justify-between gap-2.5 no-print">
                  <span>
                    <strong>نطاق إشرافك: {SUPERVISOR_SCOPE_LABELS[scope]}</strong> — هذا القسم للعرض
                    فقط؛ يمكنك التسجيل والتعديل في{' '}
                    {scope === 'ramadan' ? 'صندوق الجمع لشهر رمضان' : 'صندوق الجمع الشهري'}.
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab(scope === 'ramadan' ? 'ramadan' : 'ledger')}
                    className="h-8 px-3 bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer shrink-0"
                  >
                    {scope === 'ramadan'
                      ? 'الانتقال إلى صندوق شهر رمضان'
                      : 'الانتقال إلى التحصيل الشهري'}
                  </button>
                </div>
              );
            })()}

          {dbState === 'error' && dbError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-red-800 no-print">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-700" />
                <span>{dbError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadWorkspaceData(user, true)}
                className="h-9 px-3.5 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-center shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          )}

          {effectiveTab === 'ledger' && (
            <LedgerView
              fund={activeFund}
              members={scopedMembers}
              payments={scopedPayments}
              selectedMonth={selectedMonth}
              loading={dataLoading}
              canManageMembers={permissions.canManageMembers}
              canRecordPayments={permissions.canRecordPayments}
              canSendReminders={permissions.canSendReminders}
              isPersonalScopeOnly={permissions.isPersonalScopeOnly}
              memberRoleMap={memberRoleMap}
              onChangeMonth={setSelectedMonth}
              onQuickMarkPaid={handleQuickMarkPaid}
              onOpenPaymentModal={setPaymentModalEntry}
              onOpenMemberStatement={setStatementMember}
              onOpenAddMember={() => {
                setEditingMember(null);
                setMemberModalOpen(true);
              }}
              onOpenEditMember={(member) => {
                setEditingMember(member);
                setMemberModalOpen(true);
              }}
              onOpenBereavementReport={
                permissions.canViewGroupReports
                  ? () => {
                      setRequestedReportMode('bereavement');
                      setRequestedReportModeNonce((n) => n + 1);
                      setActiveTab('reports');
                    }
                  : undefined
              }
              onOpenRemainingReport={
                permissions.canViewGroupReports
                  ? () => {
                      setRequestedRemainingFundScope('monthly');
                      setRequestedReportMode('remaining');
                      setRequestedReportModeNonce((n) => n + 1);
                      setActiveTab('reports');
                    }
                  : undefined
              }
              onOpenAdvancePayment={
                permissions.canRecordPayments
                  ? (targetMemberId) => {
                      setAdvanceModalState({
                        open: true,
                        memberId: targetMemberId ?? null,
                        startMonth: selectedMonth,
                        targetFund: 'monthly',
                      });
                    }
                  : undefined
              }
              ownMemberId={linkedMemberId}
              receiptSubmissions={scopedReceiptSubmissions}
              onOpenUploadReceipt={
                ownLinkedMember
                  ? (targetMonthKey) => {
                      setReceiptUploadModalState({
                        open: true,
                        fundType: 'monthly',
                        monthKey: targetMonthKey || selectedMonth,
                      });
                    }
                  : undefined
              }
              onOpenReviewReceipts={
                permissions.canRecordPayments
                  ? (submissionId) => {
                      setReceiptReviewModalState({
                        open: true,
                        filterFund: 'monthly',
                        selectedSubmissionId: submissionId ?? null,
                      });
                    }
                  : undefined
              }
              onLogReminder={handleLogReminder}
            />
          )}

          <Suspense
            fallback={
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                جارٍ تحميل القسم...
              </div>
            }
          >
            {effectiveTab === 'ramadan' && (
              <RamadanFundView
                fund={activeFund}
                members={scopedMembers}
                ramadanPayments={scopedRamadanPayments}
                ramadanSettings={scopedRamadanSettings}
                selectedMonth={selectedMonth}
                loading={dataLoading}
                canRecordPayments={permissions.canRecordRamadanPayments}
                canSendReminders={permissions.canSendRamadanReminders}
                canExportExcel={permissions.canExportExcel}
                isPersonalScopeOnly={permissions.isPersonalScopeOnly}
                memberRoleMap={memberRoleMap}
                onChangeMonth={setSelectedMonth}
                onQuickMarkPaid={handleQuickMarkRamadanPaid}
                onSaveRamadanPayment={handleSaveRamadanPayment}
                onSaveRamadanSettings={handleSaveRamadanSettings}
                onOpenRamadanReport={
                  permissions.canViewGroupReports
                    ? () => {
                        setRequestedReportMode('ramadan');
                        setRequestedReportModeNonce((n) => n + 1);
                        setActiveTab('reports');
                      }
                    : undefined
                }
                onOpenRemainingReport={
                  permissions.canViewGroupReports
                    ? () => {
                        setRequestedRemainingFundScope('ramadan');
                        setRequestedReportMode('remaining');
                        setRequestedReportModeNonce((n) => n + 1);
                        setActiveTab('reports');
                      }
                    : undefined
                }
                onOpenAdvancePayment={
                  permissions.canRecordRamadanPayments
                    ? (targetMemberId) => {
                        setAdvanceModalState({
                          open: true,
                          memberId: targetMemberId ?? null,
                          startMonth: selectedMonth,
                          targetFund: 'ramadan',
                        });
                      }
                    : undefined
                }
                ownMemberId={linkedMemberId}
                receiptSubmissions={scopedReceiptSubmissions}
                onOpenUploadReceipt={
                  ownLinkedMember
                    ? (targetMonthKey) => {
                        setReceiptUploadModalState({
                          open: true,
                          fundType: 'ramadan',
                          monthKey: targetMonthKey || selectedMonth,
                        });
                      }
                    : undefined
                }
                onOpenReviewReceipts={
                  permissions.canRecordRamadanPayments
                    ? (submissionId) => {
                        setReceiptReviewModalState({
                          open: true,
                          filterFund: 'ramadan',
                          selectedSubmissionId: submissionId ?? null,
                        });
                      }
                    : undefined
                }
                onNotify={showToast}
              />
            )}

            {effectiveTab === 'members' && (
              <MembersView
                fund={activeFund}
                members={directoryMembersForView}
                payments={permissions.isPersonalScopeOnly ? [] : scopedPayments}
                canManageMembers={permissions.canManageMembers}
                hideSubscriptionDetails={permissions.isPersonalScopeOnly}
                ownMemberId={linkedMemberId}
                memberRoleMap={memberRoleMap}
                unenrolledManagementSubscribers={unenrolledManagementSubscribers}
                onEnrollManagementSubscribers={handleEnrollManagementSubscribers}
                onOpenAddMember={() => {
                  setEditingMember(null);
                  setMemberModalOpen(true);
                }}
                onOpenEditMember={(member) => {
                  setEditingMember(member);
                  setMemberModalOpen(true);
                }}
                onOpenMemberStatement={(targetMember) => {
                  if (permissions.isPersonalScopeOnly) {
                    const ownRecord = scopedMembers.find((m) => m.id === targetMember.id);
                    if (ownRecord) {
                      setStatementMember(ownRecord);
                    }
                    return;
                  }
                  setStatementMember(targetMember);
                }}
              />
            )}

            {effectiveTab === 'reminders' && (
              <RemindersView
                fund={activeFund}
                members={scopedMembers}
                payments={scopedPayments}
                selectedMonth={selectedMonth}
                canSendReminders={permissions.canSendReminders}
                canEditFundSettings={permissions.canEditFundSettings}
                onChangeMonth={setSelectedMonth}
                onLogReminder={handleLogReminder}
                onOpenEditMember={(member) => {
                  setEditingMember(member);
                  setMemberModalOpen(true);
                }}
                onOpenSettings={() => setSettingsOpen(true)}
                onOpenRemainingReport={
                  permissions.canViewGroupReports
                    ? () => {
                        setRequestedRemainingFundScope(
                          profile?.role === 'supervisor' ? permissions.supervisorScope : 'both'
                        );
                        setRequestedReportMode('remaining');
                        setRequestedReportModeNonce((n) => n + 1);
                        setActiveTab('reports');
                      }
                    : undefined
                }
                onNotify={showToast}
              />
            )}

            {effectiveTab === 'reports' && (
              <ReportsView
                fund={activeFund}
                members={scopedMembers}
                payments={scopedPayments}
                ramadanPayments={scopedRamadanPayments}
                ramadanSettings={scopedRamadanSettings}
                activityLogs={scopedActivityLogs}
                selectedMonth={selectedMonth}
                canExportExcel={permissions.canExportExcel}
                canViewGroupReports={permissions.canViewGroupReports}
                canSendWhatsAppReports={permissions.canSendReminders}
                canSendRamadanWhatsAppReports={permissions.canSendRamadanReminders}
                isPersonalScopeOnly={permissions.isPersonalScopeOnly}
                linkedMemberId={linkedMemberId}
                adminContact={adminContact}
                currentUserName={profile?.fullName || displayUsername}
                currentUserRole={profile?.role}
                supervisorScope={permissions.supervisorScope}
                currentUserPhone={profile?.phone || ''}
                memberRoleMap={memberRoleMap}
                unenrolledManagementSubscribers={unenrolledManagementSubscribers}
                canEnrollManagement={permissions.canManageMembers}
                onEnrollManagementSubscribers={handleEnrollManagementSubscribers}
                initialReportMode={requestedReportMode}
                initialRemainingFundScope={requestedRemainingFundScope}
                initialReportModeNonce={requestedReportModeNonce}
                onNotify={showToast}
              />
            )}

            {effectiveTab === 'operations' && (
              <OperationsView
                fund={activeFund}
                members={scopedMembers}
                payments={scopedPayments}
                attachments={scopedAttachments}
                activityLogs={scopedActivityLogs}
                selectedMonth={selectedMonth}
                currentProfile={profile}
                permissions={permissions}
                onUploadAttachment={handleUploadAttachment}
                onDownloadAttachment={handleDownloadAttachment}
                onDeleteAttachment={handleDeleteAttachment}
                receiptSubmissions={scopedReceiptSubmissions}
                onOpenUploadReceipt={
                  ownLinkedMember
                    ? () => {
                        setReceiptUploadModalState({
                          open: true,
                          fundType: 'monthly',
                          monthKey: selectedMonth,
                        });
                      }
                    : undefined
                }
                onOpenReviewReceipts={
                  canReviewAnyReceipts
                    ? (submissionId) => {
                        setReceiptReviewModalState({
                          open: true,
                          filterFund:
                            permissions.canRecordPayments && permissions.canRecordRamadanPayments
                              ? 'all'
                              : permissions.canRecordRamadanPayments
                                ? 'ramadan'
                                : 'monthly',
                          selectedSubmissionId: submissionId ?? null,
                        });
                      }
                    : undefined
                }
                onDataMutated={() => loadWorkspaceData(user, false)}
                onNotify={showToast}
              />
            )}
          </Suspense>
        </main>

        <footer className="border-t border-slate-200 bg-white/80 mt-auto pb-24 lg:pb-0 print:pb-0 print:mt-6">
          <div className="max-w-6xl mx-auto px-4 lg:px-8 py-3.5 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span>{activeFund.fundName}</span>
            <span className="font-medium text-slate-600">
              جميع الحقوق محفوظة © {new Date().getFullYear()} عائلة الجمري - باربار
            </span>
          </div>
        </footer>
      </div>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="التنقل السفلي"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe no-print"
      >
        <div
          className={`grid h-16 ${
            navItems.length === 4
              ? 'grid-cols-4'
              : navItems.length === 5
                ? 'grid-cols-5'
                : 'grid-cols-6'
          }`}
        >
          {navItems.map(({ id, icon: Icon }) => {
            const isActive = effectiveTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  isActive ? 'text-teal-700 font-semibold' : 'text-slate-500'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {id === 'reminders' && pendingCount > 0 && (
                    <span className="absolute -top-1.5 -left-2.5 text-[10px] font-mono font-bold text-red-700">
                      {pendingCount}
                    </span>
                  )}
                  {id === 'ledger' && pendingMonthlyReceiptsCount > 0 && (
                    <span className="absolute -top-1.5 -left-2.5 text-[10px] font-mono font-bold text-amber-700">
                      {pendingMonthlyReceiptsCount}
                    </span>
                  )}
                  {id === 'ramadan' && pendingRamadanReceiptsCount > 0 && (
                    <span className="absolute -top-1.5 -left-2.5 text-[10px] font-mono font-bold text-amber-700">
                      {pendingRamadanReceiptsCount}
                    </span>
                  )}
                  {id === 'operations' && pendingReviewableReceiptsCount > 0 && (
                    <span className="absolute -top-1.5 -left-2.5 text-[10px] font-mono font-bold text-amber-700">
                      {pendingReviewableReceiptsCount}
                    </span>
                  )}
                </div>
                <span className="text-[11px] leading-none whitespace-nowrap">
                  {getTabMeta(id).shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals & Bottom Sheets */}
      <Suspense fallback={null}>
        {memberModalOpen && (
          <MemberModal
            isOpen={memberModalOpen}
            member={editingMember}
            currency={activeFund.currency}
            canManageUsers={permissions.canManageUsers}
            currentProfileId={profile?.id ?? null}
            knownManagementRole={editingMember ? memberRoleMap[editingMember.id] ?? null : null}
            onClose={() => {
              setMemberModalOpen(false);
              setEditingMember(null);
            }}
            onSave={handleSaveMember}
            onRoleOrAccountMutated={async (message) => {
              if (message) {
                showToast(message);
              }
              await loadWorkspaceData(user, false);
            }}
            onDelete={permissions.canManageMembers ? handleDeleteMember : undefined}
          />
        )}

        {paymentModalEntry && (
          <PaymentModal
            entry={paymentModalEntry}
            currency={activeFund.currency}
            attachments={scopedAttachments}
            canRecordPayments={permissions.canRecordPayments}
            canUploadAttachments={permissions.canUploadAttachments}
            canDeleteAttachments={permissions.canDeleteAttachments}
            onClose={() => setPaymentModalEntry(null)}
            onSwitchToAdvancePayment={
              permissions.canRecordPayments
                ? (targetMemberId, targetMonthKey) => {
                    setPaymentModalEntry(null);
                    setAdvanceModalState({
                      open: true,
                      memberId: targetMemberId,
                      startMonth: targetMonthKey,
                      targetFund: 'monthly',
                    });
                  }
                : undefined
            }
            onSave={handleSavePayment}
            onUploadAttachment={handleUploadAttachment}
            onDownloadAttachment={handleDownloadAttachment}
            onDeleteAttachment={handleDeleteAttachment}
          />
        )}

        {advanceModalState.open && (
          <AdvancePaymentModal
            open={advanceModalState.open}
            fund={activeFund}
            members={scopedMembers}
            payments={scopedPayments}
            ramadanPayments={scopedRamadanPayments}
            ramadanSettings={scopedRamadanSettings}
            initialMemberId={advanceModalState.memberId}
            initialStartMonth={advanceModalState.startMonth}
            initialTargetFund={advanceModalState.targetFund}
            canRecordMonthlyPayments={permissions.canRecordPayments}
            canRecordRamadanPayments={permissions.canRecordRamadanPayments}
            onClose={() =>
              setAdvanceModalState((prev) => ({
                ...prev,
                open: false,
              }))
            }
            onSaveAdvancePayments={handleSaveAdvancePayments}
          />
        )}

        {statementMember && (
          <MemberStatementModal
            member={
              permissions.isPersonalScopeOnly
                ? scopedMembers.find((m) => m.id === statementMember.id) || null
                : statementMember
            }
            fund={activeFund}
            payments={scopedPayments}
            initialMonth={selectedMonth}
            canExportExcel={permissions.canExportExcel}
            canSendWhatsAppReports={permissions.canSendReminders}
            adminContact={adminContact}
            currentUserName={profile?.fullName || displayUsername}
            onClose={() => setStatementMember(null)}
            onNotify={showToast}
          />
        )}

        {settingsOpen && (
          <SettingsModal
            isOpen={settingsOpen}
            fund={activeFund}
            authUser={user}
            profile={profile}
            username={displayUsername}
            canEditFundSettings={permissions.canEditFundSettings}
            onClose={() => setSettingsOpen(false)}
            onSave={handleSaveSettings}
            onProfileUpdated={() => loadWorkspaceData(user, false)}
          />
        )}

        {receiptUploadModalState.open && ownLinkedMember && (
          <ReceiptUploadModal
            open={receiptUploadModalState.open}
            fund={activeFund}
            member={ownLinkedMember}
            initialFundType={receiptUploadModalState.fundType}
            initialMonthKey={receiptUploadModalState.monthKey}
            payments={scopedPayments}
            ramadanPayments={scopedRamadanPayments}
            ramadanSettings={scopedRamadanSettings}
            memberSubmissions={ownReceiptSubmissions}
            onClose={() =>
              setReceiptUploadModalState((prev) => ({
                ...prev,
                open: false,
              }))
            }
            onSubmitReceipt={handleSubmitReceipt}
            onGetSignedUrl={fetchReceiptSignedUrl}
          />
        )}

        {receiptReviewModalState.open && canReviewAnyReceipts && (
          <ReceiptReviewModal
            open={receiptReviewModalState.open}
            fund={activeFund}
            submissions={scopedReceiptSubmissions}
            payments={scopedPayments}
            ramadanPayments={scopedRamadanPayments}
            canApproveMonthly={permissions.canRecordPayments}
            canApproveRamadan={permissions.canRecordRamadanPayments}
            initialFilterFund={receiptReviewModalState.filterFund}
            initialSelectedSubmissionId={receiptReviewModalState.selectedSubmissionId}
            onClose={() =>
              setReceiptReviewModalState((prev) => ({
                ...prev,
                open: false,
                selectedSubmissionId: null,
              }))
            }
            onGetSignedUrl={fetchReceiptSignedUrl}
            onReviewReceipt={handleReviewReceipt}
          />
        )}
      </Suspense>

      {floatingWelcome && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 lg:top-20 inset-x-0 z-50 flex justify-center px-4 pointer-events-none no-print"
        >
          <div
            className={`pointer-events-auto max-w-md bg-teal-900 text-white border border-teal-800 shadow-xl rounded-xl px-5 py-3 flex items-center gap-3 transition-all duration-300 ease-out motion-reduce:transition-none ${
              floatingWelcome.visible
                ? 'opacity-100 translate-y-0 scale-100'
                : 'opacity-0 -translate-y-3 scale-95'
            }`}
          >
            <span className="text-sm sm:text-base font-bold font-display tracking-tight">
              مرحبا، {floatingWelcome.name}
            </span>
            <button
              type="button"
              onClick={() => setFloatingWelcome(null)}
              aria-label="إغلاق رسالة الترحيب"
              className="p-1 -ml-1 text-teal-200 hover:text-white rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 left-4 right-4 sm:right-auto sm:left-6 z-50 bg-slate-900 text-white text-sm px-4 py-3 rounded-xl shadow-lg max-w-sm no-print"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
