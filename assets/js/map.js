/* ==========================================================================
   TAB 2: 2-TIER INTERACTIVE GIS MAP (34 Provinces + 3,321 Commune Polygons)
   Lazy-loads commune boundaries per province | 2-way sync with Inspector & Explorer
   ========================================================================== */
import {
  getProvincesGeoJSON,
  getProvinceDetail,
  getProvinceCommunesGeoJSON,
} from "./api.js";
import {
  $,
  esc,
  fmt,
  fmtDec,
  stripVN,
  stripAdminPrefix,
  normalizePlaceQuery,
  scorePlaceMatch,
  splitMergedParts,
  highlightMatch,
  SVG,
} from "./utils.js";

const RAMP = ["#CCFBF1", "#99F6E4", "#5EEAD4", "#14B8A6", "#0F766E", "#115E59"];

const METRICS = {
  density: {
    label: "Mật độ dân cư (người/km²)",
    breaks: [150, 350, 700, 1200, 2000],
    getValue: (p) => p.density || 0,
    format: (v) => `${fmtDec(v, 1)} người/km²`,
  },
  population2025: {
    label: "Dân số 2025 (người)",
    breaks: [1500000, 2500000, 3500000, 5000000, 8000000],
    getValue: (p) => p.population2025 || 0,
    format: (v) => `${fmt(v)} người`,
  },
  areaKm2: {
    label: "Diện tích tự nhiên (km²)",
    breaks: [4000, 7000, 10000, 14000, 18000],
    getValue: (p) => p.areaKm2 || 0,
    format: (v) => `${fmtDec(v, 2)} km²`,
  },
  hamletEntered: {
    label: "Số lượng Thôn / TDP",
    breaks: [800, 1200, 1600, 2200, 3000],
    getValue: (p) => p.hamletEntered || 0,
    format: (v) => `${fmt(v)} thôn/TDP`,
  },
  communeCount: {
    label: "Số lượng ĐVHC cấp xã",
    breaks: [60, 85, 105, 125, 145],
    getValue: (p) => p.communeCount || 0,
    format: (v) => `${fmt(v)} cấp xã`,
  },
};

export class GisMapController {
  constructor({ provinces, onOpenExplorer }) {
    this.provinces = provinces;
    this.provByCode = new Map(provinces.map((p) => [p.code, p]));
    this.onOpenExplorer = onOpenExplorer;

    this.map = null;
    this.geoLayer = null;
    this.communeLayer = null;
    this.baseLayers = {};
    this.activeBase = "osm";
    this.activeMetric = "density";
    this.showCommunes = true;

    this.selectedCode = null;
    this.selectedCommuneCode = null;
    this.initialized = false;
    this.layerByCode = new Map();
    this.communeLayerByCode = new Map();
    this.communeGeoPropsByCode = new Map();
    this.currentDetail = null;
    this.indexedCommunes = [];
  }

