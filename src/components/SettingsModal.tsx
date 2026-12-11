import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from '@supabase/supabase-js';
import {
  Check,
  Copy,
  Edit3,
  KeyRound,
  RotateCcw,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  changeOwnPasswordVerified,
  enrollTotpFactor,
  listTotpFactors,
  mapAuthErrorToArabic,
  TotpEnrollmentResult,
  TotpFactorSummary,
  unenrollTotpFactor,
  updateOwnProfile,
  verifyTotpCode,
} from '../supabase';
import {
  DEFAULT_REMINDER_TEMPLATE,
  FIELD_LIMITS,
  FIXED_CURRENCY_LABEL,
  UserFund,
  UserProfile,
} from '../types';
import {
  checkStrongPassword,
  isValidBahrainPhone,
  normalizeBahrainPhone,
} from '../utils/format';
import { ACCOUNT_STATUS_LABELS, formatRoleDisplayLabel, ROLE_LABELS } from '../utils/permissions';

interface SettingsModalProps {
  isOpen: boolean;
  fund: UserFund;
  authUser: User | null;
  profile: UserProfile | null;
  username: string;
  canEditFundSettings: boolean;
  onClose: () => void;
  onSave: (data: {
    fundName: string;
    reminderTemplate: string;
  }) => Promise<void>;
  onProfileUpdated?: () => Promise<void>;
}

