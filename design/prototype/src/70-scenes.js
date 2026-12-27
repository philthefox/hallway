/* ---------- Scenes and the prototype's own controls (outside the product) ---------- */
const frame=$('#frame');
const SCENES=[
  ['a','Licht an','Erstes Öffnen: dunkler Plan, sechs Takte, die Kamera findet dich. Jede Eingabe beendet es.'],
  ['b','Ganzes Büro','Der Plan in Ruhe. Zeig auf ein Pult oder eine Figur. <b>0</b> oder die Zoom-Tasten wechseln zum Gehen.'],
  ['c','Gehen','Klick auf eine Kachel oder nimm die <b>Pfeiltasten</b>. Fenja kommt und geht. Geh in den Blue Room: das Deck bietet „Jetzt buchen“.'],
  ['d','Gespräch','Ada geht zu Bo. Dann die eine blaue Taste: <b>In Teams sprechen</b> (oder Eingabe auf der Karte).'],
  ['e','Buchen','Zeit zuerst, der Plan ist die Raumwahl: klick einen hellen Raum, ändere Zeit oder Dauer, dann <b>Buchen</b>.'],
  ['f','Personen','Die Liste ist das gesprochene Gegenstück zum Licht. Eine Zeile öffnet das Profil und klammert die Figur.'],
  ['g','Einstellungen','Eine volle Ansicht. Die fünf Teams-Schalter sind Zeilen. Links wechselt der Abschnitt.'],
  ['h','Getrennt','Keine Verbindung: der Plan friert ein und verliert Farbe, die Zeile oben sagt, was läuft.']];
const THEMES=[['day','Tag','light',0,'day'],['evening','Abend','dark',0,'evening'],['plan','Plan','contrast',0,'plan'],['teams','in Teams hell','',1,'day'],['teamsdark','in Teams dunkel','dark',1,'evening']];
const VPS=[['1280','1280 × 720',1280,720],['1440','1440 Browser',1440,900],['380','380',380,760],['320','320',320,568]];
const P0={scene:'b',theme:'day',vp:'1280'};
const SCHED0=JSON.stringify(SCHED);
function worldBeat(){}
function relight(){ if(THEME==='evening') bakeLight(); mark(); }
function resetWorld(){
  clearTimers(); clearToasts(); setMode(null); closePops(); hideHint(); hideTip(); ['#palette','#settings','#statepage'].forEach(s=>$(s).classList.remove('on'));
  paneName=null; paneFrom=null; $('#pane').classList.remove('open','full'); tab.classList.remove('sheet-open','loading','unlit'); ['#b-ppl','#b-rooms','#b-cal'].forEach(s=>$(s).setAttribute('aria-expanded','false'));
  Object.keys(SCHED).forEach(k=>{ delete SCHED[k]; }); Object.assign(SCHED,JSON.parse(SCHED0)); ZONES.forEach(z=>{ z.asked=false; z.pending=null; });
  PEOPLE.forEach(p=>{ p.present=['ada','bo','mika','smilla','ole','jonte'].includes(p.id); p.visible=p.present; p.headset=false; p.hand=false; p.walk=null; p.status=p.id==='mika'?'dnd':p.id==='smilla'?'away':'available'; if(p.present) seat(p); else { p.seat=null; p.tx=p.ty=-9; p.px=p.py=-999; } });
  place(SELF,24,14,'s'); place(PI.bo,16,14,'n');
  DESKS.forEach(d=>{ d.stage=(d.owner&&PI[d.owner].present)?2:0; });
  Object.assign(S,{book:null,conv:null,deck:null,roomDeck:null,path:[],target:null,hover:null,sel:null,cursor:null,kbd:false,unlit:false,frozen:false,loading:false,pile:false,noWalk:false,freeDesks:false,others:null,camHold:false});
  canvas.className=''; cam.anim=null; pplFilter=''; pplOpen=false; pplSort='ort';
  renderPile(); renderDock(); view.inR=view.inRt; view.inB=view.inBt; applyInsets(); refreshTags(); relight(); }
