/* ---------- Chrome: dock and deck, panes, booking, Profil, toasts, settings ---------- */
const icon=(n,cls='')=>`<svg class="vo-icon ${cls}"><use href="#i-${n}"/></svg>`;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const q=n=>'„'+n+'“';
const PORT={};
let timers=[];
function later(fn,ms){ const id=setTimeout(()=>{ timers=timers.filter(t=>t!==id); fn(); },ms); timers.push(id); return id; }
function clearTimers(){ timers.forEach(clearTimeout); timers=[]; }
function say(t){ $('#say').textContent=t; }
function refreshPortraits(){ const t=THEME; THEME='day'; PEOPLE.forEach(p=>{ PORT[p.id]=portraitURL(p.o); }); THEME=t; renderPile(); renderDock(); if(paneName) renderPane(); }
function portrait(p,cls='',o={}){ const st=p.present?p.status:'offline', k=p.headset?'meeting':st;
  return `<span class="vo-portrait ${cls}${p.present?'':' absent'}${o.ring?' ring':''}"${o.cut?` style="--cut:${o.cut}"`:''}${o.pid?` data-pid="${p.id}"`:''}><img class="face px" src="${PORT[p.id]}" alt="">${o.mark===false?'':markSvg(k,k)}</span>`; }
function renderPile(){ const ps=present(); $('#pile').innerHTML=ps.filter(p=>!p.self).slice(0,3).map(p=>portrait(p,'',{mark:false})).join(''); $('#cnt').textContent=ps.length; $('#b-ppl').setAttribute('aria-label',ps.length+' Personen da. Personen öffnen'); }
const STW={available:'Verfügbar',dnd:'Nicht stören',away:'Abwesend',offline:'Nicht im Büro'};
function whereOf(p){ if(!p.present) return 'Nicht im Büro'; if(p.seat) return p.seat.bay.name+', Platz '+(p.seat.i+1); const z=ZONES[zoneAt(p.tx,p.ty)]; if(!z) return 'Eingang';
  if(z.id==='street') return (p.tx>=14&&p.tx<=22)?'Küche':(p.tx>=27&&p.tx<=34?'Lounge':'Street'); if(z.id==='hall'){ const b=BAYS.find(b=>p.tx>=b.x&&p.tx<b.x+11); return b?b.name:'Team hall'; } return z.room?q(z.name):z.name; }

/* ----- toasts: one visible, the rest wait; timers pause on hover and focus ----- */
let toastQ=[], toastCur=null, toastPause=false;
function toast(t){ toastQ.push(t); if(!toastCur) nextToast(); else renderToast(); }
function nextToast(){ toastCur=toastQ.shift()||null; if(toastCur){ toastCur.left=toastCur.life||5000; } renderToast(); }
function clearToasts(){ toastQ=[]; toastCur=null; renderToast(); }
function renderToast(){ const el=$('#toasts'), t=toastCur; if(!t){ el.innerHTML=''; return; }
  el.innerHTML=`<div class="vo-toast${t.kind==='error'?' error':''}" style="position:relative;overflow:hidden">${icon(t.icon||'check')}<span>${t.html}</span>${toastQ.length?`<span class="more">+${toastQ.length}</span>`:''}${t.action?`<button class="vo-btn sm quiet" id="toast-act">${t.action}</button>`:''}${t.undo?'<i id="toast-bar" style="position:absolute;left:0;bottom:0;height:2px;width:100%;background:var(--vo-color-text-muted)"></i>':''}</div>`;
  const b=$('#toast-act'); if(b) b.onclick=()=>{ const f=t.onAction; nextToast(); f&&f(); };
  const box=el.firstChild; box.onmouseenter=()=>{ toastPause=true; }; box.onmouseleave=()=>{ toastPause=false; }; box.addEventListener('focusin',()=>{ toastPause=true; }); box.addEventListener('focusout',()=>{ toastPause=false; }); }
setInterval(()=>{ const t=toastCur; if(!t||toastPause||S.frozen&&t.sticky) return; if(t.sticky) return; t.left-=100; const bar=$('#toast-bar'); if(bar) bar.style.width=Math.ceil(8*t.left/(t.life||5000))/8*100+'%'; if(t.left<=0){ const f=t.onExpire; nextToast(); f&&f(); } },100);
function setMode(html,cls=''){ $('#modeline').innerHTML=html?`<div class="vo-modeline ${cls}">${html}</div>`:''; tab.classList.toggle('has-mode',!!html); placeMode(); }
function placeMode(){ const m=$('#modeline'); m.classList.remove('low'); let low=false; if(m.firstChild){ const r=m.getBoundingClientRect(), c=$('#cluster').getBoundingClientRect(), l=$('#topleft').getBoundingClientRect(); low=r.right>c.left-8||r.left<l.right+8; } m.classList.toggle('low',low); tab.classList.toggle('mode-low',low); }

/* ----- dock and deck ----- */
const dockBtn=(id,ic,label,o={})=>`<button class="vo-chrome-item" id="${id}" aria-label="${label}"${o.pressed!==undefined?` aria-pressed="${o.pressed}"`:''}${o.exp!==undefined?` aria-expanded="${o.exp}" aria-haspopup="menu"`:''} data-tip="${label}${o.key?'|'+o.key:''}">${icon(ic)}${o.nolabel?'':`<span class="lbl">${label}</span>`}</button>`;
function convTitle(c){ const o=c.ids.filter(i=>i!=='ada').map(i=>PI[i].name); return 'Gespräch mit '+(o.length===1?o[0]:o.length===2?o.join(' und '):o[0]+' und '+(o.length-1)+' weiteren'); }
function renderDock(){
  const el=$('#dock'), c=S.conv, rz=S.roomDeck, foc=document.activeElement&&document.activeElement.id; let upper='';
  if(c){ const d=S.deck||{state:'start'}, inside=c.ids.filter(i=>PI[i].headset).length;
    const line=d.state==='opened'?(inside>1?`Du bist in der Besprechung · ${inside} drin`:'In Teams geöffnet'):'';
    const btn=d.state==='opened'?`<button class="vo-btn quiet" id="deck-btn">Teams erneut öffnen</button>`:`<button class="vo-btn primary lg${d.state==='busy'?' is-loading':''}" id="deck-btn"${d.state==='busy'?' aria-busy="true"':''}>In Teams sprechen</button>`;
    upper=`<div class="upper" role="group" aria-label="${convTitle(c)}"><span class="vo-pile" style="--cut:var(--vo-color-bg-chrome)">${c.ids.filter(i=>i!=='ada').concat('ada').slice(0,3).map(i=>portrait(PI[i],'',{mark:false,ring:PI[i].headset,pid:1})).join('')}</span><div class="t"><b>${convTitle(c)}</b>${line?`<small>${line}</small>`:''}</div>${btn}</div>`; }
  else if(rz){ const st=roomState(rz), free=st.s==='free'||st.s==='soon';
    upper=`<div class="upper" role="group" aria-label="${q(rz.name)}"><div class="t"><b>${q(rz.name)}</b><small>${st.s==='booked'?`Belegt bis ${fmtT(st.until)} Uhr. Du bist nicht eingeladen.`:rz.asked?'Nur du bist hier · angefragt':'Nur du bist hier'}</small></div><button class="vo-btn quiet" id="deck-btn" ${st.s==='booked'?'data-tip="Das ist die offene Besprechung des Raums, nicht die gebuchte."':''}>In Teams sprechen</button><button class="vo-iconbtn" id="deck-more" aria-label="Mehr zum Raum" aria-haspopup="menu" data-tip="Mehr">${icon('more')}</button></div>`; }
  const me=`<button class="vo-chrome-item me" id="d-me" aria-label="Du: Menü" aria-haspopup="dialog" data-tip="Du: Menü">${portrait(SELF,'',{cut:'var(--vo-color-bg-chrome)'})}</button><span class="sep"></span>`;
  const dnd=dockBtn('d-dnd','dnd','Nicht stören',{pressed:SELF.status==='dnd',key:'B'});
  const place=SELF.seat?dockBtn('d-place','stand','Aufstehen'):dockBtn('d-place','desk','Zu meinem Platz');
  const more=dockBtn('d-more','more','Mehr',{nolabel:1,exp:false});
  const lower=c?me+dockBtn('d-hand','hand','Hand heben',{pressed:!!SELF.hand,key:'H'})+dnd+dockBtn('d-lock','lock','Sperren',{pressed:!!c.locked})+dockBtn('d-leave','leave','Verlassen')+more:me+dnd+place+more;
  el.innerHTML=`<div class="vo-dock" role="toolbar" aria-label="Dock">${upper}<div class="lower">${lower}</div></div>`;
  if(foc&&foc.startsWith('d')){ const f=document.getElementById(foc); f&&f.focus(); }
  updateInsets();
}
function dockHeight(){ const narrow=tab.classList.contains('w-narrow'); return 56+((S.conv||S.roomDeck)?(narrow?100:64):0)+2; }
let paneName=null, paneW=0, paneFrom=null, sheetFull=false;
function updateInsets(){ const narrow=tab.classList.contains('w-narrow'); const base=dockHeight()+24;
  if(paneName&&narrow){ view.inRt=0; view.inBt=Math.round(view.h*(sheetFull?0.5:0.5)); view.sheetH=Math.round(sheetFull?view.h-16:view.h*0.5); view.sheetBase=base; }
  else { view.inRt=paneName?(paneW>=view.w?0:paneW):0; view.inBt=base; }
  if($('#settings').classList.contains('on')||S.reduced){ view.inR=view.inRt; view.inB=view.inBt; if(cam.mode==='over'&&!cam.anim) cam.z=fitZ(); }
  applyInsets(); mark(); }
