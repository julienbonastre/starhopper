// The cosmic microwave background, for the wall at the edge of the map: the WMAP nine-year Internal Linear
// Combination temperature map as NASA's LAMBDA archive publishes it, a 2048 x 1024 picture in Mollweide projection
// (Galactic coordinates, the Galactic centre in the middle, longitude increasing to the left), false colour on a
// linear scale from -200 to +200 microkelvin about the mean. Copied byte for byte to data/cmb.png: the renderer
// undoes the projection itself, so nothing is resampled here. The bytes are kept in pipeline/snapshots.
import { readFileSync } from 'node:fs';
import { fetchSource, writeOut } from './lib.mjs';

export const CMB_SOURCES = {
  wmap: {
    title: 'WMAP nine-year ILC temperature map, Mollweide image (2048 x 1024)',
    url: 'https://lambda.gsfc.nasa.gov/product/wmap/current/map_images/9yr_2048/ilc_9yr_temp_2048.png',
    sha256: 'b19c9906fc66c08b510e417ba3dc39dc2e68ac89d7d82892ea3c8e0f0cf86b98',
    file: 'wmap_ilc_9yr_temp_2048.png',
    licence: 'Public domain (NASA; US Government work), acknowledgement requested',
    credit: 'NASA / WMAP Science Team, via the LAMBDA archive (Bennett et al. 2013, ApJS 208, 20)',
    home: 'https://lambda.gsfc.nasa.gov/product/wmap/current/m_images.html',
  },
};
// width and height from a PNG's header
export const pngSize = (buf) => {
  if (buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error('not a PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
};
export async function bakeCmb(opts) {
  const buf = readFileSync(await fetchSource(CMB_SOURCES.wmap, opts)), { width, height } = pngSize(buf);
  if (width !== 2 * height) throw new Error(`the microwave background map is ${width} x ${height}, not a 2:1 Mollweide image`);
  writeOut('cmb.png', buf);
  console.log(`  microwave background: ${width} x ${height}, ${(buf.length / 1e6).toFixed(2)} MB`);
  return { width, height, bytes: buf.length };
}
