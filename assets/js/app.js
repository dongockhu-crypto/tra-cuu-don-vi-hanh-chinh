/* ==========================================================================
   MAIN APPLICATION CONTROLLER — Modular 5-Tab Dashboard + Static API
   ========================================================================== */
import {
  getCoreData,
  getProvinceDetail,
  getCommunesIndex,
  getHamletsIndex,
  getComments,
} from "./api.js";
import {
  $,
  $$,
  fmt,
  fmtDec,
  esc,
  stripVN,
  stripAdminPrefix,
  normalizePlaceQuery,
  scorePlaceMatch,
  splitMergedParts,
  highlightMatch,
  linkifyText,
  renderColE,
  toCsv,
  downloadFile,
  SVG,
} from "./utils.js";
import { GisMapController } from "./map.js";

const TAB_TITLES = {
  overview: "Tổng quan Toàn quốc (34 Tỉnh/TP • NQ 202/2025/QH15)",
  map: "Bản đồ GIS 3 cấp (Đồng bộ sapnhap.bando.com.vn)",
  explorer: "Tra cứu phân cấp 34 Tỉnh/TP → 3.321 Cấp xã → 48.030 Thôn/TDP",
  search: "Tìm kiếm toàn quốc 2 chiều (Tên mới ↔ Tên cũ trước sáp nhập)",
  comments: "Nhật ký rà soát & Đối soát (3.812 ghi chú ô)",
};

const state = {
  meta: null,
  provinces: [],
  provByCode: new Map(),
  activeTab: "overview",
  // Overview sort
  ovSortKey: "code",
  ovSortDir: 1,
  // Explorer
  explorerMode: "tree",
  selectedPCode: "01",
  selectedCCode: null,
  activeProvDetail: null,
  sheetPage: 1,
  // Search
  searchReady: false,
  communesNorm: [],
  hamletsLoaded: false,
  hamletsNorm: [],
  gsPage: 1,
  gsFiltered: [],
  // Comments
  commentsLoaded: false,
  commentsData: [],
  cmtPage: 1,
  cmtFiltered: [],
  // GIS Map
  gisCtrl: null,
};

// =========================================================================
// THEME & NAVIGATION
// =========================================================================
function initTheme() {
  const saved = localStorage.getItem("dvhc_theme") || "light";
  applyTheme(saved);
  $("#themeToggle").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = cur === "dark" ? "light" : "dark";
    localStorage.setItem("dvhc_theme", next);
    applyTheme(next);
  });
}

function applyTheme(mode) {
  document.documentElement.setAttribute("data-theme", mode);
  $("#themeLabel").textContent = mode === "dark" ? "Sáng" : "Tối";
  $("#themeIconWrap").innerHTML = mode === "dark" ? SVG.sun : SVG.moon;
}

function closeMobileSidebar() {
  $("#sidebar").classList.remove("open");
  $("#sidebarBackdrop").classList.remove("open");
}

