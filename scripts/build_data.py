#!/usr/bin/env python3
"""
ETL Pipeline: Hợp nhất CSDL 3 cấp (don-vi-hanh-chinh) & dữ liệu sáp nhập + GIS (sapnhap.bando.com.vn)
Sinh bộ Static API JSON + GeoJSON tối ưu cho GitHub Pages.
"""
import base64
import gzip
import json
import math
import os
import re
import unicodedata
from datetime import datetime
import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCES = os.path.join(ROOT, "data", "sources")
OUT_DATA = os.path.join(ROOT, "data")
OUT_COMMUNES = os.path.join(OUT_DATA, "communes")
OUT_GEO = os.path.join(OUT_DATA, "geo")

os.makedirs(OUT_COMMUNES, exist_ok=True)
os.makedirs(OUT_GEO, exist_ok=True)


def nfc(val):
    if val is None:
        return ""
    return unicodedata.normalize("NFC", str(val)).strip()


def parse_vn_number(val):
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = nfc(val).replace(".", "").replace(",", ".")
    s = re.sub(r"[^\d.\-]", "", s)
    try:
        return float(s) if s else None
    except ValueError:
        return None


def load_base_dvhc():
    """Đọc dữ liệu gốc đã làm sạch từ index.offline-v1.bak.html (chứa đủ 35 sheet, 48.030 thôn, 3.812 ghi chú)."""
    bak_path = os.path.join(ROOT, "index.offline-v1.bak.html")
    with open(bak_path, "r", encoding="utf-8") as f:
        html = f.read()
    m = re.search(r'<script id="embedded-data"[^>]*>(.*?)</script>', html, re.S)
    if not m:
        raise RuntimeError("Không tìm thấy khối embedded-data trong index.offline-v1.bak.html")
    raw = gzip.decompress(base64.b64decode(m.group(1).strip()))
    return json.loads(raw.decode("utf-8"))


def load_bando_34_provinces():
    """Đọc tệp Excel xuất chính thức từ sapnhap.bando.com.vn/bangbieu=vn&kieu=0."""
    xlsx_path = os.path.join(SOURCES, "sapnhap_34_tinh_bando.xlsx")
    wb = openpyxl.load_workbook(xlsx_path, data_only=True)
    ws = wb.active
    result = {}
    for i, row in enumerate(ws.iter_rows(values_only=True), start=1):
        if i <= 3 or not row or not row[9]:
            continue
        code = nfc(row[9]).zfill(2)
        area = parse_vn_number(row[7])
        pop = parse_vn_number(row[8])
        density = round(pop / area, 1) if (area and pop and area > 0) else None
        result[code] = {
            "bandoName": nfc(row[1]),
            "mergedFrom": nfc(row[2]),
            "unitBreakdown": nfc(row[3]),
            "hqName": nfc(row[4]),
            "hqAddress": nfc(row[5]),
            "hqPhone": nfc(row[6]),
            "areaKm2": round(area, 2) if area is not None else None,
            "population2025": int(round(pop)) if pop is not None else None,
            "density": density,
        }
    wb.close()
    return result


def parse_sql_tuples(sql_text):
    """Phân tích câu lệnh INSERT của sapnhapbando_geo_objects.sql (ma, ten, magoc, malk, truocsapnhap, ...)."""
    provinces = {}
    communes = {}
    # Match rows like: ('20242', 'Phường Hải Châu', '48', 'diaphanhanhchinhcapxa_sn.123', '...', NULL, NULL)
    pattern = re.compile(
        r"\('([^']*)',\s*'((?:[^']|'')*)',\s*(NULL|'[^']*'),\s*(NULL|'[^']*'),\s*(NULL|'(?:[^']|'')*'),",
        re.UNICODE,
    )
    for m in pattern.finditer(sql_text):
        ma = nfc(m.group(1))
        ten = nfc(m.group(2).replace("''", "'"))
        magoc = None if m.group(3) == "NULL" else nfc(m.group(3).strip("'"))
        malk = None if m.group(4) == "NULL" else nfc(m.group(4).strip("'"))
        truoc = "" if m.group(5) == "NULL" else nfc(m.group(5)[1:-1].replace("''", "'"))
        if magoc is None:
            provinces[ma.zfill(2)] = {
                "code": ma.zfill(2),
                "ten": ten,
                "gisServerId": malk or "",
                "mergedFrom": truoc,
            }
        else:
            c_code = ma.zfill(5)
            communes[c_code] = {
                "code": c_code,
                "parentCode": magoc.zfill(2),
                "ten": ten,
                "gisServerId": malk or "",
                "mergedFrom": truoc,
            }
    return provinces, communes


