import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Edit3,
  KeyRound,
  LogOut,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import {
  adminCreateUser,
  adminDeleteUser,
  adminListRecoveryRequests,
  adminListUsers,
  adminResolveRecoveryRequest,
  adminRevokeUserSessions,
  adminUpdateUser,
} from '../supabase';
import {
  AccountStatus,
  ActivityLogEntry,
  FamilyMember,
  FIELD_LIMITS,
  FIXED_CURRENCY,
  PasswordRecoveryRequest,
  SupervisorScope,
  UserProfile,
  UserRole,
} from '../types';
import {
  checkStrongPassword,
  formatAmount,
  isValidBahrainPhone,
  normalizeBahrainPhone,
} from '../utils/format';
import {
  ACCOUNT_STATUS_LABELS,
  ALL_ACCOUNT_STATUSES,
  ALL_SUPERVISOR_SCOPES,
  ALL_USER_ROLES,
  normalizeSupervisorScope,
  ROLE_LABELS,
  SUPERVISOR_SCOPE_DESCRIPTIONS,
  SUPERVISOR_SCOPE_LABELS,
} from '../utils/permissions';
import { RolePermissionsMatrix } from './RolePermissionsMatrix';

interface AdminUserManagementProps {
  members: FamilyMember[];
  activityLogs: ActivityLogEntry[];
  currentProfile: UserProfile | null;
  onDataMutated: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const ACCOUNT_STATUS_BADGE: Record<AccountStatus, string> = {
  approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  rejected: 'bg-red-50 text-red-800 border-red-200',
  suspended: 'bg-orange-50 text-orange-800 border-orange-200',
  deactivated: 'bg-slate-100 text-slate-700 border-slate-300',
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

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminUserManagement: React.FC<AdminUserManagementProps> = ({
  members,
  activityLogs,
  currentProfile,
  onDataMutated,
  onNotify,
}) => {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [recoveryRequests, setRecoveryRequests] = useState<PasswordRecoveryRequest[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AccountStatus>('all');

  // Create user form & admin-only role permissions guide
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showRolePermissions, setShowRolePermissions] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('member');
  const [newSupervisorScope, setNewSupervisorScope] = useState<SupervisorScope>('both');
  const [newLinkedMemberId, setNewLinkedMemberId] = useState('');
  const [newAutoEnrollSubscriber, setNewAutoEnrollSubscriber] = useState(true);
  const [newSubscriberAmount, setNewSubscriberAmount] = useState('10');
  const [newMustChangePassword, setNewMustChangePassword] = useState(true);
  const [creatingUser, setCreatingUser] = useState(false);

  // Pending approvals state
  const [approvalRoles, setApprovalRoles] = useState<Record<string, UserRole>>({});
  const [approvalScopes, setApprovalScopes] = useState<Record<string, SupervisorScope>>({});
  const [approvalMembers, setApprovalMembers] = useState<Record<string, string>>({});
  const [rejectReasonMap, setRejectReasonMap] = useState<Record<string, string>>({});
  const [actingUserId, setActingUserId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  // Edit user details (name, phone, role, supervisor scope, linked member, scheduled monthly amount)
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('member');
  const [editSupervisorScope, setEditSupervisorScope] = useState<SupervisorScope>('both');
  const [editLinkedMemberId, setEditLinkedMemberId] = useState('');
  const [editMonthlyAmount, setEditMonthlyAmount] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Reset / Temporary password panel
  const [resetTargetUser, setResetTargetUser] = useState<UserProfile | null>(null);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resettingPassword, setResettingPassword] = useState(false);

  // One-time temporary password banner (shown once, never stored in plaintext)
  const [issuedTempPassword, setIssuedTempPassword] = useState<{
    label: string;
    phone: string;
    password: string;
  } | null>(null);
  const [copiedTempPassword, setCopiedTempPassword] = useState(false);

  // Recovery requests state
  const [recoveryCodes, setRecoveryCodes] = useState<Record<string, string>>({});
  const [recoveryNotes, setRecoveryNotes] = useState<Record<string, string>>({});
  const [recoveryCustomPw, setRecoveryCustomPw] = useState<Record<string, string>>({});
  const [resolvingRequestId, setResolvingRequestId] = useState<string | null>(null);

  const loadAdminSecurityData = useCallback(async () => {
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
  }, []);

  useEffect(() => {
    void loadAdminSecurityData();
  }, [loadAdminSecurityData]);

  const memberById = useMemo(() => {
    const map = new Map<string, FamilyMember>();
    members.forEach((m) => map.set(m.id, m));
    return map;
  }, [members]);

  const stats = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let inactive = 0;
    let activeAdmins = 0;
    users.forEach((u) => {
      if (u.accountStatus === 'approved' && u.isActive) {
        approved += 1;
        if (u.role === 'admin') activeAdmins += 1;
      } else if (u.accountStatus === 'pending') {
        pending += 1;
      } else {
        inactive += 1;
      }
    });
    return { total: users.length, approved, pending, inactive, activeAdmins };
  }, [users]);

  const pendingUsers = useMemo(
    () => users.filter((u) => u.accountStatus === 'pending'),
    [users]
  );

