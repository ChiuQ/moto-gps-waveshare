import {
  fetchGetWithTransientRetry,
  isTransientUpstreamStatus,
} from "./upstream-retry.js";

// Nominatim is the official OpenStreetMap geocoder. Free, no API key, and it
// supports `accept-language=zh` for Chinese place names. Usage policy requires
// a descriptive User-Agent and a low request rate, both handled here.
export const DEFAULT_NOMINATIM_ENDPOINT = "https://nominatim.openstreetmap.org/search";
const MAX_RESULTS = 12;
const USER_AGENT = "MotoGpsGateway/1.0 (OSM geocoding for motorcycle navigation; contact: project maintainer)";

export class NominatimPlacesError extends Error {
  constructor(code, message, { retryable = true } = {}) {
    super(message);
    this.name = "NominatimPlacesError";
    this.code = code;
    this.retryable = retryable;
  }
}

function compactText(value, maximumLength) {
  return String(value ?? "").trim().slice(0, maximumLength);
}

export function buildNominatimUrl(query, { endpoint = DEFAULT_NOMINATIM_ENDPOINT } = {}) {
  const keywords = compactText(query?.keywords, 80);
  if (keywords.length < 2) {
    throw new NominatimPlacesError("INVALID_REQUEST", "keywords must contain at least 2 characters", {
      retryable: false,
    });
  }
  const url = new URL(endpoint);
  if (url.protocol !== "https:") {
    throw new NominatimPlacesError("SERVER_MISCONFIGURED", "Nominatim endpoint must use HTTPS", {
      retryable: false,
    });
  }
  url.searchParams.set("q", keywords);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "zh");
  url.searchParams.set("limit", String(MAX_RESULTS));
  // Nominatim uses a viewbox for location bias (left,top,right,bottom in WGS84).
  const origin = query?.origin;
  if (origin?.coordinate_system === "WGS84") {
    const longitudeDeg = Number(origin.longitude_deg);
    const latitudeDeg = Number(origin.latitude_deg);
    if (Number.isFinite(longitudeDeg) && Number.isFinite(latitudeDeg)) {
      const span = 1.5;
      url.searchParams.set("viewbox", `${longitudeDeg - span},${latitudeDeg + span},${longitudeDeg + span},${latitudeDeg - span}`);
    }
  }
  return url;
}

function distanceMetres(left, right) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const latitude1 = toRadians(left.latitude_deg);
  const latitude2 = toRadians(right.latitude_deg);
  const latitudeDelta = latitude2 - latitude1;
  const longitudeDelta = toRadians(right.longitude_deg - left.longitude_deg);
  const halfLatitude = Math.sin(latitudeDelta / 2);
  const halfLongitude = Math.sin(longitudeDelta / 2);
  const haversine =
    halfLatitude * halfLatitude +
    Math.cos(latitude1) * Math.cos(latitude2) * halfLongitude * halfLongitude;
  return Math.round(6_371_000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine)));
}

function parseWgs84Origin(value) {
  if (value === undefined) return null;
  const longitudeDeg = Number(value?.longitude_deg);
  const latitudeDeg = Number(value?.latitude_deg);
  if (
    value?.coordinate_system !== "WGS84" ||
    !Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg)
  ) {
    return null;
  }
  return { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
}

export function transformNominatimPlaces(payload, query) {
  if (!Array.isArray(payload)) {
    throw new NominatimPlacesError("INVALID_RESPONSE", "Nominatim returned an invalid response");
  }
  const origin = parseWgs84Origin(query?.origin);
  const places = [];
  for (const item of payload) {
    if (!item || typeof item !== "object") continue;
    const longitudeDeg = Number(item.lon);
    const latitudeDeg = Number(item.lat);
    if (
      !Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg) ||
      Math.abs(longitudeDeg) > 180 || Math.abs(latitudeDeg) > 90
    ) continue;

    const address = item.address ?? {};
    const itemName = compactText(item.name, 96);
    const displayName = compactText(item.display_name, 200);
    const street = compactText(address.road ?? address.pedestrian ?? address.footway, 96);
    const housenumber = compactText(address.house_number, 32);
    const city = compactText(address.city ?? address.town ?? address.village ?? address.county, 32);
    const district = compactText(address.suburb ?? address.district ?? address.neighbourhood, 32);
    const state = compactText(address.state ?? address.province, 32);

    const addressParts = [state, city, district, street, housenumber].filter(Boolean);
    const name = itemName || displayName.split(",")[0] || street || addressParts[0];
    if (!name) continue;

    const osmType = compactText(item.osm_type, 8) || "x";
    const osmId = compactText(item.osm_id, 24) || "0";
    const point = { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
    const place = {
      id: `nominatim-${osmType}-${osmId}`.slice(0, 64),
      name,
      address: displayName || compactText(addressParts.join(" "), 160),
      city,
      district,
      display_area: [city, district].filter(Boolean).join(" · "),
      // Nominatim geometry is WGS84, matching the place-search protocol contract.
      location: point,
    };
    if (origin) place.distance_m = distanceMetres(origin, point);
    places.push(place);
    if (places.length >= MAX_RESULTS) break;
  }

  return {
    protocol_version: 1,
    query: compactText(query?.keywords, 80),
    places,
  };
}

export function createNominatimPlacesProvider({
  fetchImpl = globalThis.fetch,
  endpoint = DEFAULT_NOMINATIM_ENDPOINT,
  timeoutMs = 8000,
  maxAttempts = 2,
  retryDelayMs = 200,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("fetchImpl must be a function");
  }
  return {
    async searchPlaces(query, { signal } = {}) {
      const url = buildNominatimUrl(query, { endpoint });
      const deadline = AbortSignal.timeout(timeoutMs);
      const signals = [deadline];
      if (signal) signals.push(signal);
      const requestSignal = AbortSignal.any(signals);
      let response;
      try {
        response = await fetchGetWithTransientRetry(fetchImpl, url, {
          headers: { Accept: "application/json", "User-Agent": USER_AGENT },
          signal: requestSignal,
          maxAttempts,
          retryDelayMs,
        });
      } catch (error) {
        const code =
          deadline.aborted || error?.name === "TimeoutError"
            ? "PROVIDER_TIMEOUT"
            : "PROVIDER_UNAVAILABLE";
        throw new NominatimPlacesError(code, "OSM place search is unavailable");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new NominatimPlacesError("PROVIDER_HTTP_ERROR", `Nominatim returned HTTP ${response.status}`, {
          retryable: isTransientUpstreamStatus(response.status) || response.status === 429,
        });
      }
      try {
        return transformNominatimPlaces(await response.json(), query);
      } catch (error) {
        if (error instanceof NominatimPlacesError) throw error;
        throw new NominatimPlacesError("PROVIDER_INVALID_JSON", "Nominatim returned invalid JSON");
      }
    },
  };
}