# --- Douglas-Peucker simplification for lightweight web GeoJSON ---
def _perp_dist(pt, a, b):
    x, y = pt[0], pt[1]
    x1, y1 = a[0], a[1]
    x2, y2 = b[0], b[1]
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return math.hypot(x - x1, y - y1)
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))


def simplify_ring(ring, tol=0.008):
    if len(ring) <= 5:
        return [[round(p[0], 4), round(p[1], 4)] for p in ring]
    # Iterative Douglas-Peucker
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
    out = [[round(ring[i][0], 4), round(ring[i][1], 4)] for i in range(len(ring)) if keep[i]]
    if len(out) < 4:
        return []
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def ring_bbox_and_area(ring):
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    # Shoelace proxy area in deg^2
    area = 0.0
    for i in range(len(ring) - 1):
        area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return [min(xs), min(ys), max(xs), max(ys)], abs(area) * 0.5


def simplify_geometry(geom, tol=0.008, min_island_area=0.00015):
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])
    all_xs, all_ys = [], []
    largest_area = -1.0
    best_centroid = None

    def process_poly(poly):
        nonlocal largest_area, best_centroid
        if not poly:
            return None
        ext = poly[0]
        bb, area = ring_bbox_and_area(ext)
        # Keep larger polygons; allow small islands if it's the only polygon
        simp_ext = simplify_ring(ext, tol)
        if not simp_ext:
            return None
        for p in simp_ext:
            all_xs.append(p[0])
            all_ys.append(p[1])
        if area > largest_area:
            largest_area = area
            best_centroid = [round((bb[0] + bb[2]) / 2, 4), round((bb[1] + bb[3]) / 2, 4)]
        rings = [simp_ext]
        for hole in poly[1:]:
            _, h_area = ring_bbox_and_area(hole)
            if h_area >= min_island_area:
                sh = simplify_ring(hole, tol)
                if sh:
                    rings.append(sh)
        return rings, area

    if gtype == "Polygon":
        res = process_poly(coords)
        if not res:
            return None, None, None
        bbox = [round(min(all_xs), 4), round(min(all_ys), 4), round(max(all_xs), 4), round(max(all_ys), 4)]
        return {"type": "Polygon", "coordinates": res[0]}, bbox, best_centroid

    elif gtype == "MultiPolygon":
        polys = []
        raw_polys = []
        for poly in coords:
            res = process_poly(poly)
            if res:
                raw_polys.append(res)
        # Keep polygons above min_island_area OR top 3 largest
        raw_polys.sort(key=lambda x: x[1], reverse=True)
        for idx, (rings, area) in enumerate(raw_polys):
            if idx < 3 or area >= min_island_area:
                polys.append(rings)
        if not polys:
            return None, None, None
        bbox = [round(min(all_xs), 4), round(min(all_ys), 4), round(max(all_xs), 4), round(max(all_ys), 4)]
        return {"type": "MultiPolygon", "coordinates": polys}, bbox, best_centroid

    return None, None, None


def classify_commune(name):
    n = nfc(name)
    if n.startswith("Phường"):
        return "Phường"
    if n.startswith("Đặc khu"):
        return "Đặc khu"
    return "Xã"


def classify_hamlet(name):
    n = nfc(name)
    for prefix, label in [
        ("Tổ dân phố", "Tổ dân phố"), ("TDP", "Tổ dân phố"), ("Tổ ", "Tổ dân phố"),
        ("Thôn", "Thôn"), ("Ấp", "Ấp"), ("Khu phố", "Khu phố"), ("KP ", "Khu phố"),
        ("Bản", "Bản"), ("Xóm", "Xóm"), ("Khóm", "Khóm"), ("Khu vực", "Khu vực"),
        ("Buôn", "Buôn"), ("Khối", "Khối"), ("Làng", "Làng"),
    ]:
        if n.startswith(prefix):
            return label
    return "Khác"


