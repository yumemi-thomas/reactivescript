"""Copies the files changed in work/ into the shared checkout, one by one. Each must still be what the base snapshot has (or not
exist, for a new one); anything else is reported and left alone. usage: integrate.py [--write]"""
import subprocess,hashlib,os,shutil,sys
r='/Users/thomas/dev/rx-refactor.noindex/'; live='/Users/thomas/dev/reactivescript/'
h=lambda p: hashlib.sha256(open(p,'rb').read()).hexdigest() if os.path.exists(p) else None
bad=0; todo=[]
for l in subprocess.check_output(['git','diff','--no-renames','--name-status','baseline','HEAD'],cwd=r+'work',text=True).splitlines():
    k,f=l.split('\t'); b,w,n=h(r+'base/'+f),h(r+'work/'+f),h(live+f)
    if n==w: print('same',f); continue
    if n!=b: print('CONFLICT',k,f); bad+=1; continue
    todo.append((k,f))
print(len(todo),'to write,',bad,'conflicts')
if bad or '--write' not in sys.argv: sys.exit(bad>0)
for k,f in todo:
    if k=='D': os.remove(live+f); continue
    os.makedirs(os.path.dirname(live+f) or live,exist_ok=True); shutil.copy(r+'work/'+f,live+f+'.rxtmp'); os.replace(live+f+'.rxtmp',live+f); assert h(live+f)==h(r+'work/'+f)
print('written')
