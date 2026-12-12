/* Library Halo cover sampling and perceptual colour helpers. */
var LibraryColor = (function () {
  'use strict';
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const finite = (v, fallback) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  const linear = (v) => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  const gamma = (v) => v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  const rgb = (c) => ({ r: clamp(finite(c && c.r, 0)), g: clamp(finite(c && c.g, 0)), b: clamp(finite(c && c.b, 0)) });
  function toLab(c) {
    const r = linear(c.r), g = linear(c.g), b = linear(c.b);
    const l = Math.cbrt(0.4122214708*r + 0.5363325363*g + 0.0514459929*b);
    const m = Math.cbrt(0.2119034982*r + 0.6806995451*g + 0.1073969566*b);
    const s = Math.cbrt(0.0883024619*r + 0.2817188376*g + 0.6299787005*b);
    return [0.2104542553*l + 0.793617785*m - 0.0040720468*s,
      1.9779984951*l - 2.428592205*m + 0.4505937099*s,
      0.0259040371*l + 0.7827717662*m - 0.808675766*s];
  }
  function rawFromLab(v) {
    const l = Math.pow(v[0] + 0.3963377774*v[1] + 0.2158037573*v[2], 3);
    const m = Math.pow(v[0] - 0.1055613458*v[1] - 0.0638541728*v[2], 3);
    const s = Math.pow(v[0] - 0.0894841775*v[1] - 1.291485548*v[2], 3);
    return {r: gamma(4.0767416621*l - 3.3077115913*m + 0.2309699292*s),
      g: gamma(-1.2684380046*l + 2.6097574011*m - 0.3413193965*s),
      b: gamma(-0.0041960863*l - 0.7034186147*m + 1.707614701*s)};
  }
  const fromLab = v => rgb(rawFromLab(v));
  function toLch(c) {
    const [l,a,b]=toLab(c),chroma=Math.hypot(a,b);
    return {l,c:chroma,h:chroma<.00001?0:(Math.atan2(b,a)*180/Math.PI+360)%360};
  }
  // Reduce chroma at a fixed lightness/hue instead of clipping RGB channels.
  function fromLch({l,c,h}) {
    l=clamp(l);c=Math.max(0,c);const angle=h*Math.PI/180;
    const convert=chroma=>rawFromLab([l,chroma*Math.cos(angle),chroma*Math.sin(angle)]);
    const fits=v=>Object.values(v).every(n=>n>=0&&n<=1);
    let value=convert(c);if(fits(value))return value;
    let low=0,high=c;
    for(let i=0;i<24;i++){const mid=(low+high)/2;if(fits(convert(mid)))low=mid;else high=mid;}
    return rgb(convert(low));
  }

  // Measure the pigment after normal sRGB alpha compositing, where the halo
  // is usually about 30% opaque. One resulting RGB works on both surfaces.
  const surfaces = [13/255, 242/255].map(gray => ({
    gray, lab: toLab({r: gray, g: gray, b: gray})
  }));
  function contrastOnSurface(pigment, {gray, lab}) {
    const over = channel => gray + .30 * (channel - gray);
    const [l, a, b] = toLab({r: over(pigment.r), g: over(pigment.g), b: over(pigment.b)});
    return Math.hypot(l - lab[0], a - lab[1], b - lab[2]);
  }
  function haloPigment(color) {
    const {l, c, h} = toLch(color);
    // Lift muted but chromatic artwork without turning gray JPEG noise into a hue.
    const boost = .15 * (1 - Math.exp(-Math.max(0, c - .012) / .055));
    const chroma = c < .01 ? 0 : Math.min(.28, c + boost);
    // Retain some of the cover's original light/dark character.
    const targetRatio = 1 + .35 * l;
    let low = .48, high = .75;
    for (let i = 0; i < 9; i++) {
      const mid = (low + high) / 2;
      const pigment = fromLch({l: mid, c: chroma, h});
      if (contrastOnSurface(pigment, surfaces[0]) > targetRatio * contrastOnSurface(pigment, surfaces[1])) high = mid;
      else low = mid;
    }
    return fromLch({l: (low + high) / 2, c: chroma, h});
  }
  const hex = (c) => '#' + [c.r,c.g,c.b].map(v => Math.round(clamp(v)*255).toString(16).padStart(2,'0')).join('').toUpperCase();
  function parseHex(v) {
    if (!/^#?[0-9a-f]{6}$/i.test(v)) throw new Error('6자리 HEX 색상을 입력해 주세요.');
    const s = v.replace('#','');
    return {r: parseInt(s.slice(0,2),16)/255, g: parseInt(s.slice(2,4),16)/255, b: parseInt(s.slice(4,6),16)/255};
  }
  const hueBins = 36;
  const tilesPerSide = 4, tileCount = tilesPerSide**2;

  function pixelSwatch(r, g, b) {
    const color = {r:r/255, g:g/255, b:b/255};
    const [lightness, a, labB] = toLab(color);
    const chroma = Math.hypot(a, labB);
    // Near black and paper white, tiny channel differences are often noise.
    const neutralFloor = .012 + .011 * clamp((Math.abs(lightness-.53)-.26)/.23);
    const hue = (Math.atan2(labB,a)/(2*Math.PI) + 1) % 1;
    const bin = chroma < neutralFloor ? hueBins : Math.round(hue*hueBins) % hueBins;
    return {color, lightness, a, b:labB, chroma, bin, area:0};
  }

  function weightedQuantile(swatches, channel, remaining) {
    const sorted = swatches.slice().sort((a,b) => a[channel]-b[channel]);
    for (const s of sorted) {
      remaining -= s.area;
      if (remaining <= 0) return s[channel];
    }
    return sorted[sorted.length-1][channel];
  }

  function familyColor(swatches, area, neutral) {
    const lightness = weightedQuantile(swatches,'lightness',area*(neutral ? .5 : .56));
    if (neutral) {
      const gray = gamma(lightness**3);
      return {r:gray,g:gray,b:gray};
    }
    // Choose a vivid tint near the area's average so a small, brighter logo
    // in the same hue cannot set the saturation of the whole family.
    let a = 0, b = 0;
    for (const s of swatches) { a += s.area*s.a; b += s.area*s.b; }
    const averageChroma = Math.hypot(a,b)/area;
    const chroma = Math.min(weightedQuantile(swatches,'chroma',area*.92), averageChroma+.055);
    const angle = Math.atan2(b,a);
    const targetA = chroma*Math.cos(angle), targetB = chroma*Math.sin(angle);
    let best = swatches[0], nearest = Infinity;
    for (const s of swatches) {
      const distance = (.27*(s.lightness-lightness))**2 + (s.a-targetA)**2 + (s.b-targetB)**2;
      if (distance < nearest || (distance === nearest && s.area > best.area)) {
        best = s;
        nearest = distance;
      }
    }
    return best.color;
  }

  function sampleBlock(data,start,end,index) {
    let alpha = 0;
    for (let p=start; p<end; p++) alpha += data[4*p+3];
    // Vary the offset between blocks so fine print cannot always land in
    // the same column. Transparent RGB never becomes the block's swatch.
    let target = ((index+.5)*.61803398875 % 1)*alpha;
    let p = start;
    while (p+1<end && target>=data[4*p+3]) {
      target -= data[4*p+3];
      p++;
    }
    return {p,area:alpha/255};
  }

  function extractPalette(data, count=5, width) {
    // The UI supplies a 96px thumbnail. Read every pixel, including alternating
    // columns, and let a translucent edge contribute only its visible area.
    const pixels = Math.floor(data.length/4);
    const step = Math.max(1,Math.ceil(pixels/16384));
    const useTiles = Number.isInteger(width) && width > 0 && pixels % width === 0;
    const height = useTiles ? pixels/width : 1;
    const tiles = new Float64Array(tileCount);
    const bins = Array.from({length:hueBins+1}, () => ({
      samples:[], area:0, evidence:0, tiles:new Float64Array(tileCount)
    }));
    const colors = new Map();
    let totalArea = 0;
    for (let start=0; start<pixels; start+=step) {
      let p = start, area = data[4*p+3]/255;
      if (step>1) {
        const block = sampleBlock(data,start,Math.min(start+step,pixels),start/step);
        p = block.p;
        area = block.area;
      }
      if (!area) continue;
      const i = 4*p;
      const key = (data[i]<<16) | (data[i+1]<<8) | data[i+2];
      let sample = colors.get(key);
      if (!sample) {
        sample = pixelSwatch(data[i],data[i+1],data[i+2]);
        colors.set(key,sample);
        bins[sample.bin].samples.push(sample);
      }
      const tileY = useTiles ? Math.floor(tilesPerSide*Math.floor(p/width)/height) : 0;
      const tileX = useTiles ? Math.floor(tilesPerSide*(p%width)/width) : 0;
      const tile = tileY*tilesPerSide + tileX;
      const bin = bins[sample.bin];
      sample.area += area;
      bin.area += area;
      bin.evidence += area * (.50 + .50*clamp((sample.chroma-.012)/.13));
      bin.tiles[tile] += area;
      tiles[tile] += area;
      totalArea += area;
    }
    if (!totalArea) throw new Error('불투명한 이미지 픽셀이 없습니다. 다른 커버를 선택해 주세요.');

    const candidates = [];
    function addFamily(members, neutral=false) {
      const samples = members.flatMap(bin=>bin.samples);
      if (!samples.length) return;
      const area = members.reduce((sum,bin)=>sum+bin.area,0);
      const coverage = area/totalArea;
      // A motif repeated across the cover counts a little more than a corner
      // logo of the same area. Transparent padding never adds any votes.
      let spread = 0;
      for (let t=0; t<tileCount; t++) {
        const local = members.reduce((sum,bin)=>sum+bin.tiles[t],0);
        spread += Math.min(local,tiles[t]*.12);
      }
      spread /= totalArea*.12;
      const evidence = members.reduce((sum,bin)=>sum+bin.evidence,0) / totalArea;
      const score = neutral ? coverage*.10 : evidence*(.82+.32*spread);
      candidates.push({...familyColor(samples,area,neutral), coverage, score});
    }
    addFamily([bins[hueBins]],true);

    // Smooth around the hue circle before choosing each family, so reds on
    // either side of 0° and differently lit areas can vote for one ink.
    const remaining = bins.slice(0,hueBins);
    const at = (center,offset) => (center+offset+hueBins)%hueBins;
    while (remaining.some(bin=>bin && bin.area)) {
      let peak = 0, peakMass = -1;
      for (let center=0; center<hueBins; center++) {
        let mass = 0;
        for (let offset=-3; offset<=3; offset++) {
          const bin = remaining[at(center,offset)];
          if (bin) mass += bin.evidence*(4-Math.abs(offset));
        }
        if (mass > peakMass) { peak = center; peakMass = mass; }
      }
      const members = [];
      for (let offset=-3; offset<=3; offset++) {
        const i = at(peak,offset);
        if (remaining[i] && remaining[i].area) members.push(remaining[i]);
        remaining[i] = null;
      }
      addFamily(members);
    }
    candidates.sort((a,b)=>b.score-a.score || b.coverage-a.coverage);
    const result = candidates.slice(0,count);
    while (result.length<count) result.push({...candidates[result.length % candidates.length], coverage:0, score:0});
    return result;
  }
  return {clamp,rgb,toLab,fromLab,toLch,fromLch,haloPigment,hex,parseHex,extractPalette};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=LibraryColor;
