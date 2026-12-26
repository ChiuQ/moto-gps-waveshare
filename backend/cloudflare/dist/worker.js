var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
import { AsyncLocalStorage } from "node:async_hooks";
import { handleAsNodeRequest } from "cloudflare:node";

// ../src/gateway.js
import { createServer } from "node:http";
import { promisify as promisify2 } from "node:util";
import { gzip } from "node:zlib";

// ../src/validation.js
var REQUEST_KEYS = /* @__PURE__ */ new Set([
  "protocol_version",
  "request_id",
  "route_mode",
  "origin",
  "destination",
  "is_reroute",
  "previous_route_id",
  "destination_poi_id"
]);
var POINT_KEYS = /* @__PURE__ */ new Set(["coordinate_system", "longitude_deg", "latitude_deg"]);
var ProtocolValidationError = class extends Error {
  static {
    __name(this, "ProtocolValidationError");
  }
  constructor(message) {
    super(message);
    this.name = "ProtocolValidationError";
    this.code = "INVALID_REQUEST";
    this.retryable = false;
  }
};
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
__name(isPlainObject, "isPlainObject");
function rejectUnknownKeys(value, allowedKeys, label) {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) {
      throw new ProtocolValidationError(`${label} contains unsupported field: ${key}`);
    }
  }
}
__name(rejectUnknownKeys, "rejectUnknownKeys");
function validateWgs84Point(value, label) {
  if (!isPlainObject(value)) {
    throw new ProtocolValidationError(`${label} must be an object`);
  }
  rejectUnknownKeys(value, POINT_KEYS, label);
  if (value.coordinate_system !== "WGS84") {
    throw new ProtocolValidationError(`${label}.coordinate_system must be WGS84`);
  }
  if (!Number.isFinite(value.longitude_deg) || value.longitude_deg < -180 || value.longitude_deg > 180) {
    throw new ProtocolValidationError(`${label}.longitude_deg is out of range`);
  }
  if (!Number.isFinite(value.latitude_deg) || value.latitude_deg < -90 || value.latitude_deg > 90) {
    throw new ProtocolValidationError(`${label}.latitude_deg is out of range`);
  }
}
__name(validateWgs84Point, "validateWgs84Point");
function validRequestId(value) {
  return Number.isInteger(value) && value >= 1 && value <= 4294967295;
}
__name(validRequestId, "validRequestId");
function validateRouteRequest(value) {
  if (!isPlainObject(value)) {
    throw new ProtocolValidationError("request body must be an object");
  }
  rejectUnknownKeys(value, REQUEST_KEYS, "request");
  if (value.protocol_version !== 1) {
    throw new ProtocolValidationError("protocol_version must be 1");
  }
  if (!validRequestId(value.request_id)) {
    throw new ProtocolValidationError("request_id must be a non-zero uint32");
  }
  if (value.route_mode !== "driving") {
    throw new ProtocolValidationError("route_mode must be driving");
  }
  if (typeof value.is_reroute !== "boolean") {
    throw new ProtocolValidationError("is_reroute must be a boolean");
  }
  if (value.previous_route_id !== void 0) {
    if (typeof value.previous_route_id !== "string" || value.previous_route_id.length < 1 || value.previous_route_id.length > 96) {
      throw new ProtocolValidationError("previous_route_id must contain 1 to 96 characters");
    }
  }
  if (value.destination_poi_id !== void 0) {
    if (typeof value.destination_poi_id !== "string" || value.destination_poi_id.length < 1 || value.destination_poi_id.length > 64) {
      throw new ProtocolValidationError("destination_poi_id must contain 1 to 64 characters");
    }
  }
  validateWgs84Point(value.origin, "origin");
  validateWgs84Point(value.destination, "destination");
  return value;
}
__name(validateRouteRequest, "validateRouteRequest");

// ../src/map-tiles.js
import { createHash } from "node:crypto";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import { readFile as readFile2, rename as rename2, writeFile as writeFile2 } from "node:fs/promises";
import { join as join2, resolve } from "node:path";

// ../node_modules/fflate/esm/browser.js
var u8 = Uint8Array;
var u16 = Uint16Array;
var i32 = Int32Array;
var fleb = new u8([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  2,
  2,
  2,
  2,
  3,
  3,
  3,
  3,
  4,
  4,
  4,
  4,
  5,
  5,
  5,
  5,
  0,
  /* unused */
  0,
  0,
  /* impossible */
  0
]);
var fdeb = new u8([
  0,
  0,
  0,
  0,
  1,
  1,
  2,
  2,
  3,
  3,
  4,
  4,
  5,
  5,
  6,
  6,
  7,
  7,
  8,
  8,
  9,
  9,
  10,
  10,
  11,
  11,
  12,
  12,
  13,
  13,
  /* unused */
  0,
  0
]);
var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
var freb = /* @__PURE__ */ __name(function(eb, start) {
  var b2 = new u16(31);
  for (var i2 = 0; i2 < 31; ++i2) {
    b2[i2] = start += 1 << eb[i2 - 1];
  }
  var r = new i32(b2[30]);
  for (var i2 = 1; i2 < 30; ++i2) {
    for (var j2 = b2[i2]; j2 < b2[i2 + 1]; ++j2) {
      r[j2] = j2 - b2[i2] << 5 | i2;
    }
  }
  return { b: b2, r };
}, "freb");
var _a = freb(fleb, 2);
var fl = _a.b;
var revfl = _a.r;
fl[28] = 258, revfl[258] = 28;
var _b = freb(fdeb, 0);
var fd = _b.b;
var revfd = _b.r;
var rev = new u16(32768);
for (i = 0; i < 32768; ++i) {
  x = (i & 43690) >> 1 | (i & 21845) << 1;
  x = (x & 52428) >> 2 | (x & 13107) << 2;
  x = (x & 61680) >> 4 | (x & 3855) << 4;
  rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
}
var x;
var i;
var hMap = /* @__PURE__ */ __name((function(cd, mb, r) {
  var s = cd.length;
  var i2 = 0;
  var l = new u16(mb);
  for (; i2 < s; ++i2) {
    if (cd[i2])
      ++l[cd[i2] - 1];
  }
  var le = new u16(mb);
  for (i2 = 1; i2 < mb; ++i2) {
    le[i2] = le[i2 - 1] + l[i2 - 1] << 1;
  }
  var co;
  if (r) {
    co = new u16(1 << mb);
    var rvb = 15 - mb;
    for (i2 = 0; i2 < s; ++i2) {
      if (cd[i2]) {
        var sv = i2 << 4 | cd[i2];
        var r_1 = mb - cd[i2];
        var v2 = le[cd[i2] - 1]++ << r_1;
        for (var m = v2 | (1 << r_1) - 1; v2 <= m; ++v2) {
          co[rev[v2] >> rvb] = sv;
        }
      }
    }
  } else {
    co = new u16(s);
    for (i2 = 0; i2 < s; ++i2) {
      if (cd[i2]) {
        co[i2] = rev[le[cd[i2] - 1]++] >> 15 - cd[i2];
      }
    }
  }
  return co;
}), "hMap");
var flt = new u8(288);
for (i = 0; i < 144; ++i)
  flt[i] = 8;
var i;
for (i = 144; i < 256; ++i)
  flt[i] = 9;
var i;
for (i = 256; i < 280; ++i)
  flt[i] = 7;
var i;
for (i = 280; i < 288; ++i)
  flt[i] = 8;
var i;
var fdt = new u8(32);
for (i = 0; i < 32; ++i)
  fdt[i] = 5;
var i;
var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1);
var max = /* @__PURE__ */ __name(function(a) {
  var m = a[0];
  for (var i2 = 1; i2 < a.length; ++i2) {
    if (a[i2] > m)
      m = a[i2];
  }
  return m;
}, "max");
var bits = /* @__PURE__ */ __name(function(d2, p, m) {
  var o = p / 8 | 0;
  return (d2[o] | d2[o + 1] << 8) >> (p & 7) & m;
}, "bits");
var bits16 = /* @__PURE__ */ __name(function(d2, p) {
  var o = p / 8 | 0;
  return (d2[o] | d2[o + 1] << 8 | d2[o + 2] << 16) >> (p & 7);
}, "bits16");
var shft = /* @__PURE__ */ __name(function(p) {
  return (p + 7) / 8 | 0;
}, "shft");
var slc = /* @__PURE__ */ __name(function(v2, s, e) {
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v2.length)
    e = v2.length;
  return new u8(v2.subarray(s, e));
}, "slc");
var ec = [
  "unexpected EOF",
  "invalid block type",
  "invalid length/literal",
  "invalid distance",
  "stream finished",
  "no stream handler",
  ,
  // determined by compression function
  "no callback",
  "invalid UTF-8 data",
  "extra field too long",
  "date not in range 1980-2099",
  "filename too long",
  "stream finishing",
  "invalid zip data"
  // determined by unknown compression method
];
var err = /* @__PURE__ */ __name(function(ind, msg, nt) {
  var e = new Error(msg || ec[ind]);
  e.code = ind;
  if (Error.captureStackTrace)
    Error.captureStackTrace(e, err);
  if (!nt)
    throw e;
  return e;
}, "err");
var inflt = /* @__PURE__ */ __name(function(dat, st, buf, dict) {
  var sl = dat.length, dl = dict ? dict.length : 0;
  if (!sl || st.f && !st.l)
    return buf || new u8(0);
  var noBuf = !buf;
  var resize = noBuf || st.i != 2;
  var noSt = st.i;
  if (noBuf)
    buf = new u8(sl * 3);
  var cbuf = /* @__PURE__ */ __name(function(l2) {
    var bl = buf.length;
    if (l2 > bl) {
      var nbuf = new u8(Math.max(bl * 2, l2));
      nbuf.set(buf);
      buf = nbuf;
    }
  }, "cbuf");
  var final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
  var tbts = sl * 8;
  do {
    if (!lm) {
      final = bits(dat, pos, 1);
      var type = bits(dat, pos + 1, 3);
      pos += 3;
      if (!type) {
        var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
        if (t > sl) {
          if (noSt)
            err(0);
          break;
        }
        if (resize)
          cbuf(bt + l);
        buf.set(dat.subarray(s, t), bt);
        st.b = bt += l, st.p = pos = t * 8, st.f = final;
        continue;
      } else if (type == 1)
        lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
      else if (type == 2) {
        var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4;
        var tl = hLit + bits(dat, pos + 5, 31) + 1;
        pos += 14;
        var ldt = new u8(tl);
        var clt = new u8(19);
        for (var i2 = 0; i2 < hcLen; ++i2) {
          clt[clim[i2]] = bits(dat, pos + i2 * 3, 7);
        }
        pos += hcLen * 3;
        var clb = max(clt), clbmsk = (1 << clb) - 1;
        var clm = hMap(clt, clb, 1);
        for (var i2 = 0; i2 < tl; ) {
          var r = clm[bits(dat, pos, clbmsk)];
          pos += r & 15;
          var s = r >> 4;
          if (s < 16) {
            ldt[i2++] = s;
          } else {
            var c = 0, n = 0;
            if (s == 16)
              n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i2 - 1];
            else if (s == 17)
              n = 3 + bits(dat, pos, 7), pos += 3;
            else if (s == 18)
              n = 11 + bits(dat, pos, 127), pos += 7;
            while (n--)
              ldt[i2++] = c;
          }
        }
        var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
        lbt = max(lt);
        dbt = max(dt);
        lm = hMap(lt, lbt, 1);
        dm = hMap(dt, dbt, 1);
      } else
        err(1);
      if (pos > tbts) {
        if (noSt)
          err(0);
        break;
      }
    }
    if (resize)
      cbuf(bt + 131072);
    var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1;
    var lpos = pos;
    for (; ; lpos = pos) {
      var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
      pos += c & 15;
      if (pos > tbts) {
        if (noSt)
          err(0);
        break;
      }
      if (!c)
        err(2);
      if (sym < 256)
        buf[bt++] = sym;
      else if (sym == 256) {
        lpos = pos, lm = null;
        break;
      } else {
        var add = sym - 254;
        if (sym > 264) {
          var i2 = sym - 257, b2 = fleb[i2];
          add = bits(dat, pos, (1 << b2) - 1) + fl[i2];
          pos += b2;
        }
        var d2 = dm[bits16(dat, pos) & dms], dsym = d2 >> 4;
        if (!d2)
          err(3);
        pos += d2 & 15;
        var dt = fd[dsym];
        if (dsym > 3) {
          var b2 = fdeb[dsym];
          dt += bits16(dat, pos) & (1 << b2) - 1, pos += b2;
        }
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
        if (resize)
          cbuf(bt + 131072);
        var end = bt + add;
        if (bt < dt) {
          var shift = dl - dt, dend = Math.min(dt, end);
          if (shift + bt < 0)
            err(3);
          for (; bt < dend; ++bt)
            buf[bt] = dict[shift + bt];
        }
        for (; bt < end; ++bt)
          buf[bt] = buf[bt - dt];
      }
    }
    st.l = lm, st.p = lpos, st.b = bt, st.f = final;
    if (lm)
      final = 1, st.m = lbt, st.d = dm, st.n = dbt;
  } while (!final);
  return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
}, "inflt");
var et = /* @__PURE__ */ new u8(0);
var gzs = /* @__PURE__ */ __name(function(d2) {
  if (d2[0] != 31 || d2[1] != 139 || d2[2] != 8)
    err(6, "invalid gzip data");
  var flg = d2[3];
  var st = 10;
  if (flg & 4)
    st += (d2[10] | d2[11] << 8) + 2;
  for (var zs = (flg >> 3 & 1) + (flg >> 4 & 1); zs > 0; zs -= !d2[st++])
    ;
  return st + (flg & 2);
}, "gzs");
var gzl = /* @__PURE__ */ __name(function(d2) {
  var l = d2.length;
  return (d2[l - 4] | d2[l - 3] << 8 | d2[l - 2] << 16 | d2[l - 1] << 24) >>> 0;
}, "gzl");
var zls = /* @__PURE__ */ __name(function(d2, dict) {
  if ((d2[0] & 15) != 8 || d2[0] >> 4 > 7 || (d2[0] << 8 | d2[1]) % 31)
    err(6, "invalid zlib data");
  if ((d2[1] >> 5 & 1) == +!dict)
    err(6, "invalid zlib data: " + (d2[1] & 32 ? "need" : "unexpected") + " dictionary");
  return (d2[1] >> 3 & 4) + 2;
}, "zls");
function inflateSync(data, opts) {
  return inflt(data, { i: 2 }, opts && opts.out, opts && opts.dictionary);
}
__name(inflateSync, "inflateSync");
function gunzipSync(data, opts) {
  var st = gzs(data);
  if (st + 8 > data.length)
    err(6, "invalid gzip data");
  return inflt(data.subarray(st, -8), { i: 2 }, opts && opts.out || new u8(gzl(data)), opts && opts.dictionary);
}
__name(gunzipSync, "gunzipSync");
function unzlibSync(data, opts) {
  return inflt(data.subarray(zls(data, opts && opts.dictionary), -4), { i: 2 }, opts && opts.out, opts && opts.dictionary);
}
__name(unzlibSync, "unzlibSync");
function decompressSync(data, opts) {
  return data[0] == 31 && data[1] == 139 && data[2] == 8 ? gunzipSync(data, opts) : (data[0] & 15) != 8 || data[0] >> 4 > 7 || (data[0] << 8 | data[1]) % 31 ? inflateSync(data, opts) : unzlibSync(data, opts);
}
__name(decompressSync, "decompressSync");
var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
var tds = 0;
try {
  td.decode(et, { stream: true });
  tds = 1;
} catch (e) {
}

