# 宠物龙性能实测｜2027-01-01，当前未提交工作树

**结论：60 Hz 调度和 JS 开销过关；没有实测 Chrome 合成帧率。** 5.85 s 模拟飞行中有 350 次运动绘制，另有起飞和回停各 1 次。最终版 60 Hz 下 JS 模拟 p95 ≤0.100 ms；双断口的部分光栅代理模型约 3.64–5.92 ms/帧，不含页面、完整龙身填充或 GPU。不能据此承诺所有设备稳定 60/90 fps。静止停靠只画一次，不续订 rAF；重新定位、换边、尺寸变化可重画。

范围：Node v24.18.0；只读 `src/cdp_bridge/tmwd_cdp_bridge/effects.js`，以同次协作改动前后两次快照对照，不是与 Git HEAD 对照。初版特征：固定停靠边距、13 ms、400×260 云图；复测版：动态四角、10 ms、600×400 云图。未接入用户浏览器、未重载扩展。

## 1. 真正分配的像素

`content.js` 的桌面按钮宽 146、间隙 14、气泡宽 200；默认头中心 x=W/2−107，顶边 10，按钮高 146×112/148。按 `pathFor` / `dockBounds` / `resolution` 实测；移动锚点会改变停靠尺寸。下表为像素宽×高（像素数）。

| 视口 / DPR | 阶段 | 首版 | 复测版 |
|---|---|---:|---:|
| 1920×1080 / 2 | 停靠 | 1454×723 (1,051,242) | 1404×552 (775,008)，CSS 702×276 |
| 同上 | 起飞 | 1367×769 (1,051,223) | 1366×768 (1,049,088) |
| 同上 | 降质 | 998×562 (560,876) | 997×561 (559,317) |
| 1440×900 / 2.5 | 停靠 | 1447×727 (1,051,969) | 1623×646 (1,048,458)，CSS 693×276 |
| 同上 | 起飞 | 1297×811 (1,051,867) | 1296×810 (1,049,760) |
| 同上 | 降质 | 947×592 (560,624) | 946×591 (559,086) |

`effects.js:361–368,397–406,415–422`：倍率为设备 DPR、阶段上限（停靠 2.5 / 全屏 1.25）、√(预算/CSS 面积) 三者最小值。两轴从 ceil 改成 floor，消除上述超预算。飞行起步和停靠均 1,050,000；相邻实际绘制间隔 >25 ms 每累计 3 次减 10 段，52→42→32，只有到 32 才降至 560,000。回停恢复 52、原尺寸，未继续请求帧。

**四边余量**：调用真实 `paint`，用平移、旋转、镜像和缩放后的四爪、尾焰完整纹理矩形四角做保守检查，含透明边缘（`effects.js:254–260,327–346`）。11 个视口，横坐标每 CSS px 取样，顶边 8、10 或近底部；13,788 组，其中镜像 5,025、朝上 4,587。四边各自取最小值，顺序左/上/右/下，单位 CSS px：

| 视口 | 前爪（含远侧） | 后爪（含远侧） | 尾焰 |
|---|---|---|---|
| 1920×1080 | 5.10 / 50.66 / 5.10 / 4.37 | 155.23 / 40.70 / 155.23 / 4.13 | 4.18 / 4.27 / 4.18 / 74.14 |
| 1440×900 | 5.10 / 10.34 / 4.03 / 4.01 | 114.92 / 10.60 / 155.23 / 4.02 | 4.00 / 4.00 / 4.18 / 7.21 |
| 140×320 | 41.07 / 14.94 / 11.68 / 4.02 | 13.19 / 9.35 / 49.11 / 14.17 | 4.51 / 10.82 / 60.53 / 15.93 |

所有采样四边 ≥4。初版 140px 宽尾焰左侧最小 0.62，未越出画布但不够 4。默认 140×320 DPR 2.5 原 94×61 CSS →35,955 px，若沿用初版 ceil 四边各加 4 则 102×69 →44,115 px；复测版动态留边 90×49 →225×122=27,450 px，均不超 1,050,000。这里检查的是贴图相对画布，不是整页可见范围，不证明 SVG 内部无裁切。

