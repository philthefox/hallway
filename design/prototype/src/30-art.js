/* ---------- Sprite painters: rectangles and rows from palette keys (03 section 8) ---------- */
const T = 32;
function cv(w,h){ const c=document.createElement('canvas'); c.width=w; c.height=h; return c; }
class G {
  constructor(c,P){ this.c=c; this.x=c.getContext('2d'); this.x.imageSmoothingEnabled=false; this.P=P; }
  r(x,y,w,h,k){ this.x.fillStyle=k[0]==='!'?k.slice(1):this.P(k); this.x.fillRect(x,y,w,h); return this; }
  p(x,y,k){ return this.r(x,y,1,1,k); }
  a(x,y,w,h,k,al){ const X=this.x; X.globalAlpha=al; X.fillStyle=k[0]==='!'?k.slice(1):this.P(k); X.fillRect(x,y,w,h); X.globalAlpha=1; return this; }
  /* box with a selective outline: top and west edge in the lighter key, south and east in the dark one (5.4) */
  box(x,y,w,h,fill,dark,light){ this.r(x,y,w,h,dark); this.r(x,y,w-1,1,light||dark); this.r(x,y,1,h-1,light||dark); this.r(x+1,y+1,w-2,h-2,fill); return this; }
  grid(x,y,rows,map){ for(let j=0;j<rows.length;j++){ const row=rows[j]; for(let i=0;i<row.length;i++){ const k=map[row[i]]; if(k) this.p(x+i,y+j,k); } } return this; }
  clear(x,y,w,h){ this.x.clearRect(x,y,w,h); return this; }
}
let THEME='day';            // day | evening | plan
let TOK={};                 // map tokens read from CSS on a theme change (01 3.4)
const sprites=new Map();
function sprite(key,w,h,paint,o={}){
  const id=THEME+'|'+key; let c=sprites.get(id); if(c) return c;
  c=cv(w,h); const P=mkP((THEME==='plan'||o.raw)?'day':THEME,{quiet:o.quiet&&THEME!=='plan',people:o.people});
  paint(new G(c,P),P); if(THEME==='plan' && !o.raw) planify(c,o);
  sprites.set(id,c); return c;
}
/* Plan (4.4): furniture fill #1c1c1c, outline white, inner lines #8a8a8a; a quiet object is outline only; people keep Day colours with a white outline. */
function planify(c,o){
  const x=c.getContext('2d'), w=c.width,h=c.height, im=x.getImageData(0,0,w,h), d=im.data, src=new Uint8ClampedArray(d);
  const A=(i,j)=> (i<0||j<0||i>=w||j>=h)?0:src[(j*w+i)*4+3];
  const ink=h2r(PAL.n1), y5=h2r(PAL.y5), y4=h2r(PAL.y4);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){ const q=(j*w+i)*4; if(src[q+3]<200){ if(src[q+3]>0){ d[q+3]=0; } continue; }
    const edge=!(A(i-1,j)>200&&A(i+1,j)>200&&A(i,j-1)>200&&A(i,j+1)>200);
    const r=src[q],g=src[q+1],b=src[q+2];
    if(o.people){ if(r===ink[0]&&g===ink[1]&&b===ink[2]){ d[q]=d[q+1]=d[q+2]=255; } continue; }
    const lit=(r===y5[0]&&g===y5[1]&&b===y5[2])||(r===y4[0]&&g===y4[1]&&b===y4[2]);
    const L=(0.2126*r+0.7152*g+0.0722*b)/255;
    if(o.quiet){ if(edge){ d[q]=d[q+1]=d[q+2]=0x8a; } else { d[q+3]=0; } continue; }
    if(lit){ d[q]=d[q+1]=d[q+2]=255; }
    else if(edge){ d[q]=d[q+1]=d[q+2]=255; }
    else if(L<0.14){ d[q]=d[q+1]=d[q+2]=0x8a; }
    else { d[q]=d[q+1]=d[q+2]=0x1c; }
  }
  x.putImageData(im,0,0);
}
const fab = (P,k) => ({ base:P(k), dark:mixHex(P(k),P('n0'),0.45), light:mixHex(P(k),P('n8'),0.28) });