async function switchTab(tabId) {
  state.activeTab = tabId;
  $$(".nav-btn[data-tab]").forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  $$("main .panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${tabId}`));
  $("#pageTitle").textContent = TAB_TITLES[tabId] || "";
  closeMobileSidebar();

  if (tabId === "map" && state.gisCtrl) {
    await state.gisCtrl.init();
  } else if (tabId === "explorer") {
    await ensureExplorerProvinceLoaded(state.selectedPCode, state.selectedCCode);
  } else if (tabId === "search") {
    await ensureSearchReady();
    runGlobalSearch();
  } else if (tabId === "comments") {
    await ensureCommentsLoaded();
    runCmtFilter();
  }
}

async function jumpToExplorer(pCode, cCode = null) {
  state.selectedPCode = String(pCode).padStart(2, "0");
  state.selectedCCode = cCode ? String(cCode).padStart(5, "0") : null;
  await switchTab("explorer");
}

async function jumpToMap(pCode, cCode = null) {
  await switchTab("map");
  if (state.gisCtrl) {
    await state.gisCtrl.selectProvince(pCode, true, cCode);
  }
}

// =========================================================================
// MODAL (AUDIT COMMENTS)
// =========================================================================
async function openCommentModal(title, cmtIds) {
  await ensureCommentsLoaded();
  const list = cmtIds.map((id) => state.commentsData[id]).filter(Boolean);
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = list.length
    ? list
        .map(
          (c) => `
      <div class="cmt-card">
        <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:5px;font-size:11.5px;color:var(--color-muted-foreground);">
          <span><strong>${esc(c.sheet)}</strong> • Ô <span class="code-pill">${esc(c.ref)}</span></span>
          <span>${esc(c.cName || c.pName)}</span>
        </div>
        <div>${linkifyText(c.text)}</div>
      </div>`
        )
        .join("")
    : '<div class="empty-state">Không có nội dung ghi chú.</div>';
  $("#cmtModal").classList.add("open");
}

function closeCommentModal() {
  $("#cmtModal").classList.remove("open");
}

// =========================================================================
// TAB 1: OVERVIEW
// =========================================================================
function renderKPIs() {
  const m = state.meta;
  const pct = ((m.totalHamlets / m.totalHamletsDeclared) * 100).toFixed(2).replace(".", ",");
  const cards = [
    {
      label: "Đơn vị cấp Tỉnh",
      val: fmt(m.totalProvinces),
      sub: "25 Tỉnh • 9 TP trực thuộc TW",
      badge: "NQ 202/2025",
    },
    {
      label: "Đơn vị cấp Xã",
      val: fmt(m.totalCommunes),
      sub: `Khớp 100% sapnhap.bando.com.vn`,
      badge: "QĐ 19/2025",
    },
    {
      label: "Thôn / TDP / Ấp",
      val: fmt(m.totalHamlets),
      sub: `Đạt ${pct}% / ${fmt(m.totalHamletsDeclared)} công bố`,
      badge: "Tầng 3",
    },
    {
      label: "Tổng diện tích",
      val: `${fmtDec(m.totalAreaKm2, 0)} km²`,
      sub: `Bình quân ${fmtDec(m.totalAreaKm2 / m.totalProvinces, 0)} km²/tỉnh`,
      badge: "GIS",
    },
    {
      label: "Tổng dân số 2025",
      val: fmt(m.totalPopulation2025),
      sub: `Mật độ TB: ${fmtDec(m.avgDensity, 1)} người/km²`,
      badge: "2025",
    },
    {
      label: "Nhật ký rà soát",
      val: fmt(m.totalComments),
      sub: `Đã chuẩn hóa NFC & ${m.fixedLeadingZeroCodes} mã Sơn La`,
      badge: "Audit",
    },
  ];

  $("#kpiGrid").innerHTML = cards
    .map(
      (c) => `
    <div class="kpi-card">
      <div class="kpi-label"><span>${esc(c.label)}</span><span class="badge badge-teal">${esc(c.badge)}</span></div>
      <div class="kpi-value">${esc(c.val)}</div>
      <div class="kpi-sub">${esc(c.sub)}</div>
    </div>`
    )
    .join("");
}

function renderCharts() {
  const metric = $("#ovChartMetric").value;
  const sorted = [...state.provinces]
    .sort((a, b) => (b[metric] || 0) - (a[metric] || 0))
    .slice(0, 12);
  const maxVal = Math.max(...sorted.map((p) => p[metric] || 0), 1);

  $("#chartTopProvinces").innerHTML = sorted
    .map((p) => {
      const val = p[metric] || 0;
      const pct = Math.max(4, Math.round((val / maxVal) * 100));
      const valTxt =
        metric === "areaKm2"
          ? fmtDec(val, 0)
          : metric === "density"
          ? fmtDec(val, 0)
          : fmt(val);
      return `
      <div class="bar-row">
        <button class="bar-label" data-jump-prov="${esc(p.code)}" title="Mở ${esc(p.name)}">${esc(p.name.replace(/^(Thành phố |Tỉnh )/i, ""))}</button>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%;"></div></div>
        <div class="bar-val">${valTxt}</div>
      </div>`;
    })
    .join("");

  $$("#chartTopProvinces [data-jump-prov]").forEach((btn) => {
    btn.addEventListener("click", () => jumpToExplorer(btn.dataset.jumpProv));
  });

  // Hamlet types distribution
  const entries = Object.entries(state.meta.hamletTypeCounts || {});
  const maxH = entries.length ? entries[0][1] : 1;
  $("#chartHamletTypes").innerHTML = entries
    .map(([k, v]) => {
      const pct = Math.max(3, Math.round((v / maxH) * 100));
      const share = ((v / state.meta.totalHamlets) * 100).toFixed(1);
      return `
      <div class="bar-row">
        <div class="bar-label" style="cursor:default;">${esc(k)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:var(--color-secondary);"></div></div>
        <div class="bar-val">${fmt(v)} (${share}%)</div>
      </div>`;
    })
    .join("");
}

function renderOverviewTable() {
  const q = stripVN($("#ovSearch").value.trim());
  const lvl = $("#ovLevelFilter").value;
  let rows = state.provinces.filter((p) => {
    if (lvl && p.level !== lvl) return false;
    if (!q) return true;
    return (
      p.code.includes(q) ||
      stripVN(p.name).includes(q) ||
      stripVN(p.mergedFrom).includes(q) ||
      stripVN(p.hqAddress).includes(q)
    );
  });

  const k = state.ovSortKey;
  const dir = state.ovSortDir;
  rows.sort((a, b) => {
    const va = a[k] ?? "";
    const vb = b[k] ?? "";
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
    return String(va).localeCompare(String(vb), "vi") * dir;
  });

  $("#ovTbody").innerHTML = rows
    .map(
      (p) => `
    <tr>
      <td><span class="code-pill">${esc(p.code)}</span></td>
      <td>
        <button class="bar-label" data-ov-exp="${esc(p.code)}" style="font-size:13px;color:var(--color-primary);">${esc(p.name)}</button>
        <div style="font-size:11px;color:var(--color-muted-foreground);margin-top:2px;">${esc(p.level)}</div>
      </td>
      <td style="max-width:250px;font-size:12px;">${esc(p.mergedFrom || "—")}</td>
      <td class="num">${fmtDec(p.areaKm2, 2)}</td>
      <td class="num">${fmt(p.population2025)}</td>
      <td class="num">${fmtDec(p.density, 1)}</td>
      <td class="num"><strong>${fmt(p.communeCount)}</strong><div style="font-size:10.5px;color:var(--color-muted-foreground);">${p.wardCount}P / ${p.ruralCommuneCount}X${p.specialZoneCount ? ` / ${p.specialZoneCount}ĐK` : ""}</div></td>
      <td class="num"><strong>${fmt(p.hamletEntered)}</strong></td>
      <td style="white-space:nowrap;">
        <button class="btn btn-sm" data-ov-map="${esc(p.code)}" title="Xem trên bản đồ GIS">${SVG.mapPin} Bản đồ</button>
        <a class="btn btn-sm" href="${esc(p.bandoTableUrl)}" target="_blank" rel="noopener noreferrer" title="Đối chiếu trên sapnhap.bando.com.vn">${SVG.external}</a>
      </td>
    </tr>`
    )
    .join("");

  const sumArea = rows.reduce((s, p) => s + (p.areaKm2 || 0), 0);
  const sumPop = rows.reduce((s, p) => s + (p.population2025 || 0), 0);
  const sumC = rows.reduce((s, p) => s + p.communeCount, 0);
  const sumH = rows.reduce((s, p) => s + p.hamletEntered, 0);
  $("#ovTfoot").innerHTML = `
    <tr>
      <td colspan="3">Tổng cộng (${rows.length} tỉnh/TP)</td>
      <td class="num">${fmtDec(sumArea, 2)}</td>
      <td class="num">${fmt(sumPop)}</td>
      <td class="num">${sumArea > 0 ? fmtDec(sumPop / sumArea, 1) : "—"}</td>
      <td class="num">${fmt(sumC)}</td>
      <td class="num">${fmt(sumH)}</td>
      <td></td>
    </tr>`;

  $$("#ovTbody [data-ov-exp]").forEach((b) =>
    b.addEventListener("click", () => jumpToExplorer(b.dataset.ovExp))
  );
  $$("#ovTbody [data-ov-map]").forEach((b) =>
    b.addEventListener("click", () => jumpToMap(b.dataset.ovMap))
  );
}

function renderNationalRefs() {
  const refs = state.meta.nationalRefs || [];
  $("#nationalRefsBody").innerHTML =
    `<div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;">` +
    `<div><strong>Cổng bản đồ sáp nhập chính thức:</strong> <a href="https://sapnhap.bando.com.vn/" target="_blank" rel="noopener noreferrer">https://sapnhap.bando.com.vn/</a> (NXB Tài nguyên - Môi trường và Bản đồ Việt Nam — ${esc(state.meta.legalBasis)})</div>` +
    refs
      .map((r) => `<div><strong>${esc(r.title || "Nguồn tham chiếu")}:</strong> ${linkifyText(r.text || r.url || "")}</div>`)
      .join("") +
    `</div>`;
}

// =========================================================================
// TAB 2: 34 PROVINCES EXPLORER (LAZY-LOADED PER PROVINCE)
// =========================================================================
function renderProvList() {
  const q = stripVN($("#provFilterInput").value.trim());
  const list = state.provinces.filter(
    (p) => !q || p.code.includes(q) || stripVN(p.name).includes(q) || stripVN(p.mergedFrom).includes(q)
  );
  $("#provListCount").textContent = fmt(list.length);

  $("#provList").innerHTML =
    list
      .map(
        (p) => `
      <button class="list-item ${p.code === state.selectedPCode ? "active" : ""}" data-pcode="${esc(p.code)}">
        <div class="list-item-top">
          <span class="list-item-title">${esc(p.name)}</span>
          <span class="badge badge-teal">${fmt(p.communeCount)}</span>
        </div>
        <div class="list-item-sub">
          <span class="code-pill">${esc(p.code)}</span>
          <span>${fmt(p.hamletEntered)} thôn/TDP</span>
          <span>• ${fmtDec(p.areaKm2, 0)} km²</span>
        </div>
      </button>`
      )
      .join("") || '<div class="empty-state">Không tìm thấy tỉnh/TP phù hợp.</div>';

  $$("#provList [data-pcode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.selectedPCode = btn.dataset.pcode;
      state.selectedCCode = null;
      $("#communeFilterInput").value = "";
      $("#hamletFilterInput").value = "";
      await ensureExplorerProvinceLoaded(state.selectedPCode, null);
    });
  });
}

