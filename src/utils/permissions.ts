import { AccountStatus, UserRole } from '../types';

export interface RolePermissions {
  canViewAll: boolean;
  isPersonalScopeOnly: boolean;
  canViewGroupReports: boolean;
  canManageMembers: boolean;
  canRecordPayments: boolean;
  canSendReminders: boolean;
  canEditFundSettings: boolean;
  canUploadAttachments: boolean;
  canDeleteAttachments: boolean;
  canViewActivityLogs: boolean;
  canManageUsers: boolean;
  canBackupAndRestore: boolean;
  canMigrateLocalData: boolean;
  canExportExcel: boolean;
  canExportAllRecords: boolean;
  canExportOwnRecord: boolean;
}

export const ALL_USER_ROLES: UserRole[] = ['admin', 'supervisor', 'member', 'viewer'];

export const ALL_ACCOUNT_STATUSES: AccountStatus[] = [
  'approved',
  'pending',
  'suspended',
  'deactivated',
  'rejected',
];

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مدير النظام',
  supervisor: 'مشرف الصندوق',
  member: 'عضو عائلة',
  viewer: 'مشاهد (للقراءة فقط)',
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: 'إدارة كاملة للنظام: الأفراد، التحصيل، الإعدادات، المرفقات، إدارة المستخدمين، والنسخ الاحتياطي.',
  supervisor: 'إدارة السجلات المالية المصرح بها وأفراد العائلة والمرفقات والتذكيرات والتصدير.',
  member: 'الاطلاع على تقريره وسجله الشخصي وتصدير سجله فقط، دون صلاحية الاطلاع على تقارير أو سجلات بقية المستخدمين.',
  viewer: 'عرض السجلات والتقارير والكشوفات والمرفقات وسجل النشاط للقراءة فقط دون تعديل أو حذف.',
};

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  pending: 'بانتظار الموافقة',
  approved: 'معتمد ونشط',
  rejected: 'مرفوض',
  suspended: 'معلّق',
  deactivated: 'غير مفعّل',
};

export const ACCOUNT_STATUS_DESCRIPTIONS: Record<AccountStatus, string> = {
  pending:
    'تم استلام طلب تسجيلك بنجاح، وبانتظار مراجعة واعتماد مدير النظام قبل السماح بالوصول إلى سجلات الصندوق.',
  approved: 'حسابك معتمد ويمكنك استخدام النظام وفق الصلاحيات الممنوحة لك.',
  rejected: 'لم تتم الموافقة على طلب تسجيل هذا الحساب من قِبل مدير النظام.',
  suspended: 'تم تعليق هذا الحساب مؤقتاً من قِبل مدير النظام.',
  deactivated: 'تم إلغاء تفعيل هذا الحساب من قِبل مدير النظام. تواصل مع المدير لإعادة تفعيله.',
};

export function normalizeUserRole(raw: unknown): UserRole {
  const val = String(raw || '').toLowerCase();
  if (val === 'admin' || val === 'supervisor' || val === 'member' || val === 'viewer') {
    return val;
  }
  return 'viewer';
}

export function getRolePermissions(role: UserRole | null | undefined): RolePermissions {
  const effective: UserRole = normalizeUserRole(role);

  if (effective === 'admin') {
    return {
      canViewAll: true,
      isPersonalScopeOnly: false,
      canViewGroupReports: true,
      canManageMembers: true,
      canRecordPayments: true,
      canSendReminders: true,
      canEditFundSettings: true,
      canUploadAttachments: true,
      canDeleteAttachments: true,
      canViewActivityLogs: true,
      canManageUsers: true,
      canBackupAndRestore: true,
      canMigrateLocalData: true,
      canExportExcel: true,
      canExportAllRecords: true,
      canExportOwnRecord: true,
    };
  }

  if (effective === 'supervisor') {
    return {
      canViewAll: true,
      isPersonalScopeOnly: false,
      canViewGroupReports: true,
      canManageMembers: true,
      canRecordPayments: true,
      canSendReminders: true,
      canEditFundSettings: true,
      canUploadAttachments: true,
      canDeleteAttachments: true,
      canViewActivityLogs: true,
      canManageUsers: false,
      canBackupAndRestore: false,
      canMigrateLocalData: true,
      canExportExcel: true,
      canExportAllRecords: true,
      canExportOwnRecord: true,
    };
  }

  if (effective === 'member') {
    return {
      canViewAll: false,
      isPersonalScopeOnly: true,
      canViewGroupReports: false,
      canManageMembers: false,
      canRecordPayments: false,
      canSendReminders: false,
      canEditFundSettings: false,
      canUploadAttachments: false,
      canDeleteAttachments: false,
      canViewActivityLogs: false,
      canManageUsers: false,
      canBackupAndRestore: false,
      canMigrateLocalData: false,
      canExportExcel: true,
      canExportAllRecords: false,
      canExportOwnRecord: true,
    };
  }

  // viewer (read-only access to permitted records)
  return {
    canViewAll: true,
    isPersonalScopeOnly: false,
    canViewGroupReports: true,
    canManageMembers: false,
    canRecordPayments: false,
    canSendReminders: false,
    canEditFundSettings: false,
    canUploadAttachments: false,
    canDeleteAttachments: false,
    canViewActivityLogs: true,
    canManageUsers: false,
    canBackupAndRestore: false,
    canMigrateLocalData: false,
    canExportExcel: true,
    canExportAllRecords: true,
    canExportOwnRecord: true,
  };
}
