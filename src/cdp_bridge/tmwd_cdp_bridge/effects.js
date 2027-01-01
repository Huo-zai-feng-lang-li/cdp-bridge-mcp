// A projected spine with textured, overlapping vertebrae. The screen is the z=0 plane.
;(function () {
  if (window.self !== window.top) return;
  const tau = Math.PI * 2;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
  const lerp = (a, b, t) => a + (b-a)*t;
  const smooth = t => t*t*(3-2*t);
  const trail = .26, entry = .34, exit = .405;
  // x,y are screen fractions in camera space. Negative z is behind the glass.
  const route = [
    [.09, .72,.22,.12], [.17, .845,.37,.21], [.23, .807,.49,.06], [.29, .753,.46,.12],
    [entry, .69,.63,0], [.372, .46,.62,-.36], [exit, .216,.53,0],
    [.47, .37,.315,.28], [.54, .525,.41,.36], [.605, .64,.64,.23], [.68, .48,.735,.085],
  ];

  function spline(points, t) {
    let i = 1;
    while (i < points.length-1 && points[i][0] < t) i++;
    const b = points[i-1], c = points[i], a = points[i-2] || b, d = points[i+1] || c;
    if (t===c[0]) return c.slice(1);
    const f = (t-b[0])/(c[0]-b[0]);
    const at = k => b[k] + .5*f*(c[k]-a[k] + f*(2*a[k]-5*b[k]+4*c[k]-d[k] + f*(3*(b[k]-c[k])+d[k]-a[k])));
    return [at(1),at(2),at(3)];
  }

  function pathFor(w, h, anchor) {
    const x = (anchor.left + anchor.right)/2, y = (anchor.top + anchor.bottom)/2;
    const mirror = x < w*.34, below = y > h*.56;
    const sign = mirror ? -1 : 1;
    const room = mirror ? w-x : x;
    const scale = Math.min(clamp(Math.min(w/810,h/510), .35, 1.06), room/430);
    const span = Math.min(535, room-82*scale, 545*scale);
    // Clear the fixed-size mane first. Short docks lose a bend rather than folding the belly.
    const neck = clamp((anchor.right-anchor.left)*.42-44*scale, 0, span*.4);
    const sweep = Math.min(13.2, (span-neck)/(36*scale));
    function dock(u) {
      const z = .17 + .118*Math.sin(12*u) - .032*u;
      const k = 1/(1-z), lift = 1-(1-u)**11;
      const reach = u*(span-neck) + neck*lift;
      const wave = scale*(37*Math.sin(sweep*u) + 43*lift);
      const depth = y + (below?-1:1)*wave;
      const edge = Math.min(h/3,49*scale);
      return { x:x - sign*reach, y:clamp(depth,edge,h-edge), z, k };
    }
    const tail = dock(1);
    const endpoint = (t,a,b,z) => [t, .5+(a/w-.5)*(1-z), .5+(b/h-.5)*(1-z), z];
    const points = [endpoint(0,x,y,.17), ...route.map(([t,a,b,c]) => [t,mirror?1-a:a,below?1-b:b,c]),
      endpoint(1-trail,tail.x,tail.y,tail.z)];
    function at(t) {
      if (t <= 0) return dock(-t/trail);
      if (t >= 1-trail) return dock((1-t)/trail);
      const [a,b,z] = spline(points,t), k = 1/(1-z);
      return { x:w*(.5+(a-.5)*k), y:h*(.5+(b-.5)*k), z, k, t };
    }
    return { at, scale, sign, below };
  }

  function texture(w,h,draw) {
    const c = document.createElement("canvas");
    c.width = w*2; c.height = h*2;
    const g = c.getContext("2d");
    g.scale(2,2);
    draw(g);
    return c;
  }

  function ramp(gradient, colors) {
    colors.forEach((color,i) => gradient.addColorStop(i/(colors.length-1), color));
    return gradient;
  }

  function shackle() {
    return texture(24,56,c=>{
      c.lineWidth=5; c.strokeStyle="#171123"; c.lineJoin="round";
      const links=new Path2D(), shines=new Path2D();
      for(let i=0;i<5;i++) {
        const y=3+i*10, x=12-6*Math.sin(i*Math.PI/4);
        links.moveTo(x,y); links.bezierCurveTo(x-5,y,x-5,y+12,x,y+12);
        links.bezierCurveTo(x+5,y+12,x+5,y,x,y);
        shines.moveTo(x+3,y+1); shines.lineTo(x+3,y+6);
      }
      c.stroke(links); c.strokeStyle="#7c7380"; c.lineWidth=2.5; c.stroke(links);
      c.strokeStyle="#fff0b3"; c.lineWidth=1.5; c.stroke(shines);
    });
  }

  // Reuse the exact SVG anatomy as local bitmap materials, never decode page pixels.
  function part(node, width, height, x, y) {
    return texture(width,height,c => {
      c.translate(x,y); c.lineCap="round"; c.lineJoin="round";
      function visit(el) {
        const cls=el.getAttribute("class");
        if (["dragon-charge","dragon-smoke","pet-eyes-closed","dragon-embers"].includes(cls)) return;
        c.save();
        const m=el.transform.baseVal.consolidate()?.matrix;
        if (m) c.transform(m.a,m.b,m.c,m.d,m.e,m.f);
        if (el.localName === "g") {
          for (const child of el.children) visit(child);
        } else {
          const attr = name => el.getAttribute(name);
          const p = new Path2D(attr("d") || "");
          if (el.localName === "circle") p.arc(+attr("cx"),+attr("cy"),+attr("r"),0,tau);
          if (attr("fill") !== "none") {
            c.fillStyle=attr("fill") || "#fff";
            if (cls === "dragon-face") c.fillStyle=ramp(c.createLinearGradient(38,37,54,73),["#fff6b4","#ffc118","#b93805"]);
            c.fill(p);
          }
          if (attr("stroke") && attr("stroke") !== "none") {
            c.lineWidth=+attr("stroke-width")||1; c.strokeStyle=attr("stroke"); c.stroke(p);
          }
        }
        c.restore();
      }
      visit(node);
    });
  }

  function materials(face) {
    const node = name => face.querySelector(".dragon-"+name);
    const front=part(node("front"),100,90,-16,-82), hind=part(node("hind"),90,96,-179,-72);
    const shaded = image => texture(image.width/2,image.height/2,c=>{
      c.drawImage(image,0,0,image.width/2,image.height/2);
      c.globalCompositeOperation="source-atop";
      c.fillStyle="#40132852"; c.fillRect(0,0,image.width/2,image.height/2);
    });
    return {
      chain:shackle(),
      head:part(node("head"),146,105,3,0), tail:part(node("tail"),70,76,-268,-4),
      front, hind, farFront:shaded(front), farHind:shaded(hind),
    };
  }

  // Bake the warm core, underside and five soft edges once, not on each crossing.
  let puffArt = null;
  function puffs() {
    if (puffArt) return puffArt;
    const cloud=texture(300,200,c=>{
      c.translate(150,100);
      function oval(x,y,w,h,colors) {
        c.save(); c.translate(x,y); c.scale(w,h);
        c.fillStyle=ramp(c.createRadialGradient(0,-.18,.06,0,0,1),colors);
        c.beginPath(); c.arc(0,0,1,0,tau); c.fill(); c.restore();
      }
      oval(0,25,145,74,["#8e491666","#87411466","#73361000"]);
      oval(0,0,108,72,["#fff0c8f5","#ffcb73f5","#ffcb73f5","#eaa64a00"]);
      for (const [x,y,w,h] of [[-82,5,65,48],[-46,-25,61,59],[17,-33,67,63],[81,-2,66,54],[15,28,87,51]]) {
        oval(x,y+14,w,h,["#ac581966","#a9511766","#9a461400"]);
        oval(x,y,w,h,["#fff0c8ec","#ffcb73d9","#eaa64a00"]);
      }
    });
    // Stroke all five branches as one path in each of the four light layers.
    const bolts=new Path2D();
    for (const [angle,length] of [[-1.5,190],[1.35,166],[-2.5,142],[2.4,126],[.24,110]]) {
      let dir=angle, x=24*Math.cos(dir), y=24*Math.sin(dir);
      bolts.moveTo(x,y);
      for (let i=1;i<=7;i++) {
        const seed=Math.sin((angle+i)*127.1)*43758.5453;
        dir+=(seed-Math.floor(seed)-.5)*1.15;
        x+=Math.cos(dir)*length/7; y+=Math.sin(dir)*length/7;
        bolts.lineTo(x,y);
      }
    }
    return puffArt={cloud,bolts};
  }

  function cloudCuts(strips) {
    const cuts=[];
    for (const strip of strips) cuts.push(strip[0],strip[strip.length-1]);
    return cuts;
  }

  function cloudPass(c,path,t,scale,cuts,pass) {
    const alpha=clamp(Math.min((t-entry+.06)*20,(exit+trail+.05-t)*20),0,1);
    if (!alpha || !cuts.length) return;
    const {cloud,bolts}=puffs();
    for (const [i,cut] of cuts.entries()) {
      // Keep the shadow underneath when mirrored. Extend farther out of the ribbon.
      const reverse=Math.cos(cut.angle)<0;
      const r=Math.max(.98,.84+.24*cut.r)*(pass?.87:1.02);
      c.save(); c.translate(cut.x,cut.y); c.rotate(cut.angle-(reverse?Math.PI:0));
      c.globalAlpha=alpha*(pass?(cut.z===0?.5:.17):.98);
      c.drawImage(cloud,-150*r,-100*r,300*r,200*r);
      if (!pass) {
        const flick=Math.sin(t*113+i*2.7);
        c.globalAlpha=alpha*(.83+.17*flick);
        c.rotate(i*1.37+flick*.045); c.scale(scale,scale);
        c.lineJoin="round"; c.lineCap="round";
        for (const [width,color] of [[11,"#6f34e855"],[6,"#9a63ffd8"],[3.8,"#ffbe33"],[1.4,"#ffefb0"]]) {
          c.lineWidth=width; c.strokeStyle=color; c.stroke(bolts);
        }
      }
      c.restore();
    }
  }

  function scales(c,bones,quality) {
    const rows=quality>36 ? 3 : 2;
    const edges=new Path2D(), glints=new Path2D(), ribs=new Path2D();
    const fins=new Path2D(), fire=new Path2D();
    for(let i=1;i<bones.length;i++) {
      const p=bones[i-1], q=bones[i];
      // Offset alternating rows by half a joint so the scales interlock on a bend.
      for(let j=0;j<rows;j++) {
        const shift=(j%2)*.48, size=.7/rows, v=-.86+(2*j+1)*size;
        const x=lerp(p.x,q.x,shift), y=lerp(p.y,q.y,shift);
        const nx=lerp(p.nx,q.nx,shift), ny=lerp(p.ny,q.ny,shift);
        const cx=q.x+q.nx*v, cy=q.y+q.ny*v;
        const sx=x+nx*(v-size), sy=y+ny*(v-size);
        edges.moveTo(sx,sy);
        edges.quadraticCurveTo(cx+(q.x-p.x)*(.42+shift),cy+(q.y-p.y)*(.42+shift),x+nx*(v+size),y+ny*(v+size));
        edges.quadraticCurveTo(cx+(q.x-p.x)*(shift-.18),cy+(q.y-p.y)*(shift-.18),sx,sy);
        glints.moveTo(x+nx*(v-size*.65),y+ny*(v-size*.65));
        glints.quadraticCurveTo(x+nx*(v-size*.55)+(q.x-p.x)*.29,y+ny*(v-size*.55)+(q.y-p.y)*.29,
          x+nx*v+(q.x-p.x)*.34,y+ny*v+(q.y-p.y)*.34);
      }
      ribs.moveTo(p.x+.6*p.nx,p.y+.6*p.ny);
      ribs.quadraticCurveTo(p.x+.81*p.nx+(q.x-p.x)*.32,p.y+.81*p.ny+(q.y-p.y)*.32,p.x+p.nx,p.y+p.ny);
      if(i%2===0) {
        const tipX=q.x-1.66*q.nx+(q.x-p.x)*.55, tipY=q.y-1.66*q.ny+(q.y-p.y)*.55;
        fins.moveTo(p.x-.8*p.nx,p.y-.8*p.ny);
        fins.bezierCurveTo(p.x-1.52*p.nx,p.y-1.52*p.ny,q.x-1.18*q.nx,q.y-1.18*q.ny,tipX,tipY);
        fins.quadraticCurveTo(q.x-1.27*q.nx,q.y-1.27*q.ny,q.x-.78*q.nx,q.y-.78*q.ny);
        fins.closePath();
        fire.moveTo(p.x-.96*p.nx,p.y-.96*p.ny);
        fire.quadraticCurveTo(p.x-1.22*p.nx,p.y-1.22*p.ny,q.x-1.28*q.nx,q.y-1.28*q.ny);
        fire.lineTo(q.x-.91*q.nx,q.y-.91*q.ny);
      }
    }
    c.lineJoin="round"; c.lineCap="round";
    c.fillStyle="#d52b19"; c.fill(fins); c.strokeStyle="#501525"; c.lineWidth=1.5; c.stroke(fins);
    c.fillStyle="#ff9324"; c.fill(fire);
    const layer=(low,high,color)=>{
      c.beginPath();
      for(const p of bones) c.lineTo(p.x+low*p.nx,p.y+low*p.ny);
      for(let i=bones.length-1;i>=0;i--){ const p=bones[i]; c.lineTo(p.x+high*p.nx,p.y+high*p.ny); }
      c.closePath(); c.fillStyle=color; c.fill();
    };
    // Env light runs along the projected back; occlusion deepens as the spine recedes.
    const a=bones[0], b=bones[bones.length-1];
    const light=c.createLinearGradient(a.x,a.y,b.x,b.y);
    for(let i=0;i<bones.length;i+=3) {
      const p=bones[i], shade=clamp(.35-1.4*p.z+.17*Math.sin(p.angle),0,.48);
      light.addColorStop(i/(bones.length-1),`rgba(67,16,18,${shade})`);
    }
    layer(-1.1,1.1,"#421421"); layer(-1,1,"#a73c10"); layer(-.89,.54,"#e5740c");
    layer(-.76,.32,"#ffab17"); layer(-.59,.04,"#ffcc3c"); layer(-.46,-.27,"#ffe688");
    layer(.57,.96,"#f19926"); layer(.62,.84,"#ffe39c"); layer(.63,.7,"#fff5bd");
    c.fillStyle="#91300cbd"; c.fill(edges);
    c.lineWidth=1.15; c.strokeStyle="#91300caf"; c.stroke(ribs);
    c.strokeStyle="#fff7b2"; c.lineWidth=1.45; c.stroke(glints);
    layer(-1,1,light);
  }

  // Share sprite placement between the actual drawing and the dock crop.
  function sprites(bone,scale,near,draw) {
    const front=bone(near?.15:.255), hind=bone(near?.68:.75), k=near?1.08:.89;
    draw(front,near?"front":"farFront",80,13,100,90,front.r*k);
    draw(hind,near?"hind":"farHind",31,14,90,96,hind.r*k);
    if (!near) draw(bone(1),"tail",14,68,102,107,scale*.87);
  }

  function joint(path,t,u) {
    const {at,scale,sign}=path, p=at(t);
    const next=at(t-.004*trail), prev=at(t+.004*trail);
    p.angle=Math.atan2(prev.y-next.y,prev.x-next.x);
    p.r=scale*(1-.22*u-.53*u**5)*p.k;
    p.nx=-Math.sin(p.angle)*p.r*20*sign; p.ny=Math.cos(p.angle)*p.r*20*sign;
    return p;
  }

  function spine(path,t,steps) {
    const bones=[];
    for(let i=0;i<=steps;i++) bones.push(joint(path,t-i/steps*trail,i/steps));
    return bones;
  }

  function ribbons(path,t,bones) {
    const incoming=[], outgoing=[];
    for (let i=0;i<bones.length;i++) {
      if (bones[i].z>0) (t-i/(bones.length-1)*trail<exit?incoming:outgoing).push(bones[i]);
    }
    // Insert exact glass-plane knots: a coarse step can miss by over 100px at 4K.
    if (t>=entry && t<=entry+trail) incoming.unshift(joint(path,entry,(t-entry)/trail));
    if (t>=exit && t<=exit+trail) outgoing.push(joint(path,exit,(t-exit)/trail));
    return [incoming,outgoing].filter(strip=>strip.length>1);
  }

  function paint(c,art,path,t,steps,roll,bones=spine(path,t,steps)) {
    const {scale}=path, strips=ribbons(path,t,bones);
    const bone=u=>bones[Math.round(u*steps)];
    function draw(p,name,x,y,w,h,r) {
      if(p.z<0) return;
      c.save(); c.translate(p.x,p.y); c.rotate(p.angle); c.scale(-r,path.sign*r);
      c.drawImage(art[name],-x,-y,w,h); c.restore();
    }
    sprites(bone,scale,false,draw);
    strips.sort((a,b)=>a[a.length>>1].z-b[b.length>>1].z);
    for(const strip of strips) scales(c,strip,steps);
    for(const u of [.095,.31,.4,.575,.64,.83]) {
      const p=bone(u); if(p.z<0) continue;
      c.save(); c.translate(p.x,p.y); c.rotate(p.angle-.36);
      c.scale(p.r,p.r); c.drawImage(art.chain,-11,-25,22,52); c.restore();
    }
    sprites(bone,scale,true,draw);
    const cuts=t>entry-.06 && t<exit+trail+.05 ? cloudCuts(strips) : null;
    if (cuts?.length) cloudPass(c,path,t,scale,cuts,0);
    const nose=bones[0];
    if(nose.z>=0 && t>0 && t<1) {
      c.save(); c.translate(nose.x,nose.y);
      c.rotate(nose.angle + roll);
      const k=scale*nose.k*1.1;
      c.scale(-k,Math.cos(nose.angle)<0?-k:k);
      c.drawImage(art.head,-69,-61,146,105); c.restore();
    }
    if (cuts?.length) cloudPass(c,path,t,scale,cuts,1);
    else {
      let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
      for (const p of bones) {
        const margin=scale*p.k*142;
        x0=Math.min(x0,p.x-margin); y0=Math.min(y0,p.y-margin);
        x1=Math.max(x1,p.x+margin); y1=Math.max(y1,p.y+margin);
      }
      return [Math.floor(x0),Math.floor(y0),Math.ceil(x1-x0)+2,Math.ceil(y1-y0)+2];
    }
  }

  function dockBounds(path,bones=spine(path,0,52)) {
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    function include(x,y,r=0) {
      x0=Math.min(x0,x-r); y0=Math.min(y0,y-r);
      x1=Math.max(x1,x+r); y1=Math.max(y1,y+r);
    }
    for (let i=0;i<bones.length;i++) {
      const p=bones[i], prev=bones[i-1]||p;
      include(p.x,p.y,34*p.r+Math.hypot(p.x-prev.x,p.y-prev.y)+1);
    }
    function corners(p,name,x,y,w,h,r) {
      const cos=Math.cos(p.angle)*r, sin=Math.sin(p.angle)*r;
      for (const a of [x,x-w]) for (const b of [-y,h-y]) {
        include(p.x+a*cos-path.sign*b*sin,p.y+a*sin+path.sign*b*cos);
      }
    }
    const bone=u=>bones[Math.round(u*(bones.length-1))];
    sprites(bone,path.scale,false,corners); sprites(bone,path.scale,true,corners);
    const left=Math.floor(x0)-4, top=Math.floor(y0)-4;
    return [left,top,Math.ceil(x1)+4-left,Math.ceil(y1)+4-top];
  }

  function mount(shadow, pet, face) {
    const canvas=document.createElement("canvas");
    const c=canvas.getContext?.("2d", { alpha:true });
    if (!c || !window.Path2D) return null;
    let art;
    try { art=materials(face); } catch (_) { return null; }
    canvas.className="hud-flight"; canvas.inert=true;
    canvas.setAttribute("aria-hidden","true");
    canvas.style.cssText="position:fixed;pointer-events:none;z-index:2147483646;";
    let path, frame=0, start=0, last=0, rollAt=-1, quality=52, slow=0;
    let stopped=false, warmup=0, width=0, height=0, dirty=null;
    const host=shadow.host;
    function resolution(ceiling, box) {
      const [x,y,w,h]=box || [0,0,width,height];
      const ratio=Math.min(window.devicePixelRatio||1, box?2.5:1.25, Math.sqrt(ceiling/(w*h)));
      Object.assign(canvas.style,{ left:`${x}px`, top:`${y}px`, width:`${w}px`, height:`${h}px` });
      canvas.width=Math.max(1,Math.floor(w*ratio)); canvas.height=Math.max(1,Math.floor(h*ratio));
      const sx=canvas.width/w, sy=canvas.height/h;
      c.setTransform(sx,0,0,sy,-x*sx,-y*sy);
      dirty=null;
    }
    function cancel() {
      if (frame) window.cancelAnimationFrame(frame);
      if (warmup) window.cancelIdleCallback?.(warmup);
      frame=warmup=0;
    }
    function destroy() {
      if (stopped) return;
      stopped=true; cancel();
      canvas.remove(); canvas.width=canvas.height=1;
      host.classList.remove("is-cruising","is-lean");
      pet.classList.remove("is-spatial","is-roaming","is-mirrored");
    }
    function fallback() {
      destroy(); pet.replaceChildren?.(face);
    }
    function render(progress,roll=0,bones) {
      if(dirty) c.clearRect(...dirty);
      dirty=paint(c,art,path,progress,quality,roll,bones) || [0,0,width,height];
    }
    function place(flying) {
      const rect=pet.getBoundingClientRect();
      width=window.innerWidth; height=window.innerHeight;
      if (!width || !height) { canvas.width=canvas.height=1; return false; }
      canvas.style.translate="";
      path=pathFor(width,height,rect);
      pet.classList.toggle("is-mirrored",path.sign<0);
      const bones=spine(path,0,quality);
      resolution(1050000, flying ? null : dockBounds(path,bones));
      render(0,0,bones);
      return true;
    }
    function dock() {
      if(stopped) return;
      cancel(); rollAt=-1; quality=52;
      pet.classList.remove("is-roaming");
      host.classList.remove("is-cruising","is-lean");
      try { place(false); } catch (_) { fallback(); }
    }
    function move(dx,dy) {
      canvas.style.translate=`${dx}px ${dy}px`;
    }
    function tick(now) {
      if (!frame || stopped) return;
      if (!canvas.isConnected || document.visibilityState!=="visible") return destroy();
      try {
        const elapsed=now-start;
        if(elapsed>=5850) return dock();
        // Keep 90 Hz native; skip alternate frames at 120/144 Hz. No docked rAF.
        if(last && now-last<10) { frame=window.requestAnimationFrame(tick); return; }
        if(last && now-last>25 && ++slow>=3 && quality>32) {
          quality-=10; slow=0;
          if (quality===32) { resolution(560000); host.classList.add("is-lean"); }
        }
        const roll=rollAt<0 ? 0 : smooth(clamp((now-rollAt)/1000,0,1))*tau;
        render(clamp(elapsed/5850,0,1),roll);
        last=now; frame=window.requestAnimationFrame(tick);
      } catch (_) { fallback(); }
    }
    function warm() {
      warmup=0;
      if (!frame || !canvas.isConnected || document.visibilityState!=="visible") return;
      try { puffs(); } catch (_) { fallback(); }
    }
    function launch(flip=false) {
      if (stopped || !canvas.isConnected || document.visibilityState!=="visible") return;
      if (frame) { if (flip) rollAt=performance.now(); return; }
      try {
        if(!place(true)) return;
        start=performance.now(); last=0; slow=0; rollAt=flip?start:-1;
        pet.classList.add("is-roaming");
        host.classList.add("is-cruising");
        frame=window.requestAnimationFrame(tick);
        if (!puffArt && window.requestIdleCallback) warmup=window.requestIdleCallback(warm,{timeout:1200});
      } catch (_) { fallback(); }
    }
    try {
      shadow.appendChild(canvas); pet.classList.add("is-spatial"); dock();
      if (stopped) return null;
    } catch (_) { destroy(); return null; }
    return { launch, dock, destroy, move, get flying() { return Boolean(frame); } };
  }
  globalThis.__cdpBridgeFlight={ mount };
})();
