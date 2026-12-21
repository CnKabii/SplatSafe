"""Non-coplanar textured targets to check SfM on synthetic data only."""
from pathlib import Path
import cv2, numpy as np
output=Path(".cache/views")
output.mkdir(exist_ok=True,parents=True)
rng=np.random.default_rng(76)
K=np.array([[590.,0,320],[0,590,240],[0,0,1]])
planes=[]
for z,x,y,w,h in [(5,0,0,9,7),(3,-1,0,1.1,1.2),(3.6,.9,.45,1.35,1.05),(2.6,0,-.65,.72,.55)]:
    corners=np.array([[x+a*w/2,y+b*h/2,z] for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]])
    tex=rng.integers(15,240,size=(int(h*48),int(w*48),3),dtype=np.uint8)
    planes.append((corners,tex))
for i,angle in enumerate(np.linspace(0,np.pi*2,8,endpoint=False)):
    origin=np.array([.54*np.cos(angle),.28*np.sin(angle),.12*np.sin(angle*2)])
    R=cv2.Rodrigues(np.array([-origin[1]/4,origin[0]/4,0.]))[0]
    img=np.zeros((480,640,3),np.uint8)
    for pts,tex in planes:
        p=(pts-origin)@R.T@K.T
        dst=(p[:,:2]/p[:,2:]).astype('float32')
        h,w=tex.shape[:2]
        M=cv2.getPerspectiveTransform(np.float32([[0,0],[w,0],[w,h],[0,h]]),dst)
        cv2.warpPerspective(tex,M,(640,480),dst=img,borderMode=cv2.BORDER_TRANSPARENT)
    cv2.imwrite(str(output/f'{i}.png'),img)