async function ensureExplorerProvinceLoaded(pCode, cCode) {
  renderProvList();
  $("#sheetSelect").value = pCode;
  $("#communeList").innerHTML = '<div class="empty-state">Đang tải dữ liệu tỉnh...</div>';

  const detail = await getProvinceDetail(pCode);
  state.activeProvDetail = detail;
  if (!cCode || !detail.communes.some((c) => c.code === cCode)) {
    state.selectedCCode = detail.communes[0]?.code || null;
  } else {
    state.selectedCCode = cCode;
  }

  $("#expActiveProvinceSummary").textContent =
    `${detail.name} • ${fmt(detail.communeCount)} cấp xã • ${fmt(detail.hamletEntered)} thôn/TDP • ${fmtDec(detail.areaKm2, 2)} km² • ${fmt(detail.population2025)} dân`;

  renderCommuneList();
  renderHamletDetail();
  if (state.explorerMode === "sheet") renderFlatSheet();
}

function renderCommuneList() {
  const p = state.activeProvDetail;
  if (!p) return;
  const rawQ = $("#communeFilterInput").value.trim();
  const q = normalizePlaceQuery(rawQ);
  const t = $("#communeTypeFilter").value;
  let filtered = p.communes.filter((c) => !t || c.type === t);
  if (q.tokens.length) {
    filtered = filtered
      .map((c) => {
        const pLower = c.name.toLowerCase();
        const pNorm = stripVN(pLower);
        const mfLower = (c.mergedFrom || "").toLowerCase();
        const mfNorm = stripVN(mfLower);
        const item = {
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
        return { c, s: scorePlaceMatch(q, item) };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name, "vi"))
      .map((x) => x.c);
  }

  $("#communeColTitle").textContent = p.name;
  $("#communeListCount").textContent = fmt(filtered.length);

  $("#communeList").innerHTML =
    filtered
      .map((c) => {
        const badgeCls =
          c.type === "Phường" ? "badge-purple" : c.type === "Đặc khu" ? "badge-red" : "badge-green";
        return `
        <button class="list-item ${c.code === state.selectedCCode ? "active" : ""}" data-ccode="${esc(c.code)}">
          <div class="list-item-top">
            <span class="list-item-title">${esc(c.name)}</span>
            <span class="badge ${badgeCls}">${fmt(c.hamletCount)}</span>
          </div>
          <div class="list-item-sub">
            <span class="code-pill">${esc(c.code)}</span>
            ${c.urls.length ? `<span class="badge badge-blue">${SVG.link} ${c.urls.length}</span>` : ""}
            ${c.totalCmtCount ? `<span class="badge badge-amber">${SVG.note} ${c.totalCmtCount}</span>` : ""}
          </div>
          ${c.mergedFrom ? `<div class="merged-preview">Từ: ${esc(c.mergedFrom)}</div>` : ""}
        </button>`;
      })
      .join("") || '<div class="empty-state">Không tìm thấy đơn vị cấp xã (hỗ trợ tìm cả tên cũ).</div>';

  $$("#communeList [data-ccode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedCCode = btn.dataset.ccode;
      $("#hamletFilterInput").value = "";
      renderCommuneList();
      renderHamletDetail();
    });
  });
}

