"""Export an own Splatfacto checkpoint and evaluate the COLMAP interval split."""
from pathlib import Path
import json, sys, numpy as np, pycolmap, torch
from PIL import Image
from gsplat import rasterization
from pytorch_msssim import ssim

out=Path('viewer/public')
path=Path(sys.argv[1])
ck=torch.load(path,map_location='cpu',weights_only=False)
step=ck['step']+1
g={k.split('.')[-1]:v for k,v in ck['pipeline'].items() if '.gauss_params.' in k}
means=g['means']
n=len(means)
fields=['x','y','z','nx','ny','nz']+[f'f_dc_{i}' for i in range(3)]+[f'f_rest_{i}' for i in range(45)]+['opacity']+[f'scale_{i}' for i in range(3)]+[f'rot_{i}' for i in range(4)]
arr=torch.cat([means,torch.zeros_like(means),g['features_dc'],g['features_rest'].transpose(1,2).flatten(1),g['opacities'],g['scales'],g['quats']],1).numpy()
assert arr.shape==(n,len(fields)) and np.isfinite(arr).all()
with open(out/'room.tmp','wb') as f:
    f.write(('ply\nformat binary_little_endian 1.0\nelement vertex %d\n'%n+''.join('property float '+k+'\n' for k in fields)+'end_header\n').encode())
    arr.astype('<f4',copy=False).tofile(f)
(out/'room.tmp').replace(out/'room.ply')
print('Exported',step,n,flush=True)
tr=json.loads((path.parents[1]/'dataparser_transforms.json').read_text())
r=pycolmap.Reconstruction('data/room/sparse/0')
T=np.eye(4)
T[:3]=tr['transform']
views=[]
for idx in sorted(r.images.keys()):
    im=r.images[idx]
    c=T@np.vstack((im.cam_from_world().inverse().matrix(),[0,0,0,1]))
    c[:3,3]*=tr['scale']
    views.append(dict(name=im.name,mat=(c@np.diag([1,-1,-1,1])).tolist()))
g={k:v.cuda() for k,v in g.items()}
K=torch.tensor(r.cameras[1].calibration_matrix(),device='cuda',dtype=torch.float32)
K[:2]/=4
scores=[]
for v in views[::8]:
    view=np.linalg.inv(np.array(v['mat'])@np.diag([1,-1,-1,1]))
    gt=torch.tensor(np.asarray(Image.open(Path('data/room/images_4')/v['name']).convert('RGB')),device='cuda')/255.
    pred,alpha,_=rasterization(g['means'],g['quats'],g['scales'].exp(),g['opacities'].flatten().sigmoid(),torch.cat([g['features_dc'][:,None],g['features_rest']],1),torch.tensor(view,dtype=torch.float32,device='cuda')[None],K[None],779,519,sh_degree=min(3,(step-1)//1000),packed=False)
    pred=(pred[0]+(1-alpha[0])*torch.tensor([.149,.165,.216],device='cuda')).clamp(0,1)
    score=float(-10*torch.log10(((pred-gt)**2).mean()))
    sim=float(ssim(pred.permute(2,0,1)[None],gt.permute(2,0,1)[None],data_range=1))
    scores.append([score,sim])
    if len(scores)==1: Image.fromarray((pred*255).byte().cpu().numpy()).save(out/'validation.png')
info=dict(steps=step,count=n,views=sorted(views,key=lambda v:v['name']),psnr=float(np.mean(scores,axis=0)[0]),ssim=float(np.mean(scores,axis=0)[1]),heldout=len(scores))
print(step,n,info['psnr'],info['ssim'],flush=True)
(out/'scene.json').write_text(json.dumps(info))
