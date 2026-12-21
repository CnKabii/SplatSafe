from pathlib import Path
import pycolmap as pc
r=Path('data/dorm01/aligned')
rec=pc.Reconstruction(r/'clean')
ordered=sorted(rec.images.values(),key=lambda x:x.name)
out=r/'stable'
out.mkdir(exist_ok=True)
with (out/'excluded.txt').open('w') as log:
 for im in ordered[260:277]:
    print(im.name,im.projection_center(),file=log)
    rec.deregister_frame(im.frame_id)
rec.write_binary(out)
rec=pc.Reconstruction(out)
print(rec.summary())
assert len(rec.images)==319
