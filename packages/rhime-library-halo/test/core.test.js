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

test('one hairline highlight tapers to transparent and reflects the local hue at every stop', () => {
  const frame = H.snapshot({}, H.aggregate(albums), 2);
  const raster = H.render(frame), beam = H.outline(frame, raster);
  const stops = beam.stroke.gradientStops;
  assert.deepEqual(H.outline(frame), beam);
  assert.equal(beam.stroke.type, 'GRADIENT_LINEAR');
  const peak = stops.reduce((best,s) => s.color.a > best.color.a ? s : best);
  assert.ok(peak.color.a > .65 && peak.color.a < .9);
  assert.equal(stops[0].color.a, 0); assert.equal(stops.at(-1).color.a, 0);
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i-1], b = stops[i];
    assert.ok(a.position < b.position);
    assert.ok(b.position <= peak.position ? b.color.a >= a.color.a : b.color.a <= a.color.a);
  }
  for (const {position,color} of stops.filter(s => s.color.a > .01)) {
    const x = Math.round(position * (raster.width-1)), k = 4*((raster.height-1)*raster.width+x);
    const original = C.toLch({r:raster.data[k]/255,g:raster.data[k+1]/255,b:raster.data[k+2]/255});
    const reflected = C.toLch(color);
    if (original.c > .005) assert.ok(Math.abs((reflected.h-original.h+540)%360-180) < 1);
    assert.ok(reflected.l >= original.l-.00001);
    if (color === peak.color) assert.ok(reflected.l-original.l > .07);
  }
});

test('native bloom fades vertically from the same lower-edge highlight and leaves the text area clear', () => {
  const p = H.aggregate(albums);
  for (const width of [96,260,953,1440]) {
    const frame = H.snapshot({width},p,1.3);
    const raster = H.render(frame), {stroke,bloom} = H.outline(frame,raster);
    const peak = stroke.gradientStops.reduce((a,b) => a.color.a > b.color.a ? a : b);
    const [[sx,,tx],[,sy,ty]] = bloom.gradientTransform;
    const x = (.5-tx)/sx, y = (.5-ty)/sy;
    assert.ok(Math.abs(x-peak.position) * width < 22);
    const k = 4*((raster.height-1)*raster.width+Math.round(x*(raster.width-1)));
    const tint=bloom.gradientStops[0].color;
    assert.deepEqual([tint.r,tint.g,tint.b], [...raster.data.slice(k,k+3)].map(v=>v/255));
    assert.ok(Math.abs(y*56-55.5) < 1e-8);
    assert.equal(bloom.type,'GRADIENT_RADIAL');
    assert.ok(Math.abs(sy*.5+ty-.5) > .5);
    const stops = bloom.gradientStops;
    assert.ok(stops[0].color.a > .2 && stops[0].color.a < peak.color.a);
    assert.ok(stops.every((s,i) => !i || s.color.a < stops[i-1].color.a));
    assert.equal(stops.at(-1).color.a,0);
    assert.ok(stroke.gradientStops.filter(s=>s.color.a>0).every(s=>s.position*width>28 && s.position*width<width-28));
  }
});

test('beam tracks pigment movement, is theme independent and vanishes at zero strength', () => {
  const p = H.aggregate(albums);
  const make = (phase, settings={}) => H.outline(H.snapshot(settings,p,phase));
  assert.deepEqual(make(2,{theme:'light'}),make(2,{theme:'dark'}));
  for (const paint of Object.values(make(2,{strength:0}))) assert.ok(paint.gradientStops.every(s=>s.color.a===0));
  const crest = beam => beam.stroke.gradientStops.reduce((a,b)=>a.color.a>b.color.a?a:b).position;
  const positions = Array.from({length:10},(_,second)=>crest(make(second)));
  assert.ok(Math.max(...positions)-Math.min(...positions) > .25);
  const frame = H.snapshot({},p,0);
  const strip = (center) => {
    const width=260, data=new Uint8ClampedArray(4*width);
    for (let x=0; x<width; x++) data.set([126,126,126,Math.round(225*Math.exp(-(((x-center)/28)**2)))],4*x);
    return H.outline(frame,{width,height:1,data});
  };
  assert.ok(crest(strip(176))-crest(strip(84)) > .3);
  for (const paint of Object.values(strip(100))) {
    for (const {color} of paint.gradientStops.filter(s=>s.color.a>.05)) {
      const channels = [color.r,color.g,color.b].map(v=>Math.round(v*255));
      assert.equal(channels[0],channels[1]);assert.equal(channels[1],channels[2]);
    }
  }
});

function coverPixels(swatches) {
  const pixels = [];
  for (const [hex, count] of swatches) {
    const rgb = Object.values(color(hex)).map(channel => Math.round(255 * channel));
    for (let i=0; i<count; i++) pixels.push(...rgb, 255);
  }
  return Uint8ClampedArray.from(pixels);
}

