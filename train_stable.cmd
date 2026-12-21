@echo off
call "%~dp0env.cmd"
if errorlevel 1 exit /b 1
set PYTHONUNBUFFERED=1
ns-train splatfacto --data data/dorm01/aligned --experiment-name dorm_stable --max-num-iterations 8000 --steps-per-save 2000 --steps-per-eval-all-images 99999 --steps-per-eval-image 2000 --logging.steps-per-log 100 --vis tensorboard --viewer.quit-on-train-completion True --pipeline.model.num-downscales 0 --pipeline.model.stop-split-at 5800 --pipeline.model.stop-screen-size-at 2600 --pipeline.datamanager.cache-images cpu --pipeline.datamanager.cache-images-type uint8 colmap --colmap-path stable --downscale-factor 1 --masks-path masks --eval-interval 8


