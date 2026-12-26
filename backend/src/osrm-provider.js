import { createHash } from "node:crypto";

import { wgs84ToGcj02 } from "./coordinates.js";
import {
  fetchGetWithTransientRetry,
  isTransientUpstreamStatus,
} from "./upstream-retry.js";

// Public, free, no-registration OSRM demo endpoints backed by OpenStreetMap.
// `router.project-osrm.org` is the official demo server; the second is a
// community OSRM instance. Neither requires an API key.
export const DEFAULT_OSRM_ENDPOINT = "https://router.project-osrm.org/route/v1/driving";
export const FALLBACK_OSRM_ENDPOINT = "https://routing.openstreetmap.de/routed-car/route/v1/driving";

const MAX_POLYLINE_POINTS = 8192;
const MAX_MANEUVERS = 512;

export class OsrmProviderError extends Error {
  constructor(code, message, { retryable = true } = {}) {
    super(message);
    this.name = "OsrmProviderError";
    this.code = code;
    this.retryable = retryable;
  }
}

function compactText(value, maximumLength) {
  if (Array.isArray(value)) value = value.join(" / ");
  return String(value ?? "").trim().slice(0, maximumLength);
}

function rounded(value, digits = 2) {
  return Number(value.toFixed(digits));
}

function nonNegativeNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : fallback;
}

function formatPoint(point) {
  return `${Number(point.longitude_deg).toFixed(6)},${Number(point.latitude_deg).toFixed(6)}`;
}

export function buildOsrmUrl(request, { endpoint = DEFAULT_OSRM_ENDPOINT } = {}) {
  const origin = formatPoint(request.origin);
  const destination = formatPoint(request.destination);
  const url = new URL(`${endpoint}/${origin};${destination}`);
  if (url.protocol !== "https:") {
    throw new OsrmProviderError("SERVER_MISCONFIGURED", "OSRM endpoint must use HTTPS", {
      retryable: false,
    });
  }
  url.searchParams.set("overview", "full");
  url.searchParams.set("geometries", "geojson");
  url.searchParams.set("steps", "true");
  url.searchParams.set("alternatives", "true");
  return url;
}

// OSRM expresses a maneuver as (type, modifier) at the start of a step.
// Map that onto the fixed protocol v1 maneuver enum. Direction-agnostic
// U-turns use the left variant, matching the existing fixture vocabulary.
export function mapOsrmManeuver(type, modifier = "") {
  const normalizedType = compactText(type, 32).toLowerCase();
  const normalizedModifier = compactText(modifier, 32).toLowerCase();

  if (normalizedType === "arrive" || normalizedType === "destination") return "arrive";
  if (/roundabout|rotary/.test(normalizedType)) {
    if (/exit/.test(normalizedType)) return "exit";
    return "roundabout";
  }
  if (/^u.?turn$|uturn/.test(normalizedModifier)) return "u_turn_left";
  if (/sharp left/.test(normalizedModifier)) return "sharp_left";
  if (/sharp right/.test(normalizedModifier)) return "sharp_right";
  if (/slight left/.test(normalizedModifier)) return "slight_left";
  if (/slight right/.test(normalizedModifier)) return "slight_right";
  if (normalizedModifier === "left") return "left";
  if (normalizedModifier === "right") return "right";
  // depart, continue, new name, merge, on/off ramp, fork, end of road,
  // use lane, straight, notification — all map to "continue".
  return "continue";
}

const INSTRUCTION_TEXT = {
  arrive: "到达目的地",
  exit: "驶出环岛",
  roundabout: "进入环岛",
  u_turn_left: "掉头",
  u_turn_right: "掉头",
  sharp_left: "急左转",
  sharp_right: "急右转",
  slight_left: "稍向左转",
  slight_right: "稍向右转",
  left: "左转",
  right: "右转",
  continue: "继续行驶",
  unknown: "",
};

function instructionFor(type, roadName) {
  const base = INSTRUCTION_TEXT[type] ?? "";
  return roadName ? `${base}进入${roadName}` : base;
}

