import csv,json
import numpy as np
from pathlib import Path
r=Path("data/dorm01")
quality=list(csv.DictReader((r/"quality.csv").open()))
tab=[]
for t in ['t1','t2','t3']:
    q=[v for v in quality if v['image'].startswith(t)]
    sel=[v for v in q if int(v['selected'])]
    med=lambda a,k:np.median([float(x[k]) for x in a])
    tab.append(f"| {t} | {len(q)} | {len(sel)} | {med(q,'laplacian'):.0f} → {med(sel,'laplacian'):.0f} | {med(q,'dark_percent'):.2f}% | {med(q,'bright_percent'):.2f}% |")
text="""# SplatSafe M2 · 宿舍 01

三段手机视频均为 3840 × 2160 HEVC，约 30 fps，总长 83.83 秒。用 FFmpeg 完整解码视频流，每秒取 12 帧，在 1280 × 720 下每 3 帧选取拉普拉斯方差最高的一帧，末尾不足一组也保留。原片不变。

| 视频 | 候选帧 | 选中帧 | 清晰度中位数（筛前 → 筛后） | 暗像素 | 亮像素 |
|---|---:|---:|---:|---:|---:|
"""+'\n'.join(tab)+"""

清晰度指标受纹理和噪声影响，仅用于同一小段内的相对筛选。暗、亮像素分别按灰度小于 6、大于 249 统计，再取各候选帧的中位数。详见 [逐帧记录](quality.csv)。

## 配准与筛选

- 三段视频在一个 COLMAP 模型中配准，336 / 336 张，76,534 个三维点。初始平均重投影误差为 0.923 像素。
- t2 在椅背、衣物附近有近距离遮挡。t3 的 9.58 至 13.58 秒间出现相机位置跳变。保留第一版作对照，第二版排除 [17 张及其坐标](aligned/stable/excluded.txt)。剔除后剩余 t1、t2、t3 分别为 108、114、97 张。
- 用 Mask R-CNN 自动标记人物，训练时不计入这些像素的损失。只在遮罩内出现的稀疏点也不作为初始化。人物检测可能漏掉局部，也可能误遮固定物体。遮挡区域缺少真实观测，模型无法保证还原。
- 最终稀疏模型有 69,556 个三维点，重投影误差 0.916 像素。三个视频共用一个相机模型，去畸变后为 960 × 540。坐标未定标，不能把像素误差换算成厘米精度。
"""
if (r/'web/scene.json').exists() and (r/'comparison/scene.json').exists():
    a,b=[json.loads((r/folder/'scene.json').read_text()) for folder in ['comparison','web']]
    tables=[{v['name']:v for v in run['views'] if 'psnr' in v} for run in (a,b)]
    same=tables[0].keys()&tables[1].keys()
    text+=f"""
## 训练与留出验证

两次均用 Splatfacto 训练 8,000 步。按相机图像 ID 排序，每 8 张留出 1 张。第二版用 279 张训练，40 张验证，导出 {b['count']:,} 个高斯点。

| 数据 | 画面数 | 整图 PSNR | 整图 SSIM | 非人物遮罩区 PSNR |
|---|---:|---:|---:|---:|
| 第二版全部留出画面 | 40 | {b['psnr']:.2f} dB | {b['ssim']:.3f} | {b['static_psnr']:.2f} dB |
"""
    for label,table in zip(('第一版共同留出画面','第二版共同留出画面'),tables):
        p,s,m=[np.mean([table[k][metric] for k in same]) for metric in ('psnr','ssim','static_psnr')]
        text+=f"| {label} | {len(same)} | {p:.2f} dB | {s:.3f} | {m:.2f} dB |\n"
    text+="""
用原始配准位姿和训练后高斯参数渲染，对每张图分别计算再取算术平均。整图分数包含训练时遮掉的人物。两次训练的归一化尺度和训练集也发生了变化。相邻视频帧相似，指标仅反映本次路线的视角合成效果。

在项目根目录双击 ViewDorm.cmd 打开本地查看器。按 1–4 切换预设，拖动转向，WASD 移动，R 复位。服务仅监听 127.0.0.1。请勿把室友、屏幕和私人物品视为已匿名化。
"""
(r/'M2-report.md').write_text(text,encoding='utf8')
print(text[-700:])