## 2. 绘制次数、云雷及帧率

计数顺序为 drawImage / stroke / 径向渐变。起飞时刻为 0，首次回调在一帧后，首次 elapsed≥5850 的回调只回停；实际启动相位会带来约 1 帧差异。

| 条件 | 首版 | 复测版 |
|---|---:|---:|
| 停靠一次 | 11 / 3 / 0 | 11 / 3 / 0 |
| t=.5，整帧 | 30 / 30 / 2 | 18 / 22 / 0 |
| t=.5，仅云雷两遍 | 20 / 24 / 2 | 8 / 16 / 0 |
| 60 Hz 全程 352 次，含起飞/回停，不含首次挂载和纹理构建 | 5,768 / 3,435 / 182 | 4,828 / 3,020 / 0 |
| 60 Hz 单帧贴图峰值 | 31 | 19 |
| 60 Hz 无云 / 1 对 / 2 对端点帧数（初版为 0/1/2 断口） | 236 / 46 / 68 | 198 / 84 / 68 |

初版每个断口每遍 5 图，共两遍；底层每断口 4 道电弧×3 描边和 1 个光晕。复测版 `effects.js:135–193,305–316` 在两条可见龙身的首尾共放 **4 个锚点**，不只是 2 个过屏交点；每锚点前后各 1 图、底层合并 5 条支路后描 4 层。动态径向渐变为 0，离屏 600×400 纹理与闪电路径懒建复用（首个模块全轮只观察到一次云图构建；模拟器没提供空闲回调）。云图 RGBA 单副本约 0.92 MiB，初版约 0.40 MiB；缓存换取更少命令，不代表每次绘制面积更小。

**JS 模拟**：套用真实 `mount/tick/paint` + 内存画布计数器。60 Hz 每屏预热 12 次、计 60 次共 21,000 个运动帧；单帧耗时含调度与计数器，排除初始素材解码、光栅、同步布局。单位 ms。

| 视口 | 初版均值 / p95 | 复测版均值 / p95 | 复测版双断口均值 / p95 |
|---|---:|---:|---:|
| 1920×1080 | .0440 / .0499 | .0464 / .0789 | .0455 / .0739 |
| 1440×900 | .0432 / .0488 | .0498 / .0999 | .0494 / .1006 |

单独固定 t=.5，分批 60×256 次，初版/复测版云雷命令均值 .00808→.00074 ms（复测底层 .00052、前层 .00022）；整帧 .04269→.03721 ms，复测 32 段 .02361 ms，停靠绘制 .03564 ms。单点有改善，但整趟均值没有显著变快；新增端点、计数开销及 JIT/GC 均会影响结果。

**90 Hz 门限对照**：在复测版内存副本只替换 10 ms，预热 8 次、计 30 次/屏。90 Hz 理想间隔 11.11 ms，13 ms 会隔帧。13/10/9 ms 分别为 263/526/526 个运动 paint（44.96/89.91/89.91 fps），各有 527 个 rAF 回调。当前 10 ms 运动帧均值 1920/1440 为 .0418/.0408 ms，双断口 .0403/.0397 ms。9 ms 无额外收益；10 ms 使实际绘制数较 13 ms 翻倍。30/60/75/90/120/144 Hz 对应 175/350/438/526/351/421 次运动 paint。均为模拟时钟，不是显示器实测。

## 3. 含部分光栅的情景估算（不是 Chrome 耗时）

Node 无原生 OffscreenCanvas。按 t=.5 实际缩放后的贴图面积、路径控制多边形长度×线宽（含变换和像素倍率）估算混合次数，交叠重复计、不剪裁；用顺序访问的 Uint8Array 混色循环计时。仅模拟读取纹理与定色描边；不做真实采样、抗锯齿、填充、清屏、图层合成、页面业务或 GPU 上传，既非性能上界也非下界。

