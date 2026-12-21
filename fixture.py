import json
from pathlib import Path
import numpy as np
from PIL import Image
folder=Path(".cache/ns-test")
folder.mkdir(exist_ok=True)
frames=[]
for i,t in enumerate(np.linspace(0,2*np.pi,8,endpoint=False)):
    p=np.array([np.cos(t),np.sin(t),.25])
    z=p/np.linalg.norm(p)
    x=np.array([-np.sin(t),np.cos(t),0])
    R=np.eye(4)
    R[:3]=np.column_stack([x,np.cross(z,x),z,p])
    name=f"{i}.png"
    y,u=np.mgrid[:128,:128]
    pixels=np.stack([u*2,y*2,((u-64)**2+(y-64)**2<900)*250],axis=-1)
    Image.fromarray(pixels.astype('uint8')).save(folder/name)
    frames.append(dict(file_path=name,transform_matrix=R.tolist()))
(folder/"transforms.json").write_text(json.dumps(dict(fl_x=112.,fl_y=112.,cx=64.,cy=64.,w=128,h=128,frames=frames)))
