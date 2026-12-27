/* ---------- The office: a faithful simplification of maps/uniaya.layout.json (same rooms, bays and names) ---------- */
const MW=50, MH=27;
const ZONES=[
  {id:'hall',name:'Team hall',x:1,y:1,w:37,h:12,floor:'planks',face:'n6'},
  {id:'media',name:'Media room',x:38,y:1,w:11,h:6,floor:'cviolet',face:'violet',room:1,book:1},
  {id:'loop',name:'The Loop',x:38,y:7,w:5,h:6,floor:'n7',face:'loop',room:1},
  {id:'huddle',name:'Data Huddle',x:43,y:7,w:6,h:6,floor:'n7',face:'screens',room:1},
  {id:'street',name:'Street',x:1,y:13,w:48,h:4,floor:'concrete',face:'n6'},
  {id:'lobby',name:'Lobby',x:1,y:17,w:7,h:8,floor:'terrazzo',face:'wainscot'},
  {id:'blue',name:'Blue Room',x:8,y:17,w:6,h:8,floor:'bay1',face:'petrol',room:1,book:1,accent:'g1'},
  {id:'green',name:'Green Room',x:14,y:17,w:6,h:8,floor:'cgreen',face:'green',room:1,book:1,accent:'p2'},
  {id:'board',name:'Boardroom',x:20,y:17,w:10,h:8,floor:'herring',face:'oakpanel',room:1,book:1,accent:'g1'},
  {id:'library',name:'Green Library',x:30,y:17,w:7,h:8,floor:'cgreen',face:'deepgreen',room:1,book:1,accent:'p2'},
  {id:'hh',name:'Konferenzraum Nord',x:37,y:17,w:12,h:8,floor:'planks',face:'clinker',room:1,book:1,real:1,accent:'k3'}
];
const ZI={}; ZONES.forEach((z,i)=>{ z.i=i; ZI[z.id]=z; });
const BAYS=[{id:'garnet',name:'Garnet',x:2,floor:'bay1',hue:'g1'},{id:'opal',name:'Opal',x:14,floor:'bay2',hue:'r1'},{id:'lapis',name:'Lapis',x:26,floor:'bay4',hue:'y1'}];
const zg=[]; for(let y=0;y<MH;y++){ zg.push(new Int8Array(MW).fill(-1)); }
ZONES.forEach(z=>{ for(let y=z.y;y<z.y+z.h;y++)for(let x=z.x;x<z.x+z.w;x++) zg[y][x]=z.i; });
const DOORS=new Set(['h13,13','h25,13','h37,13','h40,13','h45,13','h4,17','h10,17','h16,17','h24,17','h33,17','h40,17','h4,25','v38,3']);
const BRASS='h40,17';
const zoneAt=(x,y)=> (x<0||y<0||x>=MW||y>=MH)?-1:zg[y][x];
const hWall=(x,y)=> zoneAt(x,y-1)!==zoneAt(x,y) && !DOORS.has('h'+x+','+y);
const vWall=(x,y)=> zoneAt(x-1,y)!==zoneAt(x,y) && !DOORS.has('v'+x+','+y);

