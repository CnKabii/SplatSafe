import requests,concurrent.futures,pathlib,time
root=pathlib.Path('.models/dino')
url='https://huggingface.co/IDEA-Research/grounding-dino-tiny/resolve/main/model.safetensors'
size=689359096
def get(i):
 a=i*16777216;b=min(size,a+16777216)-1
 p=root/str(i)
 if p.exists() and p.stat().st_size==b-a+1:return
 for j in range(4):
    try:
        with requests.get(url,headers={'Range':f'bytes={a}-{b}'},stream=True,timeout=22) as r:
            assert r.status_code==206 and r.headers['Content-Range'].startswith('bytes '+str(a)+'-'),(r.status_code,r.headers.get('Content-Range'))
            data=r.content;assert len(data)==b-a+1;p.write_bytes(data);return
    except Exception as e:
        print(i,e,flush=True)
        if j==3:raise
        time.sleep(1)
indices=list(range((size+16777215)//16777216))
with concurrent.futures.ThreadPoolExecutor(6) as pool:list(pool.map(get,indices))
with (root/'joined').open('wb') as out:
 for i in indices:out.write((root/str(i)).read_bytes())