function applyInsets(){ const d=view.d, narrow=tab.classList.contains('w-narrow'), pane=$('#pane');
  tab.style.setProperty('--inr',(narrow?0:Math.round(view.inR*d)/d)+'px');
  if(narrow){ const b=view.sheetBase||80, H=view.sheetH||view.h/2, tg=view.h*0.5; const f=paneName?Math.max(0,Math.min(1,(view.inB-b)/Math.max(1,tg-b))):0; tab.style.setProperty('--inb-sheet',Math.round(f*H)+'px'); if(!paneName&&view.inB<=b+1) pane.classList.remove('open'); }
  else if(!paneName&&view.inR<1) pane.classList.remove('open'); }

/* ----- panes ----- */
function openPane(name,o={}){ closePops(); const was=paneName; if(name==='buchen'&&was!=='buchen'){ paneFrom={pane:was,mode:cam.mode}; }
  paneName=name; const narrow=tab.classList.contains('w-narrow'); paneW=name==='buchen'?(view.w<760?view.w:440):(view.w>=1440?360:320);
  const pane=$('#pane'); pane.classList.add('open'); pane.classList.toggle('full',false); sheetFull=false; tab.style.setProperty('--pw',paneW+'px'); tab.classList.toggle('sheet-open',narrow);
  $('#b-ppl').setAttribute('aria-expanded',name==='personen'); $('#b-rooms').setAttribute('aria-expanded',name==='raeume'||name==='buchen'); $('#b-cal').setAttribute('aria-expanded',name==='heute');
  if(name==='buchen'){ startBooking(o); if(cam.mode!=='over') goOverview(); } else if(S.book){ S.book=null; refreshTags(); }
  renderPane(); updateInsets(); if(o.focus!==false){ const f=pane.querySelector('[data-first]')||pane.querySelector('header .vo-iconbtn'); f&&f.focus({preventScroll:true}); } }
function closePane(restore=true){ if(!paneName) return; const was=paneName; paneName=null; tab.classList.remove('sheet-open'); S.pile=false;
  ['#b-ppl','#b-rooms','#b-cal'].forEach(s=>$(s).setAttribute('aria-expanded','false'));
  if(was==='buchen'){ S.book=null; refreshTags(); const f=paneFrom; paneFrom=null; if(restore&&f){ if(f.pane){ openPane(f.pane); return; } if(f.mode==='near') goNear(); } }
  if(S.sel&&!pop){ S.sel=null; } S.hover=null; updateInsets(); canvas.focus({preventScroll:true}); }
function togglePane(n){ if(paneName===n||(n==='raeume'&&paneName==='buchen')) closePane(false); else openPane(n); }
const paneShell=(title,body,o={})=>`<div class="vo-pane${o.cls?' '+o.cls:''}" role="region" aria-label="${title}"><button class="handle" id="sheet-handle" aria-label="Größe ändern"></button><header>${o.back?`<button class="vo-iconbtn" data-act="back" aria-label="Zurück">${icon('back')}</button>`:''}<h3>${title}${o.sub?` <small style="font:var(--vo-text-caption);color:var(--vo-color-text-muted);margin-left:6px">${o.sub}</small>`:''}</h3>${o.head||''}<button class="vo-iconbtn" data-act="close" aria-label="Schließen" data-tip="Schließen|Esc">${icon('close')}</button></header>${body}</div>`;
let pplSort='ort', pplFilter='', pplOpen=false;
function renderPane(){ const pane=$('#pane'); if(!paneName) return;
  if(paneName==='personen') pane.innerHTML=paneShell('Personen',`<div class="tools"><div class="vo-search">${icon('search')}<input class="vo-input" id="ppl-filter" placeholder="Filtern …" aria-label="Personen filtern" value="${esc(pplFilter)}" data-first></div><button class="vo-btn quiet sm" id="ppl-guest">${icon('guest','sm')}Gast einladen</button></div><div class="body" id="ppl-body">${peopleBody()}</div>`);
  if(paneName==='raeume') pane.innerHTML=paneShell('Räume',`<div class="body"><ul class="vo-list">${ZONES.filter(z=>z.room).sort((a,b)=>a.name.localeCompare(b.name)).map(roomRow).join('')}</ul></div>`,{head:`<button class="vo-btn quiet sm" data-act="book" data-first>Raum buchen</button>`});
  if(paneName==='heute') pane.innerHTML=paneShell('Heute',`<div class="body"><ul class="vo-list">
    <li class="vo-rowitem dayrow" tabindex="0" style="opacity:.62"><span class="tm">09:30</span><div class="t"><b>Daily</b><small>Im Raum ${q('Blue Room')} · vorbei</small></div></li>
    <li class="vo-rowitem dayrow" tabindex="0"><span class="tm">14:00</span><div class="t"><span class="nextlbl">Als Nächstes</span><b>Sprint-Planung</b><small>Im Raum ${q('Green Room')} · bis 15:00 Uhr</small></div><button class="vo-iconbtn" data-goroom="green" aria-label="Zum Green Room gehen" data-tip="Hingehen">${icon('walk')}</button></li>
    <li class="vo-rowitem dayrow" tabindex="0"><span class="tm">16:30</span><div class="t"><b>Kundentermin</b><small>Im Raum ${q('Konferenzraum Nord')} · bis 18:00 Uhr</small></div><button class="vo-iconbtn" data-goroom="hh" aria-label="Zum Konferenzraum Nord gehen" data-tip="Hingehen">${icon('walk')}</button></li>
    </ul></div>`,{sub:'Dienstag, 22. Dezember',head:`<button class="vo-btn quiet sm" data-act="book" data-first>Raum buchen</button>`});
  if(paneName==='buchen') pane.innerHTML=bookingPane();
}
function personRow(p){ const note=p.note?' · '+q(p.note):''; return `<li class="vo-rowitem${S.sel&&S.sel.p===p?' is-selected':''}" tabindex="0" data-p="${p.id}" role="button" aria-label="${p.full}, ${STW[p.status]}, ${whereOf(p)}">${portrait(p)}<div class="t"><b>${p.name}${p.self?' (du)':''}${p.hand?' '+markSvg('hand'):''}</b><small>${whereOf(p)}${note}</small></div>${p.self?'':`<button class="vo-iconbtn go" data-go="${p.id}" aria-label="Zu ${p.name} hingehen" data-tip="Hingehen">${icon('walk')}</button>`}</li>`; }
function absentNames(){ const a=DESKS.filter(d=>d.label!=='Frei'&&!(d.owner&&PI[d.owner].present)).map(d=>({name:d.label,desk:d})); return a.sort((x,y)=>x.name.localeCompare(y.name)); }
function peopleBody(){ const f=pplFilter.trim().toLowerCase(), m=p=>!f||p.full.toLowerCase().includes(f); const conv=S.conv?S.conv.ids.filter(i=>i!=='ada').map(i=>PI[i]).filter(m):[];
  let here=present().filter(p=>!conv.includes(p)).filter(m); here.sort((a,b)=>(b.hand?1:0)-(a.hand?1:0)||(pplSort==='ort'?(b.self?1:0)-(a.self?1:0)||whereOf(a).localeCompare(whereOf(b)):0)||a.name.localeCompare(b.name));
  const abs=absentNames().filter(a=>!f||a.name.toLowerCase().includes(f)); let h='';
  if(conv.length) h+=`<div class="vo-sectionhead mine"><span class="l">Bei dir</span><span>${conv.length}</span></div><ul class="vo-list">${conv.map(personRow).join('')}</ul>`;
  h+=`<div class="vo-sectionhead"><span class="l">Im Büro</span><div class="vo-seg" role="radiogroup" aria-label="Sortierung"><button role="radio" aria-checked="${pplSort==='ort'}" data-sort="ort">Nach Ort</button><button role="radio" aria-checked="${pplSort==='az'}" data-sort="az">A–Z</button></div><span>${here.length}</span></div><ul class="vo-list">${here.map(personRow).join('')}</ul>`;
  h+=`<button class="disc" id="ppl-disc" aria-expanded="${pplOpen||!!f}">${icon('next','sm')}Nicht da<span>${abs.length}</span></button>`;
  if(pplOpen||f) h+=`<ul class="vo-list">${abs.map(a=>`<li class="vo-rowitem compact" tabindex="0" data-desk="${a.desk.id}"><div class="t"><b style="font:var(--vo-text-body)">${a.name}</b></div><span class="meta">${a.desk.bay.name}</span></li>`).join('')}</ul>`;
  return h; }