function renderHamletDetail() {
  const p = state.activeProvDetail;
  const c = p?.communes.find((x) => x.code === state.selectedCCode);
  if (!c) {
    $("#communeDetailBanner").innerHTML = '<div class="empty-state">Chọn một đơn vị cấp xã để xem chi tiết.</div>';
    $("#hamletTbody").innerHTML = "";
    return;
  }

  const cCmtBtn = c.cmtIds.length
    ? `<button class="cmt-btn" id="openCommuneCmtBtn">${SVG.note}<span>Xem ${c.cmtIds.length} ghi chú cấp xã</span></button>`
    : "";

  $("#communeDetailBanner").innerHTML = `
    <div class="detail-title">
      <span class="code-pill">${esc(c.code)}</span>
      <span>${esc(c.name)}</span>
      <span class="badge badge-teal">${fmt(c.hamlets.length)} thôn/TDP</span>
      ${cCmtBtn}
      <button class="btn btn-sm" id="expJumpMapBtn">${SVG.mapPin} Xem ranh giới xã trên bản đồ</button>
      <a class="btn btn-sm" href="${esc(p.bandoTableUrl)}" target="_blank" rel="noopener noreferrer">${SVG.external} sapnhap.bando.com.vn</a>
    </div>
    ${
      c.mergedFrom
        ? `<div class="merger-box"><strong>${SVG.merge} Sáp nhập từ (ĐVHC cũ):</strong> ${esc(c.mergedFrom)}</div>`
        : ""
    }
    <div style="font-size:12px;color:var(--color-muted-foreground);display:flex;flex-wrap:wrap;gap:10px;">
      <span>Thuộc: <strong>${esc(p.name)}</strong> (${esc(p.sheet)})</span>
      ${p.hqAddress ? `<span>• Trụ sở tỉnh: ${esc(p.hqAddress)}</span>` : ""}
    </div>
    ${c.urls.length || c.notes.length ? `<div>${renderColE(c.urls, c.notes)}</div>` : ""}
  `;

  $("#expJumpMapBtn").addEventListener("click", () => jumpToMap(p.code, c.code));
  if (c.cmtIds.length) {
    $("#openCommuneCmtBtn").addEventListener("click", () => {
      openCommentModal(`Ghi chú rà soát — ${c.name} (${p.name})`, c.cmtIds);
    });
  }

  const rawQ = $("#hamletFilterInput").value.trim();
  const q = stripVN(rawQ);
  const hamlets = c.hamlets.filter((h) => !q || stripVN(h.name).includes(q) || stripVN(h.rawColE).includes(q));

  $("#hamletTbody").innerHTML =
    hamlets
      .map(
        (h) => `
      <tr>
        <td class="num">${esc(h.stt)}</td>
        <td><strong>${q ? highlightMatch(h.name, rawQ) : esc(h.name)}</strong></td>
        <td>${renderColE(h.urls, h.notes)}</td>
        <td>${
          h.cmtIds.length
            ? `<button class="cmt-btn" data-h-cmts="${h.cmtIds.join(",")}" data-h-title="${esc(h.name)} — ${esc(c.name)}">${SVG.note}<span>${h.cmtIds.length} ghi chú</span></button>`
            : '<span style="color:var(--color-muted-foreground);">—</span>'
        }</td>
      </tr>`
      )
      .join("") || '<tr><td colspan="4" class="empty-state">Không có đơn vị nào khớp bộ lọc.</td></tr>';

  $$("#hamletTbody [data-h-cmts]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ids = btn.dataset.hCmts.split(",").map(Number);
      openCommentModal(`Ghi chú rà soát — ${btn.dataset.hTitle}`, ids);
    });
  });
}