| 视口 | 贴图像素（其中云） | 描边像素近似 | 贴图 / 描边 CPU 代理 ms | 加 90 Hz 双断口 JS | 距 16.67 / 11.11 ms |
|---|---:|---:|---:|---:|---:|
| 1920×1080 | 296,670 (243,966) | 37,740 | 3.356 / .246 | 3.64 ms | 13.03 / 7.47 ms |
| 1440×900 | 474,976 (390,595) | 59,765 | 5.496 / .381 | 5.92 ms | 10.75 / 5.19 ms |

这只是剩给未建模工作的时间，不是设备实际余量。复跑贴图/描边均值为 3.65/.25 和 5.67/.51 ms。1440 的像素倍率更大，同样云图更费混合。初版双断口全程最高云贴图面积为 181,575 / 290,699 像素，另有渐变光晕；新版即使只取中点，云贴图面积也更大，不能从 drawImage 变少就断言 GPU 更快。

**后续三项，按性价比排序**：① 只在 lean 档减少头尾的次层云图或缩小透明边，先压占全部贴图约 82% 的云像素，保留真正两处断口的遮缝。② 穿屏期间目前返回全屏脏区，实测先看清屏成本，再按龙身、云和闪电包围盒合并脏区，回看残影。③ 若真机 90 Hz 有掉帧，再按近期绘制间隔调整刷新目标；不要继续把 10 ms 改 9 ms。

## 4. 复现：仓库根目录，PowerShell + Node，脚本不写磁盘

以下复现复测版；初版为改动前记录，当前文件不包含旧实现。统计数组依次为样本数、均值、p50、p95、p99；计数数组依次为贴图、描边、径向渐变、填充、上下文 lineTo。仅在内存导出私有函数；脚本依赖当前接口和素材尺寸。

