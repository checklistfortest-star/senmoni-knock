// build.pyが生成する。直接編集しない。
const CACHE="senmoni-b3436d163e71",PRE="senmoni-";
const FILES=["./","index.html","style.css","app.js","sim.js","opd.js","questions.json","manifest.webmanifest","icon-180.png","icon-192.png","icon-512.png","img/gi-egc.webp","img/gi-varices.webp","img/gi-ulcer.webp","img/gi-cdi.webp","img/gi-necrosis.webp","img/gi-volvulus.webp","img/vent-autopeep.svg","img/vent-resistance.svg","img/vent-double.svg","img/vent-ineffective.svg","img/kidney-crescent.webp","img/liver-zone3.webp","img/cd-cobble.webp","img/cd-fistula.webp","img/schisto.webp","img/jejunal-varices.webp"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:"reload"})))).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith(PRE)&&x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);if(e.request.method!=="GET"||u.origin!==location.origin)return;
  e.respondWith(caches.open(CACHE).then(async c=>(await c.match(e.request,{ignoreSearch:true}))||(e.request.mode==="navigate"&&await c.match("index.html"))||fetch(e.request)))});