// Evenly thin an oversized polyline while keeping the first and last points,
// so the route still starts at origin and ends at destination.
function thinPolyline(points, maximum) {
  if (points.length <= maximum) return points;
  const result = [];
  const lastIndex = points.length - 1;
  for (let i = 0; i < maximum; i += 1) {
    result.push(points[Math.round((i * lastIndex) / (maximum - 1))]);
  }
  return result;
}

function assertOsrmSuccess(payload) {
  if (!payload || typeof payload !== "object") {
    throw new OsrmProviderError("INVALID_RESPONSE", "OSRM returned a non-object response", {
      retryable: true,
    });
  }
  if (String(payload.code) !== "Ok") {
    const code = compactText(payload.code, 24) || "UNKNOWN";
    throw new OsrmProviderError(`OSRM_${code}`, `OSRM route planning failed (${code})`, {
      retryable: code !== "NoRoute" && code !== "NoSegment",
    });
  }
}

function routeIdentifier(polyline, totalDistanceM, totalDurationS) {
  const signature = JSON.stringify({ polyline, totalDistanceM, totalDurationS });
  return `osrm-${createHash("sha256").update(signature).digest("hex").slice(0, 20)}`;
}

/**
 * Converts one OSRM route (WGS84 GeoJSON) into the shared protocol v1 route
 * bundle. Geometry is transformed to GCJ-02 so it aligns with the GCJ-02 map
 * tiles rendered on the round screen. No OSRM field escapes this function.
 */
export function transformOsrmRoute(payload, { generatedAtMs = Date.now(), routeIndex = 0 } = {}) {
  assertOsrmSuccess(payload);
  const routes = payload.routes;
  if (!Array.isArray(routes) || !routes[routeIndex]) {
    throw new OsrmProviderError("NO_ROUTE", "OSRM returned no usable route");
  }
  const route = routes[routeIndex];

  const coordinates = route.geometry?.coordinates;
  if (!Array.isArray(coordinates)) {
    throw new OsrmProviderError("INVALID_POLYLINE", "OSRM route is missing geometry");
  }
  const polyline = [];
  for (const pair of coordinates) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const longitudeDeg = Number(pair[0]);
    const latitudeDeg = Number(pair[1]);
    if (!Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg)) continue;
    const gcj02 = wgs84ToGcj02({ longitude_deg: longitudeDeg, latitude_deg: latitudeDeg });
    const point = {
      longitude_deg: gcj02.longitude_deg,
      latitude_deg: gcj02.latitude_deg,
    };
    const previous = polyline.at(-1);
    if (!previous || previous.longitude_deg !== point.longitude_deg ||
        previous.latitude_deg !== point.latitude_deg) {
      polyline.push(point);
    }
  }
  const boundedPolyline = thinPolyline(polyline, MAX_POLYLINE_POINTS);
  if (boundedPolyline.length < 2) {
    throw new OsrmProviderError("INVALID_POLYLINE", "OSRM route has fewer than two points");
  }

  const legs = Array.isArray(route.legs) ? route.legs : [];
  const steps = legs.flatMap((leg) => (Array.isArray(leg.steps) ? leg.steps : []));
  if (steps.length > MAX_MANEUVERS) {
    throw new OsrmProviderError("ROUTE_TOO_LARGE", "OSRM route has too many steps");
  }

  const maneuvers = [];
  let offsetM = 0;
  for (const [index, step] of steps.entries()) {
    const maneuver = step.maneuver && typeof step.maneuver === "object" ? step.maneuver : {};
    const type = mapOsrmManeuver(maneuver.type, maneuver.modifier);
    const roadName = compactText(step.name, 96);
    const exitValue = Number(maneuver.exit);
    maneuvers.push({
      id: index + 1,
      type,
      // OSRM: the maneuver executes at the start of this step, i.e. after
      // all preceding steps have been travelled.
      route_offset_m: rounded(offsetM),
      road_name: roadName,
      instruction: compactText(instructionFor(type, roadName), 256),
      roundabout_exit:
        Number.isFinite(exitValue) && exitValue > 0 ? Math.min(32, Math.trunc(exitValue)) : 0,
    });
    offsetM += nonNegativeNumber(step.distance);
  }

  const totalDistanceM = nonNegativeNumber(route.distance, offsetM) || offsetM;
  const totalDurationS = Math.round(nonNegativeNumber(route.duration));
  const integerGeneratedAtMs = Math.max(0, Math.trunc(finiteNumber(generatedAtMs)));

  return {
    schema_version: 1,
    route_id: routeIdentifier(boundedPolyline, totalDistanceM, totalDurationS),
    provider: "osrm",
    coordinate_system: "GCJ-02",
    generated_at_ms: integerGeneratedAtMs,
    total_distance_m: rounded(totalDistanceM),
    total_duration_s: totalDurationS,
    polyline: boundedPolyline,
    maneuvers,
    // The free OSRM endpoints do not expose live traffic; an empty array is
    // valid under protocol v1 and the app simply renders no congestion band.
    traffic: [],
  };
}

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function transformOsrmRouteOptions(
  payload,
  { generatedAtMs = Date.now(), maximumRoutes = 3 } = {},
) {
  assertOsrmSuccess(payload);
  const routes = Array.isArray(payload.routes) ? payload.routes : [];
  const count = Math.min(Math.max(1, Math.trunc(maximumRoutes)), 3, routes.length);
  return Array.from({ length: count }, (_, routeIndex) =>
    transformOsrmRoute(payload, { generatedAtMs, routeIndex }),
  );
}