function renderFlatSheet() {
  const p = state.activeProvDetail;
  if (!p) return;
  const allRows = [
    {
      row: 1,
      isHeader: true,
      A: p.communeCount,
      B: "Tổng cộng",
      C: p.hamletEntered,
      D: "",
      merged: p.mergedFrom,
      urls: [],
      notes: [],
      cmtIds: [],
      norm: "tong cong",
    },
  ];
  for (const c of p.communes) {
    allRows.push({
      row: c.row,
      isCommune: true,
      A: c.code,
      B: c.name,
      C: c.hamletCount,
      D: "",
      merged: c.mergedFrom,
      urls: c.urls,
      notes: c.notes,
      cmtIds: c.cmtIds,
      title: `${c.name} (${p.name})`,
      norm: stripVN(`${c.code} ${c.name} ${c.mergedFrom}`),
    });
    for (const h of c.hamlets) {
      allRows.push({
        row: h.row,
        isCommune: false,
        A: "",
        B: "",
        C: h.stt,
        D: h.name,
        merged: "",
        urls: h.urls,
        notes: h.notes,
        cmtIds: h.cmtIds,
        title: `${h.name} — ${c.name}`,
        norm: stripVN(`${h.name} ${c.name} ${c.code}`),
      });
    }
  }

  const q = stripVN($("#sheetFilterInput").value.trim());
  const rows = q ? allRows.filter((r) => r.norm.includes(q)) : allRows;
  const pageSize = 150;
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  if (state.sheetPage > totalPages) state.sheetPage = totalPages;
  const slice = rows.slice((state.sheetPage - 1) * pageSize, state.sheetPage * pageSize);

  $("#sheetMetaInfo").textContent = `${p.sheet} • ${fmt(rows.length)} dòng`;
  $("#sheetTbody").innerHTML = slice
    .map((r) => {
      const style = r.isHeader
        ? 'style="background:var(--color-primary-soft);font-weight:700;"'
        : r.isCommune
        ? 'style="background:var(--color-muted-soft);font-weight:600;"'
        : "";
      return `<tr ${style}>
        <td class="num">${r.row}</td>
        <td>${r.A ? `<span class="code-pill">${esc(r.A)}</span>` : ""}</td>
        <td>${esc(r.B)}</td>
        <td class="num">${esc(r.C)}</td>
        <td>${esc(r.D || r.merged)}</td>
        <td>${renderColE(r.urls, r.notes)}</td>
        <td>${
          r.cmtIds.length
            ? `<button class="cmt-btn" data-s-cmts="${r.cmtIds.join(",")}" data-s-title="${esc(r.title || p.name)}">${SVG.note}<span>${r.cmtIds.length}</span></button>`
            : ""
        }</td>
      </tr>`;
    })
    .join("");

  $$("#sheetTbody [data-s-cmts]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openCommentModal(`Ghi chú rà soát — ${btn.dataset.sTitle}`, btn.dataset.sCmts.split(",").map(Number));
    });
  });

  renderPager($("#sheetPager"), state.sheetPage, totalPages, rows.length, pageSize, (np) => {
    state.sheetPage = np;
    renderFlatSheet();
  });
}

// =========================================================================
// TAB 3: GLOBAL SEARCH (2-WAY NEW ↔ OLD MERGED NAMES + 48,030 HAMLETS)
// =========================================================================
async function ensureSearchReady() {
  if (!state.searchReady) {
    $("#gsResultCount").textContent = "Đang nạp chỉ mục 3.321 cấp xã...";
    const cIdx = await getCommunesIndex();
    state.communesNorm = cIdx.map((c) => {
      const pLower = c.cn.toLowerCase();
      const pNorm = stripVN(pLower);
      const provNorm = stripVN(c.pn);
      const mfLower = (c.mf || "").toLowerCase();
      const mfNorm = stripVN(mfLower);
      return {
        ...c,
        _code: c.cc,
        _primaryLower: pLower,
        _primaryNorm: pNorm,
        _primaryCore: stripAdminPrefix(pNorm),
        _mfLower: mfLower,
        _mfNorm: mfNorm,
        _mfParts: splitMergedParts(c.mf),
        _combinedNorm: `${c.pc} ${provNorm} ${c.cc} ${pNorm} ${mfNorm}`,
        _kindWeight: 120,
      };
    });
    state.searchReady = true;
  }
}

async function ensureHamletsLoaded() {
  if (!state.hamletsLoaded) {
    $("#gsResultCount").textContent = "Đang nạp chỉ mục 48.030 thôn/TDP...";
    const raw = await getHamletsIndex();
    const cMap = new Map(state.communesNorm.map((c) => [c.cc, c]));
    state.hamletsNorm = raw.map(([pc, cc, hn, ht, hasE, cmCnt]) => {
      const c = cMap.get(cc);
      const pn = c?.pn || state.provByCode.get(pc)?.name || "";
      const cn = c?.cn || "";
      const ct = c?.ct || "";
      const hLower = hn.toLowerCase();
      const hNorm = stripVN(hLower);
      return {
        kind: "hamlet",
        pc,
        pn,
        cc,
        cn,
        ct,
        hn,
        ht,
        mf: c?.mf || "",
        e: hasE,
        cm: cmCnt,
        _code: cc,
        _primaryLower: hLower,
        _primaryNorm: hNorm,
        _primaryCore: stripAdminPrefix(hNorm),
        _mfLower: "",
        _mfNorm: "",
        _mfParts: [],
        _combinedNorm: `${pc} ${stripVN(pn)} ${cc} ${stripVN(cn)} ${hNorm}`,
        _kindWeight: 0,
      };
    });
    state.hamletsLoaded = true;
  }
}

async function runGlobalSearch() {
  await ensureSearchReady();
  const scope = $("#gsScope").value;
  if (scope === "all" || scope === "hamlet") {
    await ensureHamletsLoaded();
  }

  const rawQ = $("#gsQuery").value.trim();
  const q = normalizePlaceQuery(rawQ);
  const pCode = $("#gsProvince").value;
  const cType = $("#gsCommuneType").value;
  const hType = $("#gsHamletType").value;
  const onlyCmt = $("#gsOnlyComments").checked;
  const onlyE = $("#gsOnlyColE").checked;

  const scored = [];
  if (scope === "all" || scope === "commune" || scope === "old_name") {
    for (const c of state.communesNorm) {
      if (pCode && c.pc !== pCode) continue;
      if (cType && c.ct !== cType) continue;
      if (onlyCmt && !c.cm) continue;
      if (onlyE && !c.e) continue;
      if (scope === "old_name") {
        if (!c.mf) continue;
        if (q.tokens.length) {
          let ok = true;
          for (const t of q.tokens) if (!c._mfNorm.includes(t)) { ok = false; break; }
          if (!ok) continue;
        }
      }
      const s = q.tokens.length ? scorePlaceMatch(q, c) : 1;
      if (s > 0) scored.push({ item: { kind: "commune", ...c, hn: "", ht: "" }, score: s });
    }
  }

  if (scope === "all" || scope === "hamlet") {
    for (const h of state.hamletsNorm) {
      if (pCode && h.pc !== pCode) continue;
      if (cType && h.ct !== cType) continue;
      if (hType && h.ht !== hType) continue;
      if (onlyCmt && !h.cm) continue;
      if (onlyE && !h.e) continue;
      const s = q.tokens.length ? scorePlaceMatch(q, h) : 1;
      if (s > 0) scored.push({ item: h, score: s });
    }
  }

  if (q.tokens.length) {
    scored.sort((a, b) => b.score - a.score || a.item.cc.localeCompare(b.item.cc));
  }

  state.gsFiltered = scored.map((x) => x.item);
  $("#gsResultCount").textContent = `Tìm thấy ${fmt(state.gsFiltered.length)} kết quả${q.tokens.length ? " (xếp theo độ chính xác)" : ""}`;
  renderGlobalSearchPage(rawQ);
}

