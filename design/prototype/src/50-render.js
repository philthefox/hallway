/* ---------- Camera, the two levels (detail and overview), render on demand ---------- */
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const tab=$('#tab'), canvas=$('#map'), ctx=canvas.getContext('2d'), overlay=$('#overlay');
const ART=cv(MW*T,MH*T), actx=ART.getContext('2d'); actx.imageSmoothingEnabled=false;
const S={ scene:'b', book:null, conv:null, path:[], target:null, hover:null, sel:null, kbd:false, unlit:false, frozen:false, reduced:false, loading:false, hintBrackets:false, clock:0, noWalk:false };
const view={w:1280,h:720,d:1,inR:0,inB:80,inRt:0,inBt:80,sheet:0};
const cam={cx:MW*T/2,cy:MH*T/2,z:20,mode:'over',anim:null,nearZ:64};
let dirty=true; const mark=()=>{ dirty=true; };
const SELF=PI.ada;

function readTokens(){ const cs=getComputedStyle(tab), v=n=>cs.getPropertyValue(n).trim();
  TOK={signal:v('--vo-map-signal'),signalKey:v('--vo-map-signal-key'),focus:v('--vo-map-focus'),other:v('--vo-map-outline-other'),meeting:v('--vo-map-outline-meeting'),meetingFill:v('--vo-color-meeting-fill'),
    markKey:v('--vo-map-mark-key'),markBlank:v('--vo-map-mark-blank'),doorOuter:v('--vo-map-door-frame-outer'),doorInner:v('--vo-map-door-frame-inner'),doorFree:v('--vo-map-door-free'),doorSoon:v('--vo-map-door-soon'),
    doorMeeting:v('--vo-map-door-meeting'),doorLocked:v('--vo-map-door-locked'),doorGlyph:v('--vo-map-door-glyph'),ground:v('--vo-map-ground'),
    available:v('--vo-color-presence-available'),away:v('--vo-color-presence-away'),dnd:v('--vo-color-presence-dnd'),offline:v('--vo-color-presence-offline'),pmeeting:v('--vo-color-presence-meeting')}; }
function setWorldTheme(t){ THEME=t; sprites.clear(); readTokens(); bake(); refreshPortraits(); mark(); }

/* clear area (02 3.3): the map area minus the top row and the dock */
function clear(){ const l=0,t=64,r=view.w-view.inR,b=view.h-view.inB; return {x:l,y:t,w:Math.max(80,r-l),h:Math.max(80,b-t),cx:(l+r)/2,cy:(t+b)/2}; }
function fitZ(){ const c=clear(), e=view.inB<200?72:0; const td=Math.floor(Math.min((c.w-12)*view.d/49.2,(c.h+e-6)*view.d/25.7)); return Math.max(6,td)/view.d; }
const ovLimit=()=>Math.max(24,fitZ()*1.15);
const stops=()=>[1,2,3,4,6,8].map(k=>32*k/view.d).filter(z=>z>ovLimit()&&z<=128);
function restZ(z){ return stops().reduce((a,b)=>Math.abs(b-z)<Math.abs(a-z)?b:a); }
const ease=t=>{ const u=1-t; return 1-u*u*u; };
function camTo(to,dur,then){ if(S.reduced||dur<=0){ Object.assign(cam,to); cam.anim=null; mark(); then&&then(); return; }
  cam.anim={f:{cx:cam.cx,cy:cam.cy,z:cam.z},to,t0:performance.now(),dur,then}; mark(); }
function goOverview(dur=300){ cam.mode='over'; camTo({cx:MW*T/2,cy:13.3*T,z:fitZ()},dur); syncZoomUI(); }
function goNear(dur=300){ cam.mode='near'; camTo({cx:SELF.px+16,cy:SELF.py+12,z:cam.nearZ},dur); syncZoomUI(); }
function toScreen(wx,wy){ const c=clear(); return [c.cx+(wx-cam.cx)*cam.z/32, c.cy+(wy-cam.cy)*cam.z/32]; }
function toWorld(sx,sy){ const c=clear(); return [cam.cx+(sx-c.cx)*32/cam.z, cam.cy+(sy-c.cy)*32/cam.z]; }
const isOver=()=>cam.z<=ovLimit();

/* ----- people state helpers ----- */
function place(p,x,y,dir){ p.tx=x; p.ty=y; p.px=x*T; p.py=y*T; if(dir) p.dir=dir; p.seat=null; p.walk=null; }
function seat(p){ const d=p.desk; p.seat=d; p.tx=d.x+1; p.ty=d.y+1; p.px=p.tx*T; p.py=p.ty*T; p.dir='n'; p.walk=null; }
const present=()=>PEOPLE.filter(p=>p.present);
function deskScreen(d){ if(d.stage<2) return 'off'; const p=d.owner&&PI[d.owner]; return (p&&p.visible&&p.seat===d&&p.status!=='away')?'lit':'standby'; }

