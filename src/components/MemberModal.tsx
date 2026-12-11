import React, { useEffect, useMemo, useState } from 'react';
import { KeyRound, ShieldCheck, Trash2, X } from 'lucide-react';
import { adminCreateUser, adminListUsers, adminUpdateUser } from '../supabase';
import { FamilyMember, FIELD_LIMITS, SupervisorScope, UserProfile, UserRole } from '../types';
import {
  BEREAVEMENT_FUND_NAME,
  checkStrongPassword,
  computeBereavementSplit,
  formatAmount,
  getCurrentMonthKey,
  isValidBahrainPhone,
  normalizeBahrainPhone,
  normalizePhoneInput,
  sanitizePhoneForWhatsApp,
} from '../utils/format';
import {
  ALL_SUPERVISOR_SCOPES,
  ALL_USER_ROLES,
  normalizeSupervisorScope,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  SUPERVISOR_SCOPE_DESCRIPTIONS,
  SUPERVISOR_SCOPE_LABELS,
} from '../utils/permissions';
import type { ManagementRoleKey } from './ManagementEnrollmentBanner';

export interface MemberSavePayload {
  name: string;
  phone: string;
  relation: string;
  monthlyAmount: number;
  startMonth: string;
  isActive: boolean;
}

interface MemberModalProps {
  isOpen: boolean;
  member: FamilyMember | null;
  currency: string;
  canManageUsers?: boolean;
  currentProfileId?: string | null;
  knownManagementRole?: ManagementRoleKey | null;
  onClose: () => void;
  onSave: (data: MemberSavePayload) => Promise<FamilyMember>;
  onRoleOrAccountMutated?: (message?: string) => Promise<void>;
  onDelete?: (member: FamilyMember) => Promise<void>;
}

const AMOUNT_PRESETS = [5, 10, 15, 20, 25, 30];

function generateQuickTempPassword(): string {
  const digits = '23456789';
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const pool = letters + digits;
  const randomBytes = new Uint32Array(8);
  window.crypto.getRandomValues(randomBytes);
  return Array.from(randomBytes, (n) => pool[n % pool.length]).join('');
}

