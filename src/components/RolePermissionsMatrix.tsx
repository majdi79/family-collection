import React, { useMemo, useState } from 'react';
import { Check, Lock, ShieldCheck, X } from 'lucide-react';
import { UserProfile, UserRole } from '../types';
import {
  ALL_USER_ROLES,
  getRolePermissions,
  PERMISSION_MATRIX_GROUPS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from '../utils/permissions';

interface RolePermissionsMatrixProps {
  currentProfile: UserProfile | null;
  users: UserProfile[];
}

const ROLE_CARD_ACCENT: Record<UserRole, string> = {
  admin: 'border-teal-300 bg-teal-50/70',
  supervisor: 'border-sky-200 bg-sky-50/50',
  member: 'border-emerald-200 bg-emerald-50/50',
  viewer: 'border-slate-200 bg-slate-50',
};

export const RolePermissionsMatrix: React.FC<RolePermissionsMatrixProps> = ({
  currentProfile,
  users,
}) => {
  const [selectedRole, setSelectedRole] = useState<'all' | UserRole>('all');

  const isAdmin =
    currentProfile?.role === 'admin' && getRolePermissions(currentProfile.role).canViewRolePermissions;

  const permissionsByRole = useMemo(() => {
    return {
      admin: getRolePermissions('admin'),
      supervisor: getRolePermissions('supervisor'),
      member: getRolePermissions('member'),
      viewer: getRolePermissions('viewer'),
    };
  }, []);

  const totalPermissionItems = useMemo(
    () => PERMISSION_MATRIX_GROUPS.reduce((sum, g) => sum + g.items.length, 0),
    []
  );

  const roleCounts = useMemo(() => {
    const counts: Record<UserRole, { total: number; active: number }> = {
      admin: { total: 0, active: 0 },
      supervisor: { total: 0, active: 0 },
      member: { total: 0, active: 0 },
      viewer: { total: 0, active: 0 },
    };
    users.forEach((u) => {
      counts[u.role].total += 1;
      if (u.accountStatus === 'approved' && u.isActive) {
        counts[u.role].active += 1;
      }
    });
    return counts;
  }, [users]);

  const grantedCountByRole = useMemo(() => {
    const counts: Record<UserRole, number> = {
      admin: 0,
      supervisor: 0,
      member: 0,
      viewer: 0,
    };
    ALL_USER_ROLES.forEach((role) => {
      const perms = permissionsByRole[role];
      let granted = 0;
      PERMISSION_MATRIX_GROUPS.forEach((group) => {
        group.items.forEach((item) => {
          if (perms[item.key]) granted += 1;
        });
      });
      counts[role] = granted;
    });
    return counts;
  }, [permissionsByRole]);

  // Strictly enforce admin-only visibility
  if (!isAdmin) {
    return null;
  }

  const visibleRoles: UserRole[] = selectedRole === 'all' ? ALL_USER_ROLES : [selectedRole];

  return (
    <div className="bg-slate-50/80 border border-teal-200 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h4 className="text-sm sm:text-base font-bold font-display text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
            <span>دليل وصلاحيات كل نوع من المستخدمين</span>
          </h4>
          <p className="text-xs text-slate-600 mt-0.5">
            عرض حصري لمدير النظام يوضح الصلاحيات الفعلية المطبّقة في الواجهة وقاعدة البيانات (RLS)
            لكل دور.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-100/80 text-teal-900 text-[11px] font-semibold self-start whitespace-nowrap">
          <Lock className="w-3 h-3" />
          <span>حصري لمدير النظام</span>
        </span>
      </div>

      {/* Role Selector Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {ALL_USER_ROLES.map((role) => {
          const isSelected = selectedRole === role;
          const count = roleCounts[role];
          const granted = grantedCountByRole[role];
          return (
            <button
              key={role}
              type="button"
              onClick={() => setSelectedRole((prev) => (prev === role ? 'all' : role))}
              className={`text-right rounded-xl border p-3.5 transition-all cursor-pointer space-y-1.5 ${
                isSelected
                  ? 'border-teal-700 bg-white ring-2 ring-teal-600/20'
                  : `${ROLE_CARD_ACCENT[role]} hover:border-teal-400`
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-bold text-slate-900">
                  {ROLE_LABELS[role]}
                </span>
                <span className="text-[11px] font-mono tabular-nums font-semibold px-2 py-0.5 rounded-md bg-white border border-slate-200 text-teal-800">
                  {granted}/{totalPermissionItems}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed line-clamp-3">
                {ROLE_DESCRIPTIONS[role]}
              </p>
              <div className="pt-1 flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  المستخدمون: <strong className="text-slate-800 font-mono">{count.total}</strong>{' '}
                  (نشط {count.active})
                </span>
                <span className="text-teal-700 font-medium">
                  {isSelected ? 'عرض الكل' : 'تركيز'}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {selectedRole !== 'all' && (
        <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3.5 py-2 text-xs">
          <span className="text-slate-700">
            عرض صلاحيات دور: <strong className="text-teal-800">{ROLE_LABELS[selectedRole]}</strong>
          </span>
          <button
            type="button"
            onClick={() => setSelectedRole('all')}
            className="text-teal-700 hover:text-teal-900 font-semibold cursor-pointer"
          >
            إظهار مقارنة جميع الأدوار
          </button>
        </div>
      )}

      {/* Categorized Permissions Comparison Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="text-right font-semibold px-4 py-3 min-w-[240px]">الصلاحية</th>
                {visibleRoles.map((role) => (
                  <th
                    key={role}
                    className="text-center font-semibold px-3 py-3 whitespace-nowrap min-w-[110px]"
                  >
                    {ROLE_LABELS[role]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {PERMISSION_MATRIX_GROUPS.map((group) => (
                <React.Fragment key={group.id}>
                  <tr className="bg-slate-50/90">
                    <td
                      colSpan={visibleRoles.length + 1}
                      className="px-4 py-2 text-xs font-bold text-teal-900"
                    >
                      {group.title}
                    </td>
                  </tr>
                  {group.items.map((item) => (
                    <tr key={item.key} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{item.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{item.description}</div>
                      </td>
                      {visibleRoles.map((role) => {
                        const allowed = permissionsByRole[role][item.key];
                        return (
                          <td key={`${item.key}_${role}`} className="px-3 py-2.5 text-center">
                            {allowed ? (
                              <span
                                title="مسموح"
                                className="inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-semibold"
                              >
                                <Check className="w-3.5 h-3.5 shrink-0" />
                                <span>مسموح</span>
                              </span>
                            ) : (
                              <span
                                title="غير مسموح"
                                className="inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-400 text-[11px] font-medium"
                              >
                                <X className="w-3.5 h-3.5 shrink-0" />
                                <span>غير مسموح</span>
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-[11px] text-slate-500 leading-relaxed">
        ملاحظة أمنية: دور <strong>عضو عائلة</strong> مقصور تلقائياً على سجله وتقريره الشخصي
        المربوط من قِبل مدير النظام فقط، ويُفرض هذا العزل على مستوى قاعدة البيانات (Supabase RLS)
        وليس في الواجهة فقط. كما يمكن لمدير النظام تحديد نطاق إشراف <strong>مشرف الصندوق</strong>{' '}
        ليقتصر على <strong>صندوق الجمع الشهري</strong> أو <strong>صندوق الجمع لشهر رمضان</strong> أو{' '}
        <strong>الصندوقين معاً</strong> مع تطبيق هذا القيد في الواجهة والخادم وقاعدة البيانات.
      </p>
    </div>
  );
};