/* ----- desk set (6.3). Canvas 100 x 48, the desk's tile row starts at y = 14 ----- */
const MON = {
  lit:    ['oooooooooooooooo','oYYYYYYYYYYYYYYo','oYllllYYlllllYYo','oYYYYYYYYYYYYYYo','oYlllYYYllYYYYYo','oYlllllYYYYYYYYo','oYllYYYYlllYYYYo','oYYYYYYYYYYYYYYo','oooooooooooooooo','.....osssssso...','....osssssssso..'],
  standby:['oooooooooooooooo','oSSSSSSSSSSSSSSo','oSSSSSSSSSSSSSSo','oSSSSSSSSSSSSSSo','oSSSSSSYYSSSSSSo','oSSSSSSYYSSSSSSo','oSSSSSSSSSSSSSSo','oSSSSSSSSSSSSSSo','oooooooooooooooo','.....osssssso...','....osssssssso..'],
  off:    ['oooooooooooooooo','oKKKKKKKKKKKKgKo','oKKKKKKKKKKKgKKo','oKKKKKKKKKKgKKKo','oKKKKKKKKKKKKKKo','oKKKKKKKKKKKKKKo','oKKKKKKKKKKKKKKo','oKKKKKKKKKKKKKKo','oooooooooooooooo','.....osssssso...','....osssssssso..']
};
function paintDesk(g,P,o){
  const Y=14, q=o.quiet;
  const top = o.top==='white'? ['n8','n6','n7','n5'] : o.top==='lino'? ['n3','n2','n4','n1'] : ['w4','w3','w5','w1'];
  g.a(4,Y+6,93,27,'n1',THEME==='evening'?0.32:0.18);                       // contact shadow 2 / 2
  g.r(2,Y+26,3,4,'n3').r(91,Y+26,3,4,'n3').a(5,Y+26,86,3,'n1',0.3);        // legs, shadow gap
  g.r(1,Y+20,94,6,top[3]).r(2,Y+20,92,5,top[1]).r(2,Y+23,92,1,o.top==='oak'||!o.top?'w2':top[3]); // apron
  g.r(1,Y+3,94,18,top[3]).r(1,Y+3,93,1,o.top?top[1]:'w2').r(1,Y+3,1,17,o.top?top[1]:'w2'); // outline of the top
  g.r(2,Y+4,92,16,top[0]).r(2,Y+4,92,1,top[2]).r(2,Y+4,1,16,top[2]);       // top surface with rim light
  g.r(41,Y+13,14,4,'n7').r(41,Y+15,14,1,'n6').r(58,Y+13,3,4,'n7').p(59,Y+13,'n6'); // keyboard, mouse
  // lamp, slot L (x = 8): the light of "Licht an"
  const on=o.lamp&&!q;
  if(on){ g.r(4,Y+9,16,4,'w6').r(6,Y+8,12,1,'w6').r(6,Y+13,12,1,'w6'); }
  g.r(8,Y+9,7,2,'y1').r(9,Y+9,5,1,'y2').r(11,Y+2,1,7,'y2').r(12,Y+2,1,7,'y1');
  g.r(7,Y-4,9,1,'y1').r(6,Y-3,11,5,'y1').r(7,Y-3,9,4,on?'y4':'s2').r(8,Y-4,7,1,on?'y4':'s1');
  if(on){ g.r(10,Y-2,3,2,'y5').r(7,Y+1,9,1,'y5'); } else { g.r(7,Y,9,1,'s1'); }
  // prop, slot R (x = 78)
  const X=78;
  if(o.prop===0){ g.r(X,Y+3,6,7,'n4').r(X+1,Y+4,4,5,'n8').r(X+1,Y+4,1,5,'n7').r(X+6,Y+5,2,1,'n4').r(X+7,Y+6,1,2,'n4').r(X+6,Y+8,2,1,'n4').r(X+1,Y+3,4,1,'w1'); }
  if(o.prop===1){ g.r(X,Y+5,8,6,'k1').r(X+1,Y+5,6,5,'k4').r(X+1,Y+5,6,1,'k5').r(X+1,Y,2,5,'p2').r(X+4,Y-2,2,7,'p3').r(X+6,Y+1,2,4,'p2').p(X+4,Y-2,'p4').p(X,Y+1,'p3').r(X+2,Y-1,1,3,'p4').r(X-1,Y+2,2,2,'p3'); }
  if(o.prop===2){ g.r(X-2,Y+7,13,3,'w1').r(X-1,Y+7,11,2,'k3').r(X-1,Y+7,11,1,'k4').r(X-3,Y+4,13,3,'n3').r(X-2,Y+4,11,2,'n6').r(X-1,Y+1,11,3,'w1').r(X,Y+1,9,2,'w5').r(X+7,Y+1,1,2,'n8'); }
  if(o.prop===3){ g.r(X-1,Y+4,10,7,'n3').r(X,Y+5,8,5,'n8').r(X,Y+5,1,5,'c2').r(X+2,Y+7,5,1,'n6').r(X+10,Y+3,1,7,'y2').p(X+10,Y+10,'n2'); }
  // monitor
  const s=q?'off':(o.screen||'off');
  g.grid(40,Y-6,MON[s],{o:'n2',Y:'y5',l:'n5',S:'n5',K:'n3',g:'n4',s:'n5'});
}
function deskSprite(o){ const k=`desk|${o.quiet?1:0}|${o.top||''}|${o.lamp?1:0}|${o.prop}|${o.screen}`; return sprite(k,100,48,(g,P)=>paintDesk(g,P,o),{quiet:o.quiet}); }

