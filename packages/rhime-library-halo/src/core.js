/* Original Halo renderer: no React, Shader or Cult UI runtime dependency. */
var LibraryHalo = (function () {
  'use strict';
  const C = typeof LibraryColor !== 'undefined' ? LibraryColor : require('./color.js');
  const clamp = C.clamp;
  const finite = (v, fallback) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
  function representative(palette) {
    if(!Array.isArray(palette)||!palette.length)throw new Error('커버의 색상을 추출하지 못했습니다.');
    let best = palette[0], bestScore = -1;
    palette.forEach((color, index) => {
      // Older callers can supply a ranked palette without area measurements.
      const area = finite(color.coverage, 1 / (index + 1));
      const saturation = clamp(C.toLch(color).c / .14);
      const score = finite(color.score, area * (.40 + .60 * saturation));
      if (score > bestScore) { best = color; bestScore = score; }
    });
    return C.rgb(best);
  }
  function aggregate(albums, limit=8) {
    const seen=new Set(),swatches=[],groups=[];
    for(const album of albums) {
      if(album.included===false)continue;
      if(seen.has(album.id))continue;
      seen.add(album.id);
      const color=C.rgb(album.color),lab=C.toLab(color);
      swatches.push({id:album.id,color,lab});
    }
    // Group by the colour the search bar will show: similar muted source
    // colours can become visibly different after balancing. Keep an average
    // in source space so the final pigment is dark/light balanced only once.
    swatches.sort((a,b)=>a.lab[0]-b.lab[0] || a.lab[1]-b.lab[1] || a.lab[2]-b.lab[2] ||
      (a.id<b.id ? -1 : a.id>b.id ? 1 : 0));
    for (const {id,color,lab} of swatches) {
      const pigmentLab=C.toLab(C.haloPigment(color));
      let nearest=null, best=.065;
      for (const group of groups) {
        const d=distance(group.pigmentLab,pigmentLab);
        if (d<best) { nearest=group; best=d; }
      }
      if (!nearest) { groups.push({color,lab,pigmentLab,weight:1,albumIds:[id]}); continue; }
      nearest.weight++;
      nearest.albumIds.push(id);
      nearest.lab=nearest.lab.map((v,i)=>v+(lab[i]-v)/nearest.weight);
      nearest.color=C.fromLab(nearest.lab);
      nearest.pigmentLab=C.toLab(C.haloPigment(nearest.color));
    }
    if(!groups.length)return [];
    const ranked=groups.sort((a,b)=>b.weight-a.weight),chosen=[ranked[0]];
    while(chosen.length<Math.min(limit,ranked.length)) {
      let next=null,score=-1;
      for(const g of ranked) {
        if(chosen.includes(g))continue;
        const value=Math.min(...chosen.map(v=>distance(g.pigmentLab,v.pigmentLab)))*Math.sqrt(g.weight);
        if(value>score){next=g;score=value;}
      }
      chosen.push(next);
    }
    const result=chosen.map(g=>({color:{...g.color},weight:0,albumIds:[]}));
    for(const group of ranked) {
      let k=0,best=Infinity;
      chosen.forEach((g,i)=>{const d=distance(g.pigmentLab,group.pigmentLab);if(d<best){best=d;k=i;}});
      result[k].weight+=group.weight;result[k].albumIds.push(...group.albumIds);
    }
    return balancePalette(result.sort((a,b)=>C.toLch(a.color).h-C.toLch(b.color).h));
  }
  function balancePalette(groups) {
    return groups.map(group => ({...group, color: C.haloPigment(group.color)}));
  }
  function normalize(value={}) {
    return {width:Math.round(clamp(finite(value.width,260),96,1440)),height:56,
      strength:clamp(finite(value.strength,65),0,100),
      softness:clamp(finite(value.softness,60),0,100),seed:Math.round(clamp(finite(value.seed,0),0,99999)),
      theme:value.theme==='dark'?'dark':'light'};
  }
  function snapshot(settings,palette,phase=0) {
    if(!palette.length)throw new Error('앨범 커버를 먼저 불러와 주세요.');
    return {settings:normalize(settings),palette:palette.map(g=>({color:C.rgb(g.color),weight:Math.max(1,finite(g.weight,1)),albumIds:[...(g.albumIds||[])]})),phase:finite(phase,0)};
  }
  function readPalette(data) {
    const validColor = c => c && ['r','g','b'].every(k => Number.isFinite(c[k]) && c[k]>=0 && c[k]<=1);
    const validAlbum = a => a && typeof a.id==='string' && typeof a.name==='string' && validColor(a.color);
    if (!data || data.format!=='rhime-library-halo' || ![1,2].includes(data.version) ||
        !Array.isArray(data.albums) || !data.albums.length || data.albums.length>100 || !data.albums.every(validAlbum) ||
        !Array.isArray(data.palette) || !data.palette.length || data.palette.length>8 ||
        !data.palette.every(g => g && validColor(g.color) && (g.albumIds == null || Array.isArray(g.albumIds)))) {
      throw new Error('Rhime Library Halo 팔레트 파일을 선택해 주세요.');
    }
    const frame = snapshot(data.settings, data.palette);
    return {
      settings: frame.settings,
      albums: data.albums.map(a => ({id:a.id.slice(0,100), name:a.name.slice(0,200), color:C.rgb(a.color), included:a.included!==false})),
      // v1 stored raw swatches. v2 stores final, editable pigments.
      palette: data.version===1 ? balancePalette(frame.palette) : frame.palette
    };
  }
  function borderTokens(palette) {
    const strongest=palette.reduce((best,g)=>{
      const v=C.toLch(g.color),score=v.c*Math.sqrt(g.weight||1);
      return score>best.score?{...v,score}:best;
    },{c:0,h:0,score:0});
    const tint=clamp(strongest.c/.06);
    return {light:C.hex(C.fromLch({l:.90,c:.016*tint,h:strongest.h})),
      dark:C.hex(C.fromLch({l:.30,c:.022*tint,h:strongest.h})),opacity:100,width:1};
  }
  // A Gaussian-convolved strip, rather than circular pools or a painted shell.
  // This mirrors the reference's two blurred, moving linear-gradient underlays.
  function erf(x) {
    const sign=x<0?-1:1,z=Math.abs(x),t=1/(1+.3275911*z);
    return sign*(1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-z*z));
  }
  function coverage(x,left,right,sigma) {
    return Math.max(0,.5*(erf((x-left)/(Math.SQRT2*sigma))-erf((x-right)/(Math.SQRT2*sigma))));
  }
  function render(frame,scale=3) {
    const s=normalize(frame.settings);
    if(!frame.palette.length)throw new Error('팔레트가 비어 있습니다.');
    scale=clamp(Math.round(finite(scale,3)),1,3);
    const width=s.width*scale,height=56*scale,data=new Uint8ClampedArray(width*height*4);
    const colors=frame.palette.map(g=>g.color);
    const n=colors.length,phase=finite(frame.phase,0),seed=s.seed,blur=56*(.22+.22*s.softness/100);
    const travel=t=>.5-.5*Math.cos(t*Math.PI*2);
    const offset=seed*.79,orderA=colors.map((_,i)=>colors[(i+seed)%n]);
    const orderB=colors.map((_,i)=>colors[(n-1-i+Math.floor(n/2)+seed)%n]);
    const strips=[
      {left:(-.08+.76*travel(phase/6+offset))*s.width,length:s.width*.68,top:56*.62,bottom:56*1.62,opacity:.52,colors:orderA},
      {left:(.65-.60*travel(phase/5+.25+offset))*s.width,length:s.width*.55,top:56*.78,bottom:56*1.55,opacity:.38,colors:orderB}
    ];
    const tables=strips.map(strip=>{
      const row=Array.from({length:width},(_,px)=>{
        const x=(px+.5)/scale;let r=0,g=0,b=0,alpha=0,colorWeight=0;
        strip.colors.forEach((c,i)=>{
          const left=strip.left+i*strip.length/n,right=strip.left+(i+1)*strip.length/n;
          const w=coverage(x,left,right,blur);
          // Keep the wide, soft alpha falloff, but let the nearest swatch
          // contribute more pigment so neighbouring hues stay recognizable.
          const weight=w*w;
          alpha+=w;colorWeight+=weight;r+=weight*c.r;g+=weight*c.g;b+=weight*c.b;
        });
        return {r:r/(colorWeight||1),g:g/(colorWeight||1),b:b/(colorWeight||1),alpha};
      });
      const vertical=Float32Array.from({length:height},(_,py)=>coverage((py+.5)/scale,strip.top,strip.bottom,blur));
      return {row,vertical,opacity:strip.opacity*s.strength/100};
    });
    for(let py=0;py<height;py++)for(let px=0;px<width;px++) {
      let r=0,g=0,b=0,alpha=0;
      for(const table of tables) {
        const color=table.row[px],a=clamp(color.alpha*table.vertical[py]*table.opacity);
        r=color.r*a+r*(1-a);g=color.g*a+g*(1-a);b=color.b*a+b*(1-a);alpha=a+alpha*(1-a);
      }
      const k=(py*width+px)*4,a=Math.round(alpha*255);
      if(a){data[k]=Math.round(clamp(r/alpha)*255);data[k+1]=Math.round(clamp(g/alpha)*255);data[k+2]=Math.round(clamp(b/alpha)*255);data[k+3]=a;}
    }
    return {width,height,data};
  }
  function outline(frame, raster = render(frame)) {
    const {width, height, strength, softness, seed} = frame.settings;
    const row = raster.data.subarray((raster.height - 1) * raster.width * 4);
    const pixelAt = x => Math.round(clamp(x / width) * (raster.width - 1));
    // Walk the lower edge by pigment coverage. A coloured ribbon holds the
    // light longer than a neutral gap, and a monochrome library still moves.
    const inset = Math.min(width * .42, 28 + width * .085);
    const first = pixelAt(inset), last = pixelAt(width - inset);
    const weights = new Float32Array(last - first + 1);
    let mass = 0;
    for (let x = first; x <= last; x++) {
      const i = 4*x, r = row[i], g = row[i+1], b = row[i+2];
      const chroma = (Math.max(r,g,b) - Math.min(r,g,b)) / 108;
      weights[x-first] = row[i+3] * (.16 + .84 * Math.min(1,chroma));
      mass += weights[x-first];
    }
    const angle = frame.phase * (2 * Math.PI / 10) + seed * 2.39996 - Math.PI/2;
    let remaining = mass * (.5 + .24 * Math.sin(angle));
    let center = width / 2;
    for (let x = first; mass > 0 && x <= last; x++) {
      const weight = weights[x-first];
      if (weight && remaining <= weight) {
        center = (x - .5 + remaining / weight) * width / (raster.width - 1);
        break;
      }
      remaining -= weight;
    }
    function pigmentAt(x) {
      const i = 4 * pixelAt(x);
      return row[i + 3] ? {r:row[i]/255, g:row[i+1]/255, b:row[i+2]/255} : frame.palette[0].color;
    }
    const span = Math.min(width * .32, 128);
    const direction = Math.cos(angle);
    // Transparent tips end on the straight part even at the maximum radius.
    const left = Math.min(center - height/2, span * (.94 + .22 * direction));
    const right = Math.min(width - height/2 - center, span * (.94 - .22 * direction));
    const intensity = 1 - Math.pow(1 - strength/100, 1.6);
    const stops = Array.from({length:21}, (_, i) => {
      const t = (i - 10) / 10;
      const x = center + t * (t < 0 ? left : right);
      const falloff = Math.pow(1 - t*t, 3);
      const {l,c,h} = C.toLch(pigmentAt(x));
      // A reflection of the local hue at the crest, with the original tint
      // at the shoulders. Hue and grayscale stay independent of the surface.
      const light = C.fromLch({l:l + .31 * (1-l) * falloff, c:c * (1 + .20*falloff), h});
      return {position:x / width, color:{...light, a:.94 * intensity * falloff}};
    });
    const stroke = {type:'GRADIENT_LINEAR', gradientTransform:[[1,0,0],[0,1,0]], gradientStops:[
      {position:0, color:{...stops[0].color}}, ...stops, {position:1, color:{...stops[stops.length-1].color}}
    ]};

    // A shallow, offset pool of reflected light gives the hairline depth.
    // Figma maps the node's unit square into radial paint space (radius .5).
    const cx = center - direction * Math.min(left, right) * .17, cy = height - .5;
    const rx = Math.min(width * .39, span * 1.24), ry = 11 + 10 * softness/100;
    const tint = pigmentAt(cx);
    const bloom = {type:'GRADIENT_RADIAL', gradientTransform:[
      [width/(2*rx), 0, .5-cx/(2*rx)], [0, height/(2*ry), .5-cy/(2*ry)]
    ], gradientStops:[[0,1],[.18,.88],[.4,.53],[.65,.18],[.84,.038],[1,0]].map(([position, gain]) =>
      ({position, color:{...tint, a:.49 * intensity * gain}}))};
    return {stroke, bloom};
  }
  function fingerprint(data) {
    let hash=2166136261;
    for(let i=0;i<data.length;i++)hash=Math.imul(hash^data[i],16777619);
    return (hash>>>0).toString(16);
  }
  return {MAX_ALBUMS:100,representative,aggregate,normalize,snapshot,readPalette,borderTokens,render,outline,fingerprint};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=LibraryHalo;
