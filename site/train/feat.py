import re,numpy as np,hashlib
from scipy.sparse import csr_matrix
BITS=16;N=1<<BITS
TOK=re.compile(r"[a-z]+(?:'[a-z]+)?|[0-9]+|[^\sa-z0-9]")
def fnv(s):
    h=2166136261
    for b in s.encode('utf8'): h=((h^b)*16777619)&0xffffffff
    h^=h>>15
    return h&(N-1)
def toks(t):
    return ['0' if x[0].isdigit() else x for x in TOK.findall(t.lower())]
_c={}
def H(s):
    v=_c.get(s)
    if v is None: v=_c[s]=fnv(s)
    return v
def grams(t,common=None):
    w=toks(t)
    if common is not None: w=[x if (x in common or not x[0].isalpha()) else '~'+x[-3:] for x in w]
    f=['1'+x for x in w]+['2'+a+' '+b for a,b in zip(w,w[1:])]+['3'+a+' '+b+' '+c for a,b,c in zip(w,w[1:],w[2:])]
    return f
def matrix(texts,common=None):
    r=[];c=[];d=[]
    for i,t in enumerate(texts):
        m={}
        for g in grams(t,common):
            h=H(g);m[h]=m.get(h,0)+1
        v=np.array(list(m.values()),float);v=1+np.log(v);v/=np.sqrt((v*v).sum())
        r+= [i]*len(m);c+=list(m.keys());d+=v.tolist()
    return csr_matrix((d,(r,c)),shape=(len(texts),N))
def split(g):
    if g.startswith('now-'): return 'test'
    h=int(hashlib.md5(g.encode()).hexdigest()[:8],16)%100
    if g.startswith('hd-') or g[:3] in('sp-','18f','eli','se/'): return 'train' if h<35 else 'field' if h<75 else 'test'
    return 'train' if h<55 else 'field' if h<78 else 'test'