export function createOsrmProvider({
  fetchImpl = globalThis.fetch,
  endpoint = DEFAULT_OSRM_ENDPOINT,
  fallbackEndpoint = FALLBACK_OSRM_ENDPOINT,
  timeoutMs = 9000,
  maxAttempts = 3,
  retryDelayMs = 100,
  clock = Date.now,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("fetchImpl must be a function");
  }

  async function fetchPayload(request, { signal } = {}) {
    const urls = [endpoint, fallbackEndpoint].filter(Boolean);
    let lastError;
    for (const candidate of urls) {
      const url = buildOsrmUrl(request, { endpoint: candidate });
      const deadline = AbortSignal.timeout(timeoutMs);
      const signals = [deadline];
      if (signal) signals.push(signal);
      const requestSignal = AbortSignal.any(signals);
      try {
        const response = await fetchGetWithTransientRetry(fetchImpl, url, {
          // Public OSRM instances reject requests without a descriptive UA
          // (Cloudflare's default outbound header is empty → HTTP 403).
          headers: {
            Accept: "application/json",
            "User-Agent": "MotoGPSNavigator/1.0 (+OSM routing client)",
          },
          signal: requestSignal,
          maxAttempts,
          retryDelayMs,
        });
        if (!response.ok) {
          await response.body?.cancel();
          lastError = new OsrmProviderError(
            "PROVIDER_HTTP_ERROR",
            `OSRM returned HTTP ${response.status}`,
            { retryable: isTransientUpstreamStatus(response.status) || response.status === 429 },
          );
          continue;
        }
        try {
          return await response.json();
        } catch {
          throw new OsrmProviderError("PROVIDER_INVALID_JSON", "OSRM returned invalid JSON");
        }
      } catch (error) {
        if (error instanceof OsrmProviderError && error.code === "SERVER_MISCONFIGURED") throw error;
        if (deadline.aborted || error?.name === "TimeoutError") {
          lastError = new OsrmProviderError("PROVIDER_TIMEOUT", "OSRM route service timed out");
        } else if (error instanceof OsrmProviderError) {
          lastError = error;
        } else {
          lastError = new OsrmProviderError("PROVIDER_UNAVAILABLE", "OSRM route service is unavailable");
        }
      }
    }
    throw lastError ?? new OsrmProviderError("PROVIDER_UNAVAILABLE", "OSRM route service is unavailable");
  }

  return {
    async planRoute(request, options = {}) {
      const payload = await fetchPayload(request, options);
      return transformOsrmRoute(payload, { generatedAtMs: clock() });
    },
    async planRouteOptions(request, options = {}) {
      const payload = await fetchPayload(request, options);
      return transformOsrmRouteOptions(payload, { generatedAtMs: clock() });
    },
  };
}
