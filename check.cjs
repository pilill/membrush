const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const manifest = JSON.parse(fs.readFileSync('manifest.json','utf8'));
assert.equal(manifest.manifest_version,3);
for (const name of [manifest.action.default_popup,...Object.values(manifest.icons),'mark.svg','popup.css']) assert(fs.existsSync(name),name);
for (const name of [manifest.background.service_worker,'driver.js','popup.js','planner.js']) new vm.Script(fs.readFileSync(name,'utf8'),{filename:name});
const planner=vm.runInNewContext(fs.readFileSync('planner.js','utf8')+'\nPlanner');
let seed=382;
const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
for(let t=0;t<200;t++){
  const w=t%27+1,h=t%19+1, palette=['#000000','#ff1144','#456abc'];
  const grid=Int16Array.from({length:w*h},()=>Math.floor(rand()*4)-1);
  const output=new Int16Array(grid.length).fill(-1);
  for(const {color,points} of planner.runs(grid,w,h,palette)){
    for(const [x,y,a,b] of points){
      assert(x===a||y===b);
      for(let i=y*w+x;i<=b*w+a;i+=y===b?1:w){
        assert(grid[i]>=0,'Painted a transparent cell');
        output[i]=palette.indexOf(color);
      }
    }
  }
  assert.deepEqual(output,grid);
}
console.log('MemBrush '+manifest.version+' OK. 200 grids checked.');
