// Service worker لتطبيق «ردود واتساب» (نطاقه فولدر wa/ بس — منفصل عن تطبيق المندوب).
// 1) Web Push: الـ Worker (anas-wa) بيبعت push فاضي أول ما عميل يرد ← هنا بنعرض إشعار عام (من غير اسم ولا نص: الخصوصية).
// 2) كاش بسيط للصفحة والأيقونات علشان التطبيق يفتح بسرعة.
const CACHE = 'wa-v1';
const SHELL = ['./', 'icons/wa-192.png', 'icons/wa-512.png', 'manifest.webmanifest'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => { })); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });

self.addEventListener('push', e => {
  e.waitUntil((async () => {
    await self.registration.showNotification('💬 رد جديد على واتساب الصيدلية', {
      body: 'عميل رد عليكم — افتح التطبيق وشوف مين',
      icon: 'icons/wa-192.png', badge: 'icons/wa-192.png', tag: 'wa-inbox', renotify: true, requireInteraction: true, silent: false, lang: 'ar', dir: 'rtl',
      vibrate: [600, 200, 600, 200, 600, 200, 900], data: { url: './' },
    });
    // لو التطبيق مفتوح: يحدّث الصندوق لوحده
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    cs.forEach(c => c.postMessage({ type: 'wa-inbox-new' }));
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    if (cs.length) { cs[0].postMessage({ type: 'wa-open-inbox' }); return cs[0].focus(); }
    return self.clients.openWindow('./?inbox=1');
  }));
});

self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;           // Firebase والـ Worker والـ CDN بره الكاش
  e.respondWith(fetch(r).then(res => { if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); } return res; }).catch(() => caches.match(r)));
});
