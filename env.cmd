@echo off
cd /d "%~dp0"
call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
call .venv\Scripts\activate.bat
set "CUDA_HOME=%CD%\.cuda"
set "CUDA_PATH=%CUDA_HOME%"
set "TORCH_EXTENSIONS_DIR=%CD%\.extensions"
set "TORCH_CUDA_ARCH_LIST=12.0"
set "MAX_JOBS=3"
set "DISTUTILS_USE_SDK=1"
set "UV_CACHE_DIR=%CD%\.cache"
set "UV_PYTHON_INSTALL_DIR=%CD%\.python"
set "PATH=%CD%\.tools\bin;%CUDA_HOME%\bin;%CD%\.colmap\bin;%PATH%"
set "PYTHONUTF8=1"
set "VSLANG=1033"
set "TORCH_HOME=%CD%\.models"
