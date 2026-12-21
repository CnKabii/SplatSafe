@echo off
set DIR=data\dorm01
.colmap\bin\colmap.exe image_undistorter --image_path %DIR%\images --input_path %DIR%\sparse\0 --output_path %DIR%\aligned --max_image_size 960 --num_threads 8 > %DIR%\undistort.log 2>&1
if errorlevel 1 exit /b 1
.venv\Scripts\python.exe align_masks.py > %DIR%\aligned.log 2>&1
if errorlevel 1 exit /b 1
call train_dorm.cmd > %DIR%\train.log 2>&1