function roomRow(z){ const st=roomState(z), inside=PEOPLE.filter(p=>p.visible&&zoneAt(p.tx,p.ty)===z.i), cur=(SCHED[z.id]||[]).find(b=>b[0]<=NOW&&NOW<b[1]), nxt=(SCHED[z.id]||[]).find(b=>b[0]>NOW);
  const third=cur?`Jetzt: ${cur[2]}, bis ${fmtT(cur[1])}`:nxt?`${fmtT(nxt[0])} ${nxt[2]}`:(z.asked?'14:00 angefragt':'');
  const mk=st.s==='booked'?`${markSvg('calendar','meeting')}${st.w}`:st.s==='soon'?`${markSvg('calendar','soon')}${st.w}`:st.s==='live'?`${markSvg('meeting','meeting')}live`:st.s==='locked'?markSvg('lock'):(z.book?'':'<span style="font:var(--vo-text-caption);color:var(--vo-color-text-subtle)">offen</span>');
  const me=inside.includes(SELF);
  return `<li class="vo-rowitem roomrow${S.sel&&S.sel.room===z?' is-selected':''}" tabindex="0" data-room="${z.id}" style="min-height:${third?64:48}px"><div class="t"><b style="font:var(--vo-text-mono-body);letter-spacing:var(--vo-tracking-mono)">${z.name}${z.real?` <svg class="vo-mark lg" viewBox="0 0 7 7" style="vertical-align:-2px" aria-label="Echter Raum"><use href="#m-house"/></svg>`:''}</b><small>${me?'<span class="here">Du bist hier</span>':inside.length?`<span class="pp">${inside.slice(0,5).map(p=>portrait(p,'xs',{mark:false})).join('')}</span>${inside.length} ${inside.length===1?'Person':'Personen'}`:'Leer'}</small>${third?`<small>${third}</small>`:''}</div><span class="statew">${mk}</span></li>`; }

/* ----- booking: time first, the map is the room picker ----- */
const SCHED_T={ board:[[9,12,'Belegt']], hh:[[13,16,'Belegt']], green:[[14,14.5,'Belegt']] };
const BKORDER=['blue','green','board','library','hh','media','loop','huddle'];
function startBooking(o){ S.book={day:0,start:14,len:30,sel:o.room||null,hover:null,status:{},until:{},subject:'',edited:false}; computeBook(); S.hover=null; S.sel=null; refreshTags(); mark(); }
function bkSched(z){ const b=S.book; return ((b.day===0?SCHED:b.day===1?SCHED_T:{})[z.id]||[]).concat(b.day===0&&z.pending?[z.pending]:[]); }
function computeBook(){ const b=S.book, s=b.start, e=s+b.len/60; b.status={}; b.until={};
  ZONES.forEach(z=>{ if(!z.room||!z.book) return; const sc=bkSched(z), hit=sc.filter(k=>k[0]<e&&k[1]>s);
    if(hit.length){ b.status[z.id]='taken'; let u=Math.max(...hit.map(k=>k[1])), ch=true; while(ch){ ch=false; sc.forEach(k=>{ if(k[0]<=u&&k[1]>u){ u=k[1]; ch=true; } }); } b.until[z.id]=u; } else b.status[z.id]='free'; });
  if(b.sel&&b.status[b.sel]!=='free') b.sel=null; if(!b.sel) b.sel=BKORDER.find(id=>b.status[id]==='free')||null;
  if(!b.edited) b.subject=b.sel?ZI[b.sel].name:''; }
const bkRank=id=>({free:0,taken:1}[S.book.status[id]]??2);
const dayWord=()=>['heute','morgen','am 24.12.'][S.book.day];
function bookingRooms(relit){ const b=S.book, ids=BKORDER.slice().sort((x,y)=>bkRank(x)-bkRank(y));
  return ids.map(id=>{ const z=ZI[id], st=b.status[id], sel=b.sel===id, sc=z.book?bkSched(z):[];
    const strip=z.book?`<div class="vo-strip"><div class="track">${sc.map(k=>`<i class="${k[3]?'asked':'taken'}" style="left:${(Math.max(7,k[0])-7)/12*100}%;width:${(Math.min(19,k[1])-Math.max(7,k[0]))/12*100}%"></i>`).join('')}${sel?`<i class="mine" style="left:${(b.start-7)/12*100}%;width:${b.len/60/12*100}%"></i>`:''}${b.day===0?`<i class="now" style="left:${(NOW-7)/12*100}%"></i>`:''}</div>${sel?'<div class="hours"><span>07</span><span>10</span><span>13</span><span>16</span><span>19</span></div>':''}</div>`:'';
    const state=st==='free'?'Frei':st==='taken'?`Belegt bis ${fmtT(b.until[id])} Uhr <button class="vo-btn sm" data-ab="${b.until[id]}" ${b.until[id]>18.5?'hidden':''}>ab ${fmtT(b.until[id])}</button>`:'nicht buchbar';
    const nm=st==='free'?`${q(z.name)}, frei`:st==='taken'?`${q(z.name)}, belegt bis ${fmtT(b.until[id])} Uhr, nicht wählbar`:`${q(z.name)}, nicht buchbar`;
    return `<div class="vo-radio${relit?' relit':''}" role="radio" aria-checked="${sel}" aria-label="${nm}" ${st==='free'?'':'aria-disabled="true"'} tabindex="${sel||(!b.sel&&id===ids[0])?0:-1}" data-bkroom="${id}"><i class="dot"></i><b>${q(z.name)}</b><span class="state">${state}</span>${strip}</div>`; }).join(''); }
function bookingFooter(){ const b=S.book; return b.sel?`<span class="sum">${q(ZI[b.sel].name)} · ${dayWord()} ${fmtT(b.start)}–${fmtT(b.start+b.len/60)} Uhr</span><button class="vo-btn primary lg" id="bk-go">Buchen</button>`:`<span class="sum">Um ${fmtT(b.start)} Uhr ist kein Raum frei.</span><button class="vo-btn primary lg" disabled>Buchen</button>`; }
function bookingPane(){ const b=S.book, free=Object.values(b.status).filter(s=>s==='free').length; let opts=''; for(let t=7;t<19;t+=0.25) opts+=`<option value="${t}"${t===b.start?' selected':''}>${fmtT(t)}</option>`;
  return paneShell('Raum buchen',`<div class="body form bk">
    <div class="vo-grouplabel">Wann</div>
    <div class="vo-seg" role="radiogroup" aria-label="Tag" style="align-self:flex-start">${['Heute','Morgen','Datum …'].map((d,i)=>`<button role="radio" aria-checked="${b.day===i}" data-day="${i}">${i===2&&b.day===2?'24.12.':d}</button>`).join('')}</div>
    <div class="when2"><select class="vo-select" id="bk-start" aria-label="Beginn" data-first>${opts}</select><div class="vo-seg" role="radiogroup" aria-label="Dauer in Minuten">${[15,30,45,60].map(n=>`<button role="radio" aria-checked="${b.len===n}" data-len="${n}">${n}</button>`).join('')}</div><small>Min.</small></div>
    <div class="vo-grouplabel" style="margin-top:4px">Wo<span id="bk-free">${free} ${free===1?'Raum':'Räume'} frei um ${fmtT(b.start)}</span></div>
    <div class="rooms" role="radiogroup" aria-label="Raum" id="bk-rooms">${bookingRooms()}</div>
    <div class="vo-grouplabel" style="margin-top:4px">Was</div>
    <input class="vo-input" id="bk-subject" aria-label="Betreff" value="${esc(b.subject)}">
    <button class="vo-btn quiet" style="align-self:flex-start;margin-left:-12px" id="bk-invite">${icon('plus','sm')}Personen einladen</button>
  </div><footer id="bk-foot">${bookingFooter()}</footer>`,{cls:'booking',back:!!(paneFrom&&paneFrom.pane)}); }
function bookingChanged(relit){ const b=S.book; computeBook(); const free=Object.values(b.status).filter(s=>s==='free').length;
  const r=$('#bk-rooms'); if(!r) return; r.innerHTML=bookingRooms(relit); $('#bk-foot').innerHTML=bookingFooter(); $('#bk-free').textContent=`${free} ${free===1?'Raum':'Räume'} frei um ${fmtT(b.start)}`; if(!b.edited) $('#bk-subject').value=b.subject;
  $$('#pane [data-day]').forEach(x=>x.setAttribute('aria-checked',+x.dataset.day===b.day)); $$('#pane [data-len]').forEach(x=>x.setAttribute('aria-checked',+x.dataset.len===b.len)); $('#bk-start').value=b.start;
  if(relit) say(`${free} ${free===1?'Raum':'Räume'} frei um ${fmtT(b.start)} Uhr.`); refreshTags(); mark(); }
