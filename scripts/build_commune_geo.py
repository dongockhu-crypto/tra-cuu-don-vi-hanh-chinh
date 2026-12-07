#!/usr/bin/env python3
"""
Tối ưu hóa và đóng gói 3.321 ranh giới đa giác cấp Xã thành 34 tệp GeoJSON theo tỉnh
(data/geo/communes/<ma_tinh>.geojson) để tải lazy-load mượt mà trên Leaflet.
"""
import json
import math
import os
import unicodedata
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZIP_PATH = os.path.join(ROOT, "data", "sources", "vn_provinces_wards_geojson.zip")
COMMUNES_JSON_DIR = os.path.join(ROOT, "data", "communes")
OUT_DIR = os.path.join(ROOT, "data", "geo", "communes")
os.makedirs(OUT_DIR, exist_ok=True)


def nfc(val):
    return unicodedata.normalize("NFC", str(val or "")).strip()


def _perp_dist(pt, a, b):
    x, y = pt[0], pt[1]
    x1, y1 = a[0], a[1]
    x2, y2 = b[0], b[1]
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return math.hypot(x - x1, y - y1)
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))


def simplify_ring(ring, tol=0.0008):
    if len(ring) <= 5:
        return [[round(p[0], 5), round(p[1], 5)] for p in ring]
    keep = [False] * len(ring)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(ring) - 1)]
    while stack:
        s, e = stack.pop()
        max_d = -1.0
        idx = -1
        for i in range(s + 1, e):
            d = _perp_dist(ring[i], ring[s], ring[e])
            if d > max_d:
                max_d = d
                idx = i
        if max_d > tol and idx != -1:
            keep[idx] = True
            stack.append((s, idx))
            stack.append((idx, e))
    out = [[round(ring[i][0], 5), round(ring[i][1], 5)] for i in range(len(ring)) if keep[i]]
    if len(out) < 4:
        return [[round(p[0], 5), round(p[1], 5)] for p in ring[:4]] + [[round(ring[0][0], 5), round(ring[0][1], 5)]]
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def simplify_geom(geom, tol=0.0008):
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])
    if gtype == "Polygon":
        rings = [simplify_ring(r, tol) for r in coords if r]
        return {"type": "Polygon", "coordinates": [r for r in rings if len(r) >= 4]}
    if gtype == "MultiPolygon":
        polys = []
        for poly in coords:
            rings = [simplify_ring(r, tol) for r in poly if r]
            rings = [r for r in rings if len(r) >= 4]
            if rings:
                polys.append(rings)
        return {"type": "MultiPolygon", "coordinates": polys}
    return geom


def main():
    # Load commune metadata by province
    prov_meta = {}
    for fname in os.listdir(COMMUNES_JSON_DIR):
        if not fname.endswith(".json"):
            continue
        p_code = fname.replace(".json", "")
        with open(os.path.join(COMMUNES_JSON_DIR, fname), "r", encoding="utf-8") as f:
            pdata = json.load(f)
        by_code = {c["code"]: c for c in pdata["communes"]}
        by_name = {nfc(c["name"]).lower(): c for c in pdata["communes"]}
        prov_meta[p_code] = {"name": pdata["name"], "by_code": by_code, "by_name": by_name}

    by_prov_features = {pc: [] for pc in prov_meta}
    matched = 0
    total = 0

    with zipfile.ZipFile(ZIP_PATH, "r") as zf:
        ward_entries = [n for n in zf.namelist() if "/wards/" in n and n.endswith(".geojson")]
        for entry in sorted(ward_entries):
            parts = entry.split("/")
            p_code = parts[1][:2]
            if p_code not in prov_meta:
                continue
            raw = json.loads(zf.read(entry).decode("utf-8"))
            feat = raw["features"][0] if raw.get("type") == "FeatureCollection" else raw
            props = feat.get("properties", {})
            w_code = nfc(props.get("code", parts[-1][:5])).zfill(5)
            w_full = nfc(props.get("fullName") or props.get("name") or "")

            pm = prov_meta[p_code]
            c_info = pm["by_code"].get(w_code) or pm["by_name"].get(w_full.lower())
            total += 1
            if c_info:
                matched += 1
                out_props = {
                    "code": c_info["code"],
                    "pCode": p_code,
                    "name": c_info["name"],
                    "type": c_info["type"],
                    "mergedFrom": c_info.get("mergedFrom", ""),
                    "hamletCount": c_info.get("hamletCount", 0),
                    "areaKm2": props.get("areaKm2"),
                    "gisServerId": c_info.get("gisServerId") or props.get("gisServerId", ""),
                }
            else:
                out_props = {
                    "code": w_code,
                    "pCode": p_code,
                    "name": w_full,
                    "type": "Phường" if w_full.startswith("Phường") else ("Đặc khu" if w_full.startswith("Đặc khu") else "Xã"),
                    "mergedFrom": "",
                    "hamletCount": 0,
                    "areaKm2": props.get("areaKm2"),
                    "gisServerId": props.get("gisServerId", ""),
                }

            by_prov_features[p_code].append({
                "type": "Feature",
                "properties": out_props,
                "geometry": simplify_geom(feat["geometry"], tol=0.0008),
            })

    total_bytes = 0
    sizes = []
    for p_code, feats in sorted(by_prov_features.items()):
        out_path = os.path.join(OUT_DIR, f"{p_code}.geojson")
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump({"type": "FeatureCollection", "features": feats}, f, ensure_ascii=False, separators=(",", ":"))
        sz = os.path.getsize(out_path)
        total_bytes += sz
        sizes.append((p_code, len(feats), sz))

    print(f"Built {len(sizes)} province commune-boundary GeoJSON files.")
    print(f"Total commune polygons: {total} | Matched with DVHC metadata: {matched}/{total} ({matched/total*100:.2f}%)")
    print(f"Total compressed size across 34 files: {total_bytes/1024/1024:.2f} MB (avg {total_bytes/len(sizes)/1024:.1f} KB/province)")
    largest = sorted(sizes, key=lambda x: -x[2])[:5]
    print("Largest 5 provinces:", [(c, n, f"{s/1024:.0f}KB") for c, n, s in largest])


if __name__ == "__main__":
    main()
