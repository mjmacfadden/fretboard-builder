# Fretboard Builder

A tiny web app that generates **3D-printable fretboards for cigar box guitars** —
with the frets and nut printed right into the board, and the board attached to the
wooden neck with screws instead of glue.

## Why

Metal strings wear PLA down. Glued-on fretboards make that a neck problem; a
screwed-on fretboard makes it a two-minute swap. Print a spare, keep it in the
case, and a worn board becomes a fresh fret job for a few cents of filament.

## How it works

- The board is tapered (narrower at the nut, wider at the last fret) with
  **raised frets** printed in place, positioned with the standard
  equal-temperament formula: `distance = scale × (1 − 2^(−n/12))`. Each fret
  has a **rounded crown** (a half-ellipse profile, like real fret wire), so
  strings roll over it instead of catching a sharp rectangular edge. The
  fret **ends are rounded over** too, like filed fret ends on a real guitar.
- The **nut** is printed in place too, sitting on the headstock side of
  the scale's zero point, so fret distances are measured from the face
  the strings actually leave from. Each slot is sized for its string
  (width = gauge + a hair of clearance), and its floor is set by action,
  not by depth: the string's underside sits a target height above the
  first fret's crown (0.30 mm at the treble side, ramping up to 0.50 mm
  at the bass side — adjustable under *Advanced*). Each floor also
  slopes down toward the headstock from its high point at the nut's
  fret-side face, so the string's break point is exactly at the face.
  Gauges assumed: 3-string **GDg**
  (.042/.032/.024), 4-string **GDgB** (adds a .017), 6-string standard
  **EADGBE** (.046–.010). A **Left-handed** option under *Advanced* mirrors
  the slot order. The nut's left and right ends are rounded over (the
  long front/back edges stay square), so it won't catch or cut a hand
  sliding up the neck.
- **Screw holes sit at the traditional fret-marker positions** (3, 5, 7, 9, 12,
  15, 19, 21, 24) — countersunk for **#6 flat-head wood screws** (4.2 mm
  clearance, 8.2 mm head, 82° countersink), so the screw heads double as your
  fret markers. An extra hole at the nut end is on by default; one at the
  tail end is optional. The fret 17
  hole is off by default (a checkbox brings it back) — the board is plenty
  held down without it.
- If a marker position is too tight for a screw head (high frets on short
  scales), that hole is skipped and the app tells you.
- Choose strings (2–6), frets (12–24), scale length, nut and heel width, and
  fine-tune thickness, fret height and tail length under *Advanced*.
- A full-size board is ~433 mm long at the default 23.5″ CBG scale — longer
  than most print beds — so by
  default the board is **split into two printable pieces just past the fret 7
  ridge** (the ridge hides the seam; both pieces screw to the same neck,
  which registers them). You get one STL download per piece, with each
  piece's length shown so you can check it against your bed. Each part's
  STL is exported in its own local coordinates (starting at its own
  origin), so both parts can go on one slicer plate together. Split point
  options: after fret 5, 7, 9 or 12, three-piece splits (after frets
  5 & 12 or 7 & 14), or **Auto** — give it your print-bed length and it
  picks the fewest seams, on fret lines, that make every piece fit.
  Under *Advanced*, **alignment pins** add a pin-and-socket key
  (0.15 mm clearance) at each seam so the pieces register to each other
  when glued.
- **Fret modes** (next to the Frets slider): Chromatic (every fret),
  Diatonic (major scale only), Pentatonic (minor pentatonic), and
  Pentatonic Plus — Del Puckett's layout, which his site defines as the
  blues scale: the minor pentatonic plus the ♭5 blue note — the
  dulcimer-style layouts where every fret is in key. Screw markers stay at
  the standard positions in every mode.
- The **tail corners are rounded to a ¼″ radius** by default (an option
  under *Advanced*), so the tail drops into a routed neck pocket — router
  bits don't cut square corners.
- The two **long top edges are rounded over** — 1 mm radius by default
  (*Advanced* → Top edge round-over: off, 0.5–2 mm), so the printed board
  isn't sharp under the hand. The bottom face and its edges stay sharp and
  flat so the board sits flush on the neck, and the end/seam faces stay
  flat. Frets and the nut are shortened by the same radius at each end,
  so they finish on the flat top instead of hanging over the curve.
