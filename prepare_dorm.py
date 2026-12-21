import cv2,numpy as np, subprocess,csv
from pathlib import Path
root=Path("data/dorm01")
dest=root/"images"
dest.mkdir(exist_ok=True)
with (root/"quality.csv").open("w",newline="") as f:
 w=csv.writer(f);w.writerow(["image","sec","laplacian","brightness","dark_percent","bright_percent","selected"])
 for p in sorted((root/"raw").glob("*.mp4")):
    cmd=["ffmpeg","-v","error","-xerror","-hwaccel","cuda","-i",str(p),"-an","-vf","fps=12,scale=1280:720:flags=area","-pix_fmt","bgr24","-threads","3","-f","rawvideo","-"]
    proc=subprocess.Popen(cmd,stdout=subprocess.PIPE)
    i=0;rows=[];shots=[];batch=[]
    while True:
        b=proc.stdout.read(1280*720*3)
        if b:
            im=np.frombuffer(b,np.uint8).reshape(720,1280,3)
            gray=cv2.cvtColor(im,cv2.COLOR_BGR2GRAY)
            if i%36==6:shots.append(cv2.resize(im,(192,108)))
            met=[round(cv2.Laplacian(gray,cv2.CV_32F).var(),2),round(gray.mean(),2),round(100*(gray<6).mean(),3),round(100*(gray>249).mean(),3)]
            batch.append(([f'{p.stem}_{i:04}.jpg',round(i/12,3)]+met,im));i+=1
        if batch and (len(batch)==3 or not b):
            best=max(batch,key=lambda x:x[0][2])
            assert cv2.imwrite(str(dest/best[0][0]),best[1],[cv2.IMWRITE_JPEG_QUALITY,96])
            for x in batch:w.writerow(x[0]+[int(x is best)]);rows.append(x[0][2:])
            batch=[]
        if not b:break
    assert proc.wait()==0
    f.flush()
    print(p,i,np.percentile(rows,[10,50,90],axis=0),flush=True)
    cv2.imwrite(str(root/(p.stem+".jpg")),np.hstack(shots))