function overNow(){ cam.mode='over'; cam.anim=null; Object.assign(cam,{cx:MW*T/2,cy:13.3*T,z:fitZ()}); syncZoomUI(); mark(); }
function nearNow(){ cam.mode='near'; cam.anim=null; cam.nearZ=restZ(64); Object.assign(cam,{cx:SELF.px+16,cy:SELF.py+12,z:cam.nearZ}); syncZoomUI(); mark(); }
function snapInsets(){ view.inR=view.inRt; view.inB=view.inBt; applyInsets(); if(cam.mode==='over') cam.z=fitZ(); mark(); }

/* a. Licht an (02 3.14, 03 3.4) */
function lightsOn(){ const order=['smilla','mika','ole','jonte','bo','ada'];
  S.loading=true; S.unlit=true; tab.classList.add('loading','unlit'); PEOPLE.forEach(p=>{ p.visible=false; }); DESKS.forEach(d=>{ d.stage=0; }); relight(); overNow(); renderPile();
  setMode('<span>Das Büro wird geöffnet</span>','plain');
  if(S.reduced){ later(endLightsOn,600); return; }
  later(()=>{ S.unlit=false; tab.classList.remove('unlit'); order.forEach((id,i)=>later(()=>{ const p=PI[id]; p.visible=true; p.desk.stage=2; relight(); refreshTags(); },i*100));
    later(()=>{ setMode(null); tab.classList.remove('loading'); cam.nearZ=restZ(64); cam.mode='near'; syncZoomUI(); camTo({cx:SELF.px+16,cy:SELF.py+12,z:cam.nearZ},1200,()=>{ S.loading=false; showHint(); }); },5*100+450); },1000); }
function endLightsOn(){ if(!S.loading&&!S.unlit) return; clearTimers(); S.loading=false; S.unlit=false; tab.classList.remove('loading','unlit'); setMode(null);
  PEOPLE.forEach(p=>{ p.visible=p.present; }); DESKS.forEach(d=>{ d.stage=(d.owner&&PI[d.owner].present)?2:0; }); relight(); refreshTags(); renderPile();
  if(S.reduced){ overNow(); } else if(cam.mode!=='near'||cam.anim){ cam.anim=null; nearNow(); } showHint(); }

/* c. a colleague arrives and leaves: the desk says it before the list does */
function fenjaLoop(first){ const f=PI.fenja, d=f.desk;
  const leave=()=>{ place(f,d.x+1,d.y+2,'s'); d.stage=1; relight(); walkTo(f,4,26,()=>{ f.visible=false; f.present=false; d.stage=0; relight(); renderPile(); if(paneName==='personen') renderPane(); later(arrive,6000); }); };
  const arrive=()=>{ f.present=true; f.visible=true; f.status='available'; place(f,4,26,'n'); d.stage=1; relight(); renderPile(); refreshTags(); if(paneName==='personen') renderPane(); walkTo(f,d.x+1,d.y+2,()=>{ seat(f); d.stage=2; relight(); if(paneName==='personen') renderPane(); later(leave,9000); }); };
  later(arrive,first); }

