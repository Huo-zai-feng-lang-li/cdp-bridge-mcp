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

  const ink = '#54240f', bronze = '#993917', amber = '#e3730e', gold = '#ffc33a', cream = '#fff1b3';
  const wine = '#421421', crimson = '#a61924', vermilion = '#ed3717', flare = '#ff7919', ivory = '#fff9df';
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
        fins += `M${at(t, -.8, -7)} C${at(t, -1.65, -3)} ${at(t, -1.22, 4)} ${at(t, -1.78, 11)} Q${at(t, -1.3, 10)} ${at(t, -1.19, 5)} Q${at(t, -.92, 6)} ${at(t, -.67, 10)}Z`;
        rays += `M${at(t, -.94, -4)} Q${at(t, -1.26)} ${at(t, -1.37, 7)} Q${at(t, -1.12, 2)} ${at(t, -.82, 3)}Z`;
      }
      for (const [shift, side] of [[0, -.48], [.48, .05]]) {
        const s = t - shift/count;
        scales += `M${at(s, side - .28, -2)} Q${at(s, side, 6)} ${at(s, side + .28, -2)} Q${at(s, side, 2.2)} ${at(s, side - .28, -2)}Z`;
        glints += `M${at(s, side - .22, -3)} Q${at(s, side - .16, -.2)} ${at(s, side, .1)}`;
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
    path(parent, 'dragon-scales', scales, '#b54c12', 'none');
    path(parent, null, glints, 'none', ivory, 1.45);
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
    path(claw, 'dragon-toes', 'M10 -4 Q5 -9 -5 -7 C-11 -8 -14 -17 -21 -15 Q-26 -14 -23 -9 Q-21 -6 -13 -3 Q-22 -6 -27 -4 C-33 -1 -30 6 -24 6 Q-19 6 -12 5 Q-22 11 -18 16 Q-15 20 -9 16 Q-3 10 2 8 Q10 7 12 1Z', amber, wine, 2.2);
    path(claw, null, 'M9 -3 Q2 -7 -6 -5 Q-14 -8 -18 -13 Q-23 -15 -21 -10 L-9 -2 Q-8 1 -12 0 Q-24 -5 -26 0 Q-26 4 -15 2 Q-7 1 -8 5 Q-18 11 -16 15 Q-13 17 -6 10 Q-4 7 2 6Z', gold, 'none');
    path(claw, null, 'M-14 -11 Q-17 -10 -17 -7 M-20 -3 Q-18 0 -20 5 M-13 9 Q-10 10 -9 14 M-6 -5 Q-1 -2 -5 4 Q1 4 4 0', 'none', bronze, 1.45);
    path(claw, 'dragon-talons', 'M-20 -9 Q-30 -13 -35 -4 C-35 -14 -27 -19 -20 -15 Q-17 -13 -20 -9Z M-26 -4 Q-39 -3 -38 12 C-34 6 -31 5 -25 5 Q-22 0 -26 -4Z M-18 12 Q-29 17 -24 27 C-21 20 -18 20 -12 17 Q-12 13 -18 12Z', ivory, wine, 1.9);
    path(claw, null, 'M-21 -10 Q-28 -13 -33 -8 Q-28 -15 -20 -14Z M-26 -3 Q-27 2 -35 7 Q-32 4 -26 4Z M-14 16 Q-20 18 -23 23 Q-21 18 -17 14Z', '#e59a4a', 'none');
    path(claw, null, 'M-13 -8 Q-9 -5 -6 -5 M-17 -1 L-12 -.5 M-10 8 L-7 6 M-3 -4 Q1 -6 5 -4', 'none', cream, 1.7);
  }

  function drawLeg(parent, name, d, joint, fringe, band) {
    const leg = add(parent, 'g', name);
    path(leg, null, d, 'none', wine, 16);
    path(leg, null, d, 'none', amber, 12);
    path(leg, null, d, 'none', gold, 8);
    path(leg, null, d, 'none', '#ffe682', 3);
    path(leg, 'dragon-cuff', fringe, vermilion, wine, 1.7);
    const cuff = add(leg, 'g', 'dragon-shackle', { transform: band });
    path(cuff, 'dragon-steel', 'M-5 -9 Q0 -12 5 -9 L5 9 Q0 12 -5 9Z', steel, iron, 2.4);
    path(cuff, null, 'M-3 -8 L-3 8 M1 -5 h.5 M1 4 h.5', 'none', edgeLight, 1.8);
    path(cuff, 'dragon-rust', 'M3 -7 V7', 'none', '#9f4f32', 1.4);
    drawTalon(leg, joint);
  }

  function drawHead(body) {
    const head = add(body, 'g', 'dragon-head');
    path(head, 'dragon-antler', 'M50 43 C53 30 48 24 42 21 Q34 17 34 9 Q39 15 48 15 Q49 9 43 6 C54 7 56 13 57 21 Q64 19 67 10 Q69 21 59 28 L61 40Z', amber, wine, 2.2);
    path(head, null, 'M53 35 C54 21 42 22 37 14 Q46 20 51 17 Q52 11 47 8 Q55 10 55 26 Q60 24 65 18 Q56 27 56 35Z', cream, 'none');

    const mane = add(head, 'g', 'dragon-mane');
    path(mane, 'dragon-mane-rim', 'M45 56 C46 44 35 41 37 27 Q42 35 50 34 Q46 28 51 22 Q53 29 60 32 Q70 20 88 19 Q79 25 78 31 C97 23 116 36 132 12 C131 32 117 40 100 39 C113 46 130 38 140 32 C136 48 125 57 106 53 Q116 64 130 56 C126 70 110 73 97 63 C99 74 108 76 118 77 Q104 88 88 74 C86 82 96 86 97 94 Q80 93 74 79 C71 87 81 93 77 102 C70 91 57 95 54 81Z', crimson, wine, 2.35);
    path(mane, null, 'M53 67 Q46 46 40 35 Q55 43 59 37 Q64 30 75 26 L70 38 C89 24 110 40 127 22 Q119 38 93 36 Q87 36 84 41 C98 36 112 54 135 38 Q127 56 100 49 Q95 47 92 50 C103 53 107 68 125 61 Q115 72 96 60 Q92 57 87 59 Q92 75 111 79 Q95 80 81 65 Q79 77 91 90 Q79 86 71 70 C65 80 74 90 75 95 Q56 86 53 67Z', vermilion, 'none');
    path(mane, null, 'M56 51 C67 29 93 37 111 33 Q88 36 81 45 C98 41 108 57 128 44 C116 58 89 42 84 50 Q96 51 104 61 C91 53 80 57 75 54 Q91 60 92 70 Q79 59 72 61 Q78 66 79 78 Q67 65 62 67Z', flare, 'none');
    path(mane, null, 'M56 41 Q48 39 46 37 Q49 43 56 45Z M85 34 Q98 30 108 33 Q94 33 85 37Z M115 46 Q125 45 132 41 Q125 48 115 46Z M74 57 Q87 53 97 59 Q84 56 74 61Z M80 66 Q87 69 88 73Z', '#ffbd42', 'none');

    path(head, 'dragon-antler', 'M61 43 C68 37 75 31 74 25 C73 19 68 14 71 6 Q75 14 82 18 Q92 17 97 5 Q101 10 97 15 C109 13 119 13 128 4 C124 15 112 20 100 22 Q91 24 87 29 Q100 30 110 24 C105 33 93 36 83 36 Q76 37 72 48Z', gold, wine, 2.3);
    path(head, null, 'M66 43 Q74 31 81 26 C91 18 111 21 123 10 Q117 17 100 21 Q91 22 84 31 Q98 31 105 28 Q96 35 83 34 Q75 34 70 45Z', '#ca5b17', 'none');
    path(head, null, 'M65 41 Q78 30 76 23 Q72 15 72 11 Q75 17 81 20 Q91 19 97 7 Q96 16 89 19 Q110 15 121 10 Q113 16 99 18 Q84 20 79 27 Q78 33 65 41Z M87 31 Q95 29 104 28 Q98 32 87 31Z', ivory, 'none');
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
    path(head, 'dragon-fangs', 'M23 65 Q23 74 33 79 Q30 73 32 66Z M35 66 Q35 71 40 74 Q39 70 42 65Z M44 64 Q44 69 48 71 L52 62Z M54 62 L57 68 L60 61Z', ivory, wine, 1.45);
    path(head, null, 'M25 68 Q25 72 31 76 Q28 72 29 68Z M36 67 L39 71 L39 67Z M46 66 L48 69 L49 65Z', '#f4bc65', 'none');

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
    path(eyes, 'dragon-socket', 'M38 52 Q52 44 70 42 Q66 45 62 54 C57 62 43 62 38 52Z', '#260c1c', wine, 2.2);
    path(eyes, 'dragon-iris', 'M41 53 Q50 48 64 45 C61 53 56 59 48 58 Q44 57 41 53Z', '#f31d10', '#ff641a', 1.1);
    path(eyes, 'dragon-eye-fire', 'M44 54 Q50 52 57 48 Q58 54 53 57 Q48 59 44 54Z', '#ffce31', 'none');
    path(eyes, null, 'M45 55 Q52 58 56 52 Q53 60 45 55Z', ivory, 'none');
    path(eyes, 'dragon-pupil', 'M51 48 Q46 53 50 58.5 Q55 53 51 48Z', '#190717', 'none');
    add(eyes, 'circle', 'pet-glint', { cx: 48.4, cy: 52.2, r: 1.65 });
    path(head, 'pet-eyes-closed', 'M42 52 Q52 59 64 49');
    path(head, 'dragon-brow', 'M35 39 Q41 46 47 43 C56 36 66 40 79 33 Q76 39 68 41 Q72 43 78 41 C72 48 62 43 54 48 Q45 52 40 54 Q35 49 35 39Z', crimson, wine, 1.85);
    path(head, null, 'M38 44 Q42 48 48 45 C56 39 66 41 74 37 Q70 41 62 42 Q50 45 41 51Z', flare, 'none');
    path(head, null, 'M40 46 Q44 49 51 44 Q46 49 41 49Z M53 42 Q59 39 65 40 Q59 40 53 44Z', cream, 'none');

    const whiskers = add(head, 'g', 'dragon-whiskers');
    path(whiskers, null, 'M33 61 C20 66 4 55 7 41 C9 30 24 33 28 24 Q31 16 23 10 Q27 17 23 21 C18 26 5 25 3 40 C0 59 20 71 33 65Z M33 63 C16 64 3 75 5 87 C7 101 29 99 52 89 C64 84 80 84 88 95 C83 82 69 79 51 85 C26 94 11 96 10 86 C9 77 20 69 34 67Z', wine, 'none');
    path(whiskers, null, 'M32 62 C17 67 2 55 6 40 C9 28 25 32 27 21 Q27 19 26 17 C27 28 7 25 4.5 41 C2 57 18 69 32 64Z M32 64 C15 66 5 77 6.5 87 C9 99 26 98 51 88 C64 83 75 84 83 89 C77 83 64 82 51 86.5 C26 96 10 97 8.5 86 C7 77 18 68 33 66Z', cream, 'none');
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
    path(tail, 'dragon-flame', 'M275 50 C273 39 288 34 286 21 Q294 24 291 35 C305 30 311 21 310 12 C321 19 315 34 307 39 C315 40 327 35 332 25 C334 42 320 51 306 51 Q316 58 328 54 C323 63 309 67 296 59 C300 66 306 70 313 69 Q293 77 276 60 Q273 55 275 50Z', crimson, wine, 2.3);
    path(tail, null, 'M277 52 Q279 43 289 30 L287 40 C296 33 310 32 313 19 Q314 33 300 42 Q318 44 329 33 Q322 48 300 49 Q309 59 324 57 Q313 65 290 55 Q293 64 305 69 Q284 67 277 58Z', vermilion, 'none');
    path(tail, null, 'M278 53 C286 40 297 40 306 32 Q303 39 294 45 Q310 47 323 39 Q318 47 295 48 Q300 55 313 57 Q298 58 286 54 Q288 61 295 65 Q283 61 278 57Z', flare, 'none');
    path(tail, null, 'M277 54 Q287 45 298 40 Q291 46 291 48 Q301 49 309 46 Q302 52 290 51 Q294 55 301 56 Q289 55 286 54 L289 60 L278 57Z', gold, 'none');
    path(tail, null, 'M277 54 Q289 48 298 49 Q290 51 285 55 L288 57 L278 57Z M308 43 Q317 41 322 38 Q317 43 308 43Z', ivory, 'none');
    drawLeg(haunch, 'dragon-far-hind', 'M230 97 Q263 91 262 111 L277 113', 'translate(285 113) scale(-.87 .87) rotate(7)', 'M258 111 Q254 120 263 125 Q261 121 264 119 Q266 122 271 122 Q267 119 267 113Z', 'translate(270 112) rotate(9)');
    bend(haunch, 235, 98, 26, 21, 282, 55, 12, 6, 8);
    bend(wave, 177, 41, 31, 28, 235, 98, 15, 12, 10);
    bend(wave, 118, 108, 32, 31, 177, 41, 17, 15, 11);
    chain(haunch, [270,49, 278,65], [248,63, 264,78], [240,84, 241,102, 266,115]);
    chain(wave, [161,33, 174,57], [189,30, 177,55], [220,57, 198,79], [234,84, 221,106], [122,87, 128,123], [128,62, 153,86]);
    const fetters = add(wave, 'g', 'dragon-fetters');
    chain(fetters, [106,101, 117,117, 140,116, 157,101, 173,57], [180,52, 191,84, 210,98, 237,97, 255,80]);
    lock(fetters, 'translate(144 116) rotate(-18) scale(.92)');
    lock(fetters, 'translate(193 88) rotate(14)');
    drawLeg(wave, 'dragon-hind', 'M210 86 Q218 106 243 116 L235 133', 'translate(232 133) rotate(-6)', 'M233 124 Q232 113 224 110 Q226 114 223 116 Q217 116 211 111 Q213 121 222 123 Q220 126 216 126 Q226 131 233 124Z', 'translate(237 123) rotate(-61)');
    drawLeg(body, 'dragon-far-front', 'M88 82 Q78 112 57 104', 'translate(62 104) scale(.85) rotate(3)', 'M78 104 Q75 97 68 94 Q70 98 68 101 Q63 99 60 93 Q58 101 62 104Z', 'translate(76 102) rotate(-8)');
    bend(body, 69, 60, 22, 27, 118, 108, 18, 17, 8);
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
    path(cloud, null, 'M130 145 Q142 148 151 138 L149 131 L158 134 C159 117 179 122 180 134 L188 126 Q186 145 204 137 Q198 151 179 149 Q168 158 157 150 Q139 154 130 145Z', '#4a2633', iron, 1.8);
    path(cloud, 'dragon-cloud-flame', 'M143 146 L157 141 L155 137 L162 140 Q162 130 170 127 L168 135 L174 131 L176 140 L184 135 L181 143 L194 143 Q181 149 176 145 Q172 153 158 146Z', '#ff5b14', '#ef9c13', 1.3);
    path(cloud, null, 'M159 144 Q168 144 170 136 L173 143 L178 141 L167 148Z', '#ffdf56', 'none');
  }

  // Keep both riders small: one path each for chain runs and link highlights.
  function drawRider(face) {
    const dragon = add(face, 'g', 'dragon', { 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    const tail = add(dragon, 'g', 'dragon-tail');
    path(tail, 'dragon-flame', 'M132 30 Q129 20 145 9 Q142 15 143 19 Q158 15 161 5 Q164 15 154 22 Q161 22 166 15 Q165 29 145 31 Q150 36 157 35 Q143 41 132 30Z', vermilion, wine);
    path(tail, null, 'M135 29 Q140 21 154 16 Q150 22 145 24 Q153 25 161 21 Q156 27 144 27 L149 31Z', gold, 'none');
    path(dragon, 'dragon-spines', 'M31 28 Q43 28 50 26 L47 34 Q54 35 59 31 Q57 38 56 39 L70 32 Q68 26 69 21 Q72 24 77 23 Q76 16 80 11 Q81 14 85 14 Q86 9 93 5 Q91 11 95 13 Q102 14 106 10 Q106 17 102 20 Q108 22 116 18 Q115 25 111 29 Q117 31 122 27 L121 36 L133 29 L124 50 L110 49 L90 22 L59 56Z', vermilion, wine);
    const coil = 'M32 30 C44 30 43 50 60 50 S76 19 91 19 S102 47 119 47 Q132 47 137 28';
    for (const [stroke, width] of [[wine, 17], [amber, 13], [gold, 9]]) path(dragon, 'dragon-coil', coil, 'none', stroke, width);
    path(dragon, 'dragon-belly', 'M32 34 C41 34 40 55 60 55 S79 24 91 24 S99 52 119 52 Q136 52 140 29', 'none', cream, 3.5);
    path(dragon, 'dragon-scales', 'M55 45 q6 2 0 6 M67 44 q5 0 3 5 M75 30 q4 -1 5 3 M87 15 q6 3 0 6 M104 32 q6 1 3 5 M117 43 q6 3 0 6 M129 37 q5 1 4 5', 'none', bronze, 1.6);
    const claws = 'M47 43 Q51 57 45 58 L31 62 Q26 58 22 61 M31 62 Q25 63 23 68 M31 62 Q29 67 31 71 M108 40 Q113 55 118 58 L109 64 Q104 60 99 63 M109 64 Q103 65 101 71 M109 64 Q108 69 111 73';
    path(dragon, 'dragon-claw', claws, 'none', wine, 6);
    path(dragon, null, claws, 'none', gold, 3);
    path(dragon, 'dragon-mane', 'M24 17 Q38 19 42 12 L40 17 Q48 17 56 8 Q55 17 47 21 Q54 23 62 17 Q60 27 47 28 Q50 32 57 31 Q52 37 40 32 Q45 38 47 38 Q38 41 35 37 Q32 41 35 45 Q22 42 23 34Z', vermilion, wine);
    path(dragon, 'dragon-antler', 'M23 22 Q29 16 25 4 Q29 5 31 10 Q35 8 37 2 Q39 6 36 11 Q42 11 48 6 Q46 14 35 16 L31 23Z', cream, wine);
    path(dragon, 'dragon-face', 'M8 29 Q10 23 17 27 Q22 15 32 20 Q37 21 42 17 Q41 23 35 27 Q38 29 42 28 Q40 33 28 35 Q21 43 9 38Z', gold, wine);
    path(dragon, null, 'M16 30 Q10 25 7 31 Q7 36 14 35 Q18 35 24 32 L11 39 Q22 40 27 33 M18 25 Q24 27 35 20 Q29 24 28 29 Q22 32 18 25Z', wine, wine, 1.2);
    path(dragon, 'dragon-iris', 'M20 27 Q25 26 31 23 Q26 33 20 27Z', '#ff2510', wine, .95);
    path(dragon, 'dragon-fangs', 'M9 36 Q10 41 15 43 L15 36 Q16 39 19 40 L21 35Z M22 27 L25 26 L24 29Z M11 30 Q13 29 14 31Z', ivory, wine, .65);
    const links = 'M36 38 l12 -8 M59 40 l3 18 M82 14 l11 13 M97 12 l-6 15 M124 37 l-8 17';
    path(dragon, 'dragon-links', links, 'none', iron, 5);
    add(dragon, 'path', 'dragon-glints', { d: links, stroke: edgeLight, 'stroke-width': 2.2, 'stroke-dasharray': '2 3' });
    path(dragon, 'dragon-whiskers', 'M14 31 C3 31 0 18 11 15 C3 20 8 29 15 29Z M14 32 C-4 36 1 56 30 40 C10 48 1 40 15 34Z', cream, wine, 1.05);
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

  function createFace(id, mini = false) {
    id = normalize(id);
    const face = document.createElementNS(ns, 'svg');
    face.setAttribute('class', 'hud-dot');
    face.setAttribute('data-pet', id);
    face.setAttribute('viewBox', id === 'sheep' ? '0 0 120 120' : mini ? '0 0 168 84' : '0 0 336 168');
    face.setAttribute('aria-hidden', 'true');
    face.setAttribute('focusable', 'false');
    if (id === 'sheep') drawSheep(face);
    else if (mini) drawRider(face);
    else drawDragon(face);
    if (!mini) drawMood(id === 'sheep' ? face : add(face, 'g', null, { transform: 'translate(217 3)' }), id === 'sheep');
    return face;
  }

  function createHandle() {
    const face = document.createElementNS(ns, 'svg');
    face.setAttribute('class', 'hud-dot');
    face.setAttribute('data-pet', 'dragon');
    face.setAttribute('viewBox', '0 0 148 112');
    face.setAttribute('aria-hidden', 'true');
    face.setAttribute('focusable', 'false');
    const portrait = add(face, 'g', 'dragon-grip', { transform: 'translate(145 3) scale(-1 1)',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    drawHead(portrait);
    path(face, 'pet-chain', 'M74 92 L74 119');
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

  // One compound silhouette per colour; no per-flame timers or animated DOM particles.
  function fireline(parent, name, count) {
    const fire = add(parent, 'svg', name, { viewBox: `0 0 ${count*100} 56`, preserveAspectRatio: 'none' });
    let coals = '', flare = '', sparks = '';
    for (let i = 0; i < count; i++) {
      const x = i*100;
      coals += `M${x} 56 v-10 q9 -4 3 -16 q11 8 10 16 c15 -11 -4 -24 13 -37 q-4 13 7 20 q6 -6 5 -9 q6 7 1 17 q14 -9 7 -34 c19 14 6 25 15 32 q4 -6 3 -14 q11 8 7 21 c16 -12 2 -20 16 -28 q-3 14 7 20 l6 12 v10Z`;
      flare += `M${x} 56 v-6 q15 9 20 -11 q3 4 2 9 q9 -7 1 -23 q11 9 8 18 l6 -5 q3 6 1 11 q15 -11 12 -30 q8 13 4 25 l8 -6 l1 10 q9 -2 13 -11 q-1 8 4 13 l6 -18 q0 14 14 18 v6Z`;
      sparks += `M${x+9} 23 l4 -8 -1 7Z m22 -10 l5 -7 -1 6Z m32 1 l-2 -8 5 6Z m20 11 l4 -9 1 5Z`;
    }
    path(fire, 'fire-coals', coals, '#e82c07', '#8c1909', .65);
    path(fire, 'fire-gold', flare + sparks, '#ffcd27', '#ff7512', .9);
  }

  function createFire(rect, targets, mirrored = false) {
    const layer = document.createElement('div');
    layer.className = 'hud-fire';
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;
    const x = rect.left + (rect.right-rect.left)*(mirrored ? .135 : .865);
    const y = rect.top + (rect.bottom-rect.top)*.64;
    const sign = y > window.innerHeight/2 ? -1 : 1;
    const dx = mirrored ? -Math.min(490,x*.91) : Math.min(490,(window.innerWidth-x)*.91);
    const dy = Math.min(320,window.innerHeight*.42);
    const beam = add(layer, 'svg', 'fire-beam', { viewBox: '0 0 500 180' });
    beam.style.cssText = `left:${x}px;top:${y}px;width:${Math.hypot(dx,dy)}px;rotate:${sign*Math.atan2(dy,dx)}rad`;
    path(beam, 'fire-smoke', 'M68 92 Q175 62 205 43 T271 32 Q300 7 331 22 Q369 -5 403 18 Q449 -1 481 39 L445 33 Q489 37 494 81 L412 113 Q470 120 492 163 Q445 135 399 157 Q355 181 316 151 Q280 172 233 133Z', '#351928a8', 'none');
    path(beam, 'fire-shell', 'M-4 90 Q48 82 99 68 L70 81 C161 61 165 12 252 24 Q205 29 190 57 C265 29 344 -2 422 19 Q377 19 337 51 Q415 29 463 48 L416 54 Q472 60 500 99 Q451 78 424 94 Q474 106 487 131 Q421 110 404 128 Q437 128 454 160 Q405 139 374 148 C317 170 257 133 227 135 Q258 147 279 169 C191 147 171 102 82 105 L124 119 Q54 107 -4 94Z', '#de2007', '#9c1a0e', 2);
    path(beam, 'fire-mantle', 'M0 90 Q113 82 196 47 L155 78 C252 55 263 23 373 24 Q309 37 291 62 Q374 39 414 48 L371 61 Q434 54 473 84 Q413 70 385 97 L455 115 Q393 104 350 124 L415 140 Q338 140 292 113 L318 136 C233 130 159 90 100 97 L142 108 Q50 92 0 94Z', '#ff7311', 'none');
    path(beam, 'fire-core', 'M-5 90 Q133 89 212 62 L180 81 L304 45 L271 73 Q355 58 418 70 L370 83 L405 92 L326 98 L359 111 Q296 113 202 94 L241 115 Q144 92 -5 94Z', '#ffde31', 'none');
    path(beam, 'fire-white', 'M-4 91 L171 86 L246 75 L235 84 L345 75 L283 91 L302 96 L234 91 L246 99 L166 92 L-4 94Z', '#fffbd1', 'none');
    path(beam, 'fire-cinders', 'M57 73 l37 -13 -12 9Z M139 31 l39 -15 -16 11Z M242 12 l40 -12 -14 9Z M374 6 l20 -6 -1 6Z M421 28 l33 -5 -9 8Z M458 38 l29 4 -10 5Z M64 113 l41 8 -5 5Z M157 126 l49 27 -23 -6Z M284 149 l55 12 -15 5Z M392 166 l34 9 -17 1Z M442 150 l43 19 -11 -9Z', '#ffe77a', '#ff4809', 2);
    const burns = document.createElement('div');
    burns.className = 'fire-impacts';
    for (const { left, top, width, height } of targets) {
      const mark = document.createElement('div');
      mark.className = 'hud-scorch';
      mark.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
      fireline(mark, 'fire-lick', Math.min(4, Math.ceil(width/120)));
      burns.appendChild(mark);
    }
    layer.appendChild(burns);
    fireline(layer, 'fire-front', 9);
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
    .hud-pill:not(.is-paused) .hud-pet [data-pet='dragon'] .pet-eyes-open { opacity: 1; }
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
      background: radial-gradient(ellipse 85% 28% at 50% 110%, #ff5c00bd, transparent),
        radial-gradient(ellipse 8% 60% at 0 85%, #ff420199, transparent),
        radial-gradient(ellipse 8% 60% at 100% 70%, #ff420199, transparent);
      box-shadow: inset 0 0 18px #b71c05ac, inset 0 0 55px #ff6b214a;
    }
    .hud-fire * { pointer-events: none; }
    .fire-beam { position: absolute; z-index: 1; transform-origin: 0 50%; translate: 0 -50%; overflow: visible; }
    .fire-impacts, .hud-scorch, .fire-front, .fire-lick { position: absolute; }
    .fire-impacts { inset: 0; }
    .fire-front { width: 100%; left: 0; bottom: -2px; height: min(11vh, 105px); transform-origin: bottom; }
    .hud-scorch {
      border-radius: 7% 9% 3% 12%;
      background: radial-gradient(ellipse 65% 97% at 45% 0, transparent 30%, #9f29074d 71%, #250f08b0 98%),
        radial-gradient(ellipse at 0 70%,#130e10d0, transparent 40%);
      box-shadow: inset 0 0 6px #ff790b, inset 0 0 15px #7b1503, 0 -4px 17px #ff650099;
    }
    .hud-scorch::after { content: ''; position: absolute; inset: 0; background: linear-gradient(145deg,#120a11,#8d1c09 74%,#ffb823 87%,#301725);
      clip-path: polygon(0 0,8% 15%,6% 8%,16% 21%,26% 12%,15% 23%,19% 30%,0 18%,0 93%,12% 84%,18% 91%,24% 78%,31% 88%,39% 81%,52% 95%,62% 83%,67% 90%,74% 71%,86% 81%,96% 54%,87% 59%,100% 19%,96% 78%,87% 100%,0 100%); }
    .hud-scorch::before { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse 4px 2px,#641814 75%,#ff7511 85%,transparent) 0 0/45px 28px; }
    .fire-lick { bottom: calc(100% - 4px); left: -2px; width: calc(100% + 4px); height: clamp(26px,5.4vw,65px); transform-origin: bottom; }
    @media (prefers-reduced-motion: no-preference) {
      .hud-chains { animation: chainDrift 3.2s ease-in-out infinite alternate; }
      .hud-chains.is-clashing { opacity: .34; animation: chainShock .12s linear 3; }
      .is-clashing .chain-sparks { animation: sparkFlash .48s ease-out both; }
      @keyframes chainDrift { from { transform: translateY(var(--chain-rise,-4px)); } to { transform: translateY(var(--chain-fall,5px)); } }
      @keyframes chainShock { 0%,100% { transform: translate(-3px,-2px); } 50% { transform: translate(3px,4px); } }
      @keyframes sparkFlash { from { opacity: 1; } to { opacity: 0; transform: translate(5px,-12px); } }
      .hud-scorch::before { animation: fallingAsh .94s .5s ease-out 2 both; }
      @keyframes fallingAsh { from { transform: translateY(-15%); opacity: .85; } to { transform: translateY(100%); opacity: 0; } }
      .hud-fire { animation: fireFade 2.65s ease-out both; }
      .fire-beam { animation: fireJet 1.65s ease-out both; }
      .hud-fire.is-released .fire-beam { opacity: 0; animation: none; }
      .fire-cinders { animation: fireSpray .48s linear 4; }
      .fire-impacts { animation: fireHit 2.05s .48s ease-out both; }
      .fire-front, .fire-lick { animation: fireLick .31s ease-in-out 9 alternate; }
      .hud-scorch:nth-child(even) .fire-lick { animation-delay: -.25s; }
      @keyframes fireFade { 0%,100% { opacity: 0; } 21%,70% { opacity: 1; } }
      @keyframes fireHit { 0%,100% { opacity: 0; } 12%,72% { opacity: 1; } }
      @keyframes fireJet {
        0%,12% { transform: scale(.02,.07); opacity: .5; }
        33% { transform: scale(.95,.85); opacity: 1; }
        45%,62% { transform: scale(1,1.05); } 53%,75% { transform: scale(.91,.85); }
        85% { transform: scale(1,.6); opacity: 1; } 100% { transform: scale(1.1,.08); opacity: 0; }
      }
      @keyframes fireSpray { from { transform: translateX(-20%); opacity: 0; } 35% { opacity: 1; } to { transform: translateX(12%); opacity: 0; } }
      @keyframes fireLick { from { transform: scaleY(.72) skewX(-5deg); } to { transform: scaleY(1.13) skewX(6deg); } }
      .pet-head, .sheep-cloud { transition: transform .16s ease-out; }
      .hud-pill.is-working .sheep-jade { animation: swayJade 1.25s ease-in-out infinite alternate; }
      .hud-pill.is-working .sheep-cloud { animation: driftCloud 1.75s ease-in-out infinite alternate; }
      .hud-pet.is-petted .sheep-sunrise { animation: sunrise .7s ease-out; }
      .hud-pill .hud-pet.is-flipping .pet-sheep { animation: sheepLeap .68s ease-in-out; }
      @keyframes swayJade { from { transform: rotate(-10deg); } to { transform: rotate(12deg); } }
      @keyframes driftCloud { from { transform: translateX(-2px); } to { transform: translateX(2px); } }
      @keyframes sunrise { 0% { transform: scale(.7); } 45% { transform: scale(1.34); } }
      @keyframes sheepLeap { 30% { transform: translate(-4px,-8px) rotate(-9deg); } 62% { transform: translate(5px,-12px) rotate(9deg); } }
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
  globalThis.__cdpBridgePets = { normalize, createFace, createHandle, createFire, createChains, css };
})();