function pickRoom(id){ const b=S.book; if(!b) return; if(b.status[id]==='free'){ b.sel=id; bookingChanged(false); } else { b.hover=id; mark(); } const row=$(`#pane [data-bkroom="${id}"]`); if(row){ row.scrollIntoView({block:'nearest'}); row.focus({preventScroll:true}); } }
function doBook(){ const b=S.book, z=ZI[b.sel], s=b.start, e=s+b.len/60, day=b.day, btn=$('#bk-go'); btn.classList.add('is-loading'); btn.setAttribute('aria-busy','true');
  later(()=>{ if(day===0){ z.asked=true; z.pending=[s,e,b.subject||z.name,1]; } closePane(true); refreshTags(); mark(); if(paneName) renderPane();
    toast({html:`${q(z.name)} ist angefragt: ${esc(b.subject||z.name)}, ${fmtT(s)} Uhr.`,action:'Anzeigen',onAction:()=>showRoom(z)});
    if(day===0) later(()=>{ z.asked=false; (SCHED[z.id]=SCHED[z.id]||[]).push([s,e,z.pending[2]]); SCHED[z.id].sort((a,b)=>a[0]-b[0]); z.pending=null; sprites.delete(THEME+'|plate|soon'); refreshTags(); if(paneName) renderPane(); if(S.roomDeck) renderDock(); mark();
      toast({html:`${q(z.name)} hat zugesagt: ${fmtT(s)}–${fmtT(e)} Uhr.`}); },4200); },650); }
function showRoom(z){ if(cam.mode!=='over') goOverview(); if(paneName!=='raeume') openPane('raeume',{focus:false}); S.sel={room:z}; renderPane(); mark(); }
function openRoom(id){ showRoom(ZI[id]); }
function bookNow(z){ const end=Math.ceil((NOW+0.25)*2)/2; closePops(); z.asked=true; z.pending=[NOW,end,z.name,1]; refreshTags(); renderDock(); mark();
  toast({html:`${q(z.name)} wird gebucht, bis ${fmtT(end)} Uhr.`,action:'Rückgängig',undo:true,life:8000,
    onAction:()=>{ z.asked=false; z.pending=null; refreshTags(); renderDock(); mark(); toast({html:`Buchung für ${q(z.name)} zurückgenommen.`,life:3000}); },
    onExpire:()=>{ z.asked=false; z.pending=null; (SCHED[z.id]=SCHED[z.id]||[]).push([NOW,end,z.name]); SCHED[z.id].sort((a,b)=>a[0]-b[0]); refreshTags(); renderDock(); if(paneName) renderPane(); mark(); } }); }

/* ----- popovers: Profil, the Ich menu, overflow menus ----- */
let pop=null;
function closePops(){ if(!pop) return; const p=pop; pop=null; p.el.remove(); if(p.opener){ p.opener.setAttribute('aria-expanded','false'); } if(p.kind==='profil'){ S.sel=null; if(paneName==='personen') $$('#pane .vo-rowitem.is-selected').forEach(e=>e.classList.remove('is-selected')); mark(); } }
function showPop(html,anchor,o={}){ closePops(); const el=document.createElement('div'); el.className='pop '+(o.cls||''); el.innerHTML=html; $('#pops').appendChild(el); pop={el,anchor,kind:o.kind,opener:o.opener}; if(o.opener&&o.opener.hasAttribute('aria-expanded')) o.opener.setAttribute('aria-expanded','true'); positionAnchored(); const f=el.querySelector('[data-first]')||el.querySelector('button,input'); if(f&&o.focus!==false) f.focus({preventScroll:true}); return el; }
function positionAnchored(){
  const W=view.w-(tab.classList.contains('w-narrow')?0:view.inR), H=view.h;
  const figAt=p=>{ if(isOver()&&p.ov) return [p.ov[0],p.ov[1]-4,p.ov[2]+5]; const [x,y]=toScreen(p.px+16,p.py-(p.seat?19:8)); const k=cam.z/32; return [x,y-8*k,y+44*k]; };
  if(pop){ const el=pop.el, a=pop.anchor, w=el.offsetWidth, h=el.offsetHeight; let x=8,y=8;
    if(a.p){ const [sx,top,bot]=figAt(a.p); x=sx-w/2; y=top-h-30; if(y<60) y=bot+8; }
    else if(a.el){ const r=a.el.getBoundingClientRect(), t=tab.getBoundingClientRect(); if(a.side==='left'){ x=r.left-t.left-w-8; y=r.top-t.top-8; } else { x=r.left-t.left+r.width/2-w/2; y=r.top-t.top-h-8; if(a.side==='start') x=r.left-t.left-4; if(a.side==='end') x=r.right-t.left-w+4; } }
    x=Math.max(8,Math.min((a.side==='left'?view.w:W)-w-8,x)); y=Math.max(8,Math.min(H-h-8,y)); el.style.transform=`translate(${Math.round(x)}px,${Math.round(y)}px)`; }
  const hint=$('#hint'); if(hint.classList.contains('on')){ const [sx,top,bot]=figAt(SELF), w=hint.offsetWidth, h=hint.offsetHeight; const tw=tagEls.get('ada').offsetWidth/2+12; let x=sx+tw, y=top-h+10; if(x+w>W-8) x=sx-w-tw; if(y<64) y=64; x=Math.max(8,Math.min(W-w-8,x)); if(tab.classList.contains('w-narrow')){ x=(W-w)/2; y=bot+10; if(y+h>H-view.inB) y=top-h-34; } hint.style.transform=`translate(${Math.round(x)}px,${Math.round(y)}px)`; }
}
function openProfil(p,anchor,o={}){ S.sel={p}; mark(); const here=S.conv&&S.conv.ids.includes(p.id), st=p.present?p.status:'offline';
  const filled=!p.present?`<button class="vo-btn primary" data-pa="chat" data-first>In Teams chatten</button>`:here?`<button class="vo-btn" data-pa="wave" data-first>${icon('wave','sm')}Winken</button>`:`<button class="vo-btn primary" data-pa="go" data-first>Hingehen</button>`;
  const html=`<div class="vo-popover profil" role="dialog" aria-label="Profil von ${p.full}"><div class="head">${portrait(p,'md',{cut:'var(--vo-color-bg-raised)'})}<div class="t"><b>${p.full}</b><small>${markSvg(st,st)}${STW[st]}${p.id==='mika'?' · in Teams: Beschäftigt':''}</small></div><button class="vo-iconbtn" data-pa="close" aria-label="Schließen" style="margin:-6px -6px 0 0">${icon('close')}</button></div>
    <div class="lines"><span>${p.present?whereOf(p):'Ist gerade nicht im Büro'}${p.desk?` · Platz: <span class="mono">${p.desk.bay.name}, Platz ${p.desk.i+1}</span>`:''}</span>${p.note?`<span>${q(p.note)}</span>`:''}</div>
    <div class="acts">${filled}${p.present&&!here?`<button class="vo-iconbtn" data-pa="wave" aria-label="Winken" data-tip="Winken">${icon('wave')}</button>`:''}${p.present?`<button class="vo-iconbtn" data-pa="follow" aria-label="Folgen" data-tip="Folgen">${icon('follow')}</button>`:''}${p.present?`<button class="vo-iconbtn" data-pa="chat" aria-label="In Teams chatten" data-tip="In Teams chatten">${icon('chat')}</button>`:''}<button class="vo-iconbtn" data-pa="more" aria-label="Mehr" data-tip="Mehr">${icon('more')}</button></div></div>`;
  const el=showPop(html,anchor,{kind:'profil',cls:'sheetable',focus:o.focus});
  el.addEventListener('click',e=>{ const b=e.target.closest('[data-pa]'); if(!b) return; const a=b.dataset.pa;
    if(a==='close') closePops(); if(a==='go'){ closePops(); goTo(p); } if(a==='wave'){ closePops(); toast({html:`Du winkst ${p.name} zu.`,icon:'wave',life:3000}); }
    if(a==='follow'){ closePops(); setMode(`${icon('follow')}<span>Du folgst ${p.name}</span><button class="vo-btn sm quiet" id="unfollow">Nicht mehr folgen</button>`); $('#unfollow').onclick=()=>setMode(null); }
    if(a==='chat'){ closePops(); toast({html:`Teams öffnet den Chat mit ${p.name}.`,icon:'external',life:3500}); }
    if(a==='more'){ toast({html:'Im Prototyp ohne Funktion: In Teams anrufen, Link kopieren, Verwaltung.',icon:'warn',life:3000}); } }); }
function goTo(p){ const spots=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1]].map(([dx,dy])=>[p.tx+dx,p.ty+dy]).filter(([x,y])=>walkable(x,y)&&zoneAt(x,y)===zoneAt(p.tx,p.ty));
  let best=null,bl=1e9; spots.forEach(([x,y])=>{ const path=(x===SELF.tx&&y===SELF.ty)?[]:findPath(SELF.tx,SELF.ty,x,y); if(path&&path.length<bl){ bl=path.length; best=[x,y]; } });
  if(SELF.seat) standUp(); if(cam.mode==='over') goNear(); if(best){ S.kbd=false; if(!walkTo(SELF,best[0],best[1])) onSelfStop(); } }