function thumbnail(pixel) {
  const data = new Uint8ClampedArray(96*96*4);
  for (let y=0; y<96; y++) for (let x=0; x<96; x++) {
    const [r,g,b,a=255] = pixel(x,y);
    data.set([r,g,b,a],4*(96*y+x));
  }
  return data;
}

test('shaded artwork pools hue across 0 degrees and picks a colour present in the group', () => {
  const ink = (h,l,c) => Object.values(C.fromLch({h,l,c})).map(v=>Math.round(255*v));
  const reds = [[356,.36],[8,.52],[3,.65],[12,.77]].map(([h,l])=>ink(h,l,.12));
  const blue = ink(240,.55,.14);
  const data = thumbnail(x => x<64 ? reds[Math.floor(x/16)] : blue);
  const palette = C.extractPalette(data,5,96);
  assert.ok(Math.abs(palette[0].coverage-2/3) < 1e-8);
  const source = Object.values(H.representative(palette)).map(v=>Math.round(255*v));
  assert.ok(reds.some(c=>c.every((value,i)=>value===source[i])));
  assert.ok(Math.abs(palette.reduce((sum,s)=>sum+s.coverage,0)-1) < 1e-8);
});

test('alternating print columns give identical colours and coverage after a one-pixel shift', () => {
  const stripes = [[184,69,119],[175,218,213]];
  const palette = offset => C.extractPalette(thumbnail(x=>stripes[(x+offset)%2]),5,96);
  const first = palette(0);
  assert.deepEqual(first,palette(1));
  assert.equal(C.hex(H.representative(first)),'#B84577');
  assert.deepEqual(first.filter(s=>s.coverage).map(s=>s.coverage),[.5,.5]);
});

test('a recurring printed accent has more support than a small corner badge of the same area', () => {
  const swatch = testPixel => H.representative(C.extractPalette(thumbnail((x,y) =>
    testPixel(x,y) ? [201,55,80] : [176,176,176]),5,96));
  // 896 accent pixels in each image, either confined to one corner or in all 16 tiles.
  assert.equal(C.hex(swatch((x,y)=>x<28 && y<32)),'#B0B0B0');
  assert.equal(C.hex(swatch((x,y)=>x%24<7 && y%24<8)),'#C93750');
});

test('hidden RGB carries no vote and translucent art contributes in proportion to opacity', () => {
  const data=thumbnail(x=>x<72 ? [0,255,0,0] : x<84 ? [0,100,200,16] : [220,87,116,64]);
  const palette=C.extractPalette(data,5,96);
  assert.equal(C.hex(H.representative(palette)),'#DC5774');
  assert.ok(Math.abs(palette[0].coverage-.8)<1e-8);
  assert.ok(Math.abs(palette[1].coverage-.2)<1e-8);
});

test('a small vivid logo of the same hue cannot set the saturation of a muted cover', () => {
  const swatches=[[C.hex(C.fromLch({l:.58,c:.035,h:350})),90],[C.hex(C.fromLch({l:.58,c:.20,h:350})),10]];
  assert.equal(C.hex(H.representative(C.extractPalette(coverPixels(swatches)))),swatches[0][0]);
});

test('large, mostly transparent sources retain their single visible pixel during subsampling', () => {
  const data = new Uint8ClampedArray(256*256*4);
  data.set([51,118,136,30],4*(256*170+15));
  const palette = C.extractPalette(data,5,256);
  assert.equal(C.hex(H.representative(palette)),'#337688');
  assert.equal(palette[0].coverage,1);
});

test('library clustering averages near covers and stays identical when import order changes', () => {
  const swatches=['#AD5264','#A95260','#AD5461','#487E99'];
  const collection=swatches.map((hex,i)=>({id:String(i),color:color(hex)}));
  const p=H.aggregate(collection), pink=p.find(g=>g.weight===3);
  assert.deepEqual(H.aggregate(collection.slice().reverse()),p);
  const labs=collection.slice(0,3).map(a=>C.toLab(a.color));
  const mean=labs[0].map((_,i)=>labs.reduce((sum,lab)=>sum+lab[i],0)/3);
  assert.equal(C.hex(pink.color),C.hex(C.haloPigment(C.fromLab(mean))));
  const large=Array.from({length:25},(_,i)=>({id:String(i),color:C.fromLch({l:.4+(i%3)*.14,c:.14,h:i*47})}));
  assert.deepEqual(H.aggregate(large.slice().reverse()),H.aggregate(large));
  const warm=[{id:'peach',color:color('#D4917A')},{id:'ochre',color:color('#C59155')}];
  assert.equal(H.aggregate(warm).length,2);
});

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
