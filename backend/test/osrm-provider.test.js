import test from "node:test";
import assert from "node:assert/strict";

import {
  buildOsrmUrl,
  createOsrmProvider,
  mapOsrmManeuver,
  transformOsrmRoute,
  transformOsrmRouteOptions,
} from "../src/osrm-provider.js";
import { gcj02ToWgs84 } from "../src/coordinates.js";

const request = {
  protocol_version: 1,
  request_id: 7,
  route_mode: "driving",
  origin: { coordinate_system: "WGS84", longitude_deg: 117.0, latitude_deg: 36.65 },
  destination: { coordinate_system: "WGS84", longitude_deg: 117.05, latitude_deg: 36.68 },
  is_reroute: false,
};

function samplePayload() {
  return {
    code: "Ok",
    routes: [
      {
        distance: 7518.5,
        duration: 484.6,
        geometry: {
          type: "LineString",
          coordinates: [[117.0, 36.65], [117.02, 36.66], [117.05, 36.68]],
        },
        legs: [
          {
            steps: [
              { distance: 61.2, name: "", maneuver: { type: "depart" } },
              { distance: 162.1, name: "经十路", maneuver: { type: "turn", modifier: "right" } },
              { distance: 195, name: "奥体西路", maneuver: { type: "turn", modifier: "left" } },
              { distance: 100, name: "", maneuver: { type: "roundabout", exit: 3 } },
              { distance: 0, name: "", maneuver: { type: "arrive" } },
            ],
          },
        ],
      },
    ],
  };
}

test("buildOsrmUrl uses driving profile, geojson full geometry and steps", () => {
  const url = buildOsrmUrl(request);
  assert.equal(url.protocol, "https:");
  assert.match(url.pathname, /\/117\.000000,36\.650000;117\.050000,36\.680000$/);
  assert.equal(url.searchParams.get("overview"), "full");
  assert.equal(url.searchParams.get("geometries"), "geojson");
  assert.equal(url.searchParams.get("steps"), "true");
  assert.equal(url.searchParams.get("alternatives"), "true");
});

test("mapOsrmManeuver maps OSRM types/modifiers to protocol enum", () => {
  assert.equal(mapOsrmManeuver("arrive"), "arrive");
  assert.equal(mapOsrmManeuver("turn", "right"), "right");
  assert.equal(mapOsrmManeuver("turn", "slight left"), "slight_left");
  assert.equal(mapOsrmManeuver("turn", "uturn"), "u_turn_left");
  assert.equal(mapOsrmManeuver("roundabout"), "roundabout");
  assert.equal(mapOsrmManeuver("exit roundabout"), "exit");
  assert.equal(mapOsrmManeuver("on ramp", "slight right"), "slight_right");
  assert.equal(mapOsrmManeuver("depart"), "continue");
});

test("transformOsrmRoute converts WGS84 geometry to GCJ-02 and preserves protocol v1 shape", () => {
  const route = transformOsrmRoute(samplePayload(), { generatedAtMs: 1000 });
  assert.equal(route.schema_version, 1);
  assert.equal(route.provider, "osrm");
  assert.equal(route.coordinate_system, "GCJ-02");
  assert.equal(route.generated_at_ms, 1000);
  assert.equal(route.total_distance_m, 7518.5);
  assert.equal(route.total_duration_s, 485);
  assert.ok(route.route_id.startsWith("osrm-"));
  assert.equal(route.polyline.length, 3);
  // GCJ-02 point differs from the input WGS84 point inside mainland China.
  assert.notEqual(route.polyline[0].longitude_deg, 117.0);
  // Round-tripping back through the inverse transform lands on the source WGS84 point.
  const back = gcj02ToWgs84(route.polyline[0]);
  assert.ok(Math.abs(back.longitude_deg - 117.0) < 1e-4);
  assert.ok(Math.abs(back.latitude_deg - 36.65) < 1e-4);
  assert.deepEqual(route.traffic, []);
});

test("maneuvers use step-start offsets, road names and instruction text", () => {
  const route = transformOsrmRoute(samplePayload(), { generatedAtMs: 0 });
  assert.equal(route.maneuvers.length, 5);
  assert.equal(route.maneuvers[0].type, "continue");
  assert.equal(route.maneuvers[0].route_offset_m, 0);
  assert.equal(route.maneuvers[1].type, "right");
  assert.equal(route.maneuvers[1].route_offset_m, 61.2);
  assert.equal(route.maneuvers[1].road_name, "经十路");
  assert.match(route.maneuvers[1].instruction, /右转/);
  assert.equal(route.maneuvers[3].type, "roundabout");
  assert.equal(route.maneuvers[3].roundabout_exit, 3);
  assert.equal(route.maneuvers[4].type, "arrive");
  assert.equal(route.maneuvers[4].route_offset_m, 518.3);
});

test("transformOsrmRouteOptions returns up to three routes", () => {
  const payload = samplePayload();
  payload.routes.push(structuredClone(payload.routes[0]));
  const routes = transformOsrmRouteOptions(payload, { generatedAtMs: 0 });
  assert.equal(routes.length, 2);
});

test("transformOsrmRoute rejects non-Ok responses", () => {
  assert.throws(() => transformOsrmRoute({ code: "NoRoute" }), /OSRM route planning failed/);
});

test("createOsrmProvider fetches, transforms and falls back to secondary endpoint", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const href = typeof url === "string" ? url : url.url ?? String(url);
    calls.push(href);
    if (href.includes("project-osrm")) return new Response("", { status: 503 });
    return new Response(JSON.stringify(samplePayload()), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const provider = createOsrmProvider({ fetchImpl, retryDelayMs: 0, timeoutMs: 500 });
  const route = await provider.planRoute(request);
  assert.equal(route.provider, "osrm");
  assert.ok(calls.some((href) => href.includes("routing.openstreetmap.de")));
});