function ichMenu(opener){ const html=`<div class="vo-popover ich" role="dialog" aria-label="Du"><div class="head">${portrait(SELF,'md',{cut:'var(--vo-color-bg-raised)'})}<div class="t"><b>${SELF.full}</b><small>${STW[SELF.status]} · ${SELF.role}</small></div></div>
    <input class="vo-input" placeholder="Woran arbeitest du gerade?" aria-label="Woran arbeitest du gerade?"><hr>
    <button class="vo-menuitem" data-first data-ia="outfit">${icon('outfit')}Aussehen ändern</button><button class="vo-menuitem" data-ia="msgs">${icon('bell')}Mitteilungen<span class="vo-badge neutral">3</span></button><hr>
    <button class="vo-menuitem" data-ia="settings">${icon('settings')}Einstellungen</button><button class="vo-menuitem" data-ia="keys">${icon('keyboard')}Tastenkürzel<kbd>?</kbd></button><button class="vo-menuitem" data-ia="admin">${icon('desk')}Büro verwalten</button></div>`;
  const el=showPop(html,{el:opener,side:'start'},{kind:'ich',opener,cls:'sheetable'});
  el.addEventListener('click',e=>{ const b=e.target.closest('[data-ia]'); if(!b) return; const a=b.dataset.ia; closePops(); if(a==='settings') openSettings('teams'); else if(a==='admin') openSettings('raeume'); else if(a==='keys') toast({html:'<kbd>←↑↓→</kbd> gehen · <kbd>0</kbd> ganzes Büro · <kbd>B</kbd> nicht stören · <kbd>Esc</kbd> schließen',icon:'keyboard',life:6000}); else toast({html:'Im Prototyp nicht ausgeführt.',icon:'warn',life:2500}); }); }
function menu(opener,items,side='end'){ const html=`<div class="vo-popover menu" role="menu">${items.map((it,i)=>it==='-'?'<hr>':it.head?`<div class="menuhead">${it.head}</div>`:`<button class="vo-menuitem" role="menuitem" data-mi="${i}"${i===0?' data-first':''}>${it.icon?icon(it.icon):''}${it.label}${it.key?`<kbd>${it.key}</kbd>`:''}</button>`).join('')}</div>`;
  const el=showPop(html,{el:opener,side},{kind:'menu',opener,cls:'menu'}); el.addEventListener('click',e=>{ const b=e.target.closest('[data-mi]'); if(!b) return; const it=items[+b.dataset.mi]; closePops(); it.run&&it.run(); }); }

/* ----- actions ----- */
function standUp(){ const d=SELF.seat; if(!d) return; place(SELF,d.x+1,d.y+2,'s'); renderDock(); mark(); }
function toMyDesk(){ const d=SELF.desk; if(SELF.seat){ standUp(); return; } const done=()=>{ seat(SELF); if(S.conv) endConv(); S.roomDeck=null; renderDock(); refreshTags(); mark(); };
  if(SELF.tx===d.x+1&&SELF.ty===d.y+2) done(); else { S.kbd=false; walkTo(SELF,d.x+1,d.y+2,done); } }
function toggleDnd(){ SELF.status=SELF.status==='dnd'?'available':'dnd'; refreshTags(); renderDock(); if(paneName==='personen') renderPane(); mark(); say(SELF.status==='dnd'?'Nicht stören ist an.':'Nicht stören ist aus.'); }
function endConv(){ if(!S.conv) return; S.conv.ids.forEach(i=>{ PI[i].headset=false; }); SELF.hand=false; S.conv=null; S.deck=null; renderDock(); refreshTags(); if(paneName==='personen') renderPane(); mark(); }
function checkConv(start){ const zs=zoneAt(SELF.tx,SELF.ty);
  const near=PEOPLE.filter(p=>!p.self&&p.visible&&!p.seat&&!p.walk&&p.status!=='away'&&Math.max(Math.abs(p.tx-SELF.tx),Math.abs(p.ty-SELF.ty))<=1&&zoneAt(p.tx,p.ty)===zs);
  if(near.length&&!SELF.seat){ if(!S.conv&&start){ S.conv={ids:['ada'].concat(near.map(p=>p.id)),own:true}; S.deck={state:'start',t:performance.now()}; S.roomDeck=null;
      near.forEach(p=>{ const dx=SELF.tx-p.tx, dy=SELF.ty-p.ty; p.dir=Math.abs(dx)>=Math.abs(dy)?(dx>0?'e':'w'):(dy>0?'s':'n'); }); const o=near[0], dx=o.tx-SELF.tx, dy=o.ty-SELF.ty; SELF.dir=Math.abs(dx)>=Math.abs(dy)?(dx>0?'e':'w'):(dy>0?'s':'n');
      say(convTitle(S.conv)+'. Eingabe: In Teams sprechen.'); renderDock(); refreshTags(); if(paneName==='personen') renderPane(); mark(); } }
  else if(S.conv) endConv();
  if(!S.conv){ const z=ZONES[zs], rz=(z&&z.room&&!SELF.walk)?z:null; if(rz!==S.roomDeck&&(start||!rz)){ S.roomDeck=rz; renderDock(); } } }
let stepCount=0;
function onSelfStep(){ stepCount++; if(stepCount>=3&&$('#hint').classList.contains('on')) hideHint(); if(S.conv) checkConv(false); else if(S.roomDeck&&ZONES[zoneAt(SELF.tx,SELF.ty)]!==S.roomDeck){ S.roomDeck=null; renderDock(); } }
function onSelfStop(){ checkConv(true); if(paneName==='personen'||paneName==='raeume') renderPane(); }
function pressDeck(){ const d=S.deck; if(S.conv){ if(!d||d.state==='busy') return; if(d.state==='opened'){ toast({html:'Teams öffnet die Besprechung noch einmal.',icon:'external',life:3000}); return; }
    if(performance.now()-d.t<500) return; d.state='busy'; renderDock();
    later(()=>{ if(!S.conv) return; d.state='opened'; SELF.headset=true; S.conv.meeting=true; renderDock(); refreshTags(); mark(); say('In Teams geöffnet.');
      toast({html:'Teams öffnet die Besprechung in einem eigenen Fenster.',icon:'external',life:4500});
      later(()=>{ if(!S.conv||!S.conv.meeting) return; S.conv.ids.forEach(i=>{ PI[i].headset=true; }); renderDock(); refreshTags(); mark(); },2600); },S.reduced?200:800); }
  else if(S.roomDeck) toast({html:'Teams öffnet die offene Besprechung des Raums.',icon:'external',life:3500}); }
function hideHint(){ $('#hint').classList.remove('on'); }
function showHint(){ stepCount=0; const h=$('#hint'); h.innerHTML=`<div class="vo-popover"><p><b>Das bist du.</b> Klick irgendwohin, um dorthin zu gehen. Oder nimm die Pfeiltasten.</p><div class="f"><span>1 von 3</span><button class="vo-btn sm quiet" id="hint-skip">Überspringen</button></div></div>`; h.classList.add('on'); $('#hint-skip').onclick=()=>{ hideHint(); canvas.focus(); }; positionAnchored(); }

/* ----- zoom ----- */
function syncZoomUI(){ $('#z-fit').setAttribute('aria-pressed',cam.mode==='over'); $('#z-out').disabled=cam.mode==='over'; $('#z-in').disabled=cam.mode==='near'&&cam.nearZ>=Math.max(...stops()); }
function zoomStep(dir){ const st=stops(); if(S.book) return; if(cam.mode==='over'){ if(dir>0){ cam.nearZ=restZ(Math.min(64,Math.max(...st))); goNear(S.scene==='a'?1200:500); } return; }
  const i=st.indexOf(cam.nearZ)+dir; if(i<0){ goOverview(500); return; } if(i>=st.length) return; cam.nearZ=st[i]; camTo({cx:SELF.px+16,cy:SELF.py+12,z:cam.nearZ},300); syncZoomUI(); }
function toggleOverview(){ if(S.book) return; if(cam.mode==='over') goNear(500); else goOverview(500); }

/* ----- pointer on the map ----- */
function hitAt(e){ const r=canvas.getBoundingClientRect(), sx=e.clientX-r.left, sy=e.clientY-r.top, [wx,wy]=toWorld(sx,sy), tx=Math.floor(wx/T), ty=Math.floor(wy/T), over=isOver(); let p=null;
  PEOPLE.forEach(o=>{ if(!o.visible) return; if(over?(o.ov&&Math.abs(sx-o.ov[0])<=9&&sy>=o.ov[1]-3&&sy<=o.ov[2]+4):(wx>=o.px+4&&wx<=o.px+28&&wy>=o.py-(o.seat?19:8)+FOY-2&&wy<=o.py+(o.seat?12:32))) p=o; });
  const desk=DESKS.find(d=>tx>=d.x&&tx<d.x+3&&(ty===d.y||(ty===d.y+1&&(over||tx===d.x+1)&&d.stage<2)))||null; const zi=zoneAt(tx,ty);
  return {p,desk,tx,ty,zone:zi>=0?ZONES[zi]:null}; }
