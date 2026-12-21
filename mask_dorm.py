import torch,cv2,numpy as np
from pathlib import Path
from torchvision.models.segmentation import deeplabv3_mobilenet_v3_large,DeepLabV3_MobileNet_V3_Large_Weights
W=DeepLabV3_MobileNet_V3_Large_Weights.DEFAULT
net=deeplabv3_mobilenet_v3_large(weights=W).eval().cuda()
r=Path('data/dorm01')
(r/'masks').mkdir(exist_ok=True)
paths=sorted((r/'images').glob('*.jpg'))
with torch.inference_mode(),(r/'people.csv').open('w') as file:
 print('image,masked',file=file)
 for i in range(0,len(paths),6):
    batch=paths[i:i+6]
    x=torch.tensor(np.stack([cv2.cvtColor(cv2.imread(str(p)),cv2.COLOR_BGR2RGB) for p in batch]),device='cuda').permute(0,3,1,2)
    scores=net(W.transforms()(x))['out'].softmax(1)[:,W.meta['categories'].index('person')].cpu().numpy()
    for p,s in zip(batch,scores):
        mask=(cv2.resize(s,(1280,720))>.32).astype('uint8')
        mask=cv2.dilate(mask,np.ones((15,15),np.uint8))
        if mask.mean()<.002:mask[:]=0
        assert cv2.imwrite(str(r/'masks'/(p.stem+'.png')),255*(1-mask))
        print(p.name,mask.mean(),sep=',',file=file)
    file.flush()
