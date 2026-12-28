// قسم متابعة الدليفري (1/11) — منقول من برنامج «إدارة توصيل الصيدلية» (AI Studio) لموقع المرتبات، وأُعيد بناء أساسه 2/11 بعد مراجعة صريحة.
// الأوردرات في deliv_orders والطيارين في deliv_drivers وسجل التغييرات في deliv_log (بيتكتب بس). الوقت بالـ ms.
// الأوقات التلاتة (2/11): startTime = وقت الفاتورة (أو التسجيل اليدوي) · assignedAt = خروج المندوب (لحظة تأكيد المندوب) · endTime = التسليم.
//   endSource: app = ضغطة «تسليم» (موثوق) · pos = «إتمام التوصيل» في فارما فلاي (مش موثوق — بيتحسب في الإجماليات بس، مش في ترتيب المناديب).
// متأخر = من الفاتورة 30 دقيقة (وعد التوصيل) لأوردر جوه المعمورة. الطلعة المجمعة = أوردرات نفس المندوب بتتأكد في خلال 5 دقايق.
// القراية: الشاشة الحية بتسمع على الأوردرات المفتوحة + اللي اتسلّم من 9 الصبح بس. الإحصائيات بتسحب الفترة اللي تختارها عند الطلب (علشان حصة Firebase المجانية).
// العمولة: بتتخزن على الأوردر وقت التسليم (comm) فتغيير السعر بعدين مبيغيّرش القديم.
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, setDoc, updateDoc, deleteDoc, addDoc, collection, query, orderBy, limit, where, serverTimestamp, deleteField } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getDoc, getDocs, onSnapshot } from "./rc.js?v=2";
import { DCFG_DEFAULT, loadDcfg, tools } from "./dcfg.js?v=1";   // (4/12) إعدادات الدليفري من لوحة التحكم

const $ = (s, r = document) => r.querySelector(s);
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const N = n => (n == null || isNaN(n)) ? '—' : Math.round(n).toLocaleString('en-US');
const M = n => N(n) + ' ج';
const MIN = 60000, BATCH_GAP = 5 * MIN, LATE_BATCH = 30 * MIN;
const DEF_DRIVERS = ['عبدالله', 'عزوز'];
/* (4/12) المناطق والعمولة ووعد الوقت والتنبيه وبداية اليوم وأسماء الموظفين والصفارة = من لوحة التحكم (sections/dcfg.js).
   isOut = منطقة مالهاش وعد وقت ولا تنبيه تأخير (عند أنس: خارج المعمورة) · paid = الأوردر عليه عمولة للمندوب */
let T = tools(DCFG_DEFAULT), LATE_SINGLE = T.LATE_SINGLE, PROMISE = T.PROMISE, EMPLOYEES = DCFG_DEFAULT.sellers, DAY_H = T.DAY_H;
const setCfg = C => { T = tools(C); LATE_SINGLE = T.LATE_SINGLE; PROMISE = T.PROMISE; EMPLOYEES = C.sellers; DAY_H = T.DAY_H; };
const isOut = o => T.noLate(o);
const commFor = zone => T.commFor(zone);
const commOf = o => T.commOf(o);   // المتخزنة وقت التسليم، وللقديم بالسعر الحالي
const paid = o => commOf(o) > 0;
const commTxt = () => T.zones.filter(z => z.c).map(z => `${z.n} ${z.c} ج`).join('، ') || 'مفيش منطقة عليها عمولة';
const zBadge = o => { const z = T.zoneOf(o.zone), c = commOf(o); return `${z.late ? '📍' : '🧭'} ${esc(z.s || z.n || '—')}${c ? ` · 💰${c}` : ''}`; };
const zoneBtns = (sel, attr, lock) => T.zones.map(z => `<button type="button" ${lock ? 'disabled' : ''} data-${attr}="${esc(z.n)}" class="${z.late ? 'in' : 'out'} ${sel === z.n ? 'on' : ''}"><span class="ic">${z.late ? '📍' : '🧭'}</span><span><b>${esc(z.n)}</b><small>${z.c ? `عمولة الدليفري ${z.c} ج` : 'من غير عمولة'}</small></span></button>`).join('');

const dayKey = ts => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(ts));
const timeStr = ts => ts ? new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }).format(new Date(ts)) : '—';
const opDay = ts => dayKey(ts - DAY_H * 3600e3);   // (2/11) اليوم التشغيلي 9ص → 9ص (زي الخزنة): الشيفت اللي بيعدّي نص الليل يفضل في يوم واحد
const addDay = (k, n) => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const cairoHour = ts => +new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false }).format(new Date(ts));
function cairoStart(k) {   // بداية اليوم التشغيلي k (9 الصبح بتوقيت القاهرة) بالـ ms
  const [y, m, d] = k.split('-').map(Number);
  for (const h of [DAY_H - 3, DAY_H - 2]) { const t = Date.UTC(y, m - 1, d, h); if (cairoHour(t) === DAY_H) return t; }
  return Date.UTC(y, m - 1, d, DAY_H - 2);
}
const dayLbl = ts => { const k = opDay(ts); return `${+k.slice(8)}/${+k.slice(5, 7)}`; };
const dateStr = ts => { const [y, m, d] = dayKey(ts).split('-'); return `${+d}/${+m}`; };
const dur = ms => { if (ms == null || isNaN(ms)) return '—'; const s = Math.max(0, Math.round(ms / 1000)); const m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)}س ${m % 60}د` : `${m}:${String(s % 60).padStart(2, '0')}`; };
const durMin = ms => (ms == null || isNaN(ms)) ? '—' : Math.round(ms / MIN) + ' د';
const nm = n => String(n || '').replace(/\*/g, '').trim();

let ROOT, ROLE, DB, UID, ORDERS = [], DRIVERS = [], READY = 0, EDIT = null, UNSUB = [], UDONE = null, TICK = null, REFRESH = null;
let OPEN = new Map(), DONE = new Map(), HIST = [];   // OPEN = المفتوح · DONE = اللي اتسلّم من 9 الصبح · HIST = فترة الإحصائيات (عند الطلب)
const HC = new Map();                                   // كاش الفترات: 'من|إلى' ← {at, rows}
let ASG = {};   // اختيار المندوب والمنطقة لأوردرات السيستم اللي لسه متوزعتش
let DR = {};   // مسودة الفورم (علشان التحديث التلقائي ميمسحش اللي اتكتب)
let ST = { cday: '', view: 'live', period: 'today', from: '', to: '', driver: '', zone: '', mute: false, shown: 60 };
const ALARMED = new Set();

const canWrite = () => ROLE === 'admin' || ROLE === 'cashier';
const isAdm = () => ROLE === 'admin';
const canDrv = () => ROLE === 'admin' || ROLE === 'cashier';   // (2/11، طلبه) إضافة/شيل مندوب: الأدمن وجهاز الدليفري
const seeStats = () => ROLE === 'admin' || ROLE === 'viewer';

/* ---------- الطلعات المجمعة (بوقت خروج المندوب) ---------- */
const t0 = o => o.assignedAt || o.startTime;
function batchMap(list, now) {
  const map = new Map(), byDrv = new Map();
  list.forEach(o => { const k = (o.driverName || '').trim().toLowerCase(); if (!k) return; if (!byDrv.has(k)) byDrv.set(k, []); byDrv.get(k).push(o); });
  byDrv.forEach(arr => {
    arr.sort((a, b) => t0(a) - t0(b));
    const clusters = []; let cur = [];
    arr.forEach(o => { if (cur.length && Math.abs(t0(o) - t0(cur[cur.length - 1])) > BATCH_GAP) { clusters.push(cur); cur = []; } cur.push(o); });
    if (cur.length) clusters.push(cur);
    clusters.forEach(c => {
      const size = c.length, start = Math.min(...c.map(t0));
      const done = c.filter(o => o.status === 'COMPLETED' && o.endTime);
      const end = done.length ? Math.max(...done.map(o => o.endTime)) : null;
      const total = done.length ? Math.max(0, end - start) : Math.max(0, now - start);
      c.forEach((o, i) => map.set(o.id, { batch: size > 1, size, idx: i + 1, start, eff: Math.round(total / size) }));
    });
  });
  return map;
}
const rideMs = (o, b) => o.endTime ? (b ? b.eff : o.endTime - t0(o)) : null;   // من خروج المندوب (نصيب الأوردر من الطلعة)
const totMs = o => o.endTime ? o.endTime - o.startTime : null;                   // من الفاتورة/التسجيل لحد التسليم = اللي العميل شافه
const endSrc = o => o.endSource || (o.source === 'pos' ? 'pos' : 'app');

/* ---------- ستايل ---------- */
function css() {
  if ($('#delCss')) return;
  const s = document.createElement('style'); s.id = 'delCss';
  // نفس ألوان وترتيب برنامج جيميناي الأصلي (slate + emerald للداخل، indigo للخارج، أحمر للمتأخر)
  s.textContent = `