export const MemberModal: React.FC<MemberModalProps> = ({
  isOpen,
  member,
  currency,
  canManageUsers = false,
  currentProfileId = null,
  knownManagementRole = null,
  onClose,
  onSave,
  onRoleOrAccountMutated,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relation, setRelation] = useState('');
  const [monthlyAmount, setMonthlyAmount] = useState('');
  const [startMonth, setStartMonth] = useState(getCurrentMonthKey());
  const [isActive, setIsActive] = useState(true);

  // User Role & Account Linking state (for System Admin)
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [selectedRole, setSelectedRole] = useState<'none' | UserRole>('none');
  const [selectedSupervisorScope, setSelectedSupervisorScope] = useState<SupervisorScope>('both');
  const [accountLinkMode, setAccountLinkMode] = useState<'create' | 'existing'>('create');
  const [selectedExistingUserId, setSelectedExistingUserId] = useState('');
  const [newAccountPassword, setNewAccountPassword] = useState('');

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setConfirmDelete(false);
    setSelectedExistingUserId('');
    setNewAccountPassword('');
    setAccountLinkMode('create');

    if (member) {
      setName(member.name);
      setPhone(member.phone);
      setRelation(member.relation);
      setMonthlyAmount(String(member.monthlyAmount));
      setStartMonth(member.startMonth);
      setIsActive(member.isActive);
    } else {
      setName('');
      setPhone('');
      setRelation('');
      setMonthlyAmount('');
      setStartMonth(getCurrentMonthKey());
      setIsActive(true);
      setSelectedRole('none');
      setSelectedSupervisorScope('both');
    }
  }, [isOpen, member]);

  useEffect(() => {
    if (!isOpen || !canManageUsers) {
      setAllUsers([]);
      return;
    }
    let active = true;
    setLoadingUsers(true);
    adminListUsers()
      .then((list) => {
        if (!active) return;
        setAllUsers(list);
      })
      .catch(() => {
        if (!active) return;
        setAllUsers([]);
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, canManageUsers]);

  // Identify any existing UserProfile linked to this member (by linkedMemberId first, then exact phone match if unlinked)
  const matchedUser = useMemo(() => {
    if (!member || allUsers.length === 0) return null;
    const byLink = allUsers.find((u) => u.linkedMemberId === member.id);
    if (byLink) return byLink;

    const memberDigits = sanitizePhoneForWhatsApp(member.phone);
    if (memberDigits.length >= 7) {
      return (
        allUsers.find(
          (u) => !u.linkedMemberId && sanitizePhoneForWhatsApp(u.phone) === memberDigits
        ) || null
      );
    }
    return null;
  }, [member, allUsers]);

  const unlinkedUsers = useMemo(
    () =>
      allUsers.filter(
        (u) => !u.linkedMemberId || (member && u.linkedMemberId === member.id)
      ),
    [allUsers, member]
  );

  const activeAdminsCount = useMemo(
    () =>
      allUsers.filter((u) => u.role === 'admin' && u.accountStatus === 'approved' && u.isActive)
        .length,
    [allUsers]
  );

  useEffect(() => {
    if (!isOpen || !canManageUsers) return;
    if (matchedUser) {
      setSelectedRole(matchedUser.role);
      setSelectedSupervisorScope(normalizeSupervisorScope(matchedUser.supervisorScope));
    } else {
      setSelectedRole('none');
      setSelectedSupervisorScope('both');
    }
  }, [isOpen, canManageUsers, matchedUser]);

  if (!isOpen) return null;

  const isEditingSelfAccount = Boolean(matchedUser && matchedUser.id === currentProfileId);
  const isEditingLastActiveAdmin = Boolean(
    matchedUser &&
      matchedUser.role === 'admin' &&
      matchedUser.accountStatus === 'approved' &&
      matchedUser.isActive &&
      activeAdminsCount <= 1
  );
  const roleSelectDisabled = isEditingSelfAccount || isEditingLastActiveAdmin;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('يرجى إدخال اسم الفرد.');
      return;
    }
    const parsedAmount = Number(monthlyAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || parsedAmount > FIELD_LIMITS.AMOUNT_MAX) {
      setError('يرجى إدخال مبلغ شهري صحيح.');
      return;
    }

    const normalizedPhone = normalizePhoneInput(phone);
    const bahrainPhone = normalizeBahrainPhone(normalizedPhone);

    // Pre-validate role / account action before mutating family_members so we don't partially fail
    const wantsUnmatchedRoleAssignment =
      canManageUsers && !matchedUser && selectedRole !== 'none';

    if (wantsUnmatchedRoleAssignment) {
      if (accountLinkMode === 'existing') {
        if (!selectedExistingUserId) {
          setError('يرجى اختيار الحساب المراد ربطه بهذا الفرد لتعيين دوره، أو اختر إنشاء حساب جديد.');
          return;
        }
      } else {
        if (!isValidBahrainPhone(bahrainPhone)) {
          setError(
            'لإنشاء حساب دخول وتعيين دور لهذا الفرد، يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: +97333123456).'
          );
          return;
        }
        const pwCheck = checkStrongPassword(newAccountPassword);
        if (!pwCheck.isValid) {
          setError(
            pwCheck.errorMessage || 'يرجى إدخال أو توليد كلمة مرور مؤقتة (6 خانات على الأقل).'
          );
          return;
        }
      }
    }

    // Keep relation label clean if it was previously an auto-generated role label and role changed
    let effectiveRelation = relation.trim();
    if (
      canManageUsers &&
      selectedRole !== 'none' &&
      (effectiveRelation === 'مدير النظام' || effectiveRelation === 'مشرف الصندوق')
    ) {
      if (selectedRole === 'admin') effectiveRelation = 'مدير النظام';
      else if (selectedRole === 'supervisor') effectiveRelation = 'مشرف الصندوق';
    }

    setSaving(true);
    try {
      const savedMember = await onSave({
        name: trimmedName,
        phone: normalizedPhone,
        relation: effectiveRelation,
        monthlyAmount: parsedAmount,
        startMonth,
        isActive,
      });

      // Synchronize user role, supervisor scope & linked_member_id when admin modified role or linked/created an account
      if (canManageUsers) {
        if (matchedUser && selectedRole !== 'none') {
          const effectiveRole = roleSelectDisabled ? matchedUser.role : selectedRole;
          const needsRoleUpdate = matchedUser.role !== effectiveRole;
          const needsScopeUpdate =
            effectiveRole === 'supervisor' &&
            normalizeSupervisorScope(matchedUser.supervisorScope) !== selectedSupervisorScope;
          const needsLinkUpdate = matchedUser.linkedMemberId !== savedMember.id;
          if (needsRoleUpdate || needsScopeUpdate || needsLinkUpdate) {
            await adminUpdateUser({
              userId: matchedUser.id,
              role: effectiveRole,
              ...(effectiveRole === 'supervisor'
                ? { supervisorScope: selectedSupervisorScope }
                : {}),
              accountStatus: matchedUser.accountStatus,
              fullName: matchedUser.fullName || trimmedName,
              phone: matchedUser.phone,
              linkedMemberId: savedMember.id,
              statusReason: matchedUser.statusReason,
              monthlyAmount: parsedAmount,
            });
            if (onRoleOrAccountMutated) {
              const scopeText =
                effectiveRole === 'supervisor'
                  ? ` (${SUPERVISOR_SCOPE_LABELS[selectedSupervisorScope]})`
                  : '';
              await onRoleOrAccountMutated(
                needsRoleUpdate || needsScopeUpdate
                  ? `تم تحديث بيانات ${trimmedName} وتعيين دوره إلى «${ROLE_LABELS[effectiveRole]}${scopeText}».`
                  : undefined
              );
            }
          }
        } else if (wantsUnmatchedRoleAssignment) {
          if (accountLinkMode === 'existing' && selectedExistingUserId) {
            const targetUser = allUsers.find((u) => u.id === selectedExistingUserId);
            if (targetUser) {
              await adminUpdateUser({
                userId: targetUser.id,
                role: selectedRole,
                ...(selectedRole === 'supervisor'
                  ? { supervisorScope: selectedSupervisorScope }
                  : {}),
                accountStatus: targetUser.accountStatus,
                fullName: targetUser.fullName || trimmedName,
                phone: targetUser.phone,
                linkedMemberId: savedMember.id,
                statusReason: targetUser.statusReason,
                monthlyAmount: parsedAmount,
              });
              if (onRoleOrAccountMutated) {
                const scopeText =
                  selectedRole === 'supervisor'
                    ? ` (${SUPERVISOR_SCOPE_LABELS[selectedSupervisorScope]})`
                    : '';
                await onRoleOrAccountMutated(
                  `تم ربط ${trimmedName} بالحساب وتعيين دوره إلى «${ROLE_LABELS[selectedRole]}${scopeText}».`
                );
              }
            }
          } else if (accountLinkMode === 'create') {
            await adminCreateUser({
              fullName: trimmedName,
              phone: bahrainPhone,
              password: newAccountPassword,
              role: selectedRole,
              ...(selectedRole === 'supervisor'
                ? { supervisorScope: selectedSupervisorScope }
                : {}),
              linkedMemberId: savedMember.id,
              mustChangePassword: true,
            });
            if (onRoleOrAccountMutated) {
              const scopeText =
                selectedRole === 'supervisor'
                  ? ` (${SUPERVISOR_SCOPE_LABELS[selectedSupervisorScope]})`
                  : '';
              await onRoleOrAccountMutated(
                `تم إنشاء حساب دخول لـ ${trimmedName} بدور «${ROLE_LABELS[selectedRole]}${scopeText}» وربطه بسجله.`
              );
            }
          }
        }
      }

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء الحفظ.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!member || !onDelete) return;
    setSaving(true);
    setError(null);
    try {
      await onDelete(member);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حذف الفرد.');
    } finally {
      setSaving(false);
    }
  };

  const readOnlyRoleLabel =
    knownManagementRole === 'admin'
      ? ROLE_LABELS.admin
      : knownManagementRole === 'supervisor'
        ? ROLE_LABELS.supervisor
        : 'عضو عائلة / مشترك';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-modal-title"
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />

        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id="member-modal-title" className="text-lg font-bold font-display text-slate-900">
            {member ? 'تعديل بيانات الفرد والدور والاشتراك' : 'إضافة فرد جديد للعائلة'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="إغلاق"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {error && (
            <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="member-name" className="block text-sm font-medium text-slate-700 mb-1.5">
              اسم الفرد
            </label>
            <input
              id="member-name"
              type="text"
              required
              maxLength={FIELD_LIMITS.MEMBER_NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: عبدالله محمد"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          {/* Scheduled Monthly Amount + Quick Presets + Start Month */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="member-amount" className="block text-sm font-semibold text-slate-800 mb-1.5">
                  المبلغ الشهري المقرر ({currency})
                </label>
                <input
                  id="member-amount"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  max={FIELD_LIMITS.AMOUNT_MAX}
                  required
                  value={monthlyAmount}
                  onChange={(e) => setMonthlyAmount(e.target.value)}
                  placeholder="20"
                  dir="ltr"
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm font-mono font-semibold tabular-nums text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              <div>
                <label htmlFor="member-start" className="block text-sm font-medium text-slate-700 mb-1.5">
                  بداية الاشتراك (شهر)
                </label>
                <input
                  id="member-start"
                  type="month"
                  required
                  value={startMonth}
                  onChange={(e) => setStartMonth(e.target.value)}
                  dir="ltr"
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 ml-1">اختيار سريع للمبلغ:</span>
              {AMOUNT_PRESETS.map((preset) => {
                const isSelected = Number(monthlyAmount) === preset && monthlyAmount.trim() !== '';
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setMonthlyAmount(String(preset))}
                    className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {preset} {currency}
                  </button>
                );
              })}
            </div>

            {monthlyAmount.trim() !== '' &&
              Number.isFinite(Number(monthlyAmount)) &&
              Number(monthlyAmount) > 0 && (() => {
                const split = computeBereavementSplit(
                  Number(monthlyAmount),
                  Number(monthlyAmount)
                );
                return (
                  <p className="text-[11px] text-teal-800 bg-teal-50/70 border border-teal-200/70 rounded-lg px-2.5 py-1.5 leading-relaxed">
                    التوزيع الشهري التلقائي:{' '}
                    <strong className="font-mono" dir="ltr">
                      {formatAmount(split.bereavementExpected, currency)}
                    </strong>{' '}
                    لـ ({BEREAVEMENT_FUND_NAME}) +{' '}
                    <strong className="font-mono" dir="ltr">
                      {formatAmount(split.netFundExpected, currency)}
                    </strong>{' '}
                    صافي الصندوق.
                  </p>
                );
              })()}

            {member && (
              <p className="text-[11px] text-slate-500 leading-relaxed">
                عند تعديل المبلغ الشهري المقرر، يُحدَّث المبلغ تلقائياً في الأشهر غير المسددة دون
                تغيير الدفعات المسددة سابقاً.
              </p>
            )}
          </div>

          {/* System Role Section */}
          <div className="bg-teal-50/50 border border-teal-200/80 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="member-system-role"
                className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                <span>الدور وصلاحية الحساب في النظام</span>
              </label>
              {loadingUsers && (
                <span className="text-[11px] text-slate-500">جارٍ التحقق من الحساب...</span>
              )}
            </div>

            {canManageUsers ? (
              <>
                <select
                  id="member-system-role"
                  value={selectedRole}
                  disabled={saving || loadingUsers || roleSelectDisabled}
                  onChange={(e) => setSelectedRole(e.target.value as 'none' | UserRole)}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                >
                  {!matchedUser && (
                    <option value="none">مشترك بالصندوق (بدون حساب دخول حالياً)</option>
                  )}
                  {ALL_USER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>

                {selectedRole !== 'none' && (
                  <p className="text-[11px] text-teal-900/80 leading-relaxed">
                    {ROLE_DESCRIPTIONS[selectedRole]}
                  </p>
                )}

                {selectedRole === 'supervisor' && (
                  <div className="bg-white border border-sky-200 rounded-lg p-3 space-y-1.5">
                    <label
                      htmlFor="member-supervisor-scope"
                      className="block text-xs font-bold text-sky-950"
                    >
                      نطاق الإشراف المخصص للصندوق
                    </label>
                    <select
                      id="member-supervisor-scope"
                      value={selectedSupervisorScope}
                      disabled={saving || loadingUsers}
                      onChange={(e) =>
                        setSelectedSupervisorScope(e.target.value as SupervisorScope)
                      }
                      className="w-full h-10 px-3 rounded-lg border border-sky-300 bg-sky-50/40 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-700"
                    >
                      {ALL_SUPERVISOR_SCOPES.map((scope) => (
                        <option key={scope} value={scope}>
                          {SUPERVISOR_SCOPE_LABELS[scope]}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-sky-900/80 leading-relaxed">
                      {SUPERVISOR_SCOPE_DESCRIPTIONS[selectedSupervisorScope]}
                    </p>
                  </div>
                )}

                {matchedUser ? (
                  <div className="text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-1 pt-0.5">
                    <span>
                      الحساب المرتبط:{' '}
                      <strong className="font-mono text-slate-800" dir="ltr">
                        {matchedUser.phone || matchedUser.username}
                      </strong>
                      {!matchedUser.linkedMemberId ? ' (سيتم ربطه تلقائياً عند الحفظ)' : ''}
                    </span>
                    {roleSelectDisabled && (
                      <span className="text-amber-700 font-medium">
                        لا يمكن تخفيض صلاحية حسابك الشخصي أو آخر مدير نظام نشط
                      </span>
                    )}
                  </div>
                ) : (
                  selectedRole !== 'none' && (
                    <div className="pt-2 border-t border-teal-200/70 space-y-2.5">
                      {unlinkedUsers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => setAccountLinkMode('create')}
                            className={`px-2.5 py-1 rounded-md font-medium border cursor-pointer ${
                              accountLinkMode === 'create'
                                ? 'bg-teal-700 text-white border-teal-700'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            إنشاء حساب دخول جديد للفرد
                          </button>
                          <button
                            type="button"
                            onClick={() => setAccountLinkMode('existing')}
                            className={`px-2.5 py-1 rounded-md font-medium border cursor-pointer ${
                              accountLinkMode === 'existing'
                                ? 'bg-teal-700 text-white border-teal-700'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            ربط بحساب مستخدم مسجل
                          </button>
                        </div>
                      )}

                      {accountLinkMode === 'existing' && unlinkedUsers.length > 0 ? (
                        <select
                          value={selectedExistingUserId}
                          onChange={(e) => setSelectedExistingUserId(e.target.value)}
                          className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                        >
                          <option value="">اختر الحساب المراد ربطه وتعيين دوره...</option>
                          {unlinkedUsers.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName || u.username} ({u.phone || u.username} ·{' '}
                              {ROLE_LABELS[u.role]})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700">
                            كلمة مرور مؤقتة لإنشاء حساب الدخول (برقم الجوال أدناه)
                          </label>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              minLength={FIELD_LIMITS.PASSWORD_MIN}
                              maxLength={FIELD_LIMITS.PASSWORD_MAX}
                              value={newAccountPassword}
                              onChange={(e) => setNewAccountPassword(e.target.value)}
                              placeholder="6 خانات على الأقل (أرقام أو حروف)"
                              dir="ltr"
                              className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => setNewAccountPassword(generateQuickTempPassword())}
                              className="h-10 px-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>توليد</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                )}
              </>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="h-10 px-3 rounded-lg border border-slate-200 bg-white/80 flex items-center text-xs font-semibold text-slate-800">
                  {readOnlyRoleLabel}
                </div>
                <p className="text-[11px] text-slate-500">
                  تعديل صلاحية الدور متاح لمدير النظام فقط، بينما يمكنك تعديل المبلغ الشهري المقرر
                  وبقية البيانات.
                </p>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="member-phone" className="block text-sm font-medium text-slate-700 mb-1.5">
              رقم الواتساب / الجوال (مع رمز الدولة)
            </label>
            <input
              id="member-phone"
              type="tel"
              maxLength={FIELD_LIMITS.PHONE_MAX}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+97333123456"
              dir="ltr"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
            <p className="text-xs text-slate-500 mt-1">
              أضف رمز الدولة (مثل +973 للبحرين) لتوجيه التذكيرات والتقارير الشخصية مباشرة للواتساب.
            </p>
          </div>

          <div>
            <label htmlFor="member-relation" className="block text-sm font-medium text-slate-700 mb-1.5">
              صلة القرابة أو الصفة (اختياري)
            </label>
            <input
              id="member-relation"
              type="text"
              maxLength={FIELD_LIMITS.RELATION_MAX}
              value={relation}
              onChange={(e) => setRelation(e.target.value)}
              placeholder="مثال: الأخ الأكبر، الوالد، ابن العم"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          {member && (
            <div className="pt-2 flex items-center justify-between border-t border-slate-100">
              <div>
                <p className="text-sm font-medium text-slate-900">حالة الاشتراك الشهري</p>
                <p className="text-xs text-slate-500">
                  إيقاف الفرد مؤقتاً يحفظ سجله السابق دون مطالبته بالأشهر القادمة.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isActive}
                onClick={() => setIsActive((v) => !v)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
                  isActive
                    ? 'bg-teal-50 border-teal-200 text-teal-800'
                    : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                {isActive ? 'نشط' : 'موقوف مؤقتاً'}
              </button>
            </div>
          )}

          {member && onDelete && (
            <div className="pt-3 border-t border-slate-200">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-2 text-sm text-red-700 hover:text-red-800 font-medium py-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>حذف الفرد وجميع سجلاته</span>
                </button>
              ) : (
                <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-3">
                  <p className="text-sm text-red-800">
                    هل أنت متأكد من حذف <strong>{member.name}</strong>؟ سيتم حذف جميع سجلات دفعاته بشكل نهائي.
                  </p>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={saving}
                      className="px-4 py-2 bg-red-700 hover:bg-red-800 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer min-h-[40px]"
                    >
                      تأكيد الحذف النهائي
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={saving}
                      className="px-4 py-2 bg-white border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors cursor-pointer min-h-[40px]"
                    >
                      تراجع
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pt-3 flex items-center gap-3 sticky bottom-0 bg-white pb-safe">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
            >
              {saving ? 'جارٍ الحفظ...' : member ? 'حفظ التعديلات' : 'إضافة الفرد'}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="h-12 px-5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-xl transition-colors cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
