/* ---------- Palette "Kontor 53" (03 section 4): painted by key, never by hex ---------- */
const PAL = {
  n0:'#10131c',n1:'#1b2030',n2:'#2f374b',n3:'#4b566e',n4:'#707c94',n5:'#9aa5b8',n6:'#c3cad7',n7:'#e2e6ed',n8:'#f6f7f9',
  a1:'#17807a',a2:'#35d2c1',a3:'#b4f1e8',
  k1:'#4e2229',k2:'#7d3530',k3:'#a64c3b',k4:'#c7704f',k5:'#e2a37e',
  w1:'#4d3327',w2:'#7c5439',w3:'#aa784a',w4:'#cd9e64',w5:'#e7c68f',w6:'#f4e3bd',
  fo1:'#d3bf9c',fo2:'#e3d3b3',fo3:'#ecdfc4',
  s1:'#b9b4a8',s2:'#d6d2c8',s3:'#ebe8e0',
  y1:'#8a5a1c',y2:'#c98500',y3:'#eda100',y4:'#ffe08a',y5:'#fff4cf',
  p1:'#1f4a3c',p2:'#2f7350',p3:'#4fa062',p4:'#8ccb7a',
  l1:'#b5cd9f',l2:'#cddcb6',
  c1:'#9a3a22',c2:'#eb6834',c3:'#f6a37c',
  v1:'#3b2f8f',v2:'#6250d6',v3:'#a79ff0',
  r1:'#b0507a',r2:'#e87ba4',r3:'#f6bcd0',
  g1:'#2c5d7c',g2:'#5b9dbd',g3:'#a5d3e4',g4:'#e0f2f6',
  /* named floors of 4.2 (not new colours: the table's own values) */
  bay1:'#d5e1e6',bay2:'#ecdde3',bay3:'#d6e4d3',bay4:'#ece4cf',
  cgreen:'#d5e0d0',cviolet:'#dbd8ee',rugB:'#cfd6e6',rugH:'#ead5c6'
};
const SKIN = [['#f6d8c0','#dfae92'],['#ebbf98','#cf9670'],['#d39f72','#b17a52'],['#b07a4f','#8c5a38'],['#8a5636','#683c26'],['#5c3826','#432619']];
const HAIR = [['#10131c','#23212b','#4b566e'],['#4d3327','#7c5439','#aa784a'],['#9a3a22','#cf7a32','#eda100'],['#c98500','#e3bf6a','#f4e3bd'],
  ['#7d3530','#a64c3b','#c7704f'],['#707c94','#9aa5b8','#c3cad7'],['#c3cad7','#e2e6ed','#f6f7f9'],['#b0507a','#e87ba4','#f6bcd0'],
  ['#16337a','#3b6fd6','#6cc0ff'],['#2b1d1a','#4d3327','#7c5439'],['#4e2229','#7d3530','#aa784a'],['#17807a','#35d2c1','#b4f1e8']];
const TOPS = [['#17807a','#2a9d94'],['#9a3a22','#eb6834'],['#16337a','#2d4f9e'],['#c98500','#eda100'],['#3b2f8f','#6250d6'],['#1f4a3c','#2f7350'],
  ['#1b2030','#2f374b'],['#c3cad7','#f6f7f9'],['#7d3530','#a64c3b'],['#5b9dbd','#a5d3e4'],['#b0507a','#e87ba4'],['#4d3327','#7c5439']];
const BOTTOMS = [['#1b2030','#2f374b'],['#4b566e','#707c94'],['#16337a','#2d4f9e'],['#4d3327','#7c5439'],['#2c2f52','#4a4e79'],['#b9b4a8','#8f927e'],['#4e2229','#7d3530'],['#c3cad7','#e2e6ed']];
const SHOES = ['#1b2030','#f6f7f9','#7c5439','#eb6834','#2d4f9e'];

/* colour maths */
const h2r = h => [parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
const r2h = c => '#'+c.map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('');
const mixHex = (a,b,t) => { const A=h2r(a),B=h2r(b); return r2h([A[0]+(B[0]-A[0])*t,A[1]+(B[1]-A[1])*t,A[2]+(B[2]-A[2])*t]); };
const s2l = v => { v/=255; return v<=0.04045? v/12.92 : Math.pow((v+0.055)/1.055,2.4); };
const l2s = v => 255*(v<=0.0031308? 12.92*v : 1.055*Math.pow(Math.max(v,0),1/2.4)-0.055);
function toLab(h){ const [r,g,b]=h2r(h).map(s2l);
  const l=Math.cbrt(0.4122214708*r+0.5363325363*g+0.0514459929*b), m=Math.cbrt(0.2119034982*r+0.6806995451*g+0.1073969566*b), s=Math.cbrt(0.0883024619*r+0.2817188376*g+0.6299787005*b);
  return [0.2104542553*l+0.7936177850*m-0.0040720468*s, 1.9779984951*l-2.4285922050*m+0.4505937099*s, 0.0259040371*l+0.7827717662*m-0.8086757660*s]; }
function fromLab([L,a,b]){ const l=(L+0.3963377774*a+0.2158037573*b)**3, m=(L-0.1055613458*a-0.0638541728*b)**3, s=(L-0.0894841775*a-1.2914855480*b)**3;
  return r2h([l2s(4.0767416621*l-3.3077115913*m+0.2309699292*s), l2s(-1.2684380046*l+2.6097574011*m-0.3413193965*s), l2s(-0.0041960863*l-0.7034186147*m+1.7076147010*s)]); }
/* 03 4.4: the Evening starting values, computed in OKLab */
const eveWorld = h => { const [L,a,b]=toLab(h); return fromLab([0.12+0.36*L, 0.75*a-0.004, 0.75*b-0.028]); };
const evePeople = h => { const [L,a,b]=toLab(h); return fromLab([0.20+0.62*L, 0.9*a-0.002, 0.9*b-0.014]); };
const lum = h => { const [r,g,b]=h2r(h).map(s2l); return 0.2126*r+0.7152*g+0.0722*b; };

const EMISSIVE = {y4:1,y5:1};
const pcache = new Map();
/* P(theme, {quiet, people}) -> function(keyOrHex) -> hex. Plan paints Day and is post-processed per sprite. */
function mkP(theme, o={}){
  const id = theme+'|'+(o.quiet?1:0)+'|'+(o.people?1:0);
  let m = pcache.get(id); if(!m){ m=new Map(); pcache.set(id,m); }
  return k => {
    let v = m.get(k); if(v) return v;
    let h = PAL[k] || k;
    if(h[0] !== '#'){ return h; }
    if(o.quiet) h = mixHex(h, PAL.n5, 0.45);
    if(theme==='evening'){ if(!(EMISSIVE[k] && !o.quiet)) h = o.people ? evePeople(h) : eveWorld(h); }
    m.set(k,h); return h;
  };
}
