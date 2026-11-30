// How a planet too small to resolve is handed over to its real disc without a jolt. Everything is in device pixels.
// The far glow is a soft ball (sigma0 wide). As the true disc radius r grows, the soft edge pulls in toward the limb
// at a rate slower than the disc grows, so the outer reach of the glow, r + REACH * sigma(r), never shrinks as you
// approach. Past the point where the edge is down to a crisp limb the glow is just the disc. The shader reads the
// same constants (they are spliced into its source), and tests/planet-lod.test.mjs holds the monotonic invariant.
export const GLOW_CAP = 2.2;      // largest far-glow sigma, in pixels (a bright planet must not outshine the Sun's glare)
export const SIGMA_MIN = 0.5;     // the crisp limb: the smallest edge softness
export const SLOPE = 0.3;         // edge softness lost per pixel of disc growth; REACH * SLOPE must stay below 1
export const REACH = 3.3;         // where the glow's skirt is counted as ending, in sigmas
export const FADE0 = 0.6, FADE1 = 3.5;   // inside the limb, the disc takes over from the glow between these radii (pixels)
export const END0 = 3.0, END1 = 6.0;     // the glow's skirt outside the limb is gone between these (it has sharpened to the limb by then)
// All the thresholds are in CSS pixels, so the hand-over looks the same at any render scale: the shader divides a
// radius in render pixels by pxScale (render pixels per CSS pixel) before using them, and multiplies sizes back.
// far-glow sigma (render px) from the point's flux e (in the star shader's units, per render pixel squared)
export function farSigma(e, pxScale) { return Math.min(Math.max(0.62 * pxScale, Math.sqrt(e / (6.2831853 * 2.6))), GLOW_CAP * pxScale); }
// edge softness (render px) at true radius r (render px)
export function edgeSigma(r, sigma0, pxScale = 1) { return pxScale * Math.max(SIGMA_MIN, sigma0 / pxScale - SLOPE * r / pxScale); }
// the drawn outer radius (render px): never less than the disc, never smaller than at any smaller r
export function drawnRadius(r, sigma0, pxScale = 1) { return r + REACH * edgeSigma(r, sigma0, pxScale); }
// The glow's colour and brightness converge on the disc's own as the disc resolves, then the glow is gone.
export const NEAR0 = 0.5, NEAR1 = 3.5;   // far-glow brightness gives way to the disc's mean surface brightness between these (CSS px)
// How much of the Sun shows past a body, for the exposure: sep is the angle between their centres, aB and aS their
// angular radii (radians). 0 while the Sun is wholly behind the body, 1 once it is clear of the limb; the Sun's disc
// crosses the limb over its own width, and a degree is added for the air a planet has and so that the change is
// spread over a second or two of a low orbit.
export function sunShows(sep, aB, aS) { return ss(aB - aS, aB + aS + 0.02, sep); }
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// peak brightness of the glow at true radius q (CSS px); near is the disc's mean surface brightness, never above far
export function peakBrightness(q, far, near) { return (far + (Math.min(near, far) - far) * ss(NEAR0, NEAR1, q)) * (1 - ss(END0, END1, q)); }
// radial profile of what is drawn at distance rho from the centre: the disc's mean brightness inside the limb plus the glow's
// round profile (flat out to the limb, then a Gaussian skirt of the given sigma) added over it
export function radialProfile(rho, r, sigma, disc, glow) { return (rho < r ? disc : 0) + glow * Math.exp(-0.5 * (Math.max(rho - r, 0) / sigma) ** 2); }