/* ----- the detail level: composed at art resolution, shown at a whole number of device pixels per art pixel ----- */
function compose(){
  const X=actx, list=[]; X.globalAlpha=1; X.drawImage(FLOOR,0,0); if(LIGHT) X.drawImage(LIGHT,0,0);
  const plan=THEME==='plan';
  // floor-level signals
  if(S.conv) drawOutline(X,S.conv);
  S.others&&S.others.forEach(c=>drawOutline(X,c));
  S.path.forEach(([x,y])=>X.drawImage(pathDot(),x*T+13,y*T+13));
  if(S.target){ const b=bracketSprite(32,32,S.kbd?3:2,S.kbd?TOK.focus:TOK.signal,TOK.signalKey), o=(!S.kbd&&!S.reduced&&(S.clock&2))?1:0; X.drawImage(b,S.target[0]*T-1+o,S.target[1]*T-1+o,34-2*o,34-2*o); }
  if(S.cursor&&!S.target&&!S.noWalk){ X.drawImage(bracketSprite(32,32,2,TOK.signal,TOK.signalKey),S.cursor[0]*T-1,S.cursor[1]*T-1); }
  if(S.freeDesks) DESKS.forEach(d=>{ if(d.owner||d.label!=='Frei') return; const x=d.x*T-2,y=d.y*T-6; X.fillStyle=mkP(THEME==='plan'?'day':THEME)('n3'); [[0,0],[96,0],[0,66],[96,66]].forEach(([a,b])=>{ X.fillRect(x+a,y+b,4,4); }); });
  for(let y=1;y<MH;y++) list.push({d:y*T-2,f:()=>X.drawImage(WALLH,0,y*T-24,MW*T,24,0,y*T-24,MW*T,24)});
  OBJ.forEach(o=>{ const bx=o.x*T, by=(o.y+o.h)*T; let s,dx=0,dy=0;
    if(o.k==='plant'){ s=plantSprite(o.kind,o.pot); dx=(32-s.width)/2|0; dy=-s.height+1; }
    else if(o.k==='table'){ s=tableSprite(o.w,o.h,{puck:o.puck,extra:o.extra}); dy=-o.h*T; }
    else if(o.k==='chair'){ s=chairSprite(o.dir,o.fabric,false); dx=4; dy=-30; }
    else if(o.k==='sofa'||o.k==='armchair'){ s=sofaSprite(o.w,o.fabric,o.accent); dy=-40; if(o.k==='armchair'){ dx=0; } }
    else if(o.k==='kitchen'){ s=kitchenSprite(); dy=-60; } else if(o.k==='fridge'){ s=fridgeSprite(); dy=-62; }
    else if(o.k==='bar'){ s=barSprite(); dy=-42; dx=-1; } else if(o.k==='stool'){ s=stoolSprite(); dy=-28; dx=6; }
    else if(o.k==='shelf'){ s=shelfSprite(o.seed); dy=-62; } else if(o.k==='lamp'){ s=lampSprite(o.lit&&(THEME!=='day'||true)); dx=6; dy=-57; }
    else if(o.k==='reception'){ s=receptionSprite(); dy=-52; } else if(o.k==='ctable'){ s=coffeeTable(); dy=-34; }
    else if(o.k==='tv'){ s=tvSprite(ZI.media.occupied); dy=-44; dx=-2; }
    else if(o.k==='speaker'){ s=sprite('speaker',20,40,g=>{ g.a(5,34,14,5,'n1',0.18).r(2,2,15,35,'n1').r(3,3,13,33,'n2').r(3,3,13,1,'n3').r(6,7,7,7,'n1').r(7,8,5,5,'n3').r(6,19,7,11,'n1').r(7,20,5,9,'n3').p(9,10,'n5'); }); dx=6; dy=-38; }
    if(s) list.push({d:by-4,f:()=>X.drawImage(s,bx+dx,by+dy)}); });
  DESKS.forEach(d=>{ const q=d.stage<2, sc=deskScreen(d); const s=deskSprite({quiet:q,top:d.top,lamp:d.stage>=1,prop:d.prop,screen:sc});
    list.push({d:(d.y+1)*T-4,f:()=>X.drawImage(s,d.x*T,d.y*T-14)});
    const c=chairSprite('up',d.bay.hue,q), cx=(d.x+1)*T+4, cy=(d.y+1)*T+2-(d.stage>=2?0:6);
    list.push({d:(d.y+1)*T+28,f:()=>X.drawImage(c,cx,cy)}); });
  PEOPLE.forEach(p=>{ if(!p.visible) return; const quiet=p.status==='away';
    if(p.seat){ const s=figSprite(p.o,'n',0,{seated:true,headset:p.headset,quiet}); const x=p.px+4,y=p.py-19;
      list.push({d:p.py+27,f:()=>{ X.drawImage(s,x,y); if(p.status==='dnd') X.drawImage(pipSprite('dnd'),x+14,y+FOY-9); }}); return; }
    const fr=p.walk?(1+(((p.walk.n+p.walk.t)*2|0)%4)):((!S.reduced&&!S.frozen&&!quiet&&((S.clock+p.id.length*3)%10)>=8)?2:0);
    const s=figSprite(p.o,p.dir,fr,{headset:p.headset,quiet}); const x=Math.round(p.px)+4,y=Math.round(p.py)-8;
    list.push({d:p.py+29,f:()=>{ X.globalAlpha=0.2; X.drawImage(shadowSprite(),x+6,y+35); X.globalAlpha=1;
      if(p.self) X.drawImage(selfRing(),x+1,y+30);
      X.drawImage(s,x,y);
      if(p.status==='dnd') X.drawImage(pipSprite('dnd'),x+14,y+FOY-9);
      if(p.hand) X.drawImage(pipSprite('hand'),x+8,y+FOY-10); }}); });
  list.sort((a,b)=>a.d-b.d); for(const e of list) e.f();
  X.drawImage(WALLV,0,0);
  // door plates: schedule and lock only (6.1)
  ZONES.forEach(z=>{ if(!z.room||plan&&false) return; const st=roomState(z).s; let dx=null,dy;
    for(const k of DOORS){ if(k[0]!=='h') continue; const [x,y]=k.slice(1).split(',').map(Number); if(zoneAt(x,y)===z.i||zoneAt(x,y-1)===z.i){ dx=(x+1)*T+7; dy=y*T-13; } }
    if(dx!==null){ X.drawImage(plateSprite(st),dx,dy); if(st==='live'&&(S.clock&1)&&!S.reduced){ X.fillStyle=TOK.doorGlyph; X.fillRect(dx+7,dy+2,2,2); } } });
  // brackets on hover, selection, from pane rows
  const brs=[]; if(S.hover) brs.push(S.hover); if(S.sel) brs.push(S.sel); if(S.pile) present().forEach(p=>p.visible&&brs.push({p}));
  brs.forEach(h=>{ if(h.p&&h.p.visible){ const p=h.p; X.drawImage(bracketSprite(20,34,2,TOK.signal,TOK.signalKey),Math.round(p.px)+5,Math.round(p.py)-(p.seat?19:8)+FOY-6); }
    else if(h.desk){ X.drawImage(bracketSprite(100,64,2,TOK.signal,TOK.signalKey),h.desk.x*T-3,h.desk.y*T-8); }
    else if(h.room){ const z=h.room; X.drawImage(bracketSprite(z.w*T-8,z.h*T-8,2,TOK.signal,TOK.signalKey),z.x*T+3,z.y*T+3); } });
}
/* conversation outline (6.8): stepped 8 x 8 corners; own: 2 px, keyline, dashes walk; meeting running: solid, camera tab */
function drawOutline(X,c){
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9; c.ids.forEach(id=>{ const p=PI[id]; x0=Math.min(x0,p.px); y0=Math.min(y0,p.py); x1=Math.max(x1,p.px+T); y1=Math.max(y1,p.py+T); });
  x0=Math.round(x0)-6; y0=Math.round(y0)-14; x1=Math.round(x1)+6; y1=Math.round(y1)+6; const w=x1-x0,h=y1-y0, own=c.own, th=own?2:1;
  const col=c.meeting?TOK.meeting:(own?TOK.signal:TOK.other);
  const pts=[]; const seg=(ax,ay,bx,by)=>{ const n=Math.max(Math.abs(bx-ax),Math.abs(by-ay)), sx=Math.sign(bx-ax), sy=Math.sign(by-ay); for(let i=0;i<n;i++) pts.push([ax+sx*i,ay+sy*i]); };
  const s=4; seg(x0+2*s,y0,x1-2*s,y0); seg(x1-2*s,y0,x1-2*s,y0+s); seg(x1-2*s,y0+s,x1-s,y0+s); seg(x1-s,y0+s,x1-s,y0+2*s); seg(x1-s,y0+2*s,x1,y0+2*s);
  seg(x1,y0+2*s,x1,y1-2*s); seg(x1,y1-2*s,x1-s,y1-2*s); seg(x1-s,y1-2*s,x1-s,y1-s); seg(x1-s,y1-s,x1-2*s,y1-s); seg(x1-2*s,y1-s,x1-2*s,y1); seg(x1-2*s,y1,x0+2*s,y1);
  seg(x0+2*s,y1,x0+2*s,y1-s); seg(x0+2*s,y1-s,x0+s,y1-s); seg(x0+s,y1-s,x0+s,y1-2*s); seg(x0+s,y1-2*s,x0,y1-2*s); seg(x0,y1-2*s,x0,y0+2*s); seg(x0,y0+2*s,x0+s,y0+2*s); seg(x0+s,y0+2*s,x0+s,y0+s); seg(x0+s,y0+s,x0+2*s,y0+s); seg(x0+2*s,y0+s,x0+2*s,y0);
  if(own&&!c.meeting){ X.globalAlpha=0.08; X.fillStyle=col; X.fillRect(x0+s,y0+s,w-2*s,h-2*s); X.globalAlpha=1; }
  const ph=(own&&!c.meeting&&!S.reduced&&!S.frozen)?S.clock%8:0, solid=c.meeting||c.locked;
  if(own){ X.fillStyle=TOK.signalKey; pts.forEach(([x,y],i)=>{ if(solid||((i+ph)%8)<4) X.fillRect(x-1,y-1,th+2,th+2); }); }
  X.fillStyle=col; pts.forEach(([x,y],i)=>{ if(solid||((i+ph)%8)<4) X.fillRect(x,y,th,th); });
  if(c.meeting){ const tx=x1-13,ty=y1-6; X.fillStyle=TOK.signalKey; X.fillRect(tx-1,ty-1,11,11); X.fillStyle=TOK.meetingFill; X.fillRect(tx,ty,9,9); X.fillStyle=TOK.doorGlyph; MARKS.camera.forEach((r,j)=>{ for(let i=0;i<5;i++) if(r[i]==='#') X.fillRect(tx+2+i,ty+2+j,1,1); }); }
}