```powershell
@'
const assert = require('node:assert/strict');
const file = 'src/cdp_bridge/tmwd_cdp_bridge/effects.js';
const src = require('node:fs').readFileSync(file, 'utf8');
const { runInThisContext } = require('node:vm');
const end = 'globalThis.__cdpBridgeFlight={ mount };';
assert.ok(src.includes(end));
let sink=0; const keep=(x,y)=>{sink+=x+y;};
class Path2D {moveTo=keep;lineTo=keep;closePath(){} bezierCurveTo(a,b,c,d,x,y){keep(a+c+x,b+d+y);} quadraticCurveTo(a,b,x,y){keep(a+x,b+y);}}
const gradient = { addColorStop(){} };
class Ctx {
  cloud = 0; draw = 0; strokeN = 0; radial = 0; fillN = 0; lineN = 0;
  save(){} restore(){} translate(){} rotate(){} scale(){} beginPath(){}
  moveTo(){} closePath(){} arc(){} fillRect(){} clearRect(){} setTransform(){}
  lineTo(x,y){ keep(x,y); this.lineN++; } fill(){ this.fillN++; }
  createLinearGradient(){ return gradient; }
  drawImage(img,x,y,w,h){ keep(x+w,y+h); this.draw++; if(img?.width===600&&img.height===400)this.cloud++; } stroke(){ this.strokeN++; }
  createRadialGradient(){ this.radial++; return gradient; }
  counts(){ return [this.draw, this.strokeN, this.radial, this.fillN, this.lineN]; }
}
let cb, canvas, puffBuilds = 0;
global.Path2D = Path2D;
global.window = { Path2D, requestAnimationFrame(fn){ cb=fn; return 1; }, cancelAnimationFrame(){ cb=null; } };
global.document = { visibilityState:'visible', createElement(){
  const c = new Ctx(); return { style:{}, setAttribute(){}, remove(){}, getContext(){
    if (this.width===600 && this.height===400) puffBuilds++; return c;
  }};
}};
const cls = { add(){}, remove(){}, toggle(){} };
const shadow = {host:{ classList:cls }, appendChild(el){ canvas=el; el.isConnected=true; }};
const face = {querySelector(){return {localName:'g',children:[],getAttribute(){},transform:{baseVal:{consolidate(){}}}};}};
const load = code => runInThisContext(code.replace(end,'return {mount,pathFor,dockBounds,paint,cloudPass,spine,ribbons,cloudCuts};'));
const fx = load(src);
const rect = (x,top=10,p=146)=>({left:x-p/2,right:x+p/2,top,bottom:top+p*112/148});
const displays = [[1920,1080,2],[1440,900,2.5]];
const delta=(a,b)=>a.map((v,i)=>v-b[i]);
const size=()=>[canvas.style.width,canvas.style.height,canvas.width,canvas.height,canvas.width*canvas.height];
const wall = require('node:perf_hooks').performance;
global.performance = {now:()=>0}; // start at 0; timestamps injected by the test
function stats(xs){
  xs.sort((a,b)=>a-b);
  const mean=xs.reduce((a,b)=>a+b,0)/xs.length;
  return [xs.length,mean,xs[Math.ceil(.5*xs.length)-1],xs[Math.ceil(.95*xs.length)-1],xs[Math.ceil(.99*xs.length)-1]].map(x=>+x.toFixed(6));
}
function run(w,h,dpr){
  Object.assign(window,{innerWidth:w,innerHeight:h,devicePixelRatio:dpr});
  const x=w/2-107, pet={classList:cls,getBoundingClientRect:()=>rect(x)};
  const f=fx.mount(shadow,pet,face), c=canvas.getContext(), dock=size();
  assert.ok(f&&!cb); assert.deepEqual(c.counts(),[11,3,0,13,1060]);
  f.launch(); const flight=size();
  for(let i=1;i<=7;i++) cb(i*30);
  const low=size(); cb(5850); assert.deepEqual(size(),dock); assert.ok(!cb);
  console.log('size',w,{dock,flight,low});
  const groups=[[],[],[]], all=[]; let total, samples;
  for(let r=-12;r<60;r++){
    const before=c.counts(); f.launch();
    const counts=[0,0,0]; let peak=0;
    for(let i=1;i<=350;i++){
      const prev=c.cloud, prevDraw=c.draw, t=wall.now(); cb(i*1000/60); const ms=wall.now()-t;
      const n=(c.cloud-prev)/4; counts[n]++; peak=Math.max(peak,c.draw-prevDraw);
      if(r>=0){all.push(ms);groups[n].push(ms);}
    }
    assert.ok(f.flying); cb(5850); assert.ok(!f.flying&&!cb);
    total=delta(c.counts(),before); samples={counts,peak};
  }
  console.log('flight',w,{samples,total,puffBuilds,all:stats(all),byCloudPairs:groups.map(stats)});
  assert.equal(puffBuilds,1); f.destroy();
}
for(const d of displays) run(...d);
function profile(hz){
  const f=fx.mount(shadow,{classList:cls,getBoundingClientRect:()=>rect(613)},face),c=canvas.getContext();
  let draws=0, raf=0; f.launch();
  while(f.flying){const n=c.draw; cb(++raf*1000/hz); if(f.flying&&c.draw>n)draws++;}
  console.log('Hz / callbacks / active paint / incl launch+dock', hz,raf,draws,draws+2); f.destroy();
}
[30,60,75,90,120,144].forEach(profile);
const path=fx.pathFor(1920,1080,rect(853)), ctx=new Ctx();
const art={}, cuts=fx.cloudCuts(fx.ribbons(path,.5,fx.spine(path,.5,52)));
assert.equal(cuts.length,4);
const full=()=>fx.paint(ctx,art,path,.5,52,0);
const back=()=>fx.cloudPass(ctx,path,.5,path.scale,cuts,0);
const front=()=>fx.cloudPass(ctx,path,.5,path.scale,cuts,1);
const both=()=>{ back(); front(); };
const atRest=()=>fx.paint(ctx,art,path,0,52,0);
const lean=()=>fx.paint(ctx,art,path,.5,32,0);
for(const fn of [atRest,full,back,front,both,lean]){
  const a=ctx.counts(); fn(); const perCall=delta(ctx.counts(),a);
  const timings=[];
  for(let r=-20;r<60;r++){
    const t=wall.now(); for(let i=0;i<256;i++)fn();
    const ms=(wall.now()-t)/256; if(r>=0)timings.push(ms);
  }
  console.log(fn.name,perCall,stats(timings));
}
assert.ok(Number.isFinite(sink));
function test90(gate){
  const code=src.replace('now-last<10','now-last<'+gate);
  const sim=load(code);
  for(const [w,h,dpr] of displays){
    Object.assign(window,{innerWidth:w,innerHeight:h,devicePixelRatio:dpr});
    const f=sim.mount(shadow,{classList:cls,getBoundingClientRect:()=>rect(w/2-107)},face);
    const c=canvas.getContext(), frame=[], peak=[]; let n, active, totals;
    for(let r=-8;r<30;r++){
      f.launch(); n=active=0; const start=c.counts();
      while(f.flying){
        const d=c.draw, rad=c.cloud, t=wall.now(); cb(++n*1000/90); const elapsed=wall.now()-t;
        if(f.flying&&c.draw>d){
          active++; if(r>=0){frame.push(elapsed); if(c.cloud-rad===8)peak.push(elapsed);}
        }
      }
      totals=delta(c.counts(),start);
    }
    console.log('90Hz',gate,w,n,active,+(active/5.85).toFixed(2),stats(frame),stats(peak),totals); f.destroy();
  }
}
[13,10,9].forEach(test90);
{
const art={front:'front',hind:'hind',farFront:'front',farHind:'hind',tail:'tail'};
class Boxes extends Ctx {
  translate(x,y){ this.x=x; this.y=y; } rotate(a){ this.a=a; } scale(k,l){ this.k=k; this.l=l; }
  drawImage(id,x,y,w,h){
    if (!id) return;
    const [L,T,W,H]=this.box, co=Math.cos(this.a), si=Math.sin(this.a);
    for(const u of [x,x+w]) for(const v of [y,y+h]) {
      const X=this.x+u*this.k*co-v*this.l*si, Y=this.y+u*this.k*si+v*this.l*co;
      const d=[X-L,Y-T,L+W-X,T+H-Y];
      d.forEach((n,i)=>{ if(n<this.gap[id][i]) {this.gap[id][i]=n;this.worst[id][i]=this.anchor;} });
    }
  }
}
const sizes = [[1920,1080],[1440,900],[1024,768],[810,510],[621,520],[620,520],[390,844],[320,640],[280,600],[160,420],[140,320]];
for(const [w,h] of sizes){
  const c=new Boxes(), p=Math.min(146,w-24), a=w>620?81:8+Math.min(w-24,228)/2;
  const b=w>620?w-295:w-a, maxY=h-p*112/148-(w>620?72:128);
  c.gap={}; c.worst={}; for(const id of Object.keys({front:1,hind:1,tail:1})){c.gap[id]=[1e4,1e4,1e4,1e4]; c.worst[id]=[];}
  let count=0,mirrored=0,below=0;
  for(let x=a;x<=b;x++) for(const y of [8,10,maxY]) {
    const path=fx.pathFor(w,h,rect(x,y,p)); c.box=fx.dockBounds(path); c.anchor=[x,y];
    fx.paint(c,art,path,0,52,0);count++; mirrored+=path.sign<0; below+=path.below;
  }
  const row=Object.fromEntries(Object.entries(c.gap).map(([k,v])=>[k,v.map(n=>+n.toFixed(2))]));
  console.log(w,count,mirrored,below,JSON.stringify(row));
  assert.ok(Object.values(c.gap).flat().every(n=>n>=4-1e-8));
}
}
{
class Length {
  n=0; moveTo(x,y){this.x=x;this.y=y;this.a=x;this.b=y;}
  lineTo(x,y){this.n+=Math.hypot(x-this.x,y-this.y);this.x=x;this.y=y;}
  quadraticCurveTo(x,y,a,b){this.lineTo(x,y);this.lineTo(a,b);}
  bezierCurveTo(x,y,a,b,c,d){this.quadraticCurveTo(x,y,a,b);this.lineTo(c,d);}
  closePath(){this.lineTo(this.a,this.b);}
}
Path2D=global.Path2D=Length; const probe=load(src);
class Pixel extends Ctx {
  k=1; stack=[]; stamps=0; strokes=0; mist=0;
  save(){this.stack.push(this.k);} restore(){this.k=this.stack.pop();}
  scale(a,b){this.k*=Math.abs(a*b);}
  drawImage(img,x,y,w,h){this.stamps+=w*h*this.k;if(img?.width===600)this.mist+=w*h*this.k;}
  stroke(p){this.strokes+=p.n*this.lineWidth*this.k;}
}
const data=new Uint8Array(4e6).fill(65), dst=new Uint8Array(4e6).fill(128);
function blend(n,solid){
  for(let i=0;i<4*n;i+=4){const v=solid?80:data[i], f=solid?.48:1-data[i+3]/255;
    dst[i]=v+dst[i]*f;dst[i+1]=v+dst[i+1]*f;dst[i+2]=v+dst[i+2]*f;dst[i+3]=255;}
}
function cost(n,solid){const times=[];for(let j=-20;j<60;j++){
  const t=wall.now();blend(n,solid);if(j>=0)times.push(wall.now()-t);
}return stats(times);}
for(const [w,h,dpr] of [...displays,[140,320,2.5]]){
  const p=probe.pathFor(w,h,rect(w>620?w/2-107:w/2,10,Math.min(w-24,146)));
  const [,,W,H]=probe.dockBounds(p), k=Math.min(dpr,2.5,Math.sqrt(1050000/(W*H)));
  console.log('dock',w,W,H,Math.floor(W*k)*Math.floor(H*k));if(w===140)continue;
  const c=new Pixel();probe.paint(c,{},p,.5,52,0);
  const q=Math.sqrt(1050000/(w*h)), r=Math.floor(w*q)*Math.floor(h*q)/(w*h);
  const [A,B,M]=[c.stamps,c.strokes,c.mist].map(x=>Math.ceil(x*r));
  console.log('model',w,A,B,M,cost(A,false),cost(B,true),dst[0]);
}
}
'@ | node -
```

