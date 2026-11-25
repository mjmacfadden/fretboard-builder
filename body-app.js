/*
 * body-app.js — UI wiring for the body builder page.
 * Geometry lives in body-geometry.js, STL encoding in stl.js, the 3D
 * preview in preview.js (the fretboard builder's renderer). No
 * libraries from the network: works offline straight from file://.
 */
(function () {
  'use strict';

  var IN = 25.4;
  var B = window.BodyBuilder;
  var SBL = window.SoundBoard;
  var $ = function (id) { return document.getElementById(id); };

  // Controls whose id is the parameter name.
  var NUM_FIELDS = ['lengthIn', 'lowerWidthIn', 'waistWidthIn', 'upperWidthIn', 'widthIn', 'cornerRadiusIn',
    'depthIn', 'lowerPos', 'waistPos', 'upperPos', 'wallMm', 'floorMm', 'panelThicknessMm', 'shelfAllowanceMm',
    'shelfWidthMm', 'shelfLipMm', 'topFitMm', 'pocketLengthIn', 'pocketWidthIn', 'pocketDepthIn', 'pocketFitMm',
    'neckScrewSpanXIn', 'neckScrewSpanYIn', 'neckScrewHoleMm',
    'plateThicknessMm', 'screwBiteMm', 'wellDiameterMm', 'wellFloorMm', 'accessLengthMm', 'accessWidthMm',
    'accessCornerMm', 'accessPos', 'coverThicknessMm', 'coverFitMm', 'accessRingMm', 'accessRingHeightMm',
    'coverScrews', 'coverScrewHoleMm', 'coverScrewClearMm', 'bedMarginMm', 'braceCount', 'braceWidthMm', 'braceHeightMm',
    'braceEndHeightMm', 'topScrewCount', 'tabBossMm', 'tabDepthMm',
    'jackYPct', 'jackHeightMm', 'jackHoleMm', 'jackHexMm', 'jackHexDepthMm', 'jackFlangeMm', 'jackFlangeThickMm', 'jackBarrelMm', 'jackBarrelLenMm', 'jackFitMm', 'jackDetentMm'];
  // the cup's own sizes: while the holder is off they only redraw the cup
  var JACK_CUP_ONLY = ['jackHoleMm', 'jackHexMm', 'jackHexDepthMm', 'jackFlangeMm', 'jackFlangeThickMm', 'jackBarrelMm', 'jackBarrelLenMm', 'jackFitMm', 'jackDetentMm', 'jackNutSeat'];
  var SELECT_FIELDS = ['pocketCorners', 'neckScrewMode', 'neckScrewSize', 'topScrewSize', 'topScrewHead', 'plateScrew', 'bracePositions', 'jackSide', 'jackNutSeat', 'tailpieceStrings'];
  var CHECK_FIELDS = ['accessPanel', 'leftHanded', 'neckBlockRibs', 'ladderBraces', 'screwTop', 'pocketOpen', 'jackHolder', 'tailpiece'];

  // print beds, long side × short side, mm (Bambu H2C: bambulab.com/en/h2c/specs)
  var BED_MARGIN = { 'h2c-right': 2, 'h2c-left': 2, 'h2c-both': 2, 'in129': 5 };
  var BEDS = { 'h2c-right': [305, 320], 'h2c-left': [325, 320], 'h2c-both': [300, 320], 'in129': [327.66, 327.66] };
  var styleEl = $('style');
  var shape = 'bouts';      // the current outline family (from the chosen style)
  var result = null, preview = null, jackPreview = null, jackCup = null, viewMode = 'body', timer = null, tab = 'body';
  var SB_NUM = ['holeSizeMm', 'holeXMm', 'holeYPct', 'holeCount', 'holeSpacingMm', 'holeAngleDeg', 'holeShrink', 'kerfMm', 'pressFitMm', 'neckFitMm',
    'holeMinMm', 'holeFalloff', 'holeMinHoleMm', 'holeMinWebMm', 'holePatchMarginMm', 'holePatchWidthMm', 'holePatchLengthMm',
    'pickupCount', 'pickupYPct', 'pickupXMm', 'pickupSpacingMm', 'pickupAngleDeg', 'pickupLengthMm', 'pickupWidthMm', 'pickupCornerMm', 'keyholeFromTailMm'];
  var SB_SEL = ['soundHole', 'pickup', 'keyholes', 'holeSide', 'holeGrid', 'holeRegion'];

  function readSB() {
    var o = {};
    SB_NUM.forEach(function (k) { var v = parseFloat($(k).value); o[k] = isFinite(v) ? v : null; });
    ['holeSizeMm', 'holeYPct', 'holeCount', 'holeSpacingMm', 'holeShrink', 'holeMinMm', 'holeFalloff', 'holeMinHoleMm', 'holeMinWebMm', 'holePatchMarginMm', 'holePatchWidthMm', 'holePatchLengthMm', 'pickupYPct', 'pickupXMm', 'pickupSpacingMm', 'pickupAngleDeg'].forEach(function (k) { if (o[k] === null) o[k] = 0; });
    ['pickupCount', 'pickupLengthMm', 'pickupWidthMm', 'pickupCornerMm'].forEach(function (k) { if (o[k] === null) o[k] = SBL.DEFAULTS[k]; });
    o.holeMirror = $('holeMirror').checked;
    o.pickupScrews = $('pickupScrews').checked;
    if (o.kerfMm === null) o.kerfMm = SBL.DEFAULTS.kerfMm;
    if (o.pressFitMm === null) o.pressFitMm = SBL.DEFAULTS.pressFitMm;
    if (o.neckFitMm === null) o.neckFitMm = SBL.DEFAULTS.neckFitMm;
    SB_SEL.forEach(function (k) { o[k] = $(k).value; });
    o.calibration = $('sbCalibration').checked;
    o.plateMarks = $('plateMarks').checked && !$('plate-row').hidden;
    return o;
  }

  function readParams() {
    var p = { style: styleEl.value, shape: shape };
    NUM_FIELDS.forEach(function (k) {
      var v = parseFloat($(k).value);
      p[k] = isFinite(v) ? v : B.DEFAULTS[k];
    });
    SELECT_FIELDS.forEach(function (k) { p[k] = $(k).value; });
    CHECK_FIELDS.forEach(function (k) { p[k] = $(k).checked; });
    var bp = BEDS[$('bedPreset').value];
    if (bp) { p.bedMm = bp[0]; p.bedWidthMm = bp[1]; }
    else {
      var bl = parseFloat($('bedLongMm').value), bs = parseFloat($('bedShortMm').value);
      p.bedMm = isFinite(bl) ? bl : 305; p.bedWidthMm = isFinite(bs) ? bs : 320;
    }
    var sm = $('sizeMode').value, sp = parseFloat($('scalePct').value);
    p.fitBed = sm === 'fit';
    p.outlineScalePct = sm === 'custom' && isFinite(sp) ? sp : 100;
    return p;
  }

  function syncShapeRows() {
    $('bouts-rows').hidden = shape !== 'bouts';
    $('bout-pos-rows').hidden = shape !== 'bouts';
    $('box-rows').hidden = shape !== 'box' && shape !== 'tstyle';
    $('corner-row').hidden = shape !== 'box';
    $('lefty-row').hidden = $('pocketopen-row').hidden = shape !== 'tstyle';
    $('plate-row').hidden = shape !== 'box';
  }

  // Style presets fill in the shape fields (see BodyBuilder.STYLES); the
  // fields stay editable and the menu keeps the chosen style (the outline
  // family). An unknown style falls back to the default.
  var lastStyleT = null;   // the top thickness the last style filled in
  function applyStyle(key, quiet) {
    var st = B.STYLES[key];
    if (!st) { key = B.DEFAULTS.style; st = B.STYLES[key]; styleEl.value = key; }
    var v = st.values;
    shape = v.shape;
    B.STYLE_FIELDS.forEach(function (k) {
      if (k === 'shape' || v[k] === undefined) return;
      $(k).value = String(v[k]);
    });
    // the top thickness follows the style's default (the license plate's 1.0 mm plate vs 5.2 mm ply),
    // unless it was typed in by hand (then it stays)
    var tNew = v.panelThicknessMm !== undefined ? v.panelThicknessMm : B.DEFAULTS.panelThicknessMm, tEl = $('panelThicknessMm');
    if (lastStyleT === null || Math.abs(parseFloat(tEl.value) - lastStyleT) < 1e-9) tEl.value = String(tNew);
    lastStyleT = tNew;
    syncShapeRows();
    if (!quiet) schedule();
  }

  function fmtIn(mm) { return (mm / IN).toFixed(2) + '″'; }
  function fmtMm(mm) { return mm.toFixed(1) + ' mm'; }

  function shifted(t, dx, dy, dz) {
    var out = new Float32Array(t.length);
    for (var i = 0; i < t.length; i += 3) {
      out[i] = t[i] + dx; out[i + 1] = t[i + 1] + dy; out[i + 2] = t[i + 2] + dz;
    }
    return out;
  }

  function sceneLayers() {
    var m = result.meta;
    var WOOD = [208, 170, 112], PLY = [232, 214, 170], COVER = [120, 150, 190];
    var ex = viewMode === 'exploded';
    var layers = [{ tris: result.body, color: WOOD }];
    if (result.cover) layers.push({ tris: ex ? shifted(result.cover, 0, 0, -Math.max(40, m.depthMm * 0.6)) : result.cover, color: COVER });
    if (viewMode !== 'body') {
      if (!result.topTris) result.topTris = B.panelMesh(result.sb ? result.sb.finished : m.topPanel.outline, m.topPanel.z0, m.topPanel.z1);
      layers.push({ tris: ex ? shifted(result.topTris, 0, 0, Math.max(40, m.depthMm * 0.6)) : result.topTris, color: PLY });
    }
    return layers;
  }

  function render(keepView) {
    if (preview && result) preview.setScene(sceneLayers(), keepView);
  }

  function rebuild() {
    timer = null;
    var t0 = Date.now();
    var p = readParams();
    try {
      result = B.build(p);
    } catch (e) {
      $('status').textContent = 'Could not build this shape: ' + e.message;
      return;
    }
    var m = result.meta, w = result.warnings.slice();

    $('size-out').textContent = fmtIn(m.lengthMm) + ' long × ' + fmtIn(m.widthMm) + ' wide × ' + fmtIn(m.depthMm) +
      ' deep (' + m.lengthMm.toFixed(1) + ' × ' + m.widthMm.toFixed(1) + ' × ' + m.depthMm.toFixed(1) + ' mm)' +
      (m.opening ? '; top opening ' + m.opening.lengthMm.toFixed(1) + ' × ' + m.opening.widthMm.toFixed(1) + ' mm, ' + m.opening.cornerMm.toFixed(2) + ' mm corners: a ' +
        (m.opening.plateMm[0] / IN).toFixed(2) + '″ × ' + (m.opening.plateMm[1] / IN).toFixed(2) + '″ plate drops in with ' + m.opening.clearanceMm + ' mm all round' : '');
    var bedTxt = Math.abs(m.bedMm - m.bedWidthMm) < 0.01 ? fmtIn(m.bedMm) : m.bedMm.toFixed(0) + ' × ' + m.bedWidthMm.toFixed(0) + ' mm';
    $('bed-out').textContent = 'one piece, back face down; ' + (m.fitsBed
      ? 'fits the ' + bedTxt + ' bed with the ' + m.bedMarginMm + ' mm total margin (' + (m.bedMarginMm / 2) + ' mm a side; usable ' + m.bedLimitMm.toFixed(0) + ' × ' + m.bedLimitWidthMm.toFixed(0) + ' mm); ' + m.bedOrientation.note : 'does NOT fit the ' + bedTxt + ' bed') +
      (m.scaled ? ' — outline at ' + (m.outlineScale * 100).toFixed(1) + '% (drawing size ' + fmtIn(m.naturalLengthMm) + ' × ' + fmtIn(m.naturalWidthMm) +
        '); pocket, wall, floor, shelf and screw holes stay true size' : '');
    var sh = m.shelf;
    $('shelf-out').textContent = fmtMm(sh.widthMm) + ' wide (' + fmtMm(sh.glueWidthMm) + ' glue surface), ' + sh.dropMm.toFixed(2) +
      ' mm below the rim edge (top ' + m.topPanel.thicknessMm.toFixed(2) + ' + ' + sh.allowanceMm.toFixed(2) + ' mm); ' + fmtMm(sh.lipMm) +
      ' straight edge, then a 45° taper back to the wall (' + sh.steps + ' steps of ' + sh.stepMm.toFixed(2) + ' mm)';
    var tp = m.topPanel;
    $('top-out').textContent = tp.sizeMm[1].toFixed(1) + ' × ' + tp.sizeMm[0].toFixed(1) + ' mm with the pocket notch, ' +
      fmtMm(tp.fitMm) + ' inside the rim; its face sits ' + tp.belowRimMm.toFixed(2) + ' mm below the rim edge';
    var pk = m.pocket;
    $('pocket-out').textContent = (pk.lengthMm / IN).toFixed(2) + '″ long × ' + (pk.widthMm / IN).toFixed(3) + '″ wide, ' + (pk.cornerRadiusMm === 0 ? 'square corners' : (Math.abs(pk.cornerRadiusMm - 6.35) < 1e-6 ? '¼″ (6.35 mm)' : pk.cornerRadiusMm.toFixed(2) + ' mm') + ' radius corners') + ', floor ' +
      (pk.depthMm / IN).toFixed(2) + '″ below the top surface (never scaled)';
    var nb = m.neckBlock;
    $('block-out').textContent = 'integral, solid: the pocket plus ' + fmtMm(nb.wallAroundPocketMm) + ' all round, from the back floor up to the shelf' + (nb.filledSides.length ? ', filled out to the rim on the ' + nb.filledSides.join(' and ') + ' side' : '') +
      (nb.neckBrace ? '; one brace across the body at mid-pocket (ladder-brace arc, ' + nb.neckBrace.heightAtShellMm.map(function (h) { return h.toFixed(1); }).join(' / ') + ' mm high at the block)' : '') +
      '; ' + (nb.footprintMm[0] / IN).toFixed(2) + '″ × ' + (nb.footprintMm[1] / IN).toFixed(2) + '″; body ' + m.volume.totalCm3.toFixed(0) + ' cm³ (block ' + m.volume.neckBlockCm3.toFixed(0) + ' cm³). In the slicer: 4+ walls and 30–40% gyroid in the block area.';
    var ns = m.neckScrews, stk = ns.stack;
    $('screws-out').textContent = '4 × ' + (ns.size === 'custom' ? ns.selectedSize + ' wood screws (custom ' + ns.holeMm.toFixed(1) + ' mm hole)' : ns.size + ' wood screws (' + ns.shankMm + ' mm shank, ' + ns.holeMm.toFixed(1) + ' mm clearance hole)') + ', ' + ns.lengthIn + '″ long (' + Math.round(stk.biteMm) + ' mm into the neck) ' +
      (ns.wells ? 'in ' + ns.wellDiameterMm + ' mm wells, ' + fmtMm(ns.wellDepthMm) + ' deep, for the screw heads (' + fmtMm(stk.blockMm) + ' block)'
        : 'through a back plate (' + fmtMm(stk.plateMm) + ' plate + ' + fmtMm(stk.blockMm) + ' floor and block)') +
      '; ' + p.neckScrewSpanXIn.toFixed(3) + '″ × ' + p.neckScrewSpanYIn.toFixed(3) + '″ hole pattern. ' + ns.note;
    var a = m.access;
    $('access-out').textContent = a
      ? 'opening ' + a.openingMm[0].toFixed(0) + ' × ' + a.openingMm[1].toFixed(0) + ' mm; recess ' + a.cover.sizeMm[0].toFixed(1) + ' × ' +
        a.cover.sizeMm[1].toFixed(1) + ' mm at the back face, ' + fmtMm(a.recessDepthMm) + ' deep with a 45° bevel seat; cover ' +
        fmtMm(a.cover.thicknessMm) + ' thick, ' + (a.screws.length ? a.screws.length + ' screws into the ring round the opening' : 'no screws')
      : (p.accessPanel ? 'left out (see the warning)' : 'off — the back is solid');
    var bm = m.braces;
    $('braces-out').textContent = bm
      ? bm.count + ' across the back floor at ' + bm.positionsPct.map(function (v) { return v.toFixed(0) + '%'; }).join(', ') + ' of the length; ' +
        fmtMm(bm.widthMm) + ' wide, ' + fmtMm(bm.heightMm) + ' tall at the centre falling to ' + fmtMm(bm.endHeightMm) + ' at the ends (parabolic, rounded top)' +
        (bm.segments.some(function (g) { return g.ends.indexOf('stops short') >= 0; }) ? '; split round the access ring / neck block' : '')
      : (p.ladderBraces ? 'left out (see the warning)' : 'off');
    var stp = m.screwTop;
    var plateStyle = p.style === 'license-plate' && m.shape === 'box';
    $('screw-size-row').hidden = !p.screwTop || plateStyle;
    $('plate-screw-row').hidden = !p.screwTop || !plateStyle;
    $('topscrews-out').textContent = stp && stp.plate
      ? stp.plate.label + ': ' + stp.count + ' holes at x ±' + (stp.plate.pattern.acrossMm / 2).toFixed(3) + ', ' + (stp.plate.pattern.alongMm / 2).toFixed(1) + ' mm either side of the middle; ' +
        (stp.plate.screw === 'insert' ? 'M6 heat-set inserts (' + stp.pilotMm + ' mm hole, ' + stp.holeDepthMm.toFixed(0) + ' mm deep for a ' + stp.insertLenMm + ' mm insert), M6 × ' + stp.lengthMm + ' mm screws'
          : '1/4-14 × ' + stp.lengthIn + '″ self-tapping plate screws, ' + stp.pilotMm + ' mm pilot ' + stp.holeDepthMm.toFixed(0) + ' mm deep (' + stp.biteMm.toFixed(1) + ' mm of thread in the tab)') +
        ' after the ' + stp.panelMm + ' mm top; ' + stp.bossMm + ' mm tabs (' + stp.tabDepthMm + ' mm deep, then a 45° underside, ' + (stp.plate.braceGapMm !== null ? stp.plate.braceGapMm.toFixed(1) + ' mm above the brace below' : 'nothing below') +
        '); top ' + stp.clearanceMm + ' mm holes'
      : stp
      ? stp.count + ' × ' + stp.size + ' × ' + stp.lengthIn + '″ ' + stp.head + ' head wood / plastic screws (' + stp.biteMm.toFixed(1) + ' mm into the tab after the ' + stp.panelMm + ' mm top) into ' + stp.bossMm.toFixed(1) + ' mm tabs under the shelf; ' +
        stp.pilotMm + ' mm pilot, ' + stp.holeDepthMm.toFixed(0) + ' mm deep; top panel ' + stp.clearanceMm + ' mm clearance holes, ' + stp.headMm + ' mm head ' + (stp.head === 'flat' ? 'countersink' : 'circle') + ' marked'
      : (p.screwTop ? 'left out (see the warning)' : 'off — the top is glued');
    var ft = m.fit;
    $('fit-out').textContent = 'inside ' + ft.innerWidthMm.toFixed(1) + ' mm wide; neck block ' + ft.blockWidthMm.toFixed(1) + ' mm' +
      (ft.blockSideClearMm !== null ? ', ' + ft.blockSideClearMm.toFixed(1) + ' mm clear to the rim each side' : '') +
      (ft.access ? '; access ring ' + ft.access.ringWidthMm.toFixed(0) + ' mm, ' + ft.access.sideClearMm.toFixed(1) + ' mm clear each side' : '') +
      (ft.bracesDropped.length ? '; ' + ft.bracesDropped.length + ' brace(s) left out — see the warning' : '; everything fits');
    $('overhang-out').textContent = 'no supports: vertical walls, 45° staircases (steps of ' + m.overhang.stairStepMm.toFixed(2) + ' mm or less)' +
      (ns.wells ? ', plus the flat round roofs of the ' + ns.wellDiameterMm + ' mm wells (short bridges)' : '');

    jackCup = null;
    var jm = m.jack;
    $('jack-out').textContent = !jm || !jm.on ? (jm && jm.reason ? 'left out: ' + jm.reason : 'off (turn it on in the Jack holder tab)')
      : (jm.side === 'bass' ? 'bass' : 'treble') + ' side, ' + jm.yMm.toFixed(0) + ' mm from the tail (' + jm.yPct.toFixed(0) + '%)' + (jm.autoPosition ? ', the widest point' : '') + ', hole centre ' + jm.holeCentreZ.toFixed(1) + ' mm up; flat ' +
        jm.flatWidthMm.toFixed(1) + ' mm wide; boss ' + jm.boss.widthMm.toFixed(1) + ' mm wide, ' + jm.boss.depthMm + ' mm deep';
    var tpm = m.tailpiece;
    $('tailpiece-rows').hidden = !p.tailpiece;
    $('tailpiece-out').textContent = !tpm || !tpm.on
      ? (p.tailpiece ? 'left out (see the warning)' : 'off')
      : tpm.strings + ' strings, ' + tpm.holeMm + ' mm holes at ' + tpm.spacingMm.toFixed(2) + ' mm centres (' +
        tpm.holeGapMm.toFixed(1) + ' mm above the soundboard); ' + tpm.tabWidthMm.toFixed(2) +
        ' mm tab rising ' + tpm.heightAboveLipMm.toFixed(2) + ' mm above the lip, ' + tpm.rampMm +
        ' mm ramps, ' + tpm.innerMm + ' mm inner pad (soundboard notched ' + tpm.notchClearMm +
        ' mm clear); strap-button pilot ' + tpm.strap.pilotMm + ' mm, ' + tpm.strap.depthMm +
        ' mm deep, in the tail wall below the soundboard';
    var warnEl = $('warnings');
    warnEl.hidden = !w.length;
    warnEl.textContent = w.join(' ');
    $('cover-dl-row').hidden = !result.cover;
    $('cover-cut-row').hidden = !result.cover;

    var base = 'body-' + p.style + (B.matchStyle(p) === p.style ? '' : '-edited') + '-' + (m.lengthMm / IN).toFixed(2) + 'in' +
      (p.leftHanded && m.shape === 'tstyle' ? '-lefty' : '');
    result.names = {
      body: base + '.stl', cover: base + '-cover.stl', topSvg: base + '-top-panel.svg', topDxf: base + '-top-panel.dxf',
      coverSvg: base + '-cover.svg', coverDxf: base + '-cover.dxf'
    };
    result.names.topPdf = base + '-top-panel.pdf';
    result.names.topSvg = base + '-soundboard.svg'; result.names.topDxf = base + '-soundboard.dxf'; result.names.topPdf = base + '-soundboard.pdf';
    soundboard();
    $('filename').textContent = result.names.body + (result.cover ? ' · ' + result.names.cover : '');
    $('status').textContent = 'Built in ' + (Date.now() - t0) + ' ms — ' +
      (m.triangles.body + m.triangles.cover).toLocaleString() + ' triangles, watertight.';
    render(true);
    if (tab === 'jack') drawJack(true);
  }

  // ---- jack holder tab: the printable cup, its numbers, and the body side
  function jackLayers() { return [{ tris: jackCup.tris, color: [208, 170, 112] }]; }
  function drawJack(keepView) {
    var p = readParams();
    $('jack-body-rows').hidden = !p.jackHolder;
    if (!jackPreview) jackPreview = window.Preview3D.create($('jack-preview'), $('preview-fallback'));
    try { if (!jackCup) jackCup = B.buildJackCup(p); } catch (e) { $('jack-warnings').hidden = false; $('jack-warnings').textContent = 'Could not build the cup: ' + e.message; return; }
    var c = jackCup.meta, n = c.numbers, jm = result && result.meta.jack;
    if (jackPreview && tab === 'jack') jackPreview.setScene(jackLayers(), keepView && jackCup.viewed);
    jackCup.viewed = true;
    $('jack-cup-out').textContent = c.flangeMm + ' × ' + c.flangeThickMm + ' mm flange, ' + c.barrelMm + ' × ' + c.barrelLenMm + ' mm barrel, ' + c.holeMm + ' mm hole, ' + c.hexMm + ' mm across flats × ' + c.hexDepthMm +
      ' mm nut pocket; ' + c.heightMm.toFixed(1) + ' mm tall, ' + c.volumeCm3.toFixed(1) + ' cm³';
    $('jack-bayonet-out').textContent = c.lugs.count + ' lugs (' + c.lugs.widthMm + ' × ' + c.lugs.heightMm + ' mm, 180° apart) on the barrel; push in with the lugs top and bottom, turn a quarter turn clockwise (seen from outside) to lock. ' +
      'The lugs\' undersides are 45°, matching a 45° face on the lip, so the cup seats snug and prints flange-down without supports.';
    $('jack-detent-out').textContent = 'a ' + p.jackDetentMm + ' mm bump behind each locked lug; about ' + n.detentInstallForceAtRimN.toFixed(0) + ' N at the rim to click in, ' + n.detentReleaseForceAtRimN.toFixed(0) +
      ' N to turn it back out (' + n.detentReleaseTorqueNmm.toFixed(0) + ' N·mm): a firm quarter turn by hand. Estimates for printed PETG; confirm on a print.';
    $('jack-lock-out').textContent = 'pulls out at about ' + n.pullOutN.toFixed(0) + ' N (' + (n.pullOutN / 9.81).toFixed(0) + ' kgf) along the axis; a cable tug is along or across the axis, never a turn, so it cannot unlock the detent.';
    $('jack-boss-out').textContent = 'boss ' + n.bossWidthMm + ' mm wide × ' + n.bossDepthMm + ' mm deep (' + n.bossBackMm + ' mm past the wall), solid from the floor to the shelf; lip ' + n.lipThicknessMm[0].toFixed(1) + '–' + n.lipThicknessMm[1].toFixed(1) +
      ' mm thick, grooves ' + n.grooveDepthMm[0].toFixed(1) + '–' + n.grooveDepthMm[1].toFixed(1) + ' mm deep, ' + n.plasticAroundGrooveMm.side + ' mm of plastic beside and ' + n.plasticAroundGrooveMm.behind + ' mm behind the grooves';
    $('jack-body-out').textContent = !p.jackHolder ? 'the holder is off: the body is unchanged' : jm && jm.on ? $('jack-out').textContent : jm && jm.reason ? 'left out: ' + jm.reason : 'building…';
    $('jack-print-out').textContent = 'cup: print flange down, no supports' + (c.bridges.length ? ' except the ' + c.bridges[0].spanMm + ' mm flat roof of the nut seat (a short bridge; choose the 45° cone seat to avoid it)' : '') +
      '. Body: the boss and the hole print straight up with 45° roofs, no supports.';
    var jw = result ? result.warnings.filter(function (x) { return /jack|flat for/i.test(x); }) : [];
    $('jack-warnings').hidden = !jw.length; $('jack-warnings').textContent = jw.join(' ');
    $('dl-jack-cup').dataset.name = 'jack-cup-' + p.jackFlangeMm + 'mm.stl';
  }

  // ---- soundboard (2D, cheap: rebuilt on its own when only its fields change)
  function sbTitle() { var st = B.STYLES[result.meta.style] || B.STYLES[B.DEFAULTS.style]; return 'Soundboard, ' + st.label + ' body'; }
  function soundboard() {
    if (!result) return;
    var o = readSB(), sh = o.soundHole;
    $('hole-rows').hidden = sh === 'none';
    $('count-row').hidden = ['ports', 'starburst', 'rosette', 'graduated'].indexOf(sh) < 0;
    $('spacing-row').hidden = ['ports', 'graduated', 'perforated'].indexOf(sh) < 0;
    $('perf-rows').hidden = sh !== 'perforated';
    $('perf-custom').hidden = sh !== 'perforated' || o.holeRegion !== 'custom';
    $('grad-rows').hidden = $('shrink-row').hidden = sh !== 'graduated';
    $('mirror-row').hidden = sh !== 'f-slim' && sh !== 'bolt';
    $('pickup-rows').hidden = o.pickup === 'none';
    $('pickup-custom').hidden = o.pickup !== 'custom';
    $('keyhole-rows').hidden = o.keyholes === 'none';
    var sb;
    try { sb = SBL.build(result.meta, o); } catch (e) { $('sb-warnings').hidden = false; $('sb-warnings').textContent = 'Could not draw the soundboard: ' + e.message; return; }
    result.sb = sb; result.topTris = null;
    $('sb-svg').innerHTML = SBL.svg(sb, sbTitle()).replace(/^<\?xml[^>]*>\s*/, '');
    $('sb-size-out').textContent = sb.sizeMm[1].toFixed(1) + ' × ' + sb.sizeMm[0].toFixed(1) + ' mm finished (' + (sb.sizeMm[1] / IN).toFixed(2) + '″ × ' + (sb.sizeMm[0] / IN).toFixed(2) +
      '″), ' + result.meta.topPanel.thicknessMm + ' mm ply; files at 1:1 in millimetres (SVG width/height in mm, viewBox in mm)' + (sb.screws ? '; ' + sb.screws.count + ' × ' + sb.screws.size + ' screw holes (' + sb.screws.clearanceMm + ' mm, head ' + sb.screws.headMm + ' mm engraved)' : '') +
      (sb.plate ? '; plate bolt slots engraved at 7″ × 4¾″ (½″ × 0.28″ slots)' : '');
    $('sb-kerf-out').textContent = 'kerf ' + sb.kerfMm.toFixed(2) + ' mm, press fit ' + (sb.pressFitMm >= 0 ? '+' : '') + sb.pressFitMm.toFixed(2) + ' mm per side: the outer cut runs ' +
      (sb.kerfMm / 2 + sb.pressFitMm).toFixed(3) + ' mm outside the rim line (kerf/2 + press fit); inner cuts ' + (sb.kerfMm / 2).toFixed(3) + ' mm inside (kerf/2). Neck notch: ' +
      sb.notch.widthMm.toFixed(2) + ' mm (' + (sb.notch.widthMm / IN).toFixed(3) + '″) wide once cut = the ' + sb.notch.nominalWidthMm.toFixed(1) + ' mm neck ' +
      (sb.neckFitMm ? (sb.neckFitMm > 0 ? '+ ' : '− ') + Math.abs(sb.neckFitMm).toFixed(2) + ' mm per side' : 'exactly') + '; drawn ' + sb.notch.drawnWidthMm.toFixed(2) + ' mm (the burn opens it by the kerf). Cut path ' +
      sb.cutSizeMm[1].toFixed(2) + ' × ' + sb.cutSizeMm[0].toFixed(2) + ' mm.';
    var h = sb.hole;
    if (h.style === 'perforated') $('sb-hole-out').textContent = 'perforated gradient: ' + h.count + ' round holes (' + h.minMm.toFixed(1) + '–' + h.maxMm.toFixed(1) + ' mm, none under ' + h.minHoleMm.toFixed(1) + ' mm), ' + h.grid + ' grid every ' + h.spacingMm.toFixed(1) + ' mm, ≥ ' + h.minWebMm.toFixed(1) + ' mm of wood between holes, ' + h.region + ' region' + (h.patches.length ? ', ' + h.patches.map(function (q) { return q.holes; }).join(' + ') + ' holes per patch' : '') + '; open area ' + (sb.holeAreaMm2 / 100).toFixed(1) + ' cm²';
    else $('sb-hole-out').textContent = h.style === 'none' ? 'none' : (h.style + (h.variant ? ' (' + h.variant + ')' : '') + ', ' + (h.sizesMm ? h.sizesMm.map(function (d) { return d.toFixed(1); }).join(' / ') + ' mm on the ' + h.side + ' side' : h.sizeMm.toFixed(0) + ' mm') + ', centre ' + h.x.toFixed(0) + ' mm across, ' +
      h.yPct.toFixed(0) + '% along' + (h.count ? ', ' + h.count + ' parts' : '') + (h.spacingMm ? ', ' + (h.style === 'graduated' ? 'gap ' : 'spacing ') + h.spacingMm.toFixed(0) + ' mm' : '') + (h.angleDeg ? ', ' + h.angleDeg.toFixed(0) + '°' : '') + '; open area ' + (sb.holeAreaMm2 / 100).toFixed(1) + ' cm²');
    $('sb-check-out').textContent = sb.checks.length ? sb.checks.map(function (c) { return c.what + ' ' + c.mm.toFixed(1) + ' mm (min ' + c.need.toFixed(0) + ')'; }).join('; ') +
      '. Thin-wood threshold ' + sb.minBridgeMm + ' mm; holes stay ' + sb.glueMarginMm + ' mm off the glue shelf and the neck block.' : '—';
    var pk = sb.pickups;
    $('sb-pickup-out').textContent = !pk ? 'none' : (pk.count + ' × ' + pk.label.toLowerCase() + ', cutout ' + pk.lengthMm.toFixed(1) + ' × ' + pk.widthMm.toFixed(1) + ' mm, ' + pk.cornerMm.toFixed(1) +
      ' mm corners, centred ' + pk.yPct.toFixed(0) + '% along' + (pk.count > 1 ? ', ' + pk.spacingMm.toFixed(0) + ' mm apart' : '') + (pk.screws ? '; ' + pk.screws.count + ' screw holes ' + pk.screws.holeMm + ' mm, ' + pk.screws.spanMm.toFixed(1) + ' mm apart' : '') +
      '; cavity ' + pk.depthFromSurfaceMm.toFixed(1) + ' mm from the top surface to the back floor (' + pk.depthUnderTopMm.toFixed(1) + ' mm under the top)' +
      (pk.overBraces.length ? ', ' + pk.overBraces.map(function (b) { return b.fromSurfaceMm.toFixed(1) + ' mm over the brace at ' + b.yPct.toFixed(0) + '%'; }).join(', ') : '') + '; needs about ' + pk.needsDepthMm + ' mm');
    var kh = sb.keyholes;
    $('sb-keyhole-out').textContent = !kh ? 'none' : kh.count + ' × keyhole (' + kh.circleMm + ' mm round hole, ' + kh.slotMm + ' mm slot towards the neck), centred on the neck pocket, ' +
      (kh.spacingMm ? kh.spacingMm.toFixed(1) + ' mm (' + (kh.spacingMm / IN).toFixed(3) + '″) apart, ' : '') + kh.fromTailMm.toFixed(1) + ' mm (' + (kh.fromTailMm / IN).toFixed(2) + '″) from the tail edge';
    $('sb-warnings').hidden = !sb.warnings.length;
    $('sb-warnings').textContent = sb.warnings.join(' ');
    if (viewMode !== 'body') render(true);
  }
  function setTab(t) {
    tab = t;
    $('tab-body').classList.toggle('active', t === 'body');
    $('tab-sb').classList.toggle('active', t === 'sb');
    $('tab-jack').classList.toggle('active', t === 'jack');
    $('body-view').hidden = t !== 'body';
    $('sb-view').hidden = t !== 'sb';
    $('jack-view').hidden = t !== 'jack';
    if (t === 'body') render(true);
    if (t === 'jack') drawJack(true);
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    $('status').textContent = 'Building…';
    timer = setTimeout(rebuild, 150);
  }

  function download(data, filename, type) {
    var blob = data instanceof Blob ? data : new Blob([data], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }
  function coverCut() {
    var a = result.meta.access;
    var holes = a.screws.map(function (s) {
      var pts = [], r = a.screwClearMm / 2;
      for (var i = 0; i < 24; i++) pts.push([s.x + r * Math.cos(Math.PI * i / 12), s.y + r * Math.sin(Math.PI * i / 12)]);
      return pts;
    });
    return a.cover.outline.concat(holes);
  }

  // ---- events
  styleEl.addEventListener('change', function () { applyStyle(styleEl.value); });
  function scheduleField(k) { return function () { if (JACK_CUP_ONLY.indexOf(k) >= 0 && !$('jackHolder').checked) { jackCup = null; drawJack(false); } else schedule(); }; }
  NUM_FIELDS.forEach(function (k) { $(k).addEventListener('input', scheduleField(k)); });
  // neck screw size sets the clearance hole; typing a hole size overrides it (the size shows 'custom')
  var NECK_HOLE = { '#10': 5.2, '#8': 4.6 };
  var NECK_WELL = { '#10': 10.5, '#8': 9.4 };
  var NECK_WELL_DEPTH = { '#10': 4.5, '#8': 4.2 };
  $('neckScrewSize').addEventListener('change', function () {
    if (NECK_HOLE[this.value]) $('neckScrewHoleMm').value = NECK_HOLE[this.value];
    if (NECK_WELL[this.value]) $('wellDiameterMm').value = NECK_WELL[this.value];
    if (NECK_WELL_DEPTH[this.value]) $('wellFloorMm').value = NECK_WELL_DEPTH[this.value];
  });
  $('neckScrewHoleMm').addEventListener('input', function () {
    var v = parseFloat(this.value);
    $('neckScrewSize').value = Math.abs(v - NECK_HOLE['#10']) < 0.005 ? '#10' : Math.abs(v - NECK_HOLE['#8']) < 0.005 ? '#8' : 'custom';
  });
  SELECT_FIELDS.forEach(function (k) { $(k).addEventListener('change', scheduleField(k)); });
  CHECK_FIELDS.forEach(function (k) { $(k).addEventListener('change', schedule); });
  function bedRows() { $('bed-custom').hidden = $('bedPreset').value !== 'custom'; $('scale-row').hidden = $('sizeMode').value !== 'custom'; }
  ['bedPreset', 'sizeMode'].forEach(function (k) { $(k).addEventListener('change', function () {
    if (k === 'bedPreset' && BED_MARGIN[$(k).value] != null) $('bedMarginMm').value = BED_MARGIN[$(k).value]; // each preset has its own margin; it stays editable
    bedRows(); schedule();
  }); });
  ['bedLongMm', 'bedShortMm', 'scalePct'].forEach(function (k) { $(k).addEventListener('input', schedule); });
  bedRows();

  // the body STL is already in print orientation (back face on z = 0)
  $('dl-jack-cup').addEventListener('click', function () { if (!jackCup) drawJack(false); if (jackCup) download(STLExport.trianglesToSTL(jackCup.tris), $('dl-jack-cup').dataset.name || 'jack-cup.stl'); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-jcam]'), function (btn) {
    btn.addEventListener('click', function () {
      if (!jackPreview || !jackCup) return;
      var h = jackCup.meta.heightMm, cam = btn.dataset.jcam;
      if (cam === 'iso') jackPreview.setView({ az: -0.6, el: 0.7, zoom: 1.6, center: [0, 0, h / 2] });
      if (cam === 'top') jackPreview.setView({ az: 0, el: 1.5, zoom: 1.6, center: [0, 0, h / 2] });
      if (cam === 'under') jackPreview.setView({ az: 0, el: -1.5, zoom: 1.6, center: [0, 0, h / 2] });
    });
  });
  $('dl-body').addEventListener('click', function () { if (result) download(STLExport.trianglesToSTL(result.body), result.names.body); });
  // the cover prints outer face down; it is modelled that way
  $('dl-cover').addEventListener('click', function () { if (result && result.cover) download(STLExport.trianglesToSTL(result.cover), result.names.cover); });
  $('dl-top-svg').addEventListener('click', function () { if (result && result.sb) download(SBL.svg(result.sb, sbTitle()), result.names.topSvg, 'image/svg+xml'); });
  $('dl-top-dxf').addEventListener('click', function () { if (result && result.sb) download(SBL.dxf(result.sb, sbTitle()), result.names.topDxf, 'application/dxf'); });
  $('dl-top-pdf').addEventListener('click', function () { if (result && result.sb) download(SBL.pdf(result.sb, sbTitle()), result.names.topPdf, 'application/pdf'); });
  SB_NUM.forEach(function (k) { $(k).addEventListener('input', soundboard); });
  SB_SEL.forEach(function (k) { $(k).addEventListener('change', soundboard); });
  $('holeMirror').addEventListener('change', soundboard);
  $('sbCalibration').addEventListener('change', soundboard);
  $('plateMarks').addEventListener('change', soundboard);
  $('pickupScrews').addEventListener('change', soundboard);
  $('tab-body').addEventListener('click', function () { setTab('body'); });
  $('tab-sb').addEventListener('click', function () { setTab('sb'); });
  $('tab-jack').addEventListener('click', function () { setTab('jack'); });
  // narrow screens: the preview is pinned to the top; this lets it scroll away (and back)
  $('pin-preview').addEventListener('click', function () {
    var out = document.querySelector('main > .output'), un = out.classList.toggle('unpinned');
    this.setAttribute('aria-pressed', String(!un));
    this.textContent = un ? '📌 Pin' : '📌 Unpin';
    this.title = un ? 'Pin the preview to the top of the screen' : 'Unpin the preview so it scrolls with the page';
  });
  $('dl-cover-svg').addEventListener('click', function () { if (result && result.cover) download(B.panelSVG(coverCut(), 'Cover plate (outer face)'), result.names.coverSvg, 'image/svg+xml'); });
  $('dl-cover-dxf').addEventListener('click', function () { if (result && result.cover) download(B.panelDXF(coverCut()), result.names.coverDxf, 'application/dxf'); });

  Array.prototype.forEach.call(document.querySelectorAll('.view-row button'), function (btn) {
    btn.addEventListener('click', function () {
      if (!result || !preview) return;
      var m = result.meta;
      if (btn.dataset.view) { viewMode = btn.dataset.view; render(true); return; }
      var cam = btn.dataset.cam;
      if (cam === 'top') preview.setView({ az: 0, el: 1.5, zoom: 0.75, center: [0, m.lengthMm / 2, m.depthMm / 2] });
      if (cam === 'back') preview.setView({ az: 0, el: -1.5, zoom: 0.75, center: [0, m.lengthMm / 2, m.depthMm / 2] });
      if (cam === 'pocket') preview.setView({ az: -2.6, el: 0.6, zoom: 2.2, center: [0, m.L - m.pocket.lengthMm / 2, m.depthMm * 0.55] });
    });
  });

  // ---- start
  applyStyle(styleEl.value, true);
  preview = window.Preview3D.create($('preview'), $('preview-fallback'));
  rebuild();
  render(false);
})();