def main():
    print("1. Loading base cleaned DVHC data...")
    base = load_base_dvhc()
    bando_prov = load_bando_34_provinces()

    with open(os.path.join(SOURCES, "sapnhapbando_geo_objects.sql"), "r", encoding="utf-8") as f:
        sql_prov, sql_comm = parse_sql_tuples(f.read())

    # Secondary index by (parentCode, normalized lowercase name) for code discrepancies (e.g. Quang Ninh)
    sql_comm_by_name = {
        (v["parentCode"], v["ten"].lower()): v for v in sql_comm.values()
    }

    print(f"   Base: {len(base['provinces'])} provinces, {len(base['comments'])} comments")
    print(f"   Bando Excel: {len(bando_prov)} provinces")
    print(f"   SQL Geo Objects: {len(sql_prov)} provinces, {len(sql_comm)} communes")

    # Map overview rows by province code
    ov_by_code = {}
    for ov in base.get("overview", []):
        ov_by_code[nfc(ov["code"]).zfill(2)] = ov

    # Load and simplify 34 province GeoJSONs
    geo_src_dir = os.path.join(SOURCES, "geo_provinces")
    geo_by_code = {}
    for fname in sorted(os.listdir(geo_src_dir)):
        if not fname.endswith(".geojson"):
            continue
        with open(os.path.join(geo_src_dir, fname), "r", encoding="utf-8") as f:
            fc = json.load(f)
        feat = fc["features"][0] if fc.get("type") == "FeatureCollection" else fc
        props = feat.get("properties", {})
        p_code = nfc(props.get("code", fname[:2])).zfill(2)
        simp_geom, bbox, centroid = simplify_geometry(feat["geometry"], tol=0.008)
        geo_by_code[p_code] = {
            "geometry": simp_geom,
            "bbox": bbox,
            "centroid": centroid,
            "postalCodePrefix": nfc(props.get("postalCodePrefix", "")),
            "gisServerId": nfc(props.get("gisServerId", "")),
            "geoAreaKm2": props.get("areaKm2"),
            "codeName": nfc(props.get("codeName", "")),
        }

    # Build unified structures
    provinces_summary = []
    communes_index = []
    hamlets_index = []
    geo_features = []

    fixed_sonla_codes = 0
    matched_communes = 0
    unmatched_communes = []
    total_communes = 0
    total_hamlets = 0
    total_area = 0.0
    total_pop = 0
    hamlet_type_counts = {}

    for p in base["provinces"]:
        p_code = nfc(p["code"]).zfill(2)
        p_name = nfc(p["name"])
        p_sheet = nfc(p["sheet"])
        p_level = nfc(p.get("level", ""))

        ov = ov_by_code.get(p_code, {})
        bp = bando_prov.get(p_code, {})
        sp = sql_prov.get(p_code, {})
        gp = geo_by_code.get(p_code, {})

        gis_id = gp.get("gisServerId") or sp.get("gisServerId") or ""
        area_km2 = bp.get("areaKm2") or gp.get("geoAreaKm2")
        pop_2025 = bp.get("population2025")
        density = bp.get("density")
        if area_km2:
            total_area += area_km2
        if pop_2025:
            total_pop += pop_2025

        ward_cnt = 0
        rural_cnt = 0
        special_cnt = 0
        p_hamlet_cnt = 0
        p_cmt_ids = set()

        communes_out = []
        for c in p["communes"]:
            raw_code = nfc(c["code"])
            c_code = raw_code.zfill(5)
            if len(raw_code) != 5:
                fixed_sonla_codes += 1

            c_name = nfc(c["name"])
            c_type = classify_commune(c_name)
            if c_type == "Phường":
                ward_cnt += 1
            elif c_type == "Đặc khu":
                special_cnt += 1
            else:
                rural_cnt += 1

            sc = sql_comm.get(c_code) or sql_comm_by_name.get((p_code, c_name.lower()))
            if sc:
                matched_communes += 1
                c_merged = sc["mergedFrom"]
                c_gis_id = sc["gisServerId"]
            else:
                unmatched_communes.append({"province": p_code, "code": c_code, "name": c_name})
                c_merged = ""
                c_gis_id = ""

            hamlets_out = []
            c_total_cmts = set(c.get("cmtIds", []))
            for h in c.get("hamlets", []):
                h_name = nfc(h["name"])
                h_type = classify_hamlet(h_name)
                hamlet_type_counts[h_type] = hamlet_type_counts.get(h_type, 0) + 1
                h_cmts = h.get("cmtIds", [])
                c_total_cmts.update(h_cmts)
                hamlets_out.append({
                    "row": h.get("row"),
                    "stt": nfc(h.get("stt", "")),
                    "name": h_name,
                    "type": h_type,
                    "rawColE": nfc(h.get("rawColE", "")),
                    "urls": h.get("urls", []),
                    "notes": [nfc(x) for x in h.get("notes", [])],
                    "cmtIds": h_cmts,
                })
                # Compact hamlet index tuple: [pCode, cCode, hName, hType, hasColE, cmtCount]
                hamlets_index.append([
                    p_code, c_code, h_name, h_type,
                    1 if h.get("rawColE") else 0,
                    len(h_cmts)
                ])

            p_hamlet_cnt += len(hamlets_out)
            p_cmt_ids.update(c_total_cmts)
            total_communes += 1
            total_hamlets += len(hamlets_out)

            commune_obj = {
                "row": c.get("row"),
                "code": c_code,
                "name": c_name,
                "type": c_type,
                "mergedFrom": c_merged,
                "gisServerId": c_gis_id,
                "declaredCount": c.get("declaredCount"),
                "hamletCount": len(hamlets_out),
                "rawColE": nfc(c.get("rawColE", "")),
                "urls": c.get("urls", []),
                "notes": [nfc(x) for x in c.get("notes", [])],
                "cmtIds": c.get("cmtIds", []),
                "totalCmtCount": len(c_total_cmts),
                "hamlets": hamlets_out,
            }
            communes_out.append(commune_obj)

            # Compact commune index for instant nationwide new+old search
            communes_index.append({
                "pc": p_code,
                "pn": p_name,
                "cc": c_code,
                "cn": c_name,
                "ct": c_type,
                "mf": c_merged,
                "hc": len(hamlets_out),
                "cm": len(c_total_cmts),
                "e": 1 if c.get("rawColE") else 0,
            })

        p_summary = {
            "code": p_code,
            "sheet": p_sheet,
            "name": p_name,
            "level": p_level,
            "codeName": gp.get("codeName", ""),
            "communeCount": len(communes_out),
            "wardCount": ward_cnt,
            "ruralCommuneCount": rural_cnt,
            "specialZoneCount": special_cnt,
            "hamletDeclared": ov.get("hamletDeclared") or p.get("headerHamletCount") or p_hamlet_cnt,
            "hamletEntered": p_hamlet_cnt,
            "diff": p_hamlet_cnt - (ov.get("hamletDeclared") or p_hamlet_cnt),
            "commentCount": len(p_cmt_ids),
            "mergedFrom": bp.get("mergedFrom") or sp.get("mergedFrom") or "",
            "unitBreakdown": bp.get("unitBreakdown", ""),
            "hqName": bp.get("hqName", ""),
            "hqAddress": bp.get("hqAddress", ""),
            "hqPhone": bp.get("hqPhone", ""),
            "areaKm2": area_km2,
            "population2025": pop_2025,
            "density": density,
            "postalCodePrefix": gp.get("postalCodePrefix", ""),
            "gisServerId": gis_id,
            "bandoTableUrl": f"https://sapnhap.bando.com.vn/bangbieu={gis_id}&kieu=0" if gis_id else "https://sapnhap.bando.com.vn/",
            "bbox": gp.get("bbox"),
            "centroid": gp.get("centroid"),
            "urls": ov.get("urls", []),
            "notes": [nfc(x) for x in ov.get("notes", [])],
        }
        provinces_summary.append(p_summary)

        # Write modular per-province file: data/communes/<p_code>.json
        prov_detail = {
            **p_summary,
            "headerCommuneCount": p.get("headerCommuneCount"),
            "headerHamletCount": p.get("headerHamletCount"),
            "communes": communes_out,
        }
        with open(os.path.join(OUT_COMMUNES, f"{p_code}.json"), "w", encoding="utf-8") as f:
            json.dump(prov_detail, f, ensure_ascii=False, separators=(",", ":"))

        # Add simplified feature to Vietnam 34-province GeoJSON
        if gp.get("geometry"):
            geo_features.append({
                "type": "Feature",
                "properties": {
                    "code": p_code,
                    "name": p_name,
                    "level": p_level,
                    "communeCount": len(communes_out),
                    "hamletEntered": p_hamlet_cnt,
                    "areaKm2": area_km2,
                    "population2025": pop_2025,
                    "density": density,
                    "mergedFrom": p_summary["mergedFrom"],
                    "hqAddress": p_summary["hqAddress"],
                    "gisServerId": gis_id,
                    "centroid": gp.get("centroid"),
                },
                "geometry": gp["geometry"],
            })

    # Normalize comments (fix 4-digit codes in comments too)
    comments_out = []
    for cmt in base.get("comments", []):
        cc = nfc(cmt.get("cCode", ""))
        if cc and cc.isdigit() and len(cc) < 5:
            cc = cc.zfill(5)
        comments_out.append({
            "sheet": nfc(cmt.get("sheet", "")),
            "ref": nfc(cmt.get("ref", "")),
            "pCode": nfc(cmt.get("pCode", "")).zfill(2) if cmt.get("pCode") else "",
            "pName": nfc(cmt.get("pName", "")),
            "cCode": cc,
            "cName": nfc(cmt.get("cName", "")),
            "hName": nfc(cmt.get("hName", "")),
            "scope": nfc(cmt.get("scope", "")),
            "text": nfc(cmt.get("text", "")),
        })

    # Write static API JSON files
    meta_out = {
        "version": "3.0.0-modular-gis",
        "builtAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "sourceGoogleSheet": base["meta"].get("sourceUrl", ""),
        "sourceBando": "https://sapnhap.bando.com.vn/",
        "sourceGisOpen": "https://github.com/thanglequoc/vietnamese-provinces-database",
        "legalBasis": "Nghị quyết số 202/2025/QH15; 34 Nghị quyết UBTVQH; Quyết định số 19/2025/QĐ-TTg",
        "totalProvinces": len(provinces_summary),
        "totalCommunes": total_communes,
        "totalHamlets": total_hamlets,
        "totalHamletsDeclared": base["meta"].get("totalHamletsDeclared", 48067),
        "totalComments": len(comments_out),
        "totalAreaKm2": round(total_area, 2),
        "totalPopulation2025": total_pop,
        "avgDensity": round(total_pop / total_area, 1) if total_area > 0 else 0,
        "matchedCommunesWithBando": matched_communes,
        "fixedLeadingZeroCodes": fixed_sonla_codes,
        "hamletTypeCounts": dict(sorted(hamlet_type_counts.items(), key=lambda x: -x[1])),
        "nationalRefs": base.get("nationalRefs", []),
    }

    def write_json(path, obj, pretty=False):
        with open(path, "w", encoding="utf-8") as f:
            if pretty:
                json.dump(obj, f, ensure_ascii=False, indent=2)
            else:
                json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        return os.path.getsize(path)

    s_meta = write_json(os.path.join(OUT_DATA, "meta.json"), meta_out, pretty=True)
    s_prov = write_json(os.path.join(OUT_DATA, "provinces.json"), provinces_summary)
    s_cidx = write_json(os.path.join(OUT_DATA, "communes-index.json"), communes_index)
    s_hidx = write_json(os.path.join(OUT_DATA, "hamlets-index.json"), hamlets_index)
    s_cmts = write_json(os.path.join(OUT_DATA, "comments.json"), comments_out)
    s_geo = write_json(
        os.path.join(OUT_GEO, "vietnam-34-provinces.geojson"),
        {"type": "FeatureCollection", "features": geo_features},
    )

    audit = {
        "builtAt": meta_out["builtAt"],
        "provincesMatched": len(provinces_summary),
        "communesTotal": total_communes,
        "communesMatchedWithSapNhap": matched_communes,
        "communesMatchRatePct": round(matched_communes / total_communes * 100, 2) if total_communes else 0,
        "fixedLeadingZeroCodes": fixed_sonla_codes,
        "geoFeaturesCount": len(geo_features),
        "unmatchedCommunes": unmatched_communes,
        "fileSizesBytes": {
            "meta.json": s_meta,
            "provinces.json": s_prov,
            "communes-index.json": s_cidx,
            "hamlets-index.json": s_hidx,
            "comments.json": s_cmts,
            "vietnam-34-provinces.geojson": s_geo,
        },
    }
    write_json(os.path.join(OUT_DATA, "audit-report.json"), audit, pretty=True)

    print("\n=== ETL COMPLETED SUCCESSFULLY ===")
    print(f"Provinces: {len(provinces_summary)} | Communes: {total_communes} | Hamlets: {total_hamlets} | Comments: {len(comments_out)}")
    print(f"Fixed leading-zero commune codes (Son La): {fixed_sonla_codes}")
    print(f"Matched communes with sapnhap.bando.com.vn: {matched_communes}/{total_communes} ({audit['communesMatchRatePct']}%)")
    if unmatched_communes:
        print(f"Unmatched sample: {unmatched_communes[:5]}")
    print(f"Sizes: meta={s_meta:,}B | provinces={s_prov:,}B | c_idx={s_cidx:,}B | h_idx={s_hidx:,}B | cmts={s_cmts:,}B | geo={s_geo:,}B")


if __name__ == "__main__":
    main()