const TEMPLATE_TOKENS = [
  '{الاسم}',
  '{اسم_الصندوق}',
  '{الشهر}',
  '{المبلغ_المقرر}',
  '{المدفوع}',
  '{المتبقي}',
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  fund,
  authUser,
  profile,
  username,
  canEditFundSettings,
  onClose,
  onSave,
  onProfileUpdated,
}) => {
  const [fundName, setFundName] = useState(fund.fundName);
  const [reminderTemplate, setReminderTemplate] = useState(fund.reminderTemplate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Personal profile editing (full name + Bahrain mobile number)
  const [showProfileForm, setShowProfileForm] = useState(false);
  const [profileFullName, setProfileFullName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState(false);

  // Change password state (verified with current password)
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState(false);

  // Free TOTP Authenticator App MFA state
  const [totpFactors, setTotpFactors] = useState<TotpFactorSummary[]>([]);
  const [loadingMfa, setLoadingMfa] = useState(false);
  const [mfaEnrollment, setMfaEnrollment] = useState<TotpEnrollmentResult | null>(null);
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaSuccess, setMfaSuccess] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const normalizedProfilePhone = useMemo(
    () => (profilePhone.trim() ? normalizeBahrainPhone(profilePhone) : ''),
    [profilePhone]
  );
  const isProfilePhoneValid = useMemo(
    () => Boolean(normalizedProfilePhone) && isValidBahrainPhone(normalizedProfilePhone),
    [normalizedProfilePhone]
  );

  const refreshMfaFactors = useCallback(async () => {
    setLoadingMfa(true);
    try {
      const list = await listTotpFactors();
      setTotpFactors(list.filter((f) => f.status === 'verified'));
    } catch {
      setTotpFactors([]);
    } finally {
      setLoadingMfa(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setFundName(fund.fundName);
    setReminderTemplate(fund.reminderTemplate);
    setError(null);
    setShowProfileForm(false);
    setProfileFullName(profile?.fullName || '');
    setProfilePhone(profile?.phone || '');
    setProfileError(null);
    setProfileSuccess(false);
    setShowPasswordForm(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setPasswordError(null);
    setPasswordSuccess(false);
    setMfaEnrollment(null);
    setMfaVerifyCode('');
    setMfaError(null);
    setMfaSuccess(null);
    void refreshMfaFactors();
  }, [isOpen, fund, profile?.fullName, profile?.phone, refreshMfaFactors]);

  if (!isOpen) return null;

  const canEditOwnPhone = profile?.role === 'admin';

  const handleProfileSave = async () => {
    setProfileError(null);
    setProfileSuccess(false);
    const trimmedName = profileFullName.trim();
    if (trimmedName.length < FIELD_LIMITS.FULL_NAME_MIN) {
      setProfileError('يرجى إدخال الاسم الكامل (حرفين على الأقل).');
      return;
    }
    if (canEditOwnPhone && !isProfilePhoneValid) {
      setProfileError('يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).');
      return;
    }
    setSavingProfile(true);
    try {
      await updateOwnProfile({
        fullName: trimmedName,
        ...(canEditOwnPhone ? { phone: normalizedProfilePhone } : {}),
      });
      setProfileSuccess(true);
      if (onProfileUpdated) {
        await onProfileUpdated();
      }
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'تعذّر تحديث بيانات الحساب.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditFundSettings) return;
    setError(null);
    if (!fundName.trim()) {
      setError('يرجى إدخال اسم الصندوق.');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        fundName: fundName.trim(),
        reminderTemplate: reminderTemplate.trim() || DEFAULT_REMINDER_TEMPLATE,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ الإعدادات.');
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordUpdate = async () => {
    setPasswordError(null);
    setPasswordSuccess(false);
    if (!currentPassword) {
      setPasswordError('يرجى إدخال كلمة المرور الحالية للتأكيد.');
      return;
    }
    const strength = checkStrongPassword(newPassword);
    if (!strength.isValid) {
      setPasswordError(strength.errorMessage || 'كلمة المرور الجديدة لا تستوفي شروط القوة.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('كلمتا المرور الجديدتان غير متطابقتين.');
      return;
    }

    setChangingPassword(true);
    try {
      await changeOwnPasswordVerified({
        currentPassword,
        newPassword,
        user: authUser,
        profile,
      });
      setPasswordSuccess(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err) {
      setPasswordError(mapAuthErrorToArabic(err).message);
    } finally {
      setChangingPassword(false);
    }
  };

  const handleStartMfaEnroll = async () => {
    setMfaError(null);
    setMfaSuccess(null);
    setMfaBusy(true);
    try {
      const enrolled = await enrollTotpFactor('صندوق العائلة');
      setMfaEnrollment(enrolled);
      setMfaVerifyCode('');
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : 'تعذّر بدء تفعيل المصادقة الثنائية.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleVerifyMfaEnroll = async () => {
    if (!mfaEnrollment) return;
    setMfaError(null);
    setMfaBusy(true);
    try {
      await verifyTotpCode(mfaEnrollment.factorId, mfaVerifyCode);
      setMfaEnrollment(null);
      setMfaVerifyCode('');
      setMfaSuccess('تم تفعيل المصادقة الثنائية عبر تطبيق المصادقة بنجاح.');
      await refreshMfaFactors();
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : 'رمز التحقق غير صحيح.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleUnenrollMfa = async (factorId: string) => {
    setMfaError(null);
    setMfaSuccess(null);
    setMfaBusy(true);
    try {
      await unenrollTotpFactor(factorId);
      setMfaSuccess('تم إلغاء تفعيل تطبيق المصادقة بنجاح.');
      await refreshMfaFactors();
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : 'تعذّر إلغاء المصادقة الثنائية.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleCopySecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving && !changingPassword && !mfaBusy) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />

        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id="settings-modal-title" className="text-lg font-bold font-display text-slate-900">
            إعدادات الصندوق والحساب
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving || changingPassword || mfaBusy}
            aria-label="إغلاق"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
              {error}
            </div>
          )}

          <div className="bg-slate-50 border border-slate-200 rounded-xl divide-y divide-slate-200 text-sm">
            <div className="flex items-center justify-between py-3 px-4">
              <span className="text-slate-600">الاسم</span>
              <span className="font-semibold text-slate-900">
                {profile?.fullName || username}
              </span>
            </div>
            <div className="flex items-center justify-between py-3 px-4">
              <span className="text-slate-600">رقم الجوال / المعرّف</span>
              <span className="font-mono font-semibold text-slate-900" dir="ltr">
                {profile?.phone || username}
              </span>
            </div>
            <div className="flex items-center justify-between py-3 px-4">
              <span className="text-slate-600">مستوى الصلاحية</span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-teal-800">
                <Shield className="w-3.5 h-3.5" />
                <span>
                  {profile
                    ? formatRoleDisplayLabel(profile.role, profile.supervisorScope)
                    : ROLE_LABELS.viewer}
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between py-3 px-4">
              <span className="text-slate-600">حالة الحساب</span>
              <span className="font-semibold text-emerald-700">
                {profile ? ACCOUNT_STATUS_LABELS[profile.accountStatus] : ACCOUNT_STATUS_LABELS.approved}
              </span>
            </div>
            <div className="flex items-center justify-between py-3 px-4">
              <span className="text-slate-600">العملة المعتمدة</span>
              <span className="font-semibold text-slate-900">{FIXED_CURRENCY_LABEL}</span>
            </div>
          </div>

          {/* Edit Own Account Details (Full Name & Bahrain Phone) */}
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => {
                setShowProfileForm((v) => !v);
                setProfileError(null);
                setProfileSuccess(false);
              }}
              className="inline-flex items-center gap-2 text-sm font-semibold text-teal-800 hover:text-teal-900 cursor-pointer"
            >
              <Edit3 className="w-4 h-4" />
              <span>
                {showProfileForm
                  ? 'إخفاء تعديل البيانات الشخصية'
                  : canEditOwnPhone
                    ? 'تعديل الاسم ورقم الجوال الشخصي'
                    : 'تعديل الاسم الكامل'}
              </span>
            </button>

            {showProfileForm && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                {profileError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {profileError}
                  </p>
                )}
                {profileSuccess && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                    <Check className="w-4 h-4 shrink-0" />
                    <span>
                      {canEditOwnPhone
                        ? 'تم تحديث بياناتك الشخصية ورقم الدخول بنجاح.'
                        : 'تم تحديث الاسم الكامل بنجاح.'}
                    </span>
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      الاسم الكامل
                    </label>
                    <input
                      type="text"
                      minLength={FIELD_LIMITS.FULL_NAME_MIN}
                      maxLength={FIELD_LIMITS.FULL_NAME_MAX}
                      value={profileFullName}
                      onChange={(e) => setProfileFullName(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      رقم الجوال البحريني (+973)
                    </label>
                    <input
                      type="tel"
                      value={profilePhone}
                      disabled={!canEditOwnPhone}
                      onChange={(e) => setProfilePhone(e.target.value)}
                      placeholder="33123456"
                      dir="ltr"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 disabled:text-slate-500 text-sm font-mono text-left"
                    />
                  </div>
                </div>
                {!canEditOwnPhone ? (
                  <p className="text-[11px] text-slate-500">
                    لحماية الحسابات وسجلات العائلة، يتم تعديل رقم الجوال من قِبل مدير النظام فقط.
                  </p>
                ) : (
                  normalizedProfilePhone && (
                    <p className="text-[11px] text-slate-500">
                      {isProfilePhoneValid ? (
                        <span className="text-teal-700">
                          رقم الدخول الجديد:{' '}
                          <span className="font-mono font-semibold" dir="ltr">
                            {normalizedProfilePhone}
                          </span>
                        </span>
                      ) : (
                        <span className="text-amber-700">يرجى إدخال 8 أرقام بحرينية صحيحة.</span>
                      )}
                    </p>
                  )
                )}
                <button
                  type="button"
                  disabled={savingProfile}
                  onClick={() => void handleProfileSave()}
                  className="h-10 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {savingProfile ? 'جارٍ الحفظ...' : 'حفظ البيانات الشخصية'}
                </button>
              </div>
            )}
          </div>

          {!canEditFundSettings && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
              صلاحيتك الحالية (
              {profile
                ? formatRoleDisplayLabel(profile.role, profile.supervisorScope)
                : ROLE_LABELS.viewer}
              ) لا تسمح
              بتعديل اسم الصندوق أو قالب التذكير، ولكن يمكنك تحديث بياناتك الشخصية وتغيير كلمة
              مرورك وتفعيل المصادقة الثنائية.
            </div>
          )}

          <div>
            <label htmlFor="fund-name" className="block text-sm font-medium text-slate-700 mb-1.5">
              اسم الصندوق العائلي
            </label>
            <input
              id="fund-name"
              type="text"
              required
              disabled={!canEditFundSettings}
              maxLength={FIELD_LIMITS.FUND_NAME_MAX}
              value={fundName}
              onChange={(e) => setFundName(e.target.value)}
              placeholder="مثال: صندوق عائلة آل محمد"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="reminder-template" className="text-sm font-medium text-slate-700">
                قالب رسالة التذكير عبر واتساب
              </label>
              {canEditFundSettings && (
                <button
                  type="button"
                  onClick={() => setReminderTemplate(DEFAULT_REMINDER_TEMPLATE)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>استعادة الافتراضي</span>
                </button>
              )}
            </div>
            <textarea
              id="reminder-template"
              rows={4}
              required
              disabled={!canEditFundSettings}
              maxLength={FIELD_LIMITS.REMINDER_TEMPLATE_MAX}
              value={reminderTemplate}
              onChange={(e) => setReminderTemplate(e.target.value)}
              className="w-full p-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
            {canEditFundSettings && (
              <div className="mt-2">
                <span className="block text-xs text-slate-500 mb-1.5">
                  اضغط على أي متغير لإدراجه تلقائياً داخل نص الرسالة:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {TEMPLATE_TOKENS.map((token) => (
                    <button
                      key={token}
                      type="button"
                      onClick={() =>
                        setReminderTemplate((prev) =>
                          `${prev}${prev.endsWith(' ') || prev.endsWith('\n') || !prev ? '' : ' '}${token}`.slice(
                            0,
                            FIELD_LIMITS.REMINDER_TEMPLATE_MAX
                          )
                        )
                      }
                      className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors cursor-pointer"
                    >
                      {token}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Secure Change Password Section (All Users) */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <button
              type="button"
              onClick={() => {
                setShowPasswordForm((v) => !v);
                setPasswordError(null);
                setPasswordSuccess(false);
              }}
              className="inline-flex items-center gap-2 text-sm font-semibold text-teal-800 hover:text-teal-900 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{showPasswordForm ? 'إخفاء تغيير كلمة المرور' : 'تغيير كلمة المرور'}</span>
            </button>

            {showPasswordForm && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                {passwordError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {passwordError}
                  </p>
                )}
                {passwordSuccess && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                    <Check className="w-4 h-4 shrink-0" />
                    <span>تم تحديث كلمة المرور بنجاح.</span>
                  </p>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    كلمة المرور الحالية
                  </label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    dir="ltr"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-left"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      كلمة المرور الجديدة ({FIELD_LIMITS.PASSWORD_MIN} خانات على الأقل — أرقام أو حروف)
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      minLength={FIELD_LIMITS.PASSWORD_MIN}
                      maxLength={FIELD_LIMITS.PASSWORD_MAX}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      dir="ltr"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-left"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      تأكيد الجديدة
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      dir="ltr"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-left"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handlePasswordUpdate()}
                  disabled={changingPassword}
                  className="h-10 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {changingPassword ? 'جارٍ التحديث...' : 'تحديث كلمة المرور'}
                </button>
              </div>
            )}
          </div>

          {/* Optional Free Authenticator App TOTP MFA (Zero SMS Charges) */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-teal-700" />
                <span className="text-sm font-semibold text-slate-900">
                  المصادقة الثنائية (تطبيق المصادقة — مجاني)
                </span>
              </div>
              <span
                className={`text-xs font-semibold ${
                  totpFactors.length > 0 ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {loadingMfa ? '...' : totpFactors.length > 0 ? 'مفعّلة' : 'اختيارية'}
              </span>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              أضف طبقة حماية إضافية باستخدام Google Authenticator أو Microsoft Authenticator أو
              Apple Passwords بدون أي رسوم رسائل SMS.
            </p>

            {mfaError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {mfaError}
              </p>
            )}
            {mfaSuccess && (
              <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{mfaSuccess}</span>
              </p>
            )}

            {totpFactors.length > 0 ? (
              <div className="space-y-2">
                {totpFactors.map((factor) => (
                  <div
                    key={factor.id}
                    className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="text-xs">
                      <div className="font-semibold text-emerald-950">{factor.friendlyName}</div>
                      <div className="text-emerald-800 mt-0.5">حماية TOTP نشطة عند تسجيل الدخول</div>
                    </div>
                    <button
                      type="button"
                      disabled={mfaBusy}
                      onClick={() => void handleUnenrollMfa(factor.id)}
                      className="h-8 px-3 bg-white border border-red-200 hover:bg-red-50 text-red-700 text-xs font-medium rounded-lg inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>إيقاف</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : mfaEnrollment ? (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <p className="text-xs text-slate-700 leading-relaxed">
                  1. امسح رمز QR التالي باستخدام تطبيق المصادقة على جوالك (أو انسخ المفتاح السري):
                </p>
                {mfaEnrollment.qrCode && (
                  <div className="flex justify-center bg-white border border-slate-200 rounded-xl p-3">
                    <img
                      src={mfaEnrollment.qrCode}
                      alt="رمز QR لتطبيق المصادقة"
                      className="w-40 h-40"
                    />
                  </div>
                )}
                <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-slate-800 break-all" dir="ltr">
                    {mfaEnrollment.secret}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySecret(mfaEnrollment.secret)}
                    className="h-8 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-md inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSecret ? 'نُسخ' : 'نسخ'}</span>
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    2. أدخل الرمز المكوّن من 6 أرقام من التطبيق للتأكيد:
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={mfaVerifyCode}
                      onChange={(e) => setMfaVerifyCode(e.target.value)}
                      placeholder="000000"
                      dir="ltr"
                      className="flex-1 h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tracking-[0.25em] text-center"
                    />
                    <button
                      type="button"
                      disabled={mfaBusy}
                      onClick={() => void handleVerifyMfaEnroll()}
                      className="h-10 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      {mfaBusy ? 'جارٍ التحقق...' : 'تأكيد وتفعيل'}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setMfaEnrollment(null)}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  إلغاء الإعداد
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={mfaBusy}
                onClick={() => void handleStartMfaEnroll()}
                className="h-10 px-4 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{mfaBusy ? 'جارٍ التجهيز...' : 'تفعيل تطبيق المصادقة (TOTP)'}</span>
              </button>
            )}
          </div>

          {/* Administrator Account Recovery Guidance (Admins Only) */}
          {profile?.role === 'admin' && (
            <div className="pt-4 border-t border-slate-200">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-xs text-slate-600 leading-relaxed">
                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-teal-700" />
                  <span>إجراء استعادة حساب مدير النظام الآمن</span>
                </div>
                <p>
                  يمنع النظام حذف أو تعليق آخر مدير نشط تلقائياً. ولضمان استمرارية الوصول، يُنصح
                  بتعيين مدير احتياطي ثانٍ موثوق من تبويب <strong>الإدارة والسجل</strong>.
                </p>
                <p>
                  في حال فقدان كلمة مرور المدير الوحيد، يمكن لصاحب مشروع Supabase إعادة تعيين كلمة
                  المرور مباشرة من <strong>Supabase Dashboard &rarr; Authentication &rarr; Users</strong>{' '}
                  (راجع دليل الاستعادة في <code className="font-mono">README.md</code>).
                </p>
              </div>
            </div>
          )}

          <div className="pt-2 flex items-center gap-3 sticky bottom-0 bg-white pb-safe">
            {canEditFundSettings && (
              <button
                type="submit"
                disabled={saving}
                className="flex-1 h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className={`${canEditFundSettings ? 'px-5' : 'flex-1'} h-12 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-xl transition-colors cursor-pointer`}
            >
              إغلاق
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
