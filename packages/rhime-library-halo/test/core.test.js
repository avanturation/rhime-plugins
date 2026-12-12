const test=require('node:test'),assert=require('node:assert/strict');
const H=require('../src/core'),C=require('../src/color');
const color=C.parseHex;
const albums=['#D86145','#5077CC','#A860AA','#85864B'].map((v,i)=>({id:String(i),name:'Album '+i,color:color(v)}));
test('each unique included album has one vote; duplicate and excluded covers do not inflate weight',()=>{
  const result=H.aggregate([...albums,albums[0],{id:'excluded',color:color('#00FF00'),included:false}]);
  assert.equal(result.reduce((n,g)=>n+g.weight,0),4);
  assert.equal(new Set(result.flatMap(g=>g.albumIds)).size,4);
});
test('related covers group before balancing, while distinct colours keep their hue',()=>{
  const result=H.aggregate([...albums,{id:'near',color:color('#D96046')}]);
  assert.equal(result.length,4);assert.equal(result.find(g=>g.albumIds.includes('near')).weight,2);
  for(const group of result){
    const original=albums.find(a=>a.id===group.albumIds[0]);
    const from=C.toLch(original.color), to=C.toLch(group.color);
    assert.ok(Math.abs((to.h-from.h+540)%360-180)<1);
  }
});
test('large libraries reduce to eight source colours while retaining every album contribution',()=>{
  const many=Array.from({length:100},(_,i)=>({id:String(i),color:C.fromLch({l:.3+(i%4)*.15,c:.14,h:i*137.5})}));
  const result=H.aggregate(many);assert.ok(result.length<=8);assert.equal(result.reduce((n,g)=>n+g.weight,0),100);
  assert.equal(new Set(result.flatMap(g=>g.albumIds)).size,100);
});
test('representative prefers prominent colour over white typography and monochrome stays neutral',()=>{
  assert.equal(C.hex(H.representative([color('#FFFFFF'),color('#BB4567'),color('#080808')])),'#BB4567');
  const rep=H.representative([color('#D0D0D0'),color('#090909')]);assert.equal(rep.r,rep.g);assert.equal(rep.g,rep.b);
  const rendered=H.render(H.snapshot({},H.aggregate([{id:'gray',color:rep}])));
  // A neutral artwork never acquires an arbitrary coloured wash.
  const k=(100*rendered.width+300)*4;assert.equal(rendered.data[k],rendered.data[k+1]);assert.equal(rendered.data[k+1],rendered.data[k+2]);
});
test('export is exactly 56px high at 3x, with colour alpha and no opaque surface',()=>{
  const r=H.render(H.snapshot({height:99,radius:28,rim:3},H.aggregate(albums)));
  assert.equal(r.width,780);assert.equal(r.height,168);
  let top=0,bottom=0,max=0;
  for(let x=0;x<r.width;x++){top+=r.data[x*4+3];bottom+=r.data[((r.height-1)*r.width+x)*4+3];}
  for(let i=3;i<r.data.length;i+=4)max=Math.max(max,r.data[i]);
  assert.ok(max>30&&max<255);assert.ok(bottom>top*3);
  // The lower left corner retains pigment: no rounded clipping or rim mask.
  assert.ok(r.data[((r.height-1)*r.width)*4+3]>0);
});
test('light and dark are preview backgrounds only; PNG bytes stay identical',()=>{
  const p=H.aggregate(albums);
  assert.deepEqual(H.render(H.snapshot({theme:'light'},p,3)).data,H.render(H.snapshot({theme:'dark'},p,3)).data);
});
test('animation changes the colour underlay while retaining 56px export size',()=>{
  const p=H.aggregate(albums),a=H.render(H.snapshot({},p,0)),b=H.render(H.snapshot({},p,2));
  assert.equal(a.width,b.width);assert.equal(a.height,b.height);
  let delta=0;for(let i=0;i<a.data.length;i++)delta+=Math.abs(a.data[i]-b.data[i]);
  assert.ok(delta>100000);
});
test('zero strength is fully transparent, without white or dark surface pixels',()=>{
  const r=H.render(H.snapshot({strength:0},H.aggregate(albums)));
  assert.ok(r.data.every(v=>v===0));
});
test('border suggestions provide separate light and dark hex values without drawing them',()=>{
  const t=H.borderTokens(H.aggregate(albums));
  assert.match(t.light,/^#[0-9A-F]{6}$/);assert.match(t.dark,/^#[0-9A-F]{6}$/);
  assert.ok(C.toLch(C.parseHex(t.light)).l>.8);assert.ok(C.toLch(C.parseHex(t.dark)).l<.4);
  assert.equal(t.width,1);assert.equal(t.opacity,100);
});
test('capture metadata is independent of subsequent settings and palette edits',()=>{
  const s={width:260,height:56},p=H.aggregate(albums),f=H.snapshot(s,p,8);s.width=999;p[0].color.r=0;p[0].albumIds.push('later');
  assert.equal(f.settings.width,260);assert.equal(f.phase,8);assert.ok(!f.palette[0].albumIds.includes('later'));
});
test('invalid dimensions are bounded and transparent images fail cleanly',()=>{
  const s=H.normalize({width:Infinity,height:-100,radius:1000,rim:50,strength:NaN});assert.equal(s.width,260);assert.equal(s.height,56);assert.equal(s.radius,undefined);assert.equal(s.rim,undefined);
  assert.throws(()=>C.extractPalette(new Uint8ClampedArray(40)),/불투명/);
});

test('outline follows the captured bottom colours and coverage, without a white mix',()=>{
  const f=H.snapshot({},H.aggregate(albums),2),r=H.render(f),g=H.outline(f,r);
  assert.equal(g.type,'GRADIENT_LINEAR');assert.equal(g.gradientStops.length,33);
  g.gradientStops.forEach(stop=>{
    const x=Math.round(stop.position*(r.width-1)),k=((r.height-1)*r.width+x)*4;
    assert.equal(stop.color.r,r.data[k]/255);assert.equal(stop.color.g,r.data[k+1]/255);assert.equal(stop.color.b,r.data[k+2]/255);
    assert.equal(stop.color.a,Math.min(1,r.data[k+3]/255*2.2));
  });
  assert.deepEqual(H.outline(f),g);
});
test('outline is independent of preview theme and vanishes with colour strength zero',()=>{
  const p=H.aggregate(albums);
  assert.deepEqual(H.outline(H.snapshot({theme:'light'},p,2)),H.outline(H.snapshot({theme:'dark'},p,2)));
  assert.ok(H.outline(H.snapshot({strength:0},p)).gradientStops.every(s=>s.color.a===0));
});

function coverPixels(swatches) {
  const pixels = [];
  for (const [hex, count] of swatches) {
    const rgb = Object.values(color(hex)).map(channel => Math.round(255 * channel));
    for (let i=0; i<count; i++) pixels.push(...rgb, 255);
  }
  return Uint8ClampedArray.from(pixels);
}

test('cover area beats a tiny saturated logo while a substantial colour on white still wins', () => {
  const covers = [
    {swatches: [['#647E8C',94], ['#FF0066',6]], expected: '#647E8C'},
    {swatches: [['#535D64',84], ['#67FF31',16]], expected: '#535D64'},
    {swatches: [['#A6A6A6',98], ['#FF0066',2]], expected: '#A6A6A6'},
    {swatches: [['#FFFFFF',65], ['#111111',10], ['#AB5E85',25]], expected: '#AB5E85'}
  ];
  for (const {swatches, expected} of covers) {
    const rep = H.representative(C.extractPalette(coverPixels(swatches)));
    assert.equal(C.hex(rep), expected);
  }
});

test('the same transparent pixels carry a muted cover hue over light and dark', () => {
  for (const hex of ['#647E8C','#635346','#746577','#62805F']) {
    const original = H.representative(C.extractPalette(coverPixels([[hex,90],['#EEEEEE',10]])));
    const palette = H.aggregate([{id:'cover', color:original}]);
    const pigment = C.toLch(palette[0].color);
    assert.ok(pigment.c > C.toLch(original).c * 1.6);
    const raster = H.render(H.snapshot({},palette),1);
    const k = 4 * ((raster.height-1)*raster.width + raster.width/2);
    const opacity = raster.data[k+3]/255;
    const distances = [242,13].map(gray => {
      const channel = i => (raster.data[k+i]*opacity + gray*(1-opacity)) / 255;
      const rgb = {r:channel(0),g:channel(1),b:channel(2)};
      assert.ok(C.toLch(rgb).c > .018, 'pigment should read as coloured on both surfaces');
      const base = C.toLab({r:gray/255,g:gray/255,b:gray/255});
      return Math.hypot(...C.toLab(rgb).map((value,i)=>value-base[i]));
    });
    const ratio = distances[1]/distances[0];
    assert.ok(ratio > .8 && ratio < 1.45, 'dark and light should have similar perceived emphasis');
  }
});

test('v1 saved colours are balanced once; v2 swatches and manual edits render verbatim', () => {
  const raw = color('#647E8C'), album = {id:'one',name:'Cover',color:raw};
  const file = {format:'rhime-library-halo',version:1,settings:{theme:'dark'},albums:[album],
    palette:[{color:raw,weight:1,albumIds:['one']}]};
  const migrated = H.readPalette(file);
  assert.deepEqual(migrated.palette,H.aggregate([album]));
  assert.deepEqual(migrated.albums[0].color,raw);
  assert.notEqual(C.hex(migrated.palette[0].color),C.hex(raw));
  const saved = {...file,version:2,palette:migrated.palette};
  assert.deepEqual(H.readPalette(saved).palette,migrated.palette);
  saved.palette[0].color = color('#382742');
  const raster=H.render(H.snapshot({},H.readPalette(saved).palette),1);
  const k=4*((raster.height-1)*raster.width + raster.width/2);
  assert.deepEqual([...raster.data.slice(k,k+3)],[0x38,0x27,0x42]);
});