/* ----- chairs (6.3): 20 x 26 inside the tile ----- */
function chairSprite(dir,fabric,quiet){
  return sprite(`chair|${dir}|${fabric}|${quiet?1:0}`,24,30,(g,P)=>{
    const f=fab(P,fabric); const X=g.x;
    g.a(4,25,18,4,'n1',0.18);
    g.r(3,21,18,3,'n2').r(3,21,18,1,'n3').r(3,24,2,2,'n1').r(11,24,2,2,'n1').r(19,24,2,2,'n1').r(11,17,2,4,'n3');
    const F=(x,y,w,h,c)=>{ X.fillStyle=c; X.fillRect(x,y,w,h); };
    if(dir==='up'){        // seen from behind: the backrest covers the sitter
      F(5,13,14,5,f.dark); F(6,13,12,4,f.base);
      F(5,1,14,13,f.dark); F(6,0,12,1,f.dark); F(6,1,12,12,f.base); F(6,1,12,1,f.light); F(6,1,1,11,f.light); F(17,2,1,11,f.dark); F(8,4,8,1,f.dark); F(8,9,8,1,f.dark);
    } else if(dir==='down'){ // seen from the front
      F(5,0,14,10,f.dark); F(6,0,12,9,f.base); F(6,0,12,1,f.light); F(8,3,8,1,f.dark);
      F(4,9,16,9,f.dark); F(5,9,14,6,f.light); F(5,15,14,2,f.base);
    } else {               // profile; 'left' faces west
      const m=dir==='left';
      F(m?16:4,0,5,16,f.dark); F(m?17:5,1,3,14,f.base); F(m?17:5,1,3,1,f.light);
      F(4,12,17,6,f.dark); F(5,12,15,3,f.light); F(5,15,15,2,f.base);
    }
  },{quiet});
}

/* ----- tables (6.4) ----- */
function tableSprite(wt,ht,o={}){
  const w=wt*T,h=ht*T;
  return sprite(`table|${wt}|${ht}|${o.puck||0}|${o.steel?1:0}|${o.extra||0}`,w+4,h+4,(g)=>{
    const a=o.steel?['n4','n3','n5','n2','n2']:['w4','w3','w5','w1','w2'];
    g.a(6,8,w-6,h-4,'n1',THEME==='evening'?0.32:0.18);
    g.r(6,h-5,6,4,a[4]).r(w-12,h-5,6,4,a[4]).a(12,h-5,w-24,3,'n1',0.3);
    g.r(2,h-11,w-4,7,a[3]).r(3,h-11,w-6,6,a[1]).r(3,h-8,w-6,1,a[4]);
    g.r(2,1,w-4,h-11,a[3]).r(2,1,w-5,1,a[4]).r(2,1,1,h-12,a[4]);
    g.r(3,2,w-6,h-13,a[0]).r(3,2,w-6,1,a[2]).r(3,2,1,h-13,a[2]);
    // inlay line 4 px inside, stepped corners
    const x0=7,y0=6,x1=w-8,y1=h-16;
    g.r(x0+1,y0,x1-x0-1,1,a[2]).r(x0+1,y1,x1-x0-1,1,a[2]).r(x0,y0+1,1,y1-y0-1,a[2]).r(x1,y0+1,1,y1-y0-1,a[2]);
    const cx=w>>1, cy=(h-12)>>1;
    g.r(cx-4,cy-2,8,5,'n1').r(cx-3,cy-2,6,4,'n2').r(cx-1,cy-1,2,1,o.puck?'!'+TOK.meeting:'n4');
    if(o.extra===1){ g.r(cx+18,cy-4,13,9,'n3').r(cx+19,cy-4,11,8,'n6').r(cx+19,cy-4,11,1,'n7').r(cx+23,cy-1,3,2,'n5'); }
    if(o.extra===2){ g.r(cx-30,cy-5,6,9,'g1').r(cx-29,cy-4,4,7,'g3').p(cx-29,cy-4,'g4').r(cx-28,cy-7,2,2,'g1').r(cx-21,cy,4,4,'g1').r(cx-20,cy+1,2,2,'g4').r(cx-21,cy-6,4,4,'g1').r(cx-20,cy-5,2,2,'g4'); }
  });
}
function coffeeTable(){ return sprite('ctable',68,36,(g)=>{ g.a(6,10,58,22,'n1',0.18); g.r(8,26,3,4,'w1').r(53,26,3,4,'w1'); g.r(2,6,60,22,'w1').r(2,6,59,1,'w2').r(2,6,1,21,'w2').r(3,7,58,14,'w4').r(3,7,58,1,'w5').r(3,21,58,6,'w3'); g.r(12,10,12,7,'n3').r(13,10,10,6,'n8').r(13,10,10,1,'c2'); g.r(40,10,7,7,'n4').r(41,11,5,5,'n8').r(42,12,3,3,'w2'); }); }

