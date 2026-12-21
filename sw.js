/* GRAVIX offline support: the app opens without a connection and syncs when it is back */
const CACHE='gravix-v27';
const FILES=['./','index.html','manifest.webmanifest','favicon.ico','img/logo.png','img/mark.png','img/wordmark.png','img/badge-96.png','icon-180.png','icon-192.png','icon-512.png','icon-maskable-512.png','fonts/archivo-latin-wdth-normal.woff2','fonts/figtree-latin-400-normal.woff2','fonts/figtree-latin-500-normal.woff2','fonts/figtree-latin-600-normal.woff2','fonts/figtree-latin-700-normal.woff2','fonts/figtree-latin-800-normal.woff2'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(u.origin!==location.origin||e.request.method!=='GET')return;
  if(e.request.mode==='navigate'){
    /* pages: newest version when online, saved copy when offline */
    e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(CACHE).then(x=>x.put('index.html',c))}return r}).catch(()=>caches.match('index.html')));
    return;
  }
  /* files: saved copy straight away, refreshed in the background */
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{
    const net=fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c))}return r}).catch(()=>hit);
    return hit||net;
  }));
});

/* rest timer notifications: buttons and taps */
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  const act=e.action;
  e.waitUntil((async()=>{
    const cs=await clients.matchAll({type:'window',includeUncontrolled:true});
    if(act){for(const c of cs)c.postMessage({type:'rest',action:act});if(cs.length)return}
    if(cs.length){try{return await cs[0].focus()}catch(x){}}
    return clients.openWindow((e.notification.data&&e.notification.data.url)||'./');
  })());
});
