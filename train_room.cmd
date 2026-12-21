@echo off
call "%~dp0env.cmd"
if errorlevel 1 exit /b 1
set PYTHONUNBUFFERED=1
ns-train splatfacto --data data/room --experiment-name room --max-num-iterations 8000 --steps-per-save 2000 --steps-per-eval-all-images 99999 --steps-per-eval-image 2000 --logging.steps-per-log 100 --vis tensorboard --viewer.quit-on-train-completion True --pipeline.model.num-downscales 0 --pipeline.model.stop-split-at 5800 --pipeline.model.stop-screen-size-at 2600 --pipeline.datamanager.cache-images gpu colmap --colmap-path sparse/0 --downscale-factor 4 --downscale-rounding-mode ceil --eval-interval 8
