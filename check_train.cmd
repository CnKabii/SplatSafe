@echo off
call "%~dp0env.cmd"
if errorlevel 1 exit /b 1
ns-train splatfacto --data .cache/processed --output-dir .cache/checkpoints --max-num-iterations 3 --vis tensorboard --viewer.quit-on-train-completion True --pipeline.model.num-downscales 0 --pipeline.datamanager.cache-images cpu
