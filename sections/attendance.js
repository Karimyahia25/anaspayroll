// (2/1/2027) تبويب «البصمة» — للأدمن بس، عرض فقط. السيرفر بيكتب reports/punch_YYYY-MM كل يوم 7ص
// (pharma fly/app/punch_daily.py): {month, at, data: JSON {تاريخ: [{c,n,i,o,h,f:[ملاحظات]}]}}. مبيغيّرش أي مرتب.
import { getFirestore, doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const label = d => { const [y, m, x] = d.split('-').map(Number); return `${DAYS[new Date(y, m - 1, x).getDay()]} ${x}/${m}`; };
const round = v => Math.round(v * 100) / 100;

let ROOT, MONTH, DATA = {}, AT = '', DAY = '', ONLY = false;

const months = () => { const n = new Date(); return [0, 1, 2].map(i => { const d = new Date(n.getFullYear(), n.getMonth() - i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }); };

async function read(m) {
  const s = await getDoc(doc(getFirestore(getApp()), 'reports', 'punch_' + m));
  return s.exists() ? s.data() : null;
}

async function load(m) {
  ROOT.innerHTML = '<div class="card"><p class="sub">جاري التحميل…</p></div>';
  try {
    const d = await read(m);
    MONTH = m; DATA = d ? JSON.parse(d.data) : {}; AT = d ? d.at : '';
    DAY = Object.keys(DATA).sort().pop() || '';
  } catch (e) {
    ROOT.innerHTML = `<div class="banner bad">مقدرتش أقرا البصمة: ${esc(e.code || e.message)}</div>`; return;
  }
  draw();
}

function summary() {
  const by = {};
  Object.values(DATA).flat().forEach(r => {
    const x = by[r.c] ||= { n: r.n, days: 0, hours: 0, late: 0, lateMin: 0, miss: 0, none: 0 };
    if (r.i || r.o) x.days++;
    x.hours += r.h || 0;
    r.f.forEach(f => {
      const l = f.match(/^تأخير (\d+)/);
      if (l) { x.late++; x.lateMin += +l[1]; }
      else if (f === 'مفيش ولا بصمة') x.none++;
      else if (f.startsWith('مفيش بصمة')) x.miss++;
    });
  });
  return Object.values(by).sort((a, b) => a.n.localeCompare(b.n, 'ar'));
}

function draw() {
  const head = `<div class="card"><div class="hdr"><h2 style="margin:0">🖐 البصمة</h2>
    <select id="pdMonth">${months().map(m => `<option ${m === MONTH ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
    <p class="sub">من جهاز البصمة مباشرة — بيتحدّث كل يوم 7 الصبح لحد امبارح. للمتابعة بس، مبيغيّرش المرتب.${AT ? ' آخر تحديث: ' + esc(AT) : ''}</p>`;
  if (!DAY) { ROOT.innerHTML = head + '<p class="sub">لسه مفيش بيانات للشهر ده.</p></div>'; bind(); return; }
  const all = DATA[DAY] || [], rows = ONLY ? all.filter(r => r.f.length) : all;
  ROOT.innerHTML = head + `
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
      <select id="pdDay">${Object.keys(DATA).sort().reverse().map(d => `<option value="${d}" ${d === DAY ? 'selected' : ''}>${label(d)}</option>`).join('')}</select>
      <label><input type="checkbox" id="pdOnly" ${ONLY ? 'checked' : ''}> المشاكل بس (${all.filter(r => r.f.length).length})</label>
    </div>
    <table style="min-width:0"><thead><tr><th>الاسم</th><th>دخول</th><th>خروج</th><th>ساعات</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td style="white-space:normal;text-align:right">${r.f.length ? '⚠️' : '✅'} <b>${esc(r.n)}</b>${r.f.length ? `<div class="sub" style="margin:2px 0 0">${esc(r.f.join(' · '))}</div>` : ''}</td>
      <td class="num">${esc(r.i || '—')}</td><td class="num">${esc(r.o || '—')}</td><td class="num">${r.h ?? '—'}</td></tr>`).join('') || '<tr><td colspan="4">مفيش حاجة مش مظبوطة ✅</td></tr>'}
    </tbody></table></div>
    <div class="card"><h2>ملخص الشهر</h2><div style="overflow-x:auto"><table><thead><tr><th>الاسم</th><th>أيام بصم</th><th>ساعات</th><th>مرات تأخير</th><th>دقايق تأخير</th><th>بصمة ناقصة</th><th>أيام من غير بصمة</th></tr></thead><tbody>
    ${summary().map(x => `<tr><td>${esc(x.n)}</td><td class="num">${x.days}</td><td class="num">${round(x.hours)}</td><td class="num">${x.late}</td><td class="num">${x.lateMin}</td><td class="num">${x.miss}</td><td class="num">${x.none}</td></tr>`).join('')}
    </tbody></table></div><p class="sub">الساعات = الأيام اللي فيها دخول وخروج بس. «من غير بصمة» ممكن تكون راحة أو إجازة.</p></div>`;
  bind();
}

function bind() {
  const q = id => ROOT.querySelector(id);
  q('#pdMonth').onchange = e => load(e.target.value);
  if (q('#pdDay')) q('#pdDay').onchange = e => { DAY = e.target.value; draw(); };
  if (q('#pdOnly')) q('#pdOnly').onchange = e => { ONLY = e.target.checked; draw(); };
}

export async function mountAttendance(root) {
  ROOT = root;
  const [cur, prev] = months();
  await load(await read(cur).catch(() => null) ? cur : prev);   // أول يوم في الشهر: لسه مفيش غير الشهر اللي فات
}
