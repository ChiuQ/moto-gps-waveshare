// Optional in-isolate cache used when no R2 bucket is bound. This keeps the
// free, no-account deployment working: map tiles and Protomaps source metadata
// are cached for the lifetime of the Worker isolate. The cache is not durable
// across isolate restarts, but it requires no signup, no card and no bucket,
// and a cache miss simply re-fetches the real OSM data from Protomaps.

const tiles = new Map();
const sources = new Map();

export function createMemoryStorage() {
  const cache = {
    ready: Promise.resolve(),
    lastError: null,
    async get(name, { z, x, y }) {
      const value = tiles.get(name);
      if (!value) return null;
      if (value.schema_version !== 1 || value.coordinate_system !== "GCJ-02" ||
          value.tile?.z !== z || value.tile?.x !== x || value.tile?.y !== y ||
          !Array.isArray(value.roads) || !Array.isArray(value.buildings)) return null;
      return value;
    },
    async put(name, value) {
      tiles.set(name, value);
      cache.lastError = null;
    },
    status() {
      return { storage: "memory", last_error: cache.lastError };
    },
  };
  return {
    cache,
    readSource: async (namespace) => sources.get(namespace) ?? null,
    writeSource: async (namespace, value) => { sources.set(namespace, value); },
  };
}