// ../node_modules/pmtiles/dist/esm/index.js
var j = Object.defineProperty;
var S = Math.pow;
var d = /* @__PURE__ */ __name((o, t) => j(o, "name", { value: t, configurable: true }), "d");
var h = /* @__PURE__ */ __name((o, t, e) => new Promise((r, n) => {
  var s = /* @__PURE__ */ __name((c) => {
    try {
      a(e.next(c));
    } catch (l) {
      n(l);
    }
  }, "s"), i2 = /* @__PURE__ */ __name((c) => {
    try {
      a(e.throw(c));
    } catch (l) {
      n(l);
    }
  }, "i"), a = /* @__PURE__ */ __name((c) => c.done ? r(c.value) : Promise.resolve(c.value).then(s, i2), "a");
  a((e = e.apply(o, t)).next());
}), "h");
var re = d((o, t) => {
  let e = false, r = "", n = L.GridLayer.extend({ createTile: d((s, i2) => {
    let a = document.createElement("img"), c = new AbortController(), l = c.signal;
    return a.cancel = () => {
      c.abort();
    }, e || (o.getHeader().then((u) => {
      u.tileType === 1 || u.tileType === 6 ? console.error("Error: archive contains vector tiles, but leafletRasterLayer is for displaying raster tiles. See https://github.com/protomaps/PMTiles/tree/main/js for details.") : u.tileType === 2 ? r = "image/png" : u.tileType === 3 ? r = "image/jpeg" : u.tileType === 4 ? r = "image/webp" : u.tileType === 5 && (r = "image/avif");
    }), e = true), o.getZxy(s.z, s.x, s.y, l).then((u) => {
      if (u) {
        let m = new Blob([u.data], { type: r }), g = window.URL.createObjectURL(m);
        a.src = g;
      } else a.style.display = "none";
      a.cancel = void 0, i2(void 0, a);
    }).catch((u) => {
      if (u.name !== "AbortError") throw u;
    }), a;
  }, "createTile"), _removeTile: d(function(s) {
    let i2 = this._tiles[s];
    i2 && (i2.el.cancel && i2.el.cancel(), i2.el.src && window.URL.revokeObjectURL(i2.el.src), i2.el.width = 0, i2.el.height = 0, i2.el.deleted = true, L.DomUtil.remove(i2.el), delete this._tiles[s], this.fire("tileunload", { tile: i2.el, coords: this._keyToTileCoords(s) }));
  }, "_removeTile") });
  return new n(t);
}, "leafletRasterLayer");
var z = d((o) => (t, e) => {
  if (e instanceof AbortController) return o(t, e);
  let r = new AbortController();
  return o(t, r).then((n) => e(void 0, n.data, n.cacheControl || "", n.expires || ""), (n) => e(n)).catch((n) => e(n)), { cancel: d(() => r.abort(), "cancel") };
}, "v3compat");
var A = class A2 {
  static {
    __name(this, "A");
  }
  constructor(t) {
    this.tilev4 = d((t2, e) => h(this, null, function* () {
      if (t2.type === "json") {
        let g = t2.url.substr(10), p = this.tiles.get(g);
        if (p || (p = new w(g), this.tiles.set(g, p)), this.metadata) {
          let K = yield p.getTileJson(t2.url);
          return e.signal.throwIfAborted(), { data: K };
        }
        let f = yield p.getHeader();
        return e.signal.throwIfAborted(), (f.minLon >= f.maxLon || f.minLat >= f.maxLat) && console.error(`Bounds of PMTiles archive ${f.minLon},${f.minLat},${f.maxLon},${f.maxLat} are not valid.`), { data: { tiles: [`${t2.url}/{z}/{x}/{y}`], minzoom: f.minZoom, maxzoom: f.maxZoom, bounds: [f.minLon, f.minLat, f.maxLon, f.maxLat] } };
      }
      let r = new RegExp(/pmtiles:\/\/(.+)\/(\d+)\/(\d+)\/(\d+)/), n = t2.url.match(r);
      if (!n) throw new Error("Invalid PMTiles protocol URL");
      let s = n[1], i2 = this.tiles.get(s);
      i2 || (i2 = new w(s), this.tiles.set(s, i2));
      let a = n[2], c = n[3], l = n[4], u = yield i2 == null ? void 0 : i2.getZxy(+a, +c, +l, e.signal);
      if (e.signal.throwIfAborted(), u) return { data: new Uint8Array(u.data), cacheControl: u.cacheControl, expires: u.expires };
      let m = yield i2.getHeader();
      if (m.tileType === 1 || m.tileType === 6) {
        if (this.errorOnMissingTile) throw new Error("Tile not found.");
        return { data: new Uint8Array() };
      }
      return { data: null };
    }), "tilev4");
    this.tile = z(this.tilev4);
    this.tiles = /* @__PURE__ */ new Map(), this.metadata = (t == null ? void 0 : t.metadata) || false, this.errorOnMissingTile = (t == null ? void 0 : t.errorOnMissingTile) || false;
  }
  add(t) {
    this.tiles.set(t.source.getKey(), t);
  }
  get(t) {
    return this.tiles.get(t);
  }
};
d(A, "Protocol");
function b(o, t) {
  return (t >>> 0) * 4294967296 + (o >>> 0);
}
__name(b, "b");
d(b, "toNum");
function N(o, t) {
  let e = t.buf, r = e[t.pos++], n = (r & 112) >> 4;
  if (r < 128 || (r = e[t.pos++], n |= (r & 127) << 3, r < 128) || (r = e[t.pos++], n |= (r & 127) << 10, r < 128) || (r = e[t.pos++], n |= (r & 127) << 17, r < 128) || (r = e[t.pos++], n |= (r & 127) << 24, r < 128) || (r = e[t.pos++], n |= (r & 1) << 31, r < 128)) return b(o, n);
  throw new Error("Expected varint not more than 10 bytes");
}
__name(N, "N");
d(N, "readVarintRemainder");
function x2(o) {
  let t = o.buf, e = t[o.pos++], r = e & 127;
  return e < 128 || (e = t[o.pos++], r |= (e & 127) << 7, e < 128) || (e = t[o.pos++], r |= (e & 127) << 14, e < 128) || (e = t[o.pos++], r |= (e & 127) << 21, e < 128) ? r : (e = t[o.pos], r |= (e & 15) << 28, N(r, o));
}
__name(x2, "x");
d(x2, "readVarint");
function I(o, t, e, r, n) {
  return n === 0 ? r !== 0 ? [o - 1 - e, o - 1 - t] : [e, t] : [t, e];
}
__name(I, "I");
d(I, "rotate");
function q(o, t, e) {
  if (o > 26) throw new Error("Tile zoom level exceeds max safe number limit (26)");
  if (t >= 1 << o || e >= 1 << o) throw new Error("tile x/y outside zoom level bounds");
  let r = ((1 << o) * (1 << o) - 1) / 3, n = o - 1, [s, i2] = [t, e];
  for (let a = 1 << n; a > 0; a >>= 1) {
    let c = s & a, l = i2 & a;
    r += (3 * c ^ l) * (1 << n), [s, i2] = I(a, s, i2, c, l), n--;
  }
  return r;
}
__name(q, "q");
d(q, "zxyToTileId");
function G(o) {
  let t = 3 * o + 1;
  return t < 4294967296 ? 31 - Math.clz32(t) : 63 - Math.clz32(t / 4294967296);
}
__name(G, "G");
d(G, "tileIdToZ");
function ie(o) {
  let t = G(o) >> 1;
  if (t > 26) throw new Error("Tile zoom level exceeds max safe number limit (26)");
  let e = ((1 << t) * (1 << t) - 1) / 3, r = o - e, n = 0, s = 0, i2 = 1 << t;
  for (let a = 1; a < i2; a <<= 1) {
    let c = a & r / 2, l = a & (r ^ c);
    [n, s] = I(a, n, s, c, l), r = r / 2, n += c, s += l;
  }
  return [t, n, s];
}
__name(ie, "ie");
d(ie, "tileIdToZxy");
var J = ((s) => (s[s.Unknown = 0] = "Unknown", s[s.None = 1] = "None", s[s.Gzip = 2] = "Gzip", s[s.Brotli = 3] = "Brotli", s[s.Zstd = 4] = "Zstd", s))(J || {});
function P(o, t) {
  return h(this, null, function* () {
    if (t === 1 || t === 0) return o;
    if (t === 2) {
      if (typeof globalThis.DecompressionStream == "undefined") return decompressSync(new Uint8Array(o));
      let e = new Response(o).body;
      if (!e) throw new Error("Failed to read response stream");
      let r = e.pipeThrough(new globalThis.DecompressionStream("gzip"));
      return new Response(r).arrayBuffer();
    }
    throw new Error("Compression method not supported");
  });
}
__name(P, "P");
d(P, "defaultDecompress");
var O = ((a) => (a[a.Unknown = 0] = "Unknown", a[a.Mvt = 1] = "Mvt", a[a.Png = 2] = "Png", a[a.Jpeg = 3] = "Jpeg", a[a.Webp = 4] = "Webp", a[a.Avif = 5] = "Avif", a[a.Mlt = 6] = "Mlt", a))(O || {});
function _(o) {
  return o === 1 ? ".mvt" : o === 2 ? ".png" : o === 3 ? ".jpg" : o === 4 ? ".webp" : o === 5 ? ".avif" : o === 6 ? ".mlt" : "";
}
__name(_, "_");
d(_, "tileTypeExt");
var Y = 127;
function Q(o, t) {
  let e = 0, r = o.length - 1;
  for (; e <= r; ) {
    let n = r + e >> 1, s = t - o[n].tileId;
    if (s > 0) e = n + 1;
    else if (s < 0) r = n - 1;
    else return o[n];
  }
  return r >= 0 && (o[r].runLength === 0 || t - o[r].tileId < o[r].runLength) ? o[r] : null;
}
__name(Q, "Q");
d(Q, "findTile");
var T = class T2 {
  static {
    __name(this, "T");
  }
  constructor(t) {
    this.file = t;
  }
  getKey() {
    return this.file.name;
  }
  getBytes(t, e) {
    return h(this, null, function* () {
      return { data: yield this.file.slice(t, t + e).arrayBuffer() };
    });
  }
};
d(T, "FileSource");
var D = class D2 {
  static {
    __name(this, "D");
  }
  constructor(t, e = new Headers(), r = void 0) {
    var a, c;
    this.url = t, this.customHeaders = e, this.credentials = r, this.mustReload = false;
    let n = "";
    "navigator" in globalThis && (n = (c = (a = globalThis.navigator) == null ? void 0 : a.userAgent) != null ? c : "");
    let s = n.indexOf("Windows") > -1, i2 = /Chrome|Chromium|Edg|OPR|Brave/.test(n);
    this.chromeWindowsNoCache = false, s && i2 && (this.chromeWindowsNoCache = true);
  }
  getKey() {
    return this.url;
  }
  setHeaders(t) {
    this.customHeaders = t;
  }
  getBytes(t, e, r, n) {
    return h(this, null, function* () {
      let s, i2;
      r ? i2 = r : (s = new AbortController(), i2 = s.signal);
      let a = new Headers(this.customHeaders);
      a.set("range", `bytes=${t}-${t + e - 1}`);
      let c;
      this.mustReload ? c = "reload" : this.chromeWindowsNoCache && (c = "no-store");
      let l = yield fetch(this.url, { signal: i2, cache: c, headers: a, credentials: this.credentials });
      if (t === 0 && l.status === 416) {
        let p = l.headers.get("Content-Range");
        if (!p || !p.startsWith("bytes */")) throw new Error("Missing content-length on 416 response");
        let f = +p.substr(8);
        a.set("range", `bytes=0-${f - 1}`), l = yield fetch(this.url, { signal: i2, cache: "reload", headers: a, credentials: this.credentials });
      }
      let u = l.headers.get("Etag");
      if (u != null && u.startsWith("W/") && (u = null), l.status === 416 || n && u && u !== n) throw this.mustReload = true, new v(`Server returned non-matching ETag ${n} after one retry. Check browser extensions and servers for issues that may affect correct ETag headers.`);
      if (l.status >= 300) throw new Error(`Bad response code: ${l.status}`);
      let m = l.headers.get("Content-Length");
      if (l.status === 200 && (!m || +m > e)) throw s && s.abort(), new Error("Server returned no content-length header or content-length exceeding request. Check that your storage backend supports HTTP Byte Serving.");
      return { data: yield l.arrayBuffer(), etag: u || void 0, cacheControl: l.headers.get("Cache-Control") || void 0, expires: l.headers.get("Expires") || void 0 };
    });
  }
};
d(D, "FetchSource");
var E = D;
function y(o, t) {
  let e = o.getUint32(t + 4, true), r = o.getUint32(t + 0, true);
  return e * S(2, 32) + r;
}
__name(y, "y");
d(y, "getUint64");
function X(o, t) {
  let e = new DataView(o), r = e.getUint8(7);
  if (r > 3) throw new Error(`Archive is spec version ${r} but this library supports up to spec version 3`);
  return { specVersion: r, rootDirectoryOffset: y(e, 8), rootDirectoryLength: y(e, 16), jsonMetadataOffset: y(e, 24), jsonMetadataLength: y(e, 32), leafDirectoryOffset: y(e, 40), leafDirectoryLength: y(e, 48), tileDataOffset: y(e, 56), tileDataLength: y(e, 64), numAddressedTiles: y(e, 72), numTileEntries: y(e, 80), numTileContents: y(e, 88), clustered: e.getUint8(96) === 1, internalCompression: e.getUint8(97), tileCompression: e.getUint8(98), tileType: e.getUint8(99), minZoom: e.getUint8(100), maxZoom: e.getUint8(101), minLon: e.getInt32(102, true) / 1e7, minLat: e.getInt32(106, true) / 1e7, maxLon: e.getInt32(110, true) / 1e7, maxLat: e.getInt32(114, true) / 1e7, centerZoom: e.getUint8(118), centerLon: e.getInt32(119, true) / 1e7, centerLat: e.getInt32(123, true) / 1e7, etag: t };
}
__name(X, "X");
d(X, "bytesToHeader");
function Z(o) {
  let t = { buf: new Uint8Array(o), pos: 0 }, e = x2(t), r = [], n = 0;
  for (let s = 0; s < e; s++) {
    let i2 = x2(t);
    r.push({ tileId: n + i2, offset: 0, length: 0, runLength: 1 }), n += i2;
  }
  for (let s = 0; s < e; s++) r[s].runLength = x2(t);
  for (let s = 0; s < e; s++) r[s].length = x2(t);
  for (let s = 0; s < e; s++) {
    let i2 = x2(t);
    i2 === 0 && s > 0 ? r[s].offset = r[s - 1].offset + r[s - 1].length : r[s].offset = i2 - 1;
  }
  return r;
}
__name(Z, "Z");
d(Z, "deserializeIndex");
var R = class R2 extends Error {
  static {
    __name(this, "R");
  }
};
d(R, "EtagMismatch");
var v = R;
function V(o, t) {
  return h(this, null, function* () {
    let e = yield o.getBytes(0, 16384);
    if (new DataView(e.data).getUint16(0, true) !== 19792) throw new Error("Wrong magic number for PMTiles archive");
    let n = e.data.slice(0, Y), s = X(n, e.etag), i2 = e.data.slice(s.rootDirectoryOffset, s.rootDirectoryOffset + s.rootDirectoryLength), a = `${o.getKey()}|${s.etag || ""}|${s.rootDirectoryOffset}|${s.rootDirectoryLength}`, c = Z(yield t(i2, s.internalCompression));
    return [s, [a, c.length, c]];
  });
}
__name(V, "V");
d(V, "getHeaderAndRoot");
function F(o, t, e, r, n, s) {
  return h(this, null, function* () {
    let i2 = yield o.getBytes(e, r, s, n.etag), a = yield t(i2.data, n.internalCompression), c = Z(a);
    if (c.length === 0) throw new Error("Empty directory is invalid");
    return c;
  });
}
__name(F, "F");
d(F, "getDirectory");
var U = class U2 {
  static {
    __name(this, "U");
  }
  constructor(t = 100, e = true, r = P) {
    this.cache = /* @__PURE__ */ new Map(), this.maxCacheEntries = t, this.counter = 1, this.decompress = r;
  }
  getHeader(t) {
    return h(this, null, function* () {
      let e = t.getKey(), r = this.cache.get(e);
      if (r) return r.lastUsed = this.counter++, r.data;
      let n = yield V(t, this.decompress);
      return n[1] && this.cache.set(n[1][0], { lastUsed: this.counter++, data: n[1][2] }), this.cache.set(e, { lastUsed: this.counter++, data: n[0] }), this.prune(), n[0];
    });
  }
  getDirectory(t, e, r, n, s) {
    return h(this, null, function* () {
      let i2 = `${t.getKey()}|${n.etag || ""}|${e}|${r}`, a = this.cache.get(i2);
      if (a) return a.lastUsed = this.counter++, a.data;
      let c = yield F(t, this.decompress, e, r, n, s);
      return this.cache.set(i2, { lastUsed: this.counter++, data: c }), this.prune(), c;
    });
  }
  prune() {
    if (this.cache.size > this.maxCacheEntries) {
      let t = 1 / 0, e;
      this.cache.forEach((r, n) => {
        r.lastUsed < t && (t = r.lastUsed, e = n);
      }), e && this.cache.delete(e);
    }
  }
  invalidate(t) {
    return h(this, null, function* () {
      this.cache.delete(t.getKey());
    });
  }
};
d(U, "ResolvedValueCache");
var M = class M2 {
  static {
    __name(this, "M");
  }
  constructor(t = 100, e = true, r = P) {
    this.cache = /* @__PURE__ */ new Map(), this.invalidations = /* @__PURE__ */ new Map(), this.pendingFetches = /* @__PURE__ */ new Map(), this.maxCacheEntries = t, this.counter = 1, this.decompress = r;
  }
  getHeader(t) {
    return h(this, null, function* () {
      let e = t.getKey(), r = this.cache.get(e);
      if (r) return r.lastUsed = this.counter++, yield r.data;
      let n = new Promise((s, i2) => {
        V(t, this.decompress).then((a) => {
          a[1] && this.cache.set(a[1][0], { lastUsed: this.counter++, data: Promise.resolve(a[1][2]) }), s(a[0]), this.prune();
        }).catch((a) => {
          i2(a);
        });
      });
      return this.cache.set(e, { lastUsed: this.counter++, data: n }), n;
    });
  }
  trackSignal(t, e, r) {
    e.refs++, r.addEventListener("abort", () => {
      --e.refs <= 0 && this.pendingFetches.get(t) === e && (e.controller.abort(), this.cache.delete(t), this.pendingFetches.delete(t));
    }, { once: true });
  }
  getDirectory(t, e, r, n, s) {
    return h(this, null, function* () {
      let i2 = `${t.getKey()}|${n.etag || ""}|${e}|${r}`, a = this.cache.get(i2);
      if (a) {
        a.lastUsed = this.counter++;
        let m = this.pendingFetches.get(i2);
        return m && this.trackSignal(i2, m, s != null ? s : new AbortController().signal), yield a.data;
      }
      let c = new AbortController(), l = { controller: c, refs: 0 };
      this.trackSignal(i2, l, s != null ? s : new AbortController().signal), this.pendingFetches.set(i2, l);
      let u = new Promise((m, g) => {
        F(t, this.decompress, e, r, n, c.signal).then((p) => {
          this.pendingFetches.delete(i2), m(p), this.prune();
        }).catch((p) => {
          g(p);
        });
      });
      return this.cache.set(i2, { lastUsed: this.counter++, data: u }), u;
    });
  }
  prune() {
    if (this.cache.size >= this.maxCacheEntries) {
      let t = 1 / 0, e;
      this.cache.forEach((r, n) => {
        r.lastUsed < t && (t = r.lastUsed, e = n);
      }), e && this.cache.delete(e);
    }
  }
  invalidate(t) {
    return h(this, null, function* () {
      let e = t.getKey();
      if (this.invalidations.get(e)) return yield this.invalidations.get(e);
      this.cache.delete(t.getKey());
      let r = new Promise((n, s) => {
        this.getHeader(t).then((i2) => {
          n(), this.invalidations.delete(e);
        }).catch((i2) => {
          s(i2);
        });
      });
      this.invalidations.set(e, r);
    });
  }
};
d(M, "SharedPromiseCache");
var C = M;
var H = class H2 {
  static {
    __name(this, "H");
  }
  constructor(t, e, r) {
    typeof t == "string" ? this.source = new E(t) : this.source = t, r ? this.decompress = r : this.decompress = P, e ? this.cache = e : this.cache = new C();
  }
  getHeader() {
    return h(this, null, function* () {
      return yield this.cache.getHeader(this.source);
    });
  }
  getZxyAttempt(t, e, r, n) {
    return h(this, null, function* () {
      let s = q(t, e, r), i2 = yield this.cache.getHeader(this.source);
      if (n == null || n.throwIfAborted(), t < i2.minZoom || t > i2.maxZoom) return;
      let a = i2.rootDirectoryOffset, c = i2.rootDirectoryLength;
      for (let l = 0; l <= 3; l++) {
        let u = yield this.cache.getDirectory(this.source, a, c, i2, n);
        n == null || n.throwIfAborted();
        let m = Q(u, s);
        if (m) {
          if (m.runLength > 0) {
            let g = yield this.source.getBytes(i2.tileDataOffset + m.offset, m.length, n, i2.etag);
            return { data: yield this.decompress(g.data, i2.tileCompression), cacheControl: g.cacheControl, expires: g.expires };
          }
          a = i2.leafDirectoryOffset + m.offset, c = m.length;
        } else return;
      }
      throw new Error("Maximum directory depth exceeded");
    });
  }
  getZxy(t, e, r, n) {
    return h(this, null, function* () {
      try {
        return yield this.getZxyAttempt(t, e, r, n);
      } catch (s) {
        if (s instanceof v) return this.cache.invalidate(this.source), yield this.getZxyAttempt(t, e, r, n);
        throw s;
      }
    });
  }
  getMetadataAttempt() {
    return h(this, null, function* () {
      let t = yield this.cache.getHeader(this.source), e = yield this.source.getBytes(t.jsonMetadataOffset, t.jsonMetadataLength, void 0, t.etag), r = yield this.decompress(e.data, t.internalCompression), n = new TextDecoder("utf-8");
      return JSON.parse(n.decode(r));
    });
  }
  getMetadata() {
    return h(this, null, function* () {
      try {
        return yield this.getMetadataAttempt();
      } catch (t) {
        if (t instanceof v) return this.cache.invalidate(this.source), yield this.getMetadataAttempt();
        throw t;
      }
    });
  }
  getTileJson(t) {
    return h(this, null, function* () {
      let e = yield this.getHeader(), r = yield this.getMetadata(), n = _(e.tileType);
      return { tilejson: "3.0.0", scheme: "xyz", tiles: [`${t}/{z}/{x}/{y}${n}`], vector_layers: r.vector_layers, attribution: r.attribution, description: r.description, name: r.name, version: r.version, bounds: [e.minLon, e.minLat, e.maxLon, e.maxLat], center: [e.centerLon, e.centerLat, e.centerZoom], minzoom: e.minZoom, maxzoom: e.maxZoom };
    });
  }
};
d(H, "PMTiles");
var w = H;