function renderGlobalSearchPage(rawQ = $("#gsQuery").value.trim()) {
  const pageSize = 80;
  const totalPages = Math.max(1, Math.ceil(state.gsFiltered.length / pageSize));
  if (state.gsPage > totalPages) state.gsPage = totalPages;
  const slice = state.gsFiltered.slice((state.gsPage - 1) * pageSize, state.gsPage * pageSize);

  $("#gsTbody").innerHTML =
    slice
      .map((it) => {
        const kindBadge =
          it.kind === "commune"
            ? '<span class="badge badge-teal">Cấp xã</span>'
            : '<span class="badge badge-gray">Thôn/TDP</span>';
        return `<tr>
          <td>${kindBadge}</td>
          <td><span class="code-pill">${esc(it.pc)}</span> ${esc(it.pn)}</td>
          <td><span class="code-pill">${esc(it.cc)}</span> <strong>${rawQ ? highlightMatch(it.cn, rawQ) : esc(it.cn)}</strong></td>
          <td style="max-width:290px;font-size:12px;">${it.mf ? (rawQ ? highlightMatch(it.mf, rawQ) : esc(it.mf)) : '<span style="color:var(--color-muted-foreground);">—</span>'}</td>
          <td>${it.hn ? `<strong>${rawQ ? highlightMatch(it.hn, rawQ) : esc(it.hn)}</strong>` : `<span class="badge badge-blue">${fmt(it.hc)} thôn</span>`}</td>
          <td style="white-space:nowrap;">
            <button class="btn btn-sm" data-gs-map="${esc(it.pc)}|${esc(it.cc)}" title="Xem ranh giới xã trên bản đồ GIS">${SVG.mapPin}</button>
            <button class="btn btn-sm" data-gs-open="${esc(it.pc)}|${esc(it.cc)}">Mở ${SVG.arrowRight}</button>
          </td>
        </tr>`;
      })
      .join("") || '<tr><td colspan="6" class="empty-state">Không tìm thấy kết quả phù hợp.</td></tr>';

  $$("#gsTbody [data-gs-map]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [pc, cc] = btn.dataset.gsMap.split("|");
      jumpToMap(pc, cc);
    });
  });
  $$("#gsTbody [data-gs-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [pc, cc] = btn.dataset.gsOpen.split("|");
      jumpToExplorer(pc, cc);
    });
  });

  renderPager($("#gsPager"), state.gsPage, totalPages, state.gsFiltered.length, pageSize, (np) => {
    state.gsPage = np;
    renderGlobalSearchPage();
  });
}

// =========================================================================
// TAB 4: CELL COMMENTS AUDIT LOG (LAZY-LOADED)
// =========================================================================
async function ensureCommentsLoaded() {
  if (!state.commentsLoaded) {
    const data = await getComments();
    state.commentsData = data.map((c) => ({
      ...c,
      _norm: stripVN(`${c.sheet} ${c.ref} ${c.pName} ${c.cName} ${c.hName} ${c.text}`),
    }));
    state.commentsLoaded = true;
  }
}

function runCmtFilter() {
  const rawQ = $("#cmtQuery").value.trim();
  const terms = stripVN(rawQ).split(/\s+/).filter(Boolean);
  const pCode = $("#cmtProvince").value;
  const scope = $("#cmtScope").value;

  state.cmtFiltered = state.commentsData.filter((c) => {
    if (pCode && c.pCode !== pCode) return false;
    if (scope && c.scope !== scope) return false;
    for (const t of terms) if (!c._norm.includes(t)) return false;
    return true;
  });

  $("#cmtCountLabel").textContent = `${fmt(state.cmtFiltered.length)} / ${fmt(state.commentsData.length)} ghi chú`;
  renderCmtPage();
}

function renderCmtPage() {
  const pageSize = 80;
  const totalPages = Math.max(1, Math.ceil(state.cmtFiltered.length / pageSize));
  if (state.cmtPage > totalPages) state.cmtPage = totalPages;
  const slice = state.cmtFiltered.slice((state.cmtPage - 1) * pageSize, state.cmtPage * pageSize);

  $("#cmtTbody").innerHTML =
    slice
      .map(
        (c) => `
      <tr>
        <td><div style="font-weight:700;">${esc(c.sheet)}</div><span class="code-pill">${esc(c.ref)}</span></td>
        <td><span class="code-pill">${esc(c.pCode)}</span> ${esc(c.pName)}</td>
        <td>
          ${c.cName ? `<div><strong>${esc(c.cName)}</strong> <span style="font-size:11px;color:var(--color-muted-foreground);">(${esc(c.cCode)})</span></div>` : ""}
          ${c.hName ? `<div style="color:var(--color-primary);font-weight:600;margin-top:2px;">${esc(c.hName)}</div>` : ""}
          ${!c.cName && !c.hName ? '<span class="badge badge-gray">Cấp tỉnh / Tổng hợp</span>' : ""}
        </td>
        <td style="white-space:pre-wrap;word-break:break-word;font-size:12.5px;">${linkifyText(c.text)}</td>
      </tr>`
      )
      .join("") || '<tr><td colspan="4" class="empty-state">Không có ghi chú nào khớp bộ lọc.</td></tr>';

  renderPager($("#cmtPager"), state.cmtPage, totalPages, state.cmtFiltered.length, pageSize, (np) => {
    state.cmtPage = np;
    renderCmtPage();
  });
}

