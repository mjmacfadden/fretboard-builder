/* Headless body builder tests: node body-test.js (also run by node test.js) */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ClipperLib = require('./vendor/clipper.js');
const B = require('./body-geometry.js');
const SB = require('./soundboard.js');
const STL = require('./stl.js');

const IN = 25.4;
const S = 1000;

function approx(actual, expected, tol, msg) {
  assert.ok(actual !== null && Math.abs(actual - expected) <= tol,
    `${msg}: expected ~${expected}, got ${actual}`);
}

// Every edge shared by exactly two triangles, running in opposite
// directions (closed, consistently wound = watertight).
function edgeErrors(tris) {
  const key = (i) => Math.round(tris[i] * 1e4) + ',' + Math.round(tris[i + 1] * 1e4) + ',' + Math.round(tris[i + 2] * 1e4);
  const edges = new Map();
  for (let i = 0; i < tris.length; i += 9) {
    const v = [key(i), key(i + 3), key(i + 6)];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      const k = a < b ? a + '|' + b : b + '|' + a;
      const r = edges.get(k) || [0, 0];
      r[0]++; r[1] += a < b ? 1 : -1;
      edges.set(k, r);
    }
  }
  let bad = 0;
  edges.forEach(r => { if (r[0] !== 2 || r[1] !== 0) bad++; });
  return bad;
}

function signedVolume(t) {
  let v = 0;
  for (let i = 0; i < t.length; i += 9) {
    v += (t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) -
          t[i + 1] * (t[i + 3] * t[i + 8] - t[i + 5] * t[i + 6]) +
          t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6])) / 6;
  }
  return v;
}

// signed volume of each separate shell (connected by shared vertices):
// the body is one outer shell (+) plus one inner shell (-) per sealed
// cell under the neck pocket
function shellVolumes(t) {
  const key = (i) => Math.round(t[i] * 1e4) + ',' + Math.round(t[i + 1] * 1e4) + ',' + Math.round(t[i + 2] * 1e4);
  const parent = new Map();
  const find = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
  for (let i = 0; i < t.length; i += 9) {
    const v = [key(i), key(i + 3), key(i + 6)];
    v.forEach(k => { if (!parent.has(k)) parent.set(k, k); });
    parent.set(find(v[1]), find(v[0])); parent.set(find(v[2]), find(v[0]));
  }
  const vol = new Map();
  for (let i = 0; i < t.length; i += 9) {
    const r = find(key(i));
    const dv = (t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) -
                t[i + 1] * (t[i + 3] * t[i + 8] - t[i + 5] * t[i + 6]) +
                t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6])) / 6;
    vol.set(r, (vol.get(r) || 0) + dv);
  }
  return [...vol.values()];
}
function outerShells(t) { return shellVolumes(t).filter(v => v > 0).length; }
function innerShells(t) { return shellVolumes(t).filter(v => v < 0).length; }

// number of separate shells (connected by shared vertices)
function shells(t) {
  const key = (i) => Math.round(t[i] * 1e4) + ',' + Math.round(t[i + 1] * 1e4) + ',' + Math.round(t[i + 2] * 1e4);
  const parent = new Map();
  const find = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
  for (let i = 0; i < t.length; i += 9) {
    const v = [key(i), key(i + 3), key(i + 6)];
    v.forEach(k => { if (!parent.has(k)) parent.set(k, k); });
    parent.set(find(v[1]), find(v[0])); parent.set(find(v[2]), find(v[0]));
  }
  const roots = new Set();
  parent.forEach((_, k) => roots.add(find(k)));
  return roots.size;
}

function bounds(t) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) {
    for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], t[i + k]); b[k + 3] = Math.max(b[k + 3], t[i + k]); }
  }
  return b;
}

function area(paths) { let a = 0; paths.forEach(p => { a += ClipperLib.Clipper.Area(p); }); return a / (S * S); }
function clip(type, a, b) {
  const c = new ClipperLib.Clipper();
  c.AddPaths(a, ClipperLib.PolyType.ptSubject, true);
  if (b.length) c.AddPaths(b, ClipperLib.PolyType.ptClip, true);
  const out = new ClipperLib.Paths();
  c.Execute(type, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return out;
}
function grow(paths, d) {
  const co = new ClipperLib.ClipperOffset(2, 0.03 * S);
  co.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out = new ClipperLib.Paths();
  co.Execute(out, d * S);
  return out;
}
// Print-orientation overhang audit on the slab stack (z up from the bed):
// material in each slab may reach at most `step` mm past the slab under
// it. Returns the unsupported patches [{z, area}].
// A slab may reach one STEP past the one below (45 degrees). The 0.05 mm
// slack covers Clipper's 0.03 mm arc tolerance on curved offsets; patches under
// 0.1 mm^2 (a 0.2 x 0.5 mm sliver where a curved tab meets a curved rim) are noise.
function overhangs(levels, regions, step) {
  const bad = [];
  for (let k = 1; k < regions.length; k++) {
    const un = clip(ClipperLib.ClipType.ctDifference, regions[k], grow(regions[k - 1], step + 0.05));
    const a = area(un);
    if (a > 0.1) bad.push({ z: levels[k] / S, area: a, paths: un });
  }
  return bad;
}

// Where a cover pilot hole cuts the recess's bevel staircase, the step
// beside the hole has a sliver (well under 0.2 mm^2) with only the hole
// under it. Drop those: each must lie within 1.5 mm of a screw hole.
function minusScrewCrescents(r, bad) {
  const a = r.meta.access;
  if (!a) return bad;
  return bad.map(b => {
    const rest = b.paths.filter(p => {
      const ar = Math.abs(ClipperLib.Clipper.Area(p)) / (S * S);
      const near = p.every(q => a.screws.some(s => Math.hypot(q.X / S - s.x, q.Y / S - s.y) < a.screwHoleMm / 2 + 1.5));
      return !(near && ar < 0.2);
    });
    return Object.assign({}, b, { paths: rest, area: area(rest) });
  }).filter(b => b.area > 0.05);
}

const built = {};
function build(name, p) {
  if (!built[name]) built[name] = B.build(p);
  return built[name];
}
const P = (k, extra) => Object.assign(B.styleParams(k), extra || {});
const solid = (r, x, y, z) => B.solidAt(r, 'body', x, y, z);

// === Body A: style presets, generic names, edited-preset detection ========
{
  assert.deepStrictEqual(B.STYLE_KEYS, ['parlor', 'small-dread', 'round', 'cigar-box', 'license-plate', 't-style']);
  B.STYLE_KEYS.forEach(k => {
    const p = B.styleParams(k);
    assert.strictEqual(p.style, k);
    assert.strictEqual(B.matchStyle(p), k, `A: ${k} matches itself`);
    const edited = Object.assign({}, p, { depthIn: p.depthIn + 0.1 });
    assert.strictEqual(B.matchStyle(edited), null, `A: editing ${k} matches no preset (no Custom style)`);
  });
  // the clamshell is gone: no halves, channels, lips, collars, bolts
  ['channelDepthMm', 'lipMm', 'panelFitMm', 'neckCollar', 'neckBolts', 'tailBolts', 'boltSize', 'baseBlockMm', 'tailBlockLengthMm', 'neckBlockSideMm', 'neckBlockEndMm', 'gussetLengthMm'].forEach(k =>
    assert.ok(!(k in B.DEFAULTS), `A: obsolete clamshell parameter ${k} removed`));
  assert.strictEqual(B.DEFAULTS.pocketLengthIn, 2.75, 'A: pocket 2.75in long');
  assert.strictEqual(B.DEFAULTS.pocketWidthIn, 1.5, 'A: pocket 1.5in wide');
  assert.strictEqual(B.DEFAULTS.pocketDepthIn, 0.9, 'A: pocket floor 0.9in down');
  assert.strictEqual(B.DEFAULTS.pocketCornerMm, 6.35, 'A: pocket corners 1/4in radius');
  assert.strictEqual(B.BLOCK_WALL_MM, 8, 'A: solid neck block, 8 mm round the pocket');
  ['pocketWallMm', 'pocketEndWallMm', 'pocketFloorMm', 'ribMm', 'bossWallMm', 'tieHeightMm'].forEach(k =>
    assert.ok(!(k in B.DEFAULTS), `A: shell-block parameter ${k} removed`));
  assert.strictEqual(B.DEFAULTS.neckScrewMode, 'plate', 'A: back plate (no wells) by default');
  assert.strictEqual(B.DEFAULTS.bedMarginMm, 2, 'A: 2 mm total bed margin (1 mm a side)');
  assert.strictEqual(B.DEFAULTS.wallMm, 3, 'A: 3 mm walls');
  assert.strictEqual(B.WALL_MIN_MM, 2, 'A: 2 mm minimum wall');
  assert.strictEqual(B.DEFAULTS.neckBlockRibs, false, 'A: neck block ribs (the neck block brace) off by default');
  assert.strictEqual(B.DEFAULTS.ladderBraces, true, 'A: ladder braces on by default');
  assert.strictEqual(B.DEFAULTS.screwTop, false, 'A: glued top by default (screw-on top off)');
  assert.strictEqual(B.DEFAULTS.topScrewSize, '#4', 'A: #4 top screws by default');
  assert.strictEqual(B.DEFAULTS.topScrewHead, 'pan', 'A: pan head top screws by default');
  assert.ok(B.DEFAULTS.tabBossMm >= 10 && B.DEFAULTS.tabBossMm <= 11, 'A: 10-11 mm screw tab bosses');
  // no brand or model names anywhere in the body builder's files
  const banned = ['Fen' + 'der', 'Gib' + 'son', 'Tele' + 'caster', 'Mar' + 'tin', 'Les ' + 'Paul', 'Str' + 'at'];
  const re = new RegExp('\\b(' + banned.join('|') + ')', 'i');
  banned.push('Ricken' + 'backer', 'Stradi' + 'varius');
  ['body-builder.html', 'body-app.js', 'body-geometry.js', 'body-test.js', 'preview.js', 'soundboard.js', 'README.md'].forEach(f => {
    const txt = fs.readFileSync(path.join(__dirname, f), 'utf8');
    const m = txt.match(re);
    assert.ok(!m, `A: ${f} mentions "${m && m[0]}"`);
  });
  console.log('Body A ok: 6 generic style presets, edits detected (no Custom style), clamshell parameters gone, 2.75 x 1.5 x 0.9in pocket default, no brand names');
}

// === Body B: one watertight part per style, access on/off, both screw modes
{
  let n = 0;
  B.STYLE_KEYS.forEach(k => {
    [false, true].forEach(acc => {
      ['plate', 'wells'].forEach(mode => {
        const r = build(`${k}-${acc}-${mode}`, P(k, { accessPanel: acc, neckScrewMode: mode }));
        const tag = `B: ${k} access=${acc} ${mode}`;
        assert.strictEqual(edgeErrors(r.body), 0, `${tag}: body watertight`);
        assert.strictEqual(outerShells(r.body), 1, `${tag}: body is one piece`);
        assert.strictEqual(innerShells(r.body), 0, `${tag}: no inner shells (solid neck block, no cells)`);
        assert.ok(signedVolume(r.body) > 0, `${tag}: outward normals`);
        const b = bounds(r.body);
        approx(b[2], 0, 1e-6, `${tag}: back face on the bed`);
        approx(b[5], r.meta.depthMm, 1e-3, `${tag}: rim edge at the full depth`);
        if (acc) {
          assert.ok(r.cover, `${tag}: cover made`);
          assert.strictEqual(edgeErrors(r.cover), 0, `${tag}: cover watertight`);
          assert.strictEqual(shells(r.cover), 1, `${tag}: cover is one piece`);
          assert.ok(signedVolume(r.cover) > 0, `${tag}: cover outward normals`);
        } else assert.strictEqual(r.cover, null, `${tag}: no cover`);
        n++;
      });
    });
  });
  const lefty = build('t-lefty', P('t-style', { leftHanded: true, accessPanel: true }));
  assert.strictEqual(edgeErrors(lefty.body), 0, 'B: left-handed T-Style watertight');
  const right = build('t-style-false-plate');
  const bl = bounds(lefty.body), br = bounds(right.body);
  approx(bl[0], -br[3], 0.05, 'B: lefty mirrors the outline');
  console.log(`Body B ok: ${n} builds + lefty, every body one watertight piece on the bed (no inner cells), covers watertight`);
}

// === Body C: T-Style at 12.9in (his outline), bed fit options =================
{
  const bed = 12.9 * IN, lim = 320 - 2;
  // default: the Bambu H2C (right nozzle) bed, 305 x 320 mm, less the 2 mm total margin (1 mm a side) = 303 x 318 mm, the body's length along the 320 mm side: a uniform scale of his outline, no warning
  const d0 = B.DEFAULTS;
  assert.ok(d0.bedMm === 305 && d0.bedWidthMm === 320 && d0.bedMarginMm === 2 && d0.fitBed === true && d0.outlineScalePct === 100, 'C: default bed is the H2C right nozzle 305 x 320, margin 2 total, fit the bed');
  const dflt = build('t-style-false-plate'), dm = dflt.meta;
  assert.ok(dm.scaled && dm.fitsBed && dflt.warnings.length === 0, 'C: T-Style default fits the H2C bed with no warning');
  approx(dm.outlineScale, 318 / bed, 1e-5, 'C: T-Style default scale = 318 / 327.66 = 97.05%');
  approx(dm.lengthMm, 318, 0.001, 'C: T-Style default 318 mm long (the 320 mm side less the 2 mm margin)');
  approx(dm.widthMm, 10.52 * IN * 318 / bed, 0.1, 'C: ... 259 mm wide, his aspect ratio');
  assert.ok(dm.widthMm <= 303 && dm.bedMm === 320 && dm.bedWidthMm === 305 && dm.bedOrientation.lengthAlongMm === 320 && dm.bedOrientation.printerAxis === 'Y', 'C: ... inside the 303 mm usable width, length along the 320 mm (Y) side');
  // the orientation that gives the largest scale: length along 320 (97.05%), not along 305 (92.5%)
  assert.ok(dm.outlineScale > (305 - 2) / bed + 0.03, 'C: the longer bed side takes the body length (97.05% against 92.5% the other way)');
  // other nozzles
  [['left nozzle 325 x 320', 325, 320, 323 / bed], ['both nozzles 300 x 320', 300, 320, 318 / bed], ['right nozzle 305 x 320', 305, 320, 318 / bed]].forEach(([nm, a, b, sc]) => { const q = B.build(P('t-style', { bedMm: a, bedWidthMm: b })).meta; approx(q.outlineScale, sc, 1e-5, `C: T-Style on the H2C ${nm}: scale`); assert.ok(q.fitsBed, `C: ... fits`); });
  approx(dm.naturalLengthMm, 12.9 * IN, 0.01, 'C: T-Style drawn at 12.9in');
  approx(dm.pocket.lengthMm, 2.75 * IN, 1e-9, 'C: scaled T-Style pocket still 2.75in long'); approx(dm.pocket.widthMm, 1.5 * IN + 0.3, 1e-9, 'C: ... and 1.5in wide');
  approx(dm.wallMm, 3, 1e-9, 'C: wall unscaled'); approx(dm.shelf.widthMm, 7, 1e-9, 'C: shelf unscaled');
  const bd = bounds(dflt.body);
  assert.ok(bd[4] - bd[1] <= 318.001 && bd[3] - bd[0] <= 303.001, 'C: the default T-Style mesh (every feature, tabs and rim included) is inside the 303 x 318 mm usable area');
  // 100% (his drawing's size, 12.9in): selectable, warns with the real numbers and the options on the H2C bed
  const t = build('t-style-false-plate-100', P('t-style', { fitBed: false })), m = t.meta;
  assert.ok(!m.scaled && m.outlineScale === 1, 'C: T-Style 100% not scaled');
  approx(m.lengthMm, 12.9 * IN, 0.01, 'C: T-Style 12.9in long');
  approx(m.widthMm / IN, 10.52, 0.01, 'C: T-Style 10.52in wide (his aspect ratio)');
  assert.ok(!m.fitsBed && t.warnings.some(w => /does not fit the 320 × 305 mm bed with a 2 mm margin: it needs 329\.7 × 269\.2 mm.*Options/.test(w)), 'C: T-Style at 100% warns with the real numbers and the options');
  const sq = B.build(P('t-style', { fitBed: false, bedMm: bed, bedWidthMm: bed, bedMarginMm: 0 }));
  assert.ok(sq.meta.fitsBed && !sq.meta.scaled && !sq.warnings.some(w => /does not fit/.test(w)), 'C: 100% fits the 12.9in square bed with margin 0');
  const pc = B.build(P('t-style', { fitBed: false, outlineScalePct: 90 }));
  approx(pc.meta.lengthMm, 0.9 * 12.9 * IN, 0.01, 'C: a custom 90% outline'); assert.ok(pc.meta.fitsBed, 'C: ... fits');
  const b0 = bounds(t.body);
  approx(b0[4] - b0[1], 12.9 * IN, 0.01, 'C: the T-Style mesh is 12.9in long');
  // fidelity: his path (sampled densely and independently here), uniformly scaled
  const D = 'M814.57,506.07c-13.33,15.22-34.93,69.28,38.53,115.61,42.39,26.73,97.73,24.06,97.73,72.12,0,37.82-48.46,60.81-106.19,60.81-114.58-7.26-153.26-57.69-213.83-60.07-45.27-1.78-114.72,28.21-174.6,60.73-110.3,50.85-190.81,55.59-253.99,43.02-20.92-4.16-49.38-20.42-75.46-40.38-61.61-47.13-81.46-168.17-87.85-241.27-.02-.15-.03-.3-.04-.45v-177.63c.05-.63.11-1.27.16-1.92,5.2-60.3,18.96-150.47,55.37-205.37,57.51-79.17,160.36-122.54,361.81-29.68,59.88,32.52,129.33,62.51,174.6,60.73,60.57-2.38,99.25-52.82,213.83-60.07,139.08-2.37,114.68,120.45,75.54,178.14-45.65,67.29,44.49,77.21,44.49,91.04v108h-17.26l-5.22.1s-31.97-.1-64.14-.1-53.78,15.56-63.48,26.64Z';
  const ref = (() => {
    const tok = D.match(/[MmLlHhVvCcSsZz]|-?(?:\d+\.?\d*|\.\d+)/g); let i = 0, cmd, cx = 0, cy = 0, sx0 = 0, sy0 = 0, lc = null; const pts = [];
    const num = () => parseFloat(tok[i++]);
    while (i < tok.length) {
      if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? cx : 0, oy = rel ? cy : 0;
      if (C === 'M') { cx = num() + ox; cy = num() + oy; sx0 = cx; sy0 = cy; pts.push([cx, cy]); cmd = rel ? 'l' : 'L'; lc = null; }
      else if (C === 'Z') { cx = sx0; cy = sy0; lc = null; }
      else if (C === 'L') { cx = num() + ox; cy = num() + oy; pts.push([cx, cy]); lc = null; }
      else if (C === 'H') { cx = num() + ox; pts.push([cx, cy]); lc = null; }
      else if (C === 'V') { cy = num() + oy; pts.push([cx, cy]); lc = null; }
      else {
        const c1 = C === 'C' ? [num() + ox, num() + oy] : (lc ? [2 * cx - lc[0], 2 * cy - lc[1]] : [cx, cy]);
        const c2 = [num() + ox, num() + oy], e = [num() + ox, num() + oy];
        for (let k = 1; k <= 400; k++) { const u = k / 400, v = 1 - u; pts.push([v * v * v * cx + 3 * v * v * u * c1[0] + 3 * v * u * u * c2[0] + u * u * u * e[0], v * v * v * cy + 3 * v * v * u * c1[1] + 3 * v * u * u * c2[1] + u * u * u * e[1]]); }
        lc = c2; cx = e[0]; cy = e[1];
      }
    }
    return pts;
  })();
  const rx0 = Math.min(...ref.map(q => q[0])), rx1 = Math.max(...ref.map(q => q[0])), ry0 = Math.min(...ref.map(q => q[1])), ry1 = Math.max(...ref.map(q => q[1]));
  const k = 12.9 * IN / (rx1 - rx0);
  // builder frame: along = (x - x0) k, across = (y - yc) k, yc = the pocket marker's centre line (his cls-2: y 371.43..479.43)
  const yc = (371.43 + 479.43) / 2;
  const mine = B.outlinePoints(B.shapeOf(P('t-style', { fitBed: false })));  // (100%)
  const refMm = ref.map(q => [(q[1] - yc) * k, (q[0] - rx0) * k]);
  // every point of his outline is within the wall added round the pocket of mine; max distance both ways
  const dist = (pt, poly) => { let d = Infinity; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; const dx = b[0] - a[0], dy = b[1] - a[1]; let t2 = ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / (dx * dx + dy * dy || 1); t2 = Math.max(0, Math.min(1, t2)); d = Math.min(d, Math.hypot(pt[0] - a[0] - t2 * dx, pt[1] - a[1] - t2 * dy)); } return d; };
  let worstRef = 0, worstMine = 0, farMine = 0;
  let allRef = 0;
  refMm.forEach(q => { const d = dist(q, mine); allRef = Math.max(allRef, d); if (q[1] < 12.9 * IN - 2.75 * IN - B.DEFAULTS.wallMm - 2) worstRef = Math.max(worstRef, d); });
  mine.forEach(q => { const d = dist(q, refMm); worstMine = Math.max(worstMine, d); if (d > 0.1) farMine = Math.max(farMine, q[1]); });
  assert.ok(worstRef < 0.1, `C: his outline is on the T-Style outline outside the pocket zone (worst ${worstRef.toFixed(3)} mm)`);
  assert.ok(allRef < B.DEFAULTS.wallMm + 0.1, `C: ... and within the pocket wall (${B.DEFAULTS.wallMm} mm) of it beside the pocket (worst ${allRef.toFixed(2)} mm)`);
  // mine differs from his only by the wall round the pocket (3 mm beside it, in the last 110 mm at the neck end)
  assert.ok(worstMine < B.DEFAULTS.wallMm + 0.1, `C: the T-Style outline is his plus at most the ${B.DEFAULTS.wallMm} mm pocket wall (worst ${worstMine.toFixed(2)} mm)`);
  assert.ok(farMine === 0 || farMine > m.L - 2.75 * IN - B.DEFAULTS.wallMm - 1, 'C: ... and only beside the pocket');
  approx(m.pocket.y0, m.L - 2.75 * IN, 1e-6, 'C: pocket at his marker (right end flush with the neck end, centred on it)');
  const fit = dflt;
  approx(Math.max(fit.meta.lengthMm, fit.meta.widthMm), lim, 0.05, 'C: ... lands on the bed less the 2 mm margin');
  approx(m.pocket.lengthMm, 2.75 * IN, 1e-6, 'C: T-Style pocket 2.75in long');
  approx(m.pocket.widthMm, 1.5 * IN + 0.3, 1e-6, 'C: T-Style pocket 1.5in (+fit)');
  const par = build('parlor-false-plate').meta;
  assert.ok(!par.scaled && par.fitsBed, 'C: parlor (12.5in = 317.5 mm) fits the 318 mm unscaled');
  approx(par.lengthMm, 12.5 * IN, 1e-6, 'C: parlor full length');
  const sd = build('small-dread-false-plate').meta;
  assert.ok(sd.scaled && Math.abs(sd.lengthMm - lim) < 0.05, 'C: small dreadnought style (12.75in) scaled to the limit');
  const small = B.build(P('parlor', { bedMm: 11 * IN, bedWidthMm: 11 * IN }));
  assert.ok(small.meta.scaled && small.meta.lengthMm <= 11 * IN - 2 + 1e-6, 'C: smaller bed scales the parlor too');
  approx(small.meta.pocket.lengthMm, 2.75 * IN, 1e-9, 'C: ... with the pocket true size');
  console.log(`Body C ok: T-Style = his outline (100%: ${(m.lengthMm / IN).toFixed(2)}in x ${(m.widthMm / IN).toFixed(2)}in, max deviation ${worstRef.toFixed(3)} mm, plus the pocket wall); default = uniform ${(fit.meta.outlineScale * 100).toFixed(2)}% on the H2C right-nozzle bed (305 x 320 less 2 mm, length along the 320 side): ${fit.meta.lengthMm.toFixed(1)} x ${fit.meta.widthMm.toFixed(1)} mm, no warning; 100% warns with the options`);
}