// ../node_modules/@mapbox/point-geometry/index.js
function Point(x3, y2) {
  this.x = x3;
  this.y = y2;
}
__name(Point, "Point");
Point.prototype = {
  /**
   * Clone this point, returning a new point that can be modified
   * without affecting the old one.
   * @return {Point} the clone
   */
  clone() {
    return new Point(this.x, this.y);
  },
  /**
   * Add this point's x & y coordinates to another point,
   * yielding a new point.
   * @param {Point} p the other point
   * @return {Point} output point
   */
  add(p) {
    return this.clone()._add(p);
  },
  /**
   * Subtract this point's x & y coordinates to from point,
   * yielding a new point.
   * @param {Point} p the other point
   * @return {Point} output point
   */
  sub(p) {
    return this.clone()._sub(p);
  },
  /**
   * Multiply this point's x & y coordinates by point,
   * yielding a new point.
   * @param {Point} p the other point
   * @return {Point} output point
   */
  multByPoint(p) {
    return this.clone()._multByPoint(p);
  },
  /**
   * Divide this point's x & y coordinates by point,
   * yielding a new point.
   * @param {Point} p the other point
   * @return {Point} output point
   */
  divByPoint(p) {
    return this.clone()._divByPoint(p);
  },
  /**
   * Multiply this point's x & y coordinates by a factor,
   * yielding a new point.
   * @param {number} k factor
   * @return {Point} output point
   */
  mult(k) {
    return this.clone()._mult(k);
  },
  /**
   * Divide this point's x & y coordinates by a factor,
   * yielding a new point.
   * @param {number} k factor
   * @return {Point} output point
   */
  div(k) {
    return this.clone()._div(k);
  },
  /**
   * Rotate this point around the 0, 0 origin by an angle a,
   * given in radians
   * @param {number} a angle to rotate around, in radians
   * @return {Point} output point
   */
  rotate(a) {
    return this.clone()._rotate(a);
  },
  /**
   * Rotate this point around p point by an angle a,
   * given in radians
   * @param {number} a angle to rotate around, in radians
   * @param {Point} p Point to rotate around
   * @return {Point} output point
   */
  rotateAround(a, p) {
    return this.clone()._rotateAround(a, p);
  },
  /**
   * Multiply this point by a 4x1 transformation matrix
   * @param {[number, number, number, number]} m transformation matrix
   * @return {Point} output point
   */
  matMult(m) {
    return this.clone()._matMult(m);
  },
  /**
   * Calculate this point but as a unit vector from 0, 0, meaning
   * that the distance from the resulting point to the 0, 0
   * coordinate will be equal to 1 and the angle from the resulting
   * point to the 0, 0 coordinate will be the same as before.
   * @return {Point} unit vector point
   */
  unit() {
    return this.clone()._unit();
  },
  /**
   * Compute a perpendicular point, where the new y coordinate
   * is the old x coordinate and the new x coordinate is the old y
   * coordinate multiplied by -1
   * @return {Point} perpendicular point
   */
  perp() {
    return this.clone()._perp();
  },
  /**
   * Return a version of this point with the x & y coordinates
   * rounded to integers.
   * @return {Point} rounded point
   */
  round() {
    return this.clone()._round();
  },
  /**
   * Return the magnitude of this point: this is the Euclidean
   * distance from the 0, 0 coordinate to this point's x and y
   * coordinates.
   * @return {number} magnitude
   */
  mag() {
    return Math.sqrt(this.x * this.x + this.y * this.y);
  },
  /**
   * Judge whether this point is equal to another point, returning
   * true or false.
   * @param {Point} other the other point
   * @return {boolean} whether the points are equal
   */
  equals(other) {
    return this.x === other.x && this.y === other.y;
  },
  /**
   * Calculate the distance from this point to another point
   * @param {Point} p the other point
   * @return {number} distance
   */
  dist(p) {
    return Math.sqrt(this.distSqr(p));
  },
  /**
   * Calculate the distance from this point to another point,
   * without the square root step. Useful if you're comparing
   * relative distances.
   * @param {Point} p the other point
   * @return {number} distance
   */
  distSqr(p) {
    const dx = p.x - this.x, dy = p.y - this.y;
    return dx * dx + dy * dy;
  },
  /**
   * Get the angle from the 0, 0 coordinate to this point, in radians
   * coordinates.
   * @return {number} angle
   */
  angle() {
    return Math.atan2(this.y, this.x);
  },
  /**
   * Get the angle from this point to another point, in radians
   * @param {Point} b the other point
   * @return {number} angle
   */
  angleTo(b2) {
    return Math.atan2(this.y - b2.y, this.x - b2.x);
  },
  /**
   * Get the angle between this point and another point, in radians
   * @param {Point} b the other point
   * @return {number} angle
   */
  angleWith(b2) {
    return this.angleWithSep(b2.x, b2.y);
  },
  /**
   * Find the angle of the two vectors, solving the formula for
   * the cross product a x b = |a||b|sin(θ) for θ.
   * @param {number} x the x-coordinate
   * @param {number} y the y-coordinate
   * @return {number} the angle in radians
   */
  angleWithSep(x3, y2) {
    return Math.atan2(
      this.x * y2 - this.y * x3,
      this.x * x3 + this.y * y2
    );
  },
  /** @param {[number, number, number, number]} m */
  _matMult(m) {
    const x3 = m[0] * this.x + m[1] * this.y, y2 = m[2] * this.x + m[3] * this.y;
    this.x = x3;
    this.y = y2;
    return this;
  },
  /** @param {Point} p */
  _add(p) {
    this.x += p.x;
    this.y += p.y;
    return this;
  },
  /** @param {Point} p */
  _sub(p) {
    this.x -= p.x;
    this.y -= p.y;
    return this;
  },
  /** @param {number} k */
  _mult(k) {
    this.x *= k;
    this.y *= k;
    return this;
  },
  /** @param {number} k */
  _div(k) {
    this.x /= k;
    this.y /= k;
    return this;
  },
  /** @param {Point} p */
  _multByPoint(p) {
    this.x *= p.x;
    this.y *= p.y;
    return this;
  },
  /** @param {Point} p */
  _divByPoint(p) {
    this.x /= p.x;
    this.y /= p.y;
    return this;
  },
  _unit() {
    this._div(this.mag());
    return this;
  },
  _perp() {
    const y2 = this.y;
    this.y = this.x;
    this.x = -y2;
    return this;
  },
  /** @param {number} angle */
  _rotate(angle) {
    const cos = Math.cos(angle), sin = Math.sin(angle), x3 = cos * this.x - sin * this.y, y2 = sin * this.x + cos * this.y;
    this.x = x3;
    this.y = y2;
    return this;
  },
  /**
   * @param {number} angle
   * @param {Point} p
   */
  _rotateAround(angle, p) {
    const cos = Math.cos(angle), sin = Math.sin(angle), x3 = p.x + cos * (this.x - p.x) - sin * (this.y - p.y), y2 = p.y + sin * (this.x - p.x) + cos * (this.y - p.y);
    this.x = x3;
    this.y = y2;
    return this;
  },
  _round() {
    this.x = Math.round(this.x);
    this.y = Math.round(this.y);
    return this;
  },
  constructor: Point
};
Point.convert = function(p) {
  if (p instanceof Point) {
    return (
      /** @type {Point} */
      p
    );
  }
  if (Array.isArray(p)) {
    return new Point(+p[0], +p[1]);
  }
  if (p.x !== void 0 && p.y !== void 0) {
    return new Point(+p.x, +p.y);
  }
  throw new Error("Expected [x, y] or {x, y} point format");
};

// ../node_modules/@mapbox/vector-tile/index.js
var VectorTileFeature = class {
  static {
    __name(this, "VectorTileFeature");
  }
  /**
   * @param {PbfReader} pbf
   * @param {number} end
   * @param {number} extent
   * @param {string[]} keys
   * @param {(number | string | boolean)[]} values
   */
  constructor(pbf, end, extent, keys, values) {
    this.properties = /* @__PURE__ */ Object.create(null);
    this.extent = extent;
    this.type = 0;
    this.id = void 0;
    this._pbf = pbf;
    this._geometry = -1;
    this._keys = keys;
    this._values = values;
    while (pbf.pos < end) {
      const tag = pbf.readVarint();
      if (tag === 8) this.id = pbf.readVarint();
      else if (tag === 18) {
        const tagsEnd = pbf.readVarint() + pbf.pos;
        while (pbf.pos < tagsEnd) {
          const key = keys[pbf.readVarint()];
          const value = values[pbf.readVarint()];
          this.properties[key] = value;
        }
      } else if (tag === 24) this.type = /** @type {0 | 1 | 2 | 3} */
      pbf.readVarint();
      else if (tag === 34) {
        this._geometry = pbf.pos;
        pbf.skip(tag);
      } else pbf.skip(tag);
    }
  }
  loadGeometry() {
    if (this._geometry < 0) throw new Error("feature has no geometry");
    const pbf = this._pbf;
    pbf.pos = this._geometry;
    const end = pbf.readVarint() + pbf.pos;
    const lines = [];
    let line;
    let cmd = 1;
    let length = 0;
    let x3 = 0;
    let y2 = 0;
    while (pbf.pos < end) {
      if (length <= 0) {
        const cmdLen = pbf.readVarint();
        cmd = cmdLen & 7;
        length = cmdLen >> 3;
        if (length === 0) continue;
      }
      length--;
      if (cmd === 1) {
        x3 += pbf.readSVarint();
        y2 += pbf.readSVarint();
        if (line) lines.push(line);
        line = [new Point(x3, y2)];
      } else if (cmd === 2) {
        x3 += pbf.readSVarint();
        y2 += pbf.readSVarint();
        if (line) line.push(new Point(x3, y2));
      } else if (cmd === 7) {
        if (line) {
          line.push(line[0].clone());
        }
      } else {
        throw new Error(`unknown command ${cmd}`);
      }
    }
    if (line) lines.push(line);
    return lines;
  }
  bbox() {
    if (this._geometry < 0) throw new Error("feature has no geometry");
    const pbf = this._pbf;
    pbf.pos = this._geometry;
    const end = pbf.readVarint() + pbf.pos;
    let cmd = 1, length = 0, x3 = 0, y2 = 0, x1 = Infinity, x22 = -Infinity, y1 = Infinity, y22 = -Infinity;
    while (pbf.pos < end) {
      if (length <= 0) {
        const cmdLen = pbf.readVarint();
        cmd = cmdLen & 7;
        length = cmdLen >> 3;
        if (length === 0) continue;
      }
      length--;
      if (cmd === 1 || cmd === 2) {
        x3 += pbf.readSVarint();
        y2 += pbf.readSVarint();
        if (x3 < x1) x1 = x3;
        if (x3 > x22) x22 = x3;
        if (y2 < y1) y1 = y2;
        if (y2 > y22) y22 = y2;
      } else if (cmd !== 7) {
        throw new Error(`unknown command ${cmd}`);
      }
    }
    return [x1, y1, x22, y22];
  }
  /**
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @return {Feature}
   */
  toGeoJSON(x3, y2, z2) {
    const size = this.extent * Math.pow(2, z2), x0 = this.extent * x3, y0 = this.extent * y2, vtCoords = this.loadGeometry();
    function projectPoint(p) {
      return [
        (p.x + x0) * 360 / size - 180,
        360 / Math.PI * Math.atan(Math.exp((1 - (p.y + y0) * 2 / size) * Math.PI)) - 90
      ];
    }
    __name(projectPoint, "projectPoint");
    function projectLine(line) {
      return line.map(projectPoint);
    }
    __name(projectLine, "projectLine");
    let geometry;
    if (this.type === 1) {
      const points = [];
      for (const line of vtCoords) {
        points.push(line[0]);
      }
      const coordinates = projectLine(points);
      geometry = points.length === 1 ? { type: "Point", coordinates: coordinates[0] } : { type: "MultiPoint", coordinates };
    } else if (this.type === 2) {
      const coordinates = vtCoords.map(projectLine);
      geometry = coordinates.length === 1 ? { type: "LineString", coordinates: coordinates[0] } : { type: "MultiLineString", coordinates };
    } else if (this.type === 3) {
      const polygons = classifyRings(vtCoords);
      const coordinates = [];
      for (const polygon of polygons) {
        coordinates.push(polygon.map(projectLine));
      }
      geometry = coordinates.length === 1 ? { type: "Polygon", coordinates: coordinates[0] } : { type: "MultiPolygon", coordinates };
    } else {
      throw new Error("unknown feature type");
    }
    const result = {
      type: "Feature",
      geometry,
      properties: this.properties
    };
    if (this.id != null) {
      result.id = this.id;
    }
    return result;
  }
};
VectorTileFeature.types = ["Unknown", "Point", "LineString", "Polygon"];
function classifyRings(rings) {
  const len = rings.length;
  if (len <= 1) return [rings];
  const polygons = [];
  let polygon, ccw;
  for (let i2 = 0; i2 < len; i2++) {
    const area = signedArea(rings[i2]);
    if (area === 0) continue;
    if (ccw === void 0) ccw = area < 0;
    if (ccw === area < 0) {
      if (polygon) polygons.push(polygon);
      polygon = [rings[i2]];
    } else if (polygon) {
      polygon.push(rings[i2]);
    }
  }
  if (polygon) polygons.push(polygon);
  return polygons;
}
__name(classifyRings, "classifyRings");
function signedArea(ring) {
  let sum = 0;
  for (let i2 = 0, len = ring.length, j2 = len - 1, p1, p2; i2 < len; j2 = i2++) {
    p1 = ring[i2];
    p2 = ring[j2];
    sum += (p2.x - p1.x) * (p1.y + p2.y);
  }
  return sum;
}
__name(signedArea, "signedArea");
var VectorTileLayer = class {
  static {
    __name(this, "VectorTileLayer");
  }
  /**
   * @param {PbfReader} pbf
   * @param {number} [end]
   */
  constructor(pbf, end) {
    this.version = 1;
    this.name = "";
    this.extent = 4096;
    this.length = 0;
    this._pbf = pbf;
    this._keys = [];
    this._values = [];
    this._features = [];
    if (end === void 0) end = pbf.length;
    while (pbf.pos < end) {
      const tag = pbf.readVarint();
      if (tag === 10) this.name = pbf.readString();
      else if (tag === 18) {
        this._features.push(pbf.pos);
        pbf.skip(tag);
      } else if (tag === 26) this._keys.push(pbf.readString());
      else if (tag === 34) this._values.push(readValueMessage(pbf));
      else if (tag === 40) this.extent = pbf.readVarint();
      else if (tag === 120) this.version = pbf.readVarint();
      else pbf.skip(tag);
    }
    this.length = this._features.length;
  }
  /** return feature `i` from this layer as a `VectorTileFeature`
   * @param {number} i
   */
  feature(i2) {
    if (i2 < 0 || i2 >= this._features.length) throw new Error("feature index out of bounds");
    this._pbf.pos = this._features[i2];
    const end = this._pbf.readVarint() + this._pbf.pos;
    return new VectorTileFeature(this._pbf, end, this.extent, this._keys, this._values);
  }
};
function readValueMessage(pbf) {
  let value = null;
  const end = pbf.readVarint() + pbf.pos;
  while (pbf.pos < end) {
    const tag = pbf.readVarint();
    value = tag === 10 ? pbf.readString() : tag === 21 ? pbf.readFloat() : tag === 25 ? pbf.readDouble() : tag === 32 ? pbf.readVarint(true) : tag === 40 ? pbf.readVarint() : tag === 48 ? pbf.readSVarint() : tag === 56 ? pbf.readBoolean() : (pbf.skip(tag), null);
  }
  if (value == null) {
    throw new Error("unknown feature value");
  }
  return value;
}
__name(readValueMessage, "readValueMessage");
var VectorTile = class {
  static {
    __name(this, "VectorTile");
  }
  /**
   * @param {PbfReader} pbf
   * @param {number} [end]
   */
  constructor(pbf, end = pbf.length) {
    const layers = /* @__PURE__ */ Object.create(null);
    while (pbf.pos < end) {
      const tag = pbf.readVarint();
      if (tag === 26) {
        const layer = new VectorTileLayer(pbf, pbf.readVarint() + pbf.pos);
        if (layer.length) layers[layer.name] = layer;
      } else pbf.skip(tag);
    }
    this.layers = layers;
  }
};

// ../node_modules/pbf/index.js
var SHIFT_LEFT_32 = (1 << 16) * (1 << 16);
var SHIFT_RIGHT_32 = 1 / SHIFT_LEFT_32;
var TEXT_DECODER_MIN_LENGTH = 12;
var utf8TextDecoder = typeof TextDecoder === "undefined" ? null : new TextDecoder("utf-8");
var PBF_VARINT = 0;
var PBF_FIXED64 = 1;
var PBF_BYTES = 2;
var PBF_FIXED32 = 5;
var PbfReader = class {
  static {
    __name(this, "PbfReader");
  }
  /**
   * @param {Uint8Array | ArrayBuffer} buf
   */
  constructor(buf) {
    this.buf = ArrayBuffer.isView(buf) ? buf : new Uint8Array(buf);
    this.dataView = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
    this.pos = 0;
    this.type = 0;
    this._valueStart = -1;
    this.length = this.buf.length;
  }
  /**
   * @template T
   * @param {(tag: number, result: T, pbf: PbfReader) => void} readField
   * @param {T} result
   * @param {number} [end]
   */
  readFields(readField, result, end = this.length) {
    let field;
    while (field = this.nextField(end)) {
      readField(field, result, this);
    }
    return result;
  }
  /**
   * @template T
   * @param {(tag: number, result: T, pbf: PbfReader) => void} readField
   * @param {T} result
   */
  readMessage(readField, result) {
    return this.readFields(readField, result, this.readVarint() + this.pos);
  }
  readFixed32() {
    const val = this.dataView.getUint32(this.pos, true);
    this.pos += 4;
    return val;
  }
  readSFixed32() {
    const val = this.dataView.getInt32(this.pos, true);
    this.pos += 4;
    return val;
  }
  // 64-bit int handling is based on github.com/dpw/node-buffer-more-ints (MIT-licensed)
  readFixed64() {
    const val = this.dataView.getUint32(this.pos, true) + this.dataView.getUint32(this.pos + 4, true) * SHIFT_LEFT_32;
    this.pos += 8;
    return val;
  }
  readSFixed64() {
    const val = this.dataView.getUint32(this.pos, true) + this.dataView.getInt32(this.pos + 4, true) * SHIFT_LEFT_32;
    this.pos += 8;
    return val;
  }
  readFloat() {
    const val = this.dataView.getFloat32(this.pos, true);
    this.pos += 4;
    return val;
  }
  readDouble() {
    const val = this.dataView.getFloat64(this.pos, true);
    this.pos += 8;
    return val;
  }
  /**
   * @param {boolean} [isSigned]
   */
  readVarint(isSigned) {
    const buf = this.buf;
    const b0 = buf[this.pos++];
    if (b0 < 128) return b0;
    let val = b0 & 127, b2;
    b2 = buf[this.pos++];
    val |= (b2 & 127) << 7;
    if (b2 < 128) return val;
    b2 = buf[this.pos++];
    val |= (b2 & 127) << 14;
    if (b2 < 128) return val;
    b2 = buf[this.pos++];
    val |= (b2 & 127) << 21;
    if (b2 < 128) return val;
    b2 = buf[this.pos];
    val |= (b2 & 15) << 28;
    return readVarintRemainder(val, isSigned, this);
  }
  readSVarint() {
    const num = this.readVarint();
    return num % 2 === 1 ? (num + 1) / -2 : num / 2;
  }
  readBoolean() {
    return Boolean(this.readVarint());
  }
  readString() {
    const end = this.readVarint() + this.pos;
    const pos = this.pos;
    this.pos = end;
    if (end - pos >= TEXT_DECODER_MIN_LENGTH && utf8TextDecoder) {
      return utf8TextDecoder.decode(this.buf.subarray(pos, end));
    }
    return readUtf8(this.buf, pos, end);
  }
  readBytes() {
    const end = this.readVarint() + this.pos, buffer = this.buf.subarray(this.pos, end);
    this.pos = end;
    return buffer;
  }
  // verbose for performance reasons; doesn't affect gzipped size
  /**
   * @param {number[]} [arr]
   * @param {boolean} [isSigned]
   */
  readPackedVarint(arr = [], isSigned) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readVarint(isSigned));
    return arr;
  }
  /** @param {number[]} [arr] */
  readPackedSVarint(arr = []) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readSVarint());
    return arr;
  }
  /** @param {boolean[]} [arr] */
  readPackedBoolean(arr = []) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readBoolean());
    return arr;
  }
  /** @param {number[]} [arr] */
  readPackedFloat(arr = []) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readFloat());
    return arr;
  }
  /** @param {number[]} [arr] */
  readPackedDouble(arr = []) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readDouble());
    return arr;
  }
  /** @param {number[]} [arr] */
  readPackedFixed32(arr = []) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readFixed32());
    return arr;
  }
  /** @param {number[]} [arr] */
  readPackedSFixed32(arr = []) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readSFixed32());
    return arr;
  }
  /** @param {number[]} [arr] */
  readPackedFixed64(arr = []) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readFixed64());
    return arr;
  }
  /** @param {number[]} [arr] */
  readPackedSFixed64(arr = []) {
    const end = this.readPackedEnd();
    while (this.pos < end) arr.push(this.readSFixed64());
    return arr;
  }
  readPackedEnd() {
    return this.type === PBF_BYTES ? this.readVarint() + this.pos : this.pos + 1;
  }
  /**
   * Advance to the next field. Returns the field number, or 0 at end-of-message.
   * @param {number} [end]
   */
  nextField(end = this.length) {
    if (this.pos === this._valueStart) this.skip(this.type);
    if (this.pos >= end) return 0;
    const tag = this.readVarint();
    this.type = tag & 7;
    this._valueStart = this.pos;
    return tag >>> 3;
  }
  /** @param {number} val */
  skip(val) {
    const type = val & 7;
    if (type === PBF_VARINT) while (this.buf[this.pos++] > 127) {
    }
    else if (type === PBF_BYTES) this.pos = this.readVarint() + this.pos;
    else if (type === PBF_FIXED32) this.pos += 4;
    else if (type === PBF_FIXED64) this.pos += 8;
    else throw new Error(`Unimplemented type: ${type}`);
  }
};
function readVarintRemainder(l, s, p) {
  const buf = p.buf;
  let h2, b2;
  b2 = buf[p.pos++];
  h2 = (b2 & 112) >> 4;
  if (b2 < 128) return toNum(l, h2, s);
  b2 = buf[p.pos++];
  h2 |= (b2 & 127) << 3;
  if (b2 < 128) return toNum(l, h2, s);
  b2 = buf[p.pos++];
  h2 |= (b2 & 127) << 10;
  if (b2 < 128) return toNum(l, h2, s);
  b2 = buf[p.pos++];
  h2 |= (b2 & 127) << 17;
  if (b2 < 128) return toNum(l, h2, s);
  b2 = buf[p.pos++];
  h2 |= (b2 & 127) << 24;
  if (b2 < 128) return toNum(l, h2, s);
  b2 = buf[p.pos++];
  h2 |= (b2 & 1) << 31;
  if (b2 < 128) return toNum(l, h2, s);
  throw new Error("Expected varint not more than 10 bytes");
}
__name(readVarintRemainder, "readVarintRemainder");
function toNum(low, high, isSigned) {
  return isSigned ? high * 4294967296 + (low >>> 0) : (high >>> 0) * 4294967296 + (low >>> 0);
}
__name(toNum, "toNum");
function readUtf8(buf, pos, end) {
  let str = "";
  let i2 = pos;
  while (i2 < end) {
    const b0 = buf[i2];
    let c = null;
    let bytesPerSequence = b0 > 239 ? 4 : b0 > 223 ? 3 : b0 > 191 ? 2 : 1;
    if (i2 + bytesPerSequence > end) break;
    let b1, b2, b3;
    if (bytesPerSequence === 1) {
      if (b0 < 128) {
        c = b0;
      }
    } else if (bytesPerSequence === 2) {
      b1 = buf[i2 + 1];
      if ((b1 & 192) === 128) {
        c = (b0 & 31) << 6 | b1 & 63;
        if (c <= 127) {
          c = null;
        }
      }
    } else if (bytesPerSequence === 3) {
      b1 = buf[i2 + 1];
      b2 = buf[i2 + 2];
      if ((b1 & 192) === 128 && (b2 & 192) === 128) {
        c = (b0 & 15) << 12 | (b1 & 63) << 6 | b2 & 63;
        if (c <= 2047 || c >= 55296 && c <= 57343) {
          c = null;
        }
      }
    } else if (bytesPerSequence === 4) {
      b1 = buf[i2 + 1];
      b2 = buf[i2 + 2];
      b3 = buf[i2 + 3];
      if ((b1 & 192) === 128 && (b2 & 192) === 128 && (b3 & 192) === 128) {
        c = (b0 & 15) << 18 | (b1 & 63) << 12 | (b2 & 63) << 6 | b3 & 63;
        if (c <= 65535 || c >= 1114112) {
          c = null;
        }
      }
    }
    if (c === null) {
      c = 65533;
      bytesPerSequence = 1;
    } else if (c > 65535) {
      c -= 65536;
      str += String.fromCharCode(c >>> 10 & 1023 | 55296);
      c = 56320 | c & 1023;
    }
    str += String.fromCharCode(c);
    i2 += bytesPerSequence;
  }
  return str;
}
__name(readUtf8, "readUtf8");

