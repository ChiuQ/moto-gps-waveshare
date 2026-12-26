import {
  fetchGetWithTransientRetry,
  isTransientUpstreamStatus,
} from "./upstream-retry.js";

// Photon is a free OpenStreetMap geocoder (komoot). No registration or API key.
// It supports Chinese queries against OSM names directly, so `lang=zh` is not
// used (Photon only ships de/en/fr localisations; place names come from OSM).
export const DEFAULT_PHOTON_ENDPOINT = "https://photon.komoot.io/api/";
const MAX_RESULTS = 12;
// A descriptive User-Agent avoids being rejected by edge protection in front of
// public OSM services when requests originate from datacenter IPs (Workers).
const USER_AGENT = "MotoGpsGateway/1.0 (OSM geocoding; +https://www.openstreetmap.org/copyright)";

export class PhotonPlacesError extends Error {
  constructor(code, message, { retryable = true } = {}) {
    super(message);
    this.name = "PhotonPlacesError";
    this.code = code;
    this.retryable = retryable;
  }
}

function compactText(value, maximumLength) {
  return String(value ?? "").trim().slice(0, maximumLength);
}

export function buildPhotonUrl(query, { endpoint = DEFAULT_PHOTON_ENDPOINT } = {}) {
  const keywords = compactText(query?.keywords, 80);
  if (keywords.length < 2) {
    throw new PhotonPlacesError("INVALID_REQUEST", "keywords must contain at least 2 characters", {
      retryable: false,
    });
  }
  const url = new URL(endpoint);
  if (url.protocol !== "https:") {
    throw new PhotonPlacesError("SERVER_MISCONFIGURED", "Photon endpoint must use HTTPS", {
      retryable: false,
    });
  }
  url.searchParams.set("q", keywords);
  url.searchParams.set("limit", String(MAX_RESULTS));
  // Photon accepts WGS84 lat/lon as a location bias so nearby results rank first.
  const origin = query?.origin;
  if (origin) {
    const longitudeDeg = Number(origin.longitude_deg);
    const latitudeDeg = Number(origin.latitude_deg);
    if (
      origin.coordinate_system === "WGS84" &&
      Number.isFinite(longitudeDeg) && Number.isFinite(latitudeDeg)
    ) {
      url.searchParams.set("lon", String(longitudeDeg));
      url.searchParams.set("lat", String(latitudeDeg));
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

export function transformPhotonPlaces(payload, query) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.features)) {
    throw new PhotonPlacesError("INVALID_RESPONSE", "Photon returned an invalid response");
  }
  const origin = parseWgs84Origin(query?.origin);
  const places = [];
  for (const feature of payload.features) {
    if (!feature || typeof feature !== "object") continue;
    const coordinates = feature.geometry?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) continue;
    const longitudeDeg = Number(coordinates[0]);
    const latitudeDeg = Number(coordinates[1]);
    if (
      !Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg) ||
      Math.abs(longitudeDeg) > 180 || Math.abs(latitudeDeg) > 90
    ) continue;

    const properties = feature.properties ?? {};
    const name = compactText(properties.name, 96);
    const street = compactText(properties.street, 96);
    const housenumber = compactText(properties.housenumber, 32);
    const city = compactText(properties.city, 32);
    const district = compactText(properties.district, 32);
    const state = compactText(properties.state, 32);
    const country = compactText(properties.country, 32);

    const addressParts = [state, city, district, street, housenumber].filter(Boolean);
    const displayName = name || street || addressParts[0];
    if (!displayName) continue;

    const osmType = compactText(properties.osm_type, 8) || "x";
    const osmId = compactText(properties.osm_id, 24) || "0";
    const point = { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
    const place = {
      id: `photon-${osmType}-${osmId}`.slice(0, 64),
      name: displayName,
      address: compactText(addressParts.join(" "), 160),
      city,
      district,
      display_area: [city, district].filter(Boolean).join(" · "),
      // Photon geometry is WGS84, matching the place-search protocol contract.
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

export function createPhotonPlacesProvider({
  fetchImpl = globalThis.fetch,
  endpoint = DEFAULT_PHOTON_ENDPOINT,
  timeoutMs = 7000,
  maxAttempts = 3,
  retryDelayMs = 100,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("fetchImpl must be a function");
  }
  return {
    async searchPlaces(query, { signal } = {}) {
      const url = buildPhotonUrl(query, { endpoint });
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
        throw new PhotonPlacesError(code, "OSM place search is unavailable");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new PhotonPlacesError("PROVIDER_HTTP_ERROR", `Photon returned HTTP ${response.status}`, {
          retryable: isTransientUpstreamStatus(response.status) || response.status === 429,
        });
      }
      try {
        return transformPhotonPlaces(await response.json(), query);
      } catch (error) {
        if (error instanceof PhotonPlacesError) throw error;
        throw new PhotonPlacesError("PROVIDER_INVALID_JSON", "Photon returned invalid JSON");
      }
    },
  };
}
