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
    let dockY = y, bend = below ? -1 : 1;
    const sign = mirror ? -1 : 1;
    const size = (anchor.right-anchor.left)/108;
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
      const depth = dockY + bend*wave;
      const edge = Math.min(h/3,49*scale);
      return { x:x - sign*reach, y:clamp(depth,edge,h-edge), z, k };
    }
    const tail = dock(1);
    const endpoint = (t,a,b,z) => [t, .5+(a/w-.5)*(1-z), .5+(b/h-.5)*(1-z), z];
    const points = [endpoint(0,x,y,.17), ...route.map(([t,a,b,c]) => [t,mirror?1-a:a,below?1-b:b,c]),
      endpoint(1-trail,tail.x,tail.y,tail.z)];
    // Move only the return knot and dock, bending the tail back into the viewport.
    function redirect(rect) {
      const from = dockY, to = (rect.top+rect.bottom)/2;
      const initial = bend, final = to > h*.56 ? -1 : 1;
      return t => {
        dockY = lerp(from,to,t); bend = lerp(initial,final,t);
        const end = dock(1);
        points[points.length-1] = endpoint(1-trail,end.x,end.y,end.z);
      };
    }
    function at(t) {
      if (t <= 0) return dock(-t/trail);
      if (t >= 1-trail) return dock((1-t)/trail);
      const [a,b,z] = spline(points,t), k = 1/(1-z);
      return { x:w*(.5+(a-.5)*k), y:h*(.5+(b-.5)*k), z, k, t };
    }
    // Anchor the unfurl to the same mouth as the fire jet, not the centre of the head.
    return { at, scale, sign, size, redirect, mouthX:x+sign*39*size, get mouthY() { return dockY+15*size; } };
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

  // A single cold cloud bank and two lightning paths, baked on first use.
  let puffArt = null;
  function puffs() {
    if (puffArt) return puffArt;
    const cloud=texture(300,200,c=>{
      c.translate(150,100);
      function oval(x,y,w,h,colors) {
        c.save(); c.translate(x,y); c.scale(w,h);
        c.fillStyle=ramp(c.createRadialGradient(-.14,-.48,.03,0,0,1),colors);
        c.beginPath(); c.arc(0,0,1,0,tau); c.fill(); c.restore();
      }
      // Backlit crowns, a dark continuous heart to hide the seam, and low rolling mist.
      oval(0,8,150,91,["#9bdcffc9","#6a75efa8","#744dde00"]);
      const crown=["#f5fcff","#b4dcff","#808aefed","#5046b6c2","#5036ad00"];
      for (const [x,y,w,h] of [[-92,-6,54,37],[-53,-26,47,50],[3,-35,60,63],[65,-16,51,45],[107,4,42,32]]) {
        oval(x,y,w,h,crown);
      }
      oval(0,6,107,61,["#b8c8ff","#6468cd","#403893","#3d2b8f00"]);
      const mist=["#faf8ff","#ccceff","#8a83edee","#6342bbc9","#4537a000"];
      for (const [x,y,w,h] of [[85,27,59,32],[42,13,46,43],[-73,19,65,38],[-16,32,61,43],[27,49,68,28]]) {
        oval(x,y,w,h,mist);
      }
      // Silver wind curls echo the scrollwork on the dragon.
      c.lineCap="round"; c.lineWidth=1.8; c.strokeStyle="#ebfaffc9";
      c.stroke(new Path2D("M-132 14 Q-94 18 -81 2 C-55 -27 -29 5 -52 9 Q-64 10 -60 1 " +
        "M-59 46 Q-16 53 3 34 C29 6 59 27 44 38 Q33 44 30 33 M54 -10 Q89 -25 124 -8"));
    });
    const trunk=new Path2D("M-7 -14 L22 -47 15 -54 39 -86 26 -83 60 -129 55 -141 89 -188 " +
      "M8 26 L23 61 11 69 57 99 43 104 74 130 71 139 96 162");
    const forks=new Path2D("M39 -86 L76 -93 71 -100 111 -119 124 -143 M111 -119 L145 -120 " +
      "M26 -83 L-8 -107 -4 -114 -35 -141 M55 -141 L46 -163 51 -173 46 -192 " +
      "M11 69 L-20 101 -33 98 -55 129 M57 99 L99 101 110 115 142 117 M99 101 L120 89");
    return puffArt={cloud,trunk,forks};
  }

  function lightning(c,art,scale,age,lean) {
    // Each crossing has its own clock; depth sorting must never reorient a bolt.
    const elapsed=Math.max(0,age*travel), phase=elapsed%440;
    const pulse=age<0 ? 0 : Math.max(0,1-phase/160)**2;
    c.globalAlpha=.64+.36*pulse;
    c.lineCap=c.lineJoin="round";
    if (!lean) {
      c.lineWidth=10+5*pulse; c.strokeStyle="#7255ed62"; c.stroke(art.trunk);
    }
    c.lineWidth=Math.max(3,1.9/scale); c.strokeStyle="#6044d9"; c.stroke(art.forks);
    c.lineWidth=Math.max(1.25,.85/scale); c.strokeStyle="#acf0ff"; c.stroke(art.forks);
    c.lineWidth=Math.max(5,2.6/scale); c.strokeStyle="#6b50ea"; c.stroke(art.trunk);
    c.lineWidth=Math.max(2.1,1.25/scale); c.strokeStyle="#fff8d5"; c.stroke(art.trunk);
  }

  function cloudCuts(strips) {
    const cuts=[];
    for (const strip of strips) cuts.push(strip[0],strip[strip.length-1]);
    return cuts;
  }

  function cloudPass(c,path,t,scale,cuts,front,lean) {
    const alpha=clamp(Math.min((t-entry+.06)*20,(exit+trail+.05-t)*20),0,1);
    if (!alpha || !cuts.length) return;
    const art=puffs();
    for (const cut of cuts) {
      if (cut.z!==0) {
        // Head and tail trail only a wisp, entirely behind the dragon.
        if (front || lean) continue;
        const r=.37*scale+.22*cut.r;
        c.save(); c.globalAlpha=.26*alpha;
        c.drawImage(art.cloud,cut.x-150*r,cut.y-51*r,300*r,135*r); c.restore();
        continue;
      }
      const age=t-cut.t, entering=cut.t===entry;
      const r=.73*scale+.27*cut.r;
      c.save(); c.translate(cut.x,cut.y);
      c.scale((entering?-1:1)*path.sign,1);
      if (front) {
        c.scale(-1,1); c.globalAlpha=.98;
        c.drawImage(art.cloud,(-106+6*Math.sin(age*31))*r,-62*r,212*r,138*r);
      } else {
        c.globalAlpha=.82;
        c.drawImage(art.cloud,-150*r,-104*r,300*r,200*r);
        c.scale(scale,entering?scale:-scale);
        lightning(c,art,scale,age,lean);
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
    const offset=p.r*24*sign;
    p.nx=-Math.sin(p.angle)*offset; p.ny=Math.cos(p.angle)*offset;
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

  function paint(c,art,path,t,steps,roll) {
    const {scale,sign,size}=path, bones=spine(path,t,steps), strips=ribbons(path,t,bones);
    const bone=u=>bones[Math.round(u*steps)];
    function draw(p,name,x,y,w,h,r) {
      if(p.z<0) return;
      c.save(); c.translate(p.x,p.y); c.rotate(p.angle); c.scale(-r,path.sign*r);
      c.drawImage(art[name],-x,-y,w,h); c.restore();
    }
    const cuts=t>entry-.06 && t<exit+trail+.05 ? cloudCuts(strips) : null;
    if (cuts?.length) cloudPass(c,path,t,scale,cuts,0,steps===32);
    sprites(bone,scale,false,draw);
    strips.sort((a,b)=>a[a.length>>1].z-b[b.length>>1].z);
    for(const strip of strips) scales(c,strip,steps);
    for(const u of [.095,.31,.4,.575,.64,.83]) {
      const p=bone(u); if(p.z<0) continue;
      c.save(); c.translate(p.x,p.y); c.rotate(p.angle-.36);
      c.scale(p.r,p.r); c.drawImage(art.chain,-11,-25,22,52); c.restore();
    }
    sprites(bone,scale,true,draw);
    if (cuts?.length) cloudPass(c,path,t,scale,cuts,1,steps===32);
    const nose=bones[0];
    if(nose.z>=0) {
      // Ease from a level, outward-facing head to the route tangent and back.
      const air=smooth(clamp(Math.min(t,1-t)/.04,0,1));
      const yaw=air*Math.atan2(sign*Math.sin(nose.angle),sign*Math.cos(nose.angle));
      const k=lerp(size,scale*nose.k*1.1,air);
      c.save(); c.translate(nose.x,nose.y);
      c.rotate(yaw+roll); c.scale(-sign*k,Math.cos(yaw)<0?-k:k);
      // The mouth is at (25,75) in the head texture.
      c.drawImage(art.head,-64,-60,146,105); c.restore();
    }
    if (!cuts?.length) {
      let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
      for (const p of bones) {
        const margin=Math.max(scale*p.k*142,p===nose?size*110:0);
        x0=Math.min(x0,p.x-margin); y0=Math.min(y0,p.y-margin);
        x1=Math.max(x1,p.x+margin); y1=Math.max(y1,p.y+margin);
      }
      return [Math.floor(x0),Math.floor(y0),Math.ceil(x1-x0)+2,Math.ceil(y1-y0)+2];
    }
  }

  // Layer a seamless field during the wind-up, then advect it without generating per-frame noise.
  const index = (x,y) => (x & 255) + ((y & 255) << 8);
  const octaves = [[32,.78],[16,.47],[8,.26],[4,.14],[2,.08]];
  function addNoise(field, [size,gain]) {
    const n=256/size, grid=Float32Array.from({length:n*n}, () => Math.random()*2-1);
    for (let y=0; y<256; y++) {
      const row=(y/size|0)*n, next=(row+n)%grid.length, v=smooth(y%size/size);
      for (let x=0; x<256; x++) {
        const i=x/size|0, j=(i+1)%n, u=smooth(x%size/size);
        const a=lerp(grid[row+i],grid[row+j],u), b=lerp(grid[next+i],grid[next+j],u);
        field[index(x,y)] += lerp(a,b,v)*gain;
      }
    }
  }

  function palette(stops) {
    const pixels = new Uint32Array(256), bytes = new Uint8ClampedArray(pixels.buffer);
    for (let i=0; i<256; i++) {
      const k=i*(stops.length-1)/256, j=k|0;
      for (let c=0; c<4; c++) bytes[i*4+c]=lerp(stops[j][c],stops[j+1][c],k-j);
    }
    return pixels;
  }
  const heat = palette([[108,23,7,0],[172,32,6,85],[235,55,2,185],[255,102,3,212],
    [255,153,8,229],[255,196,45,237],[255,227,106,247],[255,251,201,252]]);
  const soot = palette([[12,6,12,194],[34,15,11,127],[94,27,5,64],[142,43,4,12]]);

  function surface(canvas, width, height) {
    const c=canvas.getContext('2d');
    canvas.width=Math.ceil(width); canvas.height=Math.ceil(height);
    const image=c.createImageData(canvas.width,canvas.height);
    return { c, w:image.width, h:image.height, pixels:new Uint32Array(image.data.buffer),
      flush: () => c.putImageData(image,0,0) };
  }

  function jetPainter(beam, field) {
    const {w,h,pixels,flush}=surface(beam,280,84);
    return ms => {
      const cutoff=(ms-1120)/370;
      for (let x=0; x<w; x++) {
        const t=x/w, flow=x-ms*.36;
        const bend=-1.6*t*(1-t)**2 + .054*Math.sin(Math.PI*t)*Math.sin(t*13-ms*.016);
        const radius=.035+.33*t;
        const fuel=1.13-.49*t-Math.max(0,t-.83)*6.6-Math.max(0,cutoff-t)*3.5;
        for (let y=0; y<h; y++) {
          const v=y/h-.5-bend;
          const eddy=field[index(x*.55-ms*.17,y*2+ms*.047)];
          const n=field[index(flow+eddy*22,y*2.5+eddy*16)];
          const f=fuel-Math.abs(v)/radius+(.27+.64*t)*n;
          pixels[y*w+x]=heat[clamp(Math.min(f,(1-t)*11)*255|0,0,255)];
        }
      }
      flush();
    };
  }

  function burnPainter({rect,origin,delay,rise,pad,radius,flame}, field) {
    const {width,height}=rect, W=width+pad*2, H=height+rise+pad;
    const scale=Math.min(.8,Math.sqrt(22000/(W*H)));
    const {c,w,h,pixels,flush}=surface(flame,W*scale,H*scale);
    const sx=W/w, sy=H/h, seed=Math.random()*256;
    const reach=Math.hypot(Math.max(origin,width-origin),height)+26;
    const spread=Math.min(1140,740+reach*.93);
    const distance=new Float32Array(w*h), rim=new Float32Array(w*h), ash=new Uint32Array(w*h);
    // Signed distance to the rounded surface: char stays inside, flames can curl over the edge.
    for (let j=0; j<h; j++) {
      const y=(j+.5)*sy-rise, dy=radius-Math.min(y,height-y);
      for (let i=0; i<w; i++) {
        const x=(i+.5)*sx-pad, dx=radius-Math.min(x,width-x), k=j*w+i;
        const grain=field[index(x+seed,y)]+.32*field[index(x*5,y*5+seed)];
        const inset=radius-Math.min(0,Math.max(dx,dy))-Math.sqrt(Math.max(0,dx)**2+Math.max(0,dy)**2);
        distance[k]=Math.sqrt((x-origin)**2+Math.max(0,y)**2)+grain*16+Math.max(0,-y)*.68;
        rim[k]=inset+grain*5;
        const fissure=Math.abs(grain)<.035 && inset<Math.min(15,height*.16);
        const exposure=clamp(inset/Math.min(height,width)*3,0,1);
        ash[k]=fissure ? heat[66] : soot[clamp(86+grain*136+exposure*114|0,0,255)];
      }
    }
    return ms => {
      const age=ms-delay;
      if (age<0 || age>1680) return;
      const front=reach*smooth(clamp(age/spread,0,1));
      const cooling=clamp((age-810)/810,0,1), lift=age*.11;
      for (let j=0; j<h; j++) {
        const y=(j+.5)*sy-rise, v=y*.68+lift;
        const base=.66+Math.min(0,y)/rise*1.4-Math.max(0,y)*.13;
        for (let i=0; i<w; i++) {
          const k=j*w+i, d=front-distance[k], x=i*sx*1.74+seed;
          if (d < -16) { pixels[k]=0; continue; }
          const warp=field[index(x*.44,v*.67+seed)];
          const n=field[index(x+warp*21,v+warp*9)];
          const tongue=base+n*.67+warp*.45;
          const edge=.36-Math.abs(rim[k])*.062+n*.44;
          const seam=.69-Math.abs(d)*.1+n*.27+Math.min(0,rim[k])*.1;
          const fire=Math.min(Math.max(tongue,edge),.42+d*.04)-cooling*.94;
          const fade=Math.min(1,Math.min(i,w-1-i,h-1-j)*sx/pad,j/6);
          const f=Math.max(seam,fire)*fade;
          const charred=rim[k]>0 && d>0 ? ash[k] : 0;
          pixels[k]=f>.07 ? heat[Math.min(255,f*255|0)] : charred;
        }
      }
      flush();
      // Cinders peel off the advancing edge, then drift upward with the plume.
      for (let i=0; i<Math.min(22,4+width/14); i++) {
        const t=(age/(520+i*13)+i*.618)%1, x=width*((i*.382+seed)%1);
        if (Math.abs(x-origin)>front+12) continue;
        c.globalAlpha=(1-t*t)*(1-cooling);
        c.fillStyle=i%3 ? '#ff6f09' : '#fff9b1';
        c.fillRect((pad+x+Math.sin(seed+i+t*6)*t*16)/sx,(1-t)*rise/sy,1+i%2,1+i%3);
      }
    };
  }

  function firePainter(layer, targets) {
    const field=new Float32Array(256*256), jet=jetPainter(layer.querySelector('.fire-beam'),field);
    const burns=[];
    let last=0, step=0;
    layer.classList.add('is-lit');
    return (ms,lean) => {
      // Use the existing flight frames to prepare one octave or surface at a time before ignition.
      if (step<octaves.length) addNoise(field,octaves[step++]);
      else if (burns.length<targets.length) burns.push(burnPainter(targets[burns.length],field));
      if (ms<190 || ms-last<(lean?40:16)) return;
      last=ms;
      if (ms<hold && !layer.classList.contains('is-released')) jet(ms);
      for (const draw of burns) draw(ms);
    };
  }

  // The 1.65s fire jet is fixed to the button. Leave only after it fades.
  const unfold=280, hold=1650, travel=4800, retract=200, duration=hold+travel+retract;

  function mount(shadow, pet, face, onFinish) {
    const host=shadow?.host;
    if (!window.Path2D || !host?.classList || !shadow.appendChild || !pet?.classList || !pet.getBoundingClientRect) return null;
    const canvas=document.createElement("canvas");
    let c, art;
    try {
      c=canvas.getContext?.("2d", { alpha:true });
      if (!c) return null;
      art=materials(face);
    } catch (_) { return null; }
    canvas.className="hud-flight"; canvas.inert=true;
    canvas.setAttribute("aria-hidden","true");
    // Stack above the pearl during takeoff and landing without stealing its clicks.
    canvas.style.cssText="position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
    let path, frame=null, warmup=null, start=0, last=0, rollAt=-1, quality=52, slow=0;
    let stopped=false, width=0, height=0, dirty=null;
    let landing=null;
    let paintFire=null;
    function burn(layer,targets) {
      paintFire=null;
      if (!layer) return;
      try {
        const draw=firePainter(layer,targets);
        paintFire=(ms,lean) => {
          try { draw(ms,lean); }
          catch (_) { paintFire=null; layer.classList.remove('is-lit'); }
        };
      } catch (_) {} // Leave the CSS fallback and flight intact without a working canvas.
    }
    function resolution(ceiling) {
      const ratio=Math.min(window.devicePixelRatio||1,1.25,Math.sqrt(ceiling/(width*height)));
      canvas.style.width=`${width}px`; canvas.style.height=`${height}px`;
      canvas.width=Math.max(1,Math.floor(width*ratio)); canvas.height=Math.max(1,Math.floor(height*ratio));
      c.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
      dirty=null;
    }
    function dock() {
      if (stopped) return;
      if (frame!==null) window.cancelAnimationFrame(frame);
      if (warmup!==null) window.cancelIdleCallback?.(warmup);
      frame=warmup=null;
      landing=null;
      paintFire=null;
      canvas.remove(); canvas.width=canvas.height=1;
      host.classList.remove("is-cruising","is-lean");
      pet.classList.remove("is-roaming","is-mirrored");
    }
    function destroy() {
      dock(); stopped=true;
    }
    function retarget() {
      if (frame===null) return;
      const at=Math.max(hold+travel*(1-trail),performance.now()-start);
      landing={ at, move:path.redirect(pet.getBoundingClientRect()) };
    }
    function render(elapsed,roll=0) {
      if (dirty) c.clearRect(...dirty);
      const progress=clamp((elapsed-hold)/travel,0,1);
      const growth=lerp(.3,1,smooth(clamp(Math.min(elapsed/unfold,(duration-elapsed)/retract),0,1)));
      if (landing && elapsed>landing.at) landing.move(smooth((elapsed-landing.at)/(duration-landing.at)));
      // Contraction around a point inside the dirty bounds keeps every pixel inside them.
      if (growth<1) {
        c.save(); c.translate(path.mouthX,path.mouthY); c.scale(growth,growth);
        c.translate(-path.mouthX,-path.mouthY);
      }
      dirty=paint(c,art,path,progress,quality,roll) || [0,0,width,height];
      if (growth<1) c.restore();
    }
    function rollAngle(now) {
      if (rollAt<0) return 0;
      // Finish a late roll before landing; never squeeze it into the final blink.
      const span=Math.min(1000,start+hold+travel-rollAt);
      if (span<300 || now-rollAt>=span) { rollAt=-1; return 0; }
      return smooth(clamp((now-rollAt)/span,0,1))*tau;
    }
    function tick(now) {
      if (frame===null || stopped) return;
      if (!canvas.isConnected || document.visibilityState!=="visible") return dock();
      try {
        const elapsed=now-start;
        if (elapsed>=duration) { dock(); onFinish?.(); return; }
        // Keep 90 Hz native; skip alternate frames at 120/144 Hz.
        if (last && now-last<10) { frame=window.requestAnimationFrame(tick); return; }
        if (last && now-last>25 && ++slow>=3 && quality>32) {
          quality-=10; slow=0;
          if (quality===32) { resolution(560000); host.classList.add("is-lean"); }
        }
        if (paintFire) paintFire(elapsed,quality===32);
        // A steady fire-breathing pose needs no repaint unless the user rolls it.
        if (!dirty || last-start<unfold || elapsed>hold || rollAt>=0) {
          render(elapsed,rollAngle(now));
        }
        last=now; frame=window.requestAnimationFrame(tick);
      } catch (_) { dock(); }
    }
    function warm() {
      warmup=null;
      if (frame===null || !canvas.isConnected || document.visibilityState!=="visible") return;
      try { puffs(); } catch (_) { dock(); }
    }
    function launch(flip=false) {
      if (stopped || host.isConnected===false || document.visibilityState!=="visible") return;
      if (frame!==null) { if (flip) rollAt=performance.now(); return; }
      try {
        width=window.innerWidth; height=window.innerHeight;
        if (!width || !height) return;
        path=pathFor(width,height,pet.getBoundingClientRect());
        quality=52; last=slow=0;
        resolution(1050000);
        render(0);
        shadow.appendChild(canvas);
        pet.classList.toggle("is-mirrored",path.sign<0);
        pet.classList.add("is-roaming");
        host.classList.add("is-cruising");
        start=performance.now(); rollAt=flip?start:-1;
        frame=window.requestAnimationFrame(tick);
        if (!puffArt && window.requestIdleCallback) warmup=window.requestIdleCallback(warm,{timeout:1200});
      } catch (_) { dock(); }
    }
    return { launch, burn, retarget, dock, destroy, get flying() { return frame!==null; } };
  }
  globalThis.__cdpBridgeFlight={ mount };
})();
