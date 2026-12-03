"use strict";
// Tesla app front end (REQ-199). Plain JS, hash routing, data from /api/*; drive pages are the existing drive.html files.
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const n0=(v,d=0)=>v==null||isNaN(v)?"–":(+v).toLocaleString("en-AU",{minimumFractionDigits:d,maximumFractionDigits:d});
const MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],DOW=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const dayName=d=>{const t=new Date(d+"T12:00:00");return DOW[t.getDay()]+" "+t.getDate()+" "+MON[t.getMonth()]+" "+t.getFullYear()};
const addMin=(hm,m)=>{const [h,mi]=hm.split(":").map(Number),t=h*60+mi+Math.round(m||0);return String(Math.floor(t/60)%24).padStart(2,"0")+":"+String(t%60).padStart(2,"0")};
const dmy=d=>new Date(d+"T12:00:00").toLocaleDateString("en-AU",{day:"numeric",month:"short",year:"numeric"});
const dur=m=>m==null?"–":m>=120?Math.floor(m/60)+" h "+Math.round(m%60)+" min":Math.round(m)+" min";
const money=v=>v==null||isNaN(v)?"–":"$"+(+v).toFixed(2);
const rate=v=>{if(v==null||isNaN(v))return"–";let s=(+v).toFixed(4);if(s.endsWith("00"))s=s.slice(0,-2);else if(s.endsWith("0"))s=s.slice(0,-1);return"$"+s};          // a price per kWh keeps its cents: $0.1752, not $0.18
const cache={};
const main=$("#main");
// a page asks the server and draws when the answer comes; if the person moved to another page meanwhile (RGEN counts the pages opened), the answer is dropped, so the page left never draws over the page opened
// only what a page asks for while it is opening is dropped: a request made at any other time (the page version, the drives' status, a poll) always gets its answer
let RGEN=0,RLOAD=0;
const fresh_=f=>async(...a)=>{const n=RGEN;if(!RLOAD||RLOAD!==n)return f(...a);let v;try{v=await f(...a)}catch(e){if(n!==RGEN)await new Promise(()=>{});throw e}if(n!==RGEN)await new Promise(()=>{});return v};
const fetch0=window.fetch.bind(window);
window.fetch=(u,o)=>{const r=fetch0(u,o);return(typeof u==="string"&&u.startsWith("/api/")&&!(o&&o.method&&o.method!=="GET"))?fresh_(()=>r)():r};
// icon-only buttons are named by their title for screen readers
{let lt=0;const nm=()=>$$("button[title]:not([aria-label])",main).forEach(b=>b.setAttribute("aria-label",b.title));new MutationObserver(()=>{clearTimeout(lt);lt=setTimeout(nm,60)}).observe(main,{childList:true,subtree:true})}
// ---------- remembered pages: a list seen before is drawn at once from the browser's own copy and refreshed behind it; the page is redrawn only if the fresh data differs
const IDB=(()=>{let db;const open=()=>db||(db=new Promise(res=>{try{const r=indexedDB.open("tesla-ui",1);r.onupgradeneeded=()=>r.result.createObjectStore("kv");r.onsuccess=()=>res(r.result);r.onerror=r.onblocked=()=>res(null)}catch(e){res(null)}}));
  const tx=async(mode,f)=>{const d=await Promise.race([open(),new Promise(r=>setTimeout(()=>r(null),1500))]);if(!d)return undefined;return new Promise(res=>{setTimeout(()=>res(undefined),1500);try{const t=d.transaction("kv",mode),rq=f(t.objectStore("kv"));t.oncomplete=()=>res(rq&&rq.result);t.onerror=t.onabort=()=>res(undefined)}catch(e){res(undefined)}})};
  const lastK=k=>{const i=String(k).indexOf("|");return i>0&&/^[\d.]+$/.test(k.slice(0,i))?"last"+k.slice(i):null};          // "<page version>|list" is also kept as "last|list": a changed page shows the copy the earlier page kept, then refreshes it
  return{get:async k=>{const v=await tx("readonly",s=>s.get(k));if(v!==undefined)return v;const l=lastK(k);return l?tx("readonly",s=>s.get(l)):undefined},
    set:(k,v)=>{const l=lastK(k);if(l)tx("readwrite",s=>s.put(v,l));return tx("readwrite",s=>s.put(v,k))},del:k=>tx("readwrite",s=>s.delete(k)),clear:()=>tx("readwrite",s=>s.clear())}})();
const UIV=fetch0("/api/status").then(r=>r.json()).then(s=>String(s.ui)).catch(()=>"0");     // a changed page (app.js, app.css) forgets what was remembered
const mkey=async p=>(await UIV)+"|"+p,same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const clean=x=>x&&typeof x==="object"&&("stale" in x||"status" in x)?Object.assign({},x,{stale:undefined,status:undefined}):x,sameData=(a,b)=>same(clean(a),clean(b));
let FRESHT=0;const STALEP=new Set();       // FRESHT: when the remembered lists were last forgotten (after a sync or an edit): for a minute the server is asked for the newest, not what it kept
const fetchJ=fresh_(async p=>{const q=Date.now()-FRESHT<60000?(p.includes("?")?"&":"?")+"fresh="+(FRESHT/1000).toFixed(3):"";const r=await fetch("/api/"+p+q);if(!r.ok)throw new Error(p+": "+r.status);if(r.headers.get("X-Stale")==="1")STALEP.add(p);else STALEP.delete(p);return r.json()});
// the server answered from what it kept and is refreshing: ask again in a few seconds and redraw if the list changed
const recheck=(p,shown,k=0)=>{if(k>4)return;setTimeout(async()=>{let n;try{n=await fetchJ(p)}catch(e){return}
  if(!sameData(n,shown)){if(cache[p]===shown||cache[p]===undefined)cache[p]=n;mkey(p).then(key=>IDB.set(key,n));redrawQuietly()}else if(STALEP.has(p))recheck(p,shown,k+1)},4000)};
const KEEPING=new Set(["summary","activity","places","alerts","battery","analytics","chargers"]),LISTS=new Set(["activity","drives","driveslist","charges","parked","idles","places","alerts","battery","analytics","health","teslacam"]);
let QUIET=false,QT=0;
const redrawQuietly=()=>{clearTimeout(QT);QT=setTimeout(async()=>{const h=(location.hash||"#/activity").replace(/^#\//,"");if(!LISTS.has(h))return;const a=document.activeElement;
  if(a&&main.contains(a)&&/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName))return;if($$("video",main).some(v=>!v.paused)||$(".stbar",main))return;
  if(h==="teslacam"&&window.__tcRefresh&&$("#tb",main)){try{await window.__tcRefresh()}catch(e){}return}      // the TeslaCam list: its cards are changed in place (an open menu, a ticked card, a thumbnail already loaded stay), not built again
  const y=main.scrollTop;QUIET=true;try{await route()}finally{QUIET=false}main.scrollTop=y},400)};
// forget the remembered copies after an edit or a sync (one page, or all)
const bust=p=>{FRESHT=Date.now();if(p){delete cache[p];SWRSEEN.delete(p.replace(/^tc\//,""));if(p==="chargebook")BOOKSEEN=false;mkey(p).then(IDB.del);return}Object.keys(cache).forEach(k=>delete cache[k]);SWRSEEN.clear();BOOKSEEN=false;IDB.clear()};
// a page opened and left before its answer came never draws it: this includes the remembered copy (read from the browser's own store, not by fetch) and a late failure
const api=fresh_(async p=>{if(cache[p])return cache[p];
  if(!KEEPING.has(p))return cache[p]=await fetchJ(p);
  const k=await mkey(p),old=await IDB.get(k);
  if(old!==undefined){cache[p]=old;fetchJ(p).then(n=>{IDB.set(k,n);if(cache[p]===old&&!sameData(n,old)){cache[p]=n;redrawQuietly()}if(STALEP.has(p))recheck(p,n)}).catch(()=>{});return old}
  const n=await fetchJ(p);IDB.set(k,n);if(STALEP.has(p))recheck(p,n);return cache[p]=n});
const place=x=>x.place||x.addr||"Unknown place";
const driveTitle=d=>(d.frm||"?")+" → "+(d.to||"?");
// An error you can copy: the text is selectable and a button puts it on the clipboard.
const errBox=(msg,lead)=>`<div class="errbox"><div>${lead||""}</div><pre>${esc(msg)}</pre><button class="btn" data-copy>Copy error</button></div>`;
document.addEventListener("click",e=>{const b=e.target.closest("[data-copy]");if(!b)return;const pre=b.parentNode.querySelector("pre"),sel=()=>{const r=document.createRange();r.selectNodeContents(pre);const s=getSelection();s.removeAllRanges();s.addRange(r);b.textContent="Selected - press Cmd+C"};
  (navigator.clipboard?navigator.clipboard.writeText(pre.textContent):Promise.reject()).then(()=>{b.textContent="Copied"},sel)});
// Settings come from the "app" block of config.json (see lib/app_config.py), loaded once at start.
let SET={};const EFWH=()=>cfg("units.efficiency")==="whkm",EF=wh=>wh==null||isNaN(wh)?"–":EFWH()?n0(wh):n0(wh/10,1),EFU=()=>EFWH()?"Wh/km":"kWh/100 km";    // energy use: kWh/100 km by default, Wh/km when app.units.efficiency says so
const cfg=k=>k.split(".").reduce((o,x)=>o&&o[x],SET),REPM=()=>Math.round(cfg("drives.repark_max_km")*1000)+" m",MAPSTYLE=dark=>cfg("map.tiles_base")+cfg(dark?"map.style_dark":"map.style_light");
// a page that is still loading shows blocks of its usual size (a title, a row of tiles, the body) until the content replaces them
const skb=(h,w,x)=>`<div class="ph" style="--ph:${h}px${w?";width:"+w:""}${x||""}"></div>`,skTiles=(n,h)=>`<div class="tiles">${('<div class="ph" style="--ph:'+(h||75)+'px;border-radius:12px"></div>').repeat(n)}</div>`;
// the blocks a page is made of, at the sizes the real ones measure (title 32 px, a line of text 19, a row of filters 32, tiles 75-100, cards, table rows 35), with the same gaps
const skH=()=>skb(32,"170px",";margin:0 0 4px"),skS=(h,w,m)=>skb(h||19,w||"min(560px,70%)",";margin:0 0 "+(m==null?12:m)+"px"),skBar=(h)=>`<div class="bar" style="min-height:${h||32}px">${[110,90,130,80].map(w=>skb(h||32,w+"px",";margin:0")).join("")}</div>`,
  skCard=h=>skb(h,"",";margin:12px 0"),skRows=n=>'<div>'+'<div class="ph skr"></div>'.repeat(n)+'</div>';
// each kind is sized like the page that replaces it (measured on each tab): drives, dlist (the new drive list), chg (charges), plc, alr, sw, bat, ana, act (activity), tc (TeslaCam), drv (a drive), detail (a charge); anything else gets a title, a line, a row of filters and rows
const SKEL={
  act:()=>skH()+skS()+skBar()+skRows(18),
  drives:()=>skH()+skBar(73)+skTiles(6)+skRows(14),
  table:()=>skH()+skS()+skBar()+skTiles(6)+skRows(14),
  dlist:()=>skH()+skS()+skBar()+skBar()+skBar()+skTiles(5)+skRows(12),
  chg:()=>skH()+skS(19,null,6)+skS()+skBar()+skBar()+skBar()+skTiles(6,96)+skRows(12),
  plc:()=>skH()+skS()+skTiles(3)+skBar()+skRows(10),
  alr:()=>skH()+skS(38)+skTiles(5,96)+skBar()+skRows(12),
  sw:()=>skH()+skS()+skBar()+skBar(31)+skBar(29)+skRows(14),
  bat:()=>skH()+skS(38)+skTiles(8,95)+skBar()+skCard(435)+skCard(300),
  ana:()=>skH()+skS()+skTiles(6,104)+skBar(29)+skCard(220)+skCard(260),
  drv:()=>skb(19,"220px",";margin:0 0 12px")+skBar(29)+skTiles(8)+skCard(420)+skCard(300),
  detail:()=>skb(19,"180px",";margin:0 0 10px")+skH()+skS()+'<div class="chgrid"><div class="chl">'+skb(230,"",";margin:0")+skb(420,"",";margin:0")+skb(520,"",";margin:0")+'</div><div class="chr2">'+skb(320,"",";margin:0")+skb(520,"",";margin:0")+'</div></div>',
  cards:()=>skH()+skb(284,"",";margin:0 0 12px")+skBar(34)+skBar(34)+skb(61,"",";margin:0 0 12px")+skTiles(4)+skb(84,"",";margin:12px 0")+skb(22,"170px",";margin:0 0 18px")+'<div class="evs">'+'<div class="ph" style="--ph:385px;border-radius:10px"></div>'.repeat(4)+'</div>',
  page:()=>skH()+skS()+skBar()+skRows(10)
};
// a page shown before is drawn from its own last layout: every block of main (down to three levels) with the size, margins, padding and grid it really had, recorded a moment after the page settled;
// a page never shown, or shown at another width, gets the sized blocks of SKEL
let GEO={};try{GEO=JSON.parse(localStorage.getItem("geo")||"{}")}catch(e){}
const GEOK=()=>{const h=(location.hash||"#/activity").replace(/^#\//,"").split("/");return h[0]+(h[1]?"/d":"")},GEOW=()=>Math.round(main.clientWidth);
const geoRle=ks=>{const o=[];ks.forEach(k=>{const j=JSON.stringify(k),l=o[o.length-1];if(l&&l.j===j)l.n++;else o.push({j,k,n:1})});return o.map(x=>x.n>1?Object.assign({n:x.n},x.k):x.k)};
function geoOf(el,d){const cs=getComputedStyle(el),r=el.getBoundingClientRect(),mt=parseFloat(cs.marginTop)||0,mb=parseFloat(cs.marginBottom)||0;
  if(cs.display==="none"||cs.position==="fixed"||cs.position==="absolute"||(r.height<1&&!mt&&!mb))return null;
  const o={h:Math.round(r.height*10)/10,w:Math.round(r.width*10)/10,mt,mb};
  if(d<3&&el.children.length&&el.children.length<=150){const ks=[...el.children].map(c=>geoOf(c,d+1)).filter(Boolean);
    if(ks.length){o.d=/^(table|inline)/.test(cs.display)?"block":cs.display;if(/grid/.test(o.d))o.gt=cs.gridTemplateColumns;o.g=cs.gap;o.fw=cs.flexWrap;o.fd=cs.flexDirection;o.ai=cs.alignItems;o.p=cs.padding;o.k=geoRle(ks)}}
  return o}
function geoHtml(ks,pd,pw){return ks.map(o=>{const n=o.n||1,m=`margin:${o.mt}px 0 ${o.mb}px`,wd=!/grid/.test(pd)&&o.w<pw-2?`;width:${o.w}px;flex:none`:"";
  const one=o.k?`<div style="display:${o.d};${o.gt?"grid-template-columns:"+o.gt+";":""}gap:${o.g};flex-wrap:${o.fw};flex-direction:${o.fd};align-items:${o.ai};padding:${o.p};box-sizing:border-box;min-height:${o.h}px;${m}${wd}">${geoHtml(o.k,o.d,o.w)}</div>`:`<div class="ph" style="--ph:${o.h}px;${m}${wd}"></div>`;
  return one.repeat(n)}).join("")}
let GEOT=0,GEOS="";
const geoSave=()=>{GEOT=0;if(QUIET||document.hidden||$(".sk",main)||!main.children.length||$(".ph:empty",main)||/Loading|Reading the drive|Updating with the latest/.test(main.textContent.slice(0,600)))return;
  snapSave();
  const k=geoOf2();if(!k)return;const j=JSON.stringify(k);if(j===GEOS)return;GEOS=j;GEO[GEOK()]=k;const ks=Object.keys(GEO);if(ks.length>40)delete GEO[ks[0]];try{localStorage.setItem("geo",JSON.stringify(GEO))}catch(e){}};
const geoOf2=()=>{const ks=[...main.children].map(c=>geoOf(c,1)).filter(Boolean);return ks.length?{w:GEOW(),k:geoRle(ks)}:null};
const geoWatch=()=>new MutationObserver(()=>{if(!GEOT)GEOT=setTimeout(geoSave,1800)}).observe(main,{childList:true,subtree:true,characterData:true});
// the last screen of each page: kept when the page has settled, drawn at once the next time the page is opened (also after the app was started again), replaced as soon as the page has its own answer
const SNAP={},snapKey=()=>"scr|"+(location.hash||"#/activity"),SNAPMAX=600000;
const snapSave=()=>{try{let h=main.innerHTML;if(h.length>SNAPMAX)return;h=h.replace(/<video[\s\S]*?<\/video>/g,"").replace(/<canvas[\s\S]*?<\/canvas>/g,"");SNAP[snapKey()]=h;IDB.set(snapKey(),h)}catch(e){}};
const snapLoad=async()=>{const k=snapKey();if(SNAP[k]===undefined){const v=await Promise.race([IDB.get(k),new Promise(r=>setTimeout(r,250))]);SNAP[k]=typeof v==="string"?v:null}};
const loading=kind=>{if(QUIET)return;if(SNAP[snapKey()]){main.innerHTML='<div class="snap" aria-busy="true">'+SNAP[snapKey()]+'</div>';return}const g=GEO[GEOK()],ok=g&&Math.abs(g.w-GEOW())<=2&&g.k&&g.k.length;main.innerHTML='<div class="sk" role="status" aria-label="Loading">'+(ok?geoHtml(g.k,"block",g.w):(SKEL[kind]||SKEL.page)())+'</div>'};
const QK="clipQueue",qget=()=>{try{return JSON.parse(localStorage.getItem(QK)||"[]")}catch(e){return[]}};

// ---------- tooltip + map helpers
const tip=document.body.appendChild(Object.assign(document.createElement("div"),{id:"tip"}));
const showTip=(ev,html)=>{tip.innerHTML=html;tip.style.display="block";const w=tip.offsetWidth;tip.style.left=Math.min(innerWidth-w-8,ev.clientX+14)+"px";tip.style.top=(ev.clientY+14)+"px"};
const hideTip=()=>tip.style.display="none";
// "Open in" links for a coordinate: Google Maps, Apple Maps, OpenStreetMap, Waze (external, so they open in the browser)
function mapLinks(lat,lon,name,stop){
  if(lat==null||lon==null)return"";const ll=(+lat).toFixed(6)+","+(+lon).toFixed(6),q=encodeURIComponent(name||ll),sp=stop?' onclick="event.stopPropagation()"':"";
  const L=[["Google Maps","https://www.google.com/maps/search/?api=1&query="+ll],["Apple Maps","https://maps.apple.com/?ll="+ll+"&q="+q],["OpenStreetMap","https://www.openstreetmap.org/?mlat="+(+lat).toFixed(6)+"&mlon="+(+lon).toFixed(6)+"#map=18/"+(+lat).toFixed(6)+"/"+(+lon).toFixed(6)],["Waze","https://waze.com/ul?ll="+ll+"&navigate=yes"]];
  const sh={"Google Maps":"Google","Apple Maps":"Apple","OpenStreetMap":"OSM"};
  return L.map(([t,u])=>`<a class="ml" href="${u}" target="_blank" rel="noopener"${sp}>${stop?(sh[t]||t):t}</a>`).join(" · ");
}
// zoom in / out plus a button that puts the view back (the whole route, every place, or the pin)
// A map reacts to the wheel and to a trackpad pinch only after it has been clicked, and lets go again when the pointer leaves it (so scrolling the page never moves a map)
function newMap(o){const m=new maplibregl.Map(o),c=m.getContainer();m.scrollZoom.disable();c.addEventListener("mousedown",e=>{if(e.button===0)m.scrollZoom.enable()});c.addEventListener("contextmenu",e=>{e.preventDefault();m.scrollZoom.disable()});c.addEventListener("mouseleave",()=>m.scrollZoom.disable());return m}   // a click turns wheel / pinch zoom on, a right-click (or ctrl-click) turns it off
function mapNav(m,reset,title){const nav=new maplibregl.NavigationControl({showCompass:false});m.addControl(nav,"top-right");
  const b=document.createElement("button");b.type="button";b.className="maplibregl-ctrl-icon";b.title=title;b.setAttribute("aria-label",title);
  b.innerHTML='<span style="display:block;text-align:center;font-size:18px;line-height:29px">⤢</span>';b.onclick=reset;nav._container.appendChild(b);return b}
function miniMap(el,lat,lon,col){
  if(lat==null||lon==null){el.outerHTML='<div class="sub">No location.</div>';return}
  if(!window.maplibregl){el.innerHTML='<div class="empty">Map library not loaded (offline?).</div>';return}
  const dark=matchMedia("(prefers-color-scheme: dark)").matches;
  const m=newMap({container:el,style:MAPSTYLE(dark),center:[lon,lat],zoom:14.5,attributionControl:{compact:true}});
  mapNav(m,()=>m.flyTo({center:[lon,lat],zoom:14.5}),"Back to the pin");
  new maplibregl.Marker({color:col||"#3b6cf6"}).setLngLat([lon,lat]).addTo(m);
}
function tile(b,s){return `<div class="tile"><b>${b}</b><span>${s}</span></div>`}
// every progress bar in the app: pct = 0..100, or null while the count is not known yet (slides across); setPbar updates it in place so the width animates smoothly
const pbar=pct=>`<div class="pbar${pct==null?" ind":""}"><i${pct==null?"":` style="width:${Math.max(4,Math.min(100,Math.round(pct)))}%"`}></i></div>`;
const setPbar=(r,pct)=>{const b=$(".pbar",r),i=b&&$("i",b);if(!b||!i)return false;b.classList.toggle("ind",pct==null);i.style.width=pct==null?"":Math.max(4,Math.min(100,Math.round(pct)))+"%";return true};
// Back links: the crumb at the top of a page goes back to the page the user came from (the path is kept per tab in sessionStorage), not to a fixed parent.
// h and label are only the fallback, for a page opened directly. A main-menu click starts a new path; saving or deleting a place replaces the page it was done on.
const NAVK="nav.stack",ROOTS={activity:"Activity",drives:"Drives",driveslist:"Drives",charges:"Charges",parked:"Parked",idles:"Parked",places:"Places",chargers:"Chargers",alerts:"Alerts",software:"Software",battery:"Battery",health:"Health",analytics:"Analytics",teslacam:"TeslaCam",timeline:"Timeline",queue:"Queue"};
let NAV=(()=>{try{return JSON.parse(sessionStorage.getItem(NAVK)||"[]")}catch(e){return[]}})(),NAVREPL=false,NAVRESET=false;
// A Sentry event or a moment opens the page of the drive or park that holds it (the address is replaced): an entry of that kind followed by the page it opened is not a place to go back to
// (it only leads on to the same page). Entries kept in the tab by an older version are cleaned the same way.
const NAVREDIR=h=>/^#\/teslacam\/[^/]+\/(sentry-|at-)/.test(String(h)),NAVWIN=h=>/^#\/teslacam\/auto\/win-/.test(String(h));
NAV=NAV.filter((e,i,a)=>!(e&&NAVREDIR(e.h)&&a[i+1]&&NAVWIN(a[i+1].h)));
const navSeg=h=>String(h).replace(/^#\//,"").split("/"),navPage=h=>navSeg(h).slice(0,2).join("/");
const navLabel=h=>ROOTS[navSeg(h)[0]]||({drive:"Drive",charge:"Charge",place:"Place",idle:"Parked"})[navSeg(h)[0]]||"Back";
function navTrack(){
  const h=location.hash||"#/activity";let L=NAV.length;
  if(L&&NAV[L-1].h!==h){const t=navSeg(NAV[L-1].h).length>1?(document.querySelector("#main h1, main h1")||{}).textContent:"";NAV[L-1].label=(t||"").trim().slice(0,40)||navLabel(NAV[L-1].h)}   // name the page being left
  if(NAVRESET){NAV=[];NAVRESET=false}
  L=NAV.length;
  if(L&&NAV[L-1].h===h){}                                                          // a refresh
  else if(L>1&&NAV[L-2].h===h)NAV.pop();                                           // went back
  else if(L&&(NAVREPL||navPage(NAV[L-1].h)===navPage(h)||/^#\/teslacam\/[^/]+\/(sentry-|at-)/.test(NAV[L-1].h)&&/^#\/teslacam\/auto\/win-/.test(h)))NAV[L-1]={h};            // the same page (another tab of it) or a replacement
  else NAV.push({h});
  NAVREPL=false;
  if(NAV.length>1&&NAV[NAV.length-1].h===NAV[NAV.length-2].h)NAV.pop();
  NAV=NAV.slice(-30);try{sessionStorage.setItem(NAVK,JSON.stringify(NAV))}catch(e){}
}
// Previous / Next on a drive, park or clip page: the neighbours in the list the page was opened from (the Drives list or the TeslaCam page), in the order shown there
function pnBar(extra){const L=(window.NAVLIST&&window.NAVLIST.hs)||[],cur=decodeURIComponent(location.hash||""),i=L.findIndex(h=>{h=decodeURIComponent(h);return cur===h||cur.startsWith(h+"/")}),a=i>0?L[i-1]:null,b=i>=0&&i<L.length-1?L[i+1]:null;
  return a||b||extra?`<div class="bar pn" style="margin:6px 0 10px">${a?`<a class="btn sm" href="${a}">◀ Previous</a>`:""}${b?`<a class="btn sm" href="${b}">Next ▶</a>`:""}${extra||""}</div>`:""}
document.addEventListener("click",e=>{const a=e.target.closest&&e.target.closest(".pn a[href^='#/']");if(a){NAVREPL=true;setTimeout(()=>{NAVREPL=false},800)}},true);      // Previous / Next likewise: the neighbour takes the place of this page in the way back
function crumbs(h,label){let p=NAV.length>1?NAV[NAV.length-2]:null;if(p&&NAVREDIR(p.h)&&NAVWIN(location.hash||""))p=NAV.length>2?NAV[NAV.length-3]:null;if(p&&p.h!==(location.hash||"")){h=p.h;label=esc(p.label||navLabel(p.h))}return `<div class="crumb"><a href="${h}">← ${label}</a></div>`}

// ---------- stacked charts on one shared axis (charge pages)
function stack(host,t,panels,xfmt){
  const W=900,L=52,R=12,H=96,G=24,n=t.length;if(n<2){host.innerHTML='<div class="sub">No telemetry for this one.</div>';return}
  const t0=t[0],t1=t[n-1]||1,X=v=>L+(v-t0)/(t1-t0)*(W-L-R);let h="",y=0;
  const ps=panels.filter(p=>p.vals.some(v=>v!=null));
  ps.forEach((p,pi)=>{const v=p.vals.filter(x=>x!=null),lo=Math.min(...v,p.min!=null?p.min:Infinity),hi=Math.max(...v,p.max!=null?p.max:-Infinity),sp=(hi-lo)||1,Y=q=>y+H-(q-lo)/sp*(H-8)-4;
    let d="";p.vals.forEach((q,i)=>{if(q!=null)d+=(d&&p.vals[i-1]!=null?"L":"M")+X(t[i]).toFixed(1)+","+Y(q).toFixed(1)});
    p.Y=Y;p.y=y;
    h+=`<g><text x="${L-6}" y="${y+10}" text-anchor="end">${n0(hi,hi<20?1:0)}</text><text x="${L-6}" y="${y+H-2}" text-anchor="end">${n0(lo,lo<20?1:0)}</text>
     <line class="grid" x1="${L}" x2="${W-R}" y1="${y+H}" y2="${y+H}"/><path d="${d}" fill="none" stroke="${p.col}" stroke-width="2" stroke-linejoin="round"/>
     <text x="${L+4}" y="${y+12}" style="fill:${p.col};font-weight:600">${p.name} <tspan style="fill:var(--mut);font-weight:400">${p.unit}</tspan></text></g>`;y+=H+G});
  const ticks=5;let ax="";for(let i=0;i<=ticks;i++){const v=t0+(t1-t0)*i/ticks;ax+=`<text x="${X(v)}" y="${y+4}" text-anchor="middle">${xfmt(v)}</text>`}
  host.innerHTML=`<svg viewBox="0 0 ${W} ${y+14}" style="width:100%;height:auto;display:block">${h}${ax}<line class="cl" id="cur" y1="0" y2="${y-G}" style="display:none"/></svg>`;
  const svg=$("svg",host),cur=$("#cur",host);
  svg.onmousemove=ev=>{const r=svg.getBoundingClientRect(),x=(ev.clientX-r.left)/r.width*W;if(x<L||x>W-R){svg.onmouseleave();return}
    const tv=t0+(x-L)/(W-L-R)*(t1-t0);let i=0,b=1e18;t.forEach((q,k)=>{const d=Math.abs(q-tv);if(d<b){b=d;i=k}});
    cur.setAttribute("x1",X(t[i]));cur.setAttribute("x2",X(t[i]));cur.style.display="";
    showTip(ev,`<b>${xfmt(t[i])}</b><br>`+ps.map(p=>`<span style="color:${p.col}">●</span> ${p.name}: ${p.vals[i]==null?"–":n0(p.vals[i],p.dec==null?1:p.dec)+" "+p.unit}`).join("<br>"))};
  svg.onmouseleave=()=>{cur.style.display="none";hideTip()};
}

// ---------- Activity
const AF={drive:true,repark:false,charge:true,idle:true,q:"",days:30,r:{p:"all"}};
async function pageActivity(){
  loading("act");const act=await api("activity");
  const draw=()=>{
    const q=AF.q.toLowerCase(),rows=act.filter(x=>AF[x.k==="drive"&&x.repark?"repark":x.k]&&inRange(x,AF.r)&&(!q||(driveTitle(x)+place(x)+(x.addr||"")).toLowerCase().includes(q)));
    const byDay=new Map();rows.forEach(x=>{if(!byDay.has(x.day))byDay.set(x.day,[]);byDay.get(x.day).push(x)});
    const days=[...byDay.keys()].slice(0,AF.days);let h="";
    days.forEach(d=>{const xs=byDay.get(d),km=xs.filter(x=>x.k==="drive").reduce((a,x)=>a+(x.km||0),0),used=xs.filter(x=>x.k==="drive").reduce((a,x)=>a+(x.kwh||0),0),add=xs.filter(x=>x.k==="charge").reduce((a,x)=>a+(x.kwh||0),0);
      h+=`<div class="day">${dayName(d)}<small>${km?n0(km,1)+" km · "+n0(used,1)+" kWh used":""}${add?(km?" · ":"")+"+"+n0(add,1)+" kWh charged":""}</small></div>`;
      xs.sort((a,b)=>b.t0-a.t0).forEach(x=>h+=actRow(x))});
    $("#list").innerHTML=h||'<div class="empty">Nothing matches.</div>';
    $("#more").hidden=days.length>=byDay.size;
  };
  main.innerHTML=`<h1>Activity</h1><div class="sub">${act.length.toLocaleString()} drives, charges and parked periods, newest first.</div>
   <div class="bar"><span id="rg"></span><button class="chip ${AF.drive?"on":""}" data-k="drive">Drives</button><button class="chip ${AF.charge?"on":""}" data-k="charge">Charges</button><button class="chip ${AF.idle?"on":""}" data-k="idle">Parked</button><button class="chip ${AF.repark?"on":""}" data-k="repark" title="Drives under ${REPM()}, or a short move that ends at the address it started from: the car was only moved a little">Re-parks</button>
   <input type="search" id="q" placeholder="Search a place…" value="${esc(AF.q)}"></div><div id="list"></div><div class="bar"><button class="btn" id="more">Show 30 more days</button></div>`;
  $$(".chip").forEach(c=>c.onclick=()=>{AF[c.dataset.k]=!AF[c.dataset.k];c.classList.toggle("on");draw()});
  rangePicker($("#rg"),AF.r,daysOf(act),()=>{AF.days=30;draw()});$("#q").oninput=e=>{AF.q=e.target.value;draw()};$("#more").onclick=()=>{AF.days+=30;draw()};draw();
}
function actRow(x){
  if(x.k==="drive"&&x.repark)return `<a class="row" href="#/drive/${x.id}" style="opacity:.75"><span class="t">${x.hm}</span><span class="k drive"></span><div style="min-width:0"><div class="ti">Car moved a few metres</div><div class="st">${esc(x.to||x.frm||"")} · ${dur(x.min)}</div></div><div class="nums"><span>${n0(x.km*1000)}<small>m</small></span></div></a>`;
  const end=addMin(x.hm,x.min),alb=x.al?` · ⚠ ${x.al} alert${x.al>1?"s":""}`:"",href=x.k==="drive"?"#/drive/"+x.id:x.k==="charge"?"#/charge/"+x.id:"#/parked/"+x.id;
  let ti,st,nums;
  if(x.k==="drive"){ti=driveTitle(x);st=`${dur(x.min)} · ${EF(x.whkm)} ${EFU()} · ${n0(x.b0)}→${n0(x.b1)}%${x.saved?" · "+x.saved+" saved clip":""}${x.foot?" · dashcam "+x.foot+"%":""}${alb}`;nums=`<span>${n0(x.km,1)}<small>km</small></span><span>${n0(x.kwh,1)}<small>kWh used</small></span>`}
  else if(x.k==="charge"){ti=place(x);st=`${dur(x.min)} · ${n0(x.b0)}→${n0(x.b1)}% · ${x.kind==="supercharger"?"Supercharger":x.kind==="dc"?"DC fast":"AC"}${x.parts&&x.parts.length>1?" · "+x.parts.length+" parts":""}${alb}`;nums=`<span>+${n0(x.kwh,1)}<small>kWh</small></span><span>${money(x.cost)}<small>cost</small></span>`}
  else{ti="Parked · "+place(x);st=`${dur(x.min)} · ${n0(x.b0)}→${n0(x.b1)}%${x.sentry>0.01?" · Sentry "+Math.round(x.sentry*100)+"%":""}${x.climate>0.01?" · Climate "+Math.round(x.climate*100)+"%":""}${alb}`;nums=`<span>${n0(x.kwh,2)}<small>kWh used</small></span>`}
  return `<a class="row ${x.k==="idle"?"faded":""}" ${href?`href="${href}"`:""} ${x.k==="drive"&&!x.page?'title="No dashcam / deep-dive page for this drive - shows the summary"':""}><span class="t">${x.hm} – ${end}</span><span class="k ${x.k}"></span><div style="min-width:0"><div class="ti">${esc(ti)}</div><div class="st">${esc(st)}</div></div><div class="nums">${nums}</div></a>`;
}

// ---------- generic sortable table
function table(host,cols,rows,onRow,def,dir0){
  let sk=def||cols[0].k,dir=dir0||-1;
  const cmp=(x,y)=>typeof x==="string"&&typeof y==="string"?x.localeCompare(y):x<y?-1:x>y?1:0,byDay=sk0=>sk0==="t0"&&rows.length&&rows[0].day!==undefined;
  const draw=()=>{const ordered=sk==="t0"&&rows.length&&rows[0].day!==undefined,rs=rows.filter(r=>r.k!=="charge"||sk==="t0").sort((a,b)=>{if(ordered)return ordCmp(a,b);const x=a[sk],y=b[sk];if(x==null||y==null)return (x==null)-(y==null);return dir*cmp(x,y)});
    host.innerHTML=`<table><thead><tr>${cols.map(c=>`<th class="${c.l?"l":""}" data-k="${c.k}">${c.t}${sk===c.k&&!ordered?(dir<0?" ▾":" ▴"):""}</th>`).join("")}</tr></thead><tbody>${rs.slice(0,500).map((r,i)=>`<tr data-i="${rows.indexOf(r)}" ${r.k==="charge"?'class="chline"':""}>${cols.map(c=>`<td class="${c.l?"l":""}">${r.k==="charge"?(c.c?c.c(r):""):c.f?c.f(r):esc(r[c.k])}</td>`).join("")}</tr>`).join("")}</tbody></table>${rs.length>500?`<div class="sub" style="padding:8px">Showing the first 500 of ${rs.length}. Narrow the filter.</div>`:""}`;
    $$("th",host).forEach(th=>th.onclick=()=>{if(sk===th.dataset.k)dir=-dir;else{sk=th.dataset.k;dir=-1}draw()});
    $$("tbody tr",host).forEach(tr=>tr.onclick=ev=>{if(ev.target.closest("a"))return;onRow(rows[+tr.dataset.i])})};
  draw();
}
// ---------- date range, like Tessie: presets and a calendar. Days are local days (what is shown); the order everywhere is UTC (t0), which never repeats or skips.
const ymd=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const addDays=(d,n)=>{const r=new Date(d);r.setDate(r.getDate()+n);return r};
const PRESETS=[["today","Today"],["yday","Yesterday"],["7","Last 7 days"],["30","Last 30 days"],["year","This year"],["lastyear","Last year"],["all","All time"]];
function rangeOf(st){const t=new Date(),T=ymd(t),y=t.getFullYear();
  switch(st.p){case"today":return[T,T];case"yday":{const d=ymd(addDays(t,-1));return[d,d]}case"7":return[ymd(addDays(t,-6)),T];case"30":return[ymd(addDays(t,-29)),T];
    case"year":return[y+"-01-01",T];case"lastyear":return[(y-1)+"-01-01",(y-1)+"-12-31"];case"custom":return[st.a,st.b||st.a];default:return null}}
const inRange=(x,st)=>{const r=rangeOf(st);return !r||(x.day>=r[0]&&x.day<=r[1])};
const rangeLabel=st=>{if(st.p==="custom"){const[a,b]=rangeOf(st);return a===b?dayName(a):dayName(a)+" – "+dayName(b)}return(PRESETS.find(p=>p[0]===st.p)||[0,"All time"])[1]};
const daysOf=rows=>{const s=new Set();rows.forEach(x=>s.add(x.day));return s};
// an item that runs over several days (a park of four days) belongs to every one of them, not only the day it starts or ends on
const spanOf=v=>{const a=v.start.slice(0,10),e=(v.end||v.start).slice(0,10);return[a,e>=a?e:a]};
const inSpan=(v,st)=>{const r=rangeOf(st);if(!r)return true;const[a,e]=spanOf(v);return a<=r[1]&&e>=r[0]};
const spanDays=items=>{const s=new Set();items.forEach(v=>{const[a,e]=spanOf(v);for(let n=0,d=a;d<=e&&n<400;n++){s.add(d);d=new Date(Date.parse(d+"T00:00:00Z")+864e5).toISOString().slice(0,10)}});return s};
function rangePicker(host,st,days,onChange){
  let open=false,ym=null,pend=null;
  const first=()=>{const r=rangeOf(st);return r?r[1]:ymd(new Date())};
  const draw=()=>{
    host.innerHTML=`<span class="rngw"><button class="btn rng" type="button">▦ ${esc(rangeLabel(st))} ▾</button>${open?`<div class="rpop"><div class="rpre">${PRESETS.map(([k,t])=>`<button type="button" class="${st.p===k?"on":""}" data-p="${k}">${t}</button>`).join("")}</div><div class="rcal"></div></div>`:""}</span>`;
    $(".rng",host).onclick=e=>{e.stopPropagation();open=!open;if(open){ym=ym||first().slice(0,7)}pend=null;draw()};
    if(!open)return;
    $$(".rpre button",host).forEach(b=>b.onclick=e=>{e.stopPropagation();st.p=b.dataset.p;open=false;pend=null;draw();onChange()});
    const [Y,M]=ym.split("-").map(Number),f=new Date(Y,M-1,1),lead=(f.getDay()+6)%7,dim=new Date(Y,M,0).getDate(),r=pend?[pend,pend]:rangeOf(st),T=ymd(new Date());
    let g="";for(let i=0;i<lead;i++)g+="<i></i>";
    for(let d=1;d<=dim;d++){const k=Y+"-"+String(M).padStart(2,"0")+"-"+String(d).padStart(2,"0"),c=[days.has(k)?"has":"",r&&k>=r[0]&&k<=r[1]?"in":"",r&&(k===r[0]||k===r[1])?"sel":"",k===T?"today":"",k>T?"fut":""].join(" ");g+=`<button type="button" class="${c}" data-d="${k}">${d}</button>`}
    $(".rcal",host).innerHTML=`<div class="rhd"><button type="button" data-m="-1">‹</button><b>${MON[M-1]} ${Y}</b><button type="button" data-m="1">›</button></div><div class="rdw"><i>M</i><i>T</i><i>W</i><i>T</i><i>F</i><i>S</i><i>S</i></div><div class="rgd">${g}</div><div class="sub" style="margin-top:6px">${pend?"Pick the last day (or the same day again).":"Pick a day, or a first and last day."} Days with records are bold.</div>`;
    $$(".rhd button",host).forEach(b=>b.onclick=e=>{e.stopPropagation();const d=new Date(Y,M-1+ +b.dataset.m,1);ym=ymd(d).slice(0,7);draw()});
    $$(".rgd button",host).forEach(b=>b.onclick=e=>{e.stopPropagation();const k=b.dataset.d;
      if(!pend){pend=k;draw();return}
      st.p="custom";st.a=pend<k?pend:k;st.b=pend<k?k:pend;pend=null;open=false;draw();onChange()});
  };
  if(!rangePicker.bound){rangePicker.bound=true;document.addEventListener("click",e=>{if(!e.target.closest(".rngw"))document.dispatchEvent(new CustomEvent("rngclose"))});}
  const close=()=>{if(!document.body.contains(host)){document.removeEventListener("rngclose",close);return}if(open){open=false;pend=null;draw()}};
  document.addEventListener("rngclose",close);
  draw();
}

// the date bar over a list: ‹ day or range ▾ › . The arrows step one day to the next day that has something, or a range by its own length; today is the start, and a choice made here is kept for the page (a kept "today" is whatever today is when the page opens)
// The order of the days (calendar + arrow) and of the times inside a day (clock + arrow): one setting for every window with a date bar (Drives, Charges, Parked, TeslaCam), remembered. The arrow points down for newest first.
const ARW=d=>`<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d?'<path d="M6 2v8M2.5 6.5 6 10l3.5-3.5"/>':'<path d="M6 10V2M2.5 5.5 6 2l3.5 3.5"/>'}</svg>`;
const ORD={_d:null,_r:null,
  get dayDesc(){if(this._d===null){const v=lsGet("ord.days",null);this._d=v==null?cfg("teslacam.days_newest_first")!==false:v==="1"}return this._d},set dayDesc(x){this._d=!!x;lsSet("ord.days",x?"1":"0")},
  get rowDesc(){if(this._r===null){const v=lsGet("ord.rows",null);this._r=v==null?cfg("teslacam.rows_newest_first")===true:v==="1"}return this._r},set rowDesc(x){this._r=!!x;lsSet("ord.rows",x?"1":"0")}};
// a table that is not grouped by day (Charges) has ONE sort, the date and the time together: newest first or oldest first
const ordOne=()=>`<span class="rsort"><button class="chip fsort" type="button" data-ord="days" aria-label="Order by date and time" title="Sorted by date and time: ${ORD.dayDesc?"newest first":"oldest first"} (click to change)">${calSvg}${ARW(ORD.dayDesc)}</button></span>`,
  ordFlat=(a,b)=>(ORD.dayDesc?-1:1)*((a.t0||0)-(b.t0||0));
const ordBtns=()=>`<span class="rsort"><button class="chip fsort" type="button" data-ord="days" aria-label="Order of the days" title="The order of the days: ${ORD.dayDesc?"newest first":"oldest first"} (click to change)">${calSvg}${ARW(ORD.dayDesc)}</button><button class="chip fsort" type="button" data-ord="rows" aria-label="Order of the times inside a day" title="The order of the times inside a day: ${ORD.rowDesc?"newest first":"oldest first"} (click to change)">${clkSvg}${ARW(ORD.rowDesc)}</button></span>`;
// rows of a flat table (a day and a "HH:MM"), in that order of days and of times
const ordCmp=(a,b)=>{if(a.day!==b.day)return (ORD.dayDesc?-1:1)*(a.day<b.day?-1:1);const x=a.hm||"",y=b.hm||"";if(x!==y)return (ORD.rowDesc?-1:1)*(x<y?-1:1);return (ORD.rowDesc?-1:1)*((a.t0||0)-(b.t0||0))};
function rangeBar(host,key,st,days,onChange,flat){
  const K="rng:"+key,sorted=[...days].sort(),lo=sorted[0],hi=sorted[sorted.length-1],T=()=>ymd(new Date());
  if(!st._r){st._r=1;let k=null;try{k=JSON.parse(localStorage.getItem(K)||"null")}catch(e){}
    if(k&&k.p){st.p=k.p;st.a=k.a;st.b=k.b}else{st.p="today";st.a=st.b=undefined}}
  const save=()=>{try{localStorage.setItem(K,JSON.stringify({p:st.p,a:st.a,b:st.b}))}catch(e){}};
  const shift=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*864e5).toISOString().slice(0,10),
    span=r=>Math.round((Date.parse(r[1]+"T00:00:00Z")-Date.parse(r[0]+"T00:00:00Z"))/864e5)+1;
  const can=dir=>{const r=rangeOf(st);if(!r||!sorted.length)return false;return dir<0?r[0]>lo:r[1]<hi};
  const step=dir=>{const r=rangeOf(st);if(!r||!can(dir))return;const n=span(r);let a,b;
    if(n===1){const o=dir<0?sorted.filter(d=>d<r[0]).pop():sorted.find(d=>d>r[1]);if(!o)return;a=b=o}else{a=shift(r[0],dir*n);b=shift(r[1],dir*n)}
    if(a===b&&a===T()){st.p="today"}else{st.p="custom";st.a=a;st.b=b}
    save();paint();onChange()};
  const paint=()=>{host.innerHTML='<span class="rnav"><button class="chip" type="button" data-n="-1" aria-label="Earlier" title="Earlier">‹</button><span class="rpk"></span><button class="chip" type="button" data-n="1" aria-label="Later" title="Later">›</button></span>'+(flat?ordOne():ordBtns());
    rangePicker($(".rpk",host),st,days,()=>{save();paint();onChange()});
    $$("[data-n]",host).forEach(b=>{const d=+b.dataset.n;b.disabled=!can(d);b.onclick=()=>step(d)});
    $$("[data-ord]",host).forEach(b=>b.onclick=()=>{if(b.dataset.ord==="days")ORD.dayDesc=!ORD.dayDesc;else ORD.rowDesc=!ORD.rowDesc;paint();onChange()})};
  // ← and → do the same, unless typing, playing a video or choosing from a list
  const onKey=e=>{if(!document.body.contains(host)){document.removeEventListener("keydown",onKey);return}
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||(e.key!=="ArrowLeft"&&e.key!=="ArrowRight"))return;const t=e.target;if(t&&t.closest&&t.closest("input,select,textarea,video,[contenteditable]"))return;
    if($(".rpop"))return;const b=$$("[data-n]",host)[e.key==="ArrowLeft"?0:1];if(b&&!b.disabled){e.preventDefault();b.click()}};
  document.addEventListener("keydown",onKey);
  paint()}

// UTC is the clock everywhere; the local clock is only for showing. lo = seconds the local clock is ahead of UTC (the server sends it with a drive).
const lclock=(u,lo)=>new Date((u+lo)*1000).toISOString().substr(11,8);
const localISO=ms=>{const t=new Date(ms),z=n=>String(n).padStart(2,"0");return `${t.getFullYear()}-${z(t.getMonth()+1)}-${z(t.getDate())}T${z(t.getHours())}:${z(t.getMinutes())}:${z(t.getSeconds())}`};
// fit an embedded generated page to its content (and keep it fitted while it changes)
function fitFrame(fr,onDoc){fr.onload=()=>{try{const doc=fr.contentDocument;if(onDoc)onDoc(doc);const fit=()=>{fr.style.height=(doc.documentElement.scrollHeight+20)+"px"};fit();new ResizeObserver(fit).observe(doc.body)}catch(e){}}}
// hide a heading and the cards that follow it, up to the next heading
function hideSection(doc,title){$$(".wrap > h2",doc).forEach(h=>{if(h.textContent.startsWith(title)){let n=h;n.style.display="none";n=n.nextElementSibling;while(n&&n.tagName!=="H2"&&!n.classList.contains("sub")){n.style.display="none";n=n.nextElementSibling}}})}
// ---------- the manual review of one drive (lib/app_drive_review.py): FSD interventions, accelerator pressed while FSD is on, speed changes while FSD is on
let RVAPI=null,RVOV=null;      // set by teslaDriveBody: what the review viewer may do to the page (cursor, video, chart)
async function driveReviewPanel(host,stamp,lo,onResult){
  // an event's t is on the drive page's clock (Tessie's file, app.timezone) read as UTC seconds; it is SHOWN on the clock the drives list shows the drive on (lo)
  const hm=t=>{const po=S&&S.result&&S.result.poff!=null?S.result.poff:null;return lclock(po==null?t:t-po,lo==null?(po||0):lo)};
  const mem=()=>{try{return JSON.parse(localStorage.getItem("drv.rev")||"{}")}catch(e){return{}}},save=o=>{try{localStorage.setItem("drv.rev",JSON.stringify(o))}catch(e){}};
  let S=null,timer=null;
  const live=()=>document.body.contains(host)&&location.hash.indexOf(encodeURIComponent(stamp))>=0;
  const get=async()=>{S=await (await fetch("/api/drivereview?id="+encodeURIComponent(stamp))).json()};
  const post=async b=>{S=await (await fetch("/api/drivereview",{method:"POST",body:JSON.stringify(Object.assign({id:stamp},b))})).json();bust("drivereview/all")};
  // ---- the events, one at a time under the map: tabs by kind, Back / Next, the stills of the event as clickable cells that light up the map, the chart and the video
  let tab="all",ei=0,si=0,hv=null,vkey="",tries=0,MC=null,OV=null,lb=false;
  const KCOL={intervention:"#dc2626",accelerator:"#f59e0b",speed:"#2563eb"},KNAME={intervention:"FSD interventions",accelerator:"Accelerator pressed",speed:"Speed changes"};
  // road signs by kind (colour of the sign): what a sign is, and how a chip for it looks
  const SCAT={speed:["Speed limit","#dc2626"],regulatory:["Regulatory","#b91c1c"],traffic:["Traffic in our lane","#7c3aed"],warning:["Warning","#ca8a04"],roadwork:["Road work","#ea580c"],info:["Information","#2563eb"],directional:["Directional","#16a34a"],safety:["Safety","#0891b2"],school:["School zone","#84cc16"]};
  const sgCat=x=>SCAT[x.cat||"speed"]||SCAT.speed;
  // the lanes under the strip of an event (as in the old flip review): which lane a kind of sign goes in, and its colour
  const LANES=[["Limit","#b91c1c"],["Warn","#d4a72c"],["Blue","#2f5fbf"],["Green","#3f9d5f"],["White","#f4f4f5"],["Traffic","#7c3aed"]];
  const LANE_OF={speed:0,warning:1,roadwork:1,info:2,safety:2,directional:3,regulatory:4,traffic:5,school:3};
  const sgTitle=x=>`${sgCat(x)[0]} sign, seen ${x.n} time(s)${x.conf>0?", "+x.conf+"% sure of the reading":""}`+(x.anom?" · the car was doing "+n0(x.car)+" km/h: probably an exit or side road, not this road":"")+(x.osm!=null?" · the map says "+x.osm+(x.map?" on "+x.map:""):"")+(x.conflict?" · differs from the map":"")+(x.temp?(x.cat==="roadwork"?" · temporary road works":" · probably a temporary limit (road works nearby)"):"");
  const sgChip=x=>`<span class="sgn" style="border-left:4px solid ${sgCat(x)[1]};${x.anom?"opacity:.55;border-style:dashed;":""}" title="${esc(sgTitle(x))}">${x.f?`<img src="/review/${encodeURIComponent(x.f)}" alt="">`:""}<b>${esc(x.text||sgCat(x)[0])}</b> <span class="sub">${x.cat&&x.cat!=="speed"&&x.text?sgCat(x)[0]+" · ":""}${hm(x.t)}${x.anom?" · exit / side road?":""}${x.conflict?` · <span class="sgw">map ${x.osm}</span>`:x.osm!=null&&(x.cat||"speed")==="speed"?" · map agrees":""}${x.temp?' · <span class="sgw">temporary</span>':""}</span></span>`;
  // the badges on a thumbnail, as on the old flip review: a speed limit as its red ring, the other kinds as a small coloured sign, traffic in our lane as a car
  const GLY={info:"i",safety:"i",school:"S",directional:"➜",warning:"!",roadwork:"!",regulatory:"",traffic:"🚗"};
  const badges=(e,k)=>{const r=e.shots[k],h=Math.max(.6,(e.shots.length>1?(e.shots[e.shots.length-1]-e.shots[0])/(e.shots.length-1):1)/2+.05);
    const L=(e.signs||[]).filter(g=>{const a=(g.t0!=null?g.t0:g.t)-e.t,b=(g.t1!=null?g.t1:g.t)-e.t;return r>=a-h&&r<=b+h});
    return L.length?`<span class="rvb">${L.map(g=>(g.cat||"speed")==="speed"?`<i class="bsp${g.temp||g.conflict?" w":""}" title="${esc(sgTitle(g))}">${esc(g.text||"")}</i>`:`<i class="bk" style="background:${sgCat(g)[1]}${g.cat==="regulatory"?";border:2px solid #b91c1c;background:#fff;color:#b91c1c":""}" title="${esc(sgTitle(g))}">${GLY[g.cat]||""}</i>`).join("")}</span>`:""};
  const sgSum=L=>{const c={};L.forEach(x=>{const k=x.cat||"speed";c[k]=(c[k]||0)+1});return Object.keys(c).map(k=>c[k]+" "+(SCAT[k]||SCAT.speed)[0].toLowerCase()).join(", ")};
  const vwEl=()=>document.getElementById("drevw"),curRes=()=>S&&S.result&&S.result.events?S.result:null;
  // the speed filter (kept in this browser): a speed change matches when it went from `sf` to `st` km/h (either may be blank = any), either way round when `sb`
  const spf=()=>{const m=mem();return{f:m.sf==null||m.sf===""?null:+m.sf,t:m.st==null||m.st===""?null:+m.st,both:m.sb!==false,tol:m.sx>0?+m.sx:(+cfg("review.speed_tol_kmh")||6)}};
  const spOk=e=>{if(e.kind!=="speed")return true;const q=spf();if(q.f==null&&q.t==null)return true;const tol=q.tol,
    ok=(a,b)=>(q.f==null||Math.abs(a-q.f)<=tol)&&(q.t==null||Math.abs(b-q.t)<=tol),back=(a,b)=>(q.t==null||Math.abs(a-q.t)<=tol)&&(q.f==null||Math.abs(b-q.f)<=tol);
    return ok(e.v,e.v1)||(q.both&&back(e.v,e.v1))};
  const evs=()=>{const R=curRes();return R?R.events.filter(spOk):[]};
  const list=()=>{if(!curRes())return[];return(tab==="all"?evs():evs().filter(e=>e.kind===tab)).slice().sort((a,b)=>a.t-b.t)};        // in the order of the drive        // in the order of the drive
  const geo=e=>e&&e.tile&&e.shots&&e.shots.length&&(e.pics&&e.pics.length||e.sheet)?e.tile:null;      // new reviews: one kept still per second (e.pics); older ones: a contact sheet
  const base=e=>(e.utc!=null?e.utc:e.t)-(RVAPI?RVAPI.t0():0),ea=e=>Math.round(base(e)),eb=e=>Math.round(base(e)+(e.t1-e.t));        // second of the drive (UTC both)
  const stillI=(e,k)=>Math.round(base(e)+e.shots[k]);
  const k0=e=>{let b=0;e.shots.forEach((x,k)=>{if(Math.abs(x)<Math.abs(e.shots[b]))b=k});return b};
  const sprite=(e,k)=>{const g=e.tile;
    if(e.pics&&e.pics[k])return `background-image:url(/still/${e.pics[k][0]}/${e.pics[k][1]}.jpg);background-size:cover;background-position:center;aspect-ratio:${g.w}/${g.h}`;
    const rows=Math.ceil(e.shots.length/g.cols),c=k%g.cols,r=Math.floor(k/g.cols);
    return `background-image:url(/revev/${encodeURIComponent(S.result.stamp)}/${encodeURIComponent(e.sheet)});background-size:${g.cols*100}% ${rows*100}%;background-position:${g.cols>1?c/(g.cols-1)*100:0}% ${rows>1?r/(rows-1)*100:0}%;aspect-ratio:${g.w}/${g.h}`};
  const big=(e,k)=>{const g=e.tile;if(e.hi&&e.hi[k])return `background-image:url(/revev/${encodeURIComponent(S.result.stamp)}/${encodeURIComponent(e.hi[k])});background-size:contain;background-repeat:no-repeat;background-position:center;aspect-ratio:${g.w}/${g.h}`;return sprite(e,k)};        // the big picture (full-size frame, kept small enough) while it was kept, else the small still
  const desc=e=>{
    const gm=e.la!=null?` · <a target="_blank" rel="noopener" href="https://www.google.com/maps/@${e.la},${e.lo},19z">map</a>`:"";
    let h="",tags="";
    if(e.kind==="intervention"){
      h=`${esc(e.from_mode)} → <b>${esc(e.to_mode)}</b> at ${n0(e.v)} km/h`;
      tags=(e.flags||[]).map(f=>`<span class="pill warn">${f==="brake"?"braking":f==="steering"?"steering":"accelerator"}</span>`).join(" ")+(e.at_stop?' <span class="pill" title="Stopped: the end of the FSD part of the trip, not an intervention on the road">stopped</span>':"")
        +(!(e.flags||[]).length&&!e.at_stop?' <span class="pill" title="No brake, steering or accelerator around it: a stalk, button or the car itself">no pedal / wheel input</span>':"");
      h+=`<div class="sub">${e.off_s==null?"FSD did not come back":"FSD was off for "+n0(e.off_s)+" s"} · it had been on for ${e.fsd_before_s>=120?dur(Math.round(e.fsd_before_s/60)):n0(e.fsd_before_s)+" s"}</div>`;
    }else if(e.kind==="accelerator"){
      h=`Accelerator held <b>${n0(e.dur_s)} s</b> · peak ${n0(e.peak)}% · ${n0(e.v)} → ${n0(e.v1)} km/h`;
      tags=e.ended_in_off?'<span class="pill warn">FSD switched off right after</span>':"";
    }else{
      h=`<b>${n0(e.v)} → ${n0(e.v1)} km/h</b> in ${n0(e.dur_s)} s`;
      tags=e.pressed?'<span class="pill warn">accelerator pressed during it</span>':'<span class="pill ok">no pedal input</span>';
    }
    return{h,tags,gm};
  };
  const info=(e,k)=>{if(!RVAPI||!geo(e))return"";const s=RVAPI.series(),i=stillI(e,k),rel=e.shots[k];
    return `${RVAPI.clk(i)} · ${rel?(rel>0?"+":"")+n0(rel)+" s":"the moment"}${s.v[i]!=null?" · "+n0(s.v[i])+" km/h":""}${s.accel[i]?" · accelerator "+n0(s.accel[i])+"%":""}${s.br[i]?" · braking":""}${APN[s.ap[i]]?" · "+APN[s.ap[i]]:" · manual"}`};
  // the strip across the drive: where the events of this tab are; click one to go to it
  const ovDraw=()=>{const cv=$("#rvo"),R=curRes(),L=list();if(!cv||!R)return;const dpr=devicePixelRatio||1,W=cv.clientWidth,H=cv.clientHeight;if(!W)return;cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
    const c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);const st=getComputedStyle(document.documentElement),css=n=>st.getPropertyValue(n).trim()||"#888";
    const t0=R.t0!=null?R.t0:Math.min(...R.events.map(e=>e.t)),t1=Math.max(R.t1!=null?R.t1:t0+1,t0+1),X=t=>8+(W-16)*(t-t0)/(t1-t0);
    c.strokeStyle=css("--line");c.lineWidth=3;c.lineCap="round";c.beginPath();c.moveTo(8,H/2);c.lineTo(W-8,H/2);c.stroke();
    if(RVAPI&&RVAPI.saved){const po=R.poff||0;c.strokeStyle="#9333ea";c.lineWidth=6;RVAPI.saved().forEach(([u0,u1])=>{const x0=X(Math.max(t0,u0+po)),x1=X(Math.min(t1,u1+po));if(x1>x0){c.beginPath();c.moveTo(x0,H/2);c.lineTo(Math.max(x1,x0+2),H/2);c.stroke()}})}     // where saved footage exists
    OV=L.map((e,k)=>({k,x:X(e.t)}));
    L.forEach((e,k)=>{const x=X(e.t),on=k===ei;c.fillStyle=KCOL[e.kind];c.beginPath();c.arc(x,H/2,on?7:4,0,7);c.fill();if(on){c.strokeStyle=css("--ink")||"#000";c.lineWidth=2;c.beginPath();c.arc(x,H/2,10,0,7);c.stroke()}})};
  RVOV=ovDraw;
  // the strip of this event: speed, FSD, accelerator, the signs, a tick for every still (the picked one bold)
  const miniDraw=()=>{const m=MC;if(!m||!RVAPI)return;const cv=m.cv,e=m.e,s=RVAPI.series(),dpr=devicePixelRatio||1,W=cv.clientWidth,H=cv.clientHeight;if(!W||!H)return;
    if(cv.width!==Math.round(W*dpr)||cv.height!==Math.round(H*dpr)){cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr)}
    const c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
    const st=getComputedStyle(document.documentElement),css=n=>st.getPropertyValue(n).trim()||"#888",ink=css("--mut"),line=css("--line"),acc=css("--acc"),ok=css("--charge"),bad=css("--bad");
    const LB=0,a=m.a,b=m.b,L=44,R=8,T=14,B=18+LB,X=i=>L+(W-L-R)*(i-a)/Math.max(1,b-a),i0=Math.max(0,Math.floor(a)),i1=Math.min(s.v.length-1,Math.ceil(b)),sw=Math.max(1,X(i0+1)-X(i0));
    // the speed zones of this section: each speed sign's limit from where it was seen to the next sign (a sign for an exit or side road is left out)
    const zs=(e.signs||[]).filter(g=>(g.cat||"speed")==="speed"&&!g.anom&&/^\d+/.test(g.text||"")).map(g=>({v:+String(g.text).match(/^\d+/)[0],i:base(e)+(g.t0!=null?g.t0:g.t)-e.t})).sort((p,q)=>p.i-q.i);
    let vm=40;for(let i=i0;i<=i1;i++)if(s.v[i]!=null&&s.v[i]>vm)vm=s.v[i];zs.forEach(z=>{if(z.v>vm)vm=z.v});vm=Math.ceil(vm/20)*20;const Y=v=>T+(H-T-B)*(1-v/vm);
    c.fillStyle=KCOL[e.kind];c.globalAlpha=.14;c.fillRect(X(ea(e)),T,Math.max(3,X(eb(e))-X(ea(e))),H-T-B);c.globalAlpha=1;
    c.font="11px system-ui";c.fillStyle=ink;c.strokeStyle=line;c.lineWidth=1;c.beginPath();c.moveTo(L,Y(0));c.lineTo(W-R,Y(0));c.stroke();c.fillText("0",3,Y(0)+4);c.fillText(vm,3,Y(vm)+4);
    zs.forEach((z,k)=>{const x0=X(Math.max(a,z.i)),x1=X(k<zs.length-1?Math.min(b,zs[k+1].i):b);if(x1<=L||x0>=W-R||x1<=x0)return;c.strokeStyle="#b91c1c";c.lineWidth=1.5;c.setLineDash([5,3]);c.beginPath();c.moveTo(x0,Y(z.v));c.lineTo(x1,Y(z.v));c.stroke();c.setLineDash([]);
      c.fillStyle="#b91c1c";c.font="bold 10px system-ui";c.fillText(z.v+" km/h",x0+3,Y(z.v)-3);c.font="11px system-ui";c.fillStyle=ink});
    for(let i=i0;i<=i1;i++){if(s.v[i]==null)continue;const q=s.ap[i];c.fillStyle=apCol(q>0&&q<4?APN[q]:"Manual");c.fillRect(X(i),1,sw,7)}
    c.fillStyle=ok;c.globalAlpha=.4;for(let i=i0;i<=i1;i++)if(s.accel[i]){const h=(H-T-B)*.4*Math.min(100,s.accel[i])/100;c.fillRect(X(i),H-B-h,sw,h)}c.globalAlpha=1;
    c.fillStyle=bad;c.globalAlpha=.5;for(let i=i0;i<=i1;i++)if(s.br[i])c.fillRect(X(i),H-B-3,sw,3);c.globalAlpha=1;
    c.beginPath();let on=false;for(let i=i0;i<=i1;i++){const v=s.v[i];if(v==null){on=false;continue}const x=X(i),y=Y(v);on?c.lineTo(x,y):c.moveTo(x,y);on=true}c.strokeStyle=acc;c.lineWidth=2;c.stroke();
    c.textBaseline="alphabetic";c.textAlign="start";
    const hot=hv!=null?hv:si;m.xs=[];
    (geo(e)?e.shots:[]).forEach((x,k)=>{const px=X(stillI(e,k)),h=k===hot;m.xs.push(px);c.strokeStyle=c.fillStyle=h?"#f59e0b":KCOL[e.kind];c.globalAlpha=h?1:.45;c.lineWidth=h?2.5:1;c.beginPath();c.moveTo(px,T);c.lineTo(px,H-B);c.stroke();c.beginPath();c.arc(px,T,h?4.5:2.5,0,7);c.fill();c.globalAlpha=1});
    c.strokeStyle=KCOL[e.kind];c.lineWidth=1.5;c.setLineDash([4,3]);c.beginPath();c.moveTo(X(base(e)),T);c.lineTo(X(base(e)),H-B);c.stroke();c.setLineDash([]);
    c.fillStyle=ink;c.font="11px system-ui";for(let k=0;k<=4;k++){const i=a+(b-a)*k/4,t=RVAPI.clk(Math.round(i)).slice(0,8);c.fillText(t,Math.max(2,Math.min(W-52,X(i)-24)),H-4)}};
  // is the video of this event still on a drive? (the log of the TeslaCam files); the stills stay either way
  const DRN=drMap({});
  const vstat=e=>{if(!e.pics||!e.pics.length)return;const sts=[...new Set(e.pics.map(p=>p[0]))];
    fetch("/api/clipstatus?stamps="+sts.join(",")).then(r=>r.json()).then(m=>{const el=$("#rvst");if(!el||list()[ei]!==e)return;
      const v=sts.map(s=>m[s]||{state:"unknown"}),del=v.filter(x=>x.state==="deleted"),kept=v.filter(x=>x.state==="kept"),on=[...new Set(kept.flatMap(x=>x.on||[]))].map(r=>DRN[r]||r);
      el.textContent=del.length===v.length?`Video deleted${del[0].gone?" "+dayName(del[0].gone.slice(0,10)):""}. The stills are kept.`:del.length?`${del.length} of ${v.length} minutes of video deleted. The stills are kept.`:kept.length?`Video on ${on.join(" and ")}.`:""}).catch(()=>{})};
  // what is lit: the cells, the big still, the strip, the chart under the map
  const hot=()=>{const L=list(),e=L[ei];if(!e)return;const k=hv!=null?hv:si;
    $$("#drevw .rvc").forEach(b=>{b.classList.toggle("on",+b.dataset.k===si);b.classList.toggle("hot",hv!=null&&+b.dataset.k===hv)});
    if(geo(e)){const bg=$("#rvbig");if(bg)bg.setAttribute("style",big(e,k));const cp=$("#rvcap");if(cp)cp.textContent=info(e,k)}
    miniDraw();if(RVAPI&&geo(e))RVAPI.focus({a:ea(e),b:eb(e),ticks:e.shots.map((x,j)=>stillI(e,j)),hot:k,col:KCOL[e.kind]})};
  const pick=(k,seek)=>{const e=list()[ei];if(!e||!geo(e))return;si=Math.max(0,Math.min(e.shots.length-1,k));hv=null;hot();
    if(RVAPI){RVAPI.cursor(stillI(e,si));if(seek)RVAPI.seek(stillI(e,si))}if(lb)lbShow()};
  const arrive=e=>{if(!RVAPI||!e)return;const g=geo(e),t=g?e.shots.map((x,j)=>stillI(e,j)):[];       // the chart under the map shows only this event's section (Review: nothing else), the map dot goes to it
    RVAPI.lanes((e.signs||[]).map(g=>{const k=LANE_OF[g.cat||"speed"];return k==null?null:{k,a:base(e)+(g.t0!=null?g.t0:g.t)-e.t,b:base(e)+(g.t1!=null?g.t1:g.t)-e.t,txt:(g.cat||"speed")==="speed"?g.text:"",col:LANES[k][1],hot:!!(g.temp||g.conflict),tip:sgTitle(g)}}).filter(Boolean));
    RVAPI.focus({a:ea(e),b:eb(e),ticks:t,hot:si,col:KCOL[e.kind]});RVAPI.limit(Math.min(ea(e),t.length?t[0]:ea(e))-10,Math.max(eb(e),t.length?t[t.length-1]:eb(e))+10);RVAPI.map(Math.min(ea(e),t.length?t[0]:ea(e))-3,Math.max(eb(e),t.length?t[t.length-1]:eb(e))+3,(e.signs||[]).filter(x=>["speed","warning","roadwork"].includes(x.cat||"speed")).map(x=>({i:Math.round(base(e)+(x.t-e.t)),side:x.side,cat:x.cat||"speed",text:x.text,temp:x.temp,conflict:x.conflict,osm:x.osm,car:x.car})));RVAPI.cursor(g?stillI(e,si):ea(e));RVAPI.seek(g?stillI(e,si):ea(e))};      // the video below goes to the event too, not on playing from where it was
  const go=n=>{const L=list();if(!L.length)return;ei=Math.max(0,Math.min(L.length-1,n));const e=L[ei];si=geo(e)?k0(e):0;hv=null;viewer(true);arrive(e)};
  // the big picture
  const LBP=new Map(),lbPre=st=>{const m=/url\(([^)]*)\)/.exec(st);if(!m)return null;const u=m[1];if(!LBP.has(u)){const im=new Image();im.src=u;LBP.set(u,im);if(LBP.size>14)LBP.delete(LBP.keys().next().value)}return LBP.get(u)};
  let lbWant=0;       // the picture on screen stays until the next one has arrived, so stepping never shows an empty frame
  const lbShow=()=>{const e=list()[ei],o=document.getElementById("rvlb");if(!e||!o||!geo(e)){return}
    const st=big(e,si)+";width:min(92vw,"+(e.hi&&e.hi[si]?1600:e.tile.w*2.2)+"px,calc(78vh*"+e.tile.w+"/"+e.tile.h+"))",im=lbPre(st),n=++lbWant,txt=e.id+" · "+info(e,si)+" · "+(si+1)+" of "+e.shots.length,
      put=()=>{if(n!==lbWant)return;const x=document.getElementById("rvlb");if(!x)return;x.querySelector(".rvlbi").setAttribute("style",st);x.querySelector(".rvlbc").textContent=txt};
    [1,-1,2].forEach(d=>{if(e.shots[si+d]!==undefined)lbPre(big(e,si+d))});
    if(!im||im.complete||!o.querySelector(".rvlbi").getAttribute("style"))put();else{im.onload=im.onerror=put}};
  const lbClose=()=>{lb=false;const o=document.getElementById("rvlb");if(o)o.remove()};
  const lbOpen=()=>{const e=list()[ei];if(!e||!geo(e))return;lbClose();lb=true;const o=document.createElement("div");o.id="rvlb";o.className="rvlb";
    o.innerHTML='<div class="rvlbi"></div><div class="rvlbc"></div><div class="rvlbn"><button class="btn" data-d="-1">‹ Earlier</button><button class="btn" data-d="1">Later ›</button><button class="btn" data-d="0">Close</button></div>';
    o.onclick=ev=>{const d=ev.target.dataset&&ev.target.dataset.d;if(d==null){if(ev.target===o)lbClose();return}if(d==="0")lbClose();else pick(si+ +d,true)};document.body.appendChild(o);lbShow()};
  const keys=ev=>{if(!live()){removeEventListener("keydown",keys);lbClose();return}if(!list().length||/INPUT|TEXTAREA|SELECT/.test((ev.target||{}).tagName||"")||!vwEl())return;
    const L=list(),e=L[ei];
    if(ev.key==="Escape"){if(lb){lbClose();ev.preventDefault()}return}
    if(ev.key==="ArrowLeft"||ev.key==="ArrowRight"){const d=ev.key==="ArrowLeft"?-1:1;ev.preventDefault();if(ev.shiftKey)go(ei+d);else if(e&&geo(e)){if(si+d<0)go(ei-1);else if(si+d>=e.shots.length)go(ei+1);else pick(si+d,true)}else go(ei+d)}};
  addEventListener("keydown",keys);
  const viewer=force=>{
    const box=vwEl(),R=curRes();
    if(!box){if(R&&tries++<40)setTimeout(()=>{if(live())viewer(force)},300);return}
    if(!R){box.innerHTML="";return}
    let first=false;if(vkey!==R.made){vkey=R.made;tab="all";ei=0;si=0;hv=null;force=true;first=true}
    if(!force&&box.firstChild)return;
    const L=list();if(ei>=L.length)ei=Math.max(0,L.length-1);const e=L[ei],cnt=k=>evs().filter(x=>x.kind===k).length,nsp=R.events.filter(x=>x.kind==="speed").length;
    const tabs=[["all","All",evs().length],["intervention",KNAME.intervention,cnt("intervention")],["accelerator",KNAME.accelerator,cnt("accelerator")],["speed",KNAME.speed,cnt("speed")]];
    let h=`<div class="card rvw"><div class="bar" style="margin:0 0 8px">${tabs.map(([k,t,n])=>`<button class="chip ${k===tab?"on":""}" data-tab="${k}" ${n?"":"disabled"}>${t} <span class="sub">${n}</span></button>`).join("")}</div>`;
    if(nsp&&(tab==="all"||tab==="speed")){const q=spf();h+=`<div class="bar" style="margin:0 0 8px"><span class="sub">Speed changes from</span><input type="number" id="spf" value="${q.f==null?"":q.f}" placeholder="any" step="5" min="0" max="250" style="width:70px"><span class="sub">to</span><input type="number" id="spt" value="${q.t==null?"":q.t}" placeholder="any" step="5" min="0" max="250" style="width:70px"><span class="sub">km/h, give or take</span><input type="number" id="spx" value="${q.tol}" step="1" min="0" max="30" style="width:56px" title="The car rarely sits exactly on the set speed: 100 to 110 with a Hurry to Standard switch is about 105 to 112"><label class="sub"><input type="checkbox" id="spb" ${q.both?"checked":""}> either way round</label><button class="btn" id="spc" ${q.f==null&&q.t==null?"disabled":""}>Show all speed changes</button><span class="sub">${n0(evs().filter(x=>x.kind==="speed").length)} of ${n0(nsp)} shown</span></div>`}
    if(!e){h+=`<div class="sub">${R.events.length?"Nothing in this tab.":"No events found in this drive."}</div></div>`}
    else{
      const dd=desc(e),g=geo(e);
      h+=`<div class="rvnav"><button class="btn" id="rvp" ${ei?"":"disabled"}>‹ Back</button><div style="flex:1;text-align:center;min-width:0"><b>${esc(e.id)}</b> · ${hm(e.t)}${dd.gm}<div class="sub">${esc(KNAME[e.kind])} · ${ei+1} of ${L.length}, in the order of the drive</div></div><button class="btn pri" id="rvn" ${ei<L.length-1?"":"disabled"}>Next ›</button></div>
        <canvas id="rvo" style="width:100%;height:26px;display:block;cursor:pointer" title="Where the events are in the drive; click one"></canvas>
        <div class="rvlg" style="margin:0 0 4px">${Object.keys(KCOL).map(k=>`<span><i style="background:${KCOL[k]};border-radius:50%"></i>${KNAME[k]}</span>`).join("")}<span><i style="border:2px solid var(--ink);border-radius:50%;width:7px;height:7px"></i>this event</span><span><i style="background:#9333ea;width:18px;height:5px;border-radius:3px"></i>Saved footage</span><span>Along the drive, left to right; click a dot to go to it</span></div>
        <div style="margin:8px 0 2px">${dd.h}</div><div>${dd.tags}</div>`;
      if(e.look_error)h+=`<div class="sub" style="color:var(--bad)">${esc(e.look_error)}</div>`;
      if(g){
        h+=`<div class="rvmain"><div><div id="rvbig" class="rvimg" style="${big(e,si)}" title="Click to enlarge"></div><div class="sub" id="rvcap" style="margin-top:4px"></div><div class="sub" id="rvst"></div></div>
          <div><canvas id="rvc" class="rvcv"></canvas><div class="sgs">${(e.signs||[]).filter(x=>x.cat!=="traffic").map(sgChip).join("")}</div>
          <div class="sub" style="margin-top:4px">${(e.signs||[]).filter(x=>x.cat!=="traffic").length?"Signs found in these stills: "+sgSum(e.signs.filter(x=>x.cat!=="traffic"))+". The kind comes from the sign's colour; check each reading against its picture.":"No signs found in the stills."}</div></div></div>
          <div class="rvfilm">${e.shots.map((x,k)=>`<button class="rvc" data-k="${k}" style="${sprite(e,k)}" title="${x>0?"+":""}${n0(x)} s">${badges(e,k)}</button>`).join("")}</div>`}
      else if(e.sheet)h+=`<div style="margin-top:8px"><a href="/revev/${encodeURIComponent(R.stamp)}/${encodeURIComponent(e.sheet)}" target="_blank"><img class="rvsheet" src="/revev/${encodeURIComponent(R.stamp)}/${encodeURIComponent(e.sheet)}"></a><div class="sub">This review was run before the stills could be picked one by one. Run it again for that.</div></div>`;
      else h+=`<div class="sub" style="margin-top:8px">${R.stills?"No stills for this event.":"No stills: the drive holding this footage was not connected when this review ran."}</div>`;
      h+="</div>"}
    box.innerHTML=h;
    $$("[data-tab]",box).forEach(b=>b.onclick=()=>{tab=b.dataset.tab;ei=0;const x=list()[0];si=x&&geo(x)?k0(x):0;hv=null;viewer(true);if(x)arrive(x)});
    const spSet=o=>{save(Object.assign(mem(),o));ei=0;const x=list()[0];si=x&&geo(x)?k0(x):0;hv=null;viewer(true);if(x)arrive(x)};
    if($("#spf",box)){const rd=()=>({sf:$("#spf",box).value,st:$("#spt",box).value,sx:$("#spx",box).value,sb:$("#spb",box).checked});
      $("#spf",box).onchange=$("#spt",box).onchange=$("#spx",box).onchange=$("#spb",box).onchange=()=>spSet(rd());$("#spc",box).onclick=()=>spSet({sf:"",st:""})}
    if(!e){MC=null;OV=null;return}
    const g=geo(e);
    $("#rvp").onclick=()=>go(ei-1);$("#rvn").onclick=()=>go(ei+1);
    const ov=$("#rvo");ov.onclick=ev=>{const r=ov.getBoundingClientRect(),x=ev.clientX-r.left,n=(OV||[]).slice().sort((p,q)=>Math.abs(p.x-x)-Math.abs(q.x-x))[0];if(n)go(n.k)};
    ovDraw();
    if(g){
      const t=e.shots.map((x,j)=>stillI(e,j)),cv=$("#rvc");MC={cv,e,a:Math.min(ea(e),t[0])-4,b:Math.max(eb(e),t[t.length-1])+4,xs:[]};
      const near=ev=>{const r=cv.getBoundingClientRect(),x=ev.clientX-r.left;let b=0;(MC.xs||[]).forEach((px,k)=>{if(Math.abs(px-x)<Math.abs(MC.xs[b]-x))b=k});return b};
      cv.onmousemove=ev=>{const k=near(ev);if(k!==hv){hv=k;hot()}};cv.onmouseleave=()=>{hv=null;hot()};cv.onclick=ev=>pick(near(ev),true);
      $$("#drevw .rvc").forEach(b=>{b.onmouseenter=()=>{hv=+b.dataset.k;hot()};b.onmouseleave=()=>{hv=null;hot()};b.onclick=()=>pick(+b.dataset.k,true)});
      $("#rvbig").onclick=lbOpen;
      hot();vstat(e);if(first)arrive(e)}
    else MC=null};
  const draw=()=>{
    if(!live())return;
    const R=S.result,job=S.job||{},run=!!job.running;
    const pc=run&&job.total?Math.min(100,Math.round(100*((job.done||0)+(job.done<job.total?.35:0))/job.total)):null,el=run&&job.t0?Math.max(0,Math.round(Date.now()/1000-job.t0)):0;
    const ptx=run?(job.stage||"")+(job.total?(job.pct?" · "+Math.round(100*(job.done||0)/job.total)+"%":" · "+n0(job.done)+" of "+n0(job.total)+" ("+Math.round(100*(job.done||0)/job.total)+"%)"):"")+(el?" · "+dur(Math.max(1,Math.round(el/60)))+" so far":""):"";
    if(run&&$("#rvpt",host)&&!job.error){$("#rvpt",host).textContent=ptx;setPbar(host,pc);return}
    const ms=S.missing||{py:[],cmd:[],hint:[]};
    let h=`<div class="card"><h2 style="margin-top:0">Review this drive</h2>
      <div class="sub" style="margin-bottom:8px">Finds every moment FSD was switched off, every time the accelerator was pressed while FSD was on, and every lasting speed change while FSD was on (filter them by speed afterwards, e.g. 100 → 110). The events come from the dashcam's telemetry; only the front camera is looked at, in the seconds around each event (a still every second, every speed-limit sign read). The events open under the map, one at a time.</div>
      <div class="bar" style="margin:0">
      ${run?'<button class="btn" id="rvx">Stop</button>':`<button class="btn pri" id="rvg">${R?"Run again":"Run review"}</button>`}</div>`;
    if(run)h+=`<div style="margin-top:10px"><div class="sub" id="rvpt">${esc(ptx)}</div>${pbar(pc)}</div>`;
    if(job.error)h+=`<div class="sub" style="margin-top:8px;color:var(--bad);user-select:text">${esc(job.error)}</div>`;
    if(ms.py.length+ms.cmd.length)h+=`<div class="sub" style="margin-top:8px">Stills and sign reading need ${esc(ms.py.concat(ms.cmd).join(", "))} installed on this computer. Install them, then restart the app.</div>`;
    else if(!S.connected&&!(R&&R.stills))h+=`<div class="sub" style="margin-top:8px">The drive holding this footage is not connected: events can be found from telemetry already read, but no stills.</div>`;
    if(R&&R.clock==null&&!(R.events||[]).length){h+=`<div class="sub" style="margin-top:8px;user-select:text"><b>Not reviewed:</b> ${esc(R.note||"no dashcam telemetry matches this drive")}</div>`}
    else if(R){const c=R.counts||{};
      h+=`<div class="sub" style="margin-top:8px">Last run ${new Date(R.made).toLocaleString()} · ${n0(c.intervention||0)} FSD interventions · ${n0(c.accelerator||0)} accelerator presses · ${n0(c.speed||0)} speed changes · dashcam telemetry covers ${R.coverage?n0(R.coverage.pct):0}% of the drive${R.stills?" · front-camera stills read":""}</div>`;
      if(R.note)h+=`<div class="sub" style="margin-top:4px;user-select:text">${esc(R.note)}</div>`}
    h+="</div>";
    host.innerHTML=h;
    const g=$("#rvg",host),x=$("#rvx",host);
    if(g)g.onclick=async()=>{if(R&&!confirm("Run the review of this drive again? The earlier result is replaced."))return;await post({action:"start"});draw();poll()};
    if(x)x.onclick=async()=>{await post({action:"stop"});draw()};
    if(onResult)onResult(!!curRes());
    tries=0;viewer();
  };
  const poll=()=>{clearTimeout(timer);if(!live()||!(S&&S.job&&S.job.running))return;timer=setTimeout(async()=>{await get();draw();poll()},2000)};
  host.innerHTML='<div class="sub">Loading…</div>';
  try{await get();draw();poll()}catch(e){host.innerHTML=errBox(e.message,"Could not load the drive review")}
}
// Where the line on a drive's map comes from: Tessie's point file for the drive, the dashcam's telemetry, and any other drive's file that only touches this one
async function pathSources(host,d,lo){
  if(!host)return;
  let j;try{const r=await fetch("/api/pathsources?id="+encodeURIComponent(d.page?d.id:"")+"&t0="+d.t0+"&t1="+(d.t1||d.t0+d.min*60)+"&lo="+lo);if(!r.ok)throw new Error("HTTP "+r.status);j=await r.json()}catch(e){host.innerHTML="";return}
  if(!document.body.contains(host))return;
  const NM=drMap({}),clk=t=>new Date((t+lo)*1000).toISOString().slice(11,19),T=j.tessie,C=j.dashcam,mm=s=>s<90?Math.round(s)+" s":n0(s/60,1)+" min",dur=Math.max(1,j.t1-j.t0);
  const tp=T.points>0,dc=C.read>0,pct=tp?Math.min(100,Math.round(100*T.covered_s/dur)):0;
  const tline=tp?`<b>Present.</b> ${n0(T.points)} points from ${clk(T.first)} to ${clk(T.last)}, one about every ${T.every_s} s${T.longest_gap_s>180?" (longest gap "+mm(T.longest_gap_s)+")":""}; they follow ${pct}% of the drive.${T.file?` <span class="sub" style="user-select:text">${esc(T.file)}</span>`:""}`
    :T.file?`<b>The file has no points inside this drive.</b> <span class="sub" style="user-select:text">${esc(T.file)}</span>`:`<b>Not fetched.</b> There is no point file for this drive yet: Sync Tessie fetches it.`;
  const hold=Object.entries(C.drives||{}).map(([r,v])=>`${NM[r]||r}: ${v.here?v.here+" min on the drive":""}${v.here&&v.gone?", ":""}${v.gone?v.gone+" min since removed":""}`).join(" · ");
  const dline=dc?`<b>${n0(C.read)} of ${n0(C.minutes)} minute${C.minutes===1?"":"s"} read</b>${C.moving<C.read?` (${n0(C.moving)} with the car moving)`:""}. ${hold?`<span class="sub">Footage: ${esc(hold)}</span>`:""}`
    :C.minutes?`<b>${n0(C.minutes)} minute${C.minutes===1?"":"s"} of footage, none read yet.</b> ${hold?`<span class="sub">Footage: ${esc(hold)}</span>`:""} <span class="sub">Sync footage reads the telemetry.</span>`:`<b>None.</b> <span class="sub">No dashcam footage or telemetry is kept for these times.</span>`;
  const use=tp&&dc?"the dashcam's telemetry where it exists (a point a second), Tessie's points in between":dc?"the dashcam's telemetry only":tp?"Tessie's points only (a straight line between points about every "+T.every_s+" s)":"nothing: there is no path to draw";
  const oth=(j.others||[]).map(o=>`<div class="sub">The file of the drive ${esc(o.stamp)} (${esc((o.start||"").slice(11,19))}–${esc((o.end||"").slice(11,19))}) runs ${mm(o.overlap_s)} into this one. It belongs to that drive and is not used here.</div>`).join("");
  const fe=j.fetched,fd=fe?new Date(fe.at*1000).toLocaleString("en-AU",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}):"",
    fline=fe?`<div class="sub" style="margin-top:8px">Asked Tessie for this drive's path on ${esc(fd)}: ${fe.status==="complete"?"fetched in full.":fe.status==="empty"?"Tessie has no points for it, so it is not asked again.":"could not be fetched; the next sync tries again."}</div>`:"";
  host.innerHTML=`<details class="card" ${tp||dc?"":"open"}><summary><b>Path sources</b> <span class="sub">· drawn from ${esc(use)}</span></summary>
    <div style="display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px 16px;margin-top:10px"><span class="sub">Tessie's path file</span><span>${tline}</span><span class="sub">Dashcam telemetry</span><span>${dline}</span></div>${oth?`<div style="margin-top:8px">${oth}</div>`:""}${fline}</details>`;
}
async function pageDrive(stamp,tab){
  loading("drv");
  const act=await api("activity"),d=act.find(x=>x.k==="drive"&&x.id===stamp);
  const als=await alertsFor("drive",stamp);
  if(tab==="flips")tab="review";tab=tab==="review"||(tab==="detail"&&d&&d.page)?tab:(d?"drive":"detail");       // "overview" and "footage" (older links) are the one drive view
  const tabs=[["drive","Drive"],["review","Review"]].concat(d&&d.page?[["detail","Tessie detail"]]:[]);
  main.innerHTML=crumbs("#/drives","Drives")+pnBar()+alertsCard(als,"drive")+(d?`<div class="bar" id="dtabs">${tabs.map(([k,t])=>`<a class="chip ${k===tab?"on":""}" href="#/drive/${encodeURIComponent(stamp)}/${k}">${t}</a>`).join("")}</div>`:"")+'<div id="dtab"></div>';
  wireAlerts(main);const box=$("#dtab");
  if(tab==="detail"){
    // Tessie's own page for the drive (its extra series, the enrichment tick box under the map); the footage and the flips are in the other tabs
    const pref=()=>{try{return localStorage.getItem("drv.enrich")!=="0"}catch(e){return true}},src=on=>`/data/drives/deepdive/${encodeURIComponent(stamp)}/drive.html?enrich=${on?1:0}`;
    box.innerHTML=`<iframe class="drive" id="fr"></iframe>`;
    $("#fr").src=src(pref());
    fitFrame($("#fr"),doc=>{$$("a",doc).forEach(a=>{if(/^(\.\.\/)+index\.html$/.test(a.getAttribute("href")||"")){a.parentNode.style.display="none"}});
      const f=doc.getElementById("foot");if(f)f.style.display="none";hideSection(doc,"FSD speed changes");hideSection(doc,"Saved clips")});
    return;
  }
  const t0=d.t0,t1=d.t1||d.t0+d.min*60,lo=Math.round((Date.parse(d.day+"T"+d.hm+":00Z")/1000-d.t0)/900)*900,pl=await api("places").catch(()=>({saved:[]}));
  const rv=tab==="review";
  // the clip tools (copy, save as a clip, delete) belong to Tessie's page and exist only where that page was built with footage
  const tools=!rv&&d.page&&(d.foot||d.saved);
  box.innerHTML=(rv?'<div id="drr"></div>':'')+'<div id="tdh"></div>'+(rv?'':'<div id="psrc" style="margin-top:14px"></div>')+(tools?'<details class="card" id="mg" style="margin-top:14px"><summary><b>Copy, save as a clip, or delete clips</b></summary><div id="mgb" style="margin-top:10px"></div></details>':'');
  const fetchSeg=async b=>{const r=await fetch("/api/teslacam/auto/window?t0="+t0+"&t1="+t1+"&lo="+lo+"&id="+encodeURIComponent((d.parts?d.parts.map(p=>p.id):[stamp]).join(","))+"&budget="+(b==null?20:b));
    if(!r.ok){const e=(await r.json().catch(()=>({}))).error||("HTTP "+r.status);const x=new Error(e);x.none=r.status===404;throw x}return r.json()};
  if(tools)$("#mg").ontoggle=()=>{if(!$("#mg").open||$("#mgb").innerHTML)return;$("#mgb").innerHTML=`<iframe class="drive" id="mf" src="/data/drives/deepdive/${encodeURIComponent(stamp)}/drive.html"></iframe>`;
    fitFrame($("#mf"),doc=>{const w=doc.querySelector(".wrap");if(!w)return;if(!doc.getElementById("foot")){$("#mg").remove();return}
      [...w.children].forEach(c=>{if(c.id!=="foot")c.style.display="none"})})};
  if(!rv)pathSources($("#psrc"),d,lo);
  let bodyOn=false;
  const body=async()=>{
    try{await teslaDriveBody($("#tdh"),"A",fetchSeg,pl.saved||[],{heading:false,review:null,rvtab:rv,tessie:d})}
    catch(e){const h=$("#tdh");if(!h)return;
      if(e.none&&!rv){          // no footage or telemetry: Tessie's summary, its map and the sync
        h.innerHTML=driveLiteBody(d);miniMap($("#mp"),d.lat,d.lon,"#3b6cf6");
        tessieSync($("#tsb2"),{missing:{no_page:1},tried:LITETRIED[d.id],after:()=>liteSynced(d)});return}
      h.innerHTML=e.none?'<div class="card"><b>No dashcam footage or telemetry for this drive.</b><div class="sub" style="margin-top:6px">No connected drive (Archive, JOWUA or Tesla USB) has footage for these times, and no telemetry for them was read earlier.</div></div>':errBox(e.message,"Could not rebuild this drive")}};
  // Review: nothing but the Review card until the drive has been reviewed; then the map, chart, video and the events
  if(rv)driveReviewPanel($("#drr"),stamp,lo,has=>{if(has&&!bodyOn){bodyOn=true;body()}});else body();
}

// A drive Tessie recorded that has no per-drive file (so no dashcam / deep-dive page): the summary from the drives list.
function driveLite(d,als){
  main.innerHTML=crumbs("#/drives","Drives")+driveLiteBody(d,als);
  wireAlerts(main);miniMap($("#mp"),d.lat,d.lon,"#3b6cf6");
  tessieSync($("#tsb2"),{missing:{no_page:1},tried:LITETRIED[d.id],after:()=>liteSynced(d)});
}
// after a sync the drive has its own page under a new id: open that one
const LITETRIED={};
async function liteSynced(d){
  bust();
  const a=await api("activity").catch(()=>[]),x=a.find(v=>v.k==="drive"&&Math.abs(v.t0-d.t0)<=60);
  if(!x||!x.page)LITETRIED[d.id]=1;               // synced and still no page: Tessie has nothing more, do not offer it again
  const h="#/drive/"+encodeURIComponent(x?x.id:d.id);if(location.hash===h)route();else location.hash=h}
function driveLiteBody(d,als){
  return `<h1>${esc(driveTitle(d))}</h1><div class="sub">${dayName(d.day)} · ${d.hm} – ${addMin(d.hm,d.min)} · ${dur(d.min)} · ${n0(d.km,1)} km</div>
   <div class="tiles">${tile(n0(d.km,1)+" km","distance")}${tile(n0(d.kwh,1)+" kWh","energy used")}${tile(d.km?EF(d.whkm||d.kwh*1000/d.km)+" "+EFU():"–","efficiency")}${tile(n0(d.b0)+"% → "+n0(d.b1)+"%","battery")}${tile(n0(d.avg)+" / "+n0(d.max)+" km/h","average / top speed")}${tile(d.km?n0(100*(d.ap||0)/d.km)+"%":"–","autopilot, per Tessie")}</div>
   ${als?alertsCard(als,"drive"):""}<div class="card"><h2 style="margin-top:0">Where</h2><div class="map" id="mp"></div><div class="sub" style="margin-top:8px">From ${esc(d.frm||"?")} to ${esc(d.to||"?")}${d.pkey1?' · <a href="#/place/'+encodeURIComponent(d.pkey1)+'">where it ended</a>':""}</div></div>
   <div class="sub" style="margin:12px 0 8px">Tessie's detailed record of this drive (its route points) has not been fetched yet. If the dashcam footage or telemetry for it is kept, the <b>Footage</b> tab shows the route and the video.</div><div id="tsb2"></div>`;
}

// ---------- Charges: the charge book (analyse_charging.py's reconcile - invoices, plug-ins, Tessie sync) (REQ-207)
let CP={r:{p:"all"},kind:"all",q:"",inv:"all",tab:"charges",open:{},sk:"t0",dir:-1};
const cmpv=(x,y)=>typeof x==="string"&&typeof y==="string"?x.localeCompare(y):x<y?-1:x>y?1:0;
let BOOKSEEN=false,BOOKFRESH=null;
const getBook=async(fresh)=>{try{if(BOOKFRESH){const v=BOOKFRESH;BOOKFRESH=null;return cache.chargebook=v}
  const k=await mkey("chargebook"),f=async()=>{const j=await (await fetch("/api/chargebook")).json();if(j&&j.status==="ready"&&j.book)IDB.set(k,j);return cache.chargebook=j};
  if(fresh)return await f();
  if(cache.chargebook&&BOOKSEEN)return cache.chargebook;
  const old=cache.chargebook||(BOOKSEEN?undefined:await IDB.get(k));BOOKSEEN=true;
  if(old!==undefined&&old.book){cache.chargebook=old;f().then(n=>{if(n&&n.book&&!sameData(n,old)){BOOKFRESH=n;redrawQuietly()}}).catch(()=>{});return old}
  return await f()}catch(e){return{status:"error",error:String(e),book:null}}};
const SYNC_T={synced:["Cost in Tessie","ok","The charge is in Tessie, and Tessie already holds the cost for every record of this charge."],pending:["Cost not in Tessie","warn","The charge is in Tessie, but its cost differs from the invoice or our cost."],partial:["Cost part in Tessie","warn","Some records already hold the invoice cost, others do not."]};
const syncPill=s=>SYNC_T[s]?`<span class="pill ${SYNC_T[s][1]}" title="${esc(SYNC_T[s][2])}">${SYNC_T[s][0]}</span>`:'<span class="sub">–</span>';
const kindPill=k=>`<span class="pill ${k==="supercharger"?"sc":k}">${k==="supercharger"?"Supercharger":k==="dc"?"DC":"AC"}</span>`;
const gstOf=t=>t==null?null:t/11;
async function bookWithRaw(){
  const [act,B0]=await Promise.all([api("activity"),getBook()]);
  if(B0.book){const raw={};act.filter(x=>x.k==="charge").forEach(x=>raw[x.id]=x);B0.book.plugs.forEach(p=>{const r=raw[p.id];p.where=r?(r.place||p.place):p.place;p.pkey=r?r.pkey:"";p.raw=r||null;p.parts.forEach(x=>{x.raw=raw[x.id]||null})})}
  return B0;
}
function bookWait(B0,title,again){
  main.innerHTML=`<h1>${title}</h1>`+(B0.status==="error"?`<div class="empty">Could not reconcile the charges with the invoices: ${esc(B0.error||"")}</div>`:`<div class="card ixb"><div style="flex:1;min-width:0"><b>Reconciling the charges with their invoices…</b><div class="sub" style="margin-top:2px">About 20 seconds the first time, then it is remembered.</div>${pbar(null)}</div></div>`);
  if(B0.status!=="error")bookPoll(title==="Charges"?"#/charges":"#/charge",again);
}
// wait for the charge book without redrawing the page every few seconds (that made it flicker): look quietly, redraw once when it is ready
function bookPoll(prefix,again,fromBuilding,cur){
  const tick=async()=>{if(!location.hash.startsWith(prefix))return;const b=await getBook(true);if(!location.hash.startsWith(prefix))return;
    if(b.status==="error"||(b.book&&b.status!=="building")||(b.book&&!fromBuilding)){if(fromBuilding&&cur){if($("#cstl"))$("#cstl").hidden=true;if(!sameData(b,cur)){BOOKFRESH=b;redrawQuietly()}}else again()}else setTimeout(tick,4000)};
  setTimeout(tick,3000);
}
async function pageCharges(){
  loading("chg");const B0=await bookWithRaw();if(!B0.book){bookWait(B0,"Charges",pageCharges);return}
  const B=B0.book,P=B.plugs;
  const COLS=[["t0","Date",1],["where","Where",1],["kind","Type"],["min","Time"],["b0","Battery"],["peak","Peak kW"],["kmh","km/h"],["disp","Dispenser kWh"],["kwh","Battery kWh"],["eff","Eff %"],["rate","$/kWh"],["cost","Cost"],["invn","Invoice"],["sync","Tessie"]];
  const invn=p=>p.invoice&&p.invoice.number||(p.invoice_only?"":null);
  const draw=()=>{
    const q=CP.q.toLowerCase();
    const rs=P.filter(p=>inRange(p,CP.r)&&(CP.kind==="all"||p.kind===CP.kind)&&(!q||((p.where||"")+" "+(p.addr||"")+" "+(p.network||"")+" "+(p.invoice&&p.invoice.number||"")).toLowerCase().includes(q))
      &&(CP.inv==="all"||(CP.inv==="with"&&p.invoice)||(CP.inv==="without"&&!p.invoice&&!p.home)||(CP.inv==="unsynced"&&(p.sync==="pending"||p.sync==="partial"))));
    const kwh=rs.reduce((a,x)=>a+(x.kwh||0),0),disp=rs.reduce((a,x)=>a+(x.disp||x.kwh||0),0),cost=rs.reduce((a,x)=>a+(x.cost||0),0),recs=rs.reduce((a,x)=>a+x.parts.length,0);
    const withInv=rs.filter(x=>x.invoice).length,billed=rs.filter(x=>!x.home&&!/UNBILLED/.test(x.status||"")).length,uns=rs.filter(x=>x.sync==="pending"||x.sync==="partial").length;
    sendCosts($("#csb"),P.filter(x=>x.sync==="pending"||x.sync==="partial").length);$("#tl").innerHTML=tile(n0(rs.length),"charges"+(recs!==rs.length?" ("+recs+" Tessie records)":""))+tile(n0(kwh)+" kWh","battery energy added")+tile(money(cost),"cost")+tile(kwh?money(cost/kwh)+"/kWh":"–","average price")+tile(withInv+" of "+billed,"public charges with an invoice")+tile(uns?uns+" to send":"all sent",uns?"costs not yet in Tessie":"costs are in Tessie");
    const val=(p,k)=>k==="where"?(p.where||"").toLowerCase():k==="invn"?invn(p):p[k];
    rs.sort((a,b)=>{if(CP.sk==="t0")return ordFlat(a,b);const x=val(a,CP.sk),y=val(b,CP.sk);if(x==null||y==null)return (x==null)-(y==null);return CP.dir*cmpv(x,y)});
    const row=p=>{const multi=p.parts.length>1,op=CP.open[p.id];
      let h=`<tr class="chr" data-id="${p.id}"><td class="l">${p.day} ${p.hm}${multi?` <span class="pill ptg" data-tg="${p.id}" title="${op?"Hide":"Show"} the ${p.parts.length} Tessie records">${op?"▾":"▸"} ${p.parts.length} parts</span>`:""}</td><td class="l">${whereLink({pkey:p.pkey,place:p.where,addr:p.addr})}</td><td>${kindPill(p.kind)}</td><td>${dur(p.min)}</td><td>${n0(p.b0)}→${n0(p.b1)}%</td><td>${p.peak==null?"–":n0(p.peak)}</td><td>${p.kmh==null?"–":n0(p.kmh)}</td><td>${p.disp==null?"–":n0(p.disp,1)}</td><td>${n0(p.kwh,1)}</td><td>${p.eff==null?"–":n0(p.eff)+"%"}</td><td>${p.rate==null?"–":rate(p.rate)}</td><td>${money(p.cost)}</td><td>${p.invoice?esc(p.invoice.number||"yes"):p.home?'<span class="sub">–</span>':'<span class="pill warn" title="No invoice matched this charge">none</span>'}</td><td>${syncPill(p.sync)}</td></tr>`;
      if(multi&&op)h+=p.parts.map(x=>`<tr class="chs" data-id="${x.id}"><td class="l" style="padding-left:30px">↳ ${x.day} ${x.hm}</td><td class="l sub">part of the charge above</td><td></td><td>${dur(x.min)}</td><td>${n0(x.b0)}→${n0(x.b1)}%</td><td>${x.peak==null?"–":n0(x.peak)}</td><td>${x.kmh==null?"–":n0(x.kmh)}</td><td>${x.disp==null?"–":n0(x.disp,1)}</td><td>${n0(x.kwh,1)}</td><td></td><td>${x.irate==null&&x.trate==null?"–":rate(x.irate!=null?x.irate:x.trate)}</td><td>${money(x.icost!=null?x.icost:x.ocost!=null?x.ocost:x.tcost)}</td><td class="sub">${p.invoice?"same invoice":""}</td><td>${syncPill(x.sync)}</td></tr>`).join("");
      return h};
    $("#tb").innerHTML=`<table><thead><tr>${COLS.map(c=>`<th class="${c[2]?"l":""}" data-k="${c[0]}">${c[1]}${CP.sk===c[0]&&c[0]!=="t0"?(CP.dir<0?" ▾":" ▴"):""}</th>`).join("")}</tr></thead><tbody>${rs.map(row).join("")}</tbody></table>${rs.length?"":'<div class="empty">No charges here.</div>'}`;
    $$("#tb th").forEach(th=>th.onclick=()=>{const k=th.dataset.k;if(CP.sk===k)CP.dir=-CP.dir;else{CP.sk=k;CP.dir=k==="t0"||typeof P[0][k]==="number"?-1:1}draw()});
    $$("#tb tr.chr,#tb tr.chs").forEach(tr=>tr.onclick=ev=>{const tg=ev.target.closest("[data-tg]");if(tg){CP.open[tg.dataset.tg]=!CP.open[tg.dataset.tg];draw();return}if(ev.target.closest("a"))return;try{sessionStorage.setItem("chargeSet",JSON.stringify({ids:rs.slice().sort((a,b)=>a.t0-b.t0).map(p=>p.id),label:"the Charges list as shown"}))}catch(_){}location.hash="#/charge/"+tr.dataset.id});
  };
  const invoices=()=>{
    const I=B.invoices.filter(i=>inRange({day:i.date},CP.r)&&(!CP.q||((i.location||"")+" "+(i.network||"")+" "+(i.number||"")).toLowerCase().includes(CP.q.toLowerCase())));
    const tot=I.reduce((a,i)=>a+(i.total||0),0),kw=I.reduce((a,i)=>a+(i.kwh||0),0),un=I.filter(i=>!i.plug).length;
    $("#tl").innerHTML=tile(n0(I.length),"invoices")+tile(money(tot),"invoiced")+tile(n0(kw,1)+" kWh","energy invoiced")+tile(kw?money(tot/kw)+"/kWh":"–","average price")+tile(money(gstOf(tot)),"GST included")+tile(un?String(un):"none",un?"invoices with no matching charge":"unmatched invoices");
    table($("#tb"),[{k:"date",t:"Date",l:1},{k:"network",t:"Network",l:1,f:i=>esc(i.network||"")},{k:"location",t:"Location",l:1,f:i=>esc((i.location||"").split(",").slice(0,2).join(","))},{k:"number",t:"Invoice",l:1,f:i=>esc(i.number||"")},{k:"kwh",t:"kWh",f:i=>n0(i.kwh,2)},{k:"rate",t:"$/kWh",f:i=>i.rate==null?"–":rate(i.rate)},{k:"gst",t:"GST",f:i=>money(gstOf(i.total))},{k:"total",t:"Total",f:i=>money(i.total)},{k:"plug",t:"Charge",f:i=>i.plug?`<a href="#/charge/${i.plug}" onclick="event.stopPropagation()">open</a>`:'<span class="pill warn">no match</span>'},{k:"file",t:"File",f:i=>i.file?`<a href="/api/invoice/${encodeURIComponent(i.file)}" target="_blank" onclick="event.stopPropagation()" title="${esc(i.file)}">open</a>`:""}],I,i=>{if(i.plug)location.hash="#/charge/"+i.plug},"date");
  };
  const show=()=>{$$("[data-tab]").forEach(c=>c.classList.toggle("on",c.dataset.tab===CP.tab));$("#kd").style.display=$("#iv").style.display=CP.tab==="charges"?"":"none";CP.tab==="charges"?draw():invoices()};
  main.innerHTML=`<h1>Charges</h1><div class="sub">Every charge reconciled with its invoice. A plug-in that Tessie recorded as several sessions is one charge with its records as parts.</div>
   <div id="cstl" class="sub" style="margin-top:6px" ${B0.status==="building"?"":"hidden"}>Refreshing charges and invoices in the background…</div>
   <div id="tsb" style="margin:10px 0"></div>
   <div id="csb"></div>
   <div class="bar"><button class="chip" data-tab="charges">Charges</button><button class="chip" data-tab="invoices">Invoices (${B.invoices.length})</button><span id="rg"></span><select id="kd"><option value="all">All types</option><option value="ac">AC / home</option><option value="dc">DC fast</option><option value="supercharger">Supercharger</option></select><select id="iv"><option value="all">Any invoice state</option><option value="with">With an invoice</option><option value="without">Public, no invoice</option><option value="unsynced">Invoice cost not in Tessie</option></select><input type="search" id="q" placeholder="Search a place or invoice…" value="${esc(CP.q)}"></div><div class="tiles" id="tl"></div><div id="tb" style="overflow-x:auto"></div>`;
  $("#kd").value=CP.kind;$("#iv").value=CP.inv;rangeBar($("#rg"),"charges",CP.r,daysOf(P),show,true);$("#kd").onchange=e=>{CP.kind=e.target.value;show()};$("#iv").onchange=e=>{CP.inv=e.target.value;show()};$("#q").oninput=e=>{CP.q=e.target.value;show()};
  $$("[data-tab]").forEach(c=>c.onclick=()=>{CP.tab=c.dataset.tab;show()});show();
  if(B0.status==="building")bookPoll("#/charges",pageCharges,true,B0);
  tessieSync($("#tsb"),{kind:"charges",steps:8,always:true,always_note:"Fetches new charges from Tessie, their charging curves and the invoices. It takes a few minutes.",after:()=>{bust();route()}});
}

// DESTAIR begin: Tessie reports some readings coarsely (the battery in whole percent, a temperature or an energy figure held for several samples), so a rising value draws as a staircase.
// destair(t, a) gives the straight line it really was: each run of equal readings is replaced by its centre point (the time its true value passed through), and the readings between
// centres are joined by straight lines. Over a ramp that keeps the area under the graph the same (each step's missing half is the next step's extra half). It only touches a series that
// is a staircase (many short runs of repeated values); a long hold (a charger at 0 kW for minutes, a battery sitting at 100 %) keeps its flat part, and a series that is not a staircase
// is returned as it is. The readings themselves (hover, tables) are never changed. DESTAIR = {runs: fewest runs, eq: share of equal neighbours, long: x the median run is a real hold}.
const DESTAIR={runs:6,mono:4,eq:.2,long:3,sigma:2.0,run:.6,cap:8};
const destair=(t,a)=>{
  const idx=[];for(let i=0;i<a.length;i++)if(a[i]!=null&&t[i]!=null)idx.push(i);
  if(idx.length<12)return a;
  let same=0;for(let k=1;k<idx.length;k++)if(a[idx[k]]===a[idx[k-1]])same++;
  if(same/(idx.length-1)<DESTAIR.eq)return a;
  const runs=[];for(let k=0;k<idx.length;){let j=k;while(j+1<idx.length&&a[idx[j+1]]===a[idx[k]])j++;runs.push([k,j]);k=j+1}
  let up=true,dn=true;for(let k=1;k<idx.length;k++){if(a[idx[k]]<a[idx[k-1]])up=false;if(a[idx[k]]>a[idx[k-1]])dn=false}
  if(runs.length<(up||dn?DESTAIR.mono:DESTAIR.runs))return a;           // a series that only ever rises (or falls) needs fewer steps to be told from a hold: the battery in whole percent over a slow charge has four or five
  const dur=runs.map(([k,j])=>t[idx[j]]-t[idx[k]]).sort((p,q)=>p-q),med=dur[dur.length>>1]||0,an=[];
  runs.forEach(([k,j],r)=>{const i0=idx[k],i1=idx[j],ta=k>0?(t[idx[k-1]]+t[i0])/2:t[i0],tb=j<idx.length-1?(t[i1]+t[idx[j+1]])/2:t[i1];
    const pv=r>0?a[idx[runs[r-1][0]]]:null,nx=r<runs.length-1?a[idx[runs[r+1][0]]]:null,peak=pv==null||nx==null||(pv<a[i0]&&nx<a[i0])||(pv>a[i0]&&nx>a[i0]);        // a hold is a peak, a valley or an end; a long run between a lower and a higher reading is a slow climb, not a hold
    if(peak&&med>0&&t[i1]-t[i0]>DESTAIR.long*med){an.push([t[i0],a[i0]],[t[i1],a[i1]])}          // a real hold: flat from its first reading to its last
    else if(r===0)an.push([t[i0],a[i0]],[Math.max(t[i0],(ta+tb)/2),a[i0]]);                  // the first run: flat from where the data begins to its centre, then the climb
    else if(r===runs.length-1)an.push([Math.min(t[i1],(ta+tb)/2),a[i0]],[t[i1],a[i1]]);        // the last: the fall to its centre, then flat to where the data ends
    else an.push([(ta+tb)/2,a[i0]])});                                                          // a step: its centre
  const out=a.slice();let m=0;
  for(const i of idx){while(m<an.length-2&&t[i]>an[m+1][0])m++;const [x0,y0]=an[m],[x1,y1]=an[m+1];out[i]=x1<=x0?y0:y0+(y1-y0)*Math.min(1,Math.max(0,(t[i]-x0)/(x1-x0)))}
  return out};
// soften(t, a): the series averaged with a bell-shaped weight over about `sigma` x the usual gap between samples either side (weights renormalised at the ends and across gaps), so a
// jump of one unit between neighbouring samples becomes a short slope. A symmetric average keeps the area under the graph; a flat stretch stays flat; nulls stay null.
const soften=(t,a)=>{
  const idx=[];for(let i=0;i<a.length;i++)if(a[i]!=null&&t[i]!=null)idx.push(i);
  if(idx.length<5)return a;
  const dts=[];for(let k=1;k<idx.length;k++)dts.push(t[idx[k]]-t[idx[k-1]]);dts.sort((p,q)=>p-q);
  const md=dts[dts.length>>1]||1,rd=[];for(let k=0;k<idx.length;){let j=k;while(j+1<idx.length&&a[idx[j+1]]===a[idx[k]])j++;if(j>k)rd.push(t[idx[j]]-t[idx[k]]);k=j+1}rd.sort((p,q)=>p-q);
  const sg=Math.min(DESTAIR.cap*md,Math.max(DESTAIR.sigma*md,DESTAIR.run*(rd[rd.length>>1]||0))),out=a.slice();       // wider where the readings are held longer (up to `cap` gaps)
  const tf=t[idx[0]],tl=t[idx[idx.length-1]];
  for(let k=0;k<idx.length;k++){const i=idx[k],hw=Math.min(3*sg,t[i]-tf,tl-t[i]);let sw=0,sv=0;       // the window never reaches past either end of the series, so the first and last readings stay as they are (a charge that begins and ends at 0 kW)
    for(let m=k;m>=0;m--){const d=t[i]-t[idx[m]];if(d>hw)break;const w=Math.exp(-.5*d*d/(sg*sg));sw+=w;sv+=w*a[idx[m]]}
    for(let m=k+1;m<idx.length;m++){const d=t[idx[m]]-t[i];if(d>hw)break;const w=Math.exp(-.5*d*d/(sg*sg));sw+=w;sv+=w*a[idx[m]]}
    out[i]=sv/sw}
  return out};
let SMS=true;try{SMS=localStorage.getItem("smoothSteps")!=="0"}catch(_){}
// DESTAIR end
// time-axis chart. series: [{k,name,unit,col,axis}], axes: {id:{side:"left"|"right",label,col,min,max}}. `sel` = part drawn solid (others dashed); strip = charging-state bar
function tsChart(host,segs,sel,tz,series,axes,o){
  o=o||{};const all=segs.flatMap(s=>s.t);if(all.length<2){host.innerHTML='<div class="sub">No telemetry file for this charge.</div>';return}
  const ser=series.filter(z=>segs.some(s=>(s[z.k]||[]).some(v=>v!=null)));if(!ser.length){host.innerHTML='<div class="sub">No data for this chart.</div>';return}
  const used=[...new Set(ser.map(z=>z.axis))],nr=used.filter(a=>axes[a].side==="right").length,W=720,H=o.h||260,T=24,B=o.strip?44:30,L=50,R=Math.max(14,48*nr),t0=Math.min(...all),t1=Math.max(...all),X=v=>L+(v-t0)/((t1-t0)||1)*(W-L-R);
  const fm=new Intl.DateTimeFormat("en-AU",{hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false,timeZone:tz||"Australia/Sydney"}),hm=v=>fm.format(new Date(v*1000)).replace(/^24/,"00");
  const ext={};used.forEach(a=>{const v=ser.filter(z=>z.axis===a).flatMap(z=>segs.flatMap(s=>s[z.k].filter(q=>q!=null))),lo=Math.min(...v),hi=Math.max(...v),ax=axes[a],pad=((hi-lo)||1)*.08;
    let a0=ax.min!=null?ax.min:lo-pad,a1=ax.max!=null?ax.max:hi+pad;if(ax.min!=null&&ax.min===0&&hi<=0)a1=1;ext[a]=[a0,a1]});
  const Y=(a,v)=>T+(H-T-B)*(1-(v-ext[a][0])/((ext[a][1]-ext[a][0])||1)),solid=s=>sel==null||s.part===sel,gaps=segs.slice(1).map((s,i)=>[segs[i],s]);
  let h="";
  gaps.forEach(([a,b])=>{const x0=X(a.t[a.t.length-1]),x1=X(b.t[0]);h+=`<rect x="${x0}" y="${T}" width="${Math.max(1,x1-x0)}" height="${H-T-B}" fill="var(--hover)"/>`+(x1-x0>46?`<text x="${(x0+x1)/2}" y="${T+12}" text-anchor="middle">paused ${dur((b.t[0]-a.t[a.t.length-1])/60)}</text>`:"")});
  let ri=0;const pos={};used.forEach(a=>{pos[a]=axes[a].side==="right"?W-R+6+48*(ri++):L-6});
  used.forEach((a,ai)=>{const ax=axes[a],r=ax.side==="right",span=ext[a][1]-ext[a][0];for(let g=0;g<=4;g++){const v=ext[a][0]+span*g/4;h+=`<text x="${pos[a]}" y="${Y(a,v)+4}" text-anchor="${r?"start":"end"}" style="fill:${ax.col}">${n0(v,span<12?1:0)}</text>`+(ai===0?`<line class="grid" x1="${L}" x2="${W-R}" y1="${Y(a,v)}" y2="${Y(a,v)}"/>`:"")}
    h+=`<text x="${r?pos[a]:6}" y="${T-8}" text-anchor="${r?"start":"start"}" style="fill:${ax.col};font-weight:600">${esc(ax.label)}</text>`});
  const path=(s,arr0,a)=>{const arr=SMS?soften(s.t,destair(s.t,arr0)):arr0,P=[];s.t.forEach((t,i)=>{if(arr[i]!=null)P.push([X(t),Y(a,arr[i])])});if(!P.length)return"";
    if(!o.smooth||P.length<3)return P.map((q,i)=>(i?"L":"M")+q[0].toFixed(1)+","+q[1].toFixed(1)).join("");
    let d="M"+P[0][0].toFixed(1)+","+P[0][1].toFixed(1);for(let i=0;i<P.length-1;i++){const p0=P[i-1]||P[i],p1=P[i],p2=P[i+1],p3=P[i+2]||p2;d+=`C${(p1[0]+(p2[0]-p0[0])/6).toFixed(1)},${(p1[1]+(p2[1]-p0[1])/6).toFixed(1)} ${(p2[0]-(p3[0]-p1[0])/6).toFixed(1)},${(p2[1]-(p3[1]-p1[1])/6).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`}return d};
  const edge=(p,q,k,a)=>{const i=p[k].map((v,j)=>[v,j]).filter(z=>z[0]!=null).pop(),j=q[k].map((v,m)=>[v,m]).find(z=>z[0]!=null);return i&&j?`M${X(p.t[i[1]]).toFixed(1)},${Y(a,i[0]).toFixed(1)}L${X(q.t[j[1]]).toFixed(1)},${Y(a,j[0]).toFixed(1)}`:""};
  ser.forEach(z=>{segs.forEach(s=>{h+=`<path d="${path(s,s[z.k],z.axis)}" fill="none" stroke="${z.col}" stroke-width="2" stroke-linejoin="round" ${solid(s)?"":'stroke-dasharray="5 4" opacity=".6"'}/>`});gaps.forEach(([a,b])=>{h+=`<path d="${edge(a,b,z.k,z.axis)}" fill="none" stroke="${z.col}" stroke-width="1.5" stroke-dasharray="2 4"/>`})});
  if(o.strip){const ST={Charging:"#16a34a",Starting:"#84cc16",Complete:"#9aa3b5",NoPower:"#d98a00",Disconnected:"#d4332b",Stopped:"#d98a00"},yy=H-B+4,runs=[];segs.forEach(s=>{let a=0;s.state.forEach((st,i)=>{if(i===s.state.length-1||s.state[i+1]!==st){runs.push([s.t[a],s.t[Math.min(i+1,s.t.length-1)],st]);a=i+1}})});
    h+=runs.map(([a,b,st])=>`<rect x="${X(a)}" y="${yy}" width="${Math.max(1,X(b)-X(a))}" height="7" fill="${ST[st]||"#c7ccd9"}"><title>${esc(st||"?")}</title></rect>`).join("")+`<text x="${L-6}" y="${yy+7}" text-anchor="end" style="font-size:10px">state</text>`}
  for(let i=0;i<=6;i++){const v=t0+(t1-t0)*i/6;h+=`<text x="${X(v)}" y="${H-4}" text-anchor="middle">${hm(v).slice(0,5)}</text>`}
  host.innerHTML=`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${h}<line class="cl" id="cur" y1="${T}" y2="${H-B}" style="display:none"/></svg><div class="sub" style="margin-top:4px">${ser.map(z=>`<span style="margin-right:16px"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${z.col};margin-right:5px"></span>${esc(z.name)}${axes[z.axis].side==="right"?" (right axis)":""}</span>`).join("")}${o.note?" · "+o.note:""}<label style="margin-left:16px;white-space:nowrap" title="Tessie reports some readings in coarse steps (the battery in whole percent): this draws the straight line they really were. The readings you hover over are unchanged."><input type="checkbox" class="sms" ${SMS?"checked":""}> Smooth steps</label></div>`;
  {const cb=host.querySelector(".sms");if(cb)cb.onchange=()=>{SMS=cb.checked;try{localStorage.setItem("smoothSteps",SMS?"1":"0")}catch(_){}tsChart(host,segs,sel,tz,series,axes,o)}}
  const svg=$("svg",host),cur=$("#cur",host),pts=[];segs.forEach(s=>s.t.forEach((t,i)=>pts.push([t,s,i])));
  svg.onmousemove=ev=>{const r=svg.getBoundingClientRect(),x=(ev.clientX-r.left)/r.width*W;if(x<L||x>W-R){svg.onmouseleave();return}
    const tv=t0+(x-L)/(W-L-R)*(t1-t0);let b=1e18,bp=null;pts.forEach(p=>{const d=Math.abs(p[0]-tv);if(d<b){b=d;bp=p}});const [t,s,i]=bp;cur.setAttribute("x1",X(t));cur.setAttribute("x2",X(t));cur.style.display="";
    showTip(ev,`<b>${hm(t)}</b>${s.state[i]?" · "+esc(s.state[i]):""}<br>`+ser.map(z=>`<span style="color:${z.col}">●</span> ${esc(z.name)}: ${s[z.k][i]==null?"–":n0(s[z.k][i],z.dec==null?1:z.dec)+" "+esc(z.unit)}`).join("<br>"))};
  svg.onmouseleave=()=>{cur.style.display="none";hideTip()};
}

// generic x/y chart with named axes and dashed estimates (power vs SoC, electrical profile)
function lineChart(host,series,axes,xlabel,xfmt){
  const S=series.filter(s=>s.x&&s.x.length>1);if(!S.length){host.innerHTML='<div class="sub">Nothing to plot.</div>';return}
  const W=720,H=260,L=52,R=54,T=26,B=34,xs=S.flatMap(s=>s.x),x0=Math.min(...xs),x1=Math.max(...xs),X=v=>L+(v-x0)/((x1-x0)||1)*(W-L-R);
  const ext={};Object.keys(axes).forEach(a=>{const v=S.filter(s=>s.axis===a).flatMap(s=>s.y.filter(z=>z!=null));if(v.length){const lo=Math.min(...v),hi=Math.max(...v);ext[a]=[a==="power"||a==="amp"||a==="soc"?Math.min(0,lo):lo-(hi-lo)*.1,hi+(hi-lo||1)*.08]}});
  const Y=(a,v)=>T+(H-T-B)*(1-(v-ext[a][0])/((ext[a][1]-ext[a][0])||1));
  let h="";const side={left:0,right:0};
  Object.keys(ext).forEach(a=>{const ax=axes[a],xr=ax.side==="right"?W-R+6:L-6;side[ax.side]++;for(let g=0;g<=4;g++){const v=ext[a][0]+(ext[a][1]-ext[a][0])*g/4;h+=`<text x="${xr}" y="${Y(a,v)+4}" text-anchor="${ax.side==="right"?"start":"end"}" style="fill:${ax.col}">${n0(v,ext[a][1]-ext[a][0]<20?1:0)}</text>`+(a===Object.keys(ext)[0]?`<line class="grid" x1="${L}" x2="${W-R}" y1="${Y(a,v)}" y2="${Y(a,v)}"/>`:"")}
    h+=`<text x="${ax.side==="right"?W-4:6}" y="${T-10}" text-anchor="${ax.side==="right"?"end":"start"}" style="fill:${ax.col};font-weight:600">${esc(ax.label)}</text>`});
  for(let g=0;g<=6;g++){const v=x0+(x1-x0)*g/6;h+=`<text x="${X(v)}" y="${H-B+16}" text-anchor="middle">${xfmt?xfmt(v):n0(v)}</text>`}
  h+=`<text x="${(L+W-R)/2}" y="${H-4}" text-anchor="middle" style="fill:var(--mut)">${esc(xlabel)}</text>`;
  S.forEach(s=>{let d="";s.x.forEach((x,i)=>{const v=s.y[i];if(v!=null)d+=(d?"L":"M")+X(x).toFixed(1)+","+Y(s.axis,v).toFixed(1)});h+=`<path d="${d}" fill="none" stroke="${s.col}" stroke-width="2" ${s.dash?'stroke-dasharray="6 4" opacity=".75"':""} stroke-linejoin="round"/>`});
  host.innerHTML=`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${h}<line class="cl" id="cur" y1="${T}" y2="${H-B}" style="display:none"/></svg><div class="sub" style="margin-top:4px">${[...new Map(S.map(s=>[s.name,s])).values()].map(s=>`<span style="margin-right:14px"><span style="color:${s.col}">${s.dash?"╌╌":"──"}</span> ${esc(s.name)}</span>`).join("")}</div>`;
  const svg=$("svg",host),cur=$("#cur",host);
  svg.onmousemove=ev=>{const r=svg.getBoundingClientRect(),x=(ev.clientX-r.left)/r.width*W;if(x<L||x>W-R){svg.onmouseleave();return}const xv=x0+(x-L)/(W-L-R)*(x1-x0);cur.setAttribute("x1",X(xv));cur.setAttribute("x2",X(xv));cur.style.display="";
    showTip(ev,`<b>${xfmt?xfmt(xv):n0(xv,1)}</b> ${esc(xlabel.split(" ")[0].toLowerCase()==="state"?"%":"")}<br>`+S.map(s=>{let bi=-1,bd=1e18;s.x.forEach((q,i)=>{const d=Math.abs(q-xv);if(d<bd&&s.y[i]!=null){bd=d;bi=i}});return bi<0||bd>(x1-x0)/12?"":`<span style="color:${s.col}">●</span> ${esc(s.name)}: ${n0(s.y[bi],1)} ${esc(s.unit)}`}).filter(Boolean).join("<br>"))};
  svg.onmouseleave=()=>{cur.style.display="none";hideTip()};
}

// the lines under "Charger power and battery": what was recorded, the 20 → 80 % estimate and what it rests on, what it cost - one idea per line
function winBlock(w,lo=20,hi=80){
  if(!w)return "";
  const head=`<b>${lo}% → ${hi}%</b> `;
  if(w.measured)return `<div class="cs-r">${head}${n0(w.minutes,1)} min <span class="pill ok">measured</span></div>`;
  if(w.minutes==null)return `<div class="cs-r">${head}<span class="sub">${esc(w.text||"")}</span></div>`;
  const src=(w.sources||[]).map(esc).join("; ");
  const why=[w.covered?`This session covered ${esc(w.covered)}.`:"",w.n_hist!=null?`The other ${w.n_hist} of ${w.n_total} percent steps come from `+(src||"earlier sessions")+".":"",
    w.factor!=null?`Scaled ×${w.factor.toFixed(2)} to this session's own pace.`:"Not scaled: too few steps in common with that history to compare this session's pace.",
    w.thin!=null?`Indicative only - this session covered just ${w.thin} of the ${w.n_total} steps.`:"",w.held?"Steps no session reached reuse the nearest one.":""].filter(Boolean);
  return `<div class="cs-r">${head}about ${n0(w.minutes)} min <span class="pill warn">estimate</span></div><div class="cs-w">${why.join(" ")}</div>`;
}
function chartSub(p,part,cur){
  const xs=(part?[part]:p.parts).filter(x=>x.tel),n=xs.reduce((a,x)=>a+(+x.tel.samples||0),0),mn=xs.reduce((a,x)=>a+(x.tel.min||0),0),pk=Math.max(0,...xs.map(x=>x.tel.peak||0)),av=xs.length&&mn?xs.reduce((a,x)=>a+(x.tel.avg||0)*(x.tel.min||0),0)/mn:null;
  const cost=part?(part.icost!=null?part.icost:part.ocost!=null?part.ocost:part.tcost):p.cost,rate=part?(part.irate!=null?part.irate:part.ocost!=null?part.orate:part.trate):p.rate,kw=part?(part.disp||part.kwh):(p.disp||p.kwh);
  const rec=n?`<div class="cs-r">${n} samples over ${n0(mn,1)} min · peak <b>${n0(pk,1)} kW</b>${av?" · average <b>"+n0(av,1)+" kW</b>":""}</div>`:"";
  const win=cur?(cur.winfo?winBlock(cur.winfo):cur.window?`<div class="cs-r">${esc(cur.window)}</div>`:""):"";
  const paid=kw&&cost!=null?`<div class="cs-r"><b>${n0(kw,2)} kWh</b> for <b>$${n0(cost,2)}</b> AUD${rate?" · $"+n0(rate,2)+"/kWh":""}</div>`:"";
  return `<div class="cs">${rec}${win}${paid}</div>`;
}
// forward and back through a set of charges: the charges of one park, or the Charges list as filtered (kept by the page that opened this charge, dropped when the user leaves the charge pages)
function chargeSet(id,pid){let s=null;try{s=JSON.parse(sessionStorage.getItem("chargeSet")||"null")}catch(e){}if(!s||!s.ids||s.ids.length<2)return null;
  const i=s.ids.findIndex(x=>String(x)===String(id)||String(x)===String(pid));return i<0?null:{ids:s.ids,i,label:s.label}}
const chargeNavHtml=c=>{if(!c)return "";const go=j=>`onclick="NAVREPL=true;location.hash='#/charge/${encodeURIComponent(c.ids[j])}'"`;      // an earlier / later charge REPLACES this one in the way back: ← still leads to the Charges list, however many were cycled through
  return `<div class="bar cnav"><button class="chip" ${c.i>0?go(c.i-1):"disabled"} title="Earlier charge">‹</button><span class="sub">Charge ${c.i+1} of ${c.ids.length} · ${esc(c.label)}</span><button class="chip" ${c.i<c.ids.length-1?go(c.i+1):"disabled"} title="Later charge">›</button></div>`};
// home (Evnex) charges: how much of the car's power was solar and how much was bought from the grid.
// Same split the cost model uses (lib/pv_history_db.py): in each 15-minute meter reading, the share of the house's use that was met by its own solar (self-consumed / consumption),
// applied to the car's power. The dashed line is the solar left over after the house in that reading, from the car's own energy and the meter. An estimate, labelled as one.
// Evnex does not keep which mode a session ran in (its status call reports only the current one), so this is read from the car's recorded charger current:
// a current that never moves is Override (or a fixed amp setting); a current that follows the sun is solar excess control, where the charger's own clamp sets the amps.
function modeLine(segs){
  const A=segs.flatMap(g=>g.t.map((t,i)=>g.state&&g.state[i]==="Charging"&&g.amps&&g.amps[i]!=null&&g.amps[i]>=5?Math.round(g.amps[i]):null)).filter(v=>v!=null);
  if(A.length<10)return"";const lv=[...new Set(A)].sort((a,b)=>a-b),top=lv[lv.length-1];
  return lv.length<=2?`Charger current held at ${top} A the whole time, which looks like Override (charge regardless of solar) or a fixed amp setting.`
    :`Charger current moved between ${lv[0]} and ${top} A, which looks like solar excess control (the charger's clamp sets the amps from the spare solar).`}
function solarCard(D,p,part){
  const S=D.sources;if(!S||!S.buckets||!S.buckets.length)return"";
  const segs=(D.segments||[]).filter(g=>(!part||g.part===part.id)&&g.t&&g.t.length>1);if(!segs.length)return"";
  const Bk=S.buckets.map(b=>Object.assign({},b,{car:0,w:b.w||900})),bi=t=>Bk.find(b=>t>=b.t&&t<b.t+b.w);
  let unk=0;
  segs.forEach(g=>{for(let i=0;i<g.t.length-1;i++){const dt=g.t[i+1]-g.t[i],a=g.kw[i],c=g.kw[i+1];if(dt<=0||dt>900||a==null||c==null)continue;
    const e=(a+c)/2*dt/3600,b=bi(g.t[i]);if(b)b.car+=e;if(!b||b.f==null)unk+=e}});
  let sol=0,grid=0;
  Bk.forEach(b=>{b.fs=b.f;if(b.car>0&&b.f!=null){b.so=b.car*b.f;b.gr=b.car-b.so;sol+=b.so;grid+=b.gr}});
  const known=sol+grid;if(!(known+unk>0))return"";
  const pc=known>0?100*sol/known:null;
  const all=segs.flatMap(g=>g.t),t0=Math.min(...all),t1=Math.max(...all),W=720,H=210,T=14,Bt=26,L=50,R=14,
    ymax=Math.max(1,...segs.flatMap(g=>g.kw.filter(v=>v!=null)))*1.1,X=t=>L+(t-t0)/((t1-t0)||1)*(W-L-R),Y=v=>T+(H-T-Bt)*(1-Math.min(v,ymax)/ymax),y0=Y(0);
  const fm=new Intl.DateTimeFormat("en-AU",{hour:"2-digit",minute:"2-digit",hour12:false,timeZone:p.tz||"Australia/Sydney"}),hm=t=>fm.format(new Date(t*1000)).replace(/^24/,"00");
  const SOL="#eab308",GRD="#2563eb",SPARE="#a16207";let h="";
  for(let g=0;g<=4;g++){const v=ymax*g/4;h+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L-6}" y="${Y(v)+4}" text-anchor="end">${n0(v,ymax<12?1:0)}</text>`}
  h+=`<text x="6" y="${T-3}" style="font-weight:600">Power (kW)</text>`;
  segs.forEach(g=>{const P=g.t.map((t,i)=>[t,g.kw[i]]).filter(z=>z[1]!=null);if(P.length<2)return;
    const top=P.map(z=>X(z[0]).toFixed(1)+","+Y(z[1]).toFixed(1)).join(" "),x1=X(P[P.length-1][0]).toFixed(1),x0=X(P[0][0]).toFixed(1);
    h+=`<polygon points="${x0},${y0} ${top} ${x1},${y0}" fill="${GRD}" opacity=".85"/>`;
    h+=`<polygon points="${x0},${y0} ${P.map(z=>{const b=bi(z[0]),f=b&&b.fs!=null?b.fs:0;return X(z[0]).toFixed(1)+","+Y(z[1]*f).toFixed(1)}).join(" ")} ${x1},${y0}" fill="${SOL}"/>`});
  const sp=Bk.filter(b=>b.t+b.w>t0&&b.t<t1&&b.prod!=null&&b.cons!=null).map(b=>{const v=Math.max(0,b.prod-(b.cons-b.car))*3600/b.w,xa=X(Math.max(b.t,t0)),xb=X(Math.min(b.t+b.w,t1));return `M${xa.toFixed(1)},${Y(v).toFixed(1)}L${xb.toFixed(1)},${Y(v).toFixed(1)}`}).join("");
  h+=`<path d="${sp}" fill="none" stroke="${SPARE}" stroke-width="1.6" stroke-dasharray="4 3"/>`;
  Bk.forEach(b=>{const a=Math.max(b.t,t0),z=Math.min(b.t+b.w,t1);if(z<=a)return;
    h+=`<rect x="${X(a)}" y="${T}" width="${X(z)-X(a)}" height="${H-T-Bt}" fill="transparent"><title>${hm(b.t)}–${hm(b.t+b.w)} · car ${n0(b.car,2)} kWh${b.fs!=null?": "+n0(b.so,2)+" solar, "+n0(b.gr,2)+" grid":""} · house with the car used ${n0(b.cons,2)} kWh · solar produced ${n0(b.prod,2)} kWh · bought from the grid ${n0(b.buy,2)} kWh</title></rect>`});
  for(let i=0;i<=6;i++){const t=t0+(t1-t0)*i/6;h+=`<text x="${X(t)}" y="${H-6}" text-anchor="middle">${hm(t)}</text>`}
  const c=S.cli||{},prov=(S.buckets[0]&&S.buckets[0].provider)||c.pv_provider_display_name||"the solar meter";
  const lines=[modeLine(segs),`An estimate: ${esc(String(prov))} gives the share of the house's use that was solar in each 15 minutes, and that share is applied to the car's power, so the split changes in steps. This is the split the charge cost uses. The dashed line is the solar left after the house, which the car could have used.`,
    unk>0.005?`${n0(unk,2)} kWh fell in minutes with no meter reading and is left out of the split.`:"",
    c.solar_pct!=null?`Evnex reports ${n0(c.solar_pct)}% solar for this session.`:"",
    c.base_cost_incl_gst!=null&&c.pv_adjusted_cost_incl_gst!=null?`Evnex's cost with solar: ${money(c.pv_adjusted_cost_incl_gst)} against ${money(c.base_cost_incl_gst)} from the grid alone.`:""].filter(Boolean);
  const dot=(c,t)=>`<span style="margin-right:16px"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${c};margin-right:5px"></span>${t}</span>`;
  return `<div class="card"><h2 style="margin-top:0">Where the energy came from</h2>
   <div class="tiles tiles2">${tile(n0(sol,2)+" kWh","from solar"+(pc!=null?" · "+n0(pc)+"%":""))}${tile(n0(grid,2)+" kWh","from the grid"+(pc!=null?" · "+n0(100-pc)+"%":""))}</div>
   <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;margin-top:8px">${h}</svg>
   <div class="sub" style="margin-top:4px">${dot(GRD,"Charger power from the grid")}${dot(SOL,"Charger power from solar")}${dot(SPARE,"Solar left after the house")}</div>
   <div class="cs" style="margin-top:6px">${lines.map(x=>`<div class="cs-r">${x}</div>`).join("")}</div></div>`}
// "Is this the right charger?": a public charge is matched to the nearest listed charger, which is a guess when two sit side by side. The chips save this spot as a place marked "a charger is here" (network, free or priced), which then wins for charges there.
let FXC=[];
const FXSRC={plugshare:"PlugShare",destination:"Tesla Destination",chargefox:"Chargefox list",evie:"Evie",evx:"EVX",bppulse:"bp pulse",personal:"personal",consolidated:"charger list"};
// Which charger did this charge use? The saved place is where the car was parked; if it was charged, the place lists its chargers (Tesla Destination and Chargefox can sit side by side)
// and the charge records which one. A charger the place does not list yet is added to it from the nearby registries, with what they say about it.
const fixChargerCard=(p,pkey)=>{if(p.home||p.kind==="supercharger"||p.lat==null)return "";FXC=[];const site=p.site,have=new Set(((site&&site.chargers)||[]).map(c=>String(c.name).toLowerCase())),add=o=>(FXC.push(o),FXC.length-1),
  near=(p.near||[]).filter(n=>!have.has(String(n.name).toLowerCase())),listedFree=n=>(n.info||{}).price===0||(n.info||{}).ps_price===0,saved=pkey&&pkey.startsWith("p:")?pkey.slice(2):"";
  const price=i=>i.price==null?"":i.price===0?"price listed: free":"price listed: "+money(i.price)+"/kWh",
  facts=n=>{const i=n.info||{};return [i.stalls?i.stalls+" stall"+(i.stalls>1?"s":""):"",i.kw?n0(i.kw)+" kW":"",i.connectors,i.access,i.hours,price(i),i.price_text,i.idle_fee?"idle fee "+money(i.idle_fee)+"/min":"",i.score!=null?"PlugShare score "+i.score:"",i.seen?"checked "+i.seen:""].filter(Boolean).map(esc).join(" · ")},
  src=n=>(n.sources||[]).map(x=>FXSRC[x]||x).join(" + "),
  chosen=site?(site.chosen||(site.ambiguous?"":site.chargers[0].name)):"",
  mine=site?site.chargers.map(c=>`<button class="btn${c.name===chosen?" pri":""}" data-fx="${add({act:"pick",charger:c.name})}">${esc(c.name)} · ${esc(c.network||"")} · ${c.free?"free":(c.rate_schedules||[]).length?"price by time":c.rate_per_kwh!=null?money(c.rate_per_kwh)+"/kWh"+(c.gst==="ex"?" + GST":""):"price not set"}</button>`).join(" "):"",
  addBtn=n=>`<button class="btn" data-fx="${add({act:"add",place:saved,charger:{name:n.name,network:n.network,free:listedFree(n)}})}">${saved?"Add and use":"Save a place with"}: ${esc(n.network)} ${esc(n.name)}${listedFree(n)?" (free)":""}</button>`;
  return `<div class="card"><h2 style="margin-top:0">${site?(site.ambiguous?"Which charger did you use?":"Charger used"):"Which charger was this?"}</h2>
   <div class="sub">${site?`Parked at ${saved?`<a href="#/place/${encodeURIComponent(pkey)}">${esc(saved)}</a>`:"a saved place"}, which has ${site.chargers.length} charger${site.chargers.length>1?"s":""}.${site.ambiguous?" Nothing tells them apart (no invoice names one, and the speed fits both): pick the one you plugged into, and no price is assumed until you do.":" "+({chosen:"You picked this one.",invoice:"Decided from the invoice.",speed:"Decided from the speed: only this charger can deliver it.",default:"This is the place's usual charger.",only:"The only charger here."}[site.how]||"")}${p.free?" It is free, so no invoice is expected.":""}`:`Matched to <b>${esc(p.place)}</b>${p.network?" · "+esc(p.network):""} by position, which is a guess when chargers sit side by side.${saved?"":" Not at a saved place yet."}`}</div>
   ${site?`<div class="bar">${mine}</div>${saved&&site.chargers.length>1?'<label class="sub"><input type="checkbox" id="fxall"> Use this one for every charge here that nothing tells apart (otherwise only this charge)</label>':""}`:""}
   ${near.length?`<div class="sub" style="margin-top:8px">${site?"Also listed within 150 m:":"Listed within 150 m (nearest first):"}</div>`:""}
   ${near.map(n=>`<div class="cs-r" style="margin-top:6px"><b>${esc(n.name)}</b> · ${esc(n.network)} · ${n.dist} m <span class="sub">(${esc(src(n))})</span>${(n.info||{}).address?`<div class="sub">${esc(n.info.address)}</div>`:""}<div class="sub">${facts(n)}${(n.info||{}).url?` · <a href="${esc(n.info.url)}" target="_blank" rel="noopener">link</a>`:""}</div><div class="bar" style="margin-top:4px">${addBtn(n)}</div></div>`).join("")}
   <div class="bar">${site?"":`<button class="btn" data-fx="${add({act:"add",place:saved,charger:{name:p.place,network:p.network,free:true}})}">It is free (no invoice)</button>`} <button class="btn" data-fx="${add({act:"add",place:saved,charger:{name:"",network:"",free:false},edit:true})}">Another charger…</button></div>
   <div id="fxmsg" class="sub"></div></div>`};
const fxPush=async id=>{for(let i=0;i<90;i++){try{const j=await (await fetch("/api/chargebook")).json(),q=j.push;if(q&&String(q.id)===String(id)&&q.state!=="running")return q}catch(_){}await new Promise(z=>setTimeout(z,1500))}return null};      // the charge's cost going to Tessie (the book's push state): wait for it to finish
const fxWait=async t=>{for(let i=0;i<60;i++){await new Promise(z=>setTimeout(z,1500));try{const j=await (await fetch("/api/chargebook")).json();if(j.status==="ready"&&j.book&&j.book.built*1000>=t-2000)return true}catch(_){}}return false};
document.addEventListener("click",async e=>{const b=e.target.closest&&e.target.closest("[data-fx]");if(!b)return;const o=FXC[+b.dataset.fx],pg=window.FXP;if(!o||!pg)return;const m=$("#fxmsg"),say=(t,bad)=>{if(m){m.textContent=t;m.style.color=bad?"var(--bad)":""}};
  const post=async(u,body)=>(await fetch(u,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})).json();
  if(o.act==="add"&&(!o.place||o.edit)){          // no saved place here yet (or a charger to type in): the Places form, with this charger filled in
    try{sessionStorage.setItem("placePrefill",JSON.stringify(o.place?{}:{name:pg.place,lat:pg.lat,lon:pg.lon,radius_m:60,keywords:[],notes:"Saved from the charge on "+pg.day,chargers:o.charger.name||o.charger.network?[o.charger]:[]}))}catch(_){}
    location.hash=o.place?"#/place/"+encodeURIComponent("p:"+o.place):"#/place/@new";return}
  const t=Date.now();say("Saving…");b.disabled=true;
  try{const r=o.act==="pick"?await post("/api/chargebook/charger",{id:pg.id,charger:o.charger,all:!!($("#fxall")&&$("#fxall").checked),place:(window.FXK||"").replace(/^p:/,"")}):await post("/api/places/charger",{place:o.place,charger:o.charger,charge:pg.id});
    if(!r.ok){say("Not saved: "+(r.error||"?"),1);b.disabled=false;return}
    bust();const pu=(r.set&&r.set.push)||r.push;let t2=t;
    if(pu==="started"||pu==="queued"){say("Saved. Sending the cost to Tessie…");const ps=await fxPush(pg.id);if(ps){say(ps.msg);await new Promise(z=>setTimeout(z,1200))}t2=Date.now()}
    else if(pu==="skipped")say("Saved. The cost could not be sent to Tessie (this charge has no start time).");
    else say("Saved. Updating the charges…");
    await fxWait(t2);bust();NAVREPL=true;route()}catch(err){say("Could not reach the app: "+err);b.disabled=false}});
async function pageCharge(id,pid){
  loading("detail");const [B0,D]=await Promise.all([bookWithRaw(),fetch("/api/chargebook/"+encodeURIComponent(id)+(pid?"?part="+encodeURIComponent(pid):"")).then(r=>r.ok?r.json():null).catch(()=>null)]);
  if(!B0.book){bookWait(B0,"Charge",()=>pageCharge(id,pid));return}
  if(!D||!D.plug){return pageChargeBasic(id)}
  const p=D.plug;window.FXP=p;window.FXK=(B0.book.plugs.find(z=>z.id===p.id)||p).pkey||"";const part=D.part&&p.parts.find(x=>x.id===D.part),v=part||p,multi=p.parts.length>1,raw=B0.book.plugs.find(z=>z.id===p.id)||p;
  const where=raw.where||p.place,end=addMin(v.hm,part?part.min:p.span),inv=p.invoice,cur=D.curves&&!D.curves.error?D.curves:null;
  const eff=v.disp&&v.kwh?100*v.kwh/v.disp:null,costv=part?(part.icost!=null?part.icost:part.ocost!=null?part.ocost:part.tcost):p.cost,ratev=part?(part.irate!=null?part.irate:part.ocost!=null?part.orate:part.trate):p.rate,minv=part?part.min:p.min;
  const links=multi?p.parts.map((x,i)=>`<a class="chip ${part&&part.id===x.id?"on":""}" href="#/charge/${p.id}/${x.id}" style="text-decoration:none">Part ${i+1} · ${x.hm}</a>`).join(" "):"";
  const amps=D.segments[0]&&D.segments[0].amps_src==="pack";
  main.innerHTML=(part?crumbs("#/charge/"+p.id,"the whole charge ("+p.parts.length+" parts)"):crumbs("#/charges","Charges"))+chargeNavHtml(chargeSet(id,p.id))+`<h1>${whereLink({pkey:raw.pkey,place:where,addr:p.addr})}${part?` <span class="sub" style="font-size:15px">· part ${p.parts.indexOf(part)+1} of ${p.parts.length}</span>`:""}</h1>
   <div class="sub">${dayName(v.day)} · ${v.hm} – ${end} · ${p.est&&p.est.min&&!p.span?"≈ "+dur(p.est.min):dur(part?part.min:p.span)}${multi&&!part?" plugged in":""} · ${esc(p.network||(p.kind==="supercharger"?"Supercharger":p.kind==="dc"?"DC fast charger":"AC charging"))} · ${esc(String(p.status||"").replace(/[^\x20-\x7e]/g,"").trim())}${raw.pkey?' · <a href="#/place/'+encodeURIComponent(raw.pkey)+'">what is around here</a>':""}</div>
   ${p.est&&!part?`<div class="sub" style="color:var(--warn)">No Tessie record for this charge: the time, battery added and range are placeholder averages of ${p.est.n} other ${p.kind==="supercharger"?"Supercharger":"DC"} charges, not real figures.${p.est.range?" Range added: ≈ "+n0(p.est.range)+" km.":""}</div>`:""}
   ${multi?`<div class="bar"><a class="chip ${part?"":"on"}" href="#/charge/${p.id}" style="text-decoration:none">Whole charge</a>${links}<span class="sub">Tessie recorded this plug-in as ${p.parts.length} sessions; it is one charge with one invoice.</span></div>`:""}
   ${await alertsHere(p)}${fixChargerCard(p,raw.pkey)}
   <div class="chgrid"><div class="chl">
     <div class="card"><h2 style="margin-top:0">Charger power and battery</h2><div class="sub" style="margin-bottom:6px">${chartSub(p,part,cur)}</div><div id="tc"></div></div>
     ${solarCard(D,p,part)}
     <div class="card"><h2 style="margin-top:0">Pack temperature, current and voltage</h2><div id="tv"></div></div>
     <div class="card"><h2 style="margin-top:0">Power against state of charge</h2>${cur?`<div class="sub" style="margin-bottom:6px"><div class="cs">${[cur.hardware&&cur.tier?esc(cur.hardware)+" · "+esc(cur.tier)+(cur.cap?" · "+n0(cur.cap)+" kW cap":"")+(cur.stalls?" · "+cur.stalls+" stalls":""):"",esc(cur.caption||"")].filter(Boolean).map(x=>`<div class="cs-r">${x}</div>`).join("")}</div></div>`:""}<div id="cc"></div></div>
     <div class="card"><h2 style="margin-top:0">Pack voltage and current, with history</h2><div id="pc"></div></div>
     <div class="card"><h2 style="margin-top:0">Where</h2><div class="map" id="mp"></div><div class="sub" style="margin-top:8px">${esc(p.addr||"")}</div></div>
   </div><div class="chr2">
     <div class="tiles tiles2">${tile("+"+n0(v.kwh,1)+" kWh","into the battery")}${p.est&&p.est.pct&&!part&&!v.b1?tile("≈ +"+n0(p.est.pct)+"%","battery (placeholder)"):tile(n0(v.b0)+"% → "+n0(v.b1)+"%","battery")}${tile(money(costv),(ratev!=null?money(ratev)+"/kWh · ":"")+(inv&&!part?"invoice total":part&&v.icost!=null?"invoice share":(part?part.ocost!=null:p.ocost!=null)?"opportunity cost":"Tessie cost"))}${tile(v.disp!=null?n0(v.disp,1)+" kWh":"–","from the charger"+(inv&&!part?" (invoice)":""))}${tile(eff?n0(eff,1)+"%":"–","efficiency")}${tile(v.peak?n0(v.peak)+" kW":"–","peak"+(minv&&v.kwh?" · avg "+n0(v.kwh*60/minv)+" kW":""))}${tile(v.kmh?n0(v.kmh)+" km/h":"–","range recovered per hour")}${tile(syncPillText(part?part.sync:p.sync),"cost in Tessie")}</div>
     ${multi&&!part?`<div class="card"><h2 style="margin-top:0">The ${p.parts.length} Tessie records</h2>${partsTable(p)}</div>`:""}
     <div class="card"><h2 style="margin-top:0">Invoice and Tessie</h2>${invoiceCard(p,part)}</div>
     <div class="card"><h2 style="margin-top:0">Where the energy went</h2>${energyCard(p,part)}</div>
     <div class="card"><h2 style="margin-top:0">Telemetry</h2>${telCard(p,part)}</div>
   </div></div>`;
  wireAlerts(main);
  miniMap($("#mp"),raw.raw?raw.raw.lat:(+p.lat||null),raw.raw?raw.raw.lon:(+p.lon||null),"#16a34a");
  const sel=part?part.id:null;
  tsChart($("#tc"),D.segments,sel,p.tz,[{k:"kw",name:"Charger power",unit:"kW",col:"#2563eb",axis:"p",dec:0},{k:"pct",name:"Battery level",unit:"%",col:"#f59e0b",axis:"b",dec:0}],{p:{side:"left",label:"Charger power (kW)",col:"#2563eb",min:0},b:{side:"right",label:"Battery (%)",col:"#f59e0b"}},{h:300,strip:true,smooth:true,note:"times on the charger's clock; dashed = "+(sel==null?"the pause between records (the plug stayed in)":"the rest of the same charge")});
  tsChart($("#tv"),D.segments,sel,p.tz,[{k:"tmax",name:"Pack temperature (max)",unit:"°C",col:"#d4332b",axis:"t",dec:1},{k:"pack_v",name:"Pack voltage",unit:"V",col:"#2563eb",axis:"v",dec:0},{k:"amps",name:amps?"Current (pack)":"Current",unit:"A",col:"#8b5cf6",axis:"a",dec:0}],{t:{side:"left",label:"Temp (°C)",col:"#d4332b"},v:{side:"right",label:"Volts",col:"#2563eb"},a:{side:"right",label:"Amps",col:"#8b5cf6",min:0}},{h:280,smooth:true,note:amps?"a DC charger reports 0 A on the AC side, so the pack current is shown":""});
  const AX={power:{label:"Charger power (kW)",col:"#2563eb",side:"left"},temp:{label:"Pack temperature (°C)",col:"#1baf7a",side:"right"}},COL={"Charger power":"#2563eb","Rest of this charge":"#7aa7ee","Estimated from other sessions":"#2563eb","Pack temperature":"#1baf7a","Pack voltage":"#2563eb","Pack current":"#e8792b"};
  const mk=s=>Object.assign({},s,{col:COL[s.name]||"#6a7385"});
  if(cur){lineChart($("#cc"),cur.curve.map(mk),AX,"State of charge (%)",q=>n0(q)+"%");
    lineChart($("#pc"),cur.profile.map(mk),{volt:{label:"Pack voltage (V)",col:"#2563eb",side:"left"},amp:{label:"Pack current (A)",col:"#e8792b",side:"right"}},"Elapsed time (min)",q=>n0(q)+" min")}
  else{$("#cc").innerHTML=$("#pc").innerHTML='<div class="sub">No telemetry file for this charge.</div>'}
}
const syncPillText=s=>s==="synced"?"Yes":s==="pending"?"No":s==="partial"?"Partly":"n/a";
async function alertsHere(p){const out=[];for(const id of [p.id,...p.parts.map(x=>x.id)]){(await alertsFor("charge",id)).forEach(e=>out.push(e))}return alertsCard([...new Map(out.map(e=>[e.id,e])).values()].sort((a,b)=>b.t0-a.t0),"charge")}
function partsTable(p){
  const rows=p.parts.map((x,i)=>{const gap=i?`<tr><td colspan="7" class="sub" style="text-align:center">paused ${dur((x.t0-p.parts[i-1].t1)/60)} - the plug stayed in</td></tr>`:"";
    return gap+`<tr class="chs" data-go="${x.id}" style="cursor:pointer"><td class="l">Part ${i+1} · ${x.hm}</td><td>${dur(x.min)}</td><td>${n0(x.b0)}→${n0(x.b1)}%</td><td>${x.peak==null?"–":n0(x.peak)}</td><td>${n0(x.kwh,2)}</td><td>${money(x.icost!=null?x.icost:x.ocost!=null?x.ocost:x.tcost)}</td><td>${syncPill(x.sync)}</td></tr>`}).join("");
  setTimeout(()=>$$("[data-go]").forEach(tr=>tr.onclick=()=>location.hash="#/charge/"+tr.dataset.go),0);
  return `<table><thead><tr><th class="l">Record</th><th>Time</th><th>Battery</th><th>Peak kW</th><th>kWh</th><th>Cost</th><th>Tessie</th></tr></thead><tbody>${rows}<tr><td class="l"><b>Whole charge</b></td><td><b>${dur(p.min)}</b></td><td><b>${n0(p.b0)}→${n0(p.b1)}%</b></td><td><b>${p.peak==null?"–":n0(p.peak)}</b></td><td><b>${n0(p.kwh,2)}</b></td><td><b>${money(p.cost)}</b></td><td>${syncPill(p.sync)}</td></tr></tbody></table>`;
}
function invoiceCard(p,part){
  const inv=p.invoice,kv=(a,b)=>b==null||b===""?"":`<tr><td>${a}</td><td>${b}</td></tr>`;
  const oms=(part?[part]:p.parts).map(x=>x.omodel).filter(Boolean),omLine=m=>[m.tier1_kwh>0.005?`${n0(m.tier1_kwh,2)} kWh solar at ${rate(m.tier1_rate)}/kWh`:"",m.tier2_kwh>0.005?`${n0(m.tier2_kwh,2)} kWh solar at ${rate(m.tier2_rate)}/kWh`:"",m.grid_kwh>0.005?`${n0(m.grid_kwh,2)} kWh grid at ${rate(m.usage_rate)}/kWh + GST`:""].filter(Boolean).join(" · ")+(m.before_kwh!=null?` · ${n0(m.before_kwh,2)} kWh already exported that day`:"");
  let h="";
  if(inv){h+=`<table class="kv"><tbody>${kv("Invoice",esc(inv.number||""))}${kv("Date",esc(inv.date||""))}${kv("Network",esc(inv.network||""))}${kv("Location",esc(inv.location||""))}${kv("Energy invoiced",inv.kwh!=null?n0(inv.kwh,2)+" kWh":"")}${kv("Rate",inv.rate!=null?rate(inv.rate)+"/kWh"+(inv.gross_rate!=null&&inv.gross_rate!==inv.rate?" (gross "+rate(inv.gross_rate)+")":""):"")}${kv("GST included",money(gstOf(inv.total)))}${kv("Total",`<b>${money(inv.total)}</b>`)}${inv.file?kv("File",`<a href="/api/invoice/${encodeURIComponent(inv.file)}" target="_blank">${esc(inv.file)}</a>`):""}</tbody></table>`}
  else h+=`<div class="sub">${p.home?(oms.length?"Home charging is not invoiced; the cost is the feed-in credit the solar share would have earned, plus the grid share at the usage rate.":"Home charging is not invoiced; the cost here is the Tessie estimate."):p.invoice_only?"":"No invoice has been matched to this charge."}</div>`;
  if(!p.home){h+=`<h2>Tessie</h2><table><thead><tr><th class="l">Record</th><th>Tessie id</th><th>Tessie's cost at last sync</th><th>Sent by us</th><th>${inv?"Invoice share":"Our figure"}</th><th>Status</th></tr></thead><tbody>${p.parts.map((x,i)=>`<tr${part&&part.id!==x.id?' style="opacity:.55"':""}><td class="l">${multi1(p)?"Part "+(i+1)+" · ":""}${x.hm}</td><td>${x.tessie_id||"–"}</td><td>${x.tessie_cost_now!=null?money(x.tessie_cost_now):"–"}</td><td>${x.ledger!=null?money(x.ledger):"–"}</td><td>${x.icost!=null?money(x.icost):"–"}</td><td>${syncPill(x.sync)} <span class="sub">${esc(x.sync_why||"")}</span></td></tr>`).join("")}</tbody></table>
    <div class="sub" style="margin-top:8px">${p.sync==="synced"?"Tessie holds the invoice cost for this charge.":p.sync==="na"?"Nothing to send yet.":"The invoice cost is not in Tessie."}</div>`}
  else h+=(oms.length?`<table class="kv"><tbody>${oms.map((m,i)=>kv(oms.length>1?"Part "+(i+1):"Cost",`<b>${money(m.cost)}</b> · ${esc(omLine(m))}`)).join("")}</tbody></table>`:"")+`<div class="sub" style="margin-top:8px">Tessie cost ${money(part?part.tcost:p.tcost)}${oms.length?` · ${syncPill((part||p).sync)} ${esc((part||p).sync_why||"")}`:""}.</div>`;
  return h;
}
const multi1=p=>p.parts.length>1;
function energyCard(p,part){
  const v=part||p,kv=(a,b,c)=>b==null||b===""?"":`<tr><td>${a}</td><td>${b}</td><td class="sub">${c||""}</td></tr>`;
  const loss=v.disp!=null&&v.kwh!=null?v.disp-v.kwh:null;
  return `<table class="kv"><tbody>${kv("From the charger",v.disp!=null?n0(v.disp,2)+" kWh":"",p.invoice&&!part?"what the invoice bills":"Tessie's energy used")}${kv("Lost in the cable and charger",!part&&p.parts.length===1&&p.parts[0].cable_loss!=null?n0(p.parts[0].cable_loss,2)+" kWh":part&&part.cable_loss!=null?n0(part.cable_loss,2)+" kWh":"","dispenser to car")}${kv("Lost in the car",(part||p.parts.length===1)&&(part||p.parts[0]).car_loss!=null?n0((part||p.parts[0]).car_loss,2)+" kWh":"","car to battery")}${kv("Total loss",loss!=null?n0(loss,2)+" kWh":"","")}${kv("Into the battery",n0(v.kwh,2)+" kWh","")}${kv("Efficiency",v.disp&&v.kwh?n0(100*v.kwh/v.disp,1)+"%":"","dispenser to battery")}${kv("Range added",v.range!=null?n0(v.range,1)+" km":"","")}
   ${!part&&p.expected_rate!=null?kv("Expected tariff",rate(p.expected_rate)+"/kWh"+(p.schedule?" · "+esc(p.schedule):""),"from the charger's published rates at that time"):""}${!part&&p.theory!=null&&p.theory>0?kv("Theoretical cost",money(p.theory),"expected rate × kWh"+(p.icost!=null?" · invoice "+(p.icost-p.theory>=0?"+":"-")+money(Math.abs(p.icost-p.theory))+" vs theory":"")):""}${!part&&p.gst?kv("GST included (calculated)",money(p.gst),""):""}</tbody></table>`;
}
function telCard(p,part){
  const parts=part?[part]:p.parts,kv=(a,b)=>b==null||b===""?"":`<tr><td>${a}</td><td>${b}</td></tr>`;
  return parts.map(x=>{const t=x.tel,head=multi1(p)?`<div class="sub" style="margin:8px 0 2px"><b>Part ${p.parts.indexOf(x)+1} · ${x.hm}</b></div>`:"";
    return head+(t?`<table class="kv"><tbody>${kv("Samples",n0(t.samples)+" over "+dur(t.min))}${kv("State of charge",n0(t.soc0)+"% → "+n0(t.soc1)+"%")}${kv("Power",(t.peak==null?"–":"peak "+n0(t.peak,1))+" kW · "+(t.avg==null?"–":"avg "+n0(t.avg,1))+" kW")}${kv("Pack temperature",t.t_start==null?"":n0(t.t_start,1)+" → "+n0(t.t_end,1)+" °C (max "+n0(t.t_max,1)+")")}${kv("Battery heater",esc(t.heater||""))}${kv("Outside / inside",t.outside==null?"":n0(t.outside,1)+" / "+(t.inside==null?"–":n0(t.inside,1))+" °C")}${kv("Energy at the charger",t.int_disp==null?"":n0(t.int_disp,2)+" kWh (integrated)")}${kv("Energy into the pack",t.int_pack==null?"":n0(t.int_pack,2)+" kWh (integrated)")}${kv("Car's own energy gauge",t.d_energy==null?"":n0(t.d_energy,2)+" kWh")}${kv("File",esc(t.file||""))}</tbody></table>`:'<div class="sub">No telemetry file for this record.</div>')}).join("");
}

// the plain page, kept for a charge that is not in the book (e.g. the book could not be built)
async function pageChargeBasic(id){
  loading("detail");const d=await api("charge/"+id),c=d.charge;
  main.innerHTML=crumbs("#/charges","Charges")+chargeNavHtml(chargeSet(id))+`<h1>${whereLink(c)}</h1><div class="sub">${dayName(c.day)} · ${c.hm} – ${addMin(c.hm,c.min)} · ${dur(c.min)} · ${c.kind==="supercharger"?"Supercharger":c.kind==="dc"?"DC fast charger":"AC charging"}${c.pkey?' · <a href="#/place/'+encodeURIComponent(c.pkey)+'">what is around here</a>':""}</div>
   <div class="tiles">${tile("+"+n0(c.kwh,1)+" kWh","energy added")}${tile(n0(c.b0)+"% → "+n0(c.b1)+"%","battery")}${tile(money(c.cost),c.rate!=null?rate(c.rate)+"/kWh":"cost")}${tile(c.used!=null?n0(c.used,1)+" kWh":"–","energy drawn")}${tile(c.used&&c.kwh?n0(100*c.kwh/c.used)+"%":"–","charging efficiency")}${tile(c.min?n0(c.kwh*60/c.min,1)+" kW":"–","average power")}</div>
   ${alertsCard(await alertsFor("charge",id),"charge")}<div class="card"><h2 style="margin-top:0">Charge curve</h2><div id="ch"></div></div><div class="card" style="margin-top:14px"><h2 style="margin-top:0">Where</h2><div class="map" id="mp"></div><div class="sub" style="margin-top:8px">${esc(c.addr||"")}</div></div>`;
  miniMap($("#mp"),c.lat,c.lon,"#16a34a");wireAlerts(main);
  const s=d.series;if(!s){$("#ch").innerHTML='<div class="sub">No telemetry file for this charge.</div>';return}
  const mm=v=>{const h=Math.floor(v/3600),m=Math.floor(v%3600/60);return h?h+":"+String(m).padStart(2,"0"):m+" min"};
  stack($("#ch"),s.t,[{name:"Charger power",unit:"kW",vals:s.kw,col:"#16a34a",min:0},{name:"Battery",unit:"%",vals:s.pct,col:"#3b82f6",dec:0},{name:"Energy added",unit:"kWh",vals:s.kwh,col:"#d98a00",min:0},{name:"Current",unit:"A",vals:s.amps,col:"#8b5cf6",min:0,dec:0},{name:"Pack temp (max)",unit:"°C",vals:s.mod,col:"#d4332b"}],mm);
}

// ---------- Parked (idle periods) with the saved Sentry footage
const hav=(a,b,c,d)=>{const r=Math.PI/180,p=Math.sin((c-a)*r/2)**2+Math.cos(a*r)*Math.cos(c*r)*Math.sin((d-b)*r/2)**2;return 12742000*Math.asin(Math.sqrt(p))};
const whereLink=r=>r.pkey?`<a href="#/place/${encodeURIComponent(r.pkey)}" onclick="event.stopPropagation()" title="Open this place">${esc(place(r))}</a>`:esc(place(r));
const sentryOf=(x,evs)=>{const s=x.t0,e=s+(x.min||0)*60;return evs.filter(v=>{const t=v.t;return t>=s-120&&t<=e+120&&(x.lat==null||v.lat==null||hav(x.lat,x.lon,v.lat,v.lon)<5000)})};
const getSentry=async()=>{try{return await (await fetch("/api/sentry")).json()}catch(e){return{connected:false,events:[]}}};
const REASON={sentry_aware_object_detection:"Object detected",sentry_locked_handle_pulled:"Handle pulled",sentry_accelerometer:"Bumped",user_interaction_dashcam_icon_tapped:"Saved by tap",user_interaction_dashcam_panel_save:"Saved from the screen",user_interaction_honk:"Horn pressed",user_interaction_dashcam_launcher_action_tapped:"Dashcam action"};
const reason=r=>REASON[r]||(r||"Sentry event").replace(/^(sentry|user_interaction)_/,"").replace(/_/g," ");
const CAMN={front:"Front",back:"Back",left_pillar:"Left pillar",left_repeater:"Left repeater",right_repeater:"Right repeater",right_pillar:"Right pillar"};      // the order the cameras are listed in, everywhere
const camSort=l=>[...l].sort((a,b)=>{const i=Object.keys(CAMN).indexOf(a),j=Object.keys(CAMN).indexOf(b);return (i<0?9:i)-(j<0?9:j)});
const hms=ts=>ts.slice(11,19);
let IP={r:{p:"all"},q:"",min:5,sen:"all",tab:"periods"};
async function pageParked(){
  loading("table");const [all0,sn]=await Promise.all([api("activity"),getSentry()]),evs=sn.events,all=all0.filter(x=>x.k==="idle").map(x=>Object.assign({},x,{ev:sentryOf(x,evs)}));
  all.forEach(x=>x.nev=x.ev.length);const matched=new Set(all.flatMap(x=>x.ev.map(v=>v.id)));
  const idleOf=v=>all.find(x=>x.ev.some(e=>e.id===v.id));
  const drawEvents=()=>{const q=IP.q.toLowerCase(),rs=evs.filter(v=>inRange({day:v.ts.slice(0,10)},IP.r)&&(!q||(v.city+" "+v.street+" "+reason(v.reason)).toLowerCase().includes(q))),byDay={};
    rs.forEach(v=>(byDay[v.ts.slice(0,10)]=byDay[v.ts.slice(0,10)]||[]).push(v));
    $("#tl").innerHTML=tile(n0(rs.length),"saved Sentry events")+tile(n0(rs.filter(v=>idleOf(v)).length),"inside a recorded parked period")+tile(sn.connected?"Connected":"Not connected","TeslaCam drives");
    $("#tb").innerHTML=(sn.connected?'<div id="spl"></div>':'<div class="empty">No TeslaCam drive is connected.</div>')+Object.keys(byDay).sort((x,y)=>(ORD.dayDesc?-1:1)*x.localeCompare(y)).slice(0,60).map(d=>`<div class="day">${dayName(d)}<small>${byDay[d].length} event${byDay[d].length>1?"s":""}</small></div><div class="evs">${byDay[d].slice().sort((x,y)=>(ORD.rowDesc?-1:1)*String(x.ts).localeCompare(String(y.ts))).map(v=>`<button class="evc" data-id="${v.id}">${sentryThumb(v)}<b>${hms(v.ts)}</b><span>${esc(reason(v.reason))}</span><span>${esc(v.city||"")}</span>${idleOf(v)?`<a href="#/parked/${idleOf(v).id}" onclick="event.stopPropagation()">parked period</a>`:""}</button>`).join("")}</div>`).join("");
    lazyThumbs($("#tb"));$$(".evc").forEach(b=>b.onclick=()=>{$$(".evc").forEach(x=>x.classList.toggle("on",x===b));sentryPlayer($("#spl"),evs.find(v=>v.id===b.dataset.id));$("#spl").scrollIntoView({block:"nearest"})})};
  const draw=()=>{if(IP.tab==="events")return drawEvents();const q=IP.q.toLowerCase(),rs=all.filter(x=>inRange(x,IP.r)&&x.min>=IP.min&&(IP.sen==="all"||x.nev>0)&&(!q||place(x).toLowerCase().includes(q))),kwh=rs.reduce((a,x)=>a+(x.kwh||0),0),mn=rs.reduce((a,x)=>a+x.min,0);
    $("#tl").innerHTML=tile(n0(rs.length),"parked periods")+tile(dur(mn),"time parked")+tile(n0(kwh,1)+" kWh","energy used while parked")+tile(mn?n0(kwh*1000/(mn/60))+" Wh/h":"–","average drain")+tile(n0(rs.reduce((a,x)=>a+x.nev,0)),"saved Sentry events here")+tile(sn.connected?n0(evs.length)+" ("+matched.size+" placed)":"No drive connected","Sentry events on connected drives");
    table($("#tb"),[{k:"t0",t:"Date",l:1,f:r=>`${r.day} ${r.hm} <span class="sub">${esc(r.tz||"")}</span>`},{k:"place",t:"Where",l:1,f:whereLink},{k:"min",t:"Parked",f:r=>dur(r.min)},{k:"b0",t:"Battery",f:r=>`${n0(r.b0)}→${n0(r.b1)}%`},{k:"kwh",t:"kWh",f:r=>n0(r.kwh,2)},{k:"dr",t:"Wh/h",f:r=>r.min?n0(r.kwh*1000/(r.min/60)):"–"},{k:"nev",t:"Sentry clips",f:r=>r.nev?`<b>${r.nev}</b> ▶`:"–"},{k:"sentry",t:"In Sentry",f:r=>r.sentry>0.01?Math.round(r.sentry*100)+"%":"–"},{k:"climate",t:"Climate",f:r=>r.climate>0.01?Math.round(r.climate*100)+"%":"–"}],rs.map(r=>Object.assign({dr:r.min?r.kwh/(r.min/60):0},r)),r=>location.hash="#/parked/"+r.id,"t0")};
  main.innerHTML=`<h1>Parked</h1><div class="sub">Time spent parked: battery drain, Sentry and climate use. Open a parked period, or the All Sentry events tab, to watch saved Sentry footage.</div><div class="bar"><button class="chip" data-tb="periods">Parked periods</button><button class="chip" data-tb="events">All Sentry events</button><span id="rg"></span><select id="mn"><option value="0">Any length</option><option value="5">5 min or more</option><option value="60">1 h or more</option><option value="480">8 h or more</option></select><select id="sn"><option value="all">All parked periods</option><option value="y">Only with Sentry footage</option></select><input type="search" id="q" placeholder="Search a place…" value="${esc(IP.q)}"></div><div class="tiles" id="tl"></div><div id="tb"></div>`;
  const tabs=()=>{$$("[data-tb]").forEach(c=>c.classList.toggle("on",c.dataset.tb===IP.tab));["mn","sn"].forEach(i=>$("#"+i).style.display=IP.tab==="periods"?"":"none")};
  $$("[data-tb]").forEach(c=>c.onclick=()=>{IP.tab=c.dataset.tb;tabs();draw()});
  $("#mn").value=String(IP.min);$("#sn").value=IP.sen;rangeBar($("#rg"),"parked",IP.r,daysOf(all.concat(evs.map(v=>({day:v.ts.slice(0,10)})))),draw);$("#mn").onchange=e=>{IP.min=+e.target.value;draw()};$("#sn").onchange=e=>{IP.sen=e.target.value;draw()};$("#q").oninput=e=>{IP.q=e.target.value;draw()};tabs();draw();
}
async function pageParkedOne(id){
  loading();const [x,sn]=await Promise.all([api("idle/"+id),getSentry()]),h=x.min/60,evs=sentryOf(x,sn.events).sort((a,b)=>a.ts<b.ts?1:-1);
  main.innerHTML=crumbs("#/parked","Parked")+`<h1>Parked · ${whereLink(x)}</h1><div class="sub">${dayName(x.day)} · ${x.hm} – ${addMin(x.hm,x.min)} · ${dur(x.min)}</div>
   <div class="tiles">${tile(n0(x.b0)+"% → "+n0(x.b1)+"%","battery")}${tile(n0(x.kwh,2)+" kWh","energy used")}${tile(h?n0(x.kwh*1000/h)+" Wh/h":"–","average drain")}${tile(n0(x.range,1)+" km","rated range lost")}${tile(Math.round(x.sentry*100)+"%","time in Sentry")}${tile(Math.round(x.climate*100)+"%","time with climate on")}</div>
   ${alertsCard(await alertsFor("idle",id),"parked period")}<div class="card"><h2 style="margin-top:0">Saved Sentry footage</h2><div id="sev"></div><div id="spl"></div></div>
   <div class="card" style="margin-top:14px"><h2 style="margin-top:0">Where</h2><div class="map" id="mp"></div><div class="sub" style="margin-top:8px">${esc(x.addr||"")}</div></div>`;
  miniMap($("#mp"),x.lat,x.lon,"#8b5cf6");wireAlerts(main);
  const box=$("#sev");
  if(!sn.connected){box.innerHTML='<div class="sub">No TeslaCam drive holding these clips is connected, so saved Sentry clips cannot be shown.</div>';return}
  if(!evs.length){box.innerHTML='<div class="sub">No saved Sentry events during this parked period.</div>';return}
  box.innerHTML=`<div class="sub">${evs.length} saved event${evs.length>1?"s":""}. Pick one to watch.</div><div class="evs">${evs.map((v,i)=>`<button class="evc" data-i="${i}">${sentryThumb(v)}<b>${hms(v.ts)}</b><span>${esc(reason(v.reason))}${v.cam?" · camera "+esc(v.cam):""}</span></button>`).join("")}</div>`;
  lazyThumbs(box);const pick=i=>{$$(".evc").forEach(b=>b.classList.toggle("on",+b.dataset.i===i));sentryPlayer($("#spl"),evs[i])};
  $$(".evc").forEach(b=>b.onclick=()=>pick(+b.dataset.i));pick(0);
}
// ---------- clips whose video is not on a connected drive: the kept one-second stills, large, with arrows (the footage log says which drive held the video)
const drMap=b=>new Proxy(b,{get:(t,k)=>t[k]!==undefined?t[k]:typeof k==="string"?DRX[k]||k:undefined});      // a drive's name looked up when it is used, so a name that arrives after the page was drawn is still found
const DRX=(()=>{try{return JSON.parse(localStorage.getItem("drx")||"{}")}catch(e){return{}}})();      // the names of the registered folder drives (a rescue copy kept in a folder), from the status; the last ones are kept here so a drive is named from the first screen
const drName=r=>DRX[r]||r;      // a drive is named only by the label it was registered with (config.json teslacam.drives), through the status; no name is written into the page
// a card's picture: the kept still first (the same for every card, whichever drive is connected); the video's first frame when no still is kept; an empty box when neither
function stThumb(stamp,sec,vurl){return `<img alt="" decoding="async" loading="lazy" src="/still/${stamp}/${sec}.jpg" data-st="${stamp}" data-v="${esc(vurl||"")}" data-t="${sec}" onload="stLit(this)" onerror="stFallback(this)">`}
// a picture that is black (a camera that has only just woken up) is not a picture of the footage: the card shows the first second that is not (the same clip, a few seconds on)
const STSEC=[2,5,9,14,20,28,38,50,58];
const frameDark=el=>{try{const c=document.createElement("canvas");c.width=16;c.height=9;const x=c.getContext("2d");x.drawImage(el,0,0,16,9);const d=x.getImageData(0,0,16,9).data;let s=0,m=0;for(let i=0;i<d.length;i+=4){const l=.299*d[i]+.587*d[i+1]+.114*d[i+2];s+=l;if(l>m)m=l}return s/144<12&&m<45}catch(e){return false}};      // nearly every pixel near black
const nextSec=(t,k)=>STSEC.filter(x=>x>t)[k];
function stLit(img){if(img.dataset.lit||!img.dataset.st)return;const k=+(img.dataset.li||0),sec=nextSec(+img.dataset.t||2,k);
  if(!frameDark(img)||sec==null){img.dataset.lit=1;return}
  img.dataset.li=k+1;img.src=`/still/${img.dataset.st}/${sec}.jpg`}
// a Recent run's picture: its start; while the pointer is over the card it goes on to the middle and the end of the footage, and round again (the pictures are the kept stills: second 2 of the first minute, 30 of the middle one, 45 of the last)
function stCycle(v,vurl){const h=stThumb(v.cv||v.id,2,vurl),th=v.th||[];return th.length<3?h:h.replace("<img ",`<img data-cy="${th[0]}/2,${th[1]}/30,${th[2]}/45" `)}
if(!window.__stcy){window.__stcy=1;let T=null,el=null;
  const stop=()=>{if(T){clearInterval(T);T=null}if(el){if(el.dataset.s0)el.src=el.dataset.s0;el=null}};
  document.addEventListener("mouseover",e=>{const c=e.target.closest&&e.target.closest(".evc.run"),im=c&&c.querySelector("img[data-cy]");if(im===el)return;stop();if(!im)return;el=im;if(!im.dataset.s0)im.dataset.s0=im.getAttribute("src");
    const fr=[im.dataset.s0],mine=im;let i=0;
    im.dataset.cy.split(",").slice(1).forEach(x=>{const [st,sec]=x.split("/"),u=`/still/${st}/${sec}.jpg`,t=new Image();t.onload=()=>fr.push(u);t.src=u});        // only a picture that exists is shown
    T=setInterval(()=>{if(el!==mine||fr.length<2)return;fr.sort((a,b)=>(a===im.dataset.s0?-1:b===im.dataset.s0?1:a<b?-1:1));i=(i+1)%fr.length;mine.src=fr[i]},1100)});
  document.addEventListener("mouseout",e=>{const c=e.target.closest&&e.target.closest(".evc.run");if(c&&!c.contains(e.relatedTarget))stop()})}
function stFallback(img){const u=img.dataset.v,p=img.parentNode;img.outerHTML=u?vthumb(u,+img.dataset.t||2):'<div class="noimg"></div>';if(u&&p)lazyThumbs(p)}
// the picture of a Sentry event: the camera that saw it, at the second it was detected (the car's own thumb.png is neither). Needs lazyThumbs(host) after it is drawn.
function sentryThumb(v,folder="SentryClips"){
  const role=v.role||"A",ks=Object.keys(v.clips||{}).sort(),tt=(v.cts||v.ts||"").replace("T","_").replace(/:/g,"-"),k0=ks.filter(x=>x<=tt).pop()||ks[0];
  if(!k0)return `<img alt="" decoding="async" loading="lazy" src="/footage/${role}/${folder}/${v.id}/thumb.png" onerror="this.style.visibility='hidden'">`;
  const sec=Math.max(1,Math.min(58,Math.round((Date.parse((v.cts||v.ts||"").replace("T"," "))-Date.parse(k0.replace("_"," ").replace(/(\d\d)-(\d\d)-(\d\d)$/,"$1:$2:$3")))/1000)||2)),
    have=v.clips[k0]||[],cam=folder==="SentryClips"&&have.includes(EVCAM[v.cam])?EVCAM[v.cam]:have.includes("front")?"front":have[0]||"",       // a Saved clip is pictured by the front camera
    vu=cam?`/footage/${role}/${folder}/${v.id}/${k0}-${cam}.mp4`:"";
  return cam&&cam!=="front"?vthumb(vu,sec):stThumb(k0,sec,vu)}
const stillSrc=(stamp,sec)=>`/still/${stamp}/${sec}.jpg`;
function stillViewer(host,o){
  const sts=o.stamps||[];if(!sts.length){host.innerHTML='<div class="sub">This has no clips.</div>';return}
  let H=null,PEND=null,RF=null;       // seekAt(minute, second) works as the video player's does: at once, or when the stills have arrived
  const where=o.roles&&o.roles.length?o.roles.map(drName).join(" and "):"";
  const banner=where?`The video of this footage is on ${esc(where)}, and none of ${o.roles.length>1?"these drives is":"that drive is"} connected, so its stills are shown. Reconnect ${o.roles.length>1?"one of them":"it"} to play the full video.`
    :"The video of this footage has been deleted from every drive. Its stills are kept.";
  // the banner says what is true: a drive that is connected but does not give the video up is not "not connected" (the video was moved, renamed or deleted there, or the app could not find it)
  if(where)fetch("/api/status").then(r=>r.json()).then(j=>{const on=(o.roles||[]).filter(r=>(j.roots||{})[r]),b=$(".stbanner",host);if(!on.length||!b)return;
    b.textContent=`The video of this footage is listed on ${on.map(drName).join(" and ")}, which ${on.length>1?"are":"is"} connected, but the app could not find the video there (moved, renamed or deleted?). Its stills are shown.`}).catch(()=>{});
  host.innerHTML=`<div class="sp"><div class="stbanner">${banner}</div>${o.head?`<div class="sub" style="margin:4px 0 8px">${o.head}</div>`:""}<div id="stv"><div class="sub">Looking for the stills…</div></div></div>`;
  const chunks=[];for(let i=0;i<sts.length;i+=80)chunks.push(sts.slice(i,i+80));
  Promise.all(chunks.map(c=>fetch("/api/clipstatus?stamps="+c.join(",")).then(r=>r.json()).catch(()=>({})))).then(parts=>{
    const have=Object.assign({},...parts),minutes=sts.filter(x=>have[x]&&have[x].stills);const box=$("#stv",host);if(!box)return;
    if(!minutes.length){box.innerHTML=`<div class="sub">No stills were kept for this footage.${where?` Connect ${esc(where)} and press Sync footage to make them.`:""}</div>`;return}
    const LOC=s=>(o.loc&&o.loc[s])||s.slice(0,10)+"T"+s.slice(11).replace(/-/g,":"),shownAt=(s,t)=>new Date(Date.parse(LOC(s)+"Z")+t*1000).toISOString().substr(11,8);
    const LEN=s=>Math.max(1,Math.min(60,(have[s]&&have[s].stills_n)||60));      // the pictures a minute has: fewer than 60 when the car stopped recording in it (Sentry stops when the owner unlocks the car)
    const stMs=s=>Date.parse(s.slice(0,10)+"T"+s.slice(11).replace(/-/g,":"));      // the clip's name, read the same way the player reads it (o.trig is on that clock too)
    const inMin=t=>{const k=minutes.reduce((a,s,i)=>stMs(s)<=t?i:a,0);return [k,Math.max(0,Math.min(LEN(minutes[k])-1,Math.floor((t-stMs(minutes[k]))/1000)))]};
    let step=+lsGet("tc.ststep","1"),mi=0,sec=0,hi=null,hf=0,camSel=null;      // hf: 1 = half a second after `sec` (near an event); camSel: another camera of the event, or "all"
    if(o.trig)[mi,sec]=inMin(o.trig);      // an event opens at the moment it was detected
    const seq=()=>{const out=[];if(step<1){minutes.forEach((m,i)=>((hi&&hi.half&&hi.half[m])||[]).forEach(t=>{out.push([i,t,0]);out.push([i,t,1])}));if(out.length)return out}
      const sp=Math.max(1,step);minutes.forEach((m,i)=>{for(let t=0;t<LEN(m);t+=sp)out.push([i,t])});return out};let frames=seq();
    const pos=()=>{const k=frames.findIndex(f=>f[0]===mi&&(f[1]>sec||(f[1]===sec&&(f[2]||0)>=hf)));return k<0?frames.length-1:k};
    const at=k=>{k=Math.max(0,Math.min(frames.length-1,k));mi=frames[k][0];sec=frames[k][1];hf=frames[k][2]||0;paint()};
    // the bar and the picture frame are built once; stepping only changes the numbers and swaps the picture when the next one is ready, so there is never an empty frame in between
    box.innerHTML=`<div class="stbar">${$("#splc")?'<button class="btn" id="stcl" title="Close (Esc)">✕ Close</button>':""}<button class="btn" id="stp0">◀ Back</button><button class="btn" id="stpl">▶ Play</button><button class="btn" id="stn0">Next ▶</button><input type="range" id="stsk" min="0" max="0" value="0">
      <span id="sttm"></span><select id="stst">${[[1,"every second"],[5,"every 5 seconds"],[10,"every 10 seconds"],[60,"every minute"]].map(([v,l])=>`<option value="${v}" ${v===step?"selected":""}>${l}</option>`).join("")}</select>
      ${o.trig?'<button class="btn" id="stdt">↧ Detection</button>':""}<span class="sub" id="stct"></span></div>
      <div class="sub" id="stend" hidden style="margin:0 0 8px"></div><div id="stcams" style="display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px"></div><div class="sgs" id="stsg" style="margin:0 0 8px"></div><div id="stall" hidden style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:6px"></div><div class="stfr"><img class="stimg" alt=""><span class="rvb" id="stbg"></span><span class="stcam" id="stcm" hidden></span><div class="sgbig" id="stsb" hidden></div></div>`;
    if($("#stcl",box))$("#stcl",box).onclick=()=>{const c=$("#splc");if(c)c.click()};const img=$(".stimg",box),fr=$(".stfr",box),ahead=new Map();let want="",ratio=false;
    const pre=u=>{if(ahead.has(u))return ahead.get(u);const im=new Image();im.decoding="async";im.src=u;ahead.set(u,im);if(ahead.size>14)ahead.delete(ahead.keys().next().value);return im};
    const swap=(u,alt)=>{want=u;const im=pre(u),go=()=>{if(want!==u)return;if(!ratio&&im.naturalWidth){fr.style.aspectRatio=im.naturalWidth+" / "+im.naturalHeight;ratio=true}img.src=u;img.alt=alt};
      if(im.complete)go();else{im.onload=go;im.onerror=go}}      // the old picture stays on screen until the new one has arrived
    // the pictures around an event (higher resolution, the camera that saw it) where they were kept, the ordinary front stills elsewhere; the signs read in each minute
    let SG={},SELG=null;const CAML=CAMN;
    const evu=(m,t,c,h)=>`/evstill/${o.ev.kind}/${encodeURIComponent(o.ev.id)}/${m}/${c&&c!==hi.cam?c+"/":""}${t}${h?"h":""}.jpg`;
    const hasCam=(m,t,c)=>!!(hi&&hi.secs&&(!c||c===hi.cam?hi.secs[m]&&hi.secs[m].includes(t):hi.others&&hi.others[c]&&hi.others[c][m]&&hi.others[c][m].includes(t)));
    const curCam=()=>camSel&&camSel!=="all"?camSel:null,isHi=(m,t)=>hasCam(m,t,curCam());
    const srcOf=(m,t,h)=>{const c=curCam();return isHi(m,t)?evu(m,t,c,h&&(!c||c===hi.cam)&&hi.half&&hi.half[m]&&hi.half[m].includes(t)):stillSrc(m,t)};
    const camBar=()=>{const el=$("#stcams",box);if(!el)return;const cs=camSort((hi&&hi.cams)||[]);if(cs.length<2){el.innerHTML="";return}
      el.innerHTML=cs.map(c=>`<button class="btn sm${(camSel||hi.cam)===c?" pri":""}" data-c="${c}">${CAML[c]||c}</button>`).join("")+`<button class="btn sm${camSel==="all"?" pri":""}" data-c="all">${cs.length===6?"All six":"All"}</button>`;
      $$("[data-c]",el).forEach(b=>b.onclick=()=>{stop();camSel=b.dataset.c===hi.cam?null:b.dataset.c;camBar();paint()})};
    const signsAt=(m,t)=>(SG[m]||[]).filter(g=>t>=g.s0-1&&t<=g.s1+1);
    const badge=g=>`<i class="bsp" title="${esc("Speed limit "+g.text+(g.conf>0?", "+g.conf+"% sure":"")+" · seen "+g.n+" time(s)")}">${esc(g.text)}</i>`;
    function paint(){const k=pos(),[i,t]=frames[k],m=minutes[i],sk=$("#stsk",box);
      sk.max=frames.length-1;sk.value=k;$("#sttm",box).textContent=shownAt(m,t)+(hf?" +½s":"");$("#stct",box).textContent=`${n0(k+1)} of ${n0(frames.length)} · arrow keys also step`;
      const lm=minutes[minutes.length-1],ends=LEN(lm)<60,en=$("#stend",box);       // the recording stops here: say so, in place of a picture that does not exist (the blue ?)
      if(en){const last=i===minutes.length-1&&t>=LEN(lm)-Math.max(1,step);en.hidden=!(ends&&last);if(ends&&last)en.textContent=`The recording ends here, at ${shownAt(lm,LEN(lm)-1)}.${o.ev&&o.ev.kind==="sentry"?" A Sentry recording stops when the car is unlocked (Tesla does this to protect the owner's privacy), so this is not an error.":""}`}$("#stst",box).value=step;
      const h=isHi(m,t),cam=CAML[curCam()||(hi&&hi.cam)||"front"]||"Front";
      const al=camSel==="all"&&hi&&hi.cams&&hi.cams.length>1,ag=$("#stall",box);ag.hidden=!al;$(".stfr",box).hidden=al;
      if(al)ag.innerHTML=camSort(hi.cams).filter(c=>hasCam(m,t,c)).map(c=>`<figure style="margin:0;position:relative"><img src="${evu(m,t,c,0)}" alt="${esc(CAML[c]||c)} camera" style="width:100%;display:block;border-radius:6px"><figcaption class="stcam">${esc(CAML[c]||c)}</figcaption></figure>`).join("");
      else swap(srcOf(m,t,hf),(h?cam:"Front")+" camera at "+shownAt(m,t));
      const cm=$("#stcm",box);cm.hidden=!h;if(h)cm.textContent=cam+" camera"+(hi.tier==="high"?" · full detail":"");
      const sa=signsAt(m,t);$("#stbg",box).innerHTML=sa.map(badge).join("")+(o.signInfo?sa.map(g=>o.signInfo(m,g)).join(""):"");
      // the picture is a small still: the sign itself is shown beside it as it was cut from the full-size frame (the best one read), as large as the screen allows
      const sb=$("#stsb",box),big=sa.filter(g=>g.f);sb.hidden=!big.length;
      const hh=big.map(g=>`<figure>${sgCut(g.f,g.pos,"Speed limit "+g.text)}<figcaption>${esc(g.text)}${g.conf>0?" · "+g.conf+"% sure":""}</figcaption></figure>`).join("");if(sb.innerHTML!==hh)sb.innerHTML=hh;
      if(o.onAt)o.onAt(m,t);
      [1,2,3,-1].forEach(d=>{const f=frames[k+d];if(f)pre(srcOf(minutes[f[0]],f[1],f[2]))})}
    const signList=()=>{const el=$("#stsg",box);if(!el)return;const L=[];minutes.forEach((m,i)=>(SG[m]||[]).forEach(g=>L.push([i,g])));
      el.innerHTML=L.length?`<div class="sub" style="margin-bottom:4px">Signs read in these pictures:</div><select id="stsel"><option value="">${n0(L.length)} read</option>${L.map(([i,g],j)=>`<option value="${j}">${shownAt(minutes[i],Math.floor(g.s0))} - ${esc(g.text)}</option>`).join("")}</select>`:"";
      const sl=$("#stsel",el);if(sl)sl.onchange=()=>{if(sl.value===""){if(o.onSign)o.onSign(null);return}const [i,g]=L[+sl.value],t=Math.max(0,Math.min(59,Math.floor(((g.s0||0)+(g.s1!=null?g.s1:g.s0||0))/2)));      // the picture it was seen in, one a second so it is there
        stop();if(step>1){step=1;lsSet("tc.ststep","1");frames=seq();$("#stst",box).value="1"}mi=i;sec=t;SELG=g;paint();if(o.onSign)o.onSign(minutes[i],t,g)}};
    if(o.ev)fetch("/api/evstills?kind="+o.ev.kind+"&id="+encodeURIComponent(o.ev.id)).then(r=>r.json()).then(j=>{if(j&&j.secs&&document.body.contains(box)){hi=j;camBar();
      if(j.half&&Object.keys(j.half).length&&!$('#stst option[value="0.5"]',box))$("#stst",box).insertAdjacentHTML("afterbegin",'<option value="0.5">every half second (near the moment)</option>');
      frames=seq();paint()}}).catch(()=>{});
    Promise.all(Array.from({length:Math.ceil(minutes.length/80)},(_,c)=>fetch("/api/signs?stamps="+minutes.slice(c*80,c*80+80).join(",")).then(r=>r.json()).catch(()=>({})))).then(parts=>{if(!document.body.contains(box))return;SG=Object.assign({},...parts);signList();paint()});
    // Play steps on by itself at the pace of the pictures (one a second at "every second", faster for a longer step), waiting for each picture to arrive; any step, drag or key stops it
    let tm=0;const playing=()=>!!tm,stop=()=>{if(tm){clearTimeout(tm);tm=0}const b=$("#stpl",box);if(b)b.textContent="▶ Play"};
    const tick=()=>{if(!tm)return;if(!document.body.contains(box)){tm=0;return}const k=pos();if(k>=frames.length-1){stop();return}
      const f=frames[k+1],im=pre(srcOf(minutes[f[0]],f[1],f[2])),t0=Date.now(),go=()=>{if(!tm)return;at(k+1);tm=setTimeout(tick,Math.max(0,PACE()-(Date.now()-t0)))};
      if(im.complete)go();else{im.onload=im.onerror=go}};
    const PACE=()=>Math.max(120,Math.min(1000,1000/Math.max(1,step/2)));
    $("#stpl",box).onclick=()=>{if(playing()){stop();return}if(pos()>=frames.length-1)at(0);$("#stpl",box).textContent="❚❚ Pause";tm=setTimeout(tick,PACE())};
    const user=f=>(...a)=>{stop();return f(...a)};
    $("#stp0",box).onclick=user(()=>at(pos()-1));$("#stn0",box).onclick=user(()=>at(pos()+1));$("#stsk",box).oninput=e=>{stop();at(+e.target.value)};
    $("#stst",box).onchange=e=>{stop();step=+e.target.value;lsSet("tc.ststep",String(step));frames=seq();sec=Math.floor(sec/Math.max(1,step))*Math.max(1,step);hf=0;paint()};
    if($("#stdt",box))$("#stdt",box).onclick=()=>{stop();[mi,sec]=inMin(o.trig);sec=Math.floor(sec/Math.max(1,step))*Math.max(1,step);hf=0;paint()};
    paint();RF=paint;
    H=(st,s0)=>{const i=minutes.indexOf(st);if(i<0)return;stop();mi=i;sec=Math.floor(Math.max(0,s0)/Math.max(1,step))*Math.max(1,step);hf=0;paint()};if(PEND){H(PEND[0],PEND[1]);PEND=null}
    const key=e=>{if(!document.body.contains(host)){removeEventListener("keydown",key);return}
      if(/SELECT|TEXTAREA|INPUT/.test(e.target.tagName||"")&&e.target.type!=="range")return;
      if(e.key===" "&&!/BUTTON/.test(e.target.tagName||"")){e.preventDefault();$("#stpl",box).click();return}
      if(e.key==="ArrowRight"||e.key==="ArrowLeft"){e.preventDefault();stop();at(pos()+(e.key==="ArrowRight"?1:-1))}};
    if(window.__stk)removeEventListener("keydown",window.__stk);window.__stk=key;addEventListener("keydown",key)});
  return {seekAt:(st,s0)=>{if(H)H(st,s0);else PEND=[st,s0]},refresh:()=>{if(RF)RF()}}}
// ---------- Clip player (Sentry, Saved and Recent clips): all six cameras laid out like a drive page, or one camera big
// event.json "camera" -> the camera that saw it (checked against the thumbnails and the clips: 0 and 1 front, 5 left repeater, 6 right repeater, 7 back; others unknown -> all six)
const EVCAM={"0":"front","1":"front","5":"left_repeater","6":"right_repeater","7":"back"};
const MSZ=[["s","Small","260px"],["m","Medium","420px"],["l","Large","640px"],["f","Full","calc(100vh - 120px)"]],TSZ=[["h","Hide","0"],["n","Normal","284px"]];
const CORDER=["left_pillar","front","right_pillar","left_repeater","back","right_repeater"];
// camera and map side by side (camera left, map right) or stacked (both wide, camera above the map); remembered
const LAYBAR=`<span class="lay"><span class="sub">Layout</span><button class="chip" data-lay="side" title="Camera on the left, map on the right">Side by side</button><button class="chip" data-lay="stack" title="Camera above, map below, both wide">Stacked</button></span>`;
function tcLayout(host,after){const tdb=$("#tdb",host);if(!tdb)return;
  const paint=k=>{tdb.classList.toggle("stack",k==="stack");$$("[data-lay]",host).forEach(b=>b.classList.toggle("on",b.dataset.lay===k))};
  $$("[data-lay]",host).forEach(b=>b.onclick=()=>{lsSet("tc.layout",b.dataset.lay);paint(b.dataset.lay);if(after)setTimeout(after,60)});paint(lsGet("tc.layout","side"))}
const lsGet=(k,d)=>{try{return localStorage.getItem(k)||d}catch(e){return d}},lsSet=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};
// o = {head: html line above the video, stamps: [minute, ...], cams: {minute: [camera, ...]}, url: (minute, camera) => url, trig: epoch ms the event happened (start a little before it)}
// A minute of video that is on no connected drive: a black box with the name of the file and the drives that hold it, the biggest drive first. It comes from the footage
// log (/api/clipholders), so it answers with every drive away.
const sizeGB=g=>g>=1000?(g/1000).toFixed(1).replace(/\.0$/,"")+" TB":(g||"?")+" GB";
function lostBox(box,s){
  box.className="vone";
  box.innerHTML=`<figure class="lost"><div class="lostb"><b>${esc(s)}-front.mp4</b><span class="lostx">Looking up where this video is…</span></div><figcaption>Not on a connected drive</figcaption></figure>`;
  const say=t=>{const el=box.querySelector(".lostx");if(el)el.textContent=t};
  fetch("/api/clipholders?stamps="+encodeURIComponent(s)).then(r=>r.json()).then(m=>{const h=m[s]||{state:"unknown"};
    if(h.state==="kept"){const f=h.files.find(x=>x.cam==="front")||h.files[0];
      box.querySelector(".lostb b").textContent=f.name+(h.files.length>1?` and ${h.files.length-1} more camera${h.files.length>2?"s":""}`:"");
      say("On "+f.drives.map(d=>`${d.label} (${sizeGB(d.size_gb)})`).join(", then ")+(f.drives.some(d=>d.connected)?"":". None of these drives is connected")+".")}
    else say(h.state==="deleted"?"This video has been deleted from every drive. The stills are kept.":"This video was never logged on any drive.")}).catch(()=>say("Could not look up where this video is."))}
// HUD begin: the overlay on a drive's front camera: the speed limit last read from a sign, the car's speed, and the indicators
// the limit the car is under: the latest speed sign read at or before this moment (up to an hour of minutes back); a school-zone sign (it has times) is not a limit to hold. -> km/h or null
// A sign the car did not answer: it is read at least a quarter below the speed the car holds, and the car is still at that speed (within a tenth) for the next dozen seconds. A side road's or an exit's
// limit, seen from the main road, reads like that. spd(k) = the car's speed k seconds from the sign (km/h, null where not read). -> true / false, or null when too little of the speed is known to say.
const hudDoubt=(lim,spd)=>{const a=[],b=[];for(let k=-8;k<=0;k++){const x=spd(k);if(x!=null)a.push(x)}for(let k=2;k<=14;k++){const x=spd(k);if(x!=null)b.push(x)}
  if(a.length<4||b.length<4)return null;const before=a.reduce((p,q)=>p+q,0)/a.length,keep=Math.min(...b);return before>=50&&lim<=before*.75&&keep>=before*.9};
// How far a sign reading is to be trusted as the limit of the road the car is on, 0 to 1: the product of three things, none of which rules a sign out on its own; a sign that is a spike between lower signs (hudSpike) is ruled out at once.
//  - where it stands: a sign for our road is near the car's line, one for a ramp or a side road is well off it. Its distance from that line in metres comes from where it is in the picture and how big it is
//    (a sign is 0.75 m across: metres = how far from the middle, in picture widths, x 0.375 m / its radius in picture widths). Up to 5 m is full trust, falling to a quarter at 14 m.
//  - the car's answer: a sign well below the speed the car holds, which the car then keeps holding, is not one it answered (x0.35); one it slowed for counts in full.
//  - other signs at the same time: a different number read within 15 s that is stronger (by where it stands and how surely it was read) overrides it, by the square of how much weaker it is.
// A sign under HUD_DOUBT is not held as the limit; it stays on the list, with the reason it was set aside.
const HUD_DOUBT=.3;
const hudLat=g=>g&&g.fx!=null&&g.rf>0?Math.abs(.5-g.fx)*.375/g.rf:null;
const hudWLat=m=>m==null?1:m<=5?1:Math.max(.25,1-.75*Math.min(1,(m-5)/9));
const hudWSpd=(lim,spd)=>{const a=[],b=[];for(let k=-8;k<=0;k++){const x=spd(k);if(x!=null)a.push(x)}for(let k=2;k<=14;k++){const x=spd(k);if(x!=null)b.push(x)}
  if(a.length<4||b.length<4)return 1;const before=a.reduce((p,q)=>p+q,0)/a.length,keep=Math.min(...b);
  if(before<50||lim>before*.75)return 1;return keep>=before*.9?.35:keep<=lim*1.25?1:.7};
const hudStrength=(conf,lat)=>hudWLat(lat)*Math.max(.3,(conf>0?conf:60)/100);
// others: [{text, conf, lat, dt}] the other signs read near this one (dt = seconds from it); -> {t, lat (m or null), w:[position, answer, override], why: "" | "lat" | "spd" | "ovr"}
// A limit read far above the signs on both sides of it, where those two agree with each other, is a false reading (a shop's "no under 18" sign, a number on a truck): 60 110 60 and 60 110 70 cannot happen
// within a short stretch of road, while 40 50 40 60 50 70 80 90 100 is a normal drive. HUD_SPIKE: the lower signs are at least `jump` km/h under it, within `span` seconds before and after it, and within
// `near` km/h of each other. all = [{t (second), text}] every speed sign of the span in time order -> true / false
const HUD_SPIKE={jump:30,near:10,span:90,slow:.65,far:300,nearFar:20};
const HUD_GEAR={0:0,2:1,3:2,1:3};      // the car's gear number (0 Park, 1 Drive, 2 Reverse, 3 Neutral) -> its place in P R N D
// The car's own speed is a second witness: a limit read at least `jump` km/h above what the car is doing (it holds under `slow` of the reading, median of the 10 s each side) is looked for over a longer stretch,
// `far` seconds each side, and its lower neighbours may differ by `nearFar`: 50 100 ... 110 60 with the car at 50 cannot be right, whatever the two high readings say of each other.
// spd(k) = the car's speed k seconds from the sign (km/h, null where not read); without it only the short stretch applies.
const hudSpike=(t,text,all,spd)=>{const x=+text;if(!(x>0)||!all)return false;let slow=false;
  if(spd){const a=[];for(let k=-10;k<=10;k++){const v=spd(k);if(v!=null&&v>0)a.push(v)}if(a.length>=5){a.sort((p,q)=>p-q);const m=a[a.length>>1];slow=m<=x*HUD_SPIKE.slow&&x-m>=HUD_SPIKE.jump}}
  const span=slow?HUD_SPIKE.far:HUD_SPIKE.span,near=slow?HUD_SPIKE.nearFar:HUD_SPIKE.near;let p=null,n=null;
  for(const o of all){const v=+o.text;if(!(v>0)||v>x-HUD_SPIKE.jump)continue;if(o.t<t-.5&&t-o.t<=span)p=o;else if(o.t>t+.5&&o.t-t<=span&&!n)n=o}
  return !!(p&&n&&Math.abs(+p.text-+n.text)<=near)};
// A sudden change in the limit is a likely misread and is questioned (docs/SIGNS.md): a reading `jump` km/h or more away from the latest earlier sign (within `span` s) that no other sign of that number
// confirms within `confirm` s, and that the car's own speed (median of 10 s each side) is not near (`car` x the reading), counts at `mult` of its trust. It is not ruled out (hudSpike does that); it is
// flagged as questioned (why "jmp" once that puts it under HUD_DOUBT) and so is held back only when it was weak anyway. spd(k) as for hudSpike.
const HUD_JUMP={jump:40,span:120,confirm:60,same:4,car:.85,mult:.4};
const hudJump=(t,text,all,spd)=>{const x=+text;if(!(x>0)||!all)return false;let prev=null;
  for(const o of all){const v=+o.text;if(!(v>0)||o.t>=t-.5||t-o.t>HUD_JUMP.span)continue;if(!prev||o.t>prev.t)prev=o}
  if(!prev||Math.abs(+prev.text-x)<HUD_JUMP.jump)return false;
  for(const o of all){const d=Math.abs(o.t-t);if(o.text===text&&d>HUD_JUMP.same&&d<=HUD_JUMP.confirm)return false}
  if(spd){const a=[];for(let k=-10;k<=10;k++){const v=spd(k);if(v!=null&&v>0)a.push(v)}if(a.length>=5){a.sort((p,q)=>p-q);if(a[a.length>>1]>=x*HUD_JUMP.car)return false}}
  return true};
const hudTrust=(g,spd,others,spike,jump)=>{const lat=hudLat(g),wl=hudWLat(lat),ws=spd?hudWSpd(+g.text,spd):1,own=hudStrength(g.conf,lat);let wo=1;
  // the same sign is often read several times in a second or two (80 70 80 at 09:26:43): reads of one number within VOTE s of this one stand together, and a number read less often and less surely loses to the one read more
  const VOTE=4,grp=(txt)=>{let q=0;for(const o of others||[])if(o&&o.text===txt&&Math.abs(o.dt)<=VOTE)q+=hudStrength(o.conf,o.lat);return q},sup=own+grp(g.text);
  for(const o of others||[]){if(!o||!o.text||o.text===g.text||Math.abs(o.dt)>15)continue;const so=Math.abs(o.dt)<=VOTE?grp(o.text):hudStrength(o.conf,o.lat);if(so>sup)wo=Math.min(wo,Math.abs(o.dt)<=VOTE&&sup<so*.9?.1:Math.max(.05,Math.pow(sup/so,2)))}      // two signs seen together (a tree-covered one beside the clear one): the less sure is set aside outright
  const base=wl*ws*wo,t=spike?0:base*(jump?HUD_JUMP.mult:1),m=Math.min(wl,ws,wo);return{t,lat,w:[wl,ws,wo],q:!!jump,why:t>=HUD_DOUBT?"":spike?"spk":(jump&&base>=HUD_DOUBT)?"jmp":m===wo?"ovr":m===ws?"spd":"lat"}};
// doubt(stamp, sign) says whether a sign was one the car did not answer (not held as the limit); the answer is kept on the sign once it can be given
const hudLimit=(SGV,stamps,si,t,doubt,skip)=>{for(let i=si;i>=0&&i>=si-60;i--){const L=(SGV[stamps[i]]||[]).filter(g=>g.kind!=="school"&&/^\d{2,3}$/.test(String(g.text))&&(i<si||g.s0<=t+.5)&&!(skip&&skip(g))&&!hudDoubtOf(doubt,stamps[i],g)).sort((a,b)=>b.s0-a.s0);if(L.length)return +L[0].text}return null};
// A school zone: the latest school plate read in the last 150 s, the limit sign read within 8 s of it (the zone's own limit) and the hours on the plate (g.times, 24-hour "08:00-09:30"). A later limit
// sign of another number ends the zone. abs(i,g) = the seconds of a reading on one clock; clock = {min: minutes since midnight now}; sdOf(i,g) = is that day a school day there (true / false / null unknown).
// state: "on" (a school day and inside the hours), "off" (known, and not now), "unknown" (no hours read, or no calendar for that state) -> {state, sp (the zone's limit sign reading), lim} or null (not in a zone)
const hudSchool=(SGV,stamps,si,t,abs,clock,sdOf)=>{const now=abs(si,{s0:t});let best=null;
  for(let i=si;i>=0&&i>=si-3;i--)for(const g of SGV[stamps[i]]||[]){if(g.kind!=="school")continue;const a=abs(i,g);if(a>now+.5||now-a>150)continue;if(!best||a>best.a)best={i,g,a}}
  if(!best)return null;let sp=null;
  for(let i=Math.max(0,best.i-1);i<=Math.min(stamps.length-1,best.i+1);i++)for(const g of SGV[stamps[i]]||[]){if(g.kind==="school"||!/^\d{2,3}$/.test(String(g.text)))continue;const d=Math.abs(abs(i,g)-best.a);if(d<=8&&(!sp||d<sp.d))sp={g,d}}
  if(sp)for(let i=best.i;i<=si&&i<stamps.length;i++)for(const g of SGV[stamps[i]]||[]){if(g.kind==="school"||!/^\d{2,3}$/.test(String(g.text))||g===sp.g)continue;const a=abs(i,g);if(a>best.a+8&&a<=now+.5&&g.text!==sp.g.text)return null}
  const tm=best.g.times||[],mins=x=>{const m=/^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(x);return m?[+m[1]*60+ +m[2],+m[3]*60+ +m[4]]:null},hrs=tm.map(mins).filter(Boolean),inH=hrs.some(r=>clock.min>=r[0]&&clock.min<r[1]),sd=sdOf?sdOf(best.i,best.g):null;
  return{state:!hrs.length||sd==null?"unknown":(sd&&inH?"on":"off"),sp:sp?sp.g:null,lim:sp?+sp.g.text:null}};
const hudDoubtOf=(doubt,st,g)=>{if(!doubt)return false;if(g._d===undefined){const r=doubt(st,g);if(r===null||r===undefined)return false;g._d=!!r}return g._d};
// The ring that shows where a speed sign was found: signs = the minute's signs ({kind, s0, s1, ob: [[second, across, down, radius, sure], ...], bi}), t = the video's second, ok(sign) says whether it is shown.
// -> [second, across, down, radius, sure, isBest] of the frame of the sign in view that is nearest t, or null. Between frames the ring stays on the nearest one; it goes 1.5 s after the last.
const hudRing=(signs,t,ok)=>{let best=null,bd=1e9;for(const g of signs||[]){if(g.kind==="school"||!g.ob||!g.ob.length||t<g.s0-1.5||t>g.s1+1.5||(ok&&!ok(g)))continue;
    g.ob.forEach((q,i)=>{const d=Math.abs(q[0]-t);if(d<bd){bd=d;best=q.concat([i===g.bi])}})}
  return best};
// the indicator bits of a second (1 left, 2 right, both = hazards) -> which arrows flash
const hudBlink=b=>({l:!!(+b&1),r:!!(+b&2)});
// where the picture is inside its video box (the video keeps its shape, so a tall box has bars above and below it): {x,y,w,h} in the box's pixels
const hudBox=(bw,bh,vw,vh)=>{const r=vw>0&&vh>0?vw/vh:2896/1876,w=Math.min(bw,bh*r),h=w/r;return{x:(bw-w)/2,y:(bh-h)/2,w,h}};
// HUD end
// Pause is the person's choice and outlives the player: once Pause is pressed, a new place on the map, a new blue block, another minute or another clip opens paused, until Play is pressed.
let TCPAUSE=false;
// the label on the video of an event ("West Ryde, NSW" and "Tue 3 Nov 2026 10:58AM AEDT"): `loc()` is the local clock text of each minute, `lo` the clock's offset from UTC
function evInfo(loc,at,lo){return (st,sec)=>{const m=loc(),l=m&&m[st],base=l?Date.parse(l+"Z"):0;if(!(base>0))return null;const dt=new Date(base+Math.floor(sec)*1000),h=dt.getUTCHours();
  return{a:at||"",b:DOW[dt.getUTCDay()]+" "+dt.getUTCDate()+" "+MON[dt.getUTCMonth()]+" "+dt.getUTCFullYear()+" "+(h%12||12)+":"+String(dt.getUTCMinutes()).padStart(2,"0")+(h<12?"AM":"PM")+(lo!=null?" "+zlab(lo):"")}}}
// the tile of a video that could not be played: black, with the reason on it (and the camera's name under it, as for a minute with no video)
function lostVideo(v){const fig=v.closest("figure[data-c]");if(!fig)return;const n=+fig.dataset.rt||0;
  let lb=fig.querySelector(".lostb");
  if(!lb){fig.classList.add("lost","blk");fig.style.aspectRatio="2896/1876";v.hidden=true;lb=document.createElement("div");lb.className="lostb";lb.innerHTML="<span>Looking for this clip…</span>";fig.insertBefore(lb,fig.firstChild);
    v.addEventListener("loadeddata",()=>{fig.classList.remove("lost","blk");fig.style.aspectRatio="";v.hidden=false;lb.remove();delete fig.dataset.rt},{once:true})}
  const sp=lb.firstChild,m=/^\/footage\/([^/]+)\/(.+)$/.exec((()=>{try{return decodeURIComponent(new URL(v.currentSrc||v.getAttribute("src")||"",location.href).pathname)}catch(e){return""}})());
  if(!m){sp.textContent="This clip could not be played.";return}
  fetch("/api/clips/moving?path="+encodeURIComponent(m[2])).then(r=>r.json()).then(j=>{const to=j&&j.moving;
    if(to&&n<90){sp.textContent="Being moved to "+(DRX[to]||to)+". It plays from there when the move is done.";setTimeout(()=>{if(document.contains(fig)){fig.dataset.rt=n+1;v.load()}},4000)}
    else sp.textContent="This clip could not be played (missing, or the drive was disconnected)."}).catch(()=>{sp.textContent="This clip could not be played (missing, or the drive was disconnected)."})}
function clipPlayer(host,o){
  const stamps=o.stamps;if(!stamps.length){host.innerHTML='<div class="sub">This has no video clips.</div>';return}
  // a clip's name is the car's clock (stMs: only used to place things that are on that same clock, like a Sentry trigger); what is SHOWN is the local clock (o.loc: stamp -> local text)
  const stMs=s=>Date.parse(s.slice(0,10)+"T"+s.slice(11).replace(/-/g,":")),LOC=s=>(o.loc&&o.loc[s])||s.slice(0,10)+"T"+s.slice(11).replace(/-/g,":"),clock=s=>LOC(s).slice(11,19),shownAt=(s,t)=>new Date(Date.parse(LOC(s)+"Z")+t*1000).toISOString().substr(11,8),fmt=t=>Math.floor(t/60)+":"+String(Math.floor(t%60)).padStart(2,"0");
  let si=0,seek=0,view=lsGet("tc.view","all"),rate=lsGet("tc.rate","1"),vs=[],mv=null,bt=0,bsec=0,bplay=!TCPAUSE,bstep=null;      // bt/bsec/bplay: a minute with no video plays as black boxes, by the clock
  // a Saved clip opens at the START of its first clip and plays; a Sentry event (o.at="trig") opens at the moment it was detected. Detection jumps to that moment, From Start to the first clip.
  // the camera that detected it is marked only around the moment of detection (a few seconds before to some after), wherever the cameras shown were chosen
  const hotNow=sec=>{if(!o.hot)return false;if(!o.trig)return true;const t=stMs(stamps[si])+sec*1000;return t>=o.trig-5000&&t<=o.trig+10000};
  // the camera a speed sign is being read on (the one that detected it) is ringed red the same way, while the sign is in view: g.cam, the front camera when the reading does not say
  let sgCam="";
  const hotUpd=()=>{$$(".sp .bar .chip[data-c]").forEach(b=>b.classList.toggle("trg",(!!o.hot&&b.dataset.c===o.hot)||(!!sgCam&&b.dataset.c===sgCam)));if(!mv)return;const on=!!o.hot&&hotNow(mv.currentTime);
    $$("#vids figure[data-c]").forEach(f=>{const e=on&&f.dataset.c===o.hot,g=!!sgCam&&f.dataset.c===sgCam,k=e?"e":g?"s":"";if((f.dataset.h||"")!==k){f.dataset.h=k;f.classList.toggle("hot",!!k);const cp=f.querySelector("figcaption");if(cp)cp.textContent=CAMN[f.dataset.c]+(e?" \u00b7 detected here":g?" \u00b7 speed sign read here":"")}})};
  const trigAt=()=>{si=stamps.reduce((a,s,i)=>stMs(s)<=o.trig?i:a,0);seek=Math.max(0,(o.trig-stMs(stamps[si]))/1000)};
  const toTrig=()=>{trigAt();if($("#stp"))$("#stp").value=si;vids()},toStart=()=>{si=0;seek=0;if($("#stp"))$("#stp").value=si;vids()};
  if(o.at==="trig"&&o.trig)trigAt();
  const shell=()=>{host.innerHTML=`<div class="sp"><div class="bar"><button class="chip ${view==="all"?"on":""}" data-c="all">All six</button>${Object.keys(CAMN).map(c=>`<button class="chip ${view===c?"on":""}${o.hot===c?" trg":""}" data-c="${c}"${o.hot===c?' title="This camera detected the event"':""}>${CAMN[c]}</button>`).join("")}</div>
    ${o.head?`<div class="sub" style="margin:4px 0 8px">${o.head}</div>`:""}
    <div class="vbar">${$("#splc")?'<button class="btn" id="vcl" title="Close (Esc)">✕ Close</button>':""}<button class="btn" id="vpl">❚❚ Pause</button>${o.tele||o.info?`<button class="chip ${hudOn()?"on":""}" id="vhud" title="${o.tele?"The place and time, the speed limit sign, the speed and the indicators over the video":"The place and time over the video"}">Overlay</button>`:""}${o.trig?'<button class="btn" id="vtr" title="Go to the moment it was detected">↧ Detection</button>':""}${o.trig&&o.at==="trig"?'<button class="btn" id="vfs" title="Go to the start of the first clip">⇤ From Start</button>':""}<input type="range" id="vsk" min="0" max="60" step="0.1" value="0"><span id="vtm">0:00</span><span class="vsg" id="vsg"></span>
     <select id="vsp">${["0.5","1","2","4","8","16"].map(r=>`<option value="${r}" ${r===rate?"selected":""}>${r}×</option>`).join("")}</select>
     ${stamps.length>1?`<select id="stp">${stamps.map((s,i)=>`<option value="${i}" ${i===si?"selected":""}>${clock(s)}${(o.cams[s]||[]).length?"":"  · no video"}${o.trig&&stMs(s)<=o.trig&&o.trig<stMs(s)+60000?"  ◀ happened":""}</option>`).join("")}</select>`:""}</div>
    <div id="vids"></div></div>`;
    $$(".sp [data-c]").forEach(b=>b.onclick=()=>{view=b.dataset.c;lsSet("tc.view",view);seek=mv?mv.currentTime:bt?bsec:0;shell()});
    $("#vsp").onchange=e=>{rate=e.target.value;lsSet("tc.rate",rate);vs.forEach(v=>v.playbackRate=+rate);e.target.blur()};
    if($("#stp"))$("#stp").onchange=e=>{si=+e.target.value;seek=0;e.target.blur();vids()};
    if($("#vtr"))$("#vtr").onclick=toTrig;
    if($("#vhud"))$("#vhud").onclick=()=>{lsSet("tc.hud",hudOn()?"0":"1");$("#vhud").classList.toggle("on",hudOn());hudUpd()};
    if($("#vfs"))$("#vfs").onclick=toStart;
    vids()};
  // the overlay on the front camera: the speed limit sign (top middle), the speed (bottom middle) and the indicators (top corners, flashing while they are on). It is sized in 1 % of the picture's width
  // (its font-size), so it scales with the video; where the video is not on screen (a minute with no video) there is none.
  function hudOn(){return lsGet("tc.hud","1")==="1"}
  // is that day a school day in the state of the spot (asked once per day and place: /api/schoolday), kept here; undefined until the answer is in
  const SDAY={},hudSchoolNow=()=>{const st=stamps[si],hms=shownAt(st,mv.currentTime);return hudSchool(SGV,stamps,si,mv.currentTime,(i,g)=>stMs(stamps[i])/1000+g.s0,{min:+hms.slice(0,2)*60+ +hms.slice(3,5)},(i,g)=>{
    const w=o.where&&o.where(stamps[i],g.s0);if(!w)return null;const day=LOC(stamps[i]).slice(0,10),k=day+"|"+(+w.lat).toFixed(1)+"|"+(+w.lon).toFixed(1);
    if(!(k in SDAY)){SDAY[k]=undefined;fetch("/api/schoolday?date="+day+"&lat="+w.lat+"&lon="+w.lon).then(r=>r.json()).then(j=>{SDAY[k]=j.school_day==null?null:!!j.school_day;hudUpd()}).catch(()=>{SDAY[k]=null})}return SDAY[k]})};
  const hudUpd=()=>{if(!(o.tele||o.info)||!mv)return;const shown=f=>{const v=f.querySelector("video");return !!v&&v.clientWidth>0&&v.clientHeight>0&&!f.hidden},figs=$$("#vids figure[data-c]"),fig=figs.find(f=>f.dataset.c==="front"&&shown(f))||figs.find(shown)||null,vd=fig&&fig.querySelector("video");
    figs.forEach(f=>{if(f!==fig){const x=f.querySelector(".hud");if(x)x.remove()}});      // the label goes on a camera that is on screen (a hidden or black tile has no picture to sit on: the label then ended up far from the video)
    if(!vd)return;
    if(window.ResizeObserver&&!fig._hro){fig._hro=new ResizeObserver(()=>{if(document.contains(fig))hudUpd()});fig._hro.observe(fig);fig._hro.observe(vd)}      // the label sits on the picture's box: measured again whenever the picture is resized (a zoomed camera, the window, the cards below loading), not only as the video plays
    if(!vd._hm){vd._hm=1;vd.addEventListener("loadedmetadata",hudUpd);vd.addEventListener("resize",hudUpd)}
    const fr=!!o.tele&&fig.dataset.c==="front";let h=fig.querySelector(".hud");      // the place and the time are on whichever camera is shown; the sign, the speed and the indicators only on the front one
    if(!hudOn()){if(h)h.remove();return}
    if(!h){h=document.createElement("div");h.className="hud";h.innerHTML='<div class="hsg" hidden><b></b></div><div class="hsp" hidden><b></b><small>km/h</small></div><svg class="hbk hl" viewBox="0 0 24 24"><path d="M2 12l9-8v5h11v6H11v5z"/></svg><svg class="hbk hr" viewBox="0 0 24 24"><path d="M2 12l9-8v5h11v6H11v5z"/></svg><div class="hin" hidden><b></b><span></span></div><div class="hgr" hidden><i>P</i><i>R</i><i>N</i><i>D</i></div><div class="hsr" hidden></div>';fig.appendChild(h)}
    const b=hudBox(vd.clientWidth,vd.clientHeight,vd.videoWidth,vd.videoHeight),st=h.style;st.left=(vd.offsetLeft+b.x)+"px";st.top=(vd.offsetTop+b.y)+"px";st.width=b.w+"px";st.height=b.h+"px";st.fontSize=(b.w/100)+"px";
    h.classList.toggle("nof",!fr);
    const T=fr?o.tele(stamps[si],mv.currentTime):null,sc=fr?hudSchoolNow():null,lim=fr?hudLimit(SGV,stamps,si,mv.currentTime,o.doubt,sc&&sc.state==="off"?g=>g===sc.sp:null):null,sg=h.querySelector(".hsg"),sp=h.querySelector(".hsp"),bk=hudBlink(T?T.blk:0),pk=fr&&!!o.parked&&!!o.parked(stamps[si],mv.currentTime);
    sg.hidden=pk||lim==null;sg.classList.toggle("sch",lim!=null&&!!sc&&sc.state==="on"&&lim===sc.lim);if(lim!=null){const n=sg.firstChild;if(n.textContent!==String(lim)){n.textContent=lim;sg.classList.toggle("d3",lim>=100)}}
    sp.hidden=pk||!T||T.v==null;if(T&&T.v!=null)sp.firstChild.textContent=Math.round(T.v);
    h.querySelector(".hl").classList.toggle("on",bk.l);h.querySelector(".hr").classList.toggle("on",bk.r);
    const gr=h.querySelector(".hgr"),G=fr&&o.gear?o.gear(stamps[si],mv.currentTime):null;      // bottom right, opposite the place and time: the gear selector, P R N D, the gear the car is in lit
    if(gr){gr.hidden=G==null;if(G!=null){const k=HUD_GEAR[G];if(k!=null&&gr.dataset.k!==String(k)){gr.dataset.k=k;[...gr.children].forEach((e,n)=>e.classList.toggle("on",n===k))}}}
    // where a speed sign was found: a fine orange rectangle on the picture round the sign, from the frames it was read in (g.ob: [second, across, down, radius, sure], fractions of the picture); the frame nearest this moment, the sign shown only while it is in view
    const rg=h.querySelector(".hsr");if(rg){const q=fr?hudRing(SGV[stamps[si]],mv.currentTime,g=>!(o.hide&&o.hide(stamps[si],g))):null;rg.hidden=!q;if(q){rg.style.left=(q[1]*100)+"%";rg.style.top=(q[2]*100)+"%";rg.style.width=rg.style.height=Math.max(2.5,q[3]*200*1.2)+"em";rg.classList.toggle("best",q[5])}}
    const inf=o.info?o.info(stamps[si],mv.currentTime):null,hi=h.querySelector(".hin");      // bottom left: where, and the local time
    if(hi){hi.hidden=!inf;if(inf){const k=inf.a+"|"+inf.b;if(hi.dataset.k!==k){hi.dataset.k=k;hi.firstChild.textContent=inf.a;hi.firstChild.hidden=!inf.a;hi.lastChild.textContent=inf.b}}}};
  // the signs read in these minutes (speed limits): shown beside the time while the video is at them
  let SGV={};const vsigns=()=>{const el=$("#vsg");if(!el||!mv)return;const t=mv.currentTime,L=(SGV[stamps[si]]||[]).filter(g=>t>=g.s0-1.5&&t<=g.s1+1.5&&!(o.hide&&o.hide(stamps[si],g)));
    {const c=(L.find(g=>g.kind!=="school")||{}).cam||(L.some(g=>g.kind!=="school")?"front":"");if(c!==sgCam){sgCam=c;hotUpd()}}
    const h=L.map(g=>`<i class="bsp" title="${esc("Speed limit "+g.text+(g.conf>0?", "+g.conf+"% sure":""))}">${esc(g.text)}</i>`).join("")+(o.signInfo?L.map(g=>o.signInfo(stamps[si],g)).join(""):"");if(el.innerHTML!==h)el.innerHTML=h};
  Promise.all(Array.from({length:Math.ceil(stamps.length/80)},(_,c)=>fetch("/api/signs?stamps="+stamps.slice(c*80,c*80+80).join(",")).then(r=>r.json()).catch(()=>({})))).then(parts=>{if(document.contains(host)){SGV=Object.assign({},...parts);vsigns()}});
  // The next minute is loaded in the background (last 25 s of this one) and swapped in when this one ends, so there is no wait between minutes.
  let nx=null,offp=false,swT=0;
  // A video element keeps its decoder and its buffered minute until its source is removed, and a browser only has a few decoders: six per minute, never released, and after
  // a while only one camera loads. So every element that is let go (the minute that ended, a minute loaded ahead and then not used, everything when the page is left) is emptied.
  const drop=x=>{try{x.pause();x.removeAttribute("src");x.load()}catch(e){}};
  const dropNext=()=>{if(nx){Object.keys(nx.m).forEach(c=>drop(nx.m[c]));nx=null}};
  const dropAll=()=>{clearTimeout(swT);swT=0;vs.forEach(drop);dropNext()};
  const wire=()=>{if($("#vcl"))$("#vcl").onclick=()=>{const c=$("#splc");if(c)c.click()};const sk=$("#vsk"),pl=$("#vpl"),tm=$("#vtm"),box=$("#vids"),seekAll=t=>vs.forEach(x=>{try{x.currentTime=t}catch(e){}});
    if(!mv)return;
    const cam=mv.parentNode.dataset.c;
    const ready=()=>{sk.max=mv.duration||60;vs.forEach(x=>x.playbackRate=+rate);if(seek||TCPAUSE){seekAll(seek||.01);seek=0}};      // paused: the first picture still shows

    const go=()=>{ready();if(!TCPAUSE)vs.forEach(x=>x.play().catch(()=>{}))};if(mv.readyState>=1)go();else mv.onloadedmetadata=go;
    // the button always shows what pressing it does: Pause while playing, Play while paused (a clip that ended into the next minute counts as playing)
    const lab=()=>{pl.textContent=(mv.paused||mv.ended)&&!(mv.ended&&si<stamps.length-1)?"▶ Play":"❚❚ Pause"};
    ["play","playing","pause","ended","emptied"].forEach(n=>mv.addEventListener(n,lab));lab();
    mv.ontimeupdate=()=>{if(!document.contains(host)){dropAll();return}vsigns();hotUpd();hudUpd();sk.value=mv.currentTime;if(o.onTime)o.onTime(stMs(stamps[si])+mv.currentTime*1000);if(o.onAt)o.onAt(stamps[si],mv.currentTime);tm.textContent=fmt(mv.currentTime)+" · "+shownAt(stamps[si],mv.currentTime);
      // keep the cameras together without seeking (a seek stalls that camera): a small drift is nudged out by speeding it up or slowing it down a little, only a large one is jumped
      vs.forEach(x=>{if(x===mv)return;const dr=x.currentTime-mv.currentTime;
        if(Math.abs(dr)>1.2){try{x.currentTime=mv.currentTime}catch(e){}x.playbackRate=+rate}
        else if(Math.abs(dr)>.25&&!mv.paused)x.playbackRate=+rate*(dr>0?.94:1.06);
        else if(x.playbackRate!==+rate)x.playbackRate=+rate});
      if(!nx&&mv.duration&&(mv.duration-mv.currentTime)/Math.max(1,+rate)<(vs.length>2?14:30))prep();
      // within a second of the end, with the next minute's front camera ready, the swap is made ON the clock instead of waiting for 'ended': no gap
      if(nx&&!swT&&nx.i===si+1&&mv.duration){const rem=(mv.duration-mv.currentTime)/Math.max(.25,+rate);if(rem<.8)swT=setTimeout(early,Math.max(0,rem*1000-60))}};      // the next minute is loaded ahead: 8 s before the end with all cameras (twelve decoders at once stall), 25 s with one or two
    mv.onended=()=>{if(TCPAUSE||si>=stamps.length-1)return;si++;seek=0;                  // the last frame of this minute stays on screen until the next one is loaded behind it, then they swap
      if(!(nx&&nx.i===si))prep(si);if(nx&&nx.i===si&&nx.m[cam]){const f=nx.m[cam],t0=Date.now(),go=()=>{if(!document.contains(host))return;if(f.readyState>=3||Date.now()-t0>2500)swap();else setTimeout(go,30)};go()}else vids()};
    mv.addEventListener("loadeddata",()=>{hudUpd();hotUpd()});
    // A video that cannot be played goes black in its own place and says why on the tile (nothing is added beside the tiles, so nothing moves): being moved to another drive (the page asks the server; it tries
    // again until the clip is there: the server finds a moved clip on the drive it is now on), or missing / the drive is away.
    if(!box.dataset.err){box.dataset.err="1";box.addEventListener("error",e=>{if(e.target.tagName==="VIDEO")lostVideo(e.target)},true)}
    pl.onclick=()=>{if(mv.paused){TCPAUSE=false;vs.forEach(x=>x.play().catch(()=>{}))}else{TCPAUSE=true;vs.forEach(x=>x.pause())}};
    sk.oninput=()=>seekAll(+sk.value)};
  // Loading the next minute ahead doubles the decoders (12 streams of 2896x1876 with all six cameras), which can make cameras stall: with all six it starts only in the last seconds.
  const prep=(i=si+1)=>{if(nx||i>=stamps.length)return;const s2=stamps[i],have=o.cams[s2]||[],m={};
    $$("#vids figure[data-c]").forEach(f=>{const c=f.dataset.c;if(have.includes(c)){const v=document.createElement("video");v.muted=true;v.playsInline=true;v.preload="auto";v.src=o.url(s2,c);v.load();m[c]=v}});
    nx={i,m}};
  // The next minute's videos are laid ON TOP of this minute's (same place, same size) and start playing; this minute's are taken away only once the new ones have shown their first
  // picture, so the screen never goes blank or flashes between minutes (it looks like one continuous recording).
  const swap=()=>{const m=nx.m;nx=null;clearTimeout(swT);swT=0;const olds=vs,used=[];olds.forEach(x=>{x.onended=null;x.ontimeupdate=null;x.onerror=null});      // the minute that is being left must not fire 'ended' into the next one
    $$("#vids figure[data-c]").forEach(f=>{const nv=m[f.dataset.c],old=f.querySelector("video");
      if(!nv||!old)return;used.push(nv);f.style.position="relative";nv.style.cssText="position:absolute;top:0;left:0;z-index:1;background:transparent";nv.playbackRate=+rate;nv._pf=0;f.insertBefore(nv,old.nextSibling);      // until it has shown a picture it is see-through: the old minute stays visible behind it
      
      const done=()=>{if(nv._ok)return;nv._ok=1;nv.style.cssText="";if(old.parentNode===f)f.removeChild(old);drop(old)};
      const p=nv.play();if(p&&p.then)p.then(()=>{if(nv.requestVideoFrameCallback)nv.requestVideoFrameCallback(()=>{nv._pf=1;done()});else{nv._pf=1;setTimeout(done,120)}}).catch(()=>{nv._pf=1;done()});
      setTimeout(done,4000)});
    olds.forEach(x=>{const f=x.parentNode;if(f&&!m[f.dataset.c])drop(x)});
    if($("#stp"))$("#stp").value=si;
    vs=$$("#vids figure[data-c]").map(f=>m[f.dataset.c]).filter(Boolean);mv=vs.find(v=>v.parentNode.dataset.c==="front")||vs[0];wire();vs.forEach(x=>{x.playbackRate=+rate;x.play().catch(()=>{})})};
  const early=()=>{swT=0;if(!mv||mv.paused||!nx||nx.i!==si+1||si>=stamps.length-1)return;const f=nx.m[mv.parentNode.dataset.c];
    if(!f||f.readyState<3||(mv.duration-mv.currentTime)>1.2*Math.max(1,+rate))return;si++;seek=0;swap()};
  // A minute with no video (the dashcam did not record it, the car was asleep, or its video is on no connected drive) is shown as the same black boxes, one for each camera, and
  // runs on by the clock so the minutes after it follow: the time is continuous. The front box shows its still of each second where stills were kept.
  const stopBlack=()=>{bstep=null;if(bt){clearInterval(bt);bt=0}};
  const blackMinute=(box,s,all)=>{stopBlack();vs=[];mv=null;const len=(o.len&&o.len[s])||60,cams=all?CORDER:[view];bplay=!TCPAUSE;bsec=Math.min(len,Math.max(0,seek));seek=0;
    box.className=all?"vgrid":"vone";
    box.innerHTML=`<div class="sub vnote" style="grid-column:1/-1;margin:0 0 4px">${o.syn&&o.syn[s]?"No video was recorded for this time.":"Looking up where this video is…"}</div>`
      +cams.map(c=>`<figure data-c="${c}" class="lost blk" ${all?'title="Click to see this camera large"':""}>${c==="front"?'<img class="blkimg" alt="" hidden>':""}<div class="lostb"><span>No video</span></div><figcaption>${CAMN[c]}</figcaption></figure>`).join("");
    if(all)$$("#vids figure[data-c]").forEach(f=>f.onclick=()=>{view=f.dataset.c;lsSet("tc.view",view);seek=bsec;shell()});
    const note=$(".vnote",box),img=$(".blkimg",box);let stills=false;
    if(!(o.syn&&o.syn[s])){
      fetch("/api/clipholders?stamps="+encodeURIComponent(s)).then(r=>r.json()).then(m=>{const h=m[s]||{state:"unknown"};if(!note)return;
        if(h.state==="kept"){const f=h.files.find(x=>x.cam==="front")||h.files[0];note.textContent="Not on a connected drive: "+f.drives.map(d=>`${d.label} (${sizeGB(d.size_gb)})`).join(", then ")+"."}
        else note.textContent=h.state==="deleted"?"This video has been deleted from every drive."+(stills?" Its stills are kept.":""):"No video was kept for this time."}).catch(()=>{if(note)note.textContent="No video for this time."});
      if(o.still)fetch("/api/clipstatus?stamps="+encodeURIComponent(s)).then(r=>r.json()).then(m=>{stills=!!(m[s]&&m[s].stills);paint()}).catch(()=>{})}
    const pl=$("#vpl"),sk=$("#vsk"),tm=$("#vtm"),lab=()=>{if(pl)pl.textContent=bplay?"❚❚ Pause":"▶ Play"};
    const paint=()=>{if(!document.contains(host))return;sk.max=len;sk.value=bsec;tm.textContent=fmt(bsec)+" · "+shownAt(s,bsec);if(o.onAt)o.onAt(s,bsec);
      if(img){if(stills){const u=o.still(s,Math.min(59,Math.floor(bsec)));if(img.getAttribute("src")!==u)img.src=u;img.hidden=false}else img.hidden=true}};
    lab();paint();
    if(pl)pl.onclick=()=>{bplay=!bplay;TCPAUSE=!bplay;lab()};if(sk)sk.oninput=()=>{bsec=+sk.value;paint()};
    // a key step in a minute with no video: a second (times the speed) at a time, into the next or the previous minute at its edges
    bstep=dt=>{bplay=false;lab();const t=bsec+dt;
      if(t>len&&si<stamps.length-1){stopBlack();si++;seek=0;if($("#stp"))$("#stp").value=si;vids();return}
      if(t<0&&si>0){stopBlack();si--;seek=Math.max(0,((o.len&&o.len[stamps[si]])||60)-1);if($("#stp"))$("#stp").value=si;vids();return}
      bsec=Math.max(0,Math.min(len,t));paint()};
    bt=setInterval(()=>{if(!document.contains(host)){stopBlack();return}if(!bplay)return;bsec+=.25*(+rate);
      if(bsec>=len){if(si<stamps.length-1){stopBlack();si++;seek=0;if($("#stp"))$("#stp").value=si;vids();return}bplay=false;bsec=len;lab()}paint()},250)};
  const vids=()=>{dropAll();stopBlack();
    const s=stamps[si],have=o.cams[s]||[],all=view==="all",show=all?CORDER:[have.includes(view)?view:have.includes("front")?"front":have[0]];
    const box=$("#vids");if(!have.length){blackMinute(box,s,all);return}
    box.className=all?"vgrid":"vone";
    box.innerHTML=show.map(c=>have.includes(c)?`<figure data-c="${c}" class="${o.hot===c&&hotNow(seek)?"hot":""}" ${all?'title="Click to see this camera large"':""}><video muted playsinline preload="auto" src="${o.url(s,c)}"></video><figcaption>${CAMN[c]}${o.hot===c&&hotNow(seek)?" · detected here":""}</figcaption></figure>`:`<figure class="none"><div>not recorded this minute</div><figcaption>${CAMN[c]}</figcaption></figure>`).join("");
    vs=$$("#vids video");mv=vs.find(v=>v.parentNode.dataset.c==="front")||vs[0];if(!mv){return}
    if(all)$$("#vids figure[data-c]").forEach(f=>f.onclick=()=>{view=f.dataset.c;lsSet("tc.view",view);seek=mv.currentTime;shell()});
    wire()};
  // nothing plays while the page is hidden (a hidden tab still decodes six streams otherwise)
  const hide=()=>{if(!document.contains(host)){document.removeEventListener("visibilitychange",hide);dropAll();return}if(document.hidden&&mv&&!mv.paused){offp=true;vs.forEach(x=>x.pause())}else if(!document.hidden&&offp){offp=false;vs.forEach(x=>{try{x.currentTime=x.currentTime+.01}catch(e){}x.play().catch(()=>{})})}};
  document.addEventListener("visibilitychange",hide);
  // Watchdog: a camera that has stopped moving while the others play (the browser gave up its decoder, or the read from the drive stalled) is loaded again at the same
  // second, up to 4 times a minute each; the page is left alone while paused or hidden.
  const dog=setInterval(()=>{if(!document.contains(host)){clearInterval(dog);dropAll();return}
    if(!mv||mv.paused||mv.ended||document.hidden||!vs.length)return;const now=Date.now();
    vs.forEach(x=>{if(x._pf===0&&x.readyState>=3&&x.currentTime>1.5&&!x._nudged){x._nudged=1;try{x.currentTime=x.currentTime+.01}catch(e){}}});      // a picture the browser never painted after the swap: a small seek makes it paint
    vs.forEach(x=>{const at=x.currentTime,same=x._at!=null&&Math.abs(at-x._at)<.01;x._at=at;x._still=same?(x._still||0)+1:0;
      if(x.ended||x._still<2||!x.getAttribute("src"))return;
      x._rv=(x._rv||[]).filter(t=>now-t<60000);if(x._rv.length>=4)return;x._rv.push(now);x._still=0;
      const src=x.getAttribute("src"),t=Math.max(0,(x===mv?at:mv.currentTime)),r=+rate;
      try{x.pause();x.removeAttribute("src");x.load();x.addEventListener("loadedmetadata",()=>{try{x.currentTime=t}catch(e){}x.playbackRate=r;x.play().catch(()=>{})},{once:true});x.src=src;x.load()}catch(e){}})},1500);
  // Right-click on a video: show it in Finder, or copy it (this minute, or every minute here, all cameras) to a folder. The videos are named by the address they play from; the server turns them into files.
  const cfUrls=ss=>ss.flatMap(x=>(o.cams[x]||[]).map(c=>o.url(x,c)));
  host.addEventListener("contextmenu",e=>{const fg=e.target.closest&&e.target.closest("#vids figure[data-c]");if(!fg||fg.classList.contains("blk")||fg.classList.contains("none")||!stamps[si])return;
    e.preventDefault();const st=stamps[si],c=fg.dataset.c,all=stamps.filter(x=>(o.cams[x]||[]).length),here=(o.cams[st]||[]).length,nm=a=>"TeslaCam "+a[0]+(a.length>1?" to "+a[a.length-1].slice(11):"");
    cfMenu(e.clientX,e.clientY,[
      [`Show this ${CAMN[c].toLowerCase()} video in Finder`,()=>cfAct({action:"reveal",urls:[o.url(st,c)]})],
      here>1?[`Show this minute's ${here} videos in Finder`,()=>cfAct({action:"reveal",urls:cfUrls([st])})]:null,
      [`Copy this minute (${here} video${here>1?"s":""}) to a folder…`,()=>cfAct({action:"copy",urls:cfUrls([st]),name:nm([st])})],
      all.length>1?[`Copy all ${all.length} minutes here (${cfUrls(all).length} videos) to a folder…`,()=>cfAct({action:"copy",urls:cfUrls(all),name:nm(all)})]:null])});
  // Keys: Space pauses and plays; the arrow keys step back and forward by one picture, or by as many as the speed chosen (2x = two, 0.5x = one); a step pauses. At the edge of a minute the step goes on into the next or the previous one.
  const FPS=36,kstep=d=>{TCPAUSE=true;const n=Math.max(1,+rate);
    if(mv){if(mv.readyState<1)return;vs.forEach(x=>x.pause());const dur=mv.duration||60,t=(Math.floor(mv.currentTime*FPS+1e-6)+d*n+.5)/FPS,to=v=>vs.forEach(x=>{try{x.currentTime=v}catch(e){}});
      if(t>=dur){if(si<stamps.length-1){si++;seek=.5/FPS;if($("#stp"))$("#stp").value=si;vids()}else to(Math.max(0,dur-.5/FPS))}
      else if(t<0){if(si>0){si--;seek=Math.max(0,((o.len&&o.len[stamps[si]])||60)-1.5/FPS);if($("#stp"))$("#stp").value=si;vids()}else to(0)}
      else to(t)}
    else if(bstep)bstep(d*n)};
  const key=e=>{if(!document.body.contains(host)){removeEventListener("keydown",key);return}
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||(e.key!==" "&&e.key!=="ArrowLeft"&&e.key!=="ArrowRight"))return;
    const t=e.target,tg=(t&&t.tagName)||"";if(/SELECT|TEXTAREA/.test(tg)||(tg==="INPUT"&&t.type!=="range")||(t&&t.isContentEditable)||$(".rpop")||$(".cfm"))return;
    if(e.key===" "){if(tg==="BUTTON")return;const b=$("#vpl",host);if(b){e.preventDefault();b.click()}return}
    if(!mv&&!bstep)return;e.preventDefault();kstep(e.key==="ArrowRight"?1:-1)};
  if(window.__cpk)removeEventListener("keydown",window.__cpk);window.__cpk=key;addEventListener("keydown",key);
  host.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("button");if(b&&b.blur)b.blur()});      // a clicked button must not keep the Space key
  shell();
  // the page can move the video to a clock time (clicking the map or the chart)
  return {refresh:()=>vsigns(),setEvent:(cam,trig)=>{o.hot=cam||"";if(trig)o.trig=trig;hotUpd();hudUpd()},      // a Sentry event picked inside a longer video: the camera that detected it is marked from a few seconds before to some after the moment
    seekAt:(st,sec)=>{const i=stamps.indexOf(st);if(i<0)return;                 // a minute and a second in it (the page works these out in UTC)
      if(i===si&&mv&&mv.readyState>0){vs.forEach(x=>{try{x.currentTime=sec}catch(e){}})}
      else{si=i;seek=Math.max(0,sec);bplay=!TCPAUSE;if($("#stp"))$("#stp").value=si;vids()}},
    seek:ms=>{let i=stamps.findIndex(s=>stMs(s)<=ms&&ms<stMs(s)+61000);if(i<0)i=stamps.findIndex(s=>stMs(s)>ms);if(i<0)return;
    if(i===si&&mv&&mv.readyState>0){vs.forEach(x=>{try{x.currentTime=(ms-stMs(stamps[i]))/1000}catch(e){}})}
    else{si=i;seek=Math.max(0,(ms-stMs(stamps[i]))/1000);if($("#stp"))$("#stp").value=si;vids()}}};
}
// The right-click menu of a video (items: [[text, action] | null]) and the small note of a copy: asked for, progress, done (with a button to open the folder).
function cfMenu(x,y,items){$$(".cfm").forEach(m=>m.remove());const m=document.createElement("div");m.className="cfm";
  items.filter(Boolean).forEach(([t,fn])=>{const b=document.createElement("button");b.textContent=t;b.onclick=()=>{off();fn()};m.appendChild(b)});
  document.body.appendChild(m);m.style.left=Math.max(4,Math.min(x,innerWidth-m.offsetWidth-4))+"px";m.style.top=Math.max(4,Math.min(y,innerHeight-m.offsetHeight-4))+"px";
  const ev=["mousedown","keydown","scroll","blur"],h=e=>{if(e.type==="keydown"&&e.key!=="Escape")return;if(e.type==="mousedown"&&m.contains(e.target))return;off()};
  function off(){m.remove();ev.forEach(n=>removeEventListener(n,h,true))}
  setTimeout(()=>ev.forEach(n=>addEventListener(n,h,true)),0)}
function cfNote(html,ms){let n=$("#cfn");if(!n){n=document.createElement("div");n.id="cfn";n.className="cfn";document.body.appendChild(n)}n.innerHTML=html;n.hidden=false;clearTimeout(n._t);if(ms)n._t=setTimeout(()=>{n.hidden=true},ms);return n}
async function cfAct(b){const gb=x=>(x/1e9).toFixed(1)+" GB";
  try{if(b.action==="copy")cfNote("Choose a folder to copy to…");
    const r=await (await fetch("/api/clipfiles",{method:"POST",body:JSON.stringify(b)})).json();
    if(r.cancelled){cfNote("",1);return}
    if(!r.ok){cfNote(esc(r.error||"That did not work."),6000);return}
    if(b.action==="reveal"){cfNote("",1);return}
    const fin=st=>{const fl=st.failed&&st.failed.length;cfNote(`${st.state==="error"?"Could not copy the videos.":`Copied ${st.done-(fl||0)} video${st.done-(fl||0)===1?"":"s"} (${gb(st.bytes_done)}) to <b>${esc(st.dest.split("/").slice(-2).join("/"))}</b>`}${fl?` · ${fl} failed`:""}<button class="btn" id="cfo">Show in Finder</button>`,20000);
      const o=$("#cfo");if(o)o.onclick=()=>fetch("/api/clipfiles",{method:"POST",body:JSON.stringify({action:"open",job:r.job})})};
    for(let st=r;;){if(st.state!=="running"){fin(st);return}
      cfNote(`Copying ${st.done} of ${st.n} videos · ${gb(st.bytes_done)} of ${gb(st.bytes)}<progress max="${st.bytes||1}" value="${st.bytes_done}"></progress>`);
      await new Promise(z=>setTimeout(z,600));st=await (await fetch("/api/clipfiles",{method:"POST",body:JSON.stringify({action:"status",job:r.job})})).json()}
  }catch(e){cfNote(esc(String(e.message||e)),6000)}}
// one Sentry or Saved event folder (role = which drive, folder = SentryClips | SavedClips)
async function sentryPlayer(host,ev,role=ev&&ev.role||"A",folder="SentryClips"){
  let stamps=Object.keys(ev.clips).sort(),cams=ev.clips,loc=ev.loc,more=null;const t=ev.ts,what=ev.reason?reason(ev.reason):folder==="SavedClips"?"Saved clip":"Sentry event",trig=Date.parse(ev.cts||t);
  // A Saved clip keeps a lot from before the moment it was saved and only a little after it; the dashcam went on recording, so as many minutes after as before
  // are added from its continuous recording (when it is on a connected drive): the player then shows the same stretch on both sides of the moment
  if(folder==="SavedClips"&&stamps.length){
    const stMs=x=>Date.parse(x.slice(0,10)+"T"+x.slice(11).replace(/-/g,":")),before=stamps.filter(x=>stMs(x)<=trig).length,have=stamps.filter(x=>stMs(x)>trig).length,want=before-1-have;
    if(want>0){try{const r=await fetch("/api/clips/after/"+encodeURIComponent(stamps[stamps.length-1])+"?n="+want+"&skip="+encodeURIComponent(stamps.join(",")));const d=r.ok?await r.json():null;
      if(d&&d.clips&&Object.keys(d.clips).length){more=d;stamps=stamps.concat(Object.keys(d.clips).sort());cams=Object.assign({},ev.clips,d.clips);loc=Object.assign({},ev.loc||{},d.loc||{})}}catch(e){}}}
  const extra=more?Object.keys(more.clips).length:0;
  clipPlayer(host,{stamps,cams,loc,trig,at:folder==="SentryClips"?"trig":"",hot:folder==="SentryClips"?EVCAM[ev.cam]||"":"",info:evInfo(()=>loc,ev.at||ev.city,ev.lo),url:(s,c)=>more&&more.play[s]?`/footage/${more.play[s]}/RecentClips/${s}-${c}.mp4`:`/footage/${role}/${folder}/${ev.id}/${s}-${c}.mp4`,
    head:`${esc(what)} on ${dayName(t.slice(0,10))} at ${hms(t)}${ev.city?" · "+esc(ev.city):""}${ev.street&&folder==="SavedClips"?" · "+esc(ev.street):""}`});
  // the full-size pictures kept of the moment (they stay when the video is deleted)
  const ty=folder==="SavedClips"?"saved":"sentry";let sh=null;
  try{const r=await fetch("/api/clips/shots/"+ty+"/"+encodeURIComponent(ev.id));sh=r.ok?await r.json():null}catch(e){}
  if(sh&&sh.cams&&sh.cams.length){const d=document.createElement("div");d.className="shots";
    d.innerHTML=camSort(sh.cams).map(c=>`<a href="/eventshot/${ty}/${esc(ev.id)}/${c}.jpg" target="_blank"><img alt="" decoding="async" loading="lazy" src="/eventshot/${ty}/${esc(ev.id)}/${c}.jpg"><span>${esc(CAMN[c]||c)}</span></a>`).join("");host.appendChild(d)}
}

// ---------- Places (the places manager) and the page for one place
const SOON=/coming soon/i;      // a charger listed before it opens (PlugShare, Chargefox, Evie ... put it in the name)
let PL={tab:"saved",q:"",visited:false,soon:false,net:"all",state:"all",view:"list",freq:(()=>{try{return +localStorage.getItem("plFreq")||1}catch(_){return 1}})()},SYNCPOLL=null,PLM=null;
// A map of the rows of the current Places tab (same filters as the list). Dots are small so they do not hide each other;
// places you have used are solid, the rest faded. New Zealand is left out for now.
// ---------- range on the Places map (lib/app_reach.py): pick chargers, see where a car leaving them with some charge can get to by road, or which roads are far from any charger
const RG={on:false,tab:"",sel:new Set(),out:new Set(),frac:100,reserve:null,basis:"km",can:true,cannot:false,ret:false,st:null,tok:0,pts:{},names:{},stretches:[],unit:"km",listOpen:false,T:null,note:""};
const rgMap=()=>{try{return PLM&&PLM.m&&PLM.m.getLayer("pl")?PLM.m:null}catch(e){return null}};      // the map is ready once its own layers are in (it is never "loaded" while tiles are still coming)
function rgHide(ids){const m=rgMap();if(!m)return;(ids||["rg","rgg"]).forEach(i=>{if(m.getLayer(i))m.setLayoutProperty(i,"visibility","none")})}
function rgShow(r){const m=rgMap();if(!m)return;const c=[[r.bbox[1],r.bbox[2]],[r.bbox[3],r.bbox[2]],[r.bbox[3],r.bbox[0]],[r.bbox[1],r.bbox[0]]],id=r.mode==="gaps"?"rgg":"rg",s=m.getSource(id);
  if(s)s.updateImage({url:r.img,coordinates:c});else{m.addSource(id,{type:"image",url:r.img,coordinates:c});m.addLayer({id,type:"raster",source:id,paint:{"raster-opacity":.9,"raster-fade-duration":0}},m.getLayer("pl")?"pl":undefined)}
  m.setLayoutProperty(id,"visibility","visible")}
function rgSel(){const m=rgMap();if(!m||!m.getSource("sel"))return;
  m.getSource("sel").setData({type:"FeatureCollection",features:[...RG.sel].filter(k=>RG.pts[k]).map(k=>({type:"Feature",geometry:{type:"Point",coordinates:[RG.pts[k][1],RG.pts[k][0]]},properties:{o:RG.out.has(k)?1:0}}))})}
function rgPick(keys){keys.forEach(k=>RG.sel.has(k)?RG.sel.delete(k):RG.sel.add(k));RG.out=new Set();rgSel();rgPanel();rgRun()}
function rgRun(){clearTimeout(RG.T);RG.T=setTimeout(rgGo,250)}
async function rgGo(){
  const m=rgMap(),tok=++RG.tok;if(!m)return;
  const F=PLM.feats?PLM.feats():[],keys=RG.sel.size?[...RG.sel]:F.map(f=>f.properties.key),pts=keys.filter(k=>RG.pts[k]).map(k=>[RG.pts[k][0],RG.pts[k][1],k]),modes=[RG.can?"reach":"",RG.cannot?"gaps":""].filter(Boolean);
  if(!RG.cannot)RG.stretches=[];
  if(!RG.can)rgHide(["rg"]);if(!RG.cannot)rgHide(["rgg"]);
  if(!RG.on||!pts.length||!modes.length||!RG.st||!RG.st.built){if(!RG.on||!modes.length||!pts.length)rgHide();RG.note="";rgNote();rgList();return}
  const b=m.getBounds(),dy=(b.getNorth()-b.getSouth())*.1,dx=(b.getEast()-b.getWest())*.1,bbox=[Math.max(-80,b.getSouth()-dy),Math.max(-180,b.getWest()-dx),Math.min(80,b.getNorth()+dy),Math.min(180,b.getEast()+dx)];
  RG.note="Calculating…";rgNote();const notes=[];
  for(const mode of modes){
    let r;try{r=await (await fetch("/api/reach",{method:"POST",body:JSON.stringify({pts,mode,frac:RG.frac/100,reserve:(RG.reserve==null?RG.st.reserve:RG.reserve)/100,round_trip:RG.ret,basis:RG.basis,bbox,size:cfg("reach.image_px")})})).json()}catch(e){r={error:String(e)}}
    if(tok!==RG.tok)return;
    if(r.error||r.empty){rgHide([mode==="gaps"?"rgg":"rg"]);if(r.error&&r.error!=="needs_graph")notes.push(esc(r.error));continue}
    if(mode==="reach")RG.out=new Set(r.outline||[]);else RG.stretches=r.stretches||[];
    RG.unit=r.unit;rgShow(r);
    notes.push(mode==="gaps"?`<i class="rgb gaps"></i> further than ${n0(r.safe)} ${r.unit} from a ${rgThing()}`:`<i class="rgb"></i> 0 – ${n0(r.vmax)} ${r.unit} left · ${n0(r.n)} ${rgThing(r.n)}`)}
  rgList();rgSel();RG.note=notes.join(" &nbsp; ");rgNote()}
function pmFit(){const e=PLM&&PLM.el;if(!e||!e.isConnected)return;const h=Math.max(300,Math.floor(innerHeight-e.getBoundingClientRect().top-14));if(Math.abs(e.offsetHeight-h)>2){e.style.height=h+"px";try{PLM.m.resize()}catch(x){}}}
addEventListener("resize",()=>pmFit());
// what the map's points are called: the tab (Superchargers, saved places, stops) or, on the Chargers tab, the network picked there ("Evie charger"); plural when given a count other than 1
function rgThing(n){const w=PL.tab==="sc"?"Supercharger":PL.tab==="saved"?"saved place":PL.tab==="found"?"stop":PL.net==="all"?"charger":PL.net==="Tesla"||PL.net==="Tesla Supercharger"?"Supercharger":(SYNCNOT.includes(PL.net)?"charger":(PL.net==="3rd-Party"?"3rd-party":PL.net)+" charger");return n==null||n===1?w:w+"s"}
function rgList(){const el=$("#rgl");if(!el)return;const L=RG.on&&RG.cannot?RG.stretches:[],nm=k=>esc(RG.names[k]||k);
  el.innerHTML=L.length?`<details class="card rgstr"${RG.listOpen?" open":""}><summary><b>Longest stretches without a ${rgThing()}</b></summary>${L.map((x,i)=>`<div><a href="#" data-sl="${i}">${nm(x.a)} → ${nm(x.b)}</a> <span class="sub">${n0(x.cost)} ${esc(RG.unit)}</span></div>`).join("")}</details>`:"";
  const d=$("details",el);if(d)d.ontoggle=()=>{RG.listOpen=d.open};
  $$("[data-sl]",el).forEach(a=>a.onclick=ev=>{ev.preventDefault();const x=L[+a.dataset.sl],m=rgMap();if(m&&x)m.flyTo({center:[x.lon,x.lat],zoom:6.5,duration:600})})}
async function rgAt(e){
  const m=rgMap();if(!RG.on||!RG.st||!RG.st.built||!m)return;
  if(m.getLayer("pl")&&m.queryRenderedFeatures(e.point,{layers:["pl"]}).length)return;
  const F=PLM.feats?PLM.feats():[],pt=k=>[RG.pts[k][0],RG.pts[k][1],k],pts=F.map(f=>f.properties.key).filter(k=>RG.pts[k]).map(pt),reach_pts=RG.sel.size?[...RG.sel].filter(k=>RG.pts[k]).map(pt):undefined;      // the nearest charger is the nearest of all shown; the range left is from the ones picked
  if(!pts.length)return;
  const pop=new maplibregl.Popup({offset:6,maxWidth:"320px"}).setLngLat(e.lngLat).setHTML('<div style="font:13px system-ui;color:#111">Calculating…</div>').addTo(m);
  let r;try{r=await (await fetch("/api/reach/at",{method:"POST",body:JSON.stringify({pts,reach_pts,lat:e.lngLat.lat,lon:e.lngLat.lng,basis:RG.basis,frac:RG.frac/100,reserve:(RG.reserve==null?RG.st.reserve:RG.reserve)/100,round_trip:RG.ret})})).json()}catch(x){r={error:String(x)}}
  const nm=k=>esc(RG.names[k]||k),u=esc(r.unit||RG.unit),row=(t,k,c)=>`<div style="margin:2px 0"><span style="color:#555">${t}</span> <b>${nm(k)}</b> · ${n0(c)} ${u}</div>`;
  pop.setHTML(`<div style="font:13px system-ui;color:#111">${r.error?esc(r.error==="needs_graph"?"":r.error):!(r.near||[]).length?"No "+rgThing()+" within reach of the roads here.":row("Nearest "+rgThing(),r.near[0].key,r.near[0].cost)+(r.other?row("The other way",r.other.key,r.other.cost)+`<div style="margin:2px 0;color:#555">Between them ${n0(r.between)} ${u}</div>`:"")+(r.left!=null?`<div style="margin:2px 0;color:#555">Charge left here ${n0(r.left)} ${u}</div>`:"")}</div>`)}
function rgNote(){const e=$("#rgs");if(e)e.innerHTML=RG.note}
async function rgStatus(){try{RG.st=await (await fetch("/api/reach")).json()}catch(e){RG.st={built:false,error:String(e)}}rgPanel();if(RG.st.job&&RG.st.job.running)setTimeout(rgStatus,1500);else rgRun()}
function rgPanel(){
  const el=$("#rg");if(!el)return;
  if(!RG.on){el.innerHTML='<button class="chip" id="rgon">Range</button>';$("#rgon").onclick=()=>{RG.on=true;if(!RG.st)rgStatus();rgPanel()};return}
  const st=RG.st||{built:true,reserve:10},j=st.job||{};
  let h='<button class="chip on" id="rgon">Range</button>';
  if(!st.built){h+=j.running?`<span class="sub">${esc(j.step||"")}${j.total>1?" "+n0(j.done)+" of "+n0(j.total):""}</span>`:`<button class="btn" id="rgbuild">Build road network</button>${j.error?`<span class="sub" style="color:var(--bad);user-select:text">${esc(j.error)}</span>`:""}`}
  else h+=`<span class="sub">${RG.sel.size} selected</span><button class="chip" id="rgall">All shown</button><button class="chip" id="rgnone">Clear</button>
    <label class="sub">Charge <input type="number" id="rgf" min="5" max="100" step="5" value="${RG.frac}" style="width:56px"> %</label>
    <label class="sub">Reserve <input type="number" id="rgr" min="0" max="80" step="5" value="${RG.reserve==null?st.reserve:RG.reserve}" style="width:56px"> %</label>
    <label class="sub"><input type="checkbox" id="rgret"${RG.ret?" checked":""}> Include return trip</label>
    <label class="sub"><input type="checkbox" id="rgcan"${RG.can?" checked":""}> In range</label><label class="sub"><input type="checkbox" id="rgcnt"${RG.cannot?" checked":""}> Out of range</label><span class="sub" id="rgs">${RG.note}</span>`;
  el.innerHTML=h;pmFit();$("#rgon").onclick=()=>{RG.on=false;RG.tok++;rgHide();rgList();const m=rgMap();if(m&&m.getSource("sel"))m.getSource("sel").setData({type:"FeatureCollection",features:[]});rgPanel()};
  const bd=$("#rgbuild");if(bd)bd.onclick=async()=>{await fetch("/api/reach/build",{method:"POST",body:"{}"});RG.st={built:false,job:{running:true,step:"Starting"}};rgPanel();setTimeout(rgStatus,800)};
  if(!st.built)return;
  $("#rgall").onclick=()=>{(PLM.feats?PLM.feats():[]).forEach(f=>RG.sel.add(f.properties.key));RG.out=new Set();rgSel();rgPanel();rgRun()};
  $("#rgnone").onclick=()=>{RG.sel=new Set();RG.out=new Set();rgSel();rgPanel();rgRun()};
  $("#rgf").onchange=e=>{RG.frac=Math.min(100,Math.max(5,+e.target.value||100));rgRun()};$("#rgr").onchange=e=>{RG.reserve=Math.min(80,Math.max(0,+e.target.value||0));rgRun()};
  $("#rgret").onchange=e=>{RG.ret=e.target.checked;rgRun()};$("#rgcan").onchange=e=>{RG.can=e.target.checked;rgRun()};$("#rgcnt").onchange=e=>{RG.cannot=e.target.checked;rgRun()}}
// called each time the Places map is drawn: the panel, and (once per map) the box select and the redraw after the map has moved
function rgInit(){
  if(RG.tab!==PLM.tab){RG.tab=PLM.tab;RG.sel=new Set();RG.out=new Set();rgHide()}
  rgPanel();if(PLM.rgBound)return;PLM.rgBound=true;const m=PLM.m,c=m.getCanvasContainer();
  m.on("moveend",()=>{if(RG.on)rgRun()});m.on("click",rgAt);
  c.addEventListener("mousedown",e=>{if(!(RG.on&&e.shiftKey&&e.button===0))return;e.preventDefault();e.stopPropagation();m.dragPan.disable();
    const r=c.getBoundingClientRect(),x0=e.clientX-r.left,y0=e.clientY-r.top,bx=document.createElement("div");bx.style.cssText="position:absolute;border:1.5px solid #2563eb;background:rgba(37,99,235,.12);pointer-events:none;z-index:3";c.appendChild(bx);
    const mv=ev=>{const x=ev.clientX-r.left,y=ev.clientY-r.top;bx.style.left=Math.min(x,x0)+"px";bx.style.top=Math.min(y,y0)+"px";bx.style.width=Math.abs(x-x0)+"px";bx.style.height=Math.abs(y-y0)+"px"};
    const up=ev=>{removeEventListener("mousemove",mv);removeEventListener("mouseup",up);bx.remove();m.dragPan.enable();const x=ev.clientX-r.left,y=ev.clientY-r.top;
      const ks=[...new Set(m.queryRenderedFeatures([[Math.min(x,x0),Math.min(y,y0)],[Math.max(x,x0),Math.max(y,y0)]],{layers:["pl"]}).map(f=>f.properties.key))];if(ks.length){ks.forEach(k=>RG.sel.add(k));RG.out=new Set();rgSel();rgPanel();rgRun()}};
    addEventListener("mousemove",mv);addEventListener("mouseup",up)},true)}
// ---------- the card of a charging site on a map: only what that network tells (Tesla's sites tell a lot, a PlugShare one little); every line is left out when unknown
const CONN={iec_62196_type2:"Type 2","iec 62196 type 2":"Type 2",ccs_combo2:"CCS2",chademo:"CHAdeMO","nacs (tesla)":"NACS","wall (au/nz)":"Wall plug","three phase (5-pin)":"3-phase","caravan mains (15a)":"15 A outlet"};
const SPEED={supercharger:"Supercharger",dc_fast:"DC fast",ac_destination:"AC"};
const ccHours=h=>!h?"":/^(available |open )?24\/7$/i.test(h.trim())?"24/7":/varies/i.test(h)?"":h.replace(/^Daily /,"");
const ccNow=tz=>{try{const f=new Intl.DateTimeFormat("en-AU",{timeZone:tz||undefined,weekday:"short",hour:"2-digit",minute:"2-digit",hour12:false}).formatToParts(new Date()),g=t=>(f.find(x=>x.type===t)||{}).value;return{day:g("weekday"),hm:(g("hour")==="24"?"00":g("hour"))+":"+g("minute"),mon:new Date().toLocaleString("en-AU",{month:"short",timeZone:tz||undefined})}}catch(e){return null}};
const ccRateNow=(rows,tz)=>{const n=ccNow(tz);if(!n||!rows||!rows.length)return null;return rows.find(r=>(!r.days.length||r.days.includes(n.day))&&(!r.months.length||r.months.includes(n.mon))&&(!r.start||(r.start<=n.hm&&n.hm<(r.end||"24:00"))))||null};
const ccMoney=v=>v==null?"":"$"+(+v).toFixed(2);
function chargerCard(S,o){
  o=o||{};const h=S.hardware||{},a=S.access||{},t=S.tariffs||{},pl=S.place||{},tz=pl.timezone;
  const pill=(txt,tip)=>txt?`<span class="ccp"${tip?` title="${esc(tip)}"`:""}>${esc(txt)}</span>`:"";
  const conns=[...new Set((h.connectors||[]).map(c=>CONN[String(c).toLowerCase()]||c))];
  const pills=[h.kw?pill(n0(h.kw)+" kW",SPEED[h.speed]||""):pill(SPEED[h.speed]||""),h.tier&&h.tier!==h.speed?pill(h.tier,"Hardware"):"",
    h.stalls?pill(n0(h.stalls)+(h.stalls===1?" stall":" stalls")+(h.available!=null?" · "+n0(h.available)+" free":""),h.available!=null?"Free when last checked":""):"",
    conns.length?pill(conns.join(" · "),"Connectors"):"",h.tethered===true?pill("Cable attached"):"",
    a.tesla_only?pill("Tesla only"):S.network==="Tesla"&&a.open_to_all?pill("Open to all EVs"):"",pill(ccHours(a.hours),"Hours")].join("");
  // price: now, the day's range, and the fees; members and non-Tesla prices when the network gives both
  const sched=t.schedule&&t.schedule.length?t.schedule:t.members&&t.members.length?t.members:[],now=ccRateNow(sched,tz),rates=sched.map(r=>r.rate).filter(x=>x!=null);
  const lo=rates.length?Math.min(...rates):null,hi=rates.length?Math.max(...rates):null;
  const nt=t.non_tesla&&t.non_tesla.length?ccRateNow(t.non_tesla,tz)||t.non_tesla[0]:null;
  let price=now&&now.rate!=null?`<b>${ccMoney(now.rate)}</b>/kWh now${lo!=null&&hi!==lo?` <span class="ccs">· ${ccMoney(lo)}–${ccMoney(hi)} by time</span>`:""}`:t.per_kwh!=null?`<b>${ccMoney(t.per_kwh)}</b>/kWh`:t.range?esc(t.range):"";
  const fees=[nt&&nt.rate!=null&&S.network==="Tesla"&&!(now&&now.rate===nt.rate)?"non-Tesla "+ccMoney(nt.rate)+"/kWh":"",t.idle>0?"idle "+ccMoney(t.idle)+"/min":"",t.congestion>0?"busy fee "+ccMoney(t.congestion)+"/min":"",t.parking?"parking "+(typeof t.parking==="number"?ccMoney(t.parking):esc(String(t.parking))):""].filter(Boolean);
  const schedTip=sched.map(r=>`${r.label||""} ${r.start||""}–${r.end||""} ${ccMoney(r.rate)}`).join("\n");
  // busy (Tesla): today's hours as small bars, this hour marked
  let busy="";const B=S.busy;if(B&&B.days){const n=ccNow(tz),di=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].indexOf(n&&n.day),hrs=(B.days[di<0?0:di]||{}).hours||[],ch=n?+n.hm.slice(0,2):-1,mx=Math.max(.01,...hrs);
    if(hrs.length)busy=`<div class="ccb" title="${esc(B.text||"")}">${hrs.map((v,i)=>`<i style="height:${Math.max(2,Math.round(22*v/mx))}px"${i===ch?' class="on"':""}></i>`).join("")}</div><div class="ccs">${esc(B.text||"Busy by hour today")}</div>`}
  const F=S.facilities,am=(S.amenities||[]);
  const near=F&&F.rating?`<span title="${esc(Object.entries(F.categories||{}).map(([k,v])=>k+": "+v.slice(0,3).join(", ")).join("\n"))}">${esc((F.badge||"").split("·").pop().trim())} ${esc(F.rating)} nearby</span>`:"";
  const use=o.charges?`You: ${n0(o.charges)} charge${o.charges>1?"s":""}${o.kwh?" · "+n0(o.kwh)+" kWh":""}${o.cost?" · "+money(o.cost):""}`:"";
  const addr=[pl.street||pl.address,pl.suburb,pl.state].filter(Boolean).filter((x,i,A)=>A.indexOf(x)===i).join(", ");
  const chk=S.checked?new Date(S.checked).toLocaleDateString("en-AU",{day:"numeric",month:"short",year:"numeric"}):"";
  return `<div class="cc"><b class="cch">${esc(S.name||o.name||"")}</b>
    <div class="ccs"><i class="ccd" style="background:${o.col||"#888"}"></i>${esc(S.network||"")}${S.operator&&S.operator!==S.network?" · "+esc(S.operator):""}${addr?" · "+esc(addr):""}</div>
    ${pills.trim()?`<div class="ccf">${pills}</div>`:""}
    ${price||fees.length?`<div class="ccr"${schedTip?` title="${esc(schedTip)}"`:""}>${price}${fees.length?`<div class="ccs">${fees.join(" · ")}</div>`:""}</div>`:""}
    ${busy}${near||am.length?`<div class="ccs">${[near,am.length?esc(am.join(" · ")):""].filter(Boolean).join(" · ")}</div>`:""}
    ${use?`<div class="ccu">${use}</div>`:""}
    <div class="ccl"><a href="#/place/${encodeURIComponent(o.key||"")}">Site details</a> · ${mapLinks(pl.lat!=null?pl.lat:o.lat,pl.lon!=null?pl.lon:o.lon,S.name,true)}</div>
    ${chk||(S.source_names||[]).length?`<div class="ccs ccc">${chk?"Checked "+chk:""}${(S.source_names||[]).length?(chk?" · ":"")+esc(S.source_names.join(", ")):""}</div>`:""}</div>`;
}
function placesMap(host,rows,tab){
  const COL={saved:"#3b6cf6",sc:"#e0201b",chargers:"#16a34a",found:"#f59e0b"}[tab]||"#3b6cf6",byNet=tab==="chargers"||tab==="sc",ALIAS={"Tesla Supercharger":"Tesla","Evie Networks":"Evie"};
  const netName=r=>{const n=r.network||(tab==="sc"?"Tesla":"Other");return ALIAS[n]||n};
  const TESLA_PRE={"Tesla":"Tesla Supercharger","Tesla Destination":"Tesla Destination Charger"};       // on the all-chargers map the other networks' names start with the network (Evie …, NRMA …); Tesla's are named by place only
  const mapName=r=>{const n=r.name||r.addr||"Unnamed stop",pre=tab==="chargers"&&TESLA_PRE[r.network];return pre&&!/^tesla\b/i.test(n)?pre+" "+n:n};
  const netCol=n=>{const c=cfg("map.network_colors")||{};if(c[n])return c[n];let h=0;for(const ch of n)h=(h*31+ch.charCodeAt(0))%360;return `hsl(${h},62%,42%)`};
  const used=r=>tab==="found"?true:tab==="saved"?(r.charges||r.idles||r.drives)>0:r.charges>0;
  const hidden=(PLM&&PLM.tab===tab&&PLM.hidden)||new Set();
  const feats=()=>rows.filter(r=>r.lat!=null&&r.lon!=null&&+r.lon<cfg("map.places_max_lon")&&!(byNet&&hidden.has(netName(r)))).map(r=>({type:"Feature",geometry:{type:"Point",coordinates:[+r.lon,+r.lat]},properties:{u:used(r)?1:0,key:r.key,ch:r.charges||0,kwh:r.kwh||0,cost:r.cost||0,name:mapName(r),lat:+r.lat,lon:+r.lon,c:byNet?netCol(netName(r)):COL,
    det:[r.stalls?r.stalls+" stalls":"",r.kw?n0(r.kw)+" kW"+(r.tier?" "+(SPEED[r.tier]||r.tier):""):"",r.conn||"",r.hours||""].filter(Boolean).join(" · "),sub:[r.network||(tab==="sc"?"Supercharger":tab==="saved"?"Saved place":tab==="found"?"Stop to review":""),r.addr||"",r.charges?r.charges+" charge"+(r.charges>1?"s":"")+" · "+n0(r.kwh,1)+" kWh":(tab==="found"?"visited "+(r.visits===1?"once":r.visits+" times"):"")].filter(Boolean).join(" · ")}})).sort((x,y)=>x.properties.u-y.properties.u);
  const legend=()=>{if(!byNet)return;const cnt={};rows.forEach(r=>{if(r.lat!=null&&+r.lon<cfg("map.places_max_lon"))cnt[netName(r)]=(cnt[netName(r)]||0)+1});
    $("#nl").innerHTML=Object.entries(cnt).sort((a,b)=>b[1]-a[1]).map(([n,c])=>`<button class="chip nw${hidden.has(n)?" off":""}" data-nw="${esc(n)}" title="Show / hide ${esc(n)}"><i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${netCol(n)};margin-right:6px"></i>${esc(n)} <b>${n0(c)}</b></button>`).join("");
    $$("[data-nw]",host).forEach(b=>b.onclick=()=>{const n=b.dataset.nw;hidden.has(n)?hidden.delete(n):hidden.add(n);PLM.hidden=hidden;PLM.update(false);legend()});pmFit()};
  const dark=matchMedia("(prefers-color-scheme: dark)").matches;
  if(PLM&&PLM.tab===tab&&PLM.el&&PLM.dark===dark){
    if(!host.contains(PLM.el)){host.innerHTML=`${byNet?'<div class="bar" id="nl"></div><div class="bar" id="rg"></div><div id="rgl"></div>':""}<div class="map big" id="pm" title="Solid dot = used, faded = not used. Dots grow and get names as you zoom in. Click a dot for details."></div>`;$("#pm",host).replaceWith(PLM.el);PLM.m.resize();pmFit()}
    PLM.update(!QUIET,rows);legend();if(byNet)rgInit();return}
  if(PLM){try{PLM.m.remove()}catch(e){}PLM=null}
  if(!window.maplibregl){host.innerHTML='<div class="empty">Map library not loaded (offline?).</div>';return}
  host.innerHTML=`${byNet?'<div class="bar" id="nl"></div><div class="bar" id="rg"></div><div id="rgl"></div>':""}<div class="map big" id="pm" title="Solid dot = used, faded = not used. Dots grow and get names as you zoom in. Click a dot for details."></div>`;
  const el=$("#pm"),m=newMap({container:el,style:MAPSTYLE(dark),center:[151.2,-33.8],zoom:8,attributionControl:{compact:true}});
  mapNav(m,()=>update(true),"Show every place");
  let ready=false,first=true;
  const update=(refit,rs)=>{if(rs)rows=rs;const F=feats();F.forEach(f=>{RG.pts[f.properties.key]=[f.properties.lat,f.properties.lon];RG.names[f.properties.key]=f.properties.name});$("#cnt").textContent=F.length+" on the map";if(!ready)return;m.getSource("pl").setData({type:"FeatureCollection",features:F});
    if((refit||first)&&F.length){first=false;const b=new maplibregl.LngLatBounds();F.forEach(f=>b.extend(f.geometry.coordinates));m.fitBounds(b,{padding:50,maxZoom:13,duration:400})}};
  PLM={m,el,update,tab,hidden,dark,feats};legend();if(byNet)rgInit();pmFit();
  m.on("load",()=>{ready=true;m.addSource("pl",{type:"geojson",data:{type:"FeatureCollection",features:[]}});
    // the dot grows with the zoom, so it stays as easy to see against the detailed street map as against the plain country map
    const R=["interpolate",["linear"],["zoom"],...[[3,2.5],[8,4],[12,7],[15,10],[18,13]].flatMap(([z,r])=>[z,["case",["==",["get","u"],1],r*1.35,r]])];
    m.addLayer({id:"pl",type:"circle",source:"pl",layout:{"circle-sort-key":["get","u"]},paint:{"circle-color":["get","c"],"circle-radius":R,"circle-opacity":["case",["==",["get","u"],1],1,0.7],"circle-stroke-width":["interpolate",["linear"],["zoom"],3,0.75,12,1.5,16,2.5],"circle-stroke-color":dark?"#111":"#fff"}});
    m.addLayer({id:"pl-name",type:"symbol",source:"pl",minzoom:12.5,layout:{"text-field":["get","name"],"text-font":["Noto Sans Regular"],"text-size":12,"text-anchor":"top","text-offset":[0,1.1],"text-optional":true,"text-max-width":9},paint:{"text-color":dark?"#e5e7eb":"#1f2937","text-halo-color":dark?"#111":"#fff","text-halo-width":1.5}});
    m.addSource("sel",{type:"geojson",data:{type:"FeatureCollection",features:[]}});
    if(RG.on)rgSel();
    m.on("mouseenter","pl",()=>m.getCanvas().style.cursor="pointer");m.on("mouseleave","pl",()=>m.getCanvas().style.cursor="");
    m.on("click","pl",e=>{const p=e.features[0].properties;if(RG.on&&RG.st&&RG.st.built){rgPick([p.key]);return}
      const pop=new maplibregl.Popup({offset:10,maxWidth:"320px"}).setLngLat(e.features[0].geometry.coordinates).setHTML(`<div style="font:13px system-ui;color:#111"><b>${esc(p.name)}</b><div style="color:#555;margin:3px 0 6px">${esc(p.sub)}</div>${p.det?`<div style="color:#555;margin:0 0 6px">${esc(p.det)}</div>`:""}<a href="#/place/${encodeURIComponent(p.key)}">${tab==="sc"||tab==="chargers"?"Site details":"Open place"}</a><div style="margin-top:6px;font-size:12px">${mapLinks(p.lat,p.lon,p.name)}</div></div>`).addTo(m);
      if(tab==="sc"||tab==="chargers")fetch("/api/site?key="+encodeURIComponent(p.key)).then(r=>r.ok?r.json():null).then(S=>{if(S&&!S.error&&pop.isOpen())pop.setHTML(chargerCard(S,{key:p.key,name:p.name,lat:p.lat,lon:p.lon,col:p.c,charges:p.ch,kwh:p.kwh,cost:p.cost}))}).catch(()=>{})});
    update(true)});
  update(false);
}
const AU_STATES={"new south wales":"NSW","victoria":"VIC","queensland":"QLD","south australia":"SA","western australia":"WA","tasmania":"TAS","australian capital territory":"ACT","northern territory":"NT"};
function stateCode(q){q=q.trim();if(!q)return null;const l=q.toLowerCase();return AU_STATES[l]||(Object.values(AU_STATES).includes(q.toUpperCase())?q.toUpperCase():null)}
// a stop to review (Places.review_stops): one row per spot in the app's usual table; a click opens its parks underneath (when, how long, the drive that came and the
// drive that left, each opening that drive), and closes them again
const hmOf=s=>(s||"").slice(11,16);
const stopDrive=(d,end)=>d?`<a href="#/drive/${encodeURIComponent(d.id)}">${esc((end?d.to:d.frm)||"?")}</a> <span class="sub">${hmOf(end?d.end||d.start:d.start)}${d.km!=null?" · "+n0(d.km,1)+" km":""}</span>`:'<span class="sub">–</span>';
function stopsTable(host,rows){
  const nm=r=>r.addr||((+r.lat).toFixed(4)+", "+(+r.lon).toFixed(4)),times=n=>n===1?"once":n+" times";
  host.innerHTML=rows.length?`<table class="rvst"><thead><tr><th class="l">Place</th><th>Visited</th><th>Last</th><th class="l">Open in</th><th></th></tr></thead><tbody>${rows.map((r,i)=>`<tr class="rvr" data-i="${i}"><td class="l"><span class="stchev">▸</span> ${esc(nm(r))}</td><td>${times(r.visits)}${r.days&&r.days!==r.visits?` <span class="sub">${r.days===1?"one day":r.days+" days"}</span>`:""}</td><td>${dmy(r.last)}</td><td class="l">${mapLinks(r.lat,r.lon,nm(r),1)}</td>
      <td><button class="btn sm" data-save="${esc(JSON.stringify({name:r.addr||"",lat:+(+r.lat).toFixed(6),lon:+(+r.lon).toFixed(6),radius_m:150}))}" title="Save this spot as a place">Save</button></td></tr>
      <tr class="rvx" data-x="${i}" hidden><td colspan="5"><table class="rvsp"><thead><tr><th class="l">When</th><th>Stayed</th><th class="l">Came from</th><th class="l">Left for</th></tr></thead><tbody>${(r.parks||[]).map(k=>`<tr><td class="l">${dayName(k.start.slice(0,10))} ${hmOf(k.start)}–${k.ongoing?"now":hmOf(k.end)}</td><td>${dur(k.min)}</td><td class="l">${stopDrive(k.before,false)}</td><td class="l">${stopDrive(k.after,true)}</td></tr>`).join("")}</tbody></table></td></tr>`).join("")}</tbody></table>`
    :'<div class="empty">No stops to review: every park on the Drives list is at a saved place.</div>';
  $$(".rvr",host).forEach(tr=>tr.onclick=ev=>{if(ev.target.closest("a,button"))return;const x=$(`[data-x="${tr.dataset.i}"]`,host);x.hidden=!x.hidden;tr.classList.toggle("open",!x.hidden)});
  $$("[data-save]",host).forEach(b=>b.onclick=e=>{e.stopPropagation();try{sessionStorage.setItem("placePrefill",b.dataset.save)}catch(_){}location.hash="#/place/"+encodeURIComponent("@new")})}
// Places (saved places, stops to review) and Chargers (Superchargers, every network) are two pages made by this one function: a section's own tabs, its own controls
const PLSEC={places:[["saved","Saved places"],["found","Stops to review"]],chargers:[["sc","Superchargers"],["chargers","All chargers"]]};
async function pagePlaces(sec){
  sec=sec||"places";const TABS=PLSEC[sec].map(x=>x[0]);PL.mem=PL.mem||{};if(!TABS.includes(PL.tab))PL.tab=PL.mem[sec]&&TABS.includes(PL.mem[sec])?PL.mem[sec]:TABS[0];
  loading("plc");let L=await api("places");let C=null;const need=async()=>{if(!C)C=await api("chargers")};if(PL.tab==="chargers")await need();
  const draw=()=>{const q=PL.q.toLowerCase(),host=$("#tb"),qs=stateCode(q);let rows,cols;     // a search that is just a state ("Victoria", "vic") means that state, not streets named after it
    const stat=[{k:"charges",t:"Charges"},{k:"idles",t:"Parked"},{k:"drives",t:"Arrivals"}];
    if(PL.tab==="saved"){rows=L.saved.filter(p=>!q||(p.name+" "+p.notes).toLowerCase().includes(q));
      cols=[{k:"name",t:"Place",l:1},{k:"notes",t:"Notes",l:1},...stat,{k:"reparks",t:"Re-parks"},{k:"kwh",t:"kWh charged",f:r=>r.charges?n0(r.kwh,1):"–"},{k:"last",t:"Last visit",f:r=>r.last||"–"},{k:"radius",t:"Radius",f:r=>n0(r.radius)+" m"}]}
    else if(PL.tab==="sc"){rows=L.superchargers.filter(p=>(!PL.visited||p.charges)&&(PL.soon||!SOON.test(p.name||""))&&(!q||(qs?p.name.endsWith(", "+qs):(p.name+" "+p.addr).toLowerCase().includes(q))));
      cols=[{k:"name",t:"Supercharger (name on tesla.com)",l:1},{k:"addr",t:"Address",l:1},{k:"stalls",t:"Stalls"},{k:"kw",t:"Max kW",f:r=>n0(r.kw)},{k:"charges",t:"Charges"},{k:"kwh",t:"kWh",f:r=>r.charges?n0(r.kwh,1):"–"},{k:"cost",t:"Cost",f:r=>r.charges?money(r.cost):"–"},{k:"last",t:"Last visit",f:r=>r.last||"–"}]}
    else if(PL.tab==="chargers"){rows=C.rows.filter(p=>(PL.net==="all"||p.network===PL.net)&&(PL.soon||!SOON.test(p.name||""))&&(PL.state==="all"||p.state===PL.state)&&(!PL.visited||p.charges)&&(!q||(qs?p.state===qs:(p.name+" "+p.addr+" "+p.network+" "+p.suburb).toLowerCase().includes(q))));
      cols=[{k:"name",t:"Charger",l:1},{k:"network",t:"Network",l:1},{k:"addr",t:"Address",l:1,f:r=>esc(r.addr||r.suburb||"")},{k:"state",t:"State"},{k:"stalls",t:"Stalls",f:r=>r.stalls==null?"–":n0(r.stalls)},{k:"kw",t:"Max kW",f:r=>r.kw?n0(r.kw):"–"},{k:"tier",t:"Type",l:1,f:r=>esc((r.tier||"").replace(/_/g," "))},{k:"conn",t:"Connectors",l:1},{k:"charges",t:"Charges"},{k:"kwh",t:"kWh",f:r=>r.charges?n0(r.kwh,1):"–"},{k:"last",t:"Last charge",f:r=>r.last||"–"}]}
    else{rows=L.found.filter(p=>(p.visits||0)>=PL.freq&&(!q||[p.addr,...(p.parks||[]).map(k=>[k.before&&k.before.frm,k.after&&k.after.to].join(" "))].join(" ").toLowerCase().includes(q)));
      if(PL.view!=="map"){stopsTable(host,rows);$("#cnt").textContent=rows.length+" shown";return}
      cols=[{k:"addr",t:"Address of a place you return to, not saved yet",l:1,f:r=>esc(r.addr||(r.lat.toFixed(4)+", "+r.lon.toFixed(4)))},{k:"lat",t:"Lat, Lon",l:1,f:r=>`${(+r.lat).toFixed(5)}, ${(+r.lon).toFixed(5)}`},{k:"map",t:"Open in",l:1,f:r=>mapLinks(r.lat,r.lon,r.addr,1)},{k:"visits",t:"Visits"},{k:"last",t:"Last"}]}
    if(PL.view==="map"){placesMap(host,rows,PL.tab);return}
    table(host,cols,rows,r=>{sessionStorage.removeItem("placePrefill");location.hash="#/place/"+encodeURIComponent(r.key)},PL.tab==="found"?"visits":PL.tab==="sc"||PL.tab==="chargers"?"charges":"last");
    $("#cnt").textContent=rows.length+" shown"};
  main.innerHTML=`<h1>${sec==="chargers"?"Chargers":"Places"}</h1>
   <div class="tiles" id="pltl">${sec==="chargers"?tile(L.superchargers.filter(s=>s.charges).length+" of "+L.superchargers.length,"Superchargers used")+tile(L.charger_count,"chargers listed"):tile(L.saved.length,"saved places")+tile(L.found.length,"stops to review")}</div>
   <div class="bar">${PLSEC[sec].map(([k,t])=>`<button class="chip" data-t="${k}">${t}</button>`).join("")}<span class="vw"><button class="chip" data-v="list">List</button><button class="chip" data-v="map">Map</button></span>
   <select id="cn"></select><select id="cs"></select><select id="vf" title="Visit frequency: how many separate times you parked there"><option value="1">Visited: any</option><option value="2">Visited 2+ times</option><option value="3">Visited 3+ times</option><option value="5">Visited 5+ times</option></select><label class="sub" id="vl"><input type="checkbox" id="vis"> used only</label><label class="sub" id="sl"><input type="checkbox" id="soon"> show coming soon</label><button class="btn" id="sy">Refresh</button><input type="search" id="q" placeholder="Search…" value="${esc(PL.q)}">${sec==="places"?'<button class="btn pri" id="add">+ New place</button>':""}<span class="sub" id="cnt"></span></div><div id="sp"></div><div id="tb"></div>`;
  const shown=()=>PL.tab==="sc"?"Tesla":PL.net;                      // the network the list is showing; the Superchargers tab is Tesla's
  const syLabel=()=>{const n=shown(),no=n!=="all"&&SYNCNOT.includes(n),b=$("#sy");b.textContent=no?"Refresh":n==="all"?"Refresh all networks":"Refresh "+(SYNCNET[n]?SYNCNET[n][0]:n);b.disabled=no;b.title=no?syncAbout(n).head:syncAbout(n).tip};
  const tabs=()=>{$("#pltl").style.display=PL.view==="map"?"none":"";$$("[data-t]").forEach(c=>c.classList.toggle("on",c.dataset.t===PL.tab));const ch=PL.tab==="chargers";$("#vl").style.display=$("#sl").style.display=PL.tab==="sc"||ch?"":"none";$("#vf").style.display=PL.tab==="found"?"":"none";$$("[data-v]").forEach(c=>c.classList.toggle("on",c.dataset.v===PL.view));$("#cn").style.display=$("#cs").style.display=ch?"":"none";$("#sy").style.display=ch||PL.tab==="sc"?"":"none";syLabel();$("#vis").checked=PL.visited;
    if(ch&&C){$("#cn").innerHTML='<option value="all">All networks</option>'+C.networks.map(([n,c])=>`<option value="${esc(n)}">${esc(n||"Other")} (${n0(c)})</option>`).join("");$("#cn").value=PL.net;
      const st=[...new Set(C.rows.map(r=>r.state).filter(Boolean))].sort();$("#cs").innerHTML='<option value="all">All states</option>'+st.map(x=>`<option>${esc(x)}</option>`).join("");$("#cs").value=PL.state}};
  $$("[data-t]").forEach(c=>c.onclick=async()=>{PL.tab=PL.mem[sec]=c.dataset.t;if(PL.tab==="chargers")await need();tabs();draw()});
  $$("[data-v]").forEach(c=>c.onclick=()=>{PL.view=c.dataset.v;tabs();draw()});
  $("#vf").value=String(PL.freq);$("#vf").onchange=e=>{PL.freq=+e.target.value;try{localStorage.setItem("plFreq",PL.freq)}catch(_){}draw()};
  $("#cn").onchange=e=>{PL.net=e.target.value;syLabel();draw();const h=$("#sp");if(h&&h._about)h._about()};$("#cs").onchange=e=>{PL.state=e.target.value;draw()};
  $("#sy").onclick=()=>{const h=$("#sp");if(h.firstChild){if(h._run)h._run();return}      // one click: the panel opens and the run for the network shown starts
    syncPanel(h,async()=>{cache.chargers=null;cache.places=null;L=await api("places");if(C||PL.tab==="chargers")C=await api("chargers");tabs();draw()},shown,true)};$("#vis").onchange=e=>{PL.visited=e.target.checked;draw()};$("#soon").checked=PL.soon;$("#soon").onchange=e=>{PL.soon=e.target.checked;draw()};$("#q").oninput=e=>{PL.q=e.target.value;draw()};
  if(sec==="places")$("#add").onclick=()=>{sessionStorage.setItem("placePrefill",JSON.stringify({name:"",lat:"",lon:"",radius_m:150}));location.hash="#/place/"+encodeURIComponent("@new")};tabs();draw();
}
// ---------- a job run from the app, shown as its steps (one row each: done / running / failed, and the short result the step printed); the raw output only under Details
// JobSteps(host) -> {feed(lines), reset(), paint(running, rc)}; a script marks a step with a line "==> Name" (sync_*_all.sh)
const JOBNAME=n=>n.replace(/\s*\(.*\)\s*$/,"").replace(/\s+(network|networks)$/i,"").trim();
const JOBRES=/\b\d[\d,]*\b[^\n]*\b(new|added|updated|listed|removed|moved|renamed|stations?|chargers?|sites?|found|saved|kept|match(?:es)?|priced|merged|exported|written)\b/i;
const JOBBAD=/\b(error|failed|traceback|exception)\b/i;
function JobSteps(host){
  let steps=[],raw=[],open=false;
  const tidy=x=>x.replace(/^[\s\W_]+/u,"").replace(/[.…]+$/,"").replace(/\s+/g," ").trim();
  const feed=lines=>lines.forEach(x=>{raw.push(x);if(raw.length>3000)raw.shift();
    if(x.startsWith("==> ")){const nm=x.slice(4).trim();if(/^Done/i.test(nm))return;steps.push({name:JOBNAME(nm),res:"",bad:""});return}
    const st=steps[steps.length-1];if(!st)return;
    if(JOBBAD.test(x)&&!/\b0 (errors?|failed)\b/i.test(x))st.bad=tidy(x).slice(0,160);
    else if(JOBRES.test(x))st.res=tidy(x).slice(0,90)});
  let last="";
  const paint=(running,rc)=>{const n=steps.length,k=raw.length+"|"+running+"|"+rc;if(k===last)return;last=k;
    host.innerHTML=(n?`<table class="kv jobs"><tbody>${steps.map((st,i)=>{const cur=running&&i===n-1,fail=!running&&rc&&rc!==0&&i===n-1;
      return `<tr><td class="l">${cur?'<span class="dot rd"></span>':fail||st.bad?'<b style="color:var(--bad)">!</b>':'<span style="color:var(--good,#16a34a)">✓</span>'} ${esc(st.name)}</td><td class="sub"${st.bad?` title="${esc(st.bad)}"`:""}>${cur?"…":esc(st.res||(st.bad?"problem - see Details":""))}</td></tr>`}).join("")}</tbody></table>`:"")+
      (raw.length?`<details class="sub" style="margin-top:6px"${open?" open":""}><summary>Details</summary><pre class="out" style="max-height:300px">${esc(raw.join("\n"))}</pre></details>`:"");
    const d=$("details",host);if(d)d.ontoggle=()=>{open=d.open}};
  return {feed,paint,reset:()=>{steps=[];raw=[];last=""},count:()=>steps.length,current:()=>steps.length?steps[steps.length-1].name:""};
}
// ---------- the charger registry update, run from the app
// what the card says for the network picked in the Chargers tab (the server maps the same names to a step: app_sync.CHARGER_NETS)
const SYNCNET={"Tesla":["Tesla Superchargers","tesla.com's list, then each site not fetched today is fetched again and its changes (stalls, power, hours, prices) are listed"],"Tesla Supercharger":["Tesla Superchargers","tesla.com's list, then each site not fetched today is fetched again and its changes (stalls, power, hours, prices) are listed"],
  "Tesla Destination":["Tesla Destination chargers","tesla.com's list, then each site not fetched today is fetched again and its changes (stalls, power, hours, prices) are listed"],"Chargefox":["Chargefox","the Chargefox network, Australia"],"EVX":["EVX","the EVX Kerbside Polechargers, Australia"],
  "Evie":["Evie","Evie Networks, Australia"],"Evie Networks":["Evie","Evie Networks, Australia"],"BP Pulse":["bp pulse","bp pulse DC fast chargers, Australia"],"3rd-Party":["PlugShare","PlugShare listings within 50 km of Home, which carry many small networks"],
  "AmpCharge":["AmpCharge","Ampol AmpCharge and Foodary, Australia"],"Exploren":["Exploren","the Exploren AC and DC network, Australia"],"Jolt":["Jolt","the Jolt DC fast network, Australia"],"NRMA":["NRMA","the NRMA EV charging network, Australia"]};
const SYNCNOT=["","AC / home","DC fast","AC Public","Evnex"];       // places you charged at that are not a charger network
function syncAbout(net){
  if(!net||net==="all")return {steps:12,head:"Updates every charger network. Takes several minutes.",tip:"Tesla Superchargers and Destination chargers, Chargefox, EVX, Evie, bp pulse, PlugShare (50 km around Home), AmpCharge, Exploren, Jolt and NRMA. Existing entries are kept; new ones are added."};
  if(SYNCNOT.includes(net))return {no:1,head:"\u201c"+(net||"Other")+"\u201d is where you have charged, not a charger network: there is nothing to update.",tip:""};
  const a=SYNCNET[net]||[net+" (listed on PlugShare)","PlugShare listings within 50 km of Home, where "+net+" chargers come from"];
  return {steps:2,head:"Updates "+a[0]+" only: "+a[1]+".",tip:"Existing entries are kept; new ones are added. Pick All networks to update every network."};
}
function syncPanel(host,done,getNet,auto){
  if(host.firstChild){host.innerHTML="";if(SYNCPOLL){clearInterval(SYNCPOLL);SYNCPOLL=null}return}
  host.innerHTML=`<div class="card"><h2 style="margin-top:0">Sync chargers</h2><div class="sub" id="sd"></div>
    <div class="bar"><button class="btn pri" id="sr">Run now</button><button class="btn bad" id="ss" disabled>Stop</button><button class="btn" id="sx">Close</button><span class="sub" id="sm"></span></div><div id="spb" hidden>${pbar(null)}</div><div id="sjob"></div></div>`;
  const pb=$("#spb"),job=JobSteps($("#sjob"));let since=0,was=false,STEPS=12,site=null,siteStep=0;       // site: the [n/total] count of the sites a step is fetching
  const net=()=>getNet?getNet():"all";
  const about=()=>{const a=syncAbout(net()),d=$("#sd");if(!d)return;d.textContent=a.head;d.title=a.tip;$("#sr").disabled=!!a.no||!$("#ss").disabled};      // Run waits while a run is on (Stop is enabled then)
  host._about=about;about();
  const poll=async()=>{let j;try{j=await (await fetch("/api/chargers-sync?since="+since)).json()}catch(e){$("#sm").textContent="Could not reach the app.";return}
    if(!document.body.contains(pb)){clearInterval(SYNCPOLL);SYNCPOLL=null;return}
    if(j.lines&&j.lines.length){let cs=job.count();j.lines.forEach(x=>{if(x.startsWith("==> ")&&!/^==> Done/i.test(x)){site=null;cs++}const m=/^\[\s*(\d+)\/\s*(\d+)\]/.exec(x);if(m){site=[+m[1],+m[2]];siteStep=cs}});job.feed(j.lines)}
    since=j.n;STEPS=j.args&&j.args.length?2:12;$("#sr").disabled=j.running||!!syncAbout(net()).no;$("#ss").disabled=!j.running;$("#sx").disabled=j.running;const step=job.count();
    if(pb){pb.hidden=!j.running;if(j.running){const f=site&&siteStep===step?site[0]/site[1]:.4;setPbar(pb,step?Math.min(100,Math.round(100*(Math.min(step,STEPS)-1+f)/STEPS)):null)}}
    $("#sm").textContent=j.running?(step?"Step "+Math.min(step,STEPS)+" of "+STEPS+(site&&siteStep===step?" · site "+site[0]+" of "+site[1]:""):"Starting…"):j.started?(j.rc===0?"Done.":"Stopped (exit "+j.rc+")."):"";
    job.paint(j.running,j.rc);
    if(j.running)was=true;
    if(!j.running&&was){was=false;clearInterval(SYNCPOLL);SYNCPOLL=null;done()}
    if(!j.running&&!was&&SYNCPOLL&&!j.started){clearInterval(SYNCPOLL);SYNCPOLL=null}};
  const go=()=>{if(!SYNCPOLL)SYNCPOLL=setInterval(poll,2000);poll()};
  $("#sr").onclick=async()=>{job.reset();since=0;was=true;
    const n=net(),j=await (await fetch("/api/chargers/sync",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(n&&n!=="all"?{network:n}:{})})).json();if(j.ok===false){$("#sm").textContent=j.error;return}go()};
  $("#ss").onclick=async()=>{await fetch("/api/chargers/sync/stop",{method:"POST"});go()};
  $("#sx").onclick=()=>{host.innerHTML="";host._about=host._run=null;if(SYNCPOLL){clearInterval(SYNCPOLL);SYNCPOLL=null}};
  host._run=()=>{if(!$("#sr").disabled)$("#sr").click()};
  poll();fetch("/api/chargers-sync?since=0").then(r=>r.json()).then(j=>{if(j.running)go();else if(auto)host._run()}).catch(()=>{});
}
const OSMG={};
// the site page of a Supercharger / charger: everything the charger registry holds, grouped (place, access, hardware, pricing, busy times, surroundings, sources)
// the hours on a school zone plate: ["08:00-09:30","14:30-16:00"] -> "8–9:30 am · 2:30–4 pm"
const schoolHours=t=>(t||[]).map(r=>{const f=x=>{let [h,m]=x.split(":").map(Number);const ap=h>=12?"pm":"am";h=h%12||12;return [h+(m?":"+String(m).padStart(2,"0"):""),ap]},[a,b]=r.split("-").map(f);return a[1]===b[1]?a[0]+"–"+b[0]+" "+b[1]:a[0]+" "+a[1]+"–"+b[0]+" "+b[1]}).join(" · ");
const kvRows=rows=>`<table class="kv">${rows.filter(r=>r&&r[1]!=null&&r[1]!=="").map(r=>`<tr><td>${esc(r[0])}</td><td>${r[2]?r[1]:esc(r[1])}</td></tr>`).join("")}</table>`;
const DAYS7=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const dayText=d=>!d||!d.length||d.length>=7?"Every day":d.join(", ");
const kwhRate=v=>v==null?"–":"$"+(+v).toFixed(v>=1||Math.round(v*100)===v*100?2:4)+"/kWh";
const schedTable=(rows,ccy)=>rows&&rows.length?`<div class="tw"><table><thead><tr><th>Rate</th><th>Days</th><th>Time</th><th class="r">Gross</th><th class="r">Net</th><th class="r">Tax</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.label||"–")}</td><td>${esc(dayText(r.days))}${r.months&&r.months.length&&r.months.length<12?" · "+esc(r.months.join(", ")):""}</td><td>${r.start===""?"All other times":esc(r.start||"00:00")+"–"+esc(r.end||"24:00")}</td><td class="r">${kwhRate(r.rate)}</td><td class="r">${r.net==null?"–":kwhRate(r.net)}</td><td class="r">${r.tax==null?"–":kwhRate(r.tax)}</td></tr>`).join("")}</tbody></table></div>`:"";
function siteCards(p){
  const s=p.site;if(!s)return"";
  const h=s.hardware||{},a=s.access||{},pl=s.place||{},t=s.tariffs,card=(title,body,sub)=>`<div class="card"><h2 style="margin-top:0">${title}</h2>${sub?`<div class="sub">${sub}</div>`:""}${body}</div>`;
  const out=[];
  out.push(card("Site",kvRows([["Operator",s.operator],["Network",s.network],["Also known as",(s.aliases||[]).join(", ")],["Street",pl.street],["Suburb",[pl.suburb,pl.state,pl.postcode].filter(Boolean).join(" ")],["Country",pl.country],["Time zone",pl.timezone],
    ["Coordinates",pl.lat!=null?(+pl.lat).toFixed(6)+", "+(+pl.lon).toFixed(6):""],["Site radius",pl.radius_m?pl.radius_m+" m":""],["Hours",a.hours],["Open to",a.tesla_only?"Tesla only":a.open_to_all?"All EVs":""],["Access",a.kind],
    ["Stalls",h.stalls!=null?n0(h.stalls)+(h.available!=null?" ("+h.available+" free)":""):""],["Max power",h.kw?n0(h.kw)+" kW"+(h.tier?" · "+h.tier:""):h.tier],["Speed class",h.speed],["Connectors",(h.connectors||[]).join(", ")],
    ["Cables",h.tethered==null?"":h.tethered?"Tethered":"Not tethered"],["Pedestals",(h.pedestals||[]).map(x=>typeof x==="string"?x:JSON.stringify(x)).join(", ")],["Hardware",(h.models||[]).join(", ")],["Registry checked",String(s.checked||"").slice(0,10)]]))
    +(a.description?`<div class="sub" style="margin-top:8px;white-space:pre-line">${esc(a.description)}</div>`:"")
    +((s.amenities||[]).length?`<div class="bar" style="margin-top:8px;flex-wrap:wrap">${s.amenities.map(x=>`<span class="chip">${esc(x)}</span>`).join("")}</div>`:""));
  if(t){
    const paid=(p.visits||[]).filter(v=>v.k==="charge"&&v.kwh>0&&v.cost!=null),pk=paid.reduce((x,v)=>x+v.kwh,0),pc=paid.reduce((x,v)=>x+v.cost,0);
    out.push(card("Pricing",kvRows([["Retailer",t.retailer?t.retailer+(t.since?" · from "+t.since:""):""],["Model",(t.model||"").replace(/_/g," ")],["Currency",t.currency],["Range",t.range],["Per kWh",t.per_kwh!=null?kwhRate(t.per_kwh)+(t.per_kwh_net!=null?" ("+kwhRate(t.per_kwh_net)+" before "+(t.tax_name||"tax")+")":""):""],
      [t.tax_name||"Tax",t.tax_rate!=null?(t.tax_rate*100).toFixed(1).replace(/\.0$/,"")+"%"+(t.tax_included?" included":" extra"):""],["Idle fee",t.idle?money(t.idle)+"/min":t.idle===0?"None":""],["Congestion fee",t.congestion?money(t.congestion)+"/min":""],["Parking",t.parking]])
      +(t.fixed&&t.fixed.length?kvRows(t.fixed):"")+(paid.length?kvRows([["You paid",kwhRate(pc/pk)+" average over "+paid.length+" charge"+(paid.length>1?"s":"")+" ("+n0(pk,1)+" kWh, "+money(pc)+")"]]):"")
      +(t.schedule&&t.schedule.length?`<h3>Rates</h3>${schedTable(t.schedule)}`:"")
      +(t.members&&t.members.length&&JSON.stringify(t.members)!==JSON.stringify(t.schedule)?`<h3>Tesla owners${t.members_model?" · "+esc(t.members_model.replace(/_/g," ")):""}</h3>${schedTable(t.members)}`:"")
      +(t.history&&t.history.length?`<h3>Rate history</h3><div class="tw"><table><thead><tr><th>From</th><th>To</th><th class="r">Peak</th><th class="r">Off-peak</th><th class="r">Supply/day</th><th class="r">Feed-in</th></tr></thead><tbody>${t.history.map(h=>`<tr><td>${esc(h.frm)}</td><td>${esc(h.to||"now")}</td><td class="r">${h.peak==null?"–":kwhRate(h.peak)}</td><td class="r">${h.offpeak==null?"–":kwhRate(h.offpeak)}</td><td class="r">${h.supply==null?"–":money(h.supply)}</td><td class="r">${h.feed_in==null?"–":kwhRate(h.feed_in)}</td></tr>`).join("")}</tbody></table></div>`:"")+(t.non_tesla&&t.non_tesla.length?`<h3>Other vehicles${t.non_tesla_model?" · "+esc(t.non_tesla_model.replace(/_/g," ")):""}</h3>${schedTable(t.non_tesla)}`:t.non_tesla_supported===false&&s.network==="Tesla"?'<div class="sub" style="margin-top:8px">Other vehicles: not supported at this site</div>':"")));
  }
  const b=s.busy;
  if(b)out.push(card("Busy times",`<div class="sub">${esc(b.text||"")}${b.date?" · profile of "+esc(String(b.date).slice(0,10)):""}</div><div class="busy">${b.days.map(d=>`<span class="bd">${d.day.slice(0,3)}</span>${d.hours.map((v,i)=>`<i style="background:color-mix(in srgb,var(--acc) ${Math.round(v*100)}%,transparent)" title="${d.day} ${String(i).padStart(2,"0")}:00 · ${Math.round(v*100)}% in use"></i>`).join("")}`).join("")}<span></span>${[0,3,6,9,12,15,18,21].map(i=>`<small style="grid-column:${i+2}/span 3">${String(i).padStart(2,"0")}:00</small>`).join("")}</div>`));
  const f=s.facilities;
  if(f)out.push(card("Around the site",`<div class="sub">${esc(f.badge||(f.score!=null?n0(f.score,1)+"/10":""))}${f.total?" · "+f.total+" places":""}${f.updated?" · "+esc(String(f.updated).slice(0,10)):""}</div>`+Object.entries(f.categories||{}).map(([c,l])=>`<div class="og"><h3>${esc(c)} <span>${l.length}</span></h3><div class="sub">${l.map(esc).join(" · ")}</div></div>`).join("")));
  (s.sources||[]).forEach(r=>out.push(card(esc(r.name),kvRows(r.rows.map(x=>[x[0],/^https?:\/\//.test(x[1])?`<a href="${esc(x[1])}" target="_blank" rel="noopener">${esc(x[1])}</a>`:x[1],/^https?:\/\//.test(x[1])])),
    [r.url?`<a href="${esc(r.url)}" target="_blank" rel="noopener">Open on ${esc(r.name)}</a>`:"",r.verified?"verified "+esc(String(r.verified).slice(0,10)):""].filter(Boolean).join(" · "))));
  return `<div class="sitegrid">${out.join("")}</div>`;
}
const scRow=x=>`<div class="schr" style="display:flex;gap:4px;flex-wrap:wrap;margin:4px 0;align-items:center"><input class="s_l" size="9" placeholder="Label, e.g. Peak" value="${esc(x.label||"")}"><input class="s_d" size="9" placeholder="Days: Mon-Fri" value="${esc((x.days||[]).join(" "))}" title="Mon-Fri, Sat Sun, or empty for every day"><input class="s_a" size="5" placeholder="From 09:00" value="${esc(x.start_time||"")}"><input class="s_b" size="5" placeholder="To 21:00" value="${esc(x.end_time||"")}">$<input class="s_r" size="6" placeholder="per kWh" value="${x.rate_per_kwh==null?"":x.rate_per_kwh}"><input class="s_f" type="date" value="${esc(x.valid_from||"")}" title="Valid from (empty: always)"><input class="s_t" type="date" value="${esc(x.valid_to||"")}" title="Valid to (empty: no end)"><button type="button" class="btn s_x">×</button></div>`;
// one charger of a saved place: name, network, max kW (tells two chargers apart by the speed seen), and its price: free, one price for all times, or a schedule by day, time and dates. Prices are as the charger shows them (GST included) unless said otherwise.
const chRow=c=>{const sc=c.rate_schedules||[],flat=!sc.length,free=!!c.free,hide=t=>t?' style="display:none"':"";
  return `<div class="chrow card" style="margin:8px 0" data-def="${c.default?1:0}" data-idle="${c.idle_fee_per_min||""}" data-note="${esc(c.note||"")}">
   <div style="display:flex;gap:6px;flex-wrap:wrap"><input class="c_n" placeholder="Charger name, e.g. Rhodes Waterside" value="${esc(c.name||"")}" style="flex:2;min-width:150px"><input class="c_w" placeholder="Network, e.g. Chargefox" value="${esc(c.network||"")}" style="flex:1;min-width:110px"><input class="c_k" size="5" placeholder="max kW" value="${c.kw||""}" title="The charger's top power. Two chargers at one place are told apart by the speed seen when it is different."><button type="button" class="btn c_x">Remove charger</button></div>
   <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:6px"><label><input type="checkbox" class="c_f" ${free?"checked":""}> Free: no invoice expected</label>
    <span class="c_pr"${hide(free)}><label><input type="checkbox" class="c_same" ${flat?"checked":""}> Same price at all times</label> <span class="c_one"${hide(!flat)}>$<input class="c_r" size="6" placeholder="per kWh" value="${flat&&c.rate_per_kwh!=null?c.rate_per_kwh:""}"> per kWh</span>
     <select class="c_g" title="Prices are what the charger charges, GST included, as the Tesla entries have them"><option value="inc"${c.gst==="ex"?"":" selected"}>including GST (as shown at the charger)</option><option value="ex"${c.gst==="ex"?" selected":""}>excluding GST (10% is added)</option></select></span></div>
   <div class="c_sc"${hide(free||flat)}><div class="sub">Prices by day, time and dates (the first that fits is used; a time outside all of them uses no price). Dates are YYYY-MM-DD, empty for always.</div>${sc.map(scRow).join("")}<button type="button" class="btn c_sa">Add a price</button></div></div>`};
const chWire=host=>{host.addEventListener("click",e=>{const t=e.target;if(t.classList.contains("c_x"))t.closest(".chrow").remove();else if(t.classList.contains("s_x"))t.closest(".schr").remove();else if(t.classList.contains("c_sa"))t.insertAdjacentHTML("beforebegin",scRow({}))});
  host.addEventListener("change",e=>{const t=e.target,r=t.closest(".chrow");if(!r)return;const free=$(".c_f",r).checked,same=$(".c_same",r).checked;
    if(t.classList.contains("c_f")||t.classList.contains("c_same")){$(".c_pr",r).style.display=free?"none":"";$(".c_one",r).style.display=same?"":"none";$(".c_sc",r).style.display=free||same?"none":""}})};
const chRead=host=>$$(".chrow",host).map(r=>{const free=$(".c_f",r).checked,same=$(".c_same",r).checked;
  return {name:$(".c_n",r).value,network:$(".c_w",r).value,kw:$(".c_k",r).value,free,gst:$(".c_g",r).value,rate_per_kwh:free||!same?"":$(".c_r",r).value,idle_fee_per_min:r.dataset.idle,note:r.dataset.note,default:r.dataset.def==="1",
    rate_schedules:free||same?[]:$$(".schr",r).map(x=>({label:$(".s_l",x).value,days:$(".s_d",x).value,start_time:$(".s_a",x).value,end_time:$(".s_b",x).value,rate_per_kwh:$(".s_r",x).value,valid_from:$(".s_f",x).value,valid_to:$(".s_t",x).value}))}});
async function pagePlace(key){
  loading();
  let p;if(key==="@new"){let pre={};try{pre=JSON.parse(sessionStorage.getItem("placePrefill")||"{}")}catch(e){}p=Object.assign({kind:"spot",key,name:"New place",lat:null,lon:null,radius:150,keywords:[],notes:"",visits:[],nvisits:0},pre,{radius:pre.radius_m||150,name:pre.name||"New place",lat:pre.lat===""||pre.lat==null||isNaN(+pre.lat)?null:+pre.lat,lon:pre.lon===""||pre.lon==null||isNaN(+pre.lon)?null:+pre.lon})}
  else{let nm="",ad="";try{if(key[0]==="@"){const q=JSON.parse(sessionStorage.getItem("placePrefill")||"{}");nm=q.name||"";ad=q.addr||""}}catch(e){}
    const r=await fetch("/api/place?key="+encodeURIComponent(key)+(nm?"&name="+encodeURIComponent(nm):"")+(ad?"&addr="+encodeURIComponent(ad):""));if(!r.ok){main.innerHTML=crumbs("#/places","Places")+'<div class="empty">That place is not in your places any more.</div>';return}p=await r.json()}
  // a spot not saved yet: the visits are what the Drives list (Tessie and the dashcam together) has there, so a stop only the dashcam saw (no Tessie record) counts too
  if(p.kind==="spot"&&p.lat!=null){try{const dl=await api("drivelist"),r=Math.max(50,+p.radius||150),have=new Set((p.visits||[]).map(v=>v.id)),at=q=>q&&q[0]!=null&&hav(p.lat,p.lon,q[0],q[1])<=r,add=[],old=p.visits||[];
    (dl.items||[]).forEach(it=>{if(it.t0==null||it.t1==null)return;const day=(it.start||"").slice(0,10),hm=(it.start||"").slice(11,16),mn=it.min||Math.round((it.t1-it.t0)/60);
      if(it.kind==="parked"||it.kind==="stopped"){if((at(it.p0)||at(it.p1))&&!old.some(v=>(v.k==="idle"||v.k==="stay")&&Math.abs(v.t0-it.t0)<900))add.push({k:"stay",id:it.id,t0:it.t0,day,hm,min:mn,reparks:0})}
      else if(it.kind==="drive"&&!it.short&&at(it.p1)&&!have.has(it.id)&&!old.some(v=>v.k==="drive"&&Math.abs(v.t0-it.t1)<300))add.push({k:"drive",id:it.src==="cam"?null:it.id,t0:it.t1,day:(it.end||it.start||"").slice(0,10),hm,min:mn,km:it.km||0,frm:it.frm})});
    if(add.length){p.visits=old.concat(add).sort((x,y)=>y.t0-x.t0);p.nvisits=p.visits.length}}catch(e){}}
  const kinds={saved:"Saved place",supercharger:"Tesla Supercharger",charger:"Charger"+(p.network?" · "+p.network:""),spot:"Not saved yet"},vis=p.visits||[],n=k=>vis.filter(v=>v.k===k).length,editable=p.kind!=="supercharger"&&p.kind!=="charger";
  const kw=(p.keywords||[]).join(", "),pre=(()=>{try{return JSON.parse(sessionStorage.getItem("placePrefill")||"{}")}catch(e){return{}}})();
  main.innerHTML=crumbs("#/places","Places")+`<h1>${esc(p.name)}</h1><div class="sub">${kinds[p.kind]}${p.addr?" · "+esc(p.addr):""}${p.lat!=null?" · "+p.lat.toFixed(5)+", "+p.lon.toFixed(5):""}</div>
   <div class="tiles">${tile(n("charge"),"charges")}${tile(n("idle")+n("stay"),"parked periods")}${tile(n("drive"),"arrivals by drive")}${n("repark")?tile(n("repark"),"re-parks (car moved &lt; "+REPM()+")"):""}${p.kind==="supercharger"||p.kind==="charger"?tile(n0(p.stalls)+(p.kw?" × "+n0(p.kw)+" kW":" stalls"),p.kw?"stalls × max power":"max power not listed"):tile(n0(p.radius)+" m","match radius")}</div>
   <div class="two"><div class="card"><h2 style="margin-top:0">Map</h2><div class="map" id="mp"></div>${p.address?`<div style="margin-top:8px"><b>Address</b> · ${esc(p.address)}</div>`:""}${p.lat!=null?`<div class="sub" style="margin-top:8px">Open in: ${mapLinks(p.lat,p.lon,p.name)}</div>`:""}</div><div class="card" id="ed"></div></div>
   ${siteCards(p)}<div class="card" style="margin-top:14px"><h2 style="margin-top:0">Around here on OpenStreetMap</h2><div id="osm"><div class="sub">Loading…</div></div></div>
   <h2>Visits</h2><div id="vs"></div>`;
  if(p.lat!=null)miniMap($("#mp"),p.lat,p.lon,p.kind==="supercharger"?"#e0201b":p.kind==="charger"?"#16a34a":"#3b6cf6");else $("#mp").outerHTML='<div class="sub">Enter coordinates below, or start from a stop in the Places list.</div>';
  const ed=$("#ed");
  if(editable){ed.innerHTML=`<h2 style="margin-top:0">${p.kind==="saved"?"Edit this place":"Save as a place"}</h2><div class="form">
    <label class="w">Name<input id="f_name" value="${esc(p.kind==="spot"?specific(pre.name||"",p):p.name)}" placeholder="e.g. Corner Shop Chargers"></label>
    <label>Latitude<input id="f_lat" value="${p.lat==null?"":p.lat}"></label><label>Longitude<input id="f_lon" value="${p.lon==null?"":p.lon}"></label>
    <label>Radius (m)<input id="f_rad" value="${p.kind==="spot"&&pre.radius_m?pre.radius_m:(p.radius||150)}"></label>${p.kind==="spot"&&pre.radnote?`<div class="sub" style="align-self:end">${esc(pre.radnote)}</div>`:""}
    <label class="w">Keywords (addresses or names to match, comma separated)<input id="f_kw" value="${esc(kw)}"></label>
    <label class="w">Notes<input id="f_notes" value="${esc(p.notes||"")}"></label>
    ${p.home?'<div class="sub w">Home charging is priced from your electricity plan: nothing to set here.</div>':p.chargers_show||(key==="@new"&&(p.chargers||[]).length)?`<div class="w"><b>Chargers here</b> <span class="sub">Which charger you used, and its price.</span><div id="chl">${(p.chargers||[]).map(chRow).join("")}</div><button type="button" class="btn" id="chadd">Add a charger</button></div>`:""}</div>
    <div class="bar"><button class="btn pri" id="sv">${p.kind==="saved"?"Save changes":"Save place"}</button>${p.kind==="saved"?'<button class="btn bad" id="dl">Delete</button>':""}<span class="sub" id="msg"></span></div>
    <div class="sub">Saved places are written to places.json (a dated backup is kept first). The sync scripts use the same file.</div>`;
    if($("#chl"))chWire($("#chl"));
    if($("#chadd"))$("#chadd").onclick=()=>$("#chl").insertAdjacentHTML("beforeend",chRow({}));
    $("#sv").onclick=async()=>{const m=$("#msg"),bad=t=>{m.style.color="var(--bad)";m.textContent=t};m.style.color="";m.textContent="Saving…";const body={old_name:p.kind==="saved"?p.name:"",name:$("#f_name").value,lat:$("#f_lat").value,lon:$("#f_lon").value,radius_m:$("#f_rad").value,keywords:$("#f_kw").value,notes:$("#f_notes").value};
      if($("#chl"))body.chargers=chRead($("#chl"));
      try{const j=await (await fetch("/api/places/save",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})).json();
        if(j.ok){bust();sessionStorage.removeItem("placePrefill");NAVREPL=true;location.hash="#/place/"+encodeURIComponent(j.key);route()}else bad("Not saved: "+j.error)}catch(e){bad("Could not reach the app: "+e)}};
    if($("#dl"))$("#dl").onclick=async()=>{if(!confirm("Delete the saved place '"+p.name+"'? Past drives keep their addresses."))return;
      const j=await (await fetch("/api/places/delete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:p.name,confirm:true})})).json();
      if(j.ok){bust();NAVREPL=true;location.hash="#/places"}else $("#msg").textContent="Not deleted: "+j.error}}
  else if(p.site){const S=p.site,h=S.hardware||{},t=S.tariffs||{};ed.innerHTML=`<h2 style="margin-top:0">${p.kind==="charger"?"Charger":"Supercharger"}</h2>`+kvRows([["Network",S.network],["Address",(S.place||{}).address||p.addr],["Stalls",h.stalls!=null?n0(h.stalls):""],["Max power",h.kw?n0(h.kw)+" kW"+(h.tier?" · "+h.tier:""):""],["Connectors",(h.connectors||[]).join(", ")],
      ["Hours",(S.access||{}).hours],["Open to",(S.access||{}).tesla_only?"Tesla only":(S.access||{}).open_to_all?"All EVs":""],["Price",t.range||(t.per_kwh!=null?kwhRate(t.per_kwh):"")],["Usually",S.busy&&S.busy.text]])}
  else ed.innerHTML=`<h2 style="margin-top:0">About this ${p.kind==="charger"?"charger":"Supercharger"}</h2><div class="sub">${p.kind==="charger"?"From the charger registry.":"The name is the one used on tesla.com."}</div><table class="kv">${p.kind==="charger"?`<tr><td>Network</td><td>${esc(p.network||"–")}</td></tr><tr><td>Connectors</td><td>${esc(p.conn||"–")}</td></tr><tr><td>Access</td><td>${esc(p.access||"–")}</td></tr>`:""}<tr><td>Stalls</td><td>${n0(p.stalls)}</td></tr><tr><td>Max power</td><td>${n0(p.kw)} kW${p.tier?" ("+esc(p.tier)+")":""}</td></tr><tr><td>Hours</td><td>${esc(p.hours||"–")}</td></tr><tr><td>Address</td><td>${esc(p.addr||"–")}</td></tr></table>${p.notes?`<div class="sub" style="margin-top:8px;white-space:pre-line">${esc(p.notes)}</div>`:""}`;
  $("#vs").innerHTML=vis.length?vis.filter(v=>!(v.k==="repark"&&v.in_stay)).map(v=>{const href=v.k==="charge"?"#/charge/"+v.id:v.k==="idle"?"#/parked/"+v.id:v.k==="stay"?"":v.id?"#/drive/"+v.id:"";
    return `<a class="row" ${href?`href="${href}"`:""}><span class="t">${v.day} ${v.hm}</span><span class="k ${v.k==="stay"?"idle":v.k==="repark"?"drive":v.k}"></span><div style="min-width:0"><div class="ti">${v.k==="charge"?"Charge":v.k==="idle"||v.k==="stay"?"Parked":v.k==="repark"?"Car moved a few metres":"Arrived"}</div><div class="st">${dur(v.min)}${v.k==="stay"&&v.reparks?" · "+v.reparks+" re-park"+(v.reparks>1?"s":""):""}${v.frm&&v.k==="drive"?" · from "+esc(v.frm):""}${v.parts&&v.parts.length>1?" · "+v.parts.length+" parts (Tessie recorded "+v.parts.length+" sessions)":""}</div></div><div class="nums">${v.k==="charge"?`<span>+${n0(v.kwh,1)}<small>kWh</small></span><span>${money(v.cost)}<small>cost</small></span>`:v.k==="drive"?`<span>${n0(v.km,1)}<small>km</small></span>`:v.k==="repark"?`<span>${n0(v.km*1000)}<small>m</small></span>`:v.k==="stay"?`<span>${v.reparks||0}<small>re-parks</small></span>`:`<span>${n0(v.kwh,2)}<small>kWh</small></span>`}</div></a>`+(v.parts&&v.parts.length>1?v.parts.map((x,i)=>`<a class="row nest" href="#/charge/${x.id}"><span class="t">${x.day} ${x.hm}</span><span class="k charge"></span><div style="min-width:0"><div class="st">↳ part ${i+1} · ${dur(x.min)} · ${n0(x.b0)}→${n0(x.b1)}%</div></div><div class="nums"><span>+${n0(x.kwh,1)}<small>kWh</small></span><span>${money(x.cost)}<small>cost</small></span></div></a>`).join(""):"")}).join(""):'<div class="empty">No recorded visits.</div>';
  if(p.lat==null){$("#osm").innerHTML='<div class="sub">Needs a location.</div>';return}
  osmBlock($("#osm"),p);
}
const OSM_FIRST="Supermarkets & Groceries";   // listed first: what the car is usually parked for
// a name taken from OpenStreetMap ("Ampol") is made specific with the suburb and state of the spot ("Ampol, Ermington, NSW")
const specific=(nm,p)=>nm&&p.suburb&&!nm.toLowerCase().includes(p.suburb.toLowerCase())?[nm,p.suburb,p.state].filter(Boolean).join(", "):nm;
async function osmBlock(host,p){
  const ok=p.key[0]==="@"?p.key+"|"+(+p.lat).toFixed(5)+","+(+p.lon).toFixed(5):p.key;   // an unsaved spot is keyed @new / @lat,lon: the lookup is kept per position, never per key alone
  let R=OSMG[ok+"r"]||300,q="";
  const load=async refresh=>{host.querySelector("#ol")&&(host.querySelector("#ol").innerHTML='<div class="sub">Asking OpenStreetMap…</div>');
    try{const r=await fetch(`/api/place-osm?key=${encodeURIComponent(p.key)}&lat=${p.lat}&lon=${p.lon}&r=${R}${refresh?"&refresh=1":""}`),j=await r.json();OSMG[ok]=j;paint()}catch(e){host.innerHTML='<div class="sub">Could not load: '+esc(e)+'</div>'}};
  const paint=()=>{const j=OSMG[ok]||{items:[]},its=j.items.filter(i=>!q||(i.name+" "+i.group+" "+i.category).toLowerCase().includes(q.toLowerCase())),by={};its.forEach(i=>(by[i.group]=by[i.group]||[]).push(i));
    host.innerHTML=`<div class="bar"><select id="orad">${[100,300,500,1000].map(v=>`<option value="${v}" ${v===R?"selected":""}>within ${v} m</option>`).join("")}</select><input type="search" id="oq" placeholder="Filter these…" value="${esc(q)}"><button class="btn" id="orf">Refresh from OpenStreetMap</button><span class="sub">${its.length} places · ${esc(j.source||"")}${j.fetched?" · "+esc(String(j.fetched).slice(0,10)):""}</span></div>
     <div id="ol">${its.length?Object.keys(by).sort((a,b)=>(b===OSM_FIRST)-(a===OSM_FIRST)||a.localeCompare(b)).map(g=>`<div class="og"><h3>${esc(by[g][0].emoji||"")} ${esc(g)} <span>${by[g].length}</span></h3>${by[g].map(i=>`<div class="oi"><span class="on">${esc(i.name)}</span><span class="sub">${esc(i.category&&i.category!==g?i.category:"")}</span><span class="od">${i.dist_m==null?"":n0(i.dist_m)+" m"}</span>${i.lat!=null?`<a href="https://www.openstreetmap.org/?mlat=${i.lat}&mlon=${i.lon}#map=19/${i.lat}/${i.lon}" target="_blank">map</a><a href="#" data-sv="${esc(i.name)}|${i.lat}|${i.lon}|${esc(i.addr||"")}">save as place</a>`:""}</div>`).join("")}</div>`).join("")
      :(j.error?errBox(j.error,"OpenStreetMap did not answer. This is the server being busy, not an empty street: press Refresh from OpenStreetMap to try again."):'<div class="sub">Nothing found within this radius. Try a wider radius or Refresh.</div>')}</div>`;
    $("#orad").onchange=e=>{R=+e.target.value;OSMG[ok+"r"]=R;load(false)};$("#oq").oninput=e=>{q=e.target.value;const pos=e.target.selectionStart;paint();const o=$("#oq");o.focus();o.setSelectionRange(pos,pos)};$("#orf").onclick=()=>load(true);
    $$("[data-sv]",host).forEach(a=>a.onclick=ev=>{ev.preventDefault();const [name,la,lo,ad]=a.dataset.sv.split("|"),pts=[[p.lat,p.lon],...(p.pts||[])].filter(q=>q[0]!=null),far=Math.max(0,...pts.map(q=>hav(+la,+lo,q[0],q[1]))),rad=Math.min(5000,Math.max(cfg("places.save_radius_min_m"),Math.ceil((far+cfg("places.save_radius_margin_m"))/10)*10));sessionStorage.setItem("placePrefill",JSON.stringify({name,addr:ad||"",lat:+la,lon:+lo,radius_m:rad,radnote:far>0?"Radius reaches "+n0(far)+" m, to include where the car recorded stopping ("+pts.length+" recorded point"+(pts.length>1?"s":"")+" within "+cfg("places.save_radius_cluster_m")+" m)":""}));location.hash="#/place/"+encodeURIComponent("@"+(+la).toFixed(5)+","+(+lo).toFixed(5))})};
  load(false);
}

// ---------- Battery health (the same two charts as analyse_battery_health.py: capacity and range against odometer, least-squares trend)
function scatter(host,pts,key,unit,col,dec){
  const W=900,H=360,L=58,R=16,T=12,B=40,xs=pts.map(p=>p.odo),ys=pts.map(p=>p[key]);
  if(pts.length<2){host.innerHTML='<div class="sub">Not enough readings with an odometer yet.</div>';return}
  const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys),py=(y1-y0)*.12||1,lo=y0-py,hi=y1+py,X=v=>L+(v-x0)/((x1-x0)||1)*(W-L-R),Y=v=>T+(hi-v)/(hi-lo)*(H-T-B);
  const n=pts.length,mx=xs.reduce((a,v)=>a+v,0)/n,my=ys.reduce((a,v)=>a+v,0)/n,sxx=xs.reduce((a,v)=>a+(v-mx)**2,0),m=sxx?xs.reduce((a,v,i)=>a+(v-mx)*(ys[i]-my),0)/sxx:0,c=my-m*mx;
  let g="";for(let i=0;i<=5;i++){const v=lo+(hi-lo)*i/5;g+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L-6}" y="${Y(v)+4}" text-anchor="end">${n0(v,dec)}</text>`}
  for(let i=0;i<=6;i++){const v=x0+(x1-x0)*i/6;g+=`<text x="${X(v)}" y="${H-B+16}" text-anchor="middle">${n0(v)}</text>`}
  host.innerHTML=`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${g}<text x="${(L+W-R)/2}" y="${H-4}" text-anchor="middle">Odometer (km)</text>
   <line x1="${X(x0)}" y1="${Y(m*x0+c)}" x2="${X(x1)}" y2="${Y(m*x1+c)}" stroke="${col}" stroke-width="2" stroke-dasharray="5 3" opacity=".6"/>
   ${pts.map((p,i)=>`<circle cx="${X(p.odo)}" cy="${Y(p[key])}" r="4.5" fill="${col}" stroke="var(--card)" stroke-width="1.2"/><circle class="hit" data-i="${i}" cx="${X(p.odo)}" cy="${Y(p[key])}" r="11" fill="transparent"/>`).join("")}</svg>`;
  $$(".hit",host).forEach(c=>{const p=pts[+c.dataset.i];c.onmousemove=ev=>showTip(ev,`<b>${n0(p.odo)} km</b> · ${p.t.slice(0,10)}<br>${n0(p[key],dec)} ${unit}`);c.onmouseleave=hideTip});
  const d=ys[n-1]-ys[0];return `${n0(ys[0],dec)} → ${n0(ys[n-1],dec)} ${unit} (${d>=0?"+":""}${n0(d,dec)} ${unit}) across ${n} readings; trend ${m>=0?"+":""}${n0(m*10000,dec)} ${unit} per 10,000 km`;
}
function healthInto(host,b){          // the health charts, drawn under the Battery page's charge-level chart
  const r=b.readings,sp=b.spec.battery||{},orig=sp.original_capacity_kwh,last=r[r.length-1],lastOdo=[...r].reverse().find(x=>x.odo!=null);
  const pts=r.filter(x=>x.odo!=null).map(x=>({odo:x.odo,cap:x.kwh,rng:x.range,t:x.t})).sort((a,c)=>a.odo-c.odo),rp=pts.filter(p=>p.rng!=null);
  const rec=r.slice(-7),avg=rec.length?rec.reduce((a,x)=>a+x.kwh,0)/rec.length:null;
  host.innerHTML=`<h2 style="margin:26px 0 4px">Battery health</h2><div class="sub">From Tessie: usable capacity and rated range against odometer, ${r.length} readings (${pts.length} with an odometer). The dashed line is the least-squares trend; single readings wobble by about ±1 kWh.</div>
   <div class="tiles">${tile(last?n0(last.kwh,1)+" kWh":"–","latest capacity"+(last?" ("+last.t.slice(0,10)+")":""))}${tile(orig?n0(orig,1)+" kWh":"–","when new (reference)")}${tile(avg&&orig?n0(100*avg/orig,1)+"%":"–","capacity vs new (last 7 readings)")}${tile(last?n0(last.range)+" km":"–","max rated range")}${tile(lastOdo?n0(lastOdo.odo)+" km":"–","odometer")}${tile(sp.chemistry||"–","chemistry")}</div>
   <div class="card"><h2 style="margin-top:0">Usable capacity vs odometer</h2><div class="sub" id="s1"></div><div id="c1"></div></div>
   <div class="card" style="margin-top:14px"><h2 style="margin-top:0">Max rated range vs odometer</h2><div class="sub" id="s2"></div><div id="c2"></div></div>`;
  const a1=scatter($("#c1"),pts.map(p=>Object.assign({},p)),"cap","kWh","#3b82f6",2),a2=scatter($("#c2"),rp,"rng","km","#16a34a",0);
  if(a1)$("#s1").textContent=a1;if(a2)$("#s2").textContent=a2;
}

async function pageHealth(){NAVREPL=true;location.replace("#/battery")}      // the health charts moved onto the Battery page; an old link lands there
// ---------- Battery (Tessie's Battery page: where the charge level is now and how it moved, and below it the battery health)
let BP={r:{p:"30"}};
async function pageBattery(){
  loading("bat");const act=await api("activity"),b=await api("battery"),hr=b.readings,lastH=hr[hr.length-1];
  const T1=x=>x.t1||x.t0+(x.min||0)*60,seg=act.filter(x=>x.b0!=null&&x.b1!=null).map(x=>({x,k:x.k,t0:x.t0,t1:Math.max(T1(x),x.t0),b0:x.b0,b1:x.b1})).sort((a,c)=>a.t0-c.t0);
  if(!seg.length){main.innerHTML='<h1>Battery</h1><div class="empty">No battery levels in the drives, charges or parked periods yet.</div>';return}
  const now=seg.reduce((a,s)=>s.t1>a.t1?s:a,seg[0]),cap=lastH?lastH.kwh:null,rng=lastH?lastH.range:null,d30=Date.now()/1000-30*86400;
  const id=act.filter(x=>x.k==="idle"&&x.t0>d30&&x.min>=30),hrs=id.reduce((a,x)=>a+x.min/60,0),drain=hrs?id.reduce((a,x)=>a+(x.kwh||0),0)*1000/hrs:null,pdrop=hrs?id.reduce((a,x)=>a+Math.max(0,(x.b0||0)-(x.b1||0)),0)/(hrs/24):null;
  const ch=act.filter(x=>x.k==="charge"&&x.b1!=null).slice(0,20).map(x=>x.b1).sort((a,c)=>a-c),lim=ch.length?ch[Math.floor(ch.length/2)]:null,lc=act.find(x=>x.k==="charge"&&(x.kwh||0)>=0.5);
  const lo=seg.filter(s=>s.t0>d30).reduce((a,s)=>Math.min(a,s.b0,s.b1),100);
  main.innerHTML=`<h1>Battery</h1><div class="sub">Charge level over time from your drives, charges and parked periods. As at ${new Date(now.t1*1000).toLocaleString("en-AU",{dateStyle:"medium",timeStyle:"short"})} (the end of the latest period), so it is the last known level, not live. Below it: how the capacity and range have changed over the years.</div>
   <div class="tiles">${tile(n0(now.b1)+"%","battery level")}${tile(rng?n0(rng*now.b1/100)+" km":"–","rated range (estimated)")}${tile(cap?n0(cap*now.b1/100,1)+" kWh":"–","energy in the pack (estimated)")}${tile(drain!=null?n0(drain)+" Wh/h":"–","parked drain, last 30 days")}${tile(pdrop!=null?n0(pdrop,1)+"% / day":"–","parked loss, last 30 days")}${tile(lim!=null?n0(lim)+"%":"–","usual charge target (median of last 20)")}${tile(lc?n0(lc.b0)+"% → "+n0(lc.b1)+"%":"–","last charge"+(lc?" ("+lc.day+")":""))}${tile(lo<100?n0(lo)+"%":"–","lowest level, last 30 days")}</div>
   <div class="bar"><span id="rg"></span><span class="sub"><b style="color:#16a34a">━</b> charging &nbsp; <b style="color:#3b82f6">━</b> driving &nbsp; <b style="color:#94a3b8">━</b> parked</span></div>
   <div class="card"><div id="bc"></div></div><div id="bh"></div>`;
  const col={charge:"#16a34a",drive:"#3b82f6",idle:"#94a3b8"},kn={charge:"Charging",drive:"Driving",idle:"Parked"};
  const draw=()=>{const ss=seg.filter(s=>inRange(s.x,BP.r)),cut=0;if(!ss.length){$("#bc").innerHTML='<div class="sub">No periods in this range.</div>';return}
    const W=900,H=320,L=44,R=14,T=12,B=34,x0=Math.max(cut,ss[0].t0),x1=ss[ss.length-1].t1,X=t=>L+(t-x0)/((x1-x0)||1)*(W-L-R),Y=v=>T+(100-v)/100*(H-T-B);
    let g="";for(let v=0;v<=100;v+=20)g+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L-6}" y="${Y(v)+4}" text-anchor="end">${v}%</text>`;
    const span=(x1-x0)/86400,nt=6;for(let i=0;i<=nt;i++){const t=x0+(x1-x0)*i/nt,d=new Date(t*1000);g+=`<text x="${X(t)}" y="${H-B+16}" text-anchor="middle">${d.toLocaleDateString("en-AU",span>400?{month:"short",year:"2-digit"}:span>3?{day:"numeric",month:"short"}:{hour:"2-digit",minute:"2-digit"})}</text>`}
    let path="",prev=null;ss.forEach(s=>{if(prev&&s.t0>=prev.t1)path+=`<line x1="${X(Math.max(prev.t1,x0))}" y1="${Y(prev.b1)}" x2="${X(Math.max(s.t0,x0))}" y2="${Y(s.b0)}" stroke="#94a3b8" stroke-width="1" opacity=".35" stroke-dasharray="2 3"/>`;prev=s});
    const lines=ss.map((s,i)=>{const ta=Math.max(s.t0,x0),tb=Math.max(s.t1,x0);return `<line x1="${X(ta)}" y1="${Y(s.b0)}" x2="${X(tb)}" y2="${Y(s.b1)}" stroke="${col[s.k]}" stroke-width="2.4" stroke-linecap="round"/><line class="hit" data-i="${i}" x1="${X(ta)}" y1="${Y(s.b0)}" x2="${X(tb)}" y2="${Y(s.b1)}" stroke="transparent" stroke-width="14"/>`}).join("");
    $("#bc").innerHTML=`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${g}${path}${lines}</svg>`;
    $$(".hit",$("#bc")).forEach(l=>{const s=ss[+l.dataset.i],x=s.x;l.style.cursor="pointer";l.onmousemove=ev=>showTip(ev,`<b>${kn[s.k]}</b> · ${x.day} ${x.hm||""}<br>${n0(s.b0)}% → ${n0(s.b1)}%${x.min?" in "+dur(x.min):""}<br>${esc(s.k==="drive"?driveTitle(x):place(x))}`);l.onmouseleave=hideTip;l.onclick=()=>{location.hash="#/"+(s.k==="idle"?"parked":s.k+"s")+"/"+encodeURIComponent(x.id)}})};
  rangePicker($("#rg"),BP.r,daysOf(seg.map(s=>s.x)),draw);draw();
  healthInto($("#bh"),b);
}

// ---------- Analytics
let AM="km";
const METRICS={km:["Distance","km",0],kwh:["Energy used driving","kWh",0],whkm:["Efficiency","Wh/km",0],ap_pct:["Self-driving","% of distance",0],added:["Energy charged","kWh",0],cost:["Charging cost","$",0],cost_km:["Cost per 100 km","$",2],drives:["Drives","",0],idle_kwh:["Parked drain","kWh",1],max:["Top speed","km/h",0]};
async function pageAnalytics(){
  loading("ana");const m=await api("analytics"),rows=m.slice(-36).map(x=>({...x,whkm:x.whkm==null||EFWH()?x.whkm:x.whkm/10}));METRICS.whkm=["Efficiency",EFU(),EFWH()?0:1];
  const draw=()=>{const [t,u,dec]=METRICS[AM],vals=rows.map(x=>x[AM]),mx=Math.max(...vals.map(v=>v||0),1e-9);
    $("#bars").innerHTML=`<div class="bars">${rows.map(x=>`<div style="height:${Math.max(2,100*(x[AM]||0)/mx)}%" data-m="${x.month}"><span>${x.month.slice(5)}${x.month.endsWith("-01")?"<br>"+x.month.slice(0,4):""}</span></div>`).join("")}</div><div style="height:30px"></div>`;
    $$("#bars .bars div").forEach(b=>{const x=rows.find(r=>r.month===b.dataset.m);b.onmousemove=ev=>showTip(ev,`<b>${x.month}</b><br>${t}: ${x[AM]==null?"–":n0(x[AM],dec)+" "+u}`);b.onmouseleave=hideTip});
    $$(".chip").forEach(c=>c.classList.toggle("on",c.dataset.m===AM))};
  const tot=f=>m.reduce((a,x)=>a+(x[f]||0),0),km=tot("km");
  main.innerHTML=`<h1>Analytics</h1><div class="sub">By month, from the drive, charge and idle records.</div>
   <div class="tiles">${tile(n0(km)+" km","total distance")}${tile(n0(tot("drives")),"drives")}${tile(km?EF(tot("kwh")*1000/km)+" "+EFU():"–","lifetime efficiency")}${tile(n0(tot("added"))+" kWh","charged")}${tile(money(tot("cost")),"charging cost")}${tile(km?n0(100*tot("ap")/km)+"%":"–","self-driving")}</div>
   <div class="bar">${Object.entries(METRICS).map(([k,v])=>`<button class="chip" data-m="${k}">${v[0]}</button>`).join("")}</div><div class="card" id="bars"></div><h2>Month by month</h2><div id="tb"></div>`;
  $$(".chip").forEach(c=>c.onclick=()=>{AM=c.dataset.m;draw()});draw();
  table($("#tb"),[{k:"month",t:"Month",l:1},{k:"drives",t:"Drives"},{k:"km",t:"km",f:r=>n0(r.km)},{k:"whkm",t:EFU(),f:r=>EF(r.whkm)},{k:"ap_pct",t:"Self-driving",f:r=>r.ap_pct==null?"–":n0(r.ap_pct)+"%"},{k:"charges",t:"Charges"},{k:"added",t:"kWh added",f:r=>n0(r.added)},{k:"home",t:"Home kWh",f:r=>n0(r.home)},{k:"super",t:"Fast kWh",f:r=>n0(r.super)},{k:"cost",t:"Cost",f:r=>money(r.cost)},{k:"cost_km",t:"$/100 km",f:r=>r.cost_km==null?"–":money(r.cost_km)},{k:"idle_kwh",t:"Parked kWh",f:r=>n0(r.idle_kwh,1)}],m,()=>{},"month");
}

// ---------- Alerts (Tessie firmware alerts in plain English)
const SEV={safety:["Safety","var(--bad)"],attention:["Check","var(--warn)"],notice:["Notice","var(--acc)"],info:["Routine","var(--mut)"]};
const sevDot=v=>`<span class="k" style="background:${SEV[v][1]}" title="${SEV[v][0]}"></span>`;
const ctxText=c=>!c?"No drive, charge or parked record at that time":c.k==="drive"?"While driving: "+(c.label||"a drive"):c.k==="charge"?"While charging"+(c.label?" at "+c.label:""):"While parked"+(c.label?" at "+c.label:"");
const ctxHref=c=>!c||!c.id?"":c.k==="drive"?"#/drive/"+c.id:c.k==="charge"?"#/charge/"+c.id:"#/parked/"+c.id;
const alertRow=(e,open)=>`<div class="al ${open?"open":""}" data-id="${esc(e.id)}"><div class="alh"><span class="t">${e.hm}</span>${sevDot(e.severity)}<div style="min-width:0"><div class="ti">${esc(e.title)}${e.n>1?` <span class="sub">× ${e.n}</span>`:""}</div><div class="st">${esc(e.what)}</div></div><span class="pill">${esc(e.category)}</span></div>
  <div class="alx"><div>${esc(e.what)}</div>${e.advice?`<div class="sub" style="margin-top:4px"><b>What to do:</b> ${esc(e.advice)}</div>`:""}${e.screen?`<div class="sub" style="margin-top:4px">The car showed: “${esc(e.screen)}”</div>`:""}
   <div class="sub" style="margin-top:6px">${ctxHref(e.ctx)?`<a href="${ctxHref(e.ctx)}">${esc(ctxText(e.ctx))}</a>`:esc(ctxText(e.ctx))}${e.n>1?" · repeated "+e.n+" times over "+dur((e.t1-e.t0)/60):""} · Tesla code <code>${esc(e.name)}</code>${e.rate?" · about "+esc(String(e.rate).replace(/%?$/,"%"))+" of the fleet sees it":""}</div></div></div>`;
async function alertsFor(k,id){const A=await api("alerts");return A.episodes.filter(e=>e.ctx&&e.ctx.k===k&&e.ctx.id===id).sort((a,b)=>b.t0-a.t0)}
function alertsCard(es,what){if(!es.length)return"";const w=es.filter(e=>e.severity==="safety"||e.severity==="attention").length;
  return `<div class="card" style="margin:14px 0"><h2 style="margin-top:0">Alerts during this ${what}</h2><div class="sub">${es.length} alert${es.length>1?"s":""}${w?", "+w+" worth a look":""}. Tap one for what it means.</div><div class="als">${es.map(e=>alertRow(e)).join("")}</div></div>`}
function wireAlerts(host){$$(".alh",host).forEach(h=>h.onclick=()=>h.parentNode.classList.toggle("open"))}
let ALP={tab:"timeline",sev:{safety:true,attention:true,notice:true,info:false},cat:"all",q:"",days:30};
async function pageAlerts(){
  loading("alr");const A=await api("alerts"),cats=[...new Set(A.episodes.map(e=>e.category))].sort();
  const draw=()=>{const q=ALP.q.toLowerCase();
    if(ALP.tab==="types"){$("#tb").innerHTML=`<table><thead><tr><th class="l">Alert</th><th class="l">What it means</th><th>Seen</th><th>Last</th><th>Fleet</th></tr></thead><tbody>${A.types.filter(t=>(ALP.cat==="all"||t.category===ALP.cat)&&(!q||(t.title+t.what+t.name).toLowerCase().includes(q))).map(t=>`<tr><td class="l" style="white-space:normal;min-width:220px">${sevDot(t.severity)} <b>${esc(t.title)}</b><div class="sub">${esc(t.category)} · <code>${esc(t.name)}</code></div></td><td class="l" style="white-space:normal;min-width:320px">${esc(t.what)}${t.advice?`<div class="sub"><b>What to do:</b> ${esc(t.advice)}</div>`:""}</td><td>${t.episodes}</td><td>${new Date(t.last*1000).toISOString().slice(0,10)}</td><td>${t.rate?esc(String(t.rate).replace(/%?$/,"%")):"–"}</td></tr>`).join("")}</tbody></table>`;return}
    const rs=A.episodes.filter(e=>ALP.sev[e.severity]&&(ALP.cat==="all"||e.category===ALP.cat)&&(!q||(e.title+e.what+e.name+ctxText(e.ctx)).toLowerCase().includes(q))),by=new Map();
    rs.sort((a,b)=>b.t0-a.t0);rs.forEach(e=>{if(!by.has(e.day))by.set(e.day,[]);by.get(e.day).push(e)});const days=[...by.keys()].slice(0,ALP.days);
    $("#tb").innerHTML=days.map(d=>`<div class="day">${dayName(d)}<small>${by.get(d).length} alert${by.get(d).length>1?"s":""}</small></div><div class="als">${by.get(d).map(e=>alertRow(e)).join("")}</div>`).join("")||'<div class="empty">Nothing matches.</div>';
    if(days.length<by.size)$("#tb").insertAdjacentHTML("beforeend",'<div class="bar"><button class="btn" id="more">Show 30 more days</button></div>'),$("#more").onclick=()=>{ALP.days+=30;draw()};
    wireAlerts($("#tb"))};
  const n=s=>A.episodes.filter(e=>e.severity===s).length,top=A.types.slice().sort((a,b)=>b.episodes-a.episodes)[0];
  main.innerHTML=`<h1>Alerts</h1><div class="sub">Tessie firmware alerts in plain English, tied to the drive, charge or parked period they happened in. ${A.events.toLocaleString()} alerts, shown as ${A.episodes.length.toLocaleString()} episodes (the same alert repeating within 10 minutes counts once), ${A.first?new Date(A.first*1000).toISOString().slice(0,10)+" to "+new Date(A.last*1000).toISOString().slice(0,10):""}.</div>
   <div class="tiles">${tile(n("safety"),"safety system acted / door open in gear")}${tile(n("attention"),"features unavailable or faulty")}${tile(n("notice"),"notices")}${tile(n("info"),"routine")}${top?tile(top.episodes+" ×","most common: "+esc(top.title)):""}</div>
   <div class="bar"><button class="chip" data-t="timeline">Timeline</button><button class="chip" data-t="types">What the alerts mean</button>
   ${Object.keys(SEV).map(k=>`<button class="chip sevc" data-s="${k}">${SEV[k][0]}</button>`).join("")}
   <select id="cat"><option value="all">All categories</option>${cats.map(c=>`<option>${esc(c)}</option>`).join("")}</select><input type="search" id="q" placeholder="Search…" value="${esc(ALP.q)}"></div><div id="tb"></div>`;
  const chips=()=>{$$("[data-t]").forEach(c=>c.classList.toggle("on",c.dataset.t===ALP.tab));$$(".sevc").forEach(c=>{c.classList.toggle("on",ALP.sev[c.dataset.s]);c.style.display=ALP.tab==="timeline"?"":"none"})};
  $$("[data-t]").forEach(c=>c.onclick=()=>{ALP.tab=c.dataset.t;chips();draw()});$$(".sevc").forEach(c=>c.onclick=()=>{ALP.sev[c.dataset.s]=!ALP.sev[c.dataset.s];chips();draw()});
  $("#cat").value=ALP.cat;$("#cat").onchange=e=>{ALP.cat=e.target.value;draw()};$("#q").oninput=e=>{ALP.q=e.target.value;draw()};chips();draw();
}

// A thumbnail taken from the video itself (first frame of a clip), loaded only when it scrolls into view - Recent clips have no thumb.png
const vtLoad=v=>{const t=+v.dataset.t||2;let k=0;v.addEventListener("loadedmetadata",()=>{try{if(Math.abs(v.currentTime-t)>0.5)v.currentTime=t}catch(e){}},{once:true});
  v.addEventListener("seeked",()=>{if(v.dataset.lit)return;const sec=nextSec(t,k);if(!frameDark(v)||sec==null||sec>=(v.duration||0)-1){v.dataset.lit=1;return}k++;try{v.currentTime=sec}catch(e){v.dataset.lit=1}});      // a black frame: look a few seconds on
  v.src=v.dataset.src+"#t="+t};       // a player that ignores the #t= fragment is told where to look
const VT=window.IntersectionObserver?new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){const v=e.target;VT.unobserve(v);vtLoad(v)}}),{rootMargin:"300px"}):null;
const vthumb=(url,t)=>`<video class="vt" muted playsinline preload="metadata" data-src="${esc(url)}" data-t="${t||2}" onerror="this.outerHTML='<div class=\\'noimg\\'></div>'"></video>`;
// Draws a list of cards again without throwing away the cards that did not change: a card keeps its thumbnail (a still, or a video frame read once), so nothing flashes as loading when the page is drawn again for a progress figure
const morph=(host,html)=>{const t=document.createElement("div");t.innerHTML=html;
  const hash=h=>{let a=7;for(let i=0;i<h.length;i++)a=(a*31+h.charCodeAt(i))|0;return h.length+":"+a};
  const sig=(e,d)=>[...e.children].forEach(c=>{c.dataset.sig=hash(c.outerHTML);if(d<1)sig(c,d+1)});      // what a card was when it was drawn: its thumbnail is changed afterwards, so the markup in the page cannot be compared
  const keyOf=c=>c.dataset.day?"day|"+c.dataset.day:c.dataset.evs?"evs|"+c.dataset.evs:c.dataset.g?"g|"+c.dataset.g:c.dataset.it?"it|"+c.dataset.it:c.dataset.ty&&c.dataset.id?c.dataset.ty+"|"+c.dataset.id:null;
  // cards are matched by what they are (a day, a card, a group), not by their place: one card added or taken away leaves every other card, and the thumbnail it has loaded, where it is
  const sync=(a,b)=>{const old=new Map();[...a.children].forEach(c=>{const k=keyOf(c);if(k)old.set(k,c)});
    const nodes=[...b.children].map(x=>{const k=keyOf(x),y=k&&old.get(k);if(!y)return x;old.delete(k);if(y.dataset.sig===x.dataset.sig)return y;if(x.classList.contains("evs")){sync(y,x);y.dataset.sig=x.dataset.sig;return y}return x});
    [...a.children].forEach(c=>{if(!nodes.includes(c))a.removeChild(c)});
    nodes.forEach((n,i)=>{if(a.children[i]!==n)a.insertBefore(n,a.children[i]||null)})};
  sig(t,0);sync(host,t)};
const lazyThumbs=host=>$$("video.vt",host).forEach(v=>{if(VT)VT.observe(v);else vtLoad(v)});
// ---------- TeslaCam: the clips on any connected drive, and one continuous timeline built from the files alone
let TCS={role:null,kind:"clips",q:"",r:{p:"all"},f:{drives:[],loc:"all",type:"all",ev:"all"}},TLOFF=null;      // f: the filters of the TeslaCam page (kept only while the app runs: a start, or Clear filters, makes them all "all")
const SWRSEEN=new Set(),FRESH={};
// the server answered a TeslaCam list from what it kept and is refreshing it: ask again in a few seconds and redraw if it changed
const tcRecheck=(p,shown,k=0)=>{if(k>4||p==="drivelist")return;setTimeout(async()=>{let n;try{n=await fetchJ(p)}catch(e){return}const ck="tc/"+p;
  if(!sameData(n,shown)){if(cache[ck]===shown||cache[ck]===undefined)cache[ck]=n;mkey(ck).then(key=>IDB.set(key,clean(n)));redrawQuietly()}else if(STALEP.has(p))tcRecheck(p,shown,k+1)},4000)};
const tcGet=async(p,fresh)=>{if(p!=="drivelist"&&p!=="clips"&&p!=="teslacam")return fetchJ(p);       // remembered in memory and in IndexedDB (drawn at once, refreshed behind); fresh=true forces a server check
  const ck="tc/"+p;
  if(FRESH[p]){const v=FRESH[p];delete FRESH[p];return cache[ck]=v}
  const k=await mkey(ck);
  if(fresh){const n=await fetchJ(p);if(!n.stale)IDB.set(k,clean(n));if(STALEP.has(p))tcRecheck(p,n);return cache[ck]=n}
  if(cache[ck]&&SWRSEEN.has(p))return cache[ck];
  const old=cache[ck]||await IDB.get(k);SWRSEEN.add(p);
  if(old===undefined){const n=await fetchJ(p);if(!n.stale)IDB.set(k,clean(n));if(STALEP.has(p))tcRecheck(p,n);return cache[ck]=n}
  cache[ck]=old;
  fetchJ(p).then(n=>{if(!n.stale)IDB.set(k,clean(n));if(STALEP.has(p))tcRecheck(p,n);
    if(!sameData(n,old)){FRESH[p]=n;cache[ck]=n;redrawQuietly()}
    else if(p==="drivelist"&&n.stale){cache[ck]=n;if($("#stl"))$("#stl").hidden=false;drivelistPoll(old)}}).catch(()=>{});
  return old};
const tcPost=async(p,b)=>(await fetch("/api/"+p,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)})).json();
const TCGX=new Set(),TCF={sentry:"SentryClips",saved:"SavedClips"},TCSRC={sentry:"Sentry",saved:"Saved",recent:"Recent"};
const isoMs=t=>Date.parse(t),mins=(a,b)=>Math.round((isoMs(b)-isoMs(a))/60000);
const clockHM=t=>t.slice(11,16);
const zlab=o=>({28800:"AWST",34200:"ACST",37800:"ACDT",36000:"AEST",39600:"AEDT"})[o]||("UTC"+(o>=0?"+":"-")+Math.abs(o/3600));       // the zone name of a clock offset (seconds from UTC); Australia's, else UTC+h
const clkDiff=(a,b)=>(b>a?"+":"-")+Math.abs(b-a)/3600+" h";
const calSvg='<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3.2" width="12" height="10.8" rx="1.8"/><path d="M2 6.8h12M5.2 1.8v2.8M10.8 1.8v2.8"/></svg>';
// a speed sign with a ? in it (a questionable sign): crossed through while the questionable signs are hidden, the cross off while they are shown
// A picture of a sign kept as the WHOLE frame (name ..._f01.jpg): the part round the sign is cut out here from where it stands (pos = [across, down, radius, height / width], fractions of the picture, so it is the same at any size
// the frame was kept at); a picture kept as the crop of a sign (older readings, school boards) is shown as it is. Square, about three times the sign's own width.
const SGFULL=/_r?f\d+\.jpg$/;
const sgCut=(f,pos,alt)=>{if(!f)return"";const u="/review/"+encodeURIComponent(f);
  if(!SGFULL.test(f)||!pos||pos[0]==null)return `<img alt="${esc(alt||"")}" decoding="async" loading="lazy" src="${u}" onerror="this.style.visibility='hidden'">`;
  const S=Math.min(1,Math.max(.06,pos[2]*6)),ar=pos[3]||.648,sh=Math.min(1,S/ar),sx=Math.min(1-S,Math.max(0,pos[0]-S/2)),sy=Math.min(1-sh,Math.max(0,pos[1]-sh/2));
  return `<span class="sgcut" role="img" aria-label="${esc(alt||"")}" style="background-image:url(${u});background-size:${(100/S).toFixed(1)}% auto;background-position:${1-S>0?(sx/(1-S)*100).toFixed(1):0}% ${1-sh>0?(sy/(1-sh)*100).toFixed(1):0}%"></span>`};
const qSign=shown=>'<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="#fff" stroke="#d62828" stroke-width="2.2"/><text x="10" y="14.3" text-anchor="middle" font-size="11.5" font-weight="700" fill="#222" font-family="-apple-system,system-ui,sans-serif">?</text>'+(shown?"":'<path d="M3.4 16.6 16.6 3.4" stroke="var(--card)" stroke-width="4.6" stroke-linecap="round"/><path d="M3.4 16.6 16.6 3.4" stroke="#d62828" stroke-width="2.4" stroke-linecap="round"/>')+"</svg>";
const clkSvg='<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M8 4.5V8l2.4 1.6"/></svg>';
// the saved place (or nothing) a position is inside
// the saved place a point is at: of the places whose radius holds it, the smallest (Home, 100 m, beats the park 120 m away whose 150 m also holds the point), then the nearest
function nameAt(places,p){if(!p||p[0]==null)return "";let best="",br=1e9,bd=1e9;for(const x of places||[]){if(x.lat==null)continue;const d=hav(p[0],p[1],x.lat,x.lon),r=Math.max(x.radius||100,60);if(d<=r&&(r<br||(r===br&&d<bd))){br=r;bd=d;best=x.name}}return best}
// ---------- the TeslaCam timeline: for each day a map on the left, the day's drives, Sentry events and parked spells (tick boxes) on the right
// Ticking a row shows it on that day's map: a drive as its route (speed gradient or who was driving), a Sentry event as a red dot, a parked spell as a 🅿️.
// A drive row still opens the drive when clicked; a Sentry row plays its clips. A drive shorter than the re-park limits (settings app.drives) counts as parked.
const TLR={},TLF={},TLS={on:{},sel:"none",range:null,mode:"v"},TLMAPS={},TLORDER=[];let TLQ=Promise.resolve();      // sel: what a day starts with (none / drives / all), kept while moving between days; on: rows ticked or unticked by hand
function tlClass(v){
  const rp=v.kind==="drive"&&v.km<cfg("drives.repark_max_km")&&(v.t1-v.t0)/60<cfg("drives.repark_max_minutes");
  return v.kind==="drive"&&!rp?"drive":v.kind==="charge"?"charge":v.kind==="sentry"?"sentry":(v.kind==="parked"||v.kind==="stopped"||rp)?"parked":v.kind==="recording"?"rec":null}
// where a parked spell was: its own position, else where the drive before it ended (or the next one began)
function tlPos(items){
  const o=items.slice().sort((a,b)=>a.t0-b.t0);
  o.forEach((v,i)=>{let p=v.p0&&v.p0[0]!=null?v.p0:v.p1&&v.p1[0]!=null?v.p1:null;
    for(let k=i-1;!p&&k>=0&&i-k<4;k--)if(o[k].p1&&o[k].p1[0]!=null)p=o[k].p1;
    for(let k=i+1;!p&&k<o.length&&k-i<4;k++)if(o[k].p0&&o[k].p0[0]!=null)p=o[k].p0;
    v._pos=p})}
async function tlRoute(role,id,v){
  if(TLR[id]!==undefined)return TLR[id];
  try{
    if(role==="auto"&&v){      // the Drives list: the telemetry kept for the drive's time window (Tessie's, or the dashcam's own for a dashcam-only drive); nothing is read from a drive
      const d=await tcGet("teslacam/auto/window?t0="+v.t0+"&t1="+v.t1+(v.lo!=null?"&lo="+v.lo:"")+(v.src&&v.src!=="cam"?"&id="+encodeURIComponent((v.parts?v.parts.map(p=>p.id):[v.id]).join(",")):"")+"&budget=0");TLR[id]=d&&d.series?{S:d.series,start:d.item.start,u0:d.item.t0,lo:d.item.lo}:null;return TLR[id]}
    const d=await tcGet("teslacam/"+role+"/seg/"+encodeURIComponent(id)+"?budget=0");TLR[id]=d&&d.series?{S:d.series,start:d.item.start,u0:d.item.t0,lo:d.item.lo}:null;if(d&&d.pending)tlFill(role,id,d.pending)}catch(e){TLR[id]=null}
  return TLR[id]}
// minutes of a drive not read yet leave holes in its line: read them in the background, one drive at a time, and tell the maps after each pass
function tlFill(role,id,left){
  if(TLF[id])return;TLF[id]=1;
  TLQ=TLQ.then(async()=>{for(let k=0;k<40&&left>0;k++){try{const d=await tcGet("teslacam/"+role+"/seg/"+encodeURIComponent(id)+"?budget=15");if(!d||!d.series)break;TLR[id]={S:d.series,start:d.item.start,u0:d.item.t0,lo:d.item.lo};dispatchEvent(new CustomEvent("tlroute",{detail:id}));if(!d.pending||d.pending>=left)break;left=d.pending}catch(e){break}}})}
// "Read telemetry" on a recording: reads its minutes from the connected dashcam drive here and now (15 s at a time, with what is left shown on the button), then lists again
// the connected drive that holds the video of a recording (so it can be read now); the first one asked when the connection is not known yet
const recRole=v=>{if(!v.held)return "A";const up=window.ROOTS;return v.held.find(r=>!up||up[r])||""};
async function tlRead(b,role,id){
  b.disabled=true;let left=null;
  try{for(let k=0;k<40;k++){b.textContent=left?"Reading… "+left+" left":"Reading…";
      const d=await (await fetch("/api/teslacam/"+role+"/seg/"+encodeURIComponent(id)+"?budget=15")).json();      // not fetchJ: a 404 carries the reason
      if(!d||d.error)throw new Error((d&&d.error)||"Could not read it");
      if(!d.pending||(left!=null&&d.pending>=left))break;left=d.pending}}
  catch(e){b.disabled=false;b.textContent=/not connected/i.test(e.message)?"Drive not connected":"Try again";b.title=e.message;return}
  bust("tc/drivelist");bust("activity");route()}
// "Missing telemetry" on a drive: reads the minutes of its footage that have none, 15 s at a time (what is left shown on the button), then lists again
async function tlMiss(b,v){
  b.disabled=true;let left=null;
  try{for(let k=0;k<40;k++){b.textContent=left?"Reading… "+left+" left":"Reading…";
      const d=await (await fetch("/api/teslacam/auto/window?t0="+v.t0+"&t1="+v.t1+(v.lo!=null?"&lo="+v.lo:"")+"&budget=15")).json();
      if(!d||d.error)throw new Error((d&&d.error)||"Could not read it");
      if(!d.pending||(left!=null&&d.pending>=left))break;left=d.pending}}
  catch(e){b.disabled=false;b.textContent="Try again";b.title=e.message;return}
  delete TLR[v.id];bust("tc/drivelist");bust("activity");route()}
// one map: routes [{id,S,start}] and marks [{id,type,pos,title}]
function dayMap(el,role,hooks){
  const dark=matchMedia("(prefers-color-scheme: dark)").matches,m=newMap({container:el,style:MAPSTYLE(dark),center:[151.2,-33.8],zoom:8,attributionControl:{compact:true}});
  let ready=false,pend=null,pts=[],mk=[],bounds=null,lastKey="",lastMarks=[];
  const fit=()=>{if(bounds)m.fitBounds(bounds,{padding:40,maxZoom:15,duration:400})};
  mapNav(m,fit,"Show everything ticked");
  const hint=document.createElement("div");hint.className="tmempty";hint.textContent="Tick a drive, a Sentry event or a parked spell to see it here.";el.appendChild(hint);
  const pop=new maplibregl.Popup({closeButton:false,closeOnClick:false,offset:12,className:"rp"});
  const draw=()=>{if(!ready||!pend)return;const {routes,marks}=pend;lastMarks=marks;const F=[],key=routes.map(r=>r.id).join()+"|"+marks.map(k=>k.id).join(),refit=key!==lastKey;lastKey=key;pts=[];bounds=new maplibregl.LngLatBounds();let any=false;
    routes.forEach(r=>{const S=r.S,n=S.v.length,step=Math.max(1,Math.ceil(n/1500));let prev=-1,km=0;
      for(let i=0;i<n;i+=step){km+=(S.v[i]||0)*step/3600;if(S.lat[i]==null||Math.abs(S.lat[i])<1)continue;const q={x:S.lon[i],y:S.lat[i],v:S.v[i]||0,ap:S.ap[i]||0,u:r.u0+i,lo:r.lo,km,id:r.id};pts.push(q);bounds.extend([q.x,q.y]);any=true;
        if(prev>=0&&i-prev<=Math.max(5*step,600)){const a=pts[pts.length-2];F.push({type:"Feature",geometry:{type:"LineString",coordinates:[[a.x,a.y],[q.x,q.y]]},properties:{v:q.v,ap:q.ap,id:r.id}})}prev=i}});
    m.getSource("rt").setData({type:"FeatureCollection",features:F});
    mk.forEach(x=>x.remove());mk=[];
    marks.forEach(k=>{if(!k.pos)return;const e=document.createElement("div");e.className="mk "+k.type;e.title=k.title;if(k.type==="parked")e.textContent="🅿️";if(k.type==="charge")e.textContent="⚡";e.onclick=()=>hooks.pick&&hooks.pick(k.id);
      mk.push(new maplibregl.Marker({element:e,anchor:"center"}).setLngLat([k.pos[1],k.pos[0]]).addTo(m));bounds.extend([k.pos[1],k.pos[0]]);any=true});
    hint.style.display=any?"none":"";if(!any)bounds=null;if(refit)fit()};
  m.on("load",()=>{ready=true;m.addSource("rt",{type:"geojson",tolerance:0,data:{type:"FeatureCollection",features:[]}});
    m.addLayer({id:"rt-case",type:"line",source:"rt",layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":dark?"#000":"#fff","line-width":["interpolate",["linear"],["zoom"],3,8,8,7.5,16,9]}});
    m.addLayer({id:"rt",type:"line",source:"rt",layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":TLS.mode==="v"?spdExpr():apExpr(),"line-width":["interpolate",["linear"],["zoom"],3,5,8,4.5,16,6]}});
    // hovering the route reads out the moment under the pointer, like the Drives page
    let busy=false;
    m.on("mousemove",e=>{if(busy)return;busy=true;requestAnimationFrame(()=>{busy=false;let b=null,bd=22*22;for(const q of pts){const p=m.project([q.x,q.y]),d=(p.x-e.point.x)**2+(p.y-e.point.y)**2;if(d<bd){bd=d;b=q}}
      if(b){m.getCanvas().style.cursor="pointer";pop.setLngLat([b.x,b.y]).setHTML(`<b>${lclock(b.u,b.lo)}</b> &nbsp;${n0(b.v)} km/h<br>${APN[b.ap]||"Manual"} · ${n0(b.km,1)} km into the drive`).addTo(m)}else{m.getCanvas().style.cursor="";pop.remove()}})});
    m.on("mouseout",()=>pop.remove());
    m.on("click",e=>{let b=null,bd=22*22;for(const q of pts){const p=m.project([q.x,q.y]),d=(p.x-e.point.x)**2+(p.y-e.point.y)**2;if(d<bd){bd=d;b=q}}if(b&&hooks.open)hooks.open(b.id)});
    draw()});
  return{set(routes,marks){pend={routes,marks};draw()},setHooks(h){hooks=h},resize(){m.resize()},focus(id){const b=new maplibregl.LngLatBounds();let any=false;pts.forEach(q=>{if(q.id===id){b.extend([q.x,q.y]);any=true}});lastMarks.forEach(k=>{if(k.id===id&&k.pos){b.extend([k.pos[1],k.pos[0]]);any=true}});if(any)m.fitBounds(b,{padding:70,maxZoom:16,duration:500})},mode(x){if(ready)m.setPaintProperty("rt","line-color",x==="v"?spdExpr():apExpr())},fit,destroy(){try{m.remove()}catch(e){}}}}
// the whole view: items are the server's timeline items (newest first); host is where to draw
function tlDays(host,items,o){
  items.forEach(v=>v._c=tlClass(v));tlPos(items);
  const rs=items.filter(v=>v._c),byDay={};
  // Sentry events during a park belong to that park: one row for the park, with the events counted in it (and listed on click), not a row for each
  let parks=rs.filter(v=>v._c==="parked").sort((a,b)=>a.t0-b.t0);
  rs.forEach(v=>{v._sent=null;v._in=null;v._rec=null;v._chg=null});
  // parks the dashcam timeline cut around a Sentry event are one stay: consecutive parks at one place with no drive or charge between them are joined (the first keeps the row)
  {const hard=rs.filter(v=>v._c==="drive"||v._c==="charge"),keep=[];let a=null;
    parks.forEach(b=>{const pa=a&&(a.p1||a.p0||a._pos),pb=b.p0||b.p1||b._pos,same=!pa||!pb||pa[0]==null||pb[0]==null||hav(pa[0],pa[1],pb[0],pb[1])<=150;
      if(a&&same&&b.t0-a.t1<=3600&&!hard.some(h=>h.t1>a.t1&&h.t0<b.t0)){a.t1=Math.max(a.t1,b.t1);if(b.end>a.end)a.end=b.end;if(b.ongoing)a.ongoing=true;b._in=a.id}
      else{keep.push(b);a=b}});parks=keep}
  // a charge during a park belongs to that park: one row for the stay (parked, charged, parked again) with its charges counted on the row's button;
  // a charge with no park beside it keeps its own row
  const PEND=(+cfg("teslacam.park_end_s")||21600);       // no footage for longer than this at one place: the car slept, the session is over
  {const chs=rs.filter(v=>v._c==="charge").sort((a,b)=>a.t0-b.t0),pp=k=>k.p0||k.p1||k._pos,cp=c=>c.p0||c.p1||c._pos,
     hop=(t0,t1)=>rs.some(d=>d._c==="drive"&&d.t0>=t0&&d.t1<=t1),   // a drive between them: the car left, so they are not one stay
     same=(k,c)=>{const a=pp(k),b=cp(c);return !a||!b||a[0]==null||b[0]==null||hav(a[0],a[1],b[0],b[1])<=300};
    chs.forEach(c=>{const at=parks.filter(k=>same(k,c)),before=at.filter(k=>k.t0<=c.t0+60&&k.t1>=c.t0-600&&!hop(k.t1-30,c.t0+30)).sort((a,b)=>b.t1-a.t1)[0],
        after=at.filter(k=>k!==before&&k.t0>=c.t0-60&&k.t0<=c.t1+600&&k.t1>=c.t1-60&&!hop(c.t1-30,k.t0+30)).sort((a,b)=>a.t0-b.t0)[0],host=before||after;
      if(!host)return;
      // a charge that runs on for hours past the footage (a night on the home charger) is counted on the park but does not stretch it: the evening's park and the morning's are two rows, with no black hours between them
      if(host.t0-c.t0<=PEND){host.t0=Math.min(host.t0,c.t0);if(c.start<host.start)host.start=c.start}
      if(c.t1-host.t1<=PEND){host.t1=Math.max(host.t1,c.t1);if(c.end>host.end)host.end=c.end}
      if(before&&after&&after.t0-host.t1<=PEND){host.t1=Math.max(host.t1,after.t1);if(after.end>host.end)host.end=after.end;after._in=host.id;parks=parks.filter(k=>k!==after)}
      (host._chg=host._chg||[]).push(c);c._in=host.id})}
  // an event belongs to the park its trigger fell in (it can start a few minutes before the park does: the car was still going into Park); the clock text of an item is local, so the trigger is put on the epoch through the item's own offset
  const trigAt=v=>{if(!v.trig)return v.t0;const off=v.t0-Date.parse(v.start+"Z")/1000;return Date.parse(v.trig+"Z")/1000+off};
  const inPark=(t,k)=>k.t0-60<=t&&t<=(k.ongoing?Infinity:k.t1+60);
  rs.forEach(v=>{if(v._c!=="sentry")return;const p=parks.find(k=>inPark(trigAt(v),k))||parks.find(k=>inPark(v.t0,k));if(p){(p._sent=p._sent||[]).push(v);v._in=p.id}});
  // an event with no park around it (Tessie knows nothing of that time) still gets no line of its own: events a half hour apart or less are listed under one parked row made from them
  {const loose=rs.filter(v=>v._c==="sentry"&&!v._in).sort((a,b)=>a.t0-b.t0);let g=null;
    // an event just before or after a park at the same place (no drive or charge between) is that park's: it joins the stay, it does not make a second row beside it
    const hard2=rs.filter(h=>h._c==="drive"||h._c==="charge"),nearPark=v=>{const pv=v._pos||v.p0;return parks.filter(k=>!k._syn&&k._c==="parked").map(k=>{const pk=k.p0||k.p1||k._pos,lo=v.t1<=k.t0?v.t1:k.t1,hi=v.t1<=k.t0?k.t0:v.t0,gap=Math.max(0,hi-lo);
        return{k,gap,ok:gap<=3600&&(!pv||!pk||pv[0]==null||pk[0]==null||hav(pv[0],pv[1],pk[0],pk[1])<=300)&&!(gap>0&&hard2.some(h=>h.t1>lo&&h.t0<hi))}}).filter(c=>c.ok).sort((x,y)=>x.gap-y.gap)[0]};
    loose.forEach(v=>{const np=nearPark(v);if(np){const k=np.k;(k._sent=k._sent||[]).push(v);v._in=k.id;if(v.t0<k.t0){k.t0=v.t0;k.start=v.start}if(v.t1>k.t1){k.t1=v.t1;if(v.end>k.end)k.end=v.end}return}
      if(g&&v.t0-g._last<=1800){g._sent.push(v);g._last=Math.max(g._last,v.t1);g.t1=g._last;g.end=v.end>g.end?v.end:g.end;v._in=g.id}
      else{g={id:"sp:"+v.id,kind:"parked",_c:"parked",_syn:true,src:null,start:v.start,end:v.end,t0:v.t0,t1:v.t1,_last:v.t1,p0:v.p0||null,p1:null,_pos:v._pos||v.p0||null,city:v.city,street:v.street,_sent:[v],lo:v.lo};rs.push(g);parks.push(g);v._in=g.id}});
    parks.sort((a,b)=>a.t0-b.t0)}
  // dashcam minutes that lie inside a park (the car woke for a Sentry event and recorded, nothing moved) are part of that park
  rs.forEach(v=>{if(v.kind!=="recording"&&v.kind!=="stopped")return;const p=parks.find(k=>k!==v&&k.kind==="parked"&&inPark(v.t0+30,k)&&inPark(v.t1-30,k));if(p){(p._rec=p._rec||[]).push(v);v._in=p.id}});
  parks.forEach(p=>{if(p._sent)p._sent.sort((a,b)=>a.t0-b.t0)});
  const dd=(a,b)=>Math.round((Date.parse(b+"T00:00:00Z")-Date.parse(a+"T00:00:00Z"))/864e5),plus=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*864e5).toISOString().slice(0,10);
  // an event that crosses midnight is listed on every day it touches (whole, with a note), and is one and the same tick on all of them; a park is listed on the day it began, and on a later day only when something happened in it that day (a Sentry event, a recording): the rest of a night at home or in a hotel is not a row
  rs.filter(v=>!v._in).forEach(v=>{v._d0=v.start.slice(0,10);v._d1=v._c==="sentry"||!v.end||v.end<v.start?v._d0:v.end.slice(0,10);for(let n=0;n<=Math.min(dd(v._d0,v._d1),400);n++){const d=plus(v._d0,n);if(v._c==="parked"&&d!==v._d0&&!(v._sent||[]).some(x=>String(x.trig||x.start).slice(0,10)===d)&&!(v._rec||[]).some(x=>String(x.start).slice(0,10)===d))continue;(byDay[d]=byDay[d]||[]).push(v)}});
  if(TLS.wide===undefined){try{TLS.wide=localStorage.getItem("tlWide")==="1"}catch(e){TLS.wide=false}}
  const allDays=Object.keys(byDay).filter(d=>!o.dayOk||o.dayOk(d)).sort().reverse(),role=o.role,places=o.places;
  // one day at a time: a picker (newest day first by default) with arrows to the earlier / later day
  const asc=allDays.slice().reverse();
  // the dates chosen in the bar over the page are the days listed: one day, or a range with its days one under the other in one list and on one map. A long range is drawn a block of days at a time (drives.range_days_shown, 31 by default), the end the list starts at first; "Show more days" adds the next block
  const rk=allDays.length?allDays[0]+"|"+allDays[allDays.length-1]:"";if(TLS.rk!==rk){TLS.rk=rk;TLS.more=0}
  const MAXD=Math.max(1,+cfg("drives.range_days_shown")||31)+(TLS.more||0),allSel=asc,cut=allSel.length>MAXD;
  const shownAsc=cut?(ORD.dayDesc?allSel.slice(-MAXD):allSel.slice(0,MAXD)):allSel;
  const days=ORD.dayDesc?shownAsc.slice().reverse():shownAsc,isRange=days.length>1,gk=isRange?"range":days[0];
  if(isRange){const seen=new Set();byDay.range=[];days.forEach(d=>byDay[d].forEach(v=>{if(!seen.has(v.id)){seen.add(v.id);byDay.range.push(v)}}))}
  const nItems=gk?byDay[gk].length:0;
  const key=(v,d)=>d>v._d0?"00:00:00":hms(v._c==="sentry"?(v.trig||v.start):v.start),rowsOf=d=>byDay[d].slice().sort((a,b)=>{const x=key(a,d),y=key(b,d);return(x<y?-1:x>y?1:a.t0-b.t0)*(ORD.rowDesc?-1:1)});
  const canTickV=v=>v._c==="drive"||!!v._pos;
  const isOn=v=>TLS.on[v.id]!==undefined?TLS.on[v.id]:(TLS.sel==="all"?canTickV(v):TLS.sel==="drives"&&v._c==="drive");        // a hand choice wins; else what the day starts with
  const place=v=>nameAt(places,v.p0)||nameAt(places,v.p1)||nameAt(places,v._pos);
  const tm=v=>clockHM(v.start)+" – "+(v.ongoing?"now":clockHM(v.end)),mins=v=>Math.max(1,Math.round(((v.ongoing?Math.max(v.t1,Date.now()/1000):v.t1)-v.t0)/60));
  // where things were: a saved place first; else what Tessie's own record of the drive says; else (Sentry) the city and street; a drive's ends are where the stopped spells next to it were
  const TS=(o.tess||[]).map(x=>({s:x.t0,e:x.t1||x.t0+x.min*60,frm:x.frm||"",to:x.to||""})).sort((a,b)=>a.s-b.s),WIN=20*60;       // UTC seconds
  const tOver=v=>{const s0=v.t0,e0=v.t1;let b=null,bo=0;for(const t of TS){const ov=Math.min(e0,t.e)-Math.max(s0,t.s);if(ov>bo){bo=ov;b=t}}return b};
  // a spot that is not a saved place, where the car has just charged: the charger's name, as the charge is stored (not the street address)
  const CH=(o.chg||[]).filter(c=>c.place&&c.lat!=null),CR=cfg("drives.charger_name_m")||300,CW=cfg("drives.charge_window_minutes")*60;
  const chNear=(c,p)=>p&&p[0]!=null&&hav(p[0],p[1],c.lat,c.lon)<=CR;
  // a charge has one drive that ends at it (the last one before) and one that leaves it (the first after); the others are named by where they really are
  const DRV=rs.filter(v=>v._c==="drive"),chTo=new Map(),chFr=new Map();
  CH.forEach(c=>{const a=DRV.filter(v=>v.t1>=c.t0-CW&&v.t1<=c.t0+300).sort((x,y)=>y.t1-x.t1)[0],b=DRV.filter(v=>v.t0>=c.t1-300&&v.t0<=c.t1+CW).sort((x,y)=>x.t0-y.t0)[0];if(a)chTo.set(c,a.id);if(b)chFr.set(c,b.id)});
  const chPick=(c,p)=>c&&(c.kind==="supercharger"||!nameAt(places,p))?c.place:"";       // a Supercharger's name always wins; another charger's only where no saved place covers the spot
  const chLeft=c=>{const id=chFr.get(c),d=id&&DRV.find(x=>x.id===id);return d?d.t0:1e18};
  const chStay=v=>{const p=v.p0||v.p1||v._pos;return chPick(CH.find(c=>c.t0<=v.t1+300&&c.t1>=v.t0-300&&v.t0<chLeft(c)&&chNear(c,p)),p)};
  const chEnd=v=>chPick(CH.find(c=>chTo.get(c)===v.id&&chNear(c,v.p1)),v.p1);
  const chStart=v=>chPick(CH.find(c=>chFr.get(c)===v.id&&chNear(c,v.p0)),v.p0);
  const stayAt=v=>{if(v._c==="parked"){const cn=chStay(v);if(cn)return cn}const n=nameAt(places,v.p0)||nameAt(places,v.p1)||nameAt(places,v._pos);if(n)return n;
    const cs=[v.city,v.street].filter(Boolean).join(" · ");if((v._c==="sentry"||v._syn)&&cs)return cs;
    const s0=v.t0,e0=v.t1,a=TS.filter(t=>t.to&&Math.abs(t.e-s0)<=WIN).sort((x,y)=>Math.abs(x.e-s0)-Math.abs(y.e-s0))[0];if(a)return a.to;
    const z=TS.filter(t=>t.frm&&Math.abs(t.s-e0)<=WIN).sort((x,y)=>Math.abs(x.s-e0)-Math.abs(y.s-e0))[0];return z?z.frm:cs};
  const chron=rs.slice().sort((a,b)=>a.t0-b.t0),stays=chron.filter(v=>v._c==="parked"||v._c==="sentry");
  const around=(v,end)=>{const t=end?v.t1:v.t0;let best=null,bd=WIN;const pv=end?v.p1:v.p0;for(const k of stays){const d=end?Math.abs(k.t0-t):Math.abs(k.t1-t),pk=end?k.p0:k.p1;if(pv&&pk&&pv[0]!=null&&pk[0]!=null&&hav(pv[0],pv[1],pk[0],pk[1])>500)continue;      // a stay somewhere else is not where this drive was
      if(d<bd){const n=stayAt(k);if(n){bd=d;best=n}}}return best||""};
  // a dashcam-only drive whose footage has only part of it (v.head / v.tail, app_drivelist.mark_partial): it is named from where the car set off (was going), not from the first (last) frame
  const partN=(v,k)=>v[k]&&v[k].p?nameAt(places,v[k].p):"",kmTx=m=>m>=950?n0(m/1000,1)+" km":n0(Math.round(m/50)*50)+" m";
  const partChip=v=>{if(!v.head&&!v.tail)return "";const a=v.head?"The video begins "+kmTx(v.head.m)+" from where the car was parked"+(partN(v,"head")?" ("+partN(v,"head")+")":"")+": the start of this drive was not recorded.":"",b=v.tail?"The video ends "+kmTx(v.tail.m)+" from where the car parked next"+(partN(v,"tail")?" ("+partN(v,"tail")+")":"")+": the end of this drive was not recorded.":"";
    return ` <span class="sub" title="${esc([a,b].filter(Boolean).join(" ")+" Tessie's record of the whole drive takes this row's place when it arrives.")}">${v.head&&v.tail?"start and end not recorded":v.head?"start not recorded":"end not recorded"}</span>`};
  const ends=v=>{const t=tOver(v);return[partN(v,"head")||chStart(v)||nameAt(places,v.p0)||(t&&t.frm)||around(v,false)||v.at0||"Unknown",partN(v,"tail")||chEnd(v)||nameAt(places,v.p1)||(t&&t.to)||around(v,true)||v.at1||"Unknown"]};      // at0 / at1: the suburb, for a drive only the dashcam saw
  // a parked row says what the spot is: where a charge happened during the park, the charge ("Supercharger" / "Charger", opens the charging session); a saved place (opens it); else a button to save the spot.
  // Being parked at a charger is not a charge, so a charger's listing is never offered from position alone
  const CA=(o.chg||[]).filter(c=>c.t0!=null);
  const near=(list,p,f)=>{let b=null,bd=1e9;for(const x of list){if(x.lat==null||Math.abs(x.lat-p[0])>.003)continue;const d=hav(p[0],p[1],x.lat,x.lon);if(d<=f(x)&&d<=bd){bd=d;b=x}}return b};
  const chAttr=v=>{const cl=(v._chg||[]).slice().sort((a,b)=>a.t0-b.t0);return cl.length?` data-go="#/charge/${encodeURIComponent(cl[0].id)}"${cl.length>1?` data-cs="${esc(JSON.stringify({ids:cl.map(c=>c.id),label:"this park"}))}"`:""} style="cursor:pointer"`:""};       // the ⚡ of a stay opens its charge
  const placeBtn=v=>{if(v._c!=="parked"||(v.kind==="drive"&&!v._chg)||!o.sc)return "";       // a re-park (a tiny drive shown as a park) gets no place button
    const p=v.p0||v.p1||v._pos;if(!p||p[0]==null)return "";
    const cl=(v._chg||[]).slice().sort((a,b)=>a.t0-b.t0),sv=near(places,p,x=>Math.max(x.radius||100,60));
    // the charges of this stay (Tessie's sessions): one opens it; several open the first, with arrows on the charge page to go through them
    const ch1=cl.length?null:CA.find(c=>c.t0<=v.t1+300&&(c.t1||c.t0)>=v.t0-300&&v.t0<chLeft(c)&&(c.lat!=null?chNear(c,p):c.t0<=v.t1&&(c.t1||c.t0)>=v.t0));
    const chB=cl.length?`<button class="btn sm" data-go="#/charge/${encodeURIComponent(cl[0].id)}"${cl.length>1?` data-cs="${esc(JSON.stringify({ids:cl.map(c=>c.id),label:"this park"}))}"`:""} title="${esc(cl.length>1?cl.length+" charges here, "+n0(cl.reduce((a,c)=>a+(c.kwh||0),0),1)+" kWh: the first opens, arrows go through them":(cl[0].place||"Charge")+" · +"+n0(cl[0].kwh,1)+" kWh")}">${cl.length>1?"Charges":"Charge"}</button>`
      :ch1?`<button class="btn sm" data-go="#/charge/${encodeURIComponent(ch1.id)}" title="${esc((ch1.place||"Charge")+" · +"+n0(ch1.kwh,1)+" kWh")}">Charge</button>`:"";
    const c0=cl[0]||ch1,cb=c0&&/^[sc]:/.test(c0.pkey||"")?chargeBtn(c0):"";       // the charger the stay charged at opens like a charge row's: Supercharger / Charger, then the session
    return chB+cb+(sv?`<button class="btn sm" data-pl="${esc(sv.key)}" title="${esc(sv.name)}">Saved</button>`:chB?"":`<button class="btn sm" data-save="${esc(JSON.stringify({name:stayAt(v)||"",lat:+p[0].toFixed(6),lon:+p[1].toFixed(6),radius_m:150}))}" title="Save this spot as a place">Save</button>`)};
  // a charge row names what kind of place it is and opens it: a Supercharger or other charger's listing, or the saved place (the charge itself opens with Open)
  const chargeBtn=v=>{const k=v.pkey||"";if(!k||k[0]==="@")return "";const t=k.startsWith("s:")?"Supercharger":k.startsWith("c:")?"Charger":k.startsWith("p:")?"Saved":"";
    return t?`<button class="btn sm" data-go="#/place/${encodeURIComponent(k)}" title="${esc(v.place||"")}">${t}</button>`:""};
  const ico=c=>c==="drive"?"":c==="charge"?"⚡":c==="parked"?"🅿️":c==="sentry"?'<i class="hal" title="Sentry"></i>':"🎬";
  const wideCells=v=>{const c=v._c,cell=t=>`<span class="td xw">${t}</span>`,dash="";
    if(c==="drive")return cell(n0(v.km,1)+" km")+cell(v.kwh!=null?n0(v.kwh,1)+" kWh":dash)+cell(v.km&&(v.whkm||v.kwh)?EF(v.whkm||v.kwh*1000/v.km)+" "+EFU():dash)+cell(v.b0!=null?n0(v.b0)+"→"+n0(v.b1)+"%":dash)+cell(v.km&&v.ap!=null?n0(100*v.ap/v.km)+"%":dash)+cell(v.vmax!=null?n0(v.vmax)+" km/h":dash);
    if(c==="charge")return cell(dash)+cell("+"+n0(v.kwh,1)+" kWh")+cell(dash)+cell(v.b0!=null?n0(v.b0)+"→"+n0(v.b1)+"%":dash)+cell(dash)+cell(dash);
    return cell(dash).repeat(6)};
  // a park that runs over several days is one park, shown on each day as that day's part of it: 9:22–23:59 on the first, 00:00–23:59 (24 h) on the ones between, 00:00 to the end on the last
  const slice=(v,d)=>{if(v._c!=="parked"||!(v._d1>v._d0))return null;const f=d===v._d0,l=d===v._d1,mn=t=>(+t.slice(11,13))*60+(+t.slice(14,16)),a=f?mn(v.start):0,e=l&&v.end?mn(v.end):1440;return{when:(f?clockHM(v.start):"00:00")+" – "+(l?(v.ongoing?"now":clockHM(v.end)):"23:59"),min:Math.max(1,e-a),sent:(v._sent||[]).filter(x=>String(x.trig||x.start).slice(0,10)===d),rec:(v._rec||[]).filter(x=>String(x.start).slice(0,10)===d)}};
  // a drive whose footage has minutes with no telemetry read yet: one button reads them from the TeslaCam drive that holds them (only drives: a park needs none)
  const missBtn=v=>{const m=v.tmiss,up=window.ROOTS,on=(m.held||[]).filter(r=>!up||up[r]);
    const t=on.length?`Reads the speed, position and steering of the ${m.min} minute${m.min>1?"s":""} of this drive's video that have none yet`:m.held&&m.held.length?m.held.map(drName).join(", ")+" not connected":"The video is no longer on a drive";
    return `<button class="btn sm" data-miss="${esc(v.id)}" ${on.length?"":"disabled"} title="${esc(t)}">Missing telemetry</button>`};
  // a drive that was put in Park for a moment on the way (a pick-up, a drop-off, a gate) is one drive: the stops are listed on it
  const stopChip=v=>{const st=v.stops||[],hm=t=>new Date((t+(v.lo||0))*1000).toISOString().slice(11,16),gp=s=>s<30?"a moment":s<90?Math.round(s)+" s":Math.round(s/60)+" min";
    return ` <span class="sub" title="${esc(st.map(x=>"In Park for "+gp(x.secs)+" at "+hm(x.t)+(x.at?" · "+x.at:"")).join("\n"))}">${st.length} stop${st.length>1?"s":""}</span>`};
  // between two rows whose clocks differ (the first ends on one clock, the next begins on another) a dashed line says so
  const rowsHtml=d=>{const rs2=rowsOf(d);return rs2.map((v,i)=>{const p=rs2[i-1],a=ORD.rowDesc?v:p,b=ORD.rowDesc?p:v,mk=p&&a.lo1!=null&&b.lo!=null&&a.lo1!==b.lo?`<div class="clkchg" title="The local clock changes here">${clkSvg}<span>${zlab(a.lo1)} → ${zlab(b.lo)} (${clkDiff(a.lo1,b.lo)})</span></div>`:"";return mk+row(v,d)}).join("")};
  const row=(v,d)=>{const sl=slice(v,d),rcs=sl?sl.rec:(v._rec||[]),sns=sl?sl.sent:(v._sent||[]),c=v._c,id=esc(v.id),canTick=c==="drive"||!!v._pos,chk=c==="rec"?"<span></span>":`<label class="ck"><input type="checkbox" data-id="${id}" ${isOn(v)?"checked":""} ${canTick?"":"disabled"} title="${canTick?"Show on the map":"No position known"}"></label>`;
    const when=c==="sentry"?hms(v.trig||v.start).slice(0,5):sl?sl.when:tm(v),e2=c==="drive"?ends(v):null;
    const crossed=c==="drive"&&v.lo!=null&&v.lo1!=null&&v.lo1!==v.lo?` <span class="sub clkc" title="The clock changed during this drive: ${zlab(v.lo)} to ${zlab(v.lo1)}. The start is on ${zlab(v.lo)}, the end on ${zlab(v.lo1)}.">${clkSvg} ${zlab(v.lo)} → ${zlab(v.lo1)}</span>`:"";
    const foot=v.cam&&v.cam.length?` <span class="sub" title="Dashcam footage covers ${Math.round(v.cov*100)}% of this drive">🎬${v.cov<0.9?" "+Math.round(v.cov*100)+"%":""}</span>`:"",only=v.src==="cam"?' <span class="sub" title="The dashcam saw this drive; Tessie has no record of it (yet)">dashcam only</span>':"";
    const where=c==="drive"?`${esc(e2[0])} <span class="ar">→</span> ${esc(e2[1])}${crossed}${v.short?' <span class="sub" title="The car moved less than 200 m before going into Park again">short move</span>':""}${v.stops&&v.stops.length?stopChip(v):""}${foot}${only}${partChip(v)}`:c==="charge"?`${esc(v.place||"Charge")} <span class="sub">+${n0(v.kwh,1)} kWh · ${n0(v.b0)}→${n0(v.b1)}%</span>`:c==="rec"?`Recording · ${v.n} clip${v.n>1?"s":""} <span class="sub">telemetry not read yet${v.held&&!recRole(v)?(v.held.length?" · "+v.held.map(drName).join(", ")+" not connected":" · video no longer on a drive"):""}</span>`:esc(stayAt(v)||v.at||"Unknown location")+(v.pest&&stayAt(v)?" (estimated)":"")+(rcs.length?` <span class="sub" title="The dashcam recorded ${rcs.length} minute${rcs.length>1?"s":""} while the car was parked here">🎬 ${rcs.length} min</span>`:"")+(sns.length?` <span class="pill sn" data-sn="${id}" role="button" tabindex="0" title="Sentry events during this park: click to list">${sns.length} Sentry ▾</span>`:"");
    const go=o.go?o.go(v,d):c==="drive"?`#/teslacam/${role}/${encodeURIComponent(v.id)}`:c==="sentry"?`#/teslacam/${role}/sentry-${encodeURIComponent(v.ev)}`:c==="rec"?`#/teslacam/${role}/${encodeURIComponent(v.id)}`:"";
    return `<div class="tr ${c}" data-id="${id}">${chk}<span class="tm">${when}</span><span class="ti"${c==="parked"&&(v._chg||[]).length?' title="Parked and charged: opens the charge"'+chAttr(v):""}>${c==="parked"&&(v._chg||[]).length?"⚡":ico(c)}</span><span class="tw">${where}</span><span class="td">${dur(sl?sl.min:mins(v))}</span>${TLS.wide?wideCells(v):""}<span class="to">${c==="charge"?`<button class="btn sm" data-go="#/charge/${encodeURIComponent(v.id)}" title="Open the charging session">Charge</button>`+chargeBtn(v):placeBtn(v)}${c==="drive"&&v.tmiss?missBtn(v):""}${c==="rec"?(recRole(v)?`<button class="btn sm" data-rd="${esc(v.id)}" data-rdr="${recRole(v)}" title="Reads the speed, position and steering of this recording from the dashcam drive, so it shows as a drive or a stop">Read telemetry</button>`:""):go&&c!=="charge"&&!(c==="parked"&&(v._chg||[]).length)?`<button class="btn sm" data-go="${go}">Open ▸</button>`:""}</span></div>`+(sns.length?`<div class="sentl" data-for="${id}" hidden>${sns.map(s=>`<div class="tr sb"><span></span><span class="tm">${esc(hms(s.trig||s.start).slice(0,5))}</span><span class="ti"><i class="hal" title="Sentry"></i></span><span class="tw">${esc(s.reason?reason(s.reason):"Sentry event")}</span><span class="td">${n0(s.n)} min</span>${TLS.wide?'<span class="td xw"></span>'.repeat(6):""}<span class="to"><button class="btn sm" data-go="#/teslacam/${role}/sentry-${encodeURIComponent(s.ev)}">Open ▸</button></span></div>`).join("")}</div>`:"")};
  host.innerHTML=days.length?`<div class="bar" style="margin:0 0 4px"><button class="chip ${TLS.mode==="v"?"on":""}" data-tm="v">Speed</button><button class="chip ${TLS.mode==="ap"?"on":""}" data-tm="ap">Autopilot / FSD</button><span class="sub" id="tlleg"></span><span class="sub" style="margin-left:auto;cursor:help" title="Tick a row to show it on the map. Click a drive to open it, a Sentry event to watch it. Hover a route for the moment under the pointer; click it to open the drive. Short drives under the re-park limits count as parked. An event that runs past midnight is shown whole on both days, and ticking it ticks it on both. Click a row to find it on the map; Open shows a drive or Sentry event in full.">ⓘ how this works</span></div>`
    +`<div class="dpick"><small>${nItems} item${nItems>1?"s":""}${cut?" · "+(ORD.dayDesc?"newest ":"first ")+MAXD+" of "+allSel.length+" days shown":""}</small><button class="chip ico ${TLS.wide?"on":""}" data-so="wide" aria-label="${TLS.wide?"Narrow table":"Wide table"}" title="${TLS.wide?"Narrow table":"Wide table: full width with distance, energy, efficiency, battery, self-driving, top speed"}" style="margin-left:auto">${TLS.wide?`<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6h-4V2M2 10h4v4M10 6l4.5-4.5M6 10l-4.5 4.5"/></svg>`:`<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2h4v4M6 14H2v-4M14 2L9.5 6.5M2 14l4.5-4.5"/></svg>`}</button></div><div class="tday ${TLS.wide?"wide":""}" data-day="${gk}"><div class="tl2"><div class="tr trh"><span class="ck"><button class="cyc" data-cyc="${gk}" data-s="none" aria-label="Choose rows to show on the map" title="Click: tick the drives. Again: tick everything. Again: tick nothing."></button></span><span>Time</span><span></span><span>Where</span><span class="td">Duration</span>${TLS.wide?'<span class="td xw">Distance</span><span class="td xw">Energy</span><span class="td xw">Efficiency</span><span class="td xw">Battery</span><span class="td xw">Self-driving</span><span class="td xw">Top speed</span>':""}<span></span></div>${days.map(d=>(isRange?`<div class="dhd">${esc(dayName(d))}<small>${byDay[d].length} item${byDay[d].length>1?"s":""}</small></div>`:"")+rowsHtml(d)).join("")}</div><div class="tmap"></div></div>`+(cut?`<div class="bar" style="margin:10px 0"><button class="btn" id="tlmore">Show ${Math.min(31,allSel.length-MAXD)} more days</button><span class="sub">${MAXD} of ${allSel.length} days in the range are shown</span></div>`:"")
    :'<div class="empty">Nothing here for these dates.</div>';
  if(!days.length)return;
  if($("#tlmore",host))$("#tlmore",host).onclick=()=>{TLS.more=(TLS.more||0)+31;o.redraw&&o.redraw()};
  const leg=()=>{$("#tlleg").innerHTML=TLS.mode==="v"?spdLegend():apLegend()};leg();
  const maps={};
  const dayItems=d=>byDay[d];
  const populate=async d=>{const mp=maps[d];if(!mp)return;const tok=mp.tok=(mp.tok||0)+1,on=dayItems(d).filter(v=>isOn(v)&&(v._c==="drive"||v._pos));
    const rt=(await Promise.all(on.filter(v=>v._c==="drive").map(async v=>{const r=await tlRoute(role,v.id,v);return r?{id:v.id,S:r.S,start:r.start,u0:r.u0,lo:r.lo}:null}))).filter(Boolean);
    if(mp.tok!==tok||!maps[d])return;
    mp.m.set(rt,on.filter(v=>v._c!=="drive").map(v=>({id:v.id,type:v._c,pos:v._pos,title:v._c==="sentry"?"Sentry · "+reason(v.reason)+" · "+hms(v.trig||v.start):v._c==="charge"?"Charge · "+(v.place||"")+" · "+tm(v):"Parked "+tm(v)})))};
  const build=d=>{if(maps[d])return;if(!window.maplibregl)return;
    const dark=matchMedia("(prefers-color-scheme: dark)").matches,key=role+"|"+d+(d==="range"?days[days.length-1]+days[0]:""),hk={open:id=>{const v=rs.find(x=>x.id===id),g=o.go&&v?o.go(v):"";location.hash=g||"#/teslacam/"+role+"/"+encodeURIComponent(id)},pick:id=>{const c=$(`input[data-id="${CSS.escape(id)}"]`,host);if(c)c.scrollIntoView({block:"center"})}};
    const slot=$(`.tday[data-day="${d}"] .tmap`,host),reuse=TLMAPS[key];
    if(reuse&&reuse.dark===dark){slot.replaceWith(reuse.el);reuse.m.setHooks(hk);reuse.m.mode(TLS.mode);reuse.m.resize();maps[d]={m:reuse.m,el:reuse.el};populate(d);return}
    if(reuse){reuse.m.destroy();delete TLMAPS[key];const i=TLORDER.indexOf(key);if(i>=0)TLORDER.splice(i,1)}
    while(TLORDER.length>=6){const old=TLORDER.shift();if(TLMAPS[old]){TLMAPS[old].m.destroy();delete TLMAPS[old]}}
    const m=dayMap(slot,role,hk);TLMAPS[key]=maps[d]={m,el:slot,dark};TLORDER.push(key);populate(d)};
  const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)build(e.target.parentNode.dataset.day)}),{rootMargin:"300px"});
  $$(".tmap",host).forEach(e=>io.observe(e));
  const setOn=(ids,val)=>{const ds=new Set();ids.forEach(id=>{TLS.on[id]=val;$$(`input[data-id="${CSS.escape(id)}"]`,host).forEach(x=>{if(!x.disabled)x.checked=val;ds.add(x.closest(".tday").dataset.day)})});ds.forEach(populate);syncAll()};
  $$("input[data-id]",host).forEach(c=>c.onchange=()=>setOn([c.dataset.id],c.checked));
  const onRoute=e=>{const v0=rs.find(x=>x.id===e.detail);if(!v0||!isOn(v0))return;new Set($$(`input[data-id="${CSS.escape(e.detail)}"]`,host).map(x=>x.closest(".tday").dataset.day)).forEach(populate)};addEventListener("tlroute",onRoute);
  // the day's list and map are as tall as what is left of the window below them
  // measured against the scrolling area (main), not the window: where the day starts in it, whatever is above it (a banner, the filters), so the map ends at the bottom of the window with no scrolling;
  // measured again when the window is resized and when something above changes
  const fitH=()=>{const e=$(".tday",host);if(!e)return;const top=e.getBoundingClientRect().top-main.getBoundingClientRect().top+main.scrollTop;e.style.setProperty("--tdh",Math.max(380,Math.floor(main.clientHeight-top-34))+"px")};fitH();addEventListener("resize",fitH);
  let fitQ=0;const fitMo=new MutationObserver(()=>{cancelAnimationFrame(fitQ);fitQ=requestAnimationFrame(fitH)});fitMo.observe(main,{childList:true,subtree:true});
  $$("[data-so]",host).forEach(b=>{b.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();b.click()}};b.onclick=()=>{if(b.dataset.so==="wide"){TLS.wide=!TLS.wide;try{localStorage.setItem("tlWide",TLS.wide?"1":"")}catch(e){}}o.redraw&&o.redraw()}});
  // one control above the tick column cycles a day: the drives, then everything, then nothing (ticking rows by hand works too)
  const dayBoxes=d=>$$(`.tday[data-day="${d}"] input[data-id]:not(:disabled)`,host),isDrv=x=>{const v=rs.find(y=>y.id===x.dataset.id);return !!v&&v._c==="drive"};
  const cycState=d=>{const bx=dayBoxes(d),on=bx.filter(x=>x.checked);if(!on.length)return "none";if(on.length===bx.length)return "all";const dr=bx.filter(isDrv);return dr.length&&on.length===dr.length&&on.every(isDrv)?"drives":"mix"};
  const CYT={none:"Nothing ticked. Click to tick the drives.",drives:"Drives ticked. Click to tick everything.",all:"Everything ticked. Click to tick nothing.",mix:"Some rows ticked. Click to tick the drives."};
  const syncAll=()=>$$("[data-cyc]",host).forEach(b=>{const st=cycState(b.dataset.cyc);b.dataset.s=st;b.title=CYT[st];b.setAttribute("aria-label",CYT[st])});syncAll();
  $$("[data-cyc]",host).forEach(b=>b.onclick=e=>{e.stopPropagation();const d=b.dataset.cyc,bx=dayBoxes(d),dr=bx.filter(isDrv),st=cycState(d),nx=st==="all"?"none":st==="drives"?"all":(dr.length&&dr.length<bx.length?"drives":"all");
    TLS.sel=nx;TLS.on={};                                  // the choice is for every day, now and as you move between days; hand choices start again
    $$("input[data-id]:not(:disabled)",host).forEach(x=>{const v=rs.find(y=>y.id===x.dataset.id);x.checked=!!v&&isOn(v)});
    $$(".tday",host).forEach(t=>populate(t.dataset.day));syncAll()})
  $$("[data-tm]",host).forEach(b=>b.onclick=()=>{TLS.mode=b.dataset.tm;$$("[data-tm]",host).forEach(x=>x.classList.toggle("on",x===b));leg();Object.values(maps).forEach(x=>x.m.mode(TLS.mode))});
  $$("[data-go]",host).forEach(b=>b.onclick=e=>{e.stopPropagation();try{if(b.dataset.cs)sessionStorage.setItem("chargeSet",b.dataset.cs);else sessionStorage.removeItem("chargeSet")}catch(_){}location.hash=b.dataset.go});
  $$("[data-miss]",host).forEach(b=>b.onclick=e=>{e.stopPropagation();const v=rs.find(x=>x.id===b.dataset.miss);if(v)tlMiss(b,v)});
  $$("[data-rd]",host).forEach(b=>b.onclick=e=>{e.stopPropagation();tlRead(b,b.dataset.rdr||role,b.dataset.rd)});
  $$("[data-pl]",host).forEach(b=>b.onclick=e=>{e.stopPropagation();try{sessionStorage.removeItem("placePrefill")}catch(_){}location.hash="#/place/"+encodeURIComponent(b.dataset.pl)});
  $$("[data-save]",host).forEach(b=>b.onclick=e=>{e.stopPropagation();try{sessionStorage.setItem("placePrefill",b.dataset.save)}catch(_){}location.hash="#/place/"+encodeURIComponent("@new")});
  $$("[data-sn]",host).forEach(b=>{const t=e=>{e.stopPropagation();const x=$(`.sentl[data-for="${CSS.escape(b.dataset.sn)}"]`,host);if(x){x.hidden=!x.hidden;b.textContent=b.textContent.replace(/[▾▴]/,x.hidden?"▾":"▴");b.setAttribute("aria-expanded",x.hidden?"false":"true")}};b.onclick=t;b.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();t(e)}}});
  // clicking a row ticks it and brings it up on the map
  $$(".tr[data-id]",host).forEach(r=>r.onclick=async e=>{if(e.target.closest("input,button,a,label"))return;const v=rs.find(x=>x.id===r.dataset.id);if(!v||!(v._c==="drive"||v._pos))return;
    $$(".tr.sel",host).forEach(x=>x.classList.remove("sel"));r.classList.add("sel");const c=$("input[data-id]",r);if(c&&!c.checked){c.checked=true;TLS.on[v.id]=true;syncAll()}
    const dd=r.closest(".tday").dataset.day;await populate(dd);const mp=maps[dd];if(mp)mp.m.focus(v.id)});
  return()=>{removeEventListener("tlroute",onRoute);removeEventListener("resize",fitH);fitMo.disconnect();cancelAnimationFrame(fitQ);io.disconnect();Object.values(maps).forEach(x=>{if(x.el&&x.el.parentNode)x.el.parentNode.removeChild(x.el)})}}

function routeSvg(pts,w=64,h=40){if(!pts||pts.length<2)return "";const la=pts.map(p=>p[0]),lo=pts.map(p=>p[1]),a=Math.min(...la),b=Math.max(...la),c=Math.min(...lo),d=Math.max(...lo),k=Math.cos((a+b)/2*Math.PI/180),sx=(d-c)*k||1e-6,sy=(b-a)||1e-6,s=Math.min((w-6)/sx,(h-6)/sy),ox=(w-sx*s)/2,oy=(h-sy*s)/2;
  return `<svg class="rt" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" points="${pts.map(p=>((p[1]-c)*k*s+ox).toFixed(1)+","+(h-((p[0]-a)*s+oy)).toFixed(1)).join(" ")}"/></svg>`}

// ---------- Drives: one list from every source. Tessie's drives are the rows; the dashcam's attach by time; with no Tessie the dashcam alone makes it (lib/app_drivelist.py)
let DLP={r:{p:"all"},q:"",src:"all"};
// ---------- Tessie sync: the app runs sync_drives_all.sh itself (Tessie's drives, their detail, the drive pages) and shows how far it has got
let TSPOLL=null,TSWATCH=null;const TSHTML={};
// what a sync step is called on screen (the scripts' own step names are for the log, not for the page)
const STEPW=n=>/^Tessie drives/i.test(n)?"Fetching your drives from Tessie":/telemetry backfill/i.test(n)?"Fetching the path of each drive":/summary pages/i.test(n)?"Building the drive pages":/Battery health/i.test(n)?"Updating battery health":/Firmware alerts/i.test(n)?"Checking firmware alerts":/software and FSD/i.test(n)?"Checking the car's software version":n;

// Charges: write the costs Tessie does not hold yet to Tessie (a Home charge's cost, a public charge's invoice share), with progress
const CST={run:false,since:0,tail:[],done:null,t:0};
async function sendCosts(host,n){
  if(!host)return;clearTimeout(CST.t);
  const paint=()=>{if(!document.body.contains(host))return;
    if(CST.run){host.innerHTML=`<div class="card ixb"><div style="flex:1;min-width:0"><b>Sending costs to Tessie…</b><div class="sub">${esc(CST.tail.slice(-1)[0]||"")}</div></div><button class="btn" id="csx">Stop</button></div>`;$("#csx",host).onclick=()=>fetch("/api/charges/send-costs/stop",{method:"POST"});return}
    let h="";
    if(CST.done)h+=`<div class="sub" style="margin-bottom:8px">${CST.done.rc===0?esc(CST.done.msg):`<b style="color:var(--bad)">${esc(CST.done.msg||"Sending stopped (exit "+CST.done.rc+").")}</b>`}</div>`;
    if(n)h+=`<div class="bar"><button class="btn" id="csg">Send ${n===1?"1 cost":n+" costs"} to Tessie</button><span class="sub">${n===1?"1 charge has":n+" charges have"} a cost Tessie does not hold.</span></div>`;
    host.innerHTML=h;const g=$("#csg",host);
    if(g)g.onclick=async()=>{g.disabled=true;let r;try{r=await (await fetch("/api/charges/send-costs",{method:"POST"})).json()}catch(e){r={ok:false,error:"Could not reach the app."}}
      if(r.ok===false){CST.done={rc:1,msg:r.error};paint();return}CST.run=true;CST.since=0;CST.tail=[];CST.done=null;paint();poll()}};
  const poll=async()=>{let j;try{j=await (await fetch("/api/charges/send-costs?since="+CST.since)).json()}catch(e){return}
    CST.since=j.n;CST.tail.push(...(j.lines||[]));
    if(j.running){CST.run=true;paint();CST.t=setTimeout(poll,1500);return}
    if(CST.run){CST.run=false;const m=CST.tail.map(l=>l.match(/Done: (\d+) pushed successfully, (\d+) failed/)).filter(Boolean).pop();
      CST.done={rc:j.rc,msg:j.rc===0?(m?m[1]+" sent to Tessie"+(m[2]!=="0"?", "+m[2]+" failed":"")+".":"Done."):"Sending stopped (exit "+j.rc+")."};bust();route();return}
    paint()};
  paint();poll()}
async function tessieSync(host,o){
  o=o||{};clearTimeout(TSPOLL);const alive=()=>document.body.contains(host),hk=(o.kind||"drives")+"|"+(o.always?1:0);
  if(!host.innerHTML&&TSHTML[hk])host.innerHTML=TSHTML[hk];
  const K=o.kind==="charges"?"?kind=charges":"";let info;try{info=await (await fetch("/api/tessie"+K)).json()}catch(e){host.innerHTML="";return}
  const m=o.missing||{},n=m.cam_only||0,np=m.no_page||0,pl=(k,a,b)=>k+(k===1?a:b);
  const what=o.what||[n?pl(n," drive the dashcam saw is not in Tessie yet"," drives the dashcam saw are not in Tessie yet"):"",np?pl(np," drive has no path from Tessie yet"," drives have no path from Tessie yet"):""].filter(Boolean).join("; ");
  const cap=t=>t.charAt(0).toUpperCase()+t.slice(1);
  let since=0,tail=[],was=false,err="",step=0,stepName="",pct=null;const STEPS=o.steps||6;
  const barW=()=>step?Math.min(100,Math.round(100*((Math.min(step,STEPS)-1)+(pct==null?.35:pct/100))/STEPS)):null;
  const stepHead=()=>step?"Step "+Math.min(step,STEPS)+" of "+STEPS+": "+stepName+(pct!=null?" · "+pct+"%":""):"Syncing from Tessie…";
  const setH=h=>{TSHTML[hk]=h;if(host.innerHTML!==h)host.innerHTML=h};
  const paint=j=>{
    if(!alive())return;
    const run=!!(j&&j.running);
    if(!info.configured){setH(what?`<div class="card"><b>${esc(cap(what))}.</b><div class="sub" style="margin-top:6px">Tessie is not set up in this app, so only the dashcam can fill them in. Put your Tessie access token and VIN in config.json (<code>tessie.access_token</code>, <code>tessie.vin</code>) and the app will fetch them itself.</div></div>`:"");return}
    if(run){setH(`<div class="card ixb"><div style="flex:1;min-width:0"><b id="tsh">${esc(stepHead())}</b>${pbar(barW())}</div><button class="btn" id="tsx">Stop</button></div>`);
      $("#tsx",host).onclick=async()=>{await fetch("/api/tessie/sync/stop"+K,{method:"POST"});poll()};return}
    let h="";
    if(err)h+=`<div class="card"><b style="color:var(--bad)">${esc(err)}</b></div>`;
    else if(j&&j.ended&&j.rc!==0)h+=`<div class="card"><b style="color:var(--bad)">The Tessie sync stopped (exit ${j.rc}).</b><details class="sub" style="margin-top:6px"><summary>Details</summary><pre class="out" style="max-height:200px;overflow:auto">${esc(tail.slice(-14).join("\n"))}</pre></details></div>`;
    else if(j&&j.ended&&was)h+=`<div class="sub" style="margin-bottom:8px">Synced from Tessie.</div>`;
    if(what&&o.tried)h+=`<div class="sub">Synced from Tessie: it has no detailed record for this drive${o.triedNote?" ("+esc(o.triedNote)+")":""}.</div>`;
    else if(what)h+=`<div class="bar"><button class="btn" id="tsg">Sync Tessie</button><span class="sub"><b>${esc(cap(what))}.</b> ${esc(o.note||(info.auto_minutes>0&&n?"The app fetches them from Tessie by itself in the next minutes (Tessie can take a while to record a drive); Sync Tessie asks now.":"Sync Tessie fetches them."))}</span></div>`;
    else if(o.always&&info.synced_at&&Date.now()/1000-info.synced_at<(info.fresh_minutes||60)*60)h+=`<div class="sub">Tessie synced ${Math.max(1,Math.round((Date.now()/1000-info.synced_at)/60))} min ago</div>`;
    else if(o.always)h+=`<div class="bar"><button class="btn" id="tsg">Sync Tessie</button><span class="sub">${esc(o.always_note||"Fetches new drives and their detail and pages from Tessie.")}${m.tried_cam?" "+pl(m.tried_cam," drive stays as the dashcam saw it: Tessie has no record of it."," drives stay as the dashcam saw them: Tessie has no record of them."):""}${m.tried_no_page?" "+pl(m.tried_no_page," drive has no route: Tessie has the drive but gave no route for it."," drives have no route: Tessie has the drives but gave no route for them."):""}</span></div>`;
    setH(h);const g=$("#tsg",host);
    if(g)g.onclick=async()=>{g.disabled=true;err="";tail=[];since=0;step=0;stepName="";pct=null;was=true;
      let r;try{r=await (await fetch("/api/tessie/sync"+K,{method:"POST"})).json()}catch(e){r={ok:false,error:"Could not reach the app."}}
      if(r.ok===false){err=r.error||"Could not start the sync.";was=false;paint(null);return}paint({running:true});poll()}};
  const poll=async()=>{
    clearTimeout(TSPOLL);let j;try{j=await (await fetch("/api/tessie-sync?since="+since+(K?"&kind=charges":""))).json()}catch(e){return}
    if(!alive())return;
    if(j.lines&&j.lines.length){tail=tail.concat(j.lines).slice(-80);
      j.lines.forEach(x=>{if(x.startsWith("==> ")){const nm=x.slice(4).replace(/\s*\(.*\)\s*$/,"");if(/^Done/.test(nm)){pct=100;return}step++;stepName=STEPW(nm);pct=null}else{const q=x.match(/(\d{1,3})%/);if(q)pct=+q[1]}});
}
    since=j.n;if(j.running)was=true;
    if(j.running){if(!$("#tsh",host))paint(j);else{$("#tsh",host).textContent=stepHead();setPbar(host,barW());TSHTML[hk]=host.innerHTML}TSPOLL=setTimeout(poll,1500);return}
    if(was&&j.rc===0){try{info=await (await fetch("/api/tessie"+K)).json()}catch(e){}if(!(info.synced_at>Date.now()/1000-300))info.synced_at=Date.now()/1000}      // it has just synced: say so, never offer the button again
    if(was&&j.rc===0&&o.after){was=false;o.after();return}
    paint(j);was=false};
  if(info.running){paint({running:true});poll()}else paint(null);
  // a sync the app starts by itself while this page is open (lib/tessie_auto.py: on a schedule, or because the dashcam has drives Tessie has not given): it is shown as it runs, and
  // when it ends the page takes what it brought. Looked for every 15 s (a few bytes); a sync already shown running is poll()'s.
  const watch=()=>{clearTimeout(TSWATCH);TSWATCH=setTimeout(async()=>{if(!alive())return;if($("#tsx",host)){watch();return}
    let i;try{i=await (await fetch("/api/tessie"+K)).json()}catch(e){watch();return}
    if(!alive())return;
    if(i.running){was=true;paint({running:true});poll()}
    else if(i.synced_at&&i.synced_at!==info.synced_at){info=i;if(o.after){o.after();return}paint(null)}
    watch()},15000)};
  watch();
}
let DLPOLL=0;
function drivelistPoll(cur){clearTimeout(DLPOLL);DLPOLL=setTimeout(async()=>{if(!["#/drives","#/driveslist"].includes(location.hash))return;let j;try{j=await tcGet("drivelist",true)}catch(e){return}
  if(!j.stale){if($("#stl"))$("#stl").hidden=true;if(!sameData(j,cur)){FRESH.drivelist=j;bust("activity");redrawQuietly()}}
  else if(!sameData(j,cur)){FRESH.drivelist=j;bust("activity");redrawQuietly()}      // still being worked out, but already newer than what is shown (a Tessie sync just brought its drives): show it, the redraw polls on
  else drivelistPoll(cur)},3000)}
async function pageDriveList(){
  loading("dlist");const [dl,pl,chg]=await Promise.all([tcGet("drivelist"),api("places").catch(()=>({saved:[]})),api("chargers").catch(()=>({rows:[]}))]),places=pl.saved||[];
  const act=dl.tess&&dl.chg?null:await api("activity"),tess=dl.tess||act.filter(x=>x.k==="drive"),chgs=dl.chg||act.filter(x=>x.k==="charge");      // the list carries Tessie's drives and charges; one kept by an older version does not
  const byWin=v=>"#/teslacam/auto/win-"+Math.round(v.t0)+"-"+Math.round(v.t1)+"-"+(v.lo!=null?Math.round(v.lo):"n")+"-"+(v.kind==="parked"||v.kind==="stopped"||v.kind==="gap"?"p":"d")+(v.kind==="drive"&&v.src&&v.src!=="cam"?"~"+encodeURIComponent(v.id):"");      // by its own start and end (the footage is found by time, as for a Tessie drive), not by an id the older drive finder may cut differently
  // a park that runs past midnight is one row a day, and each opens ITS day: from the day's start (or the park's) to the day's end (or the park's), never a night
  const dayPart=(v,d)=>{if(!d||d==="range"||!v.start||!(v.kind==="parked"||v.kind==="stopped"||v.kind==="gap"))return v;const a=Date.parse(d+"T00:00:00Z")/1000-(v.lo||0),b=a+86400;return v.t0>=a&&v.t1<=b?v:Object.assign({},v,{t0:Math.max(v.t0,a),t1:Math.min(v.t1,b)})};
  const open=(v,d)=>v.kind==="charge"?"#/charge/"+encodeURIComponent(v.id):v.kind==="drive"?(v.src==="cam"?byWin(v):"#/drive/"+encodeURIComponent(v.id)):v.kind==="sentry"?"#/teslacam/A/sentry-"+encodeURIComponent(v.ev):v.kind==="recording"||v.kind==="stopped"?byWin(dayPart(v,d)):v.kind==="parked"&&v.cam&&v.cam.length?byWin(dayPart(v,d)):"";      // a park Tessie has, with dashcam footage: its row opens that footage as well
  main.innerHTML=`<h1>Drives</h1><div class="sub">Source: ${dl.tessie?"Tessie + dashcam":"dashcam"} · 🎬 = dashcam video and route</div>
   <div id="stl" class="sub" style="margin-top:6px" ${dl.stale?"":"hidden"}>Updating with the latest data…</div><div id="tsb" style="margin-top:10px"></div><div id="fsb"></div><div class="bar"><span id="rg"></span><select id="fs"><option value="all">All drives</option><option value="cam">With dashcam footage</option><option value="nocam">Without footage</option></select><input type="search" id="q" placeholder="Search a place…" value="${esc(DLP.q)}"></div><div class="tiles" id="tl"></div><div id="tb"></div>`;
  const draw=()=>{if(TLOFF){TLOFF();TLOFF=null}const q=DLP.q.toLowerCase(),keep=v=>{if(v.kind==="drive"){if(DLP.src==="cam"&&!(v.cam&&v.cam.length))return false;if(DLP.src==="nocam"&&v.cam&&v.cam.length)return false}
      return !q||((v.frm||"")+" "+(v.to||"")+" "+(v.place||"")+" "+(v.city||"")+" "+(v.street||"")+" "+nameAt(places,v.p0)+" "+nameAt(places,v.p1)).toLowerCase().includes(q)},
     rs=dl.items.filter(v=>inSpan(v,DLP.r)&&keep(v)),dr=rs.filter(v=>v.kind==="drive"&&!v.short);
    window.NAVLIST={hs:rs.filter(v=>v.kind!=="charge"&&open(v)).sort((x,y)=>(x.t0||0)-(y.t0||0)).map(v=>open(v))};
    $("#tl").innerHTML=tile(n0(dr.length),"drives")+tile(n0(dr.reduce((a,v)=>a+(v.km||0),0))+" km","driven")+tile(n0(dr.filter(v=>v.cam&&v.cam.length).length),"with dashcam footage")+tile(n0(rs.filter(v=>v.kind==="charge").length),"charges")+tile(n0(dr.filter(v=>v.src==="cam").length),"dashcam only");
    $("#tb").innerHTML='<div id="tlh"></div>';
    TLOFF=tlDays($("#tlh"),rs,{role:"auto",places,sc:pl.superchargers||[],cg:chg.rows||[],tess,chg:chgs,dayOk:d=>inRange({day:d},DLP.r),redraw:draw,go:open,
      onSentry:()=>{}})||null};
  rangeBar($("#rg"),"driveslist",DLP.r,spanDays(dl.items),draw);
  $("#q").oninput=e=>{DLP.q=e.target.value;draw()};$("#fs").value=DLP.src;$("#fs").onchange=e=>{DLP.src=e.target.value;draw()};draw();
  if(dl.stale)drivelistPoll(dl);
  tessieSync($("#tsb"),{missing:dl.missing,always:true,after:()=>{bust();route()}});
  footageSync($("#fsb"),{after:()=>{bust("tc/drivelist");bust("activity");drivelistPoll(dl)}});
}
const localWhen=iso=>iso?new Date(iso).toLocaleString("en-AU",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}):"Never";      // stored in UTC, shown on this computer's clock
// pressing an action that reads or ejects a drive stops every video on the page first (a playing video holds the drive and slows what is asked for)
function stopVideos(){$$("video:not(.vt)").forEach(v=>{try{v.pause();v.removeAttribute("src");v.querySelectorAll("source").forEach(x=>x.remove());v.load()}catch(e){}})}
// eject a drive from the app: the app stops reading it first (POST /api/eject); -> {ok, text}
async function ejectDrive(role){stopVideos();try{return await (await fetch("/api/eject",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({role})})).json()}catch(e){return{ok:false,text:e.message}}}
// the footage on the connected drives (lib/app_keeper.py does the work in the background, lib/footage_todo.py says what is left): all connected drives, nothing to pick.
// opts.table: a row per drive with what the log holds and what is left to do, an Eject button, and a button only for the work that is left
const kFig=k=>{const t=k.drive_total!=null?k.drive_total:k.total,d=k.drive_total!=null?k.drive_done:k.done;return t?" · "+n0(d)+" of "+n0(t):""};      // "4 of 124": the drive being read, named in the text before it
const FSHTML={},FSKICK={};      // FSKICK: look at the drives' tasks again now (a job that changed the drives has ended)
function footageSync(host,opts){
  if(!host)return;const table=!!(opts&&opts.table),hk=table?"t":"b";let until=0,was=false,lg=null,msg="",busyEject="",done0=null,note="";
  const gb=b=>b>=1073741824?(b/1073741824).toFixed(1)+" GB":Math.round(b/1048576)+" MB",NM=drMap({});
  const STEP=[["log","Update log",["log","events"],"Lists the files on the connected drives, so the footage log and the Saved and Sentry events are up to date"],["telemetry","Read telemetry",["telemetry"],"Reads the speed, position and steering from the video, so drives show on the map"],["stills","Make stills",["stills"],"Takes a picture every second of each clip, kept after the video is deleted"]];
  const left=(t,r)=>{const d=t&&t.drives&&t.drives[r];return d?{log:d.log_new+d.log_gone,lnew:d.log_new,lgone:d.log_gone,telemetry:d.telemetry,stills:d.stills,signs:d.signs||0,snapshots:d.snapshots||0,pictures:d.pictures||0,clips:d.clips}:null};
  const wire=()=>{const g=$("#fsg",host);if(g)g.onclick=()=>go(null);
    $$("[data-st]",host).forEach(b=>b.onclick=()=>go(STEP.find(x=>x[0]===b.dataset.st)[2]));
    $$("[data-ej]",host).forEach(b=>b.onclick=async()=>{busyEject=b.dataset.ej;msg="";paint();const r=await ejectDrive(busyEject);busyEject="";msg=r.text;paint()});
    const x=$("#fsx",host);if(x)x.onclick=async()=>{try{await fetch0("/api/keeper",{method:"POST",body:JSON.stringify({action:"pause"})})}catch(e){}until=Date.now()+20000;paint()};      // Stop; the numbers left are worked out again once the job has let go of the drive
    const rs=$("#fsr",host);if(rs)rs.onclick=async()=>{stopVideos();try{await fetch0("/api/keeper",{method:"POST",body:JSON.stringify({action:"resume"})})}catch(e){}until=Date.now()+20000;paint()}};
  let go=()=>{};
  if(!host.innerHTML&&FSHTML[hk]){host.innerHTML=FSHTML[hk];wire()}
  else if(!host.innerHTML)mkey("fs|"+hk).then(k=>IDB.get(k)).then(h=>{if(h&&!host.innerHTML){host.innerHTML=h;wire()}});         // what it looked like last time, until the answer arrives
  const paint=async()=>{if(!document.body.contains(host))return;lastP=Date.now();let k,roots={},todo=null;
    try{k=await (await fetch0("/api/keeper")).json();roots=(await (await fetch0("/api/status")).json()).roots||{}}catch(e){return}
    try{const r=await fetch0("/api/footage/todo");todo=r.ok?await r.json():null}catch(e){}      // an older server has no such answer: every button is offered
    const run=!!k.working,pc=k.total?Math.round(100*(k.done+(k.done<k.total?.35:0))/k.total):null,conn=Object.keys(roots).filter(r=>roots[r]);
    if((was&&!run)||(table&&!lg)){try{lg=await tcGet("footage/log")}catch(e){}}if(was&&!run&&opts&&opts.after)opts.after();was=run;
    const tot={log:0,telemetry:0,stills:0};const checking=!!(todo&&todo.checking);let unknown=!todo;conn.forEach(r=>{const l=left(todo,r);if(!l){unknown=true;return}tot.log+=l.log;tot.telemetry+=l.telemetry;tot.stills+=l.stills});
    const kinds=unknown?STEP:STEP.filter(x=>tot[x[0]]>0);go=async list=>{stopVideos();until=Date.now()+20000;note="";done0={keys:list?STEP.filter(x=>x[2].some(s=>list.includes(s))).map(x=>x[0]):STEP.map(x=>x[0]),before:Object.assign({},tot),t:Date.now()};try{await fetch0("/api/keeper",{method:"POST",body:JSON.stringify({action:"run",stages:list})})}catch(e){}paint()};
    const g0=todo&&todo.progress,chkTx=!g0?"Checking for outstanding tasks...":g0.step==="list"?"Checking the "+(NM[g0.role]||g0.role)+" for new files":g0.step==="telemetry"?"Checking for minutes without telemetry":g0.step==="signs"?"Checking for minutes without signs read":"Checking for clips without stills",chkPc=g0?(g0.pct!=null?g0.pct:Math.round(100*(g0.done+.4)/g0.total)):null;      // a bar whenever something is being checked
    const runTx=(k.text||"Working")+kFig(k),chkFull=chkTx+(g0?" · "+n0(g0.done+1)+" of "+n0(g0.total):"");
    if(!table&&conn.length&&!k.error&&!(todo&&todo.error&&!checking)&&!note&&!msg){
      if(run&&$("#fsh",host)&&$("#fsx",host)){$("#fsh",host).textContent=runTx;setPbar(host,pc);FSHTML[hk]=host.innerHTML;lastBusy=true;setTimeout(paint,1000);return}
      if(!run&&checking&&$("#fsh",host)&&!$("#fsx",host)){$("#fsh",host).textContent=chkFull;setPbar(host,chkPc);FSHTML[hk]=host.innerHTML;lastBusy=true;setTimeout(paint,1000);return}}
    const barOf=(txt,q)=>`<div class="tbar"><div class="tbt">${esc(txt)}</div>${pbar(q)}</div>`;
    let h="";
    if(!conn.length)h+='<div class="bar"><span class="sub">No TeslaCam drive connected.</span></div>';
    else if(run&&!table)h+=`<div class="card ixb"><div style="flex:1;min-width:0"><b id="fsh">${esc(runTx)}</b>${pbar(pc)}</div><button class="btn" id="fsx">Stop</button></div>`;
    else if(checking&&!table)h+=`<div class="card ixb"><div style="flex:1;min-width:0"><b id="fsh">${esc(chkFull)}</b>${pbar(chkPc)}</div></div>`;
    else if(!table){      // the Drives page: only the telemetry; stills, signs and pictures belong to TeslaCam
      const busy=run||checking,n=tot.telemetry,off=busy||(!unknown&&!n);
      h+=`<div class="bar">${k.paused?'<button class="btn pri" id="fsr">Resume</button>':""}<button class="btn" data-st="telemetry" ${off?"disabled":""} title="${busy?"":off?"Nothing left to do":"Reads the speed, position and steering from the dashcam video, so drives show on the map"}">Read telemetry${!unknown&&n>0?" · "+n0(n)+" minute"+(n>1?"s":""):""}</button></div>`}
    if(k.error)h+=errBox(k.error,"Syncing stopped");
    if(todo&&todo.error&&!checking)h+=errBox(todo.error,"Could not check what is left to do");
    if(table&&lg&&lg.scans&&Object.keys(lg.scans).length){const t=lg.total,rs=Object.keys(lg.drives).sort();
      const VERB={log:"Listing files",telemetry:"Reading telemetry",stills:"Making stills",pictures:"Saving pictures"};
      const todoInfo=r=>{if(!roots[r])return{h:'<span class="sub">Not connected</span>'};
        const dp=run&&k.drives&&k.drives[r];      // this drive's share of the job running now: its own bar
        if(dp&&dp.total){const pct=Math.round(100*(dp.done+(dp.done<dp.total?.35:0))/dp.total),tx=(VERB[k.stage]||"Working")+" "+n0(dp.done)+" of "+n0(dp.total)+" ("+pct+"%)";return{tx,q:pct,h:barOf(tx,pct)}}
        if(!run&&checking){      // listing is one drive at a time: only that drive's row has a bar; the later steps read every drive's clips together, so one bar on the first drive; the other rows show their own figures
          const lead=g0&&g0.step==="list"&&g0.role?g0.role:[...conn].sort()[0];
          if(r===lead)return{tx:chkTx,q:chkPc,h:barOf(chkTx,chkPc)}}      // the other drives have no bar of their own: they show what is left for them (or Up to date) below
        const l=left(todo,r);if(!l)return{h:todo?'<span class="sub">Checking…</span>':""};
        const p=[];if(l.lnew){const nd=((todo&&todo.drives&&todo.drives[r])||{}).new_days||{},ks=Object.keys(nd).sort().reverse();p.push(n0(l.lnew)+" new file"+(l.lnew>1?"s":"")+(ks.length?" ("+ks.slice(0,3).map(d=>dayName(d)+": "+n0(nd[d])).join(", ")+(ks.length>3?", …":"")+")":""))}
        if(l.lgone)p.push(n0(l.lgone)+" file"+(l.lgone>1?"s":"")+" removed from the drive since");const w=[];if(l.telemetry)w.push("telemetry "+n0(l.telemetry)+" min");if(l.stills)w.push("stills "+n0(l.stills)+" min");if(l.snapshots)w.push("snapshots "+n0(l.snapshots));if(l.signs)w.push("signs "+n0(l.signs)+" min");if(l.pictures)w.push("pictures "+n0(l.pictures));
        if(w.length)p.push((l.clips!=null?n0(l.clips)+" clip"+(l.clips===1?"":"s")+" to update: ":"")+w.join(", "));      // the same count as TeslaCam's "N updates needed" (TODO-068)
        return{h:p.length?p.map(esc).join(" · "):'<span style="color:var(--ok)">Up to date</span>'}};
      if((run||checking)&&$$("[data-todo]",host).length===rs.length&&!!$("#fsx",host)===run&&!k.error&&!note&&!msg){
        rs.forEach(r=>{const td=$(`[data-todo="${r}"]`,host),inf=todoInfo(r);if(!td)return;if(inf.tx!=null&&$(".tbt",td)){$(".tbt",td).textContent=inf.tx;setPbar(td,inf.q)}else if(td.innerHTML!==inf.h)td.innerHTML=inf.h});
        FSHTML[hk]=host.innerHTML;lastBusy=true;setTimeout(paint,1000);return}
      h+=`<table style="margin-top:8px"><thead><tr><th class="l">Drive</th><th>Files</th><th>Size</th><th>Archived</th><th>Deleted</th><th class="l">Last updated</th><th class="l">Tasks</th><th>${run?'<button class="btn sm" id="fsx">Stop</button>':k.paused?'<button class="btn sm pri" id="fsr">Resume</button>':""}</th></tr></thead><tbody>${rs.map(r=>{const d=lg.drives[r],c=lg.scans[r]||{};return `<tr><td class="l"><b>${esc(NM[r]||r)}</b></td><td>${n0(d.listed)}</td><td>${gb(d.listed_bytes)}</td><td>${n0(d.archived)}</td><td>${n0(d.deleted)}</td><td class="l">${esc(localWhen(c.at))}</td><td class="l" data-todo="${r}">${todoInfo(r).h}</td><td>${roots[r]?`<button class="btn sm" data-ej="${r}" ${busyEject?"disabled":""}>${busyEject===r?"Ejecting…":"Eject"}</button>`:""}</td></tr>`}).join("")}</tbody></table>
        <div class="tiles" style="margin-top:8px">${tile(n0(t.files),"files logged · "+gb(t.bytes))}${tile(n0(t.deleted),"deleted from every drive · "+gb(t.deleted_bytes))}${tile(n0(t.only_secondary),"not on "+NM.A+" · "+gb(t.only_secondary_bytes))}${tile(n0(t.purgeable),"copies also on "+NM.A+" · "+gb(t.purgeable_bytes))}</div>`}
    if(done0&&!run&&!checking&&todo&&!unknown&&Date.now()>done0.t+4000){      // what the buttons just did, said once the job has ended and the numbers are worked out again
      const L={log:["files listed","No new files"],telemetry:["minutes read","No minutes to read"],stills:["clips given stills","No clips to give stills"]};
      note=done0.keys.map(k=>{const b=done0.before[k],a=tot[k];return b<=0?L[k][1]:b>a?n0(b-a)+" "+L[k][0]:"No "+L[k][0]}).join(" · ");done0=null}
    if(note)h+=`<div class="sub" style="margin-top:8px;color:var(--ok)">${esc(note)}</div>`;
    if(msg)h+=`<div class="sub" style="margin-top:8px;${/ejected/.test(msg)?"color:var(--ok)":"color:var(--bad)"}">${esc(msg)}</div>`;
    FSHTML[hk]=h;mkey("fs|"+hk).then(k=>IDB.set(k,h));host.classList.remove("ph");if(host.innerHTML!==h){host.innerHTML=h;wire()}
    lastBusy=run||checking;if(run||checking||Date.now()<until)setTimeout(paint,run||checking?1000:2500)};
  let wk=null,lastP=0,lastBusy=false;const watch=async()=>{if(!document.body.contains(host))return;if(lastBusy&&Date.now()-lastP>15000)paint();      // a look that never came back must not leave the strip as it was
      // a drive plugged in or ejected: the rows, the buttons and the clips below follow without a reload
    try{const r=(await (await fetch0("/api/status")).json()).roots||{},key=Object.keys(r).filter(x=>r[x]).sort().join(",");
      if(wk!==null&&key!==wk){wk=key;until=Date.now()+30000;FSHTML[hk]="";paint();if(opts&&opts.after)opts.after()}else wk=key}catch(e){}
    setTimeout(watch,3000)};
  FSKICK[hk]=()=>{if(document.body.contains(host)){until=Date.now()+60000;paint()}};
  paint();watch()}
// ---- what is kept from each clip's video (lib/clip_keep.py): tick boxes, a status strip, the size, and deleting / moving the video once it is all kept
let TCSEL=new Set(),KPC=null,KPSTALE=0,THINHTML="",THKEY="",OPENC=null;      // OPENC: the clip open under the tiles, {kind, id}      // TCSEL: "kind|id" of the clips ticked; KPC: GET /api/clips/keep
const fmtGB=b=>b>=1073741824?(b/1073741824).toFixed(b>=10737418240?0:1)+" GB":Math.max(1,Math.round(b/1048576))+" MB";
const kpOf=(ty,id)=>KPC&&KPC[ty]&&KPC[ty][id]||null;
// what is kept from a clip, as icons in the one bubble style: green = read (all of it), amber = part of it, grey = not yet; none where it does not apply. The numbers are in the tooltip.
const KPIC={meta:'<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>',stills:'<svg viewBox="0 0 16 16"><rect x="1.5" y="4.5" width="13" height="9" rx="1.5"/><circle cx="8" cy="9" r="2.5"/><path d="M5.5 4.5l1-2h3l1 2"/></svg>',signs:'<svg viewBox="0 0 16 16"><path d="M5.2 1.5h5.6l3.7 3.7v5.6l-3.7 3.7H5.2L1.5 10.8V5.2z"/></svg>',pics:'<svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><circle cx="5.5" cy="6" r="1.2"/><path d="M2 12l4-4 3 3 2-2 3.5 3.5"/></svg>'};
const kpChips=r=>{if(!r)return"";if(r.ignored)return `<div class="kst"><i class="kc" title="Parked at Home: nothing is kept from it">Ignored</i></div>`;
  const ic=(k,x,tip)=>x&&x[1]?(x[0]>=x[1]?`<i class="kc ic ok" title="${esc(tip)}">${KPIC[k]}</i>`:`<i class="kc ic ${x[0]?"part":"no"} go" data-kst="${k}" role="button" title="${esc(tip+" · click to do this step for this clip")}">${KPIC[k]}</i>`):"";
  return `<div class="kst">${ic("meta",r.meta,"Metadata: speed, position and steering read from the video: "+r.meta[0]+" of "+r.meta[1]+" minutes")}${ic("stills",r.stills,"Stills: a picture every second kept: "+r.stills[0]+" of "+r.stills[1]+" minutes"+(r.waiting?" · "+r.waiting:""))}${r.signs[1]||r.sign_n?ic("signs",r.signs[1]?r.signs:[1,1],"Signs read in the minutes driven fast enough: "+r.signs[0]+" of "+r.signs[1]+" minutes · "+(r.sign_n||0)+" signs found"):""}${ic("pics",[(r.shots||[0,0])[0]+(r.window||[0,0])[0],(r.shots||[0,0])[1]+(r.window||[0,0])[1]],"Pictures: full-size pictures of the moment it happened: "+(r.shots||[0,0])[0]+" of "+(r.shots||[0,0])[1]+" cameras"+((r.window||[0,0])[1]?" · the seconds around it: "+((r.window||[0,0])[0]?"kept"+(r.tier&&r.tier!=="high"?" ("+(r.tier==="normal"?"normal size":"smaller")+")":""):"not yet"):""))}</div>`};
// the size of the video on the thumbnail (red when it is one of the big ones of its kind) and the tick box
const kpBig=(ty)=>{const a=Object.values((KPC&&KPC[ty])||{}).map(r=>r.size).filter(x=>x>0).sort((x,y)=>x-y);return a.length>3?Math.max(a[Math.floor(a.length/2)]*2,536870912):1e18};
const kpTop=(ty,id)=>{const r=kpOf(ty,id),k=ty+"|"+id;return `<em class="evk ${TCSEL.has(k)?"on":""}" data-sel="${esc(k)}" role="checkbox" aria-checked="${TCSEL.has(k)}" title="Select">${TCSEL.has(k)?"✓":""}</em>`+(r&&r.size?`<em class="szb ${r.size>=kpBig(ty)?"big":""}" title="${esc(Object.keys(r.bytes).map(x=>drName(x)+" "+fmtGB(r.bytes[x])).join(" · ")+(r.kept>0?" · stills and pictures kept "+fmtGB(r.kept):""))}">${fmtGB(r.size)}</em>`:r&&r.kept>0?`<em class="szb" title="${esc("The video is gone from every drive. Stills and pictures kept: "+fmtGB(r.kept))}">${fmtGB(r.kept)} kept</em>`:"")};
async function pageTeslaCam(role,id){
  if(role&&id)return /^sentry-/.test(id)?pageTeslaCamSentry(role,id.slice(7)):/^at-/.test(id)?pageTeslaCamMoment(+id.slice(3)):/^win-/.test(id)?pageTeslaCamAt(...(([w,tid,ev])=>(([a,b,l,k])=>[+a,+b,l==="n"?null:+l,k,tid?decodeURIComponent(tid):null,ev?decodeURIComponent(ev):null])(w.split("-")))(id.slice(4).split("~"))):pageTeslaCamDrive(role,id);
  
  loading("cards");const [dr,act,pl,dl0]=await Promise.all([tcGet("teslacam"),api("activity"),api("places").catch(()=>({saved:[]})),tcGet("drivelist").catch(()=>({items:[]}))]),drives=dr.drives,places=(pl.saved||[]);let dlist=dl0;      // the Drives list is what makes a card one whole drive or park (with its Saved and Sentry clips): asked again whenever the clips are, so a Tessie sync is taken at once
  const head='<h1>TeslaCam</h1>';
  const trips=act.filter(x=>x.k==="drive"&&!x.repark).map(x=>({id:x.id,t0:x.t0,t1:x.t0+x.min*60,ti:driveTitle(x)}));
  // where an item was: the saved place it is at (a Recent recording only counts while parked, a drive begins and ends elsewhere); "" when at none
  const atOf=v=>nameAt(places,v.ty==="recent"?(v.part==="park"?v.pos:null):v.ty==="saved"&&(v.moved||tripOf(v))?null:(v.lat!=null&&v.lon!=null?[v.lat,v.lon]:null));      // a place filter is where the car was parked: a clip saved while driving is at no place
  const atNames=()=>cfg("teslacam.place_filters")||[];
  // the Saved / Sentry events inside a Recent run: Saved clips go with a drive, Sentry events with a parked spell (Sentry only records parked); a run of unknown kind takes both
  const inside=it=>{if(!data||it.t0==null)return[];const pick=it.part==="drive"?["saved"]:it.part==="park"?["sentry"]:["saved","sentry"];
    return [].concat(...pick.map(k=>(data[k]||[]).filter(e=>e.t!=null&&e.t>=it.t0&&e.t<=it.t1).map(e=>Object.assign({ty:k},e)))).sort((a,b)=>a.t-b.t)};
  const evLabel=e=>hms(e.ts).slice(0,5)+(e.reason?" · "+reason(e.reason):"");      // the chip's colour says Saved or Sentry
  const tripOf=v=>{const a=v.t0!=null?v.t0:v.t,b=v.t1!=null?v.t1:(v.t||0)+60;return trips.find(d=>d.t0<b&&d.t1>a)};
  main.innerHTML=head+`<div id="fsb" class="ph" style="--ph:${116+42*Math.max(1,drives.length)}px;margin-bottom:12px"></div><div class="bar ph" id="tsr" style="--ph:34px"></div><div class="bar"><span id="rg" class="ph" style="--ph:34px;min-width:190px"></span><input type="search" id="q" placeholder="Search…" value="${esc(TCS.q)}"></div><div id="selbar" class="ph" style="--ph:61px"></div><div class="tiles ph" id="tl" style="--ph:75px"></div><div id="splx"></div><div id="spl"></div><div id="tb"></div>`;
  let data=null,sel=null,token=0,sentryList=null,vis=[],pend=null,jobT=null,note="",dayList={},MNU=null;
  // the ticks on the thumbnails and on the day headings (with how many of the day are ticked), from what is in TCSEL
  let UNIT={},UNITOF={};const unitKeys=k=>UNIT[k]||[k];      // a thumbnail with Saved / Sentry clips and further Recent runs is one unit: ticking it, moving it and deleting it take all of them (UNIT: its lead's key -> the keys of every clip in it)
  const paintTicks=()=>{$$("#tb [data-sel]").forEach(b=>{const on=unitKeys(b.dataset.sel).every(x=>TCSEL.has(x));b.classList.toggle("on",on);b.setAttribute("aria-checked",on);b.textContent=on?"✓":""});
    $$("#tb .day").forEach(h=>{const l=dayList[h.dataset.day]||[],n=l.filter(v=>TCSEL.has(v.ty+"|"+v.id)).length,k=$(".dayk",h),c=$(".dcnt",h);if(!k||!c)return;
      k.classList.toggle("on",n>0&&n===l.length);k.classList.toggle("part",n>0&&n<l.length);k.textContent=n&&n===l.length?"✓":n?"–":"";k.setAttribute("aria-checked",n===l.length&&n>0?"true":n?"mixed":"false");
      c.textContent=l.length+" clip"+(l.length>1?"s":"")+(n?" · "+n+" selected":"")})};
  footageSync($("#fsb"),{table:true,after:()=>{bust("tc/clips");KPC=null;load(true)}});
  // the stills of ordinary driving (no event, no sign) can be made smaller; events and signs keep their full-size pictures
  const thinScope=()=>{const l=[...TCSEL].map(k=>{const q=k.indexOf("|");return{kind:k.slice(0,q),id:k.slice(q+1)}});return l.length?l:(OPENC?[OPENC]:[])};
  const thinPost=async b=>{await fetch("/api/stills/thin",{method:"POST",body:JSON.stringify(Object.assign({action:"start",confirm:true},b))});thin()};
  const thin=async()=>{const el=$("#thin");if(!el)return;const sc=thinScope(),key=sc.map(x=>x.kind+"|"+x.id).join(",");THKEY=key;let j;
    try{j=await (await fetch("/api/stills/thin"+(key?"?clips="+encodeURIComponent(key):""))).json()}catch(e){return}
    if(key!==THKEY||!document.body.contains(el))return;
    el.classList.remove("ph");
    const q=j.total?Math.round(100*(j.done+(j.done<j.total?.35:0))/j.total):null,tx=`<b>Shrinking ${j.what==="events"?"event pictures":"stills"}</b> · ${n0(j.done)} of ${n0(j.total)} · ${fmtGB(j.saved)} freed`;
    if(j.running){if($("#thtx",el)){$("#thtx",el).innerHTML=tx;setPbar(el,q);if(!key)THINHTML=el.innerHTML}else{el.innerHTML=`<div class="card ixb"><div style="flex:1;min-width:0"><div id="thtx">${tx}</div>${pbar(q)}</div><button class="btn sm" id="thx">Stop</button></div>`;if(!key)THINHTML=el.innerHTML;
      $("#thx").onclick=async()=>{await fetch("/api/stills/thin",{method:"POST",body:JSON.stringify({action:"stop"})})}}setTimeout(()=>{if(THKEY===key)thin()},1500);return}
    const confirmCard=(text,btn,body)=>{el.innerHTML=`<div class="card ixb" style="margin:12px 0"><span style="flex:1">${text}</span><button class="btn pri" id="thok">${btn}</button><button class="btn" id="thno">Cancel</button></div>`;
      $("#thno").onclick=thin;$("#thok").onclick=()=>{$("#thok").disabled=true;thinPost(body)}};
    if(j.scoped){      // the clips ticked (or the one open): the numbers are theirs alone
      const who=j.clips===1?"this clip":n0(j.clips)+" clips",d=j.driving,e=j.events,rows=[];
      if(d.minutes>0)rows.push(`<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:220px"><b>Stills of ${who}: ${n0(d.pictures)} pictures · ${fmtGB(d.bytes)}</b><span class="sub" style="display:block;margin-top:2px">Shrinking keeps a picture a second at a lower quality: about ${fmtGB(Math.max(0,d.bytes-d.after))} freed. It cannot be undone.</span></span><button class="btn sm" data-th="driving">Shrink stills</button></div>`);
      if(e.pictures>0){const lvl=e.high?"full size":e.normal?"normal size":"smaller";
        rows.push(`<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:220px"><b>Pictures around the event in ${who}: ${n0(e.pictures)} · ${fmtGB(e.bytes)}</b><span class="sub" style="display:block;margin-top:2px">${lvl}${e.normal_n?` · to normal size frees about ${fmtGB(Math.max(0,e.bytes-e.normal_after))}`:""}${e.extra>0?` · the other cameras and half-second pictures take ${fmtGB(e.extra_bytes)}`:""}${e.shrunk_n?` · smaller frees about ${fmtGB(Math.max(0,e.bytes-e.shrunk_after))} and shrinks the ${n0(e.minute_stills)} stills of its minutes too`:""}. It cannot be undone.</span></span>${e.normal_n?'<button class="btn sm" data-th="normal">Normal size</button>':""}${e.shrunk_n?'<button class="btn sm" data-th="shrunk">Smaller</button>':""}${e.extra>0?'<button class="btn sm" data-th="front">Main camera only</button>':""}</div>`)}
      el.innerHTML=rows.length?`<div class="card" style="margin:12px 0;display:flex;flex-direction:column;gap:10px">${rows.join("")}</div>`:`<div class="sub" style="margin:12px 0">Nothing to shrink in ${who}.</div>`;
      $$("[data-th]",el).forEach(b=>b.onclick=()=>{const w=b.dataset.th;
        if(w==="driving")confirmCard(`<b>Shrink the stills of ${who}?</b> (${n0(d.pictures)} pictures, ${fmtGB(d.bytes)} now). Each is replaced by a smaller copy and cannot be restored.`,"Shrink",{clips:sc});
        else if(w==="front")confirmCard(`<b>Keep only the main camera of ${who}?</b> (${fmtGB(e.extra_bytes)} freed). The other cameras and the half-second pictures are deleted and cannot be restored.`,"Delete",{clips:sc,events:"front"});
        else confirmCard(`<b>Shrink the pictures around the event in ${who} to ${w==="normal"?"normal":"the smaller"} size?</b> (${fmtGB(e.bytes)} now). They are replaced by smaller copies and cannot be restored.`,"Shrink",{clips:sc,events:w})});
      return}
    const done=j.last&&j.total?` Freed ${fmtGB(j.saved)} last time.`:"",ev=j.events||{},evn=(ev.high||0)+(ev.normal||0),fr=ev.extra>0?`<div class="card ixb" style="margin:12px 0"><div style="flex:1;min-width:0"><b title="Saved and Sentry events keep pictures from the other five cameras, and the main camera every half second near the moment. Keeping only the main camera, a picture a second, frees this space. It cannot be undone.">Extra pictures kept for ${n0(ev.extra)} event${ev.extra===1?"":"s"}: ${fmtGB(ev.extra_bytes)}</b><div class="sub">Other cameras, and the main camera every half second near the moment</div></div><button class="btn sm" id="thfr">Main camera only</button></div>`:"";
    THINHTML=el.innerHTML=fr+(j.minutes>0?`<div class="card ixb" style="margin:12px 0"><div style="flex:1;min-width:0"><b title="A picture a second, kept after the video is deleted. Shrinking saves them again at a lower quality; minutes with an event or a sign are not touched. Tick a clip to shrink just that one. It cannot be undone.">Stills kept: ${n0(j.minutes)} minutes · ${fmtGB(j.bytes)}</b>${done?`<div class="sub" style="margin-top:4px">${done.trim()}</div>`:""}</div><button class="btn sm" id="thgo" title="Save the stills again at a lower quality (cannot be undone)">Shrink stills</button></div>`:(done?`<div class="sub" style="margin:12px 0">${done.trim()}</div>`:""));
    const fb=$("#thfr");if(fb)fb.onclick=()=>confirmCard(`<b>Keep only the main camera of ${n0(ev.extra)} events?</b> (${fmtGB(ev.extra_bytes)} freed). The other cameras and the half-second pictures are deleted and cannot be restored.`,"Delete",{events:"front"});
    const b=$("#thgo");if(b)b.onclick=()=>confirmCard(`<b>Shrink the stills of ${n0(j.minutes)} minutes?</b> (${fmtGB(j.bytes)} now). Each is replaced by a smaller copy and cannot be restored.`,"Shrink",{})};
  thin();
  // The filters (Drives, Locations, Type, Events: each "all" until chosen, never kept across a start) and the two sort arrows (days, times). Clear filters puts them all back.
  const homeNames=()=>atNames().length?atNames():["Home"];
  const kindT=v=>v.ty==="sentry"?"parked":v.ty==="saved"?((v.moved||tripOf(v))?"driving":"parked"):v.part==="park"?"parked":v.part==="drive"?"driving":"";      // what the car was doing ("" = not known: shown under either)
  const roleList=()=>{const r=new Set(conn());Object.keys(TCSRC).forEach(k=>((data&&data[k])||[]).forEach(v=>(v.roles||[]).forEach(x=>r.add(x))));return [...r].sort((a,b)=>{const x="AJU".indexOf(a),y="AJU".indexOf(b);return (x<0?9:x)-(y<0?9:y)||(a<b?-1:1)})};
  const fActive=()=>{const f=TCS.f;return !!(f.drives.length||f.loc!=="all"||f.type!=="all"||f.ev!=="all"||TCS.q)};
  const fPass=v=>{const f=TCS.f;return (!f.drives.length||(v.roles||[]).some(r=>f.drives.includes(r)))&&(f.loc==="all"||(f.loc==="home"?homeNames().includes(atOf(v)):!!atOf(v)))&&(f.type==="all"||!kindT(v)||kindT(v)===f.type)};
  const fRefresh=()=>{$("#spl").innerHTML="";$("#splx").innerHTML="";chips();draw();[...TCSEL].forEach(k=>{if(!vis.some(v=>v.ty+"|"+v.id===k))TCSEL.delete(k)});paintTicks();selbar()};      // what is hidden is no longer ticked: Move and Delete only ever act on clips in view
  const chips=()=>{const f=TCS.f,rl=roleList(),all=Object.keys(TCSRC).flatMap(k=>((data&&data[k])||[]).map(v=>Object.assign({ty:k},v))),cn=k=>data&&data[k]?" · "+data[k].length:"";
    const dl=!f.drives.length?"All":f.drives.length===1?(drName(f.drives[0])):f.drives.length+" drives";
    const opt=(v,l,cur)=>`<option value="${v}" ${cur===v?"selected":""}>${esc(l)}</option>`;
    $("#tsr").innerHTML=`<span class="fdd"><span class="fsel"><span class="sub">Drives</span><button class="chip ${f.drives.length?"on":""}" id="fdr" aria-haspopup="true" title="Show only what is on these drives">${esc(dl)} ▾</button></span><div class="fpop" id="fdrp" hidden>${
        `<label><input type="checkbox" data-r="" ${f.drives.length?"":"checked"}> All drives</label>`+rl.map(r=>`<label><input type="checkbox" data-r="${esc(r)}" ${f.drives.includes(r)?"checked":""}> ${esc(drName(r))}<small> · ${all.filter(v=>(v.roles||[]).includes(r)).length}</small></label>`).join("")}</div></span>`
      +`<label class="fsel"><span class="sub">Locations</span><select id="floc" class="${f.loc!=="all"?"on":""}">${opt("all","All",f.loc)}${opt("home",homeNames().join(", "),f.loc)}${opt("saved","Saved locations",f.loc)}</select></label>`
      +`<label class="fsel"><span class="sub">Type</span><select id="ftype" class="${f.type!=="all"?"on":""}">${opt("all","All",f.type)}${opt("driving","Driving",f.type)}${opt("parked","Parked",f.type)}</select></label>`
      +`<label class="fsel"><span class="sub">Events</span><select id="fev" class="${f.ev!=="all"?"on":""}">${opt("all","All",f.ev)}${opt("saved","Saved"+cn("saved"),f.ev)}${opt("sentry","Sentry"+cn("sentry"),f.ev)}${opt("recent","Recent"+cn("recent"),f.ev)}</select></label>`
      +`<button class="chip" id="fclr" ${fActive()?"":"hidden"} title="Show everything again: every drive, location, type and event, and no search">Clear filters</button>`
      +`<span class="fsp"></span>`;
    $("#floc").onchange=e=>{f.loc=e.target.value;fRefresh()};$("#ftype").onchange=e=>{f.type=e.target.value;fRefresh()};$("#fev").onchange=e=>{f.ev=e.target.value;fRefresh()};
    $("#fdr").onclick=e=>{e.stopPropagation();$("#fdrp").hidden=!$("#fdrp").hidden};
    $$("#fdrp [data-r]").forEach(c=>c.onchange=()=>{const r=c.dataset.r;if(!r)f.drives=[];else f.drives=c.checked?[...f.drives,r]:f.drives.filter(x=>x!==r);const open=true;fRefresh();$("#fdrp").hidden=!open});
    $("#fclr").onclick=()=>{TCS.f={drives:[],loc:"all",type:"all",ev:"all"};TCS.q="";const q=$("#q");if(q)q.value="";fRefresh()};
  };
  if(window.__mnuc)removeEventListener("click",window.__mnuc);
  window.__mnuc=e=>{if(MNU&&!e.target.closest(".mnuw")){MNU=null;$$("#selbar .mnu").forEach(m=>m.hidden=true)}};addEventListener("click",window.__mnuc);
  if(window.__fdd)removeEventListener("click",window.__fdd);
  window.__fdd=e=>{const p=$("#fdrp");if(p&&!p.hidden&&!e.target.closest(".fdd"))p.hidden=true};addEventListener("click",window.__fdd);
  // Runs the car recorded that no drive has told parked from driving yet show as plain "Recent". The app works that out in the background (minute_kind, run_cuts) and the server's list changes when it has; while any
  // such run is shown the page asks again every few seconds and redraws when the list changed, so a reload is not needed. It stops after 15 asks that found nothing new (a run whose drive is away stays unknown).
  let kpoll=null,kidle=0;
  const kindWatch=()=>{clearTimeout(kpoll);if(!data||!(data.recent||[]).some(v=>!v.part)||kidle>=15)return;
    kpoll=setTimeout(async()=>{if(!document.body.contains($("#tb")))return;let n=null;try{n=await fetchJ("clips")}catch(e){}
      if(n&&n.recent&&data&&!sameData(n,data)){kidle=0;FRESH.clips=n;await load(true)}else{kidle++;kindWatch()}},8000)};
  const load=async(quiet)=>{const my=++token;if(!quiet&&!QUIET&&!cache["tc/clips"]){data=null;$("#tl").innerHTML="";$("#tb").innerHTML='<div class="empty">Reading the drive…</div>'}
    try{const d=await tcGet("clips");if(my!==token)return;data=d}catch(e){$("#tb").innerHTML=errBox(e.message,"Could not read the list of clips");return}
    const list=[].concat(data.sentry,data.saved,data.recent);if(!quiet)rangeBar($("#rg"),"teslacam",TCS.r,daysOf((list||[]).map(v=>({day:(v.ts||v.start).slice(0,10)}))),draw);chips();if(quiet)await refreshDl();draw();if(!quiet)refreshDl().then(c=>{if(c&&my===token)draw()});loadKeep(!quiet);kindWatch()};
  const refreshDl=async()=>{try{const n=await tcGet("drivelist",true);if(n&&!n.stale&&!sameData(n,dlist)){dlist=n;return true}}catch(e){}return false};
  window.__tcRefresh=()=>load(true);      // the page is changed in place when what it shows has changed (redrawQuietly), not built again
  // the bar over the list: what is ticked, what it would free, and deleting its video from a drive (or moving it to the Archive) once everything is kept from it
  const NMD=drMap({}),conn=()=>(data&&data.connected)||[];
  const picked=()=>[...TCSEL].map(k=>{const i=k.indexOf("|");return {kind:k.slice(0,i),id:k.slice(i+1)}}).filter(it=>kpOf(it.kind,it.id));
  const allowed=(r,act,to)=>picked().filter(it=>{const c=kpOf(it.kind,it.id);return c.bytes[r]>0&&(act==="move"?r!==(to||"A"):(c.ready||(r!=="A"&&c.bytes.A>0)))});
  const PSTEPS=[
    ["meta","Metadata",c=>Math.max(0,c.meta[1]-c.meta[0]),"Read speed, position and steering from the video"],
    ["stills","Stills",c=>Math.max(0,c.stills[1]-c.stills[0]-(c.wait_n||0)-(c.snap_n||0)),"Take a picture every second of each minute"],
    ["snapshots","Snapshots",c=>c.snap_n||0,"A picture every 30 seconds along each drive these clips lie in, and one every second around its events (FSD handed back, accelerator pressed, saved clips). Slow: it reads the video of the whole drive"],
    ["signs","Signs",c=>Math.max(0,c.signs[1]-c.signs[0])+(c.refine_n||0),"Read speed-limit signs in the minutes driven fast enough"],
    ["pictures","Pictures",c=>Math.max(0,((c.shots||[0,0])[1]||0)-((c.shots||[0,0])[0]||0))+Math.max(0,((c.window||[0,0])[1]||0)-((c.window||[0,0])[0]||0)),"Save full-size pictures of the moment of Saved and Sentry events, and the seconds around it"]
  ];
  const todoOf=c=>c.todo!=null?c.todo:!c.ready,stepCnt=(c,st)=>st?PSTEPS.find(x=>x[0]===st)[2](c):(todoOf(c)?1:0);
  const lacking=st=>picked().filter(it=>{const c=kpOf(it.kind,it.id);return stepCnt(c,st)>0&&conn().some(r=>c.bytes[r]>0)});
  const sizeOn=(list,r)=>list.reduce((a,it)=>a+(kpOf(it.kind,it.id).bytes[r]||0),0);
  // the clip that is open: its status and buttons to read what is missing (everything or one step at a time), next to the video
  let OPENK=null,phase="",phasePc=null;
  // what is ticked, or when nothing is ticked every clip: everything lists the files on the drives first, or a single step runs just that step
  const wantRead=st=>{const o=[];Object.keys(KPC||{}).forEach(k=>Object.keys(KPC[k]).forEach(id=>{const c=KPC[k][id];if(stepCnt(c,st)>0&&conn().some(r=>c.bytes[r]>0))o.push({kind:k,id})}));return o};
  const upd=async(st)=>{stopVideos();note="";
    const items=picked();
    if(st&&st!=="log"){const list=items.length?lacking(st):wantRead(st);if(!list.length){note=(items.length?"Nothing to read for the clips ticked":"Nothing left to do")+(st==="stills"?waitTx(items):"" );selbar();ostrip();return}return runProc(list,[st])}
    if(items.length&&!st){const list=lacking();if(!list.length){note="Nothing to read for the clips ticked"+waitTx(items);selbar();ostrip();return}return runProc(list)}
    phase="Listing the files on the drives…";phasePc=8;selbar();const t0=Date.now();let seen=false;
    try{await fetch("/api/keeper",{method:"POST",body:JSON.stringify({action:"run",stages:["log","events"]})})}catch(e){}
    while(phase&&document.body.contains($("#selbar"))){await new Promise(r=>setTimeout(r,1500));let k;try{k=await (await fetch("/api/keeper")).json()}catch(e){break}
      if(k.working){seen=true;phase=(k.text||"Listing the files on the drives")+kFig(k);phasePc=k.total?Math.round(100*(k.done+(k.done<k.total?.35:0))/k.total):15;selbar()}
      else if(seen||Date.now()-t0>6000)break}
    if(!phase)return;      // stopped
    phase="";phasePc=null;bust("tc/clips");KPC=null;await load(true);
    try{const r=await fetch("/api/clips/keep");if(r.ok)KPC=(await r.json()).clips}catch(e){}
    if(st==="log"){note="Listed the files on the drives";draw();return}
    const list=wantRead();if(!list.length){note="Everything is up to date";draw();return}
    draw();runProc(list)};
  const waitTx=list=>{const n=list.reduce((a,it)=>a+((kpOf(it.kind,it.id)||{}).wait_n||0),0);return n?" · "+n0(n)+" minute"+(n>1?"s":"")+" of stills wait for the drive from Tessie":""};
  const doneSteps=j=>(j.steps||[]).filter(x=>x.total).map(x=>{const n=x.total,m=n0(n)+" minute"+(n>1?"s":""),W={"Reading metadata":"telemetry for "+m,"Making stills":"stills for "+m,"Reading signs":"signs for "+m,"Checking signs":"signs checked for "+m,"Building drive snapshots":"snapshots for "+n0(n)+" drive"+(n>1?"s":""),"Saving event pictures":n0(n)+" event picture"+(n>1?"s":"")};return " · "+(W[x.step]||x.step.toLowerCase()+" "+n0(n))}).join("");      // what an update did, in words ("telemetry for 29 minutes"), not the step names with a bare number
  const procNote=(j,list)=>((j.steps||[]).some(x=>x.total)?"Updated"+doneSteps(j)+waitTx(list||[]):"Nothing more could be read from the video"+waitTx(list||[]))+((j.errors||[]).length?" · "+j.errors[0]:"");
  const runProc=async(list,steps)=>{pend=null;note="";stopVideos();phase="Starting…";phasePc=5;selbar();      // the bar is there at once, before the drive has answered
    let j;try{j=await (await fetch("/api/clips/act",{method:"POST",body:JSON.stringify({action:"process",items:list,steps})})).json()}catch(e){j={error:e.message}}
    phase="";
    if(j.error){note=j.error;selbar();ostrip();return}
    if(j.action==="process"&&!j.running){note=procNote(j,list);bust("tc/clips");KPC=null;await load(true);loadKeep();return}      // done before the page could look: nothing needed doing
    jobT=j;selbar();poll()};
  // an unfinished icon on a thumbnail does that one step for that one clip (the same job as Update, limited to it)
  const kstWire=(root,who)=>$$("[data-kst]",root).forEach(b=>b.onclick=e=>{e.stopPropagation();e.preventDefault();if(jobT||phase)return;const it=who(b);if(!it)return;
    const k=b.dataset.kst;runProc([{kind:it.kind,id:it.id}],k==="stills"?["stills","snapshots"]:k==="pics"?["pictures"]:[k])});
  const ostrip=()=>{const el=$("#ostrip");if(!el)return;const c=OPENK&&kpOf(OPENK.kind,OPENK.id);
    if(!c){el.innerHTML="";return}
    if(jobT){el.innerHTML='<div class="bar selb"><span class="sub">Reading the drive. Video is paused until this finishes; a video you play now may stutter.</span></div>';return}
    const wn=c.wait_n||0,onDrv=conn().some(r=>c.bytes[r]>0),need=todoOf(c)&&onDrv,stBtns="";
    el.innerHTML=`<div class="bar selb">${kpChips(c)}${need?`<button class="btn sm pri" id="ostgo">Update this clip</button>`:todoOf(c)?`<span class="sub">${Object.keys(c.bytes||{}).some(r=>c.bytes[r]>0)?"Cannot be read now: its video is on "+Object.keys(c.bytes).filter(r=>c.bytes[r]>0).map(drName).join(", ")+", which is not connected.":"Cannot be read: its video is gone from every drive."}</span>`:""}${wn?`<span class="sub">${n0(wn)} minute${wn>1?"s":""} of stills wait for the drive from Tessie. Nothing to read for those yet.</span>`:""}</div>`;
    const b=$("#ostgo",el);if(b)b.onclick=()=>runProc([OPENK]);
    kstWire(el,()=>OPENK)};
  const selbar=()=>{const el=$("#selbar");if(!el)return;if(thinScope().map(x=>x.kind+"|"+x.id).join(",")!==THKEY)thin();if(!KPC){el.innerHTML="";return}
    if(phase&&$("#phtx",el)){$("b",$("#phtx",el)).textContent=phase;setPbar($("#phtx",el),phasePc);return}
    const items=picked(),cn=conn(),done=vis.filter(v=>{const c=kpOf(v.ty,v.id);return c&&c.ready&&cn.some(r=>c.bytes[r]>0)});
    const needs=v=>{const c=kpOf(v.ty,v.id);return !!c&&!c.ignored&&PSTEPS.some(x=>x[2](c)>0)&&cn.some(r=>c.bytes[r]>0)},needV=vis.filter(needs),ignV=vis.filter(v=>{const c=kpOf(v.ty,v.id);return c&&c.ignored&&!c.stub});       // the clips shown that still lack something (the Need updating button ticks them)
    const everyV=data&&data.sentry?poolOf(false):[];
    const dsz=done.reduce((a,v)=>a+Math.max(...cn.map(r=>kpOf(v.ty,v.id).bytes[r]||0)),0);
    const scope=items.length?items:Object.keys(KPC||{}).flatMap(k=>Object.keys(KPC[k]).map(id=>({kind:k,id}))).filter(it=>cn.some(r=>kpOf(it.kind,it.id).bytes[r]>0));
    let h=`<div class="bar selb">`;
    if(phase){h+=`<span id="phtx" style="flex:1"><b>${esc(phase)}</b>${pbar(phasePc)}</span><button class="btn sm" id="phx">Stop</button>`}
    else if(jobT){h+=`<span id="jobtx" class="sub" style="flex:1"></span><button class="btn sm" id="jobx">Stop</button>`}
    else if(pend&&pend.action==="purge"){
      const sel=items,home=sel.filter(it=>kpOf(it.kind,it.id).ignored).length;
      if(!pend.types)pend.types=new Set(home===sel.length?["video","metadata","stills","pictures","signs"]:["video"]);
      const T=pend.types,vsz=cn.map(r=>[r,sizeOn(sel.filter(it=>kpOf(it.kind,it.id).bytes[r]>0),r)]).filter(x=>x[1]>0);
      const TY=[["video","Video"+(vsz.length?" · "+vsz.map(x=>fmtGB(x[1])+" on "+NMD[x[0]]).join(", "):""),"The video on every connected drive"],["metadata","Metadata","Speed, position and steering"],["stills","Stills","A picture a second"],["pictures","Event pictures","Full-size pictures of Saved and Sentry events and the seconds around them"],["signs","Signs","Signs read, with their pictures"]];
      const KEEP=[["meta","metadata"],["stills","stills"],["signs","signs"],["pictures","pictures"]];
      const lack=T.has("video")?KEEP.map(([st,ty])=>{if(T.has(ty))return null;const n=sel.filter(it=>{const c=kpOf(it.kind,it.id);return !c.ignored&&c.bytes&&cn.some(r=>c.bytes[r]>0)&&PSTEPS.find(x=>x[0]===st)[2](c)>0}).length;return n?`${n0(n)} clip${n>1?"s have":" has"} no ${ty} yet`:null}).filter(Boolean):[];
      h+=`<span style="flex:1;min-width:260px"><b>Delete from ${n0(sel.length)} clip${sel.length>1?"s":""}</b>${home?` · ${n0(home)} parked at Home`:""} <span class="sub">· cannot be undone</span><span style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${TY.map(([k,l,tip])=>`<button class="chip ${T.has(k)?"on":""}" data-pt="${k}" title="${esc(tip)}">${esc(l)}</button>`).join("")}</span>${lack.length?`<span class="sub" style="display:block;margin-top:4px;color:var(--bad)">${esc(lack.join(" · "))}</span>`:""}</span><button class="btn bad" id="pdo" ${T.size?"":"disabled"}>${T.size===TY.length?"Delete everything":"Delete"}</button><button class="btn" id="kno">Cancel</button>`}
    else if(pend){const to=pend.to||"A",list=allowed(pend.role,pend.action,to),gb=fmtGB(sizeOn(list,pend.role));
      const nf=list.reduce((a,it)=>a+((kpOf(it.kind,it.id).files||{})[pend.role]||0),0),na=list.reduce((a,it)=>a+((kpOf(it.kind,it.id).in_archive||{})[pend.role]||0),0),what=n0(list.length)+" clip"+(list.length>1?"s":"")+(nf?" ("+n0(nf)+" video file"+(nf>1?"s":"")+(pend.action==="move"&&na&&to==="A"?", "+n0(na)+" already on "+NMD.A:"")+")":"");
      const cfb=c=>{const sz=b=>b>=1e9?(b/1e9).toFixed(2)+" GB":b>=1e6?(b/1e6).toFixed(1)+" MB":Math.max(1,Math.round(b/1e3))+" kB",dt=m=>new Date(m*1000).toLocaleString("en-AU",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"}),
          row=x=>`<tr><td class="l">${esc(x.name)}</td><td>${sz(x.src.size)} · ${esc(dt(x.src.mtime))}${x.src.crc?" · "+x.src.crc:""}</td><td>${sz(x.dst.size)} · ${esc(dt(x.dst.mtime))}${x.dst.crc?" · "+x.dst.crc:""}</td><td>${x.identical?'<span style="color:var(--ok)">same</span>':'<b style="color:var(--bad)">differs</b>'}${x.checked?"":' <span class="sub">(size and time only)</span>'}</td></tr>`;
        return `<span style="flex:1;min-width:300px"><b>${n0(c.count)}${c.total?" of "+n0(c.total):""} file${(c.total||c.count)>1?"s are":" is"} already on ${esc(NMD[pend.to])}</b> · ${n0(c.identical)} the same, ${n0(c.different)} different <span class="sub">· nothing has been moved or replaced yet</span>
          ${c.total?`<span class="sub" style="display:block;margin-top:4px">${c.first?`Those are ${c.first===c.last?"from "+dmy(c.first):"from "+dmy(c.first)+" to "+dmy(c.last)}, in ${n0(c.clips)} of the ${n0(c.all_clips)} clips. `:""}The other ${n0(c.total-c.count)} file${c.total-c.count===1?" is":"s are"} not on ${esc(NMD[pend.to])} yet: <b>Skip these</b> moves them and leaves the ones above where they are.</span>`:""}
          <details style="margin-top:6px"><summary class="sub">Show the files (${n0(Math.min(c.count,c.items.length))}${c.count>c.items.length?" of "+n0(c.count):""})</summary><div class="cfscroll"><table class="kv" style="margin-top:6px"><thead><tr><th class="l">File</th><th>On ${esc(NMD[pend.role])} (size · date · checksum)</th><th>On ${esc(NMD[pend.to])}</th><th></th></tr></thead><tbody>${c.items.map(row).join("")}</tbody></table></div></details>
          <span style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px"><button class="btn pri" data-cf="skip" title="Leave both files where they are; the rest is moved">Skip these</button><button class="btn" data-cf="overwrite" title="Replace the file on ${esc(NMD[pend.to])} with the one from ${esc(NMD[pend.role])}">Overwrite on ${esc(NMD[pend.to])}</button><button class="btn bad" data-cf="delete" title="Keep the file on ${esc(NMD[pend.to])} and delete this copy from ${esc(NMD[pend.role])}">Keep ${esc(NMD[pend.to])}'s, delete from ${esc(NMD[pend.role])}</button><button class="btn" id="kno">Cancel</button></span></span>`};
      const left=(()=>{const ids=new Set(list.map(it=>it.kind+"|"+it.id));return Object.keys(KPC||{}).reduce((a,k)=>a+Object.keys(KPC[k]).filter(id=>{const c=KPC[k][id];return c.bytes&&c.bytes[pend.role]>0&&!c.stub&&!ids.has(k+"|"+id)}).length,0)})(),stay=left?` <span class="sub">· ${n0(left)} more clip${left>1?"s":""} on ${esc(NMD[pend.role])} ${left>1?"are":"is"} not selected</span>`:"";
      h+=pend.conflict?cfb(pend.conflict):pend.action==="delete"?`<span style="flex:1"><b>Delete the video of ${what} from ${NMD[pend.role]}</b>, freeing ${gb}. Its metadata, stills and signs stay.${list.length<items.filter(it=>kpOf(it.kind,it.id).bytes[pend.role]>0).length?` The others are not all kept yet and are left alone.`:""}</span><button class="btn bad" id="kdo">Delete</button><button class="btn" id="kno">Cancel</button>`
        :`<span style="flex:1"><b>Move the video of ${what} from ${NMD[pend.role]} to ${NMD[to]}</b> (${gb})${stay}</span><button class="btn pri" id="kdo">Move</button><button class="btn" id="kno">Cancel</button>`}
    else{
      const needN=scope.filter(it=>{const c=kpOf(it.kind,it.id);return !c.ignored&&PSTEPS.some(x=>x[2](c)>0)}).length;      // the same clips the drives' Tasks count (clip_keep.needs_by_drive)
      const one=!items.length&&OPENK?OPENK:null,c1=one&&kpOf(one.kind,one.id),need1=!!c1&&!c1.ignored&&PSTEPS.some(x=>x[2](c1)>0)&&cn.some(r=>c1.bytes[r]>0);      // one tile picked (not ticked): the button says what it does to that one clip
      if(one){h+=`<b>1 clip</b><span class="sub">${fmtGB((c1&&c1.size)||0)}</span><button class="btn sm" id="kclr1">Clear</button>${c1?kpChips(c1):""}<button class="btn sm pri" id="kupd1" ${need1?"":"disabled"} title="Reads what is missing from the video of this clip: metadata, stills, signs and pictures">Update clip</button>`}
      else{const unk=[...TCSEL].length-items.length;      // ticked clips the keep list does not know (yet): said, not silently dropped, so a tick never shows a bar with no selection
        h+=items.length?`<b>${n0(items.length)} selected</b><span class="sub">${fmtGB(items.reduce((a,it)=>a+(kpOf(it.kind,it.id).size||0),0))}</span><button class="btn sm" id="kclr">Clear</button>`:unk>0?`<b>${n0(unk)} selected</b><span class="sub">not in the list of what is kept from the video yet: it cannot be moved or deleted from here until the list has them (the All button looks for new files)</span><button class="btn sm" id="kclr">Clear</button>`:"";
        h+=`<button class="btn sm pri" id="kupd" ${items.length&&!needN?"disabled":""} title="${items.length?"Reads what is missing from the video of the ticked clips: metadata, stills, signs and pictures":"Looks for new files on the drives, then reads what is missing from the video of every clip: metadata, stills, signs and pictures"}">${(items.length?"Selected":"All")+" - "+(needN?n0(needN)+" update"+(needN>1?"s":"")+" needed":items.length?"no updates needed":"check for updates")}</button>`}
      // Three menus instead of a row of buttons: Select (what to tick), Move (to another drive) and Delete (what and from where); the clip count and Clear sit in front of them
      const allHome=items.length>0&&items.every(it=>{const c=kpOf(it.kind,it.id);return c&&c.ignored}),homeSz=cn.reduce((a,r)=>a+sizeOn(items,r),0);      // a selection of parked-at-Home clips only: moving and drive-edge minutes are not in them
      const mi=(attr,txt,sz,o)=>`<button class="mi ${o&&o.bad?"bad":""}" ${attr} ${o&&o.off?"disabled":""} ${o&&o.tip?`title="${esc(o.tip)}"`:""}><span>${txt}</span>${sz?`<small>${sz}</small>`:""}</button>`,mh=t=>`<div class="mh">${esc(t)}</div>`;
      const mnu=(id,label,rows,cls)=>`<span class="mnuw"><button class="btn sm ${cls||""}" data-mn="${id}" aria-haspopup="true" aria-expanded="${MNU===id}">${label} ▾</button><div class="mnu" ${MNU===id?"":"hidden"}>${rows}</div></span>`;
      h+=mnu("sel","Select",
        mi('data-sset="all"',"All shown",n0(vis.length),{off:!vis.length,tip:"Ticks every clip shown below (or tick single thumbnails, or a whole day from its heading)"})
        +mi('data-sset="days"',"All days",n0(everyV.length),{off:!everyV.length,tip:"Shows every date and ticks every clip that passes the filters, whatever the dates chosen above"})
        +mi('data-sset="need"',"Need updating",n0(needV.length),{off:!needV.length,tip:"Ticks the clips that still lack metadata, stills, signs or pictures"})
        +(ignV.length?mi('data-sset="ign"',"Parked at Home",n0(ignV.length),{tip:"Ticks the clips shown that are parked at Home, to look through before deleting"}):"")
        +mi('data-sset="done"',"Finished",n0(done.length)+" · "+fmtGB(dsz),{off:!done.length,tip:"Ticks every clip whose metadata, stills and signs are all kept, so its video can be moved or deleted"}));
      const upN=st=>scope.filter(it=>{const c=kpOf(it.kind,it.id);return !c.ignored&&stepCnt(c,st)>0&&cn.some(r=>c.bytes[r]>0)}).length;      // clips that still lack this one part
      h+=mnu("upd","Update",mh(items.length?"Only this, for the ticked clips":"Only this, for every clip")
        +mi('data-upd="log"',"New files","",{tip:"Lists the files on the drives, so the footage log and the Saved and Sentry events are up to date"})
        +PSTEPS.map(x=>{const n=upN(x[0]);return mi(`data-upd="${x[0]}"`,x[0]==="meta"?"Telemetry":x[1],n?n0(n)+" clip"+(n>1?"s":""):"up to date",{off:!n,tip:x[3]})}).join(""));
      const homeEvery=Object.keys(KPC||{}).flatMap(k=>Object.keys(KPC[k]).filter(id=>KPC[k][id].ignored&&!KPC[k][id].stub).map(id=>k+"|"+id));      // every clip parked at Home, shown or not (the Select menu only ticks the ones shown)
      if(homeEvery.length)h+=`<button class="btn sm bad" id="hdelall" title="Ticks every clip parked at Home (also those not shown now or hidden by a filter) and asks what to delete. Nothing that moved is touched">Delete all Home parks · ${n0(homeEvery.length)}</button>`;
      if(items.length){
        const fd=(TCS.f.drives||[]).filter(r=>cn.includes(r)),src=fd.length?cn.filter(r=>fd.includes(r)):cn;      // with a Drives filter on, the moves are FROM the drives being looked at (a clip also kept on other drives is not offered from those)
        const mv=src.map(r=>{const rows=cn.filter(t=>t!==r).map(t=>{const m=allowed(r,"move",t);return m.length?mi(`data-ka="move|${r}|${t}"`,"to "+NMD[t],n0(m.length)+" clip"+(m.length>1?"s":"")+" · "+fmtGB(sizeOn(m,r))):""}).join("");return rows?mh("From "+NMD[r])+rows:""}).join("");
        if(mv)h+=mnu("mv","Move",mv);
        const dv=cn.map(r=>{const d=allowed(r,"delete");return d.length?mi(`data-ka="delete|${r}"`,"Video from "+NMD[r],fmtGB(sizeOn(d,r)),{bad:1}):""}).join("");
        h+=mnu("del","Delete",(allHome?mi('data-ka="purge|"',"Parked at Home, everything",fmtGB(homeSz),{bad:1,tip:"Deletes the ticked clips parked at Home. Nothing that moved is touched"}):mi('data-ka="purge|"',"Choose what to delete…","",{bad:1,tip:"Choose what to delete from the ticked clips: video, metadata, stills, event pictures, signs"}))+(dv?mh("Only the video, from one drive")+dv:"")+mh("Folders")+mi('data-tidy="1"',"Tidy leftovers (empty folders, ._ files)","",{tip:"Removes the empty Saved and Sentry folders earlier moves left behind (only those whose event is kept with its video on another drive; nothing is replaced)"}),"bad")}
      if(note)h+=`<span class="sub" style="flex:1;${/rror|not /.test(note)?"color:var(--bad)":"color:var(--ok)"}">${esc(note)}</span>`}
    h+="</div>";el.innerHTML=h;
    const on=(id,f)=>{const b=$("#"+id,el);if(b)b.onclick=f};
    on("kclr",()=>{TCSEL.clear();note="";paintTicks();selbar()});
    on("hdelall",()=>{TCSEL.clear();OPENC=null;OPENK=null;Object.keys(KPC||{}).forEach(k=>Object.keys(KPC[k]).forEach(id=>{if(KPC[k][id].ignored&&!KPC[k][id].stub)TCSEL.add(k+"|"+id)}));note="";pend={action:"purge"};paintTicks();selbar()});on("kclr1",()=>closeOpen());on("kupd1",()=>{if(OPENK)runProc([OPENK])});
    $$("[data-sset]",el).forEach(b=>b.onclick=()=>{MNU=null;const w=b.dataset.sset;if(w==="days"){const o=$("#rg .rng");if(o){o.click();const p=$('#rg .rpre button[data-p="all"]');if(p)p.click()}}      // every date: the date bar is set to All time (drawn again), so what is ticked is what is shown
      const l=w==="all"||w==="days"?vis:w==="need"?needV:w==="ign"?ignV:done;TCSEL.clear();OPENC=null;OPENK=null;$$("#tb .evc.on").forEach(x=>x.classList.remove("on"));l.forEach(v=>unitKeys(v.ty+"|"+v.id).forEach(x=>TCSEL.add(x)));note="";pend=null;paintTicks();selbar()});      // a set replaces what was picked or ticked
    on("kno",()=>{pend=null;selbar()});
    $$("[data-mn]",el).forEach(b=>b.onclick=e=>{e.stopPropagation();const id=b.dataset.mn;MNU=MNU===id?null:id;$$(".mnu",el).forEach(m=>m.hidden=true);if(MNU)b.nextElementSibling.hidden=false;$$("[data-mn]",el).forEach(x=>x.setAttribute("aria-expanded",x.dataset.mn===MNU))});
    on("kupd",()=>upd());$$("[data-upd]",el).forEach(b=>b.onclick=()=>{MNU=null;upd(b.dataset.upd)});on("phx",async()=>{phase="";try{await fetch("/api/keeper",{method:"POST",body:JSON.stringify({action:"pause"})})}catch(e){}selbar()});
    ostrip()
    $$("[data-tidy]",el).forEach(b=>b.onclick=async()=>{MNU=null;note="Tidying empty event folders and ._ files…";selbar();let j;try{j=await (await fetch("/api/clips/tidy",{method:"POST",body:"{}"})).json()}catch(e){j={error:e.message}}
      const jk=j.junk?`Removed ${n0(j.junk)} ._ / .DS_Store files macOS left beside the video${j.junk_left?" (more remain: tidy again)":""}`:"";
      note=j.error||[(j.shells?`Tidied ${n0(j.removed)} of ${n0(j.shells)} empty event folders${j.homeless?" · "+n0(j.homeless)+" have no copy with video on a connected drive and were left":""}${j.differs?" · "+n0(j.differs)+" files differ from the ones already there and were left":""}`:"No empty event folders."),jk].filter(Boolean).join(" · ");bust("tc/clips");selbar()});
    $$("[data-ka]",el).forEach(b=>b.onclick=()=>{MNU=null;const [a,r,t]=b.dataset.ka.split("|");pend={action:a,role:r,to:t||"A"};note="";selbar()});
    const goAct=async choice=>{const p=pend,list=p.listItems||allowed(p.role,p.action,p.to);pend=null;stopVideos();phase=p.action==="move"?"Starting the move…":"Deleting…";phasePc=5;selbar();
      let j;try{j=await (await fetch("/api/clips/act",{method:"POST",body:JSON.stringify({action:p.action,role:p.role,to:p.to||"A",items:list.map(it=>Object.assign({},it,{unit:UNITOF[it.kind+"|"+it.id]||it.kind+"|"+it.id})),confirm:true,conflict:choice||undefined})})).json()}catch(e){j={error:e.message}}
      phase="";
      if(j.needs==="conflict"){pend=Object.assign({},p,{conflict:j.conflicts,listItems:list});selbar();return}      // files are already on the destination: shown, and the person chooses (skip / overwrite / delete)
      if(j.error){note=j.error;selbar();return}
      jobT=j;selbar();poll()};
    on("kdo",()=>goAct());$$("[data-cf]",el).forEach(b=>b.onclick=()=>goAct(b.dataset.cf));
    $$("[data-pt]",el).forEach(b=>b.onclick=()=>{const k=b.dataset.pt;if(pend.types.has(k))pend.types.delete(k);else pend.types.add(k);selbar()});
    on("pdo",async()=>{const p=pend,types=[...p.types];pend=null;stopVideos();phase="Deleting…";phasePc=5;selbar();
      let j;try{j=await (await fetch("/api/clips/act",{method:"POST",body:JSON.stringify({action:"purge",items:items.map(it=>({kind:it.kind,id:it.id})),types,confirm:true,force:true})})).json()}catch(e){j={error:e.message}}
      phase="";if(j.error){note=j.error;selbar();return}jobT=j;selbar();poll()});
    on("jobx",async()=>{try{await fetch("/api/clips/act",{method:"POST",body:JSON.stringify({action:"stop"})})}catch(e){}});
    if(jobT)jobPaint()};
  // time left in the step running, worked out from how long the clips done so far took (shown once a few are done, so a slow step does not look stuck)
  // the pace is the slower of the whole step so far and the last few items: a step whose first items were quick (drives with nothing to read) must not promise the rest will be
  const JLS={t:null,pts:[]};
  const jobLeft=j=>{if(j.step_eta!=null&&j.step_total>j.step_done)return " · about "+dur(Math.max(1,Math.round(j.step_eta/60)))+" left";      // the server works it out from the stills looked at (a minute with signs costs more than one without), over the last minute and a half
    const now=Date.now()/1000,el=j.step_t0?now-j.step_t0:0;if(JLS.t!==j.step_t0){JLS.t=j.step_t0;JLS.pts=[]}
    const L=JLS.pts;if(!L.length||L[L.length-1][0]!==j.step_done)L.push([j.step_done,now]);
    if(!(j.step_total>j.step_done)||j.step_done<2||el<30)return "";
    let per=el/j.step_done;const q=[...L].reverse().find(p=>p[0]<=j.step_done-3);if(q)per=Math.max(per,(now-q[1])/(j.step_done-q[0]));
    return " · about "+dur(Math.max(1,Math.round(per*(j.step_total-j.step_done)/60)))+" left"};
  // speed and time left of a move or delete: the bytes done over the last minute and a half (a drive that slows down shows it), the time left from that speed
  const JBR={k:"",pts:[]};
  const jobRate=j=>{const sk=j.skipped_bytes||0,done=j.bytes_done-sk,all=j.bytes-Math.max(sk,j.skip_bytes||0);      // files skipped (already at the destination) are passed in an instant: they are not copying
    if(!(all>0)||!(all>done))return "";const now=Date.now()/1000,k=j.action+"|"+j.role+"|"+j.to+"|"+j.bytes,P=JBR.pts;
    if(JBR.k!==k||(P.length&&done<P[P.length-1][0])){JBR.k=k;P.length=0}
    if(!P.length||P[P.length-1][0]!==done)P.push([done,now]);
    while(P.length>2&&now-P[1][1]>90)P.shift();
    const a=P[0],dt=now-a[1];if(dt<10||done<=a[0])return "";
    const rate=(done-a[0])/dt,left=(all-done)/rate;
    return ` · ${rate>=1e9?(rate/1e9).toFixed(2)+" GB/s":Math.max(1,Math.round(rate/1e6))+" MB/s"} · about ${dur(Math.max(1,Math.round(left/60)))} left`};
  const jobPaint=()=>{const t=$("#jobtx");if(!t||!jobT)return;const j=jobT,pr=j.action==="process"||j.action==="pictures"||!!j.reading,
      dn=Math.max(0,j.done-(j.skipped_min||0)),fl=Math.max(0,j.files-(j.skip_files||0)),bd=Math.max(0,j.bytes_done-(j.skipped_bytes||0)),bt=Math.max(0,j.bytes-(j.skip_bytes||0)),      // a move that skips the files already at the destination counts only the others
      q=pr?(j.step_pct!=null?j.step_pct:j.step_total?Math.round(100*(j.step_done+(j.step_done<j.step_total?.35:0))/j.step_total):5):(bt?Math.min(100,Math.round(100*bd/bt)):(fl?Math.round(100*(dn+.35)/fl):5));
    const hd=pr?`<b>${j.reading?(j.after?"Moved. Now reading what is left · ":"Reading what is missing · "):""}${esc(j.step||"Starting")}</b>${j.step_total?` · ${n0(j.step_done)} of ${n0(j.step_total)} (${q}%)`:""}${jobLeft(j)}${j.current?` <span class="sub">· ${esc(j.current)}</span>`:""}`:j.action==="purge"?`<b>Deleting ${esc((j.types||[]).join(", "))}</b> · ${n0(j.done)} of ${n0(j.files)} video files · ${fmtGB(j.bytes_done)} of ${fmtGB(j.bytes)} (${q}%)${jobRate(j)}`:`<b>${j.action==="move"?"Moving":"Deleting"} the video ${j.action==="move"?"from "+NMD[j.role]+" to "+(NMD[!j.to?"A":j.to]):"from "+NMD[j.role]}</b> · ${n0(j.confirmed||0)} of ${n0(fl)} files ${j.action==="move"?"moved and checked":"deleted"} · ${fmtGB(bd)} of ${fmtGB(bt)} (${q}%)${jobRate(j)}${j.skipped_min?` <span class="sub">· ${n0(j.skipped_min)} already there, left alone</span>`:""}`;
    const stp=j.stopping&&!pr?" Stopping after the card it is on, so none is left split between two drives (press Stop again to stop now).":"";
    const sub=stp+(pr?"Video is paused until this finishes; a video you play now may stutter.":j.action==="move"?`Each file is checked on ${NMD[!j.to?"A":j.to]} before it leaves ${NMD[j.role]}. Stop is safe.${j.last_confirmed?" Last checked: "+j.last_confirmed:""}`:"");
    if($("#jobhd",t)){$("#jobhd",t).innerHTML=hd;setPbar(t,q);const sb=$("#jobsub",t);if(sb){sb.textContent=sub;sb.hidden=!sub}return}
    t.innerHTML=`<div id="jobhd">${hd}</div>${pbar(q)}<div id="jobsub" class="sub" style="margin-top:4px"${sub?"":" hidden"}>${esc(sub)}</div>`};
  let polling=false;
  const poll=async()=>{if(polling)return;polling=true;try{await poll1()}finally{polling=false}};
  // one failed or slow answer must not freeze the bar (it stayed at "10 of 15" for good when a request failed while the app was busy): each ask gives up after 8 s and is asked again, and after
  // about 5 minutes of no answer the bar is taken down rather than left saying work is going on
  const poll1=async()=>{let bad=0;while(document.body.contains($("#selbar"))){let j;try{const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),8000);try{j=await (await fetch("/api/clips/job",{signal:ac.signal})).json()}finally{clearTimeout(tm)}bad=0}catch(e){if(++bad>=30){if(jobT){jobT=null;selbar()}break}await new Promise(r=>setTimeout(r,2000));continue}
      if(j.running){const first=!jobT;jobT=j;if(first)selbar();else jobPaint();await new Promise(r=>setTimeout(r,1000));continue}
      if(jobT){jobT=null;const bad=(j.errors||[]).length,pr=j.action==="process"||j.action==="pictures";
        note=pr?((j.steps||[]).some(x=>x.total)?"Updated"+doneSteps(j)+waitTx(Object.keys(KPC||{}).flatMap(k=>Object.keys(KPC[k]).map(id=>({kind:k,id})))):"Nothing more could be read from the video")+(bad?" · "+j.errors[0]:""):j.action==="purge"?"Deleted "+(j.types||[]).join(", ")+" · freed "+fmtGB((j.freed||0)+(j.data_freed||0)):(j.action==="move"?"Moved "+n0(j.confirmed||0)+" files, each checked on "+NMD[!j.to?"A":j.to]+" before it was removed from "+NMD[j.role]:"Deleted "+n0(j.confirmed||0)+" files, freed "+fmtGB(j.freed))+(j.stopped?" · Stopped: the files not yet moved are still on "+NMD[j.role]+", nothing is half moved":"")+(j.skipped?" · "+n0(j.skipped)+" left where they are (already on "+NMD[!j.to?"A":j.to]+", different)":"")+(j.dropped?" · "+n0(j.dropped)+" were already on "+NMD[!j.to?"A":j.to]+", the same, so only the old copy was removed":"")+(bad?" · "+bad+" could not be handled and were left where they are: "+j.errors[0]:"");
        if(!pr)TCSEL.clear();bust("tc/clips");KPC=null;Object.values(FSKICK).forEach(f=>f());await load(true);loadKeep()}
      break}};
  const loadKeep=async(remembered)=>{const k=await mkey("tc/keep");
    if(remembered&&!KPC){const old=await IDB.get(k);if(old&&!KPC&&document.body.contains($("#tb"))){KPC=old;draw()}}     // what was kept last time is drawn at once; the fresh answer replaces it
    try{const r=await fetch("/api/clips/keep");if(r.ok){const jj=await r.json(),nj=jj.clips,ch=!same(nj,KPC);KPC=nj;IDB.set(k,nj);if(ch)draw();else selbar();poll();
        // stale: the server answered from the last run's look while it builds this run's first; asked again in a moment
        if(jj.stale){clearTimeout(KPSTALE);KPSTALE=setTimeout(()=>{if(document.body.contains($("#tb"))&&(location.hash||"").startsWith("#/teslacam"))loadKeep()},5000)}}else{const sb=$("#selbar");if(sb)sb.classList.remove("ph")}}catch(e){const sb=$("#selbar");if(sb)sb.classList.remove("ph")}};
  // the clips that pass the filters and the search: in the dates chosen (ranged) or on every date (what the Select menu's All days ticks)
  const poolOf=ranged=>{const q=TCS.q.toLowerCase(),srcs=TCS.f.ev==="all"?Object.keys(TCSRC):[TCS.f.ev];
    return [].concat(...srcs.map(k=>data[k].map(v=>Object.assign({ty:k},v)))).filter(v=>!(kpOf(v.ty,v.id)||{}).stub&&(!ranged||inRange({day:v.ts.slice(0,10)},TCS.r))&&fPass(v)&&(!q||(v.ty==="recent"?((tripOf(v)||{}).ti||""):(v.city+" "+v.street+" "+reason(v.reason))).toLowerCase().includes(q)||TCSRC[v.ty].toLowerCase().includes(q)))};
  const draw=()=>{if(!data)return;if(!data.sentry){return}
    const q=TCS.q.toLowerCase(),srcs=TCS.f.ev==="all"?Object.keys(TCSRC):[TCS.f.ev];
    const all=poolOf(true).sort((a,b)=>(a.ts<b.ts?-1:a.ts>b.ts?1:0)*(ORD.rowDesc?-1:1)),byDay={};
    all.forEach(v=>(byDay[v.ts.slice(0,10)]=byDay[v.ts.slice(0,10)]||[]).push(v));
    // One drive or parked spell is one card: its Recent minutes and the Saved / Sentry clips cut from the same time are shown together (the Saved folder holds copies of minutes of the drive), with a pill for each source.
    // The drive or park is the one the Drives list already knows (Tessie's drive, or the parked spell); a clip belongs to the one it overlaps most. A clip with none stays a card of its own.
    const itemsAll=((dlist&&dlist.items)||[]).filter(x=>(x.kind==="drive"||x.kind==="parked"||x.kind==="stopped")&&x.t0!=null&&x.t1!=null).map(x=>x.kind==="stopped"?Object.assign({},x,{kind:"parked"}):x).sort((x,y)=>x.t0-y.t0).filter((x,i,L)=>!L.some(y=>y!==x&&y.kind!==x.kind&&y.t0<=x.t0+60&&y.t1>=x.t1-60&&y.t1-y.t0>x.t1-x.t0)).reduce((out,x)=>{      // (a stop inside a drive, or a short move inside a park, is no card of its own)
            // the cards alternate: a park, a drive, a park, a drive. Two drives (or two parks) with nothing between them are one card from the first's start to the last's end
      const p=out[out.length-1];if(!p||p.kind!==x.kind){out.push(x);return out}
      // two of Tessie's drives with a stop between them (Park: a drop-off, a hotel, an airport) are two drives with that stop a card of its own, however short, never one drive
      if(x.kind==="drive"&&p.src!=="cam"&&x.src!=="cam"&&p.id!==x.id&&p.to){out.push({id:"stop:"+x.id,kind:"parked",src:"tessie",t0:p.t1,t1:Math.max(p.t1,x.t0),start:p.end,end:x.start||p.end,p0:p.p1,p1:p.p1,km:0,at:p.to,cam:[],lo:p.lo,lo1:p.lo1,stop:1});out.push(x);return out}
      const m=Object.assign({},p,{t1:Math.max(p.t1,x.t1)});if(x.t1>=p.t1){m.end=x.end;["p1","at1","to","tail","lo1"].forEach(k=>{if(x[k]!==undefined)m[k]=x[k]})}
      if(p.km!=null||x.km!=null)m.km=(p.km||0)+(x.km||0);out[out.length-1]=m;return out},[]).flatMap(x=>{      // no overnight parks: a parked spell that runs past local midnight is one card per day (as the Drives list's rows and pages are), each with its own window
      if(x.kind!=="parked"||!x.start||!x.end||x.end.slice(0,10)<=x.start.slice(0,10))return [x];
      const d0=x.start.slice(0,10),d1=x.end.slice(0,10),out=[];
      for(let d=d0,n=0;d<=d1&&n<60;n++,d=new Date(Date.parse(d+"T00:00:00Z")+864e5).toISOString().slice(0,10)){const a=Date.parse(d+"T00:00:00Z")/1000-(x.lo||0),t0=Math.max(x.t0,a),t1=Math.min(x.t1,a+86400);
        if(t1>t0)out.push(Object.assign({},x,{id:x.id+"@"+d,t0,t1,start:d===d0?x.start:d+"T00:00:00",end:d===d1?x.end:d+"T24:00:00"}))}
      return out}).sort((x,y)=>x.t0-y.t0);      // a "stopped" spell the dashcam saw (Tessie has no park for it yet) is a parked row too
    const spanOf=v=>v.ty==="recent"?[v.t0,v.t1]:(v.t!=null?[v.t,v.t]:[null,null]);
    // a Recent run that is parked goes with a parked row and one that is driving with a drive; Sentry goes with a park and Saved with a drive
    const kindOf=v=>v.ty==="sentry"||(v.ty==="recent"&&v.part==="park")?"parked":v.ty==="saved"||(v.ty==="recent"&&v.part==="drive")?"drive":null;
    const itemFor=v=>{const [x,y]=spanOf(v);if(x==null||y==null)return null;let best=null,bo=0;const kd=kindOf(v);for(const it of itemsAll){if(it.t0>y+60)break;if(kd&&it.kind!==kd)continue;const o=Math.min(y+60,it.t1)-Math.max(x-60,it.t0);if(o>bo){best=it;bo=o}}
      // a short move inside a park (the car shifted in the garage) or a short stop inside a drive is part of that park or drive, not a card of its own: no drive of the right kind holds it, one of the other kind holds it
      if(!best&&kd&&v.ty==="recent"&&y>x)for(const it of itemsAll){if(it.t0>y+60)break;const o=Math.min(y+60,it.t1)-Math.max(x-60,it.t0);if(o>=.6*(y-x)&&o>bo){best=it;bo=o}}
      return best};
    // the car takes the minutes of a Saved or Sentry event out of RecentClips: they are holes in one continuous recording. An event whose moment lies inside a Recent run is part of that run (its minutes are in the run, played from the event's folder):
    // it is a chip on the run's card, not a thumbnail of its own. Only an event with no Recent footage around it stands alone.
    const hiddenIn=new Set(),inRun=new Map(),ek=m=>m.ty+"|"+m.id;
    all.filter(r=>r.ty==="recent"&&r.t0!=null).forEach(r=>all.forEach(m=>{if(m.ty!=="recent"&&m.t!=null&&m.t>=r.t0-60&&m.t<=r.t1+60&&!hiddenIn.has(ek(m))){hiddenIn.add(ek(m));(inRun.get(r.id)||inRun.set(r.id,[]).get(r.id)).push(m)}}));
    const clusters={},leadOf={},folded=new Set();
    all.forEach(v=>{const it=itemFor(v);if(it)(clusters[it.id]=clusters[it.id]||{item:it,ms:[]}).ms.push(v)});
    Object.values(clusters).forEach(cl=>{const rec=cl.ms.filter(m=>m.ty==="recent").sort((x,y)=>x.t0-y.t0);cl.lead=rec[0]||cl.ms.slice().sort((x,y)=>(x.ts<y.ts?-1:1))[0];leadOf[cl.lead.ty+"|"+cl.lead.id]=cl;cl.ms.forEach(m=>{if(m!==cl.lead)folded.add(m.ty+"|"+m.id)})});
    UNIT={};UNITOF={};Object.keys(leadOf).forEach(k=>{UNIT[k]=leadOf[k].ms.map(m=>m.ty+"|"+m.id);UNIT[k].forEach(x=>{UNITOF[x]=k})});
    // a park or a drive the Drives list knows but with no video kept at all (its minutes may be inside a Saved clip, or deleted) is still a card, so the cards go park, drive, park, drive
    const phs={};if(!fActive()&&!TCS.q&&TCS.f.ev==="all")itemsAll.forEach(it=>{if(clusters[it.id]||!(it.kind==="parked"||it.kind==="drive")||!it.start)return;const d=it.start.slice(0,10);if(!inRange({day:d},TCS.r))return;(phs[d]=phs[d]||[]).push(it)});
    const days=[...new Set(Object.keys(byDay).concat(Object.keys(phs)))].sort().reverse(),cnt=k=>all.filter(v=>v.ty===k).length,mins=all.reduce((a,v)=>a+(v.ty==="recent"?v.n:Object.keys(v.clips).length),0);
    $("#tl").innerHTML=srcs.map(k=>tile(n0(cnt(k)),k==="recent"?"recordings":TCSRC[k]+" events")).join("")+tile(n0(mins),"minutes of video");
    // the drive (Tessie's) the event was saved in, and the map and telemetry of it: a Saved clip is kept while driving, so it belongs to a drive
    const evLinks=v=>{const t=v.t!=null?tripOf(v):null,st=e=>'onclick="event.stopPropagation()"';
      return (t?`<span>${esc(t.ti)}</span><a href="#/drive/${t.id}" ${st()}>open the drive</a>`:"")+(v.play&&v.ty==="saved"&&v.t!=null?`<a href="${t?"#/drive/"+t.id+"/footage":"#/teslacam/auto/at-"+Math.round(v.t)}" ${st()}>map and telemetry</a>`:"")};
    // where the footage is: the drives that hold it, and when none of them is connected (or it is gone from all) say so
    // an event with no video of its own (its folder holds only the record: the video was deleted from this drive) can lie inside the parked or driving footage kept on another drive: say where that is, not just "no video"
    const noVid=v=>{const c=v.t!=null?(data.recent||[]).find(r=>r.play&&r.t0!=null&&v.t>=r.t0-60&&v.t<=r.t1+60):null;return c?"no video in this event · the footage on "+drName(c.play)+" covers its time":"no video"};
    const held=v=>v.play?"":`<span class="mis">${v.roles.length?"Media missing · on "+v.roles.map(drName).join(", "):"Video deleted · stills kept"}</span>`;
    const evChips=l=>l.sort((a,b)=>a.t-b.t).map(m=>`<span class="gchip ${m.ty} ev" data-ty="${m.ty}" data-id="${esc(m.id)}" title="Open this ${m.ty==="sentry"?"Sentry event":"Saved clip"}">${esc(evLabel(m))}</span>`).join("");
    const hid=r=>(inRun.get(r.id)||[]).map(m=>card(m).replace("<button ",'<button style="display:none" ')).join("");      // the event's own card stays in the page, out of sight, so its chip can open it
    const gchips=ks=>["sentry","saved"].map(k=>{const l=ks.filter(e=>e.ty===k);return l.length?`<span class="gchip ${k}" title="${esc(l.map(evLabel).join("\n"))}">${l.length===1?esc(evLabel(l[0])):l.length+" "+TCSRC[k]}</span>`:""}).join("");
    const hm=x=>(x||"").slice(11,16),itEnd=(it,k,p,n)=>it[n]||(it[k]&&it[k].p&&nameAt(places,it[k].p))||nameAt(places,it[p])||it[p==="p0"?"at0":"at1"]||"",      // Tessie's name, else the saved place the car set off from (was going to) when the footage has only part of the drive, else the one at the first (last) frame
      itTitle=it=>{if(it.kind==="parked"){const n=nameAt(places,it.p0)||nameAt(places,it.p1)||it.at||"";return "Parked"+(n?" · "+n:"")}const f=itEnd(it,"head","p0","frm"),t=itEnd(it,"tail","p1","to");return f||t?(f||"?")+" → "+(t||"?"):""};
    // card(v): one clip as it is; card(v,it): a Recent run described by the Drives-list item it belongs to (its title, its drive), `own` false = also its time: the run is shown as that drive or park, not on the run's own boundaries
    // where a tile's Open button goes: a drive or park by its own start and end (the footage is the clips that overlap it), an event to its own page
    const win=(x,k)=>"#/teslacam/auto/win-"+Math.round(x.t0)+"-"+Math.round(x.t1)+"-"+(x.lo!=null?Math.round(x.lo):"n")+"-"+k+(k==="d"&&x.id&&x.src!=="cam"?"~"+encodeURIComponent(x.id):"");
    const goOf=(v,it)=>v.ty==="recent"?(it&&it.t0!=null?win(it,it.kind==="parked"?"p":"d"):v.t0!=null?win(v,v.part==="park"?"p":"d"):"#/teslacam/auto/"+encodeURIComponent(v.id)):v.ty==="sentry"?"#/teslacam/A/sentry-"+encodeURIComponent(v.id):v.t!=null?"#/teslacam/auto/at-"+Math.round(v.t):"";
    const opnB=(v,it)=>{const g=goOf(v,it);return g?`<span class="opn" data-go="${esc(g)}" title="Open the map, telemetry and video of this">Open ▸</span>`:""};
    const card=(v,it,asItem)=>{const bd=v.ty==="recent"&&v.part?`<span class="srcb recent" title="Recent · ${(it?it.kind==="parked":v.part==="park")?"Parked":"Drive"}">Recent ${(it?it.kind==="parked":v.part==="park")?"Parked":"Drive"}</span>`:`<span class="srcb ${v.ty}">${TCSRC[v.ty]}</span>`;
      if(v.ty==="recent"){const pk=it?it.kind==="parked":v.part==="park",t=pk?null:it?(it.kind==="drive"&&it.src!=="cam"?{id:it.id,ti:itTitle(it)}:{id:null,ti:itTitle(it)}):tripOf(v),pl=pk?it?(nameAt(places,it.p0)||nameAt(places,it.p1)||it.at||""):(nameAt(places,v.pos)||"")+(v.pos_est&&nameAt(places,v.pos)?" (estimated)":""):"";return `<button class="evc run" data-ty="recent" data-id="${esc(v.id)}">${kpTop("recent",v.id)}${opnB(v,it)}${(cv=>stCycle(cv,cv.play?"/footage/"+cv.play+"/"+(cv.dir||"RecentClips")+"/"+cv.id+"-front.mp4":""))(v.dud?((leadOf[v.ty+"|"+v.id]||{ms:[]}).ms.find(m=>m.ty==="recent"&&!m.dud)||v):v)}<div class="srcr">${bd}</div>${kpChips(kpOf("recent",v.id))||'<div class="kst"></div>'}<b>${asItem&&it?hm(it.start)+" – "+hm(it.end):hms(v.ts).slice(0,5)+" – "+hms(v.end).slice(0,5)}</b>${asItem&&it&&it.lo!=null&&it.lo1!=null&&it.lo1!==it.lo?`<span class="sub clkc" title="The clock changed during this drive">${clkSvg} ${zlab(it.lo)} → ${zlab(it.lo1)}</span>`:""}${pk?`<span>Parked${pl?" · "+esc(pl):""}</span>`:t?`<span>${esc(t.ti)}</span>`:""}<span>${v.n} minute${v.n>1?"s":""}${v.full<v.n?" · "+(v.n-v.full)+" with fewer than 6 cameras":""}</span>${evChips(inRun.get(v.id)||[])}${held(v)}</button>`}
      const n=Object.keys(v.clips).length,folder=TCF[v.ty],ks=Object.keys(v.clips).sort(),tt=(v.cts||v.ts||"").replace("T","_").replace(/:/g,"-"),k0=ks.filter(x=>x<=tt).pop()||ks[0],      // the minute holding the trigger, not the first one (an event starts ten minutes earlier)
        k0t=Math.max(1,Math.min(58,Math.round((Date.parse((v.cts||v.ts||"").replace("T"," "))-Date.parse((k0||"").replace("_"," ").replace(/(\d\d)-(\d\d)-(\d\d)$/,"$1:$2:$3")))/1000)||2));
      const have=(k0&&v.clips[k0])||[],cam=v.ty==="sentry"&&have.includes(EVCAM[v.cam])?EVCAM[v.cam]:have.includes("front")?"front":"";      // the camera that saw it (Sentry), at the moment it was detected
      const vu=v.play&&cam?`/footage/${v.play}/${folder}/${v.id}/${k0}-${cam}.mp4`:"",side=v.ty==="sentry"&&cam&&cam!=="front";      // the stills are of the front camera: a detection on another camera shows that camera's video, never the front
      return `<button class="evc big" data-ty="${v.ty}" data-id="${v.id}">${kpTop(v.ty,v.id)}${opnB(v,null)}${k0?(side?(vu?vthumb(vu,k0t):(kpOf(v.ty,v.id)||{}).shot_cams&&kpOf(v.ty,v.id).shot_cams.includes(cam)?`<img alt="" decoding="async" loading="lazy" src="/eventshot/${v.ty}/${esc(v.id)}/${cam}.jpg">`:`<div class="noimg camn">${esc(CAMN[cam])}</div>`):stThumb(k0,k0t,vu,k0t)):'<div class="noimg"></div>'}<div class="srcr">${bd}</div>${kpChips(kpOf(v.ty,v.id))||'<div class="kst"></div>'}<b>${hms(v.ts)}</b><span>${esc(reason(v.reason))}${v.ty==="sentry"&&cam?" · "+esc(CAMN[cam]):""}</span><span>${esc([v.city,v.street].filter(Boolean).join(" · "))}</span><span>${n?n+" min of video":noVid(v)}</span>${held(v)}</button>`};
    const unit=v=>{const cl=leadOf[v.ty+"|"+v.id];if(!cl)return card(v)+(v.ty==="recent"?hid(v):"");
      const it=cl.item,pk=it.kind==="parked",n=k=>cl.ms.filter(m=>m.ty===k).length,multi=cl.ms.length>1,pill=(k,t)=>n(k)?`<span class="srcb ${k}">${t}${n(k)>1&&k!=="recent"?" ×"+n(k):""}</span>`:"",
        pills=(n("recent")?pill("recent","Recent "+(pk?"Parked":"Drive")):`<span class="srcb" title="${pk?"A parked spell":"A drive"}: its Recent footage is no longer on a drive, the clips below were kept">${pk?"Parked":"Drive"}</span>`)+pill("saved","Saved")+pill("sentry","Sentry");      // every drive / parked tile names what it is, also when only Saved or Sentry clips of it remain
      let h=card(v,it,true).replace(/<span class="srcb [^"]*"[^>]*>[^<]*<\/span>/,pills);
      if(v.ty!=="recent"&&!Object.keys(v.clips).length){      // an event with no video of its own (its video was moved or deleted from this drive, or a Drives filter hides the rest of the park): the card is the park's, so its picture and minutes are the park's footage, wherever that is kept
        const ov=r=>Math.min(r.t1,it.t1)-Math.max(r.t0,it.t0),cr=(data.recent||[]).filter(r=>r.part===(pk?"park":"drive")&&r.t0!=null&&ov(r)>0).sort((a,b)=>ov(b)-ov(a))[0];
        if(cr){h=h.replace('<div class="noimg"></div>',stCycle(cr,cr.play?"/footage/"+cr.play+"/"+(cr.dir||"RecentClips")+"/"+cr.id+"-front.mp4":""));
          h=h.replace(/<span>no video in this event[^<]*<\/span>/,`<span>${n0(cr.n)} min of video${cr.play?" on "+esc(drName(cr.play)):" · kept as stills"}</span>`)}}
      if(multi){const tot=cl.ms.reduce((a,m)=>a+(((kpOf(m.ty,m.id)||{}).size)||((kpOf(m.ty,m.id)||{}).kept)||0),0);      // the first thumbnail carries the total of its clips; each clip shown after it has its own size
        if(tot>0){const sz=`<em class="szb ${tot>=kpBig("recent")*cl.ms.length?"big":""}" title="${esc("Total of this "+(pk?"parked spell":"drive")+" and its "+(cl.ms.length-1)+" Sentry/Saved clip"+(cl.ms.length>2?"s":"")+": "+fmtGB(tot))}">${fmtGB(tot)} total</em>`;
          h=/<em class="szb [^"]*"[^>]*>[^<]*<\/em>/.test(h)?h.replace(/<em class="szb [^"]*"[^>]*>[^<]*<\/em>/,sz):h.replace(/(<em class="evk[^>]*>[^<]*<\/em>)/,"$1"+sz)}}
      if(v.ty!=="recent")h=h.replace(/<b>[^<]*<\/b>/,`<b>${hm(it.start)} – ${hm(it.end)}</b><span>${esc(itTitle(it))}</span>`);
      const kids=cl.ms.filter(m=>m!==v&&m.ty!=="recent"&&!hiddenIn.has(ek(m))),more=cl.ms.filter(m=>m!==v&&m.ty==="recent");      // only the Sentry / Saved clips slide out; another Recent run of the same park or drive is part of this one (kept out of sight)
      if(!kids.length)return h+(v.ty==="recent"?hid(v):"")+more.map(hid).join("");
      h=h.replace('class="evc ','class="evc clu ').replace(/<\/button>$/,`<span class="gchip more" title="Show or hide the clips of this ${pk?"parked spell":"drive"}">${kids.length} more clip${kids.length>1?"s":""} ▾</span></button>`)+(v.ty==="recent"?hid(v):"");
      const cmp=(x,y)=>(x.ts<y.ts?-1:x.ts>y.ts?1:0)*(ORD.rowDesc?-1:1),hs=n("sentry")>0,hv=n("saved")>0;
      return `<div class="evg${hs?" s":""}${hv?" v":""}${TCGX.has(v.id)?" open":""}" data-g="${esc(v.id)}">${h}${kids.sort(cmp).map(m=>card(m,null).replace('class="evc ','class="evc evkid ')).join("")}${more.map(hid).join("")}</div>`};
    // a day's cards in the order of the Drives list: a card that is a drive or park sits at that drive's or park's start
    const phCard=it=>{const pk=it.kind==="parked";return `<div class="evi" data-it="${esc(it.id)}"><div class="noimg"></div><div class="srcr"><span class="srcb">${pk?"Parked":"Drive"}</span></div><b>${hm(it.start)} – ${hm(it.end)}</b><span>${esc(itTitle(it))}</span>${it.stop?"":`<span>${dur(Math.max(1,Math.round((it.t1-it.t0)/60)))}</span><span class="sub">No video kept for this ${pk?"park":"drive"}</span>`}</div>`};
    const ordOf=v=>{const cl=leadOf[v.ty+"|"+v.id];return cl?cl.item.start:v.ts};
    Object.keys(byDay).forEach(d=>{byDay[d].sort((a,b)=>{const x=ordOf(a),y=ordOf(b);return (x<y?-1:x>y?1:0)*(ORD.rowDesc?-1:1)})});
    {const sp0=$("#spl");if(sp0&&$("#tb").contains(sp0))$("#tb").before(sp0)}      // the open clip is kept out of the tiles while they are drawn again
    morph($("#tb"),(days.length?"":'<div class="empty">Nothing here for these dates.</div>')+(ORD.dayDesc?days.slice(0,60):days.slice(0,60).reverse()).map(d=>`<div class="day" data-day="${d}"><em class="dayk" role="checkbox" title="Tick every clip of this day"></em>${dayName(d)}<small class="dcnt">${(byDay[d]||[]).length} clip${(byDay[d]||[]).length!==1?"s":""}</small></div><div class="evs" data-evs="${d}">${(phs[d]||[]).map(it=>({o:it.start,h:phCard(it)})).concat((byDay[d]||[]).filter(v=>!folded.has(v.ty+"|"+v.id)&&!hiddenIn.has(ek(v))).map(v=>({o:ordOf(v),h:unit(v)}))).sort((x,y)=>(x.o<y.o?-1:x.o>y.o?1:0)*(ORD.rowDesc?-1:1)).map(x=>x.h).join("")}</div>`).join("")+(days.length>60?'<div class="sub">Showing the newest 60 days. Narrow the dates to see older ones.</div>':""));
    vis=all;dayList=byDay;kstWire($("#tb"),b=>{const t=b.closest(".evc");return t&&t.dataset.ty?{kind:t.dataset.ty,id:t.dataset.id}:null});$$("#tb [data-sel]").forEach(b=>b.onclick=e=>{e.stopPropagation();if(OPENC){OPENC=null;OPENK=null;$$("#tb .evc.on").forEach(x=>x.classList.remove("on"))}const ks=unitKeys(b.dataset.sel),was=ks.every(x=>TCSEL.has(x));ks.forEach(x=>was?TCSEL.delete(x):TCSEL.add(x));pend=null;paintTicks();selbar()});
    $$("#tb .dayk").forEach(b=>b.onclick=e=>{const l=dayList[b.parentNode.dataset.day]||[],ks=[...new Set(l.flatMap(v=>unitKeys(v.ty+"|"+v.id)))],all=ks.every(x=>TCSEL.has(x));ks.forEach(x=>all?TCSEL.delete(x):TCSEL.add(x));pend=null;paintTicks();selbar()});paintTicks();selbar();
    window.NAVLIST={hs:$$("#tb .evc").filter(b=>!b.classList.contains("evkid")&&b.style.display!=="none"&&$(".opn",b)).map(b=>$(".opn",b).dataset.go)};      // what Previous / Next on the page of one of them walks through
    lazyThumbs($("#tb"));
    const foldOthers=el=>$$("#tb .evg.open").forEach(g=>{if(!g.contains(el)){g.classList.remove("open");TCGX.delete(g.dataset.g)}});      // a click anywhere else folds the clips back into their own thumbnail
    const goTo=b=>{const o=b&&$(".opn",b);if(o&&o.dataset.go)location.hash=o.dataset.go};
    $$("#tb .gchip.ev").forEach(c=>c.onclick=e=>{e.stopPropagation();goTo($(`#tb .evc[data-ty="${c.dataset.ty}"][data-id="${c.dataset.id}"]`))});      // a Sentry / Saved chip opens that clip
    $$("#tb .gchip.more").forEach(c=>c.onclick=e=>{e.stopPropagation();const g=c.closest(".evg");if(g){foldOthers(g);const o=g.classList.toggle("open");o?TCGX.add(g.dataset.g):TCGX.delete(g.dataset.g)}});
    if(OPENC){const ob=$(`#tb .evc[data-ty="${OPENC.kind}"][data-id="${OPENC.id}"]`);if(ob)ob.classList.add("on");else{OPENC=null;OPENK=null}}
    // a tile click picks that one clip (and lets go of any ticks); its Open button opens it on a page of its own
    $$("#tb .evc").forEach(b=>b.onclick=e=>{const ty=b.dataset.ty,sel=b.dataset.id;if(e.target.closest&&e.target.closest(".opn")){e.stopPropagation();goTo(b);return}
      foldOthers(b);const g=b.closest(".evg"),same=OPENC&&OPENC.kind===ty&&OPENC.id===sel;      // the same tile again: its clips fold back under it (the other tiles return to where they were), and once more lets it go
      if(g&&b.classList.contains("clu")){if(g.classList.contains("open")&&same){g.classList.remove("open");TCGX.delete(sel);return}if(!same){g.classList.add("open");TCGX.add(sel)}else{closeOpen();return}}
      else if(same){closeOpen();return}
      TCSEL.clear();pend=null;note="";paintTicks();OPENC={kind:ty,id:sel};OPENK={kind:ty,id:sel};$$("#tb .evc").forEach(x=>x.classList.toggle("on",x===b));selbar()})};
  // the picked clip is let go of (Esc, or its Clear button)
  const closeOpen=()=>{OPENC=null;OPENK=null;$$("#tb .evc.on").forEach(b=>b.classList.remove("on"));selbar()};
  if(window.__tcEsc)removeEventListener("keydown",window.__tcEsc);
  window.__tcEsc=e=>{if(e.key==="Escape"&&OPENC&&!/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement||{}).tagName||""))closeOpen()};addEventListener("keydown",window.__tcEsc);
  $("#q").oninput=e=>{TCS.q=e.target.value;draw();const c=$("#fclr");if(c)c.hidden=!fActive()};chips();load();poll();
}

// ---------- one drive rebuilt from the video: map, telemetry and the stitched footage, moving together
// the colours every route map uses (settings app.map.speed_colors / autopilot_colors): speed as a gradient, and who was driving
const APN={1:"FSD",2:"Autosteer",3:"TACC"},APD={FSD:"#3b6cf6",Autosteer:"#8b5cf6",TACC:"#14b8a6",Manual:"#94a3b8"};
const apCol=k=>(cfg("map.autopilot_colors")||{})[k]||APD[k],APC=new Proxy({},{get:(_,a)=>apCol(APN[a]||"Manual")});
const spdStops=()=>cfg("map.speed_colors")||[[0,"#1565C0"],[60,"#43A047"],[80,"#FDD835"],[110,"#E53935"],[130,"#8E24AA"]],spdTop=()=>spdStops()[spdStops().length-1][0];
const spdOver=()=>cfg("map.speed_over_color")||"#000000";
const spdExpr=()=>["interpolate",["linear"],["get","v"],...spdStops().flat(),spdTop()+0.5,spdOver()];
const apExpr=()=>["match",["get","ap"],1,apCol("FSD"),2,apCol("Autosteer"),3,apCol("TACC"),apCol("Manual")];
const spdLegend=()=>`<span style="display:inline-flex;width:150px;height:8px;border-radius:4px;overflow:hidden;vertical-align:middle"><span style="flex:0 0 87%;background:linear-gradient(90deg,${spdStops().map(([a,c])=>c+" "+(100*a/spdTop())+"%").join(",")})"></span><span style="flex:1;background:${spdOver()}"></span></span> 0 → ${spdTop()}+ km/h`;
const apLegend=()=>["FSD","Autosteer","TACC","Manual"].map(k=>`<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${apCol(k)};vertical-align:middle"></span> ${k}`).join("  ");
const spdAt=v=>{const st=spdStops();if((v||0)>spdTop())return spdOver();const t=Math.max(0,v||0);let i=0;while(i<st.length-2&&t>=st[i+1][0])i++;const a=st[i],b=st[i+1],f=(t-a[0])/((b[0]-a[0])||1),h=c=>[1,3,5].map(k=>parseInt(c.substr(k,2),16)),A=h(a[1]),B=h(b[1]);return "#"+A.map((x,k)=>Math.round(x+(B[k]-x)*f).toString(16).padStart(2,"0")).join("")};
// One Sentry event in full: the same layout as a drive (map on top, then the six cameras); no telemetry, the camera that detected it has a red border
// A Saved clip on the TeslaCam page: the map and route, the telemetry and the video together (side by side on a wide screen), over as much time after the moment it was
// saved as before it, with a red line on the telemetry and a red mark on the map at that moment (the horn, a tap on the screen). Without telemetry for that time the
// clips alone play, as before.
// a continuous recording (Recent): the clips only, or the minutes that are on no connected drive as their stills
// a Recent recording is cut into its parked and drive sections (lib/run_cuts.py); one that is not known to be either is a continuous recording
const recWhat=it=>it.part==="park"?"Recent – Parked":it.part==="drive"?"Recent – Drive":"Recent – Continuous recording";
async function recentClips(host,it,sel=it.id){
  host.innerHTML='<div class="sub">Reading…</div>';
  try{const rr=await tcGet("clips/run/"+encodeURIComponent(sel)),stamps=Object.keys(rr.clips).sort(),head=`${recWhat(it)} on ${dayName(it.ts.slice(0,10))}, ${hms(it.ts).slice(0,5)} to ${hms(it.end).slice(0,5)}, ${it.n} minute${it.n>1?"s":""}.`;
    if(!it.playable)return stillViewer(host,{stamps,roles:it.roles,loc:rr.loc,head});
    const cams={};stamps.forEach(x=>{cams[x]=rr.play[x]?rr.clips[x]:[]});      // a minute on no connected drive shows its box with the drives that hold it
    clipPlayer(host,{stamps,cams,loc:rr.loc,url:(s,k)=>`/footage/${rr.play[s]}/${(rr.dirs&&rr.dirs[s])||"RecentClips"}/${s}-${k}.mp4`,head})}
  catch(e){host.innerHTML=errBox(e.message,"Could not read these clips")}}
// the same recording with its map and telemetry (the dashcam's own, read from the video), the camera and the map side by side; the clips alone when there is no telemetry for it
async function recentDrive(host,it,places,evs=[],openEv=null){
  host.innerHTML=`<h2 style="margin:14px 0 4px">${recWhat(it)}${it.part==="park"&&nameAt(places,it.pos)?" · "+esc(nameAt(places,it.pos))+(it.pos_est?" (estimated)":""):""} · ${dayName(it.ts.slice(0,10))} · ${hms(it.ts).slice(0,5)} to ${hms(it.end).slice(0,5)} · ${n0(it.n)} minute${it.n>1?"s":""}</h2>${evs.length?`<div class="bar" id="rev" style="margin:0 0 6px">${evs.map((e,i)=>`<button class="chip" data-rev="${i}" title="Open this ${e.ty==="saved"?"Saved clip":"Sentry event"} on its own">${esc((e.ty==="saved"?"Saved ":"Sentry ")+hms(e.ts).slice(0,5)+(e.reason?" · "+reason(e.reason):""))}</button>`).join("")}</div>`:""}<div id="evd"></div>`;
  $$("#rev [data-rev]",host).forEach(b=>b.onclick=()=>{const e=evs[+b.dataset.rev];if(openEv)openEv(e.ty,e.id)});
  const fetchSeg=async b=>{const r=await fetch("/api/teslacam/auto/window?t0="+Math.round(it.t0)+"&t1="+Math.round(it.t1)+"&budget="+(b==null?20:b));if(!r.ok)throw new Error((await r.json().catch(()=>({}))).error||("HTTP "+r.status));return r.json()};
  try{await teslaDriveBody($("#evd"),"A",fetchSeg,places,{heading:false,roles:it.roles,events:evs.map(e=>({u:e.t,label:(e.ty==="saved"?"Saved":"Sentry")+(e.reason?" · "+reason(e.reason):"")}))})}      // on the map and the chart where they happened
  catch(e){const h=$("#evd");if(h&&host.contains(h))recentClips(h,it)}
}
async function savedDrive(host,it,places){
  const stamps=Object.keys(it.clips).sort(),stMs=x=>Date.parse(x.slice(0,10)+"T"+x.slice(11).replace(/-/g,":")),trig=Date.parse(it.cts||it.ts),span=Math.max(300,Math.round((trig-stMs(stamps[0]))/1000)+60),what=it.reason?reason(it.reason):"Saved clip";
  host.innerHTML=`<h2 style="margin:14px 0 4px">${esc(what)} · ${dayName(it.ts.slice(0,10))} at ${hms(it.ts)}${it.city?" · "+esc(it.city):""}${it.street?" · "+esc(it.street):""}</h2><div id="evd"></div>`;
  const fetchSeg=async b=>{const r=await fetch("/api/teslacam/auto/window?t0="+Math.round(it.t-span)+"&t1="+Math.round(it.t+span)+"&budget="+(b==null?20:b));if(!r.ok)throw new Error((await r.json().catch(()=>({}))).error||("HTTP "+r.status));return r.json()};
  try{await teslaDriveBody($("#evd"),"A",fetchSeg,places,{heading:false,side:true,trig,events:[{u:it.t,label:what}]})}
  catch(e){const h=$("#evd");if(h&&host.contains(h)){h.innerHTML="";sentryPlayer(h,it,it.play,"SavedClips")}}
}
let SMAP=null;
// a Sentry event with the car's own telemetry: the window around its clips (Sentry minutes included), asked for on the drive that holds it
async function sentryWindow(role,e,b){const st=Object.keys(e.clips).sort(),sm=x=>Date.parse(x.slice(0,10)+"T"+x.slice(11).replace(/-/g,":")),trig=Date.parse(e.cts||e.ts);
  const a=Math.round(e.t-(trig-sm(st[0]))/1000),z=Math.round(e.t+(sm(st[st.length-1])+60000-trig)/1000);
  const r=await fetch(`/api/teslacam/${role}/window?t0=${a}&t1=${z}&budget=${b==null?20:b}&sentry=${encodeURIComponent(e.id)}`);if(!r.ok)throw new Error((await r.json().catch(()=>({}))).error||("HTTP "+r.status));return r.json()}
async function pageTeslaCamSentry(role,ev){
  loading();main.innerHTML=crumbs("#/teslacam","TeslaCam")+pnBar()+'<div id="tdh"></div>';const host=$("#tdh");
  try{
    // the Drives list does not know which drive an event is on: look on the one asked for, then on the others (the kept lists answer when a drive is away)
    // (every connected drive, LaCie and any other registered folder drive too: not only A, J and U, or an event on LaCie was "not on a connected drive")
    const up=await fetch("/api/status").then(r=>r.json()).then(j=>Object.keys(j.roots||{}).filter(k=>j.roots[k])).catch(()=>[]);
    const order=["A","J","U"].concat(up.filter(x=>!"AJU".includes(x)).sort());
    let e=null;for(const r of [role].concat(order.filter(x=>x!==role&&(up.includes(x)||"AJU".includes(x))))){try{const x=await tcGet("teslacam/"+r+"/sentry"),f=(x.events||[]).find(v=>v.id===ev);if(f){e=f;role=r;break}}catch(_){}}
    const pl=await api("places").catch(()=>({saved:[]})),places=pl.saved||[];
    if(!e){      // not on a connected drive: the kept list knows it, and its stills are kept
      const all=await tcGet("clips"),k=(all.sentry||[]).find(v=>v.id===ev)||(all.saved||[]).find(v=>v.id===ev);
      if(!k){host.innerHTML=errBox("This event is not in the footage log.","Sentry event not found");return}
      host.innerHTML=`<h1><i class="hal big"></i> ${k.reason?esc(reason(k.reason)):"Event"} · ${dayName(k.ts.slice(0,10))} · ${hms(k.ts).slice(0,5)}</h1><div class="sub">${esc([k.city,k.street].filter(Boolean).join(" · "))}</div><div class="card" style="margin-top:12px" id="dvid"></div>`;
      return stillViewer($("#dvid"),{stamps:Object.keys(k.clips).sort(),roles:k.roles,loc:k.loc,trig:Date.parse(k.cts||k.ts),ev:{kind:(all.sentry||[]).includes(k)?"sentry":"saved",id:k.id},head:""})}
    // one page for a drive or a park: an event opens the page of the row of the Drives list that holds it, with the event picked (never a page of its own beside it)
    if(e.t>0){const h=await rowHashAt(e.t,e.id);if(h){NAVREPL=true;location.replace(location.pathname+location.search+h);return}}
    // no row holds it (Tessie and the dashcam know nothing round that time): a window round the event, built the same way
    if(e.t>0){let d=null;try{d=await sentryWindow(role,e,15)}catch(_){}
      if(d&&d.item&&d.item.kind==="drive"){const what=e.reason?reason(e.reason):"Sentry event";
        host.innerHTML=`<h1><i class="hal big"></i> Sentry · ${esc(what)} · ${dayName(e.ts.slice(0,10))} · ${hms(e.ts).slice(0,5)}</h1><div id="evd"></div>`;
        const trig=Date.parse(e.cts||e.ts);
        try{return await teslaDriveBody($("#evd"),role,async b=>sentryWindow(role,e,b),places,{heading:false,side:true,trig,hot:EVCAM[e.cam]||"front",events:[{u:e.t,label:what}]})}catch(_){host.innerHTML=""}}}
    const stamps=Object.keys(e.clips),at=nameAt(places,[e.lat,e.lon])||[e.city,e.street].filter(Boolean).join(" · "),hasPos=e.lat!=null&&e.lon!=null&&Math.abs(+e.lat)>1;
    host.innerHTML=`<div id="tdb"${hasPos?' class="side"':""}><h1><i class="hal big"></i> Sentry · ${esc(e.reason?reason(e.reason):"event")} · ${dayName(e.ts.slice(0,10))} · ${hms(e.ts).slice(0,5)}</h1><div class="sub">${esc(at||"Location not recorded")}</div>
      <div class="tiles">${tile(hms(e.ts),"detected")}${tile(esc(e.reason?reason(e.reason):"-"),"reason")}${tile(n0(stamps.length)+" min","of clips")}</div>
      ${hasPos?`<div class="card" id="dmapc" style="padding:10px"><div class="bar" style="margin:0 0 8px"><span class="sub">Where the car was parked</span><span style="margin-left:auto;display:flex;gap:6px;align-items:center">${LAYBAR}<span class="sub">Map</span>${MSZ.map(([k,t])=>`<button class="chip" data-ms="${k}">${t}</button>`).join("")}</span></div><div class="map big" id="dmap"></div></div>`:'<div class="card"><div class="sub">No position was recorded for this event, so there is no map.</div></div>'}
      <div class="card dvc" style="margin-top:12px"><div id="dvid"></div></div></div>`;
    if(hasPos)tcLayout(host,()=>{if(SMAP){SMAP.resize();SMAP.easeTo({center:[+e.lon,+e.lat],zoom:16,duration:0})}});
    if(hasPos&&window.maplibregl){const dark=matchMedia("(prefers-color-scheme: dark)").matches,m=newMap({container:"dmap",style:MAPSTYLE(dark),center:[+e.lon,+e.lat],zoom:16,attributionControl:{compact:true}}),pos=[+e.lon,+e.lat];
      SMAP=m;mapNav(m,()=>m.easeTo({center:pos,zoom:16}),"Back to the car");const el=document.createElement("i");el.className="hal big";new maplibregl.Marker({element:el}).setLngLat(pos).addTo(m);
      const setMs=k=>{lsSet("tc.mapsz.s",k);$$("[data-ms]",host).forEach(b=>b.classList.toggle("on",b.dataset.ms===k));$("#dmap").style.height=(MSZ.find(x=>x[0]===k)||MSZ[1])[2];m.resize();m.easeTo({center:pos,zoom:16,duration:200})};
      $$("[data-ms]",host).forEach(b=>b.onclick=()=>setMs(b.dataset.ms));setMs(lsGet("tc.mapsz.s","m"))}
    clipPlayer($("#dvid"),{stamps,cams:e.clips,loc:e.loc,trig:Date.parse(e.cts||e.ts),at:"trig",hot:EVCAM[e.cam]||"front",info:evInfo(()=>e.loc,e.at||e.city,e.lo),url:(s,c)=>`/footage/${role}/SentryClips/${e.id}/${s}-${c}.mp4`,
      head:""})
  }catch(err){host.innerHTML=errBox(err.message,"Could not open this Sentry event")}
}
// the minutes around one instant (a Saved clip's trigger) when no Tessie drive covers it: map, telemetry and video of whichever connected drive holds them
// the page of the drive (or park) of the Drives list that holds a moment; a window around the moment when no row does
async function rowHashAt(u,ev){
  try{const dl=await api("drivelist"),L=(dl.items||[]).filter(v=>v.t0!=null&&v.t1!=null&&v.t0<=u&&u<=v.t1&&["drive","parked","stopped","recording"].includes(v.kind)),v=L.find(x=>x.kind==="drive")||L[0];
    if(v){const park=v.kind!=="drive"&&v.kind!=="recording";return "#/teslacam/auto/win-"+Math.round(v.t0)+"-"+Math.round(v.t1)+"-"+(v.lo!=null?Math.round(v.lo):"n")+"-"+(park?"p":"d")+(v.kind==="drive"&&v.src&&v.src!=="cam"||ev?"~"+(v.kind==="drive"&&v.src&&v.src!=="cam"?encodeURIComponent(v.id):""):"")+(ev?"~"+encodeURIComponent(ev):"")}}catch(e){}
  return ""}
async function goMoment(u,ev){location.hash=(await rowHashAt(u,ev))||"#/teslacam/auto/at-"+Math.round(u)}
// a moment (#/teslacam/auto/at-<t>) opens the page of the drive or park that holds it (Tessie's times, to the second, name it: "from → to"); only a moment no row holds gets a window around it
async function pageTeslaCamMoment(u){const h=await rowHashAt(u);if(h){NAVREPL=true;location.replace(location.pathname+location.search+h);return}return pageTeslaCamAt(u)}
async function pageTeslaCamAt(t,t1,lo,k,tid,ev){      // t alone: the moment (a window around it); t and t1: that span of time (a row of the Drives list)
  loading();const pl=await api("places").catch(()=>({saved:[]}));
  let row=null,part=null;if(tid){try{row=((await api("drivelist")).items||[]).find(v=>v.id===tid)||null}catch(e){}}
  else if(t1&&k==="d"){try{const v=((await api("drivelist")).items||[]).find(v=>v.kind==="drive"&&v.src==="cam"&&Math.abs(v.t0-t)<=2&&Math.abs(v.t1-t1)<=2);if(v&&(v.head||v.tail))part={head:v.head,tail:v.tail}}catch(e){}}      // a dashcam-only drive the footage has only part of: where the car set off from / was going      // Tessie's row of this drive: its names, its parts, and the ids that let the server fill Tessie's route where the dashcam has none
  main.innerHTML=crumbs("#/teslacam","TeslaCam")+pnBar(tid?`<a class="chip" href="#/drive/${encodeURIComponent(tid)}" title="Tessie's page of this drive">The drive</a><a class="chip" href="#/drive/${encodeURIComponent(tid)}/footage" title="Its map and telemetry as Tessie has them, with the footage">Map and telemetry</a>`:"")+'<div id="tdh"></div>';
  const a=t1?t:t-90,z=t1||t+150;
  const fetchSeg=async b=>{const r=await fetch("/api/teslacam/auto/window?t0="+a+"&t1="+z+(lo!=null&&!isNaN(lo)?"&lo="+lo:"")+(t1&&tid?"&id="+encodeURIComponent(row&&row.parts&&row.parts.length?row.parts.map(p=>p.id).join(","):tid):"")+"&budget="+(b==null?20:b));if(!r.ok)throw new Error((await r.json().catch(()=>({}))).error||("HTTP "+r.status));const j=await r.json();
    if(t1&&j&&j.item&&k!=="p"&&j.series&&j.series.v){      // a drive whose Tessie record starts before the footage (the start was overwritten): the series begins at the row's start, empty until the first clip, so the timeline is the whole drive with black where there is no video
      const sr=j.series,pre=Math.round(j.item.t0-a);
      if(pre>=5){Object.keys(sr).forEach(f=>{if(Array.isArray(sr[f]))sr[f]=new Array(pre).fill(null).concat(sr[f])});sr.t0=a;j.item.t0=a;(j.minutes||[]).forEach(m=>{m.off+=pre})}}
    if(t1&&j&&j.item){      // the row's own start and end (Tessie's, to the second) are what is shown and what the page is called; the footage is the minutes that overlap them
      const L=lo!=null&&!isNaN(lo)?lo:(j.item.lo!=null?j.item.lo:0);j.item.shown=[lclock(a,L),lclock(z,L)];if(k==="p")j.item.kind="stopped";else if(k==="d")j.item.kind="drive";
      const sr=j.series;if(sr&&sr.lat&&sr.lon){const i0=a-j.item.t0,i1=z-j.item.t0;for(let i=0;i<sr.lat.length;i++)if(i<i0||i>i1){sr.lat[i]=null;sr.lon[i]=null}}}      // the map is only the row's own seconds: the minute of a clip beside it (the car moving off, or arriving) is not part of a park
      // a park: its telemetry bar is the WHOLE parked time (hours), empty where there is no clip; the series is padded with blanks out to the end of the park
      if(t1&&j&&j.item&&(k==="p"||k==="d")&&j.series&&j.series.v){const sr=j.series,need=z-j.item.t0+1,n=sr.v.length;if(n<need)Object.keys(sr).forEach(f=>{const x=sr[f];if(Array.isArray(x)&&x.length===n)while(x.length<need)x.push(null)});j.item.span=[Math.max(0,a-j.item.t0),Math.max(1,z-j.item.t0)]}
    if(t1&&j&&Array.isArray(j.events))j.events=j.events.filter(v=>v.t>=a-30&&v.t<=z+30);      // the Saved clips and Sentry events of THIS row: a Saved clip keeps minutes from before it was saved, so the drive before it is not the drive it happened in
    return j};
  try{await teslaDriveBody($("#tdh"),"A",fetchSeg,pl.saved||[],Object.assign({part},{row,ev}))}catch(e){const h=$("#tdh");if(h)h.innerHTML=errBox(e.message,"Could not open this moment")}
}
async function pageTeslaCamDrive(role,id){
  let first=null;loading();const pl=await api("places").catch(()=>({saved:[]}));
  main.innerHTML=(role==="auto"?crumbs("#/drives","Drives"):crumbs("#/teslacam","TeslaCam"))+pnBar()+'<div id="tdh"></div>';
  if(role==="auto"){                // opened from the Drives list: the server says which connected drive holds it
    try{const r=await fetch("/api/teslacam/auto/seg/"+encodeURIComponent(id)+"?budget=0"),j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||("HTTP "+r.status));role=j.role||"A";first=j}
    catch(e){$("#tdh").innerHTML=errBox(e.message,"Could not open this drive");return}}
  // the answer the "auto" ask already gave is the first one (the same segment at budget 0): asking again for it took another 0.5-0.7 s
  const fetchSeg=async b=>{if(first&&b===0){const j=first;first=null;return j}first=null;const r=await fetch("/api/teslacam/"+role+"/seg/"+encodeURIComponent(id)+(b!=null?"?budget="+b:""));if(!r.ok)throw new Error((await r.json().catch(()=>({}))).error||("HTTP "+r.status));return r.json()};
  try{await teslaDriveBody($("#tdh"),role,fetchSeg,pl.saved||[],{})}catch(e){const h=$("#tdh");if(h)h.innerHTML=errBox(e.message,"Could not rebuild this drive")}
}
// The map, telemetry chart and stitched six-camera video of one drive, moving together. `fetchSeg(budget)` returns the server's segment / window answer;
// it is asked again while minutes are still being read. opts.heading=false leaves the title to the caller (the Footage tab of a Tessie drive).
// the share of the distance driven on FSD / Autosteer / TACC, from the dashcam seconds that say which mode the car was in (Tessie-filled seconds carry no mode);
// cover = the part of the distance those seconds make up
function selfDrive(s){if(!s||!s.v)return null;let all=0,known=0,f=0,a=0;
  for(let i=0;i<s.v.length;i++){const v=s.v[i];if(v==null||!(v>0))continue;all+=v;const p=s.ap?s.ap[i]:null;if(p==null)continue;known+=v;if(p===1)f+=v;else if(p===2||p===3)a+=v}
  return known?{fsd:f/known,aut:a/known,cover:all?known/all:1}:null}
// where the route's seconds came from: the dashcam (has a mode) or Tessie's points filled between them
function dataSources(s){if(!s||!s.lat)return null;let c=0,t=0;for(let i=0;i<s.lat.length;i++){if(s.lat[i]==null)continue;if(s.ap&&s.ap[i]!=null)c++;else t++}const n=c+t;return n?{cam:c/n,tess:t/n}:null}
async function teslaDriveBody(host,role,fetchSeg,places,opts){
  let d=await fetchSeg(0);if(d&&d.role)role=d.role;       // the drive the footage is on (a drive page asks for "auto")
  let player=null,map=null,chart=null,done=false,evShown=false,pendM=null,pendL=null;
  const stop=()=>{done=true};addEventListener("hashchange",stop,{once:true});
  const it=()=>d.item,S=()=>d.series,live=()=>!done&&$("#tdb")&&host.contains($("#tdb"));
  host.innerHTML=`<div id="tdb" class="side"><h1 id="dh" ${opts.heading===false&&!opts.tessie?"hidden":""}></h1><div class="sub" id="dsub"></div><div id="dpend"></div><div class="tiles" id="dtl"></div>
    <div id="dmapc" class="card" style="padding:10px"><div class="bar" style="margin:0 0 8px"><button class="chip on" data-cm="v">Speed</button><button class="chip" data-cm="ap">Autopilot / FSD</button><span class="sub" id="dleg"></span><span style="margin-left:auto;display:flex;gap:6px;align-items:center">${LAYBAR}<span class="sub">Map</span>${MSZ.map(([k,t])=>`<button class="chip" data-ms="${k}">${t}</button>`).join("")}</span></div><div style="position:relative"><div class="map big" id="dmap"></div><div id="dsgp" class="sgp" hidden></div></div><div class="sub" id="dsrc" style="margin-top:6px"></div></div>
    <div id="drevw"></div><div id="drj"></div>
    <div id="dchc" class="card" style="margin-top:12px;padding:10px"><div class="bar" style="margin:0 0 6px"><b>Telemetry</b><span class="sub" id="dtip" style="min-height:18px;flex:1"></span><span style="display:flex;gap:6px;align-items:center"><button class="chip" id="dfit" hidden title="What the telemetry bar covers: the whole drive or parked time, or only the time of the video clips (click to switch)"></button>${TSZ.map(([k,t])=>`<button class="chip" data-ts="${k}">${t}</button>`).join("")}</span></div><canvas id="dch" style="width:100%;display:block"></canvas></div>
    <div class="card dvc" style="margin-top:12px"><div id="dsgl" class="sgs" style="margin:0 0 8px"></div><div id="dcov"></div><div id="dvid"></div><div id="dsgc"></div></div><div id="drv"></div><div id="dev"></div></div>`;
  // "from → to" of a drive page opened from the Drives list. TeslaCam first: the footage has its own GPS, so both ends are named from it, the saved place at the first / last frame, else the street and
  // suburb the car wrote into the first / last clip. Tessie is only asked for what the footage cannot say: where the drive began when the video starts partway through it (the start was overwritten);
  // with the dashcam alone that start is the first clip's place in italics (the car was already moving: where the footage begins, not where the drive did).
  const driveNames=(x,a,b)=>{const R=opts.row,s=S(),real=(d.minutes||[]).filter(m=>m.cams&&m.cams.length&&!m.syn).sort((p,q)=>p.off-q.off),f0=real.length?Math.max(0,real[0].off):0;
    let i0=-1;if(s&&s.v)for(let i=f0;i<s.v.length;i++)if(s.v[i]!=null){i0=i;break}
    const span=x.span||[0,0],lead=real.length?real[0].off-span[0]:0,moving=i0>=0&&s.v[i0]>=10&&!(s.gear&&s.gear[i0]===0),inc=lead>=120||moving,f=a||x.start_at||(real.length&&real[0].at)||"",t=b||x.end_at||(R&&R.to)||(real.length&&real[real.length-1].at)||"";      // no saved place and nothing written into the clip: the suburb of the first / last minute
    const P=opts.part||{},hd=P.head&&P.head.p?nameAt(places,P.head.p):"",tl=P.tail&&P.tail.p?nameAt(places,P.tail.p):"",pi=(n,w)=>`<i title="The video has only part of this drive: the car ${w}, and that part was not recorded.">${esc(n)}</i>`;
    if(hd||tl)return (hd?pi(hd,"set off from here before the first frame"):f?esc(f):"?")+" → "+(tl?pi(tl,"went on to here after the last frame"):t?esc(t):"?");
    if(!f&&!t&&!(inc&&R&&R.frm))return "";
    const from=inc&&R&&R.frm?esc(R.frm):f?(inc?`<i title="The video starts partway through this drive: the car was already moving at the first frame. This is where the first clip was, not where the drive began.">${esc(f)}</i>`:esc(f)):"?";
    return from+" → "+(t?esc(t):"?")};
  // a parked page names Home (an ignored place) by its name and any other place as the suburb and state the video's label carries ("West Ryde, NSW"), not as a saved park or shop beside the spot
  const parkedAt=n=>{const home=cfg("teslacam.ignore_places")||["Home"];if(n&&home.includes(n))return n;const m=(d.minutes||[]).find(q=>q.at);return (m&&m.at)||n};
  const fill=()=>{if(!live())return;const x=it(),m=Math.max(1,Math.round((x.t1-x.t0)/60)),a=nameAt(places,x.p0),b=nameAt(places,x.p1);
    const T=opts.tessie,sd=selfDrive(S()),src=dataSources(S()),rec=(d.minutes||[]).filter(q=>q.cams&&q.cams.length&&!q.syn).length;
    $("#dh").textContent=T?driveTitle(T):(x.kind==="drive"?"Drive":x.kind==="stopped"?"Parked":"Recording")+" · "+dayName(x.start.slice(0,10))+" · "+(x.shown?x.shown[0].slice(0,5)+" – "+x.shown[1].slice(0,5):clockHM(x.start)+" – "+clockHM(x.end));
    const e1=T&&(T.t1||T.t0)&&x.lo1!=null?lclock(T.t1||T.t0+T.min*60,x.lo1).slice(0,5):T?addMin(T.hm,T.min):"",zc=x.lo!=null&&x.lo1!=null&&x.lo1!==x.lo?` <span class="sub clkc" title="The clock changed during this drive: ${zlab(x.lo)} to ${zlab(x.lo1)}. The start is on ${zlab(x.lo)}, the end on ${zlab(x.lo1)}.">${clkSvg} ${zlab(x.lo)} → ${zlab(x.lo1)}</span>`:"";
    $("#dsub").innerHTML=(T?dayName(T.day)+" · "+T.hm+" – "+e1+zc+""+(T.pkey1?' · <a href="#/place/'+encodeURIComponent(T.pkey1)+'">where it ended</a>':"")
      :(x.kind==="stopped"?esc(parkedAt(a||b||"")):x.kind==="drive"&&opts.heading!==false&&driveNames(x,a,b)?driveNames(x,a,b):a||b&&opts.heading!==false?esc(a||"?")+" → "+esc(b||"?"):""))+(d.connected===false?" · The drive holding the video is not connected: the map and telemetry are the saved copy, and the video cannot be played.":"")+(x.kind==="stopped"&&m>=10&&rec>0&&rec<m*0.5?` · The car recorded only ${n0(rec)} of these ${n0(m)} minutes: a parked car records only while Sentry is on, and Sentry is switched off at a Tesla service centre.`:"");
    const sdt=sd?tile(Math.round((sd.fsd+sd.aut)*100)+"%","self-driving · FSD "+Math.round(sd.fsd*100)+"%"+(sd.aut>=.005?" · Autosteer/TACC "+Math.round(sd.aut*100)+"%":"")+(sd.cover<.9?" · dashcam covers "+Math.round(sd.cover*100)+"% of the distance":"")):"";
    $("#dtl").innerHTML=tile(dur(T?T.min:m),"time")+(T?tile(n0(T.km,1)+" km","distance")+tile(n0(T.kwh,1)+" kWh","energy used")+tile(T.km?EF(T.whkm||T.kwh*1000/T.km)+" "+EFU():"–","efficiency")+tile(n0(T.b0)+"% → "+n0(T.b1)+"%","battery")+tile(n0(T.avg)+" / "+n0(T.max)+" km/h","average / top speed")+sdt
      :x.kind==="drive"?tile(n0(x.km,1)+" km","distance")+tile(n0(x.vmax)+" km/h","top speed")+sdt:"")+tile(n0(d.minutes.length),`clips · ${x.recent||0} Recent, ${x.saved||0} Saved`);
    $("#dsrc").innerHTML=src&&src.tess>0?`Route and speed: ${Math.round(src.cam*100)}% from TeslaCam (a point every second), ${Math.round(src.tess*100)}% from Tessie (a point every ~30 s)`:"";
    const dp=$("#dpend");if(d.pending>0){const tot=d.minutes.length,dn=Math.max(0,tot-d.pending),pc=tot?Math.round(100*(dn+.35)/tot):null,tx=`Reading the telemetry from the video (first time only): ${n0(d.pending)} of ${n0(tot)} minutes still to read…`;if($("#dptx",dp)){$("#dptx",dp).textContent=tx;setPbar(dp,pc)}else dp.innerHTML=`<div class="card ixb"><div style="flex:1;min-width:0"><b id="dptx">${esc(tx)}</b>${pbar(pc)}</div></div>`}else dp.innerHTML=""};
  const pts=()=>{const s=S(),o=[];for(let i=0;i<s.v.length;i++)if(s.lat[i]!=null&&Math.abs(s.lat[i])>1)o.push(i);return o};
  const clk=i=>lclock(it().t0+i,it().lo);                              // the local clock text of second i of the drive (display only)
  // second i of the drive (UTC) -> the minute of footage that holds it and the second inside it; a hole in the footage goes to the next minute
  // every minute of the span, the minutes with video as they are and a black one (no video) wherever the recording has a hole: the clock runs on through it. A drive spans its whole Tessie
  // record (a drive with no footage at all is all black); a stop or a recording spans from its first to its last minute (the car asleep leaves holes in Recent).
  const cont=()=>{const x=it(),real=d.minutes.slice().sort((a,b)=>a.off-b.off),drv=!!opts.tessie||x.kind==="drive";
    if(!real.length&&!drv)return [];
    const s0=drv?Math.min(0,real.length?real[0].off:0):real[0].off,s1=drv?Math.max(Math.round(x.t1-x.t0),real.length?real[real.length-1].off+60:0):real[real.length-1].off+60,ref=real[0],
      carMs=st=>Date.parse(st.slice(0,10)+"T"+st.slice(11).replace(/-/g,":")+"Z"),
      baseLoc=ref&&ref.loc?Date.parse(ref.loc+"Z")-ref.off*1000:Date.parse((x.start||"").slice(0,19)+"Z"),baseCar=ref?carMs(ref.stamp)-ref.off*1000:baseLoc;
    if(!(baseLoc>0))return real;
    const mk=(o,len)=>({stamp:new Date(baseCar+o*1000).toISOString().slice(0,19).replace("T","_").replace(/:/g,"-"),off:o,len,loc:new Date(baseLoc+o*1000).toISOString().slice(0,19),cams:[],syn:true,src:"gap"}),out=[];let c=s0;
    const HOLE=(+cfg("teslacam.park_end_s")||21600);      // the car slept longer than this (a night): no black minutes for it, the minutes before and after it follow one another
    real.forEach(m=>{if(m.off-c>HOLE&&out.length)c=m.off;while(m.off-c>5){const len=Math.min(60,m.off-c);out.push(mk(c,len));c+=len}out.push(m);c=Math.max(c,m.off+60)});
    while(s1-c>5){const len=Math.min(60,s1-c);out.push(mk(c,len));c+=len}
    return out};
  const seekIdx=i=>{if(!player)return;const ms=cont();let b=null;for(const m of ms){if(m.off<=i)b=m;else break}if(!b)b=ms[0];if(b)player.seekAt(b.stamp,Math.max(0,Math.min(59,i-b.off)))};
  // the label on the video: the short place ("Main Beach, QLD") and the local time with its zone ("Sun 11 Oct 2026 12:13PM AEST"); the zone is worked out from the minute itself, so it changes where the clock does
  // a minute with no place of its own (a Sentry minute: no GPS read) carries the place the page names for the park, so the label says what the heading says
  const parkPlace=()=>{const x=it();return x&&x.kind==="stopped"?parkedAt(nameAt(places,x.p0)||nameAt(places,x.p1)||"")||"":""};
  const placeTime=(m,sec)=>{if(!m||!m.loc)return null;const base=Date.parse(m.loc+"Z");if(!(base>0))return null;const dt=new Date(base+Math.floor(sec)*1000),h=dt.getUTCHours(),lo=Math.round((base/1000-(it().t0+m.off))/900)*900;
    return{a:m.at||parkPlace(),b:DOW[dt.getUTCDay()]+" "+dt.getUTCDate()+" "+MON[dt.getUTCMonth()]+" "+dt.getUTCFullYear()+" "+(h%12||12)+":"+String(dt.getUTCMinutes()).padStart(2,"0")+(h<12?"AM":"PM")+" "+zlab(lo)}};
  // a strip of the span: coloured where there is video, black where there is none; click to go there
  const covStrip=ms=>{const el=$("#dcov");if(!el)return;const tot=ms.reduce((a,m)=>a+(m.len||60),0);
    if(ms.length<2){el.innerHTML="";return}
    const gaps=ms.some(m=>m.syn||!(m.cams&&m.cams.length));      // the bar is always there (one block a minute: click one to play it); the note about black parts only where there are some
    el.innerHTML=`<div class="covbar" title="${gaps?"Black: no video for this time":"One block for each minute of video: click one to play it"}. Shift-click a second block to select the minutes between, and save them as a Saved clip.">${ms.map(m=>`<i class="${m.cams&&m.cams.length?"on":"off"}" style="flex:${m.len||60}" data-o="${m.off}" title="${esc(clockHM(m.loc)+(m.cams&&m.cams.length?"":" · no video"))}"></i>`).join("")}</div><div class="covsel" id="dcsel" hidden></div>`;
    // Shift-click a block: the minutes from the one last clicked (or playing) to it are selected; the bar under the strip moves them from Recent into a Saved clip (their files are renamed on their drive, an event.json is written)
    const inSel=o=>!!covSel&&o>=Math.min(covSel.a,covSel.b)&&o<=Math.max(covSel.a,covSel.b),selMs=()=>ms.filter(m=>!m.syn&&m.cams&&m.cams.length&&inSel(m.off));
    const selPaint=()=>{$$("#dcov i",host).forEach(b=>b.classList.toggle("sel",inSel(+b.dataset.o)));const bx=$("#dcsel",host),l=selMs();
      if(!bx)return;if(!l.length){bx.hidden=true;bx.innerHTML="";return}bx.hidden=false;
      const tx=`<b>${l.length} minute${l.length>1?"s":""}</b> selected · ${esc(clockHM(l[0].loc))} – ${esc(clockHM(l[l.length-1].loc))}`;
      bx.innerHTML=covAsk?`<span>${tx}. <b>Move them from Recent into a new Saved clip?</b> The video is moved on its drive, not copied.</span><label class="sub" style="display:flex;gap:6px;align-items:center">Reason <select id="dcrs">${SAVE_REASONS.map(([k,l])=>`<option value="${k}">${esc(l)}</option>`).join("")}</select></label><button class="btn sm pri" id="dcgo">Move to Saved</button><button class="btn sm" id="dcno">Cancel</button>`
        :`<span>${tx}${covNote?` · <span style="color:${/rror|not |cannot|No /.test(covNote)?"var(--bad)":"var(--ok)"}">${esc(covNote)}</span>`:""}</span><button class="btn sm" id="dcsv" title="Makes a Saved clip of these minutes, so the car's rolling buffer cannot overwrite them">Save as a Saved clip</button><button class="btn sm" id="dcx">Clear</button>`;
      const on=(id,f)=>{const x=$("#"+id,bx);if(x)x.onclick=f};
      on("dcx",()=>{covSel=null;covNote="";selPaint()});on("dcsv",()=>{covAsk=true;covNote="";selPaint()});on("dcno",()=>{covAsk=false;selPaint()});
      on("dcgo",async()=>{const st=selMs().map(m=>m.stamp),why=($("#dcrs",bx)||{}).value||"";covAsk=false;covNote="Moving…";selPaint();let j;
        try{j=await (await fetch("/api/clips/save_minutes",{method:"POST",body:JSON.stringify({stamps:st,confirm:true,reason:why})})).json()}catch(e){j={error:e.message}}
        if(j.error){covNote=j.error;selPaint();return}
        covNote="Saved as "+j.event+" on "+drName(j.role);bust("tc/clips");selPaint();setTimeout(()=>location.reload(),1500)})};
    $$("#dcov i",host).forEach(b=>{b.onclick=e=>{const o=+b.dataset.o;
        if(e.shiftKey){covSel={a:covSel?covSel.a:(covAnchor!=null?covAnchor:covOn!=null?covOn:o),b:o};covAsk=false;covNote="";selPaint();return}
        covAnchor=o;covSel=null;covAsk=false;covNote="";selPaint();seekIdx(o)};
      if(covOn!=null&&+b.dataset.o===covOn)b.classList.add("now")});
    selPaint()};
  const cursor=sec=>{const i=Math.max(0,Math.min(S().v.length-1,Math.round(sec)));if(map)map.cursor(i);if(chart)chart.cursor(i)};
  // the block of the bar for the minute that is playing turns yellow
  let SGALL=null;       // every speed sign of the span, once read: {t (second of the span), text, conf, lat (m off the car's line)}
  const sgNear=(t,text,g)=>(SGALL||[]).filter(e=>e.g!==g&&Math.abs(e.t-t)<=15).map(e=>({text:e.text,conf:e.conf,lat:e.lat,dt:e.t-t}));
  // the reasons the car writes into a Saved clip's event.json (nothing else is valid), with the page's own words
  const SAVE_REASONS=[["user_interaction_dashcam_icon_tapped",REASON.user_interaction_dashcam_icon_tapped||"Dashcam icon tapped"],["user_interaction_dashcam_launcher_action_tapped",REASON.user_interaction_dashcam_launcher_action_tapped||"Dashcam launcher tapped"],["user_interaction_honk",REASON.user_interaction_honk||"Horn"],["vehicle_auto_emergency_braking",REASON.vehicle_auto_emergency_braking||"Emergency braking"]];
  let covOn=null,covSel=null,covAnchor=null,covAsk=false,covNote="";const covNow=off=>{if(covOn===off)return;covOn=off;$$("#dcov i",host).forEach(b=>b.classList.toggle("now",+b.dataset.o===off))};
  const events=()=>{if(opts.rvtab||evShown||!d.events||!d.events.length||!live())return;evShown=true;
    $("#dev").innerHTML=`<h2>Saved clips and Sentry events in this drive</h2><div class="evs">${d.events.map(v=>`<button class="evc" data-u="${v.t}">${v.clips?sentryThumb(Object.assign({},v,{role}),v.folder):v.thumb?`<img alt="" decoding="async" loading="lazy" src="/footage/${role}/${v.folder}/${v.id}/thumb.png" onerror="this.style.visibility='hidden'">`:'<div class="noimg"></div>'}<b>${hms(v.ts)}</b><span>${esc(v.folder==="SavedClips"?"Saved":"Sentry")} · ${esc(reason(v.reason))}</span><span>${esc(v.city||"")}</span></button>`).join("")}</div>`;
    lazyThumbs($("#dev"));
    // picking an event (a card, or the page opened on it from a list): the video goes to its moment, the camera that detected it is marked, its card is the picked one
    const pickEv=(k,auto)=>{const v=d.events[k],ix=Math.round(+v.t-it().t0);if(ix<0||ix>=S().v.length){if(!auto)goMoment(+v.t,v.id);return}      // a saved clip keeps minutes from before it was saved: one that was saved after this drive ended is not in this video, its own page is
      const sn=v.folder==="SentryClips";if(player&&player.setEvent)player.setEvent(sn?EVCAM[v.cam]||"front":"",sn?Date.parse(v.cts||v.ts):0);
      $$("#dev .evc").forEach((x,j)=>x.classList.toggle("on",j===k));if(player){seekIdx(ix);if(!auto)$("#dvid").scrollIntoView({block:"nearest"})}};      // opened on the event: the page is already there, no jump
    $$("#dev .evc").forEach((b,k)=>b.onclick=()=>pickEv(k));
    if(opts.ev){const k=d.events.findIndex(v=>v.id===opts.ev);opts.ev=null;if(k>=0)pickEv(k,true)}};
  RVAPI={cursor:i=>cursor(i),seek:i=>seekIdx(i),series:()=>S(),t0:()=>it().t0,clk:i=>clk(i),focus:f=>{if(chart&&chart.focus)chart.focus(f)},lanes:l=>{if(chart&&chart.lanes)chart.lanes(l);else pendL=l},zoom:(a,b)=>{if(chart&&chart.view)chart.view(a,b)},limit:(a,b)=>{if(chart&&chart.limit)chart.limit(a,b)},map:(a,b,p)=>{if(map&&map.section){map.section(a,b);map.pins(p||[])}else pendM=[a,b,p]},live:()=>live(),saved:()=>{const r=[];d.minutes.filter(m=>m.src==="saved").forEach(m=>{const a=it().t0+m.off,b=a+60,l=r[r.length-1];if(l&&a-l[1]<=2)l[1]=b;else r.push([a,b])});return r}};
  // what the telemetry bar covers: the whole period (a drive, or the whole parked time) or only the time of the video clips; where the two are the same the button is hidden
  let fit=lsGet("tc.fit","full");
  const FITW='<svg width="18" height="14" viewBox="0 0 18 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2v10M16 2v10M2 7h14M5 4.5 2 7l3 2.5M13 4.5 16 7l-3 2.5"/></svg>',
    FITV='<svg width="18" height="14" viewBox="0 0 18 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="5" y="2" width="8" height="10" rx="1.5"/><path d="M1.5 7h3M13.5 7h3M2.5 5 1.5 7l1 2M15.5 5l1 2-1 2"/></svg>';
  const applyFit=()=>{if(!chart||!chart.limit)return;const rm=d.minutes.filter(m=>m.cams&&m.cams.length&&!m.syn),N=S().v.length-1,
      clips=rm.length?[Math.min(...rm.map(m=>m.off)),Math.max(...rm.map(m=>m.off+(m.len||60)))]:null,
      full=it().span?(clips?[Math.min(it().span[0],clips[0]),Math.max(it().span[1],clips[1])]:it().span):null,      // the bar is aligned with the clips, not with the heading: the minute that holds the start or the end of the row is all in it
      
      diff=!!clips&&(full?(clips[0]>full[0]+2||clips[1]<full[1]-2):(clips[0]>2||clips[1]<N-2)),b=$("#dfit"),on=diff&&fit==="clips";
    if(b){b.hidden=!diff;b.innerHTML=on?FITV:FITW;b.title=on?"Telemetry: only the time of the video clips (click for the whole period)":"Telemetry: the whole period (click for only the time of the video clips)";b.setAttribute("aria-label",b.title);b.classList.toggle("on",on);b.onclick=()=>{fit=fit==="clips"?"full":"clips";lsSet("tc.fit",fit);applyFit()}}
    const sp=on?clips:full;if(sp)chart.limit(sp[0],sp[1]);else chart.limit(null)};
  const build=()=>{if(!live())return;fill();const s=S(),idx=pts();
    if(RVOV)RVOV();
    const hasTel=!!(s&&s.v&&s.v.length>1);      // the telemetry bar stays for a park too (nothing moves, but it is the time line: pick a point on it to watch from there)
    $("#dmapc").hidden=!idx.length;$("#dchc").hidden=!hasTel;
    if(idx.length){if(!map)map=driveMap($("#dmap"),s,idx,seekIdx,$("#dleg"));else map.update(s,idx);if(pendM&&map.section){map.section(pendM[0],pendM[1]);map.pins(pendM[2]||[]);pendM=null}}
    if(hasTel){if(!chart){chart=telemChart($("#dch"),$("#dtip"),s,seekIdx,clk);if(pendL&&chart.lanes){chart.lanes(pendL);pendL=null}}else chart.update(s)}
    {const ev=opts.events||(d.events||[]).map(v=>({u:v.t,label:(v.folder==="SavedClips"?"Saved":"Sentry")+(v.reason?" · "+reason(v.reason):"")})),em=ev.map(e=>({i:Math.round(e.u-it().t0),label:e.label})).filter(e=>e.i>=0&&e.i<S().v.length);      // the red lines: Saved clips and Sentry events, where they happened (a page that is not told which, shows those the server found for it)
    chart&&chart.events&&chart.events(em);map&&map.events&&map.events(em)}
    {const t0=it().t0,t1=it().t1;api("alerts").then(j=>{if(!live()||!map||!map.alerts)return;map.alerts((j.episodes||[]).filter(e=>e.t0>=t0-30&&e.t0<=t1+30).map(e=>({i:Math.round(e.t0-t0),label:e.title+" · "+e.hm+(e.category?" · "+e.category:"")})))}).catch(()=>{})}      // the car's own alerts on the map, as the horns are
    applyFit();
    const playable=d.minutes.filter(m=>m.cams&&m.cams.length);
    const allM=cont(),blackDrive=!playable.length&&!d.minutes.length&&allM.length>0;      // a drive Tessie knows, with no footage at all: all black
    if(!player&&(playable.length||blackDrive)){const mm=allM,cams={},meta={},syn={},len={};mm.forEach(m=>{cams[m.stamp]=m.cams||[];meta[m.stamp]=m;if(m.syn){syn[m.stamp]=1;len[m.stamp]=m.len}});covStrip(mm);
      player=clipPlayer($("#dvid"),{stamps:mm.map(m=>m.stamp),cams,syn,len,still:stillSrc,trig:opts.trig,
        hot:opts.hot,signInfo,hide:asideSign,doubt:(st,g)=>{const sr=S(),m=meta[st];if(!sr||!m||!SGALL)return null;const t=m.off+g.s0;const sp=k=>{const x=sr.v[Math.round(t+k)];return x==null?null:x};return hudTrust(g,sp,sgNear(t,g.text,g),hudSpike(t,g.text,SGALL,sp),hudJump(t,g.text,SGALL,sp)).t<HUD_DOUBT},
        gear:(st,sec)=>{const sr=S(),m=meta[st],g=sr&&sr.gear&&m?sr.gear[m.off+Math.floor(sec)]:null;return g===1||g===2||g===3?g:0},      // the car's gear (1 Drive, 2 Reverse, 3 Neutral); anything else, or none read, is Park
        parked:(st,sec)=>{const x=it(),sr=S(),m=meta[st];if(x&&x.kind==="stopped")return true;if(!sr||!m)return false;const i=m.off+Math.floor(sec),g=sr.gear?sr.gear[i]:null;if(g===0)return true;if(g===1||g===2||g===3)return false;return sr.v[i]==null||sr.v[i]<1},      // a parked page, or the car in Park (or no gear read and not moving): no speed, no limit sign over the video
        tele:(st,sec)=>{const sr=S(),m=meta[st];if(!sr||!m)return null;const i=m.off+Math.floor(sec);return sr.v[i]==null?null:{v:sr.v[i],blk:sr.blk[i]||0}},
        where:(st,sec)=>{const sr=S(),m=meta[st];if(!sr||!m||!sr.lat)return null;const i=m.off+Math.floor(sec);return sr.lat[i]!=null&&sr.lon[i]!=null?{lat:sr.lat[i],lon:sr.lon[i]}:null},
        url:(st,c)=>meta[st].src==="saved"?`/footage/${role}/SavedClips/${meta[st].ref}/${st}-${c}.mp4`:meta[st].src==="sentry"?`/footage/${role}/SentryClips/${meta[st].ref}/${st}-${c}.mp4`:`/footage/${role}/RecentClips/${st}-${c}.mp4`,
        loc:Object.fromEntries(mm.map(m=>[m.stamp,m.loc])),onAt:(st,sec)=>{cursor(meta[st].off+sec);covNow(meta[st].off);signPic(meta[st].off+sec)},info:(st,sec)=>placeTime(meta[st],sec),head:""})}
    else if(!player&&!playable.length&&d.minutes.length){const mm=d.minutes,meta={};mm.forEach(m=>{meta[m.stamp]=m});      // the video is on no connected drive: its stills play in the same place, one picture where the video shows six, with the same map and chart
      player=stillViewer($("#dvid"),{signInfo,stamps:mm.map(m=>m.stamp),roles:opts.roles,loc:Object.fromEntries(mm.map(m=>[m.stamp,m.loc])),head:"",
        onAt:(st,sec)=>{if(meta[st]){cursor(meta[st].off+sec);signPic(meta[st].off+sec)}},onSign:(st,sec,g)=>{if(!st){allPins();return}if(map&&map.pins&&meta[st])map.pins([{i:Math.round(meta[st].off+sec),cat:g.kind==="school"?"school":"speed",text:g.text,side:g.side}])}})}
    else if(!playable.length)$("#dvid").innerHTML='<div class="sub">No video for this time on a connected drive.</div>';
    events();signsOn(playable.length>0)};
  // the speed-limit signs read in these minutes: every one is drawn on the map where it was seen, and (beside a video) listed above it, each one jumping the video to it
  let sgDone=false,SGRERUN=()=>{},SGFB=null,SGDOPEN=false;      // SGRERUN: read the signs again (after an answer); SGFB: the sign (its index) whose answer form is open; SGDOPEN: the list of removed signs is open
  const SGSTD=["08:00-09:30","14:30-16:00"],SCHC={};      // SGSTD: the NSW standard school zone hours, assumed when a plate cannot be read; SCHC: "day|lat,lon" -> {state, school_day} from /api/schoolday
  const signsOn=async list=>{if(sgDone||opts.review||!live()||!d.minutes.length)return;sgDone=true;const st=d.minutes.map(m=>m.stamp),by={};d.minutes.forEach(m=>{by[m.stamp]=m});
    const get=(x)=>Promise.all(Array.from({length:Math.ceil(st.length/80)},(_,c)=>fetch("/api/signs?stamps="+st.slice(c*80,c*80+80).join(",")+x).then(r=>r.json()).catch(()=>({}))));
    const [parts,dparts]=await Promise.all([get(""),get("&dismissed=1")]);
    if(!live())return;const SG=Object.assign({},...parts),L=[],DIS=[];Object.keys(SG).sort().forEach(k=>{if(by[k])(SG[k]||[]).forEach(g=>L.push([by[k],g]))});
    const SGD=Object.assign({},...dparts);Object.keys(SGD).sort().forEach(k=>{if(by[k])(SGD[k]||[]).forEach(g=>DIS.push([by[k],g]))});
    SGRERUN=()=>{sgDone=false;signsOn(list)};if(!L.length&&!DIS.length)return;
    allPins=()=>{if(map&&map.pins)map.pins(L.filter(([m,g])=>g.text&&!asideSign(m.stamp,g)).map(([m,g])=>({i:Math.round(m.off+g.s0),cat:g.kind==="school"?"school":"speed",text:g.text,side:g.side})))};allPins();
    // each sign with the speed the car was doing as it passed it and the limit before it: over the limit that was in force (the sign before, else its own) by more than SPEEDTOL km/h is speeding
    const SL=L.filter(([m,g])=>g.text&&g.kind!=="school").sort((a,b)=>(a[0].off+a[1].s0)-(b[0].off+b[1].s0)),V=S().v;
    // a sign the car did not answer (read well below the speed it holds, and it holds it: a side road's or an exit's limit seen from the main road) is not a limit the car was under: it is not the "prior" limit
    // of the next sign and it is not speeding
    SGALL=SL.map(([m,g])=>({g,t:m.off+g.s0,text:g.text,conf:g.conf,lat:hudLat(g)}));
    const trOf=(m,g)=>{const t=m.off+g.s0,sp=k=>{const x=V[Math.round(t+k)];return x==null?null:x};return hudTrust(g,sp,sgNear(t,g.text,g),hudSpike(t,g.text,SGALL,sp),hudJump(t,g.text,SGALL,sp))},TR=new Map(SL.map(e=>[e[1],trOf(e[0],e[1])])),DB=new Map(SL.map(e=>[e[1],TR.get(e[1]).t<HUD_DOUBT])),SLK=SL.filter(e=>!DB.get(e[1]));
    SL.forEach(([m,g])=>{const t=m.off+g.s0,dbt=DB.get(g);let pr=null;for(let q=SLK.length-1;q>=0;q--){const e=SLK[q];if(e[1]===g)continue;const d=t-(e[0].off+e[1].s0);if(d<0)continue;if(d>1200)break;if(d>3||e[1].text!==g.text){pr=e[1].text;break}}
      let sp=null;for(const dd of [0,1,-1,2,-2]){const x=V[Math.round(t)+dd];if(x!=null){sp=x;break}}
      SGCTX.set(m.stamp+"|"+g.s0+"|"+g.text+"|"+g.side,{sp,pr,dbt,why:TR.get(g).why,off:dbt&&TR.get(g).why==="lat"&&(pr!=null?+pr:sp)!=null&&+g.text>(pr!=null?+pr:sp),over:!dbt&&sp!=null&&sp>(+(pr||g.text)||999)+SPEEDTOL})});
    const sgRedraw=()=>{
    SGPIC=L.filter(([m,g])=>g.f&&g.text&&!asideSign(m.stamp,g)).map(([m,g])=>({a:m.off+g.s0,b:m.off+(g.s1!=null?g.s1:g.s0),f:g.f,pos:g.pos,text:g.text}));allPins();      // the verdicts are in: the ignored signs leave the map
    if(player&&player.refresh)player.refresh();
    const el=$("#dsgl");if(!list||!el)return;
    const at=(m,g)=>new Date(Date.parse(((m.loc)||m.stamp.slice(0,10)+"T"+m.stamp.slice(11).replace(/-/g,":"))+"Z")+Math.floor(g.s0)*1000).toISOString().substr(11,8);
    const LV=L.map((x,j)=>[x,j]).filter(([x])=>!asideSign(x[0].stamp,x[1])),HN=L.filter(([m,g])=>{const w=(SGCTX.get(m.stamp+"|"+g.s0+"|"+g.text+"|"+g.side)||{}).why;return w==="ovr"||w==="spk"}).length;
    const MW=Math.max(0,...L.map(([m,g])=>(at(m,g)+" - "+g.text+" ("+SGWHY.spk+")").length))+5;      // as wide as the longest label there could be: it never changes width as signs are shown or hidden
    const ctx=(m,g)=>SGCTX.get(m.stamp+"|"+g.s0+"|"+g.text+"|"+g.side)||{};
    el.innerHTML=`<div class="bar" style="width:100%;margin:0 0 4px"><span class="sub sgtg" id="dsgt" role="button" tabindex="0" title="Show or hide the signs" style="cursor:pointer"><i id="dsgi" style="font-style:normal">▾</i> Signs read in this video:</span><span style="margin-left:auto;display:flex;gap:6px;align-items:center">${TSZ.map(([k,t])=>`<button class="chip" data-gs="${k}">${t}</button>`).join("")}</span></div><span id="dsgb" style="display:contents"><select id="dsel" style="width:${MW}ch;max-width:100%"><option value="">${n0(LV.length)} read</option>${LV.map(([[m,g],j])=>`<option value="${j}">${at(m,g)} - ${esc(g.text)}${(c=>c.dbt?" ("+(SGWHY[c.why]||"not held")+")":"")(ctx(m,g))}</option>`).join("")}</select>${HN?`<button class="chip qsg${SASIDE?" on":""}" id="dsas" aria-pressed="${SASIDE}" aria-label="Questionable signs" title="${SASIDE?"Questionable signs are shown: click to hide them":"Questionable signs are hidden: click to show them"}. These are readings that are false: overridden by a surer sign, or far above the signs either side of them.">${qSign(SASIDE)}</button>`:""}</span>`;
    // what was seen: the picture of each sign beside what the page worked out about it (the speed the car held, how far off the car's line it stood, how sure, why it is set aside)
    const gc=$("#dsgc");
    // a limit sign near a school board is the zone's own limit; a sign the person answered "school zone" / "not a school zone" is that
    const boardOf=j=>{const [m,g]=L[j];if(g.kind==="school")return L[j];if(g.zone===false)return null;const t=m.off+g.s0;let b=null,bd=1e9;L.forEach(([bm,bg])=>{if(bg.kind!=="school")return;const dd=Math.abs(bm.off+bg.s0-t);if(dd<=8&&dd<bd){bd=dd;b=[bm,bg]}});return b};
    const inZone=j=>{const g=L[j][1];return g.kind==="school"||g.zone===true||(g.zone!==false&&!!boardOf(j))};
    const sdKey=j=>{const [m,g]=L[j],sr=S(),i0=m.off+Math.floor(g.s0);let la=null,lo=null;if(sr&&sr.lat)for(const dd of [0,1,-1,2,-2,3,-3]){const q=i0+dd;if(sr.lat[q]!=null&&sr.lon[q]!=null){la=sr.lat[q];lo=sr.lon[q];break}}return la==null?null:(m.loc||m.stamp.slice(0,10)).slice(0,10)+"|"+la.toFixed(4)+"|"+lo.toFixed(4)};
    // "School zone · 8–9:30 am · 2:30–4 pm · school day · in force": the plate's hours (else the NSW standard, said so), whether that day is a school day where the car was (term dates of that state), and whether the hours cover the time of the sign
    const sdLine=j=>{const [m,g]=L[j],b=boardOf(j),tm=b&&b[1].times&&b[1].times.length?b[1].times:null,k=sdKey(j),res=k?SCHC[k]:null;
      const hrs=tm||(res&&res.state==="NSW"?SGSTD:null),hh=at(m,g),cm=+hh.slice(0,2)*60+ +hh.slice(3,5),mins=x=>{const q=/^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(x);return q?[+q[1]*60+ +q[2],+q[3]*60+ +q[4]]:null},inH=hrs?hrs.map(mins).filter(Boolean).some(r=>cm>=r[0]&&cm<r[1]):null;
      const day=!k?"school day unknown (no position)":!res?"checking the school calendar…":res.school_day==null?"school day unknown"+(res.state?" ("+res.state+" has no calendar for this date)":""):res.school_day?"school day":"not a school day";
      const verdict=res&&res.school_day===false?"not in force":res&&res.school_day&&hrs?(inH?"in force at "+hh.slice(0,5):"outside the hours at "+hh.slice(0,5)):"";
      return "School zone"+(hrs?" · "+schoolHours(hrs)+(tm?"":" (standard hours assumed)"):" · hours not readable")+" · "+day+(verdict?" · "+verdict:"")};
    const fbTag=g=>!g.fb?"":g.fb.r==="speed"?`you set ${g.fb.v} (read ${g.fb.was})`:g.fb.r==="school"?"you: a school zone":"you: not a school zone";
    const REASONS=[["speed","Wrong speed"],["school","Right speed, it is a school zone"],["notschool","Right speed, not a school zone"],["none","Not a speed sign (a red rear light, a bumper…)"]];
    const SPDS=[10,20,30,40,50,60,70,80,90,100,110,130];
    // asked in a floating box under the card (absolutely placed inside the grid, so no card moves)
    const form=(j)=>{const [m,g]=L[j],cur=g.fb?g.fb.r:"",was=g.fb?g.fb.was:g.text;
      return `<div class="card sgfb sgpop" id="sgfb"><div class="sgfbh"><span class="sgfbt">${g.f?sgCut(g.f,g.pos,"Speed limit "+was):""}</span><b>${esc(was)}</b><span class="sub">${at(m,g)}</span></div>
        <label>What is wrong with it? <select id="fbr"><option value="">Choose a reason…</option>${REASONS.map(([v,t])=>`<option value="${v}"${v===cur?" selected":""}>${t}</option>`).join("")}</select></label>
        <label id="fbsw"${cur==="speed"?"":" hidden"}>It really says <select id="fbs">${SPDS.map(v=>`<option${g.fb&&g.fb.v===v?" selected":""}>${v}</option>`).join("")}</select></label>
        <div class="sgfbb"><button class="btn pri sm" id="fbok"${cur?"":" disabled"}>Save</button><button class="btn sm" id="fbno">Cancel</button>${g.fb?'<button class="btn sm" id="fbund" title="Take my answer back: the sign goes back to what was read">Undo my answer</button>':""}</div></div>`};
    const post=async b=>{try{await fetch("/api/signfeedback",{method:"POST",body:JSON.stringify(b)})}catch(e){}SGFB=null;SGRERUN()};
    if(gc)gc.innerHTML=(LV.length?`<div class="evs sgks">${LV.map(([[m,g],j])=>{const c=ctx(m,g),lat=hudLat(g),why=c.dbt?SGWHY[c.why]||"not held":"",zn=inZone(j);
      return `<button class="evc sgk${c.dbt?" faded":""}${g.fb?" fixed":""}" data-j="${j}">${g.f?sgCut(g.f,g.pos,"Speed limit "+g.text):'<div class="noimg">no picture kept</div>'}<span class="sgx" role="button" tabindex="0" data-sgx="${j}" title="${g.fb?"You answered about this sign: click to change it":"Not right? Say why"}">${g.fb?"✎":"✕"}</span><b>${esc(g.text)}${g.side==="R"?" (right side)":""}</b><span>${at(m,g)}${c.sp!=null?" · car "+n0(c.sp)+" km/h":""}</span>${lat!=null?`<span>${n0(lat,1)} m ${g.fx<.5?"left":"right"} of the car's line</span>`:""}<span>seen ${g.n}× · sure ${n0(g.conf)}%</span>${zn?`<span class="sgz" data-sd="${j}">${esc(sdLine(j))}</span>`:""}${g.fb?`<span class="sgfbl">${esc(fbTag(g))}</span>`:""}${why?`<span class="mis">${esc(why)}</span>`:""}</button>${SGFB===j?form(j):""}`}).join("")}</div>`:"")
      +(DIS.length?`<details class="sgdis" id="sgdis"${SGDOPEN?" open":""} style="margin-top:8px"><summary class="sub">${n0(DIS.length)} removed as not speed signs</summary><div class="evs sgks">${DIS.map(([m,g],q)=>`<div class="evc sgd faded">${g.f?sgCut(g.f,g.pos,"Not a sign"):'<div class="noimg">no picture kept</div>'}<b>${esc(g.fb.was)}</b><span>${at(m,g)}</span><button class="btn sm" data-undo="${q}">Put back</button></div>`).join("")}</div></details>`:"");
    // the school calendar of where the car was, asked once per day and place; the lines fill in as the answers come
    const sdAsk=()=>{if(!gc)return;$$("[data-sd]",gc).forEach(x=>{const j=+x.dataset.sd,k=sdKey(j);if(!k||k in SCHC)return;SCHC[k]=null;const [day,la,lo]=k.split("|");fetch("/api/schoolday?date="+day+"&lat="+la+"&lon="+lo).then(r=>r.json()).then(r=>{SCHC[k]=r||{};$$("[data-sd]",gc).forEach(y=>{y.textContent=sdLine(+y.dataset.sd)})}).catch(()=>{SCHC[k]={}})})};sdAsk();
    $$("[data-sgx]",gc||document).forEach(x=>{const open=e=>{e.stopPropagation();e.preventDefault();SGFB=SGFB===+x.dataset.sgx?null:+x.dataset.sgx;sgRedraw()};x.onclick=open;x.onkeydown=e=>{if(e.key==="Enter"||e.key===" ")open(e)}});
    if(SGFB!=null&&L[SGFB]&&gc){const [m,g]=L[SGFB],r=$("#fbr",gc),sw=$("#fbsw",gc),ok=$("#fbok",gc);
      r.onchange=()=>{sw.hidden=r.value!=="speed";ok.disabled=!r.value};
      ok.onclick=()=>post({stamp:m.stamp,s0:g.s0,s1:g.s1,text:g.fb?g.fb.was:g.text,reason:r.value,speed:r.value==="speed"?+$("#fbs",gc).value:undefined});
      $("#fbno",gc).onclick=()=>{SGFB=null;sgRedraw()};const u=$("#fbund",gc);if(u)u.onclick=()=>post({stamp:m.stamp,s0:g.s0,text:g.fb.was,clear:true});
      const f=$("#sgfb",gc),cd=$(`[data-j="${SGFB}"]`,gc);if(f&&cd){const gr=cd.parentNode;f.style.left=Math.max(0,Math.min(cd.offsetLeft,gr.clientWidth-f.offsetWidth))+"px";f.style.top=(cd.offsetTop+cd.offsetHeight-6)+"px";if(f.scrollIntoView)f.scrollIntoView({block:"nearest"})}}
    $$("[data-undo]",gc||document).forEach(b=>b.onclick=()=>{const [m,g]=DIS[+b.dataset.undo];post({stamp:m.stamp,s0:g.s0,text:g.fb.was,clear:true})});
    const dd=$("#sgdis",gc||document);if(dd)dd.ontoggle=()=>{SGDOPEN=dd.open};
    const goSign=j=>{if(j===""||j==null){allPins();return}const [m,g]=L[+j];const bs=g.bs!=null?g.bs:g.s0;if(player)player.seekAt(m.stamp,Math.max(0,Math.floor(bs)));cursor(m.off+Math.floor(bs));if(map&&map.pins)map.pins([{i:Math.round(m.off+g.s0),cat:g.kind==="school"?"school":"speed",text:g.text,side:g.side}])};
    const sl=$("#dsel",el);sl.onchange=()=>goSign(sl.value);
    $$("#dsgc .sgk").forEach(b=>b.onclick=()=>{goSign(b.dataset.j);if($("#dsel"))$("#dsel").value=b.dataset.j;$$("#dsgc .sgk").forEach(x=>x.classList.toggle("on",x===b));$("#dvid").scrollIntoView({block:"nearest"})});
    const ab=$("#dsas",el);if(ab)ab.onclick=()=>{SASIDE=!SASIDE;lsSet("tc.signaside",SASIDE?"1":"0");sgRedraw()};
    // Hide / Normal, as on the telemetry: Hide leaves only the heading, the list and the pictures of the signs go; remembered
    const setGs=k=>{SGSZ=k==="h"?"h":"n";lsSet("tc.sgsz",SGSZ);const gi=$("#dsgi",el);if(gi)gi.textContent=SGSZ==="h"?"▸":"▾";$$("[data-gs]",el).forEach(b=>b.classList.toggle("on",b.dataset.gs===SGSZ));const bx=$("#dsgb",el);if(bx)bx.style.display=SGSZ==="h"?"none":"contents";if(gc)gc.style.display=SGSZ==="h"?"none":""};
    $$("[data-gs]",el).forEach(b=>b.onclick=()=>setGs(b.dataset.gs));const tg=$("#dsgt",el);if(tg){tg.onclick=()=>setGs(SGSZ==="h"?"n":"h");tg.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setGs(SGSZ==="h"?"n":"h")}}}setGs(SGSZ)};
    sgRedraw()};
  const SPEEDTOL=3,SGCTX=new Map();let allPins=()=>{};
  // A sign read OFF our road (a ramp's or a side road's: its trust fell for where it stands) that shows a higher speed than the one in force is ignored: not on the map, not beside the video.
  // A sign that is set aside is left out of the map, the badges beside the video and the list: one read OFF our road that shows a higher speed than the one in force, and (unless the person asks for them) one a
  // stronger sign read at the same time overrode (why "ovr"), and one read between much lower signs (why "spk"). SASIDE: the person asked to see the overridden ones (remembered).
  let SASIDE=lsGet("tc.signaside","0")==="1";let SGSZ=lsGet("tc.sgsz","n");
  const asideSign=(st,g)=>{const c=SGCTX.get(st+"|"+g.s0+"|"+g.text+"|"+g.side);return !!(c&&(c.off||((c.why==="ovr"||c.why==="spk")&&!SASIDE)))};
  // the picture of the sign being passed (cut from the full-size frame), bottom left of the map: signs with a picture, not ignored, within 1.5 s of the video's second; [{a, b, f}] by drive second
  let SGPIC=[],sgpF="";
  const signPic=t=>{const el=$("#dsgp");if(!el)return;let best=null,bd=1e9;for(const e of SGPIC){if(t<e.a-1.5||t>e.b+1.5)continue;const d=Math.abs(t-(e.a+e.b)/2);if(d<bd){bd=d;best=e}}
    if(!best){if(sgpF){sgpF="";el.hidden=true}return}if(best.f!==sgpF){sgpF=best.f;el.innerHTML=sgCut(best.f,best.pos,"Speed limit "+best.text)}el.hidden=false};
  const SGWHY={spd:"car did not slow",lat:"off our road",ovr:"overridden",spk:"between lower signs",jmp:"sudden jump, not confirmed"};
  const signInfo=(st,g)=>{const c=SGCTX.get(st+"|"+g.s0+"|"+g.text+"|"+g.side);if(!c||c.sp==null)return "";return `<span class="sgi${c.over?" over":""}${c.dbt?" dbt":""}">${n0(c.sp)} km/h${c.pr?" · prior "+esc(c.pr):""}${c.over?" · speeding":""}${c.dbt?" · "+(SGWHY[c.why]||"not held"):""}</span>`};
  // map size and telemetry size / hide, remembered
  const setMs=k=>{lsSet("tc.mapsz",k);$$("[data-ms]",host).forEach(b=>b.classList.toggle("on",b.dataset.ms===k));$("#dmap").style.height=(MSZ.find(x=>x[0]===k)||MSZ[2])[2];if(map&&map.resize){map.resize();map.refit(250)}};
  const setTs=k=>{lsSet("tc.telsz",k);$$("[data-ts]",host).forEach(b=>b.classList.toggle("on",b.dataset.ts===k));const c=$("#dch");c.style.display=k==="h"?"none":"block";{const hh=(TSZ.find(x=>x[0]===k)||TSZ[1])[2];c.style.height=opts.rvtab&&hh!=="0"?"calc("+hh+" + 112px)":hh}dispatchEvent(new Event("resize"))};
  $$("[data-ms]",host).forEach(b=>b.onclick=()=>setMs(b.dataset.ms));$$("[data-ts]",host).forEach(b=>b.onclick=()=>setTs(b.dataset.ts));
  setMs(lsGet("tc.mapsz","l"));setTs(lsGet("tc.telsz","n"));
  tcLayout(host,()=>{if(map&&map.resize){map.resize();map.refit&&map.refit(250)}});
  $$("[data-cm]",host).forEach(b=>b.onclick=()=>{$$("[data-cm]",host).forEach(x=>x.classList.toggle("on",x===b));if(map)map.cursor&&map.mode(b.dataset.cm)});
  // ---- Review: the signs read from the video and the speed changes, drawn on the chart and listed
  let rv=null,steps=[],rvUrl=null;
  const idxOf=g=>Math.round(g.u-it().t0);                              // second of the drive a sign was seen at (both UTC)
  const rvMarks=()=>{if(!chart||!chart.marks)return;const sg=(rv?rv.signs:[]).filter(g=>g.kind!=="school").map(g=>Object.assign({i:idxOf(g)},g));chart.marks({signs:sg,steps})};
  const rvDraw=()=>{if(!live()||!opts.review)return;const sg=rv?rv.signs:[],S0=S(),job=rv?rv.job:{},mn=rv?rv.minutes:0,sc=rv?rv.scanned:0,run=job.running,pc=run&&job.total?Math.round(100*(job.done+(job.done<job.total?.35:0))/job.total):null;const ms=rv&&rv.missing?rv.missing:{py:[],cmd:[],hint:[]},need=ms.py.length+ms.cmd.length>0;
    steps=S0.v.length&&d.pending===0?speedSteps(S0.v):[];
    const hd=`<b>Signs</b> · ${rv?(()=>{const sl=rv.slow||0,k=cfg("review.min_kmh"),sk=sl?` · ${n0(sl)} slower minute${sl>1?"s":""} skipped`:"";return sc>=mn&&mn>0?`read in ${mn>1?"all "+n0(mn)+" minutes":"the 1 minute"} driven at ${k} km/h or more · ${n0(sg.length)} found${sk}`:sc?`read in ${n0(sc)} of ${n0(mn)} minutes driven at ${k} km/h or more · ${n0(sg.length)} found${sk}`:mn?`not read yet for this drive (${n0(mn)} minute${mn>1?"s":""} driven at ${k} km/h or more${sk})`:sl?`the car did not reach ${k} km/h in this footage (${n0(sl)} minute${sl>1?"s":""}): no signs read`:"no footage on a connected drive for this time"})():"…"}${run?` · reading ${n0(job.done)} of ${n0(job.total)} minutes…`:""}${job.error&&!need?` · <span style="color:var(--bad)">${esc(job.error)}</span>`:""}`;
    if(run&&$("#drjhd")&&$("#rvx")){$("#drjhd").innerHTML=hd;setPbar($("#drj"),pc);rvMarks()}
    else{$("#drj").innerHTML=`<div class="card ixb" style="margin-top:12px"><div style="flex:1;min-width:240px"><div id="drjhd">${hd}</div>${run?pbar(pc):""}
      <div class="sub" style="margin-top:4px">Round red-ringed speed-limit signs are found in a still every second while the car goes ${cfg("review.min_kmh")} km/h or more (${cfg("review.end_kmh")} in a drive's last ${Math.round((cfg("review.end_s")||180)/60)} minutes); numbers are read by machine, so check each against its picture.</div>${need?`<div class="sub" style="margin-top:6px;color:var(--bad)">This computer is missing ${esc(ms.py.concat(ms.cmd).join(", "))}. Install them, then restart the app.</div>`:""}</div>
      ${run?'<button class="btn" id="rvx">Stop</button>':rv&&rv.connected&&mn&&!need?(sc>=mn?'<button class="btn" id="rvr">Read again</button>':'<button class="btn pri" id="rvs">Read the signs</button>'):""}</div>`;
      const go=a=>async()=>{if(a==="redo"&&!confirm("Read the signs of this drive again? The signs read so far, and their pictures, are replaced."))return;
        rv=await (await fetch("/api/review",{method:"POST",body:JSON.stringify({role,t0:opts.review.t0,t1:opts.review.t1,lo:opts.review.lo,action:a,confirm:a==="redo"})})).json();rvDraw();rvPoll()};
      if($("#rvs"))$("#rvs").onclick=go("start");if($("#rvr"))$("#rvr").onclick=go("redo");if($("#rvx"))$("#rvx").onclick=go("stop");
      rvMarks()}
    const T=i=>clk(i);
    const near=x=>sg.filter(g=>g.side==="L"&&g.kind!=="school").map(g=>({g,dt:idxOf(g)-x.i})).filter(o=>o.dt>=-30&&o.dt<=10).sort((a,b)=>Math.abs(a.dt)-Math.abs(b.dt))[0];
    $("#drv").innerHTML=(sg.length?`<h2>Signs read (${n0(sg.length)})</h2><div class="evs">${sg.slice(0,120).map(g=>{const i=idxOf(g),v=S0.v[i];return `<button class="evc ${g.n<2?"faded":""}" data-u="${g.u}">${g.crop?sgCut(g.crop,g.pos,"Speed limit "+g.text):'<div class="noimg"></div>'}<b>${esc(g.text)}${g.side==="R"?" (right side)":""}</b>${g.kind==="school"?`<span>${g.times&&g.times.length?esc(schoolHours(g.times)):"hours not readable"}</span>`:""}<span>${hms(g.t)}${v!=null?` · car ${n0(v)} km/h`:""}${S0.ap[i]?` · ${APN[S0.ap[i]]||""}`:""}</span><span>seen ${g.n}× · sure ${n0(g.conf)}%</span></button>`}).join("")}</div>${sg.length>120?`<div class="sub">The first 120 of ${n0(sg.length)} are shown.</div>`:""}`:"")
;
    $$("#drv .evc").forEach(b=>b.onclick=()=>{if(player){seekIdx(Math.round(+b.dataset.u-it().t0)-3);$("#dvid").scrollIntoView({block:"nearest"})}});
    $$("#drv .trow").forEach(b=>b.onclick=()=>{if(player){seekIdx(+b.dataset.i-6);$("#dvid").scrollIntoView({block:"nearest"})}})};
  const rvGet=async()=>{const r=await fetch("/api/review?role="+role+"&t0="+opts.review.t0+"&t1="+opts.review.t1+"&lo="+opts.review.lo);if(r.ok)rv=await r.json()};
  const rvPoll=async()=>{while(live()&&rv&&rv.job.running){await new Promise(r=>setTimeout(r,2000));if(!live())break;try{await rvGet()}catch(e){break}rvDraw()}};
  build();
  if(opts.review){rvGet().then(()=>{rvDraw();rvPoll()}).catch(()=>{})}
  while(d.pending>0&&live()){try{d=await fetchSeg()}catch(e){break}if(!live())break;build()}
  fill();if(opts.review&&rv)rvDraw();
}
function driveMap(el,s,idx,onPick,leg){
  if(!window.maplibregl){el.innerHTML='<div class="empty">Map library not loaded (offline?).</div>';return{update(){},cursor(){},mode(){},section(){},pins(){},events(){},refit(){}}}
  const dark=matchMedia("(prefers-color-scheme: dark)").matches,m=newMap({container:el,style:MAPSTYLE(dark),center:[idx.length?s.lon[idx[0]]:151,idx.length?s.lat[idx[0]]:-33],zoom:11,attributionControl:{compact:true}});
  const fitBtn=mapNav(m,()=>fit(),"Show the whole route");
  let ready=false,mode="v",S=s,I=idx,first=true,latest=null,SEC=null;      // SEC: the section Review is looking at: its own button (inward arrows) and the size buttons fit that; the outward arrows show the whole route
  const SPD=spdExpr(),AP=apExpr();
  // the line is drawn through the points smoothed over five seconds (the GPS wobbles a metre or three from one second to the next); the points themselves, the cursor and the clicks stay as recorded
  const smooth=()=>{const P=I.map(i=>[S.lon[i],S.lat[i]]),W=[1,2,3,2,1],Q=P.map(p=>p.slice());for(let k=2;k<I.length-2;k++){if(I[k+2]-I[k-2]>8)continue;let x=0,y=0,w=0;for(let j=-2;j<=2;j++){x+=P[k+j][0]*W[j+2];y+=P[k+j][1]*W[j+2];w+=W[j+2]}Q[k]=[x/w,y/w]}return Q};
  const GAPQ=180,gq=[];      // no reading between two points: the line there is grey, not the speed; a gap of GAPQ seconds or less also gets a red ? (like the red ! of a horn)
  const feats=()=>{const f=[],Q=smooth();gq.splice(0).forEach(k=>k.remove());for(let k=1;k<I.length;k++){const a=I[k-1],b=I[k],gap=b-a>5;f.push({type:"Feature",geometry:{type:"LineString",coordinates:[Q[k-1],Q[k]]},properties:{v:S.v[b]||0,ap:S.ap[b]||0,i:b,miss:gap?1:0}});
      if(gap&&b-a<=GAPQ&&ready){const el=document.createElement("div");el.innerHTML='<div class="mpin ev"><span>?</span></div>';el.title="No data for "+(b-a)+" s";gq.push(new maplibregl.Marker({element:el}).setLngLat([(Q[k-1][0]+Q[k][0])/2,(Q[k-1][1]+Q[k][1])/2]).addTo(m))}}
    return{type:"FeatureCollection",features:f}};
  const colour=x=>["case",["==",["get","miss"],1],"#9ca3af",x];
  const legend=()=>{leg.innerHTML=mode==="v"?spdLegend():apLegend()};
  const paint=()=>{if(ready){m.setPaintProperty("rt","line-color",colour(mode==="v"?SPD:AP));legend()}};
  const draw=()=>{if(!ready)return;m.getSource("rt").setData(feats());
    if(I.length){m.getSource("st").setData({type:"FeatureCollection",features:[{type:"Feature",properties:{c:"#16a34a"},geometry:{type:"Point",coordinates:[S.lon[I[0]],S.lat[I[0]]]}},{type:"Feature",properties:{c:"#dc2626"},geometry:{type:"Point",coordinates:[S.lon[I[I.length-1]],S.lat[I[I.length-1]]]}}]});
      if(first){first=false;fit(0)}}};
  const fit=dur=>{if(!ready||!I.length)return;const b=new maplibregl.LngLatBounds();I.forEach(i=>b.extend([S.lon[i],S.lat[i]]));m.fitBounds(b,{padding:40,maxZoom:16,duration:dur==null?600:dur})};
  m.on("load",()=>{ready=true;m.addSource("rt",{type:"geojson",tolerance:0,data:{type:"FeatureCollection",features:[]}});m.addSource("st",{type:"geojson",data:{type:"FeatureCollection",features:[]}});m.addSource("cu",{type:"geojson",data:{type:"FeatureCollection",features:[]}});
    m.addLayer({id:"rt-case",type:"line",source:"rt",layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":dark?"#000":"#fff","line-width":["interpolate",["linear"],["zoom"],3,8,8,7.5,16,9]}});
    m.addLayer({id:"rt",type:"line",source:"rt",layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":colour(SPD),"line-width":["interpolate",["linear"],["zoom"],3,5,8,4.5,16,6]}});
    m.addLayer({id:"st",type:"circle",source:"st",paint:{"circle-radius":6,"circle-color":["get","c"],"circle-stroke-width":2,"circle-stroke-color":"#fff"}});
    m.addLayer({id:"cu",type:"circle",source:"cu",paint:{"circle-radius":8,"circle-color":"#f59e0b","circle-stroke-width":3,"circle-stroke-color":"#fff"}});
    m.on("click","rt",e=>onPick(e.features[0].properties.i));m.on("mouseenter","rt",()=>m.getCanvas().style.cursor="pointer");m.on("mouseleave","rt",()=>m.getCanvas().style.cursor="");
    draw();paint()});
  // Review: the map goes to the section being looked at, and the speed / warning / road-work signs seen there stand beside the road (only while zoomed in)
  const PINZ=13.5,mk=[];
  const okp=j=>j>=0&&j<S.lat.length&&S.lat[j]!=null&&Math.abs(S.lat[j])>1;
  const near=i=>{i=Math.max(0,Math.min(S.lat.length-1,i));for(let d=0;d<=6;d++){if(okp(i-d))return i-d;if(okp(i+d))return i+d}return -1};
  const showPins=()=>{const on=m.getZoom()>=PINZ;mk.forEach(k=>{k.getElement().style.display=on?"":"none"})};
  m.on("zoom",showPins);
  const secFit=dur=>{if(!SEC)return;const bd=new maplibregl.LngLatBounds();let n=0;for(let i=Math.max(0,Math.floor(SEC[0]));i<=Math.min(S.lat.length-1,Math.ceil(SEC[1]));i++)if(okp(i)){bd.extend([S.lon[i],S.lat[i]]);n++}if(!n)return;first=false;m.fitBounds(bd,{padding:70,maxZoom:17,duration:dur==null?500:dur})};
  const secBtn=document.createElement("button");secBtn.type="button";secBtn.className="maplibregl-ctrl-icon";secBtn.hidden=true;secBtn.title="Show the section being reviewed";secBtn.setAttribute("aria-label",secBtn.title);
  secBtn.innerHTML='<svg viewBox="0 0 16 16" width="16" height="16" style="display:block;margin:6.5px auto" fill="none" stroke="#333" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 2l4 4M6 3v3H3M14 2l-4 4M10 3v3h3M2 14l4-4M3 10h3v3M14 14l-4-4M13 10h-3v3"/></svg>';
  secBtn.onclick=()=>secFit(500);fitBtn.parentNode.appendChild(secBtn);
  const section=(a,b)=>{SEC=[a,b];secBtn.hidden=false;secFit(500)};
  const pins=list=>{mk.splice(0).forEach(k=>k.remove());
    list.forEach(p=>{const i=near(p.i);if(i<0)return;const a=near(i-3),b=near(i+3);let h=null;if(a>=0&&b>=0&&a!==b){const dy=(S.lat[b]-S.lat[a])*110540,dx=(S.lon[b]-S.lon[a])*111320*Math.cos(S.lat[i]*Math.PI/180);if(Math.hypot(dx,dy)>=5)h=Math.atan2(dx,dy)}
      const side=p.side==="R"?1:p.side==="L"?-1:0,d=side&&h!=null?15:0,br=(h||0)+side*Math.PI/2,la=S.lat[i]+d*Math.cos(br)/110540,lo=S.lon[i]+d*Math.sin(br)/(111320*Math.cos(S.lat[i]*Math.PI/180));
      const el=document.createElement("div"),sp=p.cat==="speed";el.innerHTML=`<div class="mpin ${sp?"sp":p.cat==="roadwork"?"wn rw":"wn"}${p.conflict?" cf":""}">${sp?esc(p.text):"<span>!</span>"}</div>`;
      el.title=(sp?"Speed limit "+p.text:p.cat==="roadwork"?"Road work sign":"Warning sign")+(p.osm!=null?" · the map says "+p.osm:"")+(p.conflict?" · differs from the map":"")+(p.temp?" · probably temporary":"");
      mk.push(new maplibregl.Marker({element:el}).setLngLat([lo,la]).addTo(m))});showPins()};
  const ek=[];      // red markers where Saved clips were saved: events [{i, label}] (i = second of the drive)
  const events=list=>{ek.splice(0).forEach(k=>k.remove());
    (list||[]).forEach(e=>{const i=near(e.i);if(i<0)return;const el=document.createElement("div");el.innerHTML='<div class="mpin ev"><span>!</span></div>';el.title=e.label||"Event";ek.push(new maplibregl.Marker({element:el}).setLngLat([S.lon[i],S.lat[i]]).addTo(m))})};
  const ak=[];      // amber markers where the car raised an alert (a USB device misbehaved, a door open in gear): [{i, label}], i = second of the drive
  const alerts=list=>{ak.splice(0).forEach(k=>k.remove());
    (list||[]).forEach(e=>{const i=near(e.i);if(i<0)return;const el=document.createElement("div");el.innerHTML='<div class="mpin al"><span>!</span></div>';el.title=e.label||"Alert";ak.push(new maplibregl.Marker({element:el}).setLngLat([S.lon[i],S.lat[i]]).addTo(m))})};
  return{section,pins,events,alerts,refit:dur=>SEC?secFit(dur):fit(dur),update(s2,i2){S=s2;I=i2;draw()},fit,resize(){m.resize()},mode(x){mode=x;paint()},cursor(i){if(!ready)return;let j=i;while(j>=0&&(S.lat[j]==null||Math.abs(S.lat[j])<1))j--;if(j<0)return;m.getSource("cu").setData({type:"FeatureCollection",features:[{type:"Feature",properties:{},geometry:{type:"Point",coordinates:[S.lon[j],S.lat[j]]}}]})}};
}
// speed, pedals and steering against time, with the autopilot state as a strip; hover reads it out, click or drag moves the video
function telemChart(cv,tip,s,onPick,t0){          // t0: i -> "HH:MM:SS" on the local clock (or a base time in ms, shown on this computer's clock)
  const lab=typeof t0==="function"?t0:i=>new Date(t0+i*1000).toTimeString().slice(0,8);
  // va/vb: the part of the drive shown (vb null = all of it); A/B the same, clamped, in seconds
  let S=s,cur=null,hov=null,F=null,W=0,H=0,M={signs:[],steps:[]},EV=[],ver=0,cache=null,ck="",va=0,vb=null,A=0,B=1,sel=null,selMode=false,LIM=null,LN=null;const css=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim()||"#888";
  const L=62,R=10,lanes=[{k:"v",t:"km/h",y:34,h:118},{k:"p",t:"pedals",y:164,h:46},{k:"s",t:"steering",y:218,h:40}];
  const norm=()=>{const N=S.v.length-1;if(N<1){A=0;B=1;return}if(vb==null){if(LIM){A=LIM.a;B=LIM.b}else{let a=0,b=N;while(a<b&&S.v[a]==null)a++;while(b>a&&S.v[b]==null)b--;A=b>a?a:0;B=b>a?b:N}}else{A=Math.max(0,Math.min(va,N-1));B=Math.max(A+1,Math.min(vb,N))}};
  const X=i=>L+(W-L-R)*(i-A)/Math.max(1,B-A),I=x=>Math.max(0,Math.min(S.v.length-1,Math.round(A+(x-L)/(W-L-R)*(B-A))));
  const paintBase=(c,dpr)=>{c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
    const ink=css("--mut"),line=css("--line"),acc=css("--acc"),bad=css("--bad"),ok=css("--charge"),n=S.v.length;if(!n)return;
    const i0=Math.max(0,Math.floor(A)-1),i1=Math.min(n-1,Math.ceil(B)+1),sw=Math.max(1,(W-L-R)/(B-A+1)+.5),clipped=f=>{c.save();c.beginPath();c.rect(L,0,W-L-R,H);c.clip();f();c.restore()};
    const ff=getComputedStyle(document.body).fontFamily||"system-ui",F="11px "+ff;c.font=F;c.fillStyle=ink;c.strokeStyle=line;c.lineWidth=1;
    const vm=Math.max(120,Math.ceil(Math.max(...S.v.filter(x=>x!=null))/20)*20),vy=v=>lanes[0].y+lanes[0].h*(1-v/vm);
    for(let g=0;g<=vm;g+=40){c.beginPath();c.moveTo(L,vy(g));c.lineTo(W-R,vy(g));c.stroke();c.fillText(g,8,vy(g)+4)}
    // driving-mode strip on the same time scale as the chart: FSD / Autosteer / TACC / Manual in the colours of the map legend, with its key above it
    clipped(()=>{for(let i=i0;i<=i1;i++){if(S.v[i]==null)continue;const a=S.ap[i];c.fillStyle=apCol(a>0&&a<4?APN[a]:"Manual");c.fillRect(X(i),lanes[0].y-12,sw,8)}})
    c.fillStyle=ink;c.textBaseline="middle";c.fillText("FSD / AP",8,lanes[0].y-8);
    let kx=L;["FSD","Autosteer","TACC","Manual"].forEach(k=>{c.fillStyle=apCol(k);c.beginPath();c.arc(kx+4,9,4,0,7);c.fill();c.fillStyle=ink;c.fillText(k,kx+12,10);kx+=12+c.measureText(k).width+14});c.textBaseline="alphabetic";
    // speed
    const seg=(arr,y,col,fill,f)=>{c.save();c.beginPath();c.rect(L,0,W-L-R,H);c.clip();c.beginPath();let on=false,last=-9;for(let i=i0;i<=i1;i++){const v=arr[i];if(v==null){if(i-last>3)on=false;continue}const x=X(i),yy=f(v);if(!on){c.moveTo(x,yy);on=true}else c.lineTo(x,yy);last=i}c.strokeStyle=col;c.lineWidth=1.6;c.stroke();c.restore()};
    seg(S.v,0,acc,0,vy);
    // the limit signs read (a red ring at the number, level with it) and the last limit seen as a dashed line; speed changes as triangles on the floor of the lane
    const L2=M.signs.filter(g=>g.side==="L").map(g=>({i:g.i,v:+g.text})).sort((a,b)=>a.i-b.i);
    c.save();c.beginPath();c.rect(L,0,W-L-R,H);c.clip();c.setLineDash([5,4]);c.strokeStyle="#f59e0b";c.lineWidth=1.2;L2.forEach((g,k)=>{const e=k+1<L2.length?L2[k+1].i:n-1;c.beginPath();const yy=Math.max(lanes[0].y+6,vy(g.v));c.moveTo(X(g.i),yy);c.lineTo(X(e),yy);c.stroke()});c.restore();
    M.signs.forEach(g=>{if(g.i<0||g.i>=n||g.i<A-12||g.i>B+12)return;const x=X(g.i),y=Math.max(lanes[0].y+6,vy(+g.text));c.beginPath();c.arc(x,y,9,0,7);c.fillStyle="#fff";c.fill();c.lineWidth=2.2;c.strokeStyle=g.side==="R"?"#94a3b8":"#dc2626";c.stroke();c.fillStyle="#111";c.font="bold 8.5px system-ui";c.textAlign="center";c.fillText(g.text,x,y+3);c.textAlign="start"});
    c.font=F;
    M.steps.forEach(x=>{if(x.i<A-6||x.i>B+6)return;const px=X(x.i),py=lanes[0].y+lanes[0].h;c.fillStyle=x.d<0?"#dc2626":"#16a34a";c.beginPath();c.moveTo(px,py-9);c.lineTo(px-5,py);c.lineTo(px+5,py);c.fill()});
    // the moments of Saved clips (a horn, a tap on the screen): a red line down every lane, named at the foot of the speed lane
    EV.forEach(e=>{if(e.i<A-1||e.i>B+1)return;const x=X(e.i),y1=lanes[2].y+lanes[2].h;c.save();c.strokeStyle="#dc2626";c.lineWidth=2;c.beginPath();c.moveTo(x,lanes[0].y-14);c.lineTo(x,y1);c.stroke();
      if(e.label){c.font="bold 11px "+ff;const w=c.measureText(e.label).width+10,lx=Math.min(x+4,W-R-w);c.fillStyle="#dc2626";c.beginPath();c.roundRect?c.roundRect(lx,lanes[0].y+lanes[0].h-20,w,16,3):c.rect(lx,lanes[0].y+lanes[0].h-20,w,16);c.fill();c.fillStyle="#fff";c.textBaseline="middle";c.fillText(e.label,lx+5,lanes[0].y+lanes[0].h-12)}c.restore()});
    c.font=F;c.textBaseline="alphabetic";
    // brake marks over the speed lane
    clipped(()=>{c.fillStyle=bad;c.globalAlpha=.18;for(let i=i0;i<=i1;i++)if(S.br[i])c.fillRect(X(i),lanes[0].y,sw,lanes[0].h);c.globalAlpha=1});
    // pedals
    const P=lanes[1];c.fillStyle=ink;c.fillText("accel. %",8,P.y+10);c.strokeStyle=line;c.beginPath();c.moveTo(L,P.y+P.h);c.lineTo(W-R,P.y+P.h);c.stroke();seg(S.accel,0,ok,0,v=>P.y+P.h*(1-Math.min(100,v)/100));
    // steering and blinkers
    const T=lanes[2],sm=Math.max(90,Math.ceil(Math.max(...S.steer.filter(x=>x!=null).map(Math.abs))/90)*90);c.fillStyle=ink;c.fillText("steering °",8,T.y+10);c.strokeStyle=line;c.beginPath();c.moveTo(L,T.y+T.h/2);c.lineTo(W-R,T.y+T.h/2);c.stroke();seg(S.steer,0,acc,0,v=>T.y+T.h/2-(v/sm)*(T.h/2));
    clipped(()=>{c.fillStyle="#f59e0b";for(let i=i0;i<=i1;i++)if(S.blk[i])c.fillRect(X(i),T.y+T.h-4,sw,4)});c.fillStyle="#f59e0b";c.fillRect(8,T.y+T.h-9,8,4);c.fillStyle=ink;c.fillText("indicator",20,T.y+T.h-4);
    // review: one row for each kind of sign read in the stills (and traffic in our lane), a chip from the first to the last still it was seen in
    if(LN){const y0=lanes[2].y+lanes[2].h+10,names=["Limit","Warn","Blue","Green","White","Traffic"];c.textBaseline="middle";
      names.forEach((nm,k)=>{const y=y0+k*15+7;c.strokeStyle=line;c.lineWidth=1;c.beginPath();c.moveTo(L,y);c.lineTo(W-R,y);c.stroke();c.fillStyle=ink;c.fillText(nm,8,y)});
      clipped(()=>LN.forEach(q=>{const y=y0+q.k*15+7,x0=X(q.a),x1=X(q.b),w=Math.max(q.txt?30:16,x1-x0),x=(x0+x1)/2-w/2;c.fillStyle=q.col;c.beginPath();c.roundRect?c.roundRect(x,y-6,w,12,3):c.rect(x,y-6,w,12);c.fill();
        if(q.hot){c.strokeStyle="#111";c.lineWidth=1.5;c.stroke()}else if(q.col==="#f4f4f5"){c.strokeStyle=ink;c.lineWidth=1;c.stroke()}
        if(q.txt){c.fillStyle=q.col==="#f4f4f5"||q.col==="#d4a72c"?"#111":"#fff";c.textAlign="center";c.font="bold 10px system-ui";c.fillText(q.txt,x+w/2,y+.5);c.font=F;c.textAlign="start"}}));c.textBaseline="alphabetic"}
    // clock axis
    c.fillStyle=ink;{const lad=[1,2,5,10,15,30,60,120,300,600,900,1800,3600,7200],want=Math.max(2,Math.floor((W-L-R)/(B-A>=60?80:100))),step=lad.find(x=>x>=(B-A)/want)||7200;
      for(let i=Math.ceil(A/step)*step;i<=B;i+=step){const t=lab(i);c.fillText(step<60?t.slice(0,8):t.slice(0,5),Math.max(L-12,Math.min(W-R-48,X(i)-(step<60?24:12))),H-4)}}
  };
  const draw=()=>{const dpr=devicePixelRatio||1;W=cv.clientWidth;H=cv.clientHeight;if(!W||!H)return;const pw=Math.round(W*dpr),ph=Math.round(H*dpr);if(cv.width!==pw||cv.height!==ph){cv.width=pw;cv.height=ph}
    const key=[W,H,dpr,ver].join();if(!cache||ck!==key){cache=document.createElement("canvas");cache.width=pw;cache.height=ph;paintBase(cache.getContext("2d"),dpr);ck=key}
    const c=cv.getContext("2d");c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,pw,ph);c.drawImage(cache,0,0);c.setTransform(dpr,0,0,dpr,0,0);
    if(F){c.save();c.beginPath();c.rect(L,0,W-L-R,H);c.clip();const fc=F.col||css("--acc");        // review: the event as a band, a tick for each still, the picked one bold
      if(F.a!=null){const x0=X(F.a),x1=X(F.b);c.fillStyle=fc;c.globalAlpha=.12;c.fillRect(x0,12,Math.max(3,x1-x0),H-30);c.globalAlpha=1}
      (F.ticks||[]).forEach((i,k)=>{const x=X(i),h=k===F.hot;c.strokeStyle=c.fillStyle=h?"#f59e0b":fc;c.globalAlpha=h?1:.5;c.lineWidth=h?2.5:1;c.beginPath();c.moveTo(x,12);c.lineTo(x,H-18);c.stroke();c.beginPath();c.arc(x,12,h?4.5:2.5,0,7);c.fill()});
      c.restore();c.globalAlpha=1}
    const mark=(i,col)=>{c.strokeStyle=col;c.lineWidth=1.5;c.beginPath();c.moveTo(X(i),12);c.lineTo(X(i),H-18);c.stroke()};
    if(hov!=null&&hov>=A&&hov<=B)mark(hov,"#888");if(cur!=null&&cur>=A&&cur<=B)mark(cur,"#f59e0b");
    if(sel&&sel.a!==sel.b){const x0=X(Math.min(sel.a,sel.b)),x1=X(Math.max(sel.a,sel.b));c.fillStyle=css("--acc");c.globalAlpha=.18;c.fillRect(x0,12,x1-x0,H-30);c.globalAlpha=1;c.strokeStyle=css("--acc");c.lineWidth=1;c.strokeRect(x0,12,x1-x0,H-30)}};
  const read=i=>{const t=lab(i);if(S.v[i]==null)return t+" · no telemetry";return `${t} · ${n0(S.v[i])} km/h · accelerator ${n0(S.accel[i])}%${S.br[i]?" · braking":""} · steering ${n0(S.steer[i])}°${S.blk[i]?" · indicator":""}${APN[S.ap[i]]?" · "+APN[S.ap[i]]:""}`};
  // ---- zoom: + / − / Full, Select (drag across the chart; Shift-drag does the same), ◀ ▶ to move along, ⌘/Ctrl + wheel or pinch around the pointer, sideways scroll to move
  const bar=cv.parentNode.querySelector(".bar"),zm=document.createElement("span");zm.style.cssText="display:flex;gap:6px;align-items:center";
  zm.innerHTML='<span class="sub" data-z="lab"></span><button class="chip" data-z="L" title="Move back along the drive">\u25C0</button><button class="chip" data-z="R" title="Move forward along the drive">\u25B6</button><button class="chip" data-z="out" title="Zoom out">\u2212</button><button class="chip" data-z="in" title="Zoom in">+</button><button class="chip" data-z="sel" title="Drag across the chart to zoom into that part (Shift-drag does the same)">Select</button><button class="chip" data-z="full" title="The whole drive">Full</button>';
  if(bar)bar.insertBefore(zm,bar.lastElementChild);
  const zb=k=>zm.querySelector('[data-z="'+k+'"]');
  const zoomed=()=>vb!=null,ui=()=>{const w=B-A,N=Math.max(1,S.v.length-1);zb("lab").textContent=zoomed()?lab(Math.round(A))+" \u2013 "+lab(Math.round(B))+" \u00b7 "+(N/w).toFixed(1)+"\u00d7":"";
    zb("L").disabled=zb("R").disabled=zb("out").disabled=zb("full").disabled=!zoomed();zb("in").disabled=w<=12;zb("sel").classList.toggle("on",selMode);cv.style.cursor=selMode?"crosshair":""};
  const setView=(a,b)=>{const N=S.v.length-1;
    if(LIM){const full=LIM.b-LIM.a,w=Math.max(Math.min(10,full),Math.min(b-a,full));a=Math.max(LIM.a,Math.min(a,LIM.b-w));if(w>=full-1){va=0;vb=null}else{va=a;vb=a+w}norm();ver++;ui();draw();return}
    const w=Math.max(10,b-a);if(w>=N-1){va=0;vb=null}else{a=Math.max(0,Math.min(a,N-w));va=a;vb=a+w}norm();ver++;ui();draw()};
  const zoomAt=(c,f)=>setView(c-(c-A)*f,c-(c-A)*f+(B-A)*f);
  const mid=()=>cur!=null&&cur>=A&&cur<=B?cur:(A+B)/2;
  zb("in").onclick=()=>zoomAt(mid(),.5);zb("out").onclick=()=>zoomAt(mid(),2);zb("full").onclick=()=>setView(0,1e9);
  zb("L").onclick=()=>setView(A-(B-A)/2,B-(B-A)/2);zb("R").onclick=()=>setView(A+(B-A)/2,B+(B-A)/2);
  zb("sel").onclick=()=>{selMode=!selMode;ui()};
  cv.onmousemove=e=>{W=cv.clientWidth||W;const r=cv.getBoundingClientRect();hov=I(e.clientX-r.left);tip.textContent=read(hov);if(sel)sel.b=hov;draw();if(e.buttons&1&&!sel)onPick(hov)};
  cv.onmouseleave=()=>{hov=null;tip.textContent=cur!=null?read(cur):"";draw()};
  cv.onmousedown=e=>{W=cv.clientWidth||W;const r=cv.getBoundingClientRect(),i=I(e.clientX-r.left);if(selMode||e.shiftKey){sel={a:i,b:i};e.preventDefault();return}onPick(i)};
  addEventListener("mouseup",()=>{if(!sel)return;const a=Math.min(sel.a,sel.b),b=Math.max(sel.a,sel.b),px=X(b)-X(a);sel=null;selMode=false;if(px>=8&&b-a>=3)setView(a,b);else{ui();draw()}});     // a drag of a few pixels is a slip, not a selection
  cv.addEventListener("wheel",e=>{const r=cv.getBoundingClientRect();
    if(e.ctrlKey||e.metaKey){e.preventDefault();zoomAt(A+(e.clientX-r.left-L)/(W-L-R)*(B-A),e.deltaY<0?.8:1.25)}
    else if(zoomed()&&Math.abs(e.deltaX)>Math.abs(e.deltaY)){e.preventDefault();const d=(B-A)*e.deltaX/(W-L-R);setView(A+d,B+d)}},{passive:false});
  norm();ui();addEventListener("resize",draw);if(window.ResizeObserver)new ResizeObserver(()=>draw()).observe(cv);draw();      // the chart is wider or narrower when the layout changes (side by side / stacked): redraw, and map the pointer on the new width
  return{update(s2){S=s2;ver++;norm();ui();draw()},marks(m){M=m;ver++;draw()},events(l){EV=l||[];ver++;draw()},lanes(l){LN=l;ver++;draw()},focus(f){F=f;draw()},view(a,b){setView(a,b)},limit(a,b){const N=S.v.length-1;LIM=a==null?null:{a:Math.max(0,Math.min(a,N-1)),b:Math.max(1,Math.min(b,N))};va=0;vb=null;norm();ver++;ui();draw()},cursor(i){cur=i;if(zoomed()&&(i<A||i>B)){const w=B-A;setView(i-w*.2,i+w*.8)}if(hov==null)tip.textContent=read(i);draw()}};
}
// lasting changes of speed: the median of the 6 s before against the 6 s after, 10 km/h or more, both while moving; one per 20 s (the biggest wins)
function speedSteps(v,minD=10){
  const med=a=>{a=a.filter(x=>x!=null).sort((x,y)=>x-y);return a.length>=3?a[a.length>>1]:null},c=[];
  for(let i=8;i<v.length-8;i++){const a=med(v.slice(i-8,i-2)),b=med(v.slice(i+3,i+9));if(a==null||b==null||a<20||b<20)continue;if(Math.abs(b-a)>=minD)c.push({i,pre:a,post:b,d:b-a})}
  c.sort((x,y)=>Math.abs(y.d)-Math.abs(x.d));const out=[];for(const x of c)if(!out.some(o=>Math.abs(o.i-x.i)<20))out.push(x);return out.sort((x,y)=>x.i-y.i);
}

// ---------- Queue
function pageQueue(){
  const q=qget();
  main.innerHTML=`<h1>Footage queue</h1><div class="sub">Copy, delete and save-as-clip actions added on the drive pages. Preview shows what would happen; nothing changes until you run it.</div>
   ${q.length?`<div class="card q"><ul>${q.map((a,i)=>`<li><span class="t ${a.type}">${a.type}</span> ${esc(a.label)} · ${a.items.length} minute(s)${a.dest?" → "+esc(a.dest):""} <button class="btn" data-rm="${i}">remove</button></li>`).join("")}</ul>
   <div class="bar"><button class="btn" id="pv">Preview (changes nothing)</button><button class="btn bad" id="rn">Run for real</button><button class="btn" id="cl">Clear</button></div><pre class="out" id="out" hidden></pre></div>`:'<div class="empty">The queue is empty. Open a drive, select footage minutes and choose copy / delete / save.</div>'}`;
  if(!q.length)return;
  $$("[data-rm]").forEach(b=>b.onclick=()=>{const n=qget();n.splice(+b.dataset.rm,1);localStorage.setItem(QK,JSON.stringify(n));pageQueue();badge()});
  $("#cl").onclick=()=>{localStorage.setItem(QK,"[]");pageQueue();badge()};
  const run=async apply=>{const o=$("#out");o.hidden=false;o.textContent=apply?"Running…":"Checking…";
    try{const r=await fetch("/api/queue/run",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({actions:qget(),apply,purge:qget().some(a=>a.type==="delete"),confirm:apply})}),j=await r.json();o.textContent=j.output||j.error||"(no output)";
      if(apply&&j.ok){localStorage.setItem(QK,"[]");o.textContent+="\n\nDone. Queue cleared.";badge()}}catch(e){o.textContent="Could not reach the app: "+e}};
  $("#pv").onclick=()=>run(false);$("#rn").onclick=()=>{if(confirm("Run these actions for real? Deletes are flagged and then purged from the Archive."))run(true)};
}
function badge(){const n=qget().length,b=$("#qn");b.hidden=!n;b.textContent=n}

// ---------- router

// ---------- Software: Tesla software versions from Teslascope (lib/app_software.py): the versions a region has, when a feature reached it, what a jump from one version to another brings
let SWS={region:"ANZ",car:"",tab:"versions",q:"",a:"",b:"",since:"",fsd:""};
try{Object.assign(SWS,JSON.parse(localStorage.getItem("sw.state")||"{}"))}catch(e){}
const swSave=()=>{try{localStorage.setItem("sw.state",JSON.stringify(SWS))}catch(e){}};
let SWPOLL=null;
const swQ=(extra)=>{const[m,h]=(SWS.car||"|").split("|");return "region="+encodeURIComponent(SWS.region)+(m?"&model="+encodeURIComponent(m):"")+(h?"&hw="+encodeURIComponent(h):"")+(extra||"")};
const swCountry=c=>{try{return new Intl.DisplayNames(["en"],{type:"region"}).of(String(c).toUpperCase())+" ("+String(c).toUpperCase()+")"}catch(e){return String(c).toUpperCase()}};
const swKey=v=>String(v).split(".").map(x=>x.padStart(5,"0")).join(".");
const swDate=iso=>iso?new Date(iso).toLocaleDateString("en-AU",{day:"numeric",month:"short",year:"numeric"}):"–";
const swFsdTxt=f=>(f.kind==="lite"?"FSD Lite ":"FSD ")+(/^\d+(\.\d+)*$/.test(f.v)?"v":"")+f.v;
const swFsd=(c,hw)=>(c||[]).map(f=>`<span class="pill fsd" title="The ${f.kind==="lite"?"FSD Lite":"FSD"} (Supervised) version this software includes${f.hw?" on "+esc(f.hw):""}">${esc(swFsdTxt(f))}${f.hw&&!hw?" · "+esc(f.hw):""}</span>`).join(" ");
const swMine=m=>m?'<span class="pill me" title="The software your car is on">Your car</span>':"";
const swDiff=g=>g.map(x=>{const t=esc(x.text).replace(/\n/g,"<br>");return x.op==="add"?`<b class="add">${t}</b>`:x.op==="del"?`<s class="del">${t}</s>`:t}).join("");
const swChanged=d=>!!d&&d.some(x=>x.op!=="same");
// the text of a note: when it differs from the text it had just before in the chain, the new words are bold and the dropped words struck through
const swBody=it=>swChanged(it.diff)?`<div class="sub" style="margin-bottom:4px">Compared with the text on ${esc(it.prev_tag)}: <b>bold</b> is new, <s>struck through</s> was removed.</div>${swDiff(it.diff)}${it.chain&&it.chain.length>2?`<details style="margin-top:6px"><summary class="sub">Each change on the way</summary>${it.chain.map(c=>`<div class="sub" style="margin:6px 0 2px"><b>${esc(c.tag)}</b></div>${c.diff?swDiff(c.diff):"<div>The text at the start.</div>"}`).join("")}</details>`:""}`:esc(it.text||it.description||"").replace(/\n/g,"<br>");
// where a note is listed: car-type and country lozenges (the chosen car and the chosen region's countries first and in the accent colour)
let SWRC=[];
// the page opens on your car (config software.my_car) until a car has been chosen by hand
function swDefaultCar(my){if(!SWS.carSet&&my&&my.model){SWS.car=my.model+"|"+(my.hw||"");SWS.carSet=1;swSave()}}
function swScope(it){
  const sc=it.scope;if(!sc)return"";
  const [m0,h0]=(SWS.car||"|").split("|"),mm=m0||"",hh=h0||"";
  const isMine=c=>mm?(c.model===mm&&(!hh||!c.hw||c.hw===hh)):false;
  const cars=sc.all_cars?[]:sc.cars.slice().sort((a,b)=>isMine(b)-isMine(a));
  const MAXC=3,MAXN=8;
  const carPills=sc.all_cars?'<span class="pill" title="Listed for every car type">All cars</span>':cars.slice(0,MAXC).map(c=>`<span class="pill ${isMine(c)?"in":""}" title="${isMine(c)?"Your car":"Car type"}">${esc(c.label)}</span>`).join("")+(cars.length>MAXC?`<span class="pill dim" title="${esc(cars.slice(MAXC).map(c=>c.label).join(", "))}">+${cars.length-MAXC} car types</span>`:"");
  const rc=new Set(SWRC),cs=sc.all_countries?[]:sc.countries.slice().sort((a,b)=>(rc.has(b)-rc.has(a))||a.localeCompare(b));
  const cl=c=>`<span class="pill ${rc.has(c)?"in":"dim"}" title="${esc(swCountry(c))}">${esc(c.toUpperCase())}</span>`;
  const ctPills=sc.all_countries?'<span class="pill" title="Listed in every country Teslascope reports">All countries</span>':cs.slice(0,MAXN).map(cl).join("")+(cs.length>MAXN?`<span class="pill dim" title="${esc(cs.slice(MAXN).map(swCountry).join(", "))}">+${cs.length-MAXN} countries</span>`:"");
  return `<div class="swl">${carPills}<span class="swsep"></span>${ctPills}</div>`}
function swNotes(items,empty){return items.length?items.map(it=>`<details class="swn"><summary><b>${esc(it.title)}</b> <span class="sub">${it.first_tag&&it.first_tag!==it.tag?"first listed "+esc(it.first_tag)+" · ":""}listed on ${esc(it.tag)}${it.was_tag?" · was "+esc(it.was_title)+" on "+esc(it.was_tag):swChanged(it.diff)?" · text changed since "+esc(it.prev_tag):""}</span>${swScope(it)}</summary><div class="swt">${swBody(it)}${it.versions?`<div class="sub" style="margin-top:6px">On ${it.versions.map(esc).join(", ")}${it.reaches_b?". Cars were seen going from one of these to the new version.":"."}</div>`:""}</div></details>`).join(""):`<div class="sub">${empty}</div>`}
// the fetch from Teslascope, with a progress bar and what it is doing, in words
function swSync(host,info,after){
  clearTimeout(SWPOLL);let was=false;
  const pctOf=j=>j&&j.total?Math.round(100*(j.done+(j.done<j.total?.35:0))/j.total):null;
  const headOf=j=>j&&j.total?"Fetching version "+n0(Math.min(j.done+1,j.total))+" of "+n0(j.total)+(j.what?": "+j.what:""):"Asking Teslascope for its list of versions…";
  const paint=j=>{if(!document.body.contains(host))return;
    if(j&&j.running){host.innerHTML=`<div class="card ixb"><div style="flex:1;min-width:0"><b id="swh">${esc(headOf(j))}</b>${pbar(pctOf(j))}</div><button class="btn" id="swx">Stop</button></div>`;
      $("#swx",host).onclick=async()=>{await fetch("/api/software/sync/stop",{method:"POST"});poll()};return}
    let h="";
    if(j&&j.error)h+=errBox(j.error,"The fetch stopped");
    else if(j&&j.ended&&was){const r=j.result||{};h+=`<div class="sub" style="margin-bottom:8px">${r.refused?"Teslascope refused the request. Nothing was changed; try again later.":r.list_ok===false?"Teslascope's list could not be read; the one held from last time was used.":"Fetched "+n0(r.asked||0)+" version"+((r.asked||0)===1?"":"s")+(r.failed?", "+n0(r.failed)+" could not be fetched":"")+(r.left?"; "+n0(r.left)+" more are not held yet":"")+"."}</div>`}
    const left=info&&info.left;
    h+=`<div class="bar"><button class="btn" id="swg">${left?"Fetch versions":"Check for new versions"}</button><span class="sub">${left?n0(left)+" version"+(left===1?" is":"s are")+" not held yet. Fetching asks Teslascope about one a second.":"Asks Teslascope for its list and fetches any new versions."}</span></div>`;
    host.innerHTML=h;$("#swg",host).onclick=async()=>{$("#swg",host).disabled=true;was=true;let r;try{r=await (await fetch("/api/software/sync",{method:"POST",body:"{}"})).json()}catch(e){r={ok:false,error:"Could not reach the app."}}if(r.ok===false){paint({error:r.error});return}paint({running:true});poll()}};
  const poll=async()=>{clearTimeout(SWPOLL);let j;try{j=await (await fetch("/api/software/sync")).json()}catch(e){return}
    if(!document.body.contains(host))return;
    if(j.running){was=true;if(!$("#swh",host))paint(j);else{$("#swh",host).textContent=headOf(j);setPbar(host,pctOf(j))}SWPOLL=setTimeout(poll,1200);return}
    if(was&&j.ended){bust("software");paint(j);if(after&&!j.error)after();was=false;return}
    paint(j.ended&&was?j:null)};
  paint(null);poll()}
// the car's own journey: each version it was on, with its FSD, since when, and a link that compares one step with the next
function swJourneyBar(o,compare){
  const J=o.journey||[];if(!J.length)return"";
  const when=j=>j.between&&j.between[0]!==j.between[1]?"between "+swDate(j.between[0])+" and "+swDate(j.between[1]):"from "+swDate(j.from);
  return `<div class="card swj" style="margin:10px 0"><b>Your car</b>${J.map((j,i)=>`${i?(compare&&J[i-1].held&&j.held?`<div><button class="chip nw" data-jc="${esc(J[i-1].version)}>${esc(j.version)}" title="What this update brought: compare ${esc(J[i-1].version)} with ${esc(j.version)}">⇄ compare</button></div>`:'<div class="sub">↓</div>'):""}<div class="swjv"><a href="#/software/${encodeURIComponent(j.version)}"><b>${esc(j.version)}</b></a> ${swFsd(j.fsd_chip,"")} <span class="sub" title="${esc(j.note||"")}">${when(j)}${j.current?" · now":""}</span></div>`).join("")}${o.staged?`<div class="sub">↓ update on the way: <a href="#/software/${encodeURIComponent(o.staged)}">${esc(o.staged)}</a></div>`:""}</div>`}
const swHw=()=>SWS.car.split("|")[1]||"";
const swFsdOk=v=>!SWS.fsd||(SWS.fsd==="no"?!v.fsd.length:SWS.fsd==="yes"?v.fsd.length>0:v.fsd.some(f=>f.kind===SWS.fsd));
const swPick=()=>`<span class="sub"><b>${esc(SWS.a||"–")}</b> → <b>${esc(SWS.b||"–")}</b></span> <button class="chip" id="swgo">Compare</button>`;
// versions over time: one lane per version (newest on top), a bar from the day it was first seen to the last day it still got installs, and a line for each upgrade step cars were seen taking
function swChart(host,nodes,edges,mine,journey){
  if(!nodes.length){host.innerHTML='<div class="empty">No versions match.</div>';return}
  const DAY=864e5,J=(journey||[]).filter(j=>nodes.some(n=>n.version===j.version)),jt=J.map(j=>Date.parse(j.between&&j.between[0]||j.from)).filter(x=>!isNaN(x)),t0=Math.min(...nodes.map(n=>n.t0),...jt),t1=Math.max(...nodes.map(n=>n.t1),Date.now()),W=Math.max(host.clientWidth||0,820),L=118,R=120,T=30,RH=22,H=T+nodes.length*RH+10;
  const X=t=>L+(t-t0)/(t1-t0||1)*(W-L-R),row=new Map(nodes.map((n,i)=>[n.version,i])),Y=v=>T+row.get(v)*RH+RH/2;
  const byV=new Map(nodes.map(n=>[n.version,n])),ticks=[];for(let d=new Date(t0);d.getTime()<=t1;d=new Date(d.getFullYear(),d.getMonth()+1,1)){const m=new Date(d.getFullYear(),d.getMonth(),1);if(m.getTime()>=t0-DAY*31)ticks.push(m)}
  const lines=edges.filter(e=>byV.has(e.src)&&byV.has(e.dst)&&e.installs>=3).map(e=>{const a=byV.get(e.src),b=byV.get(e.dst),x2=X(b.t0);let x1=Math.min(X(a.t1),x2-6);const y1=Y(e.src),y2=Y(e.dst),xm=(x1+x2)/2;
    return `<path class="swe" data-s="${esc(e.src)}" data-d="${esc(e.dst)}" d="M${x1.toFixed(1)} ${y1} C${xm.toFixed(1)} ${y1} ${xm.toFixed(1)} ${y2} ${x2.toFixed(1)} ${y2}" fill="none" style="stroke:var(--mut);stroke-opacity:.28;stroke-width:${(.6+Math.log10(e.installs+1)*.9).toFixed(1)}"><title>${esc(e.src)} → ${esc(e.dst)}: ${n0(e.installs)} cars</title></path>`}).join("");
  const bars=nodes.map(n=>{const x=X(n.t0),w=Math.max(6,X(n.t1)-x),y=Y(n.version),op=Math.max(.35,Math.min(1,.35+.65*(n.region_installs||0)/30));
    return `<g class="swb" data-v="${esc(n.version)}" style="cursor:pointer"><text x="${L-8}" y="${y+4}" text-anchor="end" style="fill:var(--ink);font-size:12px;font-weight:${n.version===mine?700:400}">${esc(n.version)}</text>
      <rect x="${x.toFixed(1)}" y="${y-7}" width="${w.toFixed(1)}" height="14" rx="4" style="fill:${n.fsd.length?"var(--acc)":"var(--mut)"};fill-opacity:${op};${n.version===mine?"stroke:var(--ink);stroke-width:1.5":""}"/>
      ${n.fsd.length?`<text x="${(x+w+6).toFixed(1)}" y="${y+4}" style="fill:var(--mut);font-size:11px">${esc(n.fsd.map(swFsdTxt).join(" · "))}</text>`:""}</g>`}).join("");
  let lastX=-99;
  const axis=ticks.map(m=>{const x=X(Math.max(m.getTime(),t0)),show=x-lastX>=56;if(show)lastX=x;return `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${T-6}" y2="${H-8}" style="stroke:var(--line)"/><text x="${(x+4).toFixed(1)}" y="${T-12}" style="fill:var(--mut);font-size:11px">${show?MON[m.getMonth()]+" "+m.getFullYear():""}</text>`}).join("");
  // the car's own journey: the time it was on each version as an outlined span in that version's lane (a light band where only a window is known), joined from one to the next
  const jx=t=>X(Date.parse(t)),jl=J.map((j,i)=>{const y=Y(j.version),xa=jx(j.from),xb=j.to?jx(j.to):X(Date.now()),w0=j.between&&j.between[0]!==j.between[1]?jx(j.between[0]):null;
    const nx=J[i+1],link=nx?`<path d="M${xb.toFixed(1)} ${y} C${(xb+14).toFixed(1)} ${y} ${(xb+14).toFixed(1)} ${Y(nx.version)} ${jx(nx.from).toFixed(1)} ${Y(nx.version)}" fill="none" style="stroke:var(--ink);stroke-width:2.2"/>`:"";
    return `${w0!=null?`<rect x="${w0.toFixed(1)}" y="${y-11}" width="${Math.max(3,xa-w0).toFixed(1)}" height="22" rx="3" style="fill:var(--ink);fill-opacity:.16"><title>The car got ${esc(j.version)} between ${swDate(j.between[0])} and ${swDate(j.between[1])}</title></rect>`:""}<rect x="${xa.toFixed(1)}" y="${y-10}" width="${Math.max(4,xb-xa).toFixed(1)}" height="20" rx="5" fill="none" style="stroke:var(--ink);stroke-width:2"><title>Your car on ${esc(j.version)}: ${swDate(j.from)} to ${j.to?swDate(j.to):"now"}</title></rect>${link}`}).join("");
  host.innerHTML=`<div class="sub" style="margin-bottom:6px"><b style="color:var(--ink)">▭</b> your car on that version &nbsp; <span class="pill fsd">FSD</span> includes FSD or FSD Lite &nbsp; <b style="color:var(--mut)">▬</b> no FSD &nbsp; faded: few cars in this region &nbsp; lines: cars seen going from one version to the next (thicker = more cars). Dates are when Teslascope saw the version on any car in any region; the region and car choose which versions and steps appear.</div>
   <div style="overflow-x:auto"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">${axis}${lines}${bars}${jl}</svg></div>`;
  $$(".swb",host).forEach(g=>{const n=byV.get(g.dataset.v);g.onclick=()=>location.hash="#/software/"+encodeURIComponent(n.version);
    g.onmousemove=ev=>{showTip(ev,`<b>${esc(n.version)}</b>${n.fsd.length?" · "+esc(n.fsd.map(swFsdTxt).join(", ")):""}<br>First seen ${swDate(n.first)}<br>Last installs ${n.last?dayName(n.last):"–"}<br>${n0(n.region_installs)} cars in ${esc(SWS.region)}, ${n0(n.installs)} in all regions`);$$(".swe",host).forEach(p=>{p.style.strokeOpacity=p.dataset.s===n.version||p.dataset.d===n.version?".8":".08"})};
    g.onmouseleave=()=>{hideTip();$$(".swe",host).forEach(p=>p.style.strokeOpacity=".28")}})}
async function pageSoftware(arg){
  if(arg)return pageSoftwareOne(decodeURIComponent(arg));
  loading("sw");const o=await fetchJ("software?"+swQ());
  if(o.empty){main.innerHTML=`<h1>Software</h1><div class="sub">Tesla software versions, their release notes and who has them, from Teslascope. None are held yet.</div><div id="sws" style="margin-top:10px"></div>`;swSync($("#sws"),{left:1},()=>{bust("software");pageSoftware()});return}
  if(o.error){main.innerHTML=`<h1>Software</h1>`+errBox(o.error,"Could not read the versions");return}
  if(!o.choices.regions.some(r=>r.name===SWS.region)&&!o.choices.countries.some(c=>c.country===SWS.region)){SWS.region=o.choices.regions[0].name;swSave();return pageSoftware()}      // a remembered name that is no longer a region (it was "Down Under")
  const ch=o.choices,vs=o.versions,keys=vs.map(v=>v.version);swDefaultCar(ch.my_car&&ch.models.some(m=>m.model===ch.my_car.model&&(m.hw||"")===(ch.my_car.hw||""))?ch.my_car:null);{const rg=ch.regions.find(r=>r.name===SWS.region);SWRC=rg?rg.countries:[SWS.region]}
  if(!SWS.a||!keys.includes(SWS.a))SWS.a=keys[Math.min(keys.length-1,Math.max(0,keys.indexOf(o.mine)+3))]||keys[keys.length-1]||"";
  if(!SWS.b||!keys.includes(SWS.b))SWS.b=o.mine&&keys.includes(o.mine)?o.mine:keys[0]||"";
  if((SWS.fsd==="fsd"&&swHw()==="TeslaAP3")||(SWS.fsd==="lite"&&swHw()==="TeslaAP4"))SWS.fsd="";
  const carOpts=`<option value="">All cars</option>`+ch.models.map(m=>`<option value="${esc(m.model+"|"+(m.hw||""))}">${esc(m.label)}${ch.my_car&&m.model===ch.my_car.model&&(m.hw||"")===(ch.my_car.hw||"")?" (my car)":""}</option>`).join("");
  main.innerHTML=`<h1>Software</h1><div class="sub">Tesla software versions from Teslascope: ${n0(o.held.n)} held, from ${esc(o.held.oldest||"–")} to ${esc(o.held.newest||"–")}.${o.mine?" Your car is on "+esc(o.mine)+".":""} Car counts are cars Teslascope has seen, so they are a sample, not every car.</div>
   <div id="sws" style="margin-top:8px"></div>
   <div class="bar"><select id="swr"><optgroup label="Regions">${ch.regions.map(r=>`<option value="${esc(r.name)}">${esc(r.name)} (${r.countries.length})</option>`).join("")}</optgroup><optgroup label="Countries">${ch.countries.map(c=>`<option value="${esc(c.country)}">${esc(swCountry(c.country))}</option>`).join("")}</optgroup></select><select id="swc">${carOpts}</select>
    <button class="chip ${SWS.tab==="versions"?"on":""}" data-t="versions">Versions</button><button class="chip ${SWS.tab==="timeline"?"on":""}" data-t="timeline">Timeline</button><button class="chip ${SWS.tab==="feature"?"on":""}" data-t="feature">When a feature arrived</button><button class="chip ${SWS.tab==="compare"?"on":""}" data-t="compare">Compare two versions</button></div>
   <div class="bar" id="swfl"><label class="sub">First seen from <input type="date" id="swd" value="${esc(SWS.since)}"></label>${[["","Any"],["fsd","FSD"],["lite","FSD Lite"],["no","No FSD"]].filter(f=>!(f[0]==="fsd"&&swHw()==="TeslaAP3")&&!(f[0]==="lite"&&swHw()==="TeslaAP4")).map(f=>`<button class="chip ${SWS.fsd===f[0]?"on":""}" data-f="${f[0]}">${f[1]}</button>`).join("")}<span class="sub" id="swsh"></span></div>
   <div id="swb"></div>`;
  $("#swr").value=SWS.region;$("#swc").value=SWS.car;
  $("#swr").onchange=e=>{SWS.region=e.target.value;swSave();bust("software");pageSoftware()};$("#swc").onchange=e=>{SWS.car=e.target.value;SWS.carSet=1;swSave();pageSoftware()};
  $$("[data-t]").forEach(b=>b.onclick=()=>{SWS.tab=b.dataset.t;swSave();$$("[data-t]").forEach(x=>x.classList.toggle("on",x===b));body()});
  swSync($("#sws"),o,()=>{bust("software");pageSoftware()});
  const carName=(SWS.car?(ch.models.find(m=>m.model+"|"+(m.hw||"")===SWS.car)||{}).label:"")||"any car";
  const vf=()=>vs.filter(v=>(!SWS.since||(v.first||"").slice(0,10)>=SWS.since)&&swFsdOk(v));
  $("#swd").onchange=e=>{SWS.since=e.target.value;swSave();body()};
  $$("[data-f]").forEach(b=>b.onclick=()=>{SWS.fsd=b.dataset.f;swSave();$$("[data-f]").forEach(x=>x.classList.toggle("on",x===b));body()});
  const body=()=>{const host=$("#swb"),vl=vf(),pick=SWS.tab==="versions"||SWS.tab==="timeline";
    $("#swfl").style.display=pick?"":"none";
    $("#swsh").textContent=pick?"Showing only what "+carName+" in "+SWS.region+" can install: "+n0(vl.length)+" of "+n0(vs.length)+" versions.":"";
    if(SWS.tab==="timeline"){
      host.innerHTML='<div class="sub">Loading…</div>';
      fetchJ("software/timeline?"+swQ()).then(t=>{if(!document.body.contains(host)||SWS.tab!=="timeline")return;
        const mk=v=>({version:v.version,first:v.first,t0:Date.parse(v.first),last:t.last[v.version]||null,t1:Date.parse((t.last[v.version]||(v.first||"").slice(0,10))+"T23:59:59Z"),fsd:v.fsd,region_installs:v.region_installs,installs:v.installs});
        const have=new Set(vl.map(v=>v.version)),inJ=t.journey.filter(j=>!SWS.since||!j.to||j.to.slice(0,10)>=SWS.since);
        const nodes=vl.concat(inJ.filter(j=>!have.has(j.version)&&t.extra[j.version]).map(j=>t.extra[j.version])).map(mk).filter(n=>!isNaN(n.t0)).sort((a,b)=>b.t0-a.t0);
        host.innerHTML=swJourneyBar(o,true)+'<div id="swch"></div>';swChart($("#swch"),nodes,t.edges,o.mine,inJ);
        $$("[data-jc]",host).forEach(b=>b.onclick=()=>{const[a,z]=b.dataset.jc.split(">");SWS.a=a;SWS.b=z;SWS.tab="compare";swSave();$$("[data-t]").forEach(x=>x.classList.toggle("on",x.dataset.t==="compare"));body()})});return}
    if(SWS.tab==="versions"){
      host.innerHTML=`${swJourneyBar(o,true)}<div class="tiles">${tile(n0(vl.length),"versions for "+esc(SWS.region))}${tile(n0(vl.filter(v=>v.fsd.some(f=>f.kind!=="lite")).length),"include FSD")}${swHw()==="TeslaAP4"?"":tile(n0(vl.filter(v=>v.fsd.some(f=>f.kind==="lite")).length),"include FSD Lite")}${tile(vl[0]?esc(vl[0].version):"–","newest")}</div><div class="bar" id="swpick">${swPick()}</div><div id="swt"></div>`;
      table($("#swt"),[{k:"vk",t:"Version",l:1,f:r=>`<b>${esc(r.version)}</b> ${swMine(r.mine)}`},{k:"fsdk",t:"FSD",l:1,f:r=>swFsd(r.fsd,(SWS.car.split("|")[1]||""))||'<span class="sub">–</span>'},{k:"first",t:"First seen",f:r=>swDate(r.first)},{k:"region_installs",t:"Cars in "+esc(SWS.region),f:r=>n0(r.region_installs)},{k:"installs",t:"Cars, all regions",f:r=>n0(r.installs)},{k:"cmp",t:"Compare",l:1,f:r=>`<a href="#" class="pill" data-cf="${esc(r.version)}" title="Compare from this version">From</a> <a href="#" class="pill" data-ct="${esc(r.version)}" title="Compare to this version">To</a>`}],
        vl.map(v=>Object.assign({vk:swKey(v.version),fsdk:v.fsd.length?v.fsd[0].v:""},v)),r=>location.hash="#/software/"+encodeURIComponent(r.version),"vk");
    }else if(SWS.tab==="feature"){
      host.innerHTML=`<div class="bar"><input type="search" id="swq" placeholder="Search release notes, for example welcome animation" value="${esc(SWS.q)}" style="min-width:320px"></div><div id="swf"></div>`;
      let tm=null;const go=async()=>{const q=SWS.q.trim();if(q.length<3){$("#swf").innerHTML='<div class="sub">Type at least three letters of a feature name.</div>';return}
        const r=await fetchJ("software/first?region="+encodeURIComponent(SWS.region)+"&q="+encodeURIComponent(q));if(!document.body.contains($("#swf")))return;
        if(!r.rows.length){$("#swf").innerHTML=`<div class="empty">No release note for ${esc(SWS.region)} mentions that.</div>`;return}
        const by=new Map();r.rows.forEach(x=>{if(!by.has(x.note_key))by.set(x.note_key,[]);by.get(x.note_key).push(x)});
        $("#swf").innerHTML=[...by.values()].map(g=>`<div class="card" style="margin-bottom:10px"><h2 style="margin-top:0">${esc(g[g.length-1].title)}</h2><div class="sub">First reached ${esc(SWS.region)} on ${esc(g[0].first_tag||g[0].first_page)}, seen ${swDate(g[0].first_seen)}.</div>
          <table class="kv"><thead><tr><th class="l">Change</th><th class="l">Listed on</th><th class="l">First seen</th><th class="l">Countries</th><th class="l">Listed again on</th></tr></thead><tbody>${g.map(x=>`<tr><td class="l">${x.change==="new"?"Added":"Text changed"}</td><td class="l"><a href="#/software/${encodeURIComponent(x.first_tag||x.first_page)}">${esc(x.first_tag||x.first_page)}</a></td><td class="l">${swDate(x.first_seen)}</td><td class="l">${esc((x.countries||[]).join(", ").toUpperCase())}</td><td class="l">${(x.repeated_in||[]).slice(0,6).map(esc).join(", ")}${(x.repeated_in||[]).length>6?" +"+((x.repeated_in||[]).length-6):""}</td></tr><tr><td colspan="5" class="l sub">${swChanged(x.diff)?"Compared with "+esc(x.prev_tag)+": <b>bold</b> is new, <s>struck through</s> was removed.<br>"+swDiff(x.diff):esc((x.description||"").slice(0,400)).replace(/\n/g,"<br>")}</td></tr>`).join("")}</tbody></table></div>`).join("")};
      $("#swq").oninput=e=>{SWS.q=e.target.value;swSave();clearTimeout(tm);tm=setTimeout(go,300)};go();
    }else{
      host.innerHTML=`<div class="bar"><span>From</span><input id="swa" list="swl" value="${esc(SWS.a)}" size="14" autocomplete="off" placeholder="2026.8.200"><span>to</span><input id="swb2" list="swl" value="${esc(SWS.b)}" size="14" autocomplete="off" placeholder="2026.38.5.5"><button class="chip" id="swsw" title="Swap the two versions">⇄</button></div><datalist id="swl">${o.all_versions.map(k=>`<option value="${esc(k)}"></option>`).join("")}</datalist>${swJourneyBar(o,true)}<div id="swcmp"></div>`;
      const run=async()=>{SWS.a=$("#swa").value.trim();SWS.b=$("#swb2").value.trim();swSave();const box=$("#swcmp");
        const bad=[SWS.a,SWS.b].filter(v=>!o.all_versions.includes(v));
        if(bad.length){box.innerHTML=`<div class="sub">${bad.map(esc).join(" and ")} ${bad.length>1?"are":"is"} not held. Fetch more versions above, or pick one from the list.</div>`;return}
        if(swKey(SWS.a)>=swKey(SWS.b)){box.innerHTML='<div class="sub">Pick an older version first and a newer one second.</div>';return}
        box.innerHTML='<div class="sub">Comparing…</div>';const r=await fetchJ("software/compare?a="+encodeURIComponent(SWS.a)+"&b="+encodeURIComponent(SWS.b)+"&"+swQ());if(!document.body.contains(box))return;
        if(r.error){box.innerHTML=errBox(r.error,"Could not compare");return}
        SWRC=r.countries||SWRC;const nb=r.between_region.length;
        box.innerHTML=`<div class="sub">${esc(SWS.region)} had ${n0(nb)} version${nb===1?"":"s"} between these two (${n0(r.between.length)} held in all regions).${r.a_page_lists_nothing_here?" No release notes for "+esc(SWS.region)+" were listed on "+esc(r.a)+" itself, so what it had is taken from the notes listed on the versions before it.":""}</div>
         <h2>Added by ${esc(r.b)} <small class="sub">${n0(r.listed_new.length)}</small></h2>${swNotes(r.listed_new,"Nothing new is listed on "+esc(r.b)+".")}
         <h2>Text changed <small class="sub">${n0(r.listed_revised.length)}</small></h2>${swNotes(r.listed_revised,"No feature was reworded.")}
         <h2>Installed on the way, not in the notes of ${esc(r.b)} <small class="sub">${n0(r.skipped.length)}</small></h2><div class="sub" style="margin-bottom:6px">Listed on a version between the two for ${esc(SWS.region)}; ${esc(r.b)}'s own notes do not repeat them. Cars that went through those versions have them.</div>${swNotes(r.skipped,"Nothing was listed only on a version in between.")}
         <h2>Listed again on ${esc(r.b)} <small class="sub">${n0(r.listed_again.length)}</small></h2><div class="sub" style="margin-bottom:6px">Already listed on ${esc(r.a)} with the same text.</div>${swNotes(r.listed_again,"None.")}
         ${(()=>{const car=r.others.filter(x=>x.region_cars),elsewhere=r.others.filter(x=>!x.region_cars);return `<h2>Listed for ${esc(SWS.region)}, but for other car types <small class="sub">${n0(car.length)}</small></h2>${swNotes(car,"None.")}<h2>Only listed in other regions <small class="sub">${n0(elsewhere.length)}</small></h2>${swNotes(elsewhere,"None.")}`})()}`};
      $("#swa").onchange=run;$("#swb2").onchange=run;$("#swsw").onclick=()=>{const a=$("#swa").value;$("#swa").value=$("#swb2").value;$("#swb2").value=a;run()};run()}
    $$("[data-jc]",host).forEach(b=>b.onclick=()=>{const[a,z]=b.dataset.jc.split(">");SWS.a=a;SWS.b=z;SWS.tab="compare";swSave();$$("[data-t]").forEach(x=>x.classList.toggle("on",x.dataset.t==="compare"));body()});
    $$("[data-cf],[data-ct]",host).forEach(a=>a.onclick=e=>{e.preventDefault();e.stopPropagation();if(a.dataset.cf)SWS.a=a.dataset.cf;else SWS.b=a.dataset.ct;swSave();pickRefresh()});
    const goCompare=()=>{SWS.tab="compare";swSave();$$("[data-t]").forEach(x=>x.classList.toggle("on",x.dataset.t==="compare"));body()};
    function pickRefresh(){const x=$("#swpick",host);if(!x)return;x.innerHTML=swPick();$("#swgo",x).onclick=goCompare}pickRefresh();
  };
  body()}
// the countries of the chosen region that have cars on this version ("UA 2"), so a small number under a big region name says where it comes from
function swRegionCountries(u,d){const rc=new Set((d.region_countries||[]).map(x=>String(x).toLowerCase())),l=(u.countries||[]).filter(c=>rc.has(String(c.country||"").toLowerCase()));return l.length?" ("+l.slice(0,4).map(c=>String(c.country).toUpperCase()+" "+n0(c.installs)).join(", ")+")":""}
async function pageSoftwareOne(v){
  loading();const d=await fetchJ("software/version?v="+encodeURIComponent(v)+"&"+swQ());
  if(d.redirect){location.replace("#/software/"+encodeURIComponent(d.redirect));return}          // a note tag that is not a version: the version whose page carried it
  if(d.error){main.innerHTML=crumbs("#/software","Software")+`<h1>Software ${esc(v)}</h1>`+errBox(d.error,"Could not read this version");return}
  SWRC=d.region_countries||[];swDefaultCar(d.my_car);const u=d.uptake,o=d.own,hw=(SWS.car.split("|")[1]||""),carLabel=d.car_label||"";
  main.innerHTML=crumbs("#/software","Software")+`<h1>Software ${esc(v)} ${swFsd(u.fsd,hw)}</h1><div class="sub">First seen ${swDate(u.first_spotted)}, in any region (${n0(u.installs)} cars so far).${u.region_installs==null?"":` Of those, ${n0(u.region_installs)} ${u.region_installs===1?"is":"are"} in ${esc(SWS.region)}${swRegionCountries(u,d)}.${u.region_installs_ignored?` ${n0(u.region_installs_ignored)} more ${u.region_installs_ignored===1?"car is":"cars are"} listed in ${esc(SWS.region)} but in a country or on a computer without that FSD, so not counted: this is an FSD version and those cars get the non-FSD ones.`:""}`} ${!(u.fsd||[]).length&&(u.fsd_elsewhere||[]).length?` ${(u.fsd_elsewhere).map(swFsdTxt).join(", ")} is not counted here: ${(u.fsd_countries||[]).length?"no car of "+esc(SWS.region)+" in an FSD-approved country is on this version":esc(SWS.region)+" has no FSD-approved country"}.`:""} <span title="The region and car chosen on the Software page">Showing ${esc(SWS.region)}${SWS.car?" · "+esc(carLabel||SWS.car.split("|")[0]):""}.</span></div>
   <div class="bar"><button class="chip" id="cmpf">Compare from this version</button><button class="chip" id="cmpt">Compare to this version</button></div>
   <div class="tiles">${tile(n0(u.installs),"cars seen on it")}${tile(u.region_installs==null?"–":n0(u.region_installs),"in "+esc(SWS.region))}${tile(n0(u.pending),"waiting for it")}${tile(n0(o.items.length),"new in this version")}</div>
   <div class="card" style="margin-top:12px"><h2 style="margin-top:0">New in this version</h2>${o.scope==="region"?`<div class="sub" style="margin-bottom:6px">The notes of this version are not for ${esc(carLabel||"this car")}.</div>`:""}
    ${swNotes(o.items.map(f=>Object.assign({},f,{text:f.description,was_tag:null})),o.scope==="none"?"No release notes are held for this version.":"Nothing in its notes is new.")}
    ${o.repeated.length?`<div class="sub swrep" style="margin-top:8px">Already released with the same text: ${o.repeated.map(x=>`<span title="Last listed on ${esc(x.last)}">${esc(x.title)} <a href="#/software/${encodeURIComponent(x.first_version||x.first)}">${esc(x.first)}</a></span>`).join(" · ")}</div>`:""}</div>
   <details class="card" style="margin-top:12px"><summary><b>Everything listed up to this version for ${esc(SWS.region)}</b> <span class="sub">${n0(d.features.length)}</span></summary><div class="sub" style="margin:6px 0">The newest text of each feature listed on this version or any before it. Those not on this version's own page were listed earlier.</div>
    ${swNotes(d.features.map(f=>Object.assign({},f,{tag:f.tag,text:f.description,was_tag:null,first_tag:f.listed_on_page?null:f.seen_on})),"No release notes are held for this version.")}</details>
   <div class="chr2" style="margin-top:12px"><div class="card"><h2 style="margin-top:0">By country</h2><table class="kv"><tbody>${u.countries.slice(0,20).map(c=>`<tr><td class="l">${esc(String(c.country||"?").toUpperCase())}</td><td>${n0(c.installs)}</td></tr>`).join("")}</tbody></table></div>
    <div class="card"><h2 style="margin-top:0">By car</h2><table class="kv"><tbody>${u.models.map(m=>`<tr><td class="l">${esc(m.label)}</td><td>${n0(m.installs)}</td></tr>`).join("")}</tbody></table></div>
    <div class="card"><h2 style="margin-top:0">Cars came from</h2><table class="kv"><tbody>${u.from.length?u.from.slice(0,12).map(c=>`<tr ${c.region?"":'class="sub"'}><td class="l"><a href="#/software/${encodeURIComponent(c.version)}">${esc(c.version)}</a>${c.region?"":" <span class='sub'>other regions</span>"}</td><td>${n0(c.installs)}</td></tr>`).join(""):'<tr><td class="l sub">Not known.</td></tr>'}</tbody></table></div>
    <div class="card"><h2 style="margin-top:0">Installs per day</h2><table class="kv"><tbody>${u.daily.slice(0,14).map(c=>`<tr><td class="l">${esc(dayName(c.day))}</td><td>${n0(c.installs)}</td></tr>`).join("")||'<tr><td class="l sub">Not known.</td></tr>'}</tbody></table></div></div>`;
  const go=k=>()=>{SWS[k]=v;SWS.tab="compare";swSave();location.hash="#/software"};$("#cmpf").onclick=go("a");$("#cmpt").onclick=go("b")}

// ---------- Timeline: Recent, Sentry and Saved of each volume on one time line that zooms, the gaps in Recent, and all volumes together. Made from the footage log (no drive is read);
// times are the car's clock, as the file names give them. A click goes to that day in TeslaCam.
const TMK=["recent","sentry","saved"],TMKN={recent:"Recent",sentry:"Sentry",saved:"Saved"},TMPAL=["#8b5cf6","#f59e0b","#14b8a6","#ec4899","#0ea5e9","#84cc16","#f43f5e","#a855f7"],tmCol=r=>TMPAL[(String(r).charCodeAt(0)||0)%TMPAL.length];      // a volume keeps its colour by its own letter; no name or colour is written against a drive
let TMS={gap:300,list:"all",v0:null,v1:null,data:null,hover:null};      // gap: the smallest gap shown (s); list: whose gaps the list shows; v0, v1: the time shown; hover: the pointer {x, y}
const tmP=n=>String(n).padStart(2,"0"),tmU=t=>new Date(t*1000);
const tmT=t=>{const d=tmU(t);return tmP(d.getUTCHours())+":"+tmP(d.getUTCMinutes())};
const tmD=t=>{const d=tmU(t);return d.getUTCDate()+" "+MON[d.getUTCMonth()]};
const tmDT=t=>tmD(t)+" "+tmT(t),tmDay=t=>tmU(t).toISOString().slice(0,10);
const tmLen=s=>s>=172800?Math.round(s/86400)+" days":s>=3600?Math.floor(s/3600)+" h "+Math.round(s%3600/60)+" min":Math.max(1,Math.round(s/60))+" min";
const tmGo=day=>{TCS.r={p:"custom",a:day,b:day,_r:1};try{localStorage.setItem("rng:teslacam",JSON.stringify({p:"custom",a:day,b:day}))}catch(e){}location.hash="#/teslacam"};      // the TeslaCam page takes its range from what is kept, unless the range is marked as set (_r)
const tmIx=r=>{const i="AUJL".indexOf(r);return i<0?9:i};
const tmFirst=(sp,t)=>{let lo=0,hi=sp.length;while(lo<hi){const m=(lo+hi)>>1;if(sp[m][1]<=t)lo=m+1;else hi=m}return lo};      // the first span that ends after t
const tmFit=()=>{const T=TMS.data,pad=Math.max(3600,(T.t1-T.t0)*.01);TMS.v0=T.t0-pad;TMS.v1=T.t1+pad};
const tmLast=s=>{const T=TMS.data;TMS.v1=T.t1+600;TMS.v0=Math.max(T.t0-600,TMS.v1-s)};
const tmGapKind=(g,solo)=>solo?(g.ss>=.5?"ss":"none"):g.by&&g.by.length?"else":g.ss>=.5?"ss":"none";      // else: the video is on another volume; ss: Sentry / Saved covers it; none: nobody has it
const tmGapNote=(g,solo)=>{const k=tmGapKind(g,solo);return k==="else"?"also on "+g.by.map(drName).join(", "):k==="ss"?"Sentry / Saved covers "+Math.round(g.ss*100)+"%":"no video of any kind"+(g.ss>0?" ("+Math.round(g.ss*100)+"% Sentry / Saved)":"")};
const tmCov=(sp,v0,v1,nb)=>{const out=new Float64Array(nb),bd=(v1-v0)/nb;for(let i=tmFirst(sp,v0);i<sp.length&&sp[i][0]<v1;i++){let s=Math.max(sp[i][0],v0),e=Math.min(sp[i][1],v1),b=Math.floor((s-v0)/bd);for(;b<nb&&v0+b*bd<e;b++){const a=Math.max(s,v0+b*bd),z=Math.min(e,v0+(b+1)*bd);if(z>a)out[b]+=(z-a)/bd}}return out};
function tmRows(){const T=TMS.data;return [{id:"all",name:"All volumes",d:T.all,solo:true}].concat(Object.keys(T.roles).sort((a,b)=>tmIx(a)-tmIx(b)).map(r=>({id:r,name:drName(r),d:T.roles[r],solo:false})))}
const TMG={top:8,lh:84,ax:24,lane:9,blk:46,lb:132,rt:14};
function tmGeom(W){const rows=tmRows();return {rows,W,H:TMG.top+TMG.lh+TMG.ax+rows.length*TMG.blk+6,pw:W-TMG.lb-TMG.rt,y0:TMG.top+TMG.lh+TMG.ax}}
function tmDraw(){
  const cv=$("#tmc");if(!cv||!TMS.data)return;const T=TMS.data,W=Math.max(480,cv.parentElement.clientWidth-16),G=tmGeom(W),dpr=window.devicePixelRatio||1;
  cv.width=W*dpr;cv.height=G.H*dpr;cv.style.width=W+"px";cv.style.height=G.H+"px";
  const g=cv.getContext("2d");g.scale(dpr,dpr);const cs=getComputedStyle(document.documentElement),c=n=>cs.getPropertyValue(n).trim();
  const KC={recent:c("--drive"),sentry:"#e0201b",saved:c("--charge")},ink=c("--ink"),mut=c("--mut"),line=c("--line"),bad=c("--bad"),warn="#f59e0b";
  const v0=TMS.v0,v1=TMS.v1,x=t=>TMG.lb+(t-v0)/(v1-v0)*G.pw,L=TMG.lb,R=L+G.pw;
  g.font="11px -apple-system,BlinkMacSystemFont,system-ui,sans-serif";g.textBaseline="middle";
  // axis and the vertical lines through everything
  const steps=[60,300,900,1800,3600,10800,21600,43200,86400,172800,604800,2592000,7776000],span=v1-v0,step=steps.find(s=>span/s<=G.pw/84)||steps[steps.length-1],ay=TMG.top+TMG.lh+TMG.ax/2;
  g.strokeStyle=line;g.fillStyle=mut;g.lineWidth=1;g.textAlign="left";
  const ticks=[];if(step>=2592000){const d0=tmU(v0);for(let y=d0.getUTCFullYear(),m=d0.getUTCMonth();;m+=step>=7776000?3:1){const t=Date.UTC(y,m,1)/1000;if(t>=v1)break;if(t>=v0)ticks.push(t)}}else for(let t=Math.ceil(v0/step)*step;t<v1;t+=step)ticks.push(t);
  ticks.forEach(t=>{const px=Math.round(x(t))+.5;g.beginPath();g.moveTo(px,TMG.top);g.lineTo(px,G.H-6);g.stroke();
    const midnight=t%86400===0;g.fillStyle=step>=86400||midnight?ink:mut;g.fillText(step>=2592000?MON[tmU(t).getUTCMonth()]+" "+tmU(t).getUTCFullYear():step>=86400?tmD(t):midnight?tmD(t):tmT(t),px+4,ay)});
  // the line: how much of the time shown has Recent video (each volume, and all together)
  const nb=Math.max(20,Math.floor(G.pw/4)),ly=TMG.top,lh=TMG.lh-6;
  g.textAlign="right";g.fillStyle=mut;[0,50,100].forEach(p=>{const y=ly+lh*(1-p/100);g.fillText(p+"%",L-8,y);g.strokeStyle=line;g.beginPath();g.moveTo(L,Math.round(y)+.5);g.lineTo(R,Math.round(y)+.5);g.stroke()});
  g.textAlign="left";g.fillText("Recent video",8,ly+8);g.fillText("share of the time",8,ly+22);
  const series=G.rows.slice(1).map(r=>({col:tmCol(r.id),w:1.4,cov:tmCov(r.d.recent,v0,v1,nb)})).concat([{col:ink,w:2.4,cov:tmCov(T.all.recent,v0,v1,nb)}]);
  series.forEach(s=>{g.strokeStyle=s.col;g.lineWidth=s.w;g.beginPath();s.cov.forEach((f,b)=>{const px=L+(b+.5)/nb*G.pw,py=ly+lh*(1-Math.min(1,f));b?g.lineTo(px,py):g.moveTo(px,py)});g.stroke()});
  // each block: three lanes, the gaps of Recent drawn over its lane
  G.rows.forEach((r,i)=>{const by=G.y0+i*TMG.blk;
    g.textAlign="left";g.fillStyle=ink;g.font="600 12px -apple-system,BlinkMacSystemFont,system-ui,sans-serif";g.fillText(r.name,8,by+TMG.blk/2-8);g.font="10px -apple-system,BlinkMacSystemFont,system-ui,sans-serif";g.fillStyle=mut;
    g.fillText(r.id==="all"?"every volume":(window.ROOTS&&window.ROOTS[r.id]?"connected":"not connected"),8,by+TMG.blk/2+6);
    TMK.forEach((k,j)=>{const y=by+4+j*(TMG.lane+1);g.fillStyle=mut;g.textAlign="right";g.font="8px system-ui,sans-serif";g.fillText(TMKN[k],L-6,y+TMG.lane/2);
      g.fillStyle=KC[k];const sp=r.d[k]||[];for(let q=tmFirst(sp,v0);q<sp.length&&sp[q][0]<v1;q++){const a=Math.max(L,x(sp[q][0])),b=Math.min(R,x(sp[q][1]));g.fillRect(a,y,Math.max(1,b-a),TMG.lane)}});
    const gy=by+4;(r.d.gaps||[]).forEach(gp=>{if(gp.e-gp.s<TMS.gap||gp.e<v0||gp.s>v1)return;const k=tmGapKind(gp,r.solo),a=Math.max(L,x(gp.s)),b=Math.min(R,x(gp.e));
      const longGap=gp.e-gp.s>2*86400;g.globalAlpha=longGap?.2:.55;g.fillStyle=k==="else"?warn:k==="ss"?mut:bad;g.fillRect(a,gy,Math.max(2,b-a),TMG.lane);g.globalAlpha=1});
    g.strokeStyle=line;g.beginPath();g.moveTo(8,by+TMG.blk-1.5);g.lineTo(R,by+TMG.blk-1.5);g.stroke()});
  // the pointer
  const h=TMS.hover;if(h&&h.x>=L&&h.x<=R){g.strokeStyle=ink;g.globalAlpha=.5;g.beginPath();g.moveTo(Math.round(h.x)+.5,TMG.top);g.lineTo(Math.round(h.x)+.5,G.H-6);g.stroke();g.globalAlpha=1}
}
function tmTip(e){
  const cv=$("#tmc"),tip=$("#tmtip");if(!cv||!tip)return;const rc=cv.getBoundingClientRect(),px=e.clientX-rc.left,py=e.clientY-rc.top,G=tmGeom(Math.max(480,cv.parentElement.clientWidth-16));
  TMS.hover={x:px,y:py};const inside=px>=TMG.lb&&px<=TMG.lb+G.pw&&py>=0&&py<=G.H;
  if(!inside){tip.hidden=true;tmDraw();return}
  const t=TMS.v0+(px-TMG.lb)/G.pw*(TMS.v1-TMS.v0),sec=Math.max(60,(TMS.v1-TMS.v0)/G.pw*3);let h="<b>"+tmDT(t)+"</b>";
  if(py>=G.y0){const i=Math.floor((py-G.y0)/TMG.blk),r=G.rows[i];if(r){const j=Math.floor((py-G.y0-i*TMG.blk-4)/(TMG.lane+1)),k=TMK[Math.max(0,Math.min(2,j))];
    const hit=(r.d[k]||[]).find(s=>s[0]-sec<=t&&t<=s[1]+sec),gap=(r.d.gaps||[]).find(g=>g.s<=t&&t<=g.e&&g.e-g.s>=TMS.gap);
    h+="<br>"+esc(r.name)+" · "+TMKN[k]+": "+(hit?tmDT(hit[0])+" – "+tmT(hit[1])+" ("+tmLen(hit[1]-hit[0])+")":"none here");
    if(gap)h+="<br>Gap in Recent: "+tmDT(gap.s)+" – "+tmDT(gap.e)+" ("+tmLen(gap.e-gap.s)+")<br>"+esc(tmGapNote(gap,r.solo))}}
  else if(py<=TMG.top+TMG.lh){const n=Math.max(20,Math.floor(G.pw/4)),b=Math.min(n-1,Math.floor((px-TMG.lb)/G.pw*n));
    G.rows.forEach(r=>{const f=tmCov(r.d.recent,TMS.v0,TMS.v1,n)[b];h+="<br>"+esc(r.name)+": "+Math.round(f*100)+"%"})}
  h+="<br><span style='color:var(--mut)'>Click: open this day</span>";tip.innerHTML=h;tip.hidden=false;
  const cw=cv.parentElement.clientWidth,tw=tip.offsetWidth;tip.style.left=Math.min(cw-tw-4,Math.max(4,px+14))+"px";tip.style.top=Math.max(4,Math.min(G.H-tip.offsetHeight-4,py+12))+"px";tmDraw()}
function tmZoom(f,cx){const T=TMS.data,lo=T.t0-86400*3,hi=T.t1+86400*3,c=cx==null?(TMS.v0+TMS.v1)/2:cx;let a=c-(c-TMS.v0)*f,b=c+(TMS.v1-c)*f;if(b-a<120){const m=(a+b)/2;a=m-60;b=m+60}if(b-a>hi-lo){a=lo;b=hi}TMS.v0=a;TMS.v1=b;tmDraw()}
function tmPan(d){const T=TMS.data,w=TMS.v1-TMS.v0;let a=TMS.v0+d,b=TMS.v1+d;if(a<T.t0-86400*3-w*.5){a=T.t0-86400*3-w*.5;b=a+w}if(b>T.t1+86400*3+w*.5){b=T.t1+86400*3+w*.5;a=b-w}TMS.v0=a;TMS.v1=b}
function tmTable(){
  const T=TMS.data,rows=tmRows(),min=m=>m>=120?Math.floor(m/60)+" h "+m%60+" min":m+" min",G=r=>(r.d.gaps||[]).filter(g=>g.e-g.s>=TMS.gap),span=r=>{const a=TMK.map(k=>(r.d[k]||[])[0]).filter(Boolean).map(s=>s[0]),b=TMK.map(k=>(r.d[k]||[]).slice(-1)[0]).filter(Boolean).map(s=>s[1]);return a.length?tmD(Math.min(...a))+" – "+tmD(Math.max(...b)):"–"};
  const body=rows.map(r=>{const m=r.d.minutes||{recent:Math.round((r.d.recent||[]).reduce((s,x)=>s+x[1]-x[0],0)/60),sentry:Math.round((r.d.sentry||[]).reduce((s,x)=>s+x[1]-x[0],0)/60),saved:Math.round((r.d.saved||[]).reduce((s,x)=>s+x[1]-x[0],0)/60)},gs=G(r),el=r.solo?0:gs.filter(g=>tmGapKind(g,false)==="else").length,ss=gs.filter(g=>tmGapKind(g,r.solo)==="ss").length;
    return `<tr><td class="l"><b>${esc(r.name)}</b></td><td>${min(m.recent)}</td><td>${min(m.sentry)}</td><td>${min(m.saved)}</td><td class="l">${span(r)}</td><td>${gs.length}</td><td>${r.solo?"–":el}</td><td>${ss}</td></tr>`}).join("");
  return `<table><thead><tr><th class="l">Volume</th><th>Recent</th><th>Sentry</th><th>Saved</th><th class="l">From – to</th><th title="Breaks in Recent of at least the length chosen above">Gaps</th><th title="Gaps whose video is on another volume">on another</th><th title="Gaps that Sentry or Saved video covers at least half of">Sentry / Saved</th></tr></thead><tbody>${body}</tbody></table>`}
function tmList(){
  const T=TMS.data,rows=tmRows(),cur=rows.find(r=>r.id===TMS.list)||rows[0],gs=(cur.d.gaps||[]).filter(g=>g.e-g.s>=TMS.gap).slice().reverse(),shown=gs.slice(0,150);
  const chips=rows.map(r=>`<button class="chip nw ${r.id===cur.id?"on":""}" data-tml="${esc(r.id)}">${esc(r.name)}</button>`).join("");
  const body=shown.map(g=>{const k=tmGapKind(g,cur.solo);return `<tr data-day="${tmDay(g.s)}" title="Open ${tmDay(g.s)} in TeslaCam"><td class="l">${tmD(g.s)} ${tmT(g.s)} – ${g.e-g.s>43200?tmDT(g.e):tmT(g.e)}</td><td>${tmLen(g.e-g.s)}</td><td class="l"><span class="pill ${k==="none"?"sc":k==="else"?"dc":""}">${esc(tmGapNote(g,cur.solo))}</span></td></tr>`}).join("");
  return `<h2>Gaps in Recent · ${esc(cur.name)}</h2><div class="bar">${chips}</div>${gs.length?`<table><thead><tr><th class="l">When (car clock)</th><th>Length</th><th class="l">What is known</th></tr></thead><tbody>${body}</tbody></table>${gs.length>shown.length?`<div class="sub" style="margin-top:6px">The newest ${shown.length} of ${gs.length}. A longer minimum above shows fewer.</div>`:""}`:`<div class="empty">No gaps of this length.</div>`}`}
function tmRender(){const x=$("#tmx");if(!x)return;x.innerHTML=tmTable()+tmList();
  $$("[data-tml]",x).forEach(b=>b.onclick=()=>{TMS.list=b.dataset.tml;tmRender()});$$("tr[data-day]",x).forEach(r=>r.onclick=()=>tmGo(r.dataset.day));tmDraw()}
async function pageTimeline(){
  loading();let T;try{T=await fetchJ("timeline")}catch(e){main.innerHTML=errBox(e.message,"The timeline could not be read");return}
  TMS.data=T;
  if(!T.t0){main.innerHTML='<h1>Timeline</h1><div class="empty">The footage log is empty: read a drive from the TeslaCam page first.</div>';return}
  if(TMS.v0==null||TMS.v1==null){if(T.t1-T.t0>45*86400)tmLast(30*86400);else tmFit()}
  const leg=[["All volumes","var(--ink)"]].concat(Object.keys(T.roles).sort((a,b)=>tmIx(a)-tmIx(b)).map(r=>[drName(r),tmCol(r)])).map(([n,c])=>`<span class="tml"><i style="background:${c}"></i>${esc(n)}</span>`).join("");
  const key=[["Recent","var(--drive)"],["Sentry","#e0201b"],["Saved","var(--charge)"]].map(([n,c])=>`<span class="tml"><i style="background:${c}"></i>${n}</span>`).join("")+
    [["Gap, video on another volume","#f59e0b"],["Gap nobody has (faint: over 2 days)","var(--bad)"],["Gap Sentry / Saved covers","var(--mut)"]].map(([n,c])=>`<span class="tml"><i style="background:${c};opacity:.6"></i>${n}</span>`).join("");
  main.innerHTML=`<h1>Timeline</h1><div class="sub">The video each volume holds, by the car's clock, from the footage log. Scroll to zoom, drag to move, click to open that day. A volume that is not connected shows what it held when it was last read.</div>
    <div class="bar" id="tmbar"><button class="chip" data-z="day">Last day</button><button class="chip" data-z="week">Last week</button><button class="chip" data-z="month">Last month</button><button class="chip" data-z="all">All</button>
      <button class="chip" data-z="in" title="Zoom in">＋</button><button class="chip" data-z="out" title="Zoom out">－</button><button class="chip" data-z="left" title="Earlier">◀</button><button class="chip" data-z="right" title="Later">▶</button>
      <span class="grow"></span><label class="sub">Show gaps of at least <select id="tmg">${[[60,"1 minute"],[300,"5 minutes"],[1800,"30 minutes"],[7200,"2 hours"],[43200,"12 hours"]].map(([s,n])=>`<option value="${s}" ${s===TMS.gap?"selected":""}>${n}</option>`).join("")}</select></label></div>
    <div class="card" id="tmcard" style="padding:8px;position:relative"><canvas id="tmc" style="display:block;cursor:crosshair"></canvas><div id="tmtip" class="tmtip" hidden></div></div>
    <div class="bar tmkey">${key}<span style="width:14px"></span>Line:${leg}</div><div id="tmx"></div>`;
  const cv=$("#tmc");let drag=null;
  cv.addEventListener("wheel",e=>{e.preventDefault();const rc=cv.getBoundingClientRect(),G=tmGeom(Math.max(480,cv.parentElement.clientWidth-16)),px=e.clientX-rc.left;if(px<TMG.lb)return;const t=TMS.v0+(px-TMG.lb)/G.pw*(TMS.v1-TMS.v0);tmZoom(Math.exp(Math.max(-300,Math.min(300,e.deltaY))*.0022),t);tmTip(e)},{passive:false});
  cv.addEventListener("mousedown",e=>{drag={x:e.clientX,v0:TMS.v0,v1:TMS.v1,moved:false}});
  const up=e=>{if(!drag)return;const d=drag;drag=null;cv.style.cursor="crosshair";if(!d.moved){const rc=cv.getBoundingClientRect(),G=tmGeom(Math.max(480,cv.parentElement.clientWidth-16)),px=e.clientX-rc.left;if(px>=TMG.lb&&px<=TMG.lb+G.pw){const t=TMS.v0+(px-TMG.lb)/G.pw*(TMS.v1-TMS.v0);tmGo(tmDay(t))}}};
  const mv=e=>{if(drag){const G=tmGeom(Math.max(480,cv.parentElement.clientWidth-16)),dx=e.clientX-drag.x;if(Math.abs(dx)>3){drag.moved=true;cv.style.cursor="grabbing"}if(drag.moved){TMS.v0=drag.v0;TMS.v1=drag.v1;tmPan(-dx/G.pw*(drag.v1-drag.v0));$("#tmtip").hidden=true;tmDraw();return}}tmTip(e)};
  cv.addEventListener("mousemove",mv);window.addEventListener("mouseup",up);cv.addEventListener("mouseleave",()=>{TMS.hover=null;$("#tmtip").hidden=true;tmDraw()});
  const rs=()=>tmDraw();window.addEventListener("resize",rs);TLOFF=()=>{window.removeEventListener("resize",rs);window.removeEventListener("mouseup",up)};
  $$("#tmbar [data-z]").forEach(b=>b.onclick=()=>{const z=b.dataset.z,w=TMS.v1-TMS.v0;if(z==="day")tmLast(86400);else if(z==="week")tmLast(7*86400);else if(z==="month")tmLast(30*86400);else if(z==="all")tmFit();else if(z==="in")tmZoom(.5);else if(z==="out")tmZoom(2);else if(z==="left"){tmPan(-w*.5)}else tmPan(w*.5);tmDraw()});
  $("#tmg").onchange=e=>{TMS.gap=+e.target.value;tmRender()};
  tmRender();
}
const ROUTES={activity:pageActivity,drives:pageDriveList,driveslist:pageDriveList,charges:pageCharges,battery:pageBattery,health:pageHealth,analytics:pageAnalytics,teslacam:pageTeslaCam,timeline:pageTimeline,queue:pageQueue,flips:pageDriveList,review:pageDriveList,dashcam:pageDriveList,parked:pageParked,idles:pageParked,places:()=>pagePlaces("places"),chargers:()=>pagePlaces("chargers"),alerts:pageAlerts,software:pageSoftware};
let PERF1=true;      // the first page after the window opened: its time since launch goes to the timing log too
const perfSend=(p,t0)=>{const now=performance.now(),b={route:p,ms:Math.round(now-t0)};if(PERF1){PERF1=false;b.first_ms=Math.round(now)}
  try{fetch0("/api/perf",{method:"POST",keepalive:true,body:JSON.stringify(b)}).catch(()=>{})}catch(e){}};       // ~/Library/Logs/tesla_perf.log (lib/perf_log.py)
async function route(){
  const t0=performance.now();
  if(!QUIET){RGEN++;RLOAD=RGEN}const myGen=RGEN;
  navTrack();hideTip();if(location.hash.indexOf("#/charge/")!==0){try{sessionStorage.removeItem("chargeSet")}catch(e){}}if(TLOFF){TLOFF();TLOFF=null}const h=(location.hash||"#/activity").replace(/^#\//,""),[p,arg,arg2]=h.split("/").map(decodeURIComponent);
  // the side bar item lit is the list a detail page was reached from (a drive opened from Drives lights Drives); a section's own page (Software, Battery, ...) always lights itself, whatever the path that led to it
  const own=({drive:"drives",driveslist:"drives",charge:"charges",idle:"parked",idles:"parked",dashcam:"drives",flips:"drives",review:"drives",place:/^[sc]:/.test(arg||"")?"chargers":"places"})[p]||p,from=NAV.length?(NAV[0].h||"").replace(/^#\//,"").split("/")[0]:"",lit=own!==p&&ROOTS[from]&&ROOTS[from]!==ROOTS[own]&&NAV.length>1?(({idles:"parked"})[from]||from):own;
  $$("#nav>a").forEach(a=>a.classList.toggle("on",a.dataset.p===lit));
  badge();if(!QUIET)main.scrollTop=0;
  if(!QUIET)await snapLoad();
  try{
    if(p==="drive")await pageDrive(arg,arg2);else if(p==="charge")await pageCharge(arg,arg2);else if(p==="idle"||p==="parked"&&arg)await pageParkedOne(arg);else if(p==="place")await pagePlace(arg);else await (ROUTES[p]||pageActivity)(arg,arg2);
  }catch(e){if(myGen===RGEN)main.innerHTML=errBox(e.stack||e.message,"Something went wrong")}      // a page already left does not show its error over the page opened
  finally{if(RLOAD===myGen)RLOAD=0;if(!QUIET&&myGen===RGEN)perfSend(p,t0)}
}
async function boot(){
  geoWatch();
  addEventListener("hashchange",route);
  $$("#nav>a").forEach(a=>a.addEventListener("click",()=>{if(a.getAttribute("href")!==location.hash)NAVRESET=true}));
  const setP=fetch0("/api/settings").then(r=>r.json()).catch(()=>null);   // asked together with the summary, the drives' corner and the keeper; only the page waits for it
  const head=async n=>{try{const r=await fetch0("/api/summary"),s=cache.summary=await r.json();$("#veh").textContent=s.vehicle;$("#vsub").textContent=n0(s.odo||s.km)+" km";$("#vsub").title=s.odo?n0(s.km)+" km in logged drives; the rest was driven before logging started or is not in any drive":"";if(r.headers.get("X-Stale")==="1"&&n<6)setTimeout(()=>head(n+1),3000)}catch(e){}};   // the first answer after a start is the last kept one: ask again until it is current
  head(0);
  // the corner: one line a drive, a dot and its name. Green = connected, orange = something is reading it or moving clips on it, red = not connected; ⏏ only while connected (and not just ejected)
  window.EJD={};window.KBUSY=[];const NM={};
  let stLast="";
  const st=async()=>{try{const s=await (await fetch("/api/status")).json();const sj=JSON.stringify(s)+JSON.stringify(window.EJMSG||null)+JSON.stringify(EJD);if(sj===stLast)return;stLast=sj;if(window.UI0==null)window.UI0=s.ui;
    window.ROOTS=s.roots;{let ch=false;Object.entries(s.names||{}).forEach(([r,l])=>{{if(DRX[r]!==l)ch=true;DRX[r]=l;NM[r]=l}});if(ch){try{localStorage.setItem("drx",JSON.stringify(DRX))}catch(e){}if(window.UI0!=null&&typeof redrawQuietly==="function")redrawQuietly()}}const up=r=>s.roots[r]&&!(EJD[r]&&Date.now()-EJD[r]<20000);
    $("#status").innerHTML=[...new Set(["A",...(s.known||[]),...Object.keys(DRX)])].filter(r=>r==="A"||up(r)||(s.known||[]).includes(r)).map(r=>`<div class="${up(r)?"":"away"}"><span class="dot ${!up(r)?"off":KBUSY.includes(r)?"rd":"on"}" data-r="${r}" title="${!up(r)?"Not connected":KBUSY.includes(r)?((window.KWHY||{})[r]||"Being read"):"Connected"}"></span><span class="dn">${NM[r]}</span>${up(r)?("AJU".includes(r)?`<button class="eject" data-ej="${r}" title="Eject ${NM[r]}" aria-label="Eject ${NM[r]}">⏏</button>`:""):'<span class="gone">not connected</span>'}</div>`).join("");
    $("#upd").innerHTML=((window.EJMSG&&Date.now()<window.EJMSG.until?`<div class="${window.EJMSG.ok?"":"upd"}" style="font-size:12px">${esc(window.EJMSG.text)}</div>`:"")+`${s.stale?'<div class="upd">App updated · <a href="#" onclick="appRestart();return false">Restart</a></div>':""}${s.ui!==window.UI0?'<div class="upd">The page was updated. <a href="#" onclick="location.reload();return false">Reload it</a> to load the new version.</div>':""}`);
    $$("#status [data-ej]").forEach(b=>b.onclick=async()=>{b.disabled=true;const r=await ejectDrive(b.dataset.ej);if(r.ok)EJD[b.dataset.ej]=Date.now();window.EJMSG={text:r.text,ok:r.ok,until:Date.now()+15000};st()})}catch(e){}};
  // orange while the Keeper, a button, or a Move / Delete / Update of clips is working on a drive: asked often, and only the dots are touched
  const kp=async()=>{try{const k=await (await fetch("/api/keeper")).json();let busy=k.working?Object.entries(k.drives||{}).filter(([r,d])=>!d.total||d.done<d.total).map(([r])=>r):[],why={};busy.forEach(r=>why[r]=r===k.drive?(k.text||"Being read"):"Next to be read");      // only the drives this stage has work on, never every connected one
    try{const cj=await (await fetch("/api/clips/job")).json();      // a Move, Delete or Update of clips is working on a drive: orange as well (the drive it takes from and the one it moves to; an Update reads whichever drives are connected)
      if(cj&&cj.running){const rs=[cj.role,cj.to].filter(Boolean).concat(cj.roles||[]),all=rs.length?rs:Object.keys(window.ROOTS||{}).filter(r=>window.ROOTS[r]),t=cj.action==="move"?"Moving clips":cj.action==="delete"?"Deleting clips":"Reading clips";all.forEach(r=>{if(!busy.includes(r))busy.push(r);why[r]=t})}}catch(e){}
    window.KBUSY=busy;window.KWHY=why;
    $$("#status .dot[data-r]").forEach(d=>{if(d.classList.contains("off"))return;const r=d.dataset.r,b=busy.includes(r);d.classList.toggle("rd",b);d.classList.toggle("on",!b);d.title=b?(why[r]||"Being read"):"Connected"})}catch(e){}};
  st();setInterval(st,5000);kp();setInterval(kp,4000);
  const s0=await setP;if(s0)SET=s0;
  route();
}
addEventListener("keydown",e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="r"){e.preventDefault();location.reload()}});
// Cmd-1 to Cmd-9, and Cmd-0, open the pages of the side bar in the order they are listed there
addEventListener("keydown",e=>{if(!e.metaKey||e.altKey||e.shiftKey||e.ctrlKey||!/^[0-9]$/.test(e.key))return;const l=$$("#nav>a[data-p]"),a=l[e.key==="0"?9:+e.key-1];if(!a)return;e.preventDefault();a.click()});
$("#rl").onclick=()=>location.reload();
// quit the app and start it again (the program as it is on disk now); the page waits for it and reloads (in its own window the new one opens by itself)
async function appRestart(){const u=$("#upd");if(u)u.innerHTML='<div class="upd">Restarting…</div>';try{await fetch0("/api/app/restart",{method:"POST",body:"{}"})}catch(e){}
  setTimeout(async function wait(){try{const r=await fetch0("/api/status");if(r.ok){location.reload();return}}catch(e){}setTimeout(wait,1000)},2500)}
boot();
