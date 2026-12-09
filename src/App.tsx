import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Bell,
  CalendarCheck2,
  Database,
  FileBarChart2,
  LogOut,
  RefreshCw,
  Settings,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { LedgerView } from './components/LedgerView';

const LoginView = lazy(() =>
  import('./components/LoginView').then((m) => ({ default: m.LoginView }))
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
import {
  createAttachmentSignedUrl,
  createMember,
  deleteMemberAndPayments,
  deletePaymentAttachment,
  extractDisplayUsername,
  fetchAllFundData,
  fetchUserProfile,
  isSupabaseConfigured,
  recordReminderSent,
  saveMonthlyPayment,
  saveRememberedUsername,
  signOutUser,
  subscribeFundRealtime,
  supabase,
  updateFundSettings,
  updateMember,
  uploadPaymentAttachment,
} from './supabase';
import {
  ActiveTab,
  ActivityLogEntry,
  DatabaseConnectionState,
  DEFAULT_REMINDER_TEMPLATE,
  FamilyMember,
  FIXED_CURRENCY,
  FIXED_CURRENCY_LABEL,
  MonthlyPayment,
  PaymentAttachment,
  UserFund,
  UserProfile,
} from './types';
import {
  getCurrentMonthKey,
  getTodayIsoDate,
  isMemberApplicableForMonth,
  resolveMemberMonthEntry,
  ResolvedMonthEntry,
} from './utils/format';
import { getRolePermissions, ROLE_LABELS } from './utils/permissions';

const TAB_META: Record<ActiveTab, { label: string; shortLabel: string; title: string }> = {
  ledger: { label: 'التحصيل الشهري', shortLabel: 'التحصيل', title: 'التحصيل الشهري' },
  members: { label: 'أفراد العائلة', shortLabel: 'الأفراد', title: 'أفراد العائلة' },
  reminders: { label: 'التذكيرات', shortLabel: 'التذكيرات', title: 'تذكير غير المسددين' },
  reports: { label: 'التقارير', shortLabel: 'التقارير', title: 'التقارير والمشاركة' },
  operations: { label: 'الإدارة والسجل', shortLabel: 'الإدارة', title: 'الإدارة والنسخ والسجل' },
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);

  const [dbState, setDbState] = useState<DatabaseConnectionState>(
    isSupabaseConfigured ? 'connecting' : 'unconfigured'
  );
  const [dbError, setDbError] = useState<string | null>(null);

  const [fund, setFund] = useState<UserFund | null>(null);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [payments, setPayments] = useState<MonthlyPayment[]>([]);
  const [attachments, setAttachments] = useState<PaymentAttachment[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<ActiveTab>('ledger');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthKey());

  // Modals state
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<FamilyMember | null>(null);
  const [paymentModalEntry, setPaymentModalEntry] = useState<ResolvedMonthEntry | null>(null);
  const [statementMember, setStatementMember] = useState<FamilyMember | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const reloadTimerRef = useRef<number | null>(null);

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
      }
      setUser(sessionUser);
      setAuthReady(true);
      if (!sessionUser) {
        setDataLoading(false);
      }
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
        setAttachments([]);
        setActivityLogs([]);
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

  const loadWorkspaceData = useCallback(
    async (authUser: User, showLoadingSkeleton = false) => {
      if (showLoadingSkeleton) setDataLoading(true);
      setDbState('connecting');
      setDbError(null);
      try {
        const userProfile = await fetchUserProfile(authUser.id);
        setProfile(userProfile);

        if (!userProfile.isActive) {
          setDbState('error');
          setDbError('حسابك معطّل حالياً. يرجى التواصل مع مدير النظام لإعادة تفعيله.');
          setDataLoading(false);
          return;
        }

        const displayName = extractDisplayUsername(authUser, userProfile);
        const data = await fetchAllFundData(displayName);
        setFund(data.fund);
        setMembers(data.members);
        setPayments(data.payments);
        setAttachments(data.attachments);
        setActivityLogs(data.activityLogs);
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

  // Initial data load & Realtime multi-user sync after login
  useEffect(() => {
    if (!authReady || !user || passwordRecoveryMode) return;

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
  }, [authReady, user, passwordRecoveryMode, loadWorkspaceData]);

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

  const permissions = useMemo(() => getRolePermissions(profile?.role), [profile?.role]);

  // Count unpaid/partial members for selected month
  const pendingCount = useMemo(() => {
    const paymentMap = new Map<string, MonthlyPayment>();
    payments.forEach((p) => {
      if (p.monthKey === selectedMonth) paymentMap.set(p.memberId, p);
    });
    return members.reduce((count, m) => {
      const p = paymentMap.get(m.id);
      if (!isMemberApplicableForMonth(m, selectedMonth, p)) return count;
      const resolved = resolveMemberMonthEntry(m, selectedMonth, p);
      return resolved.remainingAmount > 0 ? count + 1 : count;
    }, 0);
  }, [members, payments, selectedMonth]);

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
            <div className="text-center space-y-2">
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
        />
      </Suspense>
    );
  }

  if (dbState === 'error' && !profile?.isActive && dbError) {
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
  }) => {
    if (!permissions.canManageMembers) {
      throw new Error('صلاحيتك لا تسمح بإضافة أو تعديل أفراد العائلة.');
    }
    if (editingMember) {
      await updateMember(user.id, editingMember.id, data);
      showToast(`تم تحديث بيانات ${data.name}.`);
    } else {
      await createMember(user.id, data);
      showToast(`تمت إضافة ${data.name} إلى الصندوق.`);
    }
    await loadWorkspaceData(user, false);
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
    const link = document.createElement('a');
    link.href = signedUrl;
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

  const navItems: { id: ActiveTab; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'ledger', icon: CalendarCheck2 },
    { id: 'members', icon: Users },
    { id: 'reminders', icon: Bell },
    { id: 'reports', icon: FileBarChart2 },
    { id: 'operations', icon: Database },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row" dir="rtl">
      {/* Desktop Right Sidebar (RTL) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 lg:right-0 bg-white border-l border-slate-200 z-30 no-print">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <span className="text-xl font-extrabold font-display text-teal-800 truncate">
            {activeFund.fundName}
          </span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1" aria-label="التنقل الرئيسي">
          {navItems.map(({ id, icon: Icon }) => {
            const isActive = activeTab === id;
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
                  <span>{TAB_META[id].label}</span>
                </span>
                {id === 'reminders' && pendingCount > 0 && (
                  <span className="text-xs font-mono font-semibold tabular-nums text-red-700">
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-1">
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
              <div className="text-xs font-mono text-slate-700 truncate" dir="ltr">
                {displayUsername}
              </div>
              {profile && (
                <div className="text-[11px] text-teal-700 font-medium truncate">
                  {ROLE_LABELS[profile.role]}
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
      <div className="flex-1 flex flex-col min-w-0 lg:pr-64">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200 h-[52px] lg:h-16 no-print">
          <div className="max-w-6xl mx-auto h-full px-4 lg:px-8 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-base lg:text-lg font-bold font-display text-slate-900 truncate">
                <span className="lg:hidden">{activeFund.fundName}</span>
                <span className="hidden lg:inline">{TAB_META[activeTab].title}</span>
              </h1>
            </div>

            <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
              <span>{members.filter((m) => m.isActive).length} فرد نشط</span>
              <span aria-hidden="true">·</span>
              <span>{FIXED_CURRENCY_LABEL}</span>
              {profile && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-teal-800 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{ROLE_LABELS[profile.role]}</span>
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

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 lg:px-8 py-5 lg:py-7 pb-24 lg:pb-10 space-y-5">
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

          {activeTab === 'ledger' && (
            <LedgerView
              fund={activeFund}
              members={members}
              payments={payments}
              selectedMonth={selectedMonth}
              loading={dataLoading}
              canManageMembers={permissions.canManageMembers}
              canRecordPayments={permissions.canRecordPayments}
              canSendReminders={permissions.canSendReminders}
              onChangeMonth={setSelectedMonth}
              onQuickMarkPaid={handleQuickMarkPaid}
              onOpenPaymentModal={setPaymentModalEntry}
              onOpenMemberStatement={setStatementMember}
              onOpenAddMember={() => {
                setEditingMember(null);
                setMemberModalOpen(true);
              }}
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
            {activeTab === 'members' && (
              <MembersView
                fund={activeFund}
                members={members}
                payments={payments}
                canManageMembers={permissions.canManageMembers}
                onOpenAddMember={() => {
                  setEditingMember(null);
                  setMemberModalOpen(true);
                }}
                onOpenEditMember={(member) => {
                  setEditingMember(member);
                  setMemberModalOpen(true);
                }}
                onOpenMemberStatement={setStatementMember}
              />
            )}

            {activeTab === 'reminders' && (
              <RemindersView
                fund={activeFund}
                members={members}
                payments={payments}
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
                onNotify={showToast}
              />
            )}

            {activeTab === 'reports' && (
              <ReportsView
                fund={activeFund}
                members={members}
                payments={payments}
                activityLogs={activityLogs}
                selectedMonth={selectedMonth}
                canExportExcel={permissions.canExportExcel}
                onNotify={showToast}
              />
            )}

            {activeTab === 'operations' && (
              <OperationsView
                fund={activeFund}
                members={members}
                payments={payments}
                attachments={attachments}
                activityLogs={activityLogs}
                selectedMonth={selectedMonth}
                currentProfile={profile}
                permissions={permissions}
                onUploadAttachment={handleUploadAttachment}
                onDownloadAttachment={handleDownloadAttachment}
                onDeleteAttachment={handleDeleteAttachment}
                onDataMutated={() => loadWorkspaceData(user, false)}
                onNotify={showToast}
              />
            )}
          </Suspense>
        </main>
      </div>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="التنقل السفلي"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe no-print"
      >
        <div className="grid grid-cols-5 h-16">
          {navItems.map(({ id, icon: Icon }) => {
            const isActive = activeTab === id;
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
                </div>
                <span className="text-[11px] leading-none whitespace-nowrap">
                  {TAB_META[id].shortLabel}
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
            onClose={() => {
              setMemberModalOpen(false);
              setEditingMember(null);
            }}
            onSave={handleSaveMember}
            onDelete={permissions.canManageMembers ? handleDeleteMember : undefined}
          />
        )}

        {paymentModalEntry && (
          <PaymentModal
            entry={paymentModalEntry}
            currency={activeFund.currency}
            attachments={attachments}
            canRecordPayments={permissions.canRecordPayments}
            canUploadAttachments={permissions.canUploadAttachments}
            canDeleteAttachments={permissions.canDeleteAttachments}
            onClose={() => setPaymentModalEntry(null)}
            onSave={handleSavePayment}
            onUploadAttachment={handleUploadAttachment}
            onDownloadAttachment={handleDownloadAttachment}
            onDeleteAttachment={handleDeleteAttachment}
          />
        )}

        {statementMember && (
          <MemberStatementModal
            member={statementMember}
            fund={activeFund}
            payments={payments}
            initialMonth={selectedMonth}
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
          />
        )}
      </Suspense>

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
