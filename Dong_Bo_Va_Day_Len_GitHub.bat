@echo off
chcp 65001 >nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
title ĐỒNG BỘ BẢN ĐỒ GIS & CSDL ĐVHC LÊN GITHUB PAGES
color 0B

echo ====================================================================
echo   HỆ THỐNG ĐỒNG BỘ TỰ ĐỘNG ĐƠN VỊ HÀNH CHÍNH VIỆT NAM LÊN GITHUB
echo ====================================================================
echo.
echo Thư mục hiện tại: %~dp0
echo.

cd /d "%~dp0"
python sync_to_github.py

echo.
echo ====================================================================
pause
