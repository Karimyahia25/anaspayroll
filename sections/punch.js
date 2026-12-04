/* معالج المرتبات (4/12) — تحويل ملف جهاز البصمة: نفس قواعد bassma_converter.py بالظبط (اتطابق على بصمة أكتوبر ونوفمبر).
   ملف صافي من غير Firebase ولا DOM — بيتجرب بـ node.
   القواعد:
     1) البصمات بتتربط بميعاد وردية الموظف، مش بعلامة C/In و C/Out.
     2) الوردية بتتنسب ليوم الدخول (اللي دخل 20 وخرج 21 = وردية 20). اليوم اللي قبل أول الفترة بيتحسب علشان ياخد خروجه بس.
     3) أي بصمة ماتربطتش = «بصمات زيادة» على يومها — مفيش بصمة بتختفي.
     4) يوم من غير بصمة = صف فاضي للتصنيف، مش غياب تلقائي.
   الأوقات كلها «ساعة الحيطة» (ms على أساس UTC من غير منطقة زمنية) زي ما الجهاز بيكتبها. */

const H = 3600000, D = 86400000;
const pad = n => String(n).padStart(2, '0');
export const dayKey = ms => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
export const hhmm = ms => { const d = new Date(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const dayMs = k => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const at = (day, t) => { const [h, m] = String(t).split(':').map(Number); return day + (h || 0) * H + (m || 0) * 60000; };
export const AR_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];   // getUTCDay(): الأحد=0

/* وقت البصمة من الجهاز: «11/05/2026 09:03 AM» (نص) أو تاريخ إكسل (رقم/Date) */
export function parseTime(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(), v.getHours(), v.getMinutes());
  if (typeof v === 'number') return Math.round((v - 25569) * D / 60000) * 60000;     // رقم إكسل (أيام من 1899-12-30)
  const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM|ص|م)?$/i);
  if (!m) return null;
  let h = +m[4]; const ap = (m[6] || '').toUpperCase();
  if ((ap === 'PM' || ap === 'م') && h < 12) h += 12;
  if ((ap === 'AM' || ap === 'ص') && h === 12) h = 0;
  return Date.UTC(+m[3], +m[1] - 1, +m[2], h, +m[5]);
}

/* صفوف شيت البصمات الخام (أول صف = العناوين) ← [{code, t}] — العمود بالاسم مش بالترتيب */
export function punchesFromGrid(grid) {
  const hi = grid.findIndex(r => (r || []).some(c => /^ac-?no\.?$/i.test(String(c || '').trim())) && (r || []).some(c => /^time$/i.test(String(c || '').trim())));
  if (hi < 0) return null;
  const hdr = grid[hi].map(c => String(c || '').trim().toLowerCase());
  const ci = hdr.findIndex(c => /^ac-?no\.?$/.test(c)), ti = hdr.indexOf('time');
  const out = [];
  for (const r of grid.slice(hi + 1)) {
    const code = String(r[ci] ?? '').trim(), t = parseTime(r[ti]);
    if (code && t != null) out.push({ code, t });
  }
  return out;
}

/* ربط بصمات موظف واحد بورديته — نفس pair() في bassma_converter.py
   emp = {code, in, out, flex}; shiftFor(day) اختياري لتغيير الوردية يوم بيوم (null = أجازة ثابتة) */
export function pair(emp, punches, from, to, shiftFor) {
  const pts = [...punches].sort((a, b) => a - b), used = new Set(), out = {};
  const wb = (emp.flex ? 6 : 3) * H, wa = (emp.flex ? 8 : 6) * H;
  const sh = day => (shiftFor ? shiftFor(day) : [emp.in, emp.out]);
  const inWindow = day => { const s = sh(day); if (!s) return null; const S = at(day, s[0]); return [S - wb, S + wa]; };
  for (let day = dayMs(from) - D; day <= dayMs(to); day += D) {
    const s = sh(day); if (!s) continue;
    const S = at(day, s[0]); let E = at(day, s[1]); if (E <= S) E += D;
    let note = '', cin = pts.find(p => !used.has(p) && S - wb <= p && p <= S + wa) ?? null, cout = null;
    if (cin != null) {
      const lo = Math.max(E - 6 * H, cin + H);
      const outs = pts.filter(p => !used.has(p) && p !== cin && lo <= p && p <= E + 6 * H);
      cout = outs.length ? outs[outs.length - 1] : null;
    } else {
      const nxt = inWindow(day + D), lo = at(day, '05:00'), hi = at(day, '23:59');
      const cand = pts.find(p => !used.has(p) && lo <= p && p <= hi);
      if (cand != null) {
        const cap = Math.max(14 * H, (E - S) + 2 * H);
        const outs = pts.filter(p => !used.has(p) && cand + 3 * H <= p && p <= cand + cap && !(nxt && nxt[0] <= p && p <= nxt[1]));
        if (outs.length) { cin = cand; cout = outs[outs.length - 1]; note = `وردية مختلفة عن المعتاد (${s[0]}–${s[1]})`; }
      }
      if (cin == null) {
        const outs = pts.filter(p => !used.has(p) && E - 6 * H <= p && p <= E + 6 * H);
        cout = outs.length ? outs[outs.length - 1] : null;
      }
    }
    if (cin != null) used.add(cin);
    if (cout != null) used.add(cout);
    out[dayKey(day)] = { cin, cout, S, E, note };
  }
  return { days: out, extras: pts.filter(p => !used.has(p)) };
}

