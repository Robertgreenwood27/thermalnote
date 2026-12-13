// Keeps the app's own files so it opens quickly on a weak signal. Always asks the network first, so a new
// release is picked up on the next open, and never touches /api or /media: notes, days, and cycle logs are
// never stored here.
const CACHE='thermalnote-shell-v1';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.startsWith('/media/'))return;
  event.respondWith(fetch(request).then(response=>{
    if(response.ok&&response.type==='basic'){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(request,copy)));}
    return response;
  }).catch(async()=>(await caches.match(request,{ignoreSearch:true}))||(request.mode==='navigate'?caches.match('/index.html'):Response.error())));
});
