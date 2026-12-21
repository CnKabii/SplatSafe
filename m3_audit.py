import cv2,numpy as np,json,sys,collections
from pathlib import Path
r=Path('data/dorm01');dest=r/'m3'
by=collections.defaultdict(list)
for row in map(json.loads,(dest/(sys.argv[1]+'.jsonl')).read_text().splitlines()):
 for d in row['objects']:by[d['label']].append((d['score'],row['image'],d['box']))
tiles=[]
for label,hits in sorted(by.items()):
 line=np.zeros((80,660,3),np.uint8)
 cv2.putText(line,label,(2,26),0,.43,(255,255,255))
 cv2.putText(line,str(len(hits)),(2,52),0,.48,(255,255,255))
 seen=[]
 for score,name,box in sorted(hits,reverse=True):
    if any(abs(int(a[3:7])-int(name[3:7]))<24 and a[:2]==name[:2] for a in seen):continue
    im=cv2.imread(str(r/'aligned/images'/name))
    x,y,u,v=map(round,box)
    dx=int((u-x)*.18)+3;dy=int((v-y)*.18)+3
    crop=im[max(0,y-dy):v+dy,max(0,x-dx):u+dx]
    if not crop.size:continue
    col=112+len(seen)*91
    line[:66,col:col+89]=cv2.resize(crop,(89,66))
    cv2.putText(line,f'{score:.2f}',(col,78),0,.36,(190,240,255))
    seen.append(name)
    if len(seen)>=6:break
 tiles.append(line)
for i in range(0,len(tiles),15):cv2.imwrite(str(dest/(sys.argv[1]+str(i)+'.jpg')),np.vstack(tiles[i:i+15]))
print(len(tiles))
