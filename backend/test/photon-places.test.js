import test from "node:test";
import assert from "node:assert/strict";

import {
  buildPhotonUrl,
  createPhotonPlacesProvider,
  transformPhotonPlaces,
} from "../src/photon-places.js";

function samplePayload() {
  return {
    features: [
      {
        geometry: { type: "Point", coordinates: [117.1140604, 36.6567297] },
        properties: {
          osm_type: "W",
          osm_id: 534415097,
          name: "济南奥体中心",
          city: "济南",
          district: "历下区",
          state: "山东省",
          country: "中国",
        },
      },
      {
        geometry: { type: "Point", coordinates: [117.0943431, 36.6552981] },
        properties: { osm_type: "W", osm_id: 1217252443, name: "济南奥体金融中心", city: "济南" },
      },
      // Missing coordinates: must be skipped.
      { geometry: {}, properties: { name: "bad" } },
    ],
  };
}

test("buildPhotonUrl adds query, limit and optional WGS84 location bias", () => {
  const url = buildPhotonUrl({
    keywords: "济南西站",
    origin: { coordinate_system: "WGS84", longitude_deg: 117.0, latitude_deg: 36.65 },
  });
  assert.equal(url.protocol, "https:");
  assert.equal(url.searchParams.get("q"), "济南西站");
  assert.equal(url.searchParams.get("limit"), "12");
  assert.equal(url.searchParams.get("lon"), "117");
  assert.equal(url.searchParams.get("lat"), "36.65");
});

test("buildPhotonUrl rejects short keywords", () => {
  assert.throws(() => buildPhotonUrl({ keywords: "x" }), /at least 2 characters/);
});

test("transformPhotonPlaces maps OSM features to protocol places in WGS84", () => {
  const result = transformPhotonPlaces(samplePayload(), { keywords: "奥体中心" });
  assert.equal(result.protocol_version, 1);
  assert.equal(result.query, "奥体中心");
  assert.equal(result.places.length, 2);
  const first = result.places[0];
  assert.equal(first.name, "济南奥体中心");
  assert.equal(first.display_area, "济南 · 历下区");
  assert.equal(first.location.longitude_deg, 117.1140604);
  assert.equal(first.location.latitude_deg, 36.6567297);
  assert.match(first.id, /^photon-W-534415097$/);
});

test("transformPhotonPlaces adds distance when origin is present", () => {
  const result = transformPhotonPlaces(samplePayload(), {
    keywords: "奥体中心",
    origin: { coordinate_system: "WGS84", longitude_deg: 117.0, latitude_deg: 36.65 },
  });
  assert.ok(result.places[0].distance_m > 0);
});

test("createPhotonPlacesProvider fetches and transforms", async () => {
  const fetchImpl = async () =>
    new Response(JSON.stringify(samplePayload()), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const provider = createPhotonPlacesProvider({ fetchImpl, retryDelayMs: 0 });
  const result = await provider.searchPlaces({ keywords: "奥体中心" });
  assert.equal(result.places.length, 2);
});