canvas.addEventListener('mousemove',e=>{ if(S.unlit||S.frozen) return; const h=hitAt(e); let nh=null, cur=null;
  if(S.book){ const id=h.zone&&h.zone.room?h.zone.id:null; if(S.book.hover!==id){ S.book.hover=id; mark(); } canvas.style.cursor=id&&S.book.status[id]==='free'?'pointer':'default'; return; }
  if(h.p) nh={p:h.p}; else if(h.desk&&h.desk.stage<2) nh={desk:h.desk}; else if(walkable(h.tx,h.ty)&&!isOver()) cur=[h.tx,h.ty];
  const same=(a,b)=>(!a&&!b)||(a&&b&&a.p===b.p&&a.desk===b.desk); if(!same(nh,S.hover)||(cur||[]).join()!==(S.cursor||[]).join()){ S.hover=nh; S.cursor=cur; mark(); }
  canvas.style.cursor=(nh&&nh.p&&!nh.p.self)||(walkable(h.tx,h.ty)&&!S.noWalk)?'pointer':'default'; });
canvas.addEventListener('mouseleave',()=>{ S.hover=null; S.cursor=null; if(S.book) S.book.hover=null; mark(); });
canvas.addEventListener('click',e=>{ if(S.frozen) return; if(S.unlit||S.loading){ endLightsOn(); return; } const h=hitAt(e); closePops();
  if(S.book){ if(h.zone&&h.zone.room) pickRoom(h.zone.id); return; }
  if(h.p&&!h.p.self){ openProfil(h.p,{p:h.p},{focus:false}); return; } if(h.p&&h.p.self) return;
  if(h.desk&&h.desk.stage<2&&!walkable(h.tx,h.ty)){ S.sel=S.sel&&S.sel.desk===h.desk?null:{desk:h.desk}; mark(); return; }
  S.sel=null; if(S.noWalk) return; if(walkable(h.tx,h.ty)){ if(SELF.seat) standUp(); S.kbd=false; walkTo(SELF,h.tx,h.ty); } });
canvas.addEventListener('wheel',e=>{ if(S.unlit||S.book) return; e.preventDefault(); if(cam.anim) return; zoomStep(e.deltaY<0?1:-1); },{passive:false});

/* ----- clicks on chrome (delegated), keyboard ----- */
tab.addEventListener('click',e=>{ const t=e.target, b=t.closest('button,[data-p],[data-room],[data-bkroom],[data-desk],[data-pid]'); if(!b) return; const id=b.id, ptr=e.detail>0;
  if(S.loading){ endLightsOn(); }
  if(id==='b-search'){ openPalette(); return; } if(id==='b-ppl'){ togglePane('personen'); return; } if(id==='b-rooms'){ togglePane('raeume'); return; } if(id==='b-cal'){ togglePane('heute'); return; }
  if(id==='z-in'){ zoomStep(1); return; } if(id==='z-out'){ zoomStep(-1); return; } if(id==='z-fit'){ toggleOverview(); return; }
  if(b.closest('#dock')){ if(id==='d-me'){ if(pop&&pop.kind==='ich') closePops(); else ichMenu(b); return; }
    if(id==='d-more'){ const items=[]; if(!S.conv) items.push(SELF.seat?{label:'Aufstehen',icon:'stand',run:standUp}:{label:'Zu meinem Platz',icon:'desk',run:toMyDesk}); else items.push({label:'Zu meinem Platz',icon:'desk',run:toMyDesk});
      items.push({label:S.freeDesks?'Freie Plätze ausblenden':'Freie Plätze zeigen',icon:'desk',run:()=>{ S.freeDesks=!S.freeDesks; mark(); }}); items.push({label:'Raum buchen',icon:'calendar',run:()=>openPane('buchen')}); items.push('-'); items.push({label:'Ganzes Büro',icon:'fit',key:'0',run:toggleOverview}); menu(b,items); return; }
    if(id==='deck-more'){ const z=S.roomDeck, st=roomState(z), items=[]; if(st.s==='free'&&!z.asked) items.push({label:'Jetzt buchen · 30 Min.',icon:'calendar',run:()=>bookNow(z)}); items.push({label:'Raum buchen',icon:'plus',run:()=>openPane('buchen',{room:z.id})},{label:'Raumdetails',icon:'door',run:()=>showRoom(z)},{label:'Link kopieren',icon:'link',run:()=>toast({html:'Link kopiert.',life:2500})}); menu(b,items); return; }
    if(id==='deck-btn') pressDeck(); if(id==='d-dnd') toggleDnd(); if(id==='d-place') toMyDesk();
    if(id==='d-hand'){ SELF.hand=!SELF.hand; refreshTags(); renderDock(); mark(); } if(id==='d-lock'){ S.conv.locked=!S.conv.locked; renderDock(); mark(); say(S.conv.locked?'Gespräch gesperrt.':'Gespräch offen.'); }
    if(id==='d-leave'){ const far=[[0,3],[3,0],[-3,0],[0,-3],[2,2],[-2,2]].map(([dx,dy])=>[SELF.tx+dx,SELF.ty+dy]).find(([x,y])=>walkable(x,y)&&findPath(SELF.tx,SELF.ty,x,y)); if(far) walkTo(SELF,far[0],far[1]); }
    if(b.dataset.pid!==undefined){ const p=PI[b.dataset.pid]; if(p&&!p.self){ openProfil(p,{p}); return; } }
    if(ptr&&!pop) canvas.focus({preventScroll:true}); return; }
  if(b.closest('#pane')){ const act=b.dataset.act;
    if(id==='sheet-handle'){ sheetFull=!sheetFull; $('#pane').classList.toggle('full',sheetFull); updateInsets(); return; }
    if(act==='close'){ closePane(false); return; } if(act==='back'){ closePane(true); return; } if(act==='book'){ openPane('buchen'); return; }
    if(b.dataset.sort){ pplSort=b.dataset.sort; $('#ppl-body').innerHTML=peopleBody(); return; } if(id==='ppl-disc'){ pplOpen=!pplOpen; $('#ppl-body').innerHTML=peopleBody(); $('#ppl-disc').focus(); return; }
    if(id==='ppl-guest'){ toast({html:'Einladungslink für einen Gast kopiert. Er gilt heute.',life:3500}); return; }
    if(b.dataset.go){ goTo(PI[b.dataset.go]); return; } if(b.dataset.goroom){ const z=ZI[b.dataset.goroom]; if(SELF.seat) standUp(); if(cam.mode==='over') goNear(); walkTo(SELF,z.x+1,z.y+1); return; }
    if(b.dataset.p){ const p=PI[b.dataset.p]; if(p.self) return; $$('#pane .vo-rowitem.is-selected').forEach(x=>x.classList.remove('is-selected')); b.classList.add('is-selected'); openProfil(p,tab.classList.contains('w-narrow')?{p}:{el:b,side:'left'}); return; }
    if(b.dataset.desk){ S.sel={desk:DESKS.find(d=>d.id===b.dataset.desk)}; mark(); return; }
    if(b.dataset.room){ const z=ZI[b.dataset.room]; S.sel=S.sel&&S.sel.room===z?null:{room:z}; renderPane(); mark(); return; }
    if(b.dataset.day!==undefined){ S.book.day=+b.dataset.day; bookingChanged(true); return; } if(b.dataset.len){ S.book.len=+b.dataset.len; bookingChanged(true); return; }
    if(b.dataset.ab){ S.book.start=+b.dataset.ab; bookingChanged(true); e.stopPropagation(); return; }
    if(b.dataset.bkroom){ pickRoom(b.dataset.bkroom); return; } if(id==='bk-go'){ doBook(); return; } if(id==='bk-invite'){ toast({html:'Im Prototyp ohne Funktion: die Mitgliedersuche.',icon:'warn',life:2500}); return; } }
});
tab.addEventListener('change',e=>{ if(e.target.id==='bk-start'){ S.book.start=+e.target.value; bookingChanged(true); } });
tab.addEventListener('input',e=>{ if(e.target.id==='ppl-filter'){ pplFilter=e.target.value; $('#ppl-body').innerHTML=peopleBody(); } if(e.target.id==='bk-subject'){ S.book.edited=true; S.book.subject=e.target.value; } if(e.target.id==='pal-q') renderPalette(e.target.value); });
tab.addEventListener('focusin',e=>{ if(e.target.id==='bk-subject') e.target.select(); const r=e.target.closest&&e.target.closest('[data-bkroom]'); if(r&&S.book){ S.book.hover=r.dataset.bkroom; mark(); } });
tab.addEventListener('mouseover',e=>{ const t=e.target.closest&&e.target.closest('[data-p],[data-desk],[data-room],[data-bkroom],#b-ppl'); if(!t) return;
  if(t.id==='b-ppl'){ S.pile=true; mark(); return; } if(t.dataset.bkroom&&S.book){ S.book.hover=t.dataset.bkroom; mark(); return; }
  if(t.closest('#pane')){ S.hover=t.dataset.p?{p:PI[t.dataset.p]}:t.dataset.desk?{desk:DESKS.find(d=>d.id===t.dataset.desk)}:t.dataset.room?{room:ZI[t.dataset.room]}:null; mark(); } });
