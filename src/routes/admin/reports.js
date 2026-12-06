'use strict';
const express = require('express');
const ExcelJS = require('exceljs');
const { User, Order, Payment, ChildRegistration, Team, SupportConversation, Child, Church, Squad, WalletTransaction } = require('../../models');
const { getSettings } = require('../../services/core');
const { seatStatus, GRADES } = require('../../services/churchSeats');
const { asyncHandler, httpError } = require('../../utils/http');
const { requirePerm } = require('../../middleware/auth');
const { describe } = require('../../services/capacity');
const { audit } = require('../../services/core');
const { activityServantCode } = require('../../services/codes');
const v = require('../../utils/validate');

const router = express.Router();

const PAY_LABEL = { awaiting_payment: 'في انتظار الدفع', pending_verification: 'قيد المراجعة', confirmed: 'مؤكد', rejected: 'مرفوض' };
const GENDER = { male: 'ذكر', female: 'أنثى' };

async function capacityRows() {
  const teams = await Team.find().populate({ path: 'activity', select: 'name coverImage sortOrder isActive category', populate: { path: 'category', select: 'color icon' } }).lean();
  teams.sort((a, b) => ((a.activity?.sortOrder || 0) - (b.activity?.sortOrder || 0)) || String(a.activity?._id).localeCompare(String(b.activity?._id)) || (a.sortOrder - b.sortOrder));
  return teams.map((t) => ({
    _id: t._id, activityId: t.activity ? t.activity._id : null, activity: t.activity ? t.activity.name : '', team: t.name, isActive: t.isActive && !!(t.activity && t.activity.isActive), price: t.price,
    color: t.activity?.category?.color || '#0F5257', icon: t.activity?.category?.icon || 'sparkle', cover: t.activity?.coverImage?.url || '', ...describe(t)
  }));
}

