// The preview and the driver use the same coordinates in the game's backing canvas.
const Planner = (() => {
  const presets = [
    {size:3, step:24, colors:8},
    {size:2, step:16, colors:14},
    {size:1, step:10, colors:24}
  ];
  const diameter = [4,12,20,28,36];
  const hex = rgb => '#' + rgb.map(c => Math.round(c).toString(16).padStart(2,'0')).join('');
  const dist = (a,b) => 0.30*(a[0]-b[0])**2 + 0.52*(a[1]-b[1])**2 + 0.18*(a[2]-b[2])**2;

  // Deterministic weighted colour clustering. A rare saturated colour should still
  // have a chance of surviving near a large area of almost uniform background.
  function quantize(data, cfg, maxColors) {
    const samples = [], hist = new Map();
    for(let i=0; i<data.length; i+=4) {
      const alpha=data[i+3]/255;
      if(alpha<0.24){samples.push(null);continue;}
      let rgb=[0,1,2].map(j=>Math.round(255+(data[i+j]-255)*alpha));
      if(!cfg.color) {
        const c = rgb[0]*.299+rgb[1]*.587+rgb[2]*.114 < cfg.threshold ? 0 : 255;
        rgb=[c,c,c];
      }
      if(cfg.skipWhite && Math.min(...rgb)>=(cfg.graphic?228:244)){samples.push(null);continue;}
      const key=(rgb[0]>>3)*1024+(rgb[1]>>3)*32+(rgb[2]>>3);
      if(!hist.has(key)) hist.set(key,{rgb:[0,0,0],count:0,d:Infinity});
      const bin=hist.get(key);
      bin.count++;
      for(let j=0;j<3;j++) bin.rgb[j]+=(rgb[j]-bin.rgb[j])/bin.count;
      samples.push(bin);
    }
    const bins=[...hist.values()].sort((a,b)=>b.count-a.count);
    if(!bins.length) return {palette:[],grid:[]};
    const minCount=cfg.graphic&&cfg.color?Math.max(3,Math.ceil(bins.reduce((n,b)=>n+b.count,0)*.004)):1;
    const palette=[bins[0].rgb.slice()];
    while(palette.length<maxColors) {
      let best,score=0;
      for(const bin of bins) {
        bin.d=Math.min(bin.d,dist(bin.rgb,palette.at(-1)));
        const weight=bin.d*Math.sqrt(bin.count);
        if(bin.count>=minCount && bin.d>=100 && weight>score){best=bin;score=weight;}
      }
      if(!best)break;
      palette.push(best.rgb.slice());
    }
    for(let iter=0;iter<6;iter++) {
      const sums=palette.map(()=>[0,0,0,0]);
      for(const bin of bins) {
        let d=Infinity;
        for(let i=0;i<palette.length;i++){
          const delta=dist(bin.rgb,palette[i]);
          if(delta<d){d=delta;bin.idx=i;}
        }
        if(bin.count<minCount)continue;
        const sum=sums[bin.idx];
        for(let j=0;j<3;j++)sum[j]+=bin.count*bin.rgb[j];
        sum[3]+=bin.count;
      }
      for(let i=0;i<sums.length;i++) if(sums[i][3]) {
        palette[i]=sums[i].slice(0,3).map(n=>n/sums[i][3]);
      }
    }
    const grid=Int16Array.from(samples,b=>b?b.idx:-1);
    // Remove isolated low-contrast specks while keeping lettering and hard edges.
    if(cfg.color) {
      const w=cfg.cols, copy=grid.slice();
      for(let i=w+1;i<grid.length-w-1;i++){
        if(i%w===0||i%w===w-1||copy[i]<0)continue;
        const neighbours=[copy[i-1],copy[i+1],copy[i-w],copy[i+w]];
        for(const candidate of [neighbours[0],neighbours[1]]) {
          if(candidate>=0&&candidate!==copy[i]&&neighbours.filter(c=>c===candidate).length>=3 &&
            dist(palette[candidate],palette[copy[i]])<1600)grid[i]=candidate;
        }
      }
    }
    return {palette:palette.map(hex),grid};
  }

  // Horizontal and vertical runs can span cells that will be painted later.
  // Never cross an empty cell. This also preserves holes in pasted PNG files.
  function runs(grid,w,h,palette) {
    const counts=palette.map((_,i)=>({i,n:0}));
    for(const c of grid) if(c>=0)counts[c].n++;
    counts.sort((a,b)=>b.n-a.n);
    const rank=[];
    counts.forEach(({i},k)=>rank[i]=k);
    const used=new Uint8Array(grid.length),out=[];
    for(const {i:color,n} of counts) {
      if(!n)continue;
      const candidates=[];
      function line(first,step,len) {
        let from=-1,to=-1,count=0;
        for(let k=0;k<=len;k++) {
          const index=first+k*step, c=grid[index];
          if(k===len||c<0||rank[c]<rank[color]){
            if(count)candidates.push({from,to,step,count});
            count=0;from=-1;
          }else if(c===color){
            if(from<0)from=index;
            to=index;count++;
          }
        }
      }
      for(let y=0;y<h;y++)line(y*w,1,w);
      for(let x=0;x<w;x++)line(x,w,h);
      candidates.sort((a,b)=>b.count-a.count || (a.to-a.from)/a.step-(b.to-b.from)/b.step);
      const points=[];
      for(let {from,to,step} of candidates){
        while(from<=to&&(used[from]||grid[from]!==color))from+=step;
        while(to>=from&&(used[to]||grid[to]!==color))to-=step;
        if(from>to)continue;
        for(let k=from;k<=to;k+=step)if(grid[k]===color)used[k]=1;
        points.push([from%w,Math.floor(from/w),to%w,Math.floor(to/w)]);
      }
      out.push({color:palette[color],points});
    }
    return out;
  }

  const flatCache=new WeakMap();
  function majority(data,cols,rows) {
    // Sample nine points in each cell. A lone antialiased boundary sample
    // should not become an unrelated palette colour in a speech bubble.
    const raw=new Uint32Array(data.buffer,data.byteOffset,data.byteLength/4);
    const out=new Uint32Array(cols*rows);
    const stride=cols*3;
    const offsets=[0,-1,1,-stride,stride,-stride-1,-stride+1,stride-1,stride+1];
    for(let i=0;i<out.length;i++){
      const base=(3*Math.floor(i/cols)+1)*stride+(i%cols)*3+1;
      let votes=0;
      for(const off of offsets){
        const c=raw[base+off],key=c&0xf0f0f0f0;
        let n=0;
        for(const k of offsets)if((raw[base+k]&0xf0f0f0f0)===key)n++;
        if(n>votes){out[i]=c;votes=n;}
        if(votes>=5)break;
      }
    }
    return new Uint8ClampedArray(out.buffer);
  }
  function isGraphic(image) {
    if(flatCache.has(image))return flatCache.get(image);
    // Sample the original without interpolation. For graphics with flat fills
    // avoid manufacturing a new outline colour whenever an edge crosses a cell.
    const c=document.createElement('canvas');
    c.width=112;c.height=80;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(image,0,0,c.width,c.height);
    const data=ctx.getImageData(0,0,c.width,c.height).data;
    const hist=new Map();
    let total=0;
    for(let i=0;i<data.length;i+=4) {
      if(data[i+3]<128||Math.min(data[i],data[i+1],data[i+2])>243)continue;
      const key=(data[i]>>4)*256+(data[i+1]>>4)*16+(data[i+2]>>4);
      hist.set(key,(hist.get(key)||0)+1);total++;
    }
    const common=[...hist.values()].sort((a,b)=>b-a).slice(0,10).reduce((a,b)=>a+b,0);
    const graphic=total>0&&common/total>.77;
    flatCache.set(image,graphic);
    return graphic;
  }
  function build(image, config, W=1516, H=848) {
    const preset=presets[config.detail],colors=preset.colors;
    const size=Number.isInteger(config.brush)&&config.brush>=0&&config.brush<=4?config.brush:preset.size;
    const step=[3,10,16,24,32][size],d=diameter[size];
    const cols=Math.floor((W-d-6)/step)+1,rows=Math.floor((H-d-6)/step)+1;
    const ox=(W-step*(cols-1))/2,oy=(H-step*(rows-1))/2;
    const graphic=isGraphic(image),factor=graphic?3:1;
    const sample=document.createElement('canvas');
    sample.width=cols*factor;sample.height=rows*factor;
    const ctx=sample.getContext('2d',{willReadFrequently:true});
    ctx.scale(factor,factor);
    const scale=Math.min(cols/image.width,rows/image.height)*config.scale/100;
    const w=scale*image.width,h=scale*image.height;
    ctx.imageSmoothingQuality='high';
    ctx.imageSmoothingEnabled=!graphic;
    ctx.drawImage(image,(cols-w)/2+config.x*W/step,(rows-h)/2+config.y*H/step,w,h);
    const pixels=ctx.getImageData(0,0,sample.width,sample.height).data;
    const {grid,palette}=quantize(graphic?majority(pixels,cols,rows):pixels,{...config,cols,graphic},colors);
    const groups=runs(grid,cols,rows,palette);
    let count=0;
    for(const group of groups){
      count+=group.points.length;
      // Some line tools discard zero-length paths. Give a dot a short, centered stroke.
      group.points=group.points.map(([x,y,a,b])=>{
        const pad=x===a&&y===b?2:0;
        return [ox+x*step-pad,oy+y*step,ox+a*step+pad,oy+b*step];
      });
    }
    return {width:W,height:H,size,groups,count};
  }
  function preview(canvas,plan) {
    canvas.width=plan.width;canvas.height=plan.height;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.lineWidth=diameter[plan.size];ctx.lineCap='round';
    for(const group of plan.groups){
      ctx.strokeStyle=group.color;
      for(const [x,y,a,b] of group.points){
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke();
      }
    }
  }
  return {build,preview,quantize,runs};
})();
