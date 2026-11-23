/*
 * body-geometry.js — parametric one-piece guitar body ("body builder").
 *
 * A small guitar body for 3- and 4-string necks, printed as ONE part:
 *   - a perimeter rim (wall) and a solid back floor, printed floor down
 *     on the bed with the open side on top;
 *   - an inner glue shelf running round the inside of the rim, just
 *     below its top edge, with a 45-degree tapered underside (no
 *     supports). A plywood top (default 5.2 mm: 1/4" home-center underlayment; set it to your
 *     panel, e.g. 3.175 mm for 1/8" ply) drops into the rim and is
 *     glued onto the shelf, sitting flush (or a hair below) the rim edge;
 *   - an integral, solid neck block rising from the floor round the neck
 *     pocket (2.75" x 1.5", 1/4" corner radius, floor 0.9" below the top
 *     surface; the slicer does the infill), for a
 *     screw-on wooden neck, held by four wood screws up through the back
 *     floor and the block (through a back plate, or from counterbored
 *     wells for the screw heads);
 *   - optionally, an access opening in the back floor with a 45-degree
 *     tapered (countersunk) recess for a flush printed cover plate.
 *
 * Coordinates, millimetres: x across the body, y along the body (tail
 * tip y = 0, neck end y = L), z up from the back face (z = 0, the face
 * that lies on the print bed).
 *
 * The body is "2.5D": a stack of horizontal slabs, each slab a 2D region
 * computed with polygon booleans (Clipper), meshed into one closed
 * (watertight) triangle mesh. Every overhang is a 45-degree staircase
 * (steps of STEP mm) except the flat roofs of the screw wells (short,
 * round bridges).
 *
 * If an outline is bigger than the print bed allows (bed minus a small
 * margin), only the OUTLINE is scaled down uniformly until it fits; the
 * neck pocket, wall, floor, shelf and screw holes stay true size.
 *
 * Pure math, no DOM. In the browser it attaches `window.BodyBuilder`;
 * in Node it uses module.exports so the geometry can be unit-tested.
 */
