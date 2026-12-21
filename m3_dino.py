import sys,os
sys.path.insert(0,'.m3deps')
os.environ['HF_HUB_OFFLINE']='1'
import torch,json
from PIL import Image
from pathlib import Path
from transformers import AutoProcessor,AutoModelForZeroShotObjectDetection
from torchvision.ops import box_convert,batched_nms
p='.models/grounding'
proc=AutoProcessor.from_pretrained(p,local_files_only=True)
model=AutoModelForZeroShotObjectDetection.from_pretrained(p,local_files_only=True).eval().cuda()
r=Path('data/dorm01');dest=r/'m3'
paths=[r/'aligned/images'/v['name'] for v in json.loads((r/'web/scene.json').read_text())['views']]
labels=['guitar','ladder','desk','computer monitor','bed','chair','backpack','wardrobe','door','curtain','power strip','cardboard box','electric fan','suitcase','fire extinguisher','desk lamp','shoes','hangers','electric kettle','trash can']
prompt=' . '.join(labels)+' .'
ids=proc.tokenizer(prompt).input_ids
ends=[i for i,t in enumerate(ids) if t==proc.tokenizer.convert_tokens_to_ids('.')]
assert len(ends)==len(labels)
with torch.inference_mode(),(dest/'dino.jsonl').open('w') as f:
 for i in range(0,len(paths),3):
    batch=paths[i:i+3]
    x=proc(images=[Image.open(p).convert('RGB') for p in batch],text=[prompt]*len(batch),return_tensors='pt',size={'shortest_edge':576,'longest_edge':1024}).to('cuda')
    out=model(**x)
    scores=out.logits.sigmoid()
    cls=torch.stack([scores[:,:,a+1:b].mean(-1) for a,b in zip([0]+ends,ends)],dim=-1)
    boxes=box_convert(out.pred_boxes,'cxcywh','xyxy')*torch.tensor([960,540,960,540],device='cuda')
    for path,bb,sc in zip(batch,boxes,cls):
        score,idx=sc.max(-1)
        keep=batched_nms(bb,score,idx,.50)
        detections=[dict(label=labels[k],score=round(s,5),box=[round(v,2) for v in b]) for b,k,s in zip(bb[keep].tolist(),idx[keep].tolist(),score[keep].tolist()) if s>=.24]
        print(json.dumps(dict(image=path.name,objects=detections)),file=f,flush=True)

