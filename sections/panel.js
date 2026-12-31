/* لوحة التحكم (4/12)
   المرحلة 1 — الخواص: panel/config = {features: {مفتاح: true/false}, at, by}. مفتاح مش موجود = شغّال. الإيقاف = إخفاء التبويب (البيانات باقية).
   المرحلة 2 — الدليفري: panel/delivery (المناطق والعمولة ووعد الوقت والتنبيه وبداية اليوم وأسماء الموظفين والصفارة) — شوف sections/dcfg.js.
   المرحلة 5 — السيرفر والبوت: panel/server = {targets: {'2026-12': {cash, social}}, sched: {مفتاح: قيمة}} — السيرفر بيقراه كل 10 دقايق (srvcfg.py).
   كل حفظ بيتسجل في panel_log {sec, before, after, by, at} — بيتكتب بس، ومنه زرار «رجّع». */
import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, addDoc, collection, getDocs, query, orderBy, limit, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { DCFG_DEFAULT, loadDcfg } from "./dcfg.js?v=1";

const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CSS = `
.pnl .grp{margin:14px 0 6px;font-weight:700;color:var(--muted);font-size:13px}
.pnl .row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 4px;border-bottom:1px solid var(--line)}
.pnl .row b{display:block}
.pnl .row small{color:var(--muted);font-size:12.5px}
.pnl .sw{position:relative;flex:0 0 auto;width:52px;height:30px}
.pnl .sw input{opacity:0;width:100%;height:100%;margin:0;cursor:pointer;position:absolute;inset:0;z-index:1}
.pnl .sw span{position:absolute;inset:0;border-radius:99px;background:#cbd5e1;transition:.2s}
.pnl .sw span:after{content:"";position:absolute;top:3px;right:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:.2s}
.pnl .sw input:checked+span{background:var(--green)}
.pnl .sw input:checked+span:after{right:25px}
.pnl .sw input:disabled{cursor:not-allowed}
.pnl .row.chg{background:var(--amber-soft)}
.pnl .bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:14px}
.pnl .log{font-size:13px}
.pnl .log .it{padding:9px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:10px;align-items:center}
.pnl .secs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}
.pnl .secs button{min-height:44px}
.pnl .zn{border:1px solid var(--line);border-radius:12px;padding:10px;margin:8px 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:end}
.pnl .zn.off{opacity:.6}
.pnl .zn label{font-size:12.5px;color:var(--muted);display:block;margin-bottom:3px}
.pnl .zn input[type=text],.pnl .zn input[type=number],.pnl .num input,.pnl textarea{width:100%;min-height:42px}
.pnl .zn .wide{grid-column:1/-1}
.pnl .ck{display:flex;align-items:center;gap:6px;min-height:42px;font-size:14px}
.pnl .num{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:8px 0}
.pnl .num label{font-size:13px;color:var(--muted);display:block;margin-bottom:3px}
.pnl .err{color:var(--red);font-weight:600}
.pnl .hrs{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.pnl .hrs label{position:relative;display:inline-flex;align-items:center;justify-content:center;min-width:56px;min-height:44px;padding:0 8px;border:1px solid var(--line);border-radius:10px;font-size:13.5px;cursor:pointer;background:#fff}
.pnl .hrs label.on{background:var(--green);color:#fff;border-color:var(--green)}
.pnl .hrs input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.pnl .sch select{min-height:42px;width:100%}
@media (prefers-reduced-motion:reduce){.pnl .sw span,.pnl .sw span:after{transition:none}}`;

let ROOT, ROLE, DEF, H = {}, CUR = {}, DCUR = null, DRAW = null, LOG = [], SEC = 'feat', STAFF = null, CCUR = null, PCUR = null, VCUR = null, VERR = '';
const db = () => getFirestore(getApp());
const who = () => { const u = getAuth(getApp()).currentUser; return u ? String(u.email || '').split('@')[0] : '?'; };
const isOn = (f, k) => f[k] !== false;
const fmt = ts => { try { return ts.toDate().toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return '—'; } };
const adm = () => ROLE === 'admin';