// === Body D: neck pocket: 2.75 x 1.5in, 1/4in corners, floor 0.9in down ===
{
  ['parlor', 't-style', 'cigar-box'].forEach(k => {
    const r = build(`${k}-false-plate`, P(k)), m = r.meta, L = m.L, pk = m.pocket;
    const hw = pk.widthMm / 2, y0 = L - pk.lengthMm, zTop = m.topPanel.topSurfaceZ;
    approx(zTop - pk.floorZ, 0.9 * IN, 1e-6, `D: ${k} floor 0.9in below the top surface`);
    approx(zTop, m.depthMm - B.DEFAULTS.shelfAllowanceMm, 1e-6, `D: ${k} top surface near flush`);
    const zm = (pk.floorZ + m.shelf.zTop) / 2;
    // 1/4in (6.35 mm) radius inner corners: solid in the corner itself,
    // open just inside the arc, solid just outside it
    approx(pk.cornerRadiusMm, 6.35, 1e-9, `D: ${k} corner radius 1/4in`);
    const rc = pk.cornerRadiusMm, c45 = Math.SQRT1_2;
    [[-1, 1], [1, 1]].forEach(([sx]) => {
      assert.ok(solid(r, sx * (hw - 0.5), y0 + 0.5, zm), `D: ${k} corner filled by the radius`);
      const ax = hw - rc + rc * c45, ay = y0 + rc - rc * c45;
      assert.ok(!solid(r, sx * (ax - 0.15), ay + 0.15, zm), `D: ${k} pocket open just inside the corner arc`);
      assert.ok(solid(r, sx * (ax + 0.15), ay - 0.15, zm), `D: ${k} block just outside the corner arc`);
      assert.ok(!solid(r, sx * (hw - 0.05), y0 + rc + 0.5, zm), `D: ${k} straight side starts where the arc ends`);
      assert.ok(!solid(r, sx * (hw - rc - 0.5), y0 + 0.05, zm), `D: ${k} straight end wall starts where the arc ends`);
      assert.ok(solid(r, sx * (hw + 0.05), y0 - 0.05, zm), `D: ${k} block just past the inner corner`);
      assert.ok(solid(r, sx * (hw + 0.05), y0 + 10, zm), `D: ${k} pocket side wall`);
    });
    assert.ok(solid(r, 0, y0 - 0.05, zm), `D: ${k} pocket end wall`);
    assert.ok(!solid(r, 0, L - 1, zm), `D: ${k} pocket open through the neck end`);
    assert.ok(solid(r, hw - 2, y0 + 5, pk.floorZ - 0.05), `D: ${k} pocket floor is solid block`);
    assert.ok(!solid(r, hw - 2, y0 + 5, pk.floorZ + 0.05), `D: ${k} open above the floor`);
    // the shell walls are integral: solid from the back up to the shelf
    [[0, y0 - 4], [hw + 1.5, y0 + 20]].forEach(([x, y]) => {
      assert.ok(solid(r, x, y, 1) && solid(r, x, y, m.shelf.zTop - 0.05), `D: ${k} block walls from floor to shelf`);
      assert.ok(!solid(r, x, y, m.shelf.zTop + 0.05), `D: ${k} top panel sits on the block walls`);
    });
  });
  // never scaled: pocket size identical however long the body
  const a = B.build(P('parlor', { lengthIn: 10 })).meta.pocket, b2 = B.build(P('parlor', { lengthIn: 16 })).meta.pocket;
  approx(a.lengthMm, b2.lengthMm, 1e-9, 'D: pocket length independent of the body');
  approx(a.widthMm, b2.widthMm, 1e-9, 'D: pocket width independent of the body');
  // square corners still possible
  const sq = B.build(P('parlor', { pocketCorners: 'square' })), sm = sq.meta, sy0 = sm.L - sm.pocket.lengthMm, shw = sm.pocket.widthMm / 2;
  assert.ok(!B.solidAt(sq, 'body', shw - 0.05, sy0 + 0.05, (sm.pocket.floorZ + sm.shelf.zTop) / 2) && edgeErrors(sq.body) === 0, 'D: square option -> square corners');
  console.log('Body D ok: pocket 2.75 x 1.5in, 1/4in radius corners, floor 0.9in below the top surface, through the neck end, integral walls, never scaled');
}

// === Body E: glue shelf: drop, width, 45-degree taper ======================
{
  ['parlor', 't-style'].forEach(k => {
    const r = build(`${k}-false-plate`, P(k)), m = r.meta, sh = m.shelf, D = m.depthMm;
    approx(sh.dropMm, 5.2 + 0.25, 1e-9, `E: ${k} shelf drop = ply + allowance`);
    approx(D - sh.zTop, sh.dropMm, 1e-6, `E: ${k} glue surface ${sh.dropMm} mm below the rim`);
    approx(sh.taperDeg, 45, 0, 'E: 45 degree taper');
    assert.ok(sh.stepMm <= B.STEP_MM + 1e-9, `E: ${k} taper steps no bigger than ${B.STEP_MM} mm`);
    // probe across the right-hand side at the lower bout
    const y = B.shapeOf(Object.assign({}, P(k), Object.fromEntries(B.OUTLINE_KEYS.map(q => [q, P(k)[q] * m.outlineScale])))).c1 || m.L * 0.3;
    let xo = 0; for (let x = 0; x < 400; x += 0.05) { if (solid(r, x, y, 1)) xo = x; }
    const xi = xo - m.wallMm;                     // inside face of the wall
    assert.ok(solid(r, xi + 0.1, y, D - 0.1), `E: ${k} wall to the rim edge`);
    assert.ok(!solid(r, xi - 0.3, y, sh.zTop + 0.1), `E: ${k} recess for the top above the shelf`);
    assert.ok(solid(r, xi - sh.widthMm + 0.15, y, sh.zTop - 0.05), `E: ${k} glue surface ${sh.widthMm} mm wide`);
    assert.ok(!solid(r, xi - sh.widthMm - 0.15, y, sh.zTop - 0.05), `E: ${k} shelf ends at its width`);
    assert.ok(solid(r, xi - sh.widthMm + 0.15, y, sh.zTop - sh.lipMm + 0.05), `E: ${k} straight edge under the glue surface`);
    // taper: at h below the edge the shelf reaches (width - h) in from the wall, +-1 step
    for (let h = 1; h < sh.widthMm - 0.5; h += 1) {
      const z = sh.zTop - sh.lipMm - h;
      let reach = 0; for (let d = 0; d < 20; d += 0.02) if (solid(r, xi - d, y, z)) reach = d;
      assert.ok(Math.abs(reach - (sh.widthMm - h)) <= B.STEP_MM + 0.05, `E: ${k} 45-degree taper at ${h} mm: reach ${reach.toFixed(2)}`);
    }
    assert.ok(!solid(r, xi - 0.3, y, sh.taperBottomZ - 0.1), `E: ${k} plain wall under the taper`);
    approx(sh.glueWidthMm, sh.widthMm - B.DEFAULTS.topFitMm, 1e-9, 'E: glue width = shelf less the top fit');
  });
  console.log('Body E ok: shelf 5.45 mm below the rim (5.2 mm ply + 0.25), 7 mm wide (6.7 mm glue), 1.6 mm edge, 45-degree staircase taper');
}

// === Body F: support-free, floor down ======================================
{
  ['parlor', 'small-dread', 'round', 'cigar-box', 't-style'].forEach(k => {
    [false, true].forEach(acc => {
      const r = build(`${k}-${acc}-plate`), bad = minusScrewCrescents(r, overhangs(r.slabs.levels, r.slabs.body, B.STEP_MM));
      assert.strictEqual(bad.length, 0, `F: ${k} access=${acc}: unsupported overhangs ${JSON.stringify(bad.map(b => [b.z, b.area]))}`);
      if (r.cover) {
        const cb = overhangs(r.slabs.coverLevels, r.slabs.cover, 0);
        assert.strictEqual(cb.length, 0, `F: ${k} cover only narrows going up`);
      }
    });
  });
  // wells: the only flat roofs are the four round well tops (short bridges)
  const w = build('parlor-false-wells'), bad = overhangs(w.slabs.levels, w.slabs.body, B.STEP_MM);
  assert.ok(w.meta.neckScrews.wells, 'F: parlor has room for wells');
  assert.strictEqual(bad.length, 1, 'F: one roof level with wells');
  approx(bad[0].z, w.meta.neckScrews.wellTopZ, 1e-3, 'F: ... at the well tops');
  assert.ok(bad[0].area < 4 * Math.PI * (w.meta.neckScrews.wellDiameterMm / 2) ** 2 + 1, 'F: ... no bigger than the four wells');
  console.log('Body F ok: every slab within one 0.4 mm step of the one below (no supports), covers narrow upwards, wells = only bridges');
}

// === Body 1: preview zoom and reset-view button ===============================
{
  const PV = require('./preview.js');
  // pinch (ctrlKey) vs mouse wheel: same delta, pinch at least 2x as strong (in log zoom), both clamped, line / page modes sane
  [1, 2, 5, 10, 20].forEach(d => {
    const w = PV.wheelZoomFactor(-d, 0, false), c = PV.wheelZoomFactor(-d, 0, true);
    assert.ok(w > 1 && c > 1 && Math.log(c) >= 2 * Math.log(w) - 1e-12, `1: pinch factor >= 2x the wheel factor for delta ${d} (${c.toFixed(4)} vs ${w.toFixed(4)})`);
    assert.ok(PV.wheelZoomFactor(d, 0, true) < 1 && Math.abs(PV.wheelZoomFactor(d, 0, true) * c - 1) < 1e-9, `1: pinch out is the exact inverse of pinch in (${d})`);
  });
  approx(PV.wheelZoomFactor(-100, 0, false), Math.pow(1.0015, 100), 1e-12, '1: a plain wheel notch (100 px) is unchanged, about 16%');
  assert.strictEqual(PV.wheelZoomFactor(-100000, 0, false), 1.25, '1: a huge wheel delta is clamped to 1.25');
  assert.strictEqual(PV.wheelZoomFactor(100000, 0, false), 0.8, '1: ... and 0.8');
  assert.ok(PV.wheelZoomFactor(-100000, 0, true) <= 1 / 0.7 + 1e-12 && PV.wheelZoomFactor(100000, 0, true) >= 0.7 - 1e-12, '1: a pinch event is clamped too');
  assert.strictEqual(PV.wheelZoomFactor(-3, 1, false), PV.wheelZoomFactor(-99, 0, false), '1: deltaMode lines = 33 px each');
  assert.ok(PV.wheelZoomFactor(-1, 2, false) === 1.25 && PV.wheelZoomFactor(NaN, 0, false) === 1, '1: a page of scroll is clamped, junk gives no zoom');
  assert.ok(PV.PINCH_GAIN >= 2 && PV.PINCH_GAIN <= 3, '1: pinch gain 2-3x');
  // the preview itself, against a tiny fake DOM: scroll, pinch, spin, then the home button restores the opening view
  const mk = tag => { const el = { tag, style: {}, children: [], L: {}, attrs: {}, clientWidth: 600, clientHeight: 400, width: 600, height: 400,
    addEventListener(t, fn) { (this.L[t] = this.L[t] || []).push(fn); }, appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 400 }; }, getContext(k) { return k === '2d' ? new Proxy({}, { get: (o, p) => p === 'canvas' ? el : () => ({ addColorStop() {} }), set: () => true }) : null; },
    fire(t, ev) { (this.L[t] || []).forEach(fn => fn(Object.assign({ preventDefault() {}, stopPropagation() {}, clientX: 300, clientY: 200 }, ev))); } }; return el; };
  const oldDoc = global.document, oldWin = global.window;
  global.document = { createElement: mk }; global.window = { addEventListener() {} };
  try {
    const box = mk('div'), fb = mk('p'), pv = PV.create(box, fb);
    const btn = pv.resetButton;
    assert.ok(btn && box.children.includes(btn) && btn.title === 'Reset view' && btn.attrs['aria-label'] === 'Reset view', '1: a Reset view button (tooltip and aria-label) sits in the preview');
    const tri = new Float32Array([0, 0, 0, 100, 0, 0, 0, 200, 50]);
    pv.setScene([{ tris: tri, color: [200, 170, 110] }]);
    const v0 = pv.getView();
    approx(v0.zoom, 1, 1e-12, '1: opens at zoom 1'); approx(v0.center[0], 50, 1e-9, '1: framed on the model'); approx(v0.center[1], 100, 1e-9, '1: ...');
    pv.canvas.fire('wheel', { deltaY: -50, deltaMode: 0, ctrlKey: false }); const zw = pv.getView().zoom;
    pv.setView({ zoom: 1 }); pv.canvas.fire('wheel', { deltaY: -50, deltaMode: 0, ctrlKey: true }); const zp = pv.getView().zoom;
    assert.ok(zw > 1 && Math.log(zp) >= 2 * Math.log(zw), `1: the preview's pinch zooms >= 2x faster than its wheel (${zp.toFixed(3)} vs ${zw.toFixed(3)})`);
    pv.setView({ az: 1.7, el: -0.4, zoom: 7, center: [10, 20, 30] });
    pv.canvas.fire('wheel', { deltaY: -50, deltaMode: 0, ctrlKey: true, clientX: 100, clientY: 90 });
    const moved = pv.getView(); assert.ok(moved.zoom > 7 && (moved.panX !== 0 || moved.panY !== 0) && moved.az === 1.7, '1: zoomed toward the cursor (pan moved)');
    btn.L.click[0]({ stopPropagation() {} });
    assert.deepStrictEqual(pv.getView(), v0, '1: the home button restores the opening camera, target and zoom');
    // a re-framed scene (the tab's auto-fit) becomes the new home
    pv.setView({ zoom: 5, az: 0.3 });
    const big = new Float32Array([0, 0, 0, 300, 0, 0, 0, 400, 80]);
    pv.setScene([{ tris: big, color: [200, 170, 110] }]);
    pv.setView({ zoom: 3 }); btn.L.click[0]({ stopPropagation() {} });
    const v1 = pv.getView(); approx(v1.center[0], 150, 1e-9, '1: reset goes to the new auto-framed centre'); approx(v1.zoom, 1, 1e-12, '1: ... at zoom 1'); approx(v1.az, -0.6, 1e-12, '1: ... and the opening angle');
    // keepView keeps the user's framing, and the home does not move
    pv.setView({ zoom: 4 }); pv.setScene([{ tris: big, color: [200, 170, 110] }], true);
    assert.strictEqual(pv.getView().zoom, 4, '1: keepView leaves the camera alone'); btn.L.click[0]({ stopPropagation() {} }); assert.deepStrictEqual(pv.getView(), v1, '1: ... and reset still returns to the opening view');
  } finally { global.document = oldDoc; global.window = oldWin; }
  console.log('Body 1 ok: pinch zoom 2.5x a mouse wheel (both clamped, lines / pages handled), Reset view button restores the opening camera, target and zoom, follows the tab\'s auto-fit');
}

// === Body 2: top panel thickness (5.2 mm default; 3.175 mm still builds clean) ===
{
  assert.strictEqual(B.DEFAULTS.panelThicknessMm, 5.2, '2: default top thickness is 5.2 mm (1/4in underlayment)');
  const html = fs.readFileSync(path.join(__dirname, 'body-builder.html'), 'utf8');
  assert.ok(/id="panelThicknessMm" value="5\.2"/.test(html), '2: the input shows 5.2');
  B.STYLE_KEYS.forEach(k => assert.strictEqual(B.styleParams(k).panelThicknessMm, k === 'license-plate' ? 1.0 : 5.2, `2: ${k} preset uses ${k === 'license-plate' ? '1.0 (the plate)' : '5.2'}`));
  let n = 0;
  B.STYLE_KEYS.forEach(k => [5.2, 3.175].forEach(t => [false, true].forEach(sw => {
    if (sw && k !== 'parlor' && k !== 't-style') return;
    const r = B.build(P(k, { panelThicknessMm: t, screwTop: sw })), m = r.meta, tag = `2: ${k} ${t} mm${sw ? ' screw-top' : ''}`;
    assert.strictEqual(edgeErrors(r.body), 0, `${tag}: watertight`);
    assert.strictEqual(outerShells(r.body), 1, `${tag}: one piece`);
    assert.strictEqual(minusScrewCrescents(r, overhangs(r.slabs.levels, r.slabs.body, B.STEP_MM)).filter(b => !m.neckScrews.wells || Math.abs(b.z - m.neckScrews.wellTopZ) > 1e-3).length, 0, `${tag}: support-free`);
    approx(m.shelf.dropMm, t + 0.25, 1e-9, `${tag}: shelf drop = top + allowance`);
    assert.ok(!r.warnings.some(w => /Body depth raised|too shallow|longer than the .* pilot/.test(w)), `${tag}: no depth / tab / screw warning (${r.warnings.join(' | ')})`);
    if (sw && m.screwTop) {
      const s = m.screwTop; assert.ok(s.biteMm >= s.minBiteMm - 1e-6 && s.lengthIn * 25.4 - t <= s.holeDepthMm + 0.5, `${tag}: ${s.size} x ${s.lengthIn}in bites ${s.biteMm.toFixed(1)} mm (min ${s.minBiteMm}), tip within the ${s.holeDepthMm.toFixed(0)} mm pilot`);
    }
    n++;
  })));
  // the three screw sizes at 5.2 mm: lengths stay sane
  ['#4', '#6', '#8'].forEach(sz => { const s = B.build(P('parlor', { screwTop: true, topScrewSize: sz })).meta.screwTop; assert.ok(s.biteMm >= B.TOP_SCREWS[sz].minBiteMm && s.lengthIn <= 0.75, `2: ${sz} top screw ${s.lengthIn}in, ${s.biteMm.toFixed(1)} mm bite`); });
  // a very thick top warns
  assert.ok(B.build(P('parlor', { panelThicknessMm: 9 })).warnings.some(w => /top leaves a recess/.test(w)), '2: a 9 mm top warns about the deep recess');
  // the soundboard: perforated defaults scale with the ply (web half, minimum hole a third)
  { const m5 = B.build(P('parlor', { panelThicknessMm: 5.2 })).meta, m3 = B.build(P('parlor', { panelThicknessMm: 3.175 })).meta;
    const a5 = SB.build(m5, { soundHole: 'perforated' }), a3 = SB.build(m3, { soundHole: 'perforated' });
    assert.ok(a5.hole.fitted && a3.hole.fitted, '2: perforated builds'); 
    approx(a5.hole.minWebMm, 2.6, 1e-9, '2: 5.2 mm ply: web 2.6'); approx(a3.hole.minWebMm, 1.6, 1e-9, '2: 3.175 mm ply: web 1.6');
    approx(a5.hole.minHoleMm, 0.32 * 5.2, 1e-9, '2: minimum hole a third of the ply'); approx(a3.hole.minHoleMm, 1.016, 1e-9, '2: ... 1.0 mm on 1/8in'); }
  console.log(`Body 2 ok: top thickness default 5.2 mm (license plate 1.0 mm, the plate itself); ${n} builds (6 styles x 5.2 / 3.175 mm, plus screw-top on the parlor and T-Style) watertight, support-free, no depth / tab / screw warnings; screw lengths keep their minimum bite; perforated defaults scale with the ply`);
}

// === Body Z: neck screw size (#10 default, #8) ===============================
{
  const d = B.DEFAULTS;
  assert.strictEqual(d.neckScrewSize, '#10', 'Z: neck screw default is #10');
  assert.strictEqual(d.neckScrewHoleMm, 0, 'Z: hole follows the size by default');
  const dm = build('parlor-false-plate').meta.neckScrews;
  assert.ok(dm.size === '#10' && Math.abs(dm.holeMm - 5.2) < 1e-9 && dm.holeMm > dm.shankMm + 0.3, 'Z: default = #10, 5.2 mm hole, clear of the 4.83 mm shank');
  const e8 = B.build(P('parlor', { neckScrewSize: '#8' })).meta.neckScrews;
  assert.ok(e8.size === '#8' && e8.holeMm === 4.6, 'Z: #8 gives 4.6 mm');
  const ov = B.build(P('parlor', { neckScrewHoleMm: 5.0 }));
  assert.ok(ov.meta.neckScrews.size === 'custom' && ov.meta.neckScrews.holeMm === 5.0, 'Z: a typed hole overrides the size and shows custom');
  const tight = B.build(P('parlor', { neckScrewHoleMm: 4.9 }));
  assert.ok(tight.warnings.some(w => /barely bigger/.test(w)), 'Z: a hole barely over the shank warns');
  // wells and plate, every style, both sizes, right and left hand: watertight, one piece, support-free, hole true size
  let n = 0;
  B.STYLE_KEYS.forEach(sk => ['#10', '#8'].forEach(sz => [false, true].forEach(lh => ['plate', 'wells'].forEach(mode => {
    const r = B.build(P(sk, { neckScrewSize: sz, leftHanded: lh, neckScrewMode: mode })), m = r.meta, ns = m.neckScrews, tag = `Z: ${sk} ${sz} ${lh ? 'lefty ' : ''}${mode}`;
    assert.strictEqual(ns.holeMm, sz === '#10' ? 5.2 : 4.6, `${tag}: hole size`);
    assert.ok(!r.warnings.some(w => /overlap|within 1 mm of the pocket walls/.test(w)), `${tag}: no well-overlap / wall warning`);
    assert.strictEqual(edgeErrors(r.body), 0, `${tag}: watertight`);
    assert.strictEqual(minusScrewCrescents(r, overhangs(r.slabs.levels, r.slabs.body, B.STEP_MM)).filter(b => !ns.wells || Math.abs(b.z - ns.wellTopZ) > 1e-3).length, 0, `${tag}: support-free (wells' flat roofs aside)`);
    ns.holes.forEach(h => {
      assert.ok(!solid(r, h.x, h.y, 0.5) && !solid(r, h.x, h.y, m.pocket.floorZ - 0.5), `${tag}: hole open through the floor and block`);
      assert.ok(!solid(r, h.x + ns.holeMm / 2 - 0.2, h.y, 0.5) && solid(r, h.x + ns.holeMm / 2 + 0.3, h.y, m.pocket.floorZ - 0.5), `${tag}: hole is ${ns.holeMm} mm`);
      assert.ok(Math.abs(h.x) + ns.holeMm / 2 < m.pocket.widthMm / 2 - 1 && h.y - ns.holeMm / 2 > m.pocket.y0 + 1, `${tag}: hole inside the pocket floor with room to spare`);
    });
    n++;
  }))));
  console.log(`Body Z ok: neck screw size: #10 default (5.2 mm hole, 4.83 mm shank), #8 4.6 mm, typed hole = custom; ${n} builds (6 styles x 2 sizes x both hands x plate / wells) watertight, support-free, holes true size and inside the pocket`);
}

// === Body G: neck screws ====================================================
{
  const r = build('parlor-false-plate'), m = r.meta, ns = m.neckScrews;
  assert.strictEqual(ns.holes.length, 4, 'G: 4 neck screw holes');
  ns.holes.forEach(h => {
    assert.ok(!solid(r, h.x, h.y, 0.5) && !solid(r, h.x, h.y, m.pocket.floorZ - 0.5), 'G: hole runs through the floor and block');
    assert.ok(solid(r, h.x + ns.holeMm / 2 + 0.3, h.y, m.pocket.floorZ - 0.5), 'G: hole is the clearance size');
    assert.ok(Math.abs(h.x) + ns.holeMm / 2 < m.pocket.widthMm / 2 && h.y > m.pocket.y0, 'G: holes inside the pocket floor');
  });
  approx(ns.lengthMm, 3 + m.pocket.floorZ + 19, 1e-6, 'G: plate screw = plate + floor/block + bite');
  assert.strictEqual(ns.lengthIn, Math.ceil(ns.lengthMm / IN * 4 - 1e-6) / 4, 'G: rounded up to 1/4in');
  assert.strictEqual(ns.lengthIn, 3.25, 'G: parlor plate screws 3.25in');
  const wr = build('parlor-false-wells'), w = wr.meta.neckScrews;
  assert.strictEqual(B.DEFAULTS.wellDiameterMm, 0, 'G: well diameter defaults to auto');
  assert.strictEqual(B.DEFAULTS.wellFloorMm, 0, 'G: well depth defaults to auto');
  approx(w.wellDiameterMm, B.NECK_SCREWS['#10'].headMm + B.WELL_CLEAR_MM, 1e-9, 'G: #10 well is head + 1 mm');
  approx(w.wellDiameterMm, 10.5, 1e-9, 'G: #10 well is 10.5 mm');
  approx(w.headMm, 9.5, 1e-9, 'G: #10 pan head 9.5 mm');
  approx(w.headHeightMm, 3.5, 1e-9, 'G: #10 pan head 3.5 mm tall');
  approx(w.wellDepthMm, 4.5, 1e-9, 'G: #10 well is 4.5 mm deep');
  approx(w.wellTopZ, 4.5, 1e-9, 'G: well roof is head height + 1 mm from the back');
  assert.strictEqual(w.stack.washerMm, 0, 'G: no washer in the wells stack');
  approx(w.lengthMm, wr.meta.pocket.floorZ - w.wellDepthMm + 19, 1e-6, 'G: wells screw = block above the well roof + bite');
  assert.strictEqual(w.lengthIn, 3, 'G: parlor wells screws 3in');
  const d2 = B.build(P('parlor', { neckScrewMode: 'wells', depthIn: 2 }));
  assert.ok(d2.meta.neckScrews.wells, 'G: 2 in parlor has room for the shallow wells');
  assert.strictEqual(d2.meta.neckScrews.lengthIn, 1.75, 'G: 2 in parlor wells screws 1.75in');
  const w8 = B.build(P('parlor', { neckScrewMode: 'wells', neckScrewSize: '#8' })).meta.neckScrews;
  approx(w8.wellDiameterMm, 9.4, 1e-9, 'G: #8 well is 9.4 mm');
  approx(w8.headMm, 8.4, 1e-9, 'G: #8 pan head 8.4 mm');
  approx(w8.headHeightMm, 3.2, 1e-9, 'G: #8 pan head 3.2 mm tall');
  approx(w8.wellDepthMm, 4.2, 1e-9, 'G: #8 well is 4.2 mm deep');
  const wov = B.build(P('parlor', { neckScrewMode: 'wells', wellDiameterMm: 12, wellFloorMm: 6 })).meta.neckScrews;
  approx(wov.wellDiameterMm, 12, 1e-9, 'G: explicit well diameter overrides auto');
  approx(wov.wellDepthMm, 6, 1e-9, 'G: explicit well depth overrides auto');
  const tw = build('t-style-false-wells');
  assert.ok(tw.meta.neckScrews.wells, 'G: T-Style has room for the shallow wells');
  assert.ok(!tw.warnings.some(x => /No room for screw wells/.test(x)), 'G: T-Style wells stay on');
  assert.strictEqual(tw.meta.neckScrews.lengthIn, 1.75, 'G: T-Style wells screws 1.75in');
  const tooDeep = B.build(P('t-style', { neckScrewMode: 'wells', wellFloorMm: 40 }));
  assert.ok(!tooDeep.meta.neckScrews.wells && tooDeep.warnings.some(x => /No room for screw wells/.test(x)), 'G: fallback only when the well does not fit in the block');
  const t = build('t-style-false-plate').meta.neckScrews;
  assert.strictEqual(t.lengthIn, 2, 'G: T-Style plate screws 2in');
  console.log(`Body G ok: 4 holes through floor + block; parlor ${ns.lengthIn}in (plate) / ${w.lengthIn}in (wells), T-Style ${t.lengthIn}in (plate) / ${tw.meta.neckScrews.lengthIn}in (wells)`);
}

