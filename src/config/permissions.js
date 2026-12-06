'use strict';
/**
 * Permission catalog. Roles (stored in MongoDB) hold a list of these keys.
 * The super admin role holds "*". Every protected route checks a key on the backend.
 */
const PERMISSIONS = {
  'dashboard.view': 'عرض لوحة التحكم والإحصائيات',
  'activities.manage': 'إدارة الأنشطة والتصنيفات والفرق',
  'pricing.manage': 'تعديل الأسعار',
  'capacity.manage': 'تعديل سعة الفرق',
  'orders.view': 'عرض الطلبات',
  'orders.manage': 'إلغاء الطلبات وإدارتها',
  'payments.view': 'عرض المدفوعات وسجل المراجعة',
  'payments.review': 'تأكيد / رفض المدفوعات',
  'wallet.manage': 'محافظ الخدام: استرداد المبالغ وإضافة الرصيد',
  'registrations.view': 'عرض تسجيلات المخدومين',
  'registrations.manage': 'تعديل تسجيلات المخدومين',
  'servants.view': 'عرض الخدام',
  'servants.manage': 'تعديل بيانات الخدام والمخدومين، إيقاف / تفعيل الحسابات',
  'servants.delete': 'حذف حسابات الخدام نهائياً',
  'geo.manage': 'إدارة المناطق والكنائس',
  'support.handle': 'الرد على محادثات الدعم',
  'support.assign': 'إسناد المحادثات للموظفين',
  'reports.view': 'عرض التقارير',
  'reports.export': 'تصدير البيانات',
  'documents.view': 'عرض المستندات الخاصة (شهادات الميلاد)',
  'settings.manage': 'إعدادات التشغيل (الدفع، الفتح والغلق)',
  'users.manage': 'إدارة حسابات الموظفين',
  'roles.manage': 'إدارة الأدوار والصلاحيات',
  'audit.view': 'عرض سجل العمليات'
};

const DEFAULT_ROLES = [
  { key: 'super_admin', name: 'مدير عام', isSystem: true, isStaff: true, permissions: ['*'] },
  {
    key: 'admin', name: 'مسؤول', isSystem: true, isStaff: true,
    permissions: ['dashboard.view', 'activities.manage', 'pricing.manage', 'capacity.manage', 'orders.view',
      'orders.manage', 'payments.view', 'payments.review', 'wallet.manage', 'registrations.view', 'registrations.manage',
      'servants.view', 'servants.manage', 'servants.delete', 'geo.manage', 'support.handle', 'support.assign', 'reports.view',
      'reports.export', 'documents.view', 'settings.manage']
  },
  {
    key: 'secretary', name: 'سكرتارية (مراجعة المدفوعات)', isSystem: true, isStaff: true,
    permissions: ['orders.view', 'payments.view', 'payments.review', 'wallet.manage']
  },
  {
    key: 'customer_service', name: 'خدمة العملاء', isSystem: true, isStaff: true,
    permissions: ['support.handle', 'orders.view', 'servants.view']
  },
  { key: 'servant', name: 'خادم', isSystem: true, isStaff: false, permissions: [] }
];

module.exports = { PERMISSIONS, DEFAULT_ROLES };
