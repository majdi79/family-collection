import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  HardDriveUpload,
  Paperclip,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  adminCreateUser,
  adminDeleteUser,
  adminExportBackup,
  adminListUsers,
  adminRestoreBackup,
  adminUpdateUser,
  migrateLegacyLocalData,
  scanLegacyLocalStorageData,
} from '../supabase';
import {
  ActivityLogEntry,
  FamilyMember,
  FIELD_LIMITS,
  MonthlyPayment,
  PaymentAttachment,
  UserFund,
  UserProfile,
  UserRole,
} from '../types';
import { ROLE_LABELS, RolePermissions } from '../utils/permissions';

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
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('user');
  const [creatingUser, setCreatingUser] = useState(false);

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

  const loadUsers = useCallback(async () => {
    if (!permissions.canManageUsers) return;
    setLoadingUsers(true);
    setUsersError(null);
    try {
      const list = await adminListUsers();
      setUsers(list);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحميل المستخدمين.');
    } finally {
      setLoadingUsers(false);
    }
  }, [permissions.canManageUsers]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUsersError(null);
    setCreatingUser(true);
    try {
      await adminCreateUser({
        username: newUsername,
        password: newPassword,
        fullName: newFullName,
        phone: newPhone,
        role: newRole,
      });
      setNewUsername('');
      setNewFullName('');
      setNewPhone('');
      setNewPassword('');
      setNewRole('user');
      onNotify('تم إنشاء حساب المستخدم بنجاح.');
      await loadUsers();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر إنشاء المستخدم.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleToggleRole = async (target: UserProfile, role: UserRole) => {
    setUsersError(null);
    try {
      await adminUpdateUser({
        userId: target.id,
        role,
        isActive: target.isActive,
        fullName: target.fullName,
        phone: target.phone,
      });
      onNotify(`تم تحديث صلاحية ${target.username}.`);
      await loadUsers();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحديث الصلاحية.');
    }
  };

  const handleToggleActive = async (target: UserProfile) => {
    setUsersError(null);
    try {
      await adminUpdateUser({
        userId: target.id,
        role: target.role,
        isActive: !target.isActive,
        fullName: target.fullName,
        phone: target.phone,
      });
      onNotify(target.isActive ? `تم تعطيل ${target.username}.` : `تم تفعيل ${target.username}.`);
      await loadUsers();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحديث حالة الحساب.');
    }
  };

  const handleDeleteUser = async (target: UserProfile) => {
    setUsersError(null);
    try {
      await adminDeleteUser(target.id);
      onNotify(`تم حذف حساب ${target.username}.`);
      await loadUsers();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر حذف المستخدم.');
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

      {/* Admin-only User & Role Management */}
      {permissions.canManageUsers && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold font-display text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-teal-700" />
                <span>إدارة المستخدمين والصلاحيات</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                إضافة حسابات وتحديد الأدوار (مدير النظام / مشرف الصندوق / مستخدم للقراءة فقط).
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadUsers()}
              className="h-9 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>

          {usersError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs sm:text-sm text-red-800">
              {usersError}
            </div>
          )}

          {/* Create User Form */}
          <form
            onSubmit={handleCreateUser}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3.5"
          >
            <input
              type="text"
              required
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="اسم المستخدم أو البريد"
              dir="ltr"
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
            />
            <input
              type="text"
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="الاسم الكامل"
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
            />
            <input
              type="tel"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="الهاتف (اختياري)"
              dir="ltr"
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
            />
            <input
              type="password"
              required
              minLength={FIELD_LIMITS.PASSWORD_MIN}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="كلمة المرور (6+)"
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
          </form>

          {/* Users Table */}
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-medium px-4 py-2.5">المستخدم</th>
                  <th className="text-right font-medium px-3 py-2.5">الدور</th>
                  <th className="text-right font-medium px-3 py-2.5">الحالة</th>
                  <th className="text-left font-medium px-4 py-2.5">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const isSelf = u.id === currentProfile?.id;
                  return (
                    <tr key={u.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">
                          {u.fullName || u.username}
                        </div>
                        <div className="text-xs font-mono text-slate-500" dir="ltr">
                          {u.username}
                          {u.phone ? ` · ${u.phone}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <select
                          value={u.role}
                          disabled={isSelf}
                          onChange={(e) => void handleToggleRole(u, e.target.value as UserRole)}
                          className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs disabled:opacity-60"
                        >
                          <option value="admin">{ROLE_LABELS.admin}</option>
                          <option value="supervisor">{ROLE_LABELS.supervisor}</option>
                          <option value="user">{ROLE_LABELS.user}</option>
                        </select>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            u.isActive ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {u.isActive ? 'نشط' : 'معطّل'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-left">
                        <div className="inline-flex items-center gap-2">
                          {!isSelf && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleToggleActive(u)}
                                className="h-8 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs rounded-lg inline-flex items-center gap-1 cursor-pointer"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>{u.isActive ? 'تعطيل' : 'تفعيل'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteUser(u)}
                                aria-label="حذف المستخدم"
                                className="h-8 px-2 text-red-700 hover:bg-red-50 rounded-lg inline-flex items-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {isSelf && <span className="text-xs text-slate-400">حسابك الحالي</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