// ../src/coordinates.js
var PI = Math.PI;
var EARTH_AXIS_M = 6378245;
var ECCENTRICITY_SQUARED = 0.006693421622965943;
function transformLatitude(longitudeOffset, latitudeOffset) {
  let result = -100 + 2 * longitudeOffset + 3 * latitudeOffset + 0.2 * latitudeOffset * latitudeOffset + 0.1 * longitudeOffset * latitudeOffset + 0.2 * Math.sqrt(Math.abs(longitudeOffset));
  result += (20 * Math.sin(6 * longitudeOffset * PI) + 20 * Math.sin(2 * longitudeOffset * PI)) * 2 / 3;
  result += (20 * Math.sin(latitudeOffset * PI) + 40 * Math.sin(latitudeOffset / 3 * PI)) * 2 / 3;
  result += (160 * Math.sin(latitudeOffset / 12 * PI) + 320 * Math.sin(latitudeOffset * PI / 30)) * 2 / 3;
  return result;
}
__name(transformLatitude, "transformLatitude");
function transformLongitude(longitudeOffset, latitudeOffset) {
  let result = 300 + longitudeOffset + 2 * latitudeOffset + 0.1 * longitudeOffset * longitudeOffset + 0.1 * longitudeOffset * latitudeOffset + 0.1 * Math.sqrt(Math.abs(longitudeOffset));
  result += (20 * Math.sin(6 * longitudeOffset * PI) + 20 * Math.sin(2 * longitudeOffset * PI)) * 2 / 3;
  result += (20 * Math.sin(longitudeOffset * PI) + 40 * Math.sin(longitudeOffset / 3 * PI)) * 2 / 3;
  result += (150 * Math.sin(longitudeOffset / 12 * PI) + 300 * Math.sin(longitudeOffset / 30 * PI)) * 2 / 3;
  return result;
}
__name(transformLongitude, "transformLongitude");
function isOutsideGcj02Coverage(longitudeDeg, latitudeDeg) {
  return longitudeDeg < 72.004 || longitudeDeg > 137.8347 || latitudeDeg < 0.8293 || latitudeDeg > 55.8271;
}
__name(isOutsideGcj02Coverage, "isOutsideGcj02Coverage");
function roundedCoordinate(value) {
  return Number(value.toFixed(7));
}
__name(roundedCoordinate, "roundedCoordinate");
function wgs84ToGcj02(point) {
  const longitudeDeg = Number(point.longitude_deg);
  const latitudeDeg = Number(point.latitude_deg);
  if (!Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg)) {
    throw new TypeError("WGS84 point must contain finite longitude_deg and latitude_deg");
  }
  if (isOutsideGcj02Coverage(longitudeDeg, latitudeDeg)) {
    return {
      coordinate_system: "GCJ-02",
      longitude_deg: roundedCoordinate(longitudeDeg),
      latitude_deg: roundedCoordinate(latitudeDeg)
    };
  }
  let latitudeDelta = transformLatitude(longitudeDeg - 105, latitudeDeg - 35);
  let longitudeDelta = transformLongitude(longitudeDeg - 105, latitudeDeg - 35);
  const radianLatitude = latitudeDeg / 180 * PI;
  let magic = Math.sin(radianLatitude);
  magic = 1 - ECCENTRICITY_SQUARED * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  latitudeDelta = latitudeDelta * 180 / (EARTH_AXIS_M * (1 - ECCENTRICITY_SQUARED) / (magic * sqrtMagic) * PI);
  longitudeDelta = longitudeDelta * 180 / (EARTH_AXIS_M / sqrtMagic * Math.cos(radianLatitude) * PI);
  return {
    coordinate_system: "GCJ-02",
    longitude_deg: roundedCoordinate(longitudeDeg + longitudeDelta),
    latitude_deg: roundedCoordinate(latitudeDeg + latitudeDelta)
  };
}
__name(wgs84ToGcj02, "wgs84ToGcj02");
function gcj02ToWgs84(point) {
  const longitudeDeg = Number(point.longitude_deg);
  const latitudeDeg = Number(point.latitude_deg);
  if (!Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg)) {
    throw new TypeError("GCJ-02 point must contain finite longitude_deg and latitude_deg");
  }
  if (isOutsideGcj02Coverage(longitudeDeg, latitudeDeg)) {
    return {
      coordinate_system: "WGS84",
      longitude_deg: roundedCoordinate(longitudeDeg),
      latitude_deg: roundedCoordinate(latitudeDeg)
    };
  }
  let minimumLongitude = longitudeDeg - 0.02;
  let maximumLongitude = longitudeDeg + 0.02;
  let minimumLatitude = latitudeDeg - 0.02;
  let maximumLatitude = latitudeDeg + 0.02;
  let candidateLongitude = longitudeDeg;
  let candidateLatitude = latitudeDeg;
  for (let iteration = 0; iteration < 32; iteration += 1) {
    candidateLongitude = (minimumLongitude + maximumLongitude) / 2;
    candidateLatitude = (minimumLatitude + maximumLatitude) / 2;
    const projected = wgs84ToGcj02({
      longitude_deg: candidateLongitude,
      latitude_deg: candidateLatitude
    });
    if (projected.longitude_deg < longitudeDeg) {
      minimumLongitude = candidateLongitude;
    } else {
      maximumLongitude = candidateLongitude;
    }
    if (projected.latitude_deg < latitudeDeg) {
      minimumLatitude = candidateLatitude;
    } else {
      maximumLatitude = candidateLatitude;
    }
  }
  return {
    coordinate_system: "WGS84",
    longitude_deg: roundedCoordinate(candidateLongitude),
    latitude_deg: roundedCoordinate(candidateLatitude)
  };
}
__name(gcj02ToWgs84, "gcj02ToWgs84");

