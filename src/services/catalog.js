'use strict';
const { describe } = require('./capacity');

const GENDER_LABEL = { male: 'بنين', female: 'بنات' };

function isPast(d) {
  return d && new Date(d).getTime() < Date.now();
}

function requiresBirthCertificate(activity, category) {
  if (activity.birthCertificate === 'required') return true;
  if (activity.birthCertificate === 'not_required') return false;
  return !!(category && category.requiresBirthCertificate);
}

/** Can a servant buy this team right now? Returns null if OK, otherwise an Arabic reason. */
function purchaseBlock(team, activity, settings, servantGender) {
  if (!settings.marketplaceOpen) return 'المتجر مغلق حالياً';
  if (!activity || !activity.isActive) return 'النشاط غير متاح';
  if (!team || !team.isActive) return 'الفريق غير متاح';
  if (!team.purchaseOpen) return 'الشراء مغلق لهذا الفريق';
  if (isPast(activity.purchaseDeadline)) return 'انتهى موعد الشراء لهذا النشاط';
  // boys and girls are always separate: a male servant buys only boys' teams and a female servant only girls'
  if (servantGender && team.genderRule !== servantGender) {
    return `هذا الفريق مخصص لـ${GENDER_LABEL[team.genderRule] || 'نوع آخر'} — ${servantGender === 'male' ? 'الخادم يشتري فرق البنين فقط' : 'الخادمة تشتري فرق البنات فقط'}`;
  }
  const cap = describe(team);
  if (cap.isFull) return 'الفريق مكتمل العدد';
  return null;
}

/** Shapes an activity + its teams for the marketplace (public-safe fields only). */
function presentActivity(activity, teams, settings, viewerGender) {
  const category = activity.category && activity.category.name ? activity.category : null;
  // a signed-in servant only sees the teams of their own gender
  const visible = viewerGender ? teams.filter((t) => t.genderRule === viewerGender) : teams;
  const presentedTeams = visible.map((t) => {
    const cap = describe(t);
    return {
      _id: t._id,
      name: t.name,
      description: t.description,
      price: t.price,
      genderRule: t.genderRule,
      ...cap,
      heldCount: undefined,
      purchasable: !purchaseBlock(t, activity, settings, viewerGender),
      purchaseBlockedReason: purchaseBlock(t, activity, settings, viewerGender)
    };
  });
  const prices = presentedTeams.map((t) => t.price);
  return {
    _id: activity._id,
    name: activity.name,
    code: activity.code || '',
    summary: activity.summary,
    description: activity.description,
    category: category ? { _id: category._id, name: category.name, color: category.color, icon: category.icon } : null,
    coverImage: activity.coverImage ? activity.coverImage.url : '',
    attachments: (activity.attachments || []).map((a) => ({ name: a.name, url: a.url })),
    purchaseDeadline: activity.purchaseDeadline,
    registrationDeadline: activity.registrationDeadline,
    purchaseClosed: isPast(activity.purchaseDeadline),
    registrationClosed: isPast(activity.registrationDeadline),
    requiresBirthCertificate: requiresBirthCertificate(activity, category),
    childFields: activity.childFields || [],
    participation: activity.participation || 'individual',
    squadSize: activity.squadSize || { min: 1, max: 10 },
    // team activities are sold per whole team (price = one team), individual ones per child
    priceUnit: activity.participation === 'team' ? 'team' : 'child',
    genders: [...new Set(teams.map((t) => t.genderRule))],
    minPrice: prices.length ? Math.min(...prices) : null,
    maxPrice: prices.length ? Math.max(...prices) : null,
    teams: presentedTeams,
    availableTeams: presentedTeams.filter((t) => t.purchasable).length
  };
}

module.exports = { isPast, requiresBirthCertificate, purchaseBlock, presentActivity, GENDER_LABEL };
