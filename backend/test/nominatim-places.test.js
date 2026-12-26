import test from "node:test";
import assert from "node:assert/strict";

import {
  buildNominatimUrl,
  createNominatimPlacesProvider,
  transformNominatimPlaces,
} from "../src/nominatim-places.js";
import { createOsmPlacesProvider } from "../src/osm-places.js";

function samplePayload() {
  return [
    {
      osm_type: "W", osm_id: 956580587, lat: "36.6687169", lon: "117.0000048",
      name: "济南站", display_name: "济南站, 车站街, 天桥区, 济南市, 山东省, 中国",
      address: { road: "车站街", city: "济南市", district: "天桥区", state: "山东省" },
    },
    {
      osm_type: "N", osm_id: 269797019, lat: "36.6708478", lon: "116.9851524",
      name: "济南", display_name: "济南, 济南站北广场, 天桥区, 济南市, 山东省, 中国",
      address: { city: "济南市", state: "山东省" },
    },
    { osm_type: "W", osm_id: 1, lat: "bad", lon: "117.0", name: "bad" },
  ];
}

test("buildNominatimUrl sets Chinese language, format, limit and optional viewbox", () => {
  const url = buildNominatimUrl({
    keywords: "济南西站",
    origin: { coordinate_system: "WGS84", longitude_deg: 117.0, latitude_deg: 36.65 },
  });
  assert.equal(url.protocol, "https:");
  assert.equal(url.searchParams.get("q"), "济南西站");
  assert.equal(url.searchParams.get("accept-language"), "zh");
  assert.equal(url.searchParams.get("format"), "jsonv2");
  assert.equal(url.searchParams.get("limit"), "12");
  assert.ok(url.searchParams.get("viewbox"));
});

test("buildNominatimUrl rejects short keywords", () => {
  assert.throws(() => buildNominatimUrl({ keywords: "x" }), /at least 2 characters/);
});

test("transformNominatimPlaces maps results to protocol places in WGS84", () => {
  const result = transformNominatimPlaces(samplePayload(), { keywords: "济南站" });
  assert.equal(result.protocol_version, 1);
  assert.equal(result.query, "济南站");
  assert.equal(result.places.length, 2);
  const first = result.places[0];
  assert.equal(first.name, "济南站");
  assert.equal(first.display_area, "济南市 · 天桥区");
  assert.equal(first.location.longitude_deg, 117.0000048);
  assert.equal(first.location.latitude_deg, 36.6687169);
  assert.match(first.id, /^nominatim-W-956580587$/);
});

test("transformNominatimPlaces adds distance when origin is present", () => {
  const result = transformNominatimPlaces(samplePayload(), {
    keywords: "济南站",
    origin: { coordinate_system: "WGS84", longitude_deg: 117.0, latitude_deg: 36.65 },
  });
  assert.ok(result.places[0].distance_m > 0);
});

test("createNominatimPlacesProvider fetches and transforms", async () => {
  const fetchImpl = async () =>
    new Response(JSON.stringify(samplePayload()), {
      status: 200, headers: { "content-type": "application/json" },
    });
  const provider = createNominatimPlacesProvider({ fetchImpl, retryDelayMs: 0 });
  const result = await provider.searchPlaces({ keywords: "济南站" });
  assert.equal(result.places.length, 2);
});

test("createOsmPlacesProvider falls back to Nominatim when Photon fails", async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.includes("photon.komoot.io")) return new Response("blocked", { status: 521 });
    return new Response(JSON.stringify(samplePayload()), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  const provider = createOsmPlacesProvider({ fetchImpl });
  // Photon retries 3x with tiny delay, then Nominatim takes over.
  const result = await provider.searchPlaces({ keywords: "济南站" });
  assert.equal(result.places.length, 2);
  assert.match(result.places[0].id, /^nominatim-/);
});

test("createOsmPlacesProvider uses Photon when it succeeds", async () => {
  const photonPayload = { features: [{
    geometry: { type: "Point", coordinates: [117.11, 36.65] },
    properties: { osm_type: "W", osm_id: 42, name: "趵突泉", city: "济南" },
  }] };
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.includes("photon.komoot.io")) {
      return new Response(JSON.stringify(photonPayload), {
        status: 200, headers: { "content-type": "application/json" },
      });
    }
    throw new Error("Nominatim should not be called when Photon succeeds");
  };
  const provider = createOsmPlacesProvider({ fetchImpl });
  const result = await provider.searchPlaces({ keywords: "趵突泉" });
  assert.equal(result.places.length, 1);
  assert.match(result.places[0].id, /^photon-/);
});
