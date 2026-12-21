@echo off
set DIR=data\dorm01
.colmap\bin\colmap.exe matches_importer --database_path %DIR%\db.db --match_list_path %DIR%\pairs.txt --match_type pairs > %DIR%\matching.log 2>&1
if errorlevel 1 exit /b 1
if not exist %DIR%\sparse mkdir %DIR%\sparse
.colmap\bin\colmap.exe mapper --database_path %DIR%\db.db --image_path %DIR%\images --output_path %DIR%\sparse --Mapper.ba_global_frames_ratio 1.35 --Mapper.ba_global_points_ratio 1.35 --Mapper.ba_global_max_num_iterations 25 --Mapper.ba_global_max_refinements 2 --Mapper.ba_local_max_num_iterations 12 --Mapper.num_threads 12 > %DIR%\mapping.log 2>&1
