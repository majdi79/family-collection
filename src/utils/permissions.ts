import { AccountStatus, UserRole } from '../types';

export interface RolePermissions {
  canViewAll: boolean;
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
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مدير النظام',
  supervisor: 'مشرف الصندوق',
  user: 'مستخدم (للقراءة فقط)',
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: 'صلاحيات كاملة: إدارة الأفراد والدفعات، الإعدادات، المرفقات، المستخدمين، والنسخ الاحتياطي.',
  supervisor: 'إدارة التحصيل الشهري، إضافة وتعديل الأفراد، رفع المرفقات، والترحيل والتصدير.',
  user: 'عرض السجلات والتقارير والكشوفات والمرفقات وسجل النشاط بدون صلاحية التعديل أو الحذف.',
};

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  pending: 'بانتظار الموافقة',
  approved: 'معتمد ونشط',
  rejected: 'مرفوض',
  suspended: 'معلّق',
};

export const ACCOUNT_STATUS_DESCRIPTIONS: Record<AccountStatus, string> = {
  pending: 'تم استلام طلب تسجيلك بنجاح، وبانتظار مراجعة واعتماد مدير النظام قبل السماح بالوصول إلى سجلات الصندوق.',
  approved: 'حسابك معتمد ويمكنك استخدام النظام وفق الصلاحيات الممنوحة لك.',
  rejected: 'لم تتم الموافقة على طلب تسجيل هذا الحساب من قِبل مدير النظام.',
  suspended: 'تم تعليق هذا الحساب مؤقتاً من قِبل مدير النظام.',
};

export function getRolePermissions(role: UserRole | null | undefined): RolePermissions {
  const effective: UserRole = role === 'admin' || role === 'supervisor' ? role : 'user';

  if (effective === 'admin') {
    return {
      canViewAll: true,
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
    };
  }

  if (effective === 'supervisor') {
    return {
      canViewAll: true,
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
    };
  }

  return {
    canViewAll: true,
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
  };
}