/* ----- sofa and armchair: low backrest, cushions with a seam, one accent cushion ----- */
function sofaSprite(wt,fabric,accent){
  const w=wt*T;
  return sprite(`sofa|${wt}|${fabric}|${accent}`,w+4,44,(g,P)=>{
    const f=fab(P,fabric), X=g.x, F=(x,y,ww,h,c)=>{ X.fillStyle=c; X.fillRect(x,y,ww,h); };
    g.a(5,14,w-4,29,'n1',THEME==='evening'?0.32:0.18);
    F(3,2,w-6,14,f.dark); F(4,1,w-8,1,f.dark); F(4,2,w-8,12,f.base); F(4,2,w-8,1,f.light);
    const n=wt, cw=Math.floor((w-16)/n);
    for(let i=0;i<n;i++){ const x=8+i*cw; F(x,13,cw,15,f.dark); F(x+1,13,cw-2,13,f.light); F(x+1,24,cw-2,2,f.base); }
    F(8,27,w-16,9,f.dark); F(9,27,w-18,8,f.base);
    F(1,10,8,27,f.dark); F(2,9,6,1,f.dark); F(2,10,6,26,f.base); F(2,10,6,1,f.light); F(2,10,1,24,f.light);
    F(w-9,10,8,27,f.dark); F(w-8,9,6,1,f.dark); F(w-8,10,6,26,f.base); F(w-8,10,6,1,f.light);
    g.r(3,37,2,2,'w1').r(w-5,37,2,2,'w1');
    if(accent){ const a=fab(P,accent); F(w-23,13,8,8,a.dark); F(w-22,14,6,6,a.base); F(w-22,14,6,1,a.light); }
  });
}
/* ----- plants (6.5) ----- */
function plantSprite(kind,pot){
  if(kind==='fig') return sprite('fig|'+pot,30,62,(g)=>{
    g.a(10,55,16,5,'n1',0.18);
    g.r(9,48,12,11,pot?'n5':'k1').r(10,48,10,10,pot?'n7':'k3').r(10,48,10,2,pot?'n8':'k4').r(11,50,8,1,'w1');
    g.r(14,22,2,27,'w2').r(15,22,1,27,'w1');
    const leaf=(x,y,a,b)=>{ g.r(x+1,y,4,9,'p1').r(x,y+2,6,5,'p1').r(x+1,y+1,4,7,a).r(x+1,y+1,1,6,b).r(x+3,y+2,1,6,'p1'); };
    leaf(4,26,'p2','p3'); leaf(20,28,'p2','p3'); leaf(8,16,'p2','p3'); leaf(17,18,'p2','p3');
    leaf(2,10,'p3','p4'); leaf(22,11,'p3','p4'); leaf(12,2,'p3','p4'); leaf(7,5,'p3','p4'); leaf(17,6,'p3','p4'); leaf(12,12,'p3','p4');
  });
  if(kind==='snake') return sprite('snake',32,40,(g)=>{
    g.a(5,34,26,5,'n1',0.18); g.r(2,24,28,13,'n4').r(3,24,26,12,'n6').r(3,24,26,2,'n7').r(4,26,24,1,'w2');
    [[5,10],[9,4],[13,12],[17,2],[21,9],[25,13]].forEach(([x,y],i)=>{ g.r(x,y,3,25-y,i%2?'p2':'p3').r(x,y,1,25-y,'p4').r(x+1,y-1,1,1,i%2?'p2':'p3').p(x+2,y+1,'p1'); });
  });
  return sprite('monstera|'+pot,34,44,(g)=>{
    g.a(12,38,16,5,'n1',0.18);
    g.r(10,30,13,12,pot?'n5':'k1').r(11,30,11,11,pot?'n7':'k3').r(11,30,11,2,pot?'n8':'k4').r(12,32,9,1,'w1');
    g.r(16,18,1,13,'p2').r(13,22,1,9,'p2').r(19,20,1,11,'p2');
    const leaf=(x,y,a,b,m)=>{ const rows=['..oooo..','.oaaaao.','oabaaaao','oabaaoao','oaaaaaao','oaaoaaao','.oaaaao.','..oooo..']; g.grid(x,y,m?rows.map(r=>r.split('').reverse().join('')):rows,{o:'p1',a,b}); };
    leaf(2,16,'p2','p3'); leaf(23,17,'p2','p3',1); leaf(5,6,'p3','p4'); leaf(20,7,'p3','p4',1); leaf(12,1,'p3','p4'); leaf(13,12,'p2','p3',1); leaf(8,22,'p2','p3');
  });
}
/* ----- kitchen run (6.6): 3 tiles, coffee machine, sink, mug rack; and the fridge ----- */
function kitchenSprite(){ return sprite('kitchen',100,60,(g)=>{
  const Y=28;
  g.a(4,Y+8,94,27,'n1',0.18);
  g.r(1,Y+12,94,20,'n5').r(2,Y+13,92,16,'n8').r(2,Y+29,92,3,'n3');
  for(let i=0;i<4;i++){ g.r(2+i*23,Y+13,1,16,'n6').r(11+i*23,Y+16,6,1,'n5'); }
  g.r(1,Y,94,13,'w1').r(1,Y,93,1,'w2').r(2,Y+1,92,8,'w4').r(2,Y+1,92,1,'w5').r(2,Y+9,92,3,'w3');
  g.r(8,Y+2,20,6,'n4').r(9,Y+3,18,4,'n6').r(9,Y+3,18,1,'n5').r(17,Y-3,2,6,'n5').r(17,Y-4,6,2,'n5').r(22,Y-2,1,2,'n4');  // sink, tap
  g.r(38,Y-16,22,23,'n2').r(39,Y-15,20,21,'n3').r(39,Y-15,20,3,'n5').r(41,Y-10,16,6,'n2').r(46,Y-4,6,2,'n5').r(48,Y-2,2,3,'n5');
  g.r(54,Y-9,3,3,'y3').p(55,Y-8,'y5').r(41,Y-9,8,1,'n5').r(46,Y+1,6,5,'n4').r(47,Y+1,4,4,'n8').r(47,Y+1,4,1,'w2');                  // machine, dial, cup
  g.r(66,Y-6,24,2,'w2').r(66,Y-6,24,1,'w3');
  [[68,'n8'],[75,'c3'],[82,'g3']].forEach(([x,k])=>{ g.r(x,Y-4,6,6,'n4').r(x+1,Y-4,4,5,k).r(x+1,Y+1,4,1,'n6'); });          // three mugs upside down
  g.r(70,Y+3,14,5,'n5').r(71,Y+3,12,4,'n8').r(72,Y+2,5,3,'w3').r(73,Y+2,3,1,'w5').r(78,Y+2,5,3,'w3').r(79,Y+2,3,1,'y3');      // Franzbrötchen on a plate
}); }
function fridgeSprite(){ return sprite('fridge',34,64,(g)=>{ g.a(6,34,28,29,'n1',0.18); g.r(1,2,29,59,'n4').r(1,2,28,1,'n5').r(2,3,27,55,'n7').r(2,3,27,1,'n8').r(2,3,1,55,'n8').r(2,22,27,1,'n5').r(24,8,2,10,'n5').r(24,26,2,16,'n5').r(2,58,27,2,'n3').r(7,10,2,2,'c2').r(12,14,2,2,'y3').r(8,29,2,2,'g3').r(13,32,4,5,'n8').r(13,32,4,1,'n6'); }); }
function barSprite(){ return sprite('bar',34,44,(g)=>{ g.a(8,38,20,4,'n1',0.18); g.r(15,16,3,22,'n3').r(16,16,1,22,'n4').r(9,37,15,3,'n2').r(9,37,15,1,'n3'); g.r(5,5,24,1,'n5').r(3,6,28,10,'n5').r(5,16,24,1,'n5').r(4,6,26,9,'n8').r(6,15,22,1,'n8').r(5,13,24,2,'n6').r(6,15,22,1,'n6'); g.r(10,7,5,5,'n4').r(11,8,3,3,'n8').r(19,8,6,3,'w3').r(20,8,4,1,'w5'); }); }
function stoolSprite(){ return sprite('stool',20,26,(g)=>{ g.a(5,22,12,3,'n1',0.18); g.r(9,10,2,11,'n3').r(5,21,10,2,'n2').r(4,4,12,7,'w1').r(5,4,10,5,'w4').r(5,4,10,1,'w5').r(5,9,10,1,'w3'); }); }
/* ----- shelf (6.6): books in groups, one leaning, one gap with a small object ----- */
function shelfSprite(seed){ return sprite('shelf|'+seed,68,64,(g)=>{
  g.a(6,36,62,27,'n1',0.18); g.r(1,2,64,59,'w1').r(1,2,63,1,'w2').r(1,2,1,58,'w2').r(2,3,62,5,'w3').r(2,3,62,1,'w5').r(3,8,60,50,'w1').r(2,8,2,50,'w3').r(62,8,2,50,'w3').r(4,31,58,3,'w3').r(4,31,58,1,'w4').r(2,56,62,3,'w3');
  const cols=['n6','k3','w5','p2','#2d4f9e'];
  [10,34].forEach((top,b)=>{ let x=6, grp=0; while(x<56){ const k=cols[(seed+grp+b*2)%5]; const n=2+((seed+grp*3+b)%3);
      if(grp===2-b){ g.r(x+1,top+16,5,5,'n3').r(x+2,top+15,3,1,'n3').r(x+2,top+17,3,3,b?'p3':'g3'); x+=10; grp++; continue; }
      for(let i=0;i<n&&x<58;i++){ const bw=2+((seed+i+grp)%3), bh=9+((seed*3+i*5+grp*2)%5); g.r(x,top+21-bh,bw,bh,k).r(x,top+21-bh,1,bh,mixHex(PAL[k]||k,'#ffffff',0.3)).r(x,top+23-bh,bw,1,'n8'); x+=bw+1; }
      x+=3; grp++; } });
}); }
function lampSprite(lit){ return sprite('flamp|'+(lit?1:0),20,58,(g)=>{ g.a(5,53,12,4,'n1',0.18); g.r(9,16,2,37,'y2').r(10,16,1,37,'y1').r(5,52,10,3,'y1').r(5,52,10,1,'y2'); g.r(3,2,14,15,lit?'y1':'n4').r(4,3,12,13,lit?'y5':'s2').r(4,3,2,13,lit?'y5':'s3').r(13,3,3,13,lit?'y4':'s1').r(4,15,12,1,lit?'y4':'s1'); }); }
function receptionSprite(){ return sprite('reception',100,52,(g)=>{ const Y=18;
  g.a(4,Y+6,94,27,'n1',0.18); g.r(1,Y+10,94,22,'w1').r(2,Y+11,92,18,'w3').r(2,Y+29,92,3,'n3');
  for(let i=0;i<6;i++) g.r(2+i*16,Y+11,1,18,'w2');
  g.r(1,Y,94,11,'w1').r(1,Y,93,1,'w2').r(2,Y+1,92,7,'w4').r(2,Y+1,92,1,'w5').r(2,Y+8,92,2,'w3');
  g.r(70,Y-3,8,2,'y1').r(71,Y-7,6,5,'y1').r(72,Y-6,4,3,'y3').p(72,Y-6,'y5').r(73,Y-8,2,1,'y1');                      // the brass bell
  g.grid(24,Y-8,MON.standby,{o:'n2',S:'n5',Y:'y5',s:'n5'});
  g.r(50,Y+2,10,5,'n3').r(51,Y+2,8,4,'n8');
}); }
function tvSprite(lit){ return sprite('tv|'+(lit?1:0),68,46,(g)=>{ g.a(10,40,50,4,'n1',0.18); g.r(14,36,36,5,'n2').r(14,36,36,1,'n3').r(30,30,4,6,'n3'); g.r(2,2,60,30,'n1').r(3,3,58,28,'n2').r(5,5,54,24,lit?'y5':'n3'); if(lit){ g.r(9,9,20,1,'n5').r(9,13,30,1,'n5').r(9,17,14,1,'n5').r(36,19,4,8,'n5').r(42,15,4,12,'n5').r(48,11,4,16,'n5'); } else { g.r(48,6,6,1,'n4').r(52,7,4,1,'n4'); } }); }

