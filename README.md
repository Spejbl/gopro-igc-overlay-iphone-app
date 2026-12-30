# Letová data ve videu

Webová aplikace do telefonu (iPhone s iOS 17 a novějším, zkouší se i na Androidu), která do videa z GoPro vloží letové přístroje podle IGC záznamu a přehraje let na 3D mapě.

Video i záznam se čtou, párují, kreslí a ukládají přímo v prohlížeči. Nikam se nenahrávají.

- **Spárování.** Podle času UTC v GPS telemetrii GoPro (`GPS5`/`GPSU` a `GPS9`). Bez signálu GPS podle hodin v kameře, jinak se start nebo přistání označí ručně.
- **Uložení videa.** Dekóduje a kóduje WebCodecs, původní zvuk se kopíruje beze změny. Až 4K.
- **3D mapa.** Terén z celého světa se satelitním, topografickým nebo reliéfním podkladem, načítaný z bezplatných služeb bez klíče. Služby vidí prohlíženou oblast, nikdy soubory. Bez připojení se trať kreslí nad prázdnou mřížkou. Na mapě jsou i přístroje z videa s výškou nad terénem, tlačítko Data je skryje. Přehrávání začíná startem a trať se kreslí postupně; jde zobrazit i jen posledních 5 minut nebo celou trať.
- **Moje lety.** Přidané IGC záznamy se ukládají do prohlížeče (IndexedDB) i s ručním umístěním videa. Videa se kvůli velikosti neukládají.

Nic se nesestavuje. Při každém vydání zvyš číslo v `?v=` a `#version` v `index.html`, aby prohlížeče nemíchaly staré a nové soubory. Složku stačí servírovat přes HTTPS (nebo `localhost`):

    python3 -m http.server 8000
    node --test test/*.test.js

Bez těchto služeb funguje všechno kromě 3D mapy. Testy výšek potřebují internet; za proxy nastav `NODE_USE_ENV_PROXY=1`.

## Zdroje a licence

- Terén: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) od Mapzen/Tilezen ([uvedení zdrojů](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). Obsahuje EU-DEM, vytvořený z dat a informací programu Copernicus financovaného Evropskou unií, SRTM a data.gv.at.
- Satelit: [EOxCloudless](https://cloudless.eox.at) od EOX IT Services GmbH (obsahuje upravená data Copernicus Sentinel 2024), CC BY-NC-SA 4.0: **jen pro nekomerční použití**.
- Topo: mapová data © přispěvatelé [OpenStreetMap](https://www.openstreetmap.org/copyright), SRTM; styl mapy © [OpenTopoMap](https://opentopomap.org) (CC-BY-SA).
- Názvy míst: [Wikidata](https://www.wikidata.org/) (CC0).
- [Mediabunny](https://mediabunny.dev/) 1.66.7, MPL-2.0. [three.js](https://threejs.org/) 0.147.0, MIT.
- Formát telemetrie: [GoPro GPMF](https://github.com/gopro/gpmf-parser).