/* ----- the overview: its own drawing, painted at the size it is shown (03 3.3). Authored on a grid of 24 units per tile. ----- */
const PAWN=['...ooooooo...','..ohhhhhhho..','.ohhhhhhhhho.','.ohhssssshho.','.ohsesssesho.','.ossssssssso.','..ossssssso..','.ooooooooooo.','ottttttttttto','otlttttttttto','ottttttttttto','ottttttttttto','.ottttttttto.','..opppopppo..','..ooooooooo..'];
const PAWN_S=['.ooo.','ohhho','ossso','ooooo','ottto','ottto','ooooo'];
function drawOverview(ts,ox,oy,u){
  const plan=THEME==='plan', eve=THEME==='evening', P=mkP(plan?'day':THEME), Q=mkP(plan?'day':THEME,{quiet:true}), DAYP=mkP('day');
  const RX=x=>Math.round(ox+x*ts), RY=y=>Math.round(oy+y*ts);
  const R=(x,y,w,h,c)=>{ ctx.fillStyle=c; const a=RX(x),b=RY(y); ctx.fillRect(a,b,RX(x+w)-a,RY(y+h)-b); };
  const U=ts/24, fine=U>=0.7;
  const B=(tx,ty,ux,uy,uw,uh,c)=>{ const a=Math.round(ox+tx*ts+ux*U), b=Math.round(oy+ty*ts+uy*U); ctx.fillStyle=c; ctx.fillRect(a,b,Math.max(1,Math.round(ox+tx*ts+(ux+uw)*U)-a),Math.max(1,Math.round(oy+ty*ts+(uy+uh)*U)-b)); };
  const A=(al,f)=>{ ctx.globalAlpha=al; f(); ctx.globalAlpha=1; };
  const bk=S.book, fcol={}, tone=k=>eve?P(k):mixHex(P(k),P('n5'),0.1), sh=eve?0.3:0.16, lit=!S.unlit;
  ctx.fillStyle=plan?'#000':TOK.ground; ctx.fillRect(0,0,canvas.width,canvas.height);
  if(plan){
    OBJ.forEach(o=>{ if(o.k!=='table') return; const a=RX(o.x)+u,b=RY(o.y)+u,w=RX(o.x+o.w)-a-u,h=RY(o.y+o.h)-b-2*u; ctx.fillStyle='#8a8a8a'; ctx.fillRect(a,b,w,h); ctx.fillStyle='#000'; ctx.fillRect(a+u,b+u,w-2*u,h-2*u); });
    DESKS.forEach(d=>{ const on=d.stage>=2, a=RX(d.x)+u,b=RY(d.y)+Math.round(4*U),w=RX(d.x+3)-a-u,h=Math.max(4*u,RY(d.y+1)-b), t=on?2*u:u;
      ctx.fillStyle=on?'#ffffff':'#9a9a9a'; ctx.fillRect(a,b,w,h); ctx.fillStyle=on?'#1c1c1c':'#161616'; ctx.fillRect(a+t,b+t,w-2*t,h-2*t);
      const cw=Math.round(8*U), cx=RX(d.x+1.5)-(cw>>1), cy=RY(d.y+1)+(on?Math.round(4*U):0); ctx.fillStyle=on?'#ffffff':'#9a9a9a'; ctx.fillRect(cx,cy,cw,Math.max(u,Math.round(6*U))); if(!on){ ctx.fillStyle='#000'; ctx.fillRect(cx+u,cy,cw-2*u,Math.max(u,Math.round(6*U))-u); }
      if(on){ const sc=deskScreen(d), sw=Math.round(26*U), sh2=Math.round(9*U), sx=RX(d.x+1.5)-(sw>>1), sy=b+((h-sh2)>>1); ctx.fillStyle='#fff'; ctx.fillRect(sx,sy,sw,sh2); if(sc!=='lit'){ ctx.fillStyle='#1c1c1c'; ctx.fillRect(sx+u,sy+u,sw-2*u,sh2-2*u); ctx.fillStyle='#fff'; ctx.fillRect(sx+(sw>>1)-u,sy+(sh2>>1)-u,2*u,2*u); } } });
    for(let y=1;y<MH;y++)for(let x=0;x<MW;x++){ if(zoneAt(x,y-1)===zoneAt(x,y)||DOORS.has('h'+x+','+y)) continue; const a=RX(x),w=RX(x+1)-a,b=RY(y); ctx.fillStyle='#fff'; ctx.fillRect(a-u,b-u,w+2*u,2*u); }
    for(let x=1;x<MW;x++)for(let y=1;y<MH-1;y++){ if(zoneAt(x-1,y)===zoneAt(x,y)||DOORS.has('v'+x+','+y)) continue; const a=RX(x),b=RY(y),h=RY(y+1)-b; ctx.fillStyle='#fff'; ctx.fillRect(a-u,b-u,2*u,h+u); }
  } else {
    /* water and quay */
    { const wl=mixHex(TOK.ground,eve?'#5b7196':'#ffffff',eve?0.22:0.24), wd=mixHex(TOK.ground,'#10131c',0.1); for(let ty=-8;ty<MH+8;ty++)for(let tx=-10;tx<MW+10;tx++){ const h=hash(tx+60,ty+60); if(h%3===0) B(tx,ty,(h>>3)%14,(h>>7)%20,5+(h>>11)%6,1,wl); else if(h%3===1) B(tx,ty,(h>>4)%16,(h>>8)%20,4+(h>>12)%4,1,wd); } }
    A(eve?0.35:0.2,()=>B(0,26,6,4,MW*24,6,PAL.n0));
    R(0,0,MW,26,P('s2')); B(0,26,0,0,MW*24,3,P('s1')); B(0,26,0,3,MW*24,1,P('n4'));
    if(fine){ const j=P('s1'); for(let ty=0;ty<26;ty++){ if(ty<1||ty>=25) B(0,ty,0,23,MW*24,1,j); for(let tx=0;tx<MW;tx++) if(tx<1||tx>=49||ty<1||ty>=25){ B(tx,ty,((ty%2)*12+11)%24,0,1,24,j); if(ty>=1&&ty<25) B(tx,ty,0,23,24,1,j); } }
      for(let tx=3;tx<MW;tx+=6){ B(tx,25,9,10,6,6,P('n3')); B(tx,25,10,9,4,2,P('n5')); } }
    /* floors by material, in quiet tones */
    ZONES.forEach(z=>{ const m=z.floor, W=z.w*24; let c;
      if(m==='planks'){ c=tone('fo2'); R(z.x,z.y,z.w,z.h,c); if(fine){ const j=tone('fo1'), l=tone('fo3'); for(let ty=z.y;ty<z.y+z.h;ty++){ for(let tx=z.x;tx<z.x+z.w;tx++){ const h=hash(tx,ty); if(h%5===0) B(tx,ty,0,((h>>6)%4)*6,24,6,l); } for(let k=0;k<4;k++) B(z.x,ty,0,k*6+5,W,1,j); for(let tx=z.x;tx<z.x+z.w;tx++){ const h=hash(tx,ty); B(tx,ty,h%22,((h>>4)%4)*6,1,5,j); } } } }
      else if(m==='concrete'){ c=tone('n7'); R(z.x,z.y,z.w,z.h,c); if(fine){ const j=tone('n6'); for(let tx=z.x+(z.x%2?1:2);tx<z.x+z.w;tx+=2) B(tx,z.y,0,0,1,z.h*24,j); for(let ty=z.y+(z.y%2?1:2);ty<z.y+z.h;ty+=2) B(z.x,ty,0,0,W,1,j); } }
      else if(m==='terrazzo'){ c=tone('s3'); R(z.x,z.y,z.w,z.h,c); if(fine) for(let ty=z.y;ty<z.y+z.h;ty++)for(let tx=z.x;tx<z.x+z.w;tx++)for(let i=0;i<4;i++){ const h=hash(tx*4+i,ty*4+i); B(tx,ty,h%22,(h>>5)%22,1+(i&1),1,tone(['s1','k5','g3','s1'][i])); } }
      else if(m==='herring'){ c=tone('fo2'); R(z.x,z.y,z.w,z.h,c); if(fine){ const j=tone('fo1'), l=tone('fo3'); for(let ty=0;ty<z.h*2;ty++)for(let tx=0;tx<z.w*2;tx++){ const v=(tx+ty)%2, h=hash(tx+z.x*2,ty); if(h%4===0) B(z.x,z.y,tx*12,ty*12,12,12,l); if(v){ B(z.x,z.y,tx*12+5,ty*12,1,12,j); B(z.x,z.y,tx*12+11,ty*12,1,12,j); } else { B(z.x,z.y,tx*12,ty*12+5,12,1,j); B(z.x,z.y,tx*12,ty*12+11,12,1,j); } } } }
      else { c=tone(m); R(z.x,z.y,z.w,z.h,c); }
      fcol[z.id]=c; });
    BAYS.forEach(b=>{ const c=tone(b.floor), h=mixHex(P(b.hue),c,0.45); b.fc=c; R(b.x,2,11,10,c); B(b.x,2,3,3,11*24-6,2,h); B(b.x,2,3,10*24-5,11*24-6,2,h); B(b.x,2,3,3,2,10*24-6,h); B(b.x,2,11*24-5,3,2,10*24-6,h); });
    const disc=(cx,cy,r,c)=>{ ctx.fillStyle=c; const st=Math.max(1,Math.round(2*U)); const y0=RY(cy-r), y1=RY(cy+r); for(let y=y0;y<y1;y+=st){ const dy=(y+st/2-(oy+cy*ts))/ts, hw=Math.round(Math.sqrt(Math.max(0,r*r-dy*dy))*ts/st)*st; if(hw>0) ctx.fillRect(RX(cx)-hw,y,hw*2,st); } };
    [[11,21,2.6],[17,21,2.6],[40.5,10,1.9],[29,15.2,1.5]].forEach(([x,y,r])=>{ disc(x,y,r,tone('n6')); disc(x,y,r-0.09,tone('n7')); disc(x,y,r-0.5,tone('n6')); disc(x,y,r-0.59,tone('n7')); });
    [[21,19,8,4,'rugB','n4'],[39,19,8,4,'rugH','k4'],[31,20,4,3,'n7','n6'],[40,2,6,3.6,'n7','n6']].forEach(([x,y,w,h,b,e])=>{ B(x,y,4,4,w*24-8,h*24-8,tone(e)); B(x,y,5,5,w*24-10,h*24-10,tone(b)); if(fine){ B(x,y,8,8,w*24-16,1,tone(e)); B(x,y,8,h*24-9,w*24-16,1,tone(e)); B(x,y,8,8,1,h*24-16,tone(e)); B(x,y,w*24-9,8,1,h*24-16,tone(e)); } });
    B(3,24,12,8,48,14,P('w2')); B(3,24,13,9,46,12,P('w3'));
    /* daylight under the north windows; warm pools around the desks of the people who are here */
    if(!eve&&lit) A(0.3,()=>{ for(let x=2;x<=36;x+=2){ B(x,1,3,9,19,8,'#fffbe8'); B(x,1,6,17,19,8,'#fffbe8'); B(x,1,9,25,19,8,'#fffbe8'); B(x,1,12,33,19,6,'#fffbe8'); } });
    const pool=(x,y,w,h,ex,ey,al,c)=>A(al,()=>{ const k=0.22; R(x-ex,y-ey+k,w+2*ex,h+2*ey-2*k,c); R(x-ex+k,y-ey,w+2*ex-2*k,k,c); R(x-ex+k,y+h+ey-k,w+2*ex-2*k,k,c); });
    if(lit){ const warm=eve?PAL.y4:PAL.y5, al=eve?[0.1,0.13,0.18]:[0.34,0.4,0.5]; [[1.05,0.85],[0.62,0.5],[0.22,0.18]].forEach(([ex,ey],i)=>DESKS.forEach(d=>{ if(d.stage>=1) pool(d.x,d.y+0.1,3,1.9,ex,ey,al[i],warm); }));
      if(eve) OBJ.forEach(o=>{ if(o.k==='lamp'){ pool(o.x,o.y,1,1,1.2,1.2,0.08,PAL.y4); pool(o.x,o.y,1,1,0.6,0.6,0.1,PAL.y4); } }); }
    /* horizontal walls: cap, then the face in the room's colour (the room's flag) */
    const face=(st,x,y,fh)=>{ const F=(ux,uy,uw,uh,c)=>B(x,y,ux,uy,uw,uh,c);
      if(st==='clinker'||st==='clinkerwin'){ F(0,0,24,fh,P('k3')); if(fine){ for(let j=2;j<fh;j+=3) F(0,j,24,1,P('k2')); const h=hash(x,y); F(h%18,((h>>5)%2)*3,5,2,P('k4')); F((h>>8)%18,3,4,2,P('k2')); }
        if(st==='clinkerwin'&&x%2===0){ F(2,1,20,fh-2,P('n3')); for(let i=0;i<3;i++) F(3+i*6.4,2,5.4,fh-4,eve?P('g1'):P('g3')); if(!eve) F(4,2,2,2,P('g4')); } }
      else if(st==='n6'){ F(0,0,24,fh,P('n6')); F(0,0,24,1,P('n7')); }
      else if(st==='wainscot'){ F(0,0,24,fh,P('n6')); F(0,fh-3,24,3,P('w4')); }
      else if(st==='tiles'){ F(0,0,24,fh,P('n8')); if(fine){ for(let i=0;i<24;i+=4) F(i,0,1,fh,P('n6')); F(0,3,24,1,P('n6')); } }
      else if(st==='petrol'){ F(0,0,24,fh,P('g1')); F(0,0,24,1,P('g2')); }
      else if(st==='green'){ F(0,0,24,fh,P('p2')); F(0,0,24,1,P('p3')); }
      else if(st==='deepgreen'){ F(0,0,24,fh,P('p1')); F(0,2,24,1,P('p2')); }
      else if(st==='oakpanel'){ F(0,0,24,fh,P('w2')); F(0,0,24,1,P('w3')); F(11,0,1,fh,P('w1')); F(23,0,1,fh,P('w1')); }
      else if(st==='violet'){ F(0,0,24,fh,P('#261e63')); F(1,1,10,fh-2,P('v1')); F(13,1,10,fh-2,P('v1')); F(1,1,10,1,P('v2')); F(13,1,10,1,P('v2')); }
      else if(st==='loop'){ F(0,0,24,fh,P('n6')); F(0,3,24,2,P('c2')); }
      else if(st==='screens'){ F(0,0,24,fh,P('n2')); if((x-43)%2===0){ F(5,1,14,fh-2,P('n1')); F(6,2,12,fh-4,P('n3')); } } };
    for(let y=1;y<MH;y++)for(let x=0;x<MW;x++){ const a=zoneAt(x,y-1), b=zoneAt(x,y); if(a===b) continue; const outerN=a===-1, outerS=b===-1;
      if(DOORS.has('h'+x+','+y)){ const br='h'+x+','+y===BRASS; B(x,y,0,-3,24,5,P(br?'y2':'w3')); B(x,y,0,-3,24,1,br?PAL.y4:P('w5')); if(br&&fine) B(x,y,0,0,24,1,PAL.y4); B(x,y,0,-4,2,7,P('n3')); B(x,y,22,-4,2,7,P('n3')); if(fine&&!outerS){ B(x,y,2,-12,3,9,P('w2')); B(x,y,2,-12,2,8,P('w4')); } continue; }
      if(outerS){ B(x,y,0,-3,24,6,P('k4')); B(x,y,0,-3,24,1,P('k5')); B(x,y,0,3,24,1,P('k1')); continue; }
      let st=ZONES[b].face; if(outerN&&ZONES[b].id==='hall') st='clinkerwin'; else if(outerN) st='clinker'; if(ZONES[b].id==='street'&&x>=15&&x<=21) st='tiles';
      const fh=outerN?10:7; B(x,y,0,-4,24,4,P(outerN?'k4':'n8')); if(outerN) B(x,y,0,-4,24,1,P('k5')); else B(x,y,0,-1,24,1,P('n6'));
      face(st,x,y,fh); B(x,y,0,fh,24,1,mixHex(P('n1'),fcol[ZONES[b].id]||'#000',0.35)); A(sh*0.7,()=>B(x,y,0,fh+1,24,2,PAL.n0)); }
    if(fine) ZONES.forEach(z=>{ if(!z.room) return; for(const k of DOORS){ if(k[0]!=='h') continue; const [x,y]=k.slice(1).split(',').map(Number); if(zoneAt(x,y)!==z.i) continue; const s=roomState(z).s; B(x+1,y,3,1,6,6,TOK.doorOuter); B(x+1,y,4,2,4,4,s==='free'?TOK.doorFree:s==='soon'?TOK.doorSoon:s==='locked'?TOK.doorLocked:TOK.doorMeeting); } });
    /* furniture: small authored shapes */
    const fb=k=>{ const c=P(k); return [c,mixHex(c,P('n0'),0.42),mixHex(c,P('n8'),0.3)]; };
    const chair=(x,y,dir,k,q,dy=0)=>{ const [c,dk,lt]=q?[Q(k),mixHex(Q(k),Q('n1'),0.35),Q(k)]:fb(k), F=(ux,uy,uw,uh,cc)=>B(x,y,ux,uy+dy,uw,uh,cc);
      A(sh,()=>F(7,9,13,12,PAL.n0)); F(6,6,12,12,dk); F(7,7,10,10,c); if(fine) F(7,7,10,1,lt);
      if(dir==='down'){ F(5,3,14,4,dk); F(6,4,12,2,c); } else if(dir==='up'){ F(5,17,14,4,dk); F(6,18,12,2,c); } else if(dir==='right'){ F(3,5,4,14,dk); F(4,6,2,12,c); } else { F(17,5,4,14,dk); F(18,6,2,12,c); } };
    OBJ.slice().sort((a,b)=>(a.y+a.h)-(b.y+b.h)).forEach(o=>{ const k=o.k, x=o.x, y=o.y, W=o.w*24, H=o.h*24, F=(ux,uy,uw,uh,c)=>B(x,y,ux,uy,uw,uh,c);
      if(k==='chair') chair(x,y,o.dir,o.fabric,false);
      else if(k==='table'){ A(sh,()=>F(4,5,W-4,H-4,PAL.n0)); F(1,2,W-2,H-5,P('w1')); F(2,3,W-4,H-10,P('w4')); F(2,H-7,W-4,3,P('w3')); if(fine){ F(2,3,W-4,1,P('w5')); F(5,6,W-10,1,P('w5')); F(5,H-11,W-10,1,P('w3')); } F(W/2-3,H/2-4,6,4,P('n2')); if(o.puck) F(W/2-1,H/2-3,2,2,TOK.meeting); if(o.extra===1) F(W/2+7,H/2-6,7,6,P('n6')); if(o.extra===2){ F(W/2-13,H/2-5,3,5,P('g3')); F(W/2-9,H/2-2,3,3,P('g4')); } }
      else if(k==='sofa'||k==='armchair'){ const [c,dk,lt]=fb(o.fabric); A(sh,()=>F(3,6,W-2,17,PAL.n0)); F(1,2,W-2,19,dk); F(2,3,W-4,6,c); F(2,3,W-4,1,lt); F(4,9,W-8,10,lt); F(4,17,W-8,2,c); if(fine) for(let i=1;i<o.w;i++) F(i*24-1,9,1,10,dk); F(1,7,3,14,c); F(W-4,7,3,14,c); if(o.accent) F(W-11,10,5,5,P(o.accent)); }
      else if(k==='plant'){ A(sh,()=>F(9,17,10,5,PAL.n0)); const pot=o.kind==='snake'?'n6':(o.pot?'n7':'k3'); if(o.kind==='snake'){ F(4,13,16,8,P('n4')); F(5,14,14,6,P('n6')); [5,9,13,16].forEach((i,n)=>{ F(i,3+(n%2)*3,3,11-(n%2)*3,P(n%2?'p2':'p3')); F(i,3+(n%2)*3,1,10-(n%2)*3,P('p4')); }); }
        else { F(8,14,8,8,P(o.pot?'n5':'k1')); F(9,14,6,7,P(pot)); const t=o.kind==='fig'?-3:0; F(5,3+t,14,12,P('p1')); F(3,6+t,18,7,P('p1')); F(6,4+t,12,10,P('p2')); F(4,7+t,16,5,P('p2')); F(7,4+t,6,5,P('p3')); F(14,8+t,4,3,P('p3')); F(8,5+t,2,2,P('p4')); } }
      else if(k==='kitchen'){ A(sh,()=>F(3,5,W-2,18,PAL.n0)); F(1,2,W-2,19,P('w1')); F(2,3,W-4,10,P('w4')); F(2,3,W-4,1,P('w5')); F(2,13,W-4,7,P('n8')); if(fine) for(let i=14;i<W-4;i+=14) F(i,13,1,7,P('n6')); F(6,5,13,6,P('n4')); F(7,6,11,4,P('n6')); F(29,0,12,11,P('n1')); F(30,1,10,9,P('n3')); F(37,2,2,2,P('y3')); F(48,5,4,4,P('n8')); F(54,5,4,4,P('c3')); F(60,5,4,4,P('g3')); }
      else if(k==='fridge'){ A(sh,()=>F(5,4,18,19,PAL.n0)); F(3,1,18,20,P('n4')); F(4,2,16,18,P('n7')); F(4,9,16,1,P('n5')); F(17,4,1,4,P('n5')); F(6,4,2,2,P('c2')); }
      else if(k==='bar'){ A(sh,()=>F(7,8,14,12,PAL.n0)); F(5,5,14,12,P('n5')); F(6,6,12,10,P('n8')); F(9,9,3,3,P('n4')); }
      else if(k==='stool'){ F(7,8,10,10,P('w1')); F(8,9,8,8,P('w4')); }
      else if(k==='shelf'){ A(sh,()=>F(3,4,W-2,19,PAL.n0)); F(1,1,W-2,20,P('w1')); F(2,2,W-4,18,P('w2')); const cs=['n6','k3','w5','p2','g1','c2']; for(let r=0;r<2;r++){ let i=4; while(i<W-7){ const h=hash(x*7+i,o.seed+r), bw=2+h%2; if(h%5) F(i,4+r*8+(h>>3)%2,bw,6-(h>>3)%2,P(cs[(h>>5)%6])); i+=bw+1; } F(2,10+r*8,W-4,1,P('w3')); } }
      else if(k==='reception'){ A(sh,()=>F(3,6,W-2,17,PAL.n0)); F(1,3,W-2,18,P('w1')); F(2,4,W-4,8,P('w4')); F(2,4,W-4,1,P('w5')); F(2,12,W-4,8,P('w3')); F(20,1,12,7,P('n2')); F(21,2,10,5,P('n5')); F(52,5,4,4,P('y3')); }
      else if(k==='ctable'){ A(sh,()=>F(5,8,W-6,13,PAL.n0)); F(3,5,W-6,14,P('w1')); F(4,6,W-8,10,P('w4')); F(4,6,W-8,1,P('w5')); F(4,16,W-8,2,P('w3')); F(10,8,8,5,P('n8')); F(W-17,8,5,5,P('n6')); }
      else if(k==='tv'){ F(3,1,W-6,9,P('n1')); F(4,2,W-8,7,P(ZI.media.occupied?'y5':'n3')); F(W/2-5,10,10,2,P('n2')); }
      else if(k==='speaker'){ F(8,2,8,12,P('n1')); F(10,4,4,3,P('n3')); F(10,9,4,4,P('n3')); }
      else if(k==='lamp'){ A(sh,()=>F(9,18,8,4,PAL.n0)); F(11,10,2,10,P('y2')); F(8,19,8,2,P('y1')); F(7,2,10,9,P('y1')); F(8,3,8,7,eve||lit?PAL.y5:P('s2')); F(8,8,8,2,PAL.y4); } });
    /* desks: quiet ones are still desks; the lit ones are the brightest, warmest things on the plan */
    DESKS.forEach(d=>{ const on=d.stage>=2, x=d.x, y=d.y, C=on?DAYP:Q, F=(ux,uy,uw,uh,c)=>B(x,y,ux,uy,uw,uh,c);
      if(!on) chair(x+1,y+1,'up',d.bay.hue,true,-9);
      A(on?sh:sh*0.6,()=>F(3,8,70,17,PAL.n0));
      F(1,5,70,17,on?(eve?PAL.n0:DAYP('n1')):Q('w1')); F(2,6,68,11,on?mixHex(DAYP('w5'),PAL.y5,0.55):mixHex(Q('w4'),Q('n6'),0.35)); F(2,17,68,4,on?DAYP('w4'):mixHex(Q('w3'),Q('n5'),0.35)); if(fine&&on){ F(2,6,68,1,PAL.y5); }
      if(fine){ F(46,12,12,3,C('n7')); F(60,12,3,3,C('n6')); }
      if(d.stage>=1){ F(5,7,9,9,PAL.y4); F(7,9,5,5,PAL.y5); F(4,9,1,5,PAL.y4); F(14,9,1,5,PAL.y4); } else { F(7,9,5,5,Q('y1')); F(8,10,3,3,Q('s2')); }
      if(on){ const sc=deskScreen(d); F(21,1,30,14,eve?PAL.n0:DAYP('n1')); F(22,2,28,12,sc==='lit'?PAL.y5:DAYP('n4')); if(sc==='lit'){ if(fine){ F(25,5,12,1,PAL.y4); F(25,8,18,1,PAL.y4); F(25,11,9,1,PAL.y4); } } else { F(32,6,8,4,PAL.y5); } F(33,15,6,2,DAYP('n2')); }
      else { F(23,3,26,11,Q('n2')); F(24,4,24,9,Q('n3')); F(33,14,6,2,Q('n2')); }
      const p=d.owner&&PI[d.owner]; if(on&&!(p&&p.visible&&p.seat===d)) chair(x+1,y+1,'up',d.bay.hue,false,-2); else if(on) chair(x+1,y+1,'up',d.bay.hue,false,2); });
    /* vertical walls: caps */
    for(let x=1;x<MW;x++)for(let y=1;y<MH-1;y++){ const a=zoneAt(x-1,y), b=zoneAt(x,y); if(a===b) continue; if(DOORS.has('v'+x+','+y)){ B(x,y,-2,0,4,24,P('w3')); B(x,y,-2,0,1,24,P('w5')); B(x,y,-2,-4,4,4,P('n3')); continue; }
      const outer=a===-1||b===-1, glass=(x===49||x===1)&&y>=19&&y<=22;
      if(glass){ B(x,y,-2,-4,4,24,P('n3')); B(x,y,-1,-4,2,24,eve?P('g1'):P('g3')); B(x,y,-2,-4,4,1,P('n3')); B(x,y,-2,8,4,1,P('n3')); }
      else if(outer){ B(x,y,-3,-4,6,24,P('k4')); B(x,y,-3,-4,1,24,P('k5')); B(x,y,2,-4,1,24,P('k2')); }
      else { B(x,y,-2,-4,4,24,P('n8')); B(x,y,1,-4,1,24,P('n6')); if(b!==-1) A(sh*0.6,()=>B(x,y,2,3,2,24,PAL.n0)); } }
    /* booking: the building answers. Not free: the quiet palette as a veil; taken: hatched as well */
    if(bk){ const veil=(z,al,c)=>A(al,()=>R(z.x,z.y,z.w,z.h,c)); ZONES.forEach(z=>{ const st=bk.status[z.id]; if(eve){ if(st==='free') veil(z,0.16,PAL.y5); else veil(z,st==='taken'?0.5:0.3,PAL.n0); } else if(st!=='free') veil(z,0.5,PAL.n5); }); }
    if(!lit) A(eve?0.45:0.62,()=>R(0,0,MW,26.2,PAL.n1));
  }
  if(bk) ZONES.forEach(z=>{ if(bk.status[z.id]!=='taken') return; const a=RX(z.x),b=RY(z.y),w=RX(z.x+z.w)-a,h=RY(z.y+z.h)-b; ctx.save(); ctx.beginPath(); ctx.rect(a,b,w,h); ctx.clip(); ctx.fillStyle=plan?'#8a8a8a':(eve?P('n5'):Q('n3'));
      for(let k=-h;k<w;k+=8*u){ for(let j=0;j<h;j+=u){ ctx.fillRect(a+k+j,b+h-j-u,u,u); } } ctx.restore(); });
  const brRect=(a,b,w,h,col,key,th)=>{ const L=7*u; [[a,b,1,1],[a+w,b,-1,1],[a,b+h,1,-1],[a+w,b+h,-1,-1]].forEach(([x,y,sx,sy])=>{ const dr=(c,g)=>{ ctx.fillStyle=c; const x0=sx>0?x:x-L,y0=sy>0?y:y-L,tx=sx>0?x:x-th,ty=sy>0?y:y-th; ctx.fillRect(x0-g,ty-g,L+2*g,th+2*g); ctx.fillRect(tx-g,y0-g,th+2*g,L+2*g); }; dr(key,u); dr(col,0); }); };
  const zr=z=>[RX(z.x)+4*u,RY(z.y)+Math.round(10*U)+2*u,RX(z.x+z.w)-RX(z.x)-8*u,RY(z.y+z.h)-RY(z.y)-Math.round(10*U)-7*u];
  if(bk){ ZONES.forEach(z=>{ const [a,b,w,h]=zr(z);
      if(plan&&bk.status[z.id]==='free'){ ctx.fillStyle='#fff'; ctx.fillRect(a,b,w,2*u); ctx.fillRect(a,b+h-2*u,w,2*u); ctx.fillRect(a,b,2*u,h); ctx.fillRect(a+w-2*u,b,2*u,h); }
      if(bk.sel===z.id) brRect(a,b,w,h,TOK.signal,TOK.signalKey,2*u); else if(bk.hover===z.id) brRect(a,b,w,h,plan?'#fff':P('n3'),TOK.signalKey,u); }); }
  if(S.sel&&S.sel.room&&!bk){ const [a,b,w,h]=zr(S.sel.room); brRect(a,b,w,h,TOK.signal,TOK.signalKey,2*u); }
  const outl=c=>{ let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9; c.ids.forEach(id=>{ const p=PI[id]; x0=Math.min(x0,p.px/T); y0=Math.min(y0,p.py/T); x1=Math.max(x1,p.px/T+1); y1=Math.max(y1,p.py/T+1); });
    const a=RX(x0)-5*u,b=RY(y0)-9*u,w=RX(x1)-RX(x0)+10*u,h=RY(y1)-RY(y0)+13*u, col=c.meeting?TOK.meeting:(c.own?TOK.signal:TOK.other); ctx.fillStyle=TOK.signalKey; if(c.own){ ctx.fillRect(a-u,b-u,w+2*u,4*u); ctx.fillRect(a-u,b+h-3*u,w+2*u,4*u); ctx.fillRect(a-u,b-u,4*u,h+2*u); ctx.fillRect(a+w-3*u,b-u,4*u,h+2*u); }
    ctx.fillStyle=col; ctx.fillRect(a,b,w,2*u); ctx.fillRect(a,b+h-2*u,w,2*u); ctx.fillRect(a,b,2*u,h); ctx.fillRect(a+w-2*u,b,2*u,h); };
  if(!bk){ if(S.conv) outl(S.conv); S.others&&S.others.forEach(outl); }
  /* pawns: the saturated things. 11 x 14 cells, ink outline, light keyline; away: outline only; you: the teal ring */
  const small=ts<11*u, G=small?PAWN_S:PAWN, pw=G[0].length, ph=G.length, pp=small?u:Math.max(1,Math.round(ts/24));
  const ps=PEOPLE.filter(p=>p.visible).sort((a,b)=>a.py-b.py);
  ps.forEach(p=>{ const cx=RX(p.px/T+0.5), by=p.seat?RY(p.py/T)+Math.round(16*U):RY(p.py/T+0.5)+Math.round(ph*pp*0.45), x=cx-Math.round(pw*pp/2), y=by-ph*pp;
    p.ov=[cx/u,y/u,by/u];
    if(p.self){ const r=ellipseRingCached(pp); ctx.drawImage(r,cx-(r.width>>1),by-(r.height>>1)-pp); }
    const away=p.status==='away', sk=evP(SKIN[p.o.skin][0]), hr=evP(HAIR[p.o.hairColor][1]), tp=evP(TOPS[p.o.top][1]), tl=mixHex(tp,'#ffffff',0.25), pt=evP(BOTTOMS[p.o.bottom][1]), ink=plan?'#ffffff':(eve?PAL.n0:PAL.n1), key=plan?'#000':(eve?mixHex(PAL.n0,PAL.y5,0.35):PAL.n8);
    ctx.fillStyle=key; G.forEach((row,j)=>{ for(let i=0;i<pw;i++) if(row[i]==='o') ctx.fillRect(x+i*pp-pp,y+j*pp-pp,3*pp,3*pp); });
    if(away){ ctx.fillStyle=plan?'#000':(eve?P('n6'):PAL.n7); G.forEach((row,j)=>{ for(let i=0;i<pw;i++) if(row[i]!=='.') ctx.fillRect(x+i*pp,y+j*pp,pp,pp); }); }
    G.forEach((row,j)=>{ for(let i=0;i<pw;i++){ const ch=row[i]; if(ch==='.') continue; if(away&&ch!=='o') continue; ctx.fillStyle=ch==='o'?ink:ch==='s'?sk:ch==='h'?hr:ch==='e'?ink:ch==='l'?tl:ch==='p'?pt:tp; ctx.fillRect(x+i*pp,y+j*pp,pp,pp); } });
    const mk=p.headset?'camera':(p.status==='dnd'?'dnd':(p.hand?'hand':null));
    if(mk){ const m=small?Math.max(1,u>>1):u, mx=cx+Math.round(pw*pp/2)+m,my=y-4*m; ctx.fillStyle=TOK.markKey; ctx.fillRect(mx,my,14*m,14*m); ctx.fillStyle=TOK.markBlank; ctx.fillRect(mx+2*m,my+2*m,10*m,10*m); ctx.fillStyle=mk==='camera'?TOK.pmeeting:(mk==='dnd'?TOK.dnd:TOK.markKey); MARKS[mk].forEach((r,j)=>{ for(let i=0;i<5;i++) if(r[i]==='#') ctx.fillRect(mx+2*m+i*2*m,my+2*m+j*2*m,2*m,2*m); }); }
  });
  const hb=[]; if(S.hover) hb.push(S.hover); if(S.sel&&!S.sel.room) hb.push(S.sel); if(S.pile) ps.forEach(p=>hb.push({p}));
  hb.forEach(h=>{ if(h.p&&h.p.ov){ const [x,y,b]=h.p.ov; brRect(Math.round(x*u)-Math.round(pw*pp/2)-3*u,Math.round(y*u)-3*u,pw*pp+6*u,Math.round((b-y)*u)+6*u,TOK.signal,TOK.signalKey,2*u); } else if(h.desk){ const d=h.desk; brRect(RX(d.x)-2*u,RY(d.y)-2*u,RX(d.x+3)-RX(d.x)+4*u,RY(d.y+2)-RY(d.y)+2*u,TOK.signal,TOK.signalKey,2*u); } });
}
const evP=h=> THEME==='evening'? evePeople(h) : h;
const ringCache={}; function ellipseRingCached(u){ const k=THEME+u+TOK.signal; if(!ringCache[k]){ const b=ellipseRing(17,8,2,TOK.signal,TOK.signalKey), c=cv(b.width*u,b.height*u), x=c.getContext('2d'); x.imageSmoothingEnabled=false; x.drawImage(b,0,0,c.width,c.height); ringCache[k]=c; } return ringCache[k]; }

