// Free, no-account OSM place search with automatic upstream fallback.
// Photon is preferred (fast, tolerant of frequent queries); Nominatim is the
// official OSM geocoder used when Photon is unavailable from a given network
// (e.g. its edge protection blocks datacenter IPs). Both need no API key.
import { createPhotonPlacesProvider } from "./photon-places.js";
import { createNominatimPlacesProvider } from "./nominatim-places.js";

export function createOsmPlacesProvider({ fetchImpl = globalThis.fetch } = {}) {
  const photon = createPhotonPlacesProvider({ fetchImpl });
  const nominatim = createNominatimPlacesProvider({ fetchImpl });
  return {
    async searchPlaces(query, options = {}) {
      try {
        return await photon.searchPlaces(query, options);
      } catch (photonError) {
        // A caller cancellation must not be swallowed by a fallback attempt.
        if (options.signal?.aborted) throw photonError;
        try {
          return await nominatim.searchPlaces(query, options);
        } catch {
          // Surface the primary failure; both upstreams are unavailable.
          throw photonError;
        }
      }
    },
  };
}