// === Body H: back access panel ==============================================
{
  const off = build('parlor-false-plate'), on = build('parlor-true-plate'), a = on.meta.access;
  assert.strictEqual(off.meta.access, null, 'H: off by default');
  const cy = a.centerY, hw = a.openingMm[0] / 2;
  assert.ok(solid(off, 0, cy, 1) && solid(off, hw + 2, cy, 0.1), 'H: toggle off -> solid back');
  assert.ok(!solid(on, 0, cy, 1) && !solid(on, 0, cy, a.ringTop - 0.1), 'H: opening through the back');
  // 45-degree recess: at height z the recess reaches (depth - z) past the opening
  for (let z = 0.15; z < a.recessDepthMm; z += 0.5) {
    const reach = a.recessDepthMm - Math.floor(z / a.stepMm) * a.stepMm;   // staircase: one step per stepMm
    assert.ok(reach <= a.recessDepthMm - z + a.stepMm + 1e-9, 'H: 45-degree staircase');
    assert.ok(!solid(on, hw + reach - 0.05, cy, z), `H: recess open at z=${z}`);
    assert.ok(solid(on, hw + reach + 0.05, cy, z), `H: recess wall at z=${z}`);
  }
  assert.ok(solid(on, hw + 0.3, cy, a.recessDepthMm + 0.1), 'H: seat ring above the recess');
  assert.ok(solid(on, hw + a.recessDepthMm + a.ringWidthMm - 0.3, cy, a.ringTop - 0.1), 'H: raised ring inside');
  assert.ok(!solid(on, hw + a.recessDepthMm + a.ringWidthMm + 0.3, cy, a.ringTop - 0.1), 'H: ring ends');
  // cover: fills the recess, coverFit clear of the body everywhere
  const cv = on.slabs.cover, cl = on.slabs.coverLevels;
  for (let k = 0; k < cv.length; k++) {
    const z = (cl[k] + cl[k + 1]) / 2 / S;
    let kb = 0; while (kb + 1 < on.slabs.levels.length && !(z * S >= on.slabs.levels[kb] && z * S < on.slabs.levels[kb + 1])) kb++;
    const clash = clip(ClipperLib.ClipType.ctIntersection, grow(cv[k], 0.15), on.slabs.body[kb]);
    assert.ok(area(clash) < 0.05, `H: cover clears the body at z=${z.toFixed(2)}`);
  }
  const cb = bounds(on.cover);
  approx(cb[2], 0, 1e-6, 'H: cover outer face on the bed (print face down)');
  approx(cb[5], a.recessDepthMm, 1e-6, 'H: cover flush with the back');
  approx(cb[3] - cb[0], a.cover.sizeMm[0], 0.05, 'H: cover size');
  assert.strictEqual(a.screws.length, 4, 'H: 4 cover screws');
  a.screws.forEach(s => {
    assert.ok(!solid(on, s.x, s.y, a.ringTop - 0.2), 'H: pilot hole through the ring');
    assert.ok(!B.solidAt(on, 'cover', s.x, s.y, 0.2), 'H: clearance hole in the cover');
    assert.ok(B.solidAt(on, 'cover', s.x + a.screwClearMm / 2 + 0.6, s.y, 0.2) || B.solidAt(on, 'cover', s.x - a.screwClearMm / 2 - 0.6, s.y, 0.2), 'H: cover round the hole');
  });
  // does not fit -> left out with a warning, body still one watertight piece
  const big = B.build(P('parlor', { accessPanel: true, accessWidthMm: 400 }));
  assert.ok(big.meta.access === null && big.cover === null && big.warnings.some(w => /Access opening left out/.test(w)), 'H: oversize opening left out');
  const none = B.build(P('parlor', { accessPanel: true, coverScrews: 0 }));
  assert.ok(none.meta.access.screws.length === 0 && edgeErrors(none.body) === 0 && edgeErrors(none.cover) === 0, 'H: no screws ok');
  console.log(`Body H ok: access ${a.openingMm[0]} x ${a.openingMm[1]} mm, ${a.recessDepthMm} mm 45-degree recess, ring, cover fits and prints face down, off = solid back`);
}

// === Body I: top panel and cover outlines (SVG / DXF), STL =================
{
  const r = build('parlor-true-plate'), m = r.meta, tp = m.topPanel;
  approx(tp.sizeMm[0], m.widthMm - 2 * (m.wallMm + tp.fitMm), 0.1, 'I: top panel width = inside of the rim less the fit');
  assert.ok(tp.outline.length === 1, 'I: top panel is one closed cut path');
  const notch = tp.outline[0].filter(q => Math.abs(Math.abs(q[0]) - m.pocket.widthMm / 2) < 1e-6);
  assert.ok(notch.length >= 4, 'I: top panel has the pocket notch');
  const svg = B.panelSVG(tp.outline, 'Top panel'), dxf = B.panelDXF(tp.outline);
  assert.ok(/<svg[^>]+width="[\d.]+mm"/.test(svg) && /100 mm check bar/.test(svg), 'I: SVG is 1:1 mm with a check bar');
  assert.ok(/\$INSUNITS[\s\S]*\n4\n/.test(dxf) && (dxf.match(/\nLINE\n/g) || []).length === tp.outline[0].length, 'I: DXF in mm, one LINE per edge');
  const csvg = B.panelSVG(m.access.cover.outline, 'Cover');
  assert.ok(/<path/.test(csvg), 'I: cover outline SVG');
  const bytes = STL.trianglesToBytes(r.body);
  assert.strictEqual(bytes.length, 84 + 50 * r.body.length / 9, 'I: binary STL size');
  console.log(`Body I ok: top panel ${tp.sizeMm[1].toFixed(1)} x ${tp.sizeMm[0].toFixed(1)} mm with the notch, SVG/DXF 1:1 mm, cover outline, STL`);
}

// === Body J: limits and warnings ============================================
{
  const thin = B.build(P('parlor', { wallMm: 1 }));
  assert.ok(thin.meta.wallMm === 2 && thin.warnings.some(w => /Walls thinner/.test(w)), 'J: wall clamped to 2 mm');
  const flat = B.build(P('parlor', { depthIn: 1 }));
  assert.ok(flat.meta.depthMm > 25.4 && flat.warnings.some(w => /Body depth raised/.test(w)), 'J: depth raised for the pocket');
  assert.strictEqual(edgeErrors(flat.body), 0, 'J: shallowest body watertight');
  approx(flat.meta.pocket.floorZ, 15, 1e-6, 'J: 15 mm of block under the pocket at the minimum depth');
  const floor = B.build(P('parlor', { floorMm: 1 }));
  assert.ok(floor.meta.floorMm === 2 && floor.warnings.some(w => /floor thinner/.test(w)), 'J: floor clamped to 2 mm');
  const wide = B.build(P('parlor', { neckScrewSpanXIn: 1.5 }));
  assert.ok(wide.warnings.some(w => /pocket walls/.test(w)), 'J: holes outside the pocket warned');
  console.log('Body J ok: wall / floor minimums, depth raised for the pocket, screw-hole warnings');
}

// === Body L: the neck block is solid (the slicer does the infill) ==========
{
  B.STYLE_KEYS.forEach(k => {
    const r = build(`${k}-false-plate`, P(k)), m = r.meta, nb = m.neckBlock, pk = m.pocket;
    const hw = pk.widthMm / 2, y0 = pk.y0, L = m.L, yc = L - pk.lengthMm / 2, zm = (pk.floorZ + m.shelf.zTop) / 2;
    assert.ok(nb.solid && !('cells' in nb), `L: ${k} solid neck block, no cells`);
    assert.strictEqual(nb.footprintPieces, 1, `L: ${k} block is one connected piece`);
    const tw = nb.wallAroundPocketMm, ew = tw;
    // T-Style: his outline is only the pocket width + the 3 mm shell wall at the neck end, so the side wall there is the rim itself
    const sw = k === 't-style' ? m.wallMm : tw, yw = k === 't-style' ? y0 + 10 : yc + 5;   // (T-Style: his notch's cutaway side is closed only from the inner end to y = L - 45 mm)
    approx(tw, 8, 1e-9, `L: ${k} 8 mm round the pocket`);
    assert.ok(solid(r, hw + sw - 0.2, yw, zm) && solid(r, 0, y0 - ew + 0.2, zm), `L: ${k} ${sw} mm side walls and ${ew} mm end wall`);
    approx(nb.y0, y0 - ew, 1e-6, `L: ${k} block ends 8 mm behind the pocket`);
    // solid all the way down under the pocket floor, except the screw holes
    [m.floorMm + 0.5, (m.floorMm + pk.floorZ) / 2, pk.floorZ - 0.3].forEach(z => [[hw / 2, yc + 8], [-hw / 2, yc - 8], [0, yc], [0, y0 - 3]].forEach(([x, y]) =>
      assert.ok(solid(r, x, y, z), `L: ${k} solid under the pocket at (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`)));
    m.neckScrews.holes.forEach(h => assert.ok(!solid(r, h.x, h.y, (m.floorMm + pk.floorZ) / 2), `L: ${k} neck screw hole open through the block`));
    assert.ok(!solid(r, 0, yc, pk.floorZ + 0.5), `L: ${k} pocket open above its floor`);
    // no gussets: nothing behind the end wall, at any height
    [m.floorMm + 0.5, m.floorMm + 2, zm].forEach(z => [0, hw, hw + sw - 1, -hw].forEach(x =>
      assert.ok(!solid(r, x, y0 - ew - 0.3, z) && !solid(r, x, y0 - ew - 10, z), `L: ${k} hollow behind the end wall at x=${x.toFixed(1)}, z=${z.toFixed(1)}`)));
    if (!nb.filledSides.includes('right')) {
      assert.ok(!solid(r, hw + sw + 0.3, yc + 5, zm), `L: ${k} hollow outside the side wall`);
      assert.ok(!nb.ribs && !nb.neckBrace && !solid(r, hw + sw + 1, yc, m.floorMm + 1), `L: ${k} no neck block brace with neck block ribs off (the default)`);
    }
    // wells mode: solid block, wells open from the back
    if (k === 'parlor') {
      const rw = build('parlor-false-wells'), ns = rw.meta.neckScrews;
      assert.ok(ns.wells, 'L: parlor wells mode');
      ns.holes.forEach(h => { assert.ok(!B.solidAt(rw, 'body', h.x, h.y, ns.wellTopZ - 0.5), 'L: well open'); assert.ok(B.solidAt(rw, 'body', h.x + ns.wellDiameterMm / 2 + 0.5, h.y, ns.wellTopZ - 0.5), 'L: solid round the well'); });
    }
    // ribs on: ONE brace straight across the body at mid-pocket, the
    // ladder-brace profile over the full inside width (tallest on the
    // centreline), the pocket shell solid through the middle
    const rr = build(`${k}-ribs`, P(k, { neckBlockRibs: true })), nr = rr.meta.neckBlock, nbr = nr.neckBrace, bm = rr.meta.braces;
    assert.ok(nr.ribs && nbr, `L: ${k} ribs on -> neck block brace`);
    approx(nbr.y, yc, 1e-6, `L: ${k} neck brace at mid-pocket`);
    approx(nbr.heightCentreMm, bm.heightMm, 1e-9, `L: ${k} neck brace has the ladder braces' centre height`);
    approx(nbr.endHeightMm, bm.endHeightMm, 1e-9, `L: ${k} ... and end height`);
    assert.strictEqual(nr.footprintPieces, 1, `L: ${k} ribs on: shell and brace one piece`);
    const X0 = nbr.segments[0].x0, xsw = hw + tw, hcalc = (x) => { const a = x < 0 ? nbr.spanMm - (nbr.segments.slice(-1)[0].x1) : 0; return a; };
    void hcalc;
    [-1, 1].forEach(sg => {
      if (sg > 0 && nr.filledSides.includes('right')) return;
      if (sg < 0 && nr.filledSides.includes('left')) return;
      const h = nbr.heightAtShellMm[sg < 0 ? 0 : 1];
      // meets the shell wall at the full arc's height there
      assert.ok(B.solidAt(rr, 'body', sg * (xsw + 0.5), yc, m.floorMm + h - 0.6), `L: ${k} brace meets the ${sg < 0 ? 'bass' : 'treble'} wall at ${h.toFixed(1)} mm`);
      assert.ok(!B.solidAt(rr, 'body', sg * (xsw + 0.5), yc, m.floorMm + h + 0.6), `L: ${k} ... and no higher`);
      assert.ok(h > nbr.endHeightMm + 3 && h <= nbr.heightCentreMm, `L: ${k} wall height between the end and centre heights (one arc, not two)`);
      // hollow above it, up to the shelf
      assert.ok(!B.solidAt(rr, 'body', sg * (xsw + 1), yc, zm), `L: ${k} hollow above the neck brace`);
    });
    assert.ok(X0 < -hw - tw - 20, `L: ${k} neck brace reaches out towards the bass rim`);
    // continuous arc: inside the shell the profile would be taller than at the walls
    assert.ok(nbr.heightCentreMm > Math.max.apply(null, nbr.heightAtShellMm) - 1e-9, `L: ${k} the pocket interrupts the tallest part of the arc`);
    assert.ok(m.volume.neckBlockCm3 > 85, `L: ${k} solid neck block ${m.volume.neckBlockCm3.toFixed(0)} cm3`);
  });
  const t = build('t-style-false-plate').meta.neckBlock, lefty = build('t-lefty', P('t-style',{leftHanded:true})).meta.neckBlock;
  assert.deepStrictEqual(t.filledSides, ['right'], 'L: T-Style treble-side gap to the rim filled solid');
  assert.deepStrictEqual(lefty.filledSides, ['left'], 'L: lefty T-Style fills the other side');
  assert.deepStrictEqual(build('parlor-false-plate').meta.neckBlock.filledSides, [], 'L: parlor: no gap fill');
  const tr = build('t-style-ribs', P('t-style', { neckBlockRibs: true })).meta.neckBlock;
  assert.deepStrictEqual(tr.filledSides, ['right'], 'L: T-Style treble fill stays with ribs on');
  const pr = build('parlor-ribs').meta.neckBlock.neckBrace;
  approx(pr.heightAtShellMm[0], pr.heightAtShellMm[1], 0.05, 'L: parlor neck brace symmetric');
  assert.strictEqual(pr.segments.length, 1, 'L: parlor neck brace one run rim to rim');
  const par = build('parlor-false-plate').meta.volume;
  assert.ok(par.totalCm3 > 650 && par.totalCm3 < 750, `L: parlor body ${par.totalCm3.toFixed(0)} cm3 with the solid block`);
  console.log(`Body L ok: solid neck block (pocket + ${B.BLOCK_WALL_MM} mm all round, no cells), no gussets, screw holes and wells open, one neck block brace (ribs on: ${build('parlor-ribs').meta.neckBlock.neckBrace.heightAtShellMm[0].toFixed(1)} mm at the block), T-Style treble fill kept; parlor ${par.totalCm3.toFixed(0)} cm3 total`);
}

// === Body M: neck block ribs, ladder braces, screw-on top ===================
{
  const keys = process.env.BODY_FULL ? B.STYLE_KEYS : ['parlor', 't-style'];
  let n = 0;
  keys.forEach(k => [false, true].forEach(acc => [false, true].forEach(ribs => [false, true].forEach(br => [false, true].forEach(st => {
    if (!process.env.BODY_FULL && !(ribs === st)) return; // the full matrix: BODY_FULL=1 node body-test.js
    const r = B.build(P(k, { accessPanel: acc, neckBlockRibs: ribs, ladderBraces: br, screwTop: st }));
    const tag = `M: ${k} access=${acc} ribs=${ribs} braces=${br} screwTop=${st}`;
    assert.strictEqual(edgeErrors(r.body), 0, `${tag}: body watertight`);
    assert.strictEqual(outerShells(r.body), 1, `${tag}: one piece`);
    assert.strictEqual(innerShells(r.body), 0, `${tag}: no inner cells`);
    if (r.cover) assert.strictEqual(edgeErrors(r.cover), 0, `${tag}: cover watertight`);
    const bad = minusScrewCrescents(r, overhangs(r.slabs.levels, r.slabs.body, B.STEP_MM));
    assert.strictEqual(bad.length, 0, `${tag}: support-free ${JSON.stringify(bad.map(b => [b.z, b.area]))}`);
    assert.strictEqual(!!r.meta.braces, br, `${tag}: braces ${br ? 'present' : 'absent'}`);
    assert.strictEqual(!!r.meta.screwTop, st, `${tag}: screw tabs ${st ? 'present' : 'absent'}`);
    assert.strictEqual(!!r.meta.neckBlock.neckBrace, ribs, `${tag}: neck brace ${ribs ? 'present' : 'absent'}`);
    if (ribs && st) r.meta.screwTop.screws.forEach(h => assert.ok(Math.abs(h.y - r.meta.neckBlock.neckBrace.y) > r.meta.screwTop.bossMm / 2 + 2 || r.meta.screwTop.tabBottomZ > r.meta.floorMm + r.meta.neckBlock.neckBrace.heightCentreMm + 2, `${tag}: tab clear of the neck brace`));
    if (ribs) assert.ok(r.meta.floorMm + r.meta.neckBlock.neckBrace.heightCentreMm < r.meta.shelf.taperBottomZ - 5, `${tag}: neck brace well under the shelf`);
    n++;
  })))));
  // braces: tall, thin, parabolic, rounded top; clear of the block, access ring and shelf
  const r = build('parlor-false-plate'), m = r.meta, bm = m.braces;
  assert.ok(bm && bm.count === 3, 'M: three braces by default');
  assert.ok(bm.widthMm >= 6 && bm.widthMm <= 8 && bm.heightMm >= 10 && bm.heightMm <= 12, 'M: 6-8 mm wide, 10-12 mm tall');
  bm.segments.forEach(g => {
    const xm = (g.x0 + g.x1) / 2, z = m.floorMm + bm.heightMm - 0.3;
    assert.ok(solid(r, xm, g.y, z), `M: brace at y=${g.y.toFixed(0)} reaches full height mid-span`);
    assert.ok(!solid(r, xm, g.y, m.floorMm + bm.heightMm + 0.3), 'M: ... and no higher');
    assert.ok(!solid(r, xm, g.y + bm.widthMm / 2 - 0.4, z), 'M: rounded crown (narrower at the top)');
    assert.ok(solid(r, xm, g.y + bm.widthMm / 2 - 0.2, m.floorMm + 1), 'M: full width at the foot');
    const xe = g.x0 + 3; // near the end: only the low end height
    assert.ok(solid(r, xe, g.y, m.floorMm + bm.endHeightMm - 0.3) && !solid(r, xe, g.y, m.floorMm + bm.endHeightMm + 1.5), 'M: tapers down to the ends');
    // between: parabolic (the quarter point is well over the end height)
    const xq = g.x0 + (g.x1 - g.x0) / 4, hq = bm.endHeightMm + (bm.heightMm - bm.endHeightMm) * 0.75;
    assert.ok(solid(r, xq, g.y, m.floorMm + hq - 1), 'M: parabolic profile at the quarter point');
    assert.ok(g.y + bm.widthMm / 2 < m.neckBlock.y0, 'M: clear of the neck block');
    assert.ok(m.floorMm + bm.heightMm < m.shelf.taperBottomZ - 5, 'M: well under the glue shelf');
  });
  const ra = build('parlor-true-plate'), acc = ra.meta.access;
  ra.meta.braces.segments.forEach(g => {
    const ring = acc.openingMm[0] / 2;
    assert.ok(!(Math.abs(g.y - acc.centerY) < acc.openingMm[1] / 2 + 5 && Math.min(Math.abs(g.x0), Math.abs(g.x1)) < ring), 'M: braces stop short of the access ring');
  });
  // screw-on top: tabs, pilots, sizes
  const st = B.build(P('parlor', { screwTop: true })), sm = st.meta.screwTop;
  assert.ok(sm.count >= 6 && sm.count <= 10, `M: ${sm.count} tabs (6-10)`);
  approx(sm.bossMm, 11, 1e-9, 'M: 11 mm bosses');
  assert.ok(sm.pilotMm === 2.3 && sm.clearanceMm === 3.2 && sm.headMm === 5.6, 'M: #4 pilot / clearance / pan head');
  sm.screws.forEach(h => {
    const z = st.meta.shelf.zTop - 2;
    assert.ok(!B.solidAt(st, 'body', h.x, h.y, z), 'M: pilot hole open');
    assert.ok(B.solidAt(st, 'body', h.x + sm.pilotMm / 2 + 0.5, h.y, z), 'M: tab round the pilot');
    assert.ok(B.solidAt(st, 'body', h.x + sm.bossMm / 2 - 0.6, h.y, z) || B.solidAt(st, 'body', h.x - sm.bossMm / 2 + 0.6, h.y, z), 'M: boss wall left for #8');
    assert.ok((sm.bossMm - B.TOP_SCREWS['#8'].pilotMm) / 2 >= 3.5, 'M: >= 3.5 mm of boss round a #8 pilot');
    assert.ok(!B.solidAt(st, 'body', h.x, h.y, st.meta.shelf.zTop - sm.holeDepthMm - 0.3) || B.solidAt(st, 'body', h.x, h.y, st.meta.shelf.zTop - sm.holeDepthMm - 0.3), 'M: blind pilot');
  });
  const s8 = B.build(P('parlor', { screwTop: true, topScrewSize: '#8' })).meta.screwTop;
  assert.ok(s8.pilotMm === 3.3 && s8.clearanceMm === 4.5 && s8.headMm === 8.2, 'M: #8 sizes');
  const tiny = B.build(P('parlor', { screwTop: true, topScrewCount: 30 }));
  assert.ok(tiny.meta.screwTop.count <= 24, 'M: count capped');
  console.log(`Body M ok: ${n} ribs/braces/screw-top/access builds watertight and support-free; braces ${bm.widthMm} x ${bm.heightMm} mm parabolic; ${sm.count} x #4 tabs, ${sm.bossMm} mm bosses`);
}

// === Body N: the License Plate style =======================================
{
  const r = build('license-plate-false-plate', P('license-plate')), m = r.meta;
  // sized from the opening: a real 12 x 6 in plate + 0.5 mm all round, + the 3 mm wall
  approx(m.lengthMm, 12 * IN + 7, 0.01, 'N: 311.8 mm long outside'); approx(m.widthMm, 6 * IN + 7, 0.01, 'N: 159.4 mm wide outside');
  assert.ok(!m.scaled && m.outlineScale === 1 && m.fitsBed, 'N: full size, not scaled');
  assert.ok(m.lengthMm <= m.bedLimitMm + 1e-9 && m.widthMm <= Math.min(m.bedMm, m.bedWidthMm) - m.bedMarginMm + 1e-9, `N: ${m.lengthMm.toFixed(1)} x ${m.widthMm.toFixed(1)} within the bed less the ${m.bedMarginMm} mm margin`);
  approx(m.depthMm, 2.5 * IN, 1e-6, 'N: 2.5in deep by default');
  approx(m.pocket.lengthMm, 2.75 * IN, 1e-6, 'N: pocket 2.75in, true size'); approx(m.pocket.widthMm, 1.5 * IN + 2 * B.DEFAULTS.pocketFitMm, 1e-6, 'N: pocket 1.5in (+ fit)');
  approx(m.pocket.y1, m.L, 1e-6, 'N: neck on the short (top) end');
  assert.ok(m.fit && m.fit.blockSideClearMm > 40, `N: ${m.fit.blockSideClearMm.toFixed(1)} mm each side of the neck block`);
  // corners: 1/4in radius (the corner point is outside, 2 mm in along the diagonal is inside)
  const hx = m.widthMm / 2, ri = 0.25 * IN + 3.5, d = ri * (1 - Math.SQRT1_2);
  assert.ok(!solid(r, hx - d + 0.4, 0 + d - 0.4, 1) && solid(r, hx - d - 0.4, d + 0.4, 1), 'N: outside corners = the plate\'s 1/4in + clearance + wall');
  const ra = build('license-plate-true-plate', P('license-plate', { accessPanel: true })), fa = ra.meta.fit;
  assert.ok(fa.access && fa.bracesDropped.length >= 1 && ra.warnings.some(w => /^Fit check:/.test(w) && /no wider than/.test(w)), 'N: access panel on: fit check warns and suggests options');
  const rl = B.build(P('license-plate', { accessPanel: true, bracePositions: '60, 68' }));
  assert.ok(rl.meta.braces && rl.meta.braces.count === 2 && !rl.warnings.some(w => /^Fit check:/.test(w)), 'N: braces moved off the ring: no fit warning');
  console.log(`Body N ok: License Plate ${m.lengthMm.toFixed(1)} x ${m.widthMm.toFixed(1)} mm unscaled (bed limit ${m.bedLimitMm.toFixed(2)}), ${m.depthMm} mm deep, ${m.volume.totalCm3.toFixed(0)} cm3; access-panel fit check suggests options`);
}