/* ----- frame ----- */
function resize(){ view.w=tab.clientWidth; view.h=tab.clientHeight; view.d=Math.max(1,Math.min(3,window.devicePixelRatio||1)); if(view.w<640) view.d=Math.min(view.d,2);
  canvas.width=Math.round(view.w*view.d); canvas.height=Math.round(view.h*view.d); canvas.style.width=view.w+'px'; canvas.style.height=view.h+'px'; cam.nearZ=restZ(64); mark(); }
function render(){
  const d=view.d, c=clear(), z=cam.z; ctx.imageSmoothingEnabled=false;
  if(isOver()){ const ts=z*d; drawOverview(ts,Math.round(c.cx*d-cam.cx/T*ts),Math.round(c.cy*d-cam.cy/T*ts),Math.round(d)); }
  else { compose(); const k=z*d/32, ox=Math.round(c.cx*d-cam.cx*k), oy=Math.round(c.cy*d-cam.cy*k); ctx.fillStyle=TOK.ground; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.drawImage(ART,ox,oy,Math.round(ART.width*k),Math.round(ART.height*k)); }
  layoutOverlay();
}
let lastT=0, clockAcc=0;
function tick(t){
  const dt=Math.min(64,t-lastT||16); lastT=t;
  if(!S.frozen){ clockAcc+=dt; if(clockAcc>=250){ clockAcc-=250; S.clock++; worldBeat(); mark(); } stepPeople(dt); }
  // insets ease with the pane (chrome), in whole device pixels
  ['inR','inB'].forEach(k=>{ const tg=view[k+'t']; if(view[k]!==tg){ const s=S.reduced?1:Math.min(1,dt/70); let v=view[k]+(tg-view[k])*s; if(Math.abs(tg-v)<0.6) v=tg; view[k]=v; if(cam.mode==='over'&&!cam.anim) cam.z=fitZ(); applyInsets(); mark(); } });
  if(cam.anim){ const a=cam.anim, u=Math.min(1,(t-a.t0)/a.dur), e=ease(u); const lz=Math.exp(Math.log(a.f.z)+(Math.log(a.to.z)-Math.log(a.f.z))*e), zf=(lz-a.f.z)/((a.to.z-a.f.z)||1);
    const m=a.to.z===a.f.z?e:zf; cam.z=lz; cam.cx=a.f.cx+(a.to.cx-a.f.cx)*(a.to.z>a.f.z?(1-(1-e)*(a.f.z/lz)):m); cam.cy=a.f.cy+(a.to.cy-a.f.cy)*(a.to.z>a.f.z?(1-(1-e)*(a.f.z/lz)):m);
    if(u>=1){ Object.assign(cam,a.to); cam.anim=null; a.then&&a.then(); } mark(); }
  else if(cam.mode==='near'&&!S.camHold){ const tx=SELF.px+16, ty=SELF.py+12; if(cam.cx!==tx||cam.cy!==ty){ cam.cx=tx; cam.cy=ty; mark(); } }
  if(dirty){ dirty=false; render(); }
  requestAnimationFrame(tick);
}