/* ----- people (6.7). Template facing south, 16 x 29; the back and the profile are derived or authored ----- */
const FIG_S = ['....oooooooo....','..oohHHHHhhhoo..','.ohhHHHhhhhhhdo.','.ohhhhhhhhhhhdo.','ohhhhhhhhhhhhhdo','ohhhsssssssshhdo','ohhsssssssssshdo','ohsseesssseesSdo','oSsseesssseessSo','oSssssssssssssSo','oSssssssssssssSo','.osbbssSSssbbSo.','..oosssssssSoo..',
  '..oottttttttoo..','.otltttsstttTto.','.otltttttttttTo.','.otltttttttttTo.','.otltttttttttTo.','.otltttttttttTo.','.osTtttttttttso.','.ooTTTTTTTTTToo.'];
const FIG_N = FIG_S.map((r,j)=> j>=5&&j<=11 ? r.replace(/[sSeb]/g,'h') : j===12 ? '..ooSSSSSSSSoo..' : j===14 ? '.otlttttttttTto.' : r);
const FIG_E = ['....oooooooo....','..oohHHHHhhhoo..','.ohhHHHhhhhhhho.','.ohhhhhhhhhhhho.','ohhhhhhhhhhhhhho','ohhhhhhhhhssssso','ohhhhhhhhsssssso','odhhhhhhsssseeso','odhhhhhhsssseeso','odhhhhhsssssssso','oddhhhhsssssssso','.oddhhsSSsssbSo.','..oooSsssssSoo..',
  '....oottttoo....','...otttttttTo...','...otttllttTo...','...otttllttTo...','...otttllttTo...','...otttllttTo...','...otttssttTo...','...ooTTTTTToo...'];
