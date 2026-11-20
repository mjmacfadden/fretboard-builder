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
  const want = [[60.325, 63.5], [60.325, 241.3], [-60.325, 241.3], [-60.325, 63.5]];
  let n = 0;
  [['tap', 5.2, 3], ['insert', 5.2, 3], ['tap', 1.0, 3], ['insert', 1.0, 3], ['tap', 5.2, 2.5], ['tap', 5.2, 6], ['tap', 3.175, 3]].forEach(([ps, t, wall]) => {
    const p = P('license-plate', { screwTop: true, plateScrew: ps, panelThicknessMm: t, wallMm: wall, topScrewCount: 12, topScrewSize: '#8' });
    const r = B.build(p), m = r.meta, st = m.screwTop, tag = `5: ${ps} ${t} mm top, ${wall} mm wall`;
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
  // a box style that is not the plate (edited narrower) cannot take the pattern: it says so
  const narrow = B.build(P('license-plate', { screwTop: true, widthIn: 4.5 }));
  assert.ok(!narrow.meta.screwTop && narrow.warnings.some(w => /plate hole pattern/.test(w)), '5: an outline too narrow for the pattern warns and leaves the tabs out');
  console.log(`Body 5 ok: license plate: four tabs exactly on the 7 x 4.75 in pattern (${n} builds: 1/4-14 tap / M6 insert, 1-5.2 mm tops, 2.5-6 mm walls), >= 2 mm rim, clear of block / pocket / braces, 6.5 mm soundboard holes; other styles unchanged`);
}

console.log('\nALL BODY TESTS PASSED');