  async init() {
    if (this.initialized) {
      setTimeout(() => this.map && this.map.invalidateSize(), 60);
      return;
    }
    if (typeof window.L === "undefined") {
      $("#gisMap").innerHTML =
        '<div class="empty-state">Không tải được thư viện bản đồ Leaflet (kiểm tra kết nối mạng CDN).</div>';
      return;
    }

    const L = window.L;
    this.map = L.map("gisMap", {
      center: [16.05, 106.8],
      zoom: 6,
      minZoom: 5,
      maxZoom: 16,
      zoomControl: true,
    });

    this.baseLayers = {
      osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 18,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> | Ranh giới 34 tỉnh &amp; 3.321 xã: <a href="https://sapnhap.bando.com.vn/" target="_blank" rel="noopener">sapnhap.bando.com.vn</a>',
      }),
      satellite: L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
          maxZoom: 18,
          attribution:
            '&copy; Esri World Imagery | Ranh giới: <a href="https://sapnhap.bando.com.vn/" target="_blank" rel="noopener">sapnhap.bando.com.vn</a>',
        }
      ),
      vector: L.layerGroup(),
    };

    this.baseLayers.osm.addTo(this.map);

    const geojson = await getProvincesGeoJSON();
    this.geoLayer = L.geoJSON(geojson, {
      style: (feature) => this.getProvinceStyle(feature),
      onEachFeature: (feature, layer) => {
        const code = feature.properties.code;
        const p = this.provByCode.get(code) || feature.properties;
        this.layerByCode.set(code, layer);

        layer.bindTooltip(
          `<strong>${esc(p.name)}</strong><br/>` +
            `Mã: <code>${esc(code)}</code> • ${fmt(p.communeCount)} cấp xã • ${fmt(p.hamletEntered)} thôn/TDP<br/>` +
            `Diện tích: ${fmtDec(p.areaKm2, 2)} km² • Dân số: ${fmt(p.population2025)}`,
          { sticky: true, direction: "auto" }
        );

        layer.on({
          mouseover: (e) => {
            if (code !== this.selectedCode) {
              e.target.setStyle({ weight: 2.2, color: "#EA580C", fillOpacity: 0.8 });
            }
          },
          mouseout: (e) => {
            if (code !== this.selectedCode) {
              this.geoLayer.resetStyle(e.target);
            }
          },
          click: () => {
            this.selectProvince(code, true, null);
          },
        });
      },
    }).addTo(this.map);

    this.renderLegend();
    this.bindControls();
    this.initialized = true;

    await this.selectProvince(this.selectedCode || "01", false, this.selectedCommuneCode);
  }

  getColor(val) {
    const breaks = METRICS[this.activeMetric].breaks;
    for (let i = 0; i < breaks.length; i++) {
      if (val < breaks[i]) return RAMP[i];
    }
    return RAMP[RAMP.length - 1];
  }

  getProvinceStyle(feature) {
    const code = feature.properties.code;
    const p = this.provByCode.get(code) || feature.properties;
    const isSelected = code === this.selectedCode;
    return {
      fillColor: this.getColor(METRICS[this.activeMetric].getValue(p)),
      weight: isSelected ? 2.6 : 1.0,
      opacity: 1,
      color: isSelected ? "#EA580C" : "#334155",
      // Khi đang hiển thị lớp ranh giới cấp Xã của tỉnh đang chọn, giảm độ đục nền tỉnh để thấy rõ đa giác từng xã
      fillOpacity: isSelected && this.showCommunes ? 0.14 : isSelected ? 0.78 : 0.65,
    };
  }

  getCommuneStyle(feature) {
    const props = feature.properties;
    const isSelected = props.code === this.selectedCommuneCode;
    let fill = "#0F766E";
    if (props.type === "Phường") fill = "#6D28D9";
    else if (props.type === "Đặc khu") fill = "#DC2626";
    return {
      fillColor: isSelected ? "#EA580C" : fill,
      weight: isSelected ? 3 : 1.0,
      opacity: 1,
      color: isSelected ? "#9A3412" : "#0F172A",
      fillOpacity: isSelected ? 0.48 : 0.24,
    };
  }

  renderLegend() {
    const m = METRICS[this.activeMetric];
    const items = [];
    for (let i = 0; i < RAMP.length; i++) {
      let label = "";
      if (i === 0) label = `< ${fmt(m.breaks[0])}`;
      else if (i === RAMP.length - 1) label = `≥ ${fmt(m.breaks[i - 1])}`;
      else label = `${fmt(m.breaks[i - 1])}–${fmt(m.breaks[i])}`;
      items.push(`<span class="legend-swatch"><i style="background:${RAMP[i]}"></i>${label}</span>`);
    }
    $("#gisLegendScale").innerHTML =
      `<strong style="margin-right:4px;">${esc(m.label)}:</strong>` + items.join("");
  }

  bindControls() {
    $("#gisMetricSelect").addEventListener("change", (e) => {
      this.activeMetric = e.target.value;
      if (this.geoLayer) this.geoLayer.setStyle((f) => this.getProvinceStyle(f));
      this.renderLegend();
      this.updateInsightSummary();
    });

    $("#gisBaseSelect").addEventListener("change", (e) => {
      const next = e.target.value;
      if (this.baseLayers[this.activeBase]) {
        this.map.removeLayer(this.baseLayers[this.activeBase]);
      }
      this.activeBase = next;
      if (this.baseLayers[next]) {
        this.baseLayers[next].addTo(this.map);
      }
    });

    $("#gisShowCommunes").addEventListener("change", async (e) => {
      this.showCommunes = e.target.checked;
      if (this.geoLayer) this.geoLayer.setStyle((f) => this.getProvinceStyle(f));
      if (this.showCommunes && this.selectedCode) {
        await this.renderCommuneLayer(this.selectedCode);
      } else if (this.communeLayer) {
        this.map.removeLayer(this.communeLayer);
        this.communeLayer = null;
      }
    });

    $("#gisProvinceJump").addEventListener("change", (e) => {
      if (e.target.value) this.selectProvince(e.target.value, true, null);
    });

    $("#gisResetViewBtn").addEventListener("click", () => {
      this.selectedCommuneCode = null;
      if (this.communeLayer) this.communeLayer.setStyle((f) => this.getCommuneStyle(f));
      if (this.map) this.map.setView([16.05, 106.8], 6);
      if (this.currentDetail) this.renderInspectorCommunes();
      this.updateInsightSummary();
    });

    $("#gisCommuneFilter").addEventListener("input", () => {
      this.renderInspectorCommunes();
    });
  }

  updateInsightSummary() {
    const m = METRICS[this.activeMetric];
    const p = this.provByCode.get(this.selectedCode);
    const c = this.currentDetail?.communes.find((x) => x.code === this.selectedCommuneCode);
    if (p && c) {
      const gp = this.communeGeoPropsByCode.get(c.code);
      const areaTxt = gp?.areaKm2 ? ` • ${fmtDec(gp.areaKm2, 2)} km²` : "";
      $("#mapInsightSummary").textContent =
        `Đang chọn ${c.name} (${p.name}, mã ${c.code})${areaTxt} • ${fmt(c.hamletCount)} thôn/TDP.`;
    } else if (p) {
      $("#mapInsightSummary").textContent =
        `Đang xem ${p.name} (Mã ${p.code}) — ${fmt(p.communeCount)} ranh giới cấp xã • ${m.label}: ${m.format(m.getValue(p))}.`;
    } else {
      $("#mapInsightSummary").textContent =
        `Bản đồ 34 tỉnh/TP và 3.321 ranh giới cấp xã. Bấm một tỉnh hoặc xã trên bản đồ để xem chi tiết.`;
    }
  }

  async renderCommuneLayer(pCode) {
    if (!this.map || !window.L) return;
    if (this.communeLayer) {
      this.map.removeLayer(this.communeLayer);
      this.communeLayer = null;
    }
    this.communeLayerByCode.clear();
    this.communeGeoPropsByCode.clear();

    if (!this.showCommunes) return;

    const L = window.L;
    const fc = await getProvinceCommunesGeoJSON(pCode);
    this.communeLayer = L.geoJSON(fc, {
      style: (f) => this.getCommuneStyle(f),
      onEachFeature: (feature, layer) => {
        const props = feature.properties;
        this.communeLayerByCode.set(props.code, layer);
        this.communeGeoPropsByCode.set(props.code, props);

        const areaTxt = props.areaKm2 ? ` • ${fmtDec(props.areaKm2, 2)} km²` : "";
        const mfTxt = props.mergedFrom
          ? `<br/><span style="font-size:11px;color:#475569;">Từ: ${esc(props.mergedFrom)}</span>`
          : "";
        layer.bindTooltip(
          `<strong>${esc(props.name)}</strong> (<code>${esc(props.code)}</code>)<br/>` +
            `${fmt(props.hamletCount)} thôn/TDP${areaTxt}${mfTxt}`,
          { sticky: true, direction: "auto" }
        );

        layer.on({
          mouseover: (e) => {
            if (props.code !== this.selectedCommuneCode) {
              e.target.setStyle({ weight: 2.4, color: "#EA580C", fillOpacity: 0.42 });
              e.target.bringToFront();
            }
          },
          mouseout: (e) => {
            if (props.code !== this.selectedCommuneCode) {
              this.communeLayer.resetStyle(e.target);
            }
          },
          click: (e) => {
            L.DomEvent.stopPropagation(e);
            this.selectCommune(props.code, true);
          },
        });
      },
    }).addTo(this.map);
  }

  async selectProvince(pCode, fly = true, targetCommuneCode = null) {
    const code = String(pCode).padStart(2, "0");
    this.selectedCode = code;
    this.selectedCommuneCode = targetCommuneCode ? String(targetCommuneCode).padStart(5, "0") : null;
    if ($("#gisProvinceJump")) $("#gisProvinceJump").value = code;

    if (this.geoLayer) {
      this.geoLayer.setStyle((f) => this.getProvinceStyle(f));
      const layer = this.layerByCode.get(code);
      if (layer && fly && !targetCommuneCode && this.map) {
        this.map.fitBounds(layer.getBounds(), { padding: [24, 24], maxZoom: 10 });
      }
    }

    // Load province detail & commune polygons in parallel
    const [detail] = await Promise.all([
      getProvinceDetail(code),
      this.renderCommuneLayer(code),
    ]);
    this.currentDetail = detail;
    this.indexedCommunes = detail.communes.map((c) => {
      const pLower = c.name.toLowerCase();
      const pNorm = stripVN(pLower);
      const mfLower = (c.mergedFrom || "").toLowerCase();
      const mfNorm = stripVN(mfLower);
      return {
        ...c,
        _code: c.code,
        _primaryLower: pLower,
        _primaryNorm: pNorm,
        _primaryCore: stripAdminPrefix(pNorm),
        _mfLower: mfLower,
        _mfNorm: mfNorm,
        _mfParts: splitMergedParts(c.mergedFrom),
        _combinedNorm: `${c.code} ${pNorm} ${mfNorm}`,
        _kindWeight: 60,
      };
    });

    await this.renderInspectorProvinceHeader(code);
    if (this.selectedCommuneCode) {
      this.selectCommune(this.selectedCommuneCode, true);
    } else {
      this.renderInspectorCommunes();
      this.updateInsightSummary();
    }
  }

  selectCommune(cCode, fly = true) {
    const code = String(cCode).padStart(5, "0");
    this.selectedCommuneCode = code;

    if (this.communeLayer) {
      this.communeLayer.setStyle((f) => this.getCommuneStyle(f));
      const layer = this.communeLayerByCode.get(code);
      if (layer) {
        layer.bringToFront();
        if (fly && this.map) {
          this.map.fitBounds(layer.getBounds(), { padding: [36, 36], maxZoom: 13 });
        }
      }
    }

    this.updateInsightSummary();
    this.renderInspectorCommuneDetail(code);
  }

  async renderInspectorProvinceHeader(pCode) {
    const p = this.provByCode.get(pCode);
    if (!p) return;

    $("#gisInspectorHead").innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:7px;">
          <span class="code-pill">${esc(p.code)}</span>
          <strong style="font-size:15px;color:var(--color-heading);">${esc(p.name)}</strong>
        </div>
        <span class="badge badge-teal">${esc(p.level)}</span>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
        <button class="btn btn-primary btn-sm" id="gisOpenInExplorerBtn">
          ${SVG.layers} Mở đủ ${fmt(p.hamletEntered)} Thôn/TDP
        </button>
        <a class="btn btn-sm" href="${esc(p.bandoTableUrl)}" target="_blank" rel="noopener noreferrer">
          ${SVG.external} sapnhap.bando.com.vn
        </a>
      </div>
    `;

    $("#gisOpenInExplorerBtn").addEventListener("click", () => {
      this.onOpenExplorer(p.code, this.selectedCommuneCode);
    });

    $("#gisInspectorStats").innerHTML = `
      <div class="merger-box">
        <strong>${SVG.merge} Sáp nhập từ:</strong> ${esc(p.mergedFrom || "Giữ nguyên địa giới cấp tỉnh")}
      </div>
      <div class="gis-stat-grid">
        <div class="gis-stat-box"><span>Diện tích</span><strong>${fmtDec(p.areaKm2, 2)} km²</strong></div>
        <div class="gis-stat-box"><span>Dân số 2025</span><strong>${fmt(p.population2025)}</strong></div>
        <div class="gis-stat-box"><span>Mật độ dân cư</span><strong>${fmtDec(p.density, 1)} /km²</strong></div>
        <div class="gis-stat-box"><span>Cấp xã / Thôn-TDP</span><strong>${fmt(p.communeCount)} / ${fmt(p.hamletEntered)}</strong></div>
      </div>
      <div style="font-size:12px;color:var(--color-muted-foreground);display:flex;flex-direction:column;gap:3px;">
        ${p.hqAddress ? `<div>${SVG.building} <strong>Trụ sở TTHC:</strong> ${esc(p.hqAddress)}</div>` : ""}
        ${p.hqPhone ? `<div><strong>Điện thoại:</strong> ${esc(p.hqPhone)} ${p.postalCodePrefix ? `• <strong>Mã bưu chính:</strong> ${esc(p.postalCodePrefix)}` : ""}</div>` : ""}
      </div>
    `;
  }

  renderInspectorCommuneDetail(cCode) {
    const p = this.currentDetail;
    const c = p?.communes.find((x) => x.code === cCode);
    if (!c) {
      this.renderInspectorCommunes();
      return;
    }

    const gp = this.communeGeoPropsByCode.get(c.code);
    const badgeCls =
      c.type === "Phường" ? "badge-purple" : c.type === "Đặc khu" ? "badge-red" : "badge-green";

    $("#gisCommuneCount").textContent = `Đang xem 1 / ${fmt(p.communes.length)} cấp xã`;
    $("#gisCommuneList").innerHTML = `
      <div style="border:1.5px solid var(--color-accent);border-radius:8px;padding:10px 11px;background:var(--color-muted-soft);display:flex;flex-direction:column;gap:8px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm" id="gisBackToCommunesBtn">${SVG.arrowLeft} Tất cả ${fmt(p.communes.length)} xã</button>
          <button class="btn btn-primary btn-sm" id="gisJumpCommuneExplorerBtn">Mở chi tiết Tab 3 ${SVG.arrowRight}</button>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span class="code-pill">${esc(c.code)}</span>
          <strong style="font-size:14.5px;color:var(--color-heading);">${esc(c.name)}</strong>
          <span class="badge ${badgeCls}">${esc(c.type)}</span>
          ${gp?.areaKm2 ? `<span class="badge badge-teal">${fmtDec(gp.areaKm2, 2)} km²</span>` : ""}
        </div>
        ${
          c.mergedFrom
            ? `<div style="font-size:12px;line-height:1.45;"><strong>${SVG.merge} Sáp nhập từ:</strong> ${esc(c.mergedFrom)}</div>`
            : ""
        }
        <div style="font-size:12px;font-weight:700;color:var(--color-heading);border-top:1px solid var(--color-border);padding-top:7px;">
          Danh sách ${fmt(c.hamlets.length)} Thôn / Xóm / Tổ dân phố trực thuộc:
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;max-height:240px;overflow-y:auto;">
          ${
            c.hamlets.length
              ? c.hamlets
                  .map(
                    (h) => `
              <div style="font-size:12px;padding:4px 7px;border-radius:5px;background:var(--color-card);border:1px solid var(--color-border-soft);display:flex;justify-content:space-between;gap:6px;">
                <span><strong style="color:var(--color-muted-foreground);margin-right:5px;">${esc(h.stt)}.</strong>${esc(h.name)}</span>
                ${h.cmtIds.length ? `<span class="badge badge-amber">${h.cmtIds.length} GC</span>` : ""}
              </div>`
                  )
                  .join("")
              : '<div class="empty-state" style="padding:10px;">Chưa có dữ liệu thôn/TDP.</div>'
          }
        </div>
      </div>
    `;

    $("#gisBackToCommunesBtn").addEventListener("click", () => {
      this.selectedCommuneCode = null;
      if (this.communeLayer) this.communeLayer.setStyle((f) => this.getCommuneStyle(f));
      const pLayer = this.layerByCode.get(p.code);
      if (pLayer && this.map) this.map.fitBounds(pLayer.getBounds(), { padding: [24, 24], maxZoom: 10 });
      this.renderInspectorCommunes();
      this.updateInsightSummary();
    });

    $("#gisJumpCommuneExplorerBtn").addEventListener("click", () => {
      this.onOpenExplorer(p.code, c.code);
    });
  }

  renderInspectorCommunes() {
    if (!this.currentDetail) return;
    const rawQ = $("#gisCommuneFilter").value.trim();
    const q = normalizePlaceQuery(rawQ);

    let list = this.indexedCommunes;
    if (q.tokens.length) {
      list = this.indexedCommunes
        .map((c) => ({ c, s: scorePlaceMatch(q, c) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name, "vi"))
        .map((x) => x.c);
    }

    $("#gisCommuneCount").textContent = `${fmt(list.length)} / ${fmt(this.currentDetail.communes.length)} cấp xã`;
    $("#gisCommuneList").innerHTML =
      list
        .map((c) => {
          const badgeCls =
            c.type === "Phường" ? "badge-purple" : c.type === "Đặc khu" ? "badge-red" : "badge-green";
          return `
          <button class="gis-commune-row" data-gis-focus-commune="${esc(c.code)}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
              <span><span class="code-pill">${esc(c.code)}</span> <strong>${rawQ ? highlightMatch(c.name, rawQ) : esc(c.name)}</strong></span>
              <span class="badge ${badgeCls}">${fmt(c.hamletCount)} thôn</span>
            </div>
            ${c.mergedFrom ? `<div class="merged-preview">Sáp nhập từ: ${rawQ ? highlightMatch(c.mergedFrom, rawQ) : esc(c.mergedFrom)}</div>` : ""}
          </button>`;
        })
        .join("") || '<div class="empty-state">Không có đơn vị cấp xã nào khớp bộ lọc.</div>';

    $("#gisCommuneList")
      .querySelectorAll("[data-gis-focus-commune]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          this.selectCommune(btn.dataset.gisFocusCommune, true);
        });
      });
  }
}