## 5. 浏览器采样（本次未执行）

在可见、专门用于验收且已显示停靠龙的页面 DevTools 控制台粘贴，随后手动点龙一次，等回停；保持前台、不要缩放或拖动。只看该扩展宿主的状态和尺寸，不注入点击、不改方法。结果是页面 rAF 节奏，不等于龙的 paint 或屏幕呈现次数。用 Performance 同步录制，核对主线程 tick、绘制/光栅、合成和漏帧；再用同一页不点龙做对照。

```js
(() => {
  const host = document.getElementById('cdp-bridge-hud-root');
  const c = host?.shadowRoot?.querySelector('canvas.hud-flight');
  if (!c) throw Error('请在已显示停靠龙的可见页面运行');
  const deadline=performance.now()+20000, times=[], sizes=new Set();
  let lean=false;
  function sample(t){
    if (document.hidden || !c.isConnected || t>deadline) return console.warn('中止：隐藏、卸载或超时');
    if (host.classList.contains('is-cruising')) {
      times.push(t); sizes.add(`${c.width}×${c.height}`); lean ||= host.classList.contains('is-lean');
    } else if (times.length>1) {
      const gaps=times.slice(1).map((n,i)=>n-times[i]).sort((a,b)=>a-b);
      return console.table({rAF_Hz:1000*gaps.length/(times.at(-1)-times[0]),
        p95_ms:gaps[Math.ceil(gaps.length*.95)-1],over25_ms:gaps.filter(x=>x>25).length,
        lean,flight:[...sizes].join(', '),dock:`${c.width}×${c.height}`});
    }
    requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
})();
```

验证：`node --check src/cdp_bridge/tmwd_cdp_bridge/effects.js` 成功；`node --test --test-isolation=none --test-reporter=tap tests/*.test.js` 最终 252/252 通过。并发改动期间曾出现 251/252，首次输出只保留汇总，未锁定失败名；随后三次均 252/252 通过，不据此认定根因。报告脚本已原样执行并通过断言。未验证真实 Chrome 帧率、GPU/内存、冷启动 SVG、喷火/分身等并发负载或视觉效果。
