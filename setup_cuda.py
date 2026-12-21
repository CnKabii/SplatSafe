import json,hashlib,zipfile,pathlib,subprocess,concurrent.futures
j=json.load(open("cuda.json"))
def get(k):
 d=j[k]["windows-x86_64"]
 f=pathlib.Path('.cache',k+'.zip')
 subprocess.run(['curl.exe','--retry','3','-fsSL','https://developer.download.nvidia.com/compute/cuda/redist/'+d['relative_path'],'-o',str(f)],check=True)
 assert hashlib.file_digest(f.open('rb'),'sha256').hexdigest()==d['sha256']
 with zipfile.ZipFile(f) as z:
  for item in z.infolist():
   item.filename=item.filename.partition('/')[2]
   if item.filename.startswith(('bin/','include/','lib/','nvvm/')) and (k!='libcurand' or item.filename.startswith('include/')): z.extract(item,'.cuda')
 print(k,flush=True)
with concurrent.futures.ThreadPoolExecutor(4) as pool:list(pool.map(get,['cuda_nvcc','cuda_cudart','cuda_cccl','libcurand']))
