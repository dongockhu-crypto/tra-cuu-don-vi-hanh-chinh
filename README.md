# Hệ Thống Tra Cứu & Bản Đồ GIS Đơn Vị Hành Chính Việt Nam (3 Cấp)

Ứng dụng web tĩnh chuẩn **Modular / GitHub Pages** kết hợp hai nguồn dữ liệu bổ trợ:
1. **Cổng bản đồ sáp nhập chính thức [`sapnhap.bando.com.vn`](https://sapnhap.bando.com.vn/)** (Nhà xuất bản Tài nguyên - Môi trường và Bản đồ Việt Nam): thông tin sáp nhập cũ ↔ mới, diện tích, dân số 2025, mật độ dân cư, trung tâm hành chính và ranh giới GIS theo **Nghị quyết 202/2025/QH15** và **Quyết định 19/2025/QĐ-TTg**.
2. **CSDL Đơn vị hành chính 3 cấp (`don-vi-hanh-chinh-viet-nam_Cleaned.xlsx`)**: đầy đủ **34 Tỉnh/TP**, **3.321 Xã/Phường/Đặc khu**, **48.030 Thôn/Tổ dân phố/Ấp/Khu phố** và **3.812 ghi chú rà soát**.

---

## Cấu trúc dự án

```text
don-vi-hanh-chinh/
├── index.html                           # App Shell 5 phân hệ (Tổng quan, Bản đồ GIS, 34 Tỉnh, Tìm kiếm cũ↔mới, Nhật ký)
├── assets/
│   ├── css/app.css                      # Design System (Teal #0F766E + Orange #EA580C, Light/Dark, Responsive)
│   └── js/
│       ├── api.js                       # Static API client (cache + lazy-loading theo tỉnh)
│       ├── utils.js                     # Chuẩn hóa tiếng Việt, highlight, xuất CSV, SVG icon kit
│       ├── map.js                       # Bản đồ GIS Leaflet + Choropleth 34 tỉnh + đồng bộ 2 chiều
│       └── app.js                       # Bộ điều phối 5 phân hệ
├── data/                                # Static JSON & GeoJSON API (tự động sinh từ ETL)
│   ├── meta.json                        # Siêu dữ liệu & thống kê toàn quốc
│   ├── provinces.json                   # 34 tỉnh/TP kèm diện tích, dân số, TTHC, sáp nhập từ (~33 KB)
│   ├── communes/01.json ... 96.json     # 34 tệp chi tiết cấp xã + thôn/TDP tải theo nhu cầu
│   ├── communes-index.json              # Chỉ mục tìm kiếm nhanh 3.321 cấp xã (tên mới + tên cũ)
│   ├── hamlets-index.json               # Chỉ mục tìm kiếm 48.030 thôn/TDP
│   ├── comments.json                    # 3.812 ghi chú rà soát
│   ├── geo/vietnam-34-provinces.geojson # Ranh giới 34 tỉnh/TP đã tối ưu hóa (~126 KB)
│   └── audit-report.json                # Báo cáo đối soát (100% khớp 3.321/3.321 cấp xã)
└── scripts/
    └── build_data.py                    # Pipeline Python ETL chuẩn hóa NFC, vá 75 mã Sơn La & xuất Static API
```

---

## Chạy cục bộ & Triển khai GitHub Pages

### 1. Chạy kiểm thử cục bộ
```bash
python -m http.server 8080
```
Mở trình duyệt tại `http://localhost:8080/`.

### 2. Chạy lại ETL khi cập nhật dữ liệu nguồn
```bash
python scripts/build_data.py
```

### 3. Triển khai lên GitHub Pages
Đẩy toàn bộ mã nguồn lên repository GitHub và bật **Settings → Pages → Deploy from a branch (`main` / root)**. Không cần bước build Node.js.