/* ----- walking: 140 ms per tile, stepped frames, path dots that disappear as you pass ----- */
function stepPeople(dt){
  PEOPLE.forEach(p=>{ const w=p.walk; if(!w) return; w.t+=dt/140; mark();
    while(w.t>=1&&w.path.length){ w.t-=1; w.n++; const [x,y]=w.path.shift(); p.tx=x; p.ty=y; if(p.self){ S.path=S.path.filter(q=>!(q[0]===x&&q[1]===y)); onSelfStep(); } }
    if(!w.path.length){ p.px=p.tx*T; p.py=p.ty*T; p.walk=null; if(p.self){ S.target=null; S.path=[]; } w.done&&w.done(); if(p.self) onSelfStop(); return; }
    const [nx,ny]=w.path[0]; p.dir= nx>p.tx?'e': nx<p.tx?'w': ny>p.ty?'s':'n'; p.px=Math.round((p.tx+(nx-p.tx)*w.t)*T); p.py=Math.round((p.ty+(ny-p.ty)*w.t)*T); });
}
function walkTo(p,x,y,done){ if(p.seat){ p.seat=null; p.dir='s'; } const path=findPath(p.tx,p.ty,x,y); if(!path||!path.length) return false; p.walk={path,t:p.walk?p.walk.t:0,n:0,done}; if(p.self){ S.path=path.slice(0,-1); S.target=[x,y]; } mark(); return true; }

