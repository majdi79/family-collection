import React, { lazy, Suspense, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Database,
  Download,
  FileCheck2,
  FileSpreadsheet,
  HardDriveUpload,
  Paperclip,
  Shield,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  adminExportBackup,
  adminRestoreBackup,
  migrateLegacyLocalData,
  scanLegacyLocalStorageData,
} from '../supabase';
import {
  ActivityLogEntry,
  FamilyMember,
  FIELD_LIMITS,
  MonthlyPayment,
  PaymentAttachment,
  PaymentReceiptSubmission,
  UserFund,
  UserProfile,
} from '../types';
import { ROLE_LABELS, RolePermissions } from '../utils/permissions';
import {
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  sanitizePhoneForWhatsApp,
} from '../utils/format';

const AdminUserManagement = lazy(() =>
  import('./AdminUserManagement').then((m) => ({ default: m.AdminUserManagement }))
);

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
  receiptSubmissions?: PaymentReceiptSubmission[];
  onOpenUploadReceipt?: () => void;
  onOpenReviewReceipts?: (submissionId?: string | null) => void;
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
  receiptSubmissions = [],
  onOpenUploadReceipt,
  onOpenReviewReceipts,
  onDataMutated,
  onNotify,
}) => {
  // Attachments upload state
  const [attTitle, setAttTitle] = useState('');
  const [attMemberId, setAttMemberId] = useState('');
  const [attMonthKey, setAttMonthKey] = useState(selectedMonth);
  const [uploadingAtt, setUploadingAtt] = useState(false);

  // Backup / Restore / Migration state
  const [backingUp, setBackingUp] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingOwnExcel, setExportingOwnExcel] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);
  const [opSuccess, setOpSuccess] = useState<string | null>(null);
  const [legacyScan, setLegacyScan] = useState(() => scanLegacyLocalStorageData());

  const ownSubscribedMember = useMemo(() => {
    if (currentProfile?.linkedMemberId) {
      return members.find((m) => m.id === currentProfile.linkedMemberId) || null;
    }
    if (!permissions.isPersonalScopeOnly && currentProfile?.phone) {
      const myDigits = sanitizePhoneForWhatsApp(currentProfile.phone);
      if (myDigits.length >= 7) {
        return members.find((m) => sanitizePhoneForWhatsApp(m.phone) === myDigits) || null;
      }
    }
    return null;
  }, [currentProfile?.linkedMemberId, currentProfile?.phone, permissions.isPersonalScopeOnly, members]);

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
      setOpError(
        err instanceof Error ? err.message : 'تعذّر استعادة الملف. تأكد من صحة تنسيق JSON.'
      );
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
              <span>
                {permissions.isPersonalScopeOnly
                  ? 'تصدير سجلي الشخصي ومرفقاتي'
                  : 'التصدير والنسخ الاحتياطي والترحيل'}
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {permissions.isPersonalScopeOnly
                ? 'يمكنك تصدير سجلك الشخصي والاطلاع على مرفقاتك فقط، دون الوصول إلى تقارير أو سجلات بقية المستخدمين.'
                : 'جميع السجلات محفوظة بشكل دائم في قاعدة بيانات Supabase PostgreSQL.'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 text-teal-800 text-xs font-semibold whitespace-nowrap self-start">
            <Shield className="w-3.5 h-3.5" />
            <span>دورك: {currentProfile ? ROLE_LABELS[currentProfile.role] : ROLE_LABELS.viewer}</span>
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
              disabled={
                exportingExcel ||
                (permissions.isPersonalScopeOnly &&
                  (!currentProfile?.linkedMemberId ||
                    !members.some((m) => m.id === currentProfile.linkedMemberId)))
              }
              onClick={async () => {
                setExportingExcel(true);
                setOpError(null);
                try {
                  if (permissions.isPersonalScopeOnly || !permissions.canExportAllRecords) {
                    const ownMember = currentProfile?.linkedMemberId
                      ? members.find((m) => m.id === currentProfile.linkedMemberId) || null
                      : null;
                    if (!ownMember) {
                      setOpError('لا يوجد سجل عائلي مربوط بحسابك حالياً لتصديره.');
                      return;
                    }
                    const { exportPersonalMemberToExcel } = await import('../utils/excel');
                    exportPersonalMemberToExcel({
                      fund,
                      member: ownMember,
                      payments: payments.filter((p) => p.memberId === ownMember.id),
                      fromMonth: ownMember.startMonth,
                      toMonth: selectedMonth,
                    });
                    onNotify('تم تصدير سجلك الشخصي إلى Excel بنجاح.');
                  } else {
                    const { exportFundWorkbookToExcel } = await import('../utils/excel');
                    exportFundWorkbookToExcel({
                      fund,
                      members,
                      payments,
                      selectedMonth,
                      activityLogs,
                    });
                    onNotify('تم تصدير ملف Excel بنجاح.');
                  }
                } catch {
                  setOpError('تعذّر تصدير ملف Excel. يرجى المحاولة مجدداً.');
                } finally {
                  setExportingExcel(false);
                }
              }}
              className="h-10 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>
                {exportingExcel
                  ? 'جارٍ التصدير...'
                  : permissions.isPersonalScopeOnly
                    ? 'تصدير سجلي الشخصي إلى Excel (.xls)'
                    : 'تصدير إلى Excel (.xls)'}
              </span>
            </button>
          )}

          {permissions.canExportExcel &&
            !permissions.isPersonalScopeOnly &&
            permissions.canExportAllRecords &&
            ownSubscribedMember && (
              <button
                type="button"
                disabled={exportingOwnExcel}
                onClick={async () => {
                  setExportingOwnExcel(true);
                  setOpError(null);
                  try {
                    const { exportPersonalMemberToExcel } = await import('../utils/excel');
                    exportPersonalMemberToExcel({
                      fund,
                      member: ownSubscribedMember,
                      payments: payments.filter((p) => p.memberId === ownSubscribedMember.id),
                      fromMonth: ownSubscribedMember.startMonth,
                      toMonth: selectedMonth,
                    });
                    onNotify('تم تصدير سجلك الشخصي إلى Excel بنجاح.');
                  } catch {
                    setOpError('تعذّر تصدير سجلك الشخصي إلى Excel. يرجى المحاولة مجدداً.');
                  } finally {
                    setExportingOwnExcel(false);
                  }
                }}
                className="h-10 px-4 bg-teal-50 hover:bg-teal-100 disabled:opacity-60 border border-teal-200 text-teal-900 text-xs font-semibold rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>
                  {exportingOwnExcel
                    ? 'جارٍ التصدير...'
                    : `تصدير سجلي الشخصي (${ownSubscribedMember.name})`}
                </span>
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

      {/* Admin-only Full User Management Console (lazy loaded) */}
      {permissions.canManageUsers && currentProfile?.role === 'admin' && (
        <Suspense
          fallback={
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              جارٍ تحميل لوحة إدارة المستخدمين...
            </div>
          }
        >
          <AdminUserManagement
            members={members}
            activityLogs={activityLogs}
            currentProfile={currentProfile}
            onDataMutated={onDataMutated}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {/* Payment Receipts Submissions & Supervisor Approval Section */}
      {(onOpenUploadReceipt || onOpenReviewReceipts || receiptSubmissions.length > 0) && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold font-display text-slate-900 flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-teal-700" />
                <span>
                  {permissions.isPersonalScopeOnly
                    ? `أرصدة الدفع المرفوعة للمشرف (${receiptSubmissions.length})`
                    : `أرصدة الدفع المرفوعة واعتماد المشرف (${receiptSubmissions.length})`}
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {permissions.isPersonalScopeOnly
                  ? 'ارفع رصيد تحويلك كملف صورة أو PDF ليتحقق منه مشرف الصندوق ويعتمد الدفعة تلقائياً.'
                  : 'مراجعة أرصدة الدفع المرفوعة من المشتركين (صور أو PDF) واعتمادها أو رفضها مع الملاحظات.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenUploadReceipt && (
                <button
                  type="button"
                  onClick={onOpenUploadReceipt}
                  className="h-10 px-4 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  <span>رفع رصيد دفع (صورة / PDF)</span>
                </button>
              )}

              {onOpenReviewReceipts && (
                <button
                  type="button"
                  onClick={() => onOpenReviewReceipts(null)}
                  className="h-10 px-4 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FileCheck2 className="w-4 h-4 text-amber-700" />
                  <span>
                    مراجعة واعتماد الأرصدة (
                    {receiptSubmissions.filter((s) => s.status === 'pending').length} بانتظار الموافقة)
                  </span>
                </button>
              )}
            </div>
          </div>

          {receiptSubmissions.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">
              لا توجد أرصدة دفع مرفوعة بعد.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-72 overflow-y-auto">
              {receiptSubmissions.slice(0, 15).map((sub) => (
                <div
                  key={sub.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-900">{sub.memberName}</span>
                      <span className="text-[11px] text-slate-500">
                        · {sub.fundType === 'ramadan' ? 'صندوق شهر رمضان' : 'صندوق الجمع الشهري'} ·{' '}
                        {formatMonthArabic(sub.monthKey)}
                      </span>
                      <span className="font-mono font-bold text-teal-800" dir="ltr">
                        {formatAmount(sub.claimedAmount, fund.currency)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {sub.status === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                          <Clock className="w-3 h-3" />
                          <span>بانتظار موافقة المشرف</span>
                        </span>
                      )}
                      {sub.status === 'approved' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>
                            معتمد{sub.reviewedByName ? ` (${sub.reviewedByName})` : ''}
                          </span>
                        </span>
                      )}
                      {sub.status === 'rejected' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-800 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                          <XCircle className="w-3 h-3" />
                          <span>مرفوض</span>
                        </span>
                      )}
                      {sub.paidDate && <span>{formatShortDateArabic(sub.paidDate)}</span>}
                      {sub.reviewNote && (
                        <span className="text-slate-600">ملاحظة المشرف: {sub.reviewNote}</span>
                      )}
                    </div>
                  </div>

                  {onOpenReviewReceipts && (
                    <button
                      type="button"
                      onClick={() => onOpenReviewReceipts(sub.id)}
                      className="h-8 px-3 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <FileCheck2 className="w-3.5 h-3.5 text-teal-700" />
                      <span>{sub.status === 'pending' ? 'مراجعة واعتماد' : 'عرض التفاصيل'}</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Attachments & Receipts Archive (Private Storage Bucket) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold font-display text-slate-900 flex items-center gap-2">
            <Paperclip className="w-4 h-4 text-teal-700" />
            <span>
              {permissions.isPersonalScopeOnly
                ? `مرفقاتي وإيصالاتي (${attachments.length})`
                : `مرفقات وإيصالات الصندوق (${attachments.length})`}
            </span>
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
                <div
                  key={log.id}
                  className="px-4 py-3 flex items-start justify-between gap-3 text-xs"
                >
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
