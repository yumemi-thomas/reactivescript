import re,sys,glob,os,collections
root=sys.argv[1]
chk=open(root+'/check.rs').read()
m=re.search(r"pub struct Checker<'a> \{(.*?)\n\}",chk,re.S).group(1)
fields=set(re.findall(r'^    (?:pub )?(\w+):',m,re.M))
files=[root+'/check.rs']+sorted(f for f in glob.glob(root+'/check/**/*.rs',recursive=True) if 'tests' not in f)
M={};O=collections.Counter()
for f in files:
    s=open(f).read(); s=re.sub(r'(?m)^\s*//.*$','',s); s=re.sub(r'\s//\s.*','',s)
    b=os.path.basename(f)[:-3]
    for im in re.finditer(r"(?m)^impl(?:<'a>)? (\w+)(?:<'a>)? \{",s):
        end=s.index('\n}',im.end()); body=s[im.end():end]
        parts=[(x.start(),x.group(2)) for x in re.finditer(r'(?m)^    (pub(?:\([\w: ]+\))? )?fn (\w+)',body)]
        for i,(p,n) in enumerate(parts):
            e=parts[i+1][0] if i+1<len(parts) else len(body); t=body[p:e]
            O[im[1]]+=1
            if im[1]=='Checker': M[n]=(b,'&mut self' in t[:t.index('{')],t)
A=collections.defaultdict(set);C=collections.defaultdict(set)
for n,(b,mu,t) in M.items():
    for mm in re.finditer(r'\b(?:self|c|this)\.(\w+)\b(\(?)',t):
        if mm[2]:
            if mm[1] in M: C[n].add(mm[1])
        elif mm[1] in fields: A[n].add(mm[1])
def clo(n):
    seen={n};st=[n]
    while st:
        for y in C[st.pop()]:
            if y not in seen: seen.add(y);st.append(y)
    return seen
acc={n:set().union(*[A[m] for m in clo(n)]) for n in M}
if __name__=='__main__':
    print(len(fields),'fields',dict(O))
    print('methods on Checker by how many of its parts they reach:',sorted(collections.Counter(len(a) for a in acc.values()).items()))
    for n in sorted(M,key=lambda n:(len(acc[n]),M[n][0],n)):
        if len(acc[n])<=3:
            k=sum(len(re.findall(r'\b(?:self|c|this)\.'+n+r'\(',x[2])) for x in M.values())
            print(M[n][0]+'::'+n,'mut' if M[n][1] else '',','.join(sorted(acc[n])),'lines',M[n][2].count(chr(10)),'calls',k)