  const pendingRecoveryRequests = useMemo(
    () => recoveryRequests.filter((r) => r.status === 'pending'),
    [recoveryRequests]
  );

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter !== 'all' && u.accountStatus !== statusFilter) return false;
      if (!q) return true;
      const haystack = `${u.fullName} ${u.phone} ${u.username}`.toLowerCase();
      if (haystack.includes(q)) return true;
      if (qDigits && (u.phone.replace(/\D/g, '').includes(qDigits) || u.username.replace(/\D/g, '').includes(qDigits))) {
        return true;
      }
      return false;
    });
  }, [users, searchQuery, roleFilter, statusFilter]);

  const adminAuditLogs = useMemo(
    () => activityLogs.filter((l) => l.action === 'user_manage').slice(0, 40),
    [activityLogs]
  );

  const normalizedNewPhone = useMemo(() => normalizeBahrainPhone(newPhone), [newPhone]);
  const isNewPhoneValid = useMemo(
    () => isValidBahrainPhone(normalizedNewPhone),
    [normalizedNewPhone]
  );

  const normalizedEditPhone = useMemo(() => normalizeBahrainPhone(editPhone), [editPhone]);
  const isEditPhoneValid = useMemo(
    () => isValidBahrainPhone(normalizedEditPhone),
    [normalizedEditPhone]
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
      const shouldAutoEnroll =
        !newLinkedMemberId &&
        newAutoEnrollSubscriber &&
        (newRole === 'admin' || newRole === 'supervisor');
      await adminCreateUser({
        fullName,
        phone: normalizedNewPhone,
        password: newPassword,
        role: newRole,
        ...(newRole === 'supervisor' ? { supervisorScope: newSupervisorScope } : {}),
        linkedMemberId: newLinkedMemberId || null,
        mustChangePassword: newMustChangePassword,
        ...(shouldAutoEnroll
          ? {
              autoEnrollSubscriber: true,
              subscriberMonthlyAmount: Math.max(0, Number(newSubscriberAmount) || 0),
            }
          : {}),
      });
      if (newMustChangePassword) {
        setIssuedTempPassword({
          label: fullName,
          phone: normalizedNewPhone,
          password: newPassword,
        });
      }
      setNewFullName('');
      setNewPhone('');
      setNewPassword('');
      setNewRole('member');
      setNewSupervisorScope('both');
      setNewLinkedMemberId('');
      setNewAutoEnrollSubscriber(true);
      setNewMustChangePassword(true);
      setShowCreateForm(false);
      onNotify(
        shouldAutoEnroll
          ? 'تم إنشاء الحساب وإدراجه كعضو مشترك في جميع التقارير بنجاح.'
          : 'تم إنشاء وتفعيل حساب المستخدم بنجاح.'
      );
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
      const assignedRole = approvalRoles[target.id] || 'member';
      const assignedScope =
        assignedRole === 'supervisor' ? (approvalScopes[target.id] || 'both') : undefined;
      const linkedMemberId = approvalMembers[target.id] || target.linkedMemberId || null;
      await adminUpdateUser({
        userId: target.id,
        role: assignedRole,
        ...(assignedScope ? { supervisorScope: assignedScope } : {}),
        accountStatus: 'approved',
        fullName: target.fullName,
        phone: target.phone,
        linkedMemberId,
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
        linkedMemberId: target.linkedMemberId ?? null,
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
        ...(role === 'supervisor'
          ? { supervisorScope: normalizeSupervisorScope(target.supervisorScope) }
          : {}),
        accountStatus: target.accountStatus,
        fullName: target.fullName,
        phone: target.phone,
        linkedMemberId: target.linkedMemberId ?? null,
        statusReason: target.statusReason,
      });
      onNotify(`تم تحديث صلاحية ${target.fullName || target.username} إلى ${ROLE_LABELS[role]}.`);
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحديث الصلاحية.');
    } finally {
      setActingUserId(null);
    }
  };

  const handleUpdateSupervisorScope = async (
    target: UserProfile,
    supervisorScope: SupervisorScope
  ) => {
    setUsersError(null);
    setActingUserId(target.id);
    try {
      await adminUpdateUser({
        userId: target.id,
        role: target.role,
        supervisorScope,
        accountStatus: target.accountStatus,
        fullName: target.fullName,
        phone: target.phone,
        linkedMemberId: target.linkedMemberId ?? null,
        statusReason: target.statusReason,
      });
      onNotify(
        `تم تحديث نطاق إشراف ${target.fullName || target.username} إلى «${SUPERVISOR_SCOPE_LABELS[supervisorScope]}».`
      );
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحديث نطاق الإشراف.');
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
        ...(target.role === 'supervisor'
          ? { supervisorScope: normalizeSupervisorScope(target.supervisorScope) }
          : {}),
        accountStatus,
        fullName: target.fullName,
        phone: target.phone,
        linkedMemberId: target.linkedMemberId ?? null,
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

  const handleOpenEditUser = (target: UserProfile) => {
    setResetTargetUser(null);
    setEditingUser(target);
    setEditFullName(target.fullName || '');
    setEditPhone(target.phone || '');
    setEditRole(target.role);
    setEditSupervisorScope(normalizeSupervisorScope(target.supervisorScope));
    const currentLinkedId = target.linkedMemberId || '';
    setEditLinkedMemberId(currentLinkedId);
    const linkedMember = currentLinkedId ? memberById.get(currentLinkedId) : undefined;
    setEditMonthlyAmount(linkedMember ? String(linkedMember.monthlyAmount) : '');
    setUsersError(null);
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setUsersError(null);

    const trimmedName = editFullName.trim();
    if (trimmedName.length < FIELD_LIMITS.FULL_NAME_MIN) {
      setUsersError('يرجى إدخال اسم كامل صالح.');
      return;
    }
    if (!isEditPhoneValid) {
      setUsersError('يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).');
      return;
    }

    const trimmedAmount = editMonthlyAmount.trim();
    let parsedMonthlyAmount: number | undefined;
    if (trimmedAmount !== '') {
      const num = Number(trimmedAmount);
      if (
        !Number.isFinite(num) ||
        num < FIELD_LIMITS.AMOUNT_MIN ||
        num > FIELD_LIMITS.AMOUNT_MAX
      ) {
        setUsersError('يرجى إدخال مبلغ شهري مقرر صالح (صفر أو أكثر).');
        return;
      }
      parsedMonthlyAmount = num;
    }

    const isEditingSelf = editingUser.id === currentProfile?.id;
    const isEditingLastActiveAdmin =
      editingUser.role === 'admin' &&
      editingUser.accountStatus === 'approved' &&
      editingUser.isActive &&
      stats.activeAdmins <= 1;
    const nextRole =
      isEditingSelf || isEditingLastActiveAdmin ? editingUser.role : editRole;

    setSavingEdit(true);
    try {
      await adminUpdateUser({
        userId: editingUser.id,
        role: nextRole,
        ...(nextRole === 'supervisor' ? { supervisorScope: editSupervisorScope } : {}),
        accountStatus: editingUser.accountStatus,
        fullName: trimmedName,
        phone: normalizedEditPhone,
        linkedMemberId: editLinkedMemberId || null,
        statusReason: editingUser.statusReason,
        ...(parsedMonthlyAmount !== undefined
          ? {
              monthlyAmount: parsedMonthlyAmount,
              createSubscriberIfUnlinked: !editLinkedMemberId,
            }
          : {}),
      });
      setEditingUser(null);
      onNotify(
        nextRole === 'supervisor'
          ? `تم تحديث بيانات الفرد ونطاق الإشراف (${SUPERVISOR_SCOPE_LABELS[editSupervisorScope]}) بنجاح.`
          : 'تم تحديث بيانات الفرد والدور والمبلغ الشهري المقرر بنجاح.'
      );
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر تحديث بيانات المستخدم.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAdminResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetUser) return;
    setUsersError(null);

    const customPw = resetNewPassword.trim();
    if (customPw) {
      const strength = checkStrongPassword(customPw);
      if (!strength.isValid) {
        setUsersError(strength.errorMessage || 'كلمة المرور المؤقتة لا تستوفي شروط القوة.');
        return;
      }
    }

    setResettingPassword(true);
    try {
      const result = await adminUpdateUser({
        userId: resetTargetUser.id,
        role: resetTargetUser.role,
        ...(resetTargetUser.role === 'supervisor'
          ? { supervisorScope: normalizeSupervisorScope(resetTargetUser.supervisorScope) }
          : {}),
        accountStatus: resetTargetUser.accountStatus,
        fullName: resetTargetUser.fullName,
        phone: resetTargetUser.phone,
        linkedMemberId: resetTargetUser.linkedMemberId ?? null,
        statusReason: resetTargetUser.statusReason,
        ...(customPw ? { newPassword: customPw } : { generateTempPassword: true }),
      });
      const shownPw = result.temporaryPassword || customPw;
      if (shownPw) {
        setIssuedTempPassword({
          label: resetTargetUser.fullName || resetTargetUser.username,
          phone: resetTargetUser.phone || resetTargetUser.username,
          password: shownPw,
        });
      }
      setResetTargetUser(null);
      setResetNewPassword('');
      onNotify('تم تعيين كلمة مرور مؤقتة وسيُجبر المستخدم على تغييرها عند الدخول التالي.');
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر إعادة تعيين كلمة المرور.');
    } finally {
      setResettingPassword(false);
    }
  };

  const handleRevokeSessions = async (target: UserProfile) => {
    setUsersError(null);
    setActingUserId(target.id);
    try {
      const res = await adminRevokeUserSessions(target.id);
      onNotify(
        res.message ||
          `تم إنهاء جلسات ${target.fullName || target.username} النشطة (${res.sessionsRevoked}).`
      );
      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر إنهاء الجلسات النشطة.');
    } finally {
      setActingUserId(null);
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
    const verificationCode = (recoveryCodes[req.id] || '').trim().toUpperCase();
    const customPw = (recoveryCustomPw[req.id] || '').trim();
    if (action === 'approve' && !verificationCode) {
      setUsersError('يرجى إدخال رمز التحقق الذي أبلغك به صاحب الطلب قبل اعتماد إعادة التعيين.');
      return;
    }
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
        ...(action === 'approve' ? { verificationCode } : {}),
        resolutionNote: (recoveryNotes[req.id] || '').trim(),
        ...(action === 'approve' && customPw ? { temporaryPassword: customPw } : {}),
      });

      if (action === 'approve' && result.temporaryPassword) {
        setIssuedTempPassword({
          label: req.matchedUser?.fullName || req.submittedFullName,
          phone: result.phone || req.submittedPhone,
          password: result.temporaryPassword,
        });
        setRecoveryCodes((prev) => ({ ...prev, [req.id]: '' }));
        onNotify('تم التحقق من الرمز واعتماد طلب الاستعادة وإصدار كلمة مرور مؤقتة.');
      } else {
        onNotify('تم رفض طلب استعادة كلمة المرور.');
      }

      await loadAdminSecurityData();
      await onDataMutated();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'تعذّر معالجة طلب استعادة كلمة المرور.');
      await loadAdminSecurityData();
    } finally {
      setResolvingRequestId(null);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold font-display text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-700" />
            <span>لوحة إدارة المستخدمين والصلاحيات</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            إدارة الحسابات، اعتماد الطلبات، ضبط الأدوار الأربعة، كلمات المرور المؤقتة، وإنهاء
            الجلسات النشطة.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {currentProfile?.role === 'admin' && (
            <button
              type="button"
              onClick={() => setShowRolePermissions((v) => !v)}
              className={`h-9 px-3 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                showRolePermissions
                  ? 'bg-teal-900 text-white'
                  : 'bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{showRolePermissions ? 'إخفاء صلاحيات الأدوار' : 'صلاحيات الأدوار'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowCreateForm((v) => !v);
              setEditingUser(null);
              setResetTargetUser(null);
            }}
            className="h-9 px-3 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>{showCreateForm ? 'إغلاق النموذج' : 'إضافة مستخدم'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAdminSecurityData()}
            className="h-9 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Admin-only Role Permissions Matrix */}
      {showRolePermissions && currentProfile?.role === 'admin' && (
        <RolePermissionsMatrix currentProfile={currentProfile} users={users} />
      )}

      {/* Summary Stats Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
          <div className="text-slate-500">إجمالي الحسابات</div>
          <div className="text-lg font-bold font-mono text-slate-900 tabular-nums mt-0.5">
            {stats.total}
          </div>
        </div>
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-3.5 py-2.5">
          <div className="text-emerald-800">المعتمدون والنشطون</div>
          <div className="text-lg font-bold font-mono text-emerald-950 tabular-nums mt-0.5">
            {stats.approved}
          </div>
        </div>
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-3.5 py-2.5">
          <div className="text-amber-800">طلبات اعتماد معلّقة</div>
          <div className="text-lg font-bold font-mono text-amber-950 tabular-nums mt-0.5">
            {stats.pending}
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
          <div className="text-slate-600">موقوفون / مرفوضون</div>
          <div className="text-lg font-bold font-mono text-slate-900 tabular-nums mt-0.5">
            {stats.inactive}
          </div>
        </div>
      </div>

      {usersError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs sm:text-sm text-red-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
          <span>{usersError}</span>
        </div>
      )}

      {/* One-Time Temporary Password Banner */}
      {issuedTempPassword && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-sm font-bold text-emerald-950 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-700" />
                <span>كلمة المرور المؤقتة (تُعرض لمرة واحدة فقط)</span>
              </div>
              <p className="text-xs text-emerald-900 leading-relaxed">
                سلّم كلمة المرور التالية إلى <strong>{issuedTempPassword.label}</strong> (
                <span className="font-mono" dir="ltr">
                  {issuedTempPassword.phone}
                </span>
                ) بعد التحقق من هويته. سيُجبر النظام المستخدم على تغييرها فوراً عند تسجيل الدخول.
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

      {/* Create New User Form */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateUser}
          className="space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4"
        >
          <div className="text-xs font-bold text-slate-800">
            إنشاء حساب مستخدم جديد (يُعتمد مباشرةً برقم الجوال البحريني)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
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
            <div className="flex gap-1.5">
              <input
                type="text"
                required
                minLength={FIELD_LIMITS.PASSWORD_MIN}
                maxLength={FIELD_LIMITS.PASSWORD_MAX}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="كلمة مرور مؤقتة (6 خانات على الأقل)"
                dir="ltr"
                className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => setNewPassword(generateClientTempPassword())}
                title="توليد كلمة مرور قوية"
                className="h-10 px-2.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs rounded-lg cursor-pointer shrink-0"
              >
                توليد
              </button>
            </div>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
            >
              {ALL_USER_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>

          {newRole === 'supervisor' && (
            <div className="bg-sky-50/70 border border-sky-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="space-y-0.5">
                <label className="block text-xs font-bold text-sky-950">
                  نطاق الإشراف المخصص للمشرف
                </label>
                <p className="text-[11px] text-sky-900/80">
                  {SUPERVISOR_SCOPE_DESCRIPTIONS[newSupervisorScope]}
                </p>
              </div>
              <select
                aria-label="نطاق إشراف المشرف الجديد"
                value={newSupervisorScope}
                onChange={(e) => setNewSupervisorScope(e.target.value as SupervisorScope)}
                className="h-9 px-3 rounded-lg border border-sky-300 bg-white text-xs font-semibold text-slate-800 shrink-0"
              >
                {ALL_SUPERVISOR_SCOPES.map((scope) => (
                  <option key={scope} value={scope}>
                    {SUPERVISOR_SCOPE_LABELS[scope]}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={newLinkedMemberId}
                onChange={(e) => setNewLinkedMemberId(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="">
                  {newRole === 'member'
                    ? 'اختر سجل عضو العائلة المعتمد (مطلوب لعرض السجلات)'
                    : 'ربط بسجل الاشتراك الشخصي (اختياري — لإصدار تقاريره كمشترك)'}
                </option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} {m.phone ? `(${m.phone})` : ''}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newMustChangePassword}
                  onChange={(e) => setNewMustChangePassword(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>إلزام المستخدم بتغيير كلمة المرور عند أول دخول</span>
              </label>

              {(newRole === 'admin' || newRole === 'supervisor') && !newLinkedMemberId && (
                <div className="flex flex-wrap items-center gap-2 bg-teal-50/70 border border-teal-200 rounded-lg px-2.5 py-1.5">
                  <label className="inline-flex items-center gap-1.5 text-xs text-teal-950 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAutoEnrollSubscriber}
                      onChange={(e) => setNewAutoEnrollSubscriber(e.target.checked)}
                      className="rounded border-teal-300 text-teal-700"
                    />
                    <span>إدراجه تلقائياً كعضو مشترك في التقارير</span>
                  </label>
                  {newAutoEnrollSubscriber && (
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={newSubscriberAmount}
                      onChange={(e) => setNewSubscriberAmount(e.target.value)}
                      dir="ltr"
                      title="الاشتراك الشهري (د.ب)"
                      placeholder="المبلغ"
                      className="w-20 h-7 px-2 rounded border border-teal-300 bg-white text-xs font-mono tabular-nums text-slate-900"
                    />
                  )}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={creatingUser}
              className="h-9 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{creatingUser ? 'جارٍ الإنشاء...' : 'حفظ وإنشاء الحساب'}</span>
            </button>
          </div>

          {newPhone.trim() && (
            <div className="text-[11px] text-slate-500">
              {isNewPhoneValid ? (
                <span className="text-teal-700 font-medium">
                  اسم المستخدم بالصيغة الدولية:{' '}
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
      )}

      {/* Pending Registration Approvals Queue */}
      {pendingUsers.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-3">
          <h4 className="text-sm font-bold text-amber-950 flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-700" />
            <span>طلبات تسجيل جديدة بانتظار الموافقة ({pendingUsers.length})</span>
          </h4>
          <div className="space-y-2.5">
            {pendingUsers.map((pending) => {
              const busy = actingUserId === pending.id;
              const chosenRole = approvalRoles[pending.id] || 'member';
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
                    <div className="text-[11px] text-slate-400">
                      تاريخ التسجيل:{' '}
                      <span dir="ltr" className="font-mono">
                        {formatDateTime(pending.createdAt)}
                      </span>
                    </div>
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
                      {ALL_USER_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>

                    {chosenRole === 'supervisor' && (
                      <select
                        aria-label="نطاق الإشراف عند الاعتماد"
                        value={approvalScopes[pending.id] || 'both'}
                        disabled={busy}
                        onChange={(e) =>
                          setApprovalScopes((prev) => ({
                            ...prev,
                            [pending.id]: e.target.value as SupervisorScope,
                          }))
                        }
                        className="h-9 px-2.5 rounded-lg border border-sky-300 bg-sky-50 text-sky-950 text-xs font-semibold"
                      >
                        {ALL_SUPERVISOR_SCOPES.map((scope) => (
                          <option key={scope} value={scope}>
                            {SUPERVISOR_SCOPE_LABELS[scope]}
                          </option>
                        ))}
                      </select>
                    )}

                    <select
                      aria-label="ربط بسجل عضو عائلة"
                      value={approvalMembers[pending.id] || ''}
                      disabled={busy}
                      onChange={(e) =>
                        setApprovalMembers((prev) => ({
                          ...prev,
                          [pending.id]: e.target.value,
                        }))
                      }
                      className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs max-w-[200px]"
                    >
                      <option value="">
                        {chosenRole === 'member'
                          ? 'بدون ربط (اختر سجل العضو)'
                          : 'ربط كمشترك (اختياري)'}
                      </option>
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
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
                      className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs w-36"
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

      {/* Inline Edit User Details Panel */}
      {editingUser && (() => {
        const isEditingSelf = editingUser.id === currentProfile?.id;
        const isEditingLastActiveAdmin =
          editingUser.role === 'admin' &&
          editingUser.accountStatus === 'approved' &&
          editingUser.isActive &&
          stats.activeAdmins <= 1;
        const roleEditLocked = isEditingSelf || isEditingLastActiveAdmin;

        return (
          <form
            onSubmit={handleSaveEditUser}
            className="bg-slate-50 border border-teal-200 rounded-xl p-4 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs sm:text-sm font-bold text-slate-900">
                تعديل بيانات الفرد / المستخدم:{' '}
                <span className="text-teal-800">{editingUser.fullName || editingUser.username}</span>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                إلغاء
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  الاسم الكامل
                </label>
                <input
                  type="text"
                  required
                  minLength={FIELD_LIMITS.FULL_NAME_MIN}
                  maxLength={FIELD_LIMITS.FULL_NAME_MAX}
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  placeholder="الاسم الكامل"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  الجوال البحريني (رقم الدخول)
                </label>
                <input
                  type="tel"
                  required
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="+973..."
                  dir="ltr"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  الدور في النظام
                </label>
                <select
                  aria-label="تعديل الدور في النظام"
                  value={editRole}
                  disabled={roleEditLocked}
                  onChange={(e) => setEditRole(e.target.value as UserRole)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 disabled:opacity-60"
                >
                  {ALL_USER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
                {roleEditLocked && (
                  <p className="text-[10px] text-amber-700 mt-1">
                    {isEditingSelf
                      ? 'لا يمكن تخفيض دور حسابك الحالي حمايةً لصلاحية الإدارة.'
                      : 'لا يمكن تغيير دور مدير النظام النشط الوحيد.'}
                  </p>
                )}
              </div>

              {editRole === 'supervisor' && (
                <div className="sm:col-span-2 lg:col-span-3 bg-sky-50/70 border border-sky-200 rounded-lg p-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-sky-950 mb-0.5">
                        نطاق الإشراف المخصص للصندوق
                      </label>
                      <p className="text-[11px] text-sky-900/80">
                        {SUPERVISOR_SCOPE_DESCRIPTIONS[editSupervisorScope]}
                      </p>
                    </div>
                    <select
                      aria-label="تعديل نطاق إشراف المشرف"
                      value={editSupervisorScope}
                      onChange={(e) => setEditSupervisorScope(e.target.value as SupervisorScope)}
                      className="h-10 px-3 rounded-lg border border-sky-300 bg-white text-xs font-semibold text-slate-900 shrink-0"
                    >
                      {ALL_SUPERVISOR_SCOPES.map((scope) => (
                        <option key={scope} value={scope}>
                          {SUPERVISOR_SCOPE_LABELS[scope]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  سجل الاشتراك المرتبط بالصندوق
                </label>
                <select
                  aria-label="سجل الاشتراك المرتبط"
                  value={editLinkedMemberId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setEditLinkedMemberId(nextId);
                    if (nextId) {
                      const chosen = memberById.get(nextId);
                      if (chosen) {
                        setEditMonthlyAmount(String(chosen.monthlyAmount));
                      }
                    }
                  }}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
                >
                  <option value="">
                    {editMonthlyAmount.trim() !== ''
                      ? 'إنشاء وربط سجل اشتراك جديد تلقائياً بهذا المبلغ'
                      : editRole === 'member'
                        ? 'بدون ربط (أو أدخل المبلغ لإنشاء سجل اشتراك تلقائياً)'
                        : 'بدون ربط بسجل اشتراك شخصي (أو أدخل المبلغ لإدراجه كمشترك)'}
                  </option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({formatAmount(m.monthlyAmount, FIXED_CURRENCY)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  المبلغ الشهري المقرر ({FIXED_CURRENCY})
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={FIELD_LIMITS.AMOUNT_MIN}
                    max={FIELD_LIMITS.AMOUNT_MAX}
                    step="0.5"
                    value={editMonthlyAmount}
                    onChange={(e) => setEditMonthlyAmount(e.target.value)}
                    placeholder={
                      editLinkedMemberId
                        ? 'المبلغ الشهري المقرر'
                        : 'أدخل المبلغ الشهري لإدراجه وتحديث اشتراكه (مثال: 10)'
                    }
                    dir="ltr"
                    className="flex-1 min-w-[160px] h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono font-semibold"
                  />
                  <div className="flex items-center gap-1">
                    {[5, 10, 15, 20, 25, 30].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setEditMonthlyAmount(String(preset))}
                        className={`h-8 px-2.5 rounded-lg border text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                          Number(editMonthlyAmount) === preset && editMonthlyAmount.trim() !== ''
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[10px] text-slate-500 mt-1">
                  يُحدّث المبلغ المقرر في سجل المشترك والأشهر غير المدفوعة دون المساس بالدفعات المسددة سابقاً.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-teal-200/60">
              <span className={isEditPhoneValid ? 'text-teal-700' : 'text-amber-700'}>
                {isEditPhoneValid
                  ? `رقم الدخول المعتمد: ${normalizedEditPhone}`
                  : 'يرجى إدخال 8 أرقام بحرينية صحيحة.'}
              </span>
              <button
                type="submit"
                disabled={savingEdit}
                className="h-9 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                {savingEdit ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          </form>
        );
      })()}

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
              placeholder="اتركه فارغاً ليولّد الخادم كلمة مرور مؤقتة عشوائية آمنة"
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
              {resettingPassword ? 'جارٍ التعيين...' : 'إصدار كلمة مرور مؤقتة'}
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            لا تُخزّن كلمة المرور أبداً كنص صريح؛ وسيُجبر المستخدم تلقائياً على تغييرها عند تسجيل
            الدخول التالي مع إنهاء جلساته السابقة.
          </p>
        </form>
      )}

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث بالاسم أو رقم الجوال (+973...)"
            className="w-full h-10 pr-9 pl-3 rounded-lg border border-slate-300 bg-white text-xs"
          />
        </div>
        <select
          aria-label="تصفية حسب الدور"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
          className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
        >
          <option value="all">جميع الأدوار</option>
          {ALL_USER_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        <select
          aria-label="تصفية حسب حالة الحساب"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | AccountStatus)}
          className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs"
        >
          <option value="all">جميع الحالات</option>
          {ALL_ACCOUNT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ACCOUNT_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>

      {/* Users Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-xs sm:text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
            <tr>
              <th className="text-right font-medium px-4 py-2.5">المستخدم ورقم الدخول</th>
              <th className="text-right font-medium px-3 py-2.5">الدور</th>
              <th className="text-right font-medium px-3 py-2.5">الحالة</th>
              <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">
                التسجيل / آخر دخول
              </th>
              <th className="text-left font-medium px-4 py-2.5">الإجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredUsers.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                  لا توجد حسابات مطابقة لمعايير البحث والتصفية الحالية.
                </td>
              </tr>
            ) : (
              filteredUsers.map((u) => {
                const isSelf = u.id === currentProfile?.id;
                const isLastActiveAdmin =
                  u.role === 'admin' &&
                  u.accountStatus === 'approved' &&
                  u.isActive &&
                  stats.activeAdmins <= 1;
                const busy = actingUserId === u.id;
                const linkedMember = u.linkedMemberId
                  ? memberById.get(u.linkedMemberId) ?? null
                  : null;
                const linkedMemberName = linkedMember?.name ?? null;

                return (
                  <tr key={u.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                        <span>{u.fullName || u.username}</span>
                        {isSelf && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800 font-medium">
                            أنت
                          </span>
                        )}
                        {u.mustChangePassword && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                            يلزم تغيير كلمة المرور
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-slate-500 mt-0.5" dir="ltr">
                        {u.phone || u.username}
                      </div>
                      {u.role === 'member' ? (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          السجل المرتبط:{' '}
                          {linkedMember && linkedMemberName ? (
                            <span className="font-medium text-teal-800">
                              {linkedMemberName} · المقرر الشهري:{' '}
                              <span className="font-mono" dir="ltr">
                                {formatAmount(linkedMember.monthlyAmount, FIXED_CURRENCY)}
                              </span>
                            </span>
                          ) : (
                            <span className="font-medium text-amber-700">
                              غير مرتبط بعد — اختر السجل أو حدد المبلغ من زر التعديل
                            </span>
                          )}
                        </div>
                      ) : linkedMember && linkedMemberName ? (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          سجل الاشتراك الشخصي:{' '}
                          <span className="font-medium text-teal-800">
                            {linkedMemberName} · المقرر الشهري:{' '}
                            <span className="font-mono" dir="ltr">
                              {formatAmount(linkedMember.monthlyAmount, FIXED_CURRENCY)}
                            </span>
                          </span>
                        </div>
                      ) : (u.role === 'admin' || u.role === 'supervisor') ? (
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          غير مربوط بسجل مشترك بعد (يمكن تحديد المبلغ والربط من زر التعديل)
                        </div>
                      ) : null}
                    </td>

                    <td className="px-3 py-3">
                      <div className="flex flex-col gap-1.5 items-start">
                        <select
                          aria-label="دور المستخدم"
                          value={u.role}
                          disabled={isSelf || isLastActiveAdmin || busy}
                          onChange={(e) => void handleUpdateUserRole(u, e.target.value as UserRole)}
                          className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs disabled:opacity-60"
                        >
                          {ALL_USER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                        {u.role === 'supervisor' && (
                          <select
                            aria-label="نطاق إشراف الصندوق"
                            value={normalizeSupervisorScope(u.supervisorScope)}
                            disabled={busy}
                            onChange={(e) =>
                              void handleUpdateSupervisorScope(
                                u,
                                e.target.value as SupervisorScope
                              )
                            }
                            title={
                              SUPERVISOR_SCOPE_DESCRIPTIONS[
                                normalizeSupervisorScope(u.supervisorScope)
                              ]
                            }
                            className="h-8 px-2 rounded-lg border border-sky-200 bg-sky-50 text-sky-950 text-[11px] font-semibold disabled:opacity-60"
                          >
                            {ALL_SUPERVISOR_SCOPES.map((scope) => (
                              <option key={scope} value={scope}>
                                {SUPERVISOR_SCOPE_LABELS[scope]}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      {isSelf || isLastActiveAdmin ? (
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
                          {ALL_ACCOUNT_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {ACCOUNT_STATUS_LABELS[s]}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>

                    <td className="px-3 py-3 text-[11px] text-slate-500 whitespace-nowrap">
                      <div>
                        التسجيل:{' '}
                        <span className="font-mono text-slate-700" dir="ltr">
                          {formatDateTime(u.createdAt)}
                        </span>
                      </div>
                      <div className="mt-0.5">
                        آخر دخول:{' '}
                        <span className="font-mono text-slate-700" dir="ltr">
                          {formatDateTime(u.lastSignInAt)}
                        </span>
                      </div>
                    </td>

                    <td className="px-4 py-3 text-left">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleOpenEditUser(u)}
                          title="تعديل البيانات والدور والمبلغ الشهري المقرر"
                          className="h-8 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span className="hidden xl:inline">تعديل</span>
                        </button>

                        {!isSelf && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditingUser(null);
                                setResetTargetUser(u);
                                setResetNewPassword('');
                              }}
                              title="إعادة تعيين كلمة المرور"
                              className="h-8 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs rounded-lg inline-flex items-center gap-1 cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span className="hidden xl:inline">كلمة مرور</span>
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRevokeSessions(u)}
                              title="إنهاء جميع الجلسات النشطة لهذا المستخدم"
                              className="h-8 px-2 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs rounded-lg inline-flex items-center gap-1 cursor-pointer"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span className="hidden xl:inline">إنهاء الجلسات</span>
                            </button>

                            {!isLastActiveAdmin &&
                              (confirmDeleteUserId === u.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleDeleteUser(u)}
                                    className="h-8 px-2.5 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                                  >
                                    تأكيد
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
                                  title="حذف الحساب"
                                  aria-label="حذف المستخدم"
                                  className="h-8 px-2 text-red-700 hover:bg-red-50 rounded-lg inline-flex items-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Last-Active-Admin Safeguard Note */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600 flex items-start gap-2">
        <Shield className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
        <span>
          <strong>حماية استمرارية الإدارة:</strong> يمنع النظام تلقائياً حذف أو تعليق أو إلغاء
          تفعيل أو تخفيض صلاحية آخر مدير نظام نشط (المديرون النشطون حالياً:{' '}
          <span className="font-mono font-bold text-slate-900">{stats.activeAdmins}</span>).
        </span>
      </div>

      {/* Administrator-Managed Password Recovery Requests */}
      <div className="pt-3 border-t border-slate-200 space-y-3">
        <div>
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-teal-700" />
            <span>
              طلبات استعادة كلمة المرور{' '}
              {pendingRecoveryRequests.length > 0 &&
                `(${pendingRecoveryRequests.length} قيد المراجعة)`}
            </span>
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            الرموز محفوظة بشكل مشفّر (Salted SHA-256) ومحددة الصلاحية. اطلب رمز التحقق الكامل من
            صاحب الطلب هاتفياً أو شخصياً وأدخله أدناه للتحقق قبل إصدار كلمة مرور مؤقتة.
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
              const failedCount = req.failedAttempts ?? 0;
              const maxCount = req.maxAttempts ?? 5;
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
                          title="مرجع مقنّع للرمز (الرمز الكامل لا يُخزّن كنص صريح)"
                          className="px-2 py-0.5 bg-slate-900 text-white rounded font-mono text-xs font-bold"
                        >
                          {req.verificationCodeHint || req.verificationCode}
                        </span>
                        <span className="font-semibold text-sm text-slate-900">
                          {req.submittedFullName}
                        </span>
                        <span className="text-xs font-mono text-slate-600" dir="ltr">
                          {req.submittedPhone}
                        </span>
                      </div>
                      {req.identityNote && (
                        <p className="text-xs text-slate-600">ملاحظة التحقق: {req.identityNote}</p>
                      )}
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        {req.matchedUser ? (
                          <span className="text-emerald-800">
                            حساب مطابق: {req.matchedUser.fullName || req.matchedUser.username} (
                            {ROLE_LABELS[req.matchedUser.role]} ·{' '}
                            {ACCOUNT_STATUS_LABELS[req.matchedUser.accountStatus]})
                          </span>
                        ) : (
                          <span className="text-red-700">
                            لا يوجد حساب مسجل مطابق لرقم الجوال هذا.
                          </span>
                        )}
                        {req.expiresAt && (
                          <span>
                            ينتهي:{' '}
                            <span className="font-mono" dir="ltr">
                              {formatDateTime(req.expiresAt)}
                            </span>
                          </span>
                        )}
                        {failedCount > 0 && (
                          <span className="text-amber-700 font-medium">
                            محاولات خاطئة: {failedCount}/{maxCount}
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
                        {formatDateTime(req.createdAt)}
                      </div>
                    </div>
                  </div>

                  {isPendingReq && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={recoveryCodes[req.id] || ''}
                        onChange={(e) =>
                          setRecoveryCodes((prev) => ({
                            ...prev,
                            [req.id]: e.target.value.toUpperCase(),
                          }))
                        }
                        placeholder="أدخل رمز التحقق (FC-XXXX-XXXX)"
                        dir="ltr"
                        className="w-48 h-9 px-2.5 rounded-lg border border-teal-300 bg-white text-xs font-mono uppercase"
                      />
                      <input
                        type="text"
                        value={recoveryNotes[req.id] || ''}
                        onChange={(e) =>
                          setRecoveryNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        placeholder="ملاحظة التحقق (مثال: تم التحقق هاتفياً)"
                        className="flex-1 min-w-[160px] h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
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
                        className="w-48 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={resolving || !req.matchedUser}
                        onClick={() => void handleResolveRecovery(req, 'approve')}
                        className="h-9 px-3 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>
                          {resolving ? 'جارٍ التحقق...' : 'تحقق واعتماد كلمة مرور مؤقتة'}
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

      {/* Administrative User Management Audit Log */}
      <div className="pt-3 border-t border-slate-200 space-y-3">
        <div>
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-teal-700" />
            <span>سجل التدقيق الإداري للحسابات ({adminAuditLogs.length})</span>
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            توثيق تلقائي لعمليات التهيئة، إنشاء الحسابات، تعديل الأدوار والحالات، كلمات المرور
            المؤقتة، وإنهاء الجلسات (دون تسجيل أي كلمة مرور).
          </p>
        </div>

        {adminAuditLogs.length === 0 ? (
          <p className="text-xs text-slate-500 py-3 text-center bg-slate-50 rounded-xl border border-slate-200">
            لا توجد عمليات إدارية مسجلة حتى الآن.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-64 overflow-y-auto">
            {adminAuditLogs.map((log) => (
              <div key={log.id} className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-slate-900">{log.summary}</div>
                  <div className="text-slate-500">
                    المنفّذ: <span className="font-medium text-slate-700">{log.actorName}</span>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-400 shrink-0" dir="ltr">
                  {formatDateTime(log.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
