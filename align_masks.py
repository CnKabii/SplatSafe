import cv2,pycolmap as pc,numpy as np
from pathlib import Path
r=Path("data/dorm01")
base=pc.Reconstruction(r/'sparse/0')
u=r/'aligned'
rec=pc.Reconstruction(u/'sparse')
print(rec.summary())
cam=base.cameras[1]
new=rec.cameras[1]
print(cam,new,flush=True)
assert cam.model.name=='SIMPLE_RADIAL' and new.model.name=='PINHOLE'
K=cam.calibration_matrix(); N=new.calibration_matrix()
K[:2,2]-=.5;N[:2,2]-=.5
mx,my=cv2.initUndistortRectifyMap(K,np.array([cam.params[3],0.,0.,0.]),None,N,(new.width,new.height),cv2.CV_32FC1)
(u/'masks').mkdir(exist_ok=True)
valid=set()
for im in rec.images.values():
    name=Path(im.name).stem+'.png'
    img=cv2.imread(str(r/'instances'/name),0)
    mask=cv2.remap(img,mx,my,cv2.INTER_NEAREST)
    cv2.imwrite(str(u/'masks'/name),mask)
    for pt in im.points2D:
        if pt.has_point3D():
            x,y=map(int,pt.xy)
            if 0<=x<new.width and 0<=y<new.height and mask[y,x]:valid.add(pt.point3D_id)
for pt in set(rec.points3D.keys())-valid:rec.delete_point3D(pt)
(u/'clean').mkdir(exist_ok=True)
rec.write_binary(u/'clean')
print('Filtered',rec.summary())