// ../src/map-cache.js
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
var MAXIMUM_TILE_BYTES = 8 * 1024 * 1024;
var MapDiskCache = class {
  static {
    __name(this, "MapDiskCache");
  }
  constructor(directory, maximumBytes = 1024 ** 3, maximumEntries = 1e5) {
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1024 || maximumBytes > 2 * 1024 ** 3) {
      throw new TypeError("map cache limit must be between 1 KiB and 2 GiB");
    }
    this.directory = directory;
    this.maximumBytes = maximumBytes;
    if (!Number.isSafeInteger(maximumEntries) || maximumEntries < 1 || maximumEntries > 1e5) {
      throw new TypeError("map cache entry limit must be between 1 and 100000");
    }
    this.maximumEntries = maximumEntries;
    this.entries = /* @__PURE__ */ new Map();
    this.bytes = 0;
    this.lastError = null;
    this.serial = Promise.resolve();
    this.ready = this.initialize();
  }
  async initialize() {
    await mkdir(this.directory, { recursive: true, mode: 448 });
    const names = await readdir(this.directory);
    for (const name of names) {
      if (!/^map-v1-[a-f0-9]{16}-15-\d+-\d+\.json$/.test(name)) continue;
      const info = await stat(join(this.directory, name)).catch(() => null);
      if (!info?.isFile()) continue;
      this.entries.set(name, { bytes: info.size, used: info.mtimeMs });
      this.bytes += info.size;
    }
    await this.trim();
  }
  mutate(operation) {
    const result = this.serial.then(operation);
    this.serial = result.catch(() => {
    });
    return result;
  }
  async remove(name) {
    await unlink(join(this.directory, name)).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    this.bytes -= this.entries.get(name)?.bytes ?? 0;
    this.entries.delete(name);
  }
  async trim() {
    if (this.bytes <= this.maximumBytes && this.entries.size <= this.maximumEntries) return;
    const oldest = [...this.entries].sort((a, b2) => a[1].used - b2[1].used);
    for (const [name] of oldest) {
      if (this.bytes <= this.maximumBytes && this.entries.size <= this.maximumEntries) break;
      await this.remove(name);
    }
  }
  async get(name, { z: z2, x: x3, y: y2 }) {
    await this.ready;
    const entry = this.entries.get(name);
    if (!entry) return null;
    try {
      if (entry.bytes > MAXIMUM_TILE_BYTES) throw new Error("oversized cached tile");
      const value = JSON.parse(await readFile(join(this.directory, name), "utf8"));
      if (value.schema_version !== 1 || value.coordinate_system !== "GCJ-02" || value.tile?.z !== z2 || value.tile?.x !== x3 || value.tile?.y !== y2 || !Array.isArray(value.roads) || !Array.isArray(value.buildings) || typeof value.source?.retrieved_at !== "string" || !value.source?.source_revision) {
        throw new Error("invalid cached tile");
      }
      entry.used = Date.now();
      await utimes(join(this.directory, name), /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date()).catch(() => {
      });
      return value;
    } catch {
      await this.mutate(() => this.entries.get(name) === entry ? this.remove(name) : void 0);
      return null;
    }
  }
  async put(name, value) {
    await this.ready;
    const serialized = JSON.stringify(value);
    const bytes = Buffer.byteLength(serialized);
    if (bytes > MAXIMUM_TILE_BYTES) throw new Error("tile JSON exceeds the size limit");
    if (bytes > this.maximumBytes) return;
    await this.mutate(async () => {
      const temporary = join(this.directory, `${name}.${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, serialized, { mode: 384 });
        await rename(temporary, join(this.directory, name));
      } finally {
        await unlink(temporary).catch(() => {
        });
      }
      this.bytes += bytes - (this.entries.get(name)?.bytes ?? 0);
      this.entries.set(name, { bytes, used: Date.now() });
      await this.trim();
      this.lastError = null;
    });
  }
  status() {
    return {
      bytes: this.bytes,
      maximum_bytes: this.maximumBytes,
      tiles: this.entries.size,
      maximum_tiles: this.maximumEntries,
      last_error: this.lastError
    };
  }
};

// ../src/map-http.js
async function readLimitedBody(response, maximumBytes) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) {
    await response.body?.cancel();
    throw new Error("upstream response exceeds the size limit");
  }
  const chunks = [];
  let size = 0;
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) throw new Error("upstream response exceeds the size limit");
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    await reader.cancel().catch(() => {
    });
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
__name(readLimitedBody, "readLimitedBody");
function createSemaphore(maximum = 4, maximumQueued = 128) {
  let active = 0;
  const waiting = [];
  return async (operation) => {
    if (active >= maximum) {
      if (waiting.length >= maximumQueued) {
        const error = new Error("map upstream queue is full");
        error.code = "MAP_BUSY";
        throw error;
      }
      await new Promise((resolve2) => waiting.push(resolve2));
    } else {
      active += 1;
    }
    try {
      return await operation();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}
__name(createSemaphore, "createSemaphore");

// ../src/map-tiles.js
var MAP_BUILD_MANIFEST = "https://build-metadata.protomaps.dev/builds.json";
var DAY_MS = 864e5;
var MAXIMUM_RANGE_BYTES = 8 * 1024 * 1024;
var unzip = promisify(gunzip);
var MOTOR_ROADS = /* @__PURE__ */ new Set([
  "motorway",
  "motorway_link",
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "residential",
  "living_street",
  "service",
  "unclassified",
  "road",
  "track"
]);
var MapTileError = class extends Error {
  static {
    __name(this, "MapTileError");
  }
  constructor(code, message, retryable = true) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
};
function validateTileCoordinates(z2, x3, y2) {
  if (z2 !== 15 || !Number.isSafeInteger(x3) || !Number.isSafeInteger(y2) || x3 < 0 || y2 < 0 || x3 >= 2 ** z2 || y2 >= 2 ** z2) {
    throw new MapTileError("INVALID_REQUEST", "map tiles require z=15 and x/y in 0..32767", false);
  }
}
__name(validateTileCoordinates, "validateTileCoordinates");
function tileBoundsWgs84(z2, x3, y2) {
  validateTileCoordinates(z2, x3, y2);
  const latitude = /* @__PURE__ */ __name((row) => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / 2 ** z2))) * 180 / Math.PI, "latitude");
  return [x3 / 2 ** z2 * 360 - 180, latitude(y2 + 1), (x3 + 1) / 2 ** z2 * 360 - 180, latitude(y2)];
}
__name(tileBoundsWgs84, "tileBoundsWgs84");
function roadClass(detail) {
  if (detail.startsWith("motorway")) return "motorway";
  if (/^(primary|trunk)/.test(detail)) return "primary";
  if (/^(secondary|tertiary)/.test(detail)) return "secondary";
  if (["residential", "living_street"].includes(detail)) return "residential";
  return detail === "service" ? "service" : "other";
}
__name(roadClass, "roadClass");
function transformVectorTile(data, { z: z2, x: x3, y: y2, revision, retrievedAt = (/* @__PURE__ */ new Date()).toISOString() }) {
  validateTileCoordinates(z2, x3, y2);
  const result = {
    schema_version: 1,
    coordinate_system: "GCJ-02",
    tile: { z: z2, x: x3, y: y2 },
    roads: [],
    buildings: [],
    source: {
      provider: "protomaps-openstreetmap",
      licence: "ODbL-1.0",
      attribution_url: "https://www.openstreetmap.org/copyright",
      retrieved_at: retrievedAt,
      source_revision: revision,
      bbox_wgs84: tileBoundsWgs84(z2, x3, y2)
    }
  };
  if (!data) return result;
  if (data.byteLength > MAXIMUM_TILE_BYTES) throw new MapTileError("MAP_TILE_TOO_LARGE", "map tile exceeds decode limit");
  let pointCount = 0;
  function points(coordinates, polygon = false) {
    const output = [];
    for (const coordinate of coordinates) {
      if (++pointCount > 12e4) throw new MapTileError("MAP_TILE_TOO_LARGE", "map tile has too many vertices");
      const [longitude_deg, latitude_deg] = coordinate;
      if (!Number.isFinite(longitude_deg) || !Number.isFinite(latitude_deg) || Math.abs(longitude_deg) > 180 || Math.abs(latitude_deg) > 90) continue;
      const point = wgs84ToGcj02({ longitude_deg, latitude_deg });
      const value = [Math.round(point.latitude_deg * 1e6), Math.round(point.longitude_deg * 1e6)];
      const previous = output.at(-1);
      if (!previous || previous[0] !== value[0] || previous[1] !== value[1]) output.push(value);
    }
    if (polygon && output.length > 1 && output[0][0] === output.at(-1)[0] && output[0][1] === output.at(-1)[1]) output.pop();
    if (output.length > 2048) throw new MapTileError("MAP_TILE_TOO_LARGE", "map feature has too many vertices");
    return output;
  }
  __name(points, "points");
  try {
    const tile = new VectorTile(new PbfReader(data));
    for (const layerName of ["roads", "buildings"]) {
      const layer = tile.layers[layerName];
      if (!layer) continue;
      if (layer.length > 5e4) throw new MapTileError("MAP_TILE_TOO_LARGE", "map tile has too many source features");
      for (let i2 = 0; i2 < layer.length; i2 += 1) {
        const feature = layer.feature(i2);
        const properties = feature.properties;
        if (layerName === "roads") {
          const detail = String(properties.kind_detail ?? "");
          if (feature.type !== 2 || !MOTOR_ROADS.has(detail)) continue;
          const geometry = feature.toGeoJSON(x3, y2, z2).geometry;
          const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
          for (const line of lines) {
            const vertices = points(line);
            if (vertices.length >= 2) result.roads.push({ class: roadClass(detail), points_e6: vertices });
          }
        } else {
          if (feature.type !== 3 || properties.kind !== "building") continue;
          const geometry = feature.toGeoJSON(x3, y2, z2).geometry;
          const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
          for (const polygon of polygons) {
            const vertices = points(polygon[0] ?? [], true);
            if (new Set(vertices.map((v2) => v2.join(","))).size < 3) continue;
            const building = { class: "generic", points_e6: vertices };
            if (typeof properties.name === "string" && properties.name.trim()) building.name = properties.name.trim().slice(0, 120);
            result.buildings.push(building);
          }
        }
      }
    }
  } catch (error) {
    if (error instanceof MapTileError) throw error;
    throw new MapTileError("MAP_INVALID_TILE", "map source returned an invalid vector tile");
  }
  if (result.roads.length + result.buildings.length > 12e3) {
    throw new MapTileError("MAP_TILE_TOO_LARGE", "map tile has too many features");
  }
  if (Buffer.byteLength(JSON.stringify(result)) > MAXIMUM_TILE_BYTES) {
    throw new MapTileError("MAP_TILE_TOO_LARGE", "map tile JSON exceeds the size limit");
  }
  return result;
}
__name(transformVectorTile, "transformVectorTile");
async function boundedDecompress(data, compression) {
  if (data.byteLength > MAXIMUM_RANGE_BYTES) throw new MapTileError("MAP_TILE_TOO_LARGE", "compressed map block exceeds limit");
  if (compression === J.None) return data;
  if (compression !== J.Gzip) throw new MapTileError("MAP_INVALID_SOURCE", "unsupported map source compression");
  const buffer = await unzip(Buffer.from(data), { maxOutputLength: MAXIMUM_TILE_BYTES });
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}
__name(boundedDecompress, "boundedDecompress");
function validatedSourceUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError("map source must be an HTTPS PMTiles URL");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || !url.pathname.endsWith(".pmtiles")) {
    throw new TypeError("map source must be an HTTPS PMTiles URL without credentials or fragment");
  }
  return url.href;
}
__name(validatedSourceUrl, "validatedSourceUrl");
function createRangeSource(url, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 1e4,
  withSlot = createSemaphore(4)
} = {}) {
  const sourceUrl = validatedSourceUrl(url);
  return {
    getKey: /* @__PURE__ */ __name(() => sourceUrl, "getKey"),
    async getBytes(offset, length, signal, etag) {
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0 || length > MAXIMUM_RANGE_BYTES || !Number.isSafeInteger(offset + length)) {
        throw new MapTileError("MAP_INVALID_SOURCE", "map source requested an invalid byte range");
      }
      return withSlot(async () => {
        const deadline = AbortSignal.timeout(timeoutMs);
        const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
        try {
          const response = await fetchImpl(sourceUrl, {
            headers: { Range: `bytes=${offset}-${offset + length - 1}`, "Accept-Encoding": "identity" },
            signal: requestSignal,
            redirect: "error"
          });
          if (response.status !== 206) {
            await response.body?.cancel();
            throw new MapTileError(
              response.status === 404 ? "MAP_SOURCE_NOT_FOUND" : "MAP_UPSTREAM_UNAVAILABLE",
              "map source did not return a byte range"
            );
          }
          const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
          const actualEnd = match ? Number(match[2]) : -1;
          const total = match ? Number(match[3]) : -1;
          const initialEof = offset === 0 && total > 0 && total < length && actualEnd === total - 1;
          if (!match || Number(match[1]) !== offset || !initialEof && actualEnd !== offset + length - 1 || total <= actualEnd || actualEnd < offset) {
            await response.body?.cancel();
            throw new MapTileError("MAP_INVALID_SOURCE", "map source returned an incorrect byte range");
          }
          const actualEtag = response.headers.get("etag") ?? void 0;
          if (etag && actualEtag && etag !== actualEtag) {
            await response.body?.cancel();
            throw new v("map source changed during range retrieval");
          }
          const buffer = await readLimitedBody(response, length);
          if (buffer.length !== actualEnd - offset + 1) throw new MapTileError("MAP_INVALID_SOURCE", "map source returned a truncated byte range");
          return { data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), etag: actualEtag };
        } catch (error) {
          if (error instanceof MapTileError || error instanceof v) throw error;
          throw new MapTileError(deadline.aborted ? "MAP_UPSTREAM_TIMEOUT" : "MAP_UPSTREAM_UNAVAILABLE", "map byte-range request failed");
        }
      });
    }
  };
}
__name(createRangeSource, "createRangeSource");
function selectLatestBuild(manifest) {
  if (!Array.isArray(manifest)) throw new MapTileError("MAP_INVALID_MANIFEST", "map build list is invalid");
  const builds = manifest.filter((item) => /^\d{8}\.pmtiles$/.test(item?.key ?? "") && Number.isSafeInteger(item.size) && item.size > 0 && Number.isFinite(Date.parse(item.uploaded)) && /^4\.\d+\.\d+$/.test(item.version ?? ""));
  builds.sort((a, b2) => b2.key.localeCompare(a.key));
  const latest = builds[0];
  if (!latest) throw new MapTileError("MAP_INVALID_MANIFEST", "map build list has no completed source");
  return {
    url: `https://build.protomaps.com/${latest.key}`,
    revision: latest.key.slice(0, 8),
    schema_version: latest.version,
    uploaded_at: latest.uploaded
  };
}
__name(selectLatestBuild, "selectLatestBuild");
function createMapTileProvider({
  url = "auto",
  cacheDirectory = resolve(".cache/map-tiles"),
  maximumCacheBytes = 1024 ** 3,
  fetchImpl = globalThis.fetch,
  timeoutMs = 1e4,
  now = /* @__PURE__ */ __name(() => Date.now(), "now"),
  archiveFactory,
  storage,
  scheduleRefresh = true,
  backgroundTask = /* @__PURE__ */ __name((task) => {
    void task;
  }, "backgroundTask")
} = {}) {
  if (url === "disabled") return null;
  const automatic = url === "auto";
  if (!automatic) validatedSourceUrl(url);
  const namespace = createHash("sha256").update(automatic ? "protomaps-auto" : url).digest("hex").slice(0, 16);
  const cache = storage?.cache ?? new MapDiskCache(cacheDirectory, maximumCacheBytes);
  const statePath = join2(cacheDirectory, `source-${namespace}.json`);
  const withRangeSlot = createSemaphore(4);
  const withTileSlot = createSemaphore(4);
  const inflight = /* @__PURE__ */ new Map();
  let source = null, archive = null, refreshing = null, lastMetadataAttempt = 0, metadataFailed = false;
  let lastMetadataSuccess = null, lastSuccess = null, lastError = null;
  let closed = false;
  function useSource(candidate) {
    if (source?.url === candidate.url) return;
    const rangeSource = createRangeSource(candidate.url, { fetchImpl, timeoutMs, withSlot: withRangeSlot });
    archive = archiveFactory ? archiveFactory(candidate.url) : new w(
      rangeSource,
      new C(64, false, boundedDecompress),
      boundedDecompress
    );
    source = candidate;
  }
  __name(useSource, "useSource");
  const ready = (async () => {
    await cache.ready;
    if (automatic) {
      try {
        const stored = storage ? await storage.readSource(namespace) : JSON.parse(await readFile2(statePath, "utf8"));
        if (/^https:\/\/build\.protomaps\.com\/\d{8}\.pmtiles$/.test(stored.url)) {
          useSource(stored);
          if (storage && Number.isFinite(stored.refreshed_at_ms) && stored.refreshed_at_ms <= now()) {
            lastMetadataAttempt = stored.refreshed_at_ms;
            lastMetadataSuccess = new Date(stored.refreshed_at_ms).toISOString();
          }
        }
      } catch {
      }
    } else {
      useSource({ url, revision: new URL(url).pathname.split("/").at(-1), schema_version: null });
    }
  })();
  async function refreshSource(force = false) {
    await ready;
    if (!automatic) return;
    if (refreshing) return refreshing;
    if (metadataFailed && lastMetadataAttempt && now() - lastMetadataAttempt < 6e4) return;
    if (!force && lastMetadataAttempt && now() - lastMetadataAttempt < (metadataFailed ? 6e4 : DAY_MS)) return;
    lastMetadataAttempt = now();
    refreshing = (async () => {
      try {
        const response = await fetchImpl(MAP_BUILD_MANIFEST, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error"
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error("manifest unavailable");
        }
        const candidate = selectLatestBuild(JSON.parse((await readLimitedBody(response, 2 * 1024 * 1024)).toString("utf8")));
        useSource(candidate);
        lastMetadataSuccess = new Date(now()).toISOString();
        metadataFailed = false;
        if (storage) {
          await storage.writeSource(namespace, { ...candidate, refreshed_at_ms: now() });
        } else {
          const temporary = `${statePath}.tmp`;
          await writeFile2(temporary, JSON.stringify(candidate), { mode: 384 });
          await rename2(temporary, statePath);
        }
      } catch {
        metadataFailed = true;
        lastError = "MAP_METADATA_UNAVAILABLE";
        if (!source) throw new MapTileError(lastError, "map source metadata is unavailable");
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }
  __name(refreshSource, "refreshSource");
  function load(z2, x3, y2, name) {
    if (inflight.has(name)) return inflight.get(name);
    if (inflight.size >= 128) return Promise.reject(new MapTileError("MAP_BUSY", "too many map downloads are pending"));
    const pending = withTileSlot(async () => {
      await refreshSource();
      if (!archive) throw new MapTileError("MAP_UPSTREAM_UNAVAILABLE", "map source is unavailable");
      const retrieve = /* @__PURE__ */ __name(async () => {
        const current = archive;
        const revision = source.revision;
        const header = await current.getHeader();
        if (header.tileType !== O.Mvt || header.minZoom > 15 || header.maxZoom < 15) {
          throw new MapTileError("MAP_INVALID_SOURCE", "map source does not contain z15 vector tiles");
        }
        const data = await current.getZxy(z2, x3, y2, AbortSignal.timeout(timeoutMs * 3));
        return transformVectorTile(data?.data, { z: z2, x: x3, y: y2, revision, retrievedAt: new Date(now()).toISOString() });
      }, "retrieve");
      let result;
      try {
        result = await retrieve();
      } catch (error) {
        if (!automatic || error.code !== "MAP_SOURCE_NOT_FOUND") throw error;
        await refreshSource(true);
        result = await retrieve();
      }
      await cache.put(name, result).catch(() => {
        cache.lastError = "MAP_CACHE_WRITE_FAILED";
      });
      lastSuccess = new Date(now()).toISOString();
      lastError = null;
      return result;
    }).catch((error) => {
      lastError = error.code ?? "MAP_UPSTREAM_UNAVAILABLE";
      if (error instanceof MapTileError) throw error;
      throw new MapTileError(lastError, "map tile download failed");
    }).finally(() => inflight.delete(name));
    inflight.set(name, pending);
    return pending;
  }
  __name(load, "load");
  const timer = automatic && scheduleRefresh ? setInterval(() => {
    refreshSource().catch(() => {
    });
  }, DAY_MS) : null;
  timer?.unref();
  return {
    async initialize() {
      await ready;
      await refreshSource().catch(() => {
      });
    },
    async getTile(z2, x3, y2) {
      validateTileCoordinates(z2, x3, y2);
      await ready;
      const name = `map-v1-${namespace}-${z2}-${x3}-${y2}.json`;
      const cached = await cache.get(name, { z: z2, x: x3, y: y2 });
      if (cached) {
        if (!closed) backgroundTask(refreshSource().then(() => {
          if (source && (source.revision !== cached.source.source_revision || now() - Date.parse(cached.source.retrieved_at) > 7 * DAY_MS)) return load(z2, x3, y2, name);
        }).catch(() => {
        }));
        return cached;
      }
      return load(z2, x3, y2, name);
    },
    status() {
      return {
        enabled: true,
        mode: automatic ? "auto" : "fixed",
        source_revision: source?.revision ?? null,
        source_schema_version: source?.schema_version ?? null,
        last_metadata_refresh: lastMetadataSuccess,
        last_metadata_error: metadataFailed ? "MAP_METADATA_UNAVAILABLE" : null,
        last_success_at: lastSuccess,
        last_error: lastError,
        cache: cache.status()
      };
    },
    close() {
      closed = true;
      if (timer) clearInterval(timer);
    }
  };
}
__name(createMapTileProvider, "createMapTileProvider");

// ../src/upstream-retry.js
var TRANSIENT_HTTP_STATUSES = /* @__PURE__ */ new Set([408, 500, 502, 503, 504]);
function isTransientUpstreamStatus(status) {
  return TRANSIENT_HTTP_STATUSES.has(Number(status));
}
__name(isTransientUpstreamStatus, "isTransientUpstreamStatus");
function abortReason(signal) {
  return signal?.reason ?? new DOMException("The operation was aborted", "AbortError");
}
__name(abortReason, "abortReason");
function waitForBackoff(delayMs, signal) {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  if (delayMs <= 0) return Promise.resolve();
  return new Promise((resolve2, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve2();
    }, delayMs);
    const onAbort = /* @__PURE__ */ __name(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(abortReason(signal));
    }, "onAbort");
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
__name(waitForBackoff, "waitForBackoff");
async function fetchGetWithTransientRetry(fetchImpl, url, {
  headers,
  signal,
  maxAttempts = 3,
  retryDelayMs = 100
} = {}) {
  const boundedAttempts = Math.max(1, Math.min(3, Math.trunc(Number(maxAttempts)) || 1));
  const boundedDelayMs = Math.max(0, Math.min(250, Number(retryDelayMs) || 0));
  for (let attempt = 1; attempt <= boundedAttempts; attempt += 1) {
    if (signal?.aborted) throw abortReason(signal);
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers,
        signal
      });
      if (!isTransientUpstreamStatus(response.status) || attempt === boundedAttempts) {
        return response;
      }
      try {
        await response.body?.cancel();
      } catch {
      }
    } catch (error) {
      if (signal?.aborted || attempt === boundedAttempts) throw error;
    }
    await waitForBackoff(boundedDelayMs * 2 ** (attempt - 1), signal);
  }
  throw new Error("unreachable upstream retry state");
}
__name(fetchGetWithTransientRetry, "fetchGetWithTransientRetry");

// ../src/amap-cities.js
var DISTRICT_ENDPOINT = "https://restapi.amap.com/v3/config/district";
var MUNICIPALITIES = /* @__PURE__ */ new Set(["110000", "120000", "310000", "500000"]);
var AmapCitiesError = class extends Error {
  static {
    __name(this, "AmapCitiesError");
  }
  constructor(code, message, retryable = true) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
};
function validateCityKeywords(value) {
  const keywords = typeof value === "string" ? value.trim() : "";
  if (keywords.length < 2 || keywords.length > 80) {
    throw new AmapCitiesError("INVALID_REQUEST", "keywords must contain 2 to 80 characters", false);
  }
  return keywords;
}
__name(validateCityKeywords, "validateCityKeywords");
function districtBoundsWgs84(polyline) {
  if (typeof polyline !== "string" || polyline.length > 8 * 1024 * 1024) return null;
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity, count = 0;
  for (const pair of polyline.split(/[;|]/)) {
    if (!pair.trim()) continue;
    if (++count > 25e4) throw new AmapCitiesError("CITY_BOUNDARY_TOO_LARGE", "district boundary exceeds the size limit");
    const parts = pair.split(",");
    if (parts.length !== 2 || parts.some((part) => part.trim() === "")) return null;
    const [longitude_deg, latitude_deg] = parts.map(Number);
    if (!Number.isFinite(longitude_deg) || !Number.isFinite(latitude_deg) || Math.abs(longitude_deg) > 180 || Math.abs(latitude_deg) > 90) return null;
    const point = gcj02ToWgs84({ longitude_deg, latitude_deg });
    west = Math.min(west, point.longitude_deg);
    east = Math.max(east, point.longitude_deg);
    south = Math.min(south, point.latitude_deg);
    north = Math.max(north, point.latitude_deg);
  }
  return count >= 3 && west < east && south < north ? [west, south, east, north] : null;
}
__name(districtBoundsWgs84, "districtBoundsWgs84");
function transformAmapCities(payload) {
  if (!payload || String(payload.status) !== "1") {
    const code = /^\d{5}$/.test(String(payload?.infocode)) ? String(payload.infocode) : "UNKNOWN";
    throw new AmapCitiesError(`AMAP_${code}`, `AMap city search failed (${code})`, !code.startsWith("10"));
  }
  if (!Array.isArray(payload.districts)) throw new AmapCitiesError("INVALID_RESPONSE", "AMap city results are invalid");
  const cities = [], seen = /* @__PURE__ */ new Set();
  let missingBoundary = false;
  for (const district of payload.districts.slice(0, 20)) {
    const id = String(district.adcode ?? "");
    const municipality = district?.level === "province" && MUNICIPALITIES.has(id);
    if (!["city", "district"].includes(district?.level) && !municipality) continue;
    const name = typeof district.name === "string" ? district.name.trim().slice(0, 80) : "";
    if (!/^\d{6}$/.test(id) || !name || seen.has(id)) continue;
    const bounds = districtBoundsWgs84(district.polyline);
    if (!bounds) {
      missingBoundary = true;
      continue;
    }
    cities.push({ id, name, detail: district.level === "district" ? "\u533A\u53BF\u8303\u56F4" : "\u5168\u5E02\u8303\u56F4", bounds_wgs84: bounds });
    seen.add(id);
  }
  if (!cities.length && missingBoundary) {
    throw new AmapCitiesError("CITY_BOUNDARY_UNAVAILABLE", "city results have no usable district boundary");
  }
  return { cities };
}
__name(transformAmapCities, "transformAmapCities");
function createAmapCitiesProvider({
  key,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8e3,
  maxAttempts = 3,
  retryDelayMs = 100
} = {}) {
  return {
    async searchCities({ keywords } = {}) {
      keywords = validateCityKeywords(keywords);
      if (typeof key !== "string" || !key.trim()) {
        throw new AmapCitiesError("SERVER_MISCONFIGURED", "AMap server key is not configured", false);
      }
      const url = new URL(DISTRICT_ENDPOINT);
      for (const [name, value] of Object.entries({
        key,
        keywords,
        subdistrict: "0",
        extensions: "all",
        page: "1",
        offset: "20",
        output: "JSON"
      })) url.searchParams.set(name, value);
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        const response = await fetchGetWithTransientRetry(fetchImpl, url, {
          headers: { Accept: "application/json" },
          signal,
          maxAttempts,
          retryDelayMs
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new AmapCitiesError("PROVIDER_UNAVAILABLE", "AMap district search is unavailable");
        }
        let payload;
        try {
          payload = JSON.parse((await readLimitedBody(response, 12 * 1024 * 1024)).toString("utf8"));
        } catch {
          throw new AmapCitiesError("INVALID_RESPONSE", "AMap district response is invalid or too large");
        }
        return transformAmapCities(payload);
      } catch (error) {
        if (signal.aborted) throw new AmapCitiesError("PROVIDER_TIMEOUT", "AMap district search timed out");
        if (error instanceof AmapCitiesError) throw error;
        throw new AmapCitiesError("PROVIDER_UNAVAILABLE", "AMap district search is unavailable");
      }
    }
  };
}
__name(createAmapCitiesProvider, "createAmapCitiesProvider");

// ../src/gateway.js
var DEFAULT_MAX_BODY_BYTES = 8192;
var RATE_WINDOW_MS = 6e4;
var BodyReadError = class extends Error {
  static {
    __name(this, "BodyReadError");
  }
  constructor(code, message) {
    super(message);
    this.code = code;
    this.retryable = false;
  }
};
async function readJsonBody(request, maximumBytes) {
  let receivedBytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    receivedBytes += chunk.length;
    if (receivedBytes > maximumBytes) {
      throw new BodyReadError("REQUEST_TOO_LARGE", "request body exceeds the size limit");
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BodyReadError("INVALID_JSON", "request body is not valid JSON");
  }
}
__name(readJsonBody, "readJsonBody");
function setCommonHeaders(response, allowedOrigin) {
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (allowedOrigin) {
    response.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    response.setHeader("Vary", "Origin");
  }
}
__name(setCommonHeaders, "setCommonHeaders");
function sendJson(response, statusCode, body, allowedOrigin) {
  setCommonHeaders(response, allowedOrigin);
  response.statusCode = statusCode;
  response.end(JSON.stringify(body));
}
__name(sendJson, "sendJson");
var gzipTile = promisify2(gzip);
function acceptsGzip(header) {
  const weights = new Map(String(header ?? "").split(",").map((value) => {
    const [encoding, ...params] = value.trim().toLowerCase().split(";");
    const quality = params.find((param) => /^\s*q\s*=/.test(param));
    return [encoding.trim(), quality === void 0 ? 1 : Number(quality.split("=")[1])];
  }));
  const q2 = weights.get("gzip") ?? weights.get("*") ?? 0;
  return q2 > 0 && q2 <= 1;
}
__name(acceptsGzip, "acceptsGzip");
async function sendMapTile(request, response, body, allowedOrigin) {
  const json = Buffer.from(JSON.stringify(body));
  const compressed = json.length >= 1024 && acceptsGzip(request.headers["accept-encoding"]) ? await gzipTile(json, { level: 3 }).catch(() => null) : null;
  if (response.destroyed) return;
  setCommonHeaders(response, allowedOrigin);
  response.setHeader("Vary", allowedOrigin ? "Origin, Accept-Encoding" : "Accept-Encoding");
  response.statusCode = 200;
  if (compressed && compressed.length < json.length) {
    response.setHeader("Content-Encoding", "gzip");
    response.setHeader("Content-Length", compressed.length);
    response.end(compressed);
  } else {
    response.setHeader("Content-Length", json.length);
    response.end(json);
  }
}
__name(sendMapTile, "sendMapTile");
function requestIdFrom(value) {
  return validRequestId(value?.request_id) ? value.request_id : null;
}
__name(requestIdFrom, "requestIdFrom");
function safeError(error) {
  const knownCode = typeof error?.code === "string" && /^[A-Z0-9_]+$/.test(error.code);
  return {
    code: knownCode ? error.code : "INTERNAL_ERROR",
    message: knownCode ? String(error.message).slice(0, 160) : "route request failed",
    retryable: knownCode ? error.retryable !== false : true
  };
}
__name(safeError, "safeError");
function validatePlaceQuery(requestUrl) {
  const keywords = String(requestUrl.searchParams.get("keywords") ?? "").trim();
  const region = String(requestUrl.searchParams.get("region") ?? "").trim();
  const longitudeText = String(requestUrl.searchParams.get("longitude_deg") ?? "").trim();
  const latitudeText = String(requestUrl.searchParams.get("latitude_deg") ?? "").trim();
  if (keywords.length < 2 || keywords.length > 80) {
    throw new BodyReadError("INVALID_REQUEST", "keywords must contain 2 to 80 characters");
  }
  if (region.length > 32) {
    throw new BodyReadError("INVALID_REQUEST", "region must not exceed 32 characters");
  }
  if (longitudeText === "" !== (latitudeText === "")) {
    throw new BodyReadError(
      "INVALID_REQUEST",
      "longitude_deg and latitude_deg must be provided together"
    );
  }
  let origin;
  if (longitudeText !== "") {
    const longitudeDeg = Number(longitudeText);
    const latitudeDeg = Number(latitudeText);
    if (!Number.isFinite(longitudeDeg) || longitudeDeg < -180 || longitudeDeg > 180) {
      throw new BodyReadError("INVALID_REQUEST", "longitude_deg is out of range");
    }
    if (!Number.isFinite(latitudeDeg) || latitudeDeg < -90 || latitudeDeg > 90) {
      throw new BodyReadError("INVALID_REQUEST", "latitude_deg is out of range");
    }
    origin = {
      coordinate_system: "WGS84",
      longitude_deg: longitudeDeg,
      latitude_deg: latitudeDeg
    };
  }
  return { keywords, region, origin };
}
__name(validatePlaceQuery, "validatePlaceQuery");
var MAXIMUM_RATE_BUCKETS = 4096;
function isLoopbackAddress(address) {
  if (typeof address !== "string") return false;
  return address === "::1" || address.startsWith("127.") || address.startsWith("::ffff:127.");
}
__name(isLoopbackAddress, "isLoopbackAddress");
function clientAddress(request) {
  const remote = request.socket?.remoteAddress;
  if (isLoopbackAddress(remote)) {
    const realIp = String(request.headers["x-real-ip"] ?? "").trim();
    if (realIp !== "") return realIp;
  }
  return remote ?? "unknown";
}
__name(clientAddress, "clientAddress");
function createRateLimiter() {
  const buckets = /* @__PURE__ */ new Map();
  function rateLimit(request, category, maximumRequests, now = Date.now()) {
    const key = `${category}:${clientAddress(request)}`;
    let bucket = buckets.get(key);
    if (!bucket || now - bucket.startedAt >= RATE_WINDOW_MS) {
      bucket = { startedAt: now, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (buckets.size > MAXIMUM_RATE_BUCKETS) {
      for (const [bucketKey, value] of buckets) {
        if (now - value.startedAt >= RATE_WINDOW_MS) buckets.delete(bucketKey);
        if (buckets.size <= MAXIMUM_RATE_BUCKETS) break;
      }
      while (buckets.size > MAXIMUM_RATE_BUCKETS) {
        buckets.delete(buckets.keys().next().value);
      }
    }
    return bucket.count <= maximumRequests;
  }
  __name(rateLimit, "rateLimit");
  Object.defineProperty(rateLimit, "size", { get: /* @__PURE__ */ __name(() => buckets.size, "get") });
  return rateLimit;
}
__name(createRateLimiter, "createRateLimiter");
function createGateway({
  provider,
  mapProvider = null,
  allowedOrigin = "http://localhost:5173",
  maximumBodyBytes = DEFAULT_MAX_BODY_BYTES,
  providerMode = "fixture"
} = {}) {
  if (!provider || typeof provider.planRoute !== "function") {
    throw new TypeError("provider.planRoute is required");
  }
  const rateLimit = createRateLimiter();
  return createServer(async (request, response) => {
    const requestUrl = new URL(request.url ?? "/", "http://gateway.local");
    if (request.method === "OPTIONS") {
      setCommonHeaders(response, allowedOrigin);
      response.statusCode = 204;
      response.end();
      return;
    }
    if (request.method === "GET" && requestUrl.pathname === "/healthz") {
      sendJson(
        response,
        200,
        {
          status: "ok",
          // Both amap and osrm are live route providers; fixture/disabled are not.
          ready_for_live_navigation: providerMode === "amap" || providerMode === "osrm",
          provider: providerMode,
          capabilities: {
            route_planning: providerMode === "amap" || providerMode === "osrm",
            // Free OSRM endpoints expose no live traffic; only amap does.
            route_traffic: providerMode === "amap",
            // Route Planning v2 exposes neither legal road speed limits nor
            // live signal phases. API readiness must not imply those feeds.
            road_speed_limits: false,
            traffic_light_countdown: false,
            surrounding_map: typeof mapProvider?.getTile === "function",
            map_city_search: typeof provider.searchCities === "function"
          },
          map_source: mapProvider?.status?.() ?? { enabled: false }
        },
        allowedOrigin
      );
      return;
    }
    const isMapTile = request.method === "GET" && requestUrl.pathname.startsWith("/v1/map/tiles/");
    const isCitySearch = request.method === "GET" && requestUrl.pathname === "/v1/map/cities";
    if (isMapTile || isCitySearch) {
      if (!rateLimit(request, isMapTile ? "map-tiles" : "map-cities", isMapTile ? 600 : 30)) {
        response.setHeader("Retry-After", "60");
        sendJson(response, 429, { protocol_version: 1, error: {
          code: "RATE_LIMITED",
          message: "too many map requests",
          retryable: true
        } }, allowedOrigin);
        return;
      }
      try {
        let result;
        if (isMapTile) {
          const match = /^\/v1\/map\/tiles\/(\d+)\/(\d+)\/(\d+)$/.exec(requestUrl.pathname);
          if (!match || requestUrl.search) throw new BodyReadError("INVALID_REQUEST", "invalid map tile path or query");
          const [z2, x3, y2] = match.slice(1).map(Number);
          validateTileCoordinates(z2, x3, y2);
          if (!mapProvider) throw new BodyReadError("MAP_DISABLED", "surrounding map source is disabled");
          result = await mapProvider.getTile(z2, x3, y2);
        } else {
          if ([...requestUrl.searchParams.keys()].some((key) => key !== "keywords") || requestUrl.searchParams.getAll("keywords").length !== 1) {
            throw new BodyReadError("INVALID_REQUEST", "city search accepts only keywords");
          }
          const keywords = validateCityKeywords(requestUrl.searchParams.get("keywords"));
          if (typeof provider.searchCities !== "function") throw new BodyReadError("SERVER_MISCONFIGURED", "city search is unavailable");
          result = await provider.searchCities({ keywords });
        }
        if (isMapTile) await sendMapTile(request, response, result, allowedOrigin);
        else sendJson(response, 200, result, allowedOrigin);
      } catch (error) {
        const publicError = safeError(error);
        if (publicError.code === "MAP_BUSY") response.setHeader("Retry-After", "5");
        sendJson(
          response,
          publicError.code === "INVALID_REQUEST" ? 400 : 503,
          { protocol_version: 1, error: publicError },
          allowedOrigin
        );
      }
      return;
    }
    if (request.method === "GET" && requestUrl.pathname === "/v1/places") {
      if (!rateLimit(request, "places", 60)) {
        response.setHeader("Retry-After", "60");
        sendJson(
          response,
          429,
          { protocol_version: 1, error: { code: "RATE_LIMITED", message: "too many place searches", retryable: true } },
          allowedOrigin
        );
        return;
      }
      if (typeof provider.searchPlaces !== "function") {
        sendJson(
          response,
          503,
          {
            protocol_version: 1,
            error: { code: "SERVER_MISCONFIGURED", message: "place search is unavailable", retryable: false }
          },
          allowedOrigin
        );
        return;
      }
      try {
        const query = validatePlaceQuery(requestUrl);
        const result = await provider.searchPlaces(query);
        sendJson(response, 200, result, allowedOrigin);
      } catch (error) {
        const publicError = safeError(error);
        sendJson(
          response,
          publicError.code === "INVALID_REQUEST" ? 400 : 503,
          { protocol_version: 1, error: publicError },
          allowedOrigin
        );
      }
      return;
    }
    const isRouteRequest = request.method === "POST" && (requestUrl.pathname === "/v1/routes" || requestUrl.pathname === "/v1/route-options");
    if (!isRouteRequest) {
      sendJson(
        response,
        404,
        {
          protocol_version: 1,
          request_id: null,
          error: { code: "NOT_FOUND", message: "endpoint not found", retryable: false }
        },
        allowedOrigin
      );
      return;
    }
    if (!rateLimit(request, "routes", 30)) {
      response.setHeader("Retry-After", "60");
      sendJson(
        response,
        429,
        {
          protocol_version: 1,
          request_id: null,
          error: { code: "RATE_LIMITED", message: "too many route requests", retryable: true }
        },
        allowedOrigin
      );
      return;
    }
    let body;
    try {
      body = await readJsonBody(request, maximumBodyBytes);
      validateRouteRequest(body);
      if (requestUrl.pathname === "/v1/route-options") {
        const routes = typeof provider.planRouteOptions === "function" ? await provider.planRouteOptions(body) : [await provider.planRoute(body)];
        sendJson(
          response,
          200,
          { protocol_version: 1, request_id: body.request_id, routes: routes.slice(0, 3) },
          allowedOrigin
        );
      } else {
        const route = await provider.planRoute(body);
        sendJson(
          response,
          200,
          { protocol_version: 1, request_id: body.request_id, route },
          allowedOrigin
        );
      }
    } catch (error) {
      const publicError = safeError(error);
      const clientError = ["INVALID_REQUEST", "INVALID_JSON", "REQUEST_TOO_LARGE"].includes(
        publicError.code
      );
      sendJson(
        response,
        clientError ? 400 : 503,
        { protocol_version: 1, request_id: requestIdFrom(body), error: publicError },
        allowedOrigin
      );
    }
  });
}
__name(createGateway, "createGateway");

// ../src/amap-transformer.js
import { createHash as createHash2 } from "node:crypto";
var MAX_POLYLINE_POINTS = 8192;
var MAX_MANEUVERS = 512;
var MAX_TRAFFIC_SEGMENTS = 2048;
var AmapTransformError = class extends Error {
  static {
    __name(this, "AmapTransformError");
  }
  constructor(code, message, { retryable = false } = {}) {
    super(message);
    this.name = "AmapTransformError";
    this.code = code;
    this.retryable = retryable;
  }
};
function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}
__name(finiteNumber, "finiteNumber");
function nonNegativeNumber(value, fallback = 0) {
  return Math.max(0, finiteNumber(value, fallback));
}
__name(nonNegativeNumber, "nonNegativeNumber");
function compactText(value, maximumLength) {
  if (Array.isArray(value)) {
    value = value.join("/");
  }
  return String(value ?? "").trim().slice(0, maximumLength);
}
__name(compactText, "compactText");
function rounded(value, digits = 2) {
  return Number(value.toFixed(digits));
}
__name(rounded, "rounded");
function parsePolyline(polyline) {
  if (typeof polyline !== "string" || polyline.trim() === "") {
    return [];
  }
  const points = [];
  for (const encodedPoint of polyline.split(";")) {
    const [longitudeText, latitudeText] = encodedPoint.trim().split(",");
    const longitudeDeg = Number(longitudeText);
    const latitudeDeg = Number(latitudeText);
    if (!Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg) || longitudeDeg < -180 || longitudeDeg > 180 || latitudeDeg < -90 || latitudeDeg > 90) {
      throw new AmapTransformError("INVALID_POLYLINE", "AMap returned an invalid polyline point");
    }
    points.push({
      longitude_deg: rounded(longitudeDeg, 7),
      latitude_deg: rounded(latitudeDeg, 7)
    });
  }
  return points;
}
__name(parsePolyline, "parsePolyline");
function samePoint(left, right) {
  return left?.longitude_deg === right?.longitude_deg && left?.latitude_deg === right?.latitude_deg;
}
__name(samePoint, "samePoint");
function appendPolyline(target, points) {
  for (const point of points) {
    if (!samePoint(target.at(-1), point)) {
      target.push(point);
    }
  }
}
__name(appendPolyline, "appendPolyline");
function stepGeometry(step, stepDistanceM) {
  const polyline = parsePolyline(step.polyline);
  if (polyline.length >= 2 || stepDistanceM === 0) return polyline;
  const tmcs = Array.isArray(step.tmcs) ? step.tmcs : [];
  const recovered = [];
  let coveredDistanceM = 0;
  for (const tmc of tmcs) {
    const distanceM = nonNegativeNumber(tmc.tmc_distance ?? tmc.distance);
    if (distanceM === 0) continue;
    const points = parsePolyline(tmc.tmc_polyline ?? tmc.polyline);
    if (points.length < 2) return [];
    appendPolyline(recovered, points);
    coveredDistanceM += distanceM;
  }
  return coveredDistanceM + 1 >= stepDistanceM ? recovered : [];
}
__name(stepGeometry, "stepGeometry");
function mapAmapManeuver(action, assistantAction = "") {
  const primary = compactText(action, 96);
  const assistant = compactText(assistantAction, 96);
  const combined = `${primary} ${assistant}`;
  if (/到达|目的地/.test(assistant) || /到达目的地/.test(primary)) return "arrive";
  if (/驶出环岛|离开环岛|出环岛/.test(combined)) return "exit";
  if (/环岛/.test(combined)) return "roundabout";
  if (/右后方|右转掉头|向右掉头/.test(combined)) return "u_turn_right";
  if (/左后方|掉头/.test(combined)) return "u_turn_left";
  if (/右前方|稍向右|靠右/.test(combined)) return "slight_right";
  if (/左前方|稍向左|靠左/.test(combined)) return "slight_left";
  if (/急向右|大幅右转/.test(combined)) return "sharp_right";
  if (/急向左|大幅左转/.test(combined)) return "sharp_left";
  if (/右转/.test(combined)) return "right";
  if (/左转/.test(combined)) return "left";
  if (/直行|沿|前行|继续/.test(combined)) return "continue";
  return "unknown";
}
__name(mapAmapManeuver, "mapAmapManeuver");
function mapAmapTrafficStatus(status) {
  const normalized = compactText(status, 32).toLowerCase();
  if (normalized.includes("\u4E25\u91CD\u62E5\u5835") || normalized === "blocked" || normalized === "severe") {
    return "severe";
  }
  if (normalized.includes("\u62E5\u5835") || normalized === "congested") return "congested";
  if (normalized.includes("\u7F13\u884C") || normalized === "slow") return "slow";
  if (normalized.includes("\u7545\u901A") || normalized === "smooth" || normalized === "free") {
    return "free_flow";
  }
  return "unknown";
}
__name(mapAmapTrafficStatus, "mapAmapTrafficStatus");
function roundaboutExit(action, assistantAction) {
  const match = `${action ?? ""} ${assistantAction ?? ""}`.match(/第\s*(\d{1,2})\s*个?出口/);
  return match ? Math.min(32, Number(match[1])) : 0;
}
__name(roundaboutExit, "roundaboutExit");
function appendTraffic(target, segment) {
  if (segment.end_offset_m <= segment.start_offset_m) return;
  const previous = target.at(-1);
  if (previous && previous.level === segment.level && Math.abs(previous.end_offset_m - segment.start_offset_m) < 0.01) {
    previous.end_offset_m = segment.end_offset_m;
    return;
  }
  target.push(segment);
}
__name(appendTraffic, "appendTraffic");
function routeIdentifier(path, polyline, totalDistanceM, totalDurationS) {
  const providerId = compactText(path.path_id ?? path.pathid ?? path.id, 80);
  if (providerId) return `amap-${providerId}`.slice(0, 96);
  const signature = JSON.stringify({
    totalDistanceM,
    totalDurationS,
    polyline
  });
  return `amap-${createHash2("sha256").update(signature).digest("hex").slice(0, 20)}`;
}
__name(routeIdentifier, "routeIdentifier");
function assertAmapSuccess(payload) {
  if (!payload || typeof payload !== "object") {
    throw new AmapTransformError("INVALID_RESPONSE", "AMap returned a non-object response", {
      retryable: true
    });
  }
  if (String(payload.status) !== "1") {
    const providerCode = compactText(payload.infocode, 24) || "UNKNOWN";
    throw new AmapTransformError(
      `AMAP_${providerCode}`,
      `AMap route planning failed (${providerCode})`,
      { retryable: providerCode.startsWith("10") === false }
    );
  }
}
__name(assertAmapSuccess, "assertAmapSuccess");
function transformAmapRouteV2(payload, { generatedAtMs = Date.now(), pathIndex = 0 } = {}) {
  assertAmapSuccess(payload);
  const paths = payload.route?.paths;
  if (!Array.isArray(paths) || !paths[pathIndex]) {
    throw new AmapTransformError("NO_ROUTE", "AMap returned no usable driving path");
  }
  const path = paths[pathIndex];
  const steps = Array.isArray(path.steps) ? path.steps : [];
  if (steps.length > MAX_MANEUVERS) {
    throw new AmapTransformError("ROUTE_TOO_LARGE", "AMap route contains too many maneuvers");
  }
  const polyline = [];
  const maneuvers = [];
  const traffic = [];
  let routeOffsetM = 0;
  let missingStepGeometry = false;
  for (const [index, step] of steps.entries()) {
    const stepDistanceM = nonNegativeNumber(step.step_distance ?? step.distance);
    const stepPolyline = stepGeometry(step, stepDistanceM);
    if (stepDistanceM > 0 && stepPolyline.length < 2) missingStepGeometry = true;
    appendPolyline(polyline, stepPolyline);
    const navi = step.navi && typeof step.navi === "object" ? step.navi : {};
    const action = navi.action ?? step.action ?? "";
    const assistantAction = navi.assistant_action ?? step.assistant_action ?? "";
    maneuvers.push({
      id: index + 1,
      type: mapAmapManeuver(action, assistantAction),
      route_offset_m: rounded(routeOffsetM + stepDistanceM),
      road_name: compactText(step.road_name ?? step.road, 96),
      instruction: compactText(step.instruction, 256),
      roundabout_exit: roundaboutExit(action, assistantAction)
    });
    const tmcs = Array.isArray(step.tmcs) ? step.tmcs : [];
    let tmcOffsetM = routeOffsetM;
    for (const tmc of tmcs) {
      const segmentDistanceM = nonNegativeNumber(tmc.tmc_distance ?? tmc.distance);
      const endOffsetM = tmcOffsetM + segmentDistanceM;
      appendTraffic(traffic, {
        start_offset_m: rounded(tmcOffsetM),
        end_offset_m: rounded(endOffsetM),
        level: mapAmapTrafficStatus(tmc.tmc_status ?? tmc.status)
      });
      tmcOffsetM = endOffsetM;
    }
    routeOffsetM += stepDistanceM;
  }
  if (missingStepGeometry || polyline.length < 2) {
    const completePathPolyline = parsePolyline(path.polyline);
    if (completePathPolyline.length < 2 && missingStepGeometry) {
      throw new AmapTransformError(
        "INVALID_POLYLINE",
        "AMap route is missing geometry for a road segment",
        { retryable: true }
      );
    }
    polyline.length = 0;
    appendPolyline(polyline, completePathPolyline);
  }
  if (polyline.length < 2) {
    throw new AmapTransformError("INVALID_POLYLINE", "AMap route has fewer than two points");
  }
  if (polyline.length > MAX_POLYLINE_POINTS || traffic.length > MAX_TRAFFIC_SEGMENTS) {
    throw new AmapTransformError("ROUTE_TOO_LARGE", "AMap route exceeds protocol v1 limits");
  }
  const totalDistanceM = nonNegativeNumber(path.distance, routeOffsetM) || routeOffsetM;
  const durationCandidate = path.cost?.duration ?? path.duration;
  const stepDurationS = steps.reduce(
    (sum, step) => sum + nonNegativeNumber(step.cost?.duration ?? step.duration),
    0
  );
  const totalDurationS = Math.round(nonNegativeNumber(durationCandidate, stepDurationS));
  const integerGeneratedAtMs = Math.max(0, Math.trunc(finiteNumber(generatedAtMs)));
  return {
    schema_version: 1,
    route_id: routeIdentifier(path, polyline, totalDistanceM, totalDurationS),
    provider: "amap",
    coordinate_system: "GCJ-02",
    generated_at_ms: integerGeneratedAtMs,
    total_distance_m: rounded(totalDistanceM),
    total_duration_s: totalDurationS,
    polyline,
    maneuvers,
    traffic
  };
}
__name(transformAmapRouteV2, "transformAmapRouteV2");
function transformAmapRouteOptionsV2(payload, { generatedAtMs = Date.now(), maximumRoutes = 3 } = {}) {
  assertAmapSuccess(payload);
  const paths = payload.route?.paths;
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new AmapTransformError("NO_ROUTE", "AMap returned no usable driving path");
  }
  const count = Math.min(Math.max(1, Math.trunc(maximumRoutes)), 3, paths.length);
  return Array.from(
    { length: count },
    (_2, pathIndex) => transformAmapRouteV2(payload, { generatedAtMs, pathIndex })
  );
}
__name(transformAmapRouteOptionsV2, "transformAmapRouteOptionsV2");

// ../src/amap-provider.js
var DEFAULT_ENDPOINT = "https://restapi.amap.com/v5/direction/driving";
var AmapProviderError = class extends Error {
  static {
    __name(this, "AmapProviderError");
  }
  constructor(code, message, { retryable = true } = {}) {
    super(message);
    this.name = "AmapProviderError";
    this.code = code;
    this.retryable = retryable;
  }
};
function formatProviderPoint(point) {
  return `${Number(point.longitude_deg).toFixed(6)},${Number(point.latitude_deg).toFixed(6)}`;
}
__name(formatProviderPoint, "formatProviderPoint");
function buildAmapDrivingUrl(request, { key, endpoint = DEFAULT_ENDPOINT }) {
  if (typeof key !== "string" || key.trim() === "") {
    throw new AmapProviderError("SERVER_MISCONFIGURED", "AMap server key is not configured", {
      retryable: false
    });
  }
  const origin = wgs84ToGcj02(request.origin);
  const destination = wgs84ToGcj02(request.destination);
  const url = new URL(endpoint);
  if (url.protocol !== "https:") {
    throw new AmapProviderError("SERVER_MISCONFIGURED", "AMap endpoint must use HTTPS", {
      retryable: false
    });
  }
  url.searchParams.set("key", key);
  url.searchParams.set("origin", formatProviderPoint(origin));
  url.searchParams.set("destination", formatProviderPoint(destination));
  url.searchParams.set("strategy", "32");
  url.searchParams.set("show_fields", "cost,polyline,navi,tmcs");
  if (request.destination_poi_id) {
    url.searchParams.set("destination_id", request.destination_poi_id);
  }
  return url;
}
__name(buildAmapDrivingUrl, "buildAmapDrivingUrl");
function createAmapProvider({
  key,
  fetchImpl = globalThis.fetch,
  endpoint = DEFAULT_ENDPOINT,
  timeoutMs = 8e3,
  maxAttempts = 3,
  retryDelayMs = 100,
  clock = Date.now
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("fetchImpl must be a function");
  }
  async function fetchRoutePayload(request, { signal } = {}) {
    const url = buildAmapDrivingUrl(request, { key, endpoint });
    const deadlineSignal = AbortSignal.timeout(timeoutMs);
    const signals = [deadlineSignal];
    if (signal) signals.push(signal);
    const requestSignal = AbortSignal.any(signals);
    let response;
    try {
      response = await fetchGetWithTransientRetry(fetchImpl, url, {
        headers: { Accept: "application/json" },
        signal: requestSignal,
        maxAttempts,
        retryDelayMs
      });
    } catch (error) {
      const code = deadlineSignal.aborted || error?.name === "TimeoutError" ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE";
      throw new AmapProviderError(code, "AMap route service is unavailable");
    }
    if (!response.ok) {
      throw new AmapProviderError(
        "PROVIDER_HTTP_ERROR",
        `AMap returned HTTP ${response.status}`,
        {
          retryable: isTransientUpstreamStatus(response.status) || response.status === 429
        }
      );
    }
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new AmapProviderError("PROVIDER_INVALID_JSON", "AMap returned invalid JSON");
    }
    return payload;
  }
  __name(fetchRoutePayload, "fetchRoutePayload");
  return {
    async planRoute(request, options = {}) {
      const payload = await fetchRoutePayload(request, options);
      return transformAmapRouteV2(payload, { generatedAtMs: clock() });
    },
    async planRouteOptions(request, options = {}) {
      const payload = await fetchRoutePayload(request, options);
      return transformAmapRouteOptionsV2(payload, { generatedAtMs: clock() });
    }
  };
}
__name(createAmapProvider, "createAmapProvider");