tab.addEventListener('mouseout',e=>{ const t=e.target.closest&&e.target.closest('[data-p],[data-desk],[data-room],[data-bkroom],#b-ppl'); if(!t||t.contains(e.relatedTarget)) return; if(t.id==='b-ppl'){ S.pile=false; } else if(S.book) S.book.hover=null; else S.hover=null; mark(); });
document.addEventListener('mousedown',e=>{ if(pop&&!pop.el.contains(e.target)&&!(pop.opener&&pop.opener.contains(e.target))&&!(pop.kind==='profil'&&e.target.closest('#pane [data-p]'))) closePops(); });
/* tooltips: label and key, after a short rest, also on keyboard focus */
let tipT=0; function showTip(el){ const tip=$('#tip'), [l,k]=el.dataset.tip.split('|'); tip.innerHTML=esc(l)+(k?` <kbd>${k}</kbd>`:''); tip.style.display='inline-flex'; const r=el.getBoundingClientRect(), t=tab.getBoundingClientRect(), w=tip.offsetWidth, h=tip.offsetHeight; let x=r.left-t.left+r.width/2-w/2, y=r.top-t.top-h-6; if(y<4) y=r.bottom-t.top+6; if(el.closest('#zoom')){ x=r.left-t.left-w-6; y=r.top-t.top+r.height/2-h/2; } x=Math.max(4,Math.min(view.w-w-4,x)); tip.style.transform=`translate(${Math.round(x)}px,${Math.round(y)}px)`; }
const hideTip=()=>{ clearTimeout(tipT); $('#tip').style.display='none'; };
tab.addEventListener('mouseover',e=>{ const el=e.target.closest&&e.target.closest('[data-tip]'); if(!el) return; clearTimeout(tipT); tipT=setTimeout(()=>showTip(el),450); });
tab.addEventListener('mouseout',e=>{ const el=e.target.closest&&e.target.closest('[data-tip]'); if(el&&!el.contains(e.relatedTarget)) hideTip(); });
tab.addEventListener('focusin',e=>{ const el=e.target.closest&&e.target.closest('[data-tip]'); hideTip(); if(el&&el.matches(':focus-visible')) showTip(el); });
tab.addEventListener('mousedown',hideTip);

function stepKey(dx,dy){ if(S.book||S.noWalk||S.unlit) return; if(SELF.seat) standUp(); const w=SELF.walk; const fx=w&&w.path.length?w.path[w.path.length-1][0]:SELF.tx, fy=w&&w.path.length?w.path[w.path.length-1][1]:SELF.ty;
  SELF.dir=dx>0?'e':dx<0?'w':dy>0?'s':'n'; mark(); if(w&&w.path.length>1) return; const nx=fx+dx, ny=fy+dy; if(!canStep(fx,fy,nx,ny)) return; S.kbd=true;
  if(w&&w.path.length){ w.path.push([nx,ny]); S.target=[nx,ny]; } else walkTo(SELF,nx,ny); }
document.addEventListener('keydown',e=>{ const t=e.target, typing=t.matches&&t.matches('input,select,textarea'), k=e.key;
  if(S.loading&&k!=='Tab'&&!e.metaKey&&!e.ctrlKey){ endLightsOn(); }
  if((e.metaKey||e.ctrlKey)&&k.toLowerCase()==='k'){ e.preventDefault(); openPalette(); return; }
  if(k==='Escape'){ if($('#palette').classList.contains('on')){ closePalette(); } else if(pop){ const o=pop.opener; closePops(); (o||canvas).focus(); } else if($('#hint').classList.contains('on')) hideHint(); else if($('#settings').classList.contains('on')) closeSettings(); else if(paneName) closePane(paneName==='buchen'); return; }
  if($('#palette').classList.contains('on')){ paletteKey(e); return; }
  const row=t.closest&&t.closest('.vo-rowitem,.vo-radio');
  if(row&&(k==='Enter'||k===' ')&&t===row){ e.preventDefault(); row.click(); return; }
  if(row&&row.matches('.vo-radio')&&(k==='ArrowDown'||k==='ArrowUp')){ e.preventDefault(); const all=$$('#bk-rooms .vo-radio'), i=all.indexOf(row)+(k==='ArrowDown'?1:-1); if(all[i]){ const id=all[i].dataset.bkroom; if(S.book.status[id]==='free'){ pickRoom(id); } else { all[i].tabIndex=0; all[i].focus(); } } return; }
  if(row&&(k==='ArrowDown'||k==='ArrowUp')){ e.preventDefault(); const all=$$('#pane .vo-rowitem'), n=all[all.indexOf(row)+(k==='ArrowDown'?1:-1)]; n&&n.focus(); return; }
  if(pop&&pop.kind==='menu'&&(k==='ArrowDown'||k==='ArrowUp')){ e.preventDefault(); const all=[...pop.el.querySelectorAll('.vo-menuitem')], n=all[(all.indexOf(document.activeElement)+(k==='ArrowDown'?1:all.length-1))%all.length]; n&&n.focus(); return; }
  if(typing||e.metaKey||e.ctrlKey||e.altKey) return; const onMap=t===canvas||t===document.body||t===tab;
  if(t.closest&&t.closest('#zoom')||onMap){ if(k==='+'||k==='='){ zoomStep(1); return; } if(k==='-'){ zoomStep(-1); return; } if(k==='0'){ toggleOverview(); return; } }
  if(!onMap||$('#settings').classList.contains('on')) return;
  if(k==='ArrowLeft'){ e.preventDefault(); stepKey(-1,0); } else if(k==='ArrowRight'){ e.preventDefault(); stepKey(1,0); } else if(k==='ArrowUp'){ e.preventDefault(); stepKey(0,-1); } else if(k==='ArrowDown'){ e.preventDefault(); stepKey(0,1); }
  else if(k==='Enter'){ if(S.conv||S.roomDeck) pressDeck(); } else if(k.toLowerCase()==='b') toggleDnd(); else if(k.toLowerCase()==='h'&&S.conv){ SELF.hand=!SELF.hand; refreshTags(); renderDock(); mark(); } });

/* ----- search palette (people, rooms, actions) ----- */
let palItems=[], palIdx=0;
function openPalette(){ closePops(); const el=$('#palette'); el.innerHTML=`<div class="vo-palette"><div class="q">${icon('search')}<input id="pal-q" placeholder="Person, Raum oder Aktion" aria-label="Suchen" autocomplete="off"></div><div class="res" id="pal-res"></div><div class="hint"><span><kbd>↑</kbd> <kbd>↓</kbd> wählen</span><span><kbd>↵</kbd> öffnen</span><span><kbd>Esc</kbd> schließen</span></div></div>`; el.classList.add('on'); renderPalette(''); $('#pal-q').focus(); el.onmousedown=e=>{ if(e.target===el) closePalette(); }; $('#pal-res').onclick=e=>{ const r=e.target.closest('[data-i]'); if(r){ palIdx=+r.dataset.i; palGo(); } }; }
function closePalette(){ $('#palette').classList.remove('on'); $('#b-search').focus(); }
function renderPalette(v){ const f=v.trim().toLowerCase(); const all=[{l:'Raum buchen',s:'Aktion',i:'calendar',run:()=>openPane('buchen')},{l:'Ganzes Büro',s:'Aktion',i:'fit',run:()=>{ if(cam.mode!=='over') goOverview(500); }},{l:'Zu meinem Platz',s:'Aktion',i:'desk',run:toMyDesk}]
    .concat(present().filter(p=>!p.self).map(p=>({l:p.full,s:whereOf(p),p,run:()=>{ if(cam.mode!=='over') goOverview(); openProfil(p,{p}); }})),ZONES.filter(z=>z.room).map(z=>({l:z.name,s:'Raum · '+roomState(z).w,i:'door',run:()=>showRoom(z)})));
  palItems=all.filter(a=>!f||a.l.toLowerCase().includes(f)||(f.length>2&&'buchen'.startsWith(f)&&a.l==='Raum buchen')).slice(0,7); palIdx=0;
  $('#pal-res').innerHTML=palItems.length?palItems.map((a,i)=>`<div class="vo-rowitem${i===0?' is-selected':''}" data-i="${i}">${a.p?portrait(a.p):icon(a.i)}<div class="t"><b>${a.l}</b></div><span class="meta">${a.s}</span></div>`).join(''):`<div style="padding:12px 8px;color:var(--vo-color-text-muted)">Nichts gefunden für ${q(esc(v))}.</div>`; }
