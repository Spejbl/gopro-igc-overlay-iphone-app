# Flight overlay

A web app for iPhone (iOS 17 or later) that burns flight instruments from an IGC track into a GoPro video, and shows the flight on a 3D terrain map.

Video and track are read, matched, drawn and encoded in the browser. They are never uploaded.

- **Matching.** Uses the UTC time in the GoPro's GPS telemetry (`GPS5`/`GPSU` and `GPS9`). Without a GPS fix it falls back to the camera clock, then to marking take-off or landing by hand.
- **Export.** WebCodecs decodes and encodes; the original sound is copied unchanged. Up to 4K.
- **3D map.** Packed terrain (about 100 m resolution) for the Alps, Czechia, Slovakia and southern Poland. Flights elsewhere are drawn over a plain grid.

There is no build step. Serve the folder over HTTPS (or `localhost`):

    python3 -m http.server 8000
    node --test test/*.test.js

## Credits

- Terrain: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) by Mapzen/Tilezen ([attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). Includes EU-DEM, produced using Copernicus data and information funded by the European Union; SRTM; and data.gv.at.
- Place names: [Wikidata](https://www.wikidata.org/) (CC0).
- [Mediabunny](https://mediabunny.dev/) 1.66.7, MPL-2.0. [three.js](https://threejs.org/) 0.147.0, MIT.
- Telemetry format: [GoPro GPMF](https://github.com/gopro/gpmf-parser).