/* ─────────────── Dashboard overview ─────────────── */
router.get('/overview', requirePerm('dashboard.view'), asyncHandler(async (req, res) => {
  const since = new Date(Date.now() - 13 * 86400000);
  since.setHours(0, 0, 0, 0);
  const [servants, newServants, orderAgg, regTotal, regDaily, regByActivity, openSupport, waitingSupport, cap, children] = await Promise.all([
    User.countDocuments({ role: 'servant' }),
    User.countDocuments({ role: 'servant', createdAt: { $gte: new Date(Date.now() - 7 * 86400000) } }),
    Order.aggregate([{ $match: { status: 'active' } }, { $group: { _id: '$paymentStatus', n: { $sum: 1 }, amount: { $sum: '$total' } } }]),
    ChildRegistration.countDocuments({ status: 'registered' }),
    ChildRegistration.aggregate([
      { $match: { status: 'registered', createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Africa/Cairo' } }, n: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ]),
    ChildRegistration.aggregate([
      { $match: { status: 'registered' } },
      { $group: { _id: '$activity', n: { $sum: 1 } } },
      { $sort: { n: -1 } }, { $limit: 8 },
      { $lookup: { from: 'activities', localField: '_id', foreignField: '_id', as: 'a' } },
      { $project: { n: 1, name: { $arrayElemAt: ['$a.name', 0] } } }
    ]),
    SupportConversation.countDocuments({ status: { $nin: ['resolved', 'closed'] } }),
    SupportConversation.countDocuments({ status: 'waiting' }),
    capacityRows(),
    Child.countDocuments()
  ]);
  const byStatus = Object.fromEntries(orderAgg.map((o) => [o._id, { n: o.n, amount: o.amount }]));
  const days = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(since.getTime() + i * 86400000);
    const key = d.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    const hit = regDaily.find((r) => r._id === key);
    days.push({ date: key, n: hit ? hit.n : 0 });
  }
  res.json({
    servants, newServants, children,
    orders: byStatus,
    expectedRevenue: orderAgg.reduce((s, o) => s + o.amount, 0),
    confirmedRevenue: (byStatus.confirmed || {}).amount || 0,
    pendingRevenue: (byStatus.pending_verification || {}).amount || 0,
    registrations: regTotal,
    registrationsDaily: days,
    topActivities: regByActivity,
    support: { open: openSupport, waiting: waitingSupport },
    capacityAlerts: cap.filter((t) => t.isActive && (t.isFull || t.overCapacity || (t.utilization !== null && t.utilization >= 85))).slice(0, 10),
    capacityGrid: cap.filter((t) => t.isActive)
  });
}));

/* ─────────────── Full reports ─────────────── */
router.get('/reports', requirePerm('reports.view'), asyncHandler(async (req, res) => {
  const lookupName = (from, as = 'x') => [
    { $lookup: { from, localField: '_id', foreignField: '_id', as } },
    { $project: { n: 1, amount: 1, name: { $ifNull: [{ $arrayElemAt: [`$${as}.name`, 0] }, 'غير محدد'] } } },
    { $sort: { n: -1 } }
  ];
  const [byDistrict, byChurch, ordersByStatus, paymentsByStatus, regByActivity, regByGender, regByDistrict, servantsByGender, cap] = await Promise.all([
    User.aggregate([{ $match: { role: 'servant' } }, { $group: { _id: '$district', n: { $sum: 1 } } }, ...lookupName('districts')]),
    User.aggregate([{ $match: { role: 'servant' } }, { $group: { _id: '$church', n: { $sum: 1 } } }, ...lookupName('churches')]),
    Order.aggregate([{ $group: { _id: { s: '$status', p: '$paymentStatus' }, n: { $sum: 1 }, amount: { $sum: '$total' } } }]),
    Payment.aggregate([{ $group: { _id: '$status', n: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    ChildRegistration.aggregate([{ $match: { status: 'registered' } }, { $group: { _id: '$activity', n: { $sum: 1 } } }, ...lookupName('activities')]),
    ChildRegistration.aggregate([{ $match: { status: 'registered' } }, { $group: { _id: '$gender', n: { $sum: 1 } } }]),
    ChildRegistration.aggregate([{ $match: { status: 'registered' } }, { $group: { _id: '$district', n: { $sum: 1 } } }, ...lookupName('districts')]),
    User.aggregate([{ $match: { role: 'servant' } }, { $group: { _id: '$gender', n: { $sum: 1 } } }]),
    capacityRows()
  ]);
  const active = ordersByStatus.filter((o) => o._id.s === 'active');
  const sumBy = (p) => active.filter((o) => o._id.p === p).reduce((s, o) => s + o.amount, 0);
  res.json({
    servants: { byDistrict, byChurch, byGender: servantsByGender, total: byDistrict.reduce((s, d) => s + d.n, 0) },
    orders: {
      byStatus: active.map((o) => ({ status: o._id.p, n: o.n, amount: o.amount })),
      cancelled: ordersByStatus.filter((o) => o._id.s === 'cancelled').reduce((s, o) => s + o.n, 0)
    },
    revenue: {
      expected: active.reduce((s, o) => s + o.amount, 0),
      confirmed: sumBy('confirmed'), pending: sumBy('pending_verification'), awaiting: sumBy('awaiting_payment'), rejected: sumBy('rejected')
    },
    payments: paymentsByStatus,
    registrations: { byActivity: regByActivity, byGender: regByGender, byDistrict: regByDistrict },
    capacity: cap
  });
}));

/* ─────────────── Exports (CSV / Excel) ─────────────── */
const fmtDate = (d) => (d ? new Date(d).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo' }) : '');

const WALLET_KIND = { refund: 'استرداد', credit: 'إضافة رصيد', purchase: 'دفع طلب', return: 'إرجاع من طلب ملغي' };
const DATASETS = {
  wallet: {
    title: 'حركات المحافظ',
    columns: ['التاريخ', 'كود الخادم', 'الخادم', 'النوع', 'المبلغ', 'الرصيد بعدها', 'الطلب', 'بواسطة', 'ملاحظة'],
    rows: async () => (await WalletTransaction.find().sort({ createdAt: -1 }).populate('servant', 'fullName servantCode').populate('order', 'orderNumber').populate('by', 'fullName').lean())
      .map((t) => [fmtDate(t.createdAt), t.servant ? t.servant.servantCode || '' : '', t.servant ? t.servant.fullName : '', WALLET_KIND[t.kind] || t.kind, t.amount, t.balanceAfter, t.order ? t.order.orderNumber : '', t.by ? t.by.fullName : '', t.note])
  },
  servants: {
    title: 'الخدام',
    columns: ['كود الخادم', 'الاسم', 'البريد الإلكتروني', 'الموبايل', 'النوع', 'الصف الذي يخدمه', 'المنطقة', 'الكنيسة', 'الحالة', 'تاريخ التسجيل'],
    rows: async () => (await User.find({ role: 'servant' }).populate('district', 'name').populate('church', 'name').sort({ servantCode: 1 }).lean())
      .map((u) => [u.servantCode || '', u.fullName, u.email || '', v.intlPhone(u.phone), GENDER[u.gender] || '', GRADES[u.grade] || '', u.district ? u.district.name : '', u.church ? u.church.name : '', ({ active: 'نشط', suspended: 'موقوف', deactivated: 'معطّل' }[u.status] || u.status), fmtDate(u.createdAt)])
  },
  orders: {
    title: 'الطلبات',
    columns: ['رقم الطلب', 'كود الخادم', 'الخادم', 'الموبايل', 'الكنيسة', 'العناصر', 'عدد الأماكن', 'الإجمالي', 'حالة الدفع', 'حالة الطلب', 'التاريخ'],
    rows: async () => (await Order.find().populate({ path: 'servant', select: 'fullName phone church servantCode', populate: { path: 'church', select: 'name' } }).sort({ createdAt: -1 }).lean())
      .map((o) => [o.orderNumber, o.servant ? o.servant.servantCode || '' : '', o.servant ? o.servant.fullName : '', o.servant ? o.servant.phone : '', o.servant && o.servant.church ? o.servant.church.name : '',
        o.items.map((i) => `${i.activityName} / ${i.teamName} × ${i.quantity}`).join(' | '), o.items.reduce((s, i) => s + i.quantity, 0), o.total,
        PAY_LABEL[o.paymentStatus], o.status === 'active' ? 'نشط' : 'ملغي', fmtDate(o.createdAt)])
  },
  payments: {
    title: 'المدفوعات',
    columns: ['رقم الطلب', 'كود الخادم', 'الخادم', 'المبلغ', 'الحالة', 'اسم المحوِّل', 'مرجع التحويل', 'تاريخ الإرسال', 'المراجع', 'تاريخ المراجعة', 'سبب الرفض', 'المحاولات'],
    rows: async () => (await Payment.find().populate('order', 'orderNumber').populate('servant', 'fullName servantCode').populate('reviewedBy', 'fullName').sort({ updatedAt: -1 }).lean())
      .map((p) => [p.order ? p.order.orderNumber : '', p.servant ? p.servant.servantCode || '' : '', p.servant ? p.servant.fullName : '', p.amount, PAY_LABEL[p.status], p.senderName, p.senderReference,
        fmtDate(p.submittedAt), p.reviewedBy ? p.reviewedBy.fullName : '', fmtDate(p.reviewedAt), p.rejectionReason, p.attempts])
  },
  registrations: {
    title: 'تسجيلات المخدومين',
    columns: ['كود الخادم في النشاط', 'كود الفريق', 'اسم المخدوم', 'النوع', 'موبايل المخدوم', 'النشاط', 'الفريق', 'الخادم', 'موبايل الخادم', 'الكنيسة', 'المنطقة', 'رقم الطلب', 'شهادة ميلاد', 'بيانات إضافية', 'تاريخ التسجيل'],
    rows: async () => (await ChildRegistration.find({ status: 'registered' }).populate('child', 'fullName phone').populate('activity', 'name code').populate('team', 'name')
      .populate('servant', 'fullName phone servantCode').populate('squad', 'code').populate('church', 'name').populate('district', 'name').populate('order', 'orderNumber').sort({ activity: 1, team: 1 }).lean())
      .map((r) => [activityServantCode(r.servant && r.servant.servantCode, r.activity && r.activity.code), r.squad ? r.squad.code : '', r.child ? r.child.fullName : '', GENDER[r.gender], r.child ? r.child.phone : '', r.activity ? r.activity.name : '', r.team ? r.team.name : '',
        r.servant ? r.servant.fullName : '', r.servant ? r.servant.phone : '', r.church ? r.church.name : '', r.district ? r.district.name : '',
        r.order ? r.order.orderNumber : '', r.birthCertificate ? 'نعم' : 'لا',
        Object.entries(r.extra || {}).map(([k, val]) => `${k}: ${val}`).join(' | '), fmtDate(r.createdAt)])
  },
  squads: {
    title: 'الفرق المشاركة',
    columns: ['كود الفريق', 'النشاط', 'الفئة', 'الكنيسة', 'المنطقة', 'الخادم', 'كود الخادم', 'عدد الأعضاء', 'الحد الأقصى', 'الأعضاء'],
    rows: async () => {
      const [squads, members] = await Promise.all([
        Squad.find().sort({ code: 1 }).populate('activity', 'name squadSize').populate('team', 'name').populate('church', 'name')
          .populate('district', 'name').populate('servant', 'fullName servantCode').lean(),
        ChildRegistration.find({ status: 'registered', squad: { $ne: null } }).populate('child', 'fullName').select('squad child').lean()
      ]);
      const by = new Map();
      members.forEach((m) => { const k = String(m.squad); if (!by.has(k)) by.set(k, []); by.get(k).push(m.child ? m.child.fullName : ''); });
      return squads.map((s) => [s.code, s.activity?.name || '', s.team?.name || '', s.church?.name || '', s.district?.name || '', s.servant?.fullName || '',
        s.servant?.servantCode || '', s.memberCount, s.activity?.squadSize?.max || '', (by.get(String(s._id)) || []).join(' | ')]);
    }
  },
  churches: {
    title: 'الكنائس',
    columns: ['المنطقة', 'كود الكنيسة', 'الكنيسة', 'خدام أولى', 'خدام ثانية', 'خدام ثالثة', 'خادمات أولى', 'خادمات ثانية', 'خادمات ثالثة', 'الحد لكل صف', 'تسجيلات المخدومين', 'الحالة'],
    rows: async () => {
      const settings = await getSettings(true);
      const [churches, regs] = await Promise.all([
        Church.find().populate('district', 'name code sortOrder').lean(),
        ChildRegistration.aggregate([{ $match: { status: 'registered' } }, { $group: { _id: '$church', n: { $sum: 1 } } }])
      ]);
      const rm = new Map(regs.map((r) => [String(r._id), r.n]));
      return churches
        .sort((a, b) => ((a.district?.sortOrder || 0) - (b.district?.sortOrder || 0)) || String(a.code).localeCompare(String(b.code)))
        .map((c) => {
          const st = seatStatus(c, settings);
          return [c.district?.name || '', `${c.district?.code || ''}${c.code || ''}`, c.name,
            st.male.grades[1].used, st.male.grades[2].used, st.male.grades[3].used, st.female.grades[1].used, st.female.grades[2].used, st.female.grades[3].used,
            st.male.grades[1].limit, rm.get(String(c._id)) || 0, c.isActive ? 'مفعّلة' : 'متوقفة'];
        });
    }
  },
  children: {
    title: 'المخدومين',
    columns: ['اسم المخدوم', 'النوع', 'الموبايل', 'كود الخادم', 'الخادم', 'الكنيسة', 'المنطقة', 'عدد الأنشطة', 'الأنشطة'],
    rows: async () => {
      const [children, regs] = await Promise.all([
        Child.find().populate('servant', 'fullName servantCode').populate('church', 'name').populate('district', 'name').sort({ fullName: 1 }).lean(),
        ChildRegistration.find({ status: 'registered' }).populate('activity', 'name').select('child activity').lean()
      ]);
      const byChild = new Map();
      regs.forEach((r) => {
        const k = String(r.child);
        if (!byChild.has(k)) byChild.set(k, []);
        byChild.get(k).push(r.activity ? r.activity.name : '');
      });
      return children.map((c) => {
        const acts = byChild.get(String(c._id)) || [];
        return [c.fullName, GENDER[c.gender], c.phone, c.servant?.servantCode || '', c.servant?.fullName || '', c.church?.name || '', c.district?.name || '', acts.length, acts.join(' | ')];
      });
    }
  },
  capacity: {
    title: 'سعة الفرق',
    columns: ['النشاط', 'الفريق', 'نوع السعة', 'السعة', 'المسجلين', 'محجوز (غير مستخدم)', 'المتبقي', 'نسبة الإشغال', 'السعر', 'الحالة'],
    rows: async () => (await capacityRows()).map((t) => [t.activity, t.team, t.capacityMode === 'unlimited' ? 'غير محدودة' : 'محدودة', t.capacity ?? '∞',
      t.registeredCount, t.heldCount, t.remaining ?? '∞', t.utilization === null ? '' : `${t.utilization}%`, t.price,
      t.overCapacity ? 'تجاوز السعة' : t.isFull ? 'مكتمل' : 'متاح'])
  }
};

function safeCell(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // CSV/formula injection guard
}

function addSheet(wb, title, columns, rows) {
  const ws = wb.addWorksheet(title.slice(0, 31), { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  ws.addRow(columns);
  rows.forEach((r) => ws.addRow(r));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F5257' } };
  head.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  head.height = 28;
  ws.columns.forEach((col, i) => {
    const longest = Math.max(String(columns[i] || '').length, ...rows.slice(0, 300).map((r) => String(r[i] ?? '').length));
    col.width = Math.min(60, Math.max(10, longest + 3));
  });
  if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}
const clean = (rows) => rows.map((r) => r.map((c) => (typeof c === 'number' ? c : safeCell(c))));

async function summaryRows() {
  const [servants, byGender, orders, regs, children, teams] = await Promise.all([
    User.countDocuments({ role: 'servant' }),
    User.aggregate([{ $match: { role: 'servant' } }, { $group: { _id: '$gender', n: { $sum: 1 } } }]),
    Order.aggregate([{ $match: { status: 'active' } }, { $group: { _id: '$paymentStatus', n: { $sum: 1 }, amount: { $sum: '$total' }, seats: { $sum: { $sum: '$items.quantity' } } } }]),
    ChildRegistration.aggregate([{ $match: { status: 'registered' } }, { $group: { _id: '$gender', n: { $sum: 1 } } }]),
    Child.countDocuments(),
    capacityRows()
  ]);
  const g = (arr, k) => (arr.find((x) => x._id === k) || {}).n || 0;
  const o = (k) => orders.find((x) => x._id === k) || { n: 0, amount: 0, seats: 0 };
  return [
    ['تاريخ التقرير', fmtDate(new Date())],
    ['إجمالي الخدام', servants], ['خدام (ذكور)', g(byGender, 'male')], ['خادمات (إناث)', g(byGender, 'female')],
    ['إجمالي الطلبات النشطة', orders.reduce((s, x) => s + x.n, 0)],
    ['طلبات مؤكدة الدفع', o('confirmed').n], ['طلبات قيد المراجعة', o('pending_verification').n],
    ['طلبات في انتظار الدفع', o('awaiting_payment').n], ['طلبات مرفوضة', o('rejected').n],
    ['الإيراد المتوقع (ج.م)', orders.reduce((s, x) => s + x.amount, 0)], ['الإيراد المؤكد (ج.م)', o('confirmed').amount],
    ['أماكن مدفوعة', o('confirmed').seats],
    ['تسجيلات المخدومين', regs.reduce((s, x) => s + x.n, 0)], ['تسجيلات (ذكور)', g(regs, 'male')], ['تسجيلات (إناث)', g(regs, 'female')],
    ['مخدومين فريدين', children],
    ['فرق مكتملة', teams.filter((t) => t.isFull).length], ['فرق تجاوزت السعة', teams.filter((t) => t.overCapacity).length]
  ];
}

/** One workbook with every sheet: summary + all datasets. */
router.get('/export/all', requirePerm('reports.export'), asyncHandler(async (req, res) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mahragan platform';
  wb.created = new Date();
  addSheet(wb, 'ملخص', ['البند', 'القيمة'], clean(await summaryRows()));
  let total = 0;
  for (const key of ['churches', 'servants', 'orders', 'payments', 'wallet', 'registrations', 'squads', 'children', 'capacity']) {
    const ds = DATASETS[key];
    const rows = clean(await ds.rows());
    total += rows.length;
    addSheet(wb, ds.title, ds.columns, rows);
  }
  await audit(req, 'report.export', 'Report', 'all', 'تصدير ملف Excel الشامل', { rows: total });
  const filename = encodeURIComponent(`mahragan-full-export-${new Date().toISOString().slice(0, 10)}.xlsx`);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  await wb.xlsx.write(res);
  res.end();
}));

router.get('/export/:dataset', requirePerm('reports.export'), asyncHandler(async (req, res) => {
  const ds = DATASETS[req.params.dataset];
  if (!ds) throw httpError(404, 'نوع التصدير غير موجود');
  const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
  const rows = clean(await ds.rows());
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = encodeURIComponent(`${req.params.dataset}-${stamp}.${format}`);
  await audit(req, 'report.export', 'Report', req.params.dataset, `تصدير ${ds.title} (${format})`, { rows: rows.length });
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
  res.setHeader('Cache-Control', 'no-store');
  if (format === 'csv') {
    const esc = (c) => `"${String(c).replace(/"/g, '""')}"`;
    const csv = [ds.columns, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
    res.type('text/csv; charset=utf-8');
    return res.send(`﻿${csv}`);
  }
  const wb = new ExcelJS.Workbook();
  addSheet(wb, ds.title, ds.columns, rows);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  await wb.xlsx.write(res);
  res.end();
}));

module.exports = router;
