from pathlib import Path
import sys
p=Path(sys.prefix)/'Lib/site-packages/nerfstudio/process_data/colmap_utils.py'
assert Path(sys.prefix).resolve()==Path('.venv').resolve()
code=p.read_text(encoding='utf8')
for step in ['Extraction','Matching']:
    code=code.replace('--Sift'+step+'.use_gpu','--Feature'+step+'.use_gpu')
    assert '--Feature'+step+'.use_gpu' in code
p.write_text(code,encoding='utf8')