.delwrap{color:#1e293b;text-align:right}
:is(#adm,#delivery,#emp) .delwrap .dbar{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin:4px 0 14px;padding:4px;border-radius:16px;background:#f1f5f9;border:1px solid #e2e8f0}
:is(#adm,#delivery,#emp) .delwrap .dbar::-webkit-scrollbar{display:none}
:is(#adm,#delivery,#emp) .delwrap .dbar button{flex:1 0 auto;background:transparent;color:#475569;border:0;border-radius:12px;padding:9px 16px;font-size:14px;font-weight:700;min-height:44px;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .dbar button.on{background:#fff;color:#047857;box-shadow:0 1px 2px rgba(0,0,0,.08)}
:is(#adm,#delivery,#emp) .delwrap .dbar .n{display:inline-block;margin-inline-start:6px;background:#d1fae5;color:#065f46;border-radius:99px;padding:1px 8px;font-size:12px}
:is(#adm,#delivery,#emp) .delwrap .topbar{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:0 0 14px}
:is(#adm,#delivery,#emp) .delwrap .topbar .newbar:only-child{grid-column:1/-1}
:is(#adm,#delivery,#emp) .delwrap .newbar.comm{background:linear-gradient(135deg,#b45309,#f59e0b);box-shadow:0 10px 18px -8px rgba(217,119,6,.7)}
:is(#adm,#delivery,#emp) .delwrap .newbar.comm small{color:#fef3c7}
@media(max-width:560px){:is(#adm,#delivery,#emp) .delwrap .newbar{font-size:15px;min-height:58px}:is(#adm,#delivery,#emp) .delwrap .newbar small{font-size:10.5px}}
:is(#adm,#delivery,#emp) .delwrap .mdl .cmm{margin-top:0}
:is(#adm,#delivery,#emp) .delwrap .newbar{width:100%;min-height:66px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;margin:0;border-radius:18px;border:0;background:linear-gradient(135deg,#047857,#10b981);color:#fff;font-size:20px;font-weight:900;box-shadow:0 10px 18px -8px rgba(5,150,105,.7);cursor:pointer}
:is(#adm,#delivery,#emp) .delwrap .newbar small{font-size:12px;font-weight:600;color:#d1fae5}
:is(#adm,#delivery,#emp) .delwrap .ocgrid{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(400px,1fr));align-items:start}
:is(#adm,#delivery,#emp) .delwrap .ocgrid .oc{margin-bottom:0}
@media(max-width:480px){:is(#adm,#delivery,#emp) .delwrap .ocgrid{grid-template-columns:1fr}}
:is(#adm,#delivery,#emp) .delwrap h3.sec.need{color:#b45309;background:#fffbeb;border:1px solid #fcd34d;border-radius:12px;padding:8px 12px}
.delwrap .oc.dlv{background:#f0fdf4;border:2px solid #4ade80}.delwrap .dlvb{color:#166534;font-weight:800}.delwrap .mapl{font-size:12px;font-weight:700;color:#0f766e;text-decoration:none;background:#ccfbf1;border-radius:8px;padding:3px 8px}
.delwrap .loc{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;justify-content:space-between;font-size:13px;font-weight:700;padding:6px 12px;margin:-4px 0 8px;border-radius:10px;background:#f8fafc;color:#475569}.delwrap .loc a{color:#0f766e;text-decoration:none;min-height:32px;display:inline-flex;align-items:center}.delwrap .loc.live{background:#dcfce7;color:#166534}.delwrap .loc.old{background:#fef3c7;color:#92400e}.delwrap .loc.lost{background:#fee2e2;color:#991b1b}.delwrap .loc.off{font-weight:500}
.dgm{border-radius:8px;padding:2px 8px;font-weight:800;font-size:14px;white-space:nowrap;border:1px solid}.dgm small{font-weight:600;font-size:11.5px;margin-inline-start:3px}
.dgm.dgA{background:#dbeafe;color:#1e3a8a;border-color:#93c5fd}.dgm.dgB{background:#fef3c7;color:#92400e;border-color:#fcd34d}
.tdst{font-size:12.5px;color:#475569;margin:1px 0 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sres{display:flex;flex-direction:column;gap:6px;margin:0 0 10px}.sres .sr{background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:8px 10px;font-size:13.5px;line-height:1.7}
.sres .sr.dn{background:#f0fdf4;border-color:#bbf7d0}.sres .sr b{font-size:14.5px}.sres .sr .st{font-weight:700}.sres .sr .no{color:#b45309}.sres .sr .ok{color:#15803d}.sres .srh{font-size:13px;font-weight:800;color:#1e3a8a;margin:2px 0}
.dgrp{margin-bottom:14px}.dgh{display:flex;align-items:center;gap:8px;width:100%;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:12px;padding:8px 12px;min-height:44px;margin-bottom:8px;box-shadow:none;color:#1e293b;font-size:15px}.dgh .dgt{margin-inline-start:auto;font-size:12px;color:#475569}
.mback{position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:70;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:18px 12px}
.mdl{position:relative;width:min(560px,100%);margin:auto}
.mdl .mclose{position:absolute;top:10px;left:10px;z-index:2;width:40px;height:40px;padding:0;border-radius:50%;background:#f1f5f9;color:#334155;border:1px solid #e2e8f0;font-size:18px;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .split{display:grid;grid-template-columns:340px minmax(0,1fr);gap:16px;align-items:start}
@media(max-width:1000px){:is(#adm,#delivery,#emp) .delwrap .split{grid-template-columns:1fr}:is(#adm,#delivery,#emp) .delwrap .pane.need{order:2}}
:is(#adm,#delivery,#emp) .delwrap .pane{background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:12px}
:is(#adm,#delivery,#emp) .delwrap .pane.need{background:#fffbeb;border-color:#fcd34d}
:is(#adm,#delivery,#emp) .delwrap .pane h3{margin:0 0 10px;font-size:15px;font-weight:900;color:#1e293b}
:is(#adm,#delivery,#emp) .delwrap .pane.need h3{color:#b45309}
:is(#adm,#delivery,#emp) .delwrap .tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
@media(max-width:600px){:is(#adm,#delivery,#emp) .delwrap .tiles{grid-template-columns:1fr 1fr;gap:8px}:is(#adm,#delivery,#emp) .delwrap .tile .tbtn .fin{font-size:13px}}
:is(#adm,#delivery,#emp) .delwrap .stack{display:flex;flex-direction:column;gap:10px}
:is(#adm,#delivery,#emp) .delwrap .stack .oc{margin:0}
:is(#adm,#delivery,#emp) .delwrap .tile{padding:10px;gap:6px;border-radius:14px;margin:0;min-width:0}
:is(#adm,#delivery,#emp) .delwrap .tile .th{display:flex;justify-content:space-between;align-items:center;gap:4px}
:is(#adm,#delivery,#emp) .delwrap .tile .dn{font-size:15px;font-weight:900;color:#1e293b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
:is(#adm,#delivery,#emp) .delwrap .tile .tt{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
:is(#adm,#delivery,#emp) .delwrap .tile .bd{font-size:13px;padding:3px 10px}
:is(#adm,#delivery,#emp) .delwrap .tile .tc{font-size:12px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
:is(#adm,#delivery,#emp) .delwrap .sugh{font-size:12px;color:#92400e;background:#fffbeb;border:1px dashed #fcd34d;border-radius:10px;padding:6px 10px}
:is(#adm,#delivery,#emp) .delwrap .tile .rd{font-size:10.5px;color:#64748b;margin-top:-3px}
:is(#adm,#delivery,#emp) .delwrap .tile .tm2 b{font-size:18px;font-weight:900;color:#047857}
:is(#adm,#delivery,#emp) .delwrap .tile.late .tm2 b{color:#b91c1c}
:is(#adm,#delivery,#emp) .delwrap .tile .tm2 small{display:block;font-size:10.5px;color:#64748b}
:is(#adm,#delivery,#emp) .delwrap .tile .tb{display:flex;gap:4px;flex-wrap:wrap;align-items:center}
:is(#adm,#delivery,#emp) .delwrap .tile .tb .bg{font-size:11px;padding:2px 7px}
:is(#adm,#delivery,#emp) .delwrap .tile .tb .pb{padding:1px 6px;font-size:12px;margin:0}
:is(#adm,#delivery,#emp) .delwrap .tile .nt{font-size:14px}
:is(#adm,#delivery,#emp) .delwrap .tile .tbtn{display:flex;flex-direction:column;gap:6px;margin-top:auto}
:is(#adm,#delivery,#emp) .delwrap .tile .tbtn .fin{width:100%;min-height:38px;background:#059669;color:#fff;border:0;border-radius:10px;font-size:14px;font-weight:800;padding:6px;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .tile .ib{display:flex;gap:6px}
:is(#adm,#delivery,#emp) .delwrap .tile .tbtn .pp{width:100%;min-height:34px;background:#fffbeb;color:#92400e;border:1px solid #fcd34d;border-radius:9px;font-size:13px;font-weight:800;padding:4px;box-shadow:none;cursor:pointer}
:is(#adm,#delivery,#emp) .delwrap .pstb{background:#fffbeb;border:1px solid #fcd34d;color:#78350f;border-radius:10px;padding:6px 10px;margin:4px 0 6px;font-size:13px;font-weight:700;line-height:1.7}
:is(#adm,#delivery,#emp) .delwrap .pstbn{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;margin:14px 0 8px;min-height:52px;padding:10px 14px;background:#f97316;color:#fff;border:0;border-radius:14px;font-size:16px;font-weight:800;cursor:pointer;box-shadow:0 4px 12px rgba(249,115,22,.3);text-align:right}
:is(#adm,#delivery,#emp) .delwrap .pstbn:hover{background:#ea580c}
:is(#adm,#delivery,#emp) .delwrap .pstbn small{font-size:13px;font-weight:700;opacity:.95}
:is(#adm,#delivery,#emp) .delwrap .tile .ib button{flex:1;min-height:34px;padding:4px;border-radius:9px;font-size:15px;box-shadow:none;border:1px solid #e2e8f0;background:#f8fafc;color:#334155}
:is(#adm,#delivery,#emp) .delwrap .dlay{display:grid;gap:20px;grid-template-columns:1fr;align-items:start}
@media(min-width:1024px){:is(#adm,#delivery,#emp) .delwrap .dlay{grid-template-columns:5fr 6fr}}
:is(#adm,#delivery,#emp) .delwrap .dform{background:#fff;border-radius:24px;border:1px solid #e2e8f0;padding:24px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
:is(#adm,#delivery,#emp) .delwrap .dform.edit{outline:3px solid #fbbf24}
:is(#adm,#delivery,#emp) .delwrap .dform h3{margin:0 0 16px;padding-bottom:12px;border-bottom:1px solid #e2e8f0;font-size:18px;font-weight:800;color:#1e293b}
:is(#adm,#delivery,#emp) .delwrap .fld{margin-bottom:16px}
:is(#adm,#delivery,#emp) .delwrap .fld>label,:is(#adm,#delivery,#emp) .delwrap .lbl{display:block;font-size:14px;font-weight:500;color:#475569;margin:0 0 4px}
:is(#adm,#delivery,#emp) .delwrap .lbl.b{font-weight:700;color:#334155}
:is(#adm,#delivery,#emp) .delwrap .req{color:#ef4444;font-weight:800}
:is(#adm,#delivery,#emp) .delwrap .dform input[type=text],:is(#adm,#delivery,#emp) .delwrap .dform input[type=number],:is(#adm,#delivery,#emp) .delwrap .dform input:not([type]),:is(#adm,#delivery,#emp) .delwrap .dform select{width:100%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;font-size:15px;color:#1e293b;margin:0;min-height:44px}
:is(#adm,#delivery,#emp) .delwrap .dform input:focus,:is(#adm,#delivery,#emp) .delwrap .dform select:focus{outline:2px solid #10b981;border-color:#10b981}
:is(#adm,#delivery,#emp) .delwrap .emp select{font-weight:700}
:is(#adm,#delivery,#emp) .delwrap .row2{display:flex;gap:8px}
:is(#adm,#delivery,#emp) .delwrap .row2 select{flex:1}
:is(#adm,#delivery,#emp) .delwrap .trash{background:#fef2f2;color:#ef4444;border:0;border-radius:12px;padding:0 14px;min-height:44px;font-size:17px;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .lnk{background:none;border:0;color:#059669;font-size:12px;font-weight:600;padding:0;min-height:0;box-shadow:none;cursor:pointer}
:is(#adm,#delivery,#emp) .delwrap .zones{display:grid;grid-template-columns:1fr 1fr;gap:10px}
:is(#adm,#delivery,#emp) .delwrap .zones.miss button{box-shadow:0 0 0 3px #fca5a5}
:is(#adm,#delivery,#emp) .delwrap .zones button{border-radius:16px;padding:14px 12px;text-align:right;display:flex;flex-direction:column;gap:8px;min-height:104px;font-weight:400;align-items:stretch;border-width:2px;border-style:solid;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .zones button b{display:block;font-size:17px;font-weight:900;line-height:1.3}
:is(#adm,#delivery,#emp) .delwrap .zones button small{font-size:13px;font-weight:700}
:is(#adm,#delivery,#emp) .delwrap .zones button .ic{width:34px;height:34px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:17px}
:is(#adm,#delivery,#emp) .delwrap .zones button.in{background:#ecfdf5;border-color:#34d399;color:#064e3b}
:is(#adm,#delivery,#emp) .delwrap .zones button.in small{color:#047857}:is(#adm,#delivery,#emp) .delwrap .zones button.in .ic{background:#a7f3d0}
:is(#adm,#delivery,#emp) .delwrap .zones button.out{background:#eef2ff;border-color:#818cf8;color:#312e81}
:is(#adm,#delivery,#emp) .delwrap .zones button.out small{color:#4338ca}:is(#adm,#delivery,#emp) .delwrap .zones button.out .ic{background:#c7d2fe}
:is(#adm,#delivery,#emp) .delwrap .zones button.on.in{background:#059669;border-color:#047857;color:#fff;box-shadow:0 4px 10px rgba(5,150,105,.35)}
:is(#adm,#delivery,#emp) .delwrap .zones button.on.in small{color:#d1fae5}:is(#adm,#delivery,#emp) .delwrap .zones button.on.in .ic{background:#fff}
:is(#adm,#delivery,#emp) .delwrap .zones button.on.out{background:#4f46e5;border-color:#3730a3;color:#fff;box-shadow:0 4px 10px rgba(79,70,229,.35)}
:is(#adm,#delivery,#emp) .delwrap .zones button.on.out small{color:#e0e7ff}:is(#adm,#delivery,#emp) .delwrap .zones button.on.out .ic{background:#fff}
:is(#adm,#delivery,#emp) .delwrap .g2{display:grid;gap:12px;grid-template-columns:1fr}
@media(min-width:640px){:is(#adm,#delivery,#emp) .delwrap .g2{grid-template-columns:1fr 1fr}}
:is(#adm,#delivery,#emp) .delwrap .pays{display:grid;grid-template-columns:1fr 1fr;gap:12px}
:is(#adm,#delivery,#emp) .delwrap .pay{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px;border-radius:16px;border:1px solid #e2e8f0;background:#f8fafc;color:#334155;cursor:pointer;user-select:none;margin:0}
:is(#adm,#delivery,#emp) .delwrap .pay>span{display:flex;align-items:center;gap:8px}
:is(#adm,#delivery,#emp) .delwrap .pay .ic{width:32px;height:32px;border-radius:12px;background:#e2e8f0;color:#64748b;display:flex;align-items:center;justify-content:center;font-size:15px;flex:none;font-style:normal}
:is(#adm,#delivery,#emp) .delwrap .pay b{display:block;font-size:14px;line-height:1.2}
:is(#adm,#delivery,#emp) .delwrap .pay small{font-size:10px;color:#64748b;font-weight:500}
:is(#adm,#delivery,#emp) .delwrap .pay input{width:20px!important;height:20px;min-height:0!important;margin:0;padding:0}
:is(#adm,#delivery,#emp) .delwrap .pay.visa.on{background:#eff6ff;border-color:#3b82f6;box-shadow:0 0 0 1px #60a5fa;color:#172554}
:is(#adm,#delivery,#emp) .delwrap .pay.visa.on .ic{background:#2563eb;color:#fff}
:is(#adm,#delivery,#emp) .delwrap .pay.voda.on{background:#fff1f2;border-color:#f43f5e;box-shadow:0 0 0 1px #fb7185;color:#4c0519}
:is(#adm,#delivery,#emp) .delwrap .pay.voda.on .ic{background:#e11d48;color:#fff}
:is(#adm,#delivery,#emp) .delwrap .go{width:100%;min-height:48px;margin-top:8px;background:#059669;color:#fff;border:0;border-radius:12px;font-size:16px;font-weight:700;box-shadow:0 10px 15px -3px rgba(167,243,208,.9)}
:is(#adm,#delivery,#emp) .delwrap .go.ghost{background:#f1f5f9;color:#475569;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .lhead{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding-bottom:8px;border-bottom:1px solid #f1f5f9;margin-bottom:16px}
:is(#adm,#delivery,#emp) .delwrap .lhead h2{margin:0;font-size:18px;font-weight:900;color:#1e293b}
:is(#adm,#delivery,#emp) .delwrap .pill{display:inline-block;border-radius:99px;padding:2px 10px;font-size:12px;font-weight:700;background:#d1fae5;color:#065f46;margin-inline-start:8px}
:is(#adm,#delivery,#emp) .delwrap .pill.red{background:#fee2e2;color:#b91c1c;border:1px solid #fecaca}
:is(#adm,#delivery,#emp) .delwrap .sndb{font-size:12px;font-weight:600;border-radius:12px;padding:6px 10px;min-height:0;border:1px solid #a7f3d0;background:#ecfdf5;color:#047857;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .sndb.off{background:#f1f5f9;color:#94a3b8;border-color:transparent}
:is(#adm,#delivery,#emp) .delwrap .oc{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:14px;margin-bottom:12px;box-shadow:0 1px 2px rgba(0,0,0,.05);display:flex;flex-direction:column;gap:9px}
:is(#adm,#delivery,#emp) .delwrap .oc.batch{border:2px solid #c7d2fe}
:is(#adm,#delivery,#emp) .delwrap .oc.outz{border:2px solid #818cf8}
:is(#adm,#delivery,#emp) .delwrap .oc.late{background:rgba(254,242,242,.85);border:2px solid #f87171;box-shadow:0 0 0 1px #f87171,0 4px 6px rgba(254,202,202,.6)}
:is(#adm,#delivery,#emp) .delwrap .oc .top{display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px}
:is(#adm,#delivery,#emp) .delwrap .who{display:flex;gap:12px;align-items:center}
:is(#adm,#delivery,#emp) .delwrap .av{width:44px;height:44px;border-radius:50%;background:#d1fae5;border:2px solid #a7f3d0;display:flex;align-items:center;justify-content:center;font-size:21px;flex:none}
:is(#adm,#delivery,#emp) .delwrap .oc.batch .av,:is(#adm,#delivery,#emp) .delwrap .oc.outz .av{background:#eef2ff;border-color:#a5b4fc}
:is(#adm,#delivery,#emp) .delwrap .oc.late .av{background:#fee2e2;border-color:#f87171}
:is(#adm,#delivery,#emp) .delwrap .who h4{margin:0;font-size:16px;font-weight:900;color:#1e293b;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
:is(#adm,#delivery,#emp) .delwrap .oc.late .who h4{color:#450a0a}
:is(#adm,#delivery,#emp) .delwrap .chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;align-items:center}
:is(#adm,#delivery,#emp) .delwrap .cu{font-size:12px;color:#64748b;font-weight:500}
:is(#adm,#delivery,#emp) .delwrap .bg{font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;border:1px solid}
:is(#adm,#delivery,#emp) .delwrap .bg.emp{color:#065f46;background:#ecfdf5;border-color:#a7f3d0}
:is(#adm,#delivery,#emp) .delwrap .bg.zin{color:#fff;background:#059669;border-color:#047857;font-size:12.5px;padding:3px 10px;font-weight:800}
:is(#adm,#delivery,#emp) .delwrap .bg.zout{color:#fff;background:#4f46e5;border-color:#3730a3;font-size:12.5px;padding:3px 10px;font-weight:800}
:is(#adm,#delivery,#emp) .delwrap .bg.cm{color:#78350f;background:#fef3c7;border-color:#fcd34d;font-size:12.5px;padding:3px 10px;font-weight:800}
:is(#adm,#delivery,#emp) .delwrap .bg.bat{color:#3730a3;background:#eef2ff;border-color:#c7d2fe;font-size:12px;padding:4px 10px;border-radius:12px}
:is(#adm,#delivery,#emp) .delwrap .bg.red{background:#dc2626;color:#fff;border-color:#dc2626;font-weight:800}
:is(#adm,#delivery,#emp) .delwrap .tms{display:flex;flex-direction:column;gap:6px;align-items:flex-end}
:is(#adm,#delivery,#emp) .delwrap .bd{display:inline-block;padding:4px 12px;border-radius:99px;font-size:12px;font-weight:700;background:#f1f5f9;color:#334155}
:is(#adm,#delivery,#emp) .delwrap .bd.warn{background:#fef3c7;color:#92400e;border:1px solid #fde68a}
:is(#adm,#delivery,#emp) .delwrap .bd.out{background:#eef2ff;color:#4338ca;border:1px solid #c7d2fe}
:is(#adm,#delivery,#emp) .delwrap .bd.late{background:#dc2626;color:#fff}
:is(#adm,#delivery,#emp) .delwrap .dt{display:flex;gap:8px;font-size:11px;color:#64748b;font-weight:600}
:is(#adm,#delivery,#emp) .delwrap .dt span{background:#f1f5f9;border-radius:6px;padding:2px 8px}
:is(#adm,#delivery,#emp) .delwrap .dgrid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
:is(#adm,#delivery,#emp) .delwrap .dgrid>div{background:#f8fafc;border-radius:12px;padding:8px}
:is(#adm,#delivery,#emp) .delwrap .oc.late .dgrid>div{background:rgba(254,226,226,.7);border:1px solid #fecaca}
:is(#adm,#delivery,#emp) .delwrap .dgrid small{display:block;font-size:10px;color:#64748b;font-weight:600;margin-bottom:2px}
:is(#adm,#delivery,#emp) .delwrap .dgrid b{font-size:14px;color:#1e293b}
:is(#adm,#delivery,#emp) .delwrap .oc.late .dgrid b{color:#7f1d1d}
:is(#adm,#delivery,#emp) .delwrap .pb{display:inline-flex;gap:4px;align-items:center;padding:4px 10px;border-radius:8px;font-size:12px;font-weight:900;border:1px solid;margin-inline-end:8px}
:is(#adm,#delivery,#emp) .delwrap .pb.v{background:#dbeafe;color:#1e3a8a;border-color:#bfdbfe}
:is(#adm,#delivery,#emp) .delwrap .pb.f{background:#ffe4e6;color:#881337;border-color:#fecdd3}
:is(#adm,#delivery,#emp) .delwrap .note{background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:10px;font-size:12px;font-weight:600;color:#78350f}
:is(#adm,#delivery,#emp) .delwrap .ftr{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;border-top:1px solid #f1f5f9;padding-top:12px}
:is(#adm,#delivery,#emp) .delwrap .tot{background:#f8fafc;border-radius:12px;padding:8px 14px;text-align:center}
:is(#adm,#delivery,#emp) .delwrap .tot small{display:block;font-size:10px;color:#64748b;font-weight:700}
:is(#adm,#delivery,#emp) .delwrap .tot b{font-size:16px;font-weight:900;color:#047857}
:is(#adm,#delivery,#emp) .delwrap .oc.late .tot b{color:#b91c1c}
:is(#adm,#delivery,#emp) .delwrap .btns{display:flex;flex-wrap:wrap;gap:8px}
:is(#adm,#delivery,#emp) .delwrap .btns button{min-height:42px;border-radius:12px;padding:8px 14px;font-size:13px;font-weight:700;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .btns .fin{background:#059669;color:#fff;border:0;box-shadow:0 4px 6px rgba(167,243,208,.9);flex:1 1 90px}
:is(#adm,#delivery,#emp) .delwrap .btns .prn{background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe}
:is(#adm,#delivery,#emp) .delwrap .btns .edt{background:#f1f5f9;color:#334155;border:1px solid #e2e8f0}
:is(#adm,#delivery,#emp) .delwrap .btns .del{background:#f8fafc;color:#64748b;border:1px solid #e2e8f0}
:is(#adm,#delivery,#emp) .delwrap .oc.asg{background:#fffbeb;border:2px dashed #f59e0b}
:is(#adm,#delivery,#emp) .delwrap .oc.asg{gap:8px;padding:12px}
:is(#adm,#delivery,#emp) .delwrap .asgh{display:flex;justify-content:space-between;align-items:center;gap:8px}
:is(#adm,#delivery,#emp) .delwrap .asgh h4{margin:0;font-size:17px;font-weight:900;color:#1e293b}
:is(#adm,#delivery,#emp) .delwrap .asgm{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12.5px;font-weight:600;color:#475569}
:is(#adm,#delivery,#emp) .delwrap .asgm .okc{color:#047857}
:is(#adm,#delivery,#emp) .delwrap .asgt2{font-size:11.5px;color:#94a3b8;padding-top:6px;border-top:1px solid #fde68a}
:is(#adm,#delivery,#emp) .delwrap .asgval{display:flex;align-items:center;justify-content:space-between;border:2px dashed #92400e;border-radius:12px;padding:8px 14px;background:#fff7ed}
:is(#adm,#delivery,#emp) .delwrap .asgval small{font-size:13px;color:#78350f;font-weight:700}
:is(#adm,#delivery,#emp) .delwrap .asgval b{font-size:26px;color:#5b3a1e;font-weight:900;line-height:1.1}
:is(#adm,#delivery,#emp) .delwrap .asgbox .zones button.in{background:#f0fdf4;border-color:#86efac;color:#166534}
:is(#adm,#delivery,#emp) .delwrap .asgbox .zones button.in small{color:#15803d}
:is(#adm,#delivery,#emp) .delwrap .asgbox .zones button.on.in{background:#bbf7d0;border-color:#4ade80;color:#14532d;box-shadow:0 3px 8px rgba(74,222,128,.4)}
:is(#adm,#delivery,#emp) .delwrap .asgbox .zones button.on.in small{color:#166534}:is(#adm,#delivery,#emp) .delwrap .asgbox .zones button.on.in .ic{background:#fff}
:is(#adm,#delivery,#emp) .delwrap .asgbox .btns{flex-direction:column}
:is(#adm,#delivery,#emp) .delwrap .asgbox .btns button{flex:0 0 auto;width:100%}
:is(#adm,#delivery,#emp) .delwrap .asgbox .btns .fin.tq{background:#5eead4;color:#134e4a;border:1px solid #2dd4bf;box-shadow:0 3px 8px rgba(94,234,212,.5)}
:is(#adm,#delivery,#emp) .delwrap .asgbox .btns .rd{background:#fff;color:#dc2626;border:2px solid #fca5a5}
:is(#adm,#delivery,#emp) .delwrap .asgbox .brnbtn{width:100%;min-height:42px;border-radius:12px;padding:8px 14px;font-size:14px;font-weight:800;background:#ec4899;color:#fff;border:0;box-shadow:0 4px 8px rgba(236,72,153,.35);cursor:pointer}
:is(#adm,#delivery,#emp) .delwrap .asgbox{display:flex;flex-direction:column;gap:8px;border-top:1px solid #fde68a;padding-top:9px}
:is(#adm,#delivery,#emp) .delwrap .asgbox select{width:100%;background:#fff;border:1px solid #fcd34d;border-radius:12px;padding:10px 12px;font-size:15px;font-weight:700;min-height:44px}
:is(#adm,#delivery,#emp) .delwrap .asgbox .zones button{min-height:56px;padding:6px 10px;gap:3px}
:is(#adm,#delivery,#emp) .delwrap .asgbox .zones button b{font-size:15px}
:is(#adm,#delivery,#emp) .delwrap .asgbox .zones.miss button{box-shadow:0 0 0 3px #fca5a5}
:is(#adm,#delivery,#emp) .delwrap .pill.am{background:#fef3c7;color:#92400e;border:1px solid #fcd34d}
:is(#adm,#delivery,#emp) .delwrap .hint2{font-size:12px;color:#64748b;margin:-8px 0 14px;background:#f8fafc;border-radius:10px;padding:8px 10px}
:is(#adm,#delivery,#emp) .delwrap .dk{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));margin-bottom:12px}
:is(#adm,#delivery,#emp) .delwrap .dk>div{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:12px 14px;border-inline-start:4px solid #10b981}
:is(#adm,#delivery,#emp) .delwrap .dk .l{font-size:12px;color:#64748b}:is(#adm,#delivery,#emp) .delwrap .dk .v{font-size:21px;font-weight:800}
:is(#adm,#delivery,#emp) .delwrap .dk .bad{border-inline-start-color:#dc2626}
:is(#adm,#delivery,#emp) .delwrap .chip,:is(#adm,#delivery,#emp) .delwrap .seg button{min-height:40px;border-radius:99px;padding:6px 14px;background:#fff;color:#334155;border:1px solid #e2e8f0;font-weight:700;font-size:13px;box-shadow:none}
:is(#adm,#delivery,#emp) .delwrap .chip.on{background:#059669;color:#fff;border-color:#059669}
:is(#adm,#delivery,#emp) .delwrap .tag{display:inline-block;border-radius:8px;padding:1px 8px;font-size:12px;font-weight:700;background:#f1f5f9;color:#475569;margin-inline-end:4px}
:is(#adm,#delivery,#emp) .delwrap .tag.b{background:#eef2ff;color:#3730a3}:is(#adm,#delivery,#emp) .delwrap .tag.o{background:#4f46e5;color:#fff}:is(#adm,#delivery,#emp) .delwrap .tag.i{background:#059669;color:#fff}
:is(#adm,#delivery,#emp) .delwrap .cmm{background:#fff;border:1px solid #fcd34d;border-radius:20px;padding:18px;margin-top:20px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
:is(#adm,#delivery,#emp) .delwrap .cmm h2{margin:0;font-size:18px;font-weight:900}
:is(#adm,#delivery,#emp) .delwrap .cmm .cd{display:flex;gap:8px;align-items:center;font-size:13px;font-weight:700;color:#475569}
:is(#adm,#delivery,#emp) .delwrap .cmm .cd input{width:auto;min-height:40px}
:is(#adm,#delivery,#emp) .delwrap .cmm td b{color:#b45309;font-size:16px}
:is(#adm,#delivery,#emp) .delwrap .cmm .hint{font-size:12px;color:#64748b;margin:8px 0 0}
:is(#adm,#delivery,#emp) .delwrap .tw{overflow-x:auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;margin-bottom:12px}
:is(#adm,#delivery,#emp) .delwrap table{width:100%;border-collapse:collapse;font-size:13.5px}
:is(#adm,#delivery,#emp) .delwrap th,:is(#adm,#delivery,#emp) .delwrap td{padding:7px 5px;border-bottom:1px solid #f1f5f9;text-align:center;white-space:normal;overflow-wrap:anywhere;line-height:1.35}
@media(max-width:900px){:is(#adm,#delivery,#emp) .delwrap table{font-size:10.5px}:is(#adm,#delivery,#emp) .delwrap th{font-size:9.5px}:is(#adm,#delivery,#emp) .delwrap th,:is(#adm,#delivery,#emp) .delwrap td{padding:5px 2px}}
:is(#adm,#delivery,#emp) .delwrap th{background:#f8fafc;font-size:12.5px;color:#475569}
:is(#adm,#delivery,#emp) .delwrap td.l,:is(#adm,#delivery,#emp) .delwrap th.l{text-align:start}
:is(#adm,#delivery,#emp) .delwrap tr.late td{background:#fef2f2}
:is(#adm,#delivery,#emp) .delwrap .ctl{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
:is(#adm,#delivery,#emp) .delwrap .ctl input,:is(#adm,#delivery,#emp) .delwrap .ctl select{width:auto;min-width:130px}
:is(#adm,#delivery,#emp) .delwrap .ctl.chips{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}:is(#adm,#delivery,#emp) .delwrap .ctl.chips>*{flex:0 0 auto}
:is(#adm,#delivery,#emp) .delwrap .empty{text-align:center;color:#64748b;padding:26px 10px;background:#fff;border:1px dashed #cbd5e1;border-radius:16px}
:is(#adm,#delivery,#emp) .delwrap h3.sec{margin:16px 0 8px;font-size:16px;font-weight:800}
.deltoast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;padding:10px 18px;border-radius:12px;z-index:80;font-size:14px}
`;
  document.head.appendChild(s);
}
// بيرسم الشاشة من جديد. بيستنى بس لو الموظف بيكتب في خانة نص دلوقتي (أقل من 8 ثواني من آخر كتابة)، أو لو نافذة مفتوحة (بنرسم لما تتقفل).
// (2/11) قبل كده كان بيستنى لو أي select ماسك الفوكس — والموبايل بيسيبه ماسك بعد الاختيار فالأوردر مكانش بيتنقل لـ «جاري توصيلها».
let LAST_UI = 0;
function safeRender() {
  if (!ROOT || !ROOT.isConnected) return;
  if (ST.formOpen || EDIT || ST.ask) { ST.dirty = true; return; }
  const a = document.activeElement;
  if (a && ROOT.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !/^(checkbox|radio|date)$/.test(a.type) && Date.now() - LAST_UI < 8000) { setTimeout(safeRender, 2500); return; }
  render();
}
function toast(t) { const d = document.createElement('div'); d.className = 'deltoast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2200); }

/* ---------- صوت ---------- */
let AC = null;
function beep(freq = 880, n = 3) {
  if (ST.mute) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < n; i++) {
      const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + i * 0.28;
      o.frequency.value = freq; o.connect(g); g.connect(AC.destination);
      g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2); o.start(t); o.stop(t + 0.22);
    }
  } catch (e) { }
}

function trashSound() {   // صوت «تفريغ سلة المحذوفات» — بيتولّد بالكود (خشخشة ورق بتتلاشى)، مش ملف ويندوز
  if (ST.mute) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state !== 'running') AC.resume();
    const T = AC.currentTime, len = Math.floor(AC.sampleRate * 0.9), buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) { const x = i / len, crackle = Math.random() < 0.06 ? 1 : 0.25; d[i] = (Math.random() * 2 - 1) * crackle * Math.pow(1 - x, 1.6); }
    const src = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
    src.buffer = buf; f.type = 'bandpass'; f.Q.value = 0.8; f.frequency.setValueAtTime(5200, T); f.frequency.exponentialRampToValueAtTime(900, T + 0.85);
    g.gain.setValueAtTime(0.9, T); g.gain.exponentialRampToValueAtTime(0.01, T + 0.9);
    src.connect(f); f.connect(g); g.connect(AC.destination); src.start(T);
  } catch (e) { }
}

/* ---------- صوت الفاتورة الجديدة ---------- */
const audioOn = () => !!(AC && AC.state === 'running');
function armAudio() { try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state !== 'running') AC.resume(); } catch (e) { } }
function siren(secs = 2.5) {   // (15/11، طلبه) أهدى وثانيتين ونص: نبضات متبادلة 1200/900 هرتز موجة مثلثة (أنعم من المربعة) بجين متوسط
  if (ST.mute) return;
  try {
    armAudio();
    const t0 = AC.currentTime, pulse = 0.3, n = Math.floor(secs / pulse);
    const comp = AC.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 6;
    const master = AC.createGain(); master.gain.value = 1; comp.connect(master); master.connect(AC.destination);
    for (let i = 0; i < n; i++) {
      const t = t0 + i * pulse, f = i % 2 ? 900 : 1200;
      const o = AC.createOscillator(), g = AC.createGain();
      o.type = 'triangle'; o.frequency.value = f; o.connect(g); g.connect(comp);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5, t + 0.03);
      g.gain.setValueAtTime(0.5, t + pulse * 0.8);
      g.gain.exponentialRampToValueAtTime(0.0001, t + pulse * 0.98);
      o.start(t); o.stop(t + pulse);
    }
  } catch (e) { }
  try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch (e) { }
}
/* ---------- (11/11، طلبه) تنبيه الأوردرات اللي مستنية مندوب — للكاشير بس، كل 5 دقايق، وليه زرار كتم مستقل ---------- */
const NEED_MS = 5 * 60000, NEED_FIRST = 5 * 60000;   // أول تنبيه بعد 5 دقايق، وبعدها كل 5 دقايق
let NEED_MUTE = false; try { NEED_MUTE = localStorage.getItem('delNeedMute') === '1'; } catch (e) { }
let NEED_LAST = 0; const SYS_LAST = new Map();
const needMuteLbl = () => NEED_MUTE ? '🔕 تنبيه المندوب مكتوم' : '🔔 تنبيه المندوب شغال';
function needChime(kind) {   // نغمتين مختلفتين: «دينج-دونج» = مستني مندوب · ثلاث نغمات طالعة سريعة = اتقفل سيستم ومفيش مندوب
  try {
    armAudio(); const t0 = AC.currentTime;
    const seq = kind === 'closed' ? [[523, 0], [659, 0.18], [784, 0.36], [523, 0.9], [659, 1.08], [784, 1.26]] : [[659, 0], [523, 0.35], [659, 0.9], [523, 1.25]];
    seq.forEach(([f, d]) => {
      const o = AC.createOscillator(), g = AC.createGain(), t = t0 + d;
      o.type = kind === 'closed' ? 'square' : 'triangle'; o.frequency.value = f; o.connect(g); g.connect(AC.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(kind === 'closed' ? 0.35 : 0.6, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.start(t); o.stop(t + 0.32);
    });
  } catch (e) { }
}
function needBanner(o) {   // رسالة على الشاشة دقيقة وتختفي، وفيها X للإغلاق
  try {
    const old = document.getElementById('nb_' + o.id); if (old) old.remove();
    let box = document.getElementById('needBnrs');
    if (!box) { box = document.createElement('div'); box.id = 'needBnrs'; box.style.cssText = 'position:fixed;top:10px;left:10px;right:10px;z-index:99999;display:flex;flex-direction:column;gap:8px;align-items:center;pointer-events:none'; document.body.appendChild(box); }
    const d = document.createElement('div'); d.id = 'nb_' + o.id;
    d.style.cssText = 'pointer-events:auto;max-width:520px;width:100%;background:#fff7ed;border:2px solid #f97316;color:#7c2d12;border-radius:14px;padding:12px 44px 12px 14px;font-weight:700;font-size:15px;box-shadow:0 6px 20px rgba(0,0,0,.25);position:relative;direction:rtl;line-height:1.6';
    d.textContent = `🔔 يوجد أوردر ${o.customerName ? 'باسم ' + o.customerName : 'بدون اسم'} تم تقفيله سيستم ولم يعين مندوب`;
    const x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.setAttribute('aria-label', 'إغلاق');
    x.style.cssText = 'position:absolute;top:6px;right:8px;width:32px;height:32px;min-height:0;border:0;border-radius:50%;background:#fed7aa;color:#7c2d12;font-size:16px;font-weight:700;cursor:pointer;padding:0';
    x.onclick = () => d.remove(); d.appendChild(x); box.appendChild(d);
    setTimeout(() => d.remove(), 60000);
  } catch (e) { }
}
function needWatch() {
  if (ROLE !== 'cashier' || ST.mute || NEED_MUTE || !audioOn()) return;
  const now = Date.now(), noDrv = [...OPEN.values()].filter(o => !o.driverName && o.status === 'PENDING' && !isPost(o));
  SYS_LAST.forEach((_, id) => { if (!noDrv.some(o => o.id === id)) SYS_LAST.delete(id); });
  const open = noDrv.filter(o => !o.posEndTime && now - (o.startTime || now) >= NEED_FIRST);                       // مستني مندوب من 5 دقايق
  const closed = noDrv.filter(o => o.posEndTime && now - o.posEndTime >= NEED_FIRST && now - (SYS_LAST.get(o.id) || 0) >= NEED_MS);   // اتقفل في فارما فلاي من 5 دقايق
  const doOpen = open.length && now - NEED_LAST >= NEED_MS;
  if (!doOpen && !closed.length) return;
  if (doOpen) NEED_LAST = now; closed.forEach(o => SYS_LAST.set(o.id, now));   // يمنع تكرار التنبيه أثناء الانتظار
  if (doOpen) needChime('need');
  if (closed.length) {
    setTimeout(() => needChime('closed'), doOpen ? 2000 : 0);
    closed.forEach(o => needBanner(o));
  }
}
function checkDelivered() {   // (11/11) مندوب ضغط «سلّمت للعميل» ← نغمة + رسالة للكاشير (أول تحميل مبيرنش)
  const ids = new Set([...OPEN.values()].filter(o => o.deliveredAt).map(o => o.id));
  if (DLV) { const fresh = [...ids].filter(id => !DLV.has(id)); if (fresh.length) { beep(700, 2); const o = OPEN.get(fresh[0]); toast(`✅ ${nm(o.driverName)} سلّم لـ ${o.customerName || 'العميل'} — استلم منه الفلوس`); } }
  DLV = ids;
}
let SEEN = null;   // الأوردرات المفتوحة اللي شفناها (أول تحميل مبيرنش)
function checkNew() {
  const ids = new Set(OPEN.keys());
  if (SEEN) { let n = 0; ids.forEach(id => { if (!SEEN.has(id)) { const o = OPEN.get(id); if (o && !o.driverName && o.source === 'pos') n++; } }); if (n && T.C.siren) siren(); }
  SEEN = ids;
}
let TRK = { enabled: true }, LIVE = { enabled: true }, LOC = new Map(), PNG = new Map(), DLV = null;   // LIVE = زرار الأدمن للتتبع المباشر (deliv_cfg/live) · LOC = مواقع المناديب المباشرة (deliv_loc)

/* ---------- اقتراح المنطقة من عنوان العميل (تجربة 2/11 — الكاشير يغيّره عادي، ودقته بتظهر في الإحصائيات) ---------- */
const nrm = t => String(t || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\u064B-\u0652]/g, '');
function suggestZone(district) { return T.suggest(district); }   // (4/12) الكلمات لكل منطقة من لوحة التحكم

/* ---------- البيانات ---------- */
const rebuild = () => { const m = new Map(OPEN); DONE.forEach((v, k) => m.set(k, v)); ORDERS = [...m.values()]; };
const findOrder = id => ORDERS.find(o => o.id === id) || HIST.find(o => o.id === id);
const active = () => ORDERS.filter(o => o.status === 'PENDING').sort((a, b) => b.startTime - a.startTime);   // (5/11، طلبه) الجديد فوق والقديم تحت
const isPost = o => !o.driverName && !!(o.postponed && o.postponed.at);   // (19/12، طلبه) العميل أجّل: الأوردر رجع من غير مندوب وبيستنى في قسم «مؤجلة» (مفيش صفارة ولا تنبيه ولا حذف المقفول)
// كل اللي اتسلّم: الفترة المحمّلة + الحي (الحي بيكسب)
const pool = () => { const m = new Map(); HIST.forEach(o => m.set(o.id, o)); ORDERS.forEach(o => { if (o.status === 'COMPLETED') m.set(o.id, o); }); return [...m.values()].filter(o => o.status === 'COMPLETED' && o.endTime && o.driverName); };
const drvList = () => { const s = new Set(DRIVERS.map(d => d.name)); ORDERS.forEach(o => o.driverName && s.add(o.driverName)); HIST.forEach(o => o.driverName && s.add(o.driverName)); return [...s]; };

function periodRange() {
  const now = Date.now(), t = opDay(now), back = n => opDay(now - n * 864e5);
  switch (ST.period) {
    case 'today': return [t, t];
    case 'yest': return [back(1), back(1)];
    case '7': return [back(6), t];
    case 'month': return [t.slice(0, 8) + '01', t];
    case 'day': { const d = ST.day || t; return [d, d]; }   // (12/12، طلبه) يوم واحد بالتقويم
    case 'custom': { let a = ST.from || t, b = ST.to || t; if (a > b) [a, b] = [b, a]; const lim = addDay(b, -119); if (a < lim) a = lim; return [a, b]; }   // أقصى 120 يوم
    default: return [back(89), t];                                                                                                              // «آخر 90 يوم»
  }
}
function filtered() {
  const [a, b] = periodRange();
  return pool().filter(o => { const k = opDay(o.endTime); return k >= a && k <= b && (!ST.driver || o.driverName === ST.driver) && (!ST.zone || (o.zone || (T.zones[0] || {}).n) === ST.zone); });
}
async function fetchRange(a, b) {
  const st = cairoStart(a), en = cairoStart(addDay(b, 1)) - 1;
  const snap = await getDocs(query(collection(DB, 'deliv_orders'), where('endTime', '>=', st), where('endTime', '<=', en), limit(5000)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
// (26/11) توفير حصة Firebase: الفترة بتتسحب لحد امبارح بس (اللي خلص عمره ما بيتغير ← كاش 6 ساعات) والنهارده بييجي من الشاشة الحية (DONE) من غير قراية تانية.
// قبل كده كل فتحة «آخر 90 يوم/الشهر» كانت بتسحب لحد 5000 أوردر وتتعاد كل 10 دقايق على كل جهاز.
const PAST_MS = 6 * 3600e3;
const pastKey = hk => { const [a, b] = hk.split('|'), t = opDay(Date.now()), e = b >= t ? addDay(t, -1) : b; return a > e ? '' : a + '|' + e; };
async function loadHist(hk) {
  const pk = pastKey(hk), c = pk && HC.get(pk);
  try {
    if (!pk) HIST = [];
    else if (c && Date.now() - c.at < PAST_MS) HIST = c.rows;
    else { const [a, b] = pk.split('|'); const rows = await fetchRange(a, b); HC.set(pk, { at: Date.now(), rows }); HIST = rows; }
  } catch (e) { toast('مقدرتش أحمّل الفترة: ' + (e.code || e.message)); HIST = []; }
  ST.histKey = hk; ST.loading = false; safeRender();
}
function commEnsure() {   // عمولة يوم غير النهارده: بنسحبه عند الطلب
  const day = ST.cday || opDay(Date.now());
  if (day === opDay(Date.now())) return;
  const k = day + '|' + day, c = HC.get(k);
  if ((c && Date.now() - c.at < PAST_MS) || ST.commLoading === k) return;
  ST.commLoading = k;
  fetchRange(day, day).then(rows => HC.set(k, { at: Date.now(), rows })).catch(e => { toast('عمولة اليوم: ' + (e.code || e.message)); HC.set(k, { at: Date.now(), rows: [] }); })
    .finally(() => { ST.commLoading = ''; safeRender(); });
}

function driverStats(list, bm) {
  const mk = n => ({ n, c: 0, tms: 0, rn: 0, rms: 0, val: 0, out: 0, outVal: 0, comm: 0, b: [0, 0, 0, 0, 0] });
  const m = new Map();
  drvList().forEach(d => m.set(d, mk(d)));
  list.forEach(o => {
    const x = m.get(o.driverName) || (m.set(o.driverName, mk(o.driverName)), m.get(o.driverName));
    const t = totMs(o) / MIN;
    x.c++; x.tms += totMs(o); x.val += o.orderValue || 0;
    if (endSrc(o) === 'app') { x.rn++; x.rms += rideMs(o, bm.get(o.id)); }   // وقت الخروج→التسليم من ضغطة التطبيق بس
    if (paid(o)) { x.out++; x.outVal += o.orderValue || 0; x.comm += commOf(o); }
    x.b[t < 10 ? 0 : t < 15 ? 1 : t < 20 ? 2 : t <= 30 ? 3 : 4]++;
  });
  return [...m.values()].sort((a, b) => b.c - a.c);
}

/* ---------- العرض ---------- */
function render() {
  if (!ROOT) return;
  const act = active(), tabs = [['live', '🛵 شغّال دلوقتي', act.length], ['today', '✅ اتسلّمت النهارده', [...DONE.values()].filter(o => o.driverName && o.endTime).length]];
  if (seeStats()) tabs.push(['stats', '📊 الطيارين'], ['log', '📋 السجل'], ['comm', '💰 العمولة'], ['audit', '🧾 سجل التغييرات']);
  if (!tabs.some(t => t[0] === ST.view)) ST.view = 'live';
  const hk = periodRange().join('|'), hist = seeStats() && (ST.view === 'stats' || ST.view === 'log' || ST.view === 'comm');
  if (hist && ST.histKey !== hk && !ST.loading) { ST.loading = true; loadHist(hk); }
  if (ST.commOpen) commEnsure();
  if (ST.view === 'audit' && seeStats()) audEnsure();
  const body = !READY ? '<p class="sub">جاري التحميل…</p>' : ST.view === 'live' ? liveHtml(act) : ST.view === 'today' ? todayHtml() : ST.view === 'audit' ? audHtml()
    : (ST.loading || ST.histKey !== hk) ? `${filterBar()}<div class="empty">⏳ جاري تحميل أوردرات الفترة…</div>` : ST.view === 'stats' ? statsHtml() : ST.view === 'comm' ? commTabHtml() : logHtml();
  ROOT.innerHTML = `<div class="dbar">${tabs.map(t => `<button class="${ST.view === t[0] ? 'on' : ''}" data-v="${t[0]}">${t[1]}${t[2] != null ? `<span class="n">${t[2]}</span>` : ''}</button>`).join('')}
</div>
    ${body}${ST.ask ? askHtml() : ''}`;
  ROOT.querySelectorAll('[data-tdrv]').forEach(e => e.onchange = () => { ST.todayDrv = e.value; render(); });
  ROOT.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { ST.view = b.dataset.v; EDIT = null; render(); });
  ROOT.querySelectorAll('[data-hid]').forEach(b => b.onclick = () => { const d = b.dataset.hid; HID.has(d) ? HID.delete(d) : HID.add(d); try { localStorage.setItem('delHid', JSON.stringify([...HID])); } catch (e) { } render(); });
  ROOT.querySelectorAll('[data-mutend]').forEach(b => b.onclick = () => { NEED_MUTE = !NEED_MUTE; try { localStorage.setItem('delNeedMute', NEED_MUTE ? '1' : '0'); } catch (e) { } if (!NEED_MUTE) NEED_LAST = 0; render(); });
  ROOT.querySelectorAll('[data-mute]').forEach(b => b.onclick = () => { if (!ST.mute && !audioOn()) { armAudio(); beep(880, 2); setTimeout(render, 300); return; } ST.mute = !ST.mute; render(); });
  ROOT.querySelectorAll('[data-delplace]').forEach(b => b.onclick = async () => { if (!confirm('تمسح الموقع المحفوظ للعميل ده؟ (هيتحفظ من جديد مع أول توصيلة بالموقع)')) return; try { await deleteDoc(doc(DB, 'deliv_places', b.dataset.delplace)); PLACES.set(b.dataset.delplace, null); toast('اتمسح'); render(); } catch (e) { toast('مقدرتش: ' + (e.code || e.message)); } });
  ROOT.querySelectorAll('[data-live]').forEach(b => b.onclick = async () => { try { await setDoc(doc(DB, 'deliv_cfg', 'live'), { enabled: !LIVE.enabled }); toast(LIVE.enabled ? 'اتوقف التتبع المباشر' : 'اتشغّل التتبع المباشر'); } catch (e) { toast('مقدرتش: ' + (e.code || e.message)); } });
  ROOT.querySelectorAll('[data-trk]').forEach(b => b.onclick = async () => { try { await setDoc(doc(DB, 'deliv_cfg', 'track'), { enabled: !TRK.enabled }); toast(TRK.enabled ? 'اتوقف تسجيل موقع التسليم' : 'اتشغّل تسجيل موقع التسليم'); } catch (e) { toast('مقدرتش: ' + (e.code || e.message)); } });
  bind();
}

// «مين بيعمل ده؟» — للحذف والتعديل: الجهاز مشترك فبنسجّل الاسم في deliv_log
function askWho(text) { return new Promise(res => { ST.ask = { text, res, sel: localStorage.getItem('del_emp') || '' }; render(); }); }
function askHtml() {
  return `<div class="mback" data-ask style="z-index:90"><div class="mdl"><div class="dform"><h3>${esc(ST.ask.text)}</h3>
    <div class="fld"><label>مين اللي بيعمل ده؟ (بيتسجل)</label><select id="whoSel"><option value="">-- اختر اسمك --</option>${EMPLOYEES.map(x => `<option ${x === ST.ask.sel ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
    <button class="go" data-whook>تأكيد</button><button class="go ghost" data-whono>إلغاء</button></div></div></div>`;
}
async function logAct(act, o, extra) {   // سجل بيتكتب بس (deliv_log) — فشله مبيوقفش الشغل
  try {
    await addDoc(collection(DB, 'deliv_log'), { at: serverTimestamp(), act, oid: o ? o.id : '', by: UID, who: (extra && extra.who) || '',
      full: o ? JSON.stringify(o) : '', d: extra && extra.d ? JSON.stringify(extra.d) : '' });
  } catch (e) { }
}

function formHtml() {
  const e = EDIT ? findOrder(EDIT) : null, drs = drvList(), lock = !!(e && e.driverName && !isAdm());
  const d = e ? { emp: e.employeeName || '', drv: e.driverName, cus: e.customerName || '', zone: e.zone || '', val: e.orderValue, chg: e.changeGiven || '', visa: !!e.isVisa, voda: !!e.isVodafoneCash, note: e.notes || '' }
    : { emp: DR.emp !== undefined ? DR.emp : (localStorage.getItem('del_emp') || ''), drv: DR.drv || '', cus: DR.cus || '', zone: DR.zone || '', val: DR.val || '', chg: DR.chg || '', visa: !!DR.visa, voda: !!DR.voda, note: DR.note || '' };
  return `<div class="dform ${e ? 'edit' : ''}" id="dForm"><h3>${e ? '✏️ تعديل الأوردر' : '🚀 تسجيل طلب جديد'}</h3>
  ${e ? '' : '<p class="hint2">فواتير التوصيل بتنزل هنا لوحدها من فارما فلاي — سجّل بإيدك بس الأوردر اللي ملوش فاتورة، علشان ميتكررش.</p>'}
  <div class="fld emp"><label>الموظف المسئول <span class="req">* (إجباري)</span></label>
    <select id="dEmp"><option value="">-- اختر الموظف المسئول (إجباري) --</option>${EMPLOYEES.map(x => `<option ${x === d.emp ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
  <div class="fld"><div style="display:flex;justify-content:space-between;align-items:center"><label style="margin:0">اسم المندوب</label>${canDrv() ? '<button type="button" class="lnk" data-adddrv>+ إضافة مندوب جديد</button>' : ''}</div>
    <div class="row2"><select id="dDrv">${drs.length ? '' : '<option value="">لا يوجد مناديب مسجلين</option>'}${drs.map(x => `<option ${d.drv === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      ${ROLE === 'admin' ? '<button type="button" class="trash" data-deldrv title="حذف المندوب">🗑</button>' : ''}</div></div>
  <div class="fld"><label>اسم العميل (اختياري)</label><input id="dCus" placeholder="مثال: محمد أحمد" value="${esc(d.cus)}"></div>
  <div class="fld"><label class="lbl b">المنطقة والنطاق <span class="req">* (إجباري — لازم تختار واحدة)</span></label>
    ${lock ? '<p class="hint2">القيمة والمنطقة اتقفلوا بعد تأكيد المندوب — لو غلط اطلب من الأدمن يعدّلهم.</p>' : ''}
    <div class="zones" id="dZone">
      ${zoneBtns(d.zone, 'z', lock)}</div></div>
  <div class="fld g2"><div><label class="lbl">قيمة الطلب</label><input id="dVal" type="number" inputmode="decimal" min="0" step="0.5" placeholder="0.00" ${lock ? 'disabled' : ''} value="${d.val}"></div>
    <div><label class="lbl">فكة إضافية للطلب</label><input id="dChg" type="number" inputmode="decimal" min="0" step="0.5" placeholder="0.00" value="${d.chg}"></div></div>
  <div class="fld"><label class="lbl">طريقة الدفع الخاصة بالطلب</label><div class="pays">
    <label class="pay visa ${d.visa ? 'on' : ''}"><span><i class="ic">💳</i><span><b>فيزا</b><small>دفع بالفيزا</small></span></span><input type="checkbox" id="dVisa" ${d.visa ? 'checked' : ''}></label>
    <label class="pay voda ${d.voda ? 'on' : ''}"><span><i class="ic">📱</i><span><b>فودافون كاش</b><small>محفظة إلكترونية</small></span></span><input type="checkbox" id="dVoda" ${d.voda ? 'checked' : ''}></label></div></div>
  <div class="fld"><label>ملاحظات (للتذكرة)</label><input id="dNote" placeholder="مثال: تسليم عند الباب الخلفي..." value="${esc(d.note)}"></div>
  <button class="go" id="dGo">${e ? 'حفظ التعديل' : 'بدء التوصيل'}</button>
  ${e ? '<button class="go ghost" id="dCancel">إلغاء التعديل</button>' : ''}<div class="err" id="dErr"></div></div>`;
}

const muteLbl = () => ST.mute ? '🔇 الصوت مكتوم' : audioOn() ? '🔊 الصوت مفعل' : '🔈 اضغط هنا لتفعيل الصوت';
function liveHtml(act) {
  const now = Date.now(), bm = batchMap(ORDERS.filter(o => o.driverName && now - t0(o) < 36 * 3600e3), now);
  const needN = act.filter(o => !o.driverName && !isPost(o)).length, postN = act.filter(isPost).length;
  const lateN = act.filter(o => o.driverName && !o.deliveredAt && !isOut(o) && now - o.startTime >= PROMISE).length;
  const cardArr = act.map(o => {
    if (!o.driverName) return asgCard(o, now);
    const b = bm.get(o.id) || { batch: false, size: 1, idx: 1 }, out = isOut(o);
    const late = !out && now - o.startTime >= PROMISE, min = Math.floor((now - o.startTime) / MIN), ride = Math.floor((now - t0(o)) / MIN), warn = min >= 20;
    const cls = late ? 'late' : out ? 'outz' : b.batch ? 'batch' : '';
    const tot = (o.orderValue || 0) + (o.changeGiven || 0);
    const dl = o.deliveredAt;   // (11/11) المندوب سلّم للعميل من موبايله — فاضل الفلوس والكاشير يقفل
    if (dl) {
      const mp = o.deliveredLoc ? `https://www.google.com/maps?q=${o.deliveredLoc.lat},${o.deliveredLoc.lng}` : '';
      return `<div class="oc tile dlv" data-id="${o.id}" data-out="${out ? 1 : 0}">
      <div class="th"><b class="dn">${esc(nm(o.driverName))}</b>${b.batch ? `<span class="bg bat" title="طلعة مجمعة: أوردر ${b.idx} من ${b.size}">🔗 ${b.idx}/${b.size}</span>` : ''}</div>
      <div class="tt"><span class="bd dlvb">✅ سُلّم للعميل ${timeStr(dl)}</span></div>
      <div class="rd"><span data-ride="${t0(o)}">${rideTxt(now - t0(o))}</span><br><span data-wt="${dl}">${wtTxt(now - dl)}</span></div>
      <div class="tc" title="${esc(o.customerName || '')}">${o.customerName ? '👤 ' + esc(o.customerName) : '&nbsp;'}</div>${telHtml(o)}${o.district ? `<div class="tdst" title="${esc(o.district)}">🏠 ${esc(o.district)}</div>` : ''}${itmHtml(o)}
      <div class="tm2"><b>${M(tot)}</b>${o.changeGiven ? `<small>قيمة ${N(o.orderValue)} + فكة ${N(o.changeGiven)}</small>` : '<small>&nbsp;</small>'}</div>
      <div class="tb"><span class="bg ${out ? 'zout' : 'zin'}">${zBadge(o)}</span>${o.isVisa ? '<span class="pb v" title="فيزا">💳</span>' : ''}${o.isVodafoneCash ? '<span class="pb f" title="فودافون كاش">📱</span>' : ''}${mp ? `<a class="mapl" href="${mp}" target="_blank" rel="noopener" title="مكان التسليم${o.deliveredLoc.acc ? ' (دقة ±' + o.deliveredLoc.acc + ' م)' : ''}">🗺 مكان التسليم</a>` : `<span class="nt" title="اتسلّم من غير موقع">📍✖</span>`}${placeChip(o)}${o.notes ? `<span class="nt" title="${esc(o.notes)}">📝</span>` : ''}</div>
      ${canWrite() ? `<div class="tbtn"><button class="fin" data-fin="${o.id}">💰 استلمت الفلوس — قفل</button><div class="ib"><button class="prn" data-rc="${o.id}" title="طباعة ريسيت">🖨</button><button class="edt" data-ed="${o.id}" title="تعديل">✏️</button><button class="del" data-rm="${o.id}" title="حذف">🗑</button></div></div>` : ''}</div>`;
    }
    return `<div class="oc tile ${cls}" data-id="${o.id}" data-start="${o.startTime}" data-bs="${o.startTime}" data-th="${PROMISE}" data-as="${t0(o)}" data-out="${out ? 1 : 0}" data-batch="${b.batch ? 1 : 0}">
      <div class="th"><b class="dn">${esc(nm(o.driverName))}</b>${b.batch ? `<span class="bg bat" title="طلعة مجمعة: أوردر ${b.idx} من ${b.size}">🔗 ${b.idx}/${b.size}</span>` : ''}</div>
      <div class="tt"><span class="bd ${late ? 'late' : out ? 'out' : warn ? 'warn' : ''}" data-bd>🕒 ${min} د</span><span data-lt class="${late ? 'bg red' : ''}">${late ? '⚠ متأخر' : ''}</span></div>
      <div class="rd" data-rd>خرج من ${ride} د</div>
      <div class="tc" title="${esc(o.customerName || '')}">${o.customerName ? '👤 ' + esc(o.customerName) : '&nbsp;'}</div>${telHtml(o)}${o.district ? `<div class="tdst" title="${esc(o.district)}">🏠 ${esc(o.district)}</div>` : ''}${itmHtml(o)}
      <div class="tm2"><b>${M(tot)}</b>${o.changeGiven ? `<small>قيمة ${N(o.orderValue)} + فكة ${N(o.changeGiven)}</small>` : '<small>&nbsp;</small>'}</div>
      <div class="tb"><span class="bg ${out ? 'zout' : 'zin'}">${zBadge(o)}</span>${o.isVisa ? '<span class="pb v" title="فيزا">💳</span>' : ''}${o.isVodafoneCash ? '<span class="pb f" title="فودافون كاش">📱</span>' : ''}${o.notes ? `<span class="nt" title="${esc(o.notes)}">📝</span>` : ''}${o.posEndTime ? '<span class="nt" title="اتقفل في السيستم">✅</span>' : ''}${placeChip(o)}</div>
      ${canWrite() ? `<div class="tbtn"><button class="fin" data-fin="${o.id}">✔ تسليم</button><button type="button" class="pp" data-pp="${o.id}" title="العميل طلب يأجّل — الأوردر يتشال من المندوب ويروح «مؤجلة»">⏸ العميل أجّل</button><div class="ib"><button class="prn" data-rc="${o.id}" title="طباعة ريسيت">🖨</button><button class="edt" data-ed="${o.id}" title="تعديل">✏️</button><button class="del" data-rm="${o.id}" title="حذف">🗑</button></div></div>` : ''}</div>`;
  });
  const outCards = [], needCards = [], postCards = [];
  act.forEach((o, n) => (o.driverName ? outCards : isPost(o) ? postCards : needCards).push(cardArr[n]));
  return `<div class="topbar">${canWrite() ? `<button type="button" class="newbar" data-new><span>➕ تسجيل أوردر جديد</span><small>للأوردر اللي ملوش فاتورة</small></button>` : ''}<button type="button" class="newbar comm" data-comm><span>💰 عمولة الدليفري</span><small>اضغط لعرض عمولة كل مندوب</small></button></div>
    <div class="lhead"><div><h2 style="display:inline">الأوردرات النشطة حالياً</h2><span class="pill">${act.length - needN - postN} جاري توصيلها</span>${needN ? `<span class="pill am" data-goneed style="cursor:pointer">🧾 ${needN} محتاج مندوب ↓</span>` : ''}${postN ? `<span class="pill" style="background:#fef3c7;color:#92400e">⏸ ${postN} مؤجل</span>` : ''}${lateN ? `<span class="pill red">⚠ ${lateN} عدّى 30 دقيقة من الفاتورة</span>` : ''}</div>
      <span>${ROLE === 'cashier' ? `<button class="sndb ${NEED_MUTE ? 'off' : ''}" data-mutend>${needMuteLbl()}</button> ` : ''}<button class="sndb ${ST.mute ? 'off' : ''}" data-mute>${muteLbl()}</button>${isAdm() ? ` <button class="sndb ${TRK.enabled ? '' : 'off'}" data-trk title="لما يتوقف: المندوب بيسلّم من غير ما يتسجل مكانه">${TRK.enabled ? '📍 موقع التسليم شغال — إيقاف' : '📍 موقع التسليم متوقف — تشغيل'}</button> <button class="sndb ${LIVE.enabled ? '' : 'off'}" data-live title="تشغيل/إيقاف التتبع المباشر لكل المناديب">${LIVE.enabled ? '🛰 التتبع المباشر شغال — إيقاف' : '🛰 التتبع المباشر متوقف — تشغيل'}</button>` : ''}</span></div>
    <div class="split">
      <div class="pane need" id="needSec"><h3><span>🧾 مستنية تأكيد المندوب (${needN})</span>${canWrite() && closedNoDrv().length ? `<button type="button" class="ghost sm" style="color:#b91c1c" data-rmclosed>🗑 حذف المقفول في السيستم (${closedNoDrv().length})</button>` : ''}</h3>
        ${postN ? `<button type="button" class="pstbn" style="margin-top:0" data-posttg aria-expanded="${ST.postOpen ? 'true' : 'false'}"><span>⏸ مؤجلة — العميل أجّل (${postN})</span><small>${ST.postOpen ? '▲ إخفاء' : '▼ اضغط لعرض الأوردرات'}</small></button>${ST.postOpen ? `<div class="stack">${postCards.join('')}</div>` : ''}` : ''}
        ${needN > 1 || act.length > needN || DONE.size ? `<input type="search" id="needQ" value="${esc(ST.needQ || '')}" placeholder="🔎 بحث باسم العميل أو رقم الفاتورة أو التليفون أو العنوان" style="width:100%;margin:0 0 8px;min-height:42px"><div class="sres" id="needOut"></div>` : ''}
        ${needN ? `<div class="stack">${needCards.join('')}</div><div class="empty" id="needNone" style="display:none">مفيش أوردر بالاسم ده</div>` : '<div class="empty">مفيش أوردرات مستنية</div>'}</div>
      <div class="pane"><h3><span>🛵 جاري توصيلها (${outCards.length})</span></h3>
        ${outGroups(act, cardArr) || '<div class="empty">مفيش أوردر جاري توصيله دلوقتي</div>'}</div>
    </div>
    ${ST.commOpen ? `<div class="mback" data-mback2><div class="mdl"><button type="button" class="mclose" data-closecomm title="إغلاق">✕</button>${commHtml()}</div></div>` : ''}
    ${canWrite() && (ST.formOpen || EDIT) ? `<div class="mback" data-mback><div class="mdl"><button type="button" class="mclose" data-closeform title="إغلاق">✕</button>${formHtml()}</div></div>` : ''}`;
}

const sellerOf = o => o.employeeName ? nm(o.employeeName) + (o.source === 'pos' ? '' : ' (يدوي)') : '—';   // البائع على فارما فلاي (للأوردر اليدوي: اللي سجّله)
const confOf = o => o.confirmedBy ? nm(o.confirmedBy) : '—';                                               // اللي أكّد الأوردر على المندوب
/* (14/11، طلبه) موقع العميل المحفوظ (deliv_places/{رقم العميل في فارما فلاي}): بيظهر على كارت الأوردر لو العميل اتسلّمله قبل كده بالموقع */
const PLACES = new Map(), PLQ = new Set();
function needPlace(o) {
  const k = o.custId; if (!k || PLACES.has(k) || PLQ.has(k)) return; PLQ.add(k);
  getDoc(doc(DB, 'deliv_places', k)).then(s => { PLACES.set(k, s.exists() ? s.data() : null); safeRender(); }).catch(() => { PLQ.delete(k); });
}
const placeChip = o => {
  needPlace(o); const p = o.custId && PLACES.get(o.custId); if (!p) return '';
  return `<a class="mapl" href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener" title="موقع محفوظ من توصيلة قبل كده${p.by ? ' — ' + esc(p.by) : ''}">📍 موقعه محفوظ</a>${isAdm() ? `<button type="button" class="ib" data-delplace="${esc(o.custId)}" title="امسح الموقع المحفوظ (لو غلط)" style="border:0;background:none;cursor:pointer">🗑</button>` : ''}`;
};
const mapUrl = o => o.deliveredLoc ? `https://www.google.com/maps?q=${o.deliveredLoc.lat},${o.deliveredLoc.lng}` : '';
const locCell = o => o.deliveredLoc ? `<a class="mapl" href="${mapUrl(o)}" target="_blank" rel="noopener" title="دقة ±${o.deliveredLoc.acc || '?'} م">📍 الموقع</a>` : o.deliveredAt ? '<span class="sub">من غير موقع</span>' : '—';
/* (12/11، طلبه) «اتسلّمت النهارده»: الأوردرات اللي اتقفلت من 9 الصبح مع وقت تسليم المندوب للعميل وموقعه — بتظهر للكاشير والأدمن (من غير قراية زيادة، بنفس اشتراك «اللي اتسلّم النهارده») */
function todayHtml() {
  const all = [...DONE.values()].filter(o => o.driverName && o.endTime), names = [...new Set(all.map(o => o.driverName))].sort((a, b) => nm(a).localeCompare(nm(b), 'ar'));
  if (ST.todayDrv && !names.includes(ST.todayDrv)) ST.todayDrv = '';
  const list = all.filter(o => !ST.todayDrv || o.driverName === ST.todayDrv).sort((a, b) => (b.deliveredAt || b.endTime) - (a.deliveredAt || a.endTime));
  const withLoc = list.filter(o => o.deliveredLoc).length;
  return `<div class="ctl"><select data-tdrv aria-label="الطيار"><option value="">كل الطيارين (${N(all.length)})</option>${names.map(d => `<option value="${esc(d)}" ${ST.todayDrv === d ? 'selected' : ''}>${esc(nm(d))} (${N(all.filter(o => o.driverName === d).length)})</option>`).join('')}</select></div>
  <div class="tw"><table><tr><th>سُلّم للعميل</th><th>اتقفل</th><th>من الفاتورة للتسليم</th><th class="l">الطيار</th><th class="l">العميل</th><th>القيمة</th><th>الدفع</th><th class="l">البائع (فارما فلاي)</th><th class="l">أكّد على المندوب</th><th>الموقع</th></tr>
  ${list.map(o => `<tr><td>${o.deliveredAt ? '<b>' + timeStr(o.deliveredAt) + '</b>' : '—'}</td><td>${timeStr(o.endTime)}</td><td>${o.deliveredAt ? durMin(o.deliveredAt - o.startTime) : '—'}</td><td class="l">${esc(nm(o.driverName))}</td><td class="l">${esc(o.customerName || '—')}</td><td>${M(o.orderValue)}</td><td>${o.isVisa ? 'فيزا' : o.isVodafoneCash ? 'فودافون' : 'كاش'}</td><td class="l">${esc(sellerOf(o))}</td><td class="l">${esc(confOf(o))}</td><td>${locCell(o)}</td></tr>`).join('') || '<tr><td colspan="10" class="empty">مفيش أوردرات اتقفلت من 9 الصبح</td></tr>'}</table></div>
  <p class="sub">${N(list.length)} أوردر اتقفل النهارده (من ${DAY_H} الصبح)${ST.todayDrv ? ' للطيار ' + esc(nm(ST.todayDrv)) : ''} · ${N(withLoc)} منهم بموقع تسليم. «سُلّم للعميل» = لحظة ضغط المندوب من موبايله، و«اتقفل» = لحظة قفل الكاشير بعد الفلوس. الأوردر اللي اتقفل من الكاشير مباشرة (من غير المندوب) مفيهوش وقت ولا موقع.</p>`;
}
const rideTxt = ms => `🛵 خرج من ${Math.max(0, Math.floor(ms / MIN))} د`;   // (12/11، طلبه) بيفضل ظاهر حتى بعد ما المندوب يسلّم للعميل
const wtTxt = ms => `⏳ مستني الفلوس من ${Math.max(0, Math.floor(ms / MIN))} د`;

/* (13/11، طلبه) التتبع المباشر: موبايل المندوب بيبعت موقعه (تطبيق المندوب ← زرار «تشغيل التتبع») · هنا بنعرض الحالة + لينك الخريطة تحت اسم كل مندوب */
const atMs = x => x && x.toMillis ? x.toMillis() : (+x || 0);
// (18/12) مفتاح الاسم موحّد (أ/إ/آ=ا، ى=ي، ة=ه، مسافات) — «احمد على» و«أحمد علي» نفس المندوب (قبل كده اختلاف الكتابة = ⚪ وهو شغّال)
const nk = s => nm(s).toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ');
// (18/12) أصناف الفاتورة (من السيرفر) — قايمة بتتفتح وتتقفل · (28/12، طلبه) بتظهر كمان على كارت المندوب بعد التأكيد
const itmHtml = o => o.items ? `<details class="itm" data-itm="${o.id}" ${(ST.itmOpen || {})[o.id] ? 'open' : ''} style="margin:4px 0 6px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:6px 10px"><summary style="cursor:pointer;font-weight:700;font-size:13px">🧾 أصناف الفاتورة (${o.items.split('\n').length})</summary><div style="font-size:13px;line-height:1.9;margin-top:4px;direction:ltr;text-align:left">${o.items.split('\n').map(l => `<div>${esc(l)}</div>`).join('')}</div></details>` : '';
const lHm = ms => new Date(ms).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' });
const lDur = mn => mn >= 60 ? Math.floor(mn / 60) + ' س ' + (mn % 60) + ' د' : mn + ' د';
/* (28/12، طلبه) خريطة لايف جوه الشاشة: مكان كل المناديب بيتحرك لوحده مع كل موقع جديد (نفس اشتراك deliv_loc — مفيش قراية زيادة).
   لينك جوجل ماب = صورة لحظة الضغط بس ومبيتحركش. المكتبة Leaflet + خريطة OpenStreetMap بتتحمّل أول مرة تتفتح بس. */
let LMAP = null, LMK = new Map(), LMT = null, LFOC = '';
function loadLeaflet() {
  if (window.L && window.L.map) return Promise.resolve();
  return new Promise((ok, no) => {
    const c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(c);
    const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'; sc.onload = ok; sc.onerror = () => no(new Error('map lib')); document.head.appendChild(sc);
  });
}
function mapPts() {
  return [...LOC.values()].filter(l => l && l.on && l.lat != null && l.lng != null).map(l => {
    const at = atMs(l.at), age = Math.max(0, Date.now() - at), cls = age <= 210e3 ? 'live' : age <= 10 * MIN ? 'old' : 'lost';
    return { k: nk(l.name || ''), name: nm(l.name || ''), lat: +l.lat, lng: +l.lng, at, age, cls };
  });
}
function updMap(fit) {
  if (!LMAP) return;
  const pts = mapPts(), seen = new Set(), col = { live: '#16a34a', old: '#d97706', lost: '#dc2626' };
  pts.forEach(p => {
    seen.add(p.k);
    const ago = p.age < 90e3 ? Math.round(p.age / 1000) + ' ث' : lDur(Math.round(p.age / MIN));
    const html = `<div style="transform:translate(-50%,-100%);display:inline-flex;flex-direction:column;align-items:center"><div style="background:${col[p.cls]};color:#fff;border-radius:10px;padding:3px 8px;font:800 13px Tahoma;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.3)">🛵 ${esc(p.name)} <small style="font-weight:600">· ${ago}</small></div><div style="width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-top:9px solid ${col[p.cls]}"></div></div>`;
    const icon = L.divIcon({ className: '', html, iconSize: [0, 0] });
    let m = LMK.get(p.k);
    if (!m) { m = L.marker([p.lat, p.lng], { icon }).addTo(LMAP); LMK.set(p.k, m); }
    else { m.setLatLng([p.lat, p.lng]); m.setIcon(icon); }
    m.bindPopup(`<b>${esc(p.name)}</b><br>آخر موقع: ${lHm(p.at)} (من ${ago})<br><a href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener">افتح في جوجل ماب</a>`);
  });
  LMK.forEach((m, k) => { if (!seen.has(k)) { m.remove(); LMK.delete(k); } });
  const st = document.getElementById('lmapSt');
  if (st) st.textContent = pts.length ? `${pts.length} مندوب على الخريطة · بتتحدّث لوحدها مع كل موقع جديد` : 'مفيش مندوب باعت موقعه دلوقتي';
  if (fit) {
    const f = LFOC && pts.find(p => p.k === nk(LFOC));
    if (f) LMAP.setView([f.lat, f.lng], 16);
    else if (pts.length) LMAP.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng])).pad(0.3), { maxZoom: 16 });
    else LMAP.setView([31.287, 30.026], 14);
  }
}
async function openMap(focus) {
  LFOC = focus || '';
  let box = document.getElementById('lmapBox');
  if (!box) {
    box = document.createElement('div'); box.id = 'lmapBox';
    box.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:10px';
    box.innerHTML = `<div style="background:#fff;border-radius:16px;width:min(980px,100%);height:min(88vh,820px);display:flex;flex-direction:column;overflow:hidden" dir="rtl"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-bottom:1px solid #e2e8f0"><div><b style="font-size:16px">🗺 مكان المناديب — لايف</b><div id="lmapSt" style="font-size:12.5px;color:#64748b">بيحمّل الخريطة…</div></div><button type="button" id="lmapX" style="min-width:44px;min-height:44px;border-radius:12px;border:1px solid #e2e8f0;background:#f8fafc;color:#0f172a;font-size:18px;font-weight:800;cursor:pointer;padding:0">✕ <span style="font-size:13px">قفل</span></button></div><div id="lmapC" style="flex:1;min-height:0"></div><div style="font-size:12px;color:#64748b;padding:6px 12px;border-top:1px solid #e2e8f0">🟢 موقع من أقل من 3½ دقيقة · 🟡 لحد 10 دقايق · 🔴 أقدم — الموبايل بيبعت كل دقيقة أو كل ما يتحرك 75 متر</div></div>`;
    document.body.appendChild(box);
    const close = () => { clearInterval(LMT); LMT = null; if (LMAP) { LMAP.remove(); LMAP = null; } LMK = new Map(); box.remove(); };
    box.querySelector('#lmapX').onclick = close; box.onclick = e => { if (e.target === box) close(); };
  }
  try { await loadLeaflet(); } catch (e) { const st = document.getElementById('lmapSt'); if (st) st.textContent = '⚠ الخريطة مش راضية تتحمّل — جرّب تاني أو افتح جوجل ماب'; return; }
  if (!LMAP) {
    LMAP = L.map('lmapC', { zoomControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(LMAP);
    LMT = setInterval(() => updMap(false), 15000);   // تحديث «من كام ثانية» على العلامات
  }
  updMap(true);
}
function locRow(d) {
  if (!LIVE.enabled) return '<div class="loc off">⛔ التتبع المباشر متوقف من الإدارة</div>';
  const l = LOC.get(nk(d)), p = PNG.get(nk(d));
  const lAt = l && l.on && l.lat != null ? atMs(l.at) : 0, pAt = p ? atMs(p.ping) : 0;
  const bat = p && p.batt != null && pAt > Date.now() - 30 * MIN && +p.batt <= 20 ? ` · 🔋 ${p.batt}%` : '';
  // (18/12) آخر إشارة وصلت من غير موقع وأحدث من آخر موقع ← الموبايل شغّال والتطبيق بيبعت، بس اللوكيشن مقفول (مسؤولية المندوب)
  if (pAt > lAt && Date.now() - pAt <= 10 * MIN) {
    const sec = Math.round((Date.now() - pAt) / 1000);
    return `<div class="loc old"><span>📡 الموبايل بيبعت بس <b>اللوكيشن (GPS) مقفول</b> أو التطبيق مش واخد إذن الموقع — آخر إشارة من ${sec >= 90 ? Math.round(sec / 60) + ' د' : sec + ' ث'}${bat}</span>${l && l.lat != null ? `<a href="https://www.google.com/maps?q=${l.lat},${l.lng}" target="_blank" rel="noopener">🗺 آخر مكان</a>` : ''}</div>`;
  }
  if (!lAt && !pAt) return '<div class="loc off">⚪ ولا إشارة وصلت من موبايله (التتبع مش متشغّل عنده)</div>';
  if (!lAt) return `<div class="loc lost"><span>🔴 آخر إشارة وصلت من موبايله الساعة ${lHm(pAt)} (من ${lDur(Math.round((Date.now() - pAt) / MIN))}) — ومن ساعتها مبعتش حاجة</span></div>`;
  const age = Math.max(0, Date.now() - lAt), sec = Math.round(age / 1000), mn = Math.round(age / MIN);
  const cls = age <= 210e3 ? 'live' : age <= 10 * MIN ? 'old' : 'lost';
  const last = Math.max(lAt, pAt);
  const txt = cls === 'live' ? `🟢 مباشر · آخر تحديث من ${sec} ث${bat}` : cls === 'old' ? `🟡 آخر موقع من ${mn} د${bat}`
    : `🔴 آخر إشارة وصلت من موبايله الساعة ${lHm(last)} (من ${lDur(Math.round((Date.now() - last) / MIN))}) — ومن ساعتها مبعتش حاجة: التطبيق اتقفل أو النت فاصل عنده`;
  return `<div class="loc ${cls}"><span>${txt}</span><span style="display:flex;gap:10px"><button type="button" class="ghost sm" data-lmap="${esc(d)}" style="min-height:34px">🗺 ${cls === 'lost' ? 'آخر مكان' : 'خريطة لايف'}</button><a href="https://www.google.com/maps?q=${l.lat},${l.lng}" target="_blank" rel="noopener" style="font-weight:600;font-size:12px">جوجل ماب</a></span></div>`;
}

/* (7/11، طلبه) الجاري توصيلها متقسمة بكل مندوب + زرار إخفاء/إظهار لكل مندوب (بيتحفظ على الجهاز) */
const HID = (() => { try { return new Set(JSON.parse(localStorage.getItem('delHid') || '[]')); } catch (e) { return new Set(); } })();
function outGroups(act, cardArr) {
  const g = new Map();
  const os = new Map();
  act.forEach((o, n) => { if (o.driverName) { if (!g.has(o.driverName)) { g.set(o.driverName, []); os.set(o.driverName, []); } g.get(o.driverName).push(cardArr[n]); os.get(o.driverName).push(o); } });
  return [...g.entries()].sort((x, y) => String(x[0]).localeCompare(String(y[0]), 'ar')).map(([d, cs]) => {
    const h = HID.has(d);
    // (19/12، طلبه) لو معاه أكتر من أوردر: مربعين — إجمالي كل اللي معاه + إجمالي اللي سلّمه للعملاء (على التطبيق)
    const ol = os.get(d), sum = a => a.reduce((t, o) => t + (+o.orderValue || 0), 0), dl = ol.filter(o => o.deliveredAt);
    const money = ol.length > 1 ? `<span class="dgm dgA" title="مجموع قيمة كل الأوردرات اللي معاه دلوقتي">💰 معاه ${N(sum(ol))} ج</span><span class="dgm dgB" title="مجموع الأوردرات اللي داس عليها «سلّمت» من موبايله">✅ سلّم ${N(sum(dl))} ج <small>(${dl.length} من ${ol.length})</small></span>` : '';
    return `<div class="dgrp"><button type="button" class="dgh" data-hid="${esc(d)}"><b>🛵 ${esc(nm(d))}</b> <span class="pill">${cs.length}</span>${money}<span class="dgt">${h ? '👁 إظهار' : '🙈 إخفاء'}</span></button>${locRow(d)}${h ? '' : `<div class="tiles">${cs.join('')}</div>`}</div>`;
  }).join('');
}

// (18/12، طلبه) رقم تليفون العميل تحت اسمه (من Telephones في فارما فلاي — السيرفر بيبعته في phone، لحد رقمين)
const telHtml = (o, inline) => o && o.phone ? `<${inline ? 'span' : 'div'} class="tph" style="font-size:12.5px;direction:ltr;${inline ? '' : 'margin:2px 0;'}">📞 ${String(o.phone).split(' · ').map(t => `<a href="tel:${esc(t)}" style="color:#0f766e;font-weight:700;text-decoration:none">${esc(t)}</a>`).join(' · ')}</${inline ? 'span' : 'div'}>` : '';
function asgCard(o, now) {
  const a = ASG[o.id] || {}, min = Math.floor((now - o.startTime) / MIN), drs = drvList(), sug = suggestZone(o.district), zsel = a.zone !== undefined ? a.zone : sug;
  const dly = o.importedAt ? `<span>⏱ نزل بعد ${Math.max(0, Math.round((o.importedAt - o.startTime) / 1000))} ث</span>` : '';
  return `<div class="oc asg" data-id="${o.id}" data-start="${o.startTime}" data-bs="${o.startTime}" data-th="${LATE_SINGLE}" data-out="0" data-batch="0">
    <div class="asgh"><h4>${esc(nm(o.customerName) || 'عميل بدون اسم')}</h4><span class="bg bat">${o.source === 'pos' ? 'من السيستم #' + (o.posId || '') : 'يدوي'}</span></div>${telHtml(o)}
    ${isPost(o) ? `<div class="pstb">⏸ العميل أجّل · ${dateStr(o.postponed.at)} ${timeStr(o.postponed.at)}${o.postponed.drv ? ` · كان مع ${esc(nm(o.postponed.drv))}` : ''}${o.postponed.by ? ` · سجّله ${esc(o.postponed.by)}` : ''}${o.postponed.note ? `<br>📝 ${esc(o.postponed.note)}` : ''}</div>` : ''}
    ${itmHtml(o)}
    <div class="asgm">${o.district ? `<span>🏠 ${esc(o.district)}</span>` : ''}${o.employeeName ? `<span>👤 الموظف: ${esc(nm(o.employeeName))}</span>` : ''}${o.posEndTime ? `<span class="okc">✅ اتقفل في السيستم ${timeStr(o.posEndTime)}</span>` : ''}${placeChip(o)}</div>
    <div class="asgm asgt2">${dly}<span data-bd>🕒 منذ ${min} د</span><span>📅 ${dateStr(o.startTime)} · ${timeStr(o.startTime)}</span></div>
    <div class="asgval"><small>قيمة الطلب</small><b>${M(o.orderValue)}</b></div>
    ${canWrite() ? `<div class="asgbox">${canDrv() ? `<div style="display:flex;gap:14px;flex-wrap:wrap"><button type="button" class="lnk" data-adddrv>+ إضافة مندوب جديد</button>${isAdm() ? `<button type="button" class="lnk" style="color:#b91c1c" data-deldrv2="${o.id}">🗑 حذف مندوب</button>` : ''}</div>` : ''}<select data-asd="${o.id}"><option value="">-- اختر المندوب (إجباري) --</option>${drs.map(x => `<option ${a.drv === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <input type="text" data-asn="${o.id}" value="${esc(a.notes || '')}" maxlength="300" placeholder="📝 ملاحظات للمندوب — اختياري (مثلاً: الدور التالت، معاه فكة 200)" style="width:100%;margin:6px 0 0;min-height:42px">
      <input type="url" dir="ltr" data-asl="${o.id}" value="${esc(a.loc || '')}" placeholder="🔗 لينك موقع العميل (لو بعته واتساب) — اختياري" style="width:100%;margin:6px 0;min-height:42px">
      <button type="button" class="brnbtn" data-brn="${o.id}">🏷 خصم عميل (من الفرع)</button>
      <div class="zones" data-asz="${o.id}">
        ${zoneBtns(zsel, 'az', false)}</div>
      <div class="btns"><button class="fin tq" data-asgo="${o.id}">🛵 تأكيد وبدء التوصيل</button><button class="del rd" data-rm="${o.id}">🗑 حذف</button></div>${isPost(o) ? `<button type="button" class="lnk" data-unpost="${o.id}" style="margin-top:8px">↩ رجّعه لقايمة «مستنية تأكيد المندوب»</button>` : ''}</div>` : ''}</div>`;
}

async function assign(id) {
  const o = findOrder(id); if (!o) return;
  const a = ASG[id] || {}, sug = suggestZone(o.district), zone = a.zone !== undefined ? a.zone : sug;
  if (!a.drv) { toast('اختار المندوب الأول'); return; }
  if (!zone) { toast('لازم تختار المنطقة'); const z = ROOT.querySelector(`[data-asz="${id}"]`); if (z) z.classList.add('miss'); return; }
  const loc = String(a.loc || '').trim();   // (15/11، طلبه) لينك موقع العميل اللي بعته واتساب — بيظهر للمندوب «وصّلني للعميل»
  if (loc && (!/^https:\/\/\S+$/i.test(loc) || loc.length > 500)) { toast('لينك الموقع لازم يبدأ بـ https:// (انسخه من واتساب زي ما هو)'); return; }
  let who = 'المدير';
  if (!isAdm()) { who = await askWho(`مين اللي بيأكّد الأوردر ده على المندوب ${nm(a.drv)}؟`); if (!who) return; }   // (14/11، طلبه) اسم اللي أكّد الأوردر على المندوب بيتسجّل على الأوردر
  const data = { driverName: a.drv, zone, assignedAt: Date.now(), zoneSug: sug, confirmedBy: who };
  if (o.postponed) data.postponed = deleteField();   // (19/12) كان مؤجل والعميل طلبه ← خروج جديد
  if (loc) data.custLoc = loc;
  const nts = String(a.notes || '').trim().slice(0, 300); if (nts) data.notes = nts;   // (18/12، طلبه) ملاحظات وقت التأكيد — بتظهر للمندوب في التطبيق وفي الريسيت   // assignedAt = لحظة خروج المندوب · zoneSug = اللي اقترحه البرنامج (لقياس دقته)
  if (o.posEndTime) Object.assign(data, { status: 'COMPLETED', endTime: o.posEndTime, endSource: 'pos', comm: commFor(zone) });   // الكاشير قفل التوصيل في السيستم قبل ما نحدد المندوب
  try {
    await updateDoc(doc(DB, 'deliv_orders', id), data); delete ASG[id]; beep(660, 1); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); render();
    logAct('assign', { ...o, ...data }, { who: isAdm() ? 'admin' : (localStorage.getItem('del_emp') || '') });
    toast(o.posEndTime ? 'اتسجّل واتقفل (اتقفل في السيستم) ✔' : 'الأوردر بدأ 🛵');
  } catch (e) { toast('مقدرتش: ' + (e.code || e.message)); }
}

/* (19/12، طلبه) المندوب كلّم العميل والعميل أجّل: الأوردر بيتشال من المندوب (driverName = '') ويروح قسم «مؤجلة» بالسبب/الميعاد —
   وقت ما العميل يطلبه: «تأكيد وبدء التوصيل» تاني (خروج جديد) أو «رجّعه» لقايمة التأكيد. القيمة والمنطقة ووقت الخروج القديم زي ما هم (القواعد). */
async function postpone(id) {
  const o = findOrder(id); if (!o || !o.driverName) return;
  let who = 'المدير';
  if (!isAdm()) { who = await askWho(`مين اللي بيسجّل إن العميل ${nm(o.customerName) || ''} أجّل؟`); if (!who) return; }
  const note = window.prompt('العميل أجّل — اكتب السبب أو الميعاد اللي عايزه (اختياري):', '');
  if (note === null) return;
  const data = { driverName: '', postponed: { at: Date.now(), by: who, drv: o.driverName, note: String(note).trim().slice(0, 200) } };
  try {
    await updateDoc(doc(DB, 'deliv_orders', id), data); beep(520, 1); render();
    logAct('postpone', { ...o, ...data }, { who: isAdm() ? 'admin' : who });
    toast('⏸ اتنقل لـ «مؤجلة» — ومش على المندوب دلوقتي');
  } catch (e) { toast('مقدرتش: ' + (e.code || e.message)); }
}
async function unpost(id) {
  const o = findOrder(id); if (!o) return;
  try { await updateDoc(doc(DB, 'deliv_orders', id), { postponed: deleteField() }); render(); logAct('unpost', o, { who: isAdm() ? 'admin' : (localStorage.getItem('del_emp') || '') }); toast('↩ رجع لقايمة التأكيد'); }
  catch (e) { toast('مقدرتش: ' + (e.code || e.message)); }
}

// عمولة الدليفري باليوم: الأوردرات اللي اتسلّمت خارج المعمورة في اليوم ده، لكل مندوب (المبلغ = comm المتخزن على كل أوردر)
function commHtml() {
  const today = opDay(Date.now()), day = ST.cday || today, per = new Map();
  drvList().forEach(n => per.set(n, { c: 0, m: 0 }));
  const k = day + '|' + day, c = HC.get(k);
  const rows = day === today ? ORDERS.filter(o => o.status === 'COMPLETED') : ((c && c.rows) || []);
  const loading = day !== today && !c;
  rows.forEach(o => { if (o.endTime && o.driverName && paid(o) && opDay(o.endTime) === day) { const x = per.get(o.driverName) || { c: 0, m: 0 }; x.c++; x.m += commOf(o); per.set(o.driverName, x); } });
  const list = [...per.entries()].sort((a, b) => b[1].c - a[1].c), tc = list.reduce((s, r) => s + r[1].c, 0), tm = list.reduce((s, r) => s + r[1].m, 0);
  return `<div class="cmm"><div class="lhead" style="border:0;margin-bottom:8px"><h2>💰 عمولة الدليفري — يوم ${+day.slice(8)}/${+day.slice(5, 7)} <small style="font-size:12px;color:#64748b;font-weight:600">(من 9 ص لـ 9 ص)</small></h2>
    <div class="cd"><label for="cDay">اليوم:</label><input type="date" id="cDay" value="${day}"></div></div>
  ${loading ? '<div class="empty">⏳ جاري تحميل اليوم…</div>' : `<div class="tw" style="margin:0"><table><tr><th class="l">المندوب</th><th>أوردرات بعمولة اتسلّمت</th><th>العمولة</th></tr>
  ${list.map(([n, x]) => `<tr><td class="l"><b style="color:#1e293b;font-size:14px">${esc(nm(n))}</b></td><td>${x.c}</td><td><b>${M(x.m)}</b></td></tr>`).join('') || '<tr><td colspan="3" class="empty">مفيش مناديب</td></tr>'}
  ${list.length > 1 ? `<tr><td class="l"><b style="color:#1e293b">الإجمالي</b></td><td><b style="color:#1e293b">${tc}</b></td><td><b>${M(tm)}</b></td></tr>` : ''}</table></div>`}
  <p class="hint">بتتحسب على الأوردرات اللي ليها عمولة في اليوم ده، والمبلغ متخزن على كل أوردر وقت التسليم (دلوقتي: ${commTxt()}). اليوم بيبدأ ${DAY_H} الصبح وبيخلص ${DAY_H} الصبح اللي بعده، فالشيفت اللي بيعدّي نص الليل عمولته كلها في يوم واحد.</p></div>`;
}

const rideCell = (o, b) => { const v = rideMs(o, b); return endSrc(o) === 'app' ? `<b>${durMin(v)}</b>` : `<span style="color:#94a3b8" title="اتقفل من السيستم — الوقت مش موثوق">${durMin(v)}*</span>`; };

function statsHtml() {
  const list = filtered(), bm = batchMap(pool(), Date.now()), ds = driverStats(list, bm);
  const tot = list.length, tsum = list.reduce((s, o) => s + totMs(o), 0), late = list.filter(o => totMs(o) > PROMISE).length;
  const val = list.reduce((s, o) => s + (o.orderValue || 0), 0), out = list.filter(paid), comm = out.reduce((s, o) => s + commOf(o), 0);
  const zs = list.filter(o => o.zoneSug), w = list.filter(o => o.source === 'pos' && o.assignedAt), wavg = w.length ? w.reduce((s, o) => s + (o.assignedAt - o.startTime), 0) / w.length : null;
  const days = {}; list.forEach(o => { const k = opDay(o.endTime); (days[k] = days[k] || []).push(o); });
  const rank = ds.filter(d => d.rn >= 3).sort((a, b) => a.rms / a.rn - b.rms / b.rn), few = ds.filter(d => d.rn > 0 && d.rn < 3);
  return `${filterBar()}
  <div class="dk"><div><div class="l">أوردرات اتسلّمت</div><div class="v">${N(tot)}</div></div>
    <div><div class="l">متوسط الوقت من الفاتورة (اللي العميل شافه)</div><div class="v">${tot ? durMin(tsum / tot) : '—'}</div></div>
    <div class="${late ? 'bad' : ''}"><div class="l">عدّى ${T.C.promiseMin} دقيقة من الفاتورة</div><div class="v">${N(late)}${tot ? ` <small>(${Math.round(late / tot * 100)}%)</small>` : ''}</div></div>
    <div><div class="l">متوسط انتظار المندوب (من الفاتورة لحد الخروج)</div><div class="v">${wavg == null ? '—' : durMin(wavg)}</div><div class="l">${w.length ? N(w.length) + ' أوردر من السيستم' : 'لسه مفيش بيانات'}</div></div>
    <div><div class="l">قيمة الأوردرات</div><div class="v">${M(val)}</div></div>
    <div><div class="l">دقة اقتراح المنطقة من العنوان</div><div class="v">${zs.length ? Math.round(zs.filter(o => o.zone === o.zoneSug).length / zs.length * 100) + '%' : '—'}</div><div class="l">${zs.length ? `${zs.filter(o => o.zone === o.zoneSug).length} من ${zs.length} صح` : 'لسه بنجرب'}</div></div>
    <div style="border-inline-start-color:#f59e0b"><div class="l">أوردرات بعمولة · عمولة الدليفري</div><div class="v">${N(out.length)} · ${M(comm)}</div></div></div>
  <h3 class="sec">الطيارين</h3><div class="tw"><table><tr><th class="l">الطيار</th><th>أوردرات</th><th>متوسط من الفاتورة</th><th>متوسط من الخروج (مؤكد)</th><th>&lt;10</th><th>10–15</th><th>15–20</th><th>20–30</th><th>&gt;30</th><th>بعمولة</th><th>عمولة الدليفري</th><th>القيمة</th></tr>
  ${ds.map(d => `<tr><td class="l"><b>${esc(nm(d.n))}</b></td><td>${d.c}</td><td>${d.c ? durMin(d.tms / d.c) : '—'}</td><td>${d.rn ? `${durMin(d.rms / d.rn)} <small style="color:#94a3b8">(${d.rn})</small>` : '—'}</td>${d.b.map((x, i) => `<td ${i === 4 && x ? 'style="color:#C0392B;font-weight:800"' : ''}>${x}</td>`).join('')}<td>${d.out}${d.out ? ` (${M(d.outVal)})` : ''}</td><td><b style="color:#b45309">${M(d.comm)}</b></td><td>${M(d.val)}</td></tr>`).join('') || '<tr><td colspan="12" class="empty">مفيش بيانات في الفترة دي</td></tr>'}</table></div>
  <p class="sub">الأرقام بين القوسين = عدد الأوردرات اللي اتقفلت بضغطة «تسليم» من التطبيق. اللي اتقفل من فارما فلاي وقته مش موثوق فمبيدخلش في «من الخروج» ولا في الترتيب.</p>
  <h3 class="sec">🏆 ترتيب المناديب (الأسرع من الخروج للتسليم)</h3><div class="tw"><table><tr><th>#</th><th class="l">المندوب</th><th>تسليمات مؤكدة</th><th>متوسط من الخروج</th><th>عدّى 30 د من الفاتورة</th></tr>
  ${rank.map((d, i) => `<tr><td>${['🥇', '🥈', '🥉'][i] || i + 1}</td><td class="l"><b>${esc(nm(d.n))}</b></td><td>${d.rn}</td><td><b>${durMin(d.rms / d.rn)}</b></td><td ${d.b[4] ? 'style="color:#dc2626;font-weight:800"' : ''}>${d.b[4]} (${Math.round(d.b[4] / d.c * 100)}%)</td></tr>`).join('') || '<tr><td colspan="5" class="empty">محتاج 3 تسليمات مؤكدة (ضغطة «تسليم») على الأقل لكل مندوب علشان يدخل الترتيب</td></tr>'}</table></div>
  ${few.length ? `<p class="sub">ناقصهم تسليمات مؤكدة: ${few.map(d => `${esc(nm(d.n))} (${d.rn})`).join('، ')}</p>` : ''}
  <h3 class="sec">يوم بيوم</h3><div class="tw"><table><tr><th class="l">اليوم</th><th>أوردرات</th><th>متوسط من الفاتورة</th><th>&gt;${T.C.promiseMin} د</th><th>بعمولة</th><th>عمولة الدليفري</th><th>القيمة</th></tr>
  ${Object.keys(days).sort().reverse().map(k => { const a = days[k], t = a.reduce((s, o) => s + totMs(o), 0), ou = a.filter(paid); return `<tr><td class="l">${k.slice(8)}/${k.slice(5, 7)}</td><td>${a.length}</td><td>${durMin(t / a.length)}</td><td>${a.filter(o => totMs(o) > PROMISE).length}</td><td>${ou.length}</td><td><b style="color:#b45309">${M(ou.reduce((s, o) => s + commOf(o), 0))}</b></td><td>${M(a.reduce((s, o) => s + (o.orderValue || 0), 0))}</td></tr>`; }).join('') || '<tr><td colspan="7" class="empty">—</td></tr>'}</table></div>
  <div class="ctl"><button class="ghost" data-xl>📥 تنزيل إكسل (السجل + الطيارين)</button><button class="ghost" data-rep>📋 نسخ تقرير للواتساب</button><button class="ghost" data-reload>🔄 تحديث الأرقام</button></div>
  <p class="sub">اتحمّل ${N(HIST.length)} أوردر للفترة دي (لحد امبارح، بيتحفظوا 6 ساعات — والنهارده من الشاشة الحية؛ زرار التحديث بيقرا من جديد).</p>`;
}

// (12/12، طلبه) تاب «العمولة»: نفس فلاتر السجل (يوم معيّن بالتقويم / فترة + مندوب + منطقة) ← إجمالي العمولة + لكل مندوب + الأوردرات اللي عليها عمولة
function commTabHtml() {
  const list = filtered().filter(paid).sort((a, b) => b.endTime - a.endTime), per = new Map();
  list.forEach(o => { const x = per.get(o.driverName) || { c: 0, m: 0 }; x.c++; x.m += commOf(o); per.set(o.driverName, x); });
  const rows = [...per.entries()].sort((a, b) => b[1].m - a[1].m), tm = list.reduce((s, o) => s + commOf(o), 0);
  const [a, b] = periodRange(), dl = k => `${+k.slice(8)}/${+k.slice(5, 7)}`, lbl = a === b ? `يوم ${dl(a)}` : `من ${dl(a)} لـ ${dl(b)}`;
  return `${filterBar()}
  <div class="dk"><div style="border-inline-start-color:#f59e0b"><div class="l">إجمالي العمولة — ${lbl}${ST.driver ? ' — ' + esc(nm(ST.driver)) : ''}</div><div class="v">${M(tm)}</div></div>
    <div><div class="l">أوردرات عليها عمولة</div><div class="v">${N(list.length)}</div></div></div>
  <h3 class="sec">لكل مندوب</h3><div class="tw"><table><tr><th class="l">المندوب</th><th>أوردرات بعمولة</th><th>العمولة</th></tr>
  ${rows.map(([n, x]) => { const mine = list.filter(o => o.driverName === n);
    return `<tr><td class="l"><b>${esc(nm(n))}</b></td><td>${x.c}</td><td><b style="color:#b45309">${M(x.m)}</b></td></tr>
    <tr><td colspan="3" style="padding:0 8px 8px;text-align:right"><details data-cdrv="${esc(n)}" ${(ST.cdOpen || {})[n] ? 'open' : ''}><summary style="cursor:pointer;font-size:13px;color:#0f766e;font-weight:700">▾ أوردرات ${esc(nm(n))} اللي عليها عمولة (${mine.length})</summary>
      <div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">${mine.map(o => `<div style="display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:6px 10px;font-size:13px"><b>👤 ${esc(o.customerName || 'عميل')}</b>${telHtml(o, 1) || '<span style="color:#94a3b8">📞 مفيش رقم</span>'}<span style="color:#64748b">${dayLbl(o.endTime)} · ${timeStr(o.endTime)}</span><span class="tag o">${esc(T.zoneOf(o.zone).n || '—')}</span><span>${M(o.orderValue)}</span><b style="color:#b45309">+ ${M(commOf(o))}</b></div>`).join('')}</div></details></td></tr>`; }).join('') || '<tr><td colspan="3" class="empty">مفيش عمولة في الفترة دي</td></tr>'}
  ${rows.length > 1 ? `<tr><td class="l"><b>الإجمالي</b></td><td><b>${N(list.length)}</b></td><td><b style="color:#b45309">${M(tm)}</b></td></tr>` : ''}</table></div>
  <h3 class="sec">الأوردرات اللي عليها عمولة</h3><div class="tw"><table><tr><th class="l">اليوم</th><th>اتسلّم</th><th class="l">المندوب</th><th class="l">العميل</th><th>التليفون</th><th>المنطقة</th><th>القيمة</th><th>العمولة</th></tr>
  ${list.slice(0, ST.shown).map(o => `<tr><td class="l">${dayLbl(o.endTime)}</td><td>${timeStr(o.endTime)}</td><td class="l">${esc(nm(o.driverName))}</td><td class="l">${esc(o.customerName || '—')}</td><td>${telHtml(o, 1) || '—'}</td><td><span class="tag o">${esc(T.zoneOf(o.zone).n || '—')}</span></td><td>${M(o.orderValue)}</td><td><b>${M(commOf(o))}</b></td></tr>`).join('') || '<tr><td colspan="8" class="empty">—</td></tr>'}</table></div>
  ${list.length > ST.shown ? `<button class="ghost" data-more>عرض المزيد (${list.length - ST.shown})</button>` : ''}
  <p class="sub">العمولة = المتخزنة على كل أوردر وقت التسليم (دلوقتي: ${commTxt()}). اليوم = من ${DAY_H} الصبح لـ ${DAY_H} الصبح اللي بعده. لعمولة مندوب في يوم: «📅 يوم معيّن» ← اختار اليوم ← اختار المندوب.</p>`;
}

function logHtml() {
  const list = filtered().sort((a, b) => b.endTime - a.endTime), bm = batchMap(pool(), Date.now()), shown = list.slice(0, ST.shown);
  return `${filterBar()}<div class="tw"><table><tr><th class="l">اليوم</th><th>الفاتورة</th><th>خرج</th><th>وصل</th><th>سُلّم للعميل</th><th>الموقع</th><th>من الفاتورة</th><th>من الخروج</th><th class="l">الطيار</th><th class="l">العميل</th><th>المنطقة</th><th>عمولة</th><th>القيمة</th><th>الدفع</th><th class="l">البائع (فارما فلاي)</th><th class="l">أكّد على المندوب</th>${isAdm() ? '<th></th>' : ''}</tr>
  ${shown.map(o => { const b = bm.get(o.id), t = totMs(o), late = t > PROMISE;
    return `<tr class="${late ? 'late' : ''}"><td class="l">${dayLbl(o.endTime)}</td><td>${timeStr(o.startTime)}</td><td>${o.assignedAt ? timeStr(o.assignedAt) : '—'}</td><td>${timeStr(o.endTime)}${endSrc(o) === 'pos' ? '*' : ''}</td><td>${o.deliveredAt ? timeStr(o.deliveredAt) : '—'}</td><td>${locCell(o)}</td><td><b>${durMin(t)}</b></td><td>${rideCell(o, b)}${b && b.batch ? ` <span class="tag b">طلعة ${b.size}</span>` : ''}</td><td class="l">${esc(nm(o.driverName))}</td><td class="l">${esc(o.customerName || '—')}${o.notes ? ' 📝' : ''}</td><td><span class="tag ${isOut(o) ? 'o' : 'i'}">${esc(T.zoneOf(o.zone).n || '—')}</span></td><td>${paid(o) ? M(commOf(o)) : '—'}</td><td>${M(o.orderValue)}</td><td>${o.isVisa ? 'فيزا' : o.isVodafoneCash ? 'فودافون' : 'كاش'}</td><td class="l">${esc(sellerOf(o))}</td><td class="l">${esc(confOf(o))}</td>${isAdm() ? `<td><button class="ghost sm" data-ed="${o.id}">✏️</button> <button class="ghost sm" data-rc="${o.id}">🧾</button> <button class="ghost sm" data-rm="${o.id}">🗑️</button></td>` : ''}</tr>`; }).join('') || `<tr><td colspan="17" class="empty">مفيش أوردرات في الفترة دي</td></tr>`}</table></div>
  ${list.length > ST.shown ? `<button class="ghost" data-more>عرض المزيد (${list.length - ST.shown})</button>` : ''}<p class="sub">${N(list.length)} أوردر في الفترة · الصف الأحمر = عدّى 30 دقيقة من الفاتورة · * = اتقفل من فارما فلاي (الوقت مش موثوق).</p>`;
}

function filterBar() {
  const P = [['today', 'النهارده'], ['yest', 'إمبارح'], ['7', 'آخر 7 أيام'], ['month', 'الشهر ده'], ['all', 'آخر 90 يوم'], ['day', '📅 يوم معيّن'], ['custom', 'من – إلى']];
  return `<div class="ctl chips">${P.map(p => `<button class="chip ${ST.period === p[0] ? 'on' : ''}" data-p="${p[0]}">${p[1]}</button>`).join('')}</div>
  <p class="sub" style="margin:0 0 8px">اليوم = من ${DAY_H} الصبح لـ ${DAY_H} الصبح اللي بعده.</p>
  <div class="ctl">${ST.period === 'day' ? `<input type="date" id="fDay" value="${ST.day || opDay(Date.now())}" max="${opDay(Date.now())}">` : ''}${ST.period === 'custom' ? `<input type="date" id="fFrom" value="${ST.from}"><input type="date" id="fTo" value="${ST.to}">` : ''}
    <select id="fDrv"><option value="">كل الطيارين</option>${drvList().map(d => `<option ${ST.driver === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
    <select id="fZone"><option value="">كل المناطق</option>${T.names.map(z => `<option ${ST.zone === z ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select></div>`;
}

/* ---------- سجل التغييرات (deliv_log) — للأدمن وصاحب الصيدلية، بيتسحب عند الفتح بس (150 سطر) ---------- */
let AUD = null;
const AUD_ACT = { assign: 'تعيين مندوب', edit: 'تعديل', delete: 'حذف', branch: 'خصم عميل', postpone: '⏸ العميل أجّل', unpost: '↩ رجع للتأكيد' }, AUD_F = { driverName: 'المندوب', zone: 'المنطقة', orderValue: 'القيمة', customerName: 'العميل', notes: 'ملاحظات', isVisa: 'فيزا', isVodafoneCash: 'فودافون كاش', changeGiven: 'الفكة', employeeName: 'الموظف', comm: 'العمولة', assignedAt: 'خروج المندوب' };
function audEnsure() {
  if (ST.audLoading || (AUD && Date.now() - AUD.at < 120000)) return;
  ST.audLoading = true;
  getDocs(query(collection(DB, 'deliv_log'), orderBy('at', 'desc'), limit(150)))
    .then(s => { AUD = { at: Date.now(), rows: s.docs.map(d => ({ id: d.id, ...d.data() })) }; })
    .catch(e => { toast('سجل التغييرات: ' + (e.code || e.message)); AUD = { at: Date.now(), rows: [], err: 1 }; })
    .finally(() => { ST.audLoading = false; safeRender(); });
}
function audHtml() {
  const f = ST.audAct || '', rows = ((AUD && AUD.rows) || []).filter(r => !f || r.act === f);
  const chips = [['', 'الكل'], ['assign', 'تعيين'], ['edit', 'تعديل'], ['delete', 'حذف'], ['branch', 'خصم عميل']].map(c => `<button class="chip ${f === c[0] ? 'on' : ''}" data-aa="${c[0]}">${c[1]}</button>`).join('');
  if (!AUD) return `<div class="ctl chips">${chips}</div><div class="empty">⏳ جاري تحميل السجل…</div>`;
  const tms = r => { const a = r.at; const t = a && a.toMillis ? a.toMillis() : (a && a.seconds ? a.seconds * 1000 : 0); return t; };
  const val = v => v === true ? 'نعم' : v === false ? 'لا' : v == null || v === '' ? '—' : (typeof v === 'number' && v > 1e12) ? timeStr(v) : String(v);
  return `<div class="ctl chips">${chips}<button class="chip" data-aref>🔄 تحديث</button></div>
  <div class="tw"><table><tr><th class="l">الوقت</th><th>العملية</th><th class="l">مين عملها</th><th class="l">الأوردر</th><th class="l">التفاصيل</th></tr>
  ${rows.map(r => {
    let o = {}, d = {}; try { o = r.full ? JSON.parse(r.full) : {}; } catch (e) { } try { d = r.d ? JSON.parse(r.d) : {}; } catch (e) { }
    const t = tms(r), open = ST.audOpen && ST.audOpen[r.id];
    const det = r.act === 'edit' ? Object.keys(d).map(k => `${AUD_F[k] || k}: ${val(d[k][0])} ← <b>${val(d[k][1])}</b>`).join('<br>') || '—'
      : r.act === 'assign' ? `${esc(nm(o.driverName))} · ${esc(o.zone || '')}${o.endSource === 'pos' ? ' · اتقفل من السيستم' : ''}`
      : r.act === 'postpone' ? `كان مع ${esc(nm((o.postponed && o.postponed.drv) || ''))}${o.postponed && o.postponed.note ? ' · ' + esc(o.postponed.note) : ''}`
      : r.act === 'unpost' ? 'رجع لـ «مستنية تأكيد المندوب»'
      : `<button class="chip" data-ao="${r.id}">${open ? 'إخفاء' : 'نسخة المحذوف'}</button>${open ? `<pre dir="ltr" style="white-space:pre-wrap;text-align:left;font-size:11px;margin:6px 0 0">${esc(JSON.stringify(o, null, 1))}</pre>` : ''}`;
    return `<tr${r.act === 'delete' ? ' class="late"' : ''}><td class="l">${t ? dateStr(t) + ' ' + timeStr(t) : '—'}</td><td><span class="tag ${r.act === 'delete' ? 'o' : r.act === 'edit' ? 'b' : 'i'}">${AUD_ACT[r.act] || esc(r.act)}</span></td><td class="l">${esc(r.who || '—')}</td><td class="l">${esc(nm(o.driverName) || '—')} ← ${esc(o.customerName || 'عميل')} · ${M(o.orderValue)}${o.posId ? ` <span class="cu">#${o.posId}</span>` : ''}</td><td class="l" style="white-space:normal;min-width:200px">${det}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">مفيش تغييرات متسجلة لسه</td></tr>'}</table></div>
  <p class="sub">آخر ${N(((AUD && AUD.rows) || []).length)} حركة (بتتحمّل عند فتح التبويب بس). الحذف بيحفظ نسخة كاملة من الأوردر هنا. التسليم العادي مش بيتسجل هنا (موجود في السجل).</p>`;
}

/* ---------- الأحداث ---------- */
// (17/12، طلبه) بحث في «مستنية تأكيد المندوب»: بيخبّي الكروت اللي مش مطابقة (اسم العميل/رقم الفاتورة/العنوان) من غير ما يعيد رسم الشاشة
function applyNeedQ() {
  const box = $('#needSec', ROOT); if (!box) return;
  const q = nrm((ST.needQ || '').trim()); let shown = 0;
  box.querySelectorAll('.stack > .oc').forEach(c => { const o = findOrder(c.dataset.id), hay = nrm([o && o.customerName, o && o.posId, o && o.district, c.textContent].join(' ')); const ok = !q || hay.includes(q); c.style.display = ok ? '' : 'none'; if (ok) shown++; });
  // (20/12، طلبه) نفس البحث بيدوّر كمان في الأوردرات اللي طلعت مع مندوب (لسه شغالة أو اتقفلت النهارده): مع مين، من إمتى، وسلّم ولا لا
  const out = $('#needOut', box), hits = [];
  if (out && q) {
    const hay = o => nrm([o.customerName, o.posId, o.district, o.phone, o.driverName, o.zone].join(' '));
    [...OPEN.values()].filter(o => o.driverName && hay(o).includes(q)).forEach(o => hits.push([o, false]));
    [...DONE.values()].filter(o => o.driverName && hay(o).includes(q)).sort((a, b) => b.endTime - a.endTime).forEach(o => hits.push([o, true]));
  }
  if (out) {
    const now = Date.now(), ago = t => lDur(Math.max(0, Math.round((now - t) / MIN)));
    out.innerHTML = hits.length ? `<div class="srh">🛵 طلعت مع مندوب (${hits.length})</div>` + hits.slice(0, 15).map(([o, done]) => {
      const st = done ? (o.deliveredAt ? `<span class="st ok">✅ سلّمه للعميل الساعة ${timeStr(o.deliveredAt)}</span> · اتقفل الساعة ${timeStr(o.endTime)}` : `<span class="st ok">✅ اتقفل (اتسلّم) الساعة ${timeStr(o.endTime)}</span> <small>(ما داسش «سلّمت» على الموبايل)</small>`)
        : o.deliveredAt ? `<span class="st ok">✅ سلّمه للعميل الساعة ${timeStr(o.deliveredAt)} (من ${ago(o.deliveredAt)})</span> — لسه الكاشير ما قفلش`
        : `<span class="st no">⏳ لسه ما سلّمش على الموبايل</span> — برا بقاله ${ago(t0(o))}`;
      return `<div class="sr ${done ? 'dn' : ''}"><b>${esc(nm(o.customerName) || 'عميل بدون اسم')}</b>${o.posId ? ` · فاتورة #${esc(o.posId)}` : ''} · ${M(o.orderValue)}${o.phone ? ` · <span dir="ltr">📞 ${esc(o.phone)}</span>` : ''}${o.district ? ` · 🏠 ${esc(o.district)}` : ''}<br>🛵 طلع مع <b>${esc(nm(o.driverName))}</b> الساعة ${timeStr(t0(o))}${done ? '' : ` (من ${ago(t0(o))})`}<br>${st}</div>`;
    }).join('') : '';
  }
  const none = $('#needNone', box); if (none) none.style.display = q && !shown && !hits.length ? '' : 'none';
}
function bind() {
  const nq = $('#needQ', ROOT); if (nq) nq.oninput = () => { ST.needQ = nq.value; applyNeedQ(); };
  applyNeedQ();
  ROOT.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { ST.period = b.dataset.p; ST.shown = 60; render(); });
  [['fDay', 'day'], ['fFrom', 'from'], ['fTo', 'to'], ['fDrv', 'driver'], ['fZone', 'zone']].forEach(([id, k]) => { const e = $('#' + id, ROOT); if (e) e.onchange = () => { ST[k] = e.value; ST.shown = 60; render(); }; });
  ROOT.querySelectorAll('[data-asd]').forEach(sel => sel.onchange = () => { (ASG[sel.dataset.asd] = ASG[sel.dataset.asd] || {}).drv = sel.value; });
  ROOT.querySelectorAll('[data-asn]').forEach(inp => inp.oninput = () => { (ASG[inp.dataset.asn] = ASG[inp.dataset.asn] || {}).notes = inp.value; });
  ROOT.querySelectorAll('[data-cdrv]').forEach(d => d.ontoggle = () => { ST.cdOpen = ST.cdOpen || {}; ST.cdOpen[d.dataset.cdrv] = d.open; });
  ROOT.querySelectorAll('[data-lmap]').forEach(b => b.onclick = e => { e.stopPropagation(); openMap(b.dataset.lmap); });   // (28/12) خريطة لايف
  ROOT.querySelectorAll('[data-itm]').forEach(d => d.ontoggle = () => { ST.itmOpen = ST.itmOpen || {}; ST.itmOpen[d.dataset.itm] = d.open; });
  ROOT.querySelectorAll('[data-asl]').forEach(inp => inp.oninput = () => { (ASG[inp.dataset.asl] = ASG[inp.dataset.asl] || {}).loc = inp.value; });
  ROOT.querySelectorAll('[data-az]').forEach(b => b.onclick = () => {
    const box = b.closest('[data-asz]'), id = box.dataset.asz;
    (ASG[id] = ASG[id] || {}).zone = b.dataset.az; box.classList.remove('miss');
    box.querySelectorAll('[data-az]').forEach(x => x.classList.toggle('on', x === b));
  });
  ROOT.querySelectorAll('[data-asgo]').forEach(b => b.onclick = () => assign(b.dataset.asgo));
  ROOT.querySelectorAll('[data-aa]').forEach(b => b.onclick = () => { ST.audAct = b.dataset.aa; render(); });
  const ar = $('[data-aref]', ROOT); if (ar) ar.onclick = () => { AUD = null; render(); };
  ROOT.querySelectorAll('[data-ao]').forEach(b => b.onclick = () => { ST.audOpen = ST.audOpen || {}; ST.audOpen[b.dataset.ao] = !ST.audOpen[b.dataset.ao]; render(); });
  const rl = $('[data-reload]', ROOT); if (rl) rl.onclick = () => { HC.delete(pastKey(periodRange().join('|'))); ST.histKey = ''; render(); };
  const ws = $('#whoSel', ROOT); if (ws) ws.onchange = () => { ST.ask.sel = ws.value; };
  const wo = $('[data-whook]', ROOT); if (wo) wo.onclick = () => { const v = ($('#whoSel', ROOT).value || '').trim(); if (!v) { toast('اختار اسمك الأول'); return; } localStorage.setItem('del_emp', v); const a = ST.ask; ST.ask = null; render(); a.res(v); };
  const wn = $('[data-whono]', ROOT); if (wn) wn.onclick = () => { const a = ST.ask; ST.ask = null; render(); a.res(null); };
  const cd = $('#cDay', ROOT); if (cd) cd.onchange = () => { ST.cday = cd.value; render(); };
  const more = $('[data-more]', ROOT); if (more) more.onclick = () => { ST.shown += 100; render(); };
  const xl = $('[data-xl]', ROOT); if (xl) xl.onclick = exportXl;
  const rp = $('[data-rep]', ROOT); if (rp) rp.onclick = copyReport;
  ROOT.querySelectorAll('[data-fin]').forEach(b => b.onclick = () => finish(b.dataset.fin));
  ROOT.querySelectorAll('[data-rc]').forEach(b => b.onclick = () => receipt(b.dataset.rc));
  ROOT.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => { EDIT = b.dataset.ed; ST.formOpen = true; ST.view = 'live'; render(); });
  const nb = $('[data-new]', ROOT); if (nb) nb.onclick = () => { EDIT = null; ST.formOpen = true; render(); setTimeout(() => { const e = $('#dEmp', ROOT); if (e) e.focus(); }, 50); };
  const gn = $('[data-goneed]', ROOT); if (gn) gn.onclick = () => { const e = $('#needSec', ROOT); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const closeForm = () => { ST.formOpen = false; EDIT = null; render(); };
  const mb = $('[data-mback]', ROOT); if (mb) mb.onclick = e => { if (e.target === mb) closeForm(); };
  const cf = $('[data-closeform]', ROOT); if (cf) cf.onclick = closeForm;
  const cb = $('[data-comm]', ROOT); if (cb) cb.onclick = () => { ST.commOpen = true; render(); };
  const closeComm = () => { ST.commOpen = false; render(); };
  const mb2 = $('[data-mback2]', ROOT); if (mb2) mb2.onclick = e => { if (e.target === mb2) closeComm(); };
  const cc = $('[data-closecomm]', ROOT); if (cc) cc.onclick = closeComm;
  ROOT.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => remove(b.dataset.rm));
  ROOT.querySelectorAll('[data-pp]').forEach(b => b.onclick = () => postpone(b.dataset.pp));
  ROOT.querySelectorAll('[data-posttg]').forEach(b => b.onclick = () => { ST.postOpen = !ST.postOpen; render(); });   // (19/12، طلبه) بانر «مؤجلة» برتقالي — بيفتح/يقفل الأوردرات
  ROOT.querySelectorAll('[data-unpost]').forEach(b => b.onclick = () => unpost(b.dataset.unpost));
  ROOT.querySelectorAll('[data-rmclosed]').forEach(b => b.onclick = removeClosed);
  ROOT.querySelectorAll('[data-brn]').forEach(b => b.onclick = () => branchOrder(b.dataset.brn));
  ROOT.querySelectorAll('[data-adddrv]').forEach(b => b.onclick = addDrv);
  ROOT.querySelectorAll('[data-deldrv2]').forEach(b => b.onclick = () => { const sel = ROOT.querySelector(`[data-asd="${b.dataset.deldrv2}"]`); delDrvName(sel ? sel.value : ''); });
  const f = $('#dForm', ROOT); if (!f) return;
  f.querySelectorAll('[data-z]').forEach(b => b.onclick = () => { f.querySelectorAll('[data-z]').forEach(x => x.classList.remove('on')); b.classList.add('on'); $('#dZone', f).classList.remove('miss'); draft(); });
  f.addEventListener('input', draft); f.addEventListener('change', draft);
  f.querySelectorAll('.pay input').forEach(i => i.onchange = () => i.closest('.pay').classList.toggle('on', i.checked));
  $('#dGo', f).onclick = save;
  const c = $('#dCancel', f); if (c) c.onclick = closeForm;
  const dd = $('[data-deldrv]', f); if (dd) dd.onclick = delDrv;
}

function draft() {
  if (EDIT) return;
  const g = id => { const e = $('#' + id, ROOT); return e ? e : { value: '', checked: false }; }, z = ROOT.querySelector('[data-z].on');
  DR = { emp: g('dEmp').value, drv: g('dDrv').value, cus: g('dCus').value, zone: z ? z.dataset.z : '', val: g('dVal').value, chg: g('dChg').value, visa: g('dVisa').checked, voda: g('dVoda').checked, note: g('dNote').value };
}

async function save() {
  const err = $('#dErr'), g = id => $('#' + id, ROOT), emp = g('dEmp').value, drv = g('dDrv').value;
  const e0 = EDIT ? findOrder(EDIT) : null, lock = !!(e0 && e0.driverName && !isAdm());
  const z = lock ? { dataset: { z: e0.zone } } : ROOT.querySelector('[data-z].on');
  err.textContent = '';
  if (!emp) { err.textContent = 'اختار الموظف اللي سجّل الأوردر'; return; }
  if (!drv) { err.textContent = 'مفيش طيار — ضيف طيار الأول'; return; }
  if (!z) { err.textContent = 'لازم تختار المنطقة'; $('#dZone', ROOT).classList.add('miss'); $('#dZone', ROOT).scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
  const val = lock ? e0.orderValue : (parseFloat(g('dVal').value) || 0), chg = parseFloat(g('dChg').value) || 0;
  if (val < 0 || val >= 100000 || chg < 0) { err.textContent = 'راجع القيمة'; return; }
  const data = { driverName: drv, customerName: g('dCus').value.trim(), employeeName: emp, zone: z.dataset.z, orderValue: val, changeGiven: chg,
    isVisa: g('dVisa').checked, isVodafoneCash: g('dVoda').checked, notes: g('dNote').value.trim() };
  try {
    localStorage.setItem('del_emp', emp);
    if (EDIT) {
      if (e0 && e0.status === 'COMPLETED') data.comm = commFor(data.zone);                       // أدمن بيعدّل أوردر اتسلّم ← العمولة تتظبط مع المنطقة
      if (e0 && !e0.assignedAt && e0.driverName === '' && drv) data.assignedAt = Date.now();      // أوردر من السيستم اتحدد له مندوب من التعديل
      const nz = (k, v) => (k === 'isVisa' || k === 'isVodafoneCash') ? !!v : (v ?? ''), d = {}; Object.keys(data).forEach(k => { if (e0 && String(nz(k, e0[k])) !== String(nz(k, data[k]))) d[k] = [nz(k, e0[k]) === '' ? null : nz(k, e0[k]), data[k]]; });
      await updateDoc(doc(DB, 'deliv_orders', EDIT), data); logAct('edit', e0, { who: isAdm() ? 'admin' : emp, d }); patchLocal(EDIT, data);
      EDIT = null; ST.formOpen = false; toast('اتعدّل ✔');
    } else {
      const now = Date.now(), ref = doc(collection(DB, 'deliv_orders'));
      await setDoc(ref, { ...data, startTime: now, assignedAt: now, createdAt: serverTimestamp(), endTime: null, status: 'PENDING', source: 'manual', by: UID });
      beep(660, 1); toast('الأوردر بدأ 🛵'); DR = {}; ST.formOpen = false;
    }
    render();
  } catch (e) { err.textContent = 'مقدرتش أحفظ: ' + (e.code || e.message); }
}
function patchLocal(id, data) {   // أوردر في الفترة المحمّلة (مش في الاستماع الحي) ← نحدّثه محلياً
  const apply = o => o.id === id ? { ...o, ...data } : o;
  HIST = HIST.map(apply); HC.forEach(c => { c.rows = c.rows.map(apply); });
}
async function finish(id) {
  const o = findOrder(id); if (!o) return;
  try {
    await updateDoc(doc(DB, 'deliv_orders', id), { status: 'COMPLETED', endTime: Date.now(), endSource: 'app', comm: commFor(o.zone) });
    beep(990, 2); toast('تم التسليم ✔'); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); render();
  } catch (e) { toast('مقدرتش: ' + (e.code || e.message)); }
}
async function branchOrder(id) {   // (9/11، طلبه) فاتورة اتحفظت توصيل بس العميل في الفرع (خصم) ← تتشال من الدليفري وتتسجل «خصم عميل»
  const o = findOrder(id); if (!o || o.driverName) return;
  let who = 'admin';
  if (!isAdm()) { who = await askWho(`الأوردر ده خصم عميل في الفرع (مش توصيل): ${o.customerName || 'عميل'} (${M(o.orderValue)}) — يتشال من الدليفري؟`); if (!who) return; }
  else if (!confirm(`الأوردر ده خصم عميل في الفرع (مش توصيل)؟ هيتشال من الدليفري.
${o.customerName || 'عميل'} (${M(o.orderValue)})`)) return;
  try {
    await logAct('branch', o, { who });
    await deleteDoc(doc(DB, 'deliv_orders', id));
    HIST = HIST.filter(x => x.id !== id); HC.forEach(c => { c.rows = c.rows.filter(x => x.id !== id); });
    toast('اتشال — خصم عميل ✔'); render();
  } catch (e) { toast('مقدرتش: ' + (e.code || e.message)); }
}
// (12/12، طلبه) حذف جماعي: الأوردرات اللي اتقفلت في فارما فلاي (posEndTime) ومحدش أكّد لها مندوب — كل واحد بيتسجل في deliv_log بنسخة كاملة زي الحذف العادي
const closedNoDrv = () => active().filter(o => !o.driverName && o.posEndTime && !isPost(o));
async function removeClosed() {
  const list = closedNoDrv(); if (!list.length) return;
  const sum = list.reduce((s, o) => s + (o.orderValue || 0), 0), msg = `حذف ${list.length} أوردر اتقفلوا في السيستم من غير مندوب (${M(sum)})`;
  let who = 'admin';
  if (!isAdm()) { who = await askWho(msg); if (!who) return; }
  else if (!confirm(`${msg}؟\nمش هيدخلوا في عمولة ولا إحصائيات أي مندوب، والحذف نهائي (بتتحفظ نسخة في سجل التغييرات).`)) return;
  let ok = 0;
  for (const o of list) {
    try { await logAct('delete', o, { who, d: { bulk: 'closed-no-driver' } }); await deleteDoc(doc(DB, 'deliv_orders', o.id)); ok++; } catch (e) { }
  }
  trashSound(); toast(ok === list.length ? `اتمسح ${ok} ✔` : `اتمسح ${ok} من ${list.length} — الباقي مقدرتش (حدّث الصفحة وجرّب تاني)`); render();
}
async function remove(id) {
  const o = findOrder(id); if (!o) return;
  let who = 'admin';
  if (!isAdm()) { who = await askWho(`حذف أوردر ${nm(o.driverName) || 'من غير مندوب'} ← ${o.customerName || 'عميل'} (${M(o.orderValue)})`); if (!who) return; }
  else if (!confirm(`تمسح الأوردر ده نهائي؟\n${nm(o.driverName)} ← ${o.customerName || 'عميل'} (${M(o.orderValue)})`)) return;
  try {
    await logAct('delete', o, { who });                      // نسخة كاملة في deliv_log قبل المسح
    await deleteDoc(doc(DB, 'deliv_orders', id));
    HIST = HIST.filter(x => x.id !== id); HC.forEach(c => { c.rows = c.rows.filter(x => x.id !== id); });
    trashSound(); toast('اتمسح'); render();
  } catch (e) { toast('مقدرتش أمسح: ' + (e.code || e.message) + (e.code === 'permission-denied' ? ' — بعد تأكيد المندوب الحذف من الأدمن' : '')); }
}
async function addDrv() {
  const n = (prompt('اسم الطيار الجديد:') || '').trim(); if (!n) return;
  if (drvList().includes(n)) { toast('الطيار ده موجود'); return; }
  try { const r = await addDoc(collection(DB, 'deliv_drivers'), { name: n }); DRIVERS.push({ id: r.id, name: n }); toast('اتضاف ✔'); render(); } catch (e) { toast('مقدرتش أضيف المندوب: ' + (e.code || e.message)); }
}
async function delDrv() { return delDrvName($('#dDrv', ROOT).value); }
async function delDrvName(n) {   // (13/11، طلبه) الحذف كمان من كارت «محتاج مندوب»: بيشيل الاسم اللي مختاره في القايمة
  if (!n) { toast('اختار المندوب من القايمة الأول'); return; }
  const d = DRIVERS.find(x => x.name === n);
  if (!d) { toast('الطيار ده مش في القايمة (متسجل على أوردرات قديمة بس)'); return; }
  if (!confirm(`تشيل الطيار «${n}» من القايمة؟ أوردراته القديمة هتفضل في السجل.`)) return;
  try { await deleteDoc(doc(DB, 'deliv_drivers', d.id)); DRIVERS = DRIVERS.filter(x => x.id !== d.id); toast('اتشال'); render(); } catch (e) { toast('مقدرتش: ' + (e.code || e.message)); }
}

function receipt(id) {
  const o = findOrder(id); if (!o) return;
  const w = window.open('', '_blank', 'width=380,height=620'); if (!w) { toast('المتصفح قافل النافذة — اسمح بالـ popups'); return; }
  const pay = o.isVisa ? 'فيزا' : o.isVodafoneCash ? 'فودافون كاش' : 'كاش';
  w.document.write(`<!doctype html><meta charset="utf-8"><title>إيصال</title><body dir="rtl" style="font-family:Tahoma,sans-serif;width:72mm;margin:0 auto;padding:6px;font-size:13px;color:#000">
  <h3 style="text-align:center;margin:4px 0">صيدلية د. أنس نحيله</h3><div style="text-align:center;font-size:11px">خدمة 24 ساعة · 01288827555</div><hr>
  <div>التاريخ: ${dateStr(o.startTime)} — ${timeStr(o.startTime)}</div><div>العميل: ${esc(o.customerName || '—')}</div><div>المنطقة: ${esc(T.zoneOf(o.zone).n || '—')}</div>${commOf(o) ? `<div>عمولة الدليفري: ${commOf(o)} ج</div>` : ''}
  <div>الطيار: ${esc(nm(o.driverName))}</div><div>الدفع: ${pay}</div><hr>
  <div style="font-size:17px;font-weight:bold">الإجمالي: ${N(o.orderValue)} ج</div>${o.changeGiven ? `<div>فكة مع الطيار: ${N(o.changeGiven)} ج</div>` : ''}${o.notes ? `<div>ملاحظات: ${esc(o.notes)}</div>` : ''}<hr>
  <div style="text-align:center">شكراً لثقتكم 🌿</div><script>onload=()=>{print()}<\/script>`);
  w.document.close();
}

function copyReport() {
  const list = filtered(), bm = batchMap(pool(), Date.now()), ds = driverStats(list, bm).filter(d => d.c), [a, b] = periodRange();
  const tot = list.length, tsum = list.reduce((x, o) => x + totMs(o), 0), late = list.filter(o => totMs(o) > PROMISE).length;
  const lbl = k => `${+k.slice(8)}/${+k.slice(5, 7)}`, per = a === b ? `يوم ${lbl(a)}` : `من ${lbl(a)} لـ ${lbl(b)}`;
  const t = [`📋 تقرير الدليفري — ${per} (${DAY_H}ص–${DAY_H}ص)`, `✅ اتسلّم ${tot} أوردر · متوسط الوقت من الفاتورة ${tot ? durMin(tsum / tot) : '—'} · عدّى 30 دقيقة: ${late}`, `💵 قيمة الأوردرات: ${M(list.reduce((x, o) => x + (o.orderValue || 0), 0))}`, '',
    '🛵 المناديب:', ...ds.map(d => `• ${nm(d.n)}: ${d.c} أوردر (${d.out} بعمولة) · متوسط ${durMin(d.tms / d.c)} · عمولة ${M(d.comm)}`),
    '', `💰 إجمالي عمولة الدليفري: ${M(list.filter(paid).reduce((x, o) => x + commOf(o), 0))}`].join('\n');
  (navigator.clipboard ? navigator.clipboard.writeText(t).then(() => toast('اتنسخ — الصقه في الواتساب ✔')) : Promise.reject()).catch(() => prompt('انسخ التقرير:', t));
}

async function exportXl() {
  try { await window.loadXlsx(); } catch (e) { toast(e.message || 'مكتبة الإكسل مش محملة'); return; }
  const list = filtered().sort((a, b) => a.endTime - b.endTime), bm = batchMap(pool(), Date.now());
  const log = [['اليوم التشغيلي (' + DAY_H + 'ص–' + DAY_H + 'ص)', 'وقت الفاتورة/التسجيل', 'خروج المندوب', 'وقت التسليم', 'مصدر وقت التسليم', 'من الفاتورة (دقيقة)', 'من الخروج (دقيقة)', 'طلعة مجمعة (عدد)', 'الطيار', 'العميل', 'المنطقة', 'القيمة', 'الفكة', 'الدفع', 'عمولة الدليفري', 'البائع (فارما فلاي)', 'ملاحظات', 'سُلّم للعميل (وقت)', 'موقع التسليم', 'أكّد على المندوب']]
    .concat(list.map(o => { const b = bm.get(o.id); return [opDay(o.endTime), timeStr(o.startTime), o.assignedAt ? timeStr(o.assignedAt) : '', timeStr(o.endTime), endSrc(o) === 'app' ? 'تطبيق' : 'فارما فلاي', +(totMs(o) / MIN).toFixed(1), +(rideMs(o, b) / MIN).toFixed(1), b && b.batch ? b.size : 1, o.driverName, o.customerName, o.zone || (T.zones[0] || {}).n, o.orderValue, o.changeGiven, o.isVisa ? 'فيزا' : o.isVodafoneCash ? 'فودافون كاش' : 'كاش', commOf(o), sellerOf(o) === '—' ? '' : sellerOf(o), o.notes, o.deliveredAt ? timeStr(o.deliveredAt) : '', mapUrl(o), o.confirmedBy || '']; }));
  const drv = [['الطيار', 'أوردرات', 'متوسط من الفاتورة (دقيقة)', 'تسليمات مؤكدة', 'متوسط من الخروج (دقيقة، مؤكد)', 'أقل من 10', '10–15', '15–20', '20–30', 'أكتر من 30', 'بعمولة (عدد)', 'بعمولة (قيمة)', 'عمولة الدليفري', 'القيمة']]
    .concat(driverStats(list, bm).map(d => [d.n, d.c, d.c ? +(d.tms / d.c / MIN).toFixed(1) : 0, d.rn, d.rn ? +(d.rms / d.rn / MIN).toFixed(1) : '', ...d.b, d.out, d.outVal, d.comm, d.val]));
  const how = [['طريقة الحساب'],
    ['من الفاتورة = وقت التسليم − وقت الفاتورة (أو التسجيل اليدوي). ده اللي العميل شافه، وعليه وعد الـ30 دقيقة.'],
    ['من الخروج = وقت التسليم − وقت تأكيد المندوب (خروجه). بيتحسب بس للأوردرات اللي اتقفلت بضغطة «تسليم» من التطبيق، لأن وقت «إتمام التوصيل» في فارما فلاي مش موثوق.'],
    ['الطلعة المجمعة: أوردرات نفس المندوب اتأكدت في خلال 5 دقايق = طلعة واحدة، ونصيب كل أوردر من وقت الخروج = وقت الطلعة ÷ عدد الأوردرات.'],
    ['مثال: مندوب اتأكد له أوردرين 3:00 و3:02 ورجع 3:40 → 40 دقيقة ÷ 2 = 20 دقيقة لكل أوردر.'],
    ['"أكتر من ' + T.C.promiseMin + '" = الأوردر اللي عدّى وعد التوصيل (' + T.C.promiseMin + ' دقيقة من الفاتورة).'],
    ['عمولة الدليفري = المتخزن على الأوردر وقت التسليم (دلوقتي: ' + commTxt() + '). مثال: 8 أوردرات عمولتها 5 ج = 8 × 5 = 40 ج.'],
    ['الفترة: ' + periodRange().join(' → ')], ['اليوم التشغيلي بيبدأ ' + DAY_H + ' الصبح وبيخلص ' + DAY_H + ' الصبح اللي بعده.']];
  const wb = XLSX.utils.book_new();
  [['طريقة الحساب', how], ['الطيارين', drv], ['السجل', log]].forEach(([n, r]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(r), n));
  XLSX.writeFile(wb, `دليفري_${opDay(Date.now())}.xlsx`);
}

/* ---------- تايمر ---------- */
function tick() {
  const now = Date.now();
  needWatch();
  const nb = ROOT.querySelector('[data-mutend]'); if (nb) { const l = needMuteLbl(); if (nb.textContent !== l) { nb.textContent = l; nb.classList.toggle('off', NEED_MUTE); } }
  const mb = ROOT.querySelector('[data-mute]'); if (mb) { const l = muteLbl(); if (mb.textContent !== l) mb.textContent = l; }
  ROOT.querySelectorAll('[data-ride]').forEach(e => { const t = rideTxt(now - +e.dataset.ride); if (e.textContent !== t) e.textContent = t; });
  ROOT.querySelectorAll('[data-wt]').forEach(e => { const t = wtTxt(now - +e.dataset.wt); if (e.textContent !== t) e.textContent = t; });
  ROOT.querySelectorAll('.oc[data-start]').forEach(c => {
    const out = c.dataset.out === '1', min = Math.floor((now - +c.dataset.start) / MIN);
    const late = !out && now - +c.dataset.bs >= +c.dataset.th, warn = min >= 20;
    const bd = c.querySelector('[data-bd]'); if (bd) { bd.textContent = c.classList.contains('tile') ? `🕒 ${min} د` : `🕒 منذ ${min} د${out ? ' · بدون إنذار' : ''}`; bd.className = 'bd ' + (late ? 'late' : out ? 'out' : warn ? 'warn' : ''); }
    const rd = c.querySelector('[data-rd]'); if (rd && c.dataset.as) rd.textContent = `خرج من ${Math.floor((now - +c.dataset.as) / MIN)} د`;
    if (late !== c.classList.contains('late')) {
      c.classList.toggle('late', late);
      const lt = c.querySelector('[data-lt]'); if (lt) { lt.className = late ? 'bg red' : ''; lt.textContent = late ? (c.classList.contains('tile') ? '⚠ متأخر' : `⚠ متأخر (+${+c.dataset.th / MIN} د)`) : ''; }
    }
    if (late && !ALARMED.has(c.dataset.id)) { ALARMED.add(c.dataset.id); beep(1200, 4); }
  });
}

function subDone() {   // اللي اتسلّم من 9 الصبح (اليوم التشغيلي الحالي) — بيتجدد لما اليوم يتغير
  if (UDONE) UDONE();
  ST.liveDay = opDay(Date.now());
  UDONE = onSnapshot(query(collection(DB, 'deliv_orders'), where('endTime', '>=', cairoStart(ST.liveDay))), META, fromServer(s => {
    DONE = new Map(s.docs.map(d => [d.id, { id: d.id, ...d.data() }])); rebuild(); safeRender();
  }), e => toast('أوردرات النهارده: ' + (e.code || e.message)));
}

/* (27/11) توفير حصة Firebase: كل شاشة مفتوحة بتستقبل كل كتابة (أوردر/موقع مندوب). الأدمن والمشاهد لو التبويب اتخبّى 10 دقايق ← بنفصل الاشتراكات، وأول ما يرجعوا بنوصل تاني.
   الكاشير مبيتفصلش أبداً (محتاج تنبيه الأوردر الجديد حتى والشاشة في الخلفية). */
let PAUSED = false, HIDE_T = null;
const PAUSE_AFTER = 10 * 60e3;
const fromServer = f => { let ok = false; return s => { if (!ok && s.metadata.fromCache) return; ok = true; f(s); }; };   // (19/12) أول نسخة من السيرفر مش من كاش الجهاز
const META = { includeMetadataChanges: true };
const fail = e => { ROOT.innerHTML = `<div class="banner bad">مقدرتش أقرا الدليفري: ${esc(e.code || e.message)}${e.code === 'permission-denied' ? ' — حط قواعد Firebase الجديدة الأول' : ''}</div>`; };
function detachLive() { UNSUB.forEach(u => u()); UNSUB = []; if (UDONE) { UDONE(); UDONE = null; } }
function attachLive() {
  detachLive();
  UNSUB.push(onSnapshot(query(collection(DB, 'deliv_orders'), where('status', '==', 'PENDING')), META, fromServer(s => {
    OPEN = new Map(s.docs.map(d => [d.id, { id: d.id, ...d.data() }])); READY = 1; checkDelivered(); checkNew(); rebuild(); safeRender();
  }), fail));
  subDone();
  UNSUB.push(onSnapshot(collection(DB, 'deliv_drivers'), s => {
    DRIVERS = s.docs.map(d => ({ id: d.id, ...d.data() }));
    safeRender();
  }, e => toast('قايمة المناديب: ' + (e.code || e.message))));
  UNSUB.push(onSnapshot(collection(DB, 'deliv_loc'), s => { LOC = new Map(s.docs.map(d => [nk(d.data().name || d.id), d.data()])); safeRender(); updMap(false); }, () => { LOC = new Map(); }));
  UNSUB.push(onSnapshot(collection(DB, 'deliv_ping'), s => { PNG = new Map(s.docs.map(d => [nk(d.data().name || d.id), d.data()])); safeRender(); }, () => { PNG = new Map(); }));   // (18/12) إشارات من غير موقع — قبل نشر القواعد بيفشل في صمت
  UNSUB.push(onSnapshot(doc(DB, 'deliv_cfg', 'live'), s => { LIVE = { enabled: !s.exists() || s.data().enabled !== false }; safeRender(); }, () => { }));
  UNSUB.push(onSnapshot(doc(DB, 'deliv_cfg', 'track'), s => { TRK = { enabled: !s.exists() || s.data().enabled !== false }; safeRender(); }, () => { }));
}
function wireVisibility() {
  if (document._delVis) return; document._delVis = 1;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (ROLE !== 'admin' && ROLE !== 'viewer') return;
      clearTimeout(HIDE_T);
      HIDE_T = setTimeout(() => { if (document.hidden && ROOT && ROOT.isConnected && !PAUSED) { PAUSED = true; detachLive(); } }, PAUSE_AFTER);
    } else {
      clearTimeout(HIDE_T);
      if (PAUSED && ROOT && ROOT.isConnected) { PAUSED = false; attachLive(); }
    }
  });
}

export async function mountDelivery(root, role) {
  ROOT = root; ROLE = role; css(); SEEN = null; PAUSED = false;
  ROOT.id = ROOT.id || 'delRoot'; ROOT.classList.add('delwrap');
  const app = getApp(); DB = getFirestore(app); UID = getAuth(app).currentUser ? getAuth(app).currentUser.uid : '';
  setCfg(await loadDcfg(DB));                    // (4/12) إعدادات الدليفري من لوحة التحكم (قراية واحدة)
  UNSUB.forEach(u => u()); UNSUB = []; if (UDONE) { UDONE(); UDONE = null; } clearInterval(TICK); clearInterval(REFRESH);
  attachLive(); wireVisibility();
  if (!ROOT._wired) { ROOT._wired = 1; ROOT.addEventListener('input', () => { LAST_UI = Date.now(); }); document.addEventListener('pointerdown', armAudio, true); }
  TICK = setInterval(() => { if (ROOT.isConnected) tick(); }, 1000);
  REFRESH = setInterval(() => { if (!ROOT.isConnected || PAUSED) return; if (ST.liveDay !== opDay(Date.now())) subDone(); if (ST.view === 'live') safeRender(); }, 30000);
  render();
}
