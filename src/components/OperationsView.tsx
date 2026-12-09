import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  HardDriveUpload,
  KeyRound,
  Paperclip,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import {
  adminCreateUser,
  adminDeleteUser,
  adminExportBackup,
  adminListRecoveryRequests,
  adminListUsers,
  adminResolveRecoveryRequest,
  adminRestoreBackup,
  adminUpdateUser,
  migrateLegacyLocalData,
  scanLegacyLocalStorageData,
} from '../supabase';
import {
  AccountStatus,
  ActivityLogEntry,
  FamilyMember,
  FIELD_LIMITS,
  MonthlyPayment,
  PasswordRecoveryRequest,
  PaymentAttachment,
  UserFund,
  UserProfile,
  UserRole,
} from '../types';
import {
  checkStrongPassword,
  isValidBahrainPhone,
  normalizeBahrainPhone,
} from '../utils/format';
import {
  ACCOUNT_STATUS_LABELS,
  ROLE_LABELS,
  RolePermissions,
} from '../utils/permissions';

interface OperationsViewProps {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  attachments: PaymentAttachment[];
  activityLogs: ActivityLogEntry[];
  selectedMonth: string;
  currentProfile: UserProfile | null;
  permissions: RolePermissions;
  onUploadAttachment: (params: {
    file: File;
    title: string;
    memberId?: string | null;
    monthKey?: string | null;
  }) => Promise<void>;
  onDownloadAttachment: (attachment: PaymentAttachment) => Promise<void>;
  onDeleteAttachment: (attachment: PaymentAttachment) => Promise<void>;
  onDataMutated: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const ACTION_LABELS: Record<ActivityLogEntry['action'], string> = {
  create: 'إضافة',
  update: 'تحديث',
  delete: 'حذف',
  backup: 'نسخ احتياطي',
  restore: 'استعادة',
  migrate: 'ترحيل بيانات',
  user_manage: 'إدارة مستخدمين',
};

const ACCOUNT_STATUS_BADGE: Record<AccountStatus, string> = {
  approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  rejected: 'bg-red-50 text-red-800 border-red-200',
  suspended: 'bg-slate-100 text-slate-700 border-slate-300',
};

const RECOVERY_STATUS_LABEL: Record<PasswordRecoveryRequest['status'], string> = {
  pending: 'قيد المراجعة',
  completed: 'تمت المعالجة',
  rejected: 'مرفوض',
  expired: 'منتهي الصلاحية',
};

function generateClientTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;
  const randomBytes = new Uint32Array(12);
  window.crypto.getRandomValues(randomBytes);
  const chars = [
    upper[randomBytes[0] % upper.length],
    lower[randomBytes[1] % lower.length],
    digits[randomBytes[2] % digits.length],
    ...Array.from(randomBytes.slice(3, 10), (n) => all[n % all.length]),
  ];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomBytes[i % randomBytes.length] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export const OperationsView: React.FC<OperationsViewProps> = ({
  fund,
  members,
  payments,
  attachments,
  activityLogs,
  selectedMonth,
  currentProfile,
  permissions,
  onUploadAttachment,
  onDownloadAttachment,
  onDeleteAttachment,
  onDataMutated,
  onNotify,
}) => {
  // Users management state (Admin only)
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [recoveryRequests, setRecoveryRequests] = useState<PasswordRecoveryRequest[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);

  // Create user form (Bahrain phone + strong password)
  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('user');
  const [creatingUser, setCreatingUser] = useState(false);

  // Pending approvals state
  const [approvalRoles, setApprovalRoles] = useState<Record<string, UserRole>>({});
  const [rejectReasonMap, setRejectReasonMap] = useState<Record<string, string>>({});
  const [actingUserId, setActingUserId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  // Admin password reset panel per user
  const [resetTargetUser, setResetTargetUser] = useState<UserProfile | null>(null);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resettingPassword, setResettingPassword] = useState(false);

  // One-time temporary password banner (shown once to admin, never stored in plaintext)
  const [issuedTempPassword, setIssuedTempPassword] = useState<{
    label: string;
    phone: string;
    password: string;
  } | null>(null);
  const [copiedTempPassword, setCopiedTempPassword] = useState(false);

  // Recovery request resolution state
  const [recoveryNotes, setRecoveryNotes] = useState<Record<string, string>>({});
  const [recoveryCustomPw, setRecoveryCustomPw] = useState<Record<string, string>>({});
  const [resolvingRequestId, setResolvingRequestId] = useState<string | null>(null);

  // Attachments upload state
  const [attTitle, setAttTitle] = useState('');
  const [attMemberId, setAttMemberId] = useState('');
  const [attMonthKey, setAttMonthKey] = useState(selectedMonth);
  const [uploadingAtt, setUploadingAtt] = useState(false);

  // Backup / Restore / Migration state
  const [backingUp, setBackingUp] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);
  const [opSuccess, setOpSuccess] = useState<string | null>(null);
  const [legacyScan, setLegacyScan] = useState(() => scanLegacyLocalStorageData());