function setScene(id,o={}){ S.scene=id; resetWorld(); $$('#pb-scenes button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.s===id)); $('#what').innerHTML=SCENES.find(s=>s[0]===id)[2];
  const ex=$('#pb-extra'); ex.innerHTML='';
  const xb=(l,f)=>{ const b=document.createElement('button'); b.textContent=l; b.onclick=f; ex.appendChild(b); return b; };
  if(id==='a'){ xb('↻ Noch einmal',()=>setScene('a')); lightsOn(); }
  if(id==='b'){ overNow(); }
  if(id==='c'){ place(SELF,9,15,'s'); nearNow(); fenjaLoop(1800); xb('In den Blue Room stellen',()=>{ if(paneName) closePane(false); place(SELF,10,18,'s'); S.path=[]; S.target=null; nearNow(); checkConv(true); later(()=>{ const m=$('#deck-more'); m&&m.click(); },350); }); }
  if(id==='d'){ place(SELF,21,15,'w'); nearNow(); later(()=>{ S.kbd=false; walkTo(SELF,17,14); },S.reduced?50:500); xb('↻ Noch einmal',()=>setScene('d')); }
  if(id==='e'){ overNow(); openPane('buchen',{focus:false}); snapInsets(); xb('13:00 wählen (mehr belegt)',()=>{ if(!S.book) return; S.book.start=13; bookingChanged(true); }); xb('„Jetzt buchen“ zeigen',()=>{ setScene('c'); $('#pb-extra button:last-child').click(); }); }
  if(id==='f'){ overNow(); openPane('personen',{focus:false}); snapInsets(); later(()=>{ const r=$('#pane [data-p="bo"]'); if(r){ r.classList.add('is-selected'); openProfil(PI.bo,tab.classList.contains('w-narrow')?{p:PI.bo}:{el:r,side:'left'},{focus:false}); } },S.reduced?30:250); }
  if(id==='g'){ overNow(); openSettings('teams'); }
  if(id==='h'){ place(SELF,24,14,'s'); nearNow(); disconnect(); xb('Wieder verbinden',reconnect); xb('Zustandsseite',()=>{ renderState(); $('#statepage').classList.toggle('on'); }); }
  if(o.focus!==false&&id!=='g') canvas.focus({preventScroll:true}); mark(); }
function disconnect(){ S.frozen=true; ['sat1','sat2','sat3'].forEach((c,i)=>later(()=>{ canvas.className=c; },S.reduced?0:i*130));
  setMode(`${icon('warn')}<span>Keine Verbindung. Neuer Versuch läuft.</span><button class="vo-btn sm quiet" id="retry">Jetzt versuchen</button>`,'warning'); $('#retry').onclick=reconnect; }
function reconnect(){ if(!S.frozen) return; $('#statepage').classList.remove('on'); ['sat2','sat1',''].forEach((c,i)=>later(()=>{ canvas.className=c; },S.reduced?0:i*130)); S.frozen=false; setMode(`${icon('check')}<span>Wieder verbunden</span>`,'plain'); later(()=>setMode(null),2200); mark(); }
function renderState(){ $('#statepage').innerHTML=`<div class="vo-state"><div class="art"><canvas id="facade" width="200" height="60"></canvas></div><h3>Das Büro ist gerade nicht erreichbar</h3><p>Wir versuchen es weiter. Deine Figur steht noch dort, wo du sie gelassen hast.</p><button class="vo-btn primary lg" id="st-retry">Erneut versuchen</button><details><summary>Details für die Verwaltung</summary>Verbindung zum Büro-Dienst abgelaufen (Zeitüberschreitung nach 10 s). Letzter Kontakt 13:50 Uhr.</details><div class="lang"><button>English</button></div></div>`;
  const c=$('#facade'), g=new G(c,mkP(THEME==='plan'?'day':THEME)); g.r(0,0,200,60,'!'+TOK.ground);
  for(let i=0;i<7;i++) faceOf(g,'clinker',i*32-12,4,48,i); g.r(0,2,200,3,'k5').r(0,5,200,1,'k1').r(0,52,200,2,'k1').r(0,54,200,6,'s1').r(0,54,200,1,'s2');
  [10,42,74,138,170].forEach((x,i)=>{ g.r(x,12,22,26,'n2'); for(let a=0;a<2;a++)for(let b=0;b<2;b++) g.r(x+2+a*10,14+b*12,8,10,(i===3&&a===0&&b===1)?'y5':'n1'); });
  g.r(104,18,24,34,'n2').r(106,20,20,32,'w2').r(107,21,18,14,'n1').r(122,38,2,3,'y3').r(100,52,32,2,'y2');
  $('#st-retry').onclick=reconnect; }

/* ----- prototype controls ----- */
let curTheme='day', curVp='1280';
function setTheme(id,rerun=true){ const t=THEMES.find(x=>x[0]===id), was=frame.classList.contains('host'); curTheme=id;
  if(t[2]) tab.setAttribute('data-theme',t[2]); else tab.removeAttribute('data-theme'); if(t[3]) tab.setAttribute('data-host','teams'); else tab.removeAttribute('data-host');
  frame.classList.toggle('host',!!t[3]); frame.classList.toggle('hostdark',id==='teamsdark'); tab.classList.toggle('host',!!t[3]);
  $$('#pb-theme button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.t===id));
  if(was!==!!t[3]){ measure(); } setWorldTheme(t[4]); if(rerun){ if(was!==!!t[3]) setScene(S.scene); else { if($('#settings').classList.contains('on')) renderSettings(); if($('#statepage').classList.contains('on')) renderState(); } } }
function measure(){ const w=tab.clientWidth; tab.classList.toggle('w-narrow',w<640); tab.classList.toggle('w-mid',w>=640&&w<1024); tab.classList.toggle('w-xs',w<360); tab.classList.toggle('w-set',w<820); resize(); }
function setViewport(id,rerun=true){ const v=VPS.find(x=>x[0]===id); curVp=id; frame.style.width=v[2]+'px'; frame.style.height=v[3]+'px'; frame.classList.toggle('slim',v[2]<640);
  $$('#pb-vp button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v===id)); measure(); if(rerun) setScene(S.scene); }
function setReduced(on,rerun=true){ S.reduced=on; tab.classList.toggle('rm',on); $('#pb-rm').setAttribute('aria-pressed',on); if(rerun) setScene(S.scene); }
function greyscale(){ const was=cam.mode, hadPane=paneName; if(was!=='over'&&!S.loading){ overNow(); } frame.classList.add('grey'); setTimeout(()=>{ frame.classList.remove('grey'); if(was==='near'&&cam.mode==='over'&&!S.book) nearNow(); },3000); }
function initBar(){ const add=(host,list,attr,fn)=>list.forEach(x=>{ const b=document.createElement('button'); b.dataset[attr]=x[0]; b.innerHTML=attr==='s'?`<b>${x[0]}</b> ${x[1]}`:x[1]; b.setAttribute('aria-pressed','false'); b.onclick=()=>fn(x[0]); $(host).appendChild(b); });
  add('#pb-scenes',SCENES,'s',setScene); add('#pb-theme',THEMES,'t',setTheme); add('#pb-vp',VPS,'v',setViewport);
  $('#pb-rm').onclick=()=>setReduced(!S.reduced); $('#pb-grey').onclick=greyscale; }
window.addEventListener('error',e=>{ const w=$('#what'); if(w) w.innerHTML='<b style="color:#ff8a8a">Fehler: '+esc(e.message)+' ('+(e.lineno||'')+')</b>'; document.title='ERR '+e.message+' @'+e.lineno; });
(function init(){ const u=new URLSearchParams(location.search), g=(k,d)=>u.get(k)||d;
  if(u.has('bare')) document.body.classList.add('bare');
  initBar(); buildOverlay(); setViewport(g('vp',P0.vp),false); setReduced(u.has('rm'),false); setTheme(g('theme',P0.theme),false); measure(); setScene(g('scene',P0.scene),{focus:!u.has('bare')});
  requestAnimationFrame(tick);
  /* for checking by screenshot: ?do=press,near,... after ?t= milliseconds */
  const cmds={press:pressDeck,near:()=>{ nearNow(); },over:()=>{ overNow(); },skip:endLightsOn,grey:greyscale,ich:()=>$('#d-me').click(),more:()=>$('#d-more').click(),blue:()=>$('#pb-extra button').click(),
    personen:()=>openPane('personen'),raeume:()=>openPane('raeume'),heute:()=>openPane('heute'),buchen:()=>openPane('buchen'),t13:()=>{ S.book.start=13; bookingChanged(true); },book:()=>$('#bk-go').click(),booknow:()=>bookNow(S.roomDeck),state:()=>{ renderState(); $('#statepage').classList.add('on'); },
    palette:openPalette,dnd:toggleDnd,desk:toMyDesk,z2:()=>{ zoomStep(-1); },hoverdesk:()=>{ S.hover={desk:DESKS[2]}; S.pile=true; mark(); },snap:snapInsets,focus:()=>{ $('#b-rooms').focus(); },walk:()=>{ S.kbd=true; walkTo(SELF,SELF.tx+3,SELF.ty); }};
  (u.get('do')||'').split(',').filter(Boolean).forEach((c,i)=>{ const [name,at]=c.split('@'); setTimeout(()=>cmds[name]&&cmds[name](),+(at||u.get('t')||600)); });
})();
