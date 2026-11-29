# Starhopper

**The universe, as code.** A real-time flight through the universe as we have actually mapped it, in your browser: from low Earth orbit, out past the planets, through 2.5 million real stars, and on to the galaxies of the cosmic web.

![Low Earth orbit, where the flight begins](docs/start_view.jpg)

| | |
|---|---|
| ![The Milky Way from above](docs/pose_5.jpg) | ![Approaching Andromeda](docs/pose_6.jpg) |

Rendered with WebGPU and no engine. Everything on screen is either a public catalogue or a documented procedural model; the only images are the surface maps of the Earth, the Moon and the planets. The brief it was built from is in [`prompt.txt`](prompt.txt).

## Flying

| | |
|---|---|
| `W A S D`, mouse | fly, and look: hold the mouse button and drag the sky; click something to target it, double click to fly there. The pointer stays free for the clock, the target bar and the info card. (The menu's Capture mouse option gives the mouse to the view until `Esc`, as a first-person game does.) |
| `R` / `F`, `Q` / `E` | up / down, roll |
| scroll (two fingers on a trackpad), `Space` | the throttle, shown on a gauge at the right edge: it stays where you leave it, forward above the middle and back below; `Space` stops |
| `+` `-`, `Shift`, `Ctrl` | how fast `W` and `S` go: exponential, and it follows how close things are |
| click, then `G` | target what you are looking at, then fly to it |
| `1` to `8`, `0` | the fixed viewpoints, back to Earth (`Home` also works; on a Mac that is `Fn` + left arrow) |
| `L` `N` `X` | constellation figures, names, stars with known planets |
| `P` | hide all procedural fill: measured data only |
| `M`, `H`, `Tab`, `Esc` | sound, frame statistics, hide the panel, menu (and `Esc` again to resume) |

On a phone or tablet: drag the sky to look around; the strip on the right edge is the throttle (push up to fly forward, faster the further you push; pull down to back away; the top third is an overdrive that no longer slows for single stars, for crossing a galaxy in seconds; let go to stop; the Hold button below it keeps the speed so you can cruise hands-free). With two fingers, spread or pinch to fly and twist to roll. The ring at the bottom left is a stick for sliding sideways and up or down without turning (the keyboard's `A` `D` `R` `F`); it works together with a finger steering, so you can circle something while facing it; the target bar's Lock button (`O`) does the facing for you and holds the range, so the stick alone orbits the target. Tap something to target it: a bar at the bottom names it and offers "Fly there", a ring stays on it, and when it is out of view an arrow at the edge of the screen points the way back to it. Search lists matches as you type, forgiving a typo: pick one to target it, or its Fly button to go. Double tap to fly there at once, or long press for a go-to menu. During a fly-to the throttle strip sets the pace (up to hurry, down to hold still). Sound is on by default (`M` or the menu turns it off, and the menu has sliders for the overall volume and for the engine against the music): a drone and wind that follow your speed, under music composed as it plays, slow chords and occasional bells whose key follows the scale you are at. It is synthesised in the browser; nothing is downloaded. The menu has search, the viewpoints, named save points (kept in your browser), the detail level and the data credits.

## What is real and what is filled in

Measured, from catalogues pinned by checksum:

- **Stars**: AT-HYG 4.0, 2.53 million stars with distances (Hipparcos, Tycho-2, Gaia), magnitudes and colours.
- **Constellations and star names**: Stellarium's modern sky culture. The figures are drawn between the stars' real 3D positions, so they distort as you leave the Sun.
- **Sun, planets and Moon**: JPL's approximate Keplerian elements for the planets and the Astronomical Almanac's low-precision series for the Moon, at today's date. All at true size and distance, so from the Earth the planets are points of light: search for one by name to fly to it. A clock at the top runs them: real time by default, up to a century a second either way (the orbits are fitted to 1800 to 2050: outside that the date is marked ≈ and the positions are approximate, and the clock stops 10,000 years either side of 2000), pause (`T`), or back to now (`/`). The single arrows (`,` and `.`) change the rate in small steps (10 seconds, 5 minutes, 3 hours, 3 days, a week ... per second); the double arrows (with `Shift`) jump to the next whole unit. The planets and Moon move along their orbits and turn at their true rates, and a camera near one is carried along with it. The orbit lines are drawn once, for the date the page opened.
- **Nebulae and clusters**: OpenNGC, with distances from Harris (globulars), Hunt & Reffert (Gaia clusters), Gaia-based planetary nebula and supernova remnant catalogues, molecular cloud distances and SIMBAD.
- **Galaxies**: GLADE 2.3 as points out to 268 Mpc; 10,900 OpenNGC and Local Volume galaxies with size, tilt and Hubble type, with distances from the Updated Nearby Galaxy Catalog and Cosmicflows-3 where they exist. Most GLADE distances are redshifts, which stretch every cluster into a needle pointing at the Earth; the pipeline finds the clusters (3,949 of them) and draws their members in along the line of sight until each is as deep as it is wide (`pipeline/fingers.mjs`). 80,611 of 337,440 galaxies move, by 5 Mpc on average; their places on the sky do not change.
- **Exoplanet hosts**: NASA Exoplanet Archive, 4,520 stars, with each of their 6,063 planets' orbital period, distance from its star, size, mass, year announced and method of discovery. The info card on a host lists them, and each planet can be searched for and flown to.
- **Cosmic microwave background**: NASA's WMAP nine-year temperature map (the ILC map, false colour, -200 to +200 millionths of a degree about the mean), as published by the LAMBDA archive. It is the wall at the edge of the map, and is fetched only when you are a couple of billion light years out.
- **Earth**: NASA Blue Marble Next Generation.
- **The Moon and the other planets**: Solar System Scope's maps (CC BY 4.0), assembled from NASA mission imagery: MESSENGER for Mercury, Viking for Mars, Cassini for Jupiter and Saturn, Voyager 2 for Uranus and Neptune, the Lunar Reconnaissance Orbiter for the Moon. Venus shows its cloud tops, which is an artist's map. Each body is turned to face the way the IAU's rotation model says it does today, so the Moon shows the Earth its near side; the giants' weather is from the day of the flyby. A map is fetched as you approach its body.

Flying fast draws the nearby stars and galaxies out into streaks along their path across the view, as an open shutter would; `V` turns that off.

The target bar's **i** button (`I`) opens a card about the target: what the catalogue itself says (kind, distances, size, light, and for the planets a few figures from NASA's fact sheets), then two or three sentences and a picture from Wikipedia where it has a page plainly about that object. The Wikipedia part is fetched from your browser when you open the card, is credited and linked there, and is not stored with the site; opening a card therefore tells Wikipedia which object you looked up.

Procedural, and hidden by `P`:

- The shapes of galaxies (spiral, elliptical or irregular from the catalogued type, size and tilt) and of nebulae.
- The Milky Way's diffuse light and dust, and individual "fill" stars where the catalogue is incomplete. From inside a galaxy, or close to one, about a third of that diffuse light is drawn as star grain: faint dots fixed on the sky, standing for stars too faint to list. None of them is a catalogued star.
- Galaxies beyond the survey limit and behind the plane of the Milky Way: a statistical continuation of the web, all the way out. Looking far is looking back, so they thin out with distance (about a sixth as many at redshift 4, a fiftieth at 8, bluer as they go) and stop at the first galaxies, 33 billion light years away. From there to the wall the map is dark.
- The glow of the cosmic web: the survey's galaxies counted into a 128-cell density grid (4 Mpc cells, corrected for the survey thinning with distance) and drawn as faint light, megaparsecs from any galaxy.
- The planets of other stars, when you are in their system: a plain sphere of the measured size for each, on a circle of the measured radius, going round in the measured period, with the orbit traced. Where each planet is on its orbit today, the tilt of the orbits (laid through our line of sight, as a transiting planet's must be, and otherwise arbitrary) and the three flat tints by size are made up: nobody has seen these worlds. Orbits are drawn as circles even where an eccentricity is measured.
- The Earth's clouds (the Blue Marble is a cloud-free mosaic), Saturn's ring detail, and fine grain on the Moon and rocky planets closer than their maps resolve.

Every source, with its licence and credit, is listed in the app under "Data and credits" and in the generated `data/manifest.json`.

## Running it

```sh
npm ci
npm run data        # fetch the pinned catalogues (about 240 MB into .cache, once) and bake ./data
npm test            # known objects are where the sky says they are
npm run build       # dist/index.html plus dist/data
npm run serve       # http://localhost:8080
```

`npm run build:dev` keeps the development hooks used by the tools:

- `node tools/capture.mjs [--fly]` renders the eight viewpoints (and frame pairs along the fly-through) in Chrome.
- `node tools/bench.mjs` runs the scripted 90 s fly-through in a visible Chrome at the display's native pixel size and prints frame-time and GPU-time statistics.
- `node tools/shot.mjs` renders any camera set-up.

Pushing to `main` builds, tests and deploys to GitHub Pages with no manual step.

The title screen names the build (commit and its date). GitHub Pages lets browsers keep the page for ten minutes, so the page also asks what is deployed and offers a newer build when there is one.

Every open pull request from a branch of this repository also gets a preview at `https://julienbonastre.github.io/starhopper/pr/<number>/`, linked from a comment on the pull request and marked with a red "Preview" badge. It is rebuilt a few minutes after each push and removed when the pull request closes. A preview that leaves `pipeline/` alone is only its page and reads the live site's data.

## Measured

On a MacBook Pro (M5 Pro, 20 GPU cores), Chrome 158, macOS 26.7, High detail, 3024 x 1964 at 120 Hz, resolution scale 1.0, over the scripted fly-through (`node tools/bench.mjs`, 2026-11-29, release v0.9.1):

| | average | 99th percentile | maximum |
|---|---|---|---|
| Frame interval | 8.33 ms | 10.2 ms | 10.4 ms |
| GPU time per frame | 4.35 ms | 7.21 ms | 14.52 ms |

- No frame was presented late (0 of 10,849).
- One GPU sample of 9,953 exceeded 8.3 ms (it comes and goes between runs, at the instant the last leg starts, and never delays a frame).
- JS heap at the end of the run: 42 MB.

Sizes:

- `index.html` is 101 kB (37 kB gzipped) and holds all the code.
- Needed before the first frame: the page, the star and galaxy indexes, the detailed galaxies and the first star tile, about 0.9 MB.
- Streamed afterwards as you fly: star tiles 42 MB in 1,797 files (the view from Earth uses about 14 MB of them), galaxy tiles 5.6 MB, names, nebulae and exoplanet hosts with their planets 0.9 MB, the Earth image 2.3 MB, the microwave background 1.2 MB, the Moon and planet maps 3.9 MB in 8 files (each fetched on the way to its body), the galaxy density grid 0.8 MB.

## Not done, or not verified

- **Relief on the Moon and planets**: the maps are colour only. Craters and mountains do not cast shadows at the day/night line; that needs the laser-altimeter elevation maps (LOLA, MOLA), which are not in yet.
- **Phones**: the touch controls, landscape lock, detail levels and Save-Data handling are written but have not been run on a phone. The Galaxy S23 Ultra performance target is unmeasured.
- **Visual review**: seven rounds with an independent critic that sees only the renders have not reached the brief's "nothing above minor". Round seven (v0.9.1, 60 renders, 12 of them views no earlier round saw) found no blockers, 11 majors and 17 minors. Two majors were faults of recent changes and are fixed since: an edge-on Milky Way's bulge was a slab with upright sides, and an exoplanet's orbit line showed corners. One is the data as it is: the Coma cluster seen from the side sits in a long wall of galaxies, which is real (the Coma Wall), though the critic could not know it. The others stand: the Milky Way's star grain still reads as speckle of one brightness; galaxies seen close are soft, and a small face-on spiral is a textbook pinwheel; the Magellanic Clouds are smooth ovals; the Pleiades' nebulosity is puffy and the Orion nebula grainy inside; Saturn's rings are flat and its shadow on them stair-stepped; the cosmic web's glow is broad crossing bands. No rectangles, seams or banding, and nothing pops between frames.
- **Redshift distances** stretch galaxy clusters along the line of sight from Earth ("fingers of God"). This is in the data and is left as it is.
- **M32** sits 280 kpc from Andromeda because the Local Volume catalogue lists it at 0.49 Mpc.
- **Live-database snapshots**: the NASA Exoplanet Archive and SIMBAD have no versioned releases, so the exact query results (SIMBAD fetched on 2026-11-27, the exoplanet table on 2026-11-29) are kept in `pipeline/snapshots` (1.1 MB) and checked against their checksums like every other source. The build does not query either database; `pipeline/lib.mjs` says how to refresh them.
- **Nebula distances by association**: about 100 of the 1,198 nebulae have no measured distance of their own and take that of the cluster inside them or the nearest molecular cloud sightline. Some are wrong (the Pencil Nebula lands at 1,962 pc; it is about 250 pc). They are not flagged in the app.
- **The deep universe**: the map ends at the cosmic microwave background, 45.2 billion light years away (redshift 1089 in the Planck 2018 cosmology). It plots everything where it is now; past 330 million light years the panel also gives the redshift of the place you are in, as seen from the Earth, and how long ago the light we see from there set out. Between the survey (870 million light years) and the wall nothing measured is drawn: that is the fill above. The wall is WMAP's map of the microwave background as seen from the Earth, on a sphere about us. Every place in the universe has its own such sphere, so flying up to ours is a convention of this map; the flight stops at 94% of the way, where the picture still reads as a wall; and the map is faded out near home so that it does not tint the Milky Way's sky.
- **Planetary systems**: a host star too faint for the star catalogue (TRAPPIST-1 is one) has its planets and orbits drawn around an empty spot. Planets with no measured size (about 50 of 6,063) get an orbit but no sphere; those with neither a distance from their star nor a period (about 300) are listed on the card but not drawn. Where only the period is known the orbit's size assumes a star of the Sun's mass.
- **Nebulae in other galaxies**: the catalogue gives each only its host's distance, so on their own they would all sit on a shell around the Earth and float off the host's disc when seen from the side. Each is moved along our line of sight onto the host's disc plane (which keeps its place in our sky). That depth is an assumption, not a measurement.
- **Distances inside clusters**: the line-of-sight correction above rests on an assumption (a crowd that is long only along our line of sight is really round), and a foreground or background galaxy caught in a cluster's cylinder is drawn in with it. Corrected galaxies are not flagged in the app. The catalogued distances are in the pinned source, untouched.
- **Names** are the first common name OpenNGC gives, so M 11 is "Amas de l'Ecu de Sobieski" and the Tarantula is "30 Dor Cluster"; search by Messier or NGC number always works.
- **Earth image**: 5400 x 2700, larger than "modest"; no smaller Blue Marble is still served at a fixed address. Phones decode it at 2048 x 1024.
- **Planets**: no moons but our own, no rotation or axial tilts, and nothing moves while you watch; valid for 1800 to 2050. The Moon's seas are a stand-in pattern, not a map.
- **Sharing a view** (image plus a link carrying position and heading) is on the backlog.

Inspired by [Abyssal Garden](https://github.com/Noniv/abyssal-garden).

## License

## Releases

Every merge to `main` is deployed and published as a [release](https://github.com/julienbonastre/starhopper/releases) numbered `major.minor.patch`. The number steps on by the merged pull request's labels: `major` for a change that breaks saved places or links, `enhancement` for a new feature, anything else a fix. The build line at the foot of the title screen names the release and links to its notes; a preview's links to its pull request.

Code is [MIT](LICENSE). Baked catalogue data carries the licences of its sources (AT-HYG, Stellarium and OpenNGC are CC BY-SA 4.0; the Moon and planet maps are CC BY 4.0), listed in the app's credits.