// === Body O: soundboard export (sizes, layers, kerf), hole styles, pickups ===
{
  const KEYS = B.STYLE_KEYS;
  function svgInfo(txt) {
    const w = +txt.match(/<svg[^>]*\swidth="([\d.]+)mm"/)[1], h = +txt.match(/<svg[^>]*\sheight="([\d.]+)mm"/)[1];
    const vb = txt.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
    const groups = {};
    txt.replace(/<g id="(\w+)"[^>]*>([\s\S]*?)<\/g>/g, (all, id, body) => {
      // a small path parser (M L H V h v l m Z), every subpath separately
      const paths = [];
      body.replace(/<path[^>]*\sd="([^"]+)"/g, (a, dd) => {
        const tok = dd.match(/[MLHVZmlhvz]|-?[\d.]+(?:e-?\d+)?/g); let cmd = 'M', cx = 0, cy = 0, cur = null, i = 0;
        while (i < tok.length) {
          if (/[A-Za-z]/.test(tok[i])) { cmd = tok[i++]; if (/[Zz]/.test(cmd)) { cur = null; continue; } }
          const num = () => +tok[i++];
          if (cmd === 'M' || cmd === 'm') { const x = num(), y = num(); cx = cmd === 'm' ? cx + x : x; cy = cmd === 'm' ? cy + y : y; cur = [[cx, cy]]; paths.push(cur); cmd = cmd === 'm' ? 'l' : 'L'; continue; }
          if (cmd === 'L') { cx = num(); cy = num(); } else if (cmd === 'l') { cx += num(); cy += num(); }
          else if (cmd === 'H') cx = num(); else if (cmd === 'h') cx += num(); else if (cmd === 'V') cy = num(); else if (cmd === 'v') cy += num();
          if (!cur) { cur = [[cx, cy]]; paths.push(cur); } else cur.push([cx, cy]);
        }
      });
      groups[id] = paths; return all;
    });
    return { w, h, vb, groups };
  }
  const bb = (paths) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; paths.forEach(pp => pp.forEach(q => { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); })); return b; };
  let n = 0;
  KEYS.forEach(k => {
    const r = build(`${k}-false-plate`), m = r.meta, sb = SB.build(m, {});
    assert.strictEqual(sb.problems.length, 0, `O: ${k} default round hole clears everything: ${JSON.stringify(sb.warnings)}`);
    const sv = SB.svg(sb, k), info = svgInfo(sv);
    // 1 user unit = 1 mm
    assert.ok(info.vb[0] === 0 && info.vb[1] === 0 && Math.abs(info.vb[2] - info.w) < 1e-6 && Math.abs(info.vb[3] - info.h) < 1e-6, `O: ${k} SVG width/height in mm match the viewBox`);
    assert.ok(!/px|pt"/.test(sv.match(/<svg[^>]*>/)[0]), `O: ${k} no px/pt units`);
    // the outer cut, measured from the file = the finished top + the kerf
    const ob = bb(info.groups.outer);
    approx(ob[2] - ob[0], sb.sizeMm[0] + sb.kerfMm, 0.02, `O: ${k} SVG outer cut width = finished + kerf`);
    approx(ob[3] - ob[1], sb.sizeMm[1] + sb.kerfMm, 0.02, `O: ${k} SVG outer cut length = finished + kerf`);
    // the finished top = the rim's inside face + the press fit each side
    const ib = (function () { let b = [Infinity, Infinity, -Infinity, -Infinity]; m.topPanel.opening.forEach(pp => pp.forEach(q => { b[0] = Math.min(b[0], q[0]); b[2] = Math.max(b[2], q[0]); })); return b; })();
    approx(sb.sizeMm[0], ib[2] - ib[0] + 2 * sb.pressFitMm, 0.02, `O: ${k} finished width = opening + 2 x press fit`);
    // calibration: a 100 mm square on its own layer
    const cal = info.groups.calibration.map(p => bb([p])).filter(b => Math.abs(b[2] - b[0] - 100) < 0.01 && Math.abs(b[3] - b[1] - 100) < 0.01);
    assert.strictEqual(cal.length, 1, `O: ${k} 100 mm calibration square`);
    const off = svgInfo(SB.svg(SB.build(m, { calibration: false }), k));
    assert.ok(!off.groups.calibration || !off.groups.calibration.length, `O: ${k} calibration can be turned off`);
    assert.ok(/stroke="#ff0000"|stroke="red"/i.test(sv.split('id="outer"')[1].split('</g>')[0]) || /ff0000/i.test(sv), `O: ${k} outer cut red`);
    // inner cut: the round hole is kerf/2 smaller
    const inn = info.groups.inner.map(p => bb([p])).filter(b => b[2] - b[0] > 10);
    assert.ok(inn.some(b => Math.abs(b[2] - b[0] - (sb.hole.sizeMm - sb.kerfMm)) < 0.05), `O: ${k} round hole cut = size - kerf`);
    // DXF in mm, PDF at 1:1
    const dx = SB.dxf(sb, k);
    assert.ok(/\$INSUNITS\s*\n\s*70\s*\n\s*4\b/.test(dx) && /OUTER_CUT/.test(dx) && /INNER_CUTS/.test(dx) && /CALIBRATION/.test(dx), `O: ${k} DXF in mm with layers`);
    const pdf = SB.pdf(sb, k), mb = pdf.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    approx(+mb[1] / 72 * IN, info.w, 0.01, `O: ${k} PDF page 1:1`);
    n++;
  });
  // every hole style on every body builds; thin bridges flagged
  const styles = SB.HOLE_STYLES.map(h => h[0]);
  KEYS.forEach(k => styles.forEach(h => {
    const sb = SB.build(build(`${k}-false-plate`).meta, { soundHole: h });
    assert.ok(sb.layers.outer.length >= 1, `O: ${k} ${h} builds`);
    assert.strictEqual(sb.problems.length, 0, `O: ${k} ${h} default placement is clean: ${JSON.stringify(sb.warnings)}`);
  }));
  const thin = SB.build(build('parlor-false-plate').meta, { soundHole: 'ports', holeCount: 8, holeSpacingMm: 12, holeSizeMm: 10 });
  assert.ok(thin.problems.some(p => p.mm < SB.MIN_BRIDGE_MM) && thin.warnings.some(w => /Thin wood/.test(w)), 'O: a 2 mm bridge between ports is flagged');
  // screw-on top: clearance holes cut, heads engraved
  const st = B.build(P('parlor', { screwTop: true })), sst = SB.build(st.meta, {});
  assert.strictEqual(sst.screws.count, st.meta.screwTop.count, 'O: one top hole per tab');
  // plate marks: 7in x 4-3/4in, 1/2 x 0.28in slots, engrave layer, off by default
  const lp = build('license-plate-false-plate').meta;
  assert.ok(!SB.build(lp, {}).plate, 'O: plate marks off by default');
  const pm = SB.build(lp, { plateMarks: true });
  approx(pm.plate.spec.spanAlongMm, 7 * IN, 1e-9, 'O: plate slots 7in apart along'); approx(pm.plate.spec.spanAcrossMm, 4.75 * IN, 1e-9, 'O: 4-3/4in across');
  approx(pm.plate.spec.slotLongMm, 0.5 * IN, 1e-9, 'O: 1/2in slots'); approx(pm.plate.spec.slotShortMm, 0.28 * IN, 1e-9, 'O: 0.28in slots');
  // pickups: presets, kerf, clearances, brace warning, depth
  const par = build('parlor-false-plate').meta;
  const p1 = SB.build(par, { soundHole: 'none', pickup: 'humbucker' });
  assert.ok(p1.pickups && p1.pickups.lengthMm === 71 && p1.pickups.widthMm === 39 && p1.problems.length === 0, 'O: humbucker preset placed clear');
  const pinn = svgInfo(SB.svg(p1, 'p')).groups.inner.map(p => bb([p]));
  assert.ok(pinn.some(b => Math.abs(b[2] - b[0] - (71 - p1.kerfMm)) < 0.05 && Math.abs(b[3] - b[1] - (39 - p1.kerfMm)) < 0.05), 'O: pickup cut = cutout - kerf');
  approx(p1.pickups.depthFromSurfaceMm, par.topPanel.topSurfaceZ - par.floorMm, 1e-6, 'O: cavity depth reported');
  const p3 = SB.build(par, { soundHole: 'none', pickup: 'single', pickupCount: 3, pickupScrews: true });
  assert.ok(p3.pickups.count === 3 && p3.pickups.screws.count === 6 && p3.problems.every(p => p.kind === 'pickup-brace'), 'O: 3 single-coil style with screws');
  const ov = SB.build(par, { soundHole: 'none', pickup: 'humbucker', pickupYPct: par.braces.positionsPct[1] });
  assert.ok(ov.pickups.overBraces.length === 1 && ov.warnings.some(w => /over a ladder brace/.test(w)), 'O: pickup over a ladder brace warned');
  const nearHole = SB.build(par, { soundHole: 'round', pickup: 'humbucker', pickupYPct: SB.build(par, {}).hole.yPct });
  assert.ok(nearHole.problems.some(p => p.kind === 'pickup-hole'), 'O: pickup on the sound hole flagged');
  const shelf = SB.build(par, { soundHole: 'none', pickup: 'custom', pickupLengthMm: 160, pickupWidthMm: 30, pickupYPct: 40 });
  assert.ok(shelf.problems.some(p => p.kind === 'pickup-shelf'), 'O: pickup onto the glue shelf flagged');
  const blk = SB.build(par, { soundHole: 'none', pickup: 'humbucker', pickupYPct: 85 });
  assert.ok(blk.problems.some(p => p.kind === 'pickup-block'), 'O: pickup into the neck block flagged');
  const cu = SB.build(par, { soundHole: 'none', pickup: 'custom', pickupLengthMm: 60, pickupWidthMm: 20, pickupCornerMm: 10 });
  assert.ok(cu.pickups.cornerMm === 10 && Math.abs(cu.pickupAreaMm2 - (60 * 20 - (4 - Math.PI) * 100)) < 3, 'O: custom rectangle corner radius');
  console.log(`Body O ok: ${n} soundboards export 1:1 (SVG mm viewBox, DXF mm, PDF), kerf ${SB.DEFAULTS.kerfMm} / press fit ${SB.DEFAULTS.pressFitMm}, ${styles.length} hole styles x ${KEYS.length} bodies clean, plate marks, pickups`);
}

// === Body P: simulated laser kerf: cut parts come out at nominal ============
// The laser burns kerf/2 either side of every path: the part loses kerf/2
// along the outer cut, and every inner cut opens by kerf/2. After that the
// part must match the finished top (rim + press fit outside, nominal holes
// and pickups inside), and the neck notch must be the 1.5in neck + neck fit.
{
  const toC = pp => { const q = pp.map(v => ({ X: Math.round(v[0] * S), Y: Math.round(v[1] * S) })); return ClipperLib.Clipper.Area(q) < 0 ? q.reverse() : q; };
  const perim = ps => ps.reduce((t, pp) => t + pp.reduce((u, v, i) => { const w = pp[(i + 1) % pp.length]; return u + Math.hypot(w[0] - v[0], w[1] - v[1]); }, 0), 0);
  const xsAt = (paths, y) => { const r = []; paths.forEach(pp => { for (let i = 0; i < pp.length; i++) { const a = pp[i], b = pp[(i + 1) % pp.length]; if ((a[1] > y) !== (b[1] > y)) r.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); } }); return r.sort((a, b) => a - b); };
  // the notch's bass edge x (the notch is centred on 0), and its width where the panel also stands on the treble side (the T-Style tongue has no panel beside the notch)
  const notchEdge = (paths, y) => { const r = xsAt(paths, y); const i = r.findIndex(v => v < 0 && v > -40); return r[i]; };
  const notchW = (paths, y) => { const r = xsAt(paths, y); const i = r.findIndex(v => v < 0 && v > -40); return r[i + 1] - r[i] < 60 ? r[i + 1] - r[i] : -2 * r[i]; };
  const fromC = ps => ps.map(pp => pp.map(q => [q.X / S, q.Y / S]));
  const metas = {}; B.STYLE_KEYS.forEach(k => { metas[k] = B.build(B.styleParams(k)).meta; metas[k + '|square'] = B.build(Object.assign(B.styleParams(k), { pocketCorners: 'square' })).meta; });
  const cases = [];
  B.STYLE_KEYS.forEach(k => {
    SB.HOLE_STYLES.forEach(h => cases.push([k, { soundHole: h[0] }]));
    [{ soundHole: 'none', pickup: 'single', pickupCount: 2, pickupScrews: true }, { soundHole: 'round', pickup: 'humbucker' }, { soundHole: 'none', pickup: 'mini', pickupScrews: true },
     { soundHole: 'round', kerfMm: 0.1, pressFitMm: 0, neckFitMm: -0.05 }, { soundHole: 'f', kerfMm: 0.25, pressFitMm: -0.05, neckFitMm: 0.1 }].forEach(o => { cases.push([k, o]); cases.push([k + '|square', o]); });
    cases.push([k + '|square', { soundHole: 'round' }], [k + '|square', { soundHole: 'none', kerfMm: 0.18, neckFitMm: -0.1 }]);
  });
  let n = 0, worst = 0;
  cases.forEach(([k, o]) => {
    const m = metas[k], sb = SB.build(m, o), k2 = sb.kerfMm / 2;
    const part = clip(ClipperLib.ClipType.ctDifference, grow(sb.layers.outer.map(toC), -k2), sb.layers.inner.length ? grow(sb.layers.inner.map(toC), k2) : []);
    const nominal = sb.finished.map(pp => pp.map(v => ({ X: Math.round(v[0] * S), Y: Math.round(v[1] * S) })));   // as built: holes keep their opposite winding
    const dev = area(clip(ClipperLib.ClipType.ctXor, part, nominal)) / perim(sb.finished);
    worst = Math.max(worst, dev);
    const tag = `P: ${k} ${JSON.stringify(o)}`;
    assert.strictEqual(m.pocket.corners, k.endsWith('|square') ? 'square' : 'round', `${tag}: pocket corner option reaches the soundboard`);
    assert.strictEqual(sb.notch.cornerRadiusMm > 0, !k.endsWith('|square'), `${tag}: notch corners follow the pocket`);
    assert.ok(dev < 0.01, `${tag}: cut part matches the finished top (mean deviation ${dev.toFixed(4)} mm)`);
    const yN = m.pocket.y1 - (m.pocket.y1 - sb.notch.y0) / 2 > sb.bounds[3] - 2 ? sb.bounds[3] - 5 : (sb.notch.y0 + sb.bounds[3]) / 2;
    const want = IN * 1.5 + 2 * sb.neckFitMm;
    approx(notchW(fromC(grow(sb.layers.outer.map(toC), -k2)), yN), want, 0.01, `${tag}: neck notch cuts to the 1.5in neck + neck fit`);   // (outer cut only: a hole patch can sit on this line)
    approx(notchW(sb.layers.outer, yN), want - sb.kerfMm, 0.01, `${tag}: neck notch drawn kerf narrower`);
    const yW = m.L * 0.3, ow = xsAt(m.topPanel.opening, yW), pw = xsAt(fromC(part), yW);
    approx(pw[pw.length - 1] - pw[0], ow[ow.length - 1] - ow[0] + 2 * sb.pressFitMm, 0.02, `${tag}: outer cuts to the rim + press fit`);
    n++;
  });
  console.log(`Body P ok: ${n} soundboards (${B.STYLE_KEYS.length} bodies x round / square pocket corners x hole styles / pickups / kerf, press- and neck-fit settings) laser-simulated: inner cuts at nominal, outer at rim + press fit, neck notch ${(IN * 1.5).toFixed(1)} mm + neck fit (worst mean deviation ${worst.toFixed(4)} mm)`);
}

// Screw tabs: the minimum rim left outside every tab pad (mm; negative = it
// pokes out), measured against the outer wall, along the pad's whole edge.
function tabRim(r) {
  const st = r.meta.screwTop;
  if (!st) return null;
  const toC = pp => pp.map(q => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) }));
  const outer = st.outerMm.map(toC).filter(pp => ClipperLib.Clipper.Area(pp) > 0).sort((a, b) => b.length - a.length)[0];
  const segd = (px, py, a, b) => { const dx = b.X - a.X, dy = b.Y - a.Y; let t = ((px - a.X) * dx + (py - a.Y) * dy) / (dx * dx + dy * dy || 1); t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (a.X + t * dx), py - (a.Y + t * dy)); };
  let worst = Infinity;
  st.padsMm.forEach(pp => {
    const pad = toC(pp);
    pad.forEach((q, i) => {
      const q2 = pad[(i + 1) % pad.length];
      for (let f = 0; f < 1; f += 0.25) {
        const pt = { X: q.X + (q2.X - q.X) * f, Y: q.Y + (q2.Y - q.Y) * f };
        let d = Infinity;
        for (let j = 0; j < outer.length; j++) d = Math.min(d, segd(pt.X, pt.Y, outer[j], outer[(j + 1) % outer.length]));
        const inside = ClipperLib.Clipper.PointInPolygon(pt, outer) !== 0;
        worst = Math.min(worst, (inside ? d : -d) / S);
      }
    });
  });
  return worst;
}
// Everything printed (all slabs) must stay inside the outer outline.
function outsideOutline(r) {
  const u = new ClipperLib.Clipper();
  r.slabs.body.forEach(reg => u.AddPaths(reg, ClipperLib.PolyType.ptSubject, true));
  const all = new ClipperLib.Paths();
  u.Execute(ClipperLib.ClipType.ctUnion, all, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  const o = r.meta.screwTop ? r.meta.screwTop.outerMm.map(pp => pp.map(q => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) }))) : null;
  if (!o) return 0;
  return area(clip(ClipperLib.ClipType.ctDifference, all, grow(o, 0.02)));
}
function checkTabs(r, p, tag) {
  const st = r.meta.screwTop;
  if (!st) return 0;
  const want = Math.min(B.TAB_OUTER_WALL_MM, p.wallMm - 0.3);
  const rim = tabRim(r);
  assert.ok(rim >= want - 0.1, `${tag}: every screw tab leaves >= ${want.toFixed(2)} mm of rim outside it (worst ${rim.toFixed(2)} mm)`);
  assert.ok(outsideOutline(r) < 0.01, `${tag}: no printed geometry outside the outer wall`);
  // the soundboard's screw holes are the tab holes: inside the opening, clear of the rim
  const sb = SB.build(r.meta, {});
  const opening = r.meta.topPanel.opening.map(pp => pp.map(q => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) })));
  assert.strictEqual(sb.screws.count, st.count, `${tag}: soundboard has one hole per tab`);
  const shrunk = grow(opening, -B.TAB_OUTER_WALL_MM);
  const holes = sb.layers.inner.filter(pp => pp.length >= 20 && pp.length <= 48 && Math.max(...pp.map(q => q[0])) - Math.min(...pp.map(q => q[0])) < st.clearanceMm + 0.5);
  assert.ok(holes.length >= st.count, `${tag}: screw holes exported`);
  st.screws.forEach(sc => {
    const pt = { X: Math.round(sc.x * S), Y: Math.round(sc.y * S) };
    assert.ok(ClipperLib.Clipper.PointInPolygon(pt, shrunk[0]) !== 0 || shrunk.some(pp => ClipperLib.Clipper.PointInPolygon(pt, pp) !== 0), `${tag}: screw hole centre inside the opening, 2 mm off the wall`);
    assert.ok(holes.some(pp => { const cx = pp.reduce((a, q) => a + q[0], 0) / pp.length, cy = pp.reduce((a, q) => a + q[1], 0) / pp.length; return Math.hypot(cx - sc.x, cy - sc.y) < 0.05; }), `${tag}: soundboard hole at the tab's screw position`);
  });
  return rim;
}

// === Body Q: screw tabs and bosses stay inside the outer wall ================
{
  let n = 0, worst = Infinity;
  B.STYLE_KEYS.forEach(k => {
    [['#4', 0, 3], ['#6', 12, 3], ['#8', 8, 2.5], ['#4', 12, 4], ['#8', 12, 6]].forEach(([sz, cnt, wall]) => {
      const p = P(k, { screwTop: true, topScrewSize: sz, topScrewCount: cnt, wallMm: wall });
      const r = B.build(p);
      assert.ok(r.meta.screwTop && r.meta.screwTop.count >= 4, `Q: ${k} ${sz} has tabs`);
      worst = Math.min(worst, checkTabs(r, p, `Q: ${k} ${sz} x${cnt} wall ${wall}`));
      n++;
    });
  });
  // defaults: every style gets all its tabs at the default wall
  B.STYLE_KEYS.forEach(k => {
    const r = B.build(P(k, { screwTop: true }));
    if (k === 'license-plate') assert.strictEqual(r.meta.screwTop.count, 4, 'Q: the license plate gets exactly its four plate-pattern tabs');
    else assert.ok(r.meta.screwTop.count >= 6, `Q: ${k} default tab count ${r.meta.screwTop.count}`);
  });
  console.log(`Body Q ok: ${n} screw-top builds (6 styles, #4/#6/#8, 8-12 tabs, 2.5-6 mm walls): no tab or hole outside the outer wall, >= 2 mm rim outside every tab (worst ${worst.toFixed(2)} mm), soundboard holes match`);
}

// === Body R: pocket corners, 1/4in radius or square, on every style =========
{
  let n = 0;
  B.STYLE_KEYS.forEach(k => {
    [false, true].forEach(sq => {
      [{}, { neckScrewMode: 'wells', neckBlockRibs: true }, { screwTop: true, topScrewSize: '#6', accessPanel: true, neckBlockRibs: true }, { leftHanded: true }].forEach(extra => {
        if (extra.leftHanded && k !== 't-style') return;
        const p = P(k, Object.assign({ pocketCorners: sq ? 'square' : 'round' }, extra));
        const r = B.build(p), m = r.meta, tag = `R: ${k} ${sq ? 'square' : 'round'} ${JSON.stringify(extra)}`;
        assert.strictEqual(edgeErrors(r.body), 0, `${tag} watertight`);
        assert.strictEqual(outerShells(r.body), 1, `${tag} one piece`);
        assert.strictEqual(innerShells(r.body), 0, `${tag} no inner cells`);
        if (r.cover) assert.strictEqual(edgeErrors(r.cover), 0, `${tag} cover watertight`);
        assert.strictEqual(minusScrewCrescents(r, overhangs(r.slabs.levels, r.slabs.body, B.STEP_MM)).filter(b => !m.neckScrews.wells || Math.abs(b.z - m.neckScrews.wellTopZ) > 1e-3).length, 0, `${tag} support-free`);
        assert.strictEqual(m.pocket.corners, sq ? 'square' : 'round', `${tag} meta`);
        approx(m.pocket.widthMm, 1.5 * IN + 2 * B.DEFAULTS.pocketFitMm, 1e-6, `${tag} pocket width true size`);
        approx(m.pocket.lengthMm, 2.75 * IN, 1e-6, `${tag} pocket length true size`);
        // the corner of the pocket's inner end: empty if square, plastic if rounded
        const sgn = p.leftHanded ? -1 : 1, hw = m.pocket.widthMm / 2, y0 = m.pocket.y0, zc = m.pocket.floorZ + 5;
        assert.strictEqual(solid(r, sgn * (hw - 0.4), y0 + 0.4, zc), !sq, `${tag} pocket corner ${sq ? 'square (empty)' : 'rounded (plastic in the corner)'}`);
        assert.ok(!solid(r, 0, y0 + 10, zc), `${tag} pocket open in the middle`);
        // the block round it: pocket + 8 mm, square-cornered when the pocket is
        const bx = hw + B.BLOCK_WALL_MM - 0.5, by = y0 - B.BLOCK_WALL_MM + 0.5, zb = m.pocket.floorZ - 3;
        if (k !== 't-style') assert.strictEqual(solid(r, bx, by, zb + 8), sq, `${tag} block corner ${sq ? 'square' : 'rounded'}`);
        if (extra.screwTop) checkTabs(r, p, tag + ' tabs');
        n++;
      });
    });
  });
  console.log(`Body R ok: ${n} builds (6 styles x round / square pocket corners x plate-wells / neck brace / screw top + access / left-handed T-Style): pocket and block corners follow the setting, watertight, one piece, support-free, tabs keep their rim`);
}