/* people: invented names only */
const mk=(id,name,full,o)=>Object.assign({id,name,full,dir:'s',frame:0,status:'available',present:false,visible:false,headset:false},o);
const PEOPLE=[
  mk('ada','Ada','Ada Petersen',{self:true,role:'Verwaltung',o:{skin:0,hairColor:2,hair:1,top:5,bottom:0,shoes:1}}),
  mk('bo','Bo','Bo Lindner',{note:'Sprint-Review vorbereiten',o:{skin:2,hairColor:0,hair:0,top:3,bottom:1,shoes:0,beard:1}}),
  mk('mika','Mika','Mika Sörensen',{status:'dnd',o:{skin:1,hairColor:9,hair:2,top:10,bottom:0,shoes:2,glasses:1}}),
  mk('smilla','Smilla','Smilla Ahrens',{status:'away',o:{skin:0,hairColor:3,hair:1,top:9,bottom:4,shoes:1}}),
  mk('ole','Ole','Ole Dierks',{o:{skin:3,hairColor:0,hair:3,top:1,bottom:5,shoes:0}}),
  mk('jonte','Jonte','Jonte Clasen',{o:{skin:5,hairColor:0,hair:0,top:7,bottom:2,shoes:4,glasses:1}}),
  mk('fenja','Fenja','Fenja Hoyer',{o:{skin:1,hairColor:4,hair:2,top:4,bottom:0,shoes:0}}),
  mk('tjark','Tjark','Tjark Mommsen',{o:{skin:0,hairColor:5,hair:0,top:8,bottom:3,shoes:2,beard:1}})
];
PEOPLE.forEach(p=>p.o.id=p.id);
const PI={}; PEOPLE.forEach(p=>PI[p.id]=p);
const OWNERS=[['bo','fenja',0,0,0,'smilla',0],[0,'mika',0,'ole','tjark',0,0],[0,0,'jonte',0,'ada',0,0]];
const ABSENT=[['','','Enno Thode','Greta Kühl','Jarne Witt','','Lotta Brandis'],['Nele Harms','','Piet Jessen','','','Rieke Lüders','Svea Thomsen'],['Thore Behn','Wiebke Olsen','','Yara Demir','','Hauke Lorenzen','']];
const DESKS=[];
BAYS.forEach((b,bi)=>{ [[0,3],[4,3],[8,3],[0,6],[4,6],[8,6],[4,9]].forEach(([dx,y],i)=>{
  const d={id:b.id+i,bay:b,x:b.x+dx,y,i,owner:OWNERS[bi][i]||null,label:ABSENT[bi][i]||'',stage:0,top:['','','white','','lino','',''][(i+bi*2)%7],prop:(i*3+bi)%4};
  if(d.owner){ PI[d.owner].desk=d; d.label=PI[d.owner].full; } if(!d.owner&&!d.label) d.label='Frei';
  DESKS.push(d); }); });

/* furniture. k: kind, x,y: tile of the footprint's top-left, w,h: footprint; dx,dy: sprite offset from the footprint's bottom-left */
const OBJ=[];
const put=(k,x,y,w=1,h=1,o={})=>{ OBJ.push(Object.assign({k,x,y,w,h},o)); };
BAYS.forEach((b,i)=>{ put('plant',b.x,9,1,1,{kind:'monstera',pot:i%2}); put('plant',b.x+10,9,1,1,{kind:'fig',pot:(i+1)%2}); });
put('plant',13,1,1,1,{kind:'snake'}); put('plant',25,1,1,1,{kind:'snake'}); put('plant',1,1,1,1,{kind:'fig',pot:0}); put('plant',37,12,1,1,{kind:'monstera',pot:1});
// media room
put('tv',42,1,2,1); put('sofa',41,4,3,1,{fabric:'v1',back:1}); put('plant',48,1,1,1,{kind:'fig',pot:1}); put('speaker',40,1); put('speaker',45,1); put('armchair',39,4,1,1,{fabric:'v1'}); put('armchair',45,4,1,1,{fabric:'v1'});
// the loop, data huddle
put('armchair',39,9,1,1,{fabric:'n4',accent:'c2'}); put('armchair',41,9,1,1,{fabric:'n4'}); put('plant',38,7,1,1,{kind:'monstera',pot:1});
put('table',45,9,2,1,{puck:0}); put('chair',45,8,1,1,{dir:'down',fabric:'n3'}); put('chair',46,8,1,1,{dir:'down',fabric:'n3'}); put('chair',45,10,1,1,{dir:'up',fabric:'n3'}); put('chair',46,10,1,1,{dir:'up',fabric:'n3'});
// street: kitchen, bar, lounge
put('kitchen',15,13,3,1); put('fridge',18,13); put('bar',20,14); put('stool',19,14,1,1,{free:1}); put('stool',21,14,1,1,{free:1});
put('plant',27,13,1,1,{kind:'monstera',pot:0}); put('sofa',28,13,2,1,{fabric:'g1',accent:'y3'}); put('lamp',30,13,1,1,{lit:1}); put('ctable',28,15,2,1); put('plant',33,13,1,1,{kind:'snake'}); put('plant',47,13,1,1,{kind:'fig',pot:0});
put('sofa',6,13,2,1,{fabric:'n4',accent:'c2'}); put('plant',9,13,1,1,{kind:'fig',pot:1});
// lobby
put('reception',2,19,3,1); put('sofa',5,22,2,1,{fabric:'n4',accent:'c2'}); put('plant',1,17,1,1,{kind:'fig',pot:0}); put('plant',7,17,1,1,{kind:'monstera',pot:1}); put('lamp',1,22,1,1,{lit:1});
// meeting rooms
function meeting(tx,ty,tw,fabric,o={}){ put('table',tx,ty,tw,2,o);
  for(let i=0;i<tw;i++){ put('chair',tx+i,ty-1,1,1,{dir:'down',fabric}); put('chair',tx+i,ty+2,1,1,{dir:'up',fabric}); }
  for(let j=0;j<2;j++){ put('chair',tx-1,ty+j,1,1,{dir:'right',fabric}); put('chair',tx+tw,ty+j,1,1,{dir:'left',fabric}); } }
