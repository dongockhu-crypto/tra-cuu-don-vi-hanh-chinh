#!/usr/bin/env python3
"""
Đồng bộ tự động Hệ thống Tra cứu & Bản đồ GIS Đơn vị hành chính Việt Nam lên GitHub Pages.
Giữ tệp Excel gốc & data/sources/ trên Google Drive; chỉ đẩy giao diện web + Static API + GeoJSON gọn nhẹ lên GitHub.
"""
import os
import subprocess
import sys

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
GITHUB_USER = "dongockhu-crypto"
REPO_NAME = "tra-cuu-don-vi-hanh-chinh"
PAGES_URL = f"https://{GITHUB_USER}.github.io/{REPO_NAME}/"


def run_cmd(cmd, desc=""):
    if desc:
        print(f"\n[+] {desc}...")
    result = subprocess.run(cmd, cwd=CURRENT_DIR, shell=True, text=True)
    return result.returncode


def main():
    print("=" * 68)
    print("  ĐỒNG BỘ TỰ ĐỘNG BẢN ĐỒ GIS & CSDL ĐƠN VỊ HÀNH CHÍNH LÊN GITHUB")
    print("=" * 68)

    # Bước 1: Kiểm tra và cập nhật dữ liệu nếu có nguồn
    build_script = os.path.join(CURRENT_DIR, "scripts", "build_data.py")
    bak_file = os.path.join(CURRENT_DIR, "index.offline-v1.bak.html")
    if os.path.exists(build_script) and os.path.exists(bak_file):
        print("\n[Bước 1/3] Kiểm tra & đồng bộ Static API JSON...")
        ret = run_cmd(f'"{sys.executable}" "{build_script}"')
        if ret != 0:
            print("[!] Cảnh báo: Có lỗi khi chạy build_data.py (vẫn tiếp tục với dữ liệu hiện có).")
    else:
        print("\n[Bước 1/3] Giữ nguyên bộ Static API JSON hiện hành.")

    # Bước 2: Stage các tệp web + Static API (đã loại trừ *.xlsx và data/sources/ qua .gitignore)
    print("\n[Bước 2/3] Cập nhật mã nguồn Web App, Static API JSON và GeoJSON 34 tỉnh + 3.321 xã...")
    run_cmd("git add -- .gitignore .nojekyll .github index.html assets data scripts README.md Mo-Ung-Dung.bat sync_to_github.py Dong_Bo_Va_Day_Len_GitHub.bat")

    staged = subprocess.run("git diff --cached --quiet", cwd=CURRENT_DIR, shell=True)
    if staged.returncode != 0:
        print("[+] Phát hiện thay đổi mới. Đang tạo commit...")
        run_cmd('git commit -m "Sync: Cap nhat Ban do GIS 34 tinh, 3.321 xa & 48.030 thon/TDP"')
    else:
        print("[+] Kho lưu trữ cục bộ đã đồng bộ đầy đủ (không có thay đổi mới).")

    # Bước 3: Đẩy lên GitHub Pages
    print(f"\n[Bước 3/3] Đang đẩy lên GitHub ({GITHUB_USER}/{REPO_NAME})...")
    print("(*) Lưu ý: Nếu là lần đầu, hãy đảm bảo đã tạo repository trống 'don-vi-hanh-chinh' trên GitHub.")
    ret = run_cmd("git push -u origin main")

    if ret == 0:
        print("\n" + "=" * 68)
        print("  XUẤT BẢN THÀNH CÔNG LÊN GITHUB PAGES!")
        print("  Mọi người có thể truy cập trực tiếp (sau 1-2 phút) tại:")
        print(f"     {PAGES_URL}")
        print("=" * 68)
    else:
        print("\n[!] Chưa đẩy được lên GitHub.")
        print(f"    Kiểm tra lại bạn đã tạo repo https://github.com/{GITHUB_USER}/{REPO_NAME} và đăng nhập Git chưa.")


if __name__ == "__main__":
    main()