/* ----- screen-space labels: tags 20 px, room and desk labels; they never scale with the map (6.9, 5.6) ----- */
const tagEls=new Map(), roomEls=new Map(), deskEls=new Map(), bayEls=new Map();
const markSvg=(k,cls='')=>`<svg class="vo-mark ${cls}" viewBox="0 0 5 5"><use href="#p-${k}"/></svg>`;
function buildOverlay(){
  overlay.innerHTML='';
  PEOPLE.forEach(p=>{ const e=document.createElement('span'); e.className='vo-nametag ov'+(p.self?' self':''); tagEls.set(p.id,e); overlay.appendChild(e); });
  ZONES.forEach(z=>{ if(!z.room&&z.id!=='lobby') return; const e=document.createElement('button'); e.className='roomlabel ov'; e.tabIndex=-1; e.dataset.room=z.id; roomEls.set(z.id,e); overlay.appendChild(e); e.addEventListener('click',ev=>{ ev.stopPropagation(); if(S.book) pickRoom(z.id); else openRoom(z.id); }); });
  DESKS.forEach(d=>{ const e=document.createElement('span'); e.className='vo-maplabel desk ov'; e.innerHTML=`<span>${d.label}</span>`; deskEls.set(d.id,e); overlay.appendChild(e); });
  BAYS.forEach(b=>{ const e=document.createElement('span'); e.className='baylabel ov'; e.textContent=b.name; bayEls.set(b.id,e); overlay.appendChild(e); });
  refreshTags();
}
function refreshTags(){ PEOPLE.forEach(p=>{ const e=tagEls.get(p.id); const st=p.status==='dnd'?'dnd':p.status==='away'?'away':'available';
  const inner=`<span class="b px"><span>${markSvg(st,p.self?'':st)}${p.name}${p.self?' (du)':''}${p.headset?markSvg('meeting','cam'):''}${p.hand?'<svg class="vo-mark" viewBox="0 0 5 5"><use href="#p-hand"/></svg>':''}</span></span>`;
  e.innerHTML=p.self?`<span class="k">${inner}</span>`:inner; });
  ZONES.forEach(z=>{ const e=roomEls.get(z.id); if(!e) return; const st=z.room?roomState(z):{s:'free'}; let mk='', word='', second='';
    const bks=S.book&&S.book.status[z.id];
    if(S.book){ if(bks==='taken') word=`<i class="w">bis ${fmtT(S.book.until[z.id])}</i>`; else if(bks==='free') word='<i class="w">frei</i>'; }
    else { if(st.s==='booked'){ mk=`<svg class="vo-mark lg meeting" viewBox="0 0 7 7"><use href="#m-calendar"/></svg>`; word=`<i class="w">${st.w}</i>`; const b=(SCHED[z.id]||[]).find(b=>b[0]<=NOW&&NOW<b[1]); if(b) second=`<span class="vo-maplabel booking nearonly"><span>${b[2]} bis ${fmtT(b[1])}</span></span>`; }
      else if(st.s==='soon'){ mk=`<svg class="vo-mark lg soon" viewBox="0 0 7 7"><use href="#m-calendar"/></svg>`; word=`<i class="w">${st.w}</i>`; }
      else if(st.s==='live'){ mk=`<svg class="vo-mark lg meeting" viewBox="0 0 7 7"><use href="#m-camera"/></svg>`; word='<i class="w">live</i>'; }
      else if(st.s==='locked'){ mk=`<svg class="vo-mark lg lockm" viewBox="0 0 7 7"><use href="#m-lock"/></svg>`; }
      else if(z.asked){ word='<i class="w">angefragt</i>'; } }
    const house=z.real?`<svg class="vo-mark lg house" viewBox="0 0 7 7"><use href="#m-house"/></svg>`:'';
    e.innerHTML=`<span class="vo-maplabel${S.book&&!bks?' mutedl':''}"><span>${z.name}${house}${mk}${word}</span></span>${second}`; e.dataset.state=st.s; });
}
function layoutOverlay(){
  const z=cam.z, over=isOver(), d=view.d, snap=v=>Math.round(v*d)/d;
  const conv=S.conv?S.conv.ids:[], placed=[];
  PEOPLE.forEach(p=>{ const e=tagEls.get(p.id); let show=p.visible&&!S.unlit;
    if(show&&over) show=p.self||conv.includes(p.id)||(S.hover&&S.hover.p===p)||(S.sel&&S.sel.p===p)||S.pile;
    if(show&&!over&&z<48) show=p.self||conv.includes(p.id)||(S.hover&&S.hover.p===p)||(S.sel&&S.sel.p===p)||(Math.abs(p.tx-SELF.tx)+Math.abs(p.ty-SELF.ty)<=7);
    if(S.book) show=false;
    if(!show){ e.style.display='none'; return; } e.style.display='';
    let sx,sy; if(over&&p.ov){ sx=p.ov[0]; sy=p.ov[1]-4; } else { [sx,sy]=toScreen(p.px+16,p.py+(p.seat?-11:0)-(p.status==='dnd'?9:1)); sy-=2; }
    placed.push({e,sx,sy,w:e.offsetWidth,self:p.self}); });
  placed.sort((a,b)=>a.sx-b.sx); for(let i=1;i<placed.length;i++){ const a=placed[i-1], b=placed[i]; if(Math.abs(a.sy-b.sy)<22){ const ov=(a.sx+a.w/2+3)-(b.sx-b.w/2); if(ov>0){ a.sx-=ov/2; b.sx+=ov/2; } } }
  placed.forEach(t=>{ t.e.style.transform=`translate(${snap(t.sx)}px,${snap(t.sy)}px) translate(-50%,-100%)`; });
  ZONES.forEach(zn=>{ const e=roomEls.get(zn.id); if(!e) return; let sx,sy;
    const pw=zn.w*z; if((zn.id==='lobby'&&!over)||S.unlit&&false){ }
    if(over||!zn.plate){ [sx,sy]=toScreen(zn.x*T,zn.y*T); sx+=6; sy+=Math.round(z*10/24)+3; } else { [sx,sy]=toScreen(zn.plate.x,zn.plate.y+4); sy-=11; }
    e.classList.toggle('compact',over&&(zn.w<10||pw<170)); e.classList.toggle('over',over); e.classList.remove('tight'); e.style.display=''; let ok=!over||(S.book&&S.book.sel===zn.id)||e.firstChild.offsetWidth+8<=pw; if(!ok){ e.classList.add('tight'); ok=e.firstChild.offsetWidth+8<=pw; }
    e.style.display=(ok&&!(zn.id==='lobby'&&!over))?'':'none';
    e.style.transform=`translate(${snap(sx)}px,${snap(sy)}px)`; });
  DESKS.forEach(dk=>{ const e=deskEls.get(dk.id); const absent=dk.stage<2; let show=absent&&!S.unlit&&!S.book&&((z>=64)||(S.hover&&S.hover.desk===dk)||(S.sel&&S.sel.desk===dk)); if(dk.label==='Frei'&&!S.freeDesks&&!(S.hover&&S.hover.desk===dk)) show=show&&z>=64;
    if(!show){ e.style.display='none'; return; } e.style.display=''; const [sx,sy]=over?toScreen(dk.x*T+48,dk.y*T+T+6):toScreen(dk.x*T+48,dk.y*T+23); e.style.transform=`translate(${snap(sx)}px,${snap(sy)}px) translate(-50%,-50%)`; });
  BAYS.forEach(b=>{ const e=bayEls.get(b.id); const [sx,sy]=over?toScreen(b.x*T,2*T+7):toScreen(b.x*T+26,2*T+9); e.style.display=(S.unlit&&false)||(over&&11*z<90)?'none':''; e.classList.toggle('over',over); e.style.transform=`translate(${snap(sx+(over?8:0))}px,${snap(sy)}px)`; });
  positionAnchored();
}