- **Headstock extension** (*Advanced*, off by default): a classic electric-style
  tongue past the nut — ¼″ of flat at full thickness, then a 45° taper
  down the full thickness to the tip (about 0.45″ total reach).
- **Fretboard radius** (*Advanced*, off/flat by default): the traditional
  radii — 16″, 12″, 9.5″ (modern) and 7.25″ (vintage). The crown
  is at the centerline, the bottom stays flat, and the frets, nut slots
  and extension all follow the curve. Downloads get an `_r12`-style
  suffix so radiused parts can't be confused with flat ones.
- **Presets** (top of the form): *T-Style* (25.5″ scale, 22 frets, 1.650″
  nut, 2.2″ at the heel, .046″-tall frets) and *LP-Style* (24.75″ scale,
  22 frets, 1.695″ nut, 2.26″ at the end of the board, .045″-tall frets)
  fill in a standard 6-string electric layout from commonly published
  specs, with the nut slots set for .010″ over fret 1 on the treble
  string. *Custom* (the default) changes nothing. Editing any of those
  fields afterwards switches the menu back to Custom. Presets keep the
  board flat and leave split, screw, tail and edge options alone.
- On a **3-string nut** the slots use fixed spacing — center slot on the
  centerline, the other two ½″ away on each side.

## Run it

Just open `index.html` (fretboards) or `body-builder.html` (bodies) in a
browser — no build step, no server, no internet.
Everything (including the 3D preview) runs locally in plain JavaScript.

## Printing notes

- Print **flat-side down**, no supports. 0.2 mm layers are fine; 0.12 mm makes
  the fret tops smoother — and it's the practical choice for a radiused
  board, where the curve steps visibly at 0.2 mm.
- Two-piece boards: butt the seam faces together on the neck and let the
  screws register the joint — the seam sits right at the split fret's ridge,
  so it's nearly invisible. A drop of CA glue on the seam faces is optional.
- 3+ walls and 40%+ infill keep the screw holes strong. PLA works; PETG lasts
  longer under string wear.