const LEGS = {  // rows 21..28
  idle: ['...oppppPPPPo...','...opppooPPPo...','...opppooPPPo...','...opppooPPPo...','...opppooPPPo...','...opppooPPPo...','..offffooffffo..','..oooooooooooo..'],
  cL:   ['...oppppPPPPo...','...opppooPPPo...','...opppooPPPo...','...opppooPPPo...','...opppooffffo..','...opppoooooo...','..offffo........','..oooooo........'],
  cR:   ['...oppppPPPPo...','...opppooPPPo...','...opppooPPPo...','...opppooPPPo...','..offffooPPPo...','...ooooooPPPo...','........offffo..','........oooooo..'],
  sideIdle:['....oppppPPo....','....oppppPPo....','....oppppPPo....','....oppppPPo....','....oppppPPo....','....oppppPPo....','....offffffo....','....oooooooo....'],
  sideC:['....oppppPPo....','....oppppPPo....','...opppooPPPo...','..opppo..oPPPo..','..oppo....oPPo..','.oppo.....oPPo..','.offfo....offfo.','.ooooo....ooooo.']
};
const FW=24, FH=40, FOX=4, FOY=9;
function paintFigure(g,o,dir,frame,opt={}){
  const sk=SKIN[o.skin], hr=HAIR[o.hairColor], tp=TOPS[o.top], bt=BOTTOMS[o.bottom];
  const ink = THEME==='evening' ? 'n0' : 'n1';
  const map={o:ink,h:hr[1],H:hr[2],d:hr[0],s:sk[0],S:sk[1],e:o.skin>=4?'n0':'n1',b:mixHex(sk[1],PAL.k4,0.5),t:tp[1],l:mixHex(tp[1],'#ffffff',0.22),T:tp[0],p:bt[1],P:bt[0],f:SHOES[o.shoes||0]};
  if(o.skin>=4) map.b=mixHex(sk[0],'#ffffff',0.12);
  const side=dir==='e'||dir==='w';
  let body = dir==='s'?FIG_S: dir==='n'?FIG_N: FIG_E;
  let legs = side ? (frame===1||frame===3 ? LEGS.sideC : LEGS.sideIdle) : (frame===1?LEGS.cL: frame===3?LEGS.cR: LEGS.idle);
  const bob = (frame===2||frame===4) ? -1 : 0;
  let rows = body.slice();
  // hair styles: 0 short, 1 long, 2 bun, 3 curls
  if(o.hair===1){
    if(dir==='s'){ for(let j=11;j<=17;j++){ const r=rows[j].split(''); r[1]= j===11?'o':r[1]; if(j>=12){ r[0]='o'; r[1]='h'; r[2]='h'; r[13]='h'; r[14]='d'; r[15]='o'; } rows[j]=r.join(''); } rows[18]='.oohttttttttTdoo'.slice(0,16); rows[18]='.oohtttttttttdo.'; }
    if(dir==='n'){ for(let j=12;j<=17;j++){ rows[j]='ohhhhhhhhhhhhhdo'; } rows[18]='.ohhhhhhhhhhhdo.'; rows[19]='.osoohhhhhhoodo.'.replace('d','s'); }
    if(side){ for(let j=11;j<=17;j++){ const r=rows[j].split(''); r[1]='o'; r[2]='d'; r[3]='h'; r[4]='h'; r[5]= j>12?'h':r[5]; rows[j]=r.join(''); } const r=rows[18].split(''); r[2]='o'; r[3]='o'; r[4]='o'; rows[18]=r.join(''); }
  }
  if(o.hair===3){ rows[1]='.oohhHHHHhhhhoo.'; rows[2]='ohhhHHHhhhhhhhdo'; rows[3]='ohhhhhhhhhhhhhdo'; }
  if(o.beard && dir!=='n'){ const r10=rows[10].split(''), r11=rows[11].split(''); const a=side?7:3, b=side?14:13; for(let i=a;i<b;i++){ if(r11[i]!=='o'&&r11[i]!=='.') r11[i]='h'; } for(let i=a;i<b;i++){ if((i<a+2||i>=b-2)&&'sS'.includes(r10[i])) r10[i]='h'; } rows[10]=r10.join(''); rows[11]=r11.join(''); }
  const X=FOX, Y=FOY+bob;
  if(o.hair===3){ g.grid(X,Y-1,['.....oooooo.....'],map); }
  if(o.hair===2){ g.grid(X+5,Y-4,['.oooo.','ohHHdo','ohhhdo','ohhhdo'],map); }
  g.grid(X,Y,rows,map);
  if(!opt.seated){ g.grid(X,FOY+21,legs,map); }
  else { g.grid(X,Y+21,['...oooooooooo...'],map); }
  if(o.glasses && dir!=='n'){ const gy=Y+7; if(side){ g.r(X+10,gy,5,1,'n2').r(X+10,gy+2,5,1,'n2').p(X+10,gy+1,'n2').p(X+14,gy+1,'n2').r(X+6,gy,4,1,'n2'); } else { g.r(X+3,gy-1,4,1,'n2').r(X+9,gy-1,4,1,'n2').r(X+3,gy+2,4,1,'n2').r(X+9,gy+2,4,1,'n2').p(X+3,gy,'n2').p(X+3,gy+1,'n2').p(X+6,gy,'n2').p(X+6,gy+1,'n2').p(X+9,gy,'n2').p(X+9,gy+1,'n2').p(X+12,gy,'n2').p(X+12,gy+1,'n2').r(X+7,gy,2,1,'n2'); } }
  if(opt.headset){   // 6.7: a band over the hair, an ear cup, a boom. Appears and goes in one frame.
    if(side){ g.r(X+5,Y-1,6,1,'n2').r(X+4,Y,1,6,'n2').r(X+3,Y+6,4,5,ink).r(X+4,Y+7,2,3,'n4').r(X+6,Y+11,5,1,'n2').r(X+11,Y+10,2,2,'n2'); }
    else { g.r(X+3,Y-1,10,1,'n2').r(X+1,Y,2,1,'n2').r(X+13,Y,2,1,'n2').r(X,Y+1,1,5,'n2').r(X+15,Y+1,1,5,'n2');
      g.r(X-1,Y+5,3,6,ink).r(X,Y+6,2,4,'n4').r(X+14,Y+5,3,6,ink).r(X+14,Y+6,2,4,'n4');
      if(dir==='s'){ g.r(X+1,Y+11,4,1,'n2').r(X+4,Y+10,2,2,'n2'); } }
  }
}
function figSprite(o,dir,frame,opt={}){
  const flip = dir==='w';
  const k=`fig|${o.id}|${flip?'e':dir}|${frame}|${opt.seated?1:0}|${opt.headset?1:0}|${opt.quiet?1:0}`;
  const base=sprite(k,FW,FH,(g)=>paintFigure(g,o,flip?'e':dir,frame,opt),{people:true,quiet:opt.quiet});
  if(!flip) return base;
  return sprite(k+'|m',FW,FH,(g)=>{ const X=g.x; X.save(); X.translate(FW,0); X.scale(-1,1); X.drawImage(base,0,0); X.restore(); },{raw:true});
}
function portraitURL(o,size){ const b=figSprite(o,'s',0); const c=cv(16,16); const x=c.getContext('2d'); x.drawImage(b,FOX,FOY,16,16,0,0,16,16); return c.toDataURL(); }

