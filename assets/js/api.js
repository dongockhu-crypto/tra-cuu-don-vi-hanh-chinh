/* ==========================================================================
   STATIC API CLIENT — Lazy-loaded modular JSON & 2-tier GeoJSON (Province + Commune)
   ========================================================================== */
const cache = {
  meta: null,
  provinces: null,
  communesIndex: null,
  hamletsIndex: null,
  comments: null,
  geoProvinces: null,
  provinceDetails: new Map(),
  communesGeo: new Map(),
};

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Không thể tải ${url} (HTTP ${res.status})`);
  }
  return res.json();
}

export async function getCoreData() {
  if (!cache.meta || !cache.provinces) {
    const [meta, provinces] = await Promise.all([
      fetchJson("./data/meta.json"),
      fetchJson("./data/provinces.json"),
    ]);
    cache.meta = meta;
    cache.provinces = provinces;
  }
  return { meta: cache.meta, provinces: cache.provinces };
}

export async function getProvinceDetail(pCode) {
  const code = String(pCode).padStart(2, "0");
  if (!cache.provinceDetails.has(code)) {
    const data = await fetchJson(`./data/communes/${code}.json`);
    cache.provinceDetails.set(code, data);
  }
  return cache.provinceDetails.get(code);
}

export async function getCommunesIndex() {
  if (!cache.communesIndex) {
    cache.communesIndex = await fetchJson("./data/communes-index.json");
  }
  return cache.communesIndex;
}

export async function getHamletsIndex() {
  if (!cache.hamletsIndex) {
    cache.hamletsIndex = await fetchJson("./data/hamlets-index.json");
  }
  return cache.hamletsIndex;
}

export async function getComments() {
  if (!cache.comments) {
    cache.comments = await fetchJson("./data/comments.json");
  }
  return cache.comments;
}

export async function getProvincesGeoJSON() {
  if (!cache.geoProvinces) {
    cache.geoProvinces = await fetchJson("./data/geo/vietnam-34-provinces.geojson");
  }
  return cache.geoProvinces;
}

export async function getProvinceCommunesGeoJSON(pCode) {
  const code = String(pCode).padStart(2, "0");
  if (!cache.communesGeo.has(code)) {
    const data = await fetchJson(`./data/geo/communes/${code}.geojson`);
    cache.communesGeo.set(code, data);
  }
  return cache.communesGeo.get(code);
}
