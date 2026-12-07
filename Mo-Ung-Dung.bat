@echo off
chcp 65001 >nul
title He Thong Tra Cuu & Ban Do GIS Don Vi Hanh Chinh Viet Nam
cd /d "%~dp0"
echo ====================================================================
echo  Dang khoi dong may chu cuc bo tai http://127.0.0.1:8080/
echo  Giu cua so nay mo trong khi su dung ung dung (dong cua so de tat).
echo ====================================================================
start "" "http://127.0.0.1:8080/"
python -m http.server 8080 --bind 127.0.0.1
pause
