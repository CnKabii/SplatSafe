from pathlib import Path
import requests,shutil
p=Path('.models/dino');p.mkdir(exist_ok=True)
for name in ['config.json','preprocessor_config.json','tokenizer.json','tokenizer_config.json','special_tokens_map.json','model.safetensors']:
 with requests.get('https://huggingface.co/IDEA-Research/grounding-dino-tiny/resolve/main/'+name,stream=True,timeout=90) as r:
    print(name,r.status_code,flush=True)
    if r.ok:
        with (p/name).open('wb') as f:r.raw.decode_content=True;shutil.copyfileobj(r.raw,f)