- Drill pilot holes in the neck (1/16″ for #6 in hardwood, 3/32″ in softwood)
  and use **#6 × 3/4″ flat-head wood screws** — snug, not gorilla-tight, or
  you'll crack the print.
- String slots in the printed nut are starter slots; a few strokes with a nut
  file or folded sandpaper dials in the action.

## Files

| File | What it does |
| --- | --- |
| `index.html` / `styles.css` | The page |
| `app.js` | Controls, dependency-free canvas 3D preview, download |
| `geometry.js` | All the fretboard math and mesh generation (pure JS — runs in Node too) |
| `stl.js` | Binary STL writer |
| `vendor/earcut.min.js` | Earcut triangulation (ISC license, © Mapbox) |
| `test.js` | Headless geometry tests: `node test.js` (also runs `body-test.js`) |
| `body-builder.html` / `body-app.js` | The body builder page and its controls |
| `body-geometry.js` | One-piece body: outline, rim + floor, glue shelf, neck block and pocket, access panel, top/cover outlines (pure JS — runs in Node too) |
| `jack.js` | The jack holder maths: the bayonet seat, the detent bump, the lock and release numbers, the layer-by-layer seat shape (pure JS) |
| `soundboard.js` | The laser-cut soundboard: sound holes, pickup cutouts, clearance checks, kerf / press-fit offsets, SVG / DXF / PDF export (pure JS) |
| `body-test.js` | Body builder tests: `node body-test.js` |
| `preview.js` | The canvas 3D preview, packaged for the body page |
| `vendor/clipper.js` | Clipper polygon booleans / offsets (Boost license, © Angus Johnson) |

## Body Builder (`body-builder.html`)

A second page for a **one-piece guitar body** for small 3- and 4-string
guitars. Open `body-builder.html` (or use the link at the top of the
fretboard page) — same panels, preview, downloads and offline behaviour as
the fretboard builder.

- **One printed part**: a perimeter rim (wall, 3 mm by default, 2 mm
  minimum) and a solid back floor (3 mm), printed **floor down on the bed
  with the open side up**. No halves, slots, lips, bolts or separate blocks.
- **Glue shelf for the top**: a shelf runs round the inside of the rim, its
  glue surface *ply thickness + allowance* below the rim edge (5.2 + 0.25 =
  5.45 mm by default: ¼″ home-center underlayment is about 5–5.2 mm, so measure yours; ⅛″ ply is 3.175 mm), so the plywood top drops into the rim, sits on the
  shelf and ends up flush (0.25 mm below the edge; set the allowance to 0
  for dead flush). The shelf reaches **7 mm** in from the wall (6.7 mm of
  glue surface after the 0.3 mm top fit), has a 1.6 mm straight edge, and
  its underside is a **45° taper** back to the wall (0.4 mm staircase
  steps), so it prints without supports.
- **Integral neck block, solid**: the pocket outline grown by **8 mm** all
  round (sides and inner end, rounded outer corners: 54.4 × 77.8 mm on the
  default pocket), from the back floor up to the shelf, so the top is glued
  to it too, and solid under the pocket floor. Nothing runs tailward past
  it, no gussets. The model is solid on purpose: **the slicer does the
  infill** — set **4+ walls and 30–40% gyroid** in the neck block area
  (a modifier over the block) and normal infill elsewhere. Where the rim
  comes within 4 mm of the block, or cuts into it (the T-Style treble
  side), that side is filled solid out to the rim.
  - optional **neck block ribs** (off by default): **one brace straight
    across the body** at mid-pocket, shaped like a ladder brace that the
    neck pocket interrupts. Its arc is worked out over the full inside
    width (7 mm wide, 12 mm tall on the centreline, falling along the same
    parabola to 4.5 mm at each rim, rounded crown); the block is solid
    through the middle, so each half meets the block at the height the
    full arc has there (about 11.4 mm on the parlor). It stays under the
    shelf and clear of the screw-on top tabs, and stops short of the
    access ring if that is in the way.
  - Plastic, with the defaults (braces on, ribs off, glued top): parlor
    694 cm³, small dreadnought style 772, round 698, cigar-box style 652,
    license plate 530, T-Style 529 cm³ (the parlor was 591 cm³ with the
    ribbed shell block).
- **Ladder braces** (on by default) across the inside of the back floor, so
  the 3 mm floor doesn't drum or flex: 3 by default, spread evenly from the
  tail to the neck block (about 22%, 41% and 61% of the length), or at the
  positions you list (% of the length from the tail). Each is **7 mm wide
  and 12 mm tall at the centre**, falling along a **parabola** to 4.5 mm
  where it meets the rim, with a **rounded (half-round) top edge**. They
  are built in 0.5 mm slabs that only ever get narrower going up, so they
  print floor-down with no supports. They stop 3 mm short of the neck block
  (and its ties) and of the access panel's ring (a brace that would cross
  the opening is split in two), and stay well under the glue shelf. Count,
  positions, width, centre and end heights are adjustable. They add about
  35–50 cm³.
