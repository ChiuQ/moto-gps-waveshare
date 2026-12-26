// Tencent Cloud SCF / generic serverless HTTP entry point.
// Reuses the exact same gateway/providers as server.js, but binds 0.0.0.0:9000
// (the port Tencent Cloud Web functions expect) and keeps all disk cache under
// /tmp, the only writable path in a read-only serverless filesystem.
import { setDefaultResultOrder } from "node:dns";
import { setDefaultAutoSelectFamily } from "node:net";

import { createOsrmProvider } from "./osrm-provider.js";
import { createOsmPlacesProvider } from "./osm-places.js";
import { createMapTileProvider } from "./map-tiles.js";
import { createGateway } from "./gateway.js";

// IPv4-first avoids happy-eyeballs aborting upstream fetches in networks
// that publish AAAA records without a working IPv6 route.
setDefaultAutoSelectFamily(false);
setDefaultResultOrder("ipv4first");

async function main() {
  // Serverless always runs the keyless OSM stack (OSRM + OSM places).
  const providerMode = "osrm";
  const provider = {
    ...createOsrmProvider(),
    ...createOsmPlacesProvider(),
  };

  const port = Number(process.env.PORT ?? 9000);
  const allowedOrigin = process.env.WEB_ORIGIN ?? "";
  const mapProvider = createMapTileProvider({
    url: process.env.MOTO_MAP_PMTILES_URL ?? "auto",
    // /tmp is the only writable directory in Tencent Cloud SCF.
    cacheDirectory: process.env.MOTO_MAP_CACHE_DIR ?? "/tmp/moto-map-cache",
    maximumCacheBytes: process.env.MOTO_MAP_CACHE_MAX_BYTES === undefined
      ? undefined : Number(process.env.MOTO_MAP_CACHE_MAX_BYTES),
  });
  await mapProvider?.initialize();
  const server = createGateway({ provider, mapProvider, allowedOrigin, providerMode });

  server.listen(port, "0.0.0.0", () => {
    console.log(`MotoGPS serverless gateway listening on 0.0.0.0:${port} (${providerMode})`);
  });

  const close = () => { mapProvider?.close(); server.close(); };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