  const loadAdminSecurityData = useCallback(async () => {
    if (!permissions.canManageUsers) return;
    setLoadingUsers(true);
    setUsersError(null);
    try {
      const [userList, requestList] = await Promise.all([
        adminListUsers(),
        adminListRecoveryRequests(),
      ]);
      setUsers(userList);
      setRecoveryRequests(requestList);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحميل بيانات المستخدمين.');
    } finally {
      setLoadingUsers(false);
    }
  }, [permissions.canManageUsers]);

  useEffect(() => {
    void loadAdminSecurityData();
  }, [loadAdminSecurityData]);

  const pendingUsers = useMemo(
    () => users.filter((u) => u.accountStatus === 'pending'),
    [users]
  );

  const pendingRecoveryRequests = useMemo(
    () => recoveryRequests.filter((r) => r.status === 'pending'),
    [recoveryRequests]
  );

  const normalizedNewPhone = useMemo(() => normalizeBahrainPhone(newPhone), [newPhone]);
  const isNewPhoneValid = useMemo(
    () => isValidBahrainPhone(normalizedNewPhone),
    [normalizedNewPhone]
  );

  const handleCopyTempPassword = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTempPassword(true);
      setTimeout(() => setCopiedTempPassword(false), 2500);
    } catch {
      onNotify('يرجى نسخ كلمة المرور المؤقتة يدوياً.');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUsersError(null);
    const fullName = newFullName.trim();
    if (fullName.length < FIELD_LIMITS.FULL_NAME_MIN) {
      setUsersError('يرجى إدخال الاسم الكامل للمستخدم.');
      return;
    }
    if (!isNewPhoneValid) {
      setUsersError('يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).');
      return;
    }
    const strength = checkStrongPassword(newPassword);
    if (!strength.isValid) {
      setUsersError(strength.errorMessage || 'كلمة المرور غير قوية بما يكفي.');
      return;
    }

    setCreatingUser(true);
    try {
      await adminCreateUser({
        fullName,
        phone: normalizedNewPhone,
        password: newPassword,
        role: newRole,
      });
      setNewFullName('');
      setNewPhone('');
      setNewPassword('');
      setNewRole('user');
      onNotify('تم إنشاء وتفعيل حساب المستخدم بنجاح.');
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر إنشاء المستخدم.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleApprovePendingUser = async (target: UserProfile) => {
    setUsersError(null);
    setActingUserId(target.id);
    try {
      const assignedRole = approvalRoles[target.id] || target.role || 'user';
      await adminUpdateUser({
        userId: target.id,
        role: assignedRole,
        accountStatus: 'approved',
        fullName: target.fullName,
        phone: target.phone,
        statusReason: '',
      });
      onNotify(`تم اعتماد حساب ${target.fullName || target.phone || target.username}.`);
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر اعتماد الحساب.');
    } finally {
      setActingUserId(null);
    }
  };

  const handleRejectPendingUser = async (target: UserProfile) => {
    setUsersError(null);
    setActingUserId(target.id);
    try {
      const reason = (rejectReasonMap[target.id] || '').trim();
      await adminUpdateUser({
        userId: target.id,
        role: target.role,
        accountStatus: 'rejected',
        fullName: target.fullName,
        phone: target.phone,
        statusReason: reason || 'تم رفض طلب التسجيل من قِبل مدير النظام.',
      });
      onNotify(`تم رفض طلب ${target.fullName || target.phone || target.username}.`);
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر رفض الطلب.');
    } finally {
      setActingUserId(null);
    }
  };

  const handleUpdateUserRole = async (target: UserProfile, role: UserRole) => {
    setUsersError(null);
    setActingUserId(target.id);
    try {
      await adminUpdateUser({
        userId: target.id,
        role,
        accountStatus: target.accountStatus,
        fullName: target.fullName,
        phone: target.phone,
        statusReason: target.statusReason,
      });
      onNotify(`تم تحديث صلاحية ${target.fullName || target.username}.`);
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحديث الصلاحية.');
    } finally {
      setActingUserId(null);
    }
  };

  const handleUpdateUserStatus = async (target: UserProfile, accountStatus: AccountStatus) => {
    setUsersError(null);
    setActingUserId(target.id);
    try {
      await adminUpdateUser({
        userId: target.id,
        role: target.role,
        accountStatus,
        fullName: target.fullName,
        phone: target.phone,
        statusReason:
          accountStatus === 'approved'
            ? ''
            : target.statusReason || `تم تحديث الحالة إلى: ${ACCOUNT_STATUS_LABELS[accountStatus]}`,
      });
      onNotify(
        `تم تحديث حالة ${target.fullName || target.username} إلى "${ACCOUNT_STATUS_LABELS[accountStatus]}".`
      );
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحديث حالة الحساب.');
    } finally {
      setActingUserId(null);
    }
  };

  const handleAdminResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetUser) return;
    setUsersError(null);
    const pw = resetNewPassword.trim() || generateClientTempPassword();
    const strength = checkStrongPassword(pw);
    if (!strength.isValid) {
      setUsersError(strength.errorMessage || 'كلمة المرور المؤقتة لا تستوفي شروط القوة.');
      return;
    }

    setResettingPassword(true);
    try {
      await adminUpdateUser({
        userId: resetTargetUser.id,
        role: resetTargetUser.role,
        accountStatus: resetTargetUser.accountStatus,
        fullName: resetTargetUser.fullName,
        phone: resetTargetUser.phone,
        statusReason: resetTargetUser.statusReason,
        newPassword: pw,
      });
      setIssuedTempPassword({
        label: resetTargetUser.fullName || resetTargetUser.username,
        phone: resetTargetUser.phone || resetTargetUser.username,
        password: pw,
      });
      setResetTargetUser(null);
      setResetNewPassword('');
      onNotify('تم تعيين كلمة مرور مؤقتة وسيُطلب من المستخدم تغييرها عند أول دخول.');
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر إعادة تعيين كلمة المرور.');
    } finally {
      setResettingPassword(false);
    }
  };

  const handleDeleteUser = async (target: UserProfile) => {
    setUsersError(null);
    setActingUserId(target.id);
    try {
      await adminDeleteUser(target.id);
      setConfirmDeleteUserId(null);
      onNotify(`تم حذف حساب ${target.fullName || target.username}.`);
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر حذف المستخدم.');
    } finally {
      setActingUserId(null);
    }
  };

  const handleResolveRecovery = async (
    req: PasswordRecoveryRequest,
    action: 'approve' | 'reject'
  ) => {
    setUsersError(null);
    const customPw = (recoveryCustomPw[req.id] || '').trim();
    if (action === 'approve' && customPw) {
      const strength = checkStrongPassword(customPw);
      if (!strength.isValid) {
        setUsersError(strength.errorMessage || 'كلمة المرور المؤقتة لا تستوفي شروط القوة.');
        return;
      }
    }

    setResolvingRequestId(req.id);
    try {
      const result = await adminResolveRecoveryRequest({
        requestId: req.id,
        action,
        resolutionNote: (recoveryNotes[req.id] || '').trim(),
        ...(action === 'approve' && customPw ? { temporaryPassword: customPw } : {}),
      });

      if (action === 'approve' && result.temporaryPassword) {
        setIssuedTempPassword({
          label: req.matchedUser?.fullName || req.submittedFullName,
          phone: result.phone || req.submittedPhone,
          password: result.temporaryPassword,
        });
        onNotify('تم اعتماد طلب الاستعادة وإصدار كلمة مرور مؤقتة.');
      } else {
        onNotify('تم رفض طلب استعادة كلمة المرور.');
      }

      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر معالجة طلب استعادة كلمة المرور.');
    } finally {
      setResolvingRequestId(null);
    }
  };

  const handleExportBackup = async () => {
    setOpError(null);
    setOpSuccess(null);
    setBackingUp(true);
    try {
      const payload = await adminExportBackup();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `family-fund-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setOpSuccess('تم تنزيل ملف النسخة الاحتياطية بنجاح.');
      await onDataMutated();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : 'تعذّر إنشاء النسخة الاحتياطية.');
    } finally {
      setBackingUp(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setOpError(null);
    setOpSuccess(null);
    setRestoring(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const summary = await adminRestoreBackup(parsed);
      setOpSuccess(
        `تمت الاستعادة بأمان: +${summary.membersCreated} فرد جديد، +${summary.paymentsCreated} دفعة جديدة، تحديث ${summary.paymentsUpdated}، وتخطي ${summary.membersSkipped + summary.paymentsSkipped} سجل مكرر.`
      );
      await onDataMutated();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : 'تعذّر استعادة الملف. تأكد من صحة تنسيق JSON.');
    } finally {
      setRestoring(false);
    }
  };

  const handleMigrateLocal = async () => {
    setOpError(null);
    setOpSuccess(null);
    setMigrating(true);
    try {
      const scan = scanLegacyLocalStorageData();
      setLegacyScan(scan);
      if (scan.members.length === 0 && scan.payments.length === 0) {
        setOpSuccess('لا توجد بيانات محلية قديمة بحاجة إلى ترحيل على هذا المتصفح.');
        return;
      }
      const summary = await migrateLegacyLocalData({
        members: scan.members,
        payments: scan.payments,
      });
      setOpSuccess(
        `اكتمل الترحيل بدون تكرار: +${summary.membersCreated} فرد، +${summary.paymentsCreated} دفعة، تخطي ${summary.membersSkipped + summary.paymentsSkipped} سجل موجود مسبقاً.`
      );
      await onDataMutated();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : 'تعذّر ترحيل البيانات المحلية.');
    } finally {
      setMigrating(false);
    }
  };

  const handleUploadGeneralAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setOpError(null);
    setUploadingAtt(true);
    try {
      await onUploadAttachment({
        file,
        title: attTitle.trim() || file.name,
        memberId: attMemberId || null,
        monthKey: attMonthKey || null,
      });
      setAttTitle('');
      onNotify('تم رفع المرفق إلى المخزن الخاص بنجاح.');
    } catch (err) {
      setOpError(err instanceof Error ? err.message : 'تعذّر رفع المرفق.');
    } finally {
      setUploadingAtt(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Strip: Export Excel, Backup, Restore, Local Migration */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold font-display text-slate-900 flex items-center gap-2">
              <Database className="w-5 h-5 text-teal-700" />
              <span>التصدير والنسخ الاحتياطي والترحيل</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              جميع السجلات محفوظة بشكل دائم في قاعدة بيانات Supabase PostgreSQL.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 text-teal-800 text-xs font-semibold whitespace-nowrap self-start">
            <Shield className="w-3.5 h-3.5" />
            <span>دورك: {currentProfile ? ROLE_LABELS[currentProfile.role] : ROLE_LABELS.user}</span>
          </span>
        </div>

        {opError && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
            <span>{opError}</span>
          </div>
        )}

        {opSuccess && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-sm text-emerald-900 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
            <span>{opSuccess}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {permissions.canExportExcel && (
            <button
              type="button"
              disabled={exportingExcel}
              onClick={async () => {
                setExportingExcel(true);
                setOpError(null);
                try {
                  const { exportFundWorkbookToExcel } = await import('../utils/excel');
                  exportFundWorkbookToExcel({
                    fund,
                    members,
                    payments,
                    selectedMonth,
                    activityLogs,
                  });
                  onNotify('تم تصدير ملف Excel بنجاح.');
                } catch {
                  setOpError('تعذّر تصدير ملف Excel. يرجى المحاولة مجدداً.');
                } finally {
                  setExportingExcel(false);
                }
              }}
              className="h-10 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{exportingExcel ? 'جارٍ التصدير...' : 'تصدير إلى Excel (.xls)'}</span>
            </button>
          )}

          {permissions.canBackupAndRestore && (
            <>
              <button
                type="button"
                disabled={backingUp}
                onClick={() => void handleExportBackup()}
                className="h-10 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>{backingUp ? 'جارٍ التجهيز...' : 'تصدير نسخة احتياطية (JSON)'}</span>
              </button>

              <label className="h-10 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap">
                <Upload className="w-4 h-4" />
                <span>{restoring ? 'جارٍ الاستعادة...' : 'استعادة من نسخة احتياطية'}</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  disabled={restoring}
                  onChange={(e) => void handleRestoreFile(e)}
                  className="hidden"
                />
              </label>
            </>
          )}

          {permissions.canMigrateLocalData && (
            <button
              type="button"
              disabled={migrating}
              onClick={() => void handleMigrateLocal()}
              className="h-10 px-4 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs font-semibold rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <HardDriveUpload className="w-4 h-4" />
              <span>
                {migrating
                  ? 'جارٍ الترحيل...'
                  : `ترحيل البيانات المحلية (${legacyScan.members.length} فرد · ${legacyScan.payments.length} دفعة)`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Admin-only User Approvals, Role Management & Password Recovery */}
      {permissions.canManageUsers && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold font-display text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-teal-700" />
                <span>إدارة المستخدمين وطلبات الاعتماد</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                اعتماد التسجيلات الجديدة، إدارة حالات الحسابات والأدوار، ومعالجة طلبات استعادة كلمة المرور.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAdminSecurityData()}
              className="h-9 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>

          {usersError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs sm:text-sm text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
              <span>{usersError}</span>
            </div>
          )}

          {/* One-Time Issued Temporary Password Banner */}
          {issuedTempPassword && (
            <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-emerald-950 flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-emerald-700" />
                    <span>كلمة المرور المؤقتة (تُعرض مرة واحدة فقط)</span>
                  </div>
                  <p className="text-xs text-emerald-900 leading-relaxed">
                    سلّم كلمة المرور التالية إلى <strong>{issuedTempPassword.label}</strong> (
                    <span className="font-mono" dir="ltr">
                      {issuedTempPassword.phone}
                    </span>
                    ) بعد التحقق من هويته. سيُجبر النظام المستخدم على تغييرها فور تسجيل الدخول.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIssuedTempPassword(null)}
                  aria-label="إغلاق"
                  className="p-1 text-emerald-700 hover:text-emerald-950 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code
                  dir="ltr"
                  className="px-3.5 py-2 bg-white border border-emerald-200 rounded-lg font-mono text-base font-bold text-slate-900 select-all"
                >
                  {issuedTempPassword.password}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyTempPassword(issuedTempPassword.password)}
                  className="h-10 px-3.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedTempPassword ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>تم النسخ</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>نسخ كلمة المرور</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Pending Registration Approval Queue */}
          {pendingUsers.length > 0 && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-amber-950 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-700" />
                  <span>طلبات تسجيل جديدة بانتظار الموافقة ({pendingUsers.length})</span>
                </h4>
              </div>

              <div className="space-y-2.5">
                {pendingUsers.map((pending) => {
                  const busy = actingUserId === pending.id;
                  const chosenRole = approvalRoles[pending.id] || 'user';
                  return (
                    <div
                      key={pending.id}
                      className="bg-white border border-amber-200 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold text-sm text-slate-900">
                          {pending.fullName || pending.username}
                        </div>
                        <div className="text-xs font-mono text-slate-600" dir="ltr">
                          {pending.phone || pending.username}
                        </div>
                        {pending.createdAt && (
                          <div className="text-[11px] text-slate-400">
                            تاريخ التسجيل:{' '}
                            <span dir="ltr" className="font-mono">
                              {new Date(pending.createdAt).toLocaleString('en-GB')}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="الدور عند الاعتماد"
                          value={chosenRole}
                          disabled={busy}
                          onChange={(e) =>
                            setApprovalRoles((prev) => ({
                              ...prev,
                              [pending.id]: e.target.value as UserRole,
                            }))
                          }
                          className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                        >
                          <option value="user">{ROLE_LABELS.user}</option>
                          <option value="supervisor">{ROLE_LABELS.supervisor}</option>
                          <option value="admin">{ROLE_LABELS.admin}</option>
                        </select>

                        <input
                          type="text"
                          value={rejectReasonMap[pending.id] || ''}
                          onChange={(e) =>
                            setRejectReasonMap((prev) => ({
                              ...prev,
                              [pending.id]: e.target.value,
                            }))
                          }
                          placeholder="سبب الرفض (اختياري)"
                          className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs w-40"
                        />

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApprovePendingUser(pending)}
                          className="h-9 px-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>اعتماد</span>
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRejectPendingUser(pending)}
                          className="h-9 px-3 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-60 text-red-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>رفض</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Create User Form (Bahrain Phone + Strong Password) */}
          <form
            onSubmit={handleCreateUser}
            className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3.5"
          >
            <div className="text-xs font-semibold text-slate-700">
              إضافة مستخدم جديد مباشرةً (يُعتمد تلقائياً برقم الجوال البحريني)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <input
                type="text"
                required
                minLength={FIELD_LIMITS.FULL_NAME_MIN}
                maxLength={FIELD_LIMITS.FULL_NAME_MAX}
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="الاسم الكامل"
                className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
              />
              <input
                type="tel"
                required
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="الجوال البحريني (33123456)"
                dir="ltr"
                className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
              />
              <input
                type="password"
                required
                minLength={FIELD_LIMITS.PASSWORD_MIN}
                maxLength={FIELD_LIMITS.PASSWORD_MAX}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="كلمة مرور قوية (8+، A-z، رقم)"
                dir="ltr"
                className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="user">{ROLE_LABELS.user}</option>
                <option value="supervisor">{ROLE_LABELS.supervisor}</option>
                <option value="admin">{ROLE_LABELS.admin}</option>
              </select>
              <button
                type="submit"
                disabled={creatingUser}
                className="h-10 px-3 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{creatingUser ? 'جارٍ الإنشاء...' : 'إضافة مستخدم'}</span>
              </button>
            </div>
            {newPhone.trim() && (
              <div className="text-[11px] text-slate-500">
                {isNewPhoneValid ? (
                  <span className="text-teal-700 font-medium">
                    سيُحفظ الرقم بالصيغة الدولية:{' '}
                    <span className="font-mono" dir="ltr">
                      {normalizedNewPhone}
                    </span>
                  </span>
                ) : (
                  <span className="text-amber-700">
                    أدخل 8 أرقام بحرينية صحيحة (مثال: 33123456 أو +97333123456).
                  </span>
                )}
              </div>
            )}
          </form>

          {/* Inline Admin Password Reset Panel */}
          {resetTargetUser && (
            <form
              onSubmit={handleAdminResetPassword}
              className="bg-slate-50 border border-teal-200 rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs sm:text-sm font-bold text-slate-900">
                  إعادة تعيين كلمة المرور للمستخدم:{' '}
                  <span className="text-teal-800">
                    {resetTargetUser.fullName || resetTargetUser.username}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setResetTargetUser(null);
                    setResetNewPassword('');
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                  placeholder="اتركه فارغاً لتوليد كلمة مرور قوية تلقائياً"
                  dir="ltr"
                  className="flex-1 min-w-[220px] h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setResetNewPassword(generateClientTempPassword())}
                  className="h-10 px-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-lg cursor-pointer"
                >
                  توليد كلمة عشوائية
                </button>
                <button
                  type="submit"
                  disabled={resettingPassword}
                  className="h-10 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {resettingPassword ? 'جارٍ التعيين...' : 'حفظ ككلمة مرور مؤقتة'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                لا تُخزّن كلمة المرور أبداً كنص صريح؛ وسيُجبر المستخدم على تغييرها عند تسجيل الدخول التالي.
              </p>
            </form>
          )}

          {/* Users Table */}
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-4 py-2.5">المستخدم</th>
                  <th className="text-right font-medium px-3 py-2.5">الدور</th>
                  <th className="text-right font-medium px-3 py-2.5">حالة الحساب</th>
                  <th className="text-left font-medium px-4 py-2.5">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const isSelf = u.id === currentProfile?.id;
                  const busy = actingUserId === u.id;
                  return (
                    <tr key={u.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                          <span>{u.fullName || u.username}</span>
                          {u.mustChangePassword && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                              يلزم تغيير كلمة المرور
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-mono text-slate-500" dir="ltr">
                          {u.phone || u.username}
                          {u.phone && u.username && u.username !== u.phone ? ` · ${u.username}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <select
                          aria-label="دور المستخدم"
                          value={u.role}
                          disabled={isSelf || busy}
                          onChange={(e) => void handleUpdateUserRole(u, e.target.value as UserRole)}
                          className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs disabled:opacity-60"
                        >
                          <option value="admin">{ROLE_LABELS.admin}</option>
                          <option value="supervisor">{ROLE_LABELS.supervisor}</option>
                          <option value="user">{ROLE_LABELS.user}</option>
                        </select>
                      </td>
                      <td className="px-3 py-3">
                        {isSelf ? (
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-md border text-xs font-semibold ${ACCOUNT_STATUS_BADGE[u.accountStatus]}`}
                          >
                            {ACCOUNT_STATUS_LABELS[u.accountStatus]}
                          </span>
                        ) : (
                          <select
                            aria-label="حالة الحساب"
                            value={u.accountStatus}
                            disabled={busy}
                            onChange={(e) =>
                              void handleUpdateUserStatus(u, e.target.value as AccountStatus)
                            }
                            className={`h-9 px-2.5 rounded-lg border text-xs font-semibold disabled:opacity-60 ${ACCOUNT_STATUS_BADGE[u.accountStatus]}`}
                          >
                            <option value="approved">{ACCOUNT_STATUS_LABELS.approved}</option>
                            <option value="pending">{ACCOUNT_STATUS_LABELS.pending}</option>
                            <option value="suspended">{ACCOUNT_STATUS_LABELS.suspended}</option>
                            <option value="rejected">{ACCOUNT_STATUS_LABELS.rejected}</option>
                          </select>
                        )}
                      </td>
                      <td className="px-4 py-3 text-left">
                        <div className="inline-flex items-center gap-1.5">
                          {!isSelf ? (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setResetTargetUser(u);
                                  setResetNewPassword('');
                                }}
                                title="إعادة تعيين كلمة المرور"
                                className="h-8 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>كلمة مرور</span>
                              </button>
                              {confirmDeleteUserId === u.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleDeleteUser(u)}
                                    className="h-8 px-2.5 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                                  >
                                    تأكيد الحذف
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(null)}
                                    className="h-8 px-2 bg-slate-100 text-slate-600 text-xs rounded-lg cursor-pointer"
                                  >
                                    إلغاء
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmDeleteUserId(u.id)}
                                  aria-label="حذف المستخدم"
                                  className="h-8 px-2 text-red-700 hover:bg-red-50 rounded-lg inline-flex items-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-slate-400">حسابك الحالي</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Administrator-Managed Password Recovery Requests */}
          <div className="pt-2 border-t border-slate-200 space-y-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-teal-700" />
                <span>
                  طلبات استعادة كلمة المرور{' '}
                  {pendingRecoveryRequests.length > 0 && `(${pendingRecoveryRequests.length} قيد المراجعة)`}
                </span>
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                تحقّق من رمز المرجع وهوية صاحب الطلب هاتفياً أو شخصياً، ثم أصدر كلمة مرور مؤقتة لمرة واحدة.
              </p>
            </div>

            {recoveryRequests.length === 0 ? (
              <p className="text-xs text-slate-500 py-3 text-center bg-slate-50 rounded-xl border border-slate-200">
                لا توجد طلبات استعادة كلمة مرور حالياً.
              </p>
            ) : (
              <div className="space-y-2.5">
                {recoveryRequests.map((req) => {
                  const isPendingReq = req.status === 'pending';
                  const resolving = resolvingRequestId === req.id;
                  return (
                    <div
                      key={req.id}
                      className={`rounded-xl border p-3.5 space-y-3 ${
                        isPendingReq
                          ? 'bg-teal-50/40 border-teal-200'
                          : 'bg-slate-50/70 border-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              dir="ltr"
                              className="px-2 py-0.5 bg-slate-900 text-white rounded font-mono text-xs font-bold"
                            >
                              {req.verificationCode}
                            </span>
                            <span className="font-semibold text-sm text-slate-900">
                              {req.submittedFullName}
                            </span>
                            <span className="text-xs font-mono text-slate-600" dir="ltr">
                              {req.submittedPhone}
                            </span>
                          </div>
                          {req.identityNote && (
                            <p className="text-xs text-slate-600">
                              ملاحظة التحقق: {req.identityNote}
                            </p>
                          )}
                          <div className="text-[11px] text-slate-500">
                            {req.matchedUser ? (
                              <span className="text-emerald-800">
                                حساب مطابق: {req.matchedUser.fullName || req.matchedUser.username} (
                                {ACCOUNT_STATUS_LABELS[req.matchedUser.accountStatus]})
                              </span>
                            ) : (
                              <span className="text-red-700">
                                لا يوجد حساب مسجل مطابق لرقم الجوال هذا.
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-left space-y-0.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                              isPendingReq
                                ? 'bg-amber-100 text-amber-900'
                                : req.status === 'completed'
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {RECOVERY_STATUS_LABEL[req.status]}
                          </span>
                          <div className="text-[11px] font-mono text-slate-400" dir="ltr">
                            {req.createdAt ? new Date(req.createdAt).toLocaleString('en-GB') : ''}
                          </div>
                        </div>
                      </div>

                      {isPendingReq && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={recoveryNotes[req.id] || ''}
                            onChange={(e) =>
                              setRecoveryNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                            }
                            placeholder="ملاحظة التحقق (مثال: تم التحقق هاتفياً)"
                            className="flex-1 min-w-[180px] h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                          <input
                            type="text"
                            value={recoveryCustomPw[req.id] || ''}
                            onChange={(e) =>
                              setRecoveryCustomPw((prev) => ({
                                ...prev,
                                [req.id]: e.target.value,
                              }))
                            }
                            placeholder="كلمة مؤقتة اختيارية (أو توليد تلقائي)"
                            dir="ltr"
                            className="w-52 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                          />
                          <button
                            type="button"
                            disabled={resolving || !req.matchedUser}
                            onClick={() => void handleResolveRecovery(req, 'approve')}
                            className="h-9 px-3 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>
                              {resolving ? 'جارٍ التنفيذ...' : 'اعتماد وتوليد كلمة مرور مؤقتة'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={resolving}
                            onClick={() => void handleResolveRecovery(req, 'reject')}
                            className="h-9 px-3 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 text-red-700 text-xs font-semibold rounded-lg cursor-pointer"
                          >
                            رفض
                          </button>
                        </div>
                      )}

                      {!isPendingReq && req.resolutionNote && (
                        <div className="text-xs text-slate-600">
                          ملاحظة المعالجة: {req.resolutionNote}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Attachments & Receipts Archive (Private Storage Bucket) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold font-display text-slate-900 flex items-center gap-2">
            <Paperclip className="w-4 h-4 text-teal-700" />
            <span>مرفقات وإيصالات الصندوق ({attachments.length})</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            ملفات محفوظة داخل حاوية خاصة في Supabase Storage وتُفتح عبر روابط موقّتة.
          </p>
        </div>

        {permissions.canUploadAttachments && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <input
              type="text"
              maxLength={FIELD_LIMITS.ATTACHMENT_TITLE_MAX}
              value={attTitle}
              onChange={(e) => setAttTitle(e.target.value)}
              placeholder="عنوان المرفق أو الإيصال"
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
            />
            <select
              value={attMemberId}
              onChange={(e) => setAttMemberId(e.target.value)}
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
            >
              <option value="">مرفق عام للصندوق</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <input
              type="month"
              value={attMonthKey}
              onChange={(e) => setAttMonthKey(e.target.value)}
              dir="ltr"
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
            />
            <label className="h-10 px-3 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingAtt ? 'جارٍ الرفع...' : 'اختيار ورفع ملف'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                disabled={uploadingAtt}
                onChange={(e) => void handleUploadGeneralAttachment(e)}
                className="hidden"
              />
            </label>
          </div>
        )}

        {attachments.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">لا توجد مرفقات مرفوعة بعد.</p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {attachments.map((att) => {
              const memberName = members.find((m) => m.id === att.memberId)?.name;
              return (
                <div
                  key={att.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{att.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {[
                        memberName || 'مرفق عام',
                        att.monthKey || '',
                        `${Math.max(1, Math.round(att.fileSize / 1024))} KB`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onDownloadAttachment(att)}
                      className="h-8 px-3 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>عرض</span>
                    </button>
                    {permissions.canDeleteAttachments && (
                      <button
                        type="button"
                        onClick={() => void onDeleteAttachment(att)}
                        aria-label="حذف المرفق"
                        className="h-8 px-2 text-slate-400 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Activity Audit Logs */}
      {permissions.canViewActivityLogs && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-bold font-display text-slate-900 flex items-center gap-2">
              <Activity className="w-4 h-4 text-teal-700" />
              <span>سجل النشاط والتدقيق</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              يوضح من قام بإنشاء أو تعديل أو حذف السجلات ووقت التنفيذ تلقائياً.
            </p>
          </div>

          {activityLogs.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">لا توجد عمليات مسجلة بعد.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-96 overflow-y-auto">
              {activityLogs.map((log) => (
                <div key={log.id} className="px-4 py-3 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-slate-900">{log.summary}</div>
                    <div className="text-slate-500">
                      بواسطة: <span className="font-medium text-slate-700">{log.actorName}</span> ·{' '}
                      {ACTION_LABELS[log.action] || log.action}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 shrink-0" dir="ltr">
                    {log.createdAt ? new Date(log.createdAt).toLocaleString('en-GB') : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