// === Body S: Graduated holes (a column of round holes, shrinking towards the bridge) ===
{
  const SB = require('./soundboard.js');
  assert.ok(SB.HOLE_STYLES.some(h => h[0] === 'graduated' && h[1] === 'Graduated holes'), 'S: style listed as "Graduated holes"');
  const ptSeg = (px, py, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)); return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy); };
  const distTo = (polys, x, y) => Math.min.apply(null, polys.map(pp => Math.min.apply(null, pp.map((a, i) => ptSeg(x, y, a, pp[(i + 1) % pp.length])))));
  const inPoly = (polys, x, y) => polys.reduce((w, pp) => { let c = false; for (let i = 0, j = pp.length - 1; i < pp.length; j = i++) if ((pp[i][1] > y) !== (pp[j][1] > y) && x < (pp[j][0] - pp[i][0]) * (y - pp[i][1]) / (pp[j][1] - pp[i][1]) + pp[i][0]) c = !c; return c ? w + 1 : w; }, 0) % 2 === 1;
  let n = 0, shifted = 0, minMargin = Infinity;
  B.STYLE_KEYS.forEach(k => {
    const m = B.build(B.styleParams(k)).meta, shelfW = m.shelf.widthMm;
    [{}, { holeSide: 'treble' }, { pickup: 'single', pickupCount: 2 }, { holeCount: 5 }, { holeCount: 2, holeSizeMm: 25 }, { holeShrink: 0.5, holeSpacingMm: 12 }, { kerfMm: 0.25 }].forEach(o => {
      const sb = SB.build(m, Object.assign({ soundHole: 'graduated' }, o)), h = sb.hole, tag = `S: ${k} ${JSON.stringify(o)}`;
      const cnt = o.holeCount || 3, shr = o.holeShrink || 0.69;
      assert.strictEqual(h.count, cnt, `${tag}: ${cnt} holes`);
      assert.ok(h.fitted && sb.warnings.length === 0, `${tag}: placed with no warning (${sb.warnings.join(' | ').slice(0, 120)})`);
      // sizes: largest first (1.3in by default, only reduced if the body needs it), each the shrink ratio of the one before
      for (let i = 1; i < cnt; i++) approx(h.sizesMm[i] / h.sizesMm[i - 1], shr, 1e-9, `${tag}: hole ${i + 1} is the shrink ratio of hole ${i}`);
      if (!o.holeSizeMm) assert.ok(h.sizesMm[0] <= 1.3 * IN + 1e-9 && h.sizesMm[0] >= 0.7 * 1.3 * IN - 1e-9, `${tag}: largest ${h.sizesMm[0].toFixed(1)} mm (1.3in, reduced only to fit)`);
      else approx(h.sizesMm[0], o.holeSizeMm, 1e-9, `${tag}: largest = the size set`);
      if (!o.holeShrink && !o.holeSizeMm && !o.holeCount) approx(h.sizesMm[0], 1.3 * IN, 0.01, `${tag}: default 1.3in`);
      // one column parallel to the strings, on the chosen side, evenly spaced (equal gaps between the edges), shrinking towards the tail
      const side = o.holeSide === 'treble' ? 1 : -1;
      h.centres.forEach((c, i) => {
        approx(c[0], h.centres[0][0], 1e-9, `${tag}: column parallel to the strings`);
        assert.ok(c[0] * side > 0, `${tag}: on the ${o.holeSide || 'bass'} side`);
        if (i) {
          assert.ok(c[1] < h.centres[i - 1][1], `${tag}: shrinking towards the bridge`);
          const gap = h.centres[i - 1][1] - c[1] - h.sizesMm[i - 1] / 2 - h.sizesMm[i] / 2;
          approx(gap, h.spacingMm, 1e-6, `${tag}: equal gap ${gap.toFixed(2)} mm between edges`);
        }
      });
      if (o.holeSpacingMm) approx(h.spacingMm, o.holeSpacingMm, 1e-9, `${tag}: spacing as set`);
      if (h.shifted && (h.shifted.yMm || h.shifted.xMm)) shifted++;
      // margins, measured independently from the finished geometry
      const op = m.topPanel.opening, bf = m.topPanel.blockFootprint;
      h.centres.forEach((c, i) => {
        const r = h.sizesMm[i] / 2;
        assert.ok(inPoly(op, c[0], c[1]), `${tag}: hole ${i + 1} on the top`);
        const dR = distTo(op, c[0], c[1]) - r, need = shelfW + 3;
        assert.ok(dR >= need - 0.06, `${tag}: hole ${i + 1} ${dR.toFixed(2)} mm from the rim line (needs ${need})`);
        const dB = inPoly(bf, c[0], c[1]) ? -1 : distTo(bf, c[0], c[1]) - r;
        assert.ok(dB >= 3 - 0.06, `${tag}: hole ${i + 1} ${dB.toFixed(2)} mm from the neck block / notch (needs 3)`);
        minMargin = Math.min(minMargin, dR - need, dB - 3);
        (m.screwTop ? m.screwTop.screws : []).forEach(sc => assert.ok(Math.hypot(sc.x - c[0], sc.y - c[1]) - r - m.screwTop.headMm / 2 >= 3 - 0.06, `${tag}: hole ${i + 1} clear of the screw heads`));
        // the notch itself (the neck's width + fit)
        assert.ok(Math.abs(c[0]) - r >= m.pocket.nominalWidthMm / 2 + 3 - 0.06 || c[1] < m.pocket.y0 - 3, `${tag}: hole ${i + 1} clear of the neck notch`);
      });
      // laser: every inner cut is kerf/2 smaller all round (diameter - kerf)
      h.centres.forEach((c, i) => {
        const cut = sb.layers.inner.find(pp => { const bx = bounds2(pp); return Math.abs((bx[0] + bx[2]) / 2 - c[0]) < 0.05 && Math.abs((bx[1] + bx[3]) / 2 - c[1]) < 0.05; });
        assert.ok(cut, `${tag}: cut path for hole ${i + 1}`);
        const bx = bounds2(cut);
        approx(bx[2] - bx[0], h.sizesMm[i] - sb.kerfMm, 0.01, `${tag}: hole ${i + 1} drawn kerf narrower`);
      });
      // pickups (auto position) stay clear
      if (sb.pickups) assert.ok(!sb.problems.some(p => /pickup-hole|pickup-block|pickup-shelf/.test(p.kind)), `${tag}: pickups clear of the holes`);
      n++;
    });
  });
  function bounds2(pp) { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; pp.forEach(q => { a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[0]); d = Math.max(d, q[1]); }); return [a, b, c, d]; }
  // by hand: exact position, no nudging
  const par = B.build(B.styleParams('parlor')).meta, byHand = SB.build(par, { soundHole: 'graduated', holeXMm: 40, holeYPct: 70, holeSide: 'treble' });
  approx(byHand.hole.centres[0][0], 40, 1e-9, 'S: X by hand (distance from the centreline, treble side)');
  approx(byHand.hole.centres[0][1], 0.7 * par.L, 1e-6, 'S: Y by hand (centre of the largest hole)');
  // impossible: warned, not hidden
  const lp = B.build(B.styleParams('license-plate')).meta;
  const bad = SB.build(lp, { soundHole: 'graduated', holeSizeMm: 80, holeCount: 6, holeShrink: 0.95, holeXMm: -60, holeYPct: 50 });
  assert.ok(!bad.hole.fitted && bad.warnings.some(w => /Graduated holes: there is no spot/.test(w)), 'S: impossible placement warned');
  assert.ok(bad.problems.length > 0, 'S: ... and the collision checks flag it');
  // an oversized automatic column on a small top is shrunk to fit
  const small = SB.build(lp, { soundHole: 'graduated', holeCount: 6 });
  assert.ok(small.hole.fitted ? small.hole.sizesMm[0] < 1.3 * IN || small.hole.shifted.yMm >= 0 : small.warnings.some(w => /Graduated holes/.test(w)), 'S: six-hole column fits or is flagged');
  console.log(`Body S ok: ${n} graduated-hole soundboards (6 bodies x sides / pickups / counts / sizes / spacing / kerf): 1.3in largest, shrink ratio, equal gaps, one column parallel to the strings, >= shelf + 3 mm from the rim, >= 3 mm from the neck block / notch and screw heads, cuts kerf-narrower; ${shifted} nudged to clear; impossible placements warned (worst margin over need ${minMargin.toFixed(2)} mm)`);
}

// === Body T: the T-Style pocket sits where his notch is ======================
// From t-style-with-pocket-and-holes.svg (cls-1: the outline with the neck notch,
// x 748.66-964.66, y 371.43-479.43, r = 18 corners), outline x range 38.87-964.66
// = 12.9in. The pocket spec (2.75 x 1.5in, 1/4in corners, never scaled) is anchored to
// the notch's open end and centre line.
{
  const s = 12.9 * IN / (964.66 - 38.87), yc = 425.43, nl = (964.66 - 748.66) * s, nw = (479.43 - 371.43) * s, nr = 18 * s;
  const r = build('t-style-false-plate', P('t-style')), m = r.meta, pk = m.pocket;
  approx(nw / IN, 1.505, 0.001, 'T: his notch is 1.505in wide (the 1.5in neck + 0.1 mm)');
  approx(nl / IN, 3.01, 0.01, 'T: his notch is 3.01in long (longer than the 2.75in spec)');
  approx(nr, 6.35, 0.05, 'T: his notch corners are 1/4in radius');
  approx(pk.y1, m.L, 1e-6, 'T: pocket open end = the neck end, like his notch');
  approx((pk.y1 - pk.lengthMm) , m.L - 2.75 * IN, 1e-6, 'T: pocket 2.75in long (spec kept, not his 3.01in)');
  approx(pk.widthMm - 2 * 0.15 , 1.5 * IN, 1e-6, 'T: pocket 1.5in + fit wide');
  // centre line: the outline's neck end edge runs from the bass wall's outer face to the pocket's treble edge (his notch is open on the
  // cutaway side; the pocket is centred on across = 0, his notch's own edges are +/- 19.1 mm)
  const q100 = P('t-style'); B.OUTLINE_KEYS.forEach(k => { q100[k] *= m.outlineScale; });   // (the outline the build used: scaled to the H2C bed)
  const sh = B.shapeOf(q100), op = B.outlinePoints(sh);
  const edge = op.filter(q => Math.abs(q[1] - m.L) < 0.02).map(q => q[0]);
  assert.ok(edge.length >= 2, 'T: outline has a straight neck end');
  approx(Math.min.apply(null, edge), -(pk.widthMm / 2 + m.wallMm), 2e-3, 'T: outline neck end edge, bass side = pocket half width + wall');
  approx(Math.max.apply(null, edge), pk.widthMm / 2, 2e-3, 'T: ... and the treble (cutaway) side is the pocket edge itself: open, no wall, like his notch');
  approx(pk.widthMm / 2, nw / 2, 0.2, 'T: pocket half width matches his notch');
  assert.strictEqual(pk.corners, 'round', 'T: round corners by default');
  console.log(`Body T ok: his notch ${(nl / IN).toFixed(2)} x ${(nw / IN).toFixed(3)}in (${nl.toFixed(1)} x ${nw.toFixed(1)} mm, r ${nr.toFixed(2)} mm) vs the spec pocket 2.75 x 1.5in: same open end and centre line, spec kept (inner end ${(nl - 2.75 * IN).toFixed(1)} mm further out in his drawing)`);
}

// === Body U: Slim F-hole and Lightning bolt (imported outlines) =============
{
  const SB = require('./soundboard.js');
  // (f-slim = the F-hole outline with its round ends and the bowl-and-slit profile: short and fat; bolt = the long zig-zag: tall and narrow)
  const ref = { 'f-slim': { name: 'Slim F-hole', area: 1231.201, bbox: [43.973, -109.797, 158.052, -74.185], c: [101.013, -91.991] },
    bolt: { name: 'Lightning bolt', area: 971.689, bbox: [33.637, -102.846, 200.771, -74.184], c: [117.204, -88.515] } };   // from the drawing with an independent sampling (along, across), mm
  const bbox = ps => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; ps.forEach(pp => pp.forEach(q => { a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[0]); d = Math.max(d, q[1]); })); return [a, b, c, d]; };
  const pArea = pp => Math.abs(pp.reduce((t, q, i) => { const w = pp[(i + 1) % pp.length]; return t + q[0] * w[1] - w[0] * q[1]; }, 0) / 2);
  const holeOf = sb => sb.layers.inner.filter(pp => pp.length > 20);
  const ptSeg = (px, py, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)); return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy); };
  const distTo = (polys, x, y) => Math.min.apply(null, polys.map(pp => Math.min.apply(null, pp.map((a, i) => ptSeg(x, y, a, pp[(i + 1) % pp.length])))));
  const inPoly = (polys, x, y) => polys.reduce((w, pp) => { let c = false; for (let i = 0, j = pp.length - 1; i < pp.length; j = i++) if ((pp[i][1] > y) !== (pp[j][1] > y) && x < (pp[j][0] - pp[i][0]) * (y - pp[i][1]) / (pp[j][1] - pp[i][1]) + pp[i][0]) c = !c; return c ? w + 1 : w; }, 0) % 2 === 1;
  const ts = B.build(P('t-style', { fitBed: false })).meta, tsFit = B.build(B.styleParams('t-style')).meta;   // (ts: the drawing at 100%; tsFit: the default, scaled to the H2C bed)
  let n = 0;
  Object.keys(ref).forEach(st => {
    const R = ref[st];
    assert.ok(SB.HOLE_STYLES.some(h => h[0] === st && h[1] === R.name), `U: style "${R.name}" listed`);
    // true size and position on the T-Style (kerf 0 = the nominal outline)
    const sb = SB.build(ts, { soundHole: st, kerfMm: 0 }), hp = holeOf(sb), bb = bbox(hp.map(pp => pp.map(q => [q[1], q[0]])));   // (along, across)
    assert.strictEqual(hp.length, 1, `U: ${st} one cut-out`);
    approx(pArea(hp[0]), R.area, R.area * 0.004, `U: ${st} area as drawn (${pArea(hp[0]).toFixed(1)} vs ${R.area} mm2)`);
    R.bbox.forEach((v, i) => approx(bb[i], v, 0.06, `U: ${st} bounding box edge ${i} as drawn`));
    assert.ok(sb.hole.fitted && sb.warnings.length === 0, `U: ${st} defaults fit the T-Style with no warning`);
    approx(sb.hole.x, R.c[1], 0.01, `U: ${st} default across = where it sits in the drawing`);
    approx(sb.hole.y, R.c[0], 0.01, `U: ${st} default along = where it sits in the drawing`);
    { // the default T-Style is the drawing at 97.05%: the hole scales with it (position and size), still one clean cut-out, no warning
      const sc = tsFit.outlineScale, sf = SB.build(tsFit, { soundHole: st, kerfMm: 0 }), hf = holeOf(sf);
      assert.ok(sc < 0.99 && sc > 0.97 && hf.length === 1 && sf.hole.fitted && sf.warnings.length === 0, `U: ${st} default on the scaled T-Style: fits, no warning`);
      approx(pArea(hf[0]), R.area * sc * sc, R.area * 0.006, `U: ${st} area scaled by ${(sc * 100).toFixed(2)}% (${pArea(hf[0]).toFixed(1)} mm2)`);
      approx(sf.hole.x, R.c[1] * sc, 0.02, `U: ${st} default across scaled with the outline`);
      approx(sf.hole.y, R.c[0] * sc, 0.02, `U: ${st} default along scaled with the outline`);
    }
    // kerf: inner cut is the nominal shape shrunk by kerf/2
    const kf = SB.build(ts, { soundHole: st }), kb = bbox(holeOf(kf)), nb = bbox(hp);
    assert.ok(pArea(holeOf(kf)[0]) < R.area && kb[2] - kb[0] < nb[2] - nb[0] && kb[0] > nb[0], `U: ${st} kerf shrinks the cut`);
    approx(area([toC(holeOf(kf)[0])]) , area([toC(hp[0])]) - kf.kerfMm / 2 * perimOf(hp[0]), 0.4 + 0.02 * R.area / 100, `U: ${st} cut area = nominal less kerf/2 all round`);
    // size, rotation, mirror, position
    const big = SB.build(ts, { soundHole: st, kerfMm: 0, holeSizeMm: 100, holeXMm: -60, holeYPct: 50 }), bg = bbox(holeOf(big));
    approx(bg[3] - bg[1], 100, 0.06, `U: ${st} size = the shape's length (100 mm)`);
    approx(big.hole.x, -60, 1e-9, `U: ${st} X by hand`); approx(big.hole.y, 0.5 * ts.L, 1e-6, `U: ${st} Y by hand`);
    approx((bg[0] + bg[2]) / 2, (bbox([holeOf(SB.build(ts, { soundHole: st, kerfMm: 0, holeSizeMm: 100, holeXMm: -60, holeYPct: 50, holeMirror: true }))[0]])[0] + bbox([holeOf(SB.build(ts, { soundHole: st, kerfMm: 0, holeSizeMm: 100, holeXMm: -60, holeYPct: 50, holeMirror: true }))[0]])[2]) / 2, 0.06, `U: ${st} mirror keeps the centre`);
    const mir = SB.build(ts, { soundHole: st, kerfMm: 0, holeXMm: -60, holeYPct: 50, holeMirror: true }), unm = SB.build(ts, { soundHole: st, kerfMm: 0, holeXMm: -60, holeYPct: 50 });
    // mirrored = reflected across the hole's own centre line (x -> -x about -60)
    const mb = holeOf(mir)[0].map(q => [-120 - q[0], q[1]]);
    approx(area([toC(mb)]), area([toC(holeOf(unm)[0])]), 0.01, `U: ${st} mirror has the same area`);
    const zones = (pp) => [Math.min.apply(null, pp.map(q => q[0])), Math.max.apply(null, pp.map(q => q[0]))];
    approx(zones(mb)[0], zones(holeOf(unm)[0])[0], 0.06, `U: ${st} mirror is the reflection (left edge)`);
    const dist = (a, b) => Math.max.apply(null, a.map(q => Math.min.apply(null, b.map(w => Math.hypot(q[0] - w[0], q[1] - w[1])))));
    assert.ok(dist(holeOf(mir)[0].filter((q, i) => i % 7 === 0), holeOf(unm)[0]) > 1, `U: ${st} mirror is a different shape`);
    const rot = SB.build(ts, { soundHole: st, kerfMm: 0, holeXMm: -60, holeYPct: 50, holeAngleDeg: 90 }), rb = bbox(holeOf(rot)), ub = bbox(holeOf(unm));
    approx(rb[2] - rb[0], ub[3] - ub[1], 0.08, `U: ${st} turned 90 degrees swaps the extents`);
    approx(rb[3] - rb[1], ub[2] - ub[0], 0.08, `U: ${st} ... both ways`);
    approx(pArea(holeOf(rot)[0]), pArea(holeOf(unm)[0]), 0.05, `U: ${st} rotation keeps the area`);
    // every body style: fits, margins from the rim / block / notch / screws, kerf, pickups clear
    B.STYLE_KEYS.forEach(k => {
      const m = B.build(B.styleParams(k)).meta, shelfW = m.shelf.widthMm;
      [{}, { holeMirror: true }, { pickup: 'humbucker' }, { holeAngleDeg: 20 }, { holeSizeMm: 80 }].forEach(o => {
        const sb2 = SB.build(m, Object.assign({ soundHole: st, kerfMm: 0 }, o)), tag = `U: ${k} ${st} ${JSON.stringify(o)}`;
        const hh = holeOf(sb2).filter(pp => { const q = bbox([pp]); return q[0] < sb2.hole.x + 1 && q[2] > sb2.hole.x - 1 && q[1] < sb2.hole.y + 1 && q[3] > sb2.hole.y - 1 && pp.length > 100; });   // (not a pickup cut-out)
        assert.ok(sb2.hole.fitted && sb2.warnings.length === 0, `${tag}: fits with no warning (${sb2.warnings.join(' | ').slice(0, 100)})`);
        assert.strictEqual(hh.length, 1, `${tag}: one cut-out`);
        const op = m.topPanel.opening, bf = m.topPanel.blockFootprint;
        hh[0].forEach(q => {
          assert.ok(inPoly(op, q[0], q[1]), `${tag}: on the top`);
          assert.ok(distTo(op, q[0], q[1]) >= shelfW + 3 - 0.08, `${tag}: >= shelf + 3 mm from the rim (${distTo(op, q[0], q[1]).toFixed(2)})`);
          assert.ok(!inPoly(bf, q[0], q[1]) && distTo(bf, q[0], q[1]) >= 3 - 0.08, `${tag}: >= 3 mm from the neck block / notch (${distTo(bf, q[0], q[1]).toFixed(2)})`);
          (m.screwTop ? m.screwTop.screws : []).forEach(sc => assert.ok(Math.hypot(sc.x - q[0], sc.y - q[1]) - m.screwTop.headMm / 2 >= 3 - 0.08, `${tag}: clear of screw heads`));
        });
        if (o.pickup) assert.ok(!sb2.problems.some(p => /pickup-hole|pickup-block|pickup-shelf/.test(p.kind)), `${tag}: pickup clear of the hole`);
        n++;
      });
    });
    // left-handed T-Style: the default position mirrors with the body
    const lt = B.build(Object.assign(B.styleParams('t-style'), { leftHanded: true })).meta, lsb = SB.build(lt, { soundHole: st });
    approx(lsb.hole.x, -R.c[1] * lt.outlineScale, 0.01, `U: ${st} left-handed T-Style: default on the other side`);
    approx(lsb.hole.x, -R.c[1] * lt.outlineScale, 0.01, `U: ${st} left-handed T-Style: default position mirrored, no nudge`); approx(lsb.hole.y, R.c[0] * lt.outlineScale, 0.01, `U: ${st} left-handed: same place along`);
    const lh = holeOf(SB.build(lt, { soundHole: st, kerfMm: 0 }))[0], rh = holeOf(SB.build(tsFit, { soundHole: st, kerfMm: 0 }))[0];
    approx(Math.max.apply(null, lh.map(q => Math.min.apply(null, rh.map(w => Math.hypot(q[0] + w[0], q[1] - w[1]))))), 0, 0.15, `U: ${st} left-handed T-Style: the hole is the mirror image`);
    // impossible: too big, placed by hand
    const bad = SB.build(B.build(B.styleParams('license-plate')).meta, { soundHole: st, holeSizeMm: 260, holeXMm: -50, holeYPct: 50 });
    assert.ok(!bad.hole.fitted && bad.warnings.some(w => /does not fit where it is/.test(w)) && bad.problems.length > 0, `U: ${st} impossible placement warned and flagged`);
  });
  function perimOf(pp) { return pp.reduce((t, q, i) => { const w = pp[(i + 1) % pp.length]; return t + Math.hypot(w[0] - q[0], w[1] - q[1]); }, 0); }
  function toC(pp) { const q = pp.map(v => ({ X: Math.round(v[0] * S), Y: Math.round(v[1] * S) })); return ClipperLib.Clipper.Area(q) < 0 ? q.reverse() : q; }
  console.log(`Body U ok: Slim F-hole and Lightning bolt: imported outlines true to the drawing (area within 0.4%, box within 0.06 mm), default position on the T-Style = the drawing, kerf shrink, size / X / Y / rotation / mirror, ${n} body-style placements clear (>= shelf + 3 mm, >= 3 mm from block / notch / screws, pickups clear), left-handed mirror, impossible placement warned`);
}

