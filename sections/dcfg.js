/* إعدادات الدليفري من لوحة التحكم (4/12) — panel/delivery في Firestore. مستند مش موجود أو ناقص = القيم دي (زي ما كان قبل اللوحة).
   بيستخدمه: sections/delivery.js (الكاشير/الأدمن) + sections/driver.js (المندوب) + sections/panel.js (التعديل) + السيرفر (deliv_sync.py بيقرا نفس المستند).
   المنطقة: n = الاسم (بيتسجل على الأوردر) · s = اسم قصير للشارة · c = عمولة المندوب (ج) · late = عليها وعد الوقت وتنبيه التأخير ·
            w = كلمات في عنوان العميل بتقترحها · off = متوقفة (بتختفي من الاختيار، والأوردرات القديمة بتفضل باسمها) · a = أسماء قديمة لنفس المنطقة */
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const DCFG_DEFAULT = {
  zones: [
    { n: 'داخل المعمورة الشاطئ', s: 'داخل', c: 0, late: true, w: ['شاط', 'معمور'] },
    { n: 'خارج المعمورة', s: 'خارج', c: 5, late: false, w: ['بلد', 'اصلاح', 'مندره', 'ابو قير', 'ابوقير', 'سموحه', 'بيطاش', 'سيوف', 'عجمي', 'وادي القمر', 'عصافره', 'ميامي', 'منتزه', 'سيدي بشر', 'هانوفيل', 'شماعه'] },
  ],
  promiseMin: 30,          // وعد التوصيل: من الفاتورة للتسليم
  lateMin: 20,             // تنبيه: أوردر من السيستم من غير مندوب بقاله كام دقيقة
  dayStart: 9,             // اليوم التشغيلي بيبدأ الساعة كام (9ص → 9ص)
  sellers: ['عبد ربه', 'اسراء', 'عادل', 'ايه', 'ايمان', 'د*أنس', 'كريم', 'طارق', 'العربي'],   // «الموظف المسئول» في الأوردر اليدوي
  siren: true,             // صوت فاتورة توصيل جديدة
};

export const nrm = t => String(t || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ً-ْ]/g, '');
const clean = c => {
  const d = DCFG_DEFAULT, o = { ...d, ...(c || {}) };
  o.zones = Array.isArray(o.zones) && o.zones.length ? o.zones.filter(z => z && z.n).map(z => ({ s: z.n, c: 0, late: true, w: [], a: [], ...z, c: +z.c || 0 })) : d.zones;
  ['promiseMin', 'lateMin', 'dayStart'].forEach(k => { const v = +o[k]; o[k] = Number.isFinite(v) && v >= 0 ? v : d[k]; });
  o.sellers = Array.isArray(o.sellers) ? o.sellers.filter(Boolean) : d.sellers;
  o.siren = o.siren !== false;
  return o;
};

export async function loadDcfg(db) {
  try { const s = await getDoc(doc(db, 'panel', 'delivery')); return clean(s.exists() ? s.data() : null); }
  catch (e) { return clean(null); }        // القواعد لسه متنشرتش / مفيش نت = القيم الافتراضية
}

/* أدوات بتتبني من الإعدادات */
export function tools(C) {
  const byName = new Map();
  C.zones.forEach(z => { byName.set(z.n, z); (z.a || []).forEach(x => byName.set(x, z)); });
  const zoneOf = name => byName.get(name) || { n: name || '', s: name || '—', c: 0, late: true, w: [] };
  return {
    C, zoneOf,
    zones: C.zones.filter(z => !z.off),                         // اللي بتظهر في الاختيار
    names: C.zones.map(z => z.n),                               // كل الأسماء (للفلتر)
    noLate: o => !zoneOf(o.zone).late,                          // مالهاش وعد وقت ولا تنبيه تأخير
    commFor: zone => zoneOf(zone).c,
    commOf: o => o.comm != null ? o.comm : zoneOf(o.zone).c,    // المتخزنة وقت التسليم، وللقديم بالسعر الحالي
    PROMISE: C.promiseMin * 60000,
    LATE_SINGLE: C.lateMin * 60000,
    DAY_H: C.dayStart,
    // لو العنوان فيه كلمات من منطقتين: اللي تحت في القايمة بتكسب (زي «المعمورة البلد» = خارج)
    suggest(district) {
      const t = nrm(district); if (!t || t === '0') return '';
      for (const z of [...C.zones].reverse()) if (!z.off && (z.w || []).some(k => k && t.includes(nrm(k)))) return z.n;
      return '';
    },
  };
}