// ../src/amap-places.js
var DEFAULT_TEXT_ENDPOINT = "https://restapi.amap.com/v5/place/text";
var DEFAULT_AROUND_ENDPOINT = "https://restapi.amap.com/v5/place/around";
var MAX_RESULTS = 12;
var NEARBY_RADIUS_M = 5e4;
var AmapPlacesError = class extends Error {
  static {
    __name(this, "AmapPlacesError");
  }
  constructor(code, message, { retryable = true } = {}) {
    super(message);
    this.name = "AmapPlacesError";
    this.code = code;
    this.retryable = retryable;
  }
};
function compactText2(value, maximumLength) {
  if (Array.isArray(value)) value = value.join(" / ");
  return String(value ?? "").trim().slice(0, maximumLength);
}
__name(compactText2, "compactText");
function parseGcj02Location(value) {
  const [longitudeText, latitudeText] = String(value ?? "").split(",");
  const longitudeDeg = Number(longitudeText);
  const latitudeDeg = Number(latitudeText);
  if (!Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg) || longitudeDeg < -180 || longitudeDeg > 180 || latitudeDeg < -90 || latitudeDeg > 90) {
    return null;
  }
  return { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
}
__name(parseGcj02Location, "parseGcj02Location");
function parseWgs84Origin(value) {
  if (value === void 0) return null;
  const longitudeDeg = Number(value?.longitude_deg);
  const latitudeDeg = Number(value?.latitude_deg);
  if (value?.coordinate_system !== "WGS84" || !Number.isFinite(longitudeDeg) || longitudeDeg < -180 || longitudeDeg > 180 || !Number.isFinite(latitudeDeg) || latitudeDeg < -90 || latitudeDeg > 90) {
    throw new AmapPlacesError("INVALID_REQUEST", "origin must be a valid WGS84 point", {
      retryable: false
    });
  }
  return { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
}
__name(parseWgs84Origin, "parseWgs84Origin");
function distanceMetres(left, right) {
  const toRadians = /* @__PURE__ */ __name((degrees) => degrees * Math.PI / 180, "toRadians");
  const latitude1 = toRadians(left.latitude_deg);
  const latitude2 = toRadians(right.latitude_deg);
  const latitudeDelta = latitude2 - latitude1;
  const longitudeDelta = toRadians(right.longitude_deg - left.longitude_deg);
  const halfLatitude = Math.sin(latitudeDelta / 2);
  const halfLongitude = Math.sin(longitudeDelta / 2);
  const haversine = halfLatitude * halfLatitude + Math.cos(latitude1) * Math.cos(latitude2) * halfLongitude * halfLongitude;
  return Math.round(6371e3 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine)));
}
__name(distanceMetres, "distanceMetres");
function assertAmapSuccess2(payload) {
  if (!payload || typeof payload !== "object") {
    throw new AmapPlacesError("INVALID_RESPONSE", "AMap returned a non-object response");
  }
  if (String(payload.status) !== "1") {
    const providerCode = compactText2(payload.infocode, 24) || "UNKNOWN";
    throw new AmapPlacesError(
      `AMAP_${providerCode}`,
      `AMap place search failed (${providerCode})`,
      { retryable: providerCode.startsWith("10") === false }
    );
  }
}
__name(assertAmapSuccess2, "assertAmapSuccess");
function buildAmapPlacesUrl(query, {
  key,
  endpoint = DEFAULT_TEXT_ENDPOINT,
  aroundEndpoint = DEFAULT_AROUND_ENDPOINT
} = {}) {
  if (typeof key !== "string" || key.trim() === "") {
    throw new AmapPlacesError("SERVER_MISCONFIGURED", "AMap server key is not configured", {
      retryable: false
    });
  }
  const keywords = compactText2(query?.keywords, 80);
  if (keywords.length < 2) {
    throw new AmapPlacesError("INVALID_REQUEST", "keywords must contain at least 2 characters", {
      retryable: false
    });
  }
  const origin = parseWgs84Origin(query?.origin);
  const url = new URL(origin ? aroundEndpoint : endpoint);
  if (url.protocol !== "https:") {
    throw new AmapPlacesError("SERVER_MISCONFIGURED", "AMap endpoint must use HTTPS", {
      retryable: false
    });
  }
  url.searchParams.set("key", key);
  url.searchParams.set("keywords", keywords);
  url.searchParams.set("page_size", String(MAX_RESULTS));
  url.searchParams.set("page_num", "1");
  url.searchParams.set("show_fields", "navi");
  if (origin) {
    const gcj02Origin = wgs84ToGcj02(origin);
    url.searchParams.set(
      "location",
      `${gcj02Origin.longitude_deg.toFixed(6)},${gcj02Origin.latitude_deg.toFixed(6)}`
    );
    url.searchParams.set("radius", String(NEARBY_RADIUS_M));
    url.searchParams.set("sortrule", "weight");
  }
  const region = compactText2(query?.region, 32);
  if (region) url.searchParams.set("region", region);
  return url;
}
__name(buildAmapPlacesUrl, "buildAmapPlacesUrl");
function transformAmapPlaces(payload, query) {
  assertAmapSuccess2(payload);
  const origin = parseWgs84Origin(query?.origin);
  const places = [];
  for (const poi of Array.isArray(payload.pois) ? payload.pois : []) {
    if (!poi || typeof poi !== "object") continue;
    const navigationLocation = parseGcj02Location(poi.navi?.entr_location) ?? parseGcj02Location(poi.location);
    if (!navigationLocation) continue;
    const point = gcj02ToWgs84(navigationLocation);
    const city = compactText2(poi.cityname, 32);
    const district = compactText2(poi.adname, 32);
    const place = {
      id: compactText2(poi.id, 64),
      name: compactText2(poi.name, 96),
      address: compactText2(poi.address, 160),
      city,
      district,
      display_area: [city, district].filter(Boolean).join(" \xB7 "),
      location: point
    };
    if (origin) place.distance_m = distanceMetres(origin, point);
    places.push(place);
    if (places.length >= MAX_RESULTS) break;
  }
  return {
    protocol_version: 1,
    query: compactText2(query?.keywords, 80),
    places
  };
}
__name(transformAmapPlaces, "transformAmapPlaces");
function createAmapPlacesProvider({
  key,
  fetchImpl = globalThis.fetch,
  endpoint = DEFAULT_TEXT_ENDPOINT,
  aroundEndpoint = DEFAULT_AROUND_ENDPOINT,
  timeoutMs = 6e3,
  maxAttempts = 3,
  retryDelayMs = 100
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("fetchImpl must be a function");
  }
  return {
    async searchPlaces(query, { signal } = {}) {
      const deadlineSignal = AbortSignal.timeout(timeoutMs);
      const signals = [deadlineSignal];
      if (signal) signals.push(signal);
      const requestSignal = AbortSignal.any(signals);
      const fetchPayload = /* @__PURE__ */ __name(async (url) => {
        let response;
        try {
          response = await fetchGetWithTransientRetry(fetchImpl, url, {
            headers: { Accept: "application/json" },
            signal: requestSignal,
            maxAttempts,
            retryDelayMs
          });
        } catch (error) {
          const code = deadlineSignal.aborted || error?.name === "TimeoutError" ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE";
          throw new AmapPlacesError(code, "AMap place search is unavailable");
        }
        if (!response.ok) {
          throw new AmapPlacesError(
            "PROVIDER_HTTP_ERROR",
            `AMap returned HTTP ${response.status}`,
            {
              retryable: isTransientUpstreamStatus(response.status) || response.status === 429
            }
          );
        }
        try {
          return await response.json();
        } catch {
          throw new AmapPlacesError("PROVIDER_INVALID_JSON", "AMap returned invalid JSON");
        }
      }, "fetchPayload");
      const nearbyUrl = buildAmapPlacesUrl(query, { key, endpoint, aroundEndpoint });
      const nearbyPayload = await fetchPayload(nearbyUrl);
      const nearbyResult = transformAmapPlaces(nearbyPayload, query);
      if (!query?.origin || nearbyResult.places.length > 0) return nearbyResult;
      const textUrl = buildAmapPlacesUrl({ ...query, origin: void 0 }, { key, endpoint });
      const textPayload = await fetchPayload(textUrl);
      return transformAmapPlaces(textPayload, query);
    }
  };
}
__name(createAmapPlacesProvider, "createAmapPlacesProvider");

