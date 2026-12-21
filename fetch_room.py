import io, requests, zipfile, pathlib
url="https://storage.googleapis.com/gresearch/refraw360/360_v2.zip"
s=requests.Session()
size=int(s.head(url).headers['content-length'])
class RemoteZip(io.RawIOBase):
    pos=0
    blocks={}
    def seek(self,offset,whence=0):
        self.pos=[0,self.pos,size][whence]+offset
        return self.pos
    def tell(self): return self.pos
    def read(self,n=-1):
        a=self.pos
        b=size if n<0 else min(a+n,size)
        if b<=a:return b''
        start=(a//4194304)*4194304
        end=min(size,max(b,start+4194304))
        if b>start+4194304:return self.read(start+4194304-a)+self.read(b-start-4194304)
        if start not in self.blocks:
            for attempt in range(4):
                try:
                    with s.get(url,headers={'Range':f'bytes={start}-{end-1}'},stream=True,timeout=45) as r:
                        assert r.status_code==206 and r.headers['Content-Range'].startswith(f'bytes {start}-'),r.headers
                        self.blocks[start]=r.content
                    break
                except Exception:
                    if attempt==3:raise
        self.pos=b
        return self.blocks[start][a-start:b-start]
with zipfile.ZipFile(RemoteZip()) as z:
    files=sorted([f for f in z.infolist() if f.filename.startswith(('room/images_4/','room/sparse/0/')) and not f.is_dir()],key=lambda f:f.header_offset)
    print(len(files),sum(f.compress_size for f in files),[f.filename for f in files[:3]],flush=True)
    for f in files:
        assert '..' not in f.filename
        z.extract(f,'data')