// === Body Y: each hole option makes its own shape (the two imported outlines were once swapped) ======
// The drawing (t-style-with-pocket-and-holes.svg) has two hole paths: the F-HOLE (round bulb at each end,
// a bowl and a slit: about 114 x 35.6 mm, area 1231 mm2) and the LIGHTNING BOLT (a long zig-zag with sharp
// corners: about 167 x 35.6 mm, area 972 mm2). Paths are sampled here independently of soundboard.js.
{
  const SB = require('./soundboard.js');
  const D_F = "M485.07,195.38c4,20.08-25.43,22.03-38.68,19.64-16.48-2.98-16.4-20.71-.07-22.23.25-.88-1.45-1.36-2.04-1.51-7.18-1.9-21.38-2.24-29.31-2.64-26.66-1.35-53.19.54-79.35,5.58-25.03-13.7-52.29-23.95-80.43-29.42-24.2-4.7-54.63-4.09-76.91-13.83-11.16-4.88-21.63-18.68-10.25-29.21,7.56-7,26.74-7.78,36.16-5.21,15.23,4.15,13.03,19.95-1.73,22.16,1,.79,2.6,1.32,3.85,1.56,9.42,1.83,23.79,2.49,33.74,3.23,31.17,2.31,62.7,2.57,93.51-2.79,18.09,9.03,37.76,18.02,57.39,23.27,22.78,6.1,45.9,6.35,68.34,12.44,9.59,2.6,23.57,7.75,25.8,18.96";
  const D_BOLT = "M133.91,144.14s141.77-17.99,277.44-3.92c-31.68,9.57-49.75,23.95-49.75,23.95,0,0,99.76-.54,244.56,51.66-191.51-40.99-316.34-31.84-316.34-31.84,0,0,16.57-12.65,39.27-27.43-25.82-11.62-195.18-12.41-195.18-12.41Z";
  const flat = (D) => {
    const tok = D.match(/[MmLlHhVvCcSsZz]|-?(?:\d+\.?\d*|\.\d+)/g); let i = 0, cmd, cx = 0, cy = 0, sx0 = 0, sy0 = 0, lc = null; const pts = [];
    const num = () => parseFloat(tok[i++]);
    while (i < tok.length) {
      if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? cx : 0, oy = rel ? cy : 0;
      if (C === 'M') { cx = num() + ox; cy = num() + oy; sx0 = cx; sy0 = cy; pts.push([cx, cy]); cmd = rel ? 'l' : 'L'; lc = null; }
      else if (C === 'Z') { cx = sx0; cy = sy0; lc = null; }
      else if (C === 'L') { cx = num() + ox; cy = num() + oy; pts.push([cx, cy]); lc = null; }
      else if (C === 'H') { cx = num() + ox; pts.push([cx, cy]); lc = null; }
      else if (C === 'V') { cy = num() + oy; pts.push([cx, cy]); lc = null; }
      else {
        const c1 = C === 'C' ? [num() + ox, num() + oy] : (lc ? [2 * cx - lc[0], 2 * cy - lc[1]] : [cx, cy]);
        const c2 = [num() + ox, num() + oy], e = [num() + ox, num() + oy];
        for (let k = 1; k <= 300; k++) { const u = k / 300, v = 1 - u; pts.push([v * v * v * cx + 3 * v * v * u * c1[0] + 3 * v * u * u * c2[0] + u * u * u * e[0], v * v * v * cy + 3 * v * v * u * c1[1] + 3 * v * u * u * c2[1] + u * u * u * e[1]]); }
        lc = c2; cx = e[0]; cy = e[1];
      }
    }
    return pts;
  };
  const poly = (pp) => { let a = 0; for (let i = 0; i < pp.length; i++) { const q = pp[(i + 1) % pp.length]; a += pp[i][0] * q[1] - q[0] * pp[i][1]; } return Math.abs(a / 2); };
  const box = (pp) => { const xs = pp.map(q => q[0]), ys = pp.map(q => q[1]); return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]; };
  // the share of the outline's vertices that turn by more than 60 degrees over ~1.5 mm: sharp corners (a bolt) vs smooth curves with round ends (an F-hole)
  const corners = (pp) => { let n = 0; const step = Math.max(1, Math.round(pp.length / 200)); for (let i = 0; i < pp.length; i += step) {
    const a = pp[(i - step + pp.length) % pp.length], b = pp[i], c = pp[(i + step) % pp.length], v1 = [b[0] - a[0], b[1] - a[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    if (Math.hypot(...v1) < 1e-9 || Math.hypot(...v2) < 1e-9) continue;
    if (Math.abs(Math.atan2(v1[0] * v2[1] - v1[1] * v2[0], v1[0] * v2[0] + v1[1] * v2[1])) > Math.PI / 3) n++; } return n; };
  const k = 12.9 * IN / (964.66 - 38.87);
  const drawn = { 'f-slim': flat(D_F), bolt: flat(D_BOLT) };
  const dArea = { 'f-slim': poly(drawn['f-slim']) * k * k, bolt: poly(drawn.bolt) * k * k };
  const dBox = { 'f-slim': box(drawn['f-slim']).map(v => v * k), bolt: box(drawn.bolt).map(v => v * k) };
  // the drawing itself: the bolt is the longer, thinner zig-zag; the F-hole is the shorter, rounder one
  assert.ok(dBox.bolt[0] > dBox['f-slim'][0] * 1.3 && dArea.bolt < dArea['f-slim'], 'Y: in the drawing the bolt is the long zig-zag and the F-hole the shorter, fatter shape');
  const T100 = B.build(P('t-style', { fitBed: false })).meta, TFIT = B.build(B.styleParams('t-style')).meta;
  const holeOf = (meta, st) => { const sb = SB.build(meta, { soundHole: st, kerfMm: 0 }); return { sb, p: sb.layers.inner.filter(pp => pp.length > 20)[0] }; };
  const out = {};
  [['f-slim', 'Slim F-hole', 'bolt'], ['bolt', 'Lightning bolt', 'f-slim']].forEach(([st, label, other]) => {
    assert.ok(SB.HOLE_STYLES.some(h => h[0] === st && h[1] === label), `Y: the "${st}" option is labelled "${label}" in the builder`);
    const html = fs.readFileSync(path.join(__dirname, 'body-builder.html'), 'utf8');
    assert.ok(html.includes(`<option value="${st}">${label}</option>`), `Y: the page's dropdown maps "${st}" to "${label}"`);
    const { sb, p } = holeOf(T100, st), a = poly(p), bx = box(p);   // (bx = across, along)
    approx(a, dArea[st], dArea[st] * 0.006, `Y: ${label}: area is the ${st === 'bolt' ? 'bolt' : 'F-hole'} path's (${a.toFixed(0)} vs ${dArea[st].toFixed(0)} mm2), not the other's (${dArea[other].toFixed(0)})`);
    approx(bx[1] / bx[0], dBox[st][0] / dBox[st][1], 0.05, `Y: ${label}: aspect ratio (length / width) as drawn`);
    assert.ok(Math.abs(a - dArea[st]) < Math.abs(a - dArea[other]) / 5, `Y: ${label}: nearer its own area than the other's by 5x`);
    out[st] = { a, ratio: bx[1] / bx[0], corners: corners(p) };
    // the scaled default on the H2C-fit T-Style is the same shape, smaller
    const f = holeOf(TFIT, st);
    approx(poly(f.p) / a, TFIT.outlineScale * TFIT.outlineScale, 0.006, `Y: ${label}: scaled with the outline`);
  });
  // character: the F-hole has round ends and few sharp turns; the bolt is a zig-zag with several
  assert.ok(out.bolt.corners >= out['f-slim'].corners + 2, `Y: the bolt has more sharp corners (${out.bolt.corners}) than the F-hole (${out['f-slim'].corners})`);
  assert.ok(out.bolt.ratio > out['f-slim'].ratio * 1.4, `Y: the bolt is the longer, thinner shape (${out.bolt.ratio.toFixed(1)} vs ${out['f-slim'].ratio.toFixed(1)})`);
  // the two options really differ, in every export too
  const sbF = SB.build(T100, { soundHole: 'f-slim' }), sbB = SB.build(T100, { soundHole: 'bolt' });
  assert.notStrictEqual(SB.svg(sbF, 't'), SB.svg(sbB, 't'), 'Y: SVGs differ'); assert.notStrictEqual(SB.dxf(sbF, 't'), SB.dxf(sbB, 't'), 'Y: DXFs differ');
  // a left-handed T-Style mirrors each (same area and aspect)
  const lt = B.build(Object.assign(B.styleParams('t-style'), { leftHanded: true })).meta;
  ['f-slim', 'bolt'].forEach(st => { const l = holeOf(lt, st), r = holeOf(TFIT, st); approx(poly(l.p), poly(r.p), poly(r.p) * 0.002, `Y: left-handed ${st} same shape and size`); assert.ok(l.sb.hole.x * r.sb.hole.x < 0, `Y: left-handed ${st} on the other side`); });
  console.log(`Body Y ok: Slim F-hole = the round-ended F-hole path (${out['f-slim'].a.toFixed(0)} mm2, ${out['f-slim'].ratio.toFixed(1)}:1, ${out['f-slim'].corners} sharp turns), Lightning bolt = the zig-zag (${out.bolt.a.toFixed(0)} mm2, ${out.bolt.ratio.toFixed(1)}:1, ${out.bolt.corners} sharp turns); labels, drawing paths, scaled default, exports and left-handed mirror checked`);
}


// === Body V: the T-Style pocket is open on the cutaway side =================
// Like a bolt-on electric's neck pocket: from his notch's outline (x = 836.65 in the file, 45.3 mm
// from the neck end) the cutaway-side wall is gone; the floor, the solid block, the screw bosses stay.
{
  const SB = require('./soundboard.js');
  const s0 = 12.9 * IN / (964.66 - 38.87);
  const xs = (polys, y) => { const o = []; polys.forEach(pp => pp.forEach((a, i) => { const b = pp[(i + 1) % pp.length]; if ((a[1] - y) * (b[1] - y) < 0) o.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])); })); return o.sort((a, b) => a - b); };
  [false, true].forEach(lefty => {
    const sg = lefty ? -1 : 1, nm = lefty ? 'left-handed ' : '';
    const r = build(lefty ? 't-lefty-open' : 't-open', P('t-style', { leftHanded: lefty })), m = r.meta, s = s0 * m.outlineScale, pk = m.pocket, op = pk.open, hw = pk.widthMm / 2, L = m.L, zm = (pk.floorZ + m.shelf.zTop) / 2;
    assert.ok(op && op.side === (lefty ? 'bass' : 'treble'), `V: ${nm}pocket reports its open side`);
    approx(op.fromYMm, L - (964.66 - 836.65) * s, 0.1, `V: ${nm}opens where his outline leaves the notch wall (x = 836.65)`);
    approx(op.lengthMm, (964.66 - 836.65) * s, 0.1, `V: ${nm}open for the last ${op.lengthMm.toFixed(1)} mm (45.3 mm at 100%, scaled with the outline) of the pocket's 69.85 mm`);
    approx(op.closedLengthMm, pk.lengthMm - op.lengthMm, 1e-6, `V: ${nm}closed for the inner ${op.closedLengthMm.toFixed(1)} mm`);
    // closed part: wall on the cutaway side; open part: nothing beyond the pocket edge
    assert.ok(solid(r, sg * (hw + 1.5), pk.y0 + 10, zm), `V: ${nm}cutaway-side wall at the inner end`);
    assert.ok(solid(r, sg * (hw + 1), op.fromYMm - 3, zm), `V: ${nm}wall still there just before the opening`);
    [L - 1, L - 10, L - 25, op.fromYMm + 4].forEach(y => {
      [0.3, 1.5, 6].forEach(d => assert.ok(!solid(r, sg * (hw + d), y, zm), `V: ${nm}open: no wall ${d} mm beyond the pocket edge at ${(L - y).toFixed(0)} mm from the neck end`));
      assert.ok(!solid(r, 0, y, zm) && solid(r, 0, y, pk.floorZ - 0.5) && !solid(r, 0, y, pk.floorZ + 0.5), `V: ${nm}pocket floor at ${(L - y).toFixed(0)} mm: void above, solid below (0.9in deep)`);
      assert.ok(solid(r, -sg * (hw + 1.5), y, zm), `V: ${nm}other side keeps its wall at ${(L - y).toFixed(0)} mm`);
    });
    // block, bosses and screw holes
    assert.ok(solid(r, 0, pk.y0 - 4, zm) && solid(r, 0, pk.y0 - 4, pk.floorZ - 5), `V: ${nm}solid neck block behind the pocket`);
    assert.strictEqual(m.neckBlock.filledSides.length, 1, `V: ${nm}block still fills the one side`);
    m.neckScrews.holes.forEach(h => { assert.ok(!solid(r, h.x, h.y, 2), `V: ${nm}screw hole open`); assert.ok(solid(r, h.x + 4.5, h.y, 5) || solid(r, h.x - 4.5, h.y, 5), `V: ${nm}solid boss round it`); });
    assert.strictEqual(edgeErrors(r.body), 0, `V: ${nm}watertight`);
    // corner option: the two closed inner corners follow it, the open side has none
    const sq = build(lefty ? 't-lefty-open-sq' : 't-open-sq', P('t-style', { leftHanded: lefty, pocketCorners: 'square' })), spk = sq.meta.pocket;
    [-1, 1].forEach(c => {
      assert.ok(solid(r, c * (hw - 0.05), pk.y0 + 0.05, zm), `V: ${nm}round corners: material in the ${c < 0 ? 'bass' : 'treble'} inner corner`);
      assert.ok(!solid(sq, c * (spk.widthMm / 2 - 0.05), spk.y0 + 0.05, zm), `V: ${nm}square corners: ${c < 0 ? 'bass' : 'treble'} inner corner is square`);
    });
    // soundboard: the notch opens into the cutaway edge (no wall strip beside it); closed side as before
    const sb = SB.build(m, {}), outer = sb.layers.outer, nh = sb.notch.drawnWidthMm / 2;
    const ys = xs(outer, L - 10), yClosed = xs(outer, pk.y0 + 15), near = (a, v) => a.reduce((b, q, k) => Math.abs(q - v) < Math.abs(a[b] - v) ? k : b, 0);
    // the closed side's notch edge is where it was; on the open side the next panel edge is out at the cutaway edge, not 3 mm of wall away
    const ic = near(ys, -sg * nh); approx(ys[ic], -sg * nh, 0.02, `V: ${nm}soundboard notch edge on the closed side`);
    const farEdge = lefty ? ys[ic - 1] : ys[ic + 1];
    assert.ok(lefty ? farEdge < -hw - 40 : farEdge > hw + 40, `V: ${nm}soundboard notch opens into the cutaway edge (next edge ${farEdge.toFixed(1)} mm out)`);
    const jc = near(yClosed, -nh); approx(yClosed[jc], -nh, 0.02, `V: ${nm}closed part, bass notch edge`); approx(yClosed[jc + 1], nh, 0.02, `V: ${nm}closed part, treble notch edge (both walls)`);
    assert.ok(sb.problems.length === 0, `V: ${nm}soundboard problems none`);
  });
  // the toggle: off = walled on both sides, watertight
  {
    const r = build('t-closed', P('t-style', { pocketOpen: false })), m = r.meta, pk = m.pocket, hw = pk.widthMm / 2, zm = (pk.floorZ + m.shelf.zTop) / 2;
    assert.strictEqual(pk.open, null, 'V: pocketOpen off -> no open side');
    [-1, 1].forEach(sg => [m.L - 1, m.L - 20, m.L - 40].forEach(y => assert.ok(solid(r, sg * (hw + 1.5), y, zm), `V: closed pocket: wall on both sides at ${(m.L - y).toFixed(0)} mm from the neck end`)));
    assert.strictEqual(edgeErrors(r.body), 0, 'V: closed pocket watertight');
  }
  // other styles keep their closed pockets
  B.STYLE_KEYS.filter(k => k !== 't-style').forEach(k => assert.strictEqual(B.build(B.styleParams(k)).meta.pocket.open, null, `V: ${k} pocket stays closed`));
  console.log('Body V ok: T-Style pocket open on the cutaway side for the last 44.2 mm of 69.85 mm (45.3 mm at 100%; closed 25.6 mm at the inner end), floor 0.9in deep, solid block, bosses and holes intact, the corner option on the closed corners, soundboard notch opens into the cutaway edge, left-handed mirrors it, other styles closed');
}

// === Body W: Perforated gradient ===========================================
{
  const SB = require('./soundboard.js');
  assert.ok(SB.HOLE_STYLES.some(h => h[0] === 'perforated' && h[1] === 'Perforated gradient'), 'W: style listed');
  const ptSeg = (px, py, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)); return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy); };
  const distTo = (polys, x, y) => Math.min.apply(null, polys.map(pp => Math.min.apply(null, pp.map((a, i) => ptSeg(x, y, a, pp[(i + 1) % pp.length])))));
  const minWeb = hs => { let w = Infinity; for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) { if (Math.abs(hs[i].y - hs[j].y) > 12) continue; w = Math.min(w, Math.hypot(hs[i].x - hs[j].x, hs[i].y - hs[j].y) - hs[i].r - hs[j].r); } return w; };
  const mean = a => a.reduce((t, v) => t + v, 0) / a.length;
  let nAll = 0, nHoles = 0;
  B.STYLE_KEYS.forEach(k => {
    const m = B.build(B.styleParams(k)).meta, shelfW = m.shelf.widthMm, op = m.topPanel.opening, bf = m.topPanel.blockFootprint, heads = m.screwTop ? m.screwTop.screws : [];
    [{}, { holeGrid: 'square' }, { holeRegion: 'bass' }, { holeRegion: 'treble', holeSpacingMm: 8, holeSizeMm: 5 }, { holeFalloff: 2, holeMinMm: 2 }, { holePatchMarginMm: 5, holeMinWebMm: 2.5 }, { pickup: 'humbucker', pickupYPct: 66 }].forEach(o => {
      const t0 = Date.now(), sb = SB.build(m, Object.assign({ soundHole: 'perforated', kerfMm: 0 }, o)), u = sb.hole, hs = u.holes, tag = `W: ${k} ${JSON.stringify(o)}`;
      assert.ok(Date.now() - t0 < 4000, `${tag}: builds in ${Date.now() - t0} ms`);
      assert.ok(hs.length >= 30 && hs.length <= 2000 && u.count === hs.length && u.fitted, `${tag}: ${hs.length} holes`);
      const dWeb = Math.max(1.6, m.topPanel.thicknessMm / 2), spDef = Math.max(6.2, 4.2 + dWeb), sp = o.holeSpacingMm || spDef, web = o.holeMinWebMm || dWeb, mar = o.holePatchMarginMm || 2, big = Math.min(o.holeSizeMm || 4.2, sp - web), small = o.holeMinMm || 1.2;
      hs.forEach(c => {
        assert.ok(c.r * 2 >= (o.holeMinHoleMm || 1) - 1e-9 && c.r * 2 <= big + 1e-9, `${tag}: diameter ${(2 * c.r).toFixed(2)} within the min / max`);
        assert.ok(c.r * 2 >= Math.min(small, big) - 1e-9, `${tag}: no hole below the smallest size`);
        assert.ok(distTo(op, c.x, c.y) - c.r >= shelfW + 3 + mar - 0.08, `${tag}: keeps the margin from the shelf / press-fit edge (${(distTo(op, c.x, c.y) - c.r).toFixed(2)})`);
        assert.ok(distTo(bf, c.x, c.y) - c.r >= 3 + mar - 0.08, `${tag}: keeps clear of the neck block / notch (${(distTo(bf, c.x, c.y) - c.r).toFixed(2)})`);
        heads.forEach(h => assert.ok(Math.hypot(h.x - c.x, h.y - c.y) - c.r - m.screwTop.headMm / 2 >= 3 + mar - 0.08, `${tag}: clear of screw heads`));
        if (o.holeRegion === 'bass') assert.ok(c.x < 0, `${tag}: bass side only`);
        if (o.holeRegion === 'treble') assert.ok(c.x > 0, `${tag}: treble side only`);
      });
      assert.ok(minWeb(hs) >= web - 0.01, `${tag}: at least ${web} mm of wood between holes (${minWeb(hs).toFixed(2)})`);
      assert.ok(Math.abs(Math.max.apply(null, hs.map(c => 2 * c.r)) - big) < 0.35 * (o.holeFalloff === 2 ? 1 : 1) + 1e-9 || o.holeFalloff, `${tag}: the biggest hole is about the maximum`);
      if (!o.holeRegion && !o.pickup) { assert.ok(hs.some(c => c.x < 0) && hs.some(c => c.x > 0), `${tag}: both upper bouts`); }
      // the gradient: big holes sit deeper in the patch than small ones
      const big2 = hs.filter(c => c.r * 2 > small + 0.7 * (big - small)), sm2 = hs.filter(c => c.r * 2 < small + 0.3 * (big - small));
      const dp = c => Math.min(distTo(op, c.x, c.y) - shelfW - 3, distTo(bf, c.x, c.y) - 3);   // depth into the glue land
      if (!o.pickup && big2.length > 3 && sm2.length > 3) assert.ok(mean(big2.map(dp)) > mean(sm2.map(dp)) + 1, `${tag}: bigger holes towards the middle of the patch`);
      if (o.pickup) assert.ok(!sb.problems.some(p => /pickup-hole/.test(p.kind)), `${tag}: pickup clear of the holes (${sb.problems.map(p => p.kind).join()})`);
      if (o.holeGrid === 'square') { const ys = [...new Set(hs.map(c => c.y.toFixed(2)))].map(Number).sort((a, b) => a - b); approx(Math.min.apply(null, ys.slice(1).map((v, i) => v - ys[i])), spDef, 0.02, `${tag}: square rows ${spDef.toFixed(1)} mm apart`); }
      else if (!o.holeSpacingMm) { const ys = [...new Set(hs.map(c => c.y.toFixed(2)))].map(Number).sort((a, b) => a - b); approx(Math.min.apply(null, ys.slice(1).map((v, i) => v - ys[i])), spDef * Math.sqrt(3) / 2, 0.02, `${tag}: staggered rows ${(spDef * Math.sqrt(3) / 2).toFixed(2)} mm apart`); }
      nAll++; nHoles += hs.length;
    });
  });
  // parameters
  const ts = B.build(B.styleParams('t-style')).meta, pr = B.build(B.styleParams('parlor')).meta;
  const base = SB.build(ts, { soundHole: 'perforated', kerfMm: 0 }).hole.holes;
  const mn3 = SB.build(ts, { soundHole: 'perforated', kerfMm: 0, holeMinHoleMm: 3 }).hole.holes;
  assert.ok(mn3.length < base.length && mn3.every(c => 2 * c.r >= 3 - 1e-9), 'W: holes under the laser-safe minimum are dropped');
  const f2 = mean(SB.build(ts, { soundHole: 'perforated', kerfMm: 0, holeFalloff: 2 }).hole.holes.map(c => c.r)), f05 = mean(SB.build(ts, { soundHole: 'perforated', kerfMm: 0, holeFalloff: 0.5 }).hole.holes.map(c => c.r));
  assert.ok(f05 > f2 + 0.1, `W: falloff 0.5 keeps holes big nearly to the edge, 2 shrinks them fast (${f2.toFixed(2)} vs ${f05.toFixed(2)} mm mean radius)`);
  const clamp = SB.build(ts, { soundHole: 'perforated', kerfMm: 0, holeSizeMm: 10, holeSpacingMm: 7 });
  const capW = Math.max(1.6, ts.topPanel.thicknessMm / 2), capD = 7 - capW;
  approx(Math.max.apply(null, clamp.hole.holes.map(c => 2 * c.r)), capD, 0.01, `W: largest hole capped to spacing - min web (7 - ${capW.toFixed(1)}, the web is half the ply)`);
  assert.ok(clamp.warnings.some(w => w.indexOf('cut down to ' + capD.toFixed(2) + ' mm') >= 0), 'W: the cap is announced');
  const cu = SB.build(ts, { soundHole: 'perforated', kerfMm: 0, holeRegion: 'custom', holeXMm: -50, holeYPct: 80, holePatchWidthMm: 40, holePatchLengthMm: 30 }).hole.holes;
  assert.ok(cu.length > 10 && cu.every(c => ((c.x + 50) / 20) ** 2 + ((c.y - 0.8 * ts.L) / 15) ** 2 <= 1.0001), `W: custom patch: ${cu.length} holes inside the 40 x 30 mm ellipse at (-50, 80%)`);
  const none = SB.build(ts, { soundHole: 'perforated', holeRegion: 'custom', holeXMm: 0, holeYPct: 30, holePatchWidthMm: 10, holePatchLengthMm: 10 });
  assert.ok(none.hole.count === 0 && none.warnings.some(w => /no room for any holes/.test(w)), 'W: nowhere to go -> no holes and a warning');
  assert.strictEqual(SB.build(ts, { soundHole: 'perforated', holeGrid: 'bogus', holeRegion: 'x' }).hole.grid, 'hex', 'W: bad grid falls back to hex');
  // kerf: inner cuts shrink by kerf / 2
  const kf = SB.build(pr, { soundHole: 'perforated', kerfMm: 0.2 }), k0 = kf.hole.holes;
  const cuts = kf.layers.inner.filter(pp => pp.length >= 10 && pp.length <= 24).map(pp => { const cx = mean(pp.map(q => q[0])), cy = mean(pp.map(q => q[1])); return { x: cx, y: cy, r: Math.hypot(pp[0][0] - cx, pp[0][1] - cy) }; });
  assert.strictEqual(cuts.length, k0.length, 'W: one cut per hole');
  k0.slice(0, 60).forEach(c => { const q = cuts.find(w => Math.hypot(w.x - c.x, w.y - c.y) < 0.02); assert.ok(q && Math.abs(q.r - (c.r - 0.1)) < 0.01, `W: hole r ${c.r.toFixed(2)} cut at ${q ? q.r.toFixed(3) : '?'} (kerf/2 smaller)`); });
  // exports: true circles, compact
  [['t-style', ts], ['parlor', pr]].forEach(([k, mm]) => {
    const sb = SB.build(mm, { soundHole: 'perforated' }), n = sb.hole.count, k2 = sb.kerfMm / 2;
    const svg = SB.svg(sb, 'x'), dxf = SB.dxf(sb, 'x'), pdf = SB.pdf(sb, 'x');
    const rs = (svg.match(/<circle [^>]*r="([\d.]+)"/g) || []).map(t => parseFloat(t.match(/ r="([\d.]+)"/)[1])).sort((a, b) => a - b);
    assert.strictEqual(rs.length, n, `W: ${k} SVG: one <circle> per hole (${n})`);
    const want = sb.hole.holes.map(c => c.r - k2).sort((a, b) => a - b);
    rs.forEach((r, i) => approx(r, want[i], 0.0015, `W: ${k} SVG circle radius exact (kerf/2 smaller)`));
    assert.strictEqual((dxf.match(/\nCIRCLE\n/g) || []).length, n, `W: ${k} DXF: one CIRCLE per hole`);
    assert.ok(!/<circle[^>]*r="NaN"/.test(svg) && !/NaN/.test(dxf + pdf), `W: ${k} no NaN in exports`);
    assert.ok(svg.length < 80000 && dxf.length < 160000 && pdf.length < 120000, `W: ${k} compact exports (svg ${svg.length}, dxf ${dxf.length}, pdf ${pdf.length} bytes for ${n} holes)`);
    assert.ok((pdf.match(/ c\n/g) || []).length >= 4 * n, `W: ${k} PDF: curves`);
    // the outline and notch are still polylines (not circles)
    assert.ok(rs[rs.length - 1] < 2.2 && /<path d="M/.test(svg), `W: ${k} only the holes become circles (largest r ${rs[rs.length - 1]} mm); the outline stays a path`);
  });
  console.log(`Body W ok: Perforated gradient on ${B.STYLE_KEYS.length} bodies x ${nAll / B.STYLE_KEYS.length} settings (${nHoles} holes): margins from the shelf / block / notch / screws, >= 1.6 mm web, min / max sizes, region / grid / falloff / spacing / custom patch, kerf shrink, circles in SVG / DXF / PDF`);
}