meeting(10,20,2,'g1',{puck:0,extra:1}); put('plant',13,18,1,1,{kind:'monstera',pot:1});
meeting(16,20,2,'p2',{puck:0,extra:2}); put('plant',14,18,1,1,{kind:'fig',pot:0}); put('plant',19,18,1,1,{kind:'monstera',pot:0});
meeting(22,20,6,'g1',{puck:1,extra:1}); put('plant',20,18,1,1,{kind:'fig',pot:1}); put('plant',29,18,1,1,{kind:'fig',pot:1});
put('shelf',30,17,2,1,{seed:1}); put('shelf',35,17,2,1,{seed:4}); put('armchair',31,20,1,1,{fabric:'p2',accent:'y3'}); put('armchair',34,20,1,1,{fabric:'p2'}); put('ctable',32,22,2,1); put('lamp',36,20,1,1,{lit:1}); put('plant',30,22,1,1,{kind:'snake'});
meeting(40,20,6,'k3',{puck:0,extra:2}); put('plant',37,18,1,1,{kind:'monstera',pot:0}); put('plant',48,18,1,1,{kind:'fig',pot:0}); put('lamp',48,22,1,1,{lit:1});

const blocked=[]; for(let y=0;y<MH;y++) blocked.push(new Uint8Array(MW));
OBJ.forEach(o=>{ if(o.k==='chair'||o.free) return; for(let j=0;j<o.h;j++)for(let i=0;i<o.w;i++) blocked[o.y+j][o.x+i]=1; });
DESKS.forEach(d=>{ for(let i=0;i<3;i++) blocked[d.y][d.x+i]=1; });
OBJ.forEach(o=>{ if(o.k==='chair') blocked[o.y][o.x]=2; });
const walkable=(x,y)=> zoneAt(x,y)>=0 ? blocked[y][x]===0 : (x>=0&&y>=0&&x<MW&&y<MH&&(y===25||y===26)&&x>=2&&x<=6);
function canStep(x,y,nx,ny){ if(!walkable(nx,ny)) return false; if(nx!==x) return !vWall(Math.max(x,nx),y) || zoneAt(x,y)===zoneAt(nx,ny); return !(zoneAt(x,y)!==zoneAt(nx,ny) && !DOORS.has('h'+x+','+Math.max(y,ny))); }
function findPath(sx,sy,tx,ty){
  if(!walkable(tx,ty)) return null; const prev=new Map(), key=(x,y)=>y*MW+x, q=[[sx,sy]]; prev.set(key(sx,sy),-1);
  while(q.length){ const [x,y]=q.shift(); if(x===tx&&y===ty) break;
    for(const [dx,dy] of [[0,-1],[1,0],[0,1],[-1,0]]){ const nx=x+dx, ny=y+dy; if(nx<0||ny<0||nx>=MW||ny>=MH) continue; if(prev.has(key(nx,ny))||!canStep(x,y,nx,ny)) continue; prev.set(key(nx,ny),key(x,y)); q.push([nx,ny]); } }
  if(!prev.has(key(tx,ty))) return null; const out=[]; let k=key(tx,ty); while(k!==key(sx,sy)){ out.unshift([k%MW,(k/MW)|0]); k=prev.get(k); } return out;
}