// ../src/osrm-provider.js
import { createHash as createHash3 } from "node:crypto";
var DEFAULT_OSRM_ENDPOINT = "https://router.project-osrm.org/route/v1/driving";
var FALLBACK_OSRM_ENDPOINT = "https://routing.openstreetmap.de/routed-car/route/v1/driving";
var MAX_POLYLINE_POINTS2 = 8192;
var MAX_MANEUVERS2 = 512;
var OsrmProviderError = class extends Error {
  static {
    __name(this, "OsrmProviderError");
  }
  constructor(code, message, { retryable = true } = {}) {
    super(message);
    this.name = "OsrmProviderError";
    this.code = code;
    this.retryable = retryable;
  }
};
function compactText3(value, maximumLength) {
  if (Array.isArray(value)) value = value.join(" / ");
  return String(value ?? "").trim().slice(0, maximumLength);
}
__name(compactText3, "compactText");
function rounded2(value, digits = 2) {
  return Number(value.toFixed(digits));
}
__name(rounded2, "rounded");
function nonNegativeNumber2(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : fallback;
}
__name(nonNegativeNumber2, "nonNegativeNumber");
function formatPoint(point) {
  return `${Number(point.longitude_deg).toFixed(6)},${Number(point.latitude_deg).toFixed(6)}`;
}
__name(formatPoint, "formatPoint");
function buildOsrmUrl(request, { endpoint = DEFAULT_OSRM_ENDPOINT } = {}) {
  const origin = formatPoint(request.origin);
  const destination = formatPoint(request.destination);
  const url = new URL(`${endpoint}/${origin};${destination}`);
  if (url.protocol !== "https:") {
    throw new OsrmProviderError("SERVER_MISCONFIGURED", "OSRM endpoint must use HTTPS", {
      retryable: false
    });
  }
  url.searchParams.set("overview", "full");
  url.searchParams.set("geometries", "geojson");
  url.searchParams.set("steps", "true");
  url.searchParams.set("alternatives", "true");
  return url;
}
__name(buildOsrmUrl, "buildOsrmUrl");
function mapOsrmManeuver(type, modifier = "") {
  const normalizedType = compactText3(type, 32).toLowerCase();
  const normalizedModifier = compactText3(modifier, 32).toLowerCase();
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
  return "continue";
}
__name(mapOsrmManeuver, "mapOsrmManeuver");
var INSTRUCTION_TEXT = {
  arrive: "\u5230\u8FBE\u76EE\u7684\u5730",
  exit: "\u9A76\u51FA\u73AF\u5C9B",
  roundabout: "\u8FDB\u5165\u73AF\u5C9B",
  u_turn_left: "\u6389\u5934",
  u_turn_right: "\u6389\u5934",
  sharp_left: "\u6025\u5DE6\u8F6C",
  sharp_right: "\u6025\u53F3\u8F6C",
  slight_left: "\u7A0D\u5411\u5DE6\u8F6C",
  slight_right: "\u7A0D\u5411\u53F3\u8F6C",
  left: "\u5DE6\u8F6C",
  right: "\u53F3\u8F6C",
  continue: "\u7EE7\u7EED\u884C\u9A76",
  unknown: ""
};
function instructionFor(type, roadName) {
  const base = INSTRUCTION_TEXT[type] ?? "";
  return roadName ? `${base}\u8FDB\u5165${roadName}` : base;
}
__name(instructionFor, "instructionFor");
function thinPolyline(points, maximum) {
  if (points.length <= maximum) return points;
  const result = [];
  const lastIndex = points.length - 1;
  for (let i2 = 0; i2 < maximum; i2 += 1) {
    result.push(points[Math.round(i2 * lastIndex / (maximum - 1))]);
  }
  return result;
}
__name(thinPolyline, "thinPolyline");
function assertOsrmSuccess(payload) {
  if (!payload || typeof payload !== "object") {
    throw new OsrmProviderError("INVALID_RESPONSE", "OSRM returned a non-object response", {
      retryable: true
    });
  }
  if (String(payload.code) !== "Ok") {
    const code = compactText3(payload.code, 24) || "UNKNOWN";
    throw new OsrmProviderError(`OSRM_${code}`, `OSRM route planning failed (${code})`, {
      retryable: code !== "NoRoute" && code !== "NoSegment"
    });
  }
}
__name(assertOsrmSuccess, "assertOsrmSuccess");
function routeIdentifier2(polyline, totalDistanceM, totalDurationS) {
  const signature = JSON.stringify({ polyline, totalDistanceM, totalDurationS });
  return `osrm-${createHash3("sha256").update(signature).digest("hex").slice(0, 20)}`;
}
__name(routeIdentifier2, "routeIdentifier");
function transformOsrmRoute(payload, { generatedAtMs = Date.now(), routeIndex = 0 } = {}) {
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
      latitude_deg: gcj02.latitude_deg
    };
    const previous = polyline.at(-1);
    if (!previous || previous.longitude_deg !== point.longitude_deg || previous.latitude_deg !== point.latitude_deg) {
      polyline.push(point);
    }
  }
  const boundedPolyline = thinPolyline(polyline, MAX_POLYLINE_POINTS2);
  if (boundedPolyline.length < 2) {
    throw new OsrmProviderError("INVALID_POLYLINE", "OSRM route has fewer than two points");
  }
  const legs = Array.isArray(route.legs) ? route.legs : [];
  const steps = legs.flatMap((leg) => Array.isArray(leg.steps) ? leg.steps : []);
  if (steps.length > MAX_MANEUVERS2) {
    throw new OsrmProviderError("ROUTE_TOO_LARGE", "OSRM route has too many steps");
  }
  const maneuvers = [];
  let offsetM = 0;
  for (const [index, step] of steps.entries()) {
    const maneuver = step.maneuver && typeof step.maneuver === "object" ? step.maneuver : {};
    const type = mapOsrmManeuver(maneuver.type, maneuver.modifier);
    const roadName = compactText3(step.name, 96);
    const exitValue = Number(maneuver.exit);
    maneuvers.push({
      id: index + 1,
      type,
      // OSRM: the maneuver executes at the start of this step, i.e. after
      // all preceding steps have been travelled.
      route_offset_m: rounded2(offsetM),
      road_name: roadName,
      instruction: compactText3(instructionFor(type, roadName), 256),
      roundabout_exit: Number.isFinite(exitValue) && exitValue > 0 ? Math.min(32, Math.trunc(exitValue)) : 0
    });
    offsetM += nonNegativeNumber2(step.distance);
  }
  const totalDistanceM = nonNegativeNumber2(route.distance, offsetM) || offsetM;
  const totalDurationS = Math.round(nonNegativeNumber2(route.duration));
  const integerGeneratedAtMs = Math.max(0, Math.trunc(finiteNumber2(generatedAtMs)));
  return {
    schema_version: 1,
    route_id: routeIdentifier2(boundedPolyline, totalDistanceM, totalDurationS),
    provider: "osrm",
    coordinate_system: "GCJ-02",
    generated_at_ms: integerGeneratedAtMs,
    total_distance_m: rounded2(totalDistanceM),
    total_duration_s: totalDurationS,
    polyline: boundedPolyline,
    maneuvers,
    // The free OSRM endpoints do not expose live traffic; an empty array is
    // valid under protocol v1 and the app simply renders no congestion band.
    traffic: []
  };
}
__name(transformOsrmRoute, "transformOsrmRoute");
function finiteNumber2(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}
__name(finiteNumber2, "finiteNumber");
function transformOsrmRouteOptions(payload, { generatedAtMs = Date.now(), maximumRoutes = 3 } = {}) {
  assertOsrmSuccess(payload);
  const routes = Array.isArray(payload.routes) ? payload.routes : [];
  const count = Math.min(Math.max(1, Math.trunc(maximumRoutes)), 3, routes.length);
  return Array.from(
    { length: count },
    (_2, routeIndex) => transformOsrmRoute(payload, { generatedAtMs, routeIndex })
  );
}
__name(transformOsrmRouteOptions, "transformOsrmRouteOptions");
function createOsrmProvider({
  fetchImpl = globalThis.fetch,
  endpoint = DEFAULT_OSRM_ENDPOINT,
  fallbackEndpoint = FALLBACK_OSRM_ENDPOINT,
  timeoutMs = 9e3,
  maxAttempts = 3,
  retryDelayMs = 100,
  clock = Date.now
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
            "User-Agent": "MotoGPSNavigator/1.0 (+OSM routing client)"
          },
          signal: requestSignal,
          maxAttempts,
          retryDelayMs
        });
        if (!response.ok) {
          await response.body?.cancel();
          lastError = new OsrmProviderError(
            "PROVIDER_HTTP_ERROR",
            `OSRM returned HTTP ${response.status}`,
            { retryable: isTransientUpstreamStatus(response.status) || response.status === 429 }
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
  __name(fetchPayload, "fetchPayload");
  return {
    async planRoute(request, options = {}) {
      const payload = await fetchPayload(request, options);
      return transformOsrmRoute(payload, { generatedAtMs: clock() });
    },
    async planRouteOptions(request, options = {}) {
      const payload = await fetchPayload(request, options);
      return transformOsrmRouteOptions(payload, { generatedAtMs: clock() });
    }
  };
}
__name(createOsrmProvider, "createOsrmProvider");

// ../src/photon-places.js
var DEFAULT_PHOTON_ENDPOINT = "https://photon.komoot.io/api/";
var MAX_RESULTS2 = 12;
var USER_AGENT = "MotoGpsGateway/1.0 (OSM geocoding; +https://www.openstreetmap.org/copyright)";
var PhotonPlacesError = class extends Error {
  static {
    __name(this, "PhotonPlacesError");
  }
  constructor(code, message, { retryable = true } = {}) {
    super(message);
    this.name = "PhotonPlacesError";
    this.code = code;
    this.retryable = retryable;
  }
};
function compactText4(value, maximumLength) {
  return String(value ?? "").trim().slice(0, maximumLength);
}
__name(compactText4, "compactText");
function buildPhotonUrl(query, { endpoint = DEFAULT_PHOTON_ENDPOINT } = {}) {
  const keywords = compactText4(query?.keywords, 80);
  if (keywords.length < 2) {
    throw new PhotonPlacesError("INVALID_REQUEST", "keywords must contain at least 2 characters", {
      retryable: false
    });
  }
  const url = new URL(endpoint);
  if (url.protocol !== "https:") {
    throw new PhotonPlacesError("SERVER_MISCONFIGURED", "Photon endpoint must use HTTPS", {
      retryable: false
    });
  }
  url.searchParams.set("q", keywords);
  url.searchParams.set("limit", String(MAX_RESULTS2));
  const origin = query?.origin;
  if (origin) {
    const longitudeDeg = Number(origin.longitude_deg);
    const latitudeDeg = Number(origin.latitude_deg);
    if (origin.coordinate_system === "WGS84" && Number.isFinite(longitudeDeg) && Number.isFinite(latitudeDeg)) {
      url.searchParams.set("lon", String(longitudeDeg));
      url.searchParams.set("lat", String(latitudeDeg));
    }
  }
  return url;
}
__name(buildPhotonUrl, "buildPhotonUrl");
function distanceMetres2(left, right) {
  const toRadians = /* @__PURE__ */ __name((degrees) => degrees * Math.PI / 180, "toRadians");
  const latitude1 = toRadians(left.latitude_deg);
  const latitude2 = toRadians(right.latitude_deg);
  const latitudeDelta = latitude2 - latitude1;
  const longitudeDelta = toRadians(right.longitude_deg - left.longitude_deg);
  const halfLatitude = Math.sin(latitudeDelta / 2);
  const halfLongitude = Math.sin(longitudeDelta / 2);
  const haversine = halfLatitude * halfLatitude + Math.cos(latitude1) * Math.cos(latitude2) * halfLongitude * halfLongitude;
  return Math.round(6371e3 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine)));
}
__name(distanceMetres2, "distanceMetres");
function parseWgs84Origin2(value) {
  if (value === void 0) return null;
  const longitudeDeg = Number(value?.longitude_deg);
  const latitudeDeg = Number(value?.latitude_deg);
  if (value?.coordinate_system !== "WGS84" || !Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg)) {
    return null;
  }
  return { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
}
__name(parseWgs84Origin2, "parseWgs84Origin");
function transformPhotonPlaces(payload, query) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.features)) {
    throw new PhotonPlacesError("INVALID_RESPONSE", "Photon returned an invalid response");
  }
  const origin = parseWgs84Origin2(query?.origin);
  const places = [];
  for (const feature of payload.features) {
    if (!feature || typeof feature !== "object") continue;
    const coordinates = feature.geometry?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) continue;
    const longitudeDeg = Number(coordinates[0]);
    const latitudeDeg = Number(coordinates[1]);
    if (!Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg) || Math.abs(longitudeDeg) > 180 || Math.abs(latitudeDeg) > 90) continue;
    const properties = feature.properties ?? {};
    const name = compactText4(properties.name, 96);
    const street = compactText4(properties.street, 96);
    const housenumber = compactText4(properties.housenumber, 32);
    const city = compactText4(properties.city, 32);
    const district = compactText4(properties.district, 32);
    const state = compactText4(properties.state, 32);
    const country = compactText4(properties.country, 32);
    const addressParts = [state, city, district, street, housenumber].filter(Boolean);
    const displayName = name || street || addressParts[0];
    if (!displayName) continue;
    const osmType = compactText4(properties.osm_type, 8) || "x";
    const osmId = compactText4(properties.osm_id, 24) || "0";
    const point = { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
    const place = {
      id: `photon-${osmType}-${osmId}`.slice(0, 64),
      name: displayName,
      address: compactText4(addressParts.join(" "), 160),
      city,
      district,
      display_area: [city, district].filter(Boolean).join(" \xB7 "),
      // Photon geometry is WGS84, matching the place-search protocol contract.
      location: point
    };
    if (origin) place.distance_m = distanceMetres2(origin, point);
    places.push(place);
    if (places.length >= MAX_RESULTS2) break;
  }
  return {
    protocol_version: 1,
    query: compactText4(query?.keywords, 80),
    places
  };
}
__name(transformPhotonPlaces, "transformPhotonPlaces");
function createPhotonPlacesProvider({
  fetchImpl = globalThis.fetch,
  endpoint = DEFAULT_PHOTON_ENDPOINT,
  timeoutMs = 7e3,
  maxAttempts = 3,
  retryDelayMs = 100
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
          retryDelayMs
        });
      } catch (error) {
        const code = deadline.aborted || error?.name === "TimeoutError" ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE";
        throw new PhotonPlacesError(code, "OSM place search is unavailable");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new PhotonPlacesError("PROVIDER_HTTP_ERROR", `Photon returned HTTP ${response.status}`, {
          retryable: isTransientUpstreamStatus(response.status) || response.status === 429
        });
      }
      try {
        return transformPhotonPlaces(await response.json(), query);
      } catch (error) {
        if (error instanceof PhotonPlacesError) throw error;
        throw new PhotonPlacesError("PROVIDER_INVALID_JSON", "Photon returned invalid JSON");
      }
    }
  };
}
__name(createPhotonPlacesProvider, "createPhotonPlacesProvider");