/* ----- marks and signals: sprites at art resolution, body plus keyline of the opposite value (4.6) ----- */
function ellipseRing(w,h,th,body,key){
  const c=cv(w+2,h+2), x=c.getContext('2d'); const a=w/2,b=h/2;
  const inside=(i,j,A,B)=>{ const u=(i+0.5-(w+2)/2)/A, v=(j+0.5-(h+2)/2)/B; return u*u+v*v<=1; };
  for(let j=0;j<h+2;j++)for(let i=0;i<w+2;i++){
    const o=inside(i,j,a+1,b+1), m=inside(i,j,a,b), n=inside(i,j,a-th,b-th*(b/a)-0.4);
    if(m&&!n){ x.fillStyle=body; x.fillRect(i,j,1,1); } else if(o&&!m){ x.fillStyle=key; x.fillRect(i,j,1,1); }
  }
  return c;
}
function selfRing(){ return sprite('ring',22,12,(g)=>{ g.x.drawImage(ellipseRing(18,8,2,TOK.signal,TOK.signalKey),1,1); },{raw:true}); }
function shadowSprite(){ return sprite('shadow',12,4,(g)=>{ g.a(2,0,8,1,'n1',1).a(0,1,12,2,'n1',1).a(2,3,8,1,'n1',1); },{raw:true}); }
const PIP = { dnd:['..ooo..','.offfo.','offfffo','owwwwwo','offfffo','.offfo.','..ooo..'], hand:['.o.o.o.','owowowo','owowowo','owwwwwo','owwwwwo','.owwwo.','..ooo..'] };
function pipSprite(kind){ return sprite('pip|'+kind,7,7,(g)=>{ g.grid(0,0,PIP[kind],{o:TOK.markKey,w:TOK.markBlank,f:TOK.dnd}); },{raw:true}); }
function bracketSprite(w,h,th,col,key){
  return sprite(`br|${w}|${h}|${th}|${col}`,w+2,h+2,(g)=>{ const X=g.x, L=6;
    const draw=(c,gr)=>{ X.fillStyle=c; [[0,0,1,1],[w,0,-1,1],[0,h,1,-1],[w,h,-1,-1]].forEach(([x,y,sx,sy])=>{ const x0=sx>0?x:x-L, y0=sy>0?y:y-L; const tx=sx>0?x:x-th, ty=sy>0?y:y-th;
      X.fillRect(1+x0-gr,1+ty-gr,L+2*gr,th+2*gr); X.fillRect(1+tx-gr,1+y0-gr,th+2*gr,L+2*gr); }); };
    draw(key,1); draw(col,0); },{raw:true});
}
function pathDot(){ return sprite('pdot',6,6,(g)=>{ g.r(0,0,6,6,TOK.signalKey).r(1,1,4,4,TOK.signal); },{raw:true}); }
const MARKS = {
  available:['.###.','#####','#####','#####','.###.'], away:['.###.','##..#','##..#','##..#','.###.'], dnd:['.###.','#####','#...#','#####','.###.'],
  offline:['.###.','#...#','#...#','#...#','.###.'], camera:['.....','###.#','#####','###.#','.....'], hand:['#.#.#','#.#.#','#####','.###.','.###.'],
  lock:['.###.','.#.#.','#####','##.##','#####'], calendar:['#.#.#','#####','#...#','#.#.#','#####']
};
/* door plate, 11 x 11, five states (6.1) */
const PLATE = {
  free:['ooooooooooo','owwwwwwwwwo','ownnnnnnnwo','ownnnnnnnwo','ownnnnnnnwo','ownnnnnnnwo','ownnnnnnnwo','ownnnnnnnwo','ownnnnnnnwo','owwwwwwwwwo','ooooooooooo'],
  soon:['ooooooooooo','owwwwwwwwwo','ownnnnsssso'.replace('sssso','ssswo'),'ownnnnnsswo','ownnnnnnswo','ownnnnnnnwo','ownnnnnnnwo','ownnnnnnnwo','ownnnnnnnwo','owwwwwwwwwo','ooooooooooo'],
  booked:['ooooooooooo','owwwwwwwwwo','owmmmmmmmwo','owmgmgmgmwo','owmgggggmwo','owmgmmmgmwo','owmgmmmgmwo','owmgggggmwo','owmmmmmmmwo','owwwwwwwwwo','ooooooooooo'],
  live:['ooooooooooo','owwwwwwwwwo','owmmmmmmmwo','owmmmmmmmwo','owgggggmgwo','owgggggggwo','owgggggmgwo','owmmmmmmmwo','owmmmmmmmwo','owwwwwwwwwo','ooooooooooo'],
  locked:['ooooooooooo','owwwwwwwwwo','owkkkkkkkwo','owkkgggkkwo','owkgkkkgkwo','owkgggggkwo','owkggkggkwo','owkgggggkwo','owkkkkkkkwo','owwwwwwwwwo','ooooooooooo']
};
function plateSprite(state){ return sprite('plate|'+state,11,11,(g)=>{ g.grid(0,0,PLATE[state],{o:TOK.doorOuter,w:TOK.doorInner,n:TOK.doorFree,s:TOK.doorSoon,m:TOK.doorMeeting,k:TOK.doorLocked,g:TOK.doorGlyph}); },{raw:true}); }
const MOON = {
  garnet:['...ooooo...','..ommmmmo..','.ommmmmmmo.','ommoommmmmo','ommoommmmmo','ommmmmmmmmo','ommmmmoommo','ommmmmoommo','.ommmmmmmo.','..ommmmmo..','...ooooo...'],
  opal:['.....oooooo','...oo......','..o........','.o...ooo...','o...ommmo..','o...ommmo..','o...ommmo..','o....ooo...','.o.........','..oo.......','....oooooo.'],
  lapis:['...ooooo...','..ommmoo...','.ommmo.....','ommmo......','ommmo......','ommmo......','ommmo......','ommmo......','.ommmo.....','..ommmoo...','...ooooo...']
};