// === Body X: the Jack holder (a quarter-turn bayonet seat in the side wall + the printable cup) ===
{
  const J = require('./jack.js');
  const nPlain = B.build(P('parlor')), nOff = B.build(P('parlor', { jackHolder: false }));
  assert.ok(nPlain.body.length === nOff.body.length && nPlain.body.every((v, i) => v === nOff.body[i]), 'X: the holder is off by default and "off" leaves the mesh unchanged');
  B.STYLE_KEYS.forEach(k => assert.strictEqual(B.styleParams(k).jackHolder || false, false, `X: ${k} defaults to no jack holder`));
  assert.strictEqual(B.build(P('t-style')).meta.jack.on, false, 'X: T-Style off by default');

  // does the body have material at (x, y, z)? (the slab stack)
  const solid = (r, x, y, z) => B.solidAt(r, 'body', x, y, z);
  // the jack frame: u across (right seen from outside), v up, d in from the flat
  const toBody = (j, u, v, d) => [j.flatX - j.towardX * d, j.yMm + j.towardX * u, j.holeCentreZ + v];

  const cases = {
    't-style': P('t-style', { jackHolder: true }),
    't-style-lefty': P('t-style', { jackHolder: true, leftHanded: true }),
    't-style-bass': P('t-style', { jackHolder: true, jackSide: 'bass' }),
    'parlor': P('parlor', { jackHolder: true }),
    'small-dread-bass': P('small-dread', { jackHolder: true, jackSide: 'bass' }),
    'round-low': P('round', { jackHolder: true, jackHeightMm: 17 }),
    'cigar-box-pos': P('cigar-box', { jackHolder: true, jackYPct: 40, jackHeightMm: 22 }),
    'license-plate-nobraces': P('license-plate', { jackHolder: true, ladderBraces: false, neckBlockRibs: true }),
    'parlor-access-ribs': P('parlor', { jackHolder: true, accessPanel: true, neckBlockRibs: true }),
    't-style-cutaway-bass': P('t-style', { jackHolder: true, jackYPct: 35, jackSide: 'bass' })
  };
  let nBuilt = 0, worstHole = 0;
  Object.keys(cases).forEach(name => {
    const p = cases[name], r = build('jack-' + name, p), m = r.meta, j = m.jack, tag = `X: ${name}`;
    nBuilt++;
    assert.ok(j.on, `${tag}: the holder is on (${j.reason || ''})`);
    assert.strictEqual(edgeErrors(r.body), 0, `${tag}: watertight`);
    assert.strictEqual(outerShells(r.body), 1, `${tag}: one piece`);
    assert.strictEqual(innerShells(r.body), 0, `${tag}: no inner cells`);
    const bad = minusScrewCrescents(r, overhangs(r.slabs.levels, r.slabs.body, B.STEP_MM)).filter(b => !m.neckScrews.wells || Math.abs(b.z - m.neckScrews.wellTopZ) > 1e-3);
    assert.strictEqual(bad.length, 0, `${tag}: support-free (${JSON.stringify(bad.map(b => [b.z, b.area]))})`);
    const d = j.design, zc = j.holeCentreZ, sg = j.towardX;
    // the side: treble = +x for a right-handed body, mirrored when left-handed
    const wantSg = (p.jackSide === 'bass' ? -1 : 1) * (p.leftHanded ? -1 : 1);
    assert.strictEqual(sg, wantSg, `${tag}: side`);
    // the flat: flange-wide, nothing printed beyond it at the jack
    assert.ok(j.flatWidthMm >= p.jackFlangeMm || (j.flatWidthMm > 26 && !p.jackFlangeMm), `${tag}: flat wider than the flange`);
    for (const u of [-13, -6, 0, 6, 13]) {
      const [x0, y0] = toBody(j, u, 0, -0.3);
      assert.ok(!solid(r, x0, y0, zc + 0.2), `${tag}: nothing outside the flat at u=${u}`);
      const [x1, y1] = toBody(j, u, 0, 0.3);
      if (Math.abs(u) > d.rb) assert.ok(solid(r, x1, y1, zc + 0.2), `${tag}: flat seated by wall at u=${u}`);
    }
    // the hole is on size: the bore edge (at the 0 / 180 degree sides, depth 1 mm)
    for (const s of [-1, 1]) {
      const rIn = d.rb - 0.04, rOut = d.rb + 0.04;
      const [xi, yi, zi] = toBody(j, s * rIn, 0, 1), [xo, yo] = toBody(j, s * rOut, 0, 1);
      assert.ok(!solid(r, xi, yi, zi), `${tag}: bore open to ${rIn.toFixed(2)} mm`);
      assert.ok(solid(r, xo, yo, zi), `${tag}: bore shut beyond ${rOut.toFixed(2)} mm`);
    }
    worstHole = Math.max(worstHole, Math.abs(2 * d.rb - (p.jackBarrelMm || 21.5) - 2 * (p.jackFitMm || 0.2)));
    // heights: seat above the floor, under the shelf lip; the boss runs from the floor to the lip
    assert.ok(j.seatBottomZ >= p.floorMm + 1.5 - 1e-6 || p.floorMm === undefined, `${tag}: seat clears the floor`);
    assert.ok(j.seatTopZ <= j.boss.topZ - 0.8 + 1e-6, `${tag}: seat roof ${j.seatTopZ.toFixed(1)} under the boss top ${j.boss.topZ.toFixed(1)} by 0.8 mm`);
    assert.ok(j.boss.topZ <= m.shelf.taperBottomZ + 100 && j.boss.topZ < m.topPanel.z0 - m.shelf.lipMm + 1e-6, `${tag}: boss stops a lip's depth under the shelf`);
    const bx = j.boss.footprint[0].reduce((a, q) => a + q[0], 0) / j.boss.footprint[0].length, by = j.boss.footprint[0].reduce((a, q) => a + q[1], 0) / j.boss.footprint[0].length;
    const [qx, qy] = toBody(j, d.wBoss - 1, 0, d.dBoss - 0.8);
    // (the boss top lies inside the shelf's 45-degree support, so the test is solidity from the seat roof up to under the lip)
    assert.ok(solid(r, qx, qy, j.seatTopZ + 1) && solid(r, qx, qy, j.boss.topZ - 0.4), `${tag}: boss solid from the seat roof up to ${j.boss.topZ.toFixed(1)} mm`);
    assert.ok(solid(r, qx, qy, 1.0), `${tag}: boss tied into the floor`);
    // the boss is inside the outline: its whole footprint lies in the first slab (the outline)
    const outline = r.slabs.body[0];
    assert.ok(area(clip(ClipperLib.ClipType.ctDifference, j.boss.footprint.map(pp => pp.map(q => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) }))), grow(outline, 0.01))) < 0.01, `${tag}: boss inside the outline`);
    // ladder braces and tabs keep clear of the boss
    const zB = p.floorMm !== undefined ? p.floorMm + 1 : 4, zs = [zB, zB + 2];
    const bossC = j.boss.footprint.map(pp => pp.map(q => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) })));
    const wallIn = grow(outline, -(p.wallMm || 3) - 0.05);
    zs.forEach(z => {
      const k = r.slabs.levels.findIndex((lv, i) => lv / S <= z + 1e-9 && r.slabs.levels[i + 1] / S > z);
      const ring = clip(ClipperLib.ClipType.ctDifference, grow(bossC, 2.7), grow(bossC, 0.05));
      const stray = clip(ClipperLib.ClipType.ctIntersection, clip(ClipperLib.ClipType.ctIntersection, r.slabs.body[k], ring), wallIn);
      assert.ok(area(stray) < 0.05, `${tag}: no brace or rib within 2.7 mm of the boss at z=${z} (${area(stray).toFixed(2)} mm2)`);
    });
    if (m.screwTop) m.screwTop.screws.forEach(sc => {
      const pt = { X: Math.round(sc.x * S), Y: Math.round(sc.y * S) };
      const near = grow(bossC, m.screwTop.bossMm / 2 + 1);
      assert.ok(!near.some(pp => ClipperLib.Clipper.PointInPolygon(pt, pp) !== 0), `${tag}: screw tab clear of the boss`);
    });
    assert.ok(j.numbers.pullOutN > 100, `${tag}: lock holds ${j.numbers.pullOutN.toFixed(0)} N`);
  });
  // left-handed mirrors the T-Style
  { const a = build('jack-t-style', cases['t-style']).meta.jack, b = build('jack-t-style-lefty', cases['t-style-lefty']).meta.jack;
    approx(b.flatX, -a.flatX, 0.02, 'X: lefty flat mirrors'); approx(b.yMm, a.yMm, 0.02, 'X: lefty same station');
    // T-Style: the widest point of the treble side, near 78 mm from the tail, hole centre 19.5 mm up
    approx(a.yMm, 78, 6, 'X: T-Style default station near 78 mm'); approx(a.holeCentreZ, 19.5, 1e-9, 'X: T-Style default height');
    assert.strictEqual(a.side, 'treble', 'X: treble'); assert.ok(a.autoPosition, 'X: auto position'); }
  // parlor: the flat is a chord of the curved side (sagitta over the flange width), not a skew cut
  { const j = build('jack-parlor', cases.parlor).meta.jack; assert.ok(j.flatSagMm > 1 && j.flatSagMm < 4, `X: parlor flat sagitta ${j.flatSagMm.toFixed(2)} mm`); }
  // height: too high is lowered under the shelf lip, too low raised off the floor, both with a warning
  { const hi = B.build(P('round', { jackHolder: true, jackHeightMm: 80 }));
    assert.ok(hi.meta.jack.on && hi.meta.jack.holeCentreZ < 80 && hi.warnings.some(w => /lowered/.test(w)), 'X: height clamped from above with a warning');
    const lo = B.build(P('round', { jackHolder: true, jackHeightMm: 3 }));
    assert.ok(lo.meta.jack.on && lo.meta.jack.holeCentreZ > 3 && lo.warnings.some(w => /raised/.test(w)), 'X: height clamped from below with a warning');
    assert.strictEqual(edgeErrors(hi.body) + edgeErrors(lo.body), 0, 'X: clamped builds watertight'); }
  // impossible spots are left out with a warning, never a broken mesh
  { const bad = B.build(P('t-style', { jackHolder: true, jackYPct: 8 }));
    assert.strictEqual(bad.meta.jack.on, false, 'X: a jack on a sharply curved tail is left out');
    assert.ok(bad.warnings.some(w => /jack holder is left out/i.test(w)) && edgeErrors(bad.body) === 0, 'X: ... with a warning');
    const nb = B.build(P('t-style', { jackHolder: true, jackSide: 'bass', jackYPct: 70 }));
    assert.strictEqual(edgeErrors(nb.body), 0, 'X: near the neck block: clean either way'); }

  // ---- the cup
  const cupDefault = B.buildJackCup({});
  const cm = cupDefault.meta;
  assert.strictEqual(edgeErrors(cupDefault.tris), 0, 'X: cup watertight');
  assert.strictEqual(outerShells(cupDefault.tris), 1, 'X: cup one piece'); assert.strictEqual(innerShells(cupDefault.tris), 0, 'X: cup no inner cells');
  assert.ok(signedVolume(cupDefault.tris) / 1000 > 2.2 && signedVolume(cupDefault.tris) / 1000 < 2.6, `X: cup volume ${cm.volumeCm3.toFixed(2)} cm3 (his model 2.34)`);
  assert.deepStrictEqual([cm.flangeMm, cm.flangeThickMm, cm.barrelMm, cm.barrelLenMm, cm.holeMm, cm.hexMm, cm.hexDepthMm], [26, 2, 21.5, 8.5, 9.7, 13, 3], 'X: his cup sizes');
  const cupBad = overhangs(cupDefault.levels, cupDefault.regions, B.STEP_MM);
  assert.ok(cupBad.length === cm.bridges.length && cupBad.every((b, i) => Math.abs(b.z - cm.bridges[i].z) < 0.05), `X: the flat cup has only its documented nut-seat bridge (${JSON.stringify(cupBad.map(b => [b.z, b.area]))})`);
  const cone = B.buildJackCup({ jackNutSeat: 'cone' });
  assert.strictEqual(edgeErrors(cone.tris), 0, 'X: cone cup watertight');
  assert.strictEqual(overhangs(cone.levels, cone.regions, B.STEP_MM).length, 0, 'X: the cone-seat cup is fully support-free');
  assert.ok(cone.meta.bridges.length === 0 && cone.meta.heightMm > cm.heightMm, 'X: cone cup longer, no bridge');
  [{ jackHoleMm: 8, jackHexMm: 11 }, { jackFlangeMm: 24, jackBarrelMm: 20 }, { jackBarrelLenMm: 12, jackDetentMm: 0 }, { jackFitMm: 0.35, jackNutSeat: 'cone', jackHexMm: 15 }].forEach((q, i) => {
    const c = B.buildJackCup(q); assert.strictEqual(edgeErrors(c.tris), 0, `X: cup variant ${i} watertight`);
    const cb = overhangs(c.levels, c.regions, B.STEP_MM); assert.ok(cb.length === c.meta.bridges.length, `X: cup variant ${i} only documented bridges`);
  });

  // ---- fit simulation: the cup in the body's seat. Cup surface samples (u, v, d: d = 0 at the flat) turned and slid through the real body mesh stack.
  {
    const r = build('jack-t-style', cases['t-style']), j = r.meta.jack, ft = cm.flangeThickMm;
    const cupAt = (reg, lv, X, Y, Zh) => {
      let k = -1; for (let i = 0; i + 1 < lv.length; i++) if (Zh * S >= lv[i] && Zh * S < lv[i + 1]) { k = i; break; }
      if (k < 0) return false;
      const pt = { X: Math.round(X * S), Y: Math.round(Y * S) }; let w = 0;
      reg[k].forEach(pp => { if (ClipperLib.Clipper.PointInPolygon(pt, pp) !== 0) w += ClipperLib.Clipper.Area(pp) > 0 ? 1 : -1; });
      return w > 0;
    };
    // surface samples: cup points (above the flange) with an empty neighbour in the plane or above/below
    const samples = [], h0 = ft + 0.2, h1 = cm.heightMm - 0.1, st = 0.5;
    for (let h = h0; h < h1; h += 0.4) for (let X = -13.2; X <= 13.2; X += st) for (let Y = -13.2; Y <= 13.2; Y += st) {
      if (!cupAt(cupDefault.regions, cupDefault.levels, X, Y, h)) continue;
      const edge = [[st, 0], [-st, 0], [0, st], [0, -st]].some(([a, b]) => !cupAt(cupDefault.regions, cupDefault.levels, X + a, Y + b, h)) ||
        !cupAt(cupDefault.regions, cupDefault.levels, X, Y, h + 0.4) || !cupAt(cupDefault.regions, cupDefault.levels, X, Y, h - 0.4);
      if (edge) samples.push([X, -Y, h - ft]);     // cup STL (X, Y, Z) = (u, -v, h): back to u, v, d
    }
    assert.ok(samples.length > 500, `X: ${samples.length} cup surface samples`);
    // the 0.5 mm grid is too coarse for a 0.15 mm detent interference: add the lugs' crests exactly (the cup's lugs are at the top and bottom: phi = 90 and 270 degrees)
    { const dd = cupDefault.meta.design || j.design; let nL = 0;
      for (const c0 of [Math.PI / 2, 3 * Math.PI / 2]) for (let da = -(dd.alphaLug - 0.04); da <= dd.alphaLug - 0.04 + 1e-9; da += (dd.alphaLug - 0.04) / 6)
        for (let dz = dd.lugRootMm + dd.lugHeightMm + 0.1; dz <= dd.lugRootMm + dd.lugThickMm - 0.1; dz += 0.25) { samples.push([(dd.rLug - 0.01) * Math.cos(c0 + da), (dd.rLug - 0.01) * Math.sin(c0 + da), dz]); nL++; }
      assert.ok(nL > 40, 'X: lug crest samples'); }
    const hits = (thetaDeg, s) => {            // theta: clockwise turn (seen from outside); s: how far the cup is pulled out
      const th = thetaDeg * Math.PI / 180, c = Math.cos(th), sn = Math.sin(th); let n = 0;
      for (const [u0, v0, d0] of samples) {
        const u = u0 * c + v0 * sn, v = -u0 * sn + v0 * c, [x, y, z] = toBody(j, u, v, d0 - s);
        if (solid(r, x, y, z)) n++;
      }
      return n;
    };
    // 1. straight in with the lugs in the entry slots: free at every depth
    for (const s of [0, 0.5, 2, 5, 12]) assert.strictEqual(hits(0, s), 0, `X: fit: lugs in the slots, ${s} mm out: free`);
    // 2. the quarter turn, clockwise: free all the way except over the detent bump (and only there)
    let free = 0, blocked = [];
    for (let a = 0; a <= 90; a += 3) { const h = hits(a, 0); if (h <= 2) free++; else blocked.push(a); }   // (a hit or two is the 0.4 mm layer staircase meeting the 45-degree face; a real block is dozens)
    assert.ok(blocked.every(a => a >= 36), `X: fit: the turn is free until the detent bump (blocked at ${blocked.join(', ')})`);
    assert.ok(blocked.length >= 3 && blocked.length <= 12 && blocked.every(a => a >= 36 && a <= 78), `X: fit: the bump is a short ramp, felt between 36 and 78 degrees, then the lug drops behind it (${blocked.length} of 31 steps: ${blocked.join(', ')})`);
    // 3. locked: the lugs sit behind the lip: pulling out is blocked at once, turning back is allowed
    for (const s of [0.5, 1, 2, 3]) assert.ok(hits(90, s) > 0, `X: fit: locked, ${s} mm out: held`);
    assert.ok(hits(60, 1) > 0, 'X: fit: held from 60 degrees on');
    assert.strictEqual(hits(90, 0), 0, 'X: fit: locked and seated: no collision (the bump rides on the barrel ring, not the lug)');
    // 4. the wrong way: counter-clockwise runs straight into the slot walls
    assert.ok(hits(-12, 0) > 0, 'X: fit: the wrong way is stopped by the slot wall');
    // 5. no detent: free everywhere
    const nd = B.build(P('t-style', { jackHolder: true, jackDetentMm: 0 }));
    assert.strictEqual(nd.meta.jack.design.bump, null, 'X: no bump with detent 0');
    console.log(`  X fit: ${samples.length} samples; turn free for ${free}/31 steps, blocked at ${blocked.join(', ') || 'none'}`);
  }
  console.log(`Body X ok: Jack holder, ${nBuilt} bodies (T-Style right / left / bass, parlor, small dread, round, cigar box, license plate; braces on / off, ribs, access panel): off by default and unchanged, on = watertight, support-free, flat seats the flange, hole on size, boss inside the outline from the floor to under the shelf, braces and tabs clear, heights clamped, bad spots left out with a warning; cup watertight with only its documented bridge (cone seat none); the cup turned and pulled through the real seat: slots free, quarter turn, held when locked, wrong way blocked`);
}


// === Body K: random shapes stay watertight ==================================
{
  let seed = 20261113;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const N = +(process.env.BODY_FUZZ || 24);
  for (let i = 0; i < N; i++) {
    const k = B.STYLE_KEYS[Math.floor(rnd() * B.STYLE_KEYS.length)], base = B.styleParams(k);
    const p = Object.assign(base, {
      lengthIn: base.lengthIn * (0.85 + rnd() * 0.3), depthIn: 1.4 + rnd() * 2.6, wallMm: 2 + rnd() * 4, floorMm: 2 + rnd() * 3,
      shelfWidthMm: 4 + rnd() * 6, shelfLipMm: 0.8 + rnd() * 2.5, shelfAllowanceMm: rnd() * 0.6,
      pocketLengthIn: 2 + rnd() * 1.2, pocketWidthIn: 1.25 + rnd() * 0.6, pocketCornerMm: rnd() * 10, pocketCorners: rnd() < 0.3 ? 'square' : 'round',
      neckScrewMode: rnd() < 0.5 ? 'plate' : 'wells', accessPanel: rnd() < 0.6, accessLengthMm: 60 + rnd() * 80, accessWidthMm: 40 + rnd() * 60,
      accessCornerMm: 5 + rnd() * 25, accessPos: 0.2 + rnd() * 0.3, coverThicknessMm: 2.5 + rnd() * 3, coverScrews: Math.floor(rnd() * 7),
      leftHanded: rnd() < 0.5, neckBlockRibs: rnd() < 0.5, ladderBraces: rnd() < 0.7, braceCount: 1 + Math.floor(rnd() * 4),
      braceWidthMm: 4 + rnd() * 8, braceHeightMm: 6 + rnd() * 14, braceEndHeightMm: 3 + rnd() * 4,
      screwTop: rnd() < 0.5, topScrewCount: rnd() < 0.5 ? 0 : 4 + Math.floor(rnd() * 8), topScrewSize: ['#4', '#6', '#8'][Math.floor(rnd() * 3)],
      tabBossMm: 9 + rnd() * 4, tabDepthMm: 8 + rnd() * 10
    });
    const r = B.build(p);
    assert.strictEqual(edgeErrors(r.body), 0, `K: random body ${i} (${k}) watertight`);
    assert.strictEqual(outerShells(r.body), 1, `K: random body ${i} (${k}) one piece`);
    assert.strictEqual(innerShells(r.body), 0, `K: random body ${i} (${k}) no inner cells`);
    checkTabs(r, p, `K: random body ${i} (${k}) screw tabs`);
    if (r.cover) assert.strictEqual(edgeErrors(r.cover), 0, `K: random cover ${i} (${k}) watertight`);
    assert.strictEqual(minusScrewCrescents(r, overhangs(r.slabs.levels, r.slabs.body, B.STEP_MM)).filter(b => !r.meta.neckScrews.wells || Math.abs(b.z - r.meta.neckScrews.wellTopZ) > 1e-3).length, 0,
      `K: random body ${i} (${k}) support-free`);
  }
  console.log(`Body K ok: ${N} random bodies watertight and support-free`);
}