(function (global) {
  'use strict';

  var isNode = typeof module !== 'undefined' && module.exports;
  var ClipperLib = isNode ? require('./vendor/clipper.js') : global.ClipperLib;
  var earcut = isNode ? require('./vendor/earcut.min.js') : global.earcut;
  var Jack = isNode ? require('./jack.js') : global.JackHolder;

  var IN = 25.4;
  var S = 1000;          // Clipper works in integers: 1 unit = 1 micron
  var STEP = 0.4;        // staircase step (mm) for every printed overhang
  var BLOCK_WALL_MM = 8; // solid neck block: wall round the pocket (sides and inner end)
  var TAB_FILLET_MM = 3;      // screw tabs: concave fillet where they meet the rim's inside face
  var TAB_OUTER_WALL_MM = 2;  // screw tabs: rim left outside the tab pad (at least; half a thinner wall)
  var ARC_TOL = 0.03 * S;
  var FLOOR_MIN = 15;    // mm of printed block kept under the neck pocket floor
  var WALL_MIN = 2.0;    // thinnest rim wall (five 0.4 mm perimeters)
  var FLOOR_MIN_MM = 2.0; // thinnest back floor
  // Optional tailpiece: a short raised section of the tail wall, not a
  // full-width block. Hole and strap-pilot sizes come from a working
  // printed tailpiece plate (57.15 x 43.42 x 3.175 mm, three 3.175 mm
  // holes at 12.7 mm centres, and a 3.81 mm strap-button pilot).
  var NUT_WIDTH_MM = 1.5 * IN;     // 38.1 mm: the 1.5 in neck
  var TAIL_HOLE_MM = 3.175;        // 1/8 in, plain round string holes
  var TAIL_HOLE_GAP_MM = 1.0;      // soundboard top to the bottom of the holes
  var TAIL_TAB_MM = 2.25 * IN;     // 57.15 mm: flat width at full height, centred on the tail
  var TAIL_RAMP_MM = 12;           // cosine blend each side, beyond the flat (at the lip)
  var TAIL_RISE_MM = 0.25 * IN;    // 6.35 mm above the soundboard lip (the rim edge)
  var TAIL_INNER_MM = 7;           // extra thickness inside the wall, for the holes and the strap pilot
  var TAIL_NOTCH_CLEAR_MM = 0.5;   // soundboard clearance around the inner pad
  var TAIL_STRAP_PILOT_MM = 3.81;  // the printed post's through hole (0.150 in)

  // String x positions: the fretboard nut's spacing, on a 1.5 in nut.
  // 3-string: centre on the centreline, the outer two 1/2 in away (clamped
  // on a very narrow nut). 4-string: even spacing inside the nut's margins.
  function stringXs(nStr, nutWidthMm) {
    var n = nStr === 4 ? 4 : 3;
    var wn = nutWidthMm > 0 ? nutWidthMm : NUT_WIDTH_MM;
    var margin = Math.max(3.2, wn * 0.09);
    var spread = wn - margin * 2;
    var xs = [], i;
    for (i = 0; i < n; i++) xs.push(n === 1 ? 0 : -spread / 2 + (spread * i) / (n - 1));
    if (n === 3) {
      var s3 = Math.min(12.7, spread / 2);
      xs = [-s3, 0, s3];
    }
    return xs;
  }

  // Every user-adjustable value with its default. Big dimensions are in
  // inches (like the fretboard builder), fine clearances in millimetres.
  var DEFAULTS = {
    style: 'parlor',
    shape: 'bouts',          // 'bouts' (lower bout / waist / upper bout), 'box', or 'tstyle' (single cutaway)
    lengthIn: 12.5,
    lowerWidthIn: 9.5,
    waistWidthIn: 5.75,
    upperWidthIn: 7.0,
    lowerPos: 0.30,          // widest point of the lower bout, fraction of length from the tail
    waistPos: 0.57,
    upperPos: 0.80,
    widthIn: 7.0,            // box and T-Style shapes
    cornerRadiusIn: 0.5,     // box shape only
    depthIn: 3.25,           // overall body depth: back face to rim edge
    wallMm: 3.0,             // rim wall thickness
    floorMm: 3.0,            // back floor thickness
    panelThicknessMm: 5.2,   // plywood top: 1/4" home-center underlayment is about 5-5.2 mm (1/8" ply = 3.175); measure yours
    shelfAllowanceMm: 0.25,  // shelf drop below the rim edge = panel thickness + this (0 = top dead flush)
    shelfWidthMm: 7.0,       // how far the glue shelf reaches in from the wall's inside face
    shelfLipMm: 1.6,         // straight (vertical) edge of the shelf under the glue surface, above the 45-degree taper
    topFitMm: 0.3,           // top panel cut this much inside the rim's inside face (drop-in fit)
    pocketLengthIn: 2.75,
    pocketWidthIn: 1.5,
    pocketDepthIn: 0.9,      // pocket floor below the top surface of the top panel
    pocketFitMm: 0.15,       // added to each side of the pocket width
    pocketCornerMm: 6.35,    // 1/4" radius on the pocket's two inner corners
    pocketOpen: true,        // T-Style: the pocket is open on the cutaway side for the neck-end 45 mm (like a bolt-on electric); false = walled on both sides
    pocketCorners: 'round',  // 'round' = pocketCornerMm radius (1/4"), 'square' = 90-degree corners
    neckBlockRibs: false,    // one brace across the body at the neck block, ladder-brace profile, the pocket shell cutting through it (off: the walls stand alone)
    neckScrewMode: 'plate',  // 'plate' (back plate on the back face) or 'wells' (counterbored for the screw heads)
    neckScrewSpanXIn: 0.875, // hole spacing across the neck
    neckScrewSpanYIn: 1.75,  // hole spacing along the neck
    neckScrewSize: '#10',    // neck screw: '#10' (default) or '#8'; sets the clearance hole unless neckScrewHoleMm overrides it
    neckScrewHoleMm: 0,      // clearance hole, mm; 0 = from the screw size (5.2 for #10, 4.6 for #8); a number overrides it (shown as custom)
    wellDiameterMm: 0,      // well diameter, mm; 0 = from the screw size (head + 1 mm: 10.5 for #10, 9.4 for #8); a number overrides it
    wellFloorMm: 0,          // well depth from the back face, mm; 0 = from the screw size (head height + 1 mm: 4.5 for #10, 4.2 for #8); a number overrides it
    plateThicknessMm: 3.0,
    screwBiteMm: 19.0,       // thread length wanted in the wooden neck
    accessPanel: false,      // cut an access opening (with a cover recess) in the back
    accessLengthMm: 110,     // clear opening, along the body
    accessWidthMm: 75,       // clear opening, across the body
    accessCornerMm: 20,      // corner radius of the opening
    accessPos: 0.33,         // opening centre, fraction of the body length from the tail
    coverThicknessMm: 4.0,   // cover plate = depth of the tapered recess (the seat is a 45-degree bevel this wide)
    coverFitMm: 0.2,         // cover cut this much smaller than the recess all round
    accessRingMm: 5.0,       // raised ring round the recess, inside the body (wall thickness beyond the recess)
    accessRingHeightMm: 4.0, // ring height above the top of the recess
    coverScrews: 4,          // small screws holding the cover (0 = none: glue / tape / friction)
    coverScrewHoleMm: 2.0,   // pilot hole in the body ring (#2 / M2.5 self-tapping)
    coverScrewClearMm: 2.8,  // clearance hole in the cover
    ladderBraces: true,      // ladder braces across the inside of the back floor
    braceCount: 3,           // how many (spread evenly from the tail to the neck block) ...
    bracePositions: '',      // ... or their centres as % of the body length from the tail, e.g. '25, 45, 65'
    braceWidthMm: 7.0,
    braceHeightMm: 12.0,     // at the centre (the profile is a parabola, with a rounded crown)
    braceEndHeightMm: 4.5,   // where each brace meets the rim (or stops short of the access ring)
    screwTop: false,         // screw the top on (tabs round the rim under the shelf) instead of gluing it
    topScrewCount: 0,        // 0 = automatic (6-10 by the size of the body)
    topScrewSize: '#4',      // '#4', '#6' or '#8' coarse-thread wood / thread-forming screws
    topScrewHead: 'pan',     // 'pan' (clearance hole + head circle marked) or 'flat' (countersunk)
    tabBossMm: 11.0,         // screw tab boss diameter: room to re-drill #4 -> #6 -> #8
    tabDepthMm: 12.0,        // full-size tab below the glue surface, before its 45-degree underside
    plateScrew: 'tap',       // license-plate style, screw-on top: 'tap' (1/4-14 plate screws into a 5.2 mm pilot) or 'insert' (M6 heat-set inserts)
    jackHolder: false,       // Jack holder: a quarter-turn bayonet seat for a 1/4 in jack in the side wall + a separate printable cup (see jack.js)
    jackSide: 'treble',      // 'treble' (the cutaway side on the T-Style) or 'bass'
    jackYPct: 0,             // position along the body, % of the length from the tail; 0 = the widest point of that side
    jackHeightMm: 19.5,      // hole centre above the back face
    jackHoleMm: 9.7,         // cup: through hole (3/8 in bushing)
    jackHexMm: 13.0,         // cup: nut pocket across flats (1/2 in nut)
    jackHexDepthMm: 3.0,     // cup: nut pocket depth
    jackFlangeMm: 26.0,      // cup: flange diameter
    jackFlangeThickMm: 2.0,  // cup: flange thickness
    jackBarrelMm: 21.5,      // cup: barrel diameter
    jackBarrelLenMm: 8.5,    // cup: barrel length under the flange
    jackFitMm: 0.2,          // radial clearance, barrel in the seat
    jackDetentMm: 0.65,      // detent bump height in the seat (0 = none)
    jackNutSeat: 'flat',     // 'flat' (13 mm bridge under the nut) or 'cone' (45 degree seat, longer cup, no bridge)
    tailpiece: false,        // a 2.25 in section of the tail wall rises 1/4 in above the rim, with string holes and a hidden strap-button pilot
    tailpieceStrings: 3,     // 3 or 4; hole spacing matches the fretboard nut on a 1.5 in neck
    bedMm: 305,              // the print bed: Bambu H2C, RIGHT nozzle, 305 x 320 mm (bambulab.com/en/h2c/specs): X, across the printer
    bedWidthMm: 320,         // ... and Y, front to back (0 = a square bed of bedMm). The body's long side always lies along the longer one
    bedMarginMm: 2.0,        // TOTAL margin per axis: the body must be this much shorter / narrower than the bed (2 mm = 1 mm each side; the H2C presets use 2, the 12.9 in square preset 5)
    fitBed: true,            // scale the outline (only) down to fit the bed
    outlineScalePct: 100,    // start from this % of the outline's own size (100 = true size; the 12.9 in T-Style drawing); "fit the bed" then only shrinks further if needed
    leftHanded: false        // mirror asymmetric outlines (cutaway on the other side)
  };

  // Top screws (coarse-thread wood / plastic thread-forming, no inserts):
  // pilot in the printed tab, clearance in the ply top, head diameters.
  var TOP_SCREWS = {
    '#4': { pilotMm: 2.3, clearanceMm: 3.2, panHeadMm: 5.6, flatHeadMm: 5.7, lengthIn: 0.5, minBiteMm: 7 },
    '#6': { pilotMm: 2.8, clearanceMm: 3.8, panHeadMm: 6.9, flatHeadMm: 7.1, lengthIn: 0.5, minBiteMm: 8 },
    '#8': { pilotMm: 3.3, clearanceMm: 4.5, panHeadMm: 8.2, flatHeadMm: 8.4, lengthIn: 0.625, minBiteMm: 9 }
  };

  // License plate as the top: a real US plate's four holes are on a 7" x 4-3/4"
  // pattern (centre to centre; 7" along the plate's 12" length), about 1/4"
  // (6.35 mm) slots, held by 1/4-14 self-tapping plate screws.
  var PLATE_PATTERN = { alongMm: 7 * 25.4, acrossMm: 4.75 * 25.4, label: 'Standard US plate pattern: 7 in x 4.75 in, 1/4 in screws' };
  // The four plate tabs: a 20 mm boss (a 1/4-14 pilot keeps (20 - 5.2) / 2 = 7.4 mm of plastic round it,
  // more than twice the 3.175 mm screw radius; an M6 insert 6 mm).
  //  tap:    1/4-14 thread-forming (type AB) plate screw straight into the plastic. Major 6.35 mm, minor about 4.7 mm;
  //          a 5.2 mm pilot engages (6.35 - 5.2) / (6.35 - 4.7) = 70% of the thread depth, the usual 60-75% for
  //          PLA / PETG bosses (more risks splitting the boss, less strips). At least 12.7 mm (2 x D) of thread in the tab.
  //  insert: an M6 heat-set insert (common size: 8.0 mm hole, 12.7 mm long), then an M6 machine screw; the hole runs 3 mm
  //          past the insert for the melt and the screw tip.
  var PLATE_SCREWS = {
    tap: { label: '1/4-14 plate screw (self-tapping)', pilotMm: 5.2, clearanceMm: 6.5, panHeadMm: 12.7, flatHeadMm: 12.7, minBiteMm: 12.7, holeExtraMm: 1.5,
      lengthsIn: [0.5, 0.625, 0.75, 1, 1.25] },
    insert: { label: 'M6 heat-set insert + M6 screw', pilotMm: 8.0, clearanceMm: 6.5, panHeadMm: 10.5, flatHeadMm: 12, minBiteMm: 9, insertLenMm: 12.7, holeExtraMm: 3,
      lengthsMm: [10, 12, 16, 20, 25] }
  };
  var PLATE_BOSS_MM = 20;

  // Neck screws (wood screws through the back, into the neck heel): the shank
  // diameter, the clearance hole that lets it slide without binding, and the
  // pan-head diameter and height (wells are head + WELL_CLEAR_MM across and
  // head height + WELL_CLEAR_MM deep from the back; no washer).
  var WELL_CLEAR_MM = 1.0;
  var NECK_SCREWS = {
    '#8':  { shankMm: 4.17, holeMm: 4.6, headMm: 8.4, headHeightMm: 3.2 },
    '#10': { shankMm: 4.83, holeMm: 5.2, headMm: 9.5, headHeightMm: 3.5 }
  };

  // Body style presets (generic names). Values not listed keep defaults.
  var STYLES = {
    parlor: {
      label: 'Parlor',
      values: { shape: 'bouts', lengthIn: 12.5, lowerWidthIn: 9.5, waistWidthIn: 5.75, upperWidthIn: 7.0,
        lowerPos: 0.30, waistPos: 0.57, upperPos: 0.80, depthIn: 3.25 }
    },
    'small-dread': {
      label: 'Small dreadnought style',
      values: { shape: 'bouts', lengthIn: 12.75, lowerWidthIn: 10.0, waistWidthIn: 7.25, upperWidthIn: 8.25,
        lowerPos: 0.31, waistPos: 0.56, upperPos: 0.78, depthIn: 3.5 }
    },
    round: {
      label: 'Round',
      values: { shape: 'bouts', lengthIn: 11.5, lowerWidthIn: 11.5, waistWidthIn: 11.5, upperWidthIn: 11.5,
        lowerPos: 0.5, waistPos: 0.5, upperPos: 0.5, depthIn: 3.0 }
    },
    'cigar-box': {
      label: 'Cigar-box style',
      values: { shape: 'box', lengthIn: 12.0, widthIn: 7.0, cornerRadiusIn: 0.5, depthIn: 3.0 }
    },
    // A standard US license plate is the top: a real 12" x 6" plate with 1/4"
    // corners drops into the opening. The length / width / corner here are the
    // PLATE's; the opening (the rim's inside face) is the plate plus
    // fromOpening.clearanceMm per side (its corners 1/4" + that), and the
    // outside grows by the wall: 311.8 x 159.4 mm at the 3 mm wall, which fits
    // the H2C right-nozzle bed (303 x 318 mm usable) at 100%. The neck goes on
    // one short end; the 12" axis is the body length. The default top is the
    // plate itself: 1.0 mm (0.040" aluminium, the usual plate stock; older or
    // thinner plates of 0.032" / 0.8 mm then sit 0.2 mm lower, never proud).
    'license-plate': {
      label: 'License plate',
      fromOpening: { clearanceMm: 0.5 },
      values: { shape: 'box', lengthIn: 12.0, widthIn: 6.0, cornerRadiusIn: 0.25, depthIn: 2.5, panelThicknessMm: 1.0 }
    },
    // Single-cutaway slab body: Mike's t-style-body-outline.svg (path
    // cls-1), uniformly scaled to 12.9" long (10.52" wide) at 100%. That is
    // the whole of a 12.9" bed, so on the default print bed (H2C, right
    // nozzle, 305 x 320 mm, less the 2 mm total margin = 303 x 318 mm, body
    // length along the 320 mm side) it is scaled uniformly to fit, about 97.1%. The pocket (2.75 x 1.5 in), wall, shelf
    // and holes stay true size; "100%" stays selectable (outlineScalePct 100, fitBed false).
    't-style': {
      label: 'T-Style',
      values: { shape: 'tstyle', lengthIn: 12.9, widthIn: 10.52, depthIn: 1.85 }
    }
  };
  var STYLE_KEYS = ['parlor', 'small-dread', 'round', 'cigar-box', 'license-plate', 't-style'];
  var STYLE_FIELDS = ['shape', 'lengthIn', 'lowerWidthIn', 'waistWidthIn', 'upperWidthIn',
    'lowerPos', 'waistPos', 'upperPos', 'widthIn', 'cornerRadiusIn', 'depthIn'];

  function styleParams(key) {
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) { out[k] = DEFAULTS[k]; });
    var st = STYLES[key] || STYLES[DEFAULTS.style];   // an unknown or retired style (e.g. the old 'custom') -> the default preset
    Object.keys(st.values).forEach(function (k) { out[k] = st.values[k]; });
    out.style = STYLES[key] ? key : DEFAULTS.style;
    return out;
  }

  // Which preset the given values match exactly; null when the dimensions
  // have been edited away from every preset (the style menu keeps its choice).
  function matchStyle(p) {
    for (var i = 0; i < STYLE_KEYS.length; i++) {
      var v = STYLES[STYLE_KEYS[i]].values, ok = true;
      for (var k in v) {
        if (STYLE_FIELDS.indexOf(k) < 0) continue;   // the outline only (a preset's top thickness is a default, not part of its shape)
        if (typeof v[k] === 'number' ? Math.abs(Number(p[k]) - v[k]) > 1e-9 : p[k] !== v[k]) { ok = false; break; }
      }
      if (ok) return STYLE_KEYS[i];
    }
    return null;
  }

  function withDefaults(p) {
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) {
      out[k] = (p && p[k] !== undefined && p[k] !== null && p[k] !== '') ? p[k] : DEFAULTS[k];
      if (typeof DEFAULTS[k] === 'number') out[k] = Number(out[k]);
    });
    // there is no free-form style: an unknown or retired one (e.g. 'custom' from
    // an old saved setting) is labelled as the default; the shape fields given are kept
    if (!STYLES[out.style]) out.style = DEFAULTS.style;
    return out;
  }

  // ------------------------------------------------------------------
  // Outline: half width hw(y) of the body, symmetric about x = 0.
  // ------------------------------------------------------------------
  function shapeOf(p) {
    var L = p.lengthIn * IN;
    if (p.shape === 'tstyle') return tstyleShape(p, L);
    if (p.shape === 'box') {
      // sized from the opening (license plate: the plate's size): the outside is that plus openingGrowMm all round
      var g = p.openingGrowMm > 0 ? p.openingGrowMm : 0;
      L += 2 * g;
      var hwb = p.widthIn * IN / 2 + g;
      var r = Math.max(0.5, Math.min(p.cornerRadiusIn * IN + g, hwb - 0.5, L / 2 - 0.5));
      return { kind: 'box', L: L, hw: hwb, r: r };
    }
    var c1 = clamp(p.lowerPos, 0.05, 0.95) * L;
    var c2 = clamp(p.upperPos, 0.05, 0.95) * L;
    if (c2 < c1) c2 = c1;
    var yw = clamp(p.waistPos * L, c1, c2);
    return { kind: 'bouts', L: L, c1: c1, c2: c2, yw: yw,
      h1: p.lowerWidthIn * IN / 2, hw: p.waistWidthIn * IN / 2, h2: p.upperWidthIn * IN / 2 };
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // Distance from the centre line (x = 0) to the outline at y, on the
  // 'right' (+x, default) or 'left' (-x) side.
  function halfWidth(sh, y, side) {
    var L = sh.L;
    if (sh.kind === 'tstyle') return polyHalfWidth(sh.poly, y, side === 'left' ? 'left' : 'right');
    if (y <= 0 || y >= L) return 0;
    if (sh.kind === 'box') {
      var r = sh.r, d = 0;
      if (y < r) d = r - Math.sqrt(Math.max(0, r * r - (r - y) * (r - y)));
      else if (y > L - r) d = r - Math.sqrt(Math.max(0, r * r - (y - (L - r)) * (y - (L - r))));
      return sh.hw - d;
    }
    if (y <= sh.c1) {
      var u = (sh.c1 - y) / sh.c1;
      return sh.h1 * Math.sqrt(Math.max(0, 1 - u * u));
    }
    if (y >= sh.c2) {
      var w = (y - sh.c2) / (L - sh.c2);
      return sh.h2 * Math.sqrt(Math.max(0, 1 - w * w));
    }
    // smooth (cosine) blends lower bout -> waist -> upper bout
    if (y <= sh.yw) {
      var t = sh.yw > sh.c1 ? (y - sh.c1) / (sh.yw - sh.c1) : 1;
      return sh.h1 + (sh.hw - sh.h1) * (1 - Math.cos(Math.PI * t)) / 2;
    }
    var t2 = sh.c2 > sh.yw ? (y - sh.yw) / (sh.c2 - sh.yw) : 1;
    return sh.hw + (sh.h2 - sh.hw) * (1 - Math.cos(Math.PI * t2)) / 2;
  }

  // ------------------------------------------------------------------
  // T-Style: outline traced from a drawing of the single-cutaway slab
  // body (t-style-body-outline.svg, path cls-1), neck end on the right.
  // TSTYLE_POCKET is the drawing's neck pocket (the marker in the first file,
  // the notch cut into the outline in t-style-with-pocket-and-holes.svg: same
  // rectangle, x 748.66-964.66, y 371.43-479.43, r = 18 corners): its right
  // end is the neck end and its centre line is the body's centre line. The
  // builder keeps the pocket SPEC (2.75 x 1.5 in, never scaled) and anchors it
  // to that open end and centre line; the drawing's notch is 3.01 in long
  // (216 units) by 1.505 in wide (108 units), so the spec pocket stops 6.6 mm
  // short of the notch's inner end.
  // ------------------------------------------------------------------
  var TSTYLE_PATH = 'M853.1,621.68c-73.46-46.33-51.86-100.39-38.53-115.61,3.9-4.46,9.57-9.64,17.1-14.25,5.91-4.83,4.98-12.39,4.98-12.39h-69.99c-9.94,0-18-8.06-18-18v-72c0-9.94,8.06-18,18-18h198c0-13.83-90.14-23.75-44.49-91.04,39.14-57.69,63.54-180.51-75.54-178.14-114.58,7.25-153.26,57.69-213.83,60.07-45.27,1.78-114.72-28.21-174.6-60.73C254.76,8.73,151.91,52.1,94.4,131.27c-36.41,54.9-50.17,145.07-55.37,205.37-.05.65-.11,1.29-.16,1.92v177.63c.01.15.02.3.04.45,6.39,73.1,26.24,194.14,87.85,241.27,26.08,19.96,54.54,36.22,75.46,40.38,63.18,12.57,143.69,7.83,253.99-43.02,59.88-32.52,129.33-62.51,174.6-60.73,60.57,2.38,99.25,52.81,213.83,60.07,57.73,0,106.19-22.99,106.19-60.81,0-48.06-55.34-45.39-97.73-72.12Z';
  var TSTYLE_POCKET = { x0: 748.66, x1: 964.66, y0: 371.43, y1: 479.43 };
  // where the cutaway side of the notch ends: the outline's curve leaves the notch edge at x = 836.65
  var TSTYLE_OPEN_X = 836.65;

  // SVG path (M/L/H/V/C/S/Z, absolute or relative) -> points, curves
  // flattened to n segments each
  function flattenPath(d, n) {
    var tok = d.match(/[MmLlHhVvCcSsZz]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g), i = 0, cmd = null;
    var cx = 0, cy = 0, sx = 0, sy = 0, lc = null, pts = [];
    function num() { return parseFloat(tok[i++]); }
    while (i < tok.length) {
      if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
      var rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      var ox = rel ? cx : 0, oy = rel ? cy : 0;
      if (C === 'M') { cx = num() + ox; cy = num() + oy; sx = cx; sy = cy; pts.push([cx, cy]); cmd = rel ? 'l' : 'L'; lc = null; }
      else if (C === 'Z') { cx = sx; cy = sy; lc = null; }
      else if (C === 'L') { cx = num() + ox; cy = num() + oy; pts.push([cx, cy]); lc = null; }
      else if (C === 'H') { cx = num() + ox; pts.push([cx, cy]); lc = null; }
      else if (C === 'V') { cy = num() + oy; pts.push([cx, cy]); lc = null; }
      else {
        var c1;
        if (C === 'C') c1 = [num() + ox, num() + oy];
        else c1 = lc ? [2 * cx - lc[0], 2 * cy - lc[1]] : [cx, cy];
        var c2 = [num() + ox, num() + oy], e = [num() + ox, num() + oy];
        for (var k = 1; k <= n; k++) {
          var t = k / n, u = 1 - t;
          pts.push([u * u * u * cx + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * e[0],
                    u * u * u * cy + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * e[1]]);
        }
        lc = c2; cx = e[0]; cy = e[1];
      }
    }
    var a = pts[0], b = pts[pts.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) pts.pop();
    return pts;
  }
  var tstyleRaw = null;
  function tstyleDrawing() {
    if (tstyleRaw) return tstyleRaw;
    var pts = flattenPath(TSTYLE_PATH, 48), x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    pts.forEach(function (q) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); });
    tstyleRaw = { pts: pts, x0: x0, x1: x1, y0: y0, y1: y1 };
    return tstyleRaw;
  }
  // natural width / length of the drawing, and the pocket marker's size
  // in units of the body length
  function tstyleProportions() {
    var r = tstyleDrawing(), len = r.x1 - r.x0, P = TSTYLE_POCKET;
    return { widthPerLength: (r.y1 - r.y0) / len, pocketLength: (P.x1 - P.x0) / len, pocketWidth: (P.y1 - P.y0) / len,
      pocketEndGap: (r.x1 - P.x1) / len };
  }
  function convexHull(pts) {
    var a = pts.slice().sort(function (p, q) { return p[0] - q[0] || p[1] - q[1]; });
    function cr(o, p, q) { return (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]); }
    var lo = [], hi = [];
    a.forEach(function (p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); });
    for (var i = a.length - 1; i >= 0; i--) { var p = a[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
    lo.pop(); hi.pop();
    return lo.concat(hi);
  }
  function tstyleShape(p, L) {
    var r = tstyleDrawing(), P = TSTYLE_POCKET;
    var sy = L / (r.x1 - r.x0);                                   // uniform scale from the length
    var natW = (r.y1 - r.y0) * sy;
    var W = p.widthIn ? p.widthIn * IN : natW;
    var sx = Math.abs(W - natW) < 0.15 ? sy : W / (r.y1 - r.y0);  // optional width stretch
    var yc = (P.y0 + P.y1) / 2, mir = p.leftHanded ? -1 : 1;
    // builder axes: y = along the body from the tail, x = across, +x = treble
    // (the drawing's +y, below the pocket, is the cutaway side)
    var raw = r.pts.map(function (q) { return [mir * (q[1] - yc) * sx, (q[0] - r.x0) * sy]; });
    // The drawing's outline has the neck pocket cut into it as a notch: its
    // bass-side edge runs the notch's whole length, but on the cutaway
    // (treble) side the edge only runs from the notch's inner end to
    // x = 836.65, where the outline curves away into the cutaway, so that side
    // of the pocket is open for the neck-end half, like a bolt-on electric.
    // The builder needs the pocket area to be body (the block and floor are
    // under it; the pocket is cut out of it afterwards), so the notch is
    // filled with a rectangle exactly the width of the pocket (spec pocket
    // 2.75 in long, the notch is 3.01 in: filled out to his inner end too).
    // Beyond the cutaway's end the rectangle's edge is the outline's edge
    // (nothing beside the pocket: open side). A printed wall needs 3 mm on the
    // bass side where his curve runs out to nothing at the neck end, so that
    // side gets a wall strip. The pocket, wall and shelf are true size.
    var pocketHalf = (p.pocketWidthIn !== undefined ? p.pocketWidthIn : DEFAULTS.pocketWidthIn) * IN / 2 +
      (p.pocketFitMm !== undefined ? p.pocketFitMm : DEFAULTS.pocketFitMm);
    var pl = (p.pocketLengthIn !== undefined ? p.pocketLengthIn : DEFAULTS.pocketLengthIn) * IN;
    var wallT = p.wallMm !== undefined ? p.wallMm : DEFAULTS.wallMm;
    var side = pocketHalf + wallT;
    var notchIn = L - (P.x1 - P.x0) * sy;                         // his notch's inner end
    var fillRect = [[-pocketHalf, Math.min(notchIn, L - pl) - 0.01], [pocketHalf, Math.min(notchIn, L - pl) - 0.01], [pocketHalf, L], [-pocketHalf, L]];
    // bass side (the side opposite the cutaway) wall strip, from the pocket's inner end to the neck end
    var bs = -mir, notchHalf = (P.y1 - P.y0) / 2 * sx, bassOut = Math.max(side, notchHalf + 0.05);   // (a pocket narrower than his notch must not leave a slit beside it)
    var wallRect = [[bs * pocketHalf, L - pl - wallT], [bs * bassOut, L - pl - wallT], [bs * bassOut, L], [bs * pocketHalf, L]];
    var parts = [raw, fillRect, wallRect];
    // cutaway side, closed part: the notch's own straight wall (x = notchHalf, from his inner end to the opening); a narrower pocket would leave a
    // slit between it and the pocket, so that is filled; a wider pocket simply cuts into the wall
    var openOn = !(p.pocketOpen === false || p.pocketOpen === 'false' || p.pocketOpen === 0);
    var openY = L - (P.x1 - TSTYLE_OPEN_X) * sy;   // (his opening point: the notch wall ends where the outline curves away)
    if (notchHalf > pocketHalf) parts.push([[mir * (pocketHalf - 0.01), Math.min(notchIn, L - pl) - 0.01], [mir * (notchHalf + 0.05), Math.min(notchIn, L - pl) - 0.01], [mir * (notchHalf + 0.05), openY], [mir * (pocketHalf - 0.01), openY]]);
    // a short pocket would leave only a few mm of closed wall (pocket 2.0 in: 5.5 mm), which is too short to be a wall: keep at least 12 mm
    var minClosed = 12, closedEnd = L - pl + minClosed;
    if (openOn && closedEnd > openY) parts.push([[mir * (pocketHalf - 0.01), Math.min(notchIn, L - pl) - 0.01], [mir * Math.max(side, notchHalf + 0.05), Math.min(notchIn, L - pl) - 0.01],
      [mir * Math.max(side, notchHalf + 0.05), closedEnd], [mir * (pocketHalf - 0.01), closedEnd]]);
    if (!openOn) { var cw = Math.max(side, notchHalf + 0.05), cy0 = Math.min(notchIn, L - pl - wallT) - 0.01; parts = [raw, [[-cw, cy0], [cw, cy0], [cw, L], [-cw, L]]]; }   // closed: one wall rectangle each side, the notch filled flat
    var poly = tstyleUnion(parts);
    if (openOn && closedEnd > openY) openY = closedEnd;   // (the wall rectangle above runs on to there)
    if (!openOn) openY = undefined;
    // c1: where the lower bout is widest (the sides run straight there)
    var c1 = 0, wBest = 0;
    for (var yy = 0.1 * L; yy < 0.6 * L; yy += 0.5) {
      var ww = polyHalfWidth(poly, yy, 'left') + polyHalfWidth(poly, yy, 'right');
      if (ww > wBest) { wBest = ww; c1 = yy; }
    }
    return { kind: 'tstyle', L: L, W: W, poly: poly, c1: c1, side: side, raw: raw, scale: [sx, sy], openFromY: openOn ? openY : undefined,
      cutawaySide: p.leftHanded ? 'left' : 'right' };
  }
  function tstyleUnion(paths) {
    var c = new ClipperLib.Clipper(), sol = new ClipperLib.Paths();
    paths.forEach(function (pp) {
      var ar = pp.map(function (q) { return { X: Math.round(q[0] * 1000), Y: Math.round(q[1] * 1000) }; });
      if (ClipperLib.Clipper.Area(ar) < 0) ar.reverse();
      c.AddPath(ar, ClipperLib.PolyType.ptSubject, true);
    });
    c.Execute(ClipperLib.ClipType.ctUnion, sol, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    var best = sol[0];
    sol.forEach(function (q) { if (Math.abs(ClipperLib.Clipper.Area(q)) > Math.abs(ClipperLib.Clipper.Area(best))) best = q; });
    ClipperLib.Clipper.CleanPolygon(best, 20);
    if (ClipperLib.Clipper.Area(best) < 0) best.reverse();
    return best.map(function (q) { return [q.X / 1000, q.Y / 1000]; });
  }
  // furthest extent of a polygon on one side of x = 0 along the line y
  function polyHalfWidth(poly, y, side) {
    var best = 0, n = poly.length;
    for (var i = 0; i < n; i++) {
      var a = poly[i], b = poly[(i + 1) % n];
      if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) continue;
      var x = a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
      best = Math.max(best, side === 'left' ? -x : x);
    }
    return best;
  }

  // Closed outline, counter-clockwise, in mm: [[x, y], ...]
  function outlinePoints(sh) {
    var L = sh.L, ys = [], i;
    if (sh.kind === 'tstyle') {
      return sh.poly.slice();
    }
    if (sh.kind === 'box') {
      var n = 12;
      for (i = 0; i <= n; i++) ys.push(sh.r * (1 - Math.cos(Math.PI / 2 * i / n)));
      var m = Math.max(1, Math.ceil((L - 2 * sh.r) / 20));
      for (i = 1; i < m; i++) ys.push(sh.r + (L - 2 * sh.r) * i / m);
      for (i = 0; i <= n; i++) ys.push(L - sh.r + sh.r * Math.sin(Math.PI / 2 * i / n));
      // box ends are flat: corners only, the end edge is a straight line
      var right = [], left = [];
      ys = dedupe(ys);
      ys.forEach(function (y) {
        var hw = y <= 0 || y >= L ? sh.hw - sh.r : halfWidth(sh, y);
        right.push([hw, y]);
      });
      for (i = right.length - 1; i >= 0; i--) left.push([-right[i][0], right[i][1]]);
      return right.concat(left);
    }
    var N = 28;
    for (i = 0; i <= N; i++) ys.push(sh.c1 * (1 - Math.cos(Math.PI / 2 * i / N)));
    var mid = Math.max(1, Math.ceil((sh.c2 - sh.c1) / 4));
    for (i = 1; i < mid; i++) ys.push(sh.c1 + (sh.c2 - sh.c1) * i / mid);
    for (i = 0; i <= N; i++) ys.push(sh.c2 + (L - sh.c2) * Math.sin(Math.PI / 2 * i / N));
    ys = dedupe(ys);
    var pts = [[0, 0]];
    ys.forEach(function (y) { if (y > 0 && y < L) pts.push([halfWidth(sh, y), y]); });
    pts.push([0, L]);
    for (i = ys.length - 1; i >= 0; i--) {
      var yy = ys[i];
      if (yy > 0 && yy < L) pts.push([-halfWidth(sh, yy), yy]);
    }
    return pts;
  }

  function dedupe(ys) {
    ys.sort(function (a, b) { return a - b; });
    var out = [];
    ys.forEach(function (y) { if (!out.length || y - out[out.length - 1] > 1e-6) out.push(y); });
    return out;
  }

  // ------------------------------------------------------------------
  // Clipper helpers (integer microns)
  // ------------------------------------------------------------------
  function toPath(pts) {
    return pts.map(function (q) { return { X: Math.round(q[0] * S), Y: Math.round(q[1] * S) }; });
  }
  function rect(x0, y0, x1, y1) { // mm
    return [toPath([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])];
  }
  function circle(cx, cy, r, n) {
    n = n || 24;
    var pts = [];
    for (var i = 0; i < n; i++) {
      var a = 2 * Math.PI * i / n;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return [toPath(pts)];
  }
  function boolOp(type, a, b) {
    var c = new ClipperLib.Clipper();
    c.PreserveCollinear = true;
    if (a && a.length) c.AddPaths(a, ClipperLib.PolyType.ptSubject, true);
    if (b && b.length) c.AddPaths(b, ClipperLib.PolyType.ptClip, true);
    var out = new ClipperLib.Paths();
    c.Execute(type, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return cleanTiny(out);
  }
  function boolTree(type, a, b) {
    var c = new ClipperLib.Clipper();
    c.PreserveCollinear = true;
    if (a && a.length) c.AddPaths(a, ClipperLib.PolyType.ptSubject, true);
    if (b && b.length) c.AddPaths(b, ClipperLib.PolyType.ptClip, true);
    var tree = new ClipperLib.PolyTree();
    c.Execute(type, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return tree;
  }
  function union() {
    var all = [];
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) all = all.concat(arguments[i]);
    return boolOp(ClipperLib.ClipType.ctUnion, all, []);
  }
  function diff(a, b) { return boolOp(ClipperLib.ClipType.ctDifference, a, b); }
  function inter(a, b) { return boolOp(ClipperLib.ClipType.ctIntersection, a, b); }
  function offset(paths, dMm) {
    if (!paths.length) return [];
    if (Math.abs(dMm) < 1e-9) return paths.slice();
    var co = new ClipperLib.ClipperOffset(2, ARC_TOL);
    co.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
    var out = new ClipperLib.Paths();
    co.Execute(out, dMm * S);
    return union(out);
  }
  // drop slivers (|area| < 0.01 mm^2) that booleans of shared edges can leave
  function cleanTiny(paths) {
    return paths.filter(function (p) { return p.length >= 3 && Math.abs(ClipperLib.Clipper.Area(p)) > 0.01 * S * S; });
  }
  // Remove spikes: a vertex where the outline doubles back on itself
  // (turn of nearly 180 degrees), which offsets/booleans with collinear
  // points kept can leave behind. Their walls would have no inside.
  function cleanSpikes(paths) {
    return paths.map(function (path) {
      var pts = path.slice(), changed = true;
      while (changed && pts.length >= 3) {
        changed = false;
        // micro-loops: the outline comes back to (within 2 microns of) a
        // vertex a few steps later; drop the loop
        for (var i0 = 0; i0 < pts.length; i0++) {
          for (var j0 = i0 + 2; j0 <= i0 + 8 && j0 < pts.length; j0++) {
            if (Math.abs(pts[j0].X - pts[i0].X) <= 2 && Math.abs(pts[j0].Y - pts[i0].Y) <= 2) {
              pts.splice(i0 + 1, j0 - i0); changed = true; break;
            }
          }
        }
        for (var i = 0; i < pts.length && pts.length >= 3; i++) {
          var a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
          var ux = b.X - a.X, uy = b.Y - a.Y, vx = c.X - b.X, vy = c.Y - b.Y;
          if ((ux === 0 && uy === 0) || (vx === 0 && vy === 0)) { pts.splice(i, 1); changed = true; i--; continue; }
          var dot = ux * vx + uy * vy, cr = ux * vy - uy * vx;
          if (dot < 0 && Math.abs(cr) < 0.03 * Math.abs(dot)) { pts.splice(i, 1); changed = true; i--; }
        }
      }
      return pts;
    }).filter(function (p) { return p.length >= 3 && ClipperLib.Clipper.Area(p) !== 0; });
  }
  function areaMm2(paths) {
    var a = 0;
    paths.forEach(function (p) { a += ClipperLib.Clipper.Area(p); });
    return a / (S * S);
  }
  function pathsToMm(paths) {
    return paths.map(function (p) { return p.map(function (q) { return [q.X / S, q.Y / S]; }); });
  }

  // Insert a vertex wherever an edge crosses one of the given vertical
  // (x = const) or horizontal (y = const) lines (integer microns). Every
  // straight cut later made along those lines (pocket sides, block
  // edges, block edges) then meets the
  // curve exactly at an existing vertex, so no boolean ever has to
  // invent (and round) a crossing point — that keeps neighbouring slabs
  // exactly consistent and the mesh watertight.
  function presplit(paths, xs, ys) {
    return paths.map(function (path) {
      var out = [], n = path.length;
      for (var i = 0; i < n; i++) {
        var a = path[i], b = path[(i + 1) % n];
        out.push(a);
        var cuts = [];
        xs.forEach(function (x) {
          if ((a.X - x) * (b.X - x) < 0) {
            var t = (x - a.X) / (b.X - a.X);
            cuts.push([t, { X: x, Y: Math.round(a.Y + (b.Y - a.Y) * t) }]);
          }
        });
        ys.forEach(function (y) {
          if ((a.Y - y) * (b.Y - y) < 0) {
            var t = (y - a.Y) / (b.Y - a.Y);
            cuts.push([t, { X: Math.round(a.X + (b.X - a.X) * t), Y: y }]);
          }
        });
        cuts.sort(function (u, v) { return u[0] - v[0]; });
        cuts.forEach(function (c) {
          var last = out[out.length - 1];
          if (last.X !== c[1].X || last.Y !== c[1].Y) out.push(c[1]);
        });
      }
      return out;
    });
  }

  // ------------------------------------------------------------------
  // Slab mesher: levels[k]..levels[k+1] holds region regions[k].
  // Returns a closed triangle mesh (flat array, mm).
  // ------------------------------------------------------------------
  function meshSlabs(levels, regions) {
    var tris = []; // integer microns, 9 per triangle
    var n = regions.length, k, i;

    // Canonical vertex objects (exactly equal coordinates only) and no
    // repeated points in a path.
    var reps = new Map();
    function snap(q) {
      var key = q.X + ',' + q.Y, r = reps.get(key);
      if (!r) { r = { X: q.X, Y: q.Y }; reps.set(key, r); }
      return r;
    }
    regions = regions.map(function (paths) {
      var out = [];
      paths.forEach(function (path) {
        var np = [];
        path.forEach(function (q) {
          var r = snap(q);
          if (!np.length || np[np.length - 1] !== r) np.push(r);
        });
        while (np.length > 1 && np[0] === np[np.length - 1]) np.pop();
        if (np.length >= 3) out.push(np.map(function (r) { return { X: r.X, Y: r.Y }; }));
      });
      return out;
    });
    // cap points: a boolean can return a wall vertex a micron or two off
    // (its rounding); use the wall's own vertex then
    var snapFace = function (q) {
      if (reps.has(q.X + ',' + q.Y)) return reps.get(q.X + ',' + q.Y);
      for (var d = 1; d <= 2; d++) for (var dx = -d; dx <= d; dx++) for (var dy = -d; dy <= d; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== d) continue;
        var r = reps.get((q.X + dx) + ',' + (q.Y + dy));
        if (r) return r;
      }
      return snap(q);
    };

    // walls: merge identical edges in consecutive slabs into one tall quad
    var runs = new Map();
    for (k = 0; k < n; k++) {
      regions[k].forEach(function (path) {
        var m = path.length;
        for (var j = 0; j < m; j++) {
          var a = path[j], b = path[(j + 1) % m];
          if (a.X === b.X && a.Y === b.Y) continue;
          var key = a.X + ',' + a.Y + ',' + b.X + ',' + b.Y;
          var r = runs.get(key);
          if (!r) { r = []; runs.set(key, r); }
          r.push(k);
        }
      });
    }
    runs.forEach(function (ks, key) {
      var c = key.split(',').map(Number);
      var s = 0;
      while (s < ks.length) {
        var e = s;
        while (e + 1 < ks.length && ks[e + 1] === ks[e] + 1) e++;
        var z0 = levels[ks[s]], z1 = levels[ks[e] + 1];
        tris.push(c[0], c[1], z0, c[2], c[3], z0, c[2], c[3], z1);
        tris.push(c[0], c[1], z0, c[2], c[3], z1, c[0], c[1], z1);
        s = e + 1;
      }
    });

    // horizontal faces at every level
    for (k = 0; k <= n; k++) {
      var below = k > 0 ? regions[k - 1] : [];
      var above = k < n ? regions[k] : [];
      var z = levels[k];
      faceTris(boolTree(ClipperLib.ClipType.ctDifference, below, above), z, true, tris, snapFace);
      faceTris(boolTree(ClipperLib.ClipType.ctDifference, above, below), z, false, tris, snapFace);
    }

    tris = repairTJunctions(tris);
    var out = new Float32Array(tris.length);
    for (i = 0; i < tris.length; i++) out[i] = tris[i] / S;
    return out;
  }

  function faceTris(tree, z, up, out, snap) {
    function addNode(node) {
      var contour = node.Contour();
      var holes = node.Childs();
      if (ClipperLib.Clipper.Area(contour) !== 0) {
        var coords = [], holeIdx = [], pts = [];
        contour.forEach(function (q) { coords.push(q.X, q.Y); pts.push(q); });
        holes.forEach(function (h) {
          holeIdx.push(pts.length);
          h.Contour().forEach(function (q) { coords.push(q.X, q.Y); pts.push(q); });
        });
        var idx = earcut(coords, holeIdx, 2);
        for (var t = 0; t < idx.length; t += 3) {
          var a = pts[idx[t]], b = pts[idx[t + 1]], c = pts[idx[t + 2]];
          if (snap) { a = snap(a); b = snap(b); c = snap(c); }
          if (a === b || b === c || c === a) continue;
          var cr = (b.X - a.X) * (c.Y - a.Y) - (b.Y - a.Y) * (c.X - a.X);
          if (cr === 0) continue; // exactly degenerate: the T-junction pass closes the gap
          if ((cr > 0) !== up) { var tmp = b; b = c; c = tmp; }
          out.push(a.X, a.Y, z, b.X, b.Y, z, c.X, c.Y, z);
        }
      }
      holes.forEach(function (h) { h.Childs().forEach(addNode); });
    }
    tree.Childs().forEach(addNode);
  }

  // Split triangle edges that have another mesh vertex lying exactly on them, so
  // every edge is shared by exactly two triangles. All edges that can
  // carry such a vertex are horizontal (in one level) or vertical (wall
  // corners), so the search is a 2D grid per level plus a z-list per
  // (x, y) column.
  function repairTJunctions(t) {
    var CELL = 3000;
    var byZ = new Map(), byXY = new Map(), seen = new Set(), i;
    for (i = 0; i < t.length; i += 3) {
      var x = t[i], y = t[i + 1], z = t[i + 2];
      var key = x + ',' + y + ',' + z;
      if (seen.has(key)) continue;
      seen.add(key);
      var g = byZ.get(z);
      if (!g) { g = new Map(); byZ.set(z, g); }
      var ck = Math.floor(x / CELL) + ',' + Math.floor(y / CELL);
      var cell = g.get(ck);
      if (!cell) { cell = []; g.set(ck, cell); }
      cell.push(x, y);
      var xy = x + ',' + y;
      var col = byXY.get(xy);
      if (!col) { col = []; byXY.set(xy, col); }
      col.push(z);
    }
    byXY.forEach(function (col) { col.sort(function (a, b) { return a - b; }); });

    function pointsOnEdge(ax, ay, az, bx, by, bz) {
      var res = [];
      if (az === bz) {
        var g = byZ.get(az);
        var dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
        if (!len2) return res;
        var len = Math.sqrt(len2);
        var steps = Math.ceil(len / CELL) + 1, visited = new Set();
        for (var s = 0; s <= steps; s++) {
          var px = ax + dx * s / steps, py = ay + dy * s / steps;
          var cx = Math.floor(px / CELL), cy = Math.floor(py / CELL);
          for (var ox = -1; ox <= 1; ox++) for (var oy = -1; oy <= 1; oy++) {
            var ck = (cx + ox) + ',' + (cy + oy);
            if (visited.has(ck)) continue;
            visited.add(ck);
            var cell = g.get(ck);
            if (!cell) continue;
            for (var j = 0; j < cell.length; j += 2) {
              var qx = cell[j] - ax, qy = cell[j + 1] - ay;
              // exactly on the segment (integer coordinates: exact test)
              if (qx * dy - qy * dx !== 0) continue;
              var dot = qx * dx + qy * dy;
              if (dot <= 0 || dot >= len2) continue;
              var along = dot / len;
              res.push([along, cell[j], cell[j + 1], az]);
            }
          }
        }
      } else if (ax === bx && ay === by) {
        var col = byXY.get(ax + ',' + ay);
        var lo = Math.min(az, bz), hi = Math.max(az, bz);
        for (var c = 0; c < col.length; c++) {
          if (col[c] > lo && col[c] < hi) res.push([Math.abs(col[c] - az), ax, ay, col[c]]);
        }
      }
      res.sort(function (p, q) { return p[0] - q[0]; });
      return res;
    }

    function same(a, b) { return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]; }
    var out = [];
    for (i = 0; i < t.length; i += 9) {
      var v = [[t[i], t[i + 1], t[i + 2]], [t[i + 3], t[i + 4], t[i + 5]], [t[i + 6], t[i + 7], t[i + 8]]];
      var extra = [], nExtra = 0, which = -1;
      for (var e = 0; e < 3; e++) {
        var a = v[e], b = v[(e + 1) % 3];
        var pts = pointsOnEdge(a[0], a[1], a[2], b[0], b[1], b[2]);
        extra.push(pts);
        if (pts.length) { nExtra++; which = e; }
      }
      if (!nExtra) { out.push(t[i], t[i + 1], t[i + 2], t[i + 3], t[i + 4], t[i + 5], t[i + 6], t[i + 7], t[i + 8]); continue; }
      var loop = [];
      for (e = 0; e < 3; e++) {
        loop.push(v[e]);
        extra[e].forEach(function (p) { loop.push([p[1], p[2], p[3]]); });
      }
      if (nExtra === 1) {
        // fan from the vertex opposite the split edge
        var apex = v[(which + 2) % 3];
        var chain = [v[which]].concat(extra[which].map(function (p) { return [p[1], p[2], p[3]]; }), [v[(which + 1) % 3]]);
        for (var q = 0; q + 1 < chain.length; q++) {
          if (same(apex, chain[q]) || same(apex, chain[q + 1])) continue; // a sliver collapsing onto its own edge
          out.push(apex[0], apex[1], apex[2], chain[q][0], chain[q][1], chain[q][2], chain[q + 1][0], chain[q + 1][1], chain[q + 1][2]);
        }
      } else {
        var cxm = (v[0][0] + v[1][0] + v[2][0]) / 3, cym = (v[0][1] + v[1][1] + v[2][1]) / 3, czm = (v[0][2] + v[1][2] + v[2][2]) / 3;
        for (q = 0; q < loop.length; q++) {
          var p0 = loop[q], p1 = loop[(q + 1) % loop.length];
          if (p0[0] === p1[0] && p0[1] === p1[1] && p0[2] === p1[2]) continue;
          out.push(cxm, cym, czm, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
        }
      }
    }
    return out;
  }

  // ------------------------------------------------------------------
  // Small helpers for the one-piece build
  // ------------------------------------------------------------------
  // Only these scale when the outline is shrunk to fit the bed.
  var OUTLINE_KEYS = ['lengthIn', 'lowerWidthIn', 'waistWidthIn', 'upperWidthIn', 'widthIn', 'cornerRadiusIn'];
  function scaledParams(p, s) {
    var q = {};
    Object.keys(p).forEach(function (k) { q[k] = p[k]; });
    OUTLINE_KEYS.forEach(function (k) { q[k] = p[k] * s; });
    return q;
  }
  // [width across (x), length along (y)] of a point list
  function outlineSize(pts) {
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    pts.forEach(function (q) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); });
    return [x1 - x0, y1 - y0];
  }
  // counter-clockwise rounded rectangle centred on (cx, cy), w across, l along
  function roundedRect(cx, cy, w, l, r, n) {
    n = n || 10;
    r = clamp(r, 0.5, Math.min(w, l) / 2 - 0.01);
    var pts = [], corners = [[cx + w / 2 - r, cy - l / 2 + r, -90], [cx + w / 2 - r, cy + l / 2 - r, 0],
      [cx - w / 2 + r, cy + l / 2 - r, 90], [cx - w / 2 + r, cy - l / 2 + r, 180]];
    corners.forEach(function (c) {
      for (var i = 0; i <= n; i++) {
        var ang = (c[2] + 90 * i / n) * Math.PI / 180;
        pts.push([c[0] + r * Math.cos(ang), c[1] + r * Math.sin(ang)]);
      }
    });
    return pts;
  }
  // n points evenly spaced (by length) round a closed path (mm points)
  function pointsAlong(path, n) {
    if (n <= 0) return [];
    var segs = [], total = 0, i;
    for (i = 0; i < path.length; i++) {
      var a = path[i], b = path[(i + 1) % path.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      segs.push([a, b, l]); total += l;
    }
    var out = [];
    for (var k = 0; k < n; k++) {
      var s = total * (k + 0.5) / n, acc = 0;
      for (i = 0; i < segs.length; i++) {
        if (acc + segs[i][2] >= s) {
          var u = segs[i][2] ? (s - acc) / segs[i][2] : 0;
          out.push([segs[i][0][0] + (segs[i][1][0] - segs[i][0][0]) * u, segs[i][0][1] + (segs[i][1][1] - segs[i][0][1]) * u]);
          break;
        }
        acc += segs[i][2];
      }
    }
    return out;
  }
  function screwLengthIn(mm) { return Math.ceil(mm / IN * 4 - 1e-6) / 4; }

  // Booleans where an offset curve grazes a straight cut can land a
  // vertex a micron or two off the cut line, or two vertices a micron
  // apart, differently in neighbouring slabs (a T-junction the mesher
  // can't close). Across all slabs of one part: snap such vertices onto
  // the split lines and merge near-twins into the one more slabs share.
  function tidy(regs, SXs, SYs, tol) {
    var TOL = tol || 2;
    function snapTo(v, lines) {
      var lo = 0, hi = lines.length - 1;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (lines[mid] < v - TOL) lo = mid + 1; else hi = mid; }
      return lines.length && Math.abs(lines[lo] - v) <= TOL ? lines[lo] : v;
    }
    var cnt = new Map();
    regs = regs.map(function (paths) {
      return paths.map(function (path) {
        return path.map(function (q) {
          var v = { X: snapTo(q.X, SXs), Y: snapTo(q.Y, SYs) };
          var key = v.X + ',' + v.Y;
          cnt.set(key, (cnt.get(key) || 0) + 1);
          return v;
        });
      });
    });
    // near-twins: cluster every vertex within TOL of another (chains
    // too) and use one point per cluster, the one most slabs share
    var keys = Array.from(cnt.keys()), parent = new Map();
    function find(k) { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; }
    keys.forEach(function (k) { parent.set(k, k); });
    keys.forEach(function (k) {
      var xy = k.split(',').map(Number);
      for (var dx = -TOL; dx <= TOL; dx++) for (var dy = -TOL; dy <= TOL; dy++) {
        if (!dx && !dy) continue;
        var k2 = (xy[0] + dx) + ',' + (xy[1] + dy);
        if (parent.has(k2)) { var r1 = find(k), r2 = find(k2); if (r1 !== r2) parent.set(r1, r2); }
      }
    });
    var best = new Map();
    keys.forEach(function (k) {
      var r = find(k), b = best.get(r);
      if (!b || cnt.get(k) > cnt.get(b) || (cnt.get(k) === cnt.get(b) && k < b)) best.set(r, k);
    });
    return regs.map(function (paths) {
      return cleanSpikes(paths.map(function (path) {
        var res = [];
        path.forEach(function (v) {
          var xy = best.get(find(v.X + ',' + v.Y)).split(',').map(Number), w = { X: xy[0], Y: xy[1] };
          var last = res[res.length - 1];
          if (!last || last.X !== w.X || last.Y !== w.Y) res.push(w);
        });
        while (res.length > 1 && res[0].X === res[res.length - 1].X && res[0].Y === res[res.length - 1].Y) res.pop();
        return res;
      }));
    });
  }

  // Put every vertex of `from` that lies (within `tol` microns) on an edge of `into`
  // onto that edge (a vertex is added to the edge's path). Neighbouring slabs
  // then share the same vertices wherever their straight edges overlap, so
  // the mesher sees no T-junction a micron or two off. Returns the new `into`.
  function stitchOnto(from, into, tol) {
    var CELL = 4000, grid = new Map(), adds = into.map(function () { return {}; });
    into.forEach(function (path, ip) {
      var n = path.length;
      for (var i = 0; i < n; i++) {
        var p = path[i], q = path[(i + 1) % n];
        var cx0 = Math.floor((Math.min(p.X, q.X) - tol) / CELL), cx1 = Math.floor((Math.max(p.X, q.X) + tol) / CELL);
        var cy0 = Math.floor((Math.min(p.Y, q.Y) - tol) / CELL), cy1 = Math.floor((Math.max(p.Y, q.Y) + tol) / CELL);
        for (var cx = cx0; cx <= cx1; cx++) for (var cy = cy0; cy <= cy1; cy++) {
          var key = cx + ',' + cy, lst = grid.get(key);
          if (!lst) { lst = []; grid.set(key, lst); }
          lst.push([ip, i]);
        }
      }
    });
    var have = new Set();
    into.forEach(function (path) { path.forEach(function (q) { have.add(q.X + ',' + q.Y); }); });
    var done = new Set();
    from.forEach(function (path) {
      path.forEach(function (v) {
        var vk = v.X + ',' + v.Y;
        if (have.has(vk) || done.has(vk)) return;
        var lst = grid.get(Math.floor(v.X / CELL) + ',' + Math.floor(v.Y / CELL));
        if (!lst) return;
        for (var m = 0; m < lst.length; m++) {
          var ip = lst[m][0], i = lst[m][1], pa = into[ip], p = pa[i], q = pa[(i + 1) % pa.length];
          var ex = q.X - p.X, ey = q.Y - p.Y, L2 = ex * ex + ey * ey;
          if (!L2) continue;
          var t = ((v.X - p.X) * ex + (v.Y - p.Y) * ey) / L2;
          if (t <= 1e-6 || t >= 1 - 1e-6) continue;
          var dx = p.X + ex * t - v.X, dy = p.Y + ey * t - v.Y;
          if (dx * dx + dy * dy > tol * tol) continue;
          (adds[ip][i] = adds[ip][i] || []).push([t, { X: v.X, Y: v.Y }]);
          done.add(vk);
          break;
        }
      });
    });
    return into.map(function (path, ip) {
      var a = adds[ip], out = [];
      path.forEach(function (q, i) {
        out.push(q);
        (a[i] || []).sort(function (m, n) { return m[0] - n[0]; }).forEach(function (c) { out.push(c[1]); });
      });
      return out;
    });
  }
  function stitchSlabs(regs, tol) {
    tol = tol || 3;
    var out = regs.slice(), k, sweep, n = 0;
    function count() { var c = 0; out.forEach(function (r) { r.forEach(function (p) { c += p.length; }); }); return c; }
    for (k = 0; k + 1 < out.length; k++) {
      var m = mutualSplit(out[k], out[k + 1]);   // where the two outlines cross, both get the point
      out[k] = m[0]; out[k + 1] = m[1];
    }
    for (sweep = 0; sweep < 4; sweep++) {
      var before = count();
      for (k = 0; k + 1 < out.length; k++) { out[k + 1] = stitchOnto(out[k], out[k + 1], tol); out[k] = stitchOnto(out[k + 1], out[k], tol); }
      for (k = out.length - 2; k >= 0; k--) { out[k] = stitchOnto(out[k + 1], out[k], tol); out[k + 1] = stitchOnto(out[k], out[k + 1], tol); }
      if (count() === before) break;
    }
    return out;
  }

  // Insert the crossing points of every edge of `a` with every edge of
  // `b` (paths, integer microns) into both, rounded once, so later
  // booleans meet at shared vertices instead of inventing (and rounding)
  // their own crossings differently in each slab. Mutates nothing.
  function mutualSplit(a, b) {
    var addA = a.map(function () { return []; }), addB = b.map(function () { return []; });
    var bb = b.map(function (pb) {
      var r = [Infinity, Infinity, -Infinity, -Infinity];
      pb.forEach(function (q) { if (q.X < r[0]) r[0] = q.X; if (q.Y < r[1]) r[1] = q.Y; if (q.X > r[2]) r[2] = q.X; if (q.Y > r[3]) r[3] = q.Y; });
      return r;
    });
    a.forEach(function (pa, ia) {
      var na = pa.length;
      for (var i = 0; i < na; i++) {
        var p1 = pa[i], p2 = pa[(i + 1) % na];
        var ex0 = Math.min(p1.X, p2.X), ex1 = Math.max(p1.X, p2.X), ey0 = Math.min(p1.Y, p2.Y), ey1 = Math.max(p1.Y, p2.Y);
        b.forEach(function (pb, ib) {
          var r = bb[ib];
          if (ex1 < r[0] || ex0 > r[2] || ey1 < r[1] || ey0 > r[3]) return;
          var nb = pb.length;
          for (var j = 0; j < nb; j++) {
            var q1 = pb[j], q2 = pb[(j + 1) % nb];
            var rx = p2.X - p1.X, ry = p2.Y - p1.Y, sx = q2.X - q1.X, sy = q2.Y - q1.Y;
            var den = rx * sy - ry * sx;
            if (den === 0) continue;
            var t = ((q1.X - p1.X) * sy - (q1.Y - p1.Y) * sx) / den;
            var u = ((q1.X - p1.X) * ry - (q1.Y - p1.Y) * rx) / den;
            if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) continue;
            var X = { X: Math.round(p1.X + rx * t), Y: Math.round(p1.Y + ry * t) };
            addA[ia].push([i, t, X]); addB[ib].push([j, u, X]);
          }
        });
      }
    });
    function apply(paths, adds) {
      return paths.map(function (path, ip) {
        if (!adds[ip].length) return path.slice();
        var by = {};
        adds[ip].forEach(function (c) { (by[c[0]] = by[c[0]] || []).push(c); });
        var out = [];
        path.forEach(function (q, i) {
          out.push(q);
          (by[i] || []).sort(function (m, n) { return m[1] - n[1]; }).forEach(function (c) {
            var last = out[out.length - 1];
            if (last.X !== c[2].X || last.Y !== c[2].Y) out.push(c[2]);
          });
        });
        return out;
      });
    }
    return [apply(a, addA), apply(b, addB)];
  }

  // Stack of z-ranged solids minus z-ranged voids -> slab levels (microns)
  // and one region per slab.
  function stack(solids, voids) {
    var zs = [];
    solids.concat(voids).forEach(function (f) { f.a = Math.round(f.z0 * S); f.b = Math.round(f.z1 * S); zs.push(f.a, f.b); });
    var lo = Infinity, hi = -Infinity;
    solids.forEach(function (f) { lo = Math.min(lo, f.a); hi = Math.max(hi, f.b); });
    zs = zs.filter(function (z) { return z >= lo && z <= hi; }).sort(function (a, b) { return a - b; });
    var levels = [];
    zs.forEach(function (z) { if (!levels.length || z > levels[levels.length - 1]) levels.push(z); });
    var regions = [];
    for (var k = 0; k + 1 < levels.length; k++) {
      var z0 = levels[k], z1 = levels[k + 1], base = [], vv = [];
      solids.forEach(function (f) { if (f.a <= z0 && f.b >= z1) base = base.concat(f.reg); });
      voids.forEach(function (f) { if (f.a <= z0 && f.b >= z1) vv = vv.concat(f.reg); });
      regions.push(cleanSpikes(vv.length ? diff(union(base), union(vv)) : union(base)));
    }
    return { levels: levels, regions: regions };
  }
  // merge consecutive slabs whose regions are identical (fewer levels)
  function mergeSame(st) {
    var lv = [st.levels[0]], rg = [];
    function key(r) { return JSON.stringify(r); }
    st.regions.forEach(function (r, k) {
      if (rg.length && key(rg[rg.length - 1]) === key(r)) lv[lv.length - 1] = st.levels[k + 1];
      else { rg.push(r); lv.push(st.levels[k + 1]); }
    });
    return { levels: lv, regions: rg };
  }

  // ------------------------------------------------------------------
  // The Jack holder's cup: a separate part, printed flange face down (the
  // bed), axis vertical. Slabs from the flange face (h = 0) up to the
  // closed end. Plan axes: X = u (to the right seen from outside), Y = -v.
  // ------------------------------------------------------------------
  function jackPoly(pts) {      // [[x, y]...] -> Clipper path, positive orientation
    var p = toPath(pts);
    if (ClipperLib.Clipper.Area(p) < 0) p.reverse();
    return p;
  }
  function jackDisc(r) { return [jackPoly(Jack.arcPts(r, 0, 2 * Math.PI).slice(0, -1))]; }
  function buildJackCup(input) {
    var d = Jack.design(input || {});
    var Hc = d.cupHeightMm, tf = d.flangeThickMm;
    var hBore = Hc - d.hexTopY, hHexEnd = Hc - d.plateMm, hLb0 = tf + d.lugRootMm;
    var hexR = d.hexMm / Math.sqrt(3), hexPts = [];
    for (var i = 0; i < 6; i++) hexPts.push([hexR * Math.cos(i * Math.PI / 3), hexR * Math.sin(i * Math.PI / 3)]);
    var hex = [jackPoly(hexPts)];
    // levels: a 0.4 mm grid plus every feature height
    var feat = [0, tf, hLb0, hLb0 + d.lugHeightMm, hLb0 + d.lugThickMm, hBore, hHexEnd, Hc];
    if (d.coneMm) feat.push(hHexEnd + d.coneMm - 0);
    var all = feat.slice();
    for (var g = 0.4; g < Hc - 0.04; g += 0.4) all.push(g);
    all = all.filter(function (h) { return h >= -1e-9 && h <= Hc + 1e-9; }).sort(function (a, b) { return a - b; });
    var lv = [];
    all.forEach(function (h) {
      var isF = feat.some(function (f) { return Math.abs(f - h) < 1e-9; });
      if (lv.length && h - lv[lv.length - 1] < 0.04) { if (isF) lv[lv.length - 1] = h; return; }
      lv.push(h);
    });
    var riAt = function (h) { return d.boreMm[1] / 2 - (d.boreMm[1] - d.boreMm[0]) / 2 * Math.min(1, h / d.boreLenMm); };
    var levels = lv.map(function (h) { return Math.round(h * S); }), regions = [], k;
    var lugSectors = function (extent) {
      // parallel sides (straight lines at x = +-w, so the same line at every level), the outer face an arc
      var w = d.lugWidthMm / 2, r = d.rBarrel + extent;
      return d.entry.map(function (e) {
        var sg = Math.sin(e) > 0 ? 1 : -1, pts = [[-w, sg * (d.rBarrel - 0.8)]], a0 = Math.asin(w / r), n = 8, i2;
        for (i2 = 0; i2 <= n; i2++) { var aa = Math.PI / 2 + a0 - 2 * a0 * i2 / n; pts.push([r * Math.cos(aa), sg * r * Math.sin(aa)]); }
        pts.push([w, sg * (d.rBarrel - 0.8)]);
        return jackPoly(pts.map(function (q) { return [q[0], -q[1]]; }));
      });
    };
    // the lugs' straight sides cross the barrel circle: put those points on the circle once, for every level
    var barrelDisc = mutualSplit(jackDisc(d.rBarrel), lugSectors(d.lugHeightMm))[0];
    var flangeDisc = jackDisc(d.rFlange);
    for (k = 0; k + 1 < lv.length; k++) {
      var h0 = lv[k], h1 = lv[k + 1], hm = (h0 + h1) / 2;
      var outer = hm < tf ? flangeDisc : barrelDisc;
      if (hm > hLb0 && hm < hLb0 + d.lugThickMm) outer = union(outer, lugSectors(Math.min(d.lugHeightMm, h1 - hLb0)));
      var voidR;
      if (hm < hBore) voidR = jackDisc(riAt(h1));
      else if (hm < hHexEnd) voidR = union(hex, jackDisc(Math.max(0.1, riAt(hBore) - (h1 - hBore))));
      else if (d.coneMm && hm < hHexEnd + d.coneMm) voidR = union(offset(hex, -(h1 - hHexEnd)), jackDisc(d.holeMm / 2));
      else voidR = jackDisc(d.holeMm / 2);
      regions.push(diff(outer, voidR));
    }
    regions = stitchSlabs(tidy(regions, [], [], 3), 3);
    var tris = meshSlabs(levels, regions);
    var num = Jack.numbers(d, 3);
    return {
      tris: tris, levels: levels, regions: regions, design: d,
      meta: {
        heightMm: Hc, flangeMm: d.flangeMm, flangeThickMm: tf, barrelMm: d.barrelMm, barrelLenMm: d.barrelLenMm, holeMm: d.holeMm,
        hexMm: d.hexMm, hexDepthMm: d.hexDepthMm, nutSeat: d.nutSeat, coneMm: d.coneMm,
        lugs: { count: d.nLug, widthMm: d.lugWidthMm, heightMm: d.lugHeightMm, outerDiaMm: 2 * d.rLug, rootFromFlangeMm: d.lugRootMm, thickMm: d.lugThickMm, anglesDeg: d.entry.map(function (e) { return e / Jack.DEG; }), undersideDeg: 45 },
        bridges: d.nutSeat === 'flat' ? [{ what: 'nut seat', z: hHexEnd, spanMm: d.hexMm }] : [],
        numbers: num,
        volumeCm3: regions.reduce(function (a, r, i) { return a + areaMm2(r) * (lv[i + 1] - lv[i]); }, 0) / 1000
      }
    };
  }

  // ------------------------------------------------------------------
  // Build everything
  // ------------------------------------------------------------------
  // Every mesh edge shared by exactly two triangles, in opposite directions.
  function meshBadEdges(tris) {
    function key(i) { return Math.round(tris[i] * 1e4) + ',' + Math.round(tris[i + 1] * 1e4) + ',' + Math.round(tris[i + 2] * 1e4); }
    var E = new Map(), bad = 0, i, e;
    for (i = 0; i < tris.length; i += 9) {
      var v = [key(i), key(i + 3), key(i + 6)];
      for (e = 0; e < 3; e++) {
        var a = v[e], b = v[(e + 1) % 3], k = a < b ? a + '|' + b : b + '|' + a, r = E.get(k);
        if (!r) { r = [0, 0]; E.set(k, r); }
        r[0]++; r[1] += a < b ? 1 : -1;
      }
    }
    E.forEach(function (r) { if (r[0] !== 2 || r[1] !== 0) bad++; });
    return bad;
  }

  // Screw-top tabs can, on an odd outline, cross the rim at a grazing angle
  // and leave a micron-sized seam in the mesh. If that happens, slide the tabs
  // a fraction of a millimetre along the rim and rebuild (the seam moves or
  // goes away); the geometry is otherwise identical.
  function build(input) {
    var r = buildOnce(input, 0, 0);
    if (!meshBadEdges(r.body)) return r;
    var i, r2, nudges = [0.13, 0.31, 0.47, 0.71, 0.89, 1.37];
    if (r.meta.screwTop) for (i = 0; i < nudges.length; i++) {
      r2 = buildOnce(input, nudges[i], 0);
      if (r2.meta.screwTop && !meshBadEdges(r2.body)) { r2.meta.screwTop.nudgedMm = nudges[i]; return r2; }
    }
    // The jack holder's flat or boss can also meet the side wall at a grazing angle (seen on the T-Style cutaway side): slide the
    // holder along the side by a fraction of a millimetre (the seam moves or goes away; the holder is otherwise identical)
    if (r.meta.jack && r.meta.jack.on) {
      var jn = [0.07, -0.07, 0.17, -0.17, 0.29, -0.29, 0.43, -0.43, 0.61, -0.61];
      for (i = 0; i < jn.length; i++) {
        r2 = buildOnce(input, 0, 0, jn[i]);
        if (r2.meta.jack && r2.meta.jack.on && !meshBadEdges(r2.body)) { r2.meta.jack.nudgedMm = jn[i]; return r2; }
      }
      // with the screw tabs on as well, the two seams can be independent: try the two nudges together
      if (r.meta.screwTop) for (i = 0; i < 4; i++) {
        r2 = buildOnce(input, nudges[i], 0, jn[i]);
        if (r2.meta.jack && r2.meta.jack.on && r2.meta.screwTop && !meshBadEdges(r2.body)) { r2.meta.jack.nudgedMm = jn[i]; r2.meta.screwTop.nudgedMm = nudges[i]; return r2; }
      }
    }
    // Rarely the neck block's outer wall crosses the rim at a grazing angle
    // (an odd pocket size on a curvy outline): make the block wall a few
    // microns thicker (0.011-0.037 mm; the slicer can't tell) and rebuild.
    var jit = [0.011, 0.023, 0.037, 0.053, 0.071, 0.13, 0.21, 0.33, 0.47];   // (the last few: still well under a nozzle width)
    for (i = 0; i < jit.length; i++) {
      r2 = buildOnce(input, 0, jit[i]);
      if (!meshBadEdges(r2.body)) { r2.meta.neckBlock.jitterMm = jit[i]; return r2; }
    }
    // Still not clean (seen only for a very small T-Style pocket, about 1.25 x 2.0 in, where the block's rounded corner meets the cutaway
    // curve at a grazing angle): hand the mesh back but say so
    if (r.meta.jack && r.meta.jack.on) r.warnings.push('The mesh has open edges where the jack holder meets the side (a bayonet slot meets the side wall at a grazing angle). Move the jack holder along the side by 1 mm or more, or change its height, before slicing.');
    else if (r.meta.shape === 'tstyle') r.warnings.push('The mesh has open edges at this pocket size (' + (+(input.pocketWidthIn || DEFAULTS.pocketWidthIn)).toFixed(2) + ' x ' + (+(input.pocketLengthIn || DEFAULTS.pocketLengthIn)).toFixed(2) + ' in on the T-Style, where the block corner meets the cutaway curve at a grazing angle). Change the pocket width or length by 0.1 in or more before slicing.');
    return r;
  }

  function buildOnce(input, tabNudge, blockJitter, jackNudge) {
    var p = withDefaults(input);
    p.accessPanel = p.accessPanel === true || p.accessPanel === 'true' || p.accessPanel === 1;
    p.fitBed = !(p.fitBed === false || p.fitBed === 'false' || p.fitBed === 0);
    p.leftHanded = p.leftHanded === true || p.leftHanded === 'true' || p.leftHanded === 1;
    function bool(v) { return v === true || v === 'true' || v === 1; }
    p.neckBlockRibs = bool(p.neckBlockRibs);
    p.ladderBraces = !(p.ladderBraces === false || p.ladderBraces === 'false' || p.ladderBraces === 0);
    p.screwTop = bool(p.screwTop);
    p.jackHolder = bool(p.jackHolder);
    p.tailpiece = bool(p.tailpiece);
    p.tailpieceStrings = (p.tailpieceStrings === 4 || p.tailpieceStrings === '4') ? 4 : 3;
    if (p.jackSide !== 'bass') p.jackSide = 'treble';
    if (p.jackNutSeat !== 'cone') p.jackNutSeat = 'flat';
    p.pocketOpen = !(p.pocketOpen === false || p.pocketOpen === 'false' || p.pocketOpen === 0);
    if (!TOP_SCREWS[p.topScrewSize]) p.topScrewSize = '#4';
    if (p.topScrewHead !== 'flat') p.topScrewHead = 'pan';
    if (!PLATE_SCREWS[p.plateScrew]) p.plateScrew = 'tap';
    var warnings = [];
    if (!(p.wallMm >= WALL_MIN)) { warnings.push('Walls thinner than ' + WALL_MIN + ' mm are too weak; using ' + WALL_MIN + ' mm.'); p.wallMm = WALL_MIN; }
    if (!(p.floorMm >= FLOOR_MIN_MM)) { warnings.push('Back floor thinner than ' + FLOOR_MIN_MM + ' mm is too weak; using ' + FLOOR_MIN_MM + ' mm.'); p.floorMm = FLOOR_MIN_MM; }
    p.shelfWidthMm = clamp(p.shelfWidthMm, 3, 20);
    p.shelfLipMm = clamp(p.shelfLipMm, 0.8, 6);
    p.shelfAllowanceMm = clamp(p.shelfAllowanceMm, 0, 2);
    p.topFitMm = clamp(p.topFitMm, 0, 1.5);

    // ---- outline, scaled (outline only) to fit the bed
    var bedA = Math.max(p.bedMm, p.bedWidthMm > 0 ? p.bedWidthMm : p.bedMm), bedB = Math.min(p.bedMm, p.bedWidthMm > 0 ? p.bedWidthMm : p.bedMm);
    var bedLimit = bedA - p.bedMarginMm, bedLimitB = bedB - p.bedMarginMm;
    // the longer side of the body lies along the longer side of the bed
    function fitFactor(sz) { return Math.min(bedLimit / Math.max(sz[0], sz[1]), bedLimitB / Math.min(sz[0], sz[1])); }
    // a style sized from its opening (license plate): the rim's inside face is the given size plus the clearance
    var fromOpening = STYLES[p.style] && STYLES[p.style].fromOpening && p.shape === 'box' ? STYLES[p.style].fromOpening : null;
    p.openingGrowMm = fromOpening ? fromOpening.clearanceMm + p.wallMm : 0;
    var scale = 1, sh = shapeOf(p), pts = outlinePoints(sh), size = outlineSize(pts);
    var natural = size.slice();
    var pct = clamp(isFinite(+p.outlineScalePct) && +p.outlineScalePct > 0 ? +p.outlineScalePct : 100, 20, 150) / 100;
    if (Math.abs(pct - 1) > 1e-9) { scale = pct; sh = shapeOf(scaledParams(p, scale)); pts = outlinePoints(sh); size = outlineSize(pts); }
    if (p.fitBed) {
      for (var it = 0; it < 8 && fitFactor(size) < 1; it++) {
        scale *= fitFactor(size) * (1 - 1e-6);
        sh = shapeOf(scaledParams(p, scale)); pts = outlinePoints(sh); size = outlineSize(pts);
      }
    }
    var fitsBed = Math.max(size[0], size[1]) <= bedLimit + 1e-6 && Math.min(size[0], size[1]) <= bedLimitB + 1e-6;
    if (!fitsBed) {
      var bedTxt = bedA === bedB ? (bedA / IN).toFixed(2) + '″ (' + bedA.toFixed(1) + ' mm)' : bedA.toFixed(0) + ' × ' + bedB.toFixed(0) + ' mm';
      var okMargin = Math.max(0, Math.min(bedA - Math.max(size[0], size[1]), bedB - Math.min(size[0], size[1])));
      warnings.push('The body (' + (size[1] / IN).toFixed(2) + '″ × ' + (size[0] / IN).toFixed(2) + '″, ' + size[1].toFixed(1) + ' × ' + size[0].toFixed(1) + ' mm) does not fit the ' + bedTxt +
        ' bed with a ' + p.bedMarginMm + ' mm margin: it needs ' + (Math.max(size[0], size[1]) + p.bedMarginMm).toFixed(1) + ' × ' + (Math.min(size[0], size[1]) + p.bedMarginMm).toFixed(1) + ' mm.' +
        (p.fitBed ? '' : ' Options: set the bed margin to ' + okMargin.toFixed(1) + ' mm or less (it then fits the bed, with no brim room), print on a bigger bed, or set the outline size to "fit the bed" (' +
          (100 * scale * fitFactor(size)).toFixed(1) + '% of the drawing, ' + (size[1] * fitFactor(size) / IN).toFixed(2) + '″ long).'));
    }
    var L = sh.L;

    // ---- heights (z up from the back face)
    var t = p.panelThicknessMm, al = p.shelfAllowanceMm, sw = p.shelfWidthMm, lip = p.shelfLipMm;
    var pocketDepth = p.pocketDepthIn * IN;
    var D = p.depthIn * IN;
    var minD = Math.max(al + pocketDepth + FLOOR_MIN, t + al + lip + sw + p.floorMm + 2);
    if (D < minD - 1e-9) {
      warnings.push('Body depth raised to ' + (minD / IN).toFixed(2) + '″ (' + minD.toFixed(1) + ' mm): the pocket needs ' + FLOOR_MIN +
        ' mm of block under its floor and the shelf needs room above the back.');
      D = minD;
    }
    var topSurf = D - al;              // top face of the glued-on top panel
    var zShelf = D - t - al;           // glue surface of the shelf
    var zTaper0 = zShelf - lip - sw;   // where the 45-degree taper meets the wall
    var zF = topSurf - pocketDepth;    // pocket floor

    // ---- optional tailpiece (sizes; the footprint is built once I exists)
    var tpOn = p.tailpiece, tpN = p.tailpieceStrings, tpXs = stringXs(tpN, NUT_WIDTH_MM);
    var tpHoleR = TAIL_HOLE_MM / 2, tpGap = TAIL_HOLE_GAP_MM;
    var zHole = topSurf + tpGap + tpHoleR;
    var zTail = D + TAIL_RISE_MM;            // top of the tab, 1/4 in above the rim / lip
    var tpPilotR = TAIL_STRAP_PILOT_MM / 2;
    var zStrap = clamp((p.floorMm + zShelf) / 2,
      p.floorMm + tpPilotR + 2, zShelf - tpPilotR - 2);

    // ---- neck pocket and block (true size, never scaled)
    var ph = p.pocketWidthIn * IN / 2 + p.pocketFitMm, pl = p.pocketLengthIn * IN;
    var pr = p.pocketCorners === 'square' ? 0 : clamp(p.pocketCornerMm, 0, ph - 0.5);
    if (pr < 0.5) pr = 0;                   // a sub-0.5 mm radius is a square corner
    // solid neck block: the pocket plus BLOCK_WALL_MM all round (sides and
    // inner end), floor to shelf; the slicer does the infill
    var tw = BLOCK_WALL_MM + (blockJitter || 0), ew = BLOCK_WALL_MM + (blockJitter || 0);
    var yP0 = L - pl;                       // inner end of the pocket
    var yS0 = yP0 - ew;                     // outer face of the shell's end wall
    var xs = ph + tw;                       // outer face of the shell's side walls
    var prO = pr > 0 ? pr + tw : 0;         // radius of the shell's outer corners
    if (yS0 < L * 0.4) warnings.push('The neck block reaches past 60% of the body length; check the pocket length.');
    var nsz = NECK_SCREWS[p.neckScrewSize] ? p.neckScrewSize : '#10', nsd = NECK_SCREWS[nsz];
    var neckHoleMm = isFinite(+p.neckScrewHoleMm) && +p.neckScrewHoleMm > 0 ? clamp(+p.neckScrewHoleMm, 2, 12) : nsd.holeMm;
    var neckSizeLabel = Math.abs(neckHoleMm - nsd.holeMm) < 0.005 ? nsz : 'custom';
    var wellDia = isFinite(+p.wellDiameterMm) && +p.wellDiameterMm > 0 ? clamp(+p.wellDiameterMm, 6, 25) : nsd.headMm + WELL_CLEAR_MM;
    var wellDepth = isFinite(+p.wellFloorMm) && +p.wellFloorMm > 0 ? clamp(+p.wellFloorMm, 2, 40) : nsd.headHeightMm + WELL_CLEAR_MM;
    var sxs = p.neckScrewSpanXIn * IN / 2, sys = p.neckScrewSpanYIn * IN / 2, yc = L - pl / 2, hr = neckHoleMm / 2;
    var holes = [[-sxs, yc - sys], [sxs, yc - sys], [-sxs, yc + sys], [sxs, yc + sys]];
    if (sxs + hr > ph - 1 || sys + hr > pl / 2 - 1) warnings.push('The neck screw holes come within 1 mm of the pocket walls; tighten the hole spacing.');
    var wells = p.neckScrewMode === 'wells', zWell = wellDepth;
    if (wells && zWell >= zF - 1) {
      warnings.push('No room for screw wells (the block under the pocket is only ' + zF.toFixed(1) + ' mm and the wells need ' +
        wellDepth.toFixed(1) + ' mm); using a back plate instead.');
      wells = false;
    }
    if (neckHoleMm < nsd.shankMm + 0.2 && neckSizeLabel === 'custom') warnings.push('The neck screw clearance hole (' + neckHoleMm.toFixed(1) + ' mm) is barely bigger than a ' + nsz + ' shank (' + nsd.shankMm + ' mm); the screw may bind.');
    if (wells && 2 * sxs < wellDia + 1) warnings.push('The screw wells overlap across the neck; use a smaller well or wider hole spacing.');

    // ---- 2D regions (microns). Curves are presplit at every straight
    // cut line so booleans never invent crossing points.
    var SX = [], SY = [yP0, yS0, yS0 + prO, yc];

    // ---- screw-on top: tab sizes (placed further down, once the braces are known)
    var tScrew = TOP_SCREWS[p.topScrewSize], tabR = clamp(p.tabBossMm, 8, 16) / 2;
    var tabC = tabR + 0.5;                 // hole centre in from the rim's inside face
    var tabOn = p.screwTop;
    // license plate: the plate is the top, so exactly four tabs on its hole pattern, centred on the outline
    var plateTop = p.screwTop && p.style === 'license-plate' && sh.kind === 'box', plateXY = null, screwLabel = p.topScrewSize;
    if (plateTop) {
      tScrew = PLATE_SCREWS[p.plateScrew]; tabR = PLATE_BOSS_MM / 2; screwLabel = tScrew.label;
      tabC = sh.hw - p.wallMm - PLATE_PATTERN.acrossMm / 2;
      plateXY = [[1, -1], [1, 1], [-1, 1], [-1, -1]].map(function (q) { return [q[0] * PLATE_PATTERN.acrossMm / 2, L / 2 + q[1] * PLATE_PATTERN.alongMm / 2]; });
      // the tabs must sit on the straight long sides (clear of the corners), the holes inside the cavity
      if (tabC < 3 || L / 2 - PLATE_PATTERN.alongMm / 2 - tabR - TAB_FILLET_MM < p.wallMm + sh.r) {
        warnings.push('The plate hole pattern (7″ × 4.75″) does not fit this outline (it needs a body at least ' + ((PLATE_PATTERN.acrossMm / 2 + 3 + p.wallMm) * 2 / IN).toFixed(2) + '″ wide and ' +
          ((PLATE_PATTERN.alongMm / 2 + tabR + TAB_FILLET_MM + p.wallMm + sh.r) * 2 / IN).toFixed(2) + '″ long); the top screw tabs are left out.');
        plateTop = false; tabOn = false;
      }
    }
    var tabOuterWall = Math.min(TAB_OUTER_WALL_MM, p.wallMm - 0.3);   // rim left outside every tab (a wall under 2.3 mm gets less)
    var tabEMm = Math.max(0.3, Math.min(1.5, p.wallMm - tabOuterWall));   // how far the pad runs into the wall
    var tabDepth = clamp(p.tabDepthMm, 6, 30), tabHole = tabDepth - 1;
    // screw length: through the top (t) and into the tab by at least minBite; standard lengths, never shorter than the table's
    var topLenIn = plateTop ? 0 : Math.max(tScrew.lengthIn, [0.375, 0.5, 0.625, 0.75, 1, 1.25].filter(function (l) { return l * IN >= t + tScrew.minBiteMm - 1e-6; })[0] || 1.5);
    var topLenMm = null;
    if (plateTop) {
      // the shortest standard screw that bites minBite into the tab; the pilot runs holeExtra past its tip (or the insert's end)
      if (tScrew.lengthsIn) { topLenIn = tScrew.lengthsIn.filter(function (l) { return l * IN >= t + tScrew.minBiteMm - 1e-6; })[0] || 1.5; topLenMm = topLenIn * IN; }
      else { topLenMm = tScrew.lengthsMm.filter(function (l) { return l >= t + tScrew.minBiteMm - 1e-6; })[0] || 30; topLenIn = topLenMm / IN; }
      var needHole = Math.ceil(Math.max(topLenMm - t, tScrew.insertLenMm || 0) + tScrew.holeExtraMm);
      tabHole = Math.max(tabHole, needHole); tabDepth = tabHole + 1;
    }
    if (tabOn && zShelf - tabDepth - tabC - tabR < p.floorMm + 2) {
      tabDepth = zShelf - tabC - tabR - p.floorMm - 2; tabHole = tabDepth - 1;
      if (tabHole < 6) { warnings.push('The body is too shallow for screw-on top tabs; glue the top instead.'); tabOn = false; }
    }
    if (tabOn && topLenIn * IN - t > tabHole + 0.5) warnings.push('A ' + screwLabel + ' × ' + (topLenMm && !tScrew.lengthsIn ? topLenMm + ' mm' : topLenIn + '″') + ' top screw (' + (topLenIn * IN - t).toFixed(1) + ' mm into the tab after the ' + t.toFixed(1) +
      ' mm top) is longer than the ' + tabHole.toFixed(1) + ' mm pilot hole; use deeper tabs, a thinner top or a shorter screw.');
    if (t > 8) warnings.push('A ' + t.toFixed(1) + ' mm top leaves a recess ' + (t + al).toFixed(1) + ' mm deep above the shelf; check that the rim is still what you want.');
    var tabBottom = zShelf - tabDepth - Math.ceil((tabC + tabR - 0.2) / STEP) * STEP;

    // ---- ladder braces: straight across the back floor, parabolic
    // profile (highest mid-span), rounded crown, built as 0.5 mm slabs
    // that only ever narrow going up (support-free)
    var bOn = p.ladderBraces, ribsOn = p.neckBlockRibs, profOn = bOn || ribsOn, bw = clamp(p.braceWidthMm, 3, 15), br = bw / 2;
    var bH = Math.min(clamp(p.braceHeightMm, 3, 40), zTaper0 - p.floorMm - 10);
    if (tabOn) bH = Math.min(bH, tabBottom - p.floorMm - 3);
    if (profOn && bH < br + 1.5) { warnings.push('No room for ' + (bOn ? 'ladder braces' : 'the neck block brace') + ' under the shelf; left out.'); bOn = ribsOn = profOn = false; }
    var bEnd = profOn ? clamp(p.braceEndHeightMm, br + 0.5, bH - 0.5) : 0;
    var bs = profOn ? bH / Math.ceil(bH / 0.5 - 1e-9) : 0.5;
    var bTiers = [];                       // crown: half width by depth below the local top
    // neck block brace (the "ribs" option): one brace straight across the
    // body at mid-pocket, the ladder-brace profile over the full width
    var yNB = yc;
    if (profOn) {
      var mT = Math.ceil(br / bs - 1e-9);
      for (var jT = 0; jT < mT; jT++) {
        var tm = Math.min(br, jT * bs + bs / 2);
        bTiers.push({ tau: jT * bs, hw: Math.sqrt(Math.max(0, br * br - (br - tm) * (br - tm))) });
      }
      bTiers.push({ tau: br, hw: br });
    }
    var braceYs = [];
    if (bOn) {
      var listed = String(p.bracePositions || '').split(/[ ,;]+/).map(parseFloat).filter(function (v) { return isFinite(v) && v > 2 && v < 98; });
      if (listed.length) braceYs = listed.map(function (v) { return v / 100 * L; });
      else {
        var nB = Math.max(0, Math.min(8, Math.round(p.braceCount))), yb0 = 0.12 * L, yb1 = yS0 - 12 - br;
        for (var iB = 0; iB < nB; iB++) braceYs.push(yb0 + (iB + 0.5) * (yb1 - yb0) / nB);
      }
      var yBraceMin = p.wallMm + 5;
      if (tpOn) yBraceMin = Math.max(yBraceMin, p.wallMm + TAIL_INNER_MM + 5);
      braceYs = braceYs.filter(function (y) { return y - br > yBraceMin && y + br < yS0 - 3; });
      braceYs.forEach(function (y) { bTiers.forEach(function (t) { SY.push(y - t.hw, y + t.hw); }); });
    }
    if (ribsOn) bTiers.forEach(function (t) { SY.push(yNB - t.hw, yNB + t.hw); });
    // ---- jack holder, part 1: where it goes, and the flat pad that seats the flange
    var jk = null, jackOff = null;
    if (p.jackHolder) (function () {
      var jd = Jack.design(p), sgn = (p.jackSide === 'bass' ? -1 : 1) * (p.leftHanded ? -1 : 1), reason = null;
      var P1 = [pts];
      function ext(y) {   // how far the outline reaches on the jack's side at height y (positive; null if no body there)
        var iv = lineIntervals(P1, y);
        if (!iv.length) return null;
        var m = null;
        iv.forEach(function (a) { var e = sgn > 0 ? a[1] : -a[0]; if (m === null || e > m) m = e; });
        return m;
      }
      var yLo = jd.wPad + 3, yHi = Math.max(yLo + 1, 0.62 * L);
      var yS = null, auto = !(p.jackYPct > 0);
      if (!auto) yS = clamp(p.jackYPct, 3, 97) / 100 * L;
      else {
        var best = -1, ysamp = [];
        for (var yy = yLo; yy <= yHi; yy += 0.5) { var e1 = ext(yy); if (e1 !== null) { ysamp.push([yy, e1]); if (e1 > best) best = e1; } }
        var plat = ysamp.filter(function (q) { return q[1] >= best - 0.05; });
        yS = plat.length ? (plat[0][0] + plat[plat.length - 1][0]) / 2 : 0.3 * L;
        // a plateau with a gap in it (not seen) would put the centre in the gap: take the sample nearest the middle
      }
      yS = clamp(yS + (jackNudge || 0), jd.wBoss + 2, L - jd.wBoss - 2);
      var eMax = -1, eMin = 1e9;
      for (var y2 = yS - jd.wPad; y2 <= yS + jd.wPad + 1e-9; y2 += 0.25) {
        var e2 = ext(y2);
        if (e2 === null) { reason = 'the outline does not reach the flat there'; break; }
        if (e2 > eMax) eMax = e2;
        if (e2 < eMin) eMin = e2;
      }
      var sag = eMax - eMin;
      if (!reason && sag > 8) reason = 'the side is too curved there for a flat the flange can sit on (' + sag.toFixed(1) + ' mm over ' + (2 * jd.wPad).toFixed(0) + ' mm); move the jack to a straighter part';
      // the flange face must face along the side: the outline tangent at the flat within ~25 degrees of straight
      var yHere = ext(yS - 2), yThere = ext(yS + 2);
      if (!reason && yHere !== null && yThere !== null && Math.abs(Math.atan((yThere - yHere) / 4)) > 25 * Math.PI / 180)
        reason = 'the side runs more than 25° off the length of the body there; the flange would not sit flat';
      // height: the whole seat must sit above the floor and below the shelf lip
      var lay = Jack.seatLayers(jd, jd.dBoss + 2, STEP);
      var zTopLim = zShelf - lip - 0.8, zBotLim = p.floorMm + 1.5, zcWant = clamp(+p.jackHeightMm || 19.5, 1, 200), zc = zcWant;
      var zcMax = zTopLim - lay.topV, zcMin = zBotLim - (-jd.rg);
      if (!reason && zcMin > zcMax) reason = 'the body is too shallow for the jack seat (it needs ' + (zcMin - zcMax).toFixed(0) + ' mm more room between the floor and the shelf lip)';
      var notes = [];
      if (!reason && sag > 4) notes.push('The flat for the jack stands ' + sag.toFixed(1) + ' mm proud of the side (the side curves there); a straighter part of the side makes a smaller bump.');
      if (!reason) {
        if (zc > zcMax) { zc = zcMax; notes.push('The jack is lowered to ' + zc.toFixed(1) + ' mm (from ' + zcWant.toFixed(1) + '): the seat has to stay ' + (lip + 0.8).toFixed(1) + ' mm under the shelf.'); }
        if (zc < zcMin) { zc = zcMin; notes.push('The jack is raised to ' + zc.toFixed(1) + ' mm (from ' + zcWant.toFixed(1) + '): the seat has to clear the floor.'); }
      }
      if (reason) { jackOff = reason; return; }
      var xFl = sgn * eMax, dPadDepth = sag + 3;
      jk = { d: jd, sg: sgn, y: yS, auto: auto, xFlat: xFl, sag: sag, zc: zc, zcWant: zcWant, layers: lay, notes: notes, padDepth: dPadDepth,
        pad: rect(Math.min(xFl, xFl - sgn * dPadDepth), yS - jd.wPad, Math.max(xFl, xFl - sgn * dPadDepth), yS + jd.wPad) };
    })();
    if (jk) {
      SX.push(jk.xFlat, jk.xFlat - jk.sg * jk.d.dBoss, jk.xFlat - jk.sg * jk.padDepth);
      SY.push(jk.y - jk.d.wPad, jk.y + jk.d.wPad, jk.y - jk.d.wBoss, jk.y + jk.d.wBoss);
    }
    var xF = xs + 4 + p.wallMm;             // furthest a gap fill reaches (only where the rim is within 4 mm)
    [ph, xs, xs - 0.5, xF].forEach(function (v) { SX.push(v, -v); });
    if (tpOn) {
      tpXs.forEach(function (x) { SX.push(x - tpHoleR, x, x + tpHoleR); });
      SX.push(-TAIL_TAB_MM / 2, 0, TAIL_TAB_MM / 2,
        -(TAIL_TAB_MM / 2 + TAIL_RAMP_MM), TAIL_TAB_MM / 2 + TAIL_RAMP_MM);
    }
    SX = SX.map(function (v) { return Math.round(v * S); });
    SY = SY.map(function (v) { return Math.round(v * S); });
    function P(paths) { return presplit(paths, SX, SY); }
    var O0 = toPath(pts);
    if (ClipperLib.Clipper.Area(O0) < 0) O0.reverse();
    if (jk) {
      var O0u = union([O0].concat(jk.pad));
      O0 = O0u.length === 1 ? O0u[0] : O0;   // a pad that splits the outline into pieces is a bug: fall through unchanged
      if (O0u.length !== 1) { jackOff = 'the pad did not merge with the outline'; jk = null; }
    }
    var O = P(union([O0]));
    var I = P(offset(O, -p.wallMm));
    if (!I.length) throw new Error('the outline is too small for the wall thickness');
    var nT = Math.max(1, Math.ceil(sw / STEP - 1e-9)), hT = sw / nT, cav = [];
    for (var k = 0; k < nT; k++) cav.push(P(offset(I, -(k + 1) * hT)));

    // ---- tailpiece footprint: a 2.25 in section of the tail wall, plus a
    // slim pad on the inside. The outside still follows the sidewall.
    var tpInner = [], tpNotch = [], yHole1 = 0, tpStrapDepth = 0, yTailLim = 0;
    if (tpOn) {
      var tpHalf = TAIL_TAB_MM / 2, tpMaxW = tpHalf + TAIL_RAMP_MM;
      var tailCap = inter(O, rect(-tpMaxW, -50, tpMaxW, L * 0.4));
      var tbb = tailCap.length ? bbox(tailCap) : null;
      if (!tbb || tbb[2] - tbb[0] < TAIL_TAB_MM - 0.5) {
        warnings.push('The tailpiece is left out: the tail is too narrow for a 2.25 in tab.');
        tpOn = false;
      } else {
        // y of the tail wall only (not the filled body up to L/4)
        var yTip = 0;
        pathsToMm(O).forEach(function (poly) {
          poly.forEach(function (q) {
            if (Math.abs(q[0]) <= tpMaxW + 0.5 && q[1] < L / 2 && q[1] > yTip) yTip = q[1];
          });
        });
        yTailLim = yTip + TAIL_INNER_MM + 2;
        var innerCore = offset(I, -TAIL_INNER_MM);
        // overlap the wall by 0.2 mm so the pad and the rim share a face
        // (a flush edge against I can leave a 1-micron gap that tidy()
        // then snaps into a non-manifold seam, especially on a flat tail)
        var innerRing = innerCore.length ? diff(offset(I, 0.2), innerCore) : [];
        var clipPad = offset(rect(-tpHalf + 3, -40, tpHalf - 3, yTailLim), 3);
        tpInner = innerRing.length ? P(inter(innerRing, clipPad)) : [];
        if (!tpInner.length) {
          warnings.push('The tailpiece is left out: the body is too tight at the tail for the inner pad.');
          tpOn = false;
        } else {
          var ib = bbox(tpInner);
          yHole1 = ib[3] + 2;
          tpStrapDepth = Math.max(4, p.wallMm + TAIL_INNER_MM - 2);
          tpNotch = P(offset(tpInner, TAIL_NOTCH_CLEAR_MM));
          var mT = mutualSplit(O, tpInner); O = mT[0]; tpInner = mT[1];
          mT = mutualSplit(I, tpInner); I = mT[0]; tpInner = mT[1];
          for (var qT = 0; qT < cav.length; qT++) {
            mT = mutualSplit(cav[qT], tpInner); cav[qT] = mT[0]; tpInner = mT[1];
          }
        }
      }
    }

    // pocket outline: straight sides, the inner end's two corners rounded
    // (open through the neck end, so its top runs past the outline)
    function pocketShape(hw, yStart, r) {
      var q = [[-hw, L + 10]], n = 12, i;
      if (r > 0) {
        for (i = 0; i <= n; i++) { var a1 = Math.PI * (1 + 0.5 * i / n); q.push([-hw + r + r * Math.cos(a1), yStart + r + r * Math.sin(a1)]); }
        for (i = 0; i <= n; i++) { var a2 = Math.PI * (1.5 + 0.5 * i / n); q.push([hw - r + r * Math.cos(a2), yStart + r + r * Math.sin(a2)]); }
      } else q.push([-hw, yStart], [hw, yStart]);
      q.push([hw, L + 10]);
      return [toPath(q)];
    }
    var pocket = pocketShape(ph, yP0, pr);
    function pieceAt(paths, x, y) {
      var pt = { X: Math.round(x * S), Y: Math.round(y * S) };
      return paths.filter(function (pp) { return ClipperLib.Clipper.Area(pp) > 0 && ClipperLib.Clipper.PointInPolygon(pt, pp) !== 0; });
    }
    // The neck block is solid: the pocket outline grown by BLOCK_WALL_MM
    // (sides and inner end, rounded outer corners), from the back floor up
    // to the shelf so the top is glued to it, tied into the rim at the
    // neck end. Solid under the pocket floor. Walls and infill are left to
    // the slicer (e.g. 4+ walls, 30-40% gyroid in this region).
    var shellOuter = inter(pocketShape(xs, yS0, pr > 0 ? pr + tw : 0), O);
    var blockFoot = shellOuter;
    var ties = [], filled = [];
    [-1, 1].forEach(function (sg) {
      // where the rim comes within 4 mm of the shell (the T-Style treble
      // side), fill the gap solid rather than leave a thin slot
      // (measured across the pocket at a quarter and half its length; a
      // rounded neck end closing in at the very end doesn't count)
      var Imm = pathsToMm(I), gap = Infinity;
      // T-style pocket open on the cutaway side: that side's wall is only there from the inner end to the opening, so it is always filled
      // solid out to the rim (the block's own wall would otherwise graze the rim's inside face where the wall thins out)
      var openSide = sh.openFromY !== undefined && sg === (p.leftHanded ? -1 : 1), yOpen = openSide ? Math.min(sh.openFromY, L) : L;
      (openSide ? [(yP0 + yOpen) / 2] : [yP0 + pl * 0.25, yc]).forEach(function (yy) {
        Imm.forEach(function (pp) {
          for (var i = 0; i < pp.length; i++) {
            var a = pp[i], b = pp[(i + 1) % pp.length];
            if ((a[1] - yy) * (b[1] - yy) > 0 || a[1] === b[1]) continue;
            var x = (a[0] + (yy - a[1]) / (b[1] - a[1]) * (b[0] - a[0])) * sg;
            if (x > ph + 0.5) gap = Math.min(gap, x - xs);   // (negative: the rim cuts into the block)
          }
        });
      });
      if (gap < 4 || openSide) {
        var fill = pieceAt(inter(rect(Math.min(sg * ph, sg * xF), yS0, Math.max(sg * ph, sg * xF), L + 10), O), sg * (ph + tw / 2), openSide ? (yP0 + yOpen) / 2 : (yS0 + yP0) / 2 + pl / 2);
        blockFoot = union(blockFoot, fill);
        filled.push(sg > 0 ? 'right' : 'left');
        return;
      }
    });
    blockFoot = P(blockFoot);
    // the shell's rounded outer corners can cross the rim and the shelf
    // steps: put the crossing points on both curves
    (function () {
      var m = mutualSplit(I, blockFoot); I = m[0]; blockFoot = m[1];
      for (var q = 0; q < cav.length; q++) { m = mutualSplit(cav[q], blockFoot); cav[q] = m[0]; blockFoot = m[1]; }
    })();
    // ---- keep-outs for braces and tabs: neck block, ties, access ring
    var ringEarly = [];
    if (p.accessPanel) ringEarly = offset([toPath(roundedRect(0, clamp(p.accessPos, 0.1, 0.9) * L, p.accessWidthMm, p.accessLengthMm, p.accessCornerMm, 10))],
      p.coverThicknessMm + p.accessRingMm);
    // ---- jack holder, part 2: the boss, and whether it fits among the other parts
    var jackFoot = [], jackFootArea = 0;
    if (jk) {
      var bRect = rect(Math.min(jk.xFlat, jk.xFlat - jk.sg * jk.d.dBoss), jk.y - jk.d.wBoss, Math.max(jk.xFlat, jk.xFlat - jk.sg * jk.d.dBoss), jk.y + jk.d.wBoss);
      jk.boss = inter(bRect, O);
      var areaOf = function (paths) { var a = 0; paths.forEach(function (pp) { a += ClipperLib.Clipper.Area(pp); }); return a / (S * S); };
      var why = null;
      if (areaOf(jk.boss) < 0.5 * jk.d.wBoss * 2 * jk.d.dBoss) why = 'the wall there is too curved for the boss to sit inside the outline';
      else if (areaOf(inter(offset(jk.boss, 1.5), blockFoot)) > 0.05) why = 'it runs into the neck block; move it toward the tail';
      else if (ringEarly.length && areaOf(inter(offset(jk.boss, 1.5), ringEarly)) > 0.05) why = 'it runs into the back access opening; move it';
      if (why) {
        var rr = buildOnce(Object.assign({}, input, { jackHolder: false }), tabNudge, blockJitter);
        rr.warnings.unshift('The jack holder is left out: ' + why + '.');
        rr.meta.jack = { on: false, reason: why };
        return rr;
      }
      jackFoot = jk.boss;
      jackFootArea = areaOf(jk.boss);
    } else if (jackOff) {
      var r0 = buildOnce(Object.assign({}, input, { jackHolder: false }), tabNudge, blockJitter);
      r0.warnings.unshift('The jack holder is left out: ' + jackOff + '.');
      r0.meta.jack = { on: false, reason: jackOff };
      return r0;
    }
    function inside(paths, x, y) {
      var pt = { X: Math.round(x * S), Y: Math.round(y * S) }, w = 0;
      paths.forEach(function (pp) { if (ClipperLib.Clipper.PointInPolygon(pt, pp) !== 0) w += ClipperLib.Clipper.Area(pp) > 0 ? 1 : -1; });
      return w > 0;
    }
    // x intervals of a horizontal line inside a region (mm paths, even-odd)
    function lineIntervals(pathsMm, y) {
      var xs = [];
      pathsMm.forEach(function (pp) {
        for (var i = 0; i < pp.length; i++) {
          var a = pp[i], b = pp[(i + 1) % pp.length];
          if ((a[1] > y) === (b[1] > y)) continue;
          xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
        }
      });
      xs.sort(function (m, n) { return m - n; });
      var out = [];
      for (var i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
      return out;
    }
    function interIntervals(A, B) {
      var out = [];
      A.forEach(function (a) { B.forEach(function (b) { var lo = Math.max(a[0], b[0]), hi = Math.min(a[1], b[1]); if (hi > lo) out.push([lo, hi]); }); });
      return out;
    }

    // ---- neck block brace: the arc spans the full inside width at yNB
    // (tallest on the centreline, each side tapering to the end height at
    // its own rim); the pocket shell is solid through the middle, so each
    // half meets the shell wall at the height the full arc has there. It
    // stops short of the access ring if that is in the way.
    var neckSegs = [], neckInfo = null, ImmNB = null;
    if (ribsOn) {
      ImmNB = pathsToMm(I);
      var spanNB = lineIntervals(ImmNB, yNB).filter(function (r) { return r[0] < 0 && r[1] > 0; })[0];
      if (spanNB) {
        var KbN = ringEarly.length || jackFoot.length ? offset(union(ringEarly, jackFoot), 3) : [], freeN = pathsToMm(diff(I, KbN)), ivN = null;
        for (var qN = 0; qN <= 8; qN++) { var liN = lineIntervals(freeN, yNB - br + bw * qN / 8); ivN = ivN === null ? liN : interIntervals(ivN, liN); }
        // (only the main span through the centreline: not a separate horn)
        var clearN = function (x) { if (!KbN.length) return true; for (var q2 = 0; q2 <= 8; q2++) if (inside(KbN, x, yNB - br + bw * q2 / 8)) return false; return true; };
        (ivN || []).forEach(function (r) {
          if (r[1] - r[0] < 5 || r[1] < spanNB[0] || r[0] > spanNB[1]) return;
          neckSegs.push({ y: yNB, x0: r[0], x1: r[1], rim0: clearN(r[0] - 2), rim1: clearN(r[1] + 2), neck: true, X0: spanNB[0], X1: spanNB[1], rimAt: {} });
        });
        var hAt = function (x) { var a = x < 0 ? -spanNB[0] : spanNB[1], u = Math.min(1, Math.abs(x) / a); return bEnd + (bH - bEnd) * (1 - u * u); };
        neckInfo = { y: yNB, yPct: 100 * yNB / L, spanMm: spanNB[1] - spanNB[0], heightCentreMm: bH, heightAtShellMm: [hAt(-xs), hAt(xs)], endHeightMm: bEnd,
          widthMm: bw, segments: neckSegs.map(function (g) { return { x0: g.x0, x1: g.x1, ends: [g.rim0 ? 'rim' : 'stops short', g.rim1 ? 'rim' : 'stops short'] }; }) };
        if (neckSegs.some(function (g) { return !g.rim0 || !g.rim1; })) warnings.push('The neck block brace stops short of the access panel ring.');
      }
    }

    // ---- ladder braces: segments between the rim and any keep-out
    var braceSegs = [], braceShort = [], braceGone = [];
    if (bOn && braceYs.length) {
      var Kb = offset(union(blockFoot, ties, ringEarly, jackFoot, tpInner), 3);
      var freeMm = pathsToMm(diff(I, Kb));
      braceYs.forEach(function (yb) {
        var iv = null;
        for (var q = 0; q <= 8; q++) {
          var li = lineIntervals(freeMm, yb - br + bw * q / 8);
          iv = iv === null ? li : interIntervals(iv, li);
        }
        var kept = 0;
        (iv || []).forEach(function (r) {
          if (r[1] - r[0] < 30) { braceShort.push({ y: yb, lengthMm: r[1] - r[0] }); return; }
          kept++;
          // an end is at the rim unless a keep-out (neck block, ties, access
          // ring) is just past it anywhere across the brace's width
          function clearOfKeep(x) { for (var q2 = 0; q2 <= 8; q2++) if (inside(Kb, x, yb - br + bw * q2 / 8)) return false; return true; }
          braceSegs.push({ y: yb, x0: r[0], x1: r[1], rim0: clearOfKeep(r[0] - 2), rim1: clearOfKeep(r[1] + 2) });
        });
        if (!kept) braceGone.push(yb);
      });
      braceYs = braceYs.filter(function (y) { return braceGone.indexOf(y) < 0; });
    }

    // ---- fit check: is the body wide enough for the neck block, the
    // braces and the access panel? (clearances in mm, for the readout)
    var fit = (function () {
      var Imm0 = pathsToMm(I);
      function widthAt(y) { var iv = lineIntervals(Imm0, y), w = 0; iv.forEach(function (r) { w = Math.max(w, r[1] - r[0]); }); return { w: w, iv: iv }; }
      var atBlock = widthAt(yc), f = { innerWidthMm: widthAt(L * 0.5).w, blockWidthMm: 2 * xs, blockSideClearMm: null, access: null, bracesDropped: [], bracesShort: braceShort.slice() };
      atBlock.iv.forEach(function (r) { if (r[0] < -xs && r[1] > xs) f.blockSideClearMm = Math.min(-xs - r[0], r[1] - xs); });
      if (p.accessPanel) {
        var cyA = clamp(p.accessPos, 0.1, 0.9) * L, ringHalfW = p.accessWidthMm / 2 + p.coverThicknessMm + p.accessRingMm;
        var ringHalfL = p.accessLengthMm / 2 + p.coverThicknessMm + p.accessRingMm, wA = widthAt(cyA).w;
        f.access = { ringWidthMm: 2 * ringHalfW, innerWidthMm: wA, sideClearMm: (wA - 2 * ringHalfW) / 2,
          y0Pct: 100 * (cyA - ringHalfL - 3 - br) / L, y1Pct: 100 * (cyA + ringHalfL + 3 + br) / L,
          maxOpeningForBracesMm: wA - 2 * (30 + 3 + p.coverThicknessMm + p.accessRingMm) };
      }
      f.bracesDropped = braceGone.map(function (y) { return { y: y, pct: 100 * y / L }; });
      return f;
    })();
    if (fit.bracesDropped.length) {
      var why = fit.access ? 'beside the access panel ring (' + fit.access.ringWidthMm.toFixed(0) + ' mm wide in a ' + fit.access.innerWidthMm.toFixed(1) + ' mm wide inside) there is only ' +
        fit.access.sideClearMm.toFixed(1) + ' mm to the rim each side, and a brace needs about 33 mm (30 mm of brace + 3 mm clearance)' : 'the neck block and its ties leave no 30 mm run to the rim';
      warnings.push('Fit check: ' + fit.bracesDropped.length + ' ladder brace' + (fit.bracesDropped.length > 1 ? 's' : '') + ' (at ' + fit.bracesDropped.map(function (b) { return b.pct.toFixed(0) + '%'; }).join(', ') +
        ' of the length) left out: ' + why + '. Options: ' + (fit.access ? (fit.access.maxOpeningForBracesMm >= 30 ? 'an access opening no wider than ' + Math.floor(fit.access.maxOpeningForBracesMm) + ' mm, ' : '') +
        'list brace positions outside ' + Math.max(0, fit.access.y0Pct).toFixed(0) + '–' + Math.min(100, fit.access.y1Pct).toFixed(0) + '% (the ring), move the opening, or turn the access panel off.' : 'move the braces towards the tail.'));
    }
    // brace footprint at height d above the floor
    function braceAt(d, segs) {
      var parts = [];
      (segs || braceSegs).forEach(function (g) {
        var xm = (g.x0 + g.x1) / 2, a = (g.x1 - g.x0) / 2;
        bTiers.forEach(function (t) {
          var q = d + t.tau, x0, x1;
          if (q > bH) return;
          if (q <= bEnd) { x0 = g.rim0 ? g.x0 - 20 : g.x0; x1 = g.rim1 ? g.x1 + 20 : g.x1; }
          else if (g.neck) {
            var fq = Math.sqrt(Math.max(0, 1 - (q - bEnd) / (bH - bEnd)));
            // the inside face across this tier's band (narrower edge), so a
            // tier end either stays clear of the rim or runs into it
            var rl = g.rimAt[t.hw] || (g.rimAt[t.hw] = (function () {
              var lo = -Infinity, hi = Infinity;
              [g.y - t.hw, g.y + t.hw].forEach(function (yy) {
                lineIntervals(ImmNB, yy).forEach(function (r) { if (r[0] < 0 && r[1] > 0) { lo = Math.max(lo, r[0]); hi = Math.min(hi, r[1]); } });
              });
              return [lo, hi];
            })());
            x0 = g.X0 * fq; x1 = g.X1 * fq;
            // (also when it would stop at the segment end: that sits on the
            // rim within a few microns, and a micron-thin sliver of cavity
            // between the two is not meshable)
            x0 = g.rim0 && x0 < Math.max(rl[0], g.x0) + 0.3 ? Math.min(rl[0], g.x0) - 20 : Math.max(g.x0, x0);
            x1 = g.rim1 && x1 > Math.min(rl[1], g.x1) - 0.3 ? Math.max(rl[1], g.x1) + 20 : Math.min(g.x1, x1);
            if (x1 - x0 < 0.3) return;
          }
          else { var X = a * Math.sqrt(Math.max(0, 1 - (q - bEnd) / (bH - bEnd))); if (X < 0.3) return; x0 = xm - X; x1 = xm + X; }
          parts = parts.concat(rect(x0, g.y - t.hw, x1, g.y + t.hw));
        });
      });
      return parts.length ? inter(union(parts), I) : [];
    }

    if (neckSegs.length) ties = braceAt(bs / 2, neckSegs);   // the neck brace's footprint (keep-outs, volumes)

    // ---- screw-on top: tabs round the rim, under the glue shelf
    var tabs = [], tabShapes = [];
    var nTaperAll = Math.max(1, Math.ceil((tabC + tabR - 0.2) / STEP)); // the last level reaches <= 0.2 mm past the rim face
    if (tabOn) {
      var Imain = pathsToMm(I).filter(function (pp) { var a = 0; for (var i = 0; i < pp.length; i++) { var u = pp[i], v = pp[(i + 1) % pp.length]; a += u[0] * v[1] - v[0] * u[1]; } return a > 0; })
        .sort(function (m, n) { return n.length - m.length; })[0];
      var keep = [].concat(blockFoot, ties, ringEarly, jackFoot, tpInner);
      braceSegs.concat(neckSegs).forEach(function (g) { keep = keep.concat(rect(g.x0 - 25, g.y - br, g.x1 + 25, g.y + br)); });
      var Kt = offset(union(keep), 2);
      // plate tabs: their holes are fixed, and they hang high above the braces (checked in 3D below), so only the
      // neck block, the access ring and the jack boss keep them out in plan
      var Kp = plateTop ? offset(union([].concat(blockFoot, ringEarly, jackFoot, tpInner)), 2) : null;
      // arc-length samples of the rim's inside face
      var cum = [0];
      for (var i = 1; i <= Imain.length; i++) { var u = Imain[i - 1], v = Imain[i % Imain.length]; cum.push(cum[i - 1] + Math.hypot(v[0] - u[0], v[1] - u[1])); }
      var per = cum[Imain.length];
      function at(sv) {
        sv = ((sv % per) + per) % per;
        var j = 0; while (j + 1 < cum.length && cum[j + 1] < sv) j++;
        var u = Imain[j], v = Imain[(j + 1) % Imain.length], f = (sv - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
        return [u[0] + (v[0] - u[0]) * f, u[1] + (v[1] - u[1]) * f];
      }
      // tab at arc length sv, in the rim's local frame (t along the
      // inside face, n in from it): a pad from inside the wall to a round
      // end round the hole. Its vertices sit at the trim distances
      // n_k = tabC + tabR - k * STEP, so trimming it for the 45-degree
      // underside (level k keeps n <= n_k) reuses exactly the same points
      // at every level (no booleans, no rounding differences).
      var padE = {};   // per tab (arc position): how far its back runs into the wall at each tangent step, chosen in okAt
      var BACK_N = 8;
      function frame(sv) {
        var F = at(sv), A = at(sv - 4), B2 = at(sv + 4), tx = B2[0] - A[0], ty = B2[1] - A[1], tl = Math.hypot(tx, ty) || 1;
        tx /= tl; ty /= tl;
        return { F: F, tx: tx, ty: ty, nx: -ty, ny: tx };
      }
      function tabShape(sv, k) {
        var fr = frame(sv), F = fr.F, tx = fr.tx, ty = fr.ty;
        // E: how far the pad's back runs into the rim wall (the same
        // material; it only makes the join solid). It always leaves at least
        // TAB_OUTER_WALL_MM of the rim outside it (or half a thin wall).
        // FR: a concave fillet where the tab's sides meet the inside face, so
        // there is no sharp inside corner there: a slicer parks its seam and
        // over-packs perimeters in such a corner, which shows on the outside
        // of a thin rim as a vertical ridge the height of the tab.
        var nx = -ty, ny = tx, E = tabEMm, R = tabR, FR = TAB_FILLET_MM;
        var C = [F[0] + tabC * nx, F[1] + tabC * ny];
        var ns = [];
        for (var j = nTaperAll; j >= 0; j--) { var nv = tabC + R - j * STEP; if (nv > -E + 0.2) ns.push(nv); }
        ns = ns.filter(function (nv) { return nv <= tabC + R - k * STEP + 1e-9; });
        function w(nv) {
          if (nv <= 0) return R + FR;
          if (nv < FR) return R + FR - Math.sqrt(Math.max(0, FR * FR - (FR - nv) * (FR - nv)));
          return nv <= tabC ? R : Math.sqrt(Math.max(0, R * R - (nv - tabC) * (nv - tabC)));
        }
        function pt(nv, tv) { return [F[0] + nv * nx + tv * tx, F[1] + nv * ny + tv * ty]; }
        // the pad's back follows the wall: a point every (R+FR)/4 mm along,
        // each as deep as padE says (so it never leaves less than the rim)
        var q = [], eb = padE[sv];
        for (var bi = 0; bi <= BACK_N; bi++) q.push(pt(-(eb ? eb[bi] : E), (-1 + 2 * bi / BACK_N) * (R + FR)));
        // the fillet, finer than the 0.4 mm trim steps (the lowest levels,
        // trimmed to n < FR, keep only the part of it they reach)
        var nsF = [];
        for (var jf = 1; jf < 8; jf++) { var nf = FR * jf / 8; if (ns.indexOf(nf) < 0) nsF.push(nf); }
        ns = ns.concat(nsF.filter(function (nf) { return nf > -E + 0.2 && nf <= tabC + R - k * STEP + 1e-9; })).sort(function (m, n2) { return m - n2; });
        ns.forEach(function (nv) { q.push(pt(nv, w(nv))); });
        for (var i = ns.length - 1; i >= 0; i--) if (w(ns[i]) > 1e-9) q.push(pt(ns[i], -w(ns[i])));
        var rp = toPath(q); if (ClipperLib.Clipper.Area(rp) < 0) rp.reverse();
        return { C: C, reg: [rp] };
      }
      var rimIn = offset(O, -tabOuterWall + 0.02);
      function okAt(sv) {
        // the pad's back runs into the wall up to tabEMm, but at every step
        // along it only as far as keeps the minimum rim (the wall curves),
        // and always far enough in to be solid with the wall under the tab
        var fr = frame(sv), eb = [], t0 = null;
        for (var bi = 0; bi <= BACK_N; bi++) {
          var tv = (-1 + 2 * bi / BACK_N) * (tabR + TAB_FILLET_MM), e = null;
          for (var eTry = tabEMm; eTry >= 0.1 - 1e-9; eTry -= 0.1) {
            var bp = { X: Math.round((fr.F[0] - eTry * fr.nx + tv * fr.tx) * S), Y: Math.round((fr.F[1] - eTry * fr.ny + tv * fr.ty) * S) };
            if (!rimIn.some(function (rp) { return ClipperLib.Clipper.PointInPolygon(bp, rp) !== 0; })) continue;
            if (Math.abs(tv) <= tabR && I.some(function (rp) { return ClipperLib.Clipper.PointInPolygon(bp, rp) !== 0; })) break;   // would sit in the cavity
            e = eTry; break;
          }
          if (e === null) return null;
          eb.push(e);
        }
        padE[sv] = eb;
        var tt = tabShape(sv, 0);
        if (areaMm2(diff(tt.reg, rimIn)) <= 0.0002 && tt.reg[0].every(function (q) { return rimIn.some(function (rp) { return ClipperLib.Clipper.PointInPolygon(q, rp) !== 0; }); })) t0 = tt;
        if (!t0) { delete padE[sv]; return null; }
        if (areaMm2(inter(t0.reg, plateTop ? Kp : Kt)) > 0.01) return null;
        // (a plate tab on a thick wall can have its hole closer to the wall than the boss radius: then only the hole itself must be in the cavity)
        if (areaMm2(diff(circle(t0.C[0], t0.C[1], plateTop ? Math.min(tabR + 0.3, Math.max(tScrew.pilotMm / 2 + 1, tabC - 0.2)) : tabR + 0.3, 32), I)) > 0.01) return null;
        // every level must sit on the rim wall or reach no further than one
        // step past the level below it (a tight curve can leave a thin pad
        // hanging over the cavity, which the 45-degree underside cannot carry)
        for (var kc = nTaperAll; kc >= 0; kc--) {
          var under = kc < nTaperAll ? union(ringGrown.concat(offset(tabShape(sv, kc + 1).reg, STEP))) : ringGrown;
          var ar_ = areaMm2(diff(tabShape(sv, kc).reg, under)); if (ar_ > 0.005) return null;
        }
        return t0;
      }
      var ringGrown = offset(diff(O, I), STEP - 0.05);
      if (plateTop) {
        // exactly the four pattern positions: the arc position on the inside face straight out from each hole
        var plateSv = plateXY.map(function (h) {
          var best = null;
          for (var j = 0; j < Imain.length; j++) {
            var u = Imain[j], v = Imain[(j + 1) % Imain.length], dx = v[0] - u[0], dy = v[1] - u[1], l2 = dx * dx + dy * dy;
            var f = l2 ? clamp(((h[0] - u[0]) * dx + (h[1] - u[1]) * dy) / l2, 0, 1) : 0, d = Math.hypot(u[0] + f * dx - h[0], u[1] + f * dy - h[1]);
            if (!best || d < best.d) best = { d: d, sv: cum[j] + f * Math.sqrt(l2) };
          }
          return best.sv;
        });
        tabs = [];
        plateSv.forEach(function (sv, i) {
          if (okAt(sv)) tabs.push(sv);
          else warnings.push('The plate screw tab at ' + (plateXY[i][0] > 0 ? 'x +' : 'x ') + plateXY[i][0].toFixed(1) + ', y ' + plateXY[i][1].toFixed(1) + ' mm is blocked (neck block, access ring or jack boss within 2 mm, or the rim too thin); it is left out.');
        });
        tabs.sort(function (m, n) { return m - n; });
        plateSv = tabs.slice();
      }
      var nTab = plateTop ? 0 : Math.round(p.topScrewCount) > 0 ? Math.min(24, Math.round(p.topScrewCount)) : clamp(Math.round(per / 110), 6, 10);
      var stepS = 2, valid = [];
      if (!plateTop) for (var sv = tabNudge; sv < per; sv += stepS) valid.push(okAt(sv) ? sv : null);
      var best = null;
      if (!plateTop) for (var off = 0; off < per / nTab; off += per / nTab / 24) {
        var pick = [], cost = 0;
        for (var k2 = 0; k2 < nTab; k2++) {
          var target = off + k2 * per / nTab, got = null;
          for (var dlt = 0; dlt <= per / nTab / 2 && got === null; dlt += stepS) {
            [target + dlt, target - dlt].forEach(function (cand) {
              if (got !== null) return;
              var ci = Math.round((((cand % per) + per) % per) / stepS) % valid.length;
              if (valid[ci] !== null && pick.every(function (q) { var dd = Math.abs(q - valid[ci]); return Math.min(dd, per - dd) > 2 * tabR + 12; })) got = valid[ci];
            });
            cost += 1;
          }
          if (got !== null) pick.push(got); else cost += 1000;
        }
        if (!best || pick.length > best.pick.length || (pick.length === best.pick.length && cost < best.cost)) best = { pick: pick, cost: cost };
      }
      if (!plateTop) tabs = best ? best.pick.sort(function (m, n) { return m - n; }) : [];
      if (tabs.length < nTab) warnings.push('Only ' + tabs.length + ' of ' + nTab + ' top screw tabs fit round the rim (the neck block, braces and access ring are in the way).');
      // one shape per level: full size, then reaching 0.4 mm less far in
      // from the rim each step down (45 degrees); tabs are spaced apart,
      // so each level is just their paths side by side
      var nTaper = nTaperAll, tabSv = tabs;
      for (var kk = 0; kk <= nTaper; kk++) {
        var regs = [];
        tabSv.forEach(function (sv) { regs = regs.concat(tabShape(sv, kk).reg); });
        tabShapes.push(regs);
      }
      tabs = tabSv.map(function (sv) {
        var c = tabShape(sv, 0).C;
        if (plateTop) {   // the pattern's exact hole centre (the pad is built round it to within the outline's 1 micron grid)
          var h = plateXY.reduce(function (a, q) { return Math.hypot(q[0] - c[0], q[1] - c[1]) < Math.hypot(a[0] - c[0], a[1] - c[1]) ? q : a; });
          c = h;
        }
        return { s: sv, x: c[0], y: c[1] };
      });
      // the tabs cross the rim's inside face and the shelf steps: split
      // all levels in one go, so the shared edges get the same points
      var allT = [].concat.apply([], tabShapes), m2 = mutualSplit(I, allT);
      I = m2[0]; allT = m2[1];
      for (var q2 = 0; q2 < cav.length; q2++) { m2 = mutualSplit(cav[q2], allT); cav[q2] = m2[0]; allT = m2[1]; }
      var at0 = 0;
      tabShapes = tabShapes.map(function (ts) { var r = allT.slice(at0, at0 + ts.length); at0 += ts.length; return r; });
    }

    // screw holes / wells: their circles may cross the outline or block
    // edges (a short pocket near a rounded neck end): split both
    var holeR = [], wellR = [];
    holes.forEach(function (h) {
      holeR = holeR.concat(circle(h[0], h[1], hr, 24));
      if (wells) wellR = wellR.concat(circle(h[0], h[1], wellDia / 2, 48));
    });
    function splitWith(cir) {
      if (!cir.length) return cir;
      var m;
      m = mutualSplit(O, cir); O = m[0]; cir = m[1];
      m = mutualSplit(I, cir); I = m[0]; cir = m[1];
      m = mutualSplit(blockFoot, cir); blockFoot = m[0]; cir = m[1];
      m = mutualSplit(pocket, cir); pocket = m[0]; cir = m[1];
      for (var q = 0; q < cav.length; q++) { m = mutualSplit(cav[q], cir); cav[q] = m[0]; cir = m[1]; }
      return cir;
    }
    holeR = splitWith(holeR);
    wellR = splitWith(wellR);
    holeR = splitWith(holeR); // pick up points the wells added
    if (areaMm2(diff(wells ? wellR : holeR, O)) > 0.05) warnings.push('The neck screw ' + (wells ? 'wells' : 'holes') + ' break out through the neck end; move them in (hole spacing along the neck).');
    if (Math.abs(areaMm2(inter(rect(-ph, yP0, ph, L + 10), O)) - 2 * ph * Math.min(pl, L)) > 0.02 * 2 * ph * pl + 1) {
      warnings.push('The neck pocket is wider than the neck end of this outline; it breaks out through the sides.');
    }

    var solids = [], voids = [];
    function S_(z0, z1, reg) { if (z1 - z0 > 1e-6 && reg.length) solids.push({ z0: z0, z1: z1, reg: reg }); }
    function V_(z0, z1, reg) { if (z1 - z0 > 1e-6 && reg.length) voids.push({ z0: z0, z1: z1, reg: reg }); }
    var tpVoids = [], tpSlices = [];
    if (tpOn && tpInner.length) {
      function tpHwAt(z) {
        var u = Math.max(0, Math.min(1, (z - D) / Math.max(1e-6, zTail - D)));
        return TAIL_TAB_MM / 2 + TAIL_RAMP_MM * 0.5 * (1 + Math.cos(Math.PI * u));
      }
      function cylBands(xs, zc, r, y0, y1) {
        var z = zc - r;
        while (z < zc + r - 1e-9) {
          var nxt = Math.min(zc + r, z + STEP), hw = 0;
          [z, (z + nxt) / 2, nxt].forEach(function (zz) {
            var d = zz - zc;
            if (Math.abs(d) <= r) hw = Math.max(hw, Math.sqrt(r * r - d * d));
          });
          if (hw > 0.05) {
            var regs = [];
            xs.forEach(function (x) { regs = regs.concat(rect(x - hw, y0, x + hw, y1)); });
            tpVoids.push({ z0: z, z1: nxt, reg: regs, n: regs.length });
          }
          z = nxt;
        }
      }
      cylBands(tpXs, zHole, tpHoleR, -2, yHole1);
      cylBands([0], zStrap, tpPilotR, -2, tpStrapDepth);
      var clipSpecs = [], zTab = D;
      while (zTab < zTail - 1e-9) {
        var nxtT = Math.min(zTail, zTab + STEP), hwT = tpHwAt(zTab);
        clipSpecs.push({ z0: zTab, z1: nxtT, hw: hwT });
        zTab = nxtT;
      }
      var allV = [], extraX = [];
      tpVoids.forEach(function (b) {
        allV = allV.concat(b.reg);
        b.reg.forEach(function (pp) { pp.forEach(function (q) { extraX.push(q.X); }); });
      });
      extraX = extraX.filter(function (x, i, a) { return a.indexOf(x) === i; });
      var extraY = SY.concat([Math.round(yTailLim * S)]);
      O = presplit(O, extraX, extraY);
      I = presplit(I, extraX, extraY);
      tpInner = presplit(tpInner, extraX, extraY);
      var clipAll = [];
      clipSpecs.forEach(function (c) { clipAll = clipAll.concat(rect(-c.hw, -50, c.hw, yTailLim)); });
      function splitWith(base, other) {
        if (!base.length || !other.length) return [base, other];
        return mutualSplit(base, other);
      }
      var mC = splitWith(O, clipAll); O = mC[0]; clipAll = mC[1];
      mC = splitWith(I, clipAll); I = mC[0]; clipAll = mC[1];
      mC = splitWith(tpInner, clipAll); tpInner = mC[0];
      for (var qC = 0; qC < cav.length; qC++) {
        mC = splitWith(cav[qC], clipAll); cav[qC] = mC[0]; clipAll = mC[1];
      }
      function splitSet(base) {
        if (!base.length || !allV.length) return base;
        var m = mutualSplit(base, allV);
        allV = m[1];
        return m[0];
      }
      O = splitSet(O);
      I = splitSet(I);
      tpInner = splitSet(tpInner);
      for (var qS = 0; qS < cav.length; qS++) {
        cav[qS] = presplit(cav[qS], extraX, extraY);
        var mS = mutualSplit(cav[qS], tpInner);
        cav[qS] = mS[0];
        tpInner = mS[1];
      }
      var atV = 0;
      tpVoids.forEach(function (b) { b.reg = allV.slice(atV, atV + b.n); atV += b.n; });
      clipSpecs.forEach(function (c) {
        var clip = rect(-c.hw, -50, c.hw, yTailLim);
        var outer = inter(O, clip);
        var innerCut = (tpInner.length) ? diff(I, tpInner) : I;
        tpSlices.push({ z0: c.z0, z1: c.z1, reg: diff(outer, innerCut) });
      });
    }
    var ring = diff(O, I);
    // thicken the tail wall by filling the inner pad into the cavity (one region, no seam at I)
    function wallAndPad(innerCut) {
      return (tpOn && tpInner.length) ? diff(O, diff(innerCut, tpInner)) : diff(O, innerCut);
    }
    S_(0, p.floorMm, O);                                   // back floor
    S_(p.floorMm, zTaper0, wallAndPad(I));                 // plain wall (plus the tailpiece's inner pad)
    for (k = 0; k < nT; k++) S_(zTaper0 + k * hT, zTaper0 + (k + 1) * hT, wallAndPad(cav[k])); // 45-degree taper
    S_(zShelf - lip, zShelf, wallAndPad(cav[nT - 1]));     // shelf's straight edge, glue surface on top
    S_(zShelf, D, wallAndPad(I));                          // wall round the top panel
    S_(0, zShelf, blockFoot);                              // neck block shell
    tpSlices.forEach(function (s) { S_(s.z0, s.z1, s.reg); }); // raised wall tab + inner pad, ramped at the sides
    var allSegs = braceSegs.concat(neckSegs);
    var nBL = profOn ? Math.round(bH / bs) : 0;
    for (k = 0; k < nBL && allSegs.length; k++) S_(p.floorMm + k * bs, p.floorMm + (k + 1) * bs, braceAt((k + 0.5) * bs, allSegs));
    if (tabOn && tabs.length) {
      S_(zShelf - tabDepth, zShelf, tabShapes[0]);
      for (k = 1; k < tabShapes.length; k++) S_(zShelf - tabDepth - k * STEP, zShelf - tabDepth - (k - 1) * STEP, tabShapes[k]);
      var pil = [];
      tabs.forEach(function (tb) { pil = pil.concat(circle(tb.x, tb.y, tScrew.pilotMm / 2, 20)); });
      V_(zShelf - tabHole, D + 1, pil);
    }
    // plate tabs against the neck pocket, the neck block and the braces / neck ribs below them
    var plateInfo = null;
    if (plateTop && tabOn && tabs.length) {
      var bbOf = function (pp) { var b = [Infinity, Infinity, -Infinity, -Infinity]; pp.forEach(function (q) { q.forEach(function (v) { b[0] = Math.min(b[0], v[0]); b[1] = Math.min(b[1], v[1]); b[2] = Math.max(b[2], v[0]); b[3] = Math.max(b[3], v[1]); }); }); return b; };
      var boxGap = function (a, b) { var gx = Math.max(0, b[0] - a[2], a[0] - b[2]), gy = Math.max(0, b[1] - a[3], a[1] - b[3]); return Math.hypot(gx, gy); };
      var pads = pathsToMm(tabShapes[0]), padBoxes = pads.map(function (pp) { return bbOf([pp]); });
      var blockBox = bbOf(pathsToMm(blockFoot)), pocketBox = [-ph, yP0, ph, L];
      var braceTop = p.floorMm + (profOn ? bH : 0), under = [];
      braceSegs.concat(neckSegs).forEach(function (g) {
        padBoxes.forEach(function (b) { if (g.y + br > b[1] && g.y - br < b[3] && g.x1 > b[0] && g.x0 < b[2]) under.push(g.y); });
      });
      plateInfo = { pattern: PLATE_PATTERN, label: PLATE_PATTERN.label, screw: p.plateScrew, holes: tabs.map(function (tb) { return { x: tb.x, y: tb.y }; }),
        blockClearMm: Math.min.apply(null, padBoxes.map(function (b) { return boxGap(b, blockBox); })),
        pocketClearMm: Math.min.apply(null, padBoxes.map(function (b) { return boxGap(b, pocketBox); })),
        holeToPocketMm: Math.min.apply(null, tabs.map(function (tb) { return Math.max(0, Math.abs(tb.x) - ph); })),
        bracesUnder: under, braceGapMm: under.length ? tabBottom - braceTop : null, tabBottomZ: tabBottom, braceTopZ: braceTop };
      if (under.length && plateInfo.braceGapMm < 1) warnings.push('A plate screw tab comes within ' + plateInfo.braceGapMm.toFixed(1) + ' mm of the brace under it; lower the braces or move them (brace positions).');
    }
    if (jk) jk.notes.forEach(function (n) { warnings.push(n); });
    // ---- jack holder, part 3: the boss and the seat
    if (jk) {
      S_(0, zShelf - lip, jk.boss);
      var lvl = {};
      solids.concat(voids).forEach(function (e) { lvl[Math.round(e.z0 * S)] = 1; lvl[Math.round(e.z1 * S)] = 1; });
      var lvA = Object.keys(lvl).map(Number).sort(function (a, b) { return a - b; });
      var snapZ = function (z) {
        var zi = Math.round(z * S), best = zi, bd = 0.06 * S;
        for (var q = 0; q < lvA.length; q++) { var dd = Math.abs(lvA[q] - zi); if (dd < bd) { bd = dd; best = lvA[q]; } }
        return best / S;
      };
      var prevTop = null;
      jk.layers.layers.forEach(function (Ly) {
        var z0 = prevTop !== null ? prevTop : snapZ(jk.zc + Ly.v0), z1 = snapZ(jk.zc + Ly.v1);
        prevTop = z1;
        var rs = Ly.rects.map(function (r) {
          var x0 = jk.xFlat - jk.sg * r.d1, x1 = jk.xFlat - jk.sg * r.d0, y0 = jk.y + jk.sg * r.u0, y1 = jk.y + jk.sg * r.u1;
          return rect(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1));
        });
        V_(z0, z1, union.apply(null, rs));
      });
    }
    V_(zF, D + 1, pocket);
    V_(-1, zF, holeR);
    if (wells) V_(-1, zWell, wellR);
    // tailpiece: plain round holes along the body (Y), and the strap-button pilot
    if (tpOn && tpVoids.length) {
      tpVoids.forEach(function (b) { V_(b.z0, b.z1, b.reg); });
    }

    // ---- optional back access opening with a 45-degree tapered recess
    var acc = null, cover = null, coverSt = null;
    if (p.accessPanel) {
      var cw = p.coverThicknessMm, ringTop = Math.max(cw + p.accessRingHeightMm, p.floorMm + 1);
      var cy = clamp(p.accessPos, 0.1, 0.9) * L;
      var opPts = roundedRect(0, cy, p.accessWidthMm, p.accessLengthMm, p.accessCornerMm, 10);
      var Op = [toPath(opPts)];
      var ringOuter = offset(Op, cw + p.accessRingMm);
      var why = null;
      if (areaMm2(diff(ringOuter, offset(I, -1))) > 0.05) why = 'its ring runs into the wall';
      else if (areaMm2(inter(ringOuter, offset(union(blockFoot, ties), 2))) > 0.05) why = 'it runs into the neck block';
      else if (ringTop > zTaper0 - 1) why = 'the body is too shallow for its ring under the shelf';
      if (why) {
        warnings.push('Access opening left out: ' + why + '. Make it smaller or move it (position along the body).');
      } else {
        var nC = Math.max(1, Math.ceil(cw / STEP - 1e-9)), hC = cw / nC;
        // screw circle: about half way across the bevel, nudged so no hole
        // edge grazes a bevel step (that would pinch the mesh)
        var dBest = cw / 2, gapBest = -1;
        for (var dd = cw * 0.35; dd <= cw * 0.65; dd += 0.01) {
          var gap = Infinity;
          for (k = 0; k <= nC; k++) {
            [cw - k * hC, cw - k * hC - p.coverFitMm].forEach(function (o) {
              [p.coverScrewHoleMm / 2, p.coverScrewClearMm / 2].forEach(function (r) {
                gap = Math.min(gap, Math.abs(dd + r - o), Math.abs(dd - r - o));
              });
            });
          }
          if (gap > gapBest + 1e-9) { gapBest = gap; dBest = dd; }
        }
        var mid = pathsToMm(offset(Op, dBest))[0];
        var screwPts = pointsAlong(mid, Math.max(0, Math.round(p.coverScrews)));
        // the screw holes cross the bevel steps: split both at the crossings
        function splitAll(bands, r) {
          var hole = [];
          screwPts.forEach(function (q) { hole = hole.concat(circle(q[0], q[1], r, 16)); });
          bands = bands.map(function (b) { var m = mutualSplit(b, hole); hole = m[1]; return m[0]; });
          bands = bands.map(function (b) { return mutualSplit(b, hole)[0]; });
          return { bands: bands, hole: hole };
        }
        var cone = [];
        for (k = 0; k < nC; k++) cone.push(offset(Op, cw - k * hC));
        var sp = splitAll(cone, p.coverScrewHoleMm / 2);
        S_(0, ringTop, ringOuter);
        V_(-1, ringTop + 1, Op);
        for (k = 0; k < nC; k++) V_(k === 0 ? -1 : k * hC, (k + 1) * hC, sp.bands[k]);
        V_(-1, ringTop + 1, sp.hole);
        // the cover: the same staircase bevel, coverFit smaller all round,
        // printed outer (back) face down: it only narrows going up
        var cBands = [];
        for (k = 0; k < nC; k++) cBands.push(offset(Op, cw - k * hC - p.coverFitMm));
        var cs = splitAll(cBands, p.coverScrewClearMm / 2);
        var cSolids = [], cVoids = [];
        for (k = 0; k < nC; k++) cSolids.push({ z0: k * hC, z1: (k + 1) * hC, reg: cs.bands[k] });
        if (cs.hole.length) cVoids.push({ z0: -1, z1: cw + 1, reg: cs.hole });
        coverSt = stack(cSolids, cVoids);
        coverSt.regions = tidy(coverSt.regions, [], [], 4);
        cover = meshSlabs(coverSt.levels, coverSt.regions);
        var outer = pathsToMm(offset(Op, cw - p.coverFitMm));
        var obx = bbox(offset(Op, cw - p.coverFitMm));
        acc = {
          opening: pathsToMm(Op), openingMm: [p.accessWidthMm, p.accessLengthMm], cornerMm: p.accessCornerMm, centerY: cy,
          recessDepthMm: cw, seatWidthMm: cw, taperDeg: 45, steps: nC, stepMm: hC, ringTop: ringTop, ringWidthMm: p.accessRingMm,
          screws: screwPts.map(function (q) { return { x: q[0], y: q[1] }; }), screwHoleMm: p.coverScrewHoleMm, screwClearMm: p.coverScrewClearMm,
          cover: { thicknessMm: cw, fitMm: p.coverFitMm, outline: outer, topOutline: pathsToMm(offset(Op, hC - p.coverFitMm)),
            sizeMm: [obx[2] - obx[0], obx[3] - obx[1]], thicknessAtScrewsMm: cw - dBest, screwInsetMm: dBest }
        };
      }
    }

    // ---- slabs -> one watertight mesh
    var st = mergeSame(stack(solids, voids));
    var SXs = SX.slice().sort(function (a, b) { return a - b; }), SYs = SY.slice().sort(function (a, b) { return a - b; });
    var regions = tidy(st.regions, SXs, SYs);
    var body = meshSlabs(st.levels, regions);

    // ---- top panel (ply): the rim's inside face less the fit, with the pocket notch
    var Iopen = (tpOn && tpNotch.length) ? diff(I, tpNotch) : I;
    var topReg = diff(offset(I, -p.topFitMm), pocket);
    if (tpOn && tpNotch.length) topReg = diff(topReg, tpNotch);
    // plastic volumes from the slab stack (the neck block: everything
    // inside the rim's inner face, above the back floor, in its footprint)
    var blockZone = inter(union(blockFoot, ties), I), volTot = 0, volBlock = 0;
    for (k = 0; k + 1 < st.levels.length; k++) {
      var dz = (st.levels[k + 1] - st.levels[k]) / S;
      volTot += areaMm2(regions[k]) * dz;
      if (st.levels[k] >= Math.round(p.floorMm * S)) volBlock += areaMm2(inter(regions[k], blockZone)) * dz;
    }
    var tbx = bbox(topReg), obb = bbox(O);
    var glueW = sw - p.topFitMm;

    // ---- neck screws
    var stackMm = wells ? { washerMm: 0, wellDepthMm: wellDepth, blockMm: zF - zWell, biteMm: p.screwBiteMm }
      : { plateMm: p.plateThicknessMm, blockMm: zF, biteMm: p.screwBiteMm };
    var screwMm = (stackMm.washerMm || 0) + (stackMm.plateMm || 0) + stackMm.blockMm + stackMm.biteMm;
    var screwIn = screwLengthIn(screwMm);

    var meta = {
      style: p.style, shape: sh.kind, leftHanded: !!p.leftHanded, lengthMm: size[1], widthMm: size[0], depthMm: D, L: L,
      // sized from the opening (license plate): the rim's inside face, i.e. the plate plus the clearance all round
      opening: fromOpening ? { lengthMm: sh.L - 2 * p.wallMm, widthMm: 2 * (sh.hw - p.wallMm), cornerMm: sh.r - p.wallMm, clearanceMm: fromOpening.clearanceMm,
        plateMm: [p.lengthIn * IN * scale, p.widthIn * IN * scale], plateCornerMm: p.cornerRadiusIn * IN * scale } : null,
      naturalLengthMm: natural[1], naturalWidthMm: natural[0], outlineScale: scale, scaled: Math.abs(scale - 1) > 1e-9,
      bedMm: bedA, bedWidthMm: bedB, bedMarginMm: p.bedMarginMm, bedLimitMm: bedLimit, bedLimitWidthMm: bedLimitB, fitsBed: fitsBed,
      bedOrientation: { lengthAlongMm: bedA, widthAlongMm: bedB, printerAxis: p.bedWidthMm > p.bedMm ? 'Y' : 'X', note: 'print with the body\'s length along the bed\'s ' + bedA.toFixed(0) + ' mm side (the longer one)' + (p.bedWidthMm > p.bedMm ? ' (the printer\'s front-to-back Y axis)' : '') },
      wallMm: p.wallMm, floorMm: p.floorMm,
      shelf: { zTop: zShelf, dropMm: t + al, allowanceMm: al, widthMm: sw, glueWidthMm: glueW, lipMm: lip,
        taperBottomZ: zTaper0, taperHeightMm: sw, taperDeg: 45, steps: nT, stepMm: hT, thicknessAtWallMm: lip + sw },
      topPanel: { outline: pathsToMm(topReg), sizeMm: [tbx[2] - tbx[0], tbx[3] - tbx[1]], thicknessMm: t, z0: zShelf, z1: zShelf + t,
        topSurfaceZ: topSurf, belowRimMm: al, fitMm: p.topFitMm, areaMm2: areaMm2(topReg),
        // for the soundboard: the opening it presses into (the rim's inside
        // face), the glue land on the shelf, and the neck block's top
        opening: pathsToMm(union(Iopen)), blockFootprint: pathsToMm(union(blockFoot, tpInner)) },
      pocket: { lengthMm: pl, widthMm: 2 * ph, nominalWidthMm: 2 * (ph - p.pocketFitMm), fitMm: p.pocketFitMm, depthMm: pocketDepth, floorZ: zF, y0: yP0, y1: L, cornerRadiusMm: pr, corners: pr > 0 ? 'round' : 'square', outline: pathsToMm(pocket),
        // T-style: the pocket is open on the cutaway side from this point along to the neck end (like a bolt-on electric's), closed before it
        open: sh.openFromY !== undefined ? { side: p.leftHanded ? 'bass' : 'treble', fromYMm: sh.openFromY, lengthMm: L - sh.openFromY, closedLengthMm: sh.openFromY - yP0 } : null },
      neckBlock: { x0: -xs, x1: xs, y0: yS0, y1: L, heightMm: zShelf, footprintMm: [2 * xs, L - yS0], plasticUnderPocketMm: zF,
        solid: true, wallAroundPocketMm: tw,
        ribs: !!neckInfo, neckBrace: neckInfo, filledSides: filled,
        footprintPieces: union(blockFoot, ties).filter(function (pp) { return ClipperLib.Clipper.Area(pp) > 0; }).length,
        slicerNote: 'Solid in the model: set walls and infill in the slicer, e.g. 4+ walls and 30-40% gyroid in the neck block (a modifier over this region).' },
      volume: { totalCm3: volTot / 1000, neckBlockCm3: volBlock / 1000 },
      fit: fit,
      braces: bOn && braceSegs.length ? { count: braceYs.length, positionsMm: braceYs, positionsPct: braceYs.map(function (y) { return 100 * y / L; }),
        widthMm: bw, heightMm: bH, endHeightMm: bEnd, crownRadiusMm: br, stepMm: bs, profile: 'parabolic, rounded crown',
        segments: braceSegs.map(function (g) { return { y: g.y, x0: g.x0, x1: g.x1, ends: [g.rim0 ? 'rim' : 'stops short', g.rim1 ? 'rim' : 'stops short'] }; }) } : null,
      screwTop: tabOn && tabs.length ? { count: tabs.length, screws: tabs.map(function (tb) { return { x: tb.x, y: tb.y }; }), size: plateTop ? screwLabel : p.topScrewSize, head: plateTop ? (p.plateScrew === 'insert' ? 'button' : 'hex washer') : p.topScrewHead,
        plate: plateInfo, lengthMm: topLenMm, insertLenMm: plateTop ? tScrew.insertLenMm || null : null,
        pilotMm: tScrew.pilotMm, clearanceMm: tScrew.clearanceMm, headMm: plateTop ? tScrew.panHeadMm : p.topScrewHead === 'flat' ? tScrew.flatHeadMm : tScrew.panHeadMm,
        lengthIn: topLenIn, biteMm: topLenIn * IN - t, minBiteMm: tScrew.minBiteMm, panelMm: t, bossMm: 2 * tabR, holeCentreInMm: tabC, holeDepthMm: tabHole, tabDepthMm: tabDepth, tabBottomZ: tabBottom,
        padsMm: tabShapes.length ? pathsToMm(tabShapes[0]) : [], outerMm: pathsToMm(O), minRimMm: tabOuterWall,
        sizes: plateTop ? PLATE_SCREWS : TOP_SCREWS } : null,
      neckScrews: { holes: holes.map(function (h) { return { x: h[0], y: h[1] }; }), holeMm: neckHoleMm, size: neckSizeLabel, selectedSize: nsz, shankMm: nsd.shankMm, standardHoleMm: nsd.holeMm, wells: wells,
        wellTopZ: wells ? zWell : null, wellDiameterMm: wellDia, wellDepthMm: wells ? wellDepth : null, headMm: nsd.headMm, headHeightMm: nsd.headHeightMm, stack: stackMm, lengthMm: screwMm, lengthIn: screwIn,
        note: wells ? 'The screw head sits in a ' + wellDepth + ' mm well (head height ' + nsd.headHeightMm + ' mm + 1 mm). The screws pass ' + (zF - zWell).toFixed(1) + ' mm of block under the pocket floor.'
          : 'The plate goes on the back face; the screws pass the ' + p.floorMm + ' mm floor and the solid block (' + zF.toFixed(1) + ' mm in all).' },
      tailpiece: tpOn && tpInner.length ? {
        on: true, strings: tpN, nutWidthMm: NUT_WIDTH_MM,
        holeMm: TAIL_HOLE_MM, holeGapMm: tpGap, holeCoverMm: zTail - (zHole + tpHoleR),
        holeZ: zHole, holeBottomZ: zHole - tpHoleR, holeTopZ: zHole + tpHoleR,
        heightAboveSoundboardMm: zTail - topSurf, heightAboveLipMm: zTail - D, zTop: zTail, topSurfaceZ: topSurf, rimZ: D,
        tabWidthMm: TAIL_TAB_MM, rampMm: TAIL_RAMP_MM, widthAtLipMm: TAIL_TAB_MM + 2 * TAIL_RAMP_MM,
        wallMm: p.wallMm, innerMm: TAIL_INNER_MM, depthMm: p.wallMm + TAIL_INNER_MM,
        notchClearMm: TAIL_NOTCH_CLEAR_MM, notch: pathsToMm(tpNotch),
        holes: tpXs.map(function (x) { return { x: x, y0: 0, y1: yHole1, z: zHole, diaMm: TAIL_HOLE_MM }; }),
        spacingMm: tpN === 3 ? 12.7 : (tpXs[1] - tpXs[0]),
        strap: { x: 0, z: zStrap, pilotMm: TAIL_STRAP_PILOT_MM, depthMm: tpStrapDepth,
          note: 'Pilot in the tail wall, on the centreline, below the soundboard. No boss on the outside; the ' + TAIL_INNER_MM + ' mm inner pad gives it meat.' },
        note: 'A ' + TAIL_TAB_MM.toFixed(2) + ' mm (2.25 in) section of the tail wall rises ' + TAIL_RISE_MM.toFixed(2) +
          ' mm (1/4 in) above the soundboard lip, with a ' + TAIL_RAMP_MM + ' mm cosine blend into the rim on each side (total ' +
          (TAIL_TAB_MM + 2 * TAIL_RAMP_MM).toFixed(2) + ' mm at the lip). The outside follows the sidewall; a ' + TAIL_INNER_MM +
          ' mm inner pad (soundboard notched with ' + TAIL_NOTCH_CLEAR_MM + ' mm clearance) takes the string holes and a hidden strap-button pilot. Plain round ' +
          TAIL_HOLE_MM + ' mm holes sit ' + tpGap + ' mm above the soundboard, on the 1.5 in nut spacing. The top of each hole is a short bridge when printed floor-down.'
      } : { on: false },
      jack: jk ? (function () {
        var jd = jk.d, zTop = jk.zc + jk.layers.topV;
        return { on: true, side: p.jackSide, towardX: jk.sg, yMm: jk.y, yPct: 100 * jk.y / L, autoPosition: jk.auto, flatX: jk.xFlat, flatWidthMm: 2 * jd.wPad, flatSagMm: jk.sag,
          padDepthMm: jk.padDepth, holeCentreZ: jk.zc, requestedHeightMm: jk.zcWant, seatBottomZ: jk.zc - jd.rg, seatTopZ: zTop,
          boss: { widthMm: 2 * jd.wBoss, depthMm: jd.dBoss, topZ: zShelf - lip, footprint: pathsToMm(jk.boss), footprintAreaMm2: jackFootArea },
          numbers: Jack.numbers(jd, p.wallMm), design: jd, nutSeat: p.jackNutSeat,
          note: 'The boss is a solid block from the floor to ' + lip.toFixed(1) + ' mm under the shelf, tied into the shelf taper; the jack seat is cut through it and the wall.' };
      })() : (jackOff ? { on: false, reason: jackOff } : { on: false }),
      access: acc,
      overhang: { stairStepMm: Math.max(hT, acc ? acc.stepMm : 0), bridges: wells ? 'flat round roofs of the ' + wellDia + ' mm screw wells' : 'none' },
      outlineBox: obb,
      triangles: { body: body.length / 9, cover: cover ? cover.length / 9 : 0 }
    };
    return {
      body: body, cover: cover, meta: meta, warnings: warnings,
      slabs: { levels: st.levels, body: regions, coverLevels: coverSt ? coverSt.levels : null, cover: coverSt ? coverSt.regions : null }
    };
  }

  // Is (x, y, z) (mm) inside the printed material? part = 'body' | 'cover'.
  function solidAt(result, part, x, y, z) {
    part = part || 'body';
    var lv = part === 'cover' ? result.slabs.coverLevels : result.slabs.levels, regs = result.slabs[part], zi = z * S, k;
    if (!lv || !regs) return false;
    for (k = 0; k + 1 < lv.length; k++) if (zi >= lv[k] && zi < lv[k + 1]) break; // on a level: the slab above
    if (k + 1 >= lv.length) return false;
    var pt = { X: Math.round(x * S), Y: Math.round(y * S) }, wind = 0;
    regs[k].forEach(function (path) {
      if (ClipperLib.Clipper.PointInPolygon(pt, path) !== 0) wind += ClipperLib.Clipper.Area(path) > 0 ? 1 : -1;
    });
    return wind > 0;
  }

  // turn a part upside down for printing: z -> zTop - z, triangles
  // re-wound so they still face outwards
  function flipZ(tris, zTop) {
    var out = new Float32Array(tris.length);
    for (var i = 0; i < tris.length; i += 9) {
      for (var v = 0; v < 3; v++) {
        var src = i + [0, 2, 1][v] * 3, dst = i + v * 3;
        out[dst] = tris[src]; out[dst + 1] = tris[src + 1]; out[dst + 2] = zTop - tris[src + 2];
      }
    }
    return out;
  }
  function bbox(paths) {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    paths.forEach(function (pp) {
      pp.forEach(function (q) {
        b[0] = Math.min(b[0], q.X / S); b[1] = Math.min(b[1], q.Y / S);
        b[2] = Math.max(b[2], q.X / S); b[3] = Math.max(b[3], q.Y / S);
      });
    });
    return b;
  }

  // ------------------------------------------------------------------
  // Panel mesh (for the preview): extruded outline, big triangles split
  // so the painter's sort in the preview stays tidy.
  // ------------------------------------------------------------------
  function panelMesh(outlineMm, z0, z1) {
    var paths = outlineMm.map(function (pp) { return toPath(pp); });
    var regions = [union(paths)];
    var m = meshSlabs([Math.round(z0 * S), Math.round(z1 * S)], regions);
    var out = [];
    function split(a, b, c, depth) {
      var l = Math.max(dist(a, b), dist(b, c), dist(c, a));
      if (l < 10 || depth > 9) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); return; }
      var ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      // only flat faces get here with long edges; split all three edges
      split(a, ab, ca, depth + 1); split(ab, b, bc, depth + 1); split(ca, bc, c, depth + 1); split(ab, bc, ca, depth + 1);
    }
    for (var i = 0; i < m.length; i += 9) {
      var a = [m[i], m[i + 1], m[i + 2]], b = [m[i + 3], m[i + 4], m[i + 5]], c = [m[i + 6], m[i + 7], m[i + 8]];
      if (a[2] === b[2] && b[2] === c[2]) split(a, b, c, 0);
      else out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    }
    return new Float32Array(out);
  }
  function dist(a, b) { return Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2])); }
  function mid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; }

  // ------------------------------------------------------------------
  // 1:1 SVG / DXF of a panel outline (mm). Outer edges and the pocket
  // notch are one closed cut path.
  // ------------------------------------------------------------------
  function panelSVG(outlineMm, title, marksMm) {
    marksMm = marksMm || [];
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    outlineMm.forEach(function (pp) { pp.forEach(function (q) {
      b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]);
    }); });
    var m = 10, w = b[2] - b[0] + 2 * m, h = b[3] - b[1] + 2 * m + 12;
    var d = outlineMm.map(function (pp) {
      return 'M' + pp.map(function (q) {
        return (q[0] - b[0] + m).toFixed(3) + ' ' + (b[3] - q[1] + m).toFixed(3);
      }).join(' L') + ' Z';
    }).join(' ');
    var bar = m + ' ' + (h - 6) + ' h 100';
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + w.toFixed(3) + 'mm" height="' + h.toFixed(3) + 'mm" viewBox="0 0 ' + w.toFixed(3) + ' ' + h.toFixed(3) + '">\n' +
      '  <title>' + (title || 'panel') + ' — 1:1, millimetres</title>\n' +
      '  <path d="' + d + '" fill="none" stroke="#000" stroke-width="0.2"/>\n' +
      (marksMm.length ? '  <path d="' + marksMm.map(function (pp) { return 'M' + pp.map(function (q) { return (q[0] - b[0] + m).toFixed(3) + ' ' + (b[3] - q[1] + m).toFixed(3); }).join(' L') + ' Z'; }).join(' ') + '" fill="none" stroke="#06c" stroke-width="0.2"/>\n' : '') +
      '  <path d="M' + bar + '" fill="none" stroke="#c00" stroke-width="0.4"/>\n' +
      '  <text x="' + m + '" y="' + (h - 8) + '" font-size="4" font-family="sans-serif" fill="#c00">100 mm check bar — ' + (title || '') + ' — ' + (b[2] - b[0]).toFixed(1) + ' × ' + (b[3] - b[1]).toFixed(1) + ' mm</text>\n' +
      '</svg>\n';
  }

  function panelDXF(outlineMm, marksMm) {
    var s = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
    outlineMm.map(function (pp) { return [pp, 'CUT']; }).concat((marksMm || []).map(function (pp) { return [pp, 'ENGRAVE']; })).forEach(function (e) {
      var pp = e[0];
      for (var i = 0; i < pp.length; i++) {
        var a = pp[i], b = pp[(i + 1) % pp.length];
        s.push('0', 'LINE', '8', e[1], '10', a[0].toFixed(4), '20', a[1].toFixed(4), '30', '0', '11', b[0].toFixed(4), '21', b[1].toFixed(4), '31', '0');
      }
    });
    s.push('0', 'ENDSEC', '0', 'EOF');
    return s.join('\n') + '\n';
  }


  var api = { buildOnce: buildOnce,
    IN: IN, DEFAULTS: DEFAULTS, TOP_SCREWS: TOP_SCREWS, PLATE_SCREWS: PLATE_SCREWS, PLATE_PATTERN: PLATE_PATTERN, PLATE_BOSS_MM: PLATE_BOSS_MM, NECK_SCREWS: NECK_SCREWS, WELL_CLEAR_MM: WELL_CLEAR_MM, STYLES: STYLES, STYLE_KEYS: STYLE_KEYS, STYLE_FIELDS: STYLE_FIELDS,
    BLOCK_WALL_MM: BLOCK_WALL_MM, TAB_FILLET_MM: TAB_FILLET_MM, TAB_OUTER_WALL_MM: TAB_OUTER_WALL_MM, STEP_MM: STEP, WALL_MIN_MM: WALL_MIN, FLOOR_MIN_MM: FLOOR_MIN_MM, OUTLINE_KEYS: OUTLINE_KEYS,
    NUT_WIDTH_MM: NUT_WIDTH_MM, TAIL_HOLE_MM: TAIL_HOLE_MM, TAIL_HOLE_GAP_MM: TAIL_HOLE_GAP_MM,
    TAIL_TAB_MM: TAIL_TAB_MM, TAIL_RAMP_MM: TAIL_RAMP_MM, TAIL_RISE_MM: TAIL_RISE_MM, TAIL_INNER_MM: TAIL_INNER_MM, TAIL_NOTCH_CLEAR_MM: TAIL_NOTCH_CLEAR_MM, TAIL_STRAP_PILOT_MM: TAIL_STRAP_PILOT_MM,
    stringXs: stringXs,
    styleParams: styleParams, matchStyle: matchStyle, withDefaults: withDefaults,
    shapeOf: shapeOf, halfWidth: halfWidth, outlinePoints: outlinePoints, tstyleProportions: tstyleProportions, flipZ: flipZ,
    build: build, buildJackCup: buildJackCup, solidAt: solidAt, panelMesh: panelMesh, panelSVG: panelSVG, panelDXF: panelDXF,
    _meshSlabs: meshSlabs, _toPath: toPath
  };
  if (isNode) module.exports = api;
  else global.BodyBuilder = api;
})(typeof window !== 'undefined' ? window : this);
