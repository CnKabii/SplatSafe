import torch,cv2,numpy as np
from pathlib import Path
from torchvision.models.detection import maskrcnn_resnet50_fpn_v2
net=maskrcnn_resnet50_fpn_v2(weights='DEFAULT',min_size=640,max_size=1184).eval().cuda()
r=Path('data/dorm01')
(r/'instances').mkdir(exist_ok=True)
paths=sorted((r/'images').glob('*.jpg'))
with torch.inference_mode(),(r/'instance.csv').open('w') as file:
 print('image,masked',file=file)
 for i in range(0,len(paths),3):
    batch=paths[i:i+3]
    x=torch.tensor(np.stack([cv2.cvtColor(cv2.imread(str(p)),cv2.COLOR_BGR2RGB) for p in batch]),device='cuda').permute(0,3,1,2)/255.
    for p,pred in zip(batch,net(x)):
        chosen=(pred['labels']==1)&(pred['scores']>.61)
        mask=(pred['masks'][chosen,0]>.38).any(0).byte().cpu().numpy()
        mask=cv2.dilate(mask,np.ones((21,21),np.uint8))
        assert cv2.imwrite(str(r/'instances'/(p.stem+'.png')),255*(1-mask))
        print(p.name,mask.mean(),sep=',',file=file)
    file.flush()