/* الفترة كلها ← صف لكل موظف في كل يوم بنفس ملاحظات ملف المراجعة (build() في السكريبت)
   emps = [{code, name, in, out, flex, start?: 'YYYY-MM-DD'}] · rows: {code, name, date, day, cin, cout, hours, notes[], extras[], flag} */
export function convert({ punches, emps, from, to, shiftFor }) {
  const byCode = new Map();
  punches.forEach(p => { if (!byCode.has(p.code)) byCode.set(p.code, []); byCode.get(p.code).push(p.t); });
  const rows = [], summary = [], missing = emps.filter(e => !byCode.has(String(e.code))).map(e => String(e.code));
  for (const e of emps) {
    const pts = byCode.get(String(e.code)) || [];
    const { days, extras } = pts.length ? pair(e, pts, from, to, shiftFor && (d => shiftFor(e, d))) : { days: {}, extras: [] };
    let worked = 0, one = 0, empty = 0, odd = 0, hours = 0, nx = 0;
    for (let day = dayMs(from); day <= dayMs(to); day += D) {
      const k = dayKey(day), r = days[k] || { cin: null, cout: null, S: null, E: null, note: '' };
      const notes = r.note ? [r.note] : [];
      if (e.start && k < e.start) notes.push('قبل التعيين');
      let h = null;
      if (r.cin != null && r.cout != null) {
        h = (r.cout - r.cin) / H; worked++; hours += h;
        const sched = (r.E - r.S) / H;
        if (h < sched * 0.6 || h > sched * 1.4) { notes.push(`ساعات غير معتادة: ${h.toFixed(1)} س مقابل ${sched.toFixed(1)} مجدولة`); odd++; }
      } else if (r.cin != null) { notes.push('بصمة دخول بس — مفيش خروج'); one++; }
      else if (r.cout != null) { notes.push('بصمة خروج بس — مفيش دخول'); one++; }
      else if (!notes.length) empty++;
      const ex = extras.filter(p => dayKey(p) === k); nx += ex.length;
      const warn = (r.cin != null) !== (r.cout != null) || ex.length || notes.some(n => n.includes('غير معتادة') || n.includes('مختلفة'));
      rows.push({ code: String(e.code), name: e.name, date: k, day: AR_DAYS[new Date(day).getUTCDay()],
        cin: r.cin != null ? hhmm(r.cin) : '', cout: r.cout != null ? hhmm(r.cout) : '', hours: h,
        notes, extras: ex.map(hhmm), flag: warn ? 'warn' : (r.cin == null && r.cout == null ? 'empty' : 'ok') });
    }
    summary.push({ code: String(e.code), name: e.name, worked, one, empty, odd, extra: nx, hours: Math.round(hours * 100) / 100 });
  }
  return { rows, summary, missing };
}

/* الموظفين ومواعيدهم من شيت «الموظفين» في إكسل المرتبات (نفس الملف اللي بيتنشر) — الأعمدة بالاسم.
   وردية مرنة = نافذة ربط أوسع (6 ساعات قبل الميعاد و8 بعده) · اللي حالته «ترك العمل» مش بيدخل. */
const tOf = v => {
  if (v == null || v === '') return null;
  if (v instanceof Date) return `${pad(v.getHours())}:${pad(v.getMinutes())}`;
  if (typeof v === 'number') { const m = Math.round((v % 1) * 1440); return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`; }
  const m = String(v).match(/(\d{1,2}):(\d{2})/); return m ? `${pad(+m[1])}:${m[2]}` : null;
};
const dOf = v => {
  if (v == null || v === '') return null;
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === 'number') return dayKey(Math.round((v - 25569) * D));
  const m = String(v).match(/(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : null;
};
export function empsFromGrid(grid) {
  const hi = grid.findIndex(r => (r || []).some(c => String(c || '').trim() === 'كود الموظف'));
  if (hi < 0) return null;
  const H_ = grid[hi].map(c => String(c || '').trim()), col = n => H_.indexOf(n);
  const c = { code: col('كود الموظف'), name: col('اسم الموظف'), in: col('ميعاد الحضور المعتاد'), out: col('ميعاد الانصراف المعتاد'),
    flex: col('وردية مرنة'), start: col('تاريخ التعيين'), status: col('الحالة') };
  if (c.code < 0 || c.in < 0 || c.out < 0) return null;
  const out = [];
  for (const r of grid.slice(hi + 1)) {
    const code = String(r[c.code] ?? '').trim(); if (!/^\d+$/.test(code)) continue;
    if (c.status >= 0 && /ترك/.test(String(r[c.status] || ''))) continue;
    const tin = tOf(r[c.in]), tout = tOf(r[c.out]); if (!tin || !tout) continue;
    out.push({ code, name: String(r[c.name] ?? code).trim(), in: tin, out: tout,
      flex: c.flex >= 0 && String(r[c.flex] || '').trim() === 'نعم', start: c.start >= 0 ? dOf(r[c.start]) : null });
  }
  return out;
}
