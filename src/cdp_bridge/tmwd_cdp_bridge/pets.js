// Shared by the isolated HUD and extension popup. No page markup or external resources.
;(function () {
  const ns = 'http://www.w3.org/2000/svg';
  const normalize = id => id === 'sheep' || id === 'cat' ? 'sheep' : 'dragon';
  const add = (parent, tag, cls, attrs = {}) => {
    const node = document.createElementNS(ns, tag);
    if (cls) node.setAttribute('class', cls);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    parent.appendChild(node);
    return node;
  };

  function drawSheep(face) {
    const navy = '#49302b', milk = '#fffbec', shade = '#e8bb81';
    const sheep = add(face, 'g', 'pet-sheep', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    const light = add(sheep, 'g', 'sheep-sunrise');
    for (const [cx,cy,r] of [[41,15,5.5], [60,11,7], [79,15,5.5]]) {
      const sun = add(light, 'g', 'sheep-sun', { transform: `translate(${cx} ${cy}) scale(${r/7})` });
      path(sun, 'sheep-rays', 'M0 -10 V-8 M-7 -7 L-6 -6 M7 -7 L6 -6 M-10 0 H-8 M8 0 H10 M-7 7 L-6 6 M7 7 L6 6 M0 8 V10', 'none', '#ed8b16', 1.5);
      add(sun, 'circle', null, { cx: 0, cy: 0, r: 6, fill: '#ffb929', stroke: '#b54e0a', 'stroke-width': 1.2 });
      path(sun, null, 'M-4 0 Q-2 -5 2 -3 L0 0Z', milk, 'none');
    }
    const cloud = add(sheep, 'g', 'sheep-cloud');
    path(cloud, 'pet-ground', 'M2 93 Q7 98 15 94 C9 82 27 82 26 90 Q43 74 60 99 Q78 77 91 91 C93 76 110 84 104 94 Q112 99 118 91 Q115 104 98 104 Q93 114 73 111 Q60 120 47 111 Q27 115 21 105 Q6 106 2 93Z', '#9ae2cf', '#20554d', 1.8);
    path(cloud, null, 'M11 99 Q23 100 22 92 Q20 89 18 93 M92 99 C103 104 105 89 98 91 Q95 95 100 96 M44 108 Q57 104 60 111 Q67 106 78 108', 'none', '#fffcce', 2.5);
    path(sheep, 'sheep-wool', 'M30 61 C11 62 14 82 23 83 C13 96 33 109 43 101 Q60 116 77 101 C87 109 108 96 97 83 C108 71 98 60 88 61Z', milk, navy, 2.2);
    path(sheep, 'sheep-curls', 'M28 68 C15 75 34 84 33 74 Q31 71 28 75 M28 97 Q21 91 29 86 Q37 83 38 90 M90 68 C105 76 87 83 87 74 Q88 71 91 75 M92 97 Q99 91 91 86 Q83 83 82 90 M51 98 Q58 105 71 97', 'none', shade, 2.2);
    const head = add(sheep, 'g', 'pet-head');
    for (const transform of ['translate(0 0)', 'translate(120 0) scale(-1 1)']) {
      const half = add(head, 'g', 'sheep-horn', { transform });
      path(half, 'sheep-ear', 'M38 44 Q17 42 4 59 Q19 70 36 55Z', '#fbe1b9', navy);
      path(half, null, 'M29 49 L10 59 Q18 63 29 49Z', '#f09279', 'none');
      path(half, 'sheep-spiral', 'M46 28 C28 5 3 20 8 39 C11 53 32 54 32 38 C31 28 17 27 17 36 Q17 41 23 39 Q19 35 23 35 C32 43 13 45 15 33 C17 24 31 23 35 36Z', '#db8125', navy, 2);
      path(half, null, 'M39 27 C25 12 8 24 11 37 Q14 48 24 46', 'none', '#ffda6b', 3);
      path(half, 'sheep-horn-bands', 'M31 19 L29 25 M20 19 L22 25 M11 25 L16 29 M8 35 L14 35 M13 45 L17 42 M23 48 L23 43', 'none', '#945120', 1.4);
      add(half, 'circle', null, { cx: 15, cy: 62, r: 3, fill: '#3eae8a', stroke: '#aa6623', 'stroke-width': 1.5 });
    }
    path(head, 'sheep-face', 'M30 44 Q35 24 60 26 Q85 24 90 44 Q94 56 84 65 Q60 86 36 65 Q26 56 30 44Z', '#ffe1b6', navy, 2.2);
    path(head, 'sheep-muzzle', 'M38 62 Q40 52 52 55 Q60 47 68 55 Q80 52 82 62 Q60 84 38 62Z', milk, 'none');
    path(head, 'sheep-fleece', 'M30 43 Q24 36 33 30 Q33 20 45 23 Q49 14 60 20 Q70 13 76 23 Q89 19 88 32 Q98 37 89 45 Q81 47 75 40 Q68 46 61 41 Q53 49 44 40 Q36 47 30 43Z', milk, navy, 2);
    path(head, 'sheep-curls', 'M32 40 C42 41 44 27 36 31 M46 29 C42 37 54 42 57 34 Q58 29 52 31 M64 24 C55 31 71 40 72 31 Q73 28 68 29 M80 27 C73 31 80 40 86 36', 'none', '#deb477', 1.9);
    path(head, 'sheep-gem', 'M60 31 L64 36 L60 41 L56 36Z', '#38b68e', '#a85919', 1.3);
    add(head, 'ellipse', 'pet-blush', { cx: 37, cy: 60, rx: 5, ry: 3 });
    add(head, 'ellipse', 'pet-blush', { cx: 83, cy: 60, rx: 5, ry: 3 });
    const eyes = add(head, 'g', 'pet-eyes-open');
    for (const x of [45, 75]) {
      add(eyes, 'ellipse', 'sheep-iris', { cx: x, cy: 52, rx: 5.6, ry: 6.3, fill: '#92552f', stroke: navy, 'stroke-width': 1.7 });
      add(eyes, 'ellipse', 'sheep-pupil', { cx: x, cy: 51.6, rx: 4.4, ry: 4.1, fill: '#241929' });
      add(eyes, 'circle', 'pet-glint', { cx: x-1.7, cy: 49.6, r: 1.65 });
      add(eyes, 'circle', 'pet-glint', { cx: x+1.9, cy: 54, r: .95 });
    }
    add(head, 'path', 'pet-eyes-closed', { d: 'M40 49 Q46 54 52 49 M68 49 Q74 54 80 49' });
    add(head, 'path', 'pet-eyes-happy', { d: 'M40 51 Q46 43 52 51 M68 51 Q74 43 80 51' });
    path(head, 'pet-brows', 'M40 45 Q44 42 49 45 M80 45 Q76 42 71 45');
    path(head, 'pet-brows-worry', 'M39 46 Q46 46 49 42 M81 46 Q74 46 71 42');
    add(head, 'path', 'pet-nose', { d: 'M56.7 57 Q60 55.6 63.3 57 Q61.5 60.8 60 60.8 Q58.5 60.8 56.7 57 Z' });
    add(head, 'path', 'pet-mouth', { d: 'M60 60.8 Q57 65 53.5 62.8 M60 60.8 Q63 65 66.5 62.8' });
    add(head, 'path', 'pet-mouth-sad', { d: 'M54.5 64 Q60 59.5 65.5 64' });
    path(head, 'sheep-tear', 'M82 55 Q90 64 82 65 Q75 65 82 55Z', '#89e4ff', navy, 1.2);
    const collar = add(sheep, 'g', 'sheep-sash');
    path(collar, null, 'M30 65 Q60 80 90 65 L86 76 Q60 89 34 76Z', '#c72f26', navy, 1.8);
    path(collar, 'sheep-braid', 'M34 70 Q60 82 86 70 M36 74 Q60 85 84 74', 'none', '#ffe696', 1.4);
    const jade = add(collar, 'g', 'sheep-jade');
    path(jade, 'sheep-knot', 'M60 82 C47 71 48 87 60 82 C72 71 72 87 60 82 L56 96 L60 94 L64 96Z', '#de3421', '#ad4515', 1.7);
    add(jade, 'circle', null, { cx: 60, cy: 88, r: 7.4, stroke: '#8f5113', fill: '#ffc544', 'stroke-width': 1.5 });
    add(jade, 'circle', null, { cx: 60, cy: 88, r: 5.3, fill: '#208d72' });
    path(jade, null, 'M56 88 Q59 83 62 86 M59 91 Q63 92 64 88', 'none', '#bcffda', 1.65);
    for (const x of [44,76]) {
      const leg = add(sheep, 'g', 'sheep-leg', { transform: `translate(${x} 91)` });
      path(leg, null, 'M-8 -6 Q-2 0 7 -6 L6 9 L-6 9Z', '#ffe7bc', navy, 1.7);
      path(leg, 'sheep-hoof', 'M-6 7 L6 7 Q12 17 0 15 Q-12 17 -6 7Z', '#875336', navy, 1.8);
      path(leg, null, 'M0 11 v4 M-5 9 h4', 'none', '#edba76', 1.2);
    }
    add(face, 'path', 'pet-chain', { d: 'M60 94 C58 98 62 111 60 127' });
  }

  const ink = '#54240f', bronze = '#993917', amber = '#df7916', gold = '#ffc33a', cream = '#fff1b3';
  const wine = '#421421', crimson = '#971633', vermilion = '#db2d21', flare = '#ff8529', ivory = '#fff9df';
  const path = (parent, name, d, fill = 'none', stroke = ink, width = 2) =>
    add(parent, 'path', name, { d, fill, stroke, 'stroke-width': width });

  // Four cubic bends, joined at horizontal tangents. Project the ribs onto the local
  // normal once when constructing the SVG; the animation only turns the joints.
  function bend(parent, x, y, arm, back, endX, endY, radius, tip, count) {
    function at(t, side, along = 0) {
      const u = 1 - t, dx = endX - x, dy = endY - y;
      const cx = x + 3*u*u*t*arm + 3*u*t*t*(dx - back) + t*t*t*dx;
      const cy = y + (3*u*t*t + t*t*t)*dy;
      const tx = u*u*arm + 2*u*t*(dx - arm - back) + t*t*back, ty = 2*u*t*dy;
      const span = Math.hypot(tx, ty), offset = (u*radius + t*tip)*side;
      return `${(cx + (tx*along - ty*offset)/span).toFixed(1)} ${(cy + (ty*along + tx*offset)/span).toFixed(1)}`;
    }
    // One path per material, not a DOM node for each scale, ray or plate.
    function edge(side) {
      return Array.from({ length: 25 }, (_, i) => at(i/24, side, i === 0 ? -1 : i === 24 ? 1 : 0));
    }
    const ribbon = (name, a, b, color) => path(parent, name,
      `M${edge(a).join(' L')} L${edge(b).reverse().join(' L')}Z`, color, 'none');
    let fins = '', rays = '', scales = '', glints = '', plates = '';
    for (let i = 0; i < count; i++) {
      const t = (i + .5)/count;
      if (!(i % 2)) {
        fins += `M${at(t, -.8, -7)} C${at(t, -1.84, -2)} ${at(t, -1.38, 6)} ${at(t, -1.91, 12)} Q${at(t, -1.28, 12)} ${at(t, -.72, 7)}Z`;
        rays += `M${at(t, -.94, -4)} Q${at(t, -1.38)} ${at(t, -1.56, 8)} Q${at(t, -1.18, 7)} ${at(t, -.82, 3)}Z`;
      }
      for (const [shift, side] of [[0, -.48], [.48, .05]]) {
        const s = t - shift/count;
        scales += `M${at(s, side - .28, -2)} Q${at(s, side, 7)} ${at(s, side + .28, -2)} Q${at(s, side, 1.5)} ${at(s, side - .28, -2)}Z`;
        glints += `M${at(s, side - .22, -3)} Q${at(s, side - .16, -.2)} ${at(s, side, .6)}`;
      }
      plates += `M${at(t, .43)} Q${at(t, .73, 3)} ${at(t, .97, 1)}`;
    }
    path(parent, 'dragon-spines', fins, vermilion, wine, 1.7);
    path(parent, null, rays, gold, 'none');
    ribbon('dragon-coil', -1, 1, amber);
    ribbon(null, -.94, -.82, cream);
    ribbon(null, -.72, .23, gold);
    ribbon(null, -.42, -.13, '#ffe373');
    ribbon(null, .28, .47, '#bc4a11');
    ribbon('dragon-belly', .43, 1, cream);
    ribbon(null, .77, 1, '#f5a031');
    path(parent, 'dragon-scales', scales, bronze, 'none');
    path(parent, null, glints, 'none', ivory, 1.65);
    path(parent, 'dragon-plates', `M${edge(.43).join(' L')}${plates}`, 'none', bronze, 1.15);
    path(parent, null, `M${edge(-1).join(' L')} M${edge(1).join(' L')}`, 'none', wine, 2.25);
  }

  const iron = '#11101b', steel = '#54556a', edgeLight = '#d2d4d5';

  // Draw the interlocked links as three compound paths, even on long runs.
  function chain(parent, ...runs) {
    let rings = '', glints = '', joints = '';
    for (const run of runs) {
      for (let i = 2; i < run.length; i += 2) {
        const x = run[i-2], y = run[i-1], dx = run[i] - x, dy = run[i+1] - y;
        const length = Math.hypot(dx, dy), n = Math.max(1, Math.round(length / 11));
        const at = (s, h) => `${(x + dx*s/n - dy*h/length).toFixed(1)} ${(y + dy*s/n + dx*h/length).toFixed(1)}`;
        for (let k = 0; k < n; k++) {
          rings += `M${at(k+.26,-3)} L${at(k+.74,-3)} C${at(k+1.08,-3)} ${at(k+1.08,3)} ${at(k+.74,3)} L${at(k+.26,3)} C${at(k-.08,3)} ${at(k-.08,-3)} ${at(k+.26,-3)}Z`;
          glints += `M${at(k+.09,-2)} Q${at(k+.2,-3.6)} ${at(k+.52,-3.35)}`;
          joints += `M${at(k-.22,0)} L${at(k+.22,0)}`;
        }
      }
    }
    path(parent, 'dragon-links', rings + joints, 'none', iron, 4.6);
    path(parent, 'dragon-steel', rings, 'none', steel, 2.1);
    path(parent, 'dragon-rust', joints, 'none', '#ac6946', 1.85);
    path(parent, 'dragon-link-glints', glints, 'none', edgeLight, 1.2);
  }

  function lock(parent, position) {
    const padlock = add(parent, 'g', 'dragon-lock', { transform: position });
    const bow = 'M-5 2 V-3 C-5 -11 5 -11 5 -3 V2';
    path(padlock, null, bow, 'none', iron, 5);
    path(padlock, null, bow, 'none', edgeLight, 1.8);
    path(padlock, 'dragon-steel', 'M-9 0 H9 V11 L0 16 L-9 11Z', steel, iron, 2.3);
    path(padlock, null, 'M-7 2 H7 M-6 4 v1 M6 4 v1', 'none', edgeLight, 1.45);
    path(padlock, null, 'M-7 10 L0 14 L7 10', 'none', '#c76b30', 1.6);
    path(padlock, 'dragon-keyhole', 'M-1.3 7 A2.4 2.4 0 1 1 1.3 7 L2.3 11 H-2.3Z', iron, '#f29729', 1);
  }

  function drawTalon(parent, position) {
    const claw = add(parent, 'g', 'dragon-claw', { transform: position });
    path(claw, 'dragon-toes', 'M10 -4 Q5 -9 -5 -7 C-11 -8 -14 -17 -21 -15 Q-26 -14 -23 -9 Q-21 -6 -13 -3 Q-22 -6 -27 -4 C-33 -1 -30 6 -24 6 Q-19 6 -12 5 Q-22 11 -18 16 Q-15 20 -9 16 Q-5 12 -3 10 C-3 18 4 20 9 16 Q12 12 9 6 Q12 4 12 1Z', amber, wine, 2.2);
    path(claw, null, 'M9 -3 Q2 -7 -6 -5 Q-14 -8 -18 -13 Q-23 -15 -21 -10 L-9 -2 Q-8 1 -12 0 Q-24 -5 -26 0 Q-26 4 -15 2 Q-7 1 -8 5 Q-18 11 -16 15 Q-13 17 -6 10 Q-2 6 0 7 Q-2 15 5 15 Q10 14 7 5 L10 0Z', gold, 'none');
    path(claw, null, 'M-14 -11 Q-17 -10 -17 -7 M-20 -3 Q-18 0 -20 5 M-13 9 Q-10 10 -9 14 M-1 10 Q3 7 8 9', 'none', bronze, 1.75);
    path(claw, 'dragon-talons', 'M-20 -9 Q-29 -13 -36 -5 C-35 -16 -26 -19 -19 -15 Q-17 -12 -20 -9Z M-26 -4 Q-39 -2 -38 13 C-34 7 -30 5 -25 5 Q-22 0 -26 -4Z M-18 12 Q-30 17 -24 27 C-21 21 -18 20 -12 17 Q-12 13 -18 12Z M0 14 Q1 20 -7 23 C4 25 11 21 8 14 Q4 11 0 14Z', ivory, wine, 2.2);
    path(claw, null, 'M-21 -10 Q-28 -13 -33 -9 Q-28 -15 -20 -14Z M-26 -3 Q-28 2 -35 8 Q-32 4 -26 4Z M-14 16 Q-20 18 -23 23 Q-21 18 -17 14Z M1 15 Q3 20 -3 22 Q5 21 6 15Z', gold, 'none');
    path(claw, null, 'M-14 -9 Q-9 -5 -5 -5 M-16 -1 L-10 -1 M-11 9 L-6 6 M2 6 L5 5', 'none', ivory, 2);
  }

  function drawLeg(parent, name, d, joint, fringe, band) {
    const leg = add(parent, 'g', name);
    path(leg, null, d, 'none', wine, 19.2);
    path(leg, null, d, 'none', amber, 14.4);
    path(leg, null, d, 'none', gold, 9.6);
    path(leg, null, d, 'none', '#ffe682', 3.6);
    path(leg, 'dragon-cuff', fringe, vermilion, wine, 1.7);
    const cuff = add(leg, 'g', 'dragon-shackle', { transform: band });
    path(cuff, 'dragon-steel', 'M-5 -9 Q0 -12 5 -9 L5 9 Q0 12 -5 9Z', steel, iron, 2.4);
    path(cuff, null, 'M-3 -8 L-3 8 M1 -5 h.5 M1 4 h.5', 'none', edgeLight, 1.8);
    path(cuff, 'dragon-rust', 'M3 -7 V7', 'none', '#9f4f32', 1.4);
    drawTalon(leg, joint);
  }

  function drawHead(body) {
    const head = add(body, 'g', 'dragon-head');
    path(head, 'dragon-antler', 'M50 43 C53 30 49 25 42 22 Q33 18 33 9 Q39 16 47 15 Q48 10 42 5 C53 5 57 13 57 21 Q63 19 65 11 Q68 21 59 28 L61 40Z', amber, wine, 2.5);
    path(head, null, 'M53 33 C54 22 42 22 37 14 Q45 20 51 17 Q51 11 46 8 Q55 10 55 25 L63 19 Q56 27 56 33Z', cream, 'none');

    const mane = add(head, 'g', 'dragon-mane');
    path(mane, 'dragon-mane-rim', 'M45 56 C45 45 35 42 37 27 Q46 38 58 32 Q70 20 87 20 L79 32 C99 25 111 36 130 16 Q127 35 104 39 Q119 43 134 31 C131 49 119 55 100 53 Q111 65 124 56 C122 72 104 76 90 67 Q93 79 107 82 Q90 87 77 76 Q72 87 79 98 Q59 94 53 78Z', crimson, wine, 2.6);
    path(mane, null, 'M54 68 Q46 47 41 35 Q54 43 62 34 L77 27 L72 39 C90 29 108 41 124 25 Q117 36 96 37 Q88 37 83 43 C97 38 113 53 129 38 Q122 54 99 49 Q93 47 89 51 Q105 68 119 62 Q110 74 89 61 Q84 59 83 62 Q88 75 99 81 Q85 80 75 68 Q68 80 74 92 Q60 85 54 68Z', vermilion, 'none');
    path(mane, null, 'M56 49 Q75 30 100 35 L80 44 C95 40 110 53 123 44 Q115 54 96 49 Q87 46 80 51 Q99 64 112 65 Q103 69 91 61 Q80 54 75 60 Q77 68 86 76 Q73 69 69 64 L66 76Z', flare, 'none');
    path(mane, null, 'M93 45 Q109 50 120 46 Q114 53 93 45Z M79 54 Q88 52 101 63 Q88 57 79 59Z M69 62 Q74 70 81 74 Q73 73 69 62Z', gold, 'none');

    path(head, 'dragon-antler', 'M61 43 C68 36 75 30 73 24 Q67 14 71 5 Q75 14 82 16 Q91 14 98 4 Q100 9 96 14 C109 12 119 13 129 4 C124 17 111 21 100 23 Q92 24 88 29 Q105 29 114 23 Q109 34 84 37 Q76 39 72 48Z', gold, wine, 2.55);
    path(head, null, 'M67 43 Q76 29 82 25 C95 17 109 22 123 11 Q116 19 99 22 Q88 24 84 31 Q98 31 108 27 Q101 34 83 35 Q76 37 70 45Z', bronze, 'none');
    path(head, null, 'M66 41 Q78 29 75 22 L72 11 Q79 27 96 8 L90 18 Q108 15 122 10 Q115 16 98 18 Q84 20 80 28Z M88 31 Q99 30 106 28 Q99 32 88 32Z', ivory, 'none');
    path(head, 'dragon-ear', 'M65 47 C74 40 85 42 99 35 Q91 53 70 55Z', gold, wine, 2);
    path(head, null, 'M71 50 Q82 43 93 40 Q84 49 71 52Z', bronze, 'none');
    path(head, null, 'M70 46 Q81 43 90 40 Q83 44 72 48Z', ivory, 'none');

    path(head, 'dragon-beard', 'M28 84 Q50 81 63 62 Q71 62 85 68 Q80 72 74 72 Q77 81 85 84 Q76 87 68 80 Q67 91 73 96 Q61 94 56 85 C55 90 47 97 35 96 Q42 94 43 89 Q35 92 28 84Z', crimson, wine, 2);
    path(head, null, 'M36 86 Q49 82 64 65 Q71 67 78 68 Q68 70 78 82 Q69 79 65 73 Q62 82 68 92 Q60 86 59 79 Q54 89 43 94 Q48 89 47 86Z', flare, 'none');
    path(head, null, 'M47 90 Q56 80 67 68 Q67 73 72 77 Q66 75 64 74 Q61 79 63 84 L59 77 Q57 84 47 90Z', gold, 'none');
    const jaw = add(head, 'g', 'dragon-maw');
    path(jaw, 'dragon-jaw', 'M18 82 Q35 85 44 77 L59 65 Q66 62 68 68 Q60 81 44 87 C34 91 23 91 18 82Z', gold, wine, 2.15);
    path(jaw, null, 'M26 87 Q43 88 63 69 Q57 80 43 85 Q35 89 26 87Z', ivory, 'none');
    path(jaw, 'dragon-throat', 'M20 66 Q43 63 59 60 Q66 60 63 67 C53 78 34 87 19 82 Q34 76 20 66Z', '#320c1d', wine, 1.8);
    path(jaw, 'dragon-tongue', 'M21 81 C34 81 39 69 54 72 Q43 82 21 81Z', '#ec3030', 'none');
    path(jaw, null, 'M28 81 Q42 73 49 73 Q41 74 36 80Z', '#ff8455', 'none');
    path(jaw, 'dragon-tusks', 'M24 82 Q20 79 20 75 Q25 80 30 82Z M35 82 Q33 80 34 76 Q36 79 41 80Z M46 78 Q44 75 45 72 L52 75Z', cream, wine, 1.25);
    path(head, 'dragon-fangs', 'M22 65 Q21 76 33 81 Q29 74 33 66Z M35 66 Q34 72 40 76 Q39 70 43 65Z M44 64 Q44 70 48 72 L52 62Z M54 62 L57 68 L60 61Z', ivory, wine, 1.45);
    path(head, null, 'M24 68 Q24 73 30 78 Q27 73 28 68Z M36 67 L39 73 L39 67Z M46 66 L48 69 L49 65Z', '#f4bc65', 'none');

    path(head, 'dragon-face', 'M15 63 Q16 52 28 55 Q34 56 40 46 Q44 41 41 32 Q47 38 54 39 Q66 36 78 41 Q77 47 70 52 Q77 54 85 51 Q81 59 71 60 Q74 64 80 64 Q75 70 65 70 Q59 62 51 65 Q27 73 15 63Z', gold, wine, 2.2);
    path(head, null, 'M35 55 Q41 47 48 44 Q61 40 74 42 C69 45 64 55 61 57 Q68 55 76 55 Q66 57 65 61 L72 65 Q66 67 60 63 Q54 60 46 63Z', amber, 'none');
    path(head, null, 'M34 54 Q42 42 50 43 Q38 51 39 57Z M43 58 Q50 61 59 57 Q52 64 43 58Z M63 54 Q72 54 78 55 Q70 55 64 58Z', cream, 'none');
    path(head, 'dragon-cheek', 'M56 61 Q66 59 71 55 Q67 60 64 60 Q66 65 75 65 Q68 70 62 64Z', bronze, 'none');
    path(head, null, 'M60 61 Q65 63 67 66 Q63 65 60 61Z M68 59 Q74 55 82 53 Q78 57 68 59Z', ivory, 'none');
    path(head, 'dragon-snout', 'M15 64 C11 59 13 52 18 50 Q21 49 23 54 C29 48 32 53 34 56 Q39 60 46 60 Q54 59 58 64 C42 62 33 72 21 68 Q17 68 15 64Z', '#ffdc65', wine, 1.95);
    path(head, null, 'M17 64 Q26 68 33 60 Q41 64 50 62 Q46 62 32 67 Q21 69 17 64Z', amber, 'none');
    path(head, 'dragon-nostril', 'M15 61 Q13 55 19 54 Q23 52 27 57 Q27 61 23 60 Q21 59 19 64 Q17 64 15 61Z', wine, '#290e1b', 1.35);
    path(head, null, 'M16 58 Q18 54 23 56 Q19 56 18 60Z M25 54 Q30 51 32 57 Q28 54 25 55Z M33 57 Q39 61 46 61 Q37 63 33 57Z', ivory, 'none');
    const eyes = add(head, 'g', 'pet-eyes-open');
    path(eyes, 'dragon-socket', 'M37 52 Q52 43 72 41 Q67 45 63 54 C58 63 42 63 37 52Z', '#260c1c', wine, 2.2);
    path(eyes, 'dragon-iris', 'M40 53 Q50 47 66 44 C62 54 56 60 48 59 Q43 58 40 53Z', '#ee301a', '#ffb533', 1.35);
    path(eyes, 'dragon-eye-fire', 'M42 54 Q51 50 60 47 Q58 55 54 57 Q47 61 42 54Z', '#fff16a', 'none');
    path(eyes, null, 'M45 55 Q52 58 56 52 Q53 60 45 55Z', ivory, 'none');
    path(eyes, 'dragon-pupil', 'M51 47 Q45 53 50 59 Q56 53 51 47Z', '#190717', 'none');
    add(eyes, 'circle', 'pet-glint', { cx: 48.5, cy: 53, r: 2 });
    path(head, 'pet-eyes-closed', 'M42 52 Q52 59 64 49');
    path(head, 'dragon-brow', 'M34 36 Q41 45 49 40 C59 34 70 40 82 29 Q80 39 68 41 Q75 43 81 40 Q76 46 66 45 Q55 45 39 54 Q34 49 34 36Z', crimson, wine, 2.2);
    path(head, null, 'M37 42 Q43 46 50 42 C59 37 70 41 77 35 Q72 40 62 42 Q52 43 40 51Z', flare, 'none');
    path(head, null, 'M40 45 Q44 47 52 42 L41 48Z M54 41 Q60 38 67 40 L54 43Z', ivory, 'none');

    const whiskers = add(head, 'g', 'dragon-whiskers');
    path(whiskers, null, 'M33 60 C19 65 6 55 8 42 C10 31 27 33 29 21 Q30 14 22 9 Q28 18 21 22 C12 26 3 26 2 41 C0 59 19 72 33 66Z M33 63 C15 64 1 76 4 89 C7 103 31 99 51 90 C65 84 78 85 87 95 C81 81 67 78 49 85 C26 94 11 95 10 87 C8 78 21 70 34 68Z', wine, 'none');
    path(whiskers, null, 'M32 62 C17 67 3 54 6 41 C8 29 25 32 27 20 Q27 19 26 17 C26 27 6 25 4 41 C2 57 18 70 32 64Z M32 65 C16 66 4 77 6 88 C9 100 29 97 50 88.5 C65 82 76 84 82 89 C75 82 64 81 49 86.5 C25 96 10 97 8 87 C6 77 20 68 33 66Z', cream, 'none');
    path(head, 'dragon-smoke', 'M15 56 Q1 54 6 42 Q7 49 12 45 Q16 40 6 36 Q1 30 4 21 Q2 28 14 31 Q28 37 17 48 Q12 51 15 56Z', '#392330', 'none');
    path(head, 'dragon-charge', 'M21 77 L12 82 L15 77 L4 72 L12 70 L8 65 L20 72 L33 73Z', '#fff5ab', '#ff520f', 2);
  }

  function drawDragon(face) {
    const dragon = add(face, 'g', 'dragon', { transform: 'translate(336 0) scale(-1 1)', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    const spin = add(dragon, 'g', 'dragon-spin');
    const body = add(spin, 'g', 'dragon-body');
    path(body, 'dragon-embers', 'M132 74 l6 -10 -1 9 -6 5Z M150 38 l-5 -12 8 7Z M203 23 l6 -9 -2 9 -5 4Z M229 47 l6 -15 1 10 -6 8Z M274 41 l1 -10 5 5Z M89 104 l-4 6 -3 -10Z M302 78 l7 -4 -2 6 -5 2Z M117 41 l8 -13 1 8Z M161 100 l-2 10 7 -9Z', '#ffac1a', '#bc2012', 1.3);
    const wave = add(body, 'g', 'dragon-wave');
    const haunch = add(wave, 'g', 'dragon-haunch');
    const tail = add(haunch, 'g', 'dragon-tail');
    path(tail, 'dragon-flame', 'M275 50 C273 38 290 32 284 17 Q295 22 292 34 C307 27 312 20 312 12 C323 19 316 32 306 39 Q324 36 333 19 C334 40 322 50 305 51 Q317 58 331 51 C324 65 307 66 295 59 Q301 69 316 70 Q293 77 276 60 Q273 55 275 50Z', crimson, wine, 2.3);
    path(tail, null, 'M277 52 Q279 43 289 27 L287 40 C296 33 310 32 314 18 Q316 32 300 42 Q318 44 330 29 Q323 48 300 49 Q309 59 326 55 Q313 65 290 55 Q293 64 305 69 Q284 67 277 58Z', vermilion, 'none');
    path(tail, null, 'M278 53 C286 40 300 40 311 26 Q308 37 294 45 Q315 45 326 36 Q318 47 295 48 Q304 57 318 58 Q298 60 286 54 Q288 61 295 65 Q283 61 278 57Z', flare, 'none');
    path(tail, null, 'M277 54 Q287 43 306 35 L294 46 Q312 47 323 40 Q313 51 290 51 Q296 56 306 57 Q289 56 286 54 L289 60 L278 57Z', gold, 'none');
    path(tail, null, 'M277 54 Q288 46 298 41 L290 48 Q303 49 315 45 Q306 50 287 51 L292 55 L284 54 L288 58 L278 57Z', ivory, 'none');
    drawLeg(haunch, 'dragon-far-hind', 'M230 97 Q263 91 262 111 L277 113', 'translate(285 113) scale(-.87 .87) rotate(7)', 'M258 111 Q254 120 263 125 Q261 121 264 119 Q266 122 271 122 Q267 119 267 113Z', 'translate(270 112) rotate(9)');
    bend(haunch, 235, 98, 26, 21, 282, 55, 14.4, 7.2, 8);
    bend(wave, 177, 41, 31, 28, 235, 98, 18, 14.4, 10);
    bend(wave, 118, 108, 32, 31, 177, 41, 21.6, 18, 11);
    chain(haunch, [270,49, 278,65], [248,63, 264,78], [240,84, 241,102, 266,115]);
    chain(wave, [161,33, 174,57], [189,30, 177,55], [220,57, 198,79], [234,84, 221,106], [122,87, 128,123], [128,62, 153,86]);
    const fetters = add(wave, 'g', 'dragon-fetters');
    chain(fetters, [106,101, 117,117, 140,116, 157,101, 173,57], [180,52, 191,84, 210,98, 237,97, 255,80]);
    lock(fetters, 'translate(144 116) rotate(-18) scale(.92)');
    lock(fetters, 'translate(193 88) rotate(14)');
    drawLeg(wave, 'dragon-hind', 'M210 86 Q218 106 243 116 L235 133', 'translate(232 133) rotate(-6)', 'M233 124 Q232 113 224 110 Q226 114 223 116 Q217 116 211 111 Q213 121 222 123 Q220 126 216 126 Q226 131 233 124Z', 'translate(237 123) rotate(-61)');
    drawLeg(body, 'dragon-far-front', 'M88 82 Q78 112 57 104', 'translate(62 104) scale(.85) rotate(3)', 'M78 104 Q75 97 68 94 Q70 98 68 101 Q63 99 60 93 Q58 101 62 104Z', 'translate(76 102) rotate(-8)');
    bend(body, 69, 60, 22, 27, 118, 108, 24, 21.6, 8);
    const reach = add(body, 'g', 'dragon-reach');
    drawLeg(reach, 'dragon-front', 'M96 95 Q114 126 89 125 L68 133', 'translate(66 135) rotate(-3) scale(1.03)', 'M79 129 Q87 135 101 133 Q98 137 94 138 Q100 143 108 142 Q101 148 87 142 Q88 145 93 147 Q77 145 79 129Z', 'translate(83 129) rotate(-20)');
    path(body, 'dragon-sheen', 'M119 100 l2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2Z M176 30 l2 7 7 2 -7 2 -2 7 -2 -7 -7 -2 7 -2Z M244 90 l1 4 4 1 -4 2 -1 4 -2 -4 -4 -2 4 -1Z', '#fffbd5', '#f9950b', .65);
    drawHead(body);
    chain(body, [81,87, 90,82, 104,69], [87,96, 100,89, 110,79], [99,91, 106,110, 121,118]);
    lock(body, 'translate(101 95) rotate(-8) scale(.9)');
    const pearl = add(spin, 'g', 'dragon-pearl');
    path(pearl, 'dragon-rays', 'M7 107 L4 100 L11 103 M20 100 L24 93 L25 100 M6 123 L12 121 L10 127 M28 125 L35 127 L33 121', gold, bronze, 1);
    add(pearl, 'circle', null, { cx: 20, cy: 113, r: 11, fill: '#ea650f', stroke: ink, 'stroke-width': 2 });
    add(pearl, 'circle', null, { cx: 19, cy: 111, r: 8.5, fill: gold });
    path(pearl, null, 'M17 103 L19 109 L25 111 L19 113 L17 119 L15 113 L10 111 L15 109Z', '#fffce0', 'none');
    path(dragon, 'pet-chain', 'M168 150 L168 176.7');
    const cloud = add(dragon, 'g', 'dragon-cloud');
    path(cloud, null, 'M130 145 Q137 151 147 145 Q146 133 157 135 Q155 122 169 124 Q175 115 185 122 Q194 120 196 131 Q204 134 202 142 Q208 147 199 150 Q191 156 180 150 Q171 158 159 151 Q147 156 138 150Z', '#4a2633', iron, 1.8);
    path(cloud, 'dragon-cloud-flame', 'M141 145 Q143 136 152 137 Q152 128 161 128 Q167 120 176 127 Q184 123 188 131 Q197 131 196 139 Q203 142 196 146 Q188 151 179 147 Q171 154 161 148 Q150 152 141 145Z', '#ffe6a6', '#e08a1a', 1.2);
    path(cloud, null, 'M146 143 Q154 136 162 141 Q166 144 159 147 M172 146 Q180 139 188 143', 'none', '#fff4c8', 1.4);
    path(cloud, null, 'M149 137 Q154 133 159 136 M176 133 Q181 130 186 133', 'none', '#c97816', 1.1);
  }

  // Keep the dragon preference; only the resting form is an ox.
  function drawCub(face) {
    const dark = '#4f202b', mango = '#ffb72b', glow = '#ffd55f', cream = '#fff3c9';
    const hoof = '#754033', red = '#ce1c23', vermilion = '#a9151d';
    const root = add(face, 'g', 'dragon', { 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    const oval = (parent, cx, cy, rx, ry, fill) => add(parent, 'ellipse', null, { cx, cy, rx, ry, fill });
    oval(root, 60, 113, 31, 3.6, '#51242230');
    path(root, 'pet-chain', 'M60 110 L60 127');
    const calf = add(root, 'g', 'ox-calf');

    // Tail: a soft S-curve with a lifted tuft; the CSS still pivots at 81,100.
    const tail = add(calf, 'g', 'ox-tail');
    path(tail, null, 'M78 96 C88 106 100 103 103 88', 'none', dark, 8.5);
    path(tail, null, 'M78 96 C88 106 100 103 103 88', 'none', mango, 3.6);
    path(tail, null, 'M104 89 C96 85 97 75 112 69 C109 77 118 88 104 89Z', hoof, dark, 2.5);
    path(tail, null, 'M103 84 Q101 81 107 77', 'none', '#e5a570', 2.2);

    // Body: pear silhouette with a light undercoat and two shoulder sheens.
    path(calf, 'ox-body', 'M43 66 C22 70 14 88 20 101 C25 111 42 113 60 113 C78 113 95 111 100 101 C106 88 98 70 77 66Z', mango, dark, 2.9);
    path(calf, null, 'M31 84 Q42 72 60 76 Q78 72 89 84 Q83 105 60 105 Q37 105 31 84Z', '#ffd45c', 'none');
    path(calf, null, 'M27 91 Q34 99 43 99 M93 91 Q86 99 77 99', 'none', '#ffe28a', 2.4);
    path(calf, null, 'M27 91 Q35 79 47 76 M93 91 Q85 79 73 76', 'none', '#e0901f', 1.3);

    // Red festive bib with a gold hem.
    path(calf, null, 'M33 69 Q60 88 87 69 L81 63 H39Z', red, dark, 2.4);
    path(calf, null, 'M35 70 Q60 86 85 70', 'none', glow, 2);

    const feet = add(calf, 'g', 'ox-hooves');
    for (const x of [35, 85]) {
      const foot = add(feet, 'g', null, { transform: `translate(${x} 105)` });
      path(foot, null, 'M-11 -1 Q-12 -13 -1 -13 Q10 -13 11 -1Z', cream, dark, 2.4);
      path(foot, null, 'M-11 -3 Q0 -7 11 -3 Q16 11 3 9 L0 7 L-3 9 Q-16 11 -11 -3Z', hoof, dark, 2.5);
      path(foot, null, 'M0 -1 L0 7', 'none', dark, 2.4);
      path(foot, null, 'M-7 2 L-4 1 M4 1 L6 1', 'none', '#e6ad78', 1.8);
    }

    // The 福 seal stays at (60, 95) as the button during flight.
    const charm = add(calf, 'g', 'ox-charm');
    path(charm, null, 'M48 80 H72 Q77 80 77 85 V105 Q77 110 72 110 H48 Q43 110 43 105 V85 Q43 80 48 80Z', '#ffcf3d', dark, 2.6);
    path(charm, null, 'M48 83 H72 Q74 83 74 86 V104 Q74 107 72 107 H48 Q46 107 46 104 V86 Q46 83 48 83Z', red, vermilion, 1.5);
    path(charm, null, 'M50 85 H70 V105 H50Z', 'none', '#ffe98f', 1.2);
    path(charm, null, 'M46 82 Q48 80.5 50 82 M70 82 Q72 80.5 74 82 M46 108 Q48 109.5 50 108 M70 108 Q72 109.5 74 108', 'none', '#fff2b0', 1.5);
    path(charm, null, 'M51 87.5 L53 89 M50 91 H56 Q54 96 50 99 M53 96 V104 M53 95 L56 97', 'none', cream, 2.1);
    path(charm, null, 'M59 87.5 H70 M60 91 H69 V94.5 H60Z M59.5 97.5 H70 V104.5 H59.5Z M64.7 97.5 V104.5 M59.5 101 H70', 'none', cream, 1.9);

    const head = add(calf, 'g', 'ox-head');
    for (const transform of ['translate(0 0)', 'translate(120 0) scale(-1 1)']) {
      const arm = add(calf, 'g', null, { transform });
      path(arm, null, 'M31 77 Q22 87 35 96 L45 85 L39 82', mango, dark, 2.6);
      path(arm, null, 'M33 93 Q33 85 42 84 Q50 87 47 97 Q43 102 33 93Z M40 91 L46 94', hoof, dark, 2.4);
      const side = add(head, 'g', null, { transform });
      path(side, 'ox-ear', 'M35 38 C25 28 13 28 6 35 C4 44 12 52 23 50 C29 48 33 44 35 38Z', mango, dark, 2.8);
      path(side, null, 'M28 40 C21 34 14 35 10 39 C13 45 20 48 27 45Z', '#fa8770', '#b44928', 1.6);
      path(side, null, 'M30 36 Q31 31 37 30', 'none', '#ffe28a', 2.2);
      path(side, 'ox-horn', 'M43 25 C31 25 22 17 20 4 C14 11 12 21 16 29 C20 36 29 38 36 33Z', '#ffe3a3', dark, 3);
      path(side, null, 'M20 8 C17 15 17 23 22 29 C26 34 32 35 37 32', 'none', '#df944b', 2.2);
      path(side, null, 'M23 10 Q27 22 35 27', 'none', '#fff8dd', 2.4);
      path(side, null, 'M34 30 Q38 33 34 36', 'none', '#f0bd6d', 1.8);
    }
    path(head, 'ox-face', 'M22 48 C22 27 38 17 60 17 C82 17 98 27 98 48 C104 66 85 77 60 77 C35 77 16 66 22 48Z', mango, dark, 3);
    path(head, null, 'M26 43 Q31 20 60 20 Q89 20 94 43 Q82 30 60 30 Q38 30 26 43Z', '#ffdc60', 'none');
    path(head, null, 'M24 57 Q30 50 41 56 Q60 63 79 56 Q90 50 96 57 C92 78 28 78 24 57Z', '#ffe590', 'none');
    path(head, null, 'M52 19 Q60 13 68 19 Q67 31 60 39 Q53 31 52 19Z', '#ffefb0', 'none');
    path(head, null, 'M44 20 Q46 9 56 13 Q60 5 66 12 Q74 8 73 21 Q66 26 60 21 Q52 26 44 20Z', '#ffcf3d', dark, 2.4);
    path(head, null, 'M53 13 Q58 10 62 14 Q66 11 69 15', 'none', '#fff0ad', 2.2);
    path(head, null, 'M31 32 Q36 28 42 30 M78 30 Q84 28 89 32', 'none', '#8a4720', 1.7);
    path(head, 'pet-brows', 'M31 31 Q36 27 42 29 M78 29 Q84 27 89 31');
    const eyes = add(head, 'g', 'pet-eyes-open');
    for (const x of [38, 82]) {
      oval(eyes, x, 43.5, 8.8, 9.8, '#3a1720');
      oval(eyes, x, 46.8, 6.4, 4.6, '#b5531d');
      oval(eyes, x, 43.6, 7.4, 8.2, '#2c1220');
      add(eyes, 'circle', 'pet-glint', { cx: x - 3, cy: 39.4, r: 3.1 });
      add(eyes, 'circle', 'pet-glint', { cx: x + 3.2, cy: 47, r: 1.35 });
      add(eyes, 'circle', 'pet-glint', { cx: x + 2.4, cy: 39.8, r: .75 });
    }
    path(head, 'pet-eyes-closed', 'M33 44 Q40 51 47 44 M73 44 Q80 51 87 44');
    path(head, 'pet-eyes-happy', 'M33 46 Q40 35 47 46 M73 46 Q80 35 87 46');
    path(head, 'pet-brows-worry', 'M33 33 Q39 33 44 28 M87 33 Q81 33 76 28');
    oval(head, 29, 59, 6.4, 3.8, '#ff8468');
    oval(head, 91, 59, 6.4, 3.8, '#ff8468');
    path(head, null, 'M26.5 58.5 L28 56.5 M31 59.5 L32 57.5 M88 59.5 L89 57.5 M91.5 58.5 L93 56.5', 'none', '#ffd9c9', 1.6);
    const muzzle = add(head, 'g', 'ox-muzzle');
    path(muzzle, null, 'M33 62 C33 53.5 45 50 60 50 C75 50 87 53.5 87 62 C87 82 33 82 33 62Z', '#ffa592', dark, 2.6);
    oval(muzzle, 60, 64, 23, 10, '#ffd3c2');
    path(muzzle, null, 'M38 61 Q46 57 54 61 Q60 64 66 61 Q74 57 82 61 Q74 67 60 67 Q46 67 38 61Z', '#ffc4ae', 'none');
    path(muzzle, null, 'M58 52 Q60 50 62 52', 'none', ivory, 2.4);
    for (const x of [48, 72]) {
      oval(muzzle, x, 59.5, 3.4, 4.2, '#301820');
      oval(muzzle, x - 1, 57.8, 1.1, 1.2, '#c97a58');
    }
    path(muzzle, null, 'M44 56 Q48 53 52 56 M68 56 Q72 53 76 56', 'none', '#ffb9a2', 1.6);
    path(muzzle, 'pet-mouth', 'M54 68 Q60 75 66 68');
    path(muzzle, null, 'M57 72.5 Q60 75.5 63 72.5', '#ff8578', 'none', 1.6);
    path(muzzle, 'pet-mouth-sad', 'M54 70 Q60 65 66 70');
  }

  function drawMood(face, sheep) {
    const zzz = add(face, 'g', 'pet-zzz');
    add(zzz, 'path', null, { d: 'M97 15 H105 L97 22 H105' });
    add(zzz, 'path', null, { d: 'M109 8 H114 L109 13 H114' });
    if (!sheep) return;
    const hearts = add(face, 'g', 'pet-hearts');
    const heartPath = 'M0 6 C-1 2 -8 1 -10 5 C-12 10 -5 14 0 20 C5 14 12 10 10 5 C8 1 1 2 0 6 Z';
    add(add(hearts, 'g', null, { transform: 'translate(92 13) rotate(12) scale(0.78)' }), 'path', 'pet-heart', { d: heartPath });
    add(add(hearts, 'g', null, { transform: 'translate(105 28) rotate(-14) scale(0.46)' }), 'path', 'pet-heart', { d: heartPath });
  }

  function petSvg(id, viewBox) {
    const face = document.createElementNS(ns, 'svg');
    face.setAttribute('class', 'hud-dot');
    face.setAttribute('data-pet', id);
    face.setAttribute('viewBox', viewBox);
    face.setAttribute('aria-hidden', 'true');
    face.setAttribute('focusable', 'false');
    return face;
  }

  function createFace(id) {
    id = normalize(id);
    const face = petSvg(id, '0 0 120 120');
    if (id === 'sheep') drawSheep(face);
    else drawCub(face);
    drawMood(face, id === 'sheep');
    return face;
  }

  function createLongDragon() {
    const face = petSvg('dragon', '0 0 336 168');
    drawDragon(face);
    return face;
  }

  function createChains() {
    const overlay = document.createElementNS(ns, 'svg');
    overlay.setAttribute('class', 'hud-chains');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.setAttribute('focusable', 'false');
    overlay.setAttribute('viewBox', '0 0 900 500');
    overlay.setAttribute('preserveAspectRatio', 'none');
    overlay.setAttribute('stroke-linecap', 'round');
    overlay.setAttribute('stroke-linejoin', 'round');
    const rig = add(overlay, 'g', 'chain-rig');
    chain(rig, [-12,108, 85,169, 236,233, 450,275, 705,254, 915,177],
      [-9,397, 125,352, 365,333, 670,225, 744,172, 917,84],
      [60,-10, 36,98, 48,216, 125,352, 267,515], [878,-20, 820,157, 798,280, 747,355, 582,515]);
    const rim = add(overlay, 'g', 'chain-rim');
    chain(rim, [-12,241, 85,169, 155,76, 196,-12], [745,-9, 779,94, 847,213, 918,272],
      [-16,315, 125,352, 297,433, 445,466, 662,411, 747,355, 915,319]);
    lock(rim, 'translate(125 354) rotate(-18) scale(1.28)');
    lock(rim, 'translate(747 356) rotate(16) scale(1.28)');
    let sparks = '';
    for (const [x,y] of [[85,169],[125,352],[747,355],[815,147],[535,267]]) {
      sparks += `M${x} ${y} l-9 -26 11 16 7 -21 -3 24 21 -10 -17 16 13 8 -18 -5 -3 16 -4 -17 -19 3 14 -9 -14 -18Z`;
    }
    path(overlay, 'chain-sparks', sparks, '#ffeb7f', '#ff5006', 2);
    return overlay;
  }

  // Aim at a real surface near the natural arc, then propagate out from the impact.
  function aimFire(x, y, sign, targets) {
    const dx = sign * Math.min(310, (sign > 0 ? window.innerWidth-x : x)*.52);
    const dy = (y > window.innerHeight/2 ? -1 : 1) * Math.min(340, window.innerHeight*.4);
    let tip = { x: x+dx, y: y+dy }, best = Infinity;
    for (const { rect: r } of targets) {
      const ty = r.top + Math.min(10, r.height*.22);
      const tx = Math.max(r.left+r.width*.2, Math.min(r.right-r.width*.2, x+sign*Math.abs(ty-y)*.94));
      // Prefer a forward diagonal so the jet clears the pause tag, even on narrow screens.
      const steep = Math.max(0, .74*Math.abs(ty-y) - (tx-x)*sign);
      const score = Math.hypot(tx-x-dx, ty-y-dy) + steep;
      if (score >= best || Math.hypot(tx-x, ty-y) < 72 || (tx-x)*sign < -32) continue;
      tip = { x: tx, y: ty };
      best = score;
    }
    return tip;
  }

  function createFire(rect, targets, mirrored = false) {
    const layer = document.createElement('div');
    layer.className = 'hud-fire';
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;
    const sign = mirrored ? -1 : 1, scale = (rect.right-rect.left)/108;
    const x = (rect.left+rect.right)/2 + sign*39*scale, y = (rect.top+rect.bottom)/2 + 15*scale;
    const tip = aimFire(x, y, sign, targets);
    const length = Math.hypot(tip.x-x, tip.y-y);
    const beam = document.createElement('canvas');
    beam.className = 'fire-beam';
    const breadth = Math.min(166, window.innerWidth*.29, length*.55);
    const flip = (tip.y-y)*sign < 0 ? -1 : 1;
    beam.style.cssText = `left:${x}px;top:${y}px;width:${length*1.1}px;height:${breadth}px;rotate:${Math.atan2(tip.y-y,tip.x-x)}rad;scale:1 ${flip}`;
    layer.style.cssText = `--impact-x:${tip.x}px;--impact-y:${tip.y}px`;
    layer.appendChild(beam);
    const falloff = Math.min(420, Math.hypot(window.innerWidth,window.innerHeight)*.21);

    // These short-lived records keep the overlay and the page animation on one clock.
    for (const hit of targets) {
      const { left, top, width, height } = hit.rect;
      hit.origin = Math.max(width*.08, Math.min(width*.92, tip.x-left));
      const distance = Math.hypot(left+hit.origin-tip.x, top+Math.min(10,height*.22)-tip.y);
      hit.delay = Math.round(480 + 460 * (1-Math.exp(-distance/falloff)));
      hit.rise = Math.round(Math.min(98, 24 + Math.sqrt(width*height)*.31, width*.78));
      hit.pad = Math.round(Math.min(22, 6+hit.rise*.18));
      const mark = document.createElement('div');
      mark.className = 'hud-scorch';
      mark.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
      mark.style.animationDelay = `${hit.delay}ms`;
      const flame = document.createElement('canvas');
      hit.flame = flame;
      flame.className = 'fire-lick';
      flame.style.cssText = `left:-${hit.pad}px;bottom:-${hit.pad}px;width:${width+2*hit.pad}px;height:${height+hit.rise+hit.pad}px`;
      mark.appendChild(flame);
      layer.appendChild(mark);
    }
    return layer;
  }

  const css = `
    .hud-dot {
      --pet-coat: #8facd0;
      --pet-shade: #7896bd;
      --pet-cream: #fff2df;
      --pet-ink: #243650;
      --pet-pink: #f39aa8;
      --pet-gold: #eac475;
    }
    .pet-sheep, .pet-hearts, .pet-zzz { transform-box: view-box; }
    .pet-sheep { transform-origin: 60px 109px; --pet-ink: #51312a; }
    .pet-hearts, .pet-zzz { transform-origin: 104px 18px; }
    .pet-ground { pointer-events: none; }
    .pet-eyes-open { opacity: 1; fill: var(--pet-ink); }
    .pet-nose { fill: var(--pet-pink); stroke: var(--pet-ink); stroke-width: 1.2; stroke-linejoin: round; }
    .pet-glint { fill: #fff; }
    .pet-eyes-closed, .pet-eyes-happy, .pet-brows, .pet-brows-worry, .pet-mouth-sad, .pet-blush, .pet-heart, .pet-zzz { opacity: 0; }
    .pet-eyes-closed, .pet-eyes-happy, .pet-brows, .pet-brows-worry, .pet-mouth, .pet-mouth-sad, .pet-whiskers, .pet-zzz path { fill: none; stroke: var(--pet-ink); stroke-linecap: round; stroke-linejoin: round; }
    .pet-eyes-closed, .pet-eyes-happy { stroke-width: 3; }
    .pet-brows, .pet-brows-worry { stroke-width: 2.4; }
    .pet-mouth, .pet-mouth-sad { stroke-width: 1.9; }
    .pet-blush { fill: var(--pet-pink); }
    .pet-heart { fill: #ff93ac; stroke: var(--pet-ink); stroke-width: 1.8; stroke-linejoin: round; }
    .pet-zzz path { stroke: #ffe1a0; stroke-width: 2.4; filter: drop-shadow(0 1px 1px rgb(2 6 23 / 0.8)); }
    .pet-chain { fill: none; stroke: var(--pet-gold); stroke-width: 2.2; stroke-linecap: round; stroke-dasharray: 2.5 2.5; }
    .sheep-sunrise { transform-origin: 60px 30px; }
    .sheep-cloud { transform-origin: 60px 95px; }
    .sheep-jade { transform-origin: 60px 78px; }
    .pet-head { transform-origin: 60px 66px; }
    .sheep-tear { opacity: 0; }
    .hud-pill:is([data-outcome='error'],[data-outcome='unverified']) .sheep-tear { opacity: 1; }
    .hud-pill[data-outcome='success'] .sheep-sunrise { transform: scale(1.15); }
    .hud-pill.is-paused .pet-head { transform: translateY(5px) rotate(-6deg); }
    .hud-pill.is-paused .sheep-sunrise { opacity: .2; }
    .hud-pill:not(.is-paused) .hud-pet:is(:hover,:focus-visible,.is-petted) .sheep-cloud { transform: scale(1.08); }
    .hud-pet:is(:hover,:focus-visible) .pet-head { transform: rotate(6deg); }
    .hud-pet:active .pet-head { transform: translateY(4px) scaleY(.92); }
    .hud-dot[data-pet="dragon"] { --pet-ink: #53270f; --pet-gold: #efb334; --pet-pink: #f25f55; }
    .ox-calf { transform-origin: 60px 110px; }
    .ox-head { transform-origin: 60px 78px; }
    .ox-tail { transform-origin: 81px 100px; }
    .hud-pill.is-paused .ox-head { transform: translateY(4px) rotate(-5deg); }
    .hud-pill:not(.is-paused) .hud-pet:is(:hover,:focus-visible) .ox-head { transform: rotate(5deg); }
    .hud-pill:not(.is-paused) .hud-pet:active .ox-head { transform: translateY(4px) scaleY(.94); }
    .dragon-body { transform-origin: 69px 135px; }
    .dragon-wave { transform-origin: 118px 108px; }
    .dragon-haunch { transform-origin: 235px 98px; }
    .dragon-head { transform-origin: 75px 64px; }
    .dragon-mane { transform-origin: 61px 60px; }
    .dragon-tail { transform-origin: 280px 54px; }
    .dragon-whiskers { transform-origin: 31px 66px; }
    .dragon-front, .dragon-reach { transform-origin: 96px 95px; }
    .dragon-hind { transform-origin: 210px 86px; }
    .dragon-pearl { transform-origin: 20px 113px; }
    .dragon-rays, .dragon-charge { opacity: 0; }
    .dragon-spin { transform-origin: 168px 84px; }
    .dragon-fetters { transform-origin: 176px 52px; }
    .dragon-maw { transform-origin: 62px 66px; }
    .dragon-smoke { opacity: .32; transform-origin: 14px 56px; }
    .hud-pill .dragon-embers, .hud-pill.is-paused :is(.dragon-smoke,.dragon-charge) { opacity: 0; }
    .hud-pill.is-working .dragon-embers, .hud-pill[data-outcome='success'] .dragon-embers { opacity: 1; }
    .hud-pill.is-paused .dragon-fetters { transform: scaleY(1.09); }
    .hud-pill.is-paused :is(.dragon-flame, .dragon-cloud-flame, .dragon-mane-rim) { fill: #71424a; }
    .hud-pill:not(.is-paused) .hud-pet:is(:hover,:focus-visible) .dragon-fetters { transform: scaleY(.87); }
    .hud-pill:not(.is-paused) .hud-pet:is(:active,.is-firing) .dragon-charge { opacity: 1; }
    .hud-pill:not(.is-paused) .hud-pet:is(:hover,:focus-visible,.is-firing) .dragon-smoke { opacity: .82; }
    .hud-pet.is-firing .dragon-steel:not([fill='none']) { fill: #bc2d15; }
    .hud-pet.is-firing .dragon-steel[fill='none'], .hud-pet.is-firing .dragon-rust { stroke: #ff5619; }
    .hud-pill:is([data-outcome='error'],[data-outcome='unverified']) :is(.dragon-socket,.dragon-mane-rim) { fill: #e10613; }
    .hud-pill:is([data-outcome='error'],[data-outcome='unverified']) .dragon-steel[fill='none'] { stroke: #ae3323; }
    .hud-pill:is([data-outcome='error'],[data-outcome='unverified']) .dragon-maw { transform: rotate(-12deg); }
    .hud-pill[data-outcome='success'] .dragon-maw { transform: rotate(6deg); }
    .hud-pill[data-outcome='success'] :is(.dragon-iris,.dragon-mane-rim,.dragon-embers) { fill: #ffb70a; }
    .hud-pill[data-outcome='success'] .dragon-link-glints { stroke: #ffe68b; }
    .hud-pet.is-unfurled .dragon-head .pet-eyes-open { opacity: 1; }
    .hud-pill.is-paused .dragon-body { transform: scaleY(.68); }
    .hud-pill.is-paused .dragon-head { transform: translateY(10px) rotate(-16deg); }
    .hud-pill.is-paused .dragon-tail { transform: rotate(32deg); }
    .hud-pill.is-paused .dragon-front { transform: rotate(-18deg); }
    .hud-pill:not(.is-paused) .hud-pet:is(:hover,:focus-visible,.is-petted) .dragon-reach { transform: rotate(22deg); }
    .hud-pet:is(:hover,:focus-visible,.is-petted) .dragon-rays, .hud-pill[data-outcome="success"] .dragon-rays { opacity: 1; }
    .hud-pet:is(:hover,:focus-visible) .dragon-pupil { transform: translate(-1px, 1px); }
    .hud-pet:active .dragon-head { transform: translate(2px, 4.5px) rotate(-5deg); }
    .hud-pill:is([data-outcome="error"],[data-outcome="unverified"]) .dragon-ear { transform: translateY(4px); }
    .hud-chains {
      position: fixed; inset: 0; width: 100%; height: 100%; z-index: 2147483644;
      pointer-events: none; opacity: .17; overflow: clip;
    }
    .hud-chains * { pointer-events: none; }
    .hud-chains .chain-sparks { opacity: 0; }
    .hud-fire {
      position: fixed; inset: 0; z-index: 2147483645; overflow: clip; pointer-events: none;
      box-shadow: inset 0 0 46px #f24e1426;
    }
    .hud-fire * { position: absolute; pointer-events: none; }
    .fire-beam { transform-origin: 0 50%; translate: 0 -50%; }
    @media (max-width: 500px) { .fire-lick { opacity: .82; } }
    .hud-fire:not(.is-released)::before {
      content: ''; position: absolute; left: var(--impact-x); top: var(--impact-y); translate: -50% -50%;
      width: min(28vw, 188px); aspect-ratio: 1; border-radius: 50%;
      background: radial-gradient(#fffac6 2%, #ffc132d1 12%, #ff601764 36%, transparent 70%);
    }
    /* Keep a lightweight breath if the dragon is using the SVG fallback. */
    .hud-fire:not(.is-lit) .fire-beam {
      background: radial-gradient(ellipse 58% 48% at 50% 50%, #fffee2, #ffb106 32%, #ff4706aa 54%, transparent 100%);
      clip-path: polygon(0 47%,95% 4%,77% 31%,100% 50%,76% 63%,97% 93%,0 53%);
    }
    .hud-fire:not(.is-lit) .hud-scorch {
      border-radius: 9px; box-shadow: inset 0 2px 8px #ff9400, inset 0 6px 20px #8c2804b3;
    }
    .hud-fire:not(.is-lit) .fire-lick {
      background: radial-gradient(ellipse 42% 38% at 34% 37%, #fff5a7, #ff790987 38%, transparent 78%),
        radial-gradient(ellipse 37% 43% at 70% 34%, #ffb909dd, #ff500370 48%, transparent 81%);
    }
    @media (prefers-reduced-motion: no-preference) {
      .hud-chains { animation: chainDrift 3.2s ease-in-out infinite alternate; }
      .hud-chains.is-clashing { opacity: .34; animation: chainShock .12s linear 3; }
      .is-clashing .chain-sparks { animation: sparkFlash .48s ease-out both; }
      @keyframes chainDrift { from { transform: translateY(var(--chain-rise,-4px)); } to { transform: translateY(var(--chain-fall,5px)); } }
      @keyframes chainShock { 0%,100% { transform: translate(-3px,-2px); } 50% { transform: translate(3px,4px); } }
      @keyframes sparkFlash { from { opacity: 1; } to { opacity: 0; transform: translate(5px,-12px); } }
      .hud-fire { animation: fireFade 2.65s ease-out both; }
      .fire-beam { animation: fireJet 1.65s ease-out both; }
      .hud-fire::before { animation: fireStrike .58s .43s ease-out both; }
      @keyframes fireStrike { from { opacity: 0; transform: scale(.1); } 17% { opacity: 1; } to { opacity: 0; transform: scale(1.45); } }
      .hud-fire.is-released .fire-beam { opacity: 0; animation: none; }
      .hud-scorch { animation: fireHit 1.68s ease-out both; }
      @keyframes fireFade { 0%,100% { opacity: 0; } 16%,81% { opacity: 1; } }
      @keyframes fireHit { 0%,100% { opacity: 0; } 7%,70% { opacity: 1; } }
      @keyframes fireJet {
        0%,12% { transform: scale(.02,.14); opacity: 0; }
        31%,73% { transform: scale(1); opacity: 1; }
        100% { transform: scale(1,1.1); opacity: 0; }
      }
      .pet-head, .sheep-cloud { transition: transform .16s ease-out; }
      .hud-pill.is-working .sheep-jade { animation: swayJade 1.25s ease-in-out infinite alternate; }
      .hud-pill.is-working .sheep-cloud { animation: driftCloud 1.75s ease-in-out infinite alternate; }
      .hud-pet.is-petted .sheep-sunrise { animation: sunrise .7s ease-out; }
      .hud-pill .hud-pet.is-flipping .pet-sheep { animation: sheepLeap .68s ease-in-out; }
      @keyframes swayJade { from { transform: rotate(-10deg); } to { transform: rotate(12deg); } }
      @keyframes driftCloud { from { transform: translateX(-2px); } to { transform: translateX(2px); } }
      @keyframes sunrise { 0% { transform: scale(.7); } 45% { transform: scale(1.34); } }
      @keyframes sheepLeap { 30% { transform: translate(-4px,-8px) rotate(-9deg); } 62% { transform: translate(5px,-12px) rotate(9deg); } }
      .ox-head { transition: transform .18s ease-out; }
      .hud-pill.is-working .ox-calf { animation: calfBreathe 2.6s ease-in-out infinite alternate; }
      .hud-pill.is-working .ox-tail { animation: calfWag 1.55s ease-in-out infinite alternate; }
      @keyframes calfBreathe { to { transform: scale(1.01,.975); } }
      @keyframes calfWag { from { transform: rotate(-5deg); } to { transform: rotate(5deg); } }
      .dragon-reach, .dragon-head, .dragon-pupil, .dragon-fetters { transition: transform .24s ease-out; }
      .hud-pill.is-working .hud-pet:not(:hover,:focus-visible,.is-firing) .dragon-fetters { animation: dragonChain 1.35s ease-in-out infinite alternate; }
      .hud-pill.is-working .dragon-embers { animation: dragonEmbers 1.65s ease-out infinite; }
      .hud-pill.is-working .hud-pet:is(:hover,:focus-visible) .dragon-smoke { animation: dragonSmoke 1.1s ease-out infinite; }
      .hud-pill:not(.is-paused) .hud-pet.is-firing .dragon-maw { animation: dragonRoar 1.7s ease-out; }
      .hud-pill:not(.is-paused) .hud-pet.is-firing .dragon-fetters { animation: dragonRattle .15s linear 9; }
      .hud-pet.is-flipping .dragon-spin { animation: dragonRoll 1.1s cubic-bezier(.48,.03,.42,1); }
      .hud-pet.is-flipping .dragon-cloud { animation: dragonFlare 1.1s ease-out; transform-origin: 168px 142px; }
      @keyframes dragonChain { from { transform: rotate(-3deg); } to { transform: rotate(3deg); } }
      @keyframes dragonRattle { 0%,100% { transform: scaleY(.87) rotate(-3deg); } 50% { transform: scaleY(.92) rotate(3deg); } }
      @keyframes dragonEmbers { from { opacity: 0; transform: translate(0,10px); } 35% { opacity: 1; } to { opacity: 0; transform: translate(6px,-10px); } }
      @keyframes dragonSmoke { from { opacity: .8; } to { transform: translate(2px,-7px) scale(1.22); opacity: 0; } }
      @keyframes dragonRoar { 10% { transform: rotate(6deg); } 26%,72% { transform: rotate(-14deg); } }
      @keyframes dragonFlare { 45% { transform: scale(2,1.2); } }
      @keyframes dragonRoll {
        0% { transform: rotate(0) scale(1); }
        25% { transform: rotate(-90deg) scale(.45); }
        50% { transform: rotate(-180deg) scale(.75); }
        75% { transform: rotate(-270deg) scale(.45); }
        100% { transform: rotate(-360deg) scale(1); }
      }
      .hud-pill.is-working .dragon-body { animation: dragonSwim 2.1s ease-in-out infinite alternate; }
      .hud-pill.is-working .dragon-wave { animation: dragonWave 2.1s ease-in-out -1.25s infinite alternate; }
      .hud-pill.is-working .dragon-haunch { animation: dragonWave 2.1s ease-in-out -.35s infinite alternate-reverse; }
      .hud-pill.is-working .dragon-mane { animation: dragonFan 1.6s ease-in-out infinite alternate; }
      .hud-pill.is-working .dragon-whiskers { animation: dragonFan 1.8s ease-in-out -.8s infinite alternate-reverse; }
      .hud-pill.is-working .hud-pet:is(:hover,:focus-visible,.is-petted) .dragon-whiskers { animation: dragonCurl .65s ease-in-out infinite alternate; }
      .hud-pill.is-working .dragon-tail { animation: dragonFlick 1.45s ease-in-out infinite alternate; }
      .hud-pill.is-working .dragon-front { animation: dragonFlick 1.75s ease-in-out -.6s infinite alternate; }
      .hud-pill.is-working .dragon-hind { animation: dragonFlick 1.8s ease-in-out infinite alternate-reverse; }
      .hud-pill.is-working .dragon-pearl { animation: dragonFloat 1.4s ease-in-out infinite alternate; }
      .hud-pill.is-working .dragon-cloud { animation: dragonFloat 2.2s ease-in-out -1s infinite alternate-reverse; }
      .hud-pill.is-working .dragon-sheen { animation: dragonShine 1.6s ease-in-out infinite alternate; }
      .hud-pill.is-paused .dragon-head { animation: dragonDoze 3.8s ease-in-out infinite alternate; }
      .hud-pill .hud-pet.is-petted .dragon-pearl { animation: dragonBurst .72s ease-out 2; }
      @keyframes dragonSwim { to { transform: translateY(-4px) rotate(1.5deg); } }
      @keyframes dragonWave { from { transform: rotate(-2deg); } to { transform: rotate(2deg); } }
      @keyframes dragonFan { to { transform: rotate(3deg) scaleX(1.015); } }
      @keyframes dragonCurl { to { transform: translateX(3px) rotate(-9deg) scale(1.03); } }
      @keyframes dragonFlick { from { transform: rotate(-7deg); } to { transform: rotate(8deg); } }
      @keyframes dragonFloat { to { transform: translateY(-4px); } }
      @keyframes dragonShine { from { opacity: .12; } to { opacity: 1; } }
      @keyframes dragonDoze { to { transform: translateY(14px) rotate(-12deg) scaleY(.96); } }
      @keyframes dragonBurst { 50% { transform: translate(2px,-6px) rotate(25deg) scale(1.25); } }
    }
  `;
  globalThis.__cdpBridgePets = { normalize, createFace, createLongDragon, createFire, createChains, css };
})();
