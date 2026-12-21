import torch,cv2,numpy as np,json
from pathlib import Path
from torchvision.models.detection import maskrcnn_resnet50_fpn_v2,MaskRCNN_ResNet50_FPN_V2_Weights
r=Path('data/dorm01'); dest=r/'m3'; dest.mkdir(exist_ok=True)
cats=MaskRCNN_ResNet50_FPN_V2_Weights.DEFAULT.meta['categories']
net=maskrcnn_resnet50_fpn_v2(weights='DEFAULT',min_size=720,max_size=1280,box_detections_per_img=50).eval().cuda()
paths=[r/'aligned/images'/v['name'] for v in json.loads((r/'web/scene.json').read_text())['views']]
assert len(paths)==319
with torch.inference_mode(),(dest/'coco.jsonl').open('w') as f:
 for i in range(0,len(paths),3):
    batch=paths[i:i+3]
    x=torch.tensor(np.stack([cv2.cvtColor(cv2.imread(str(p)),cv2.COLOR_BGR2RGB) for p in batch]),device='cuda').permute(0,3,1,2)/255.
    for p,pred in zip(batch,net(x)):
        detections=[]
        for b,l,s in zip(*[pred[k].cpu().tolist() for k in ('boxes','labels','scores')]):
            if s<.5 or l==1:continue
            detections.append(dict(label=cats[l],score=round(s,5),box=[round(z,2) for z in b]))
        print(json.dumps(dict(image=p.name,objects=detections)),file=f,flush=True)
