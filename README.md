# Starhopper

**The universe, as code.** A real-time flight through the universe as we have actually mapped it, in your browser: from low Earth orbit, out past the planets, through 2.5 million real stars, past the galaxies of the cosmic web, to the edge of the observable universe.

### ▶ [Fly it now: starhopper.julienb.au](https://starhopper.julienb.au/)

Needs a browser with WebGPU (current Chrome, Edge or Safari). Nothing to install. [Latest release notes](https://github.com/julienbonastre/starhopper/releases/latest).

![Low Earth orbit, where the flight begins](docs/start_view.jpg)

| | |
|---|---|
| ![The Milky Way from above](docs/pose_5.jpg) | ![Approaching Andromeda](docs/pose_6.jpg) |

Rendered with WebGPU and no engine. Everything on screen is either a public catalogue or a documented procedural model, and one key (`P`) hides everything that is not measured. The brief it was built from is in [`prompt.txt`](prompt.txt).

## Contents

- [What you can do](#what-you-can-do)
- [Controls](#controls)
- [What is real and what is filled in](#what-is-real-and-what-is-filled-in)
- [Known limits](#known-limits)
- [Performance and size](#performance-and-size)
- [Running it yourself](#running-it-yourself)
- [Credits and licence](#credits-and-licence)

## What you can do

- **Fly anywhere**, at any scale: the speed follows how close things are, so the same throttle takes you round the Moon or across a galaxy cluster.
- **Search and fly to** any named star, planet, nebula, cluster or galaxy, and 6,063 planets of other stars.
- **Run the clock**: watch the planets and the Moon go round, from real time up to a century a second, forwards or backwards.
- **Open an info card** on anything you target: what the catalogue says, plus a short summary and picture from Wikipedia.
- **Visit other planetary systems**: each known planet as a plain sphere of its measured size on its measured orbit.
- **Fly to the edge**: 45 billion light years out, to the cosmic microwave background, with the panel telling you how far back in time you are looking.
- **Hide the filled-in parts** with `P` and see only what has been measured.

## Controls

### Keyboard and mouse

| Keys | What they do |
|---|---|
| `W` `A` `S` `D` | fly forward, left, back, right |
| `R` / `F`, `Q` / `E` | up / down, roll |
| drag the mouse | look around |
| scroll (two fingers on a trackpad) | the throttle, shown on a gauge at the right edge. It stays where you leave it: forward above the middle, back below. |
| `Space` | stop |
| `+` `-`, `Shift`, `Ctrl` | how fast `W` and `S` go (`Shift` ten times faster, `Ctrl` ten times slower) |
| click, double click | target what you click; double click flies there |
| `G` | fly to the target |
| `O` | lock on to the target: keep facing it and hold the range, so sliding sideways orbits it |
| `I` | info card for the target |
| `1` to `8` | the fixed viewpoints |
| `0` or `Home` | fly home to the Earth |
| `,` `.` | clock slower / faster in small steps (with `Shift`: a whole unit at a time) |
| `T`, `/` | pause the clock, return it to now |
| `L` `N` `X` | constellation figures, names, stars with known planets |
| `P` | hide all procedural fill: measured data only |
| `V` | speed streaks on or off |
| `M`, `H`, `Tab` | sound, frame statistics, hide the panel |
| `Esc` | menu (and `Esc` again to resume) |

The pointer stays free for the clock, the target bar and the info card. The menu's Capture mouse option gives the mouse to the view until `Esc`, as a first-person game does.

### Phone or tablet

- **Look**: drag the sky.
- **Throttle**: the strip on the right edge. Push up to fly forward, faster the further you push; pull down to back away; let go to stop. The top third is an overdrive for crossing a galaxy in seconds. The Hold button below it keeps your speed.
- **Slide**: the ring at the bottom left moves you sideways and up or down without turning. With a finger steering as well, you can circle something while facing it.
- **Two fingers**: spread or pinch to fly, twist to roll.
- **Target**: tap something. A bar at the bottom names it and offers Fly there, Lock and the info card; a ring stays on it, and an arrow at the edge of the screen points back to it when it is out of view. Double tap flies there at once; long press opens a go-to menu.
- **During a fly-to** the throttle strip sets the pace.

### The menu

Search (matches as you type, forgiving a typo; among equally close matches the Sun's planets come first, then named stars and famous galaxies and nebulae; Enter or the keyboard's Search key picks the top match, after which the box is cleared and the menu closes; the X clears it, a tap elsewhere or `Esc` puts the list away), the viewpoints, named save points kept in your browser, the detail level, sound sliders, the toggles above, and the data credits.

**Share this view** (in the menu) builds a link that reopens the same place: `https://starhopper.julienb.au/#v1.<code>`. The code is the camera position (three 64-bit floats, as saved views keep them, so it is exact from low orbit to a gigaparsec), the look direction, the simulation date and clock rate (or paused), the Constellations, Names, Procedural fill, Exoplanet hosts and Speed streaks toggles, and the target's name if there is one, packed into about 70 characters (up to 90 with a target). Nothing is stored on a server. A phone's share sheet gets the link and a screenshot of the view with the site address stamped in a corner; elsewhere the link is copied and the image offered as a download. Sound, mouse capture and quality are your own settings and are not in a link; toggles from a link apply to that visit only. A link that does not decode is ignored. The leading `v1` lets the format change later.

Sound is on by default: a drone and wind that follow your speed, under music composed as it plays. It is synthesised in the browser; nothing is downloaded. The volume slider starts at half and is perceptual (each halving is about -9 dB); halfway the mix measures about -23 LUFS with peaks near -12 dBFS, and full volume peaks near -3 dBFS. The reverberation is a 2.5 s convolution, kept short to spare a phone's audio thread. If the sound clicks, `SH.audioStats()` in the console (or the `H` panel's last line) reports sample rate, latencies, parameter writes per second and any underruns; `SH.audioTest()` renders the mix offline and measures loudness and clicks.

## What is real and what is filled in

### Measured, from catalogues pinned by checksum

| What | Source |
|---|---|
| **Stars** | AT-HYG 4.0: 2.53 million stars with distances (Hipparcos, Tycho-2, Gaia), magnitudes and colours |
| **Constellations and star names** | Stellarium's modern sky culture. The figures join the stars' real 3D positions, so they distort as you leave the Sun. |
| **Sun, planets and Moon** | JPL's approximate Keplerian elements and the Astronomical Almanac's low-precision series for the Moon, at true size and distance. They move with the clock and turn at their true rates. |
| **Surfaces** | Earth: NASA Blue Marble Next Generation, and for the city lights on its night side NASA's Black Marble (Earth at Night 2016, from Suomi NPP). Moon and planets: Solar System Scope's maps (CC BY 4.0), assembled from NASA mission imagery, each turned the way the IAU's rotation model says it faces today. Venus shows its cloud tops, an artist's map. |
| **Nebulae and clusters** | OpenNGC, with distances from Harris (globulars), Hunt & Reffert (Gaia clusters), Gaia-based planetary nebula and supernova remnant catalogues, molecular cloud distances and SIMBAD |
| **Galaxies** | GLADE 2.3 as points out to 870 million light years; 10,900 OpenNGC and Local Volume galaxies with size, tilt and type, with distances from the Updated Nearby Galaxy Catalog and Cosmicflows-3 where they exist |
| **Planets of other stars** | NASA Exoplanet Archive: 4,520 host stars and their 6,063 planets, with period, distance from the star, size, mass, year announced and method of discovery |
| **Black holes** | The 26 confirmed dormant black holes of ESA's Gaia DR4 (table `bh_two_body_orbit`, released 2026-12-02; credit ESA/Gaia/DPAC, CC BY-SA 3.0 IGO: place, mass, companion, orbit) and four famous ones from their papers: Sagittarius A*, Cygnus X-1, V404 Cygni, A0620-00. The 100 Gaia candidates and the 11 microlensing candidates are not included. |
| **Cosmic microwave background** | NASA's WMAP nine-year temperature map (false colour), from the LAMBDA archive. It is the wall at the edge of the map. |
| **Quasars** | SDSS DR16Q (Lyke et al. 2020, via VizieR VII/289, public domain): 750,404 quasars with a spectroscopic redshift, each placed at the comoving distance of its redshift (Planck 2018) in its measured direction, out to about 9 billion parsecs, with the catalogue's absolute magnitude (M_i) in half magnitudes. A separate point layer, fetched (4.5 MB) only once you are some hundreds of megaparsecs out. |

Every source, with its licence and credit, is listed in the app under "Data and credits" and in the generated `data/manifest.json`.

### Procedural, and hidden by `P`

- The **shapes of galaxies** (spiral, barred, elliptical or irregular from the catalogued type, size and tilt) and of nebulae.
- The **Milky Way's diffuse light and dust**, and individual "fill" stars where the catalogue is incomplete.
- **Far stars**: the faint points in the band of the Milky Way (and of any galaxy you are inside or close to) that are not in the catalogue. The glow of the band is the light of stars too far and too many to list; a sparse sample of it is drawn as points with a place in the galaxy, so they hold still as you turn, slide past with parallax as you fly, crowd where the glow is bright and are hidden where the model's dust is in front of them. None is a catalogued star, and none is a single star: each stands for a crowd, and is far brighter than any one star at its distance would be on this exposure. They are kept faint (over dark sky none outshines a star of about magnitude 6.5 seen from the Earth), so the measured stars stay the brightest things in the sky. The lowest detail level has none: there the band is glow alone.
- **The fine structure of a galaxy seen close**: the veins and smoke of dust along the arms, the mottled star clouds, the bright blue knots and the pink ones. None of it is observed, in any galaxy, the Milky Way and Andromeda included. It is one small invented pattern, laid flat on the plane of every spiral's disc, each galaxy turning and sizing it its own way; it is let show where that galaxy's arms are (their number, how tightly they are wound, where they bend), strongest where the model already puts its dust lanes and its young stars, and it has a place in the galaxy: it holds still as you turn and slides with the disc as you fly. It is illustration in keeping with the model, not data: no vein is a real dust lane and no knot a real cluster or nebula. It moves light about and adds none (a frame's display level changes by a percent or two).
- **Galaxies beyond the survey** and behind the plane of the Milky Way: a statistical continuation of the web. They thin out with distance, since looking far is looking back, and stop at the first galaxies, 33 billion light years away. From there to the wall the map is dark.
- The **glow of the cosmic web**: the survey's galaxies as a 256-cell density grid (2.1 Mpc cells), drawn as faint light. Each galaxy is spread over its own neighbourhood: a Gaussian 0.45 times as wide as the distance to its fourth nearest galaxy, never narrower than the grid can hold and never wider than 3.2 Mpc. So the light stays on the knots and strands the galaxy points themselves trace, and a galaxy on its own is spread too thin to show. Only density above eight times the survey's mean glows, and only at a distance: nothing nearer than 33 Mpc to you, coming in fully by 163 Mpc, where a knot is a degree or two across (nearer, the galaxies are bright points and the glow would be a soft patch many degrees wide). It is a rendering of the catalogue's galaxies, nothing is added where there are none (`pipeline/web.mjs`, `web/src/web.js`).
- **Black holes**: only the place is real (and the mass, companion and orbit in the info card). A black hole gives off no light, so it is drawn as a small pale ring with a dark centre of fixed size on the screen, with a label under the Names toggle: no glow, no accretion disc, no event horizon to scale. A Gaia black hole's distance is one over its parallax, with no zero-point correction.
- **Exoplanets as spheres**: the size, orbit radius and period are measured. Where each planet is on its orbit today, the tilt of the orbits and the three flat tints are made up: nobody has seen these worlds.
- The Earth's clouds, the fine ringlets of Saturn's rings (their bands, gaps and opacity follow the real radii; the ringlets are noise), and fine grain on the Moon and rocky planets closer than their maps resolve.
- **The ice of Saturn's rings, seen from close by**: within about a kilometre of the ring plane the smooth sheet gives way to chunks of ice. What is real is what they are in bulk: almost pure water ice, from about a centimetre to about 10 m across, in a layer only 10 m to 1 km thick (the main rings are a sheet of rubble a few storeys deep, not kilometres of it); their numbers follow the same radial profile as the sheet (dense in the B ring, sparse in the C ring and the Cassini Division); and in the A and B rings they gather into streaks some tens of metres apart that trail at about 20 degrees to their orbit (self-gravity wakes, known from how starlight flickers through the rings, never photographed). Every single chunk is made up: its place, size, twelve-faced shape and tint come from a random number tied to where it is, so it is the same chunk when you come back, but nobody has a map of ring particles and none of these is one. Nothing is enlarged: the chunks drawn are 0.6 m to 10 m across at true size (from 1.2 m at Medium detail, 2.5 m at Low) in a layer 70 m thick, which is inside the measured range and thicker than most of the main rings. The finer rubble, which is most of what the rings are made of, stays in the sheet, drawn darker between the chunks and the chunks brighter by the same amount, so a patch of ring sends out the light it did as a sheet. Between the broad bands seen from afar and the chunks, the sheet carries made-up radial streaks and clumps from a few kilometres down to about a hundred metres, handed over to the chunks as they appear; where chunks have taken over, the sheet thins so the sky shows between them, and chunks deep in a dense layer are darkened when the Sun is low, as a cheap stand-in for shadows (no real shadowing is computed). One thing is knowingly false: the chunks stand still. The real ones orbit at 17 to 20 km/s, and a camera would have to orbit with them to see them at all (`web/src/rings.js`).

### Adjustments made to measured data

These move or interpret catalogue entries, on a stated assumption:

- **Galaxy clusters are drawn in along our line of sight.** Most survey distances are redshifts, which include each galaxy's own motion and stretch every cluster into a needle pointing at the Earth. The pipeline finds the clusters (3,949) and pulls their members in until each is as deep as it is wide (`pipeline/fingers.mjs`). 80,611 of 337,440 galaxies move, by 5 Mpc on average; their places on the sky do not change. A foreground or background galaxy caught in a cluster's cylinder is drawn in with it. Corrected galaxies are not flagged in the app.
- **Nebulae in other galaxies are placed in their host's disc.** The catalogue gives each only its host's distance. That depth is an assumption, not a measurement.
- **Nebula distances by association.** About 100 of the 1,198 nebulae have no measured distance of their own and take that of the cluster inside them or the nearest molecular cloud. Some are wrong (the Pencil Nebula lands at 1,962 pc; it is about 250 pc).
- **Reflection nebulae with no catalogued brightness** are drawn faint; the value is a judgement.
- **No nebula glows brighter per unit area than the Orion Nebula.** A catalogued magnitude spread over a catalogued size gave 84 nebulae a higher surface brightness than M 42, some by hundreds of times: for a cluster with nebulosity the magnitude is mostly its stars' (the Lower Sword's 2.5 is Iota Orionis), and those stars are drawn from the star catalogue already. An HII region or emission nebula may glow as brightly as M 42 and no more; a cluster with nebulosity or a plain "nebula" is capped at 0.4 of M 42's surface brightness and a reflection nebula at 0.2. The three numbers are judgements. 97 nebulae are dimmed by this, 50 of them in other galaxies (by two magnitudes, typically). The magnitude shown on the info card is still the catalogue's, so a capped nebula is drawn fainter than the card says.
- **The Orion Nebula and the Pleiades' nebulosity have recipes of their own** (a smooth blister facing the Sun with the Trapezium core, the Bar and the Fish's Mouth; thin wisps of dust beside each of nine bright stars, their light falling away from the star and gone a parsec out). Both face the Sun, so they read best from near the Sun and flatten when seen edge-on. Seen from outside, the Orion Nebula's dust is thinned in a cone toward the Sun so that its core shows; from inside it is not. Their shapes are drawn by hand, not from data.
- **The Pleiades are not a compact cluster here.** The star catalogue's distances put its nine brightest stars between 105 and 142 pc from the Sun (Taygeta nearest, Merope farthest), a string 37 pc long where the real cluster is a few parsecs deep. From the Earth they look right; from close by, each star and its patch of nebulosity stands on its own.

### The info card and Wikipedia

The card first shows what the catalogue itself says. The Wikipedia summary and picture are fetched from your browser when you open the card, credited and linked there, and not stored with the site. Opening a card therefore tells Wikipedia which object you looked up.

## Known limits

### The deep universe

- The map ends at the cosmic microwave background, 45.2 billion light years away (redshift 1089, Planck 2018 cosmology). Everything is plotted where it is now; past 330 million light years the panel also gives the redshift of where you are and how long ago the light we see from there set out.
- **Quasars and the footprint of the survey**: the only measured objects past 870 million light years are the SDSS quasars, and they are drawn as points, nothing more. Their sky coverage is the survey's: you will see wedges, stripes and an empty half of the sky where SDSS did not observe (and a gap along the Milky Way). That is real, not a bug and not the cosmic web: the edges are where the survey stopped looking, and while the quasars are drawn the panel at the top right says so ("Quasars: only the sky SDSS surveyed"). The layer says nothing about structure: the catalogue is a flux-limited sample of the brightest quasars, so it thins with distance whatever the universe does. A point's light does come from the catalogue: it goes as the square root of the flux the quasar would have at the camera, which is its luminosity (the catalogue's absolute magnitude M_i, kept in half magnitudes; the 0.2% without one are given the median) over the square of its distance from the camera. The square root is a display choice (the true range is thousands to one), and so is a faster fall past 5 billion parsecs from the camera; the redshift the light would have at the camera is not worked out. A point is a soft round blob, brighter in the middle the more light it has; a brighter one is drawn wider only once its light asks for more than the minimum size. Colour follows redshift, roughly as the survey itself saw these quasars: blue-white up to a redshift of about 2, then warmer as hydrogen along the way absorbs the blue end (the Lyman-alpha forest), through yellow-white near 3 to orange and red past 4; the order is real, the exact steps are a display choice. Quasars farther than the survey's reach are not missing in the universe, only unseen by SDSS. The layer is revealed by showing a growing subset of the quasars, chosen by a hash of each one's catalogue index, from none at 200 million parsecs from the Sun (a few dozen at 225 million, a thousand at 300 million) to all of them by 5 billion, each one coming in by brightening, not switching on; from far out the subset thins further and the points shrink and dim, so that the survey seen from the wall stays a pattern of points (two caps cut by the Milky Way's plane) and not a glow. The two cones you see from out there, tips meeting at the Earth, are the two patches of sky SDSS observed, not the shape of the universe: quasars fill the rest of it just the same, unmapped. Where many points would still land on the same pixels (looking through the whole survey, and more so on a small screen, since a point is a fixed number of screen pixels wide) the subset is thinned further along that line of sight, so that the light they sum to stays bounded and the survey never becomes a white slab; a point is never drawn narrower than about ten render pixels across (a narrower one would jump between pixels as the view turns, and the layer would sparkle), and it spreads its light over that area, so a faint one is dim, not small. Hiding quasars is all the subsetting does: none is added or moved. Points also fade out within 300 to 1,200 million parsecs of the camera. these are display choices. Positions are quantised to 0.0055 degrees and 3.4 megaparsecs (no coarser than the redshifts are good for), and a quasar's redshift includes its own motion, which is not corrected for.
- Between the survey (870 million light years) and the wall nothing measured is drawn: only the procedural fill.
- The glow of the cosmic web is only as good as the catalogue. It thins with distance and the pipeline's correction for that is a statistical guess, so far filaments are fainter and patchier than they are. Past about 100 Mpc from the Earth one catalogued galaxy stands for ten, and past 220 Mpc for forty; what glows out there is groups and clusters as separate soft patches with little between them: the strands that join them are too thinly sampled to clear the cut-off. No knot or strand is finer than about 3 Mpc, which is the grid's cell and also about how close together the survey's galaxies are (a 384-cell grid was tried: a little crisper, for three times the download and memory). Small groups are still stretched along our line of sight by their galaxies' own motions (only the rich clusters are drawn in), so some patches point at the Earth. The glow is a backdrop, not a halo: a cluster you fly up to loses its glow as you near it. Behind the plane of the Milky Way, dust hides the galaxies (the zone of avoidance): the dark band there in the glow is a gap in the survey, not an emptiness in the universe. The glow ends at the survey's edge, which is not the edge of the web.
- The wall is the microwave background as seen from the Earth. Every place in the universe has its own, so flying up to ours is a convention of this map. It is kept dim and appears only from 20 billion light years out, once the galaxies have thinned to almost none. The flight stops at 94% of the way, where the picture still reads as a wall.

### Solar System and exoplanets

- **Planets too small to resolve are a soft glow**, so that they can be found: its size grows with the planet's brightness up to a modest cap (a little over 2 CSS pixels of blur radius), and its colour is the planet's. As you approach, the true disc grows and the glow's soft edge is pulled in to the limb more slowly than the disc grows, so the ball sharpens into the planet; its brightness and colour converge on the lit disc's own and it is gone by about 6 CSS pixels (it stays round, dimmed by the lit fraction; the resolved disc shows the crescent). Saturn's rings come in with the disc, and the rings light the planet's dark side (ringshine: the hemisphere facing the sunlit face of the rings glows faintly, the far one only through the rings, and none where the planet's shadow falls on them). The thresholds are in CSS pixels, so the hand-over looks the same at any render scale. The glow is a display choice: it is wider than the planet really is (`web/src/planet-lod.js`, with the monotonic-size test).
- **Saturn's shadow on its rings** keeps 4% of the brightness of the sunlit face. The rings there are not black (sunlight bent and scattered through the planet's limb, the night side glowing in ringshine and the lit rest of the rings all reach them), but the true figure is not well measured and is probably nearer 1%: it is lifted so that a phone screen shows a ring in shadow and not a hole. The shadow dims the rings' light, never their opacity, so stars are hidden behind the shadowed stretch exactly as behind the lit one. Its edge is as soft as the Sun's disc makes it (3.4 arcminutes across at Saturn) plus about 350 km for the planet's atmosphere, which is a judgement.
- **Flying into the rings**: within about 27,000 km of the rings the flight eases in to them as it does to a planet's surface, so the speed falls with the distance to the ring plane, down to what 100 m would give (60 m/s with the throttle at rest). Farther away than that, and anywhere past Saturn, nothing changes. The bottom-left readout names the rings and the distance to them while this is so. The chunks appear about 1.1 km from the plane on a desktop at High detail (1080 CSS pixels tall) and are all there by 600 m; on a phone held sideways (360 CSS pixels tall, Medium) they appear at about 640 m and are all there by 350 m. A size class has faded out before its smallest chunks are about 2.5 CSS pixels across, so that nothing twinkles, which is why a small screen has to come closer.
- **Ring chunks do not shadow one another**, and the sheet between them is flat: inside the dense B ring the unresolved rubble is a pane seen edge on, not a fog.
- **No relief**: the maps are colour only, so craters and mountains cast no shadows at the day and night line.
- **No moons but our own.** The orbits are valid for 1800 to 2050; outside that the clock marks the date ≈ and positions are approximate. The orbit lines are drawn once, for the date the page opened.
- **Faint host stars** missing from the star catalogue (TRAPPIST-1 is one) have their planets drawn around an empty spot. Planets with no measured size get an orbit but no sphere; those with neither a distance from their star nor a period are listed on the card but not drawn.
- **Earth image**: 5400 x 2700, larger than ideal; phones decode it at 2048 x 1024.

### Galaxy shapes

- **Irregular galaxies** (Hubble type Irr) have no nucleus: each is drawn as a lopsided, clumpy body (sometimes with a loose bar and a few star-forming knots) placed from the galaxy's own name, so it differs from its neighbours and holds still. Only the two Magellanic Clouds are shaped by hand after the real ones: the Large has an off-centre bar, one ragged arm and 30 Doradus beyond the bar's eastern end; the Small is a bent wedge, brighter at one end. Their orientation on the sky is not the real position angle, and the clumps are schematic, not the real clusters.

- **Fine structure is a flat pattern on a thick disc.** It lies on the disc's mid-plane, so it shows no depth of its own: it fades as a disc turns toward edge-on (from some fifteen degrees, gone by four: a flat pattern at a grazing angle is drawn out into streaks, which a real disc's clouds are not), over the far rim of a tilted disc where most of the light is the old stars in front of the sheet, where the camera is inside the layer of dust and young stars (so the band of the Milky Way seen from the Sun has none), and within a few disc thicknesses of the plane. Ellipticals, lenticulars and irregulars (the Magellanic Clouds among them) have none.
- **Every spiral is cut from the same cloth.** Each lays the pattern in a frame of its own (turned, a little larger or smaller, shifted, and leaning toward dust or toward knots), and two layers at different scales keep a tile from being seen to repeat in one galaxy; but two galaxies side by side are still textured from the same 512-pixel square. The pattern does not bend along the arms: it follows them only in where it shows, so a long dust lane is the model's soft one, broken up, and not one drawn filament.
- **A disc's outer edge is invented.** Seen from outside, a disc's light reaches farther out along its arms than between them, more on one side than the other, and its outskirts are patchy, all from the galaxy's seed: no real galaxy's outline is drawn. From inside a disc the model keeps its even edge, so the Milky Way's band from the Sun is not touched; the ragged edge comes in as the camera climbs out of the disc. The far rim of a disc seen from within a radius or two of it is still a smooth, regular arc of haze: it is foreshortened several times more than the near side, and nothing in the model warps the disc or scatters light beyond it.
- **The dust veins are drawn, not simulated.** They are ridges of noise: finer and more evenly spread than real lanes, which gather into a few long ones, and in places they read as fine cracks. The knots are round dots, and take their brightness from the light around them, not from any count of stars.
- **The lowest detail level** has the coarse layer alone, with a narrower filter: softer close in, and a little more blur where a disc is steeply tilted.

### Far stars

- **They are a display device, not a model of the galaxy's stars.** Their number is set by what a screen can show (measured from the Sun's place at 1920 x 1080: one to every 45 to 130 pixels in the brightest tenth of the frame, one to every 500 to 900 in the darker half; the same to the CSS pixel at any screen size), their brightness by distance from the camera alone, not by the exposure. Where the galaxy's stars are denser than about half the Sun's neighbourhood the field stops getting denser.
- **A far star dissolves as you approach it**, at 35 to 60% of its shell's distance (the nearest at some 560 to 960 parsecs in the Milky Way): from there the fill stars are the picture. They are drawn only within twice the host galaxy's radius of its centre.
- **Dust is taken from the picture, a frame late.** A star is dimmed by the dust the volume pass found along its pixel's ray in the frame before, shared out along the ray by the model's smooth dust layer; so a star just in front of a thick cloud is dimmed a little too much, one just behind a thin one a little too little, and after a jump to a new place the far stars take one frame to settle.
- **They add light**: about 1% to the band's brightness on the display (measured: 0.1 to 1.1% of the display level of the brightest tenth of the frame, in nine views). It is not taken back out of the glow.

### Catalogue quirks

- **Names** are the first common name OpenNGC gives, so M 11 is "Amas de l'Ecu de Sobieski" and the Tarantula is "30 Dor Cluster". Search by Messier or NGC number always works.
- **M32** sits 280 kpc from Andromeda because the Local Volume catalogue lists it at 0.49 Mpc.
- **Live-database snapshots**: the NASA Exoplanet Archive, SIMBAD and the Gaia archive (the DR4 black holes) have no versioned releases, so the exact query results are kept in `pipeline/snapshots` and checked against their checksums like every other source.

### Not verified

- **Visual review**: seven rounds with an independent critic that sees only the renders have not reached the brief's "nothing above minor". Round seven (v0.9.1, 60 renders) found no blockers, 11 majors and 17 minors. Open: galaxies seen close are soft (the fine structure added since has not been before the critic), and a small face-on spiral is a textbook pinwheel; the Magellanic Clouds are smooth ovals; Saturn's rings are flat (they have since been given chunks of ice close up, which have not been before the critic); the cosmic web's glow is broad crossing bands (it has since been rebuilt from each galaxy's own neighbourhood, which has not been before the critic). No rectangles, seams or banding, and nothing pops between frames. That round also rated the Milky Way's star grain (dots fixed on the sky, since removed) as speckle; the far stars that replaced it have not been before the critic.
- **Phones**: the touch controls have been used on a Galaxy S23, but not tested methodically. Its frame has been read off the panel three times; the pacing policy's first version held 60 frames a second on it, at a low render scale. The second version (the volume pass on its own lever) has only been run against a simulation built from that phone's per-pass timings.
- **Saturn's ring chunks on a phone**: rendered at a phone's viewport on a desktop GPU only. Not flown by hand on any device, and their cost on a phone's GPU is not measured.
- **Sharing a view** (image plus a link carrying position and heading) is not built.

## Performance and size

On a MacBook Pro (M5 Pro, 20 GPU cores), Chrome 158, macOS 26.7, High detail, 3024 x 1964 at 120 Hz, over the scripted 90-second fly-through (`node tools/bench.mjs`, 2026-11-29, release v0.9.1):

| | average | 99th percentile | maximum |
|---|---|---|---|
| Frame interval | 8.33 ms | 10.2 ms | 10.4 ms |
| GPU time per frame | 4.35 ms | 7.21 ms | 14.52 ms |

- No frame was presented late (0 of 10,849).
- One GPU sample of 9,953 exceeded 8.3 ms, at the instant the last leg starts. It never delays a frame.
- JS heap at the end of the run: 42 MB.
- Saturn's ring chunks cost nothing until the camera is within about a kilometre of the ring plane (the fly-through above never is). Among them, measured on the same machine with the frame rate uncapped so that the GPU stays at full clock (2026-11-30): at a phone's pixel count (780 x 360 at 3x) and Medium detail, GPU time per frame goes from 2.2 ms to 2.4 to 2.6 ms; at 1920 x 1080 and High, from 2.7 ms to 3.3 to 3.8 ms. Not measured on a phone.
- The fine structure of a galaxy that fills the view (added after this run) takes 0.3 to 0.6 ms of GPU time at this resolution, measured with the layer on against off at four still viewpoints; while no galaxy shows any, nothing. The fly-through's figures did not move by more than they move between two runs of the same build.

### Holding the frame rate

The frame loop aims for a rate the device can keep and trades as little of the picture for it as it can (`web/src/pace.js`, tested against simulated devices in `tests/pace.test.mjs`):

- **The target rate** is the display's own, or the next whole fraction of it that can be held: 120 becomes 60, then 40, then 30 (never below 30). At a fraction every second, third or fourth refresh is rendered, evenly, and a frame only counts as late against that. The rate goes back up only after the picture is at full quality, frames have been on time and the GPU has measured well inside the faster rate's budget, for 12 seconds; a failed try doubles the wait.
- **Three levers**, in this order: the resolution of the volume pass (the ray-marched glow of the galaxies and the large nebulae: smooth light, and the costliest pixels in the frame), then the render scale, then the star limit; back up in the reverse order. The volume has a target of its own, sized from the tier and not from the render scale, so it can be given fewer pixels (down to half along each side) while stars and planets keep theirs; it is only touched when frames are late and it takes more than a fifth of the frame's budget. Each step down is a trial: GPU time before and after is compared with what the step would save if the time it can touch went with it. A step that saves less than about a third of that is undone, and so is a step of the scale or the star limit that helps but could not reach the rate even at its floor; that lever is then left alone for two minutes. The picture never sits blurred for nothing.
- **A sharp 60 beats a blurred 120**: while a slower rate of 50 fps or more is on offer the levers stop at scale 0.6 and one magnitude of stars. The rate only gives way when more than a fifth of frames are late and no lever is left.

On a Galaxy S23 (Chrome, 120 Hz, Medium) the first version of this policy held a steady 60 with every star, but at render scale 0.56: its panel showed the volume pass taking 4.9 ms of an 11.4 ms frame for 124,000 pixels of glow (scene 3.9, final 2.0, bloom 0.6), and since the volume target followed the render scale, the whole picture had been pulled down to pay for it. The last step of the scale had saved 13% where a wholly pixel-bound frame would save 19%, which puts 7.3 ms of that frame with the pixels and 4.1 ms (the scene's vertex work and the final pass) not. With the volume on its own lever the simulation of that phone ends at 60 with the scene at scale 0.81 to 0.85 and the volume at half to two thirds of its size along each side (`tests/pace.test.mjs`; not yet seen on the phone).

Less is sent to the GPU as well. A sprite that is off screen is rejected by its vertex shader, but only after the shader has run for all four of its corners, and that costs the same at any resolution. Star and galaxy tiles that are wholly off screen are no longer drawn (they stay loaded, so turning round costs nothing), the two instanced lattices (the Milky Way's fill stars, the galaxies beyond the survey) are drawn only where they are in view, and a class of fill stars is skipped where none of it could show (close to the Sun, where the catalogue reaches them all). At a phone's resolution on Medium, in low Earth orbit: 2.94 million vertices a frame before, 1.38 million after; 19,000 light years out in the Milky Way: 1.31 million before, 0.65 million after. The pictures are identical (`tests/cull.test.mjs` holds the rule that nothing on screen is left out). Three more things are left out since. Tiles are stored brightest first, and a tile the camera is in or beside used to be drawn whole: now each tile on screen is looked at in turn (12,000 points a frame) for the prefix that ends at its last point bright enough to show, kept with a margin of 0.75 magnitudes for as long as it provably holds. For the far galaxies that is nearly everything from inside the Milky Way (295,000 vertices down to 7,000 in low Earth orbit); for the stars it is next to nothing there, because nearly all the stars chosen are in fact bright enough. And where a planet fills part of the view, the volume march skips the pixels its disc will cover. Low Earth orbit is now 1.09 million vertices a frame; 19,000 light years out, 0.34 million.

### Debugging performance and resolution

URL parameters (`H` toggles the panel on a keyboard):

- `?perf` shows the H panel from the start, for a phone. Its lines, top to bottom:
  - `fps`, `gpu ms` (first pass's start to last pass's end, smoothed), `cpu ms` (the frame's JavaScript);
  - the quality tier and why it was chosen, followed by the smoothed frame interval against the target interval;
  - `rate 60 of 120 Hz`: the rate aimed for and the display's; `late`: the share of frames late against it in the last 1.5 s; then what the last trial of each lever (`vol`, `scale`, `stars`) found, as `scale flat 0/19%` (the step saved 0% of GPU time where a pixel-bound load would have saved 19%: undone), `helps`, or `short` (it helps, but not enough to reach the rate even at its floor: undone);
  - the render size against the screen size, and `vol`, the size of the volume pass's target; the render scale, pixels per CSS pixel and the star limit's offset;
  - `ms`: the five passes that take longest, in milliseconds each (needs the browser's `timestamp-query`; Chrome rounds to 0.1 ms). With plain `?perf` the passes are `volume` (the ray-marched galaxies, large nebulae and web glow, at reduced resolution), `scene`, `bloom` and `final` (tone mapping and the upscale, at the screen's resolution whatever the scale);
  - `verts`: vertices sent to the GPU in the last frame, by layer;
  - stars and tiles on screen (of those chosen by brightness), tiles loaded, exposure, galaxy points.
- `?perf=2` also splits the scene pass into one pass per layer (`sky`, `fill`, `galaxies`, `nebulae`, `far gal`, `beyond`, `quasars`, `stars`, `bodies`, `labels`) so each is timed. Every extra pass costs a tile-based GPU a load and a store of the scene target, so the frame is slower than in normal running: read how the time is split, not the total. On Apple GPUs passes overlap and the numbers do not add up to the total.
- `?off=stars,galaxies,fill,quasars,volume,nebulae,post,upscale` (any of them; also `bodies`, `labels`, `beyond`, `cmb`, `web`; `fill` takes the far stars with it) leaves passes out, for a device with no GPU timer or to check the timer: load once with nothing off and once with one pass off, and the difference in `gpu ms` is that pass. `post` is the bloom chain; `upscale` leaves the canvas at the render size so the final pass runs there; `cull` switches the off-screen culling and the tile trimming off, and `occlusion` the skipping of the volume march behind a planet, to compare.
- `?scale=0.45` pins the render scale (and switches the adaptive controller off), to see what a device that sits low sees.
- `?vol=0.5` pins the volume lever (the volume target's size along each side, as a fraction of the tier's own).
- `?fps=60` pins the target rate to the nearest whole fraction of the display's.
- `?rawcanvas` leaves the canvas at the render size so the browser stretches it, as before the scene was upscaled by the final pass.
- The quality tier is chosen automatically on a first visit, then remembered. A saved tier never expires. It is saved by the menu buttons, by a graphics device loss (drops a level), and by a load that never reached Ready (closing the tab or the browser killing it drops a level on the next visit). The H panel says which. `Auto` in the menu or `?tier=auto` forgets the saved tier.
- `?q=0|1|2` forces the quality tier; `?fixed` switches the adaptive controller off (rate, scale and star limit all stay put).

### Download

- `index.html` is 212 kB (79 kB gzipped) and holds all the code.
- Needed before the first frame: about 0.9 MB (the page, the star and galaxy indexes, the detailed galaxies and the first star tile).
- Streamed afterwards as you fly: star tiles 42 MB in 1,797 files (the view from Earth uses about 14 MB), galaxy tiles 5.6 MB, names, nebulae and exoplanets 0.9 MB, the Earth image 2.3 MB, the Moon and planet maps 3.9 MB (each fetched on the way to its body), the microwave background 1.2 MB (fetched a few billion light years out), the quasars 4.5 MB (fetched some hundreds of megaparsecs out), the galaxy density grid 3.8 MB (16.8 MB in memory, and 2 MB more for the grid of blocks its march skips by).

## Running it yourself

```sh
npm ci
npm run data        # fetch the pinned catalogues (about 240 MB into .cache, once) and bake ./data
npm test            # known objects are where the sky says they are
npm run build       # dist/index.html plus dist/data
npm run serve       # http://localhost:8080
```

`npm run build:dev` keeps the development hooks used by the tools:

- `node tools/capture.mjs [--fly]` renders the eight viewpoints (and frame pairs along the fly-through) in Chrome.
- `node tools/bench.mjs` runs the scripted fly-through in a visible Chrome at the display's native size and prints frame-time and GPU-time statistics.
- `node tools/shot.mjs` renders any camera set-up.

### How changes ship

- **Merging to `main`** builds, tests, deploys to GitHub Pages and publishes a [release](https://github.com/julienbonastre/starhopper/releases) numbered `major.minor.patch`. The number steps by the labels of every pull request merged since the last release (usually one, more when merges land within minutes of each other), and the highest label wins: `major` for a change that breaks saved places or links, `enhancement` for a new feature, anything else a fix.
- **The title screen names the build** and links to its release notes. Browsers may keep the page for ten minutes, so the page also checks what is deployed and offers a newer build when there is one.
- **Every open pull request gets a preview** at `https://starhopper.julienb.au/pr/<number>/`, marked with a red "Preview" badge and removed when the pull request closes. A preview that leaves `pipeline/` alone is only its page and reads the live site's data; one that changes the pipeline bakes and carries its own.

## Credits and licence

Code is [MIT](LICENSE). Baked catalogue data carries the licences of its sources (AT-HYG, Stellarium and OpenNGC are CC BY-SA 4.0; the Moon and planet maps are CC BY 4.0; NASA's material is public domain), listed in full in the app's credits and in `data/manifest.json`.

Inspired by [Abyssal Garden](https://github.com/Noniv/abyssal-garden).