// =========================================================================
// SHARED PAGER
// =========================================================================
function renderPager(container, page, totalPages, totalItems, pageSize, onPage) {
  const from = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(totalItems, page * pageSize);
  container.innerHTML = `
    <div>Hiển thị <strong>${fmt(from)}–${fmt(to)}</strong> / <strong>${fmt(totalItems)}</strong> mục</div>
    <div class="pager-btns">
      <button class="btn btn-sm" data-pg="1" ${page <= 1 ? "disabled" : ""}>Đầu</button>
      <button class="btn btn-sm" data-pg="${page - 1}" ${page <= 1 ? "disabled" : ""}>Trước</button>
      <span style="font-family:var(--font-mono);">Trang <strong>${page}</strong> / ${totalPages}</span>
      <button class="btn btn-sm" data-pg="${page + 1}" ${page >= totalPages ? "disabled" : ""}>Sau</button>
      <button class="btn btn-sm" data-pg="${totalPages}" ${page >= totalPages ? "disabled" : ""}>Cuối</button>
    </div>`;
  container.querySelectorAll("[data-pg]").forEach((b) => {
    b.addEventListener("click", () => {
      const target = Number(b.dataset.pg);
      if (target >= 1 && target <= totalPages && target !== page) onPage(target);
    });
  });
}

// =========================================================================
// EVENT BINDINGS & BOOTSTRAP
// =========================================================================
function bindEvents() {
  // Navigation
  $$(".nav-btn[data-tab]").forEach((btn) =>
    btn.addEventListener("click", () => switchTab(btn.dataset.tab))
  );
  $("#mobileMenuBtn").addEventListener("click", () => {
    $("#sidebar").classList.toggle("open");
    $("#sidebarBackdrop").classList.toggle("open");
  });
  $("#sidebarBackdrop").addEventListener("click", closeMobileSidebar);

  // Quick Global Search (Ctrl+K)
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      $("#quickGlobalSearch").focus();
    } else if (e.key === "Escape") {
      closeCommentModal();
      closeMobileSidebar();
    }
  });
  $("#quickGlobalSearch").addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      const val = e.target.value.trim();
      $("#gsQuery").value = val;
      $("#gsScope").value = "commune";
      state.gsPage = 1;
      await switchTab("search");
    }
  });

  // Overview
  $("#ovChartMetric").addEventListener("change", renderCharts);
  $("#ovSearch").addEventListener("input", renderOverviewTable);
  $("#ovLevelFilter").addEventListener("change", renderOverviewTable);
  $$("#ovTable th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const k = th.dataset.sort;
      if (state.ovSortKey === k) state.ovSortDir *= -1;
      else {
        state.ovSortKey = k;
        state.ovSortDir = k === "code" || k === "name" ? 1 : -1;
      }
      renderOverviewTable();
    });
  });
  $("#ovExportCsv").addEventListener("click", () => {
    const headers = [
      "Mã", "Tên Tỉnh/TP", "Cấp", "Sáp nhập từ", "Diện tích (km2)", "Dân số 2025",
      "Mật độ (người/km2)", "Số cấp xã", "Số Thôn/TDP", "Trung tâm hành chính", "Địa chỉ", "Điện thoại"
    ];
    const rows = state.provinces.map((p) => [
      p.code, p.name, p.level, p.mergedFrom, p.areaKm2, p.population2025,
      p.density, p.communeCount, p.hamletEntered, p.hqName, p.hqAddress, p.hqPhone
    ]);
    downloadFile("tong-hop-34-tinh-tp-2025.csv", toCsv(headers, rows), "text/csv;charset=utf-8");
  });

  // Explorer
  $("#modeTreeBtn").addEventListener("click", () => {
    state.explorerMode = "tree";
    $("#modeTreeBtn").classList.add("active");
    $("#modeSheetBtn").classList.remove("active");
    $("#explorerTreeView").style.display = "";
    $("#explorerSheetView").style.display = "none";
  });
  $("#modeSheetBtn").addEventListener("click", () => {
    state.explorerMode = "sheet";
    $("#modeSheetBtn").classList.add("active");
    $("#modeTreeBtn").classList.remove("active");
    $("#explorerTreeView").style.display = "none";
    $("#explorerSheetView").style.display = "";
    renderFlatSheet();
  });
  $("#provFilterInput").addEventListener("input", renderProvList);
  $("#communeFilterInput").addEventListener("input", renderCommuneList);
  $("#communeTypeFilter").addEventListener("change", renderCommuneList);
  $("#hamletFilterInput").addEventListener("input", renderHamletDetail);
  $("#sheetSelect").addEventListener("change", async () => {
    state.selectedPCode = $("#sheetSelect").value;
    state.selectedCCode = null;
    state.sheetPage = 1;
    await ensureExplorerProvinceLoaded(state.selectedPCode, null);
  });
  $("#sheetFilterInput").addEventListener("input", () => {
    state.sheetPage = 1;
    renderFlatSheet();
  });
  $("#expExportProvinceCsv").addEventListener("click", () => {
    const p = state.activeProvDetail;
    if (!p) return;
    const headers = ["Mã Tỉnh", "Tên Tỉnh/TP", "Mã Xã", "Tên Xã/Phường/Đặc khu", "Sáp nhập từ", "STT", "Tên Thôn/TDP", "Nguồn/Ghi chú (Cột E)"];
    const rows = [];
    for (const c of p.communes) {
      if (!c.hamlets.length) rows.push([p.code, p.name, c.code, c.name, c.mergedFrom, "", "", c.rawColE]);
      else for (const h of c.hamlets) rows.push([p.code, p.name, c.code, c.name, c.mergedFrom, h.stt, h.name, h.rawColE || c.rawColE]);
    }
    downloadFile(`${p.sheet}.csv`, toCsv(headers, rows), "text/csv;charset=utf-8");
  });
  $("#expExportProvinceJson").addEventListener("click", () => {
    const p = state.activeProvDetail;
    if (!p) return;
    downloadFile(`${p.sheet}.json`, JSON.stringify(p, null, 2), "application/json;charset=utf-8");
  });

  // Global Search
  let gsTimer = null;
  $("#gsQuery").addEventListener("input", () => {
    state.gsPage = 1;
    clearTimeout(gsTimer);
    gsTimer = setTimeout(runGlobalSearch, 140);
  });
  ["#gsProvince", "#gsScope", "#gsCommuneType", "#gsHamletType", "#gsOnlyComments", "#gsOnlyColE"].forEach((s) =>
    $(s).addEventListener("change", () => {
      state.gsPage = 1;
      runGlobalSearch();
    })
  );
  $("#gsResetBtn").addEventListener("click", () => {
    $("#gsQuery").value = "";
    $("#gsProvince").value = "";
    $("#gsScope").value = "commune";
    $("#gsCommuneType").value = "";
    $("#gsHamletType").value = "";
    $("#gsOnlyComments").checked = false;
    $("#gsOnlyColE").checked = false;
    state.gsPage = 1;
    runGlobalSearch();
  });
  $("#gsExportCsv").addEventListener("click", () => {
    const headers = ["Cấp", "Mã Tỉnh", "Tên Tỉnh/TP", "Mã Xã", "Tên Xã/Phường", "Sáp nhập từ", "Tên Thôn/TDP"];
    const rows = state.gsFiltered.map((it) => [
      it.kind === "commune" ? "Cấp xã" : "Thôn/TDP", it.pc, it.pn, it.cc, it.cn, it.mf, it.hn
    ]);
    downloadFile("ket-qua-tim-kiem-dvhc-2025.csv", toCsv(headers, rows), "text/csv;charset=utf-8");
  });

  // Comments
  let cmtTimer = null;
  $("#cmtQuery").addEventListener("input", () => {
    state.cmtPage = 1;
    clearTimeout(cmtTimer);
    cmtTimer = setTimeout(runCmtFilter, 140);
  });
  $("#cmtProvince").addEventListener("change", () => { state.cmtPage = 1; runCmtFilter(); });
  $("#cmtScope").addEventListener("change", () => { state.cmtPage = 1; runCmtFilter(); });
  $("#cmtExportCsv").addEventListener("click", () => {
    const headers = ["Trang tính", "Ô", "Mã Tỉnh", "Tên Tỉnh/TP", "Mã Xã", "Tên Xã/Phường", "Tên Thôn/TDP", "Phạm vi", "Nội dung"];
    const rows = state.cmtFiltered.map((c) => [c.sheet, c.ref, c.pCode, c.pName, c.cCode, c.cName, c.hName, c.scope, c.text]);
    downloadFile("nhat-ky-ra-soat-3812-ghi-chu.csv", toCsv(headers, rows), "text/csv;charset=utf-8");
  });

  // Modal
  $("#modalCloseBtn").addEventListener("click", closeCommentModal);
  $("#cmtModal").addEventListener("click", (e) => {
    if (e.target === $("#cmtModal")) closeCommentModal();
  });
}