/* ---------- السجل ---------- */
function featDiff(before, after) {
  const ch = DEF.filter(d => isOn(before || {}, d.k) !== isOn(after || {}, d.k));
  return ch.length ? ch.map(d => `${d.label}: ${isOn(after, d.k) ? 'اتشغّل' : 'اتقفل'}`).join(' · ') : 'من غير تغيير';
}
function delDiff(b, a) {
  b = b || DCFG_DEFAULT; a = a || {}; const out = [];
  const zb = new Map((b.zones || []).map(z => [z.n, z])), za = new Map((a.zones || []).map(z => [z.n, z]));
  (a.zones || []).forEach(z => { const o = zb.get(z.n) || (z.a || []).map(x => zb.get(x)).find(Boolean) || [...zb.values()].find(x => (x.a || []).includes(z.n));
    if (!o) out.push(`منطقة جديدة: ${z.n}`);
    else { if (o.n !== z.n) out.push(`«${o.n}» بقت «${z.n}»`); if (+o.c !== +z.c) out.push(`عمولة ${z.n}: ${o.c} ← ${z.c} ج`);
      if (!!o.off !== !!z.off) out.push(`${z.n}: ${z.off ? 'اتوقفت' : 'رجعت'}`); if (!!o.late !== !!z.late) out.push(`${z.n}: وعد الوقت ${z.late ? 'اتشغّل' : 'اتقفل'}`);
      if (String(o.w || []) !== String(z.w || [])) out.push(`كلمات ${z.n}`); if ((o.s || '') !== (z.s || '')) out.push(`الاسم القصير لـ ${z.n}`); } });
  (b.zones || []).forEach(z => { if (!za.has(z.n) && !(a.zones || []).some(x => (x.a || []).includes(z.n) || (z.a || []).includes(x.n))) out.push(`اتشالت: ${z.n}`); });
  [['promiseMin', 'وعد التوصيل', 'د'], ['lateMin', 'تنبيه التأخير', 'د'], ['dayStart', 'بداية اليوم', 'الساعة']].forEach(([k, l, u]) => { if (+b[k] !== +a[k]) out.push(`${l}: ${b[k]} ← ${a[k]} ${u}`); });
  if (String(b.sellers || []) !== String(a.sellers || [])) out.push('أسماء الموظفين');
  if ((b.siren !== false) !== (a.siren !== false)) out.push(`الصفارة ${a.siren !== false ? 'اتشغّلت' : 'اتقفلت'}`);
  return out.join(' · ') || 'من غير تغيير';
}
function staffDiff(b, a) {
  const out = []; Object.keys(a || {}).forEach(code => { const o = (b || {})[code] || {}, n = a[code] || {}, nm = n.n || o.n || code;
    if (!!o.off !== !!n.off) out.push(`${nm}: ${n.off ? 'اتخفى من جهاز الكاشير' : 'رجع لجهاز الكاشير'}`);
    if ((o.name || '') !== (n.name || '')) out.push(`${nm}: الاسم في الجهاز «${n.name || nm}»`);
    if (String(o.ord ?? '') !== String(n.ord ?? '')) out.push(`${nm}: الترتيب ${n.ord === '' || n.ord == null ? 'تلقائي' : +n.ord + 1}`);
    if (n.added) out.push(`موظف جديد: ${nm} (كود ${code})`); });
  return out.join(' · ') || 'من غير تغيير';
}
function cashDiff(b, a) {
  b = b || window.CASH_DEF || {}; a = a || {}; const out = [];
  [['tol', 'السماح', 'ج'], ['float', 'الأرضية', 'ج'], ['dayStart', 'بداية اليوم', '']].forEach(([k, l, u]) => { if (+b[k] !== +a[k]) out.push(`${l}: ${b[k]} ← ${a[k]} ${u}`); });
  if ((b.surplusCharged !== false) !== (a.surplusCharged !== false)) out.push(`الزيادة ${a.surplusCharged !== false ? 'بقت بتتخصم' : 'مبقتش بتتخصم'}`);
  if (String(b.expTypes || []) !== String(a.expTypes || [])) out.push('أنواع المصاريف');
  if (!!b.toPayroll !== !!a.toPayroll) out.push(`خصم العجز من المرتب ${a.toPayroll ? 'اتشغّل' : 'اتقفل'}`);
  return out.join(' · ') || 'من غير تغيير';
}
function payDiff(b, a) {
  b = b || window.PAY_DEF || {}; a = a || {}; const out = [];
  if (+b.socialEach !== +a.socialEach) out.push(`حافز السوشيال: ${b.socialEach} ← ${a.socialEach} ج`);
  if (+b.socialCutPct !== +a.socialCutPct) out.push(`خصم أوردرات السوشيال: ${b.socialCutPct}% ← ${a.socialCutPct}%`);
  if (b.socialFrom !== a.socialFrom) out.push(`السوشيال من ${a.socialFrom}`);
  if (b.socialMark !== a.socialMark) out.push(`علامة السوشيال «${a.socialMark}»`);
  if (String(b.weekly || []) !== String(a.weekly || [])) out.push('القبض الأسبوعي');
  if (String(b.fakeCust || []) !== String(a.fakeCust || [])) out.push('العملاء الوهميين');
  if (b.posFrom !== a.posFrom) out.push(`كروت الآجل من ${a.posFrom}`);
  return out.join(' · ') || 'من غير تغيير';
}
const money = n => Math.round(+n || 0).toLocaleString('en-US');
const MN = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const mName = k => `${MN[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
const diffText = x => x.sec === 'server' ? '🤖 ' + srvDiff(x.before, x.after) : x.sec === 'delivery' ? '🛵 ' + delDiff(x.before, x.after) : x.sec === 'staff' ? '👥 ' + staffDiff(x.before, x.after)
  : x.sec === 'cash' ? '💰 ' + cashDiff(x.before, x.after) : x.sec === 'pay' ? '💵 ' + payDiff(x.before, x.after) : featDiff(x.before, x.after);

async function load() {
  try { const s = await getDoc(doc(db(), 'panel', 'config')); CUR = (s.exists() && s.data().features) || {}; } catch (e) { CUR = {}; }
  try { const s = await getDoc(doc(db(), 'panel', 'delivery')); DCUR = s.exists() ? s.data() : null; } catch (e) { DCUR = null; }
  try { const s = await getDoc(doc(db(), 'panel', 'cash')); CCUR = s.exists() ? s.data() : null; } catch (e) { CCUR = null; }
  try { const s = await getDoc(doc(db(), 'panel', 'pay')); PCUR = s.exists() ? s.data() : null; } catch (e) { PCUR = null; }
  VERR = '';
  try { const s = await getDoc(doc(db(), 'panel', 'server')); VCUR = s.exists() ? s.data() : null; } catch (e) { VCUR = null; VERR = e.code || e.message; }
  try { LOG = (await getDocs(query(collection(db(), 'panel_log'), orderBy('at', 'desc'), limit(20)))).docs.map(d => d.data()); }
  catch (e) { LOG = []; }
}

function render() {
  ROOT.innerHTML = `<div class="card pnl"><h2 style="margin:0">⚙ لوحة التحكم</h2>
    <p class="sub" style="margin:4px 0 10px">${adm() ? 'أي تغيير هنا بيتسجل في السجل تحت، وتقدر ترجّعه بدوسة.' : 'اطلاع بس — مدير الفرع هو اللي بيغيّر.'}</p>
    <div class="secs"><button class="${SEC === 'feat' ? '' : 'ghost'}" data-sec="feat">🧩 الخواص</button><button class="${SEC === 'delivery' ? '' : 'ghost'}" data-sec="delivery">🛵 الدليفري</button><button class="${SEC === 'staff' ? '' : 'ghost'}" data-sec="staff">👥 الموظفين</button><button class="${SEC === 'cash' ? '' : 'ghost'}" data-sec="cash">💰 الخزنة</button><button class="${SEC === 'pay' ? '' : 'ghost'}" data-sec="pay">💵 المرتبات</button><button class="${SEC === 'server' ? '' : 'ghost'}" data-sec="server">🤖 السيرفر والبوت</button>${adm() && BOT_URL ? `<button class="${SEC === 'bot' ? '' : 'ghost'}" data-sec="bot">📝 ردود البوت</button>` : ''}</div>
    <div id="pnlBody"></div></div>
  <div class="card pnl"><h2 style="margin:0 0 6px">🕘 السجل</h2>
    ${LOG.length ? `<div class="log">${LOG.map((x, i) => `<div class="it"><div><b>${esc(diffText(x))}</b><br>
      <span class="sub">${fmt(x.at)} · ${esc(x.by || '')}${x.note ? ' · ' + esc(x.note) : ''}</span></div>
      ${adm() ? `<button class="sm ghost" data-undo="${i}">رجّع اللي قبله</button>` : ''}</div>`).join('')}</div>`
      : '<p class="sub">مفيش تغييرات لسه.</p>'}
  </div>`;
  ROOT.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => { SEC = b.dataset.sec; render(); });
  ROOT.querySelectorAll('[data-undo]').forEach(b => b.onclick = async () => {
    const x = LOG[+b.dataset.undo];
    if (!confirm(`هرجّع الإعدادات زي ما كانت قبل التغيير ده:\n${diffText(x)}\nمتأكد؟`)) return;
    if (x.sec === 'delivery') await saveDel(x.before || DCFG_DEFAULT, 'رجوع');
    else if (x.sec === 'staff') await undoStaff(x);
    else if (x.sec === 'cash') await saveCash(x.before || window.CASH_DEF, 'رجوع');
    else if (x.sec === 'pay') await savePay(x.before || window.PAY_DEF, 'رجوع');
    else if (x.sec === 'server' && x.after && x.after.order) await saveOrder((x.before && x.before.order) || ORD_DEF, 'رجوع');
    else if (x.sec === 'server' && x.after && x.after.sched) await saveSched((x.before && x.before.sched) || SCH_DEF, 'رجوع');
    else if (x.sec === 'server') await saveSrv((x.before && x.before.targets) || SRV_DEF.targets, 'رجوع');
    else await saveFeat(x.before || {}, 'رجوع');
  });
  if (SEC === 'delivery') renderDel(); else if (SEC === 'staff') renderStaff(); else if (SEC === 'cash') renderCash(); else if (SEC === 'pay') renderPay(); else if (SEC === 'server') renderSrv(); else if (SEC === 'bot' && adm() && BOT_URL) renderBot(); else renderFeat();
}

/* ---------- الخواص ---------- */
function renderFeat() {
  const B = ROOT.querySelector('#pnlBody'), groups = [...new Set(DEF.map(d => d.g))];
  B.innerHTML = `<p class="sub" style="margin:0">شغّل أو اقفل أي خاصية. المقفولة بتختفي من الشاشات عند الكل (إنت، والموظفين، وجهاز الكاشير) — والبيانات بتفضل زي ما هي، ولو رجّعتها بترجع بكل اللي فيها.</p>
    ${groups.map(g => `<div class="grp">${esc(g)}</div>` + DEF.filter(d => d.g === g).map(d => `
      <label class="row" data-k="${d.k}"><div><b>${esc(d.label)}</b><small>${esc(d.desc)}</small></div>
        <span class="sw"><input type="checkbox" data-k="${d.k}" ${isOn(CUR, d.k) ? 'checked' : ''} ${adm() ? '' : 'disabled'} aria-label="${esc(d.label)}"><span></span></span></label>`).join('')).join('')}
    ${adm() ? `<div class="bar"><button id="pnlSave" disabled>حفظ التغييرات</button><button class="ghost" id="pnlReset" disabled>إلغاء</button><span class="sub" id="pnlMsg"></span></div>` : ''}`;
  if (!adm()) return;
  const pending = () => { const f = {}; B.querySelectorAll('input[data-k]').forEach(i => { f[i.dataset.k] = i.checked; }); return f; };
  const changed = () => DEF.filter(d => isOn(CUR, d.k) !== pending()[d.k]);
  const refresh = () => {
    const ch = changed();
    B.querySelectorAll('.row').forEach(r => r.classList.toggle('chg', ch.some(d => d.k === r.dataset.k)));
    B.querySelector('#pnlSave').disabled = !ch.length; B.querySelector('#pnlReset').disabled = !ch.length;
    B.querySelector('#pnlMsg').textContent = ch.length ? `${ch.length} تغيير مستني الحفظ` : '';
  };
  B.querySelectorAll('input[data-k]').forEach(i => i.onchange = refresh);
  B.querySelector('#pnlReset').onclick = render;
  B.querySelector('#pnlSave').onclick = async () => {
    const after = pending(), off = changed().filter(d => !after[d.k]).map(d => d.label);
    if (off.length && !confirm(`هتقفل: ${off.join('، ')}.\nالتبويب هيختفي عند الكل (البيانات مش هتتمسح). متأكد؟`)) return;
    await saveFeat(after, '');
  };
}

async function saveFeat(after, note) {
  const clean = {}; DEF.forEach(d => { clean[d.k] = after[d.k] !== false; });
  await persist(async () => {
    await setDoc(doc(db(), 'panel', 'config'), { features: clean, at: serverTimestamp(), by: who() });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'features', before: { ...CUR }, after: clean, note });
  });
  window.applyFeatures && window.applyFeatures(CUR);
}

/* ---------- الدليفري ---------- */
const cfgNow = () => {   // المحفوظ، ولو مفيش = الافتراضي (اللي كان مكتوب في الكود)
  const d = DCUR || DCFG_DEFAULT;
  return { zones: (d.zones || DCFG_DEFAULT.zones).map(z => ({ s: '', c: 0, late: true, w: [], a: [], off: false, ...z })),
    promiseMin: d.promiseMin ?? DCFG_DEFAULT.promiseMin, lateMin: d.lateMin ?? DCFG_DEFAULT.lateMin, dayStart: d.dayStart ?? DCFG_DEFAULT.dayStart,
    sellers: d.sellers || DCFG_DEFAULT.sellers, siren: d.siren !== false };
};

function renderDel() {
  const B = ROOT.querySelector('#pnlBody'), ro = adm() ? '' : 'disabled';
  if (!DRAW) DRAW = JSON.parse(JSON.stringify(cfgNow()));
  const D = DRAW;
  B.innerHTML = `<p class="sub" style="margin:0">المناطق والعمولة والوقت لشاشة الدليفري وتطبيق المندوب. <b>إضافة مندوب أو حساب دخول ليه</b> من تبويب <a href="#" data-go12>🛵 الدليفري</a> نفسه.</p>
    <div class="grp">المناطق</div>
    ${D.zones.map((z, i) => `<div class="zn ${z.off ? 'off' : ''}" data-zi="${i}">
      <div><label>اسم المنطقة</label><input type="text" maxlength="60" data-f="n" value="${esc(z.n)}" ${ro}></div>
      <div><label>اسم قصير (للشارة)</label><input type="text" maxlength="15" data-f="s" value="${esc(z.s)}" ${ro}></div>
      <div><label>عمولة المندوب (ج)</label><input type="number" min="0" max="50" step="0.5" data-f="c" value="${z.c}" ${ro}></div>
      <label class="ck"><input type="checkbox" data-f="late" ${z.late ? 'checked' : ''} ${ro}> عليها وعد الوقت وتنبيه التأخير</label>
      <label class="ck"><input type="checkbox" data-f="off" ${z.off ? 'checked' : ''} ${ro}> متوقفة (مش بتظهر في الاختيار)</label>
      <div class="wide"><label>كلمات في عنوان العميل بتقترح المنطقة دي (افصل بـ ،)</label><input type="text" data-f="w" value="${esc((z.w || []).join('، '))}" ${ro}></div>
    </div>`).join('')}
    ${adm() ? '<button class="ghost sm" id="zAdd">+ منطقة جديدة</button>' : ''}
    <p class="sub" style="font-size:12.5px">لو العنوان فيه كلمات من منطقتين، اللي تحت في القايمة بتكسب. تغيير اسم منطقة مش بيبوّظ الأوردرات القديمة (الاسم القديم بيتحفظ معاها).</p>
    <div class="grp">الوقت</div>
    <div class="num">
      <div><label>وعد التوصيل (دقيقة من الفاتورة)</label><input type="number" min="5" max="180" data-n="promiseMin" value="${D.promiseMin}" ${ro}></div>
      <div><label>تنبيه: أوردر من غير مندوب بعد (دقيقة)</label><input type="number" min="1" max="120" data-n="lateMin" value="${D.lateMin}" ${ro}></div>
      <div><label>اليوم التشغيلي بيبدأ الساعة (0–23)</label><input type="number" min="0" max="23" data-n="dayStart" value="${D.dayStart}" ${ro}></div>
    </div>
    <div class="grp">«الموظف المسئول» في الأوردر اليدوي</div>
    <textarea id="dSel" rows="4" ${ro} placeholder="اسم في كل سطر">${esc(D.sellers.join('\n'))}</textarea>
    <label class="row"><div><b>🔔 صفارة فاتورة توصيل جديدة</b><small>صوت لما فاتورة توصيل تنزل من السيستم ومحدش أخدها</small></div>
      <span class="sw"><input type="checkbox" id="dSiren" ${D.siren ? 'checked' : ''} ${ro}><span></span></span></label>
    ${adm() ? `<div class="bar"><button id="dSave">حفظ إعدادات الدليفري</button><button class="ghost" id="dReset">إلغاء التعديلات</button>
      <button class="ghost" id="dDef">رجّع الإعدادات الأصلية</button><span class="sub" id="pnlMsg"></span></div>` : ''}`;
  B.querySelector('[data-go12]').onclick = e => { e.preventDefault(); window.atab && window.atab(12); };
  if (!adm()) return;
  const read = () => {
    B.querySelectorAll('[data-zi]').forEach(box => { const z = D.zones[+box.dataset.zi];
      box.querySelectorAll('[data-f]').forEach(i => { const f = i.dataset.f;
        z[f] = i.type === 'checkbox' ? i.checked : f === 'c' ? +i.value : f === 'w' ? i.value.split(/[،,]/).map(x => x.trim()).filter(Boolean) : i.value.trim(); }); });
    B.querySelectorAll('[data-n]').forEach(i => { D[i.dataset.n] = +i.value; });
    D.sellers = B.querySelector('#dSel').value.split('\n').map(x => x.trim()).filter(Boolean);
    D.siren = B.querySelector('#dSiren').checked;
  };
  B.querySelector('#zAdd').onclick = () => { read(); D.zones.push({ n: '', s: '', c: 0, late: true, w: [], a: [], off: false }); renderDel(); };
  B.querySelector('#dReset').onclick = () => { DRAW = null; renderDel(); };
  B.querySelector('#dDef').onclick = () => { DRAW = JSON.parse(JSON.stringify({ ...DCFG_DEFAULT, zones: DCFG_DEFAULT.zones.map(z => ({ s: '', c: 0, late: true, w: [], a: [], off: false, ...z })) })); renderDel();
    B.querySelector('#pnlMsg').textContent = 'اترجّعت القيم الأصلية في الخانات — دوس «حفظ» علشان تتطبق'; };
  B.querySelector('#dSave').onclick = async () => {
    read();
    const before = cfgNow(), err = validate(D, before);
    if (err) { B.querySelector('#pnlMsg').innerHTML = `<span class="err">⚠ ${esc(err)}</span>`; return; }
    // اسم اتغيّر ← الاسم القديم يتحفظ مع المنطقة (الأوردرات القديمة بتفضل تتعرف عليها)
    D.zones.forEach((z, i) => { const o = before.zones[i]; if (o && o.n && o.n !== z.n) z.a = [...new Set([...(z.a || []), o.n, ...(o.a || [])])].filter(x => x !== z.n); });
    const offN = D.zones.filter((z, i) => z.off && !(before.zones[i] || {}).off).map(z => z.n);
    if (offN.length && !confirm(`هتوقف: ${offN.join('، ')} — مش هتظهر في الاختيار (الأوردرات القديمة بتفضل). متأكد؟`)) return;
    await saveDel(D, '');
  };
}

function validate(D, before) {
  const act = D.zones.filter(z => !z.off);
  if (!act.length) return 'لازم منطقة واحدة على الأقل شغالة';
  if (D.zones.length > 30) return 'أقصى عدد 30 منطقة';
  const names = D.zones.map(z => z.n);
  if (names.some(n => !n)) return 'فيه منطقة من غير اسم';
  if (names.some(n => n.length > 60)) return 'اسم المنطقة أطول من 60 حرف';
  if (new Set(names).size !== names.length) return 'فيه اسمين مناطق متكررين';
  if (D.zones.some(z => !(z.c >= 0 && z.c <= 50))) return 'العمولة لازم تكون من 0 لـ 50 ج';
  if (!(D.promiseMin >= 5 && D.promiseMin <= 180)) return 'وعد التوصيل لازم من 5 لـ 180 دقيقة';
  if (!(D.lateMin >= 1 && D.lateMin <= 120)) return 'تنبيه التأخير لازم من 1 لـ 120 دقيقة';
  if (!(Number.isInteger(D.dayStart) && D.dayStart >= 0 && D.dayStart <= 23)) return 'بداية اليوم لازم ساعة من 0 لـ 23';
  if (D.sellers.length > 60) return 'أقصى عدد 60 اسم';
  return '';
}

async function saveDel(D, note) {
  const before = cfgNow();
  const clean = { zones: D.zones.map(z => ({ n: z.n, s: z.s || '', c: +z.c || 0, late: !!z.late, w: z.w || [], a: z.a || [], off: !!z.off })),
    promiseMin: +D.promiseMin, lateMin: +D.lateMin, dayStart: +D.dayStart, sellers: D.sellers || [], siren: D.siren !== false };
  await persist(async () => {
    await setDoc(doc(db(), 'panel', 'delivery'), { ...clean, at: serverTimestamp(), by: who() });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'delivery', before, after: clean, note });
    DRAW = null;                                   // اتحفظ ← الخانات تتملي من المحفوظ
  });
}


/* ---------- الموظفين (المرحلة 3) ----------
   staff/{uid}: stOff = مخفي من جهاز الكاشير ومتابعة العملاء · stName = الاسم في الجهاز · stOrd = الترتيب. فاضي = القوايم القديمة في الكود.
   موظف جديد = حساب دخول (emp<الكود>) بالرقم السري الافتراضي + staff — زي النشر بالظبط (محتاج التسجيل مفتوح في Firebase). */
const eff = v => { const D = window.ST_DEF; return D ? { off: D.stHidden(v), name: D.stName(v), ord: D.stOrd(v) } : { off: false, name: v.name, ord: 999 }; };
async function loadStaff() {
  const s = await getDocs(collection(db(), 'staff'));
  STAFF = s.docs.map(d => ({ uid: d.id, ...d.data() })).filter(v => v.code).sort((a, b) => eff(a).ord - eff(b).ord || String(a.name).localeCompare(String(b.name), 'ar'));
}
async function renderStaff() {
  const B = ROOT.querySelector('#pnlBody'), ro = adm() ? '' : 'disabled';
  if (!STAFF) { B.innerHTML = '<p class="sub">جاري تحميل الموظفين…</p>'; try { await loadStaff(); } catch (e) { B.innerHTML = `<p class="err">مقدرتش أقرا الموظفين: ${esc(e.code || e.message)}</p>`; return; } }
  B.innerHTML = `<p class="sub" style="margin:0">مين يظهر في قايمة <b>جهاز الكاشير</b> (التقفيل) و<b>متابعة العملاء</b>، وبأنهي اسم وترتيب. الموظف اللي ساب الشغل: اقفله هنا (كشوفه القديمة بتفضل).
    <br><small>لقفل دخوله نهائياً: Firebase Console ← Authentication ← Disable.</small></p>
    <div class="scroll"><table><tr><th>الكود</th><th>الاسم في المرتبات</th><th>في جهاز الكاشير</th><th>الاسم في الجهاز</th><th>الترتيب</th></tr>
    ${STAFF.map((v, i) => { const e = eff(v); return `<tr data-si="${i}"><td>${esc(v.code)}</td><td>${esc(v.name)}${v.job ? `<br><small class="sub">${esc(v.job)}</small>` : ''}</td>
      <td><span class="sw"><input type="checkbox" data-sf="on" ${e.off ? '' : 'checked'} ${ro} aria-label="يظهر في جهاز الكاشير"><span></span></span></td>
      <td><input type="text" maxlength="30" data-sf="name" value="${esc(v.stName || '')}" placeholder="${esc(e.name)}" ${ro} style="min-width:120px;min-height:42px"></td>
      <td><input type="number" min="0" max="999" data-sf="ord" value="${v.stOrd ?? ''}" placeholder="${e.ord === 999 ? 'آخر' : e.ord + 1}" ${ro} style="width:80px;min-height:42px"></td></tr>`; }).join('')}
    </table></div>
    ${adm() ? `<div class="bar"><button id="sSave">حفظ</button><span class="sub" id="pnlMsg"></span></div>
    <div class="grp">➕ موظف جديد</div>
    <div class="num"><div><label>كود البصمة</label><input id="nCode" type="number" min="1" max="99999"></div>
      <div><label>الاسم (زي شيت المرتبات)</label><input id="nName" type="text" maxlength="60"></div>
      <div><label>الوظيفة</label><input id="nJob" type="text" maxlength="40"></div></div>
    <button class="ghost" id="nAdd">عمل حساب للموظف</button> <span class="sub" id="nMsg"></span>
    <p class="sub" style="font-size:12.5px">بيدخل بالكود والرقم السري الافتراضي، وبيتطلب منه يغيّره أول ما يدخل. لو ظهرت رسالة إن التسجيل مقفول: افتحه مؤقتاً من Firebase (Authentication ← Settings ← User actions ← Enable create) وجرّب تاني واقفله بعدها.</p>` : ''}`;
  if (!adm()) return;
  B.querySelector('#sSave').onclick = async () => {
    const before = {}, after = {}, writes = [];
    B.querySelectorAll('[data-si]').forEach(r => { const v = STAFF[+r.dataset.si], e = eff(v);
      const off = !r.querySelector('[data-sf="on"]').checked, name = r.querySelector('[data-sf="name"]').value.trim(), ordS = r.querySelector('[data-sf="ord"]').value.trim();
      const ord = ordS === '' ? '' : Math.max(0, Math.min(999, Math.round(+ordS - 1)));   // المكتوب 1 = أول واحد
      const old = { off: e.off, name: v.stName || '', ord: v.stOrd ?? '' };
      if (off !== old.off || name !== old.name || String(ord) !== String(old.ord)) {
        before[v.code] = { ...old, n: v.name }; after[v.code] = { off, name, ord, n: v.name };
        writes.push(setDoc(doc(db(), 'staff', v.uid), { stOff: off, stName: name, stOrd: ord }, { merge: true })); } });
    if (!writes.length) { B.querySelector('#pnlMsg').textContent = 'مفيش تغيير'; return; }
    await persist(async () => { await Promise.all(writes);
      await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'staff', before, after, note: '' }); STAFF = null; });
  };
  B.querySelector('#nAdd').onclick = async () => {
    const m = B.querySelector('#nMsg'), code = String(+B.querySelector('#nCode').value || ''), name = B.querySelector('#nName').value.trim(), job = B.querySelector('#nJob').value.trim();
    if (!code || code === '0' || !name) { m.textContent = 'اكتب الكود والاسم'; return; }
    if (STAFF.some(v => String(v.code) === code)) { m.textContent = 'الكود ده متسجل لموظف تاني'; return; }
    m.textContent = 'بعمل الحساب…';
    try {
      const app2 = getApps().find(a => a.name === 'panelAcct') || initializeApp(getApp().options, 'panelAcct'), a2 = getAuth(app2);
      const cr = await createUserWithEmailAndPassword(a2, H.emailFor(code), H.defPass(code)); await signOut(a2);
      await setDoc(doc(db(), 'staff', cr.user.uid), { code, name, job }, { merge: true });
      await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'staff', before: {}, after: { [code]: { n: name, added: true } }, note: '' });
      STAFF = null; await load(); render();
      ROOT.querySelector('#nMsg').innerHTML = `✔ اتعمل — الدخول بالكود <b>${esc(code)}</b> والرقم السري <b>${esc(H.defPass(code))}</b> (هيتطلب منه يغيّره)`;
    } catch (e) {
      m.textContent = e.code === 'auth/admin-restricted-operation' ? '⚠ التسجيل مقفول في Firebase — افتحه مؤقتاً (الخطوات تحت) وجرّب تاني'
        : e.code === 'auth/email-already-in-use' ? '⚠ الكود ده ليه حساب دخول قبل كده (ممكن موظف قديم) — كلّمني' : '⚠ ' + (e.code || e.message);
    }
  };
}
async function undoStaff(x) {
  if (!STAFF) await loadStaff();
  const writes = [];
  Object.entries(x.before || {}).forEach(([code, o]) => { const v = STAFF.find(s => String(s.code) === code); if (!v) return;
    writes.push(setDoc(doc(db(), 'staff', v.uid), { stOff: !!o.off, stName: o.name || '', stOrd: o.ord ?? '' }, { merge: true })); });
  if (!writes.length) { alert('ده إضافة موظف — مينفعش يترجع من هنا (اقفله من القايمة بدل كده)'); return; }
  await persist(async () => { await Promise.all(writes);
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'staff', before: x.after, after: x.before, note: 'رجوع' }); STAFF = null; });
}

/* ---------- الخزنة (المرحلة 3) ---------- panel/cash — كل تقفيلة بتتحفظ بقواعدها، فالتغيير بيمشي على الجديد بس */
const cashNow = () => ({ ...(window.CASH_DEF || {}), ...(CCUR || {}) });
function renderCash() {
  const B = ROOT.querySelector('#pnlBody'), ro = adm() ? '' : 'disabled', C = cashNow();
  B.innerHTML = `<p class="sub" style="margin:0">قواعد تقفيل الخزنة. التغيير بيمشي على التقفيلات الجديدة بس — كل تقفيلة قديمة محفوظة بقواعدها.</p>
    <div class="num">
      <div><label>السماح في العجز/الزيادة (ج)</label><input type="number" min="0" max="1000" step="1" data-c="tol" value="${C.tol}" ${ro}></div>
      <div><label>الأرضية اللي بتفضل في الدرج (ج)</label><input type="number" min="0" max="100000" step="50" data-c="float" value="${C.float}" ${ro}></div>
      <div><label>اليوم التشغيلي بيبدأ الساعة (0–23)</label><input type="number" min="0" max="23" data-c="dayStart" value="${C.dayStart}" ${ro}></div>
    </div>
    <label class="row"><div><b>الزيادة (فوق السماح) بتتخصم من اللي قفل</b><small>زي العجز بالظبط</small></div><span class="sw"><input type="checkbox" id="cSur" ${C.surplusCharged !== false ? 'checked' : ''} ${ro}><span></span></span></label>
    <label class="row"><div><b>خصم العجز من المرتب</b><small>لو اشتغل: الخصم بيتضاف للكشف وقت النشر، والموظف بيشوف «بتتخصم من المرتب»</small></div><span class="sw"><input type="checkbox" id="cPay" ${C.toPayroll ? 'checked' : ''} ${ro}><span></span></span></label>
    <div class="grp">أنواع المصاريف اللي الكاشير بيختار منها (نوع في كل سطر)</div>
    <textarea id="cExp" rows="5" ${ro}>${esc((C.expTypes || []).join('\n'))}</textarea>
    <p class="sub" style="font-size:12.5px">«سلفة لموظف» لازم تفضل — مربوطة بتبويب المسحوبات.</p>
    ${adm() ? '<div class="bar"><button id="cSave">حفظ إعدادات الخزنة</button><span class="sub" id="pnlMsg"></span></div>' : ''}`;
  if (!adm()) return;
  B.querySelector('#cSave').onclick = async () => {
    const v = { tol: +B.querySelector('[data-c="tol"]').value, float: +B.querySelector('[data-c="float"]').value, dayStart: +B.querySelector('[data-c="dayStart"]').value,
      surplusCharged: B.querySelector('#cSur').checked, toPayroll: B.querySelector('#cPay').checked,
      expTypes: [...new Set(B.querySelector('#cExp').value.split('\n').map(x => x.trim()).filter(Boolean))] };
    const err = !(v.tol >= 0 && v.tol <= 1000) ? 'السماح من 0 لـ 1000' : !(v.float >= 0 && v.float <= 100000) ? 'الأرضية من 0 لـ 100000'
      : !(Number.isInteger(v.dayStart) && v.dayStart >= 0 && v.dayStart <= 23) ? 'بداية اليوم ساعة من 0 لـ 23'
      : !v.expTypes.length || v.expTypes.length > 20 ? 'أنواع المصاريف من 1 لـ 20' : !v.expTypes.includes('سلفة لموظف') ? '«سلفة لموظف» لازم تفضل في الأنواع' : '';
    if (err) { B.querySelector('#pnlMsg').innerHTML = `<span class="err">⚠ ${esc(err)}</span>`; return; }
    if (v.toPayroll && !cashNow().toPayroll && !confirm('هتشغّل خصم عجز الخزنة من المرتب — هيتضاف على الكشوف من النشر الجاي. متأكد؟')) return;
    await saveCash(v, '');
  };
}
async function saveCash(v, note) {
  const before = cashNow(), clean = { tol: +v.tol, float: +v.float, dayStart: +v.dayStart, surplusCharged: v.surplusCharged !== false, toPayroll: !!v.toPayroll, expTypes: v.expTypes || [] };
  await persist(async () => {
    await setDoc(doc(db(), 'panel', 'cash'), { ...clean, at: serverTimestamp(), by: who() });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'cash', before, after: clean, note });
  });
  window.applyCash && window.applyCash(clean);
}

/* ---------- المرتبات (المرحلة 4) ---------- panel/pay */
const payNow = () => ({ ...(window.PAY_DEF || {}), ...(PCUR || {}) });
const codes = v => [...new Set(String(v || '').split(/[\s،,]+/).map(x => x.trim()).filter(x => /^\d{1,7}$/.test(x)))];
function renderPay() {
  const B = ROOT.querySelector('#pnlBody'), ro = adm() ? '' : 'disabled', C = payNow();
  B.innerHTML = `<p class="sub" style="margin:0">حاجات بتدخل في حساب الكشف وقت النشر. <b>قواعد التأخير والغياب وعمولة البوشينج وأوزان التقييم</b> مكانها شيت «دليل_وافتراضات» في إكسل المرتبات.</p>
    <div class="grp">حافز أوردر السوشيال (للبائع عن كل فاتورة اسم العميل فيها العلامة)</div>
    <div class="num">
      <div><label>المبلغ لكل أوردر (ج) — 0 = مقفول</label><input type="number" min="0" max="100" step="0.5" data-p="socialEach" value="${C.socialEach}" ${ro}></div>
      <div><label>خصم من العدد قبل الحساب (%) — مرتجعات/أوردرات مش بتتم</label><input type="number" min="0" max="90" data-p="socialCutPct" value="${C.socialCutPct}" ${ro}></div>
      <div><label>من تاريخ</label><input type="date" data-p="socialFrom" value="${esc(C.socialFrom)}" ${ro}></div>
      <div><label>الكلمة في اسم العميل</label><input type="text" maxlength="20" data-p="socialMark" value="${esc(C.socialMark)}" ${ro}></div>
    </div>
    <div class="grp">تانية</div>
    <div class="num">
      <div><label>أكواد موظفين بيقبضوا أسبوعي (برا إجمالي المرتبات)</label><input type="text" data-p="weekly" value="${esc((C.weekly || []).join('، '))}" ${ro} placeholder="مثلاً 85"></div>
      <div><label>أكواد عملاء وهميين في السيستم (مش «فاتورة باسم عميل»)</label><input type="text" data-p="fakeCust" value="${esc((C.fakeCust || []).join('، '))}" ${ro}></div>
      <div><label>المسحوبات من كروت الآجل بتتخصم من تاريخ</label><input type="date" data-p="posFrom" value="${esc(C.posFrom)}" ${ro}></div>
    </div>
    <p class="sub" style="font-size:12.5px">التغيير بيمشي على أي نشر جديد للكشف. الكشوف المنشورة قبل كده متتغيرش لحد ما تنشرها تاني.</p>
    ${adm() ? '<div class="bar"><button id="pSave">حفظ إعدادات المرتبات</button><span class="sub" id="pnlMsg"></span></div>' : ''}`;
  if (!adm()) return;
  B.querySelector('#pSave').onclick = async () => {
    const g = k => B.querySelector(`[data-p="${k}"]`).value;
    const v = { socialEach: +g('socialEach'), socialCutPct: +g('socialCutPct'), socialFrom: g('socialFrom'), socialMark: g('socialMark').trim(),
      weekly: codes(g('weekly')), fakeCust: codes(g('fakeCust')), posFrom: g('posFrom') };
    const err = !(v.socialEach >= 0 && v.socialEach <= 100) ? 'حافز السوشيال من 0 لـ 100 ج' : !(v.socialCutPct >= 0 && v.socialCutPct <= 90) ? 'الخصم من 0 لـ 90%'
      : !/^\d{4}-\d{2}-\d{2}$/.test(v.socialFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(v.posFrom) ? 'اختار التواريخ' : !v.socialMark ? 'اكتب كلمة السوشيال' : '';
    if (err) { B.querySelector('#pnlMsg').innerHTML = `<span class="err">⚠ ${esc(err)}</span>`; return; }
    await savePay(v, '');
  };
}
async function savePay(v, note) {
  const before = payNow(), clean = { socialEach: +v.socialEach, socialCutPct: +v.socialCutPct, socialFrom: v.socialFrom, socialMark: v.socialMark || 'سوشيال',
    weekly: v.weekly || [], fakeCust: v.fakeCust || [], posFrom: v.posFrom };
  await persist(async () => {
    await setDoc(doc(db(), 'panel', 'pay'), { ...clean, at: serverTimestamp(), by: who() });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'pay', before, after: clean, note });
  });
  window.applyPay && window.applyPay(clean);
}

/* ---------- السيرفر والبوت (المرحلة 5) ---------- panel/server: الخطوة 1 أهداف الشهور (targets) · الخطوة 2 المواعيد وتشغيل/إيقاف الرسايل (sched) */
const SRV_DEF = { targets: { '2026-12': { cash: 1650000, social: 400000 } } };   // نفس المكتوب في daily_sales.MONTH_TARGETS
const tgtNow = () => JSON.parse(JSON.stringify({ ...SRV_DEF.targets, ...((VCUR && VCUR.targets) || {}) }));
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const nextMonth = k => { const y = +k.slice(0, 4), m = +k.slice(5); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const roundTo = (x, u) => { const q = x / u, f = Math.floor(q), r = q - f; return (r > .5 || (r === .5 && f % 2) ? f + 1 : f) * u; };   // نفس تقريب بايثون
function dayTarget(k, t) {   // نفس حساب السيرفر: daily_sales.targets_for
  const n = new Date(+k.slice(0, 4), +k.slice(5), 0).getDate(), day = roundTo((t.cash + t.social) / n, 100), soc = roundTo(t.social / n, 10);
  return { day, cash: day - soc, soc };
}
function renderSrv() {
  const B = ROOT.querySelector('#pnlBody');
  B.innerHTML = '<div id="tgtBox"></div><div id="ordBox"></div><div id="schBox"></div>';
  renderTgt(); renderOrder(); renderSched();
}
function renderTgt(draft) {
  const B = ROOT.querySelector('#tgtBox'), T = draft || tgtNow(), now = thisMonth(), ro = adm() && !VERR;
  // الشهر الحالي من غير هدف = بياخد آخر هدف قبله (زي السيرفر)، فبنعرضه كسطر علشان يتعدل
  const prev = Object.keys(T).filter(k => k <= now).sort().pop();
  if (!T[now]) T[now] = prev ? { ...T[prev] } : { cash: 0, social: 0 };
  const ks = Object.keys(T).sort(), open = ks.filter(k => k >= now), old = ks.filter(k => k < now);
  const line = (k, t) => { const d = dayTarget(k, t); return t.cash + t.social > 0 ? `الشهر ${money(t.cash + t.social)} ج = <b>${money(d.day)} في اليوم</b> (نقدي ${money(d.cash)} + سوشيال ${money(d.soc)})` : 'اكتب الهدف'; };
  B.innerHTML = `<div class="grp" style="margin-top:0">🎯 الأهداف</div><p class="sub" style="margin:0">هدف المبيعات اللي التقارير والبوت بيقارنوا بيه. الشهر اللي مالوش هدف بياخد آخر هدف قبله.</p>
    ${VERR ? `<p class="err">⚠ مقدرتش أقرا الإعدادات المحفوظة (${esc(VERR)}) — الأرقام دي الأساسية، والحفظ مقفول لحد ما تفتح الشاشة تاني.</p>` : ''}
    ${open.map(k => `<div data-m="${k}"><div class="grp" style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span>${mName(k)}${k === now ? ' (الشهر ده)' : ''}</span>
      ${ro && k > now ? `<button class="sm ghost" data-del="${k}">شيل</button>` : ''}</div>
      <div class="num">
        <div><label for="tc${k}">نقدي: المحل والتوصيل (ج في الشهر)</label><input id="tc${k}" type="number" inputmode="numeric" min="0" step="1000" data-t="cash" value="${T[k].cash}" ${ro ? '' : 'disabled'}></div>
        <div><label for="ts${k}">سوشيال (ج في الشهر)</label><input id="ts${k}" type="number" inputmode="numeric" min="0" step="1000" data-t="social" value="${T[k].social}" ${ro ? '' : 'disabled'}></div>
      </div><p class="sub" data-sum style="margin:6px 0 0">${line(k, T[k])}</p></div>`).join('')}
    ${old.length ? `<div class="grp">شهور فاتت</div>${old.slice(-6).reverse().map(k => `<p class="sub" style="margin:2px 0">${mName(k)}: ${line(k, T[k])}</p>`).join('')}` : ''}
    ${ro ? `<div class="bar"><button id="vSave">حفظ الأهداف</button><button class="ghost" id="vAdd">+ ${mName(nextMonth(open[open.length - 1]))}</button><span class="sub" id="pnlMsg"></span></div>
    <p class="sub" style="font-size:12.5px">السيرفر بياخد الجديد خلال 10 دقايق. تعديل هدف الشهر ده بيغيّر المقارنة في التقارير اللي تطلع بعد كده بس.</p>` : ''}`;
  if (!ro) return;
  const read = () => { const o = {}; old.forEach(k => { o[k] = T[k]; }); B.querySelectorAll('[data-m]').forEach(r => { const g = f => { const v = r.querySelector(`[data-t="${f}"]`).value.trim(); return v === '' ? NaN : +v; };
    o[r.dataset.m] = { cash: g('cash'), social: g('social') }; }); return o; };
  B.querySelectorAll('[data-t]').forEach(i => i.oninput = () => { const r = i.closest('[data-m]'), t = read()[r.dataset.m]; r.querySelector('[data-sum]').innerHTML = line(r.dataset.m, t); });
  B.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { const o = read(); delete o[b.dataset.del]; renderTgt(o); });
  B.querySelector('#vAdd').onclick = () => { const o = read(), last = open[open.length - 1]; o[nextMonth(last)] = { ...o[last] }; renderTgt(o); };
  B.querySelector('#vSave').onclick = async () => {
    const o = read(), bad = Object.keys(o).sort().find(k => { const { cash: c, social: s } = o[k]; return !(Number.isInteger(c) && Number.isInteger(s) && c >= 0 && s >= 0 && c + s > 0 && c <= 1e8 && s <= 1e8); });
    if (bad) { B.querySelector('#pnlMsg').innerHTML = `<span class="err">⚠ راجع أرقام ${mName(bad)}: أرقام صحيحة من غير كسور، والإجمالي أكبر من صفر</span>`; return; }
    const was = tgtNow(), diff = srvDiff({ targets: was }, { targets: o });
    const far = Object.keys(o).find(k => { const w = was[k] || was[Object.keys(was).filter(x => x < k).sort().pop()]; if (!w || k < now) return false; const r = (o[k].cash + o[k].social) / (w.cash + w.social); return r > 2 || r < .5; });
    if (far && !confirm(`هدف ${mName(far)} بقى ${money(o[far].cash + o[far].social)} ج في الشهر — فرق كبير عن اللي قبله. متأكد؟\n${diff}`)) return;
    await saveSrv(o, '');
  };
}
async function saveSrv(targets, note) {
  const before = { targets: tgtNow() };
  await persist(async () => {   // mergeFields: بيبدّل الأهداف كلها ويسيب باقي إعدادات السيرفر زي ما هي
    await setDoc(doc(db(), 'panel', 'server'), { targets, at: serverTimestamp(), by: who() }, { mergeFields: ['targets', 'at', 'by'] });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'server', before, after: { targets }, note });
  }, '✔ اتحفظ — السيرفر هياخده خلال 10 دقايق');
}

/* ---- الخطوة 2: المواعيد وتشغيل/إيقاف الرسايل — sched = {مفتاح: قيمة}، بنخزّن اللي اختلف عن الافتراضي بس (نفس القيم في srvcfg.SCHED_DEF و watch.DEFAULTS) ---- */
const SCH_DEF = {
  order_on: true, order_hours: [11, 12, 13, 21], crm_refresh_on: true, crm_hours: [12, 17, 20], site_on: true, site_hours: [9, 14, 19],
  offers_on: true, offers_hours: [9, 23], crm_report_on: true, crm_report_hour: 23, msg_alert_on: true, msg_every_h: 2, wa_replies_on: true,
  cust_on: true, cust_from: 9, cust_to: 24, late_on: true, late_days: [0, 2, 5], late_hour: 10, media_on: true, media_day: 5, media_hour: 9,
  state_bk_on: true, state_bk_hour: 22, report_time: '08:45' };
const schNow = () => ({ ...SCH_DEF, ...((VCUR && VCUR.sched) || {}) });
const hLab = h => h === 0 ? '12 بالليل' : h === 24 ? '12 بالليل (آخر اليوم)' : h === 12 ? '12 ضهر' : `${h % 12}${h < 12 ? ' ص' : ' م'}`;
const DAYS = [[5, 'السبت'], [6, 'الأحد'], [0, 'الاتنين'], [1, 'التلات'], [2, 'الأربع'], [3, 'الخميس'], [4, 'الجمعة']];
const dLab = d => (DAYS.find(x => x[0] === +d) || [0, '؟'])[1];
// t: hours = ساعات متعددة · days = أيام · hour/hourEnd = ساعة واحدة · every = كل X ساعة · day = يوم · time = وقت · on = مفتاح بس
const SCH = [
  ['📊 تقارير الصبح', [
    { k: 'report_time', t: 'time', l: 'ميعاد تقارير الصبح', d: 'مبيعات ومخزون وطلبية الموقع وغيرهم. السيرفر بيغيّر المهمة لوحده وبيبعتلك رسالة تأكيد (محاولة واحدة في اليوم). لو فشل بيقولك.' }]],
  ['🛒 الطلبية', [
    { on: 'order_on', k: 'order_hours', t: 'hours', l: 'تحديث الطلبية خلال اليوم', d: 'العلامات والتعديلات بتفضل زي ما هي. (طلبية الصبح جزء من تقارير الصبح)' }]],
  ['👥 متابعة العملاء', [
    { on: 'crm_refresh_on', k: 'crm_hours', t: 'hours', l: 'تحديث قوايم العملاء أوتوماتيك', d: 'زرار «تحديث» في صفحة العملاء بيفضل شغال في أي وقت.' },
    { on: 'crm_report_on', k: 'crm_report_hour', t: 'hour', l: 'رسالة متابعة العملاء (تقرير اليوم)', d: 'لازم تكون متفعّلة قبل كده بأمر «فعّل متابعة» في البوت — المفتاح ده بيقفلها بس.' }]],
  ['🌐 الموقع', [
    { on: 'site_on', k: 'site_hours', t: 'hours', l: 'نشر كتالوج الموقع أوتوماتيك', d: 'لازم يكون متفعّل قبل كده بأمر «موقع فعّل» — المفتاح ده بيقفله بس.' }]],
  ['🔔 تنبيهات جروب الفرع', [
    { on: 'cust_on', t: 'on', l: 'وصل صنف لطلب عميل', d: 'كل نص ساعة في ساعات التنبيهات تحت.' },
    { on: 'late_on', k: 'late_days', t: 'days', l: 'رسالة الطلبات المتأخرة', d: 'مرة في اليوم في الأيام دي، من الساعة اللي هتختارها.', k2: 'late_hour', t2: 'hour' },
    { on: 'msg_alert_on', k: 'msg_every_h', t: 'every', l: 'رسايل الماسنجر اللي مستنية رد', d: 'كل كام ساعة.' },
    { on: 'wa_replies_on', t: 'on', l: 'ردود العملاء على واتساب', d: 'كل 10 دقايق في ساعات التنبيهات.' },
    { on: 'offers_on', k: 'offers_hours', t: 'hours', l: 'نواقص العروض' },
    { k: 'cust_from', k2: 'cust_to', t: 'range', l: 'ساعات التنبيهات (وصل صنف · الماسنجر · ردود الواتساب)', d: 'برا الساعات دي مفيش تنبيهات.' }]],
  ['📣 الميديا باير والنسخة الاحتياطية', [
    { on: 'media_on', k: 'media_day', t: 'day', l: 'تقرير الميديا باير الأسبوعي', d: 'اليوم + الساعة.', k2: 'media_hour', t2: 'hour' },
    { on: 'state_bk_on', k: 'state_bk_hour', t: 'hour', l: 'نسخة الإعدادات الاحتياطية على تليجرام', d: 'بتتبعت مرة في اليوم بعد الساعة دي (لو فيه تغيير).' }]]];
const SCH_ITEMS = SCH.flatMap(g => g[1]);
const SCH_LABEL = {};
SCH_ITEMS.forEach(i => { if (i.on) SCH_LABEL[i.on] = i.l; if (i.k) SCH_LABEL[i.k] = i.l; });
SCH_LABEL.cust_to = SCH_LABEL.cust_from; SCH_LABEL.late_hour = 'ساعة رسالة المتأخر'; SCH_LABEL.media_hour = 'ساعة الميديا باير'; SCH_LABEL.report_time = 'ميعاد تقارير الصبح';
const schVal = (k, v) => typeof v === 'boolean' ? (v ? 'شغّال' : 'مقفول') : k === 'late_days' ? ((v || []).map(dLab).join('، ') || 'ولا يوم')
  : Array.isArray(v) ? ((v || []).map(hLab).join('، ') || 'ولا ساعة') : k === 'msg_every_h' ? `كل ${v} ساعة` : k === 'media_day' ? dLab(v) : k === 'report_time' ? v : hLab(+v);
function schedDiff(b, a) {
  b = { ...SCH_DEF, ...(b || {}) }; a = { ...SCH_DEF, ...(a || {}) };
  return Object.keys(SCH_DEF).filter(k => JSON.stringify(b[k]) !== JSON.stringify(a[k])).map(k => {
    const on = k.endsWith('_on'), base = SCH_ITEMS.find(i => i.on === k);
    return `${on && base ? base.l : (SCH_LABEL[k] || k)}${on ? '' : k.endsWith('_hour') || k === 'cust_from' || k === 'cust_to' ? ' (ساعة)' : ''}: ${schVal(k, b[k])} ← ${schVal(k, a[k])}`; }).join(' · ');
}
function srvDiff(b, a) {
  const out = [];
  if ((b && b.targets) || (a && a.targets)) {
    b = b || {}; a = a || {}; const bt = b.targets || {}, at = a.targets || {};
    const tx = t => `${money(t.cash)} نقدي + ${money(t.social)} سوشيال`;
    out.push(...[...new Set([...Object.keys(bt), ...Object.keys(at)])].sort().map(k => !at[k] ? `هدف ${mName(k)} اتشال` : !bt[k] ? `هدف ${mName(k)}: ${tx(at[k])}`
      : +bt[k].cash !== +at[k].cash || +bt[k].social !== +at[k].social ? `هدف ${mName(k)}: ${tx(bt[k])} ← ${tx(at[k])}` : '').filter(Boolean));
  }
  if ((b && b.sched) || (a && a.sched)) { const d = schedDiff(b && b.sched, a && a.sched); if (d) out.push(d); }
  if ((b && b.order) || (a && a.order)) { const d = ordDiff(b && b.order, a && a.order); if (d) out.push(d); }
  return out.join(' · ') || 'من غير تغيير';
}
/* ---- الخطوة 3: قواعد الطلبية وحد نواقص العروض — order = {مفتاح: رقم} (نفس القيم في srvcfg.ORDER_DEF) ---- */
const ORD_DEF = { a_show: 7, a_fill: 15, b_show: 7, b_fill: 10, low_limit: 5 };
const ORD_F = [   // [المفتاح، العنوان، أقل، أكبر، الشرح]
  ['a_show', 'فئة A: تظهر لما الرصيد يكفي أقل من (يوم)', 1, 60], ['a_fill', 'فئة A: نطلب لحد (يوم)', 1, 120],
  ['b_show', 'فئة B: تظهر لما الرصيد يكفي أقل من (يوم)', 1, 60], ['b_fill', 'فئة B: نطلب لحد (يوم)', 1, 120],
  ['low_limit', 'نواقص العروض: نبّه لو الرصيد أقل من (علبة)', 1, 100]];
const ordNow = () => ({ ...ORD_DEF, ...((VCUR && VCUR.order) || {}) });
function ordDiff(b, a) {
  b = { ...ORD_DEF, ...(b || {}) }; a = { ...ORD_DEF, ...(a || {}) };
  return ORD_F.filter(([k]) => +b[k] !== +a[k]).map(([k, l]) => `${l}: ${b[k]} ← ${a[k]}`).join(' · ');
}
function renderOrder() {
  const B = ROOT.querySelector('#ordBox'), O = ordNow(), ro = adm() && !VERR, dis = ro ? '' : 'disabled';
  B.innerHTML = `<div class="grp" style="margin-top:22px">📦 قواعد الطلبية</div>
    <p class="sub" style="margin:0">الأصناف مقسمة حسب قيمة مبيعاتها: <b>A</b> الأهم و<b>B</b> اللي بعده. فئة C بتدخل علبة لما تخلص.</p>
    <div class="num">${ORD_F.map(([k, l, lo, hi]) => `<div><label for="or_${k}">${l}</label><input id="or_${k}" type="number" inputmode="numeric" min="${lo}" max="${hi}" step="1" value="${O[k]}" ${dis}></div>`).join('')}</div>
    <p class="sub" id="oEx" style="margin:6px 0 0"></p>
    ${ro ? `<div class="bar"><button id="oSave">حفظ قواعد الطلبية</button><button class="ghost" id="oDef">رجّع الأساسية</button><span class="sub" id="ordMsg"></span></div>
    <p class="sub" style="font-size:12.5px">بتتطبق على أول تحديث للطلبية بعد 10 دقايق. رقم «نطلب لحد» أكبر = مخزون أكتر وفلوس أكتر مربوطة.</p>` : ''}`;
  const read = () => Object.fromEntries(ORD_F.map(([k]) => { const v = B.querySelector('#or_' + k).value.trim(); return [k, v === '' ? NaN : +v]; }));
  const ex = () => { const o = read(); B.querySelector('#oEx').textContent = o.a_fill > 0 && o.a_show > 0 ? `مثال: صنف A بيبيع علبة في اليوم ورصيده ${Math.max(o.a_show - 1, 0)} ← يدخل الطلبية بـ ${Math.max(o.a_fill - Math.max(o.a_show - 1, 0), 0)} علبة.` : ''; };
  ex(); if (!ro) return;
  B.querySelectorAll('input').forEach(i => { i.oninput = ex; });
  B.querySelector('#oDef').onclick = () => { ORD_F.forEach(([k]) => { B.querySelector('#or_' + k).value = ORD_DEF[k]; }); ex(); };
  B.querySelector('#oSave').onclick = async () => {
    const o = read(), msg = B.querySelector('#ordMsg');
    const bad = ORD_F.find(([k, , lo, hi]) => !(Number.isInteger(o[k]) && o[k] >= lo && o[k] <= hi));
    if (bad) { msg.innerHTML = `<span class="err">⚠ «${bad[1]}» لازم رقم صحيح من ${bad[2]} لـ ${bad[3]}</span>`; return; }
    if (o.a_fill < o.a_show || o.b_fill < o.b_show) { msg.innerHTML = '<span class="err">⚠ «نطلب لحد» لازم يبقى قد «تظهر لما أقل من» أو أكتر</span>'; return; }
    const diff = ordDiff(ordNow(), o);
    if (!diff) { msg.textContent = 'مفيش تغيير'; return; }
    if (!confirm(`هتغيّر:\n${diff}\nمتأكد؟`)) return;
    await saveOrder(o, '');
  };
}
async function saveOrder(O, note) {
  const before = { order: ordNow() }, after = { ...ORD_DEF, ...O }, store = {};
  Object.keys(ORD_DEF).forEach(k => { if (+after[k] !== ORD_DEF[k]) store[k] = +after[k]; });
  await persist(async () => {
    await setDoc(doc(db(), 'panel', 'server'), { order: store, at: serverTimestamp(), by: who() }, { mergeFields: ['order', 'at', 'by'] });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'server', before, after: { order: after }, note });
  }, '✔ اتحفظ — هيتطبق على أول تحديث للطلبية', '#ordMsg');
}
function renderSched() {
  const B = ROOT.querySelector('#schBox'), S = schNow(), ro = adm() && !VERR, dis = ro ? '' : 'disabled';
  const hoursUi = (k, list, max) => `<div class="hrs" data-k="${k}" data-ty="list">${Array.from({ length: max }, (_, h) => `<label class="${list.includes(h) ? 'on' : ''}"><input type="checkbox" value="${h}" ${list.includes(h) ? 'checked' : ''} ${dis}>${hLab(h)}</label>`).join('')}</div>`;
  const daysUi = (k, list) => `<div class="hrs" data-k="${k}" data-ty="list">${DAYS.map(([d, n]) => `<label class="${list.includes(d) ? 'on' : ''}"><input type="checkbox" value="${d}" ${list.includes(d) ? 'checked' : ''} ${dis}>${n}</label>`).join('')}</div>`;
  const sel = (k, opts, v, lab) => `<select data-k="${k}" data-ty="num" ${dis} aria-label="${esc(lab || k)}">${opts.map(([val, n]) => `<option value="${val}" ${+val === +v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
  const H24 = Array.from({ length: 24 }, (_, h) => [h, hLab(h)]), HEND = Array.from({ length: 24 }, (_, h) => [h + 1, hLab(h + 1)]);
  const ctl = i => i.t === 'time' ? `<input type="time" data-k="${i.k}" data-ty="str" value="${S[i.k]}" ${dis} style="min-height:42px" aria-label="${esc(i.l)}">`
    : i.t === 'hours' ? hoursUi(i.k, S[i.k], 24) : i.t === 'days' ? daysUi(i.k, S[i.k]) + `<div class="num" style="margin-top:8px"><div><label>من الساعة</label>${sel(i.k2, H24, S[i.k2])}</div></div>`
    : i.t === 'hour' ? `<div class="num"><div><label>الساعة</label>${sel(i.k, H24, S[i.k])}</div></div>`
    : i.t === 'every' ? `<div class="num"><div><label>كل</label>${sel(i.k, Array.from({ length: 12 }, (_, n) => [n + 1, `${n + 1} ساعة`]), S[i.k])}</div></div>`
    : i.t === 'day' ? `<div class="num"><div><label>اليوم</label>${sel(i.k, DAYS, S[i.k])}</div><div><label>الساعة</label>${sel(i.k2, H24, S[i.k2])}</div></div>`
    : i.t === 'range' ? `<div class="num"><div><label>من</label>${sel(i.k, H24, S[i.k])}</div><div><label>لحد</label>${sel(i.k2, HEND, S[i.k2])}</div></div>` : '';
  B.innerHTML = `<div class="grp" style="margin-top:22px">⏰ المواعيد وتشغيل / إيقاف الرسايل</div>
    <p class="sub" style="margin:0">كل ميعاد هنا هو اللي بيشتغل بيه السيرفر. المفتاح المقفول = الرسالة دي متتبعتش. أي حاجة مش مغيّرها بتفضل زي ما كانت.</p>
    ${SCH.map(([g, items]) => `<div class="grp">${esc(g)}</div>` + items.map(i => `<div class="sch" data-it="${i.on || i.k}">
      <div class="row" style="border-bottom:0"><div><b>${esc(i.l)}</b>${i.d ? `<small>${esc(i.d)}</small>` : ''}</div>
        ${i.on ? `<span class="sw"><input type="checkbox" data-k="${i.on}" data-ty="bool" ${S[i.on] ? 'checked' : ''} ${dis} aria-label="${esc(i.l)}"><span></span></span>` : ''}</div>
      <div class="ctl" style="padding:0 4px 12px;border-bottom:1px solid var(--line)">${ctl(i)}</div></div>`).join('')).join('')}
    ${ro ? `<div class="bar"><button id="sSave">حفظ المواعيد</button><button class="ghost" id="sReset" disabled>إلغاء التعديلات</button><span class="sub" id="schMsg"></span></div>
    <p class="sub" style="font-size:12.5px">السيرفر بياخد الجديد خلال 10 دقايق. تقارير الصبح (ميعاد واحد بس) مفيهاش مفتاح إيقاف.</p>` : ''}`;
  if (!ro) return;
  const read = () => { const o = {}; B.querySelectorAll('[data-k]').forEach(e => { const k = e.dataset.k, ty = e.dataset.ty;
    o[k] = ty === 'bool' ? e.checked : ty === 'str' ? e.value : ty === 'num' ? +e.value : [...e.querySelectorAll('input:checked')].map(x => +x.value).sort((a, b) => a - b); }); return o; };
  const refresh = () => { const o = read();
    B.querySelectorAll('.sch').forEach(r => { const on = r.querySelector('input[data-ty="bool"]'); r.querySelector('.ctl').style.opacity = on && !on.checked ? '.45' : '1'; });
    B.querySelectorAll('.hrs label').forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
    const ch = Object.keys(SCH_DEF).filter(k => JSON.stringify(o[k]) !== JSON.stringify(S[k])).length;
    B.querySelector('#sReset').disabled = !ch; B.querySelector('#schMsg').textContent = ch ? `${ch} تغيير مستني الحفظ` : ''; };
  B.querySelectorAll('[data-k]').forEach(e => { e.onchange = refresh; });
  B.querySelector('#sReset').onclick = () => renderSched();
  refresh();
  B.querySelector('#sSave').onclick = async () => {
    const o = read(), msg = B.querySelector('#schMsg');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(o.report_time || '')) { msg.innerHTML = '<span class="err">⚠ اكتب ميعاد تقارير الصبح بالساعة والدقيقة</span>'; return; }
    if (o.cust_from >= o.cust_to) { msg.innerHTML = '<span class="err">⚠ بداية ساعات التنبيهات لازم تبقى قبل النهاية</span>'; return; }
    const empty = SCH_ITEMS.filter(i => i.on && (i.t === 'hours' || i.t === 'days') && o[i.on] && !(o[i.k] || []).length).map(i => i.l);
    if (empty.length && !confirm(`مفيش ولا ساعة/يوم متعلّم في: ${empty.join('، ')}.\nمعناها الرسالة دي مش هتتبعت خالص. متأكد؟`)) return;
    const was = schNow(), diff = schedDiff(was, o);
    if (!diff) { msg.textContent = 'مفيش تغيير'; return; }
    if (!confirm(`هتغيّر:\n${diff}\nمتأكد؟`)) return;
    await saveSched(o, '');
  };
}
async function saveSched(S, note) {
  const before = { sched: schNow() }, store = {}, after = { ...SCH_DEF, ...S };
  Object.keys(SCH_DEF).forEach(k => { if (JSON.stringify(after[k]) !== JSON.stringify(SCH_DEF[k])) store[k] = after[k]; });
  await persist(async () => {   // mergeFields: بيبدّل المواعيد كلها ويسيب الأهداف زي ما هي
    await setDoc(doc(db(), 'panel', 'server'), { sched: store, at: serverTimestamp(), by: who() }, { mergeFields: ['sched', 'at', 'by'] });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'server', before, after: { sched: after }, note });
  }, '✔ اتحفظ — السيرفر هياخده خلال 10 دقايق', '#schMsg');
}

async function persist(fn, okMsg, sel) {
  const msg = () => ROOT.querySelector(sel || '#pnlMsg');
  if (msg()) msg().textContent = 'بحفظ…';
  try {
    await fn(); await load(); render();
    if (msg()) msg().textContent = okMsg || '✔ اتحفظ — بيتطبّق عند كل جهاز أول ما يفتح الشاشة تاني';
  } catch (e) {
    if (msg()) msg().innerHTML = `<span class="err">⚠ مااتحفظش: ${esc(e.code === 'permission-denied' ? 'قواعد Firebase الجديدة لسه متنشرتش' : (e.code || e.message))}</span>`;
  }
}

/* ---------- ردود البوت (13/12، طلبه) ----------
   آخر 100 كومنت ورد بوت الكومنتات عليه (سيرفر Cloudflare، GET /cfg/replies). السيرفر مش بيعرف حساب Firebase،
   فبيطلب مفتاح الأدمن مرة واحدة ويتحفظ على الجهاز ده بس (مش في الكود ولا Firestore) — نفس مفتاح anasnehila.com/admin */
const BOT_URL = 'https://anas-comments.anasnehila.workers.dev';
const BOT_KEY = 'cp_key';
const lsG = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const lsS = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
async function renderBot() {
  const B = ROOT.querySelector('#pnlBody');
  const askKey = (msg) => {
    B.innerHTML = `<p class="sub">${msg || 'محتاج مفتاح الأدمن بتاع بوت الكومنتات مرة واحدة (نفس مفتاح anasnehila.com/admin). بيتحفظ على الجهاز ده بس.'}</p>
      <div class="bar"><input id="botKey" type="password" autocomplete="off" placeholder="مفتاح الأدمن" style="flex:1;min-width:200px;min-height:44px">
      <button id="botKeyOk">دخول</button></div>`;
    B.querySelector('#botKeyOk').onclick = () => { const v = B.querySelector('#botKey').value.trim(); if (!v) return; lsS(BOT_KEY, v); renderBot(); };
  };
  if (!lsG(BOT_KEY)) return askKey();
  B.innerHTML = '<p class="sub">⏳ بحمّل…</p>';
  let j;
  try {
    const r = await fetch(BOT_URL + '/cfg/replies', { headers: { 'x-key': lsG(BOT_KEY) }, cache: 'no-store' });
    if (r.status === 403) { lsS(BOT_KEY, ''); return askKey('⚠ المفتاح غلط — اكتبه تاني.'); }
    j = await r.json();
    if (!r.ok || !j.ok) throw new Error(j.error || ('خطأ ' + r.status));
  } catch (e) { B.innerHTML = `<p class="sub">⚠ مقدرتش أجيب السجل: ${esc(e.message)}</p><div class="bar"><button class="ghost" id="botRe">جرّب تاني</button></div>`; B.querySelector('#botRe').onclick = renderBot; return; }
  const items = j.items || [];
  B.innerHTML = `<p class="sub">آخر ${items.length} كومنت (آخر 14 يوم). لو لقيت رد غلط ابعت صورة السطر.</p>
    <div class="log">${items.length ? items.map(x => `<div class="it"><div><b>«${esc(x.q)}»</b><br>${esc(x.a || 'مفيش رد خاص')}<br>
      <span class="sub">${esc(new Date(x.at).toLocaleString('ar-EG'))} · ${esc(x.n || '')} · ${esc(x.r || '')}</span></div>
      <button class="sm ghost" data-fb="https://www.facebook.com/${encodeURIComponent(x.p)}?comment_id=${encodeURIComponent(x.c)}">الكومنت</button></div>`).join('')
      : '<p class="sub">لسه مفيش كومنتات من ساعة ما السجل اتشغّل.</p>'}</div>
    <div class="bar"><button class="ghost" id="botRe">تحديث</button><button class="ghost" id="botOut">انسى المفتاح على الجهاز ده</button></div>`;
  B.querySelectorAll('[data-fb]').forEach(x => x.onclick = () => window.open(x.dataset.fb, '_blank', 'noopener'));
  B.querySelector('#botRe').onclick = renderBot;
  B.querySelector('#botOut').onclick = () => { lsS(BOT_KEY, ''); renderBot(); };
}

export async function mountPanel(root, role, def, helpers) {
  ROOT = root; ROLE = role; DEF = def; H = helpers || {}; DRAW = null; STAFF = null;
  if (!document.getElementById('pnlCss')) { const s = document.createElement('style'); s.id = 'pnlCss'; s.textContent = CSS; document.head.appendChild(s); }
  ROOT.innerHTML = '<div class="card"><p class="sub">جاري التحميل…</p></div>';
  await load(); render();
}