function paletteKey(e){ if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); palIdx=(palIdx+(e.key==='ArrowDown'?1:palItems.length-1))%Math.max(1,palItems.length); $$('#pal-res .vo-rowitem').forEach((r,i)=>r.classList.toggle('is-selected',i===palIdx)); } if(e.key==='Enter'){ e.preventDefault(); palGo(); } }
function palGo(){ const it=palItems[palIdx]; $('#palette').classList.remove('on'); it&&it.run(); }

/* ----- Einstellungen: one full view ----- */
const TEAMS_ROWS=[['Teams-Status','Dein Status aus Teams steht in deinem Profil.',1],['Kalender und Räume','Termine in „Heute“, Belegung an den Türschildern, Buchen.',1],['Sprechen in Teams','Die Taste „In Teams sprechen“ im Deck.',1],['Wer in einer Besprechung ist','Headsets an den Figuren und der violette Rahmen.',1],['Benachrichtigungen in Teams','Winken und Anklopfen auch im Teams-Aktivitätsfeed.',0]];
let setSec='teams';
function settingsBody(){ const host=tab.classList.contains('host');
  if(setSec==='teams') return `<h3>Microsoft Teams</h3><p>Deine Organisation hat Teams für alle eingeschaltet. Du musst nichts verbinden.</p><div class="setrows">${TEAMS_ROWS.map((r,i)=>`<label class="setrow"><div class="t"><b>${r[0]}</b><small>${r[1]}</small></div><span class="val" id="tv${i}">${r[2]?'An':'Aus'}</span><span class="vo-switch"><input type="checkbox" role="switch" data-tr="${i}" aria-label="${r[0]}"${r[2]?' checked':''}></span></label>`).join('')}</div><div class="foot">Eine Änderung gilt sofort für alle Mitglieder.</div>`;
  if(setSec==='sprache') return `<h3>Sprache</h3><p>In welcher Sprache das Büro mit dir spricht.</p><div class="setrows" role="radiogroup" aria-label="Sprache">${['Automatisch (Deutsch)','Deutsch','English'].map((l,i)=>`<div class="vo-radio" role="radio" tabindex="0" aria-checked="${i===0}" style="padding:14px 16px"><i class="dot"></i><b style="font:var(--vo-text-body-strong);letter-spacing:0">${l}</b></div>`).join('')}</div>`;
  if(setSec==='benach') return `<h3>Benachrichtigungen</h3><p>Was dich außerhalb des Büros erreicht.</p><div class="setrows"><label class="setrow"><div class="t"><b>In Teams benachrichtigen</b><small>Wenn dir jemand winkt oder anklopft und der Tab nicht offen ist.</small></div><span class="vo-switch"><input type="checkbox" role="switch" checked aria-label="In Teams benachrichtigen"></span></label></div>`;
  if(setSec==='hilfe') return `<h3>Hilfe</h3><p>Eine Figur am Platz tippt manchmal. Das ist Dekoration und sagt nichts darüber, was jemand tut.</p><div class="setrows">${[['Einführung noch einmal zeigen','Das Licht geht an, dann drei Hinweise.','replay'],['Tastenkürzel','Alle Tasten auf einen Blick.',''],['Verbindung','Verbunden · 5 ms',''],['Möbel und Figuren','Was auf dem Plan zu sehen ist.',''],['Datenschutz',''],['Nutzungsbedingungen','']].map(r=>`<div class="setrow" ${r[2]?'data-help="replay" style="cursor:pointer"':''}><div class="t"><b>${r[0]}</b>${r[1]?`<small>${r[1]}</small>`:''}</div>${icon('next')}</div>`).join('')}</div>`;
  if(setSec==='daten') return `<h3>Daten und Konto</h3><p>Deine Daten gehören dir.</p><div class="setrows"><div class="setrow"><div class="t"><b>Meine Daten herunterladen</b><small>Profil, Platz und Einstellungen als Datei.</small></div><button class="vo-btn">Herunterladen</button></div><div class="setrow"><div class="t"><b>Konto löschen</b><small>Entfernt dich aus diesem Büro. Das lässt sich nicht zurücknehmen.</small></div><button class="vo-btn danger">Konto löschen …</button></div></div>`;
  if(setSec==='personen') return `<h3>Personen</h3><p>Wer in dieses Büro gehört.</p><div class="setrows">${PEOPLE.map(p=>`<div class="setrow" style="min-height:56px">${portrait(p,'',{mark:false})}<div class="t"><b>${p.full}</b><small>${p.desk?p.desk.bay.name+', Platz '+(p.desk.i+1):'Kein Platz'}</small></div><span style="font:var(--vo-text-caption);color:var(--vo-color-text-muted)">${p.role||'Mitglied'}</span></div>`).join('')}</div><div class="foot">21 Mitglieder, 1 Gast wartet.</div>`;
  if(setSec==='raeume') return `<h3>Räume</h3><p>Ein Raum mit Haus-Zeichen gibt es auch im echten Büro. Er hat einen Kalender in Outlook.</p><div class="setrows">${ZONES.filter(z=>z.room).map(z=>`<div class="setrow" style="min-height:56px"><div class="t"><b style="font:var(--vo-text-mono-body);letter-spacing:var(--vo-tracking-mono)">${z.name}</b><small>${z.book?(z.real?'Echter Raum · Kalender verbunden':'Kalender verbunden'):'Offener Raum, nicht buchbar'}</small></div>${z.book?`<span class="vo-tagchip success">buchbar</span>`:`<span class="vo-tagchip">offen</span>`}</div>`).join('')}</div>`;
  if(setSec==='plaetze') return `<h3>Plätze</h3><p>Drei Teamflächen mit je sieben Plätzen. Ein Platz gehört einer Person oder ist frei.</p><div class="setrows">${BAYS.map(b=>{ const ds=DESKS.filter(d=>d.bay===b), fr=ds.filter(d=>d.label==='Frei').length; return `<div class="setrow"><div class="t"><b>${b.name}</b><small>${ds.length} Plätze · ${fr} frei</small></div><button class="vo-btn">Plätze zuweisen</button></div>`; }).join('')}</div>`;
  return `<h3>Protokoll</h3><p>Was die Verwaltung geändert hat.</p><div class="setrows">${[['Heute 09:12','Ada Petersen hat „Benachrichtigungen in Teams“ ausgeschaltet.'],['Gestern 16:40','Bo Lindner hat Fenja Hoyer den Platz Garnet, Platz 2 zugewiesen.'],['18.12. 11:05','Ada Petersen hat „Konferenzraum Nord“ mit dem echten Raum verbunden.']].map(r=>`<div class="setrow" style="min-height:48px"><span style="font:var(--vo-text-mono-caption);color:var(--vo-color-text-subtle);width:104px;flex:none">${r[0]}</span><div class="t">${r[1]}</div></div>`).join('')}</div>`; }
function renderSettings(){ const host=tab.classList.contains('host'), nav=(id,l,n)=>`<button data-sec="${id}"${setSec===id?' aria-current="page"':''}>${l}${n?`<span class="vo-badge neutral">${n}</span>`:''}</button>`;
  $('#settings').innerHTML=`<header><button class="vo-btn quiet" id="set-back" data-first>${icon('back')}<span>Zurück ins Büro</span></button><h2>Einstellungen</h2></header><div class="cols"><nav class="setnav" aria-label="Einstellungen"><h4 style="margin-top:4px">Du</h4>${nav('sprache','Sprache')}${nav('teams','Microsoft Teams')}${nav('benach','Benachrichtigungen')}${nav('hilfe','Hilfe')}${nav('daten','Daten und Konto')}<h4>Büro</h4>${nav('personen','Personen',1)}${nav('plaetze','Plätze')}${nav('raeume','Räume',8)}${nav('protokoll','Protokoll')}<div class="who">${host?`Angemeldet über Teams als ${SELF.full}`:`${SELF.full} · ${SELF.role}<br><button class="vo-btn quiet sm" style="margin:6px 0 0 -10px;width:auto">Abmelden</button>`}</div></nav><div class="setbody"><div class="col" id="set-col">${settingsBody()}</div></div></div>`; }
function openSettings(sec){ closePops(); if(paneName) closePane(false); setSec=sec||'teams'; renderSettings(); $('#settings').classList.add('on'); $('#set-back').focus({preventScroll:true}); }
function closeSettings(){ $('#settings').classList.remove('on'); canvas.focus({preventScroll:true}); }
$('#settings').addEventListener('click',e=>{ const b=e.target.closest('button,[data-help]'); if(!b) return; if(b.id==='set-back'){ closeSettings(); return; } if(b.dataset.sec){ setSec=b.dataset.sec; renderSettings(); $(`#settings [data-sec="${setSec}"]`).focus(); return; } if(b.dataset.help){ closeSettings(); setScene('a'); } });
$('#settings').addEventListener('change',e=>{ const i=e.target.dataset.tr; if(i!==undefined){ TEAMS_ROWS[i][2]=e.target.checked?1:0; $('#tv'+i).textContent=e.target.checked?'An':'Aus'; } });
