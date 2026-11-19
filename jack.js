/*
 * jack.js — the Jack holder: a quarter-turn bayonet seat for a 1/4 in mono
 * jack, in the side wall of the body, plus the separate printable cup.
 *
 * Pure math (no Clipper, no DOM). body-geometry.js turns the numbers and
 * cross-sections below into slabs (the seat in the body, and the cup).
 *
 * Frames. Seen from OUTSIDE the body, looking at the flange face:
 * u to the right, v up (v = height above the jack axis), and the angle
 * phi counted anticlockwise from +u. d is the depth from the flat that
 * seats the flange (d = 0) into the body. The cup turns CLOCKWISE (phi
 * decreasing) to lock.
 *
 * The cup prints flange face down. Its lugs therefore have a 45-degree
 * underside (the face towards the flange), and the body's lip behind the
 * flange has the matching 45-degree countersink. The flange seat is flat.
 */
(function (global) {
  'use strict';
  var DEG = Math.PI / 180;

  // Defaults of the settings the body builder passes in (jack* names).
  var DEFAULTS = {
    jackHolder: false,       // off by default on every style
    jackSide: 'treble',      // 'treble' (cutaway side on the T-Style) or 'bass'
    jackYPct: 0,             // position along the body, % of the length from the tail; 0 = the widest point of that side
    jackHeightMm: 19.5,      // hole centre above the back face
    jackHoleMm: 9.7,         // through hole in the cup (3/8 in bushing)
    jackHexMm: 13.0,         // nut pocket, across flats (1/2 in nut)
    jackHexDepthMm: 3.0,
    jackFlangeMm: 26.0,
    jackFlangeThickMm: 2.0,
    jackBarrelMm: 21.5,
    jackBarrelLenMm: 8.5,    // flange underside to the closed end
    jackFitMm: 0.2,          // radial clearance, barrel in the seat
    jackDetentMm: 0.55,      // detent bump height in the seat (0 = no detent); the lug is 0.4 mm clear of the groove floor
    jackNutSeat: 'flat'      // 'flat' (the nut seat is a 13 mm bridge) or 'cone' (45 degree seat: needs no bridging, the cup gets longer)
  };

  // Fixed design constants (mm / degrees)
  var K = {
    nLug: 2,                // lugs, 180 degrees apart
    lugWidthMm: 4.5,        // arc width of a lug
    lugHeightMm: 1.4,       // radial height of a lug above the barrel
    lugRootMm: 2.2,         // flange seat face to the root of the lug's 45 degree underside
    lugThickMm: 3.0,        // axial length of a lug (45 degree underside included)
    slotClearMm: 0.35,      // entry slot wider than the lug by this each side
    groundClearMm: 0.4,     // lug top to groove floor
    gapMm: 0.2,             // axial play: lug underside to the lip's countersink
    backClearMm: 0.3,       // lug top to the groove's back wall
    stopClearMm: 0.3,       // lug side to the stop
    entryDeg: 90,           // phi of the entry slot of lug 1 (seen from outside): the top; lug 2 is at the bottom. Locked, the lugs sit at the two sides
    travelDeg: 90,
    boss: { sideMm: 3.5, backMm: 3.5 },   // plastic round the groove, sideways / behind it
    padMarginMm: 0.6        // flat wider than the flange by this each side
  };

  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }

  // All the numbers from the settings.
  function design(q) {
    q = q || {};
    var o = {};
    Object.keys(DEFAULTS).forEach(function (k) { o[k] = q[k] === undefined || q[k] === null || q[k] === '' ? DEFAULTS[k] : q[k]; });
    var d = {};
    d.nutSeat = o.jackNutSeat === 'cone' ? 'cone' : 'flat';
    d.holeMm = Math.max(4, num(o.jackHoleMm, 9.7));
    d.hexMm = Math.max(d.holeMm + 1, num(o.jackHexMm, 13));
    d.hexDepthMm = Math.max(1, num(o.jackHexDepthMm, 3));
    d.flangeMm = Math.max(20, num(o.jackFlangeMm, 26));
    d.flangeThickMm = Math.max(1, num(o.jackFlangeThickMm, 2));
    d.barrelMm = Math.max(18, num(o.jackBarrelMm, 21.5));
    d.fitMm = Math.min(0.6, Math.max(0.05, num(o.jackFitMm, 0.2)));
    d.detentMm = Math.min(1.0, Math.max(0, num(o.jackDetentMm, 0.55)));
    // cup (y from the closed end; h from the flange face, the bed when printing)
    d.plateMm = 2.5;                                   // closed end to the nut seat
    d.hexTopY = d.plateMm + d.hexDepthMm;              // y of the pocket's open side
    d.boreMm = [16, 18];                               // inner bore, hex side / flange side
    d.boreLenMm = 5;
    d.coneMm = 0;                                      // extra length of the 45 degree nut seat
    if (d.nutSeat === 'cone') {
      var corner = d.hexMm / Math.cos(30 * DEG) / 2;   // circumradius
      d.coneMm = Math.ceil((corner - d.holeMm / 2) / 0.4) * 0.4;
    }
    d.plateMm += d.coneMm;
    d.hexTopY = d.plateMm + d.hexDepthMm;
    d.barrelLenMm = Math.max(num(o.jackBarrelLenMm, 8.5) , d.hexTopY + 1) + 0;
    if (d.nutSeat === 'flat') d.barrelLenMm = Math.max(num(o.jackBarrelLenMm, 8.5), d.hexTopY + 2.5);
    else d.barrelLenMm = Math.max(num(o.jackBarrelLenMm, 8.5) + d.coneMm, d.hexTopY + 2.5);
    d.cupHeightMm = d.flangeThickMm + d.barrelLenMm;
    d.rBarrel = d.barrelMm / 2;
    d.rFlange = d.flangeMm / 2;
    // lugs
    d.nLug = K.nLug;
    d.lugWidthMm = K.lugWidthMm; d.lugHeightMm = K.lugHeightMm; d.lugRootMm = K.lugRootMm; d.lugThickMm = K.lugThickMm;
    d.rLug = d.rBarrel + d.lugHeightMm;
    d.alphaLug = Math.asin(d.lugWidthMm / 2 / d.rLug);                       // half angle of a lug
    // seat
    d.rb = d.rBarrel + d.fitMm;                                              // bore
    d.rg = d.rLug + K.groundClearMm;                                         // groove floor
    d.dC0 = d.lugRootMm + (d.rb - d.rBarrel) - K.gapMm;                      // countersink starts at the bore
    d.dC1 = d.dC0 + (d.rg - d.rb);                                           // ... and ends at the groove floor
    d.dGe = d.lugRootMm + d.lugThickMm + K.backClearMm;                      // groove back wall
    d.entry = [K.entryDeg * DEG, K.entryDeg * DEG + Math.PI];
    d.travel = K.travelDeg * DEG;
    // the detent bump: behind the lug when locked (towards the entry)
    d.bump = null;
    if (d.detentMm > 0) {
      var lockC = d.entry.map(function (e) { return e - d.travel; });
      var a0 = lockC.map(function (c) { return c + d.alphaLug + 1.2 / d.rg; });   // bump starts 1.2 mm behind the locked lug
      d.bump = a0.map(function (b0) {
        var steep = 1.5 / d.rg, top = 1.5 / d.rg, gentle = 4.0 / d.rg;
        return { p: [b0, b0 + steep, b0 + steep + top, b0 + steep + top + gentle], h: d.detentMm };
      });
    }
    d.dBoss = d.dGe + K.boss.backMm;                                         // depth of the boss round the seat
    d.wBoss = d.rg + K.boss.sideMm;                                          // half width of the boss
    d.wPad = d.rFlange + K.padMarginMm;                                      // half width of the flat
    d.apexMm = d.rg * Math.SQRT2 * 1.0;                                      // highest point of the seat's 45 degree roof (about)
    d.heightMm = num(o.jackHeightMm, 19.5);
    return d;
  }

  // ---- 2D helpers (u, v in mm)
  function arcPts(r, a0, a1, n) {
    var out = [], i;
    n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (3 * DEG)));
    for (i = 0; i <= n; i++) { var a = a0 + (a1 - a0) * i / n; out.push([r * Math.cos(a), r * Math.sin(a)]); }
    return out;
  }
  // sector polygon between rIn and rOut(phi), phi from a0 to a1 (a1 > a0)
  function sector(rIn, rOut, a0, a1) {
    var n = Math.max(2, Math.ceil((a1 - a0) / (2 * DEG))), out = [], i, a;
    for (i = 0; i <= n; i++) { a = a0 + (a1 - a0) * i / n; var r = typeof rOut === 'function' ? rOut(a) : rOut; out.push([r * Math.cos(a), r * Math.sin(a)]); }
    for (i = n; i >= 0; i--) { a = a0 + (a1 - a0) * i / n; out.push([rIn * Math.cos(a), rIn * Math.sin(a)]); }
    return out;
  }
  // u intervals of a polygon at height v (even-odd)
  function polyIntervals(poly, v) {
    var xs = [], n = poly.length, i;
    for (i = 0; i < n; i++) {
      var a = poly[i], b = poly[(i + 1) % n];
      if ((a[1] > v) === (b[1] > v)) continue;
      xs.push(a[0] + (v - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
    }
    xs.sort(function (m, k) { return m - k; });
    var out = [];
    for (i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
    return out;
  }

  function bumpHeight(d, i, a) {
    var b = d.bump && d.bump[i];
    if (!b) return 0;
    var p = b.p;
    if (a <= p[0] || a >= p[3]) return 0;
    if (a < p[1]) return b.h * (a - p[0]) / (p[1] - p[0]);
    if (a <= p[2]) return b.h;
    return b.h * (p[3] - a) / (p[3] - p[2]);
  }

  // The seat's cavity outlines (u, v), built once: for each lug, the circle of
  // the groove floor (with the detent bump) as a polygon. The groove is that
  // circle cut by two straight lines (the entry slot's flank and the stop);
  // lug 2 is lug 1 turned half a turn.
  function seatPolys(d) {
    if (d._seat) return d._seat;
    var floors = [], i;
    for (i = 0; i < d.nLug; i++) {
      var pts = [], n = 360, a;
      for (var j = 0; j < n; j++) {
        a = 2 * Math.PI * j / n;
        var r = d.rg - bumpHeight(d, i, a);
        pts.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      floors.push(pts);
    }
    d._seat = { floors: floors, wSlot: d.lugWidthMm / 2 + K.slotClearMm, vStop: d.lugWidthMm / 2 + K.stopClearMm };
    return d._seat;
  }

  // The seat's void at height v above the axis: rectangles {d0, d1, u0, u1}
  // (depth from the flat, across). `dEnd` = how deep the bore runs (into the
  // open inside of the body). Support-free roofs are added by the caller.
  function seatRects(d, v, dEnd) {
    var out = [], sp = seatPolys(d), i, j;
    function push(d0, d1, u0, u1) { if (u1 - u0 > 1e-6) out.push({ d0: d0, d1: d1, u0: u0, u1: u1 }); }
    function circ(r, d0, d1) {
      if (Math.abs(v) < r) { var w = Math.sqrt(r * r - v * v); push(d0, d1, -w, w); }
    }
    var dTop = -2;                                   // starts outside the flat
    // bore, and the entry slots through the lip
    circ(d.rb, dTop, dEnd);
    for (i = 0; i < d.nLug; i++) {
      var sg = i === 0 ? 1 : -1;                     // lug 2 is lug 1 turned half a turn
      // entry slot: |u| <= wSlot, on lug i's side of the axis, out to the groove floor
      if (sg * v >= 0 && Math.abs(v) < d.rg) {
        var w = Math.min(sp.wSlot, Math.sqrt(d.rg * d.rg - v * v));
        push(dTop, d.dGe, -w, w);
      }
    }
    // countersink: a 45 degree cone from the bore to the groove floor, stepped every 0.2 mm
    var n = Math.max(1, Math.ceil((d.dC1 - d.dC0) / 0.2 - 1e-9)), st = (d.dC1 - d.dC0) / n;
    for (j = 0; j < n; j++) {
      var a = d.dC0 + j * st, b = a + st;
      circ(d.rb + (b - d.dC0), a, b);
    }
    // grooves behind the cone: the floor circle cut by the slot flank (u >= -wSlot) and the stop (v >= -vStop), lug 2 turned half a turn
    for (i = 0; i < d.nLug; i++) {
      var sgn = i === 0 ? 1 : -1;
      if (sgn * v < -sp.vStop) continue;
      polyIntervals(sp.floors[i], v).forEach(function (iv) {
        var u0 = sgn > 0 ? Math.max(iv[0], -sp.wSlot) : iv[0], u1 = sgn > 0 ? iv[1] : Math.min(iv[1], sp.wSlot);
        push(d.dC1, d.dGe, u0, u1);
      });
    }
    return out;
  }

  // The seat as layers of rectangles, bottom to top, each `step` mm thick, with
  // the support-free roofs worked out: going up, a void may narrow by at most
  // `step` a layer (45 degrees), so each layer's void also holds the one below
  // eroded by `step`. This is done per slice of depth, in u only, so every edge
  // stays a straight line along the axes. Returns
  // { layers: [{ v0, v1, rects: [{d0, d1, u0, u1}] }], topV, bottomV }.
  function seatLayers(d, dEnd, step) {
    var i, j, k;
    step = step || 0.4;
    // depth slices: every depth at which any piece of the seat starts or ends
    var D = [-2, d.dC0, d.dC1, d.dGe, dEnd];
    var n = Math.max(1, Math.ceil((d.dC1 - d.dC0) / 0.2 - 1e-9)), st = (d.dC1 - d.dC0) / n;
    for (j = 1; j < n; j++) D.push(d.dC0 + j * st);
    D = D.filter(function (x) { return x <= dEnd + 1e-9; }).sort(function (a, b) { return a - b; });
    D = D.filter(function (x, ix) { return ix === 0 || x - D[ix - 1] > 1e-9; });
    var vMin = -d.rg - step, layers = [], prev = null, vTop = null;
    function mergeIv(list) {
      list.sort(function (a, b) { return a[0] - b[0]; });
      var out = [];
      list.forEach(function (iv) {
        if (out.length && iv[0] <= out[out.length - 1][1] + 1e-9) out[out.length - 1][1] = Math.max(out[out.length - 1][1], iv[1]);
        else out.push([iv[0], iv[1]]);
      });
      return out;
    }
    for (k = 0; k < 400; k++) {
      var v0 = vMin + k * step, v1 = v0 + step, per = D.slice(0, -1).map(function () { return []; });
      // sample the near edge, the middle and the far edge of the layer: the void must hold the cup anywhere in it
      [v0, (v0 + v1) / 2, v1].forEach(function (v) {
        seatRects(d, v, dEnd).forEach(function (r) {
          for (i = 0; i + 1 < D.length; i++) if (r.d0 <= D[i] + 1e-9 && r.d1 >= D[i + 1] - 1e-9) per[i].push([Math.floor(r.u0 * 100 + 1e-6) / 100, Math.ceil(r.u1 * 100 - 1e-6) / 100]);
        });
      });
      var cur = per.map(function (list, ii) {
        var l = list.slice();
        if (prev) prev[ii].forEach(function (iv) { if (iv[1] - iv[0] > 2 * step + 1e-9) l.push([Math.round((iv[0] + step) * 100) / 100, Math.round((iv[1] - step) * 100) / 100]); });
        return mergeIv(l);
      });
      var any = cur.some(function (l) { return l.length; });
      if (!any && v0 > 0) break;
      if (any) { vTop = v1; layers.push({ v0: v0, v1: v1, per: cur }); }
      prev = cur;
    }
    // join slices that carry identical intervals into one rectangle each
    layers.forEach(function (L) {
      var rects = [], i2;
      for (i2 = 0; i2 + 1 < D.length; i2++) L.per[i2].forEach(function (iv) {
        var last = rects.length ? rects[rects.length - 1] : null;
        if (last && Math.abs(last.d1 - D[i2]) < 1e-9 && Math.abs(last.u0 - iv[0]) < 1e-9 && Math.abs(last.u1 - iv[1]) < 1e-9) last.d1 = D[i2 + 1];
        else rects.push({ d0: D[i2], d1: D[i2 + 1], u0: iv[0], u1: iv[1] });
      });
      L.rects = rects; delete L.per;
    });
    return { layers: layers, bottomV: layers.length ? layers[0].v0 : 0, topV: vTop };
  }

  // ---- numbers the readouts and tests want
  function numbers(d, wallMm) {
    var lugs = d.nLug;
    var E = 2000, Ebend = E;                        // N/mm2, printed PETG (an assumption)
    var tBarrel = d.rBarrel - (d.boreMm[0] / 2);    // barrel wall at the lug (the bore side)
    var tw = Math.max(tBarrel, 2.6);
    var Rm = d.rBarrel - tw / 2, Ieff = d.lugThickMm * Math.pow(tw, 3) / 12;
    var stiff = E * Ieff / (0.149 * Math.pow(Rm, 3));    // N/mm radial, per diametral load pair
    var interf = Math.max(0, d.detentMm - K.groundClearMm);   // radial interference of the lug on the bump
    var N = stiff * interf;                              // N per lug
    var mu = 0.3, rC = d.rg - d.detentMm / 2;
    var slopeIn = Math.atan(d.detentMm / 1.5 / 1 * (d.rg / d.rg)), slopeOut = Math.atan(d.detentMm / (4.0));   // ramp angles seen by the lug
    // install side is the gentle ramp (4 mm), release side the steep ramp (1.5 mm)
    var tIn = N * (Math.tan(Math.atan(d.detentMm / 4.0)) + mu) * rC * lugs;
    var tOut = N * (Math.tan(Math.atan(d.detentMm / 1.5)) + mu) * rC * lugs;
    // lock strength: lug bearing on the lip's countersink, shear round the lug footprint
    var tau = 15, sig = 30;                              // MPa allowables (conservative, printed PETG, across layers)
    var arc = d.lugWidthMm;
    var shearA = (arc + 2 * 1.0) * (d.dC0 + (d.rLug - d.rb));   // lip thickness at the lug's outer radius x footprint width
    var shearN = tau * shearA * lugs;
    // radial: the 45 degree wedge pushes each lug inwards by the pull; the barrel gives at about stiff N/mm
    var yieldDelta = 0.5;                                // mm of inward lug movement before the lug rides out (lug engages 1.4 + clearance)
    var wedgeN = stiff * (d.rLug - d.rb - 0.2) * lugs;   // pull at which the wedge pushes the lugs clear
    return {
      lugs: lugs, lugWidthMm: d.lugWidthMm, lugHeightMm: d.lugHeightMm, lugEngageMm: d.rLug - d.rb,
      lipThicknessMm: [d.dC0, d.dC1], grooveDepthMm: [d.dC1, d.dGe],
      bossWidthMm: 2 * d.wBoss, bossDepthMm: d.dBoss, bossBackMm: d.dBoss - Math.max(wallMm || 3, 0),
      plasticAroundGrooveMm: { side: d.wBoss - d.rg, behind: d.dBoss - d.dGe, lipAtFloor: d.dC1 },
      barrelRingStiffnessNPerMm: stiff, interferenceMm: interf, detentNormalN: N,
      detentInstallTorqueNmm: tIn, detentReleaseTorqueNmm: tOut,
      detentInstallForceAtRimN: tIn / d.rFlange, detentReleaseForceAtRimN: tOut / d.rFlange,
      pullOutShearN: shearN, pullOutWedgeN: wedgeN, pullOutN: Math.min(shearN, wedgeN),
      assumptions: 'printed PETG, E = ' + E + ' MPa, shear ' + tau + ' MPa, friction 0.3; estimates to confirm on a print'
    };
  }

  var api = { DEFAULTS: DEFAULTS, K: K, DEG: DEG, design: design, seatRects: seatRects, seatLayers: seatLayers, seatPolys: seatPolys, polyIntervals: polyIntervals,
    sector: sector, arcPts: arcPts, bumpHeight: bumpHeight, numbers: numbers };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JackHolder = api;
})(typeof window !== 'undefined' ? window : this);
