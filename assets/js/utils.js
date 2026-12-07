/* ==========================================================================
   UTILITIES, HIGH-PRECISION VIETNAMESE PLACE SEARCH ENGINE & SVG ICON KIT
   ========================================================================== */
export const $ = (sel, ctx = document) => ctx.querySelector(sel);
export const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

export const fmt = (n) => {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  return Number(n).toLocaleString("vi-VN");
};

export const fmtDec = (n, digits = 2) => {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  return Number(n).toLocaleString("vi-VN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
};

export const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function stripVN(str) {
  return String(str ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .toLowerCase();
}

const ADMIN_PREFIX_RE =
  /^(thanh pho|tinh|phuong|xa|dac khu|thi tran|to dan pho|tdp|thon|ap|khu pho|khu vuc|ban|xom|khom|buon|khoi|lang|to)\s+/i;

export function stripAdminPrefix(normStr) {
  return String(normStr || "").replace(ADMIN_PREFIX_RE, "").trim();
}

/**
 * Chuẩn hóa truy vấn địa danh tiếng Việt:
 * - Tự động tách dấu phẩy, gạch nối, gạch chéo (hỗ trợ "Nam Hồng, Ninh Bình", "Phước Mỹ - Đà Nẵng")
 * - Mở rộng viết tắt hành chính phổ biến (tp., p., x., tt., tdp, kp)
 * - Phân biệt người dùng gõ có dấu hay không dấu để ưu tiên khớp đúng dấu
 */
export function normalizePlaceQuery(rawInput) {
  const raw = String(rawInput ?? "").normalize("NFC").trim();
  if (!raw) {
    return { raw: "", lower: "", norm: "", cleanPhrase: "", tokens: [], hasDiacritics: false };
  }
  const expanded = raw
    .replace(/\b(tp\.?|t\.p\.?)\s*/gi, "thành phố ")
    .replace(/\b(p\.?)\s+(?=[a-zA-ZÀ-ỹ0-9])/gi, "phường ")
    .replace(/\b(x\.?)\s+(?=[a-zA-ZÀ-ỹ0-9])/gi, "xã ")
    .replace(/\b(tt\.?)\s+(?=[a-zA-ZÀ-ỹ0-9])/gi, "thị trấn ")
    .replace(/\btdp\.?\b/gi, "tổ dân phố")
    .replace(/\bkp\.?\b/gi, "khu phố");

  const lower = expanded.toLowerCase().replace(/[,;|/\\\-–—]+/g, " ").replace(/\s+/g, " ").trim();
  const norm = stripVN(lower).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const tokens = norm.split(" ").filter(Boolean);
  const hasDiacritics = lower !== norm;
  const cleanPhrase = stripAdminPrefix(norm);

  return { raw, lower, norm, cleanPhrase, tokens, hasDiacritics };
}

function hasWordBoundaryMatch(haystackNorm, needleNorm) {
  if (!needleNorm) return false;
  const padded = ` ${haystackNorm} `;
  return padded.includes(` ${needleNorm} `);
}

/**
 * Chấm điểm độ khớp địa danh đa tầng (Relevance Ranking):
 * Trả về 0 nếu không khớp đủ từ khóa; ngược lại trả về điểm > 0 (càng cao càng chính xác).
 */
export function scorePlaceMatch(q, item) {
  if (!q || !q.tokens.length) return 1;

  // Chuỗi tổng hợp để lọc bắt buộc khớp đủ mọi token
  const combinedNorm = item._combinedNorm;
  for (let i = 0; i < q.tokens.length; i++) {
    if (!combinedNorm.includes(q.tokens[i])) return 0;
  }

  let score = 50;
  const pNorm = item._primaryNorm || "";
  const pCore = item._primaryCore || "";
  const pLower = item._primaryLower || "";
  const code = item._code || "";
  const mfNorm = item._mfNorm || "";
  const mfLower = item._mfLower || "";
  const mfParts = item._mfParts || [];

  // 1. Khớp mã ĐVHC
  if (code && q.norm === code) score += 1500;
  else if (code && code.startsWith(q.norm) && /^\d+$/.test(q.norm)) score += 600;

  // 2. Khớp tên chính (Xã/Phường/Tỉnh/Thôn)
  if (pNorm === q.norm || (q.cleanPhrase && pCore === q.cleanPhrase)) {
    score += 1200;
    if (q.hasDiacritics && (pLower === q.lower || pLower.endsWith(` ${q.lower}`))) {
      score += 320;
    }
  } else if (
    pNorm.startsWith(q.norm) ||
    pCore.startsWith(q.norm) ||
    (q.cleanPhrase && pCore.startsWith(q.cleanPhrase))
  ) {
    score += 680;
    if (q.hasDiacritics && pLower.includes(q.lower)) score += 180;
  } else if (hasWordBoundaryMatch(pNorm, q.norm) || (q.cleanPhrase && hasWordBoundaryMatch(pCore, q.cleanPhrase))) {
    score += 460;
    if (q.hasDiacritics && pLower.includes(q.lower)) score += 140;
  } else if (pNorm.includes(q.norm)) {
    score += 240;
  }

  // 3. Khớp ĐVHC cũ trong trường "Sáp nhập từ" (so khớp từng đơn vị cũ tách bởi dấu phẩy)
  if (mfNorm) {
    let bestOld = 0;
    for (let i = 0; i < mfParts.length; i++) {
      const part = mfParts[i];
      if (part.norm === q.norm || (q.cleanPhrase && part.core === q.cleanPhrase)) {
        bestOld = Math.max(bestOld, 980 + (q.hasDiacritics && part.lower.includes(q.lower) ? 240 : 0));
      } else if (
        part.norm.startsWith(q.norm) ||
        part.core.startsWith(q.norm) ||
        (q.cleanPhrase && part.core.startsWith(q.cleanPhrase))
      ) {
        bestOld = Math.max(bestOld, 520 + (q.hasDiacritics && part.lower.includes(q.lower) ? 120 : 0));
      } else if (hasWordBoundaryMatch(part.norm, q.norm)) {
        bestOld = Math.max(bestOld, 340);
      }
    }
    if (!bestOld && mfNorm.includes(q.norm)) bestOld = 200;
    score += bestOld;
  }

  // 4. Điểm cộng khớp ranh giới từng từ (hữu ích cho truy vấn có dấu phẩy kiểu "An Hải, Đà Nẵng")
  let wordHits = 0;
  for (let i = 0; i < q.tokens.length; i++) {
    if (hasWordBoundaryMatch(combinedNorm, q.tokens[i])) wordHits++;
  }
  score += wordHits * 45;

  // 5. Trọng số cấp hành chính (khi điểm ngang nhau, ưu tiên Cấp Xã trước Thôn/TDP)
  if (item._kindWeight) score += item._kindWeight;

  // 6. Ưu tiên tên ngắn gọn hơn khi cùng mức khớp
  score -= Math.min(40, Math.floor(pNorm.length / 4));

  return score;
}

export function splitMergedParts(mergedFromStr) {
  if (!mergedFromStr) return [];
  return String(mergedFromStr)
    .split(/[,;]|\s+và\s+/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const lower = s.toLowerCase();
      const norm = stripVN(lower).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
      return { lower, norm, core: stripAdminPrefix(norm) };
    });
}

/**
 * Tô sáng đa từ khóa trên chuỗi tiếng Việt (hỗ trợ cả không dấu và truy vấn có dấu phẩy)
 */
export function highlightMatch(text, rawQuery) {
  const raw = String(text ?? "");
  const q = normalizePlaceQuery(rawQuery);
  if (!q.tokens.length) return esc(raw);

  // Xây dựng mảng ánh xạ chỉ số ký tự từ chuỗi bỏ dấu về chuỗi gốc
  const chars = Array.from(raw);
  let normStr = "";
  const mapIdx = [];
  for (let i = 0; i < chars.length; i++) {
    const chNorm = stripVN(chars[i]).replace(/[^a-z0-9\s]/g, " ");
    for (let k = 0; k < chNorm.length; k++) {
      normStr += chNorm[k];
      mapIdx.push(i);
    }
  }

  const mask = new Array(chars.length).fill(false);
  // Ưu tiên cụm đầy đủ trước, sau đó từng từ khóa dài >= 2 ký tự
  const needles = [q.norm, q.cleanPhrase, ...q.tokens].filter((t) => t && t.length >= 2);
  for (const needle of needles) {
    let pos = 0;
    while ((pos = normStr.indexOf(needle, pos)) !== -1) {
      for (let j = pos; j < pos + needle.length && j < mapIdx.length; j++) {
        mask[mapIdx[j]] = true;
      }
      pos += needle.length;
    }
  }

  let out = "";
  let inMark = false;
  for (let i = 0; i < chars.length; i++) {
    if (mask[i] && !inMark) {
      out += '<mark class="hl">';
      inMark = true;
    } else if (!mask[i] && inMark) {
      out += "</mark>";
      inMark = false;
    }
    out += esc(chars[i]);
  }
  if (inMark) out += "</mark>";
  return out;
}

export function linkifyText(text) {
  const escaped = esc(text);
  return escaped.replace(
    /(https?:\/\/[^\s<]+)/g,
    (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`
  );
}

export function renderColE(urls = [], notes = []) {
  const parts = [];
  for (const u of urls || []) {
    let label = u;
    try {
      const parsed = new URL(u);
      label = parsed.hostname.replace(/^www\./, "");
    } catch (_) {}
    parts.push(
      `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" class="badge badge-blue" title="${esc(u)}">${SVG.external} ${esc(label)}</a>`
    );
  }
  for (const n of notes || []) {
    if (n) parts.push(`<span class="badge badge-gray" style="white-space:normal;text-align:left;">${esc(n)}</span>`);
  }
  return parts.length
    ? `<div style="display:flex;flex-wrap:wrap;gap:4px;">${parts.join("")}</div>`
    : '<span style="color:var(--color-muted-foreground);">—</span>';
}

export function toCsv(headers, rows) {
  const cell = (v) => {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

export function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
}

export const SVG = {
  external: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  mapPin: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>',
  note: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
  link: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  arrowRight: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
  arrowLeft: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>',
  layers: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
  building: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="9" y1="22" x2="9" y2="18"/><line x1="15" y1="22" x2="15" y2="18"/><line x1="8" y1="6" x2="8.01" y2="6"/><line x1="16" y1="6" x2="16.01" y2="6"/><line x1="12" y1="6" x2="12.01" y2="6"/><line x1="8" y1="10" x2="8.01" y2="10"/><line x1="16" y1="10" x2="16.01" y2="10"/><line x1="12" y1="10" x2="12.01" y2="10"/><line x1="8" y1="14" x2="8.01" y2="14"/><line x1="16" y1="14" x2="16.01" y2="14"/><line x1="12" y1="14" x2="12.01" y2="14"/></svg>',
  merge: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/></svg>',
  sun: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>',
  moon: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
};
