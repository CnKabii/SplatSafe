from pathlib import Path
import numpy as np,cv2
r=Path('data/dorm01')
paths=sorted((r/'images').glob('*.jpg'))
feat=np.array([cv2.resize(cv2.imread(str(p),cv2.IMREAD_REDUCED_GRAYSCALE_8),(24,14),interpolation=cv2.INTER_AREA).flatten() for p in paths],float)
corr=np.corrcoef(feat)
pairs=set()
for i,p in enumerate(paths):
    for j in range(i+1,min(i+11,len(paths))):
        if p.name[:2]==paths[j].name[:2]:pairs.add((i,j))
    for prefix in ['t1','t2','t3']:
        js=[j for j in np.argsort(-corr[i]) if paths[j].name.startswith(prefix) and (prefix!=p.name[:2] or abs(j-i)>12)]
        for j in js[:7]:pairs.add(tuple(sorted([i,j])))
(r/'pairs.txt').write_text(''.join(f'{paths[i].name} {paths[j].name}\n' for i,j in sorted(pairs)))
print(len(pairs))