- **Screw-on top** (off by default; glue is the default): a removable top
  held by coarse-thread wood / plastic (thread-forming) screws — no
  heat-set inserts. **Screw tabs** stick out from the rim under the glue
  shelf (6–10, by the size of the body, or the number you set), spaced
  evenly round the rim and kept clear of the neck block, the braces and the
  access ring. Each tab is an **11 mm boss** (10–11 mm leaves room to
  re-drill as the threads wear: #4 → #6 → #8, still 3.85 mm of plastic
  round a #8 pilot), its top flush with the glue surface, 12 mm deep, then
  a **45° underside** back into the wall (0.4 mm steps), so no supports.
  **Tabs stay inside the outer wall**: the back of each tab runs only part
  way into the rim (and follows its curve), so at least **2 mm of rim**
  (less only on a wall under 2.3 mm) is left outside every tab, even on
  tight bends such as the waist; a tab that cannot keep that is not placed
  (a warning says how many fitted). A small concave fillet joins the tab
  to the rim's inside face. Earlier versions let the back corners of a tab
  come within 0.3–1.2 mm of the outside on tight curves (a thin skin that a
  slicer can show as a vertical ridge). If a rare outline leaves a seam in
  the mesh, the tabs slide a fraction of a mm and it is rebuilt.
  Default screw **#4 × ½″ pan head**. The screw-size setting changes the
  pilot hole and the marks on the top panel:

  | Screw | Pilot in the tab | Clearance in the top | Pan head Ø | Flat head Ø |
  |---|---|---|---|---|
  | #4 | 2.3 mm | 3.2 mm | 5.6 mm | 5.7 mm |
  | #6 | 2.8 mm | 3.8 mm | 6.9 mm | 7.1 mm |
  | #8 | 3.3 mm | 4.5 mm | 8.2 mm | 8.4 mm |

  The top-panel SVG / DXF then has the clearance holes as cuts and the head
  circles (or countersinks, with flat heads) as engrave marks.
- **Neck pocket**: **2.75″ long × 1.5″ wide** (+0.15 mm fit each side),
  inner corners **¼″ (6.35 mm) radius by default, or square (90°)** (the
  *Neck pocket corners* setting, on every body style), floor **0.9″
  below the top surface of the top**, open
  through the neck end. It is **never scaled**, whatever the outline.
  **T-Style: open on the cutaway (treble) side**, like a bolt-on electric's
  pocket: the 2.75″ pocket is walled on three sides for its inner
  **24.5 mm (0.97″)**, and from there to the neck end (**45.3 mm, 1.78″**)
  the cutaway side is open, exactly where the T-Style outline leaves the
  pocket wall (x = 836.65 in the notch drawing). The pocket floor, the
  solid neck block behind it, the four neck screw bosses and the back-plate
  holes are unchanged; the corner option applies to the two closed inner
  corners; the neck brace, screw tabs and the soundboard notch follow the
  open side (the soundboard notch opens into the cutaway edge, the bass
  side keeps its wall). The other styles keep their closed pockets.
  (His drawn notch is 3.01″ × 1.505″; the 2.75″ spec is kept, so the inner
  end is 6.6 mm closer to the neck end than his drawing's.)
  The corner choice runs through everything built round the pocket: the
  solid neck block (round pocket: pocket radius + 8 mm; square pocket: a
  square-cornered block 8 mm out, both print support-free), the neck brace
  interruption, the screw-tab rim checks and the **soundboard neck notch**
  (kerf and *Neck fit* still apply; the laser simulation still lands on
  38.1 mm + neck fit). A laser can't cut a true sharp inside corner: the
  beam's kerf leaves a small radius in a square notch, so the soundboard
  corner will be slightly rounded, and the neck's own square corners need
  a small relief or a file.
- **Neck screws**: four **#10** (default) or **#8** wood screws up through the back floor and the
  block. The *Neck screw size* setting sets the clearance hole: **5.2 mm for #10** (shank 4.83 mm) and
  4.6 mm for #8 (shank 4.17 mm); type a hole size to override it (the size then shows *custom*).
  Counterbored wells are sized to the screw head, not a washer: **10.5 mm for #10** (9.5 mm pan head + 1 mm)
  and **9.4 mm for #8** (8.4 mm + 1 mm), and only **head height + 1 mm** deep from the back face
  (**4.5 mm for #10**, 3.5 mm head; **4.2 mm for #8**, 3.2 mm head); type a well diameter or depth to override it (0 = auto).
  either through a back plate on the back face (screw = plate +
  floor and block under the pocket + 19 mm bite) or from counterbored wells
  for the screw heads (the solid block above the well roof + bite, no washer). Lengths are
  rounded up to ¼″: parlor 3¼″ (plate) or 3″ (wells), T-Style 2″ (plate) or 1¾″ (wells).
- **Optional back access panel**: a rounded opening (75 × 110 mm by
  default, centred a third of the way up from the tail) with a 4 mm deep
  recess whose seat is a **45° bevel** (a countersink, printed as a
  staircase — no flat ledge over air) and a raised ring inside the body.
  The printed cover plate has the matching bevel, sits flush with the back
  and prints outer face down; four small screws (#2 / M2.5) go through it
  into the ring. Turn it off and the back is solid.
- **License plate** style (fits a real 12 x 6 in plate): **a real US plate
  is the top**. The style is sized from its opening, not its outside: the
  length / width / corner fields are the plate's (**12″ × 6″, ¼″ corners**,
  304.8 × 152.4 mm), the top opening (the rim's inside face, where the plate
  drops onto the shelf) is the plate plus **0.5 mm all round: 305.8 × 153.4
  mm with 6.85 mm corners**, and the outside grows by the wall: **311.8 ×
  159.4 mm** (9.85 mm corners) at the 3 mm wall, 2.5″ deep. That fits the
  H2C right-nozzle bed (318 × 303 mm usable) at **100 %, never scaled**. The
  default top is the plate itself, **1.0 mm** (0.040″ aluminium, the common
  plate stock; a thinner 0.032″ / 0.8 mm plate just sits 0.2 mm lower, never
  proud), so the shelf drops 1.25 mm; every other style keeps 5.2 mm. The
  plate covers the top of the neck pocket: cut a 1.5″ (38.1 mm) wide, about
  66 mm deep notch into its neck end (the soundboard export is the template).
  The neck goes on a short end and the 12″ axis is the body length. Inside it
  is 153.4 mm wide; the 54.4 mm solid neck block leaves 49.5 mm each side. With the
  access panel on, its 93 mm ring leaves only 30.2 mm each side, too
  little for a ladder brace (about 33 mm), so the braces over the ring
  (22% and 41%) are left out and a **Fit check** warning lists the options:
  an opening no wider than 69 mm, brace positions outside 10–56% of the
  length, moving the opening, or no access panel.
  - **Plate screws** (screw-on top on): *Standard US plate pattern: 7 in x
    4.75 in, 1/4 in screws.* Exactly four tabs, no generic ones, with their
    holes on the plate's own pattern centred on the opening (x = ±60.325,
    y = middle ±88.9 mm). Each is a **20 mm boss** (the generic #4/#6/#8 tabs
    and sizes stay for every other style). Default: **1/4-14 self-tapping
    plate screws** straight into a **5.2 mm pilot** (70 % of the thread depth
    engaged, the usual 60–75 % for PLA / PETG; 7.4 mm of plastic round it), at
    least 12.7 mm (2 × D) of thread in the tab: 5/8″ screws through the 1 mm
    plate, 17 mm pilot. Option: **M6 heat-set inserts** (8.0 mm hole, 12.7 mm
    insert, 16 mm deep) with M6 screws, for a plate that comes off often.
    The tail tabs hang over the first ladder brace with about 3 mm to spare;
    the neck tabs are 23 mm clear of the neck block. The soundboard export
    cuts 6.5 mm holes on the same pattern (and leaves out the engraved plate
    slots, which would only repeat them).
- **Styles**: parlor, small dreadnought style, round, cigar-box style, license plate and the
  **T-Style** single cutaway. Each style fills in its dimensions, which stay
  editable; the menu keeps the chosen style (an edited one downloads as
  `body-<style>-edited-…`). A saved setting with a style no longer offered
  (such as the old *Custom*) loads as the default parlor style. The T-Style is a faithful uniform
  copy of `t-style-body-outline.svg` (**12.9″ = 327.66 mm long** and 10.52″ wide
  at 100%, aspect ratio kept), with the neck pocket (2.75″ × 1.5″, **true
  size, never scaled**) at the position of the marker rectangle in the
  drawing: flush with the neck end, centred on the notch's centre line, open on the
  cutaway side; the only addition to his outline is a 3 mm wall beside the pocket on the
  bass side. By default the outline is scaled uniformly to fit the print bed
  (see *Bed fit*): **97.05 %, 318.0 × 259.3 mm** on the default H2C bed (right nozzle). Depth and all sizes stay
  adjustable; left-handed mirrors the cutaway.
- **Bed fit**: the print bed is a setting: **Bambu H2C, right nozzle, 305 × 320 mm** by default
  (from Bambu Lab's H2C spec page: one nozzle prints 305 × 320 × 325 mm on the right and 325 × 320 × 320 mm
  on the left; both nozzles share 300 × 320 mm; 330 × 320 mm is the full width of both).
  The *Printer / print bed* list has a choice for each nozzle (right, left, both), the older 12.9″ square, or any custom size.
  The whole body must fit the bed less a **2 mm total margin** (1 mm a side, no brim; per bed preset, editable, 5 mm for the 12.9″ square) (usable 303 × 318 mm on the right nozzle); the body's
  long side lies along the bed's long side, the 320 mm (front-to-back, Y) axis, which gives the largest scale
  (97.05 %; length along the 305 mm side would give only 92.5 %). The app says so next to the bed size. *Outline size* is an explicit setting: **Fit the bed** (default: only
  shrinks the outline as far as needed, uniformly), **100 %** (the drawing's own size; T-Style 12.9″ needs
  332.7 × 272.2 mm with the margin, so on the H2C it warns with the real numbers and the options) or a
  custom %. A style that is too big is **not split**: only the outline is scaled; the pocket, wall, floor,
  shelf and screw holes stay true size. On the default bed the T-Style lands at **12.52″ × 10.21″
  (318.0 × 259.3 mm, 97.05 %)** (left nozzle: 323 × 263.4 mm, 98.58 %); the small dreadnought style (12.75″) comes down to 12.52″ (98.2 %); the parlor (12.5″) fits unscaled.
- **Soundboard tab**: the preview has **Body** and **Soundboard** tabs. The
  soundboard is the laser-cut plywood top (5.2 mm by default) that presses into the opening
  above the shelf, drawn in 2D for the chosen body, with the neck pocket
  notch, the top screw holes (screw-on top), the sound hole and pickups.
  - **Sound holes**: none, round, starburst cluster, small ports, filigree
    rosette, graduated holes, **Slim F-hole**, **Lightning bolt** and
    **Perforated gradient**. A saved setting that names a style no longer
    offered loads with the default round hole. Size, position, count,
    spacing and angle are adjustable (blank = automatic for the body).
  - **Slim F-hole / Lightning bolt**: the two outlines from the T-Style
    drawing, imported path for path (the F-hole: round ends, a bowl and a slit, about 114 × 36 mm;
    the bolt: a long zig-zag with sharp corners, about 167 × 36 mm; a test checks each option's area and
    proportions against its path, so the two cannot be swapped again) (area within 0.4 %, edges within 0.06 mm
    of the drawing). By default they sit as drawn (T-Style 12.9″ drawing,
    position and size scaled with the outline, so 97.05 % on the default bed; a left-handed T-Style mirrors them). *Size* =
    the shape's length, *Across* / *Along* its centre, *Angle* turns it,
    *Mirror* flips it. Kerf-compensated like every hole; margins as for all
    holes (shelf + 3 mm off the rim, 3 mm off the neck block / notch /
    screws); with the position blank they slide into place, with a typed
    position that collides the soundboard tab warns.
  - **Perforated gradient**: halftone patches of round holes, largest in
    the middle of a patch and shrinking to its edge, on the upper bouts
    (above the waist). Defaults for ⅛″ ply (a thicker top gets a minimum hole of a third and a web of half its thickness, 1.7 / 2.6 mm at 5.2 mm, and the grid opens up to keep the biggest hole): **staggered (hex) grid every
    6.2 mm, holes 4.2 mm at most down to 1.2 mm, none under 1.0 mm
    (laser-safe minimum), at least 1.6 mm of wood between holes, the patch
    2 mm inside the glue land, linear falloff**, both upper bouts. Settings:
    *Grid* (hex / square), *Spacing* (pitch), *Size* (largest hole; capped
    at spacing − min web, with a note), *Smallest hole*, *Falloff* (1 =
    linear; > 1 shrinks fast from the middle, < 1 keeps holes big towards
    the edge), *Drop holes below*, *Least wood between holes*, *Patch
    margin* and *Region*: bass upper bout, treble upper bout, both, or a
    custom elliptical patch (*Across* / *Along* = its centre, *Patch width*
    / *Patch length*). The patch is the glue land (the opening less the shelf
    and 3 mm) less the neck block / notch, the screw heads and any pickup
    cut-outs, inset by the margin, so holes never touch those; other sound
    holes are just not selected with it. The holes are kerf-compensated
    (kerf/2 smaller). Exports keep a patch light: each hole is a true circle
    (SVG `<circle>`, DXF `CIRCLE`, four Bézier arcs in the PDF) in exact
    millimetres, a few hundred holes cost about 20-50 kB. A warning says when no
    holes fit or the largest hole had to be cut down. Works on every body style.
  - **Graduated holes**: a column of round holes parallel to the strings
    on the upper bout, off to one side, shrinking towards the bridge (from a
    three-hole ukulele-style top). Defaults: **3 holes, 1.3″ (33 mm) largest,
    each 0.69 × the one before (about 1.3″ / 0.9″ / 0.6″), 0.56 × the
    largest between the edges (18.5 mm), bass side**, the largest centred
    about 2.2″ from the neck end of the body and a quarter of the body width
    off the centreline. Adjustable: *Count* (1–8), *Size* (largest diameter),
    *Shrink ratio* (0.3–1), *Spacing* (gap between the edges), *Across* (the
    distance from the centreline; *Side* picks bass or treble), *Along* (the
    largest hole's centre, % from the tail). Inner cuts are kerf-compensated
    like every other hole (drawn kerf/2 smaller all round). With the
    position blank, the column slides along the body (then in towards the
    centreline, then down to 70 % in size) until every hole keeps the glue
    shelf + 3 mm off the rim and 3 mm off the neck block, the notch and the
    screw heads; automatic pickups then keep clear of it. If nothing fits
    (or a position you typed collides) the soundboard tab shows a warning
    with the collisions. Works on every body style, T-Style included.
  - **Pickup cutouts**: 1–3 side by side, with position, spacing and
    slant. Presets (cutout length across the strings × width, corner
    radius; the depth a typical pickup of the kind needs below the top):

    | Preset | Cutout | Corners | Needs depth |
    |---|---|---|---|
    | Single-coil style | 85 × 19 mm | 6 mm | about 18 mm |
    | Humbucker style | 71 × 39 mm | 3 mm | about 20 mm |
    | Mini-humbucker / lipstick style | 68 × 28 mm | 5 mm | about 16 mm |
    | Custom rectangle | your size | your radius | — |

    Optional mounting-screw holes (3 mm clearance), one past each end of
    each cutout with a full 6 mm of wood in between (real pickups' ear
    spacing varies: measure yours). Blank position = the spot nearest a
    third of the length that keeps clear of the sound hole, the glue
    shelf, the neck block, the top screws and (if it can) the ladder
    braces. The readout gives the cavity depth (top surface to back floor;
    e.g. 79.3 mm parlor, 60.3 mm license plate, 43.7 mm T-Style) and warns
    when a pickup sits over a ladder brace (12 mm less there).
  - **Checks**: holes and pickups stay the glue shelf + 3 mm (10 mm) in
    from the rim, 3 mm off the neck block and the screw heads, and at
    least **6 mm** (about twice the ply) apart; anything thinner is flagged
    as thin wood. Every default design on every body passes.
  - **Laser kerf** (default **0.18 mm**, CO₂ on ⅛″ ply) and **press fit**
    (default **+0.05 mm** per side): the outer cut runs kerf/2 + press fit
    outside the rim line, inner cuts kerf/2 inside, so the finished part is
    true to size. Cut a test strip first.
  - **Neck fit** (default **0**, per side): the neck notch is drawn kerf/2
    narrower on each side and comes out at the neck's own width, **1.5″ =
    38.1 mm** by default (the pocket width setting without the plastic
    pocket's 0.15 mm/side drop-in clearance). Negative = snugger
    (interference), positive = looser. Up to the previous commit the notch
    used the plastic pocket outline, so it cut 38.4 mm.
  - **Exports**, all 1:1 in millimetres: SVG (width/height in mm and a
    matching mm viewBox, Inkscape layers), DXF (R12, $INSUNITS = mm) and
    PDF. Layers / colours: outer cut red, inner cuts blue, engrave black,
    and a **100 mm calibration square** with the size label on its own
    magenta layer (turn it off before cutting). The License plate can add
    the four **plate bolt slots** as engrave marks (off by default): the
    standard 7″ × 4¾″ pattern, ½″ × 0.28″ slots (with the screw-on top the
    holes themselves are cut there instead).
- **Tailpiece** (off by default on every style): a 2.25 in (57.15 mm)
  section of the tail wall, printed as part of the body, that rises
  1/4 in (6.35 mm) above the soundboard lip, with a 12 mm cosine blend
  into the rim on each side. The outside follows the sidewall; a 7 mm
  pad on the inside gives the holes and the strap-button pilot enough
  meat, and the soundboard (and its laser export) gets a matching small
  notch at the tail edge, with 0.5 mm clearance. Strings go straight
  through plain round 3.175 mm (⅛″) holes — the size from a working
  printed tailpiece plate — sitting 1 mm above the soundboard, on the
  fretboard nut's spacing (a 1.5″ neck: ½″ either side of the centre
  on 3 strings, the default; 4 strings use even spacing across the same
  nut margins). A 3.81 mm strap-button pilot in the tail wall, on the
  centreline and below the soundboard, uses the inner pad (no boss on
  the outside). The top of each hole is a short bridge when printed
  floor-down.

- **Downloads**: the body STL (already in print orientation), the cover
  plate STL (when the access panel is on), the soundboard (SVG / DXF /
  PDF, above) and the cover outline (with its screw holes) as 1:1 SVG or
  DXF.

- **Jack holder tab** (off by default on every style): a ¼″ mono jack
  seat in the side wall, and a separate printed **cup** that holds the jack.
  - *The cup* (STL download in the tab): a 26 × 2 mm flange, a 21.5 mm × 8.5 mm barrel,
    a 9.7 mm hole and a 13 mm across-flats × 3 mm hex pocket for the jack's nut.
    Nothing else holds the jack, and it has no thread: the cup locks with a **quarter-turn bayonet**
    (two lugs 180° apart, 45° undersides so it pulls tight, a 45° countersink on the lip to match)
    plus a small **detent bump** (0.65 mm by default, about 0.25 mm of real squeeze after print tolerance) that the lug has to climb
    over. Turn it a quarter turn clockwise to lock; it clicks. A firm quarter-turn by hand unlocks it;
    a pull on the cable alone does not (the lug sits behind the bump and the 45° face
    pulls it in, not out). Numbers on the tab: install about 18 N at the rim, release about 29 N,
    pull-out about 170 N (limited by the wedge on the lug faces; shear is about 660 N).
    These are estimates for printed PETG (E 2000 MPa, shear 15 MPa, friction 0.3). Print one and check it.
  - *The body*: a flat that the flange seats on (it handles the curve of a parlor side),
    the hole, the bayonet grooves, and a **reinforcing boss** inside the wall (about 32 mm
    wide × 9 mm deep, tied into the floor and the shelf; 3.5 mm of plastic beside and behind the grooves,
    lip 2.2–3.8 mm). The ladder brace stops at the boss and keeps clear of the screw tabs, the ribs and the
    back panel. The **Body tab** shows the boss and the hole when the toggle is on. Position (% from the tail, 0 = the widest point of that side), side, and height are
    adjustable. The default on the T-Style is the lower bout, treble side, widest point (about
    78 mm from the tail, hole centre 19.5 mm up).
  - *Support-free*: the body and the cup both print without supports (the seat is built layer by layer so every roof overhangs
    less than a 0.4 mm step; the detent is rasterised the same way). Where the flat would stand more than 4 mm proud
    of the side it says so; where the side is too curved (over 8 mm), or the boss hits the neck block or the back opening,
    the holder is left out with the reason. On rare grazing meshes the holder is slid
    along the side by up to 0.6 mm to keep the mesh closed (reported as `nudgedMm`).
  - *Not built*: the printed-thread mode (the bayonet does the job; skipped on purpose).
  - *Known cosmetics / limits*: a small notch at the apex of the bore roof, a 13 mm flat-seat bridge for the nut pocket
    (choose the cone option to remove it), and the force numbers above are estimates.

Print in PETG (or ASA), 0.2 mm layers, 7 perimeters (the rim and shelf
print fully solid), 6 top and bottom layers and normal infill (15–25%), with
a modifier over the solid neck block for 4+ walls and 30–40% gyroid. With screw wells on, the flat round roof of
each well is a short bridge — the only one. Glue the top to the shelf and
the neck block, weighted flat.

`node body-test.js` (also run by `node test.js`; Body V = the open T-Style pocket, Body W = Perforated gradient) checks every style with
the access panel on and off and both screw modes, the ribs / braces /
screw-on-top combinations (all of them for every style with
`BODY_FULL=1`), the brace profile and keep-outs, the screw tabs and sizes: one watertight body on
the bed (one shell, no inner cells), the pocket size / corner radius / floor
depth, the solid neck block, the shelf drop, width and
45° taper, a slab-by-slab overhang audit (nothing more than one 0.4 mm step
past the layer below, except the well roofs), the screw maths, the access
recess and cover fit, bed scaling, the SVG / DXF output, and random shapes.

## Possible next steps

- Side-dot markers, a zero-fret option, scarf/angle compensation
- Bridge-side string spacing control, 12th-fret double screws
- Export a drilling template for the neck pilot holes
