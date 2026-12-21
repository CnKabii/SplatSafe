"""Local CUDA smoke test. Optimize a 3D Gaussian scene against two views."""
import torch, gsplat
from gsplat import rasterization
print(torch.__version__,torch.cuda.get_device_name(),torch.cuda.get_device_capability(),gsplat.__version__,flush=True)
torch.manual_seed(42)
torch.set_default_device('cuda')
n=256
xyz=torch.rand(n,3)*2-1
xyz[:,2]+=4
q=torch.randn(n,4)
s=torch.full((n,3),0.065)
a=torch.full((n,),0.85)
V=torch.eye(4).repeat(2,1,1)
V[1,0,3]=-0.25
K=torch.tensor([[110.,0,48],[0,110,48],[0,0,1]]).repeat(2,1,1)
def render(x,c):
    return rasterization(x,q,s,a,c,V,K,96,96,packed=False)[0]
target=render(xyz,torch.rand(n,3))
x=(xyz+torch.randn_like(xyz)*.03).requires_grad_()
c=torch.full((n,3),.5,requires_grad=True)
opt=torch.optim.Adam([{'params':[x],'lr':.005},{'params':[c],'lr':.035}])
for i in range(40):
    opt.zero_grad()
    loss=(render(x,c)-target).square().mean()
    loss.backward()
    if i==0:
        start=loss.item()
        assert x.grad.abs().sum()>0 and c.grad.abs().sum()>0
    opt.step()
torch.cuda.synchronize()
print('MSE',start,'->',loss.item())
assert 0<=loss.item()<start*.5
print('PASS: RGB and position optimization on CUDA')
