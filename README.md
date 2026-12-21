# SplatSafe · 火灾侦查与室内三维重建

从室内视频抽帧，用 COLMAP 估计相机位姿，再用 3D Gaussian Splatting 重建场景。项目包含浏览器漫游查看器和用于辅助人工复核的物体检测实验，可检查灭火器、插线板等物品的候选位置。检测结果不能直接判定火灾隐患。

公开仓库仅包含源码和配置。下文记录的是已配置好的 Windows 工作站。新克隆需自行准备工具链、Python 环境、模型权重及获准使用的素材。原始视频、训练结果和可浏览的场景均未上传。

- 采集与重建可从 [拍摄卡](M2-capture.html) 和 [抽帧脚本](prepare_dorm.py) 开始。
- 物体检测见 [m3_dino.py](m3_dino.py)，候选图集生成见 [m3_audit.py](m3_audit.py)。
- 查看器依赖在 viewer 目录执行 npm ci 安装。宿舍场景导出后，在 viewer 目录运行以下命令，再从项目根目录启动 ViewDorm.cmd。

```bat
copy dorm.html ..\data\dorm01\web\index.html
node_modules\.bin\esbuild.cmd dorm.js --bundle --format=esm --minify --outfile=../data/dorm01/web/app.js
```

## 本地 3DGS 环境

在 Windows 资源管理器里双击 SplatSafe.cmd。打开的命令提示符已加载本项目 Python、CUDA、MSVC 和 COLMAP，关闭窗口即可退出。不要移动项目路径，虚拟环境的入口使用绝对路径。

从 PowerShell 直接执行单项检查也可以。

```powershell
Set-Location D:\Store\Serious\SplatSafe
.\SplatSafe.cmd python smoke.py
.\SplatSafe.cmd uv pip check
.\SplatSafe.cmd ns-train splatfacto --help
.\check_train.cmd
```

smoke.py 用 256 个高斯点、两个视角做 40 步 GPU 优化。check_train.cmd 用本机 .cache/processed 内的合成场景做三步训练，仅验证数据读入、训练和存档。合成场景的原始输入和输出都在 .cache 下，清理缓存前请保留 processed 和 views。需要重建测试输入时在已激活的窗口执行以下命令，输出到新目录避免覆盖已有数据。

```bat
python sfm_fixture.py
ns-process-data images --data .cache/views --output-dir .cache/processed-new --matching-method exhaustive --num-downscales 0
```

## 组件

- 系统提供 NVIDIA 驱动、Visual Studio 2022 Build Tools、Windows SDK、FFmpeg、Git。
- .venv 使用项目内 .python 的 Python 3.11。requirements.lock.txt 保存实际安装版本。GPU 版 torch 和 torchvision 来自 https://download.pytorch.org/whl/cu128 。
- .cuda 为 NVIDIA 12.8.1 的编译组件子集，下载清单见 cuda.json 和 setup_cuda.py。只针对本机 sm_120 编译，缓存放在 .extensions 下。不要同时启动两个首次编译任务。
- .colmap 为 COLMAP 4.2.1 Windows CUDA 版。adapt_colmap.py 在本地 Nerfstudio 1.1.5 中适配两项 GPU 参数。重装此版本后需在已激活的窗口重新运行 python adapt_colmap.py。
- .models 存放训练指标使用的 AlexNet 权重。首次导入或 Windows 下重新编译可能较慢。
- 编辑器解释器选择 .venv\Scripts\python.exe。需要编译或训练时请使用项目启动脚本，以便加载完整环境。

## M1 · 真实场景 Room

双击 ViewRoom.cmd，在浏览器打开 http://127.0.0.1:8765/ 。服务仅监听本机。若已运行会复用，若由脚本新开则保持终端开启。拖动旋转，滚轮前后，WASD 移动，Q/E 升降，1–4 切换视角，R 回到当前预设。移动没有碰撞检测。

数据来自 Barron 等人的 Mip-NeRF 360（CVPR 2022），https://jonbarron.info/mipnerf360/ 。使用原始相机及点云和 images_4，不需要重做 COLMAP。Splatfacto 训练 8000 步，272 张训练，39 张留出。最终 467902 个高斯点。export_room.py 在原始 COLMAP 位姿按每 8 张取 1 张的留出集上以 gsplat 评估，逐图求均值得 PSNR 30.74 dB，SSIM 0.9264。指标属于本机模型，浏览器显示还受 WebGL、视口与打包精度影响。坐标为归一化的场景坐标。

以下是复现实验的命令，在项目已激活的终端运行。已有成品可直接浏览。重新导出会更新查看器的场景文件。

```bat
python fetch_room.py
train_room.cmd
python export_room.py outputs\room\splatfacto\2026-12-21_201832\nerfstudio_models\step-000007999.ckpt
```

复训时将上面时间戳换成新训练目录。仅加载自己生成的可信 checkpoint。viewer/app.js 使用 Three.js 与 Spark，已编译到 viewer/public/app.js。如修改查看器源码，在 viewer 下执行以下命令。

```bat
node_modules\.bin\esbuild.cmd app.js --bundle --format=esm --minify --outfile=public/app.js
node check.cjs
```