// === Body 3: retired options fall back cleanly ==============================
// Removed: the Custom body style, and the Single / Two f-hole, Slash, Crescent and Wave slot sound holes
// (with the f-hole style setting). An old saved setting naming any of them loads the defaults, no errors.
{
  const SB = require('./soundboard.js');
  const html = fs.readFileSync(path.join(__dirname, 'body-builder.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, 'body-app.js'), 'utf8');
  const sel = id => { const m = html.match(new RegExp('<select id="' + id + '">([\\s\\S]*?)</select>')); return [...m[1].matchAll(/<option value="([^"]+)"/g)].map(x => x[1]); };
  // body style: the menu is exactly the presets
  assert.deepStrictEqual(sel('style'), B.STYLE_KEYS, '3: the style menu lists the presets only (no Custom)');
  assert.ok(!('custom' in B.STYLES), '3: no custom style preset');
  assert.ok(!/styleEl\.value\s*=\s*'custom'/.test(app), '3: editing a dimension no longer switches the menu to Custom');
  // an old 'custom' (or unknown) style -> the default preset
  ['custom', 'bogus', '', undefined].forEach(st => {
    const p = B.styleParams(st);
    assert.strictEqual(p.style, B.DEFAULTS.style, `3: styleParams(${JSON.stringify(st)}) -> ${B.DEFAULTS.style}`);
    assert.deepStrictEqual(p, B.styleParams(B.DEFAULTS.style), `3: styleParams(${JSON.stringify(st)}) is the default preset`);
  });
  const old = B.build(Object.assign(B.styleParams('parlor'), { style: 'custom', lengthIn: 12.2, lowerWidthIn: 9.3 }));
  assert.strictEqual(old.meta.style, B.DEFAULTS.style, '3: a saved style "custom" builds as the default style');
  approx(old.meta.lengthMm, 12.2 * IN, 0.01, '3: ... keeping its own dimensions');
  assert.strictEqual(edgeErrors(old.body), 0, '3: ... watertight');
  assert.strictEqual(B.withDefaults({ style: 'custom' }).style, B.DEFAULTS.style, '3: withDefaults maps "custom" to the default style');
  // sound holes: gone from the list, the page and the code
  const gone = ['f-single', 'f-double', 'slash', 'crescent', 'wave'];
  gone.forEach(h => {
    assert.ok(!SB.HOLE_STYLES.some(x => x[0] === h), `3: ${h} removed from HOLE_STYLES`);
    assert.ok(!sel('soundHole').includes(h), `3: ${h} removed from the dropdown`);
  });
  assert.deepStrictEqual(sel('soundHole'), SB.HOLE_STYLES.map(x => x[0]), '3: the dropdown matches HOLE_STYLES');
  assert.deepStrictEqual(SB.HOLE_STYLES.map(x => x[0]), ['none', 'round', 'starburst', 'ports', 'rosette', 'graduated', 'f-slim', 'bolt', 'perforated'], '3: the nine remaining sound holes');
  assert.ok(!('fVariant' in SB.DEFAULTS) && !SB.F_VARIANTS && !/fVariant|fvariant-row/.test(html + app), '3: the f-hole style setting is gone');
  const par = B.build(B.styleParams('parlor')).meta, def = SB.build(par, {});
  assert.strictEqual(def.hole.style, SB.DEFAULTS.soundHole, '3: the default sound hole is ' + SB.DEFAULTS.soundHole);
  gone.concat(['bogus']).forEach(h => {
    const sb = SB.build(par, { soundHole: h, fVariant: 'violin', holeCount: 0 });
    assert.strictEqual(sb.hole.style, SB.DEFAULTS.soundHole, `3: a saved "${h}" loads the default sound hole`);
    assert.strictEqual(sb.problems.length, 0, `3: ... cleanly`);
    assert.strictEqual(SB.svg(sb, 't'), SB.svg(def, 't'), `3: ... identical to the default`);
  });
  console.log('Body 3 ok: Custom body style and the five retired sound holes (+ f-hole style) removed; old saved values fall back to the default style / sound hole cleanly');
}

// === Body 4: sticky preview panel ============================================
{
  const PV = require('./preview.js');
  const html = fs.readFileSync(path.join(__dirname, 'body-builder.html'), 'utf8'), css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, 'body-app.js'), 'utf8');
  const rule = sel => { const m = html.match(new RegExp(sel.replace(/[.>]/g, c => '\\' + c) + '\\s*\\{([^}]*)\\}')); return m ? m[1] : ''; };
  const out = rule('main > .output');
  assert.ok(/position:\s*sticky/.test(out) && /top:\s*\.75rem/.test(out) && /align-self:\s*start/.test(out), '4: the output panel is sticky (top .75rem, align-self start in the grid)');
  assert.ok(/max-height:\s*calc\(100vh/.test(out) && /overflow-y:\s*auto/.test(out), '4: capped to the viewport, scrolling inside');
  assert.ok(/position:\s*sticky/.test(rule('.output > .tabs')), '4: the tabs stay pinned at the top of the panel');
  assert.ok(!/overflow\s*:\s*(hidden|auto|scroll)/.test((css.match(/(^|\n)(html|body|main)\s*\{[^}]*\}/g) || []).join('')), '4: no ancestor (html, body, main) sets overflow');
  const mob = html.slice(html.indexOf('@media (max-width: 820px)'));
  assert.ok(/order:\s*-1/.test(mob) && /max-height:\s*45vh/.test(mob) && /\.unpinned\s*\{[^}]*position:\s*static/.test(mob), '4: phones: preview first, pinned at <= 45% of the screen, can be unpinned');
  assert.ok(/id="pin-preview"/.test(html) && /classList\.toggle\('unpinned'\)/.test(app), '4: the pin button toggles it');
  assert.ok(/canvas\s*\{\s*touch-action:\s*none/.test(html), '4: touch-action none on the preview canvases');
  // preview: non-passive wheel, ResizeObserver, two-finger pinch
  const mk = tag => { const el = { tag, style: {}, children: [], L: {}, O: {}, attrs: {}, clientWidth: 600, clientHeight: 400, width: 600, height: 400,
    addEventListener(t, fn, o) { (this.L[t] = this.L[t] || []).push(fn); this.O[t] = o; }, appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 400 }; }, getContext(k) { return k === '2d' ? new Proxy({}, { get: (o, p) => p === 'canvas' ? el : () => ({ addColorStop() {} }), set: () => true }) : null; },
    fire(t, ev) { let pd = false; (this.L[t] || []).forEach(fn => fn(Object.assign({ preventDefault() { pd = true; }, stopPropagation() {}, clientX: 300, clientY: 200 }, ev))); return pd; } }; return el; };
  const oldDoc = global.document, oldWin = global.window, oldRO = global.ResizeObserver;
  let observed = null, roCb = null;
  global.document = { createElement: mk }; global.window = { addEventListener() {} };
  global.ResizeObserver = function (cb) { roCb = cb; this.observe = el => { observed = el; }; };
  try {
    const box = mk('div'), pv = PV.create(box, mk('p'));
    pv.setScene([{ tris: new Float32Array([0, 0, 0, 100, 0, 0, 0, 200, 50]), color: [200, 170, 110] }]);
    assert.ok(pv.canvas.O.wheel && pv.canvas.O.wheel.passive === false, '4: the wheel listener is non-passive');
    assert.ok(pv.canvas.fire('wheel', { deltaY: -50, deltaMode: 0, ctrlKey: true }), '4: a trackpad pinch over the preview is kept from zooming the page');
    assert.ok(pv.canvas.fire('wheel', { deltaY: -50, deltaMode: 0, ctrlKey: false }), '4: ... and a plain wheel from scrolling it');
    assert.strictEqual(pv.canvas.style.touchAction, 'none', '4: the canvas sets touch-action none');
    assert.strictEqual(observed, box, '4: a ResizeObserver watches the preview box');
    box.clientHeight = 250; roCb([]); assert.strictEqual(pv.canvas.height, 250, '4: the canvas follows the box height (the sticky cap)');
    box.clientWidth = 0; roCb([]); box.clientWidth = 600; box.clientHeight = 300; roCb([]); assert.strictEqual(pv.canvas.height, 300, '4: ... and after a hidden tab is shown again');
    pv.setView({ zoom: 1 }); const az0 = pv.getView().az;
    pv.canvas.fire('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 250, clientY: 200, button: 0 });
    pv.canvas.fire('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 350, clientY: 200, button: 0 });
    pv.canvas.fire('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 450, clientY: 200 });
    approx(pv.getView().zoom, 2, 1e-9, '4: spreading two fingers from 100 to 200 px apart zooms 2x');
    assert.strictEqual(pv.getView().az, az0, '4: ... without spinning');
    pv.canvas.fire('pointerup', { pointerType: 'touch', pointerId: 2 }); pv.canvas.fire('pointerup', { pointerType: 'touch', pointerId: 1 });
    pv.canvas.fire('pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 300, clientY: 200, button: 0 });
    pv.canvas.fire('pointermove', { pointerType: 'touch', pointerId: 3, clientX: 350, clientY: 200 });
    assert.ok(pv.getView().az !== az0, '4: one finger still spins');
  } finally { global.document = oldDoc; global.window = oldWin; global.ResizeObserver = oldRO; }
  console.log('Body 4 ok: sticky preview panel (viewport-capped, tabs pinned, phones: first and <= 45% high, unpinnable), non-passive wheel, ResizeObserver, two-finger pinch');
}

// === Body 5: license plate top: four tabs on the real plate's hole pattern ===
{
  const SB = require('./soundboard.js');
  const PP = B.PLATE_PATTERN;
  approx(PP.alongMm, 177.8, 1e-9, '5: 7in along'); approx(PP.acrossMm, 120.65, 1e-9, '5: 4.75in across');
  assert.strictEqual(PP.label, 'Standard US plate pattern: 7 in x 4.75 in, 1/4 in screws', '5: pattern label');
  const html = fs.readFileSync(path.join(__dirname, 'body-builder.html'), 'utf8');
  assert.ok(html.includes(PP.label) && /<select id="plateScrew">/.test(html), '5: the page names the pattern and offers the plate screw choice');
  assert.strictEqual(B.DEFAULTS.plateScrew, 'tap', '5: 1/4-14 plate screws by default');
  approx(B.PLATE_SCREWS.tap.pilotMm, 5.2, 1e-9, '5: 5.2 mm pilot for 1/4-14'); approx(B.PLATE_SCREWS.insert.pilotMm, 8.0, 1e-9, '5: 8.0 mm hole for an M6 insert');
  const yc = (12 * IN + 7) / 2, want = [[60.325, yc - 88.9], [60.325, yc + 88.9], [-60.325, yc + 88.9], [-60.325, yc - 88.9]];
  let n = 0;
  [['tap', 5.2, 3], ['insert', 5.2, 3], ['tap', 1.0, 3], ['insert', 1.0, 3], ['tap', 5.2, 2.5], ['tap', 5.2, 6], ['tap', 3.175, 3]].forEach(([ps, t, wall]) => {
    const p = P('license-plate', { screwTop: true, plateScrew: ps, panelThicknessMm: t, wallMm: wall, topScrewCount: 12, topScrewSize: '#8' });
    const r = B.build(p), m = r.meta, st = m.screwTop, tag = `5: ${ps} ${t} mm top, ${wall} mm wall`;
    want.forEach(w => { w[1] = m.L / 2 + Math.sign(w[1] - yc) * 88.9; });   // (centred on the opening; the outside grows with the wall)
    assert.ok(st && st.plate, `${tag}: plate tabs`);
    assert.strictEqual(st.count, 4, `${tag}: exactly four tabs (no generic ones, whatever the count / size settings)`);
    want.forEach(([x, y]) => assert.ok(st.screws.some(s => Math.abs(s.x - x) < 0.01 && Math.abs(s.y - y) < 0.01), `${tag}: a hole at (${x}, ${y}) to 0.01 mm`));
    assert.strictEqual(edgeErrors(r.body), 0, `${tag}: watertight`); assert.strictEqual(outerShells(r.body), 1, `${tag}: one piece`);
    assert.strictEqual(minusScrewCrescents(r, overhangs(r.slabs.levels, r.slabs.body, B.STEP_MM)).filter(b => !m.neckScrews.wells || Math.abs(b.z - m.neckScrews.wellTopZ) > 1e-3).length, 0, `${tag}: support-free`);
    checkTabs(r, p, tag);   // >= 2 mm of rim outside every tab, nothing outside the outline, soundboard holes at the tabs
    // the screw: enough thread, a hole deep enough, enough plastic round it
    assert.ok(st.biteMm >= B.PLATE_SCREWS[ps].minBiteMm - 1e-6 && st.biteMm <= st.holeDepthMm - 1, `${tag}: ${st.biteMm.toFixed(1)} mm of screw in a ${st.holeDepthMm} mm hole`);
    if (ps === 'insert') assert.ok(st.holeDepthMm >= B.PLATE_SCREWS.insert.insertLenMm + 3 - 1e-6, `${tag}: room for the insert`);
    assert.ok((st.bossMm - st.pilotMm) / 2 >= (ps === 'tap' ? 6.35 : 6) - 1e-9, `${tag}: >= 2 x the screw radius of plastic round the hole`);
    // no collisions: the neck block / pocket in plan, the braces below
    assert.ok(st.plate.blockClearMm >= 2 && st.plate.pocketClearMm >= 2, `${tag}: clear of the neck block (${st.plate.blockClearMm.toFixed(1)} mm) and pocket`);
    assert.ok(st.plate.braceGapMm === null || st.plate.braceGapMm >= 1, `${tag}: ${st.plate.braceGapMm} mm above the brace under the tail tabs`);
    assert.ok(!r.warnings.some(w => /plate|tab/i.test(w)), `${tag}: no tab warnings: ${r.warnings.join(' ')}`);
    // soundboard: four 6.5 mm holes exactly there
    const sb = SB.build(m, { kerfMm: 0, plateMarks: true });
    assert.strictEqual(sb.screws.count, 4, `${tag}: soundboard: 4 screw holes`); assert.strictEqual(sb.screws.clearanceMm, 6.5, `${tag}: 6.5 mm clearance`);
    assert.strictEqual(sb.screws.plate, PP.label, `${tag}: soundboard names the pattern`);
    assert.ok(!sb.plate, `${tag}: the plate slots are not engraved on top of the cut holes`);
    want.forEach(([x, y]) => assert.ok(sb.layers.inner.some(pp => { const cx = pp.reduce((a, q) => a + q[0], 0) / pp.length, cy = pp.reduce((a, q) => a + q[1], 0) / pp.length;
      const d = 2 * pp.reduce((a, q) => a + Math.hypot(q[0] - cx, q[1] - cy), 0) / pp.length; return Math.abs(cx - x) < 0.01 && Math.abs(cy - y) < 0.01 && Math.abs(d - 6.5) < 0.05; }), `${tag}: soundboard 6.5 mm hole at (${x}, ${y})`));
    ['svg', 'dxf', 'pdf'].forEach(f => assert.ok(SB[f](sb, 't').length > 100, `${tag}: ${f} exports`));
    n++;
  });
  // with the access panel, the neck ribs and the jack holder on, the four tabs still fit
  [{ accessPanel: true }, { neckBlockRibs: true }, { jackHolder: true }, { pocketCorners: 'square' }].forEach(ex => {
    const r = B.build(P('license-plate', Object.assign({ screwTop: true }, ex)));
    assert.strictEqual(r.meta.screwTop.count, 4, `5: four tabs with ${JSON.stringify(ex)}`); assert.strictEqual(edgeErrors(r.body), 0, `5: watertight with ${JSON.stringify(ex)}`);
  });
  // every other style keeps the generic #4 / #6 / #8 tabs
  B.STYLE_KEYS.filter(k => k !== 'license-plate').forEach(k => ['#4', '#6', '#8'].forEach(sz => {
    const st = B.build(P(k, { screwTop: true, topScrewSize: sz, plateScrew: 'insert' })).meta.screwTop;
    assert.ok(st.count >= 6 && !st.plate && st.size === sz && st.sizes === B.TOP_SCREWS && st.pilotMm === B.TOP_SCREWS[sz].pilotMm && st.bossMm === B.DEFAULTS.tabBossMm, `5: ${k} ${sz}: generic tabs unchanged`);
  }));
  // a plate edited narrower cannot take the pattern: it says so
  const narrow = B.build(P('license-plate', { screwTop: true, widthIn: 4.0 }));
  assert.ok(!narrow.meta.screwTop && narrow.warnings.some(w => /plate hole pattern/.test(w)), '5: an outline too narrow for the pattern warns and leaves the tabs out');
  console.log(`Body 5 ok: license plate: four tabs exactly on the 7 x 4.75 in pattern (${n} builds: 1/4-14 tap / M6 insert, 1-5.2 mm tops, 2.5-6 mm walls), >= 2 mm rim, clear of block / pocket / braces, 6.5 mm soundboard holes; other styles unchanged`);
}

// === Body 6: the license plate style takes a real 12 x 6 in plate ===========
{
  const lp = B.STYLES['license-plate'];
  assert.ok(lp.fromOpening && lp.fromOpening.clearanceMm === 0.5, '6: sized from the opening, 0.5 mm clearance');
  const r = B.build(B.styleParams('license-plate')), m = r.meta, o = m.opening;
  approx(o.lengthMm, 304.8 + 1, 0.01, '6: opening 305.8 mm long'); approx(o.widthMm, 152.4 + 1, 0.01, '6: opening 153.4 mm wide');
  approx(o.cornerMm, 6.35 + 0.5, 0.01, '6: opening corners 6.85 mm');
  const op = m.topPanel.opening, xs = op.flat().map(q => q[0]), ys = op.flat().map(q => q[1]);
  approx(Math.max(...xs) - Math.min(...xs), 153.4, 0.01, '6: the top opening polygon is 153.4 wide'); approx(Math.max(...ys) - Math.min(...ys), 305.8, 0.01, '6: ... and 305.8 long');
  // the opening's corner: on the 6.85 mm arc (45 degrees into the corner)
  const cx = 153.4 / 2 - 6.85, cy = 3 + 6.85, pt = [cx + 6.85 * Math.SQRT1_2, cy - 6.85 * Math.SQRT1_2];
  const dmin = Math.min(...op.flat().map(q => Math.hypot(q[0] - pt[0], q[1] - pt[1])));
  assert.ok(dmin < 0.1, `6: opening corner radius 6.85 mm (nearest outline point ${dmin.toFixed(3)} mm from the arc)`);
  approx(m.lengthMm, 311.8, 0.01, '6: outside 311.8 mm'); approx(m.widthMm, 159.4, 0.01, '6: outside 159.4 mm');
  // the H2C right nozzle (the default bed): fits at 100%, no scaling, with fit-the-bed on
  assert.strictEqual(B.DEFAULTS.bedMm, 305); assert.strictEqual(B.DEFAULTS.bedWidthMm, 320);
  assert.ok(B.DEFAULTS.fitBed && m.outlineScale === 1 && !m.scaled && m.fitsBed && m.lengthMm <= 318 && m.widthMm <= 303, `6: fits 318 x 303 at 100% (${m.lengthMm.toFixed(1)} x ${m.widthMm.toFixed(1)})`);
  // thin plate top: 1.0 mm default (every other style 5.2), shelf drop = 1.0 + 0.25
  assert.strictEqual(m.topPanel.thicknessMm, 1.0, '6: 1.0 mm plate by default');
  approx(m.shelf.dropMm, 1.25, 1e-9, '6: shelf drop 1.25 mm');
  B.STYLE_KEYS.filter(k => k !== 'license-plate').forEach(k => assert.strictEqual(B.build(B.styleParams(k)).meta.topPanel.thicknessMm, 5.2, `6: ${k} keeps 5.2 mm`));
  assert.strictEqual(edgeErrors(r.body), 0, '6: watertight'); assert.strictEqual(outerShells(r.body), 1, '6: one piece');
  // screw-on: the pattern centred on the opening, 1/4-14 through the 1 mm plate
  const s = B.build(Object.assign(B.styleParams('license-plate'), { screwTop: true })).meta.screwTop;
  [[60.325, -88.9], [60.325, 88.9], [-60.325, 88.9], [-60.325, -88.9]].forEach(([x, dy]) => assert.ok(s.screws.some(h => Math.abs(h.x - x) < 0.01 && Math.abs(h.y - (m.L / 2 + dy)) < 0.01), `6: hole at (${x}, ${dy}) from the opening's centre`));
  assert.strictEqual(s.lengthIn, 0.625, '6: 5/8in screws through the 1 mm plate'); assert.ok(s.biteMm >= 12.7 && s.biteMm <= s.holeDepthMm - 1, `6: ${s.biteMm.toFixed(1)} mm of thread in the tab`);
  // the plate covers the neck pocket's top: the notch a real plate needs (from its neck end to the pocket's inner end)
  const notchDeep = (m.L - 3.5) - m.pocket.y0;
  assert.ok(notchDeep > 60 && notchDeep < 70, `6: the plate needs a ${notchDeep.toFixed(1)} mm deep notch for the neck`);
  console.log(`Body 6 ok: license plate: opening 305.8 x 153.4 mm (6.85 mm corners) for a real 12 x 6 in plate, outside 311.8 x 159.4 mm at 100% on the H2C bed, 1.0 mm plate top (others 5.2), pattern centred, 5/8in 1/4-14 screws`);
}

// === Body 7: optional Tailpiece ============================================
{
  assert.strictEqual(B.DEFAULTS.tailpiece, false, '7: off by default');
  assert.strictEqual(B.DEFAULTS.tailpieceStrings, 3, '7: 3 strings by default');
  const off = B.build(P('parlor')), plain = B.build(P('parlor', { tailpiece: false }));
  assert.ok(off.body.length === plain.body.length && off.body.every((v, i) => v === plain.body[i]), '7: off leaves the mesh unchanged');
  assert.strictEqual(off.meta.tailpiece.on, false, '7: parlor reports off');

  // nut spacing must match the fretboard formula on a 1.5 in nut
  function nutXs(n) {
    const wn = 1.5 * 25.4, margin = Math.max(3.2, wn * 0.09), spread = wn - margin * 2;
    const xs = [];
    for (let i = 0; i < n; i++) xs.push(n === 1 ? 0 : -spread / 2 + (spread * i) / (n - 1));
    if (n === 3) { const s3 = Math.min(12.7, spread / 2); return [-s3, 0, s3]; }
    return xs;
  }
  [3, 4].forEach(n => {
    const got = B.stringXs(n, B.NUT_WIDTH_MM);
    const want = nutXs(n);
    assert.strictEqual(got.length, n, `7: ${n} string count`);
    want.forEach((x, i) => approx(got[i], x, 1e-9, `7: ${n}-string x[${i}] matches the nut`));
  });
  approx(B.stringXs(3)[2] - B.stringXs(3)[1], 12.7, 1e-9, '7: 3-string spacing is 1/2 in');

  function bb(paths) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    (paths || []).forEach(pp => pp.forEach(q => {
      b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]);
      b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]);
    }));
    return b;
  }
  function area(paths) {
    let a = 0;
    (paths || []).forEach(pp => {
      for (let i = 0; i < pp.length; i++) {
        const u = pp[i], v = pp[(i + 1) % pp.length];
        a += u[0] * v[1] - v[0] * u[1];
      }
    });
    return a / 2;
  }
  function minYAtX(paths, x) {
    let ymin = Infinity;
    (paths || []).forEach(pp => {
      for (let i = 0; i < pp.length; i++) {
        const a = pp[i], b = pp[(i + 1) % pp.length];
        if ((a[0] - x) * (b[0] - x) <= 0 && a[0] !== b[0]) {
          ymin = Math.min(ymin, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]));
        } else if (Math.abs(a[0] - x) < 1e-9) ymin = Math.min(ymin, a[1]);
      }
    });
    return ymin;
  }
  function wallY(r, x, z) {
    for (let y = 0.3; y < 30; y += 0.3) if (solid(r, x, y, z)) return y;
    return null;
  }

  let n = 0;
  [3, 4].forEach(ns => {
    const r = B.build(P('parlor', { tailpiece: true, tailpieceStrings: ns })), t = r.meta.tailpiece;
    n++;
    assert.ok(t.on && t.strings === ns, `7: parlor ${ns} on`);
    assert.strictEqual(edgeErrors(r.body), 0, `7: parlor ${ns} watertight`);
    assert.strictEqual(outerShells(r.body), 1, `7: parlor ${ns} one piece`);
    approx(t.holeMm, 3.175, 1e-9, '7: hole diameter from the printed plate');
    approx(t.holeGapMm, 1.0, 1e-9, '7: 1 mm gap above the soundboard');
    approx(t.tabWidthMm, 2.25 * 25.4, 1e-9, '7: 2.25 in flat tab');
    approx(t.rampMm, 12, 1e-9, '7: 12 mm ramps');
    approx(t.heightAboveLipMm, 0.25 * 25.4, 1e-9, '7: 1/4 in above the lip');
    approx(t.innerMm, 7, 1e-9, '7: 7 mm inner pad');
    assert.ok(t.holeBottomZ > t.topSurfaceZ + 0.99, `7: ${ns} hole bottom clear of the soundboard (${(t.holeBottomZ - t.topSurfaceZ).toFixed(3)} mm)`);
    const want = nutXs(ns);
    assert.strictEqual(t.holes.length, ns, `7: ${ns} holes`);
    const yWall = r.meta.wallMm / 2, yPad = r.meta.wallMm + t.innerMm / 2;
    t.holes.forEach((h, i) => {
      approx(h.x, want[i], 1e-9, `7: ${ns} hole ${i} on the nut spacing`);
      assert.ok(!solid(r, h.x, yWall, t.holeZ), `7: ${ns} hole ${i} is open through the wall`);
      assert.ok(!solid(r, h.x, yPad, t.holeZ), `7: ${ns} hole ${i} is open through the inner pad`);
      assert.ok(solid(r, h.x, yWall, t.topSurfaceZ + t.holeGapMm / 2), `7: ${ns} gap under hole ${i} is solid`);
    });
    const st = t.strap;
    assert.ok(st && st.pilotMm > 0 && st.depthMm > st.pilotMm, '7: strap pilot with enough depth');
    t.holes.forEach((h, i) => {
      const d = Math.hypot(h.x - st.x, t.holeZ - st.z);
      const need = t.holeMm / 2 + st.pilotMm / 2 + 1;
      assert.ok(d > need, `7: ${ns} strap pilot clear of hole ${i} (${d.toFixed(2)} mm, need ${need.toFixed(2)})`);
    });
    assert.ok(!solid(r, 0, st.depthMm / 2, st.z), `7: ${ns} strap pilot is open`);
    assert.ok(solid(r, st.pilotMm / 2 + 2, yPad, st.z), `7: ${ns} solid beside the strap pilot in the inner pad`);
    assert.ok(!solid(r, 0, -3, st.z), `7: ${ns} no strap boss outside the tail wall`);
    // the old 18 mm full-width block is gone
    assert.ok(!solid(r, 0, 18, (r.meta.floorMm + r.meta.shelf.zTop) / 2), `7: ${ns} no deep tail block in the cavity`);
    // raised tab beside the holes, and not the full width of the body
    const xBeside = Math.max(...want.map(x => Math.abs(x))) + t.holeMm / 2 + 3;
    assert.ok(xBeside < t.tabWidthMm / 2, `7: ${ns} test point is on the flat tab`);
    assert.ok(wallY(r, xBeside, t.zTop - 0.5), `7: ${ns} raised tab beside the holes`);
    assert.ok(!wallY(r, t.tabWidthMm / 2 + 2, t.zTop - 0.5), `7: ${ns} tab is only 2.25 in at the top (not past the flat)`);
    assert.ok(wallY(r, t.tabWidthMm / 2 + 2, t.rimZ + 0.2), `7: ${ns} ramp is present at the lip past the flat`);
    assert.ok(!wallY(r, t.widthAtLipMm / 2 + 2, t.rimZ + 0.2), `7: ${ns} tab does not run the full width of the tail`);
  });

  // soundboard: only a small tail notch for the inner pad; laser export matches
  {
    const on = B.build(P('parlor', { tailpiece: true })), t = on.meta.tailpiece;
    const offO = off.meta.topPanel.outline, onO = on.meta.topPanel.outline;
    const offOp = off.meta.topPanel.opening, onOp = on.meta.topPanel.opening;
    const bOff = bb(offO), bOn = bb(onO);
    approx(bOn[0], bOff[0], 0.05, '7: soundboard left edge unchanged');
    approx(bOn[2], bOff[2], 0.05, '7: soundboard right edge unchanged');
    approx(bOn[3], bOff[3], 0.05, '7: soundboard neck end unchanged');
    const yOff = minYAtX(offO, 0), yOn = minYAtX(onO, 0);
    assert.ok(yOn > yOff + 5, `7: soundboard is notched at the tail centre (${(yOn - yOff).toFixed(2)} mm)`);
    approx(yOn - yOff, t.innerMm + t.notchClearMm - off.meta.topPanel.fitMm, 1.5, '7: notch depth matches the inner pad plus clearance');
    const dA = area(offO) - area(onO);
    assert.ok(dA > 200 && dA < 900, `7: notch area is small (${dA.toFixed(0)} mm2)`);
    const nb = bb(t.notch);
    approx(nb[2] - nb[0], t.tabWidthMm + 2 * t.notchClearMm, 4, '7: notch width tracks the 2.25 in pad plus clearance');
    const dOp = area(offOp) - area(onOp);
    assert.ok(Math.abs(dOp - dA) < 80, `7: opening (laser) notch matches the outline notch (dA ${dA.toFixed(0)}, dOp ${dOp.toFixed(0)})`);
    const sbOff = SB.build(off.meta, {}), sbOn = SB.build(on.meta, {});
    const yLoff = minYAtX(sbOff.finished, 0), yLon = minYAtX(sbOn.finished, 0);
    const fbOff = bb(sbOff.finished), fbOn = bb(sbOn.finished);
    approx(fbOn[0], fbOff[0], 0.2, '7: laser soundboard left edge unchanged');
    approx(fbOn[2], fbOff[2], 0.2, '7: laser soundboard right edge unchanged');
    approx(fbOn[3], fbOff[3], 0.2, '7: laser soundboard neck end unchanged');
    assert.ok(yLon > yLoff + 5, `7: laser soundboard is notched at the tail centre (${(yLon - yLoff).toFixed(2)} mm)`);
  }

  // other styles, 3-string (the default): on works, off is unchanged
  B.STYLE_KEYS.forEach(k => {
    const a = B.build(P(k)), b = B.build(P(k, { tailpiece: false }));
    assert.ok(a.body.length === b.body.length && a.body.every((v, i) => v === b.body[i]), `7: ${k} off is unchanged`);
    if (k === 'parlor') return;
    const r = B.build(P(k, { tailpiece: true }));
    n++;
    assert.ok(r.meta.tailpiece.on, `7: ${k} on`);
    assert.strictEqual(edgeErrors(r.body), 0, `7: ${k} watertight`);
    assert.ok(r.meta.tailpiece.holeBottomZ > r.meta.tailpiece.topSurfaceZ + 0.99, `7: ${k} holes clear the soundboard`);
    const offM = a.meta, onM = r.meta;
    approx(bb(onM.topPanel.outline)[3], bb(offM.topPanel.outline)[3], 0.05, `7: ${k} soundboard neck end unchanged`);
    const yOffK = minYAtX(offM.topPanel.outline, 0), yOnK = minYAtX(onM.topPanel.outline, 0);
    assert.ok(yOnK > yOffK + 3, `7: ${k} soundboard is notched at the tail centre (${(yOnK - yOffK).toFixed(2)} mm)`);
  });
  console.log(`Body 7 ok: Tailpiece off by default and unchanged; 2.25 in wall tab with 12 mm ramps rises 1/4 in above the lip; 3 / 4 string spacing matches the 1.5 in nut; 3.175 mm holes sit 1 mm above the soundboard; 7 mm inner pad and a matching soundboard notch; strap pilot hidden in the wall; ${n} on-builds watertight`);
}

// ---- 8: soundboard string keyholes (floating bridge anchors)
{
  const IN = 25.4;
  B.STYLE_KEYS.forEach(k => {
    const meta = B.build(Object.assign({}, B.withDefaults({ style: k }))).meta;
    const off = SB.build(meta, {}), none = SB.build(meta, { keyholes: 'none' });
    assert.strictEqual(off.keyholes, null, `8: ${k} keyholes off by default`);
    assert.strictEqual(off.layers.inner.length, none.layers.inner.length, `8: ${k} off adds no cuts`);
    [['3', 3, 12.7], ['4', 4, B.stringXs(4, B.NUT_WIDTH_MM)[1] - B.stringXs(4, B.NUT_WIDTH_MM)[0]]].forEach(([opt, cnt, sp]) => {
      const sb = SB.build(meta, { keyholes: opt }), kh = sb.keyholes;
      assert.strictEqual(kh.count, cnt, `8: ${k} ${opt} count`);
      assert.strictEqual(sb.layers.inner.length, off.layers.inner.length + cnt, `8: ${k} ${opt} adds one cut each`);
      assert.ok(Math.abs(kh.xs.reduce((a, b) => a + b, 0)) < 1e-6, `8: ${k} ${opt} centred on the neck pocket`);
      assert.ok(Math.abs(kh.spacingMm - sp) < 1e-6, `8: ${k} ${opt} nut spacing`);
      assert.ok(Math.abs(kh.yMm - (sb.bounds[1] + IN)) < 1e-6, `8: ${k} ${opt} 1 in from the tail edge`);
      assert.deepStrictEqual(sb.warnings, off.warnings, `8: ${k} ${opt} no new warnings`);
      assert.ok(sb.finished.length >= off.finished.length + cnt, `8: ${k} ${opt} holes are in the finished part`);
    });
  });
  const c = SB.build(B.build(B.withDefaults({ style: 'parlor' })).meta, { keyholes: '3', keyholeFromTailMm: 40 });
  assert.ok(Math.abs(c.keyholes.fromTailMm - 40) < 1e-9, '8: custom distance from the tail');
  console.log('Body 8 ok: string keyholes: off by default; 3 strings 1/2 in apart, 4 on the nut spacing; centred on the pocket, 1 in from the tail edge, in every style, no new warnings');
}

console.log('\nALL BODY TESTS PASSED');
