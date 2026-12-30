# Flight overlay

A web app for iPhone (iOS 17 or later) that burns flight instruments from an IGC track into a GoPro video, and shows the flight on a 3D terrain map.

Video and track are read, matched, drawn and encoded in the browser. They are never uploaded.

- **Matching.** Uses the UTC time in the GoPro's GPS telemetry (`GPS5`/`GPSU` and `GPS9`). Without a GPS fix it falls back to the camera clock, then to marking take-off or landing by hand.
- **Export.** WebCodecs decodes and encodes; the original sound is copied unchanged. Up to 4K.
- **3D map.** Worldwide terrain with a satellite, topographic or relief picture, loaded live from free services that need no key. They see which area is viewed, never the files. Without a connection the track is drawn over a plain grid. The instruments from the video are shown on it too, with height above ground; the Data button hides them. The replay starts at take-off and draws the track as it is flown; it can also show only the last 5 minutes, or the whole track.

There is no build step. For each release, raise the number in `?v=` and `#version` in `index.html`, so browsers do not mix old and new files. Serve the folder over HTTPS (or `localhost`):

    python3 -m http.server 8000
    node --test test/*.test.js

Everything except the 3D map works without those services. The height tests need internet; behind a proxy, set `NODE_USE_ENV_PROXY=1`.

## Credits

- Terrain: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) by Mapzen/Tilezen ([attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). Includes EU-DEM, produced using Copernicus data and information funded by the European Union; SRTM; and data.gv.at.
- Satellite: [EOxCloudless](https://cloudless.eox.at) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024), CC BY-NC-SA 4.0: **non-commercial use only**.
- Topo: map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, SRTM; map style © [OpenTopoMap](https://opentopomap.org) (CC-BY-SA).
- Place names: [Wikidata](https://www.wikidata.org/) (CC0).
- [Mediabunny](https://mediabunny.dev/) 1.66.7, MPL-2.0. [three.js](https://threejs.org/) 0.147.0, MIT.
- Telemetry format: [GoPro GPMF](https://github.com/gopro/gpmf-parser).