/* room schedule of the day (hours as decimals) and the five plate states (02 3.7) */
const NOW=13+50/60;
const SCHED={ blue:[[9,10,'Daily'],[11.5,12.5,'Belegt']], green:[[14,15,'Sprint-Planung']], board:[[13,15,'Quartalsplanung'],[16,17,'Belegt']], library:[[10,11,'Belegt']], hh:[[8,9.5,'Belegt'],[16.5,18,'Kundentermin']], media:[[17,18,'Belegt']] };
const fmtT=h=>{ const m=Math.round(h*60); return String((m/60|0)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'); };
function roomState(z){ if(z.locked) return {s:'locked',w:'gesperrt'}; if(z.live) return {s:'live',w:'live'};
  const sc=SCHED[z.id]||[]; for(const b of sc){ if(b[0]<=NOW&&NOW<b[1]) return {s:'booked',w:'bis '+fmtT(b[1]),until:b[1]}; }
  for(const b of sc){ if(b[0]>NOW&&b[0]-NOW<=0.25) return {s:'soon',w:fmtT(b[0])}; } return {s:'free',w:'frei'}; }

/* ---------- baking: floor (with thresholds, rugs, shadows, light patches), horizontal walls, vertical caps ---------- */
const hash=(a,b)=>{ let h=(a*374761393+b*668265263)|0; h=(h^(h>>13))*1274126177|0; return (h^(h>>16))>>>0; };
let FLOOR,WALLH,WALLV,LIGHT;
function bake(){
  const plan=THEME==='plan'; const P=mkP(plan?'day':THEME);
  FLOOR=cv(MW*T,MH*T); WALLH=cv(MW*T,MH*T); WALLV=cv(MW*T,MH*T);
  const g=new G(FLOOR,P), gh=new G(WALLH,P), gv=new G(WALLV,P);
  if(plan){ g.r(0,0,MW*T,MH*T,'#000000'); }
  else {
    // canal, quay
    g.r(0,0,MW*T,MH*T,'!'+TOK.ground);
    for(let y=0;y<MH*T;y+=32)for(let x=0;x<MW*T;x+=48){ if(hash(x,y)%3===0) g.r(x+(hash(y,x)%30),y+10+(hash(x,y+1)%12),6,1,THEME==='evening'?'!#1e2a40':'g3'); }
    const q={x:0,y:0,w:MW*T,h:26*T};
    g.r(0,0,MW*T,26*T+6,'s1').r(0,26*T+6,MW*T,2,'n4').r(0,0,MW*T,26*T,'s2');
    for(let y=0;y<26*T;y+=8)for(let x=-((y/8)%2)*8;x<MW*T;x+=16){ g.r(x,y+7,16,1,'s1').r(x+15,y,1,8,'s1'); }
    ZONES.forEach(z=>floorOf(g,z.floor,z.x*T,z.y*T,z.w*T,z.h*T));
    BAYS.forEach(b=>{ const x=b.x*T,y=2*T,w=11*T,h=10*T; g.r(x,y,w,h,b.floor);
      const j='!'+mixHex(P(b.floor),P('n1'),0.05); for(let i=0;i<=11;i++) g.r(x+i*T,y,1,h,j); for(let i=0;i<=10;i++) g.r(x,y+i*T,w,1,j);
      g.r(x+6,y+4,w-12,2,b.hue).r(x+6,y+h-6,w-12,2,b.hue).r(x+4,y+6,2,h-12,b.hue).r(x+w-6,y+6,2,h-12,b.hue);
      g.grid(x+10,y+10,MOON[b.id],{o:'!'+mixHex(P(b.hue),P('n1'),0.35),m:b.hue}); });
    // rugs: flat, 1 px border in their shade, a second line 3 px inside
    const rug=(tx,ty,tw,th,base,edge,inset=6)=>{ const x=tx*T+inset,y=ty*T+inset,w=tw*T-2*inset,h=th*T-2*inset; g.r(x,y,w,h,edge).r(x+1,y+1,w-2,h-2,base).r(x+4,y+4,w-8,1,edge).r(x+4,y+h-5,w-8,1,edge).r(x+4,y+4,1,h-8,edge).r(x+w-5,y+4,1,h-8,edge); };
    rug(21,19,8,4,'rugB','n4'); rug(39,19,8,4,'rugH','k4'); rug(31,20,4,3,'n7','n6',2);
    const round=(cx,cy,r)=>{ for(let j=-r;j<=r;j++){ const hw=Math.round(Math.sqrt(r*r-j*j)); g.r(cx-hw,cy+j,hw*2,1,'n7'); }
      [r,r-8,r-16].forEach(rr=>{ for(let a=0;a<360;a+=1){ const X=Math.round(cx+Math.cos(a*Math.PI/180)*(rr-1)), Y=Math.round(cy+Math.sin(a*Math.PI/180)*(rr-1)); g.p(X,Y,'n6'); } }); };
    round(11*T,21*T,62); round(17*T,21*T,62); round(40.5*T,10*T,56); round(29*T,15*T+6,44);
    g.r(3.5*T,24*T+8,64,20,'w2').r(3.5*T+1,24*T+9,62,18,'w3'); for(let i=0;i<10;i++) g.r(3.5*T+4+i*6,24*T+9,1,18,'w2');     // coir mat
    g.r(40*T,2*T,6*T,3*T+16,'n6').r(40*T+1,2*T+1,6*T-2,3*T+14,'n7').r(40*T+4,2*T+4,6*T-8,1,'n6').r(40*T+4,5*T+11,6*T-8,1,'n6');
    // workroom-style brass discs in the lobby are not part of this cut; light patches under the north windows (6.2), Day only
    if(THEME==='day'){ for(let x=2;x<=36;x+=2){ for(let j=0;j<40;j++){ const off=(j*0.35)|0; g.a(x*T+2+off,T+j,28,1,'#ffffff',0.16); if(j>3&&j<37) g.a(x*T+6+off,T+j,20,1,'#fffbe8',0.22); } } }
  }
  // walls
  const faceDark={n6:'n4',petrol:'#1a3a50',green:'p1',oakpanel:'w1',deepgreen:'#143229',clinker:'k1',violet:'#261e63',loop:'n4',screens:'n1',wainscot:'n4',tiles:'n5'};
  for(let y=1;y<MH;y++)for(let x=0;x<MW;x++){
    const a=zoneAt(x,y-1), b=zoneAt(x,y); if(a===b) continue; const X=x*T, Y=y*T;
    const door=DOORS.has('h'+x+','+y);
    const outerN = a===-1, hgt = outerN?24:18, top=Y-hgt;
    let style = b===-1 ? 'clinker' : ZONES[b].face; if(outerN && ZONES[b].id==='hall') style='clinkerwin';
    if(b>=0 && ZONES[b].id==='street' && x>=15 && x<=21) style='tiles';
    if(door){
      if(!plan){ const br='h'+x+','+y===BRASS; g.r(X,Y-2,32,4,br?'y2':'w3').r(X,Y-2,32,1,br?'y4':'w5').r(X,Y+1,32,1,br?'y1':'w2'); }
      else g.r(X,Y-1,32,1,'#ffffff');
      if(!plan){ gh.r(X,Y-16,4,16,'w2').r(X+1,Y-15,2,14,'w4').r(X+1,Y-15,1,14,'w5').r(X+3,Y-8,1,2,'y3'); }   // open leaf against the west jamb
      continue;
    }
    if(plan){ gh.r(X,top,32,hgt,'#000000').r(X,top,32,6,'#ffffff').r(X,Y-1,32,1,'#ffffff'); }
    else {
      const cap = (b===-1||outerN)&&style.startsWith('clinker') ? ['k4','k5'] : ['n8','n6'];
      gh.r(X,top,32,6,cap[0]).r(X,top,32,1,cap[1]).r(X,top+5,32,1,'!'+mixHex(P(cap[0]),P('n1'),0.12));
      faceOf(gh,style,X,top+6,hgt-6,x);
      gh.r(X,Y-1,32,1,faceDark[style==='clinkerwin'?'clinker':style]||'n4');
      if(DOORS.has('h'+(x+1)+','+y)) gh.r(X+29,top+6,3,hgt-6,faceDark[style==='clinkerwin'?'clinker':style]||'n4');
      if(DOORS.has('h'+(x-1)+','+y)) gh.r(X,top+6,3,hgt-6,faceDark[style==='clinkerwin'?'clinker':style]||'n4');
      g.a(X,Y,32,3,'n1',THEME==='evening'?0.26:0.14);
    }
  }
  // wall plates (enamel frame, art; the name is a screen-space label) and door plates
  ZONES.forEach(z=>{ if(!z.room) return; const Y=z.y*T, hgt=(zoneAt(z.x,z.y-1)===-1)?24:18; z.plate={x:z.x*T+10,y:Y-hgt+8};
    if(!plan){ gh.r(z.plate.x,z.plate.y,28,9,'n1').r(z.plate.x+1,z.plate.y+1,26,7,'n8').r(z.plate.x+2,z.plate.y+2,24,5,'n7'); } });
  if(!plan){ const X=39*T-14,Y=17*T-12; gh.r(X,Y,11,9,'n8').r(X+1,Y+1,9,7,'n1'); gh.grid(X+2,Y+2,['w.w.w.w','w.w.w.w','www.www','w.w.w.w','w.w.w.w'],{w:'n8'}); }  // house-number plate "HH"
  // vertical walls: cap only, 8 px, drawn above everything; shadow on the east side
  for(let x=1;x<MW;x++)for(let y=1;y<MH-1;y++){
    const a=zoneAt(x-1,y), b=zoneAt(x,y); if(a===b) continue; const X=x*T-4; let y0=y*T-18, y1=(y+1)*T-18;
    if(zoneAt(x-1,y-1)===-1 && zoneAt(x,y-1)===-1) y0-=6;
    if(DOORS.has('v'+x+','+y)){ if(!plan){ g.r(X+2,y*T,4,32,'w3').r(X+2,y*T,1,32,'w5'); gv.r(X,y*T-12,8,12,'n4').r(X+1,y*T-12,6,11,'n6'); gv.r(X+2,y*T+2,4,28,'w2').r(X+3,y*T+3,2,26,'w4'); } continue; }
    const outer=a===-1||b===-1;
    if(plan){ gv.r(X,y0,8,y1-y0+6,'#ffffff'); continue; }
    const glass = (x===49 && y>=19 && y<=22) || (x===1 && y>=19 && y<=22);
    if(glass){ gv.r(X,y0,8,y1-y0,'n3').r(X+1,y0,6,y1-y0,THEME==='evening'?'g1':'g3').r(X+2,y0,1,y1-y0,THEME==='evening'?'g1':'g4'); for(let j=y0;j<y1;j+=16) gv.r(X,j,8,1,'n3'); }
    else if(outer){ gv.r(X,y0,8,y1-y0+6,'k4').r(X,y0,1,y1-y0+6,'k5').r(X+7,y0,1,y1-y0+6,'k2'); }
    else { gv.r(X,y0,8,y1-y0+6,'n8').r(X,y0,1,y1-y0+6,'n6').r(X+7,y0,1,y1-y0+6,'n6'); }
    if(b!==-1) g.a(X+8,y*T,4,32,'n1',THEME==='evening'?0.2:0.1);
  }
  bakeLight();
}
function floorOf(g,kind,x,y,w,h){
  if(kind==='planks'){ g.r(x,y,w,h,'fo2'); for(let yy=y;yy<y+h;yy+=8){ const r=yy/8, off=(r*21)%64;
      for(let bx=x-off-64;bx<x+w;bx+=64){ const i=hash(r,bx), xs=Math.max(bx,x), xe=Math.min(bx+64,x+w); if(xe<=xs) continue; if(i%7===0) g.r(xs,yy,xe-xs,7,'fo3'); if(i%20===3&&bx+30>x&&bx+32<x+w) g.r(bx+30,yy+3,2,2,'fo1'); if(bx>x) g.r(bx,yy,1,8,'fo1'); }
      g.r(x,yy+7,w,1,'fo1'); } }
  else if(kind==='concrete'){ g.r(x,y,w,h,'n7'); for(let xx=x-(x%64)+64;xx<x+w;xx+=64) g.r(xx,y,1,h,'n6'); for(let yy=y-(y%64)+64;yy<y+h;yy+=64) g.r(x,yy,w,1,'n6');
      for(let yy=y;yy<y+h;yy+=64)for(let xx=x;xx<x+w;xx+=64)for(let i=0;i<3;i++){ const hx=hash(xx+i,yy)%58+3, hy=hash(yy+i*7,xx)%58+3; if(xx+hx<x+w&&yy+hy<y+h) g.p(xx+hx,yy+hy,'n8'); } }
  else if(kind==='terrazzo'){ g.r(x,y,w,h,'s3'); const tb=[[3,5,'s1'],[11,20,'k5'],[18,9,'g3'],[25,27,'s1'],[7,29,'g3'],[28,3,'k5'],[14,14,'s1'],[21,23,'s1'],[5,17,'k5']];
      for(let yy=y;yy<y+h;yy+=32)for(let xx=x;xx<x+w;xx+=32) tb.forEach(([a,b,k],i)=>g.r(xx+a,yy+b,1+(i%2),1,k)); }
  else if(kind==='herring'){ g.r(x,y,w,h,'fo2'); for(let yy=y;yy<y+h;yy+=16)for(let xx=x;xx<x+w;xx+=16){ const v=((xx+yy)/16)%2;
      if(v){ g.r(xx+7,yy,1,16,'fo1').r(xx+15,yy,1,16,'fo1'); if(hash(xx,yy)%5===0) g.r(xx,yy,7,16,'fo3'); } else { g.r(xx,yy+7,16,1,'fo1').r(xx,yy+15,16,1,'fo1'); if(hash(xx,yy)%5===0) g.r(xx,yy+8,16,7,'fo3'); } } }
  else { g.r(x,y,w,h,kind); const j='!'+mixHex(g.P(kind),g.P('n1'),0.04); for(let xx=x;xx<x+w;xx+=32) g.r(xx,y,1,h,j); for(let yy=y;yy<y+h;yy+=32) g.r(x,yy,w,1,j); }
}
function faceOf(g,style,X,Y,h,tx){
  if(style==='clinker'||style==='clinkerwin'){ g.r(X,Y,32,h,'k3'); for(let j=0;j<h;j+=4){ g.r(X,Y+j+3,32,1,'k2'); const o=(j/4)%2?4:0; for(let i=-o;i<32;i+=8){ if(i>=0) g.r(X+i,Y+j,1,3,'k2'); if(hash(tx*8+i,j+Y)%9===0) g.r(X+Math.max(i+1,0),Y+j,Math.min(7,31-i),3,'k4'); } }
    if(style==='clinkerwin' && tx%2===0){ const ev=THEME==='evening'; g.r(X+2,Y+2,28,14,'n3'); for(let i=0;i<3;i++){ g.r(X+3+i*9,Y+3,8,12,ev?'g1':'g3'); } if(!ev){ g.r(X+4,Y+9,2,2,'g4').r(X+6,Y+7,2,2,'g4').r(X+8,Y+5,2,2,'g4'); } else { g.r(X+3,Y+3,8,12,'n1').r(X+12,Y+3,8,12,'g1'); } g.r(X+2,Y+15,28,1,'n2'); } }
  else if(style==='n6'){ g.r(X,Y,32,h,'n6').r(X,Y,32,1,'n7'); }
  else if(style==='wainscot'){ g.r(X,Y,32,h,'n6').r(X,Y+h-5,32,5,'w4').r(X,Y+h-5,32,1,'w5'); for(let i=7;i<32;i+=8) g.r(X+i,Y+h-4,1,4,'w3'); }
  else if(style==='tiles'){ g.r(X,Y,32,h,'n8'); for(let i=0;i<32;i+=6) g.r(X+((tx*32+i)%6===0?i:i),Y,1,h,'n6'); for(let j=5;j<h;j+=6) g.r(X,Y+j,32,1,'n6'); }
  else if(style==='petrol'){ g.r(X,Y,32,h,'g1').r(X,Y,32,1,'g2'); }
  else if(style==='green'){ g.r(X,Y,32,h,'p2').r(X,Y,32,1,'p3'); }
  else if(style==='deepgreen'){ g.r(X,Y,32,h,'p1').r(X,Y+3,32,1,'p2'); }
  else if(style==='oakpanel'){ g.r(X,Y,32,h,'w2').r(X,Y,32,1,'w3'); g.r(X+15,Y,1,h,'w1').r(X+31,Y,1,h,'w1'); }
  else if(style==='violet'){ g.r(X,Y,32,h,'#261e63'); for(let j=1;j<h-2;j+=8)for(let i=1;i<32;i+=8) g.r(X+i,Y+j,6,6,'v1').r(X+i,Y+j,6,1,'v2'); }
  else if(style==='loop'){ g.r(X,Y,32,h,'n6').r(X,Y,32,1,'n7'); const r=tx-38; g.r(X,Y+7,32,1,'c2'); if(r===2){ g.r(X,Y+7,32,1,'n6').r(X,Y+7,10,1,'c2').r(X+22,Y+7,10,1,'c2').r(X+9,Y+2,1,6,'c2').r(X+22,Y+2,1,6,'c2').r(X+10,Y+2,12,1,'c2'); } }
  else if(style==='screens'){ g.r(X,Y,32,h,'n2').r(X,Y,32,1,'n3'); const r=tx-43; if(r>=1&&r<=4&&r!==2||r===2&&false){ } if(r===0||r===3||r===5){ const lit=ZI.huddle.occupied; g.r(X+8,Y+1,16,10,'n1').r(X+9,Y+2,14,8,lit?'y5':'n3'); if(lit){ if(r===0){ g.r(X+10,Y+7,3,1,'n4').r(X+13,Y+5,3,1,'n4').r(X+16,Y+6,3,1,'n4').r(X+19,Y+3,3,1,'n4'); } if(r===3){ g.r(X+11,Y+6,2,4,'n4').r(X+14,Y+4,2,6,'n4').r(X+17,Y+5,2,5,'n4').r(X+20,Y+3,2,7,'n4'); } if(r===5){ g.r(X+12,Y+4,3,5,'n4').r(X+17,Y+4,3,5,'n4'); } } } }
}
/* Evening light (4.4): stepped pools stamped into one image, redrawn only when presence changes */
function bakeLight(){
  LIGHT=null; if(THEME!=='evening') return;
  const w=MW*T,h=MH*T, lv=new Uint8Array(w*h);
  const stamp=(x,y,ww,hh,l,cut)=>{ x|=0;y|=0; for(let j=0;j<hh;j++){ const e=Math.max(0,cut-Math.min(j,hh-1-j)); const yy=y+j; if(yy<0||yy>=h) continue; for(let i=e;i<ww-e;i++){ const xx=x+i; if(xx<0||xx>=w) continue; const q=yy*w+xx; if(lv[q]<l) lv[q]=l; } } };
  const pool=(cx,cy,rx,ry)=>{ stamp(cx-rx-28,cy-ry-22,2*rx+56,2*ry+44,1,10); stamp(cx-rx-14,cy-ry-10,2*rx+28,2*ry+20,2,8); stamp(cx-rx,cy-ry,2*rx,2*ry,3,6); };
  const disc=(cx,cy)=>{ [[56,1],[40,2],[24,3]].forEach(([r,l])=>{ for(let j=-r;j<=r;j++){ const hw=Math.round(Math.sqrt(r*r-j*j)/2)*2; const yy=(cy+j)|0; if(yy<0||yy>=h) continue; for(let i=-hw;i<hw;i++){ const q=yy*w+((cx+i)|0); if(lv[q]<l) lv[q]=l; } } }); };
  DESKS.forEach(d=>{ if(d.stage>=1) pool(d.x*T+34,d.y*T+34,44,26); });
  OBJ.forEach(o=>{ if(o.k==='lamp') disc(o.x*T+16,o.y*T+24); });
  disc(16.5*T,14*T+10); disc(20.5*T,14*T+10); disc(4.5*T,21*T); disc(43*T,21*T);
  ZONES.forEach(z=>{ if(z.occupied&&z.room) disc((z.x+z.w/2)*T,(z.y+z.h/2)*T); });
  LIGHT=cv(w,h); const x=LIGHT.getContext('2d'), im=x.createImageData(w,h), d=im.data, c=h2r(PAL.y5), al=[0,26,46,72];
  for(let q=0;q<w*h;q++){ const l=lv[q]; if(l){ d[q*4]=c[0]; d[q*4+1]=c[1]; d[q*4+2]=c[2]; d[q*4+3]=al[l]; } }
  x.putImageData(im,0,0);
}