async function bootstrap() {
  initTheme();
  try {
    const { meta, provinces } = await getCoreData();
    state.meta = meta;
    state.provinces = provinces;
    state.provByCode = new Map(provinces.map((p) => [p.code, p]));

    const provOptions =
      '<option value="">Tất cả 34 Tỉnh/TP</option>' +
      provinces.map((p) => `<option value="${esc(p.code)}">${esc(p.code)} — ${esc(p.name)}</option>`).join("");
    $("#gsProvince").innerHTML = provOptions;
    $("#cmtProvince").innerHTML = provOptions;
    $("#gisProvinceJump").innerHTML = provOptions;
    $("#sheetSelect").innerHTML = provinces
      .map((p) => `<option value="${esc(p.code)}">${esc(p.sheet)} (${fmt(p.communeCount)} xã • ${fmt(p.hamletEntered)} thôn)</option>`)
      .join("");

    state.gisCtrl = new GisMapController({
      provinces,
      onOpenExplorer: (pc, cc) => jumpToExplorer(pc, cc),
    });

    bindEvents();
    renderKPIs();
    renderCharts();
    renderOverviewTable();
    renderNationalRefs();
    $("#footerDate").textContent = meta.builtAt;
    $("#loader").style.display = "none";
  } catch (err) {
    $("#loader").innerHTML = `
      <div style="max-width:520px;background:var(--color-card);border:1px solid var(--color-border);border-radius:12px;padding:20px;text-align:left;">
        <h2 style="margin:0 0 8px;color:var(--color-destructive);font-size:16px;">Không thể nạp Static API JSON</h2>
        <p style="margin:0 0 10px;font-size:13px;">${esc(err.message)}</p>
        <p style="margin:0;font-size:12.5px;color:var(--color-muted-foreground);">
          Ứng dụng dạng Modular dùng <code>fetch()</code> nên cần chạy qua máy chủ cục bộ (ví dụ <code>python -m http.server 8080</code>) hoặc GitHub Pages thay vì mở trực tiếp qua <code>file://</code>.
        </p>
      </div>`;
  }
}

bootstrap();