// ../src/nominatim-places.js
var DEFAULT_NOMINATIM_ENDPOINT = "https://nominatim.openstreetmap.org/search";
var MAX_RESULTS3 = 12;
var USER_AGENT2 = "MotoGpsGateway/1.0 (OSM geocoding for motorcycle navigation; contact: project maintainer)";
var NominatimPlacesError = class extends Error {
  static {
    __name(this, "NominatimPlacesError");
  }
  constructor(code, message, { retryable = true } = {}) {
    super(message);
    this.name = "NominatimPlacesError";
    this.code = code;
    this.retryable = retryable;
  }
};
function compactText5(value, maximumLength) {
  return String(value ?? "").trim().slice(0, maximumLength);
}
__name(compactText5, "compactText");
function buildNominatimUrl(query, { endpoint = DEFAULT_NOMINATIM_ENDPOINT } = {}) {
  const keywords = compactText5(query?.keywords, 80);
  if (keywords.length < 2) {
    throw new NominatimPlacesError("INVALID_REQUEST", "keywords must contain at least 2 characters", {
      retryable: false
    });
  }
  const url = new URL(endpoint);
  if (url.protocol !== "https:") {
    throw new NominatimPlacesError("SERVER_MISCONFIGURED", "Nominatim endpoint must use HTTPS", {
      retryable: false
    });
  }
  url.searchParams.set("q", keywords);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "zh");
  url.searchParams.set("limit", String(MAX_RESULTS3));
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
__name(buildNominatimUrl, "buildNominatimUrl");
function distanceMetres3(left, right) {
  const toRadians = /* @__PURE__ */ __name((degrees) => degrees * Math.PI / 180, "toRadians");
  const latitude1 = toRadians(left.latitude_deg);
  const latitude2 = toRadians(right.latitude_deg);
  const latitudeDelta = latitude2 - latitude1;
  const longitudeDelta = toRadians(right.longitude_deg - left.longitude_deg);
  const halfLatitude = Math.sin(latitudeDelta / 2);
  const halfLongitude = Math.sin(longitudeDelta / 2);
  const haversine = halfLatitude * halfLatitude + Math.cos(latitude1) * Math.cos(latitude2) * halfLongitude * halfLongitude;
  return Math.round(6371e3 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine)));
}
__name(distanceMetres3, "distanceMetres");
function parseWgs84Origin3(value) {
  if (value === void 0) return null;
  const longitudeDeg = Number(value?.longitude_deg);
  const latitudeDeg = Number(value?.latitude_deg);
  if (value?.coordinate_system !== "WGS84" || !Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg)) {
    return null;
  }
  return { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
}
__name(parseWgs84Origin3, "parseWgs84Origin");
function transformNominatimPlaces(payload, query) {
  if (!Array.isArray(payload)) {
    throw new NominatimPlacesError("INVALID_RESPONSE", "Nominatim returned an invalid response");
  }
  const origin = parseWgs84Origin3(query?.origin);
  const places = [];
  for (const item of payload) {
    if (!item || typeof item !== "object") continue;
    const longitudeDeg = Number(item.lon);
    const latitudeDeg = Number(item.lat);
    if (!Number.isFinite(longitudeDeg) || !Number.isFinite(latitudeDeg) || Math.abs(longitudeDeg) > 180 || Math.abs(latitudeDeg) > 90) continue;
    const address = item.address ?? {};
    const itemName = compactText5(item.name, 96);
    const displayName = compactText5(item.display_name, 200);
    const street = compactText5(address.road ?? address.pedestrian ?? address.footway, 96);
    const housenumber = compactText5(address.house_number, 32);
    const city = compactText5(address.city ?? address.town ?? address.village ?? address.county, 32);
    const district = compactText5(address.suburb ?? address.district ?? address.neighbourhood, 32);
    const state = compactText5(address.state ?? address.province, 32);
    const addressParts = [state, city, district, street, housenumber].filter(Boolean);
    const name = itemName || displayName.split(",")[0] || street || addressParts[0];
    if (!name) continue;
    const osmType = compactText5(item.osm_type, 8) || "x";
    const osmId = compactText5(item.osm_id, 24) || "0";
    const point = { longitude_deg: longitudeDeg, latitude_deg: latitudeDeg };
    const place = {
      id: `nominatim-${osmType}-${osmId}`.slice(0, 64),
      name,
      address: displayName || compactText5(addressParts.join(" "), 160),
      city,
      district,
      display_area: [city, district].filter(Boolean).join(" \xB7 "),
      // Nominatim geometry is WGS84, matching the place-search protocol contract.
      location: point
    };
    if (origin) place.distance_m = distanceMetres3(origin, point);
    places.push(place);
    if (places.length >= MAX_RESULTS3) break;
  }
  return {
    protocol_version: 1,
    query: compactText5(query?.keywords, 80),
    places
  };
}
__name(transformNominatimPlaces, "transformNominatimPlaces");
function createNominatimPlacesProvider({
  fetchImpl = globalThis.fetch,
  endpoint = DEFAULT_NOMINATIM_ENDPOINT,
  timeoutMs = 8e3,
  maxAttempts = 2,
  retryDelayMs = 200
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
          headers: { Accept: "application/json", "User-Agent": USER_AGENT2 },
          signal: requestSignal,
          maxAttempts,
          retryDelayMs
        });
      } catch (error) {
        const code = deadline.aborted || error?.name === "TimeoutError" ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE";
        throw new NominatimPlacesError(code, "OSM place search is unavailable");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new NominatimPlacesError("PROVIDER_HTTP_ERROR", `Nominatim returned HTTP ${response.status}`, {
          retryable: isTransientUpstreamStatus(response.status) || response.status === 429
        });
      }
      try {
        return transformNominatimPlaces(await response.json(), query);
      } catch (error) {
        if (error instanceof NominatimPlacesError) throw error;
        throw new NominatimPlacesError("PROVIDER_INVALID_JSON", "Nominatim returned invalid JSON");
      }
    }
  };
}
__name(createNominatimPlacesProvider, "createNominatimPlacesProvider");

// ../src/osm-places.js
function createOsmPlacesProvider({ fetchImpl = globalThis.fetch } = {}) {
  const photon = createPhotonPlacesProvider({ fetchImpl });
  const nominatim = createNominatimPlacesProvider({ fetchImpl });
  return {
    async searchPlaces(query, options = {}) {
      try {
        return await photon.searchPlaces(query, options);
      } catch (photonError) {
        if (options.signal?.aborted) throw photonError;
        try {
          return await nominatim.searchPlaces(query, options);
        } catch {
          throw photonError;
        }
      }
    }
  };
}
__name(createOsmPlacesProvider, "createOsmPlacesProvider");

// ../fixtures/amap-route-v2.json
var amap_route_v2_default = {
  status: "1",
  info: "OK",
  infocode: "10000",
  count: "1",
  route: {
    origin: "116.403632,39.910125",
    destination: "116.41713,39.921553",
    paths: [
      {
        path_id: "fixture-beijing-001",
        distance: "2150",
        cost: {
          duration: "420",
          tolls: "0"
        },
        steps: [
          {
            instruction: "\u6CBF\u4E1C\u957F\u5B89\u8857\u5411\u4E1C\u884C\u9A76800\u7C73",
            road_name: "\u4E1C\u957F\u5B89\u8857",
            step_distance: "800",
            cost: {
              duration: "120"
            },
            polyline: "116.403632,39.910125;116.406100,39.910220;116.409000,39.910500;116.412000,39.910900",
            navi: {
              action: "\u76F4\u884C",
              assistant_action: ""
            },
            tmcs: [
              {
                tmc_distance: "400",
                tmc_status: "\u7545\u901A",
                tmc_polyline: "116.403632,39.910125;116.409000,39.910500"
              },
              {
                tmc_distance: "400",
                tmc_status: "\u7F13\u884C",
                tmc_polyline: "116.409000,39.910500;116.412000,39.910900"
              }
            ]
          },
          {
            instruction: "\u53F3\u8F6C\u8FDB\u5165\u5EFA\u56FD\u95E8\u5317\u5927\u8857\uFF0C\u884C\u9A76900\u7C73",
            road_name: "\u5EFA\u56FD\u95E8\u5317\u5927\u8857",
            step_distance: "900",
            cost: {
              duration: "180"
            },
            polyline: "116.412000,39.910900;116.413100,39.913500;116.414200,39.916000;116.415300,39.918200",
            action: "\u53F3\u8F6C",
            assistant_action: "",
            tmcs: [
              {
                distance: "500",
                status: "\u62E5\u5835"
              },
              {
                distance: "400",
                status: "\u4E25\u91CD\u62E5\u5835"
              }
            ]
          },
          {
            instruction: "\u7EE7\u7EED\u884C\u9A76450\u7C73\u5230\u8FBE\u7EC8\u70B9",
            road_name: "\u671D\u9633\u95E8\u5357\u5927\u8857",
            step_distance: "450",
            cost: {
              duration: "120"
            },
            polyline: "116.415300,39.918200;116.416200,39.920000;116.417130,39.921553",
            navi: {
              action: "\u76F4\u884C",
              assistant_action: "\u5230\u8FBE\u76EE\u7684\u5730"
            },
            tmcs: [
              {
                tmc_distance: "450",
                tmc_status: "\u672A\u77E5"
              }
            ]
          }
        ]
      }
    ]
  }
};

// r2-storage.js
async function readJson(bucket, key, maximumBytes) {
  const object = await bucket.get(key);
  if (!object) return null;
  if (object.size > maximumBytes) {
    await object.body.cancel();
    throw new Error("R2 object exceeds the size limit");
  }
  const bytes = await readLimitedBody(new Response(object.body), maximumBytes);
  return JSON.parse(bytes.toString("utf8"));
}
__name(readJson, "readJson");
function createR2Storage(bucket) {
  if (!bucket || typeof bucket.get !== "function" || typeof bucket.put !== "function") {
    throw new Error("MAP_CACHE R2 binding is required when maps are enabled");
  }
  const cache = {
    ready: Promise.resolve(),
    lastError: null,
    async get(name, { z: z2, x: x3, y: y2 }) {
      try {
        const value = await readJson(bucket, `tiles/${name}`, MAXIMUM_TILE_BYTES);
        if (!value) return null;
        if (value.schema_version !== 1 || value.coordinate_system !== "GCJ-02" || value.tile?.z !== z2 || value.tile?.x !== x3 || value.tile?.y !== y2 || !Array.isArray(value.roads) || !Array.isArray(value.buildings) || !Number.isFinite(Date.parse(value.source?.retrieved_at)) || typeof value.source?.source_revision !== "string" || !value.source.source_revision) {
          throw new Error("invalid cached map tile");
        }
        return value;
      } catch {
        cache.lastError = "MAP_CACHE_READ_FAILED";
        return null;
      }
    },
    async put(name, value) {
      const serialized = JSON.stringify(value);
      if (Buffer.byteLength(serialized) > MAXIMUM_TILE_BYTES) throw new Error("map tile too large");
      await bucket.put(`tiles/${name}`, serialized, {
        httpMetadata: { contentType: "application/json" }
      });
      cache.lastError = null;
    },
    status() {
      return { storage: "r2", last_error: cache.lastError };
    }
  };
  return {
    cache,
    readSource: /* @__PURE__ */ __name((namespace) => readJson(bucket, `metadata/source-${namespace}.json`, 8192), "readSource"),
    writeSource: /* @__PURE__ */ __name((namespace, value) => bucket.put(`metadata/source-${namespace}.json`, JSON.stringify(value), {
      httpMetadata: { contentType: "application/json" }
    }), "writeSource")
  };
}
__name(createR2Storage, "createR2Storage");

// memory-storage.js
var tiles = /* @__PURE__ */ new Map();
var sources = /* @__PURE__ */ new Map();
function createMemoryStorage() {
  const cache = {
    ready: Promise.resolve(),
    lastError: null,
    async get(name, { z: z2, x: x3, y: y2 }) {
      const value = tiles.get(name);
      if (!value) return null;
      if (value.schema_version !== 1 || value.coordinate_system !== "GCJ-02" || value.tile?.z !== z2 || value.tile?.x !== x3 || value.tile?.y !== y2 || !Array.isArray(value.roads) || !Array.isArray(value.buildings)) return null;
      return value;
    },
    async put(name, value) {
      tiles.set(name, value);
      cache.lastError = null;
    },
    status() {
      return { storage: "memory", last_error: cache.lastError };
    }
  };
  return {
    cache,
    readSource: /* @__PURE__ */ __name(async (namespace) => sources.get(namespace) ?? null, "readSource"),
    writeSource: /* @__PURE__ */ __name(async (namespace, value) => {
      sources.set(namespace, value);
    }, "writeSource")
  };
}
__name(createMemoryStorage, "createMemoryStorage");

// worker.js
async function mapFetch(input, options) {
  const response = await fetch(input, { ...options, redirect: "manual" });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new Error("map source redirects are not allowed");
  }
  return response;
}
__name(mapFetch, "mapFetch");
var requests = new AsyncLocalStorage();
var app;
function jsonError(code, message, status, origin, extraHeaders = {}) {
  return Response.json({
    protocol_version: 1,
    request_id: null,
    error: { code, message, retryable: status !== 404 }
  }, { status, headers: {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...origin ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {},
    ...extraHeaders
  } });
}
__name(jsonError, "jsonError");
function createApp(env) {
  const mode = env.MOTO_PROVIDER ?? "osrm";
  const origin = env.WEB_ORIGIN ?? "";
  const basePath = env.MOTO_BASE_PATH ?? "";
  if (basePath && !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(basePath)) {
    throw new Error("MOTO_BASE_PATH must be empty or a path without a trailing slash");
  }
  let provider;
  if (mode === "amap") {
    const key = env.AMAP_WEB_SERVICE_KEY;
    if (typeof key !== "string" || !key.trim()) throw new Error("AMAP_WEB_SERVICE_KEY is required");
    provider = {
      ...createAmapProvider({ key }),
      ...createAmapPlacesProvider({ key }),
      ...createAmapCitiesProvider({ key })
    };
  } else if (mode === "osrm") {
    provider = {
      ...createOsrmProvider({ fetchImpl: mapFetch }),
      ...createOsmPlacesProvider({ fetchImpl: mapFetch })
    };
  } else if (mode === "fixture") {
    provider = {
      async planRoute() {
        return transformAmapRouteV2(amap_route_v2_default, { generatedAtMs: Date.now() });
      },
      async planRouteOptions() {
        return transformAmapRouteOptionsV2(amap_route_v2_default, { generatedAtMs: Date.now() });
      },
      async searchPlaces({ keywords }) {
        return { protocol_version: 1, query: keywords, places: [] };
      }
    };
  } else if (mode === "disabled") {
    const unavailable = /* @__PURE__ */ __name(async () => {
      throw Object.assign(new Error("AMap live navigation is not configured"), {
        code: "SERVER_MISCONFIGURED",
        retryable: false
      });
    }, "unavailable");
    provider = { planRoute: unavailable, searchPlaces: unavailable };
  } else {
    throw new Error("unsupported MOTO_PROVIDER");
  }
  const liveMode = mode === "amap" || mode === "osrm";
  const mapUrl = liveMode ? env.MOTO_MAP_PMTILES_URL ?? "auto" : "disabled";
  const hasR2 = Boolean(env.MAP_CACHE && typeof env.MAP_CACHE.get === "function" && typeof env.MAP_CACHE.put === "function");
  const storageKind = hasR2 ? "r2" : "memory";
  function makeStorage() {
    return hasR2 ? createR2Storage(env.MAP_CACHE) : createMemoryStorage();
  }
  __name(makeStorage, "makeStorage");
  if (mapUrl !== "disabled") makeStorage();
  function maps(ctx) {
    return createMapTileProvider({
      url: mapUrl,
      scheduleRefresh: false,
      fetchImpl: mapFetch,
      storage: mapUrl === "disabled" ? void 0 : makeStorage(),
      backgroundTask: /* @__PURE__ */ __name((task) => ctx.waitUntil(task), "backgroundTask")
    });
  }
  __name(maps, "maps");
  const mapProvider = mapUrl === "disabled" ? null : {
    async getTile(z2, x3, y2) {
      const current = maps(requests.getStore());
      return current.getTile(z2, x3, y2);
    },
    status: /* @__PURE__ */ __name(() => ({ enabled: true, mode: mapUrl === "auto" ? "auto" : "fixed", storage: storageKind }), "status")
  };
  const server = createGateway({ provider, mapProvider, allowedOrigin: origin, providerMode: mode });
  server.listen(8787);
  return { basePath, origin, maps };
}
__name(createApp, "createApp");
function limiterFor(path, method, env) {
  if (method === "POST" && ["/v1/routes", "/v1/route-options"].includes(path)) return env.ROUTE_LIMITER;
  if (method === "GET" && path === "/v1/places") return env.PLACE_LIMITER;
  if (method === "GET" && path === "/v1/map/cities") return env.CITY_LIMITER;
  if (method === "GET" && path.startsWith("/v1/map/tiles/")) return env.TILE_LIMITER;
  return null;
}
__name(limiterFor, "limiterFor");
var worker_default = {
  async fetch(request, env, ctx) {
    try {
      app ??= createApp(env);
      const url = new URL(request.url);
      if (app.basePath) {
        if (!url.pathname.startsWith(`${app.basePath}/`)) {
          return jsonError("NOT_FOUND", "endpoint not found", 404, app.origin);
        }
        url.pathname = url.pathname.slice(app.basePath.length);
      }
      const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
      const limiter = limiterFor(url.pathname, request.method, env);
      if (limiter && !(await limiter.limit({ key: address })).success) {
        return jsonError("RATE_LIMITED", "too many requests", 429, app.origin, { "Retry-After": "60" });
      }
      const headers = new Headers(request.headers);
      headers.set("Accept-Encoding", "identity");
      headers.set("X-Real-IP", address);
      headers.delete("X-Forwarded-For");
      const forwarded = new Request(url, {
        method: request.method,
        headers,
        body: request.body,
        redirect: "manual",
        signal: request.signal
      });
      return await requests.run(ctx, () => handleAsNodeRequest(8787, forwarded));
    } catch {
      return jsonError("SERVER_MISCONFIGURED", "Worker gateway is unavailable; check configuration", 503, env.WEB_ORIGIN);
    }
  },
  async scheduled(_event, env, ctx) {
    app ??= createApp(env);
    const provider = app.maps(ctx);
    if (provider) await provider.initialize();
  }
};
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map
