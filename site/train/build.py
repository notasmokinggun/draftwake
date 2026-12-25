import json,numpy as np,collections,random,base64
from feat import *
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
import os
random.seed(int(os.environ.get('SEED','7'))+4)
R=json.load(open('rows.json'))
for r in R: r['s']=split(r['group'])
tr=[r for r in R if r['s']=='train']
X=matrix([r['text'] for r in tr]);y=np.array([r['y'] for r in tr])
# 2024-25 writing is rare in training, so it counts three times
w=np.array([3. if 'Magazine' in r['kind'] else 1. for r in tr])
m=LogisticRegression(C=20,max_iter=600,class_weight='balanced').fit(X,y,sample_weight=w)
W=m.coef_[0];b=float(m.intercept_[0]);q=np.abs(W).max()/127;Wq=np.clip(np.round(W/q),-127,127).astype(np.int8)
score=lambda T: matrix(T)@(Wq*q)+b
for r,s in zip(R,score([r['text'] for r in R])): r['v']=float(s)
te=[r for r in R if r['s']=='test' and not r['group'].startswith('now-')]
print('test AUC',roc_auc_score([r['y'] for r in te],[r['v'] for r in te]),len(te))
POOL={'Student essay':'student','School essay':'student','University coursework':'student','Class essay, non-native writer':'student','Exam essay, non-native writer':'student','Learner journal, non-native writer':'student','Short story':'story','Published fiction, before 1925':'story','News report':'news','Magazine article':'news','Government blog post':'news'}
for r in R: r['p']=POOL.get(r['kind'],'other')
F=[r for r in R if r['s']=='field'];field=[]
def pick(cond,n):
    c=[r for r in F if cond(r)];random.shuffle(c);return c[:n]
def take(y,spec):
    return sum((pick(lambda r,k=k,mk=mk:r['y']==y and r['kind']==k and (mk is None or r['maker']==mk),n) for k,mk,n in spec),[])
H=lambda *a:take(0,[(k,None,n) for k,n in a])
field+=H(('Student essay',150),('School essay',30),('University coursework',70),('Class essay, non-native writer',105),('Exam essay, non-native writer',45))
nS=len(field);field+=take(1,[('Student essay','ChatGPT, 2023',nS//2),('Student essay','Claude, 2023',nS-nS//2)])
a=H(('Short story',227),('Published fiction, before 1925',23));field+=a+take(1,[('Short story','ChatGPT, 2023',len(a)//2),('Short story','Claude, 2023',len(a)-len(a)//2)])
mk=['Claude 3.5, 2024','GPT-4o, 2024','GPT-4o, reworded, 2024','o1-pro, 2025','o1-pro, told to sound human, 2025']
ai=take(1,[('Magazine article',k,100) for k in mk]);ai=random.sample(ai,min(len(ai),220));nM=len(ai)
a=H(('Magazine article',150),('News report',80),('Government blog post',190));nN=len(a)-nM;field+=a+ai+take(1,[('News report','ChatGPT, 2023',nN//2),('News report','Claude, 2023',nN-nN//2)])
a=H(('Presidential speech',15),('Research abstract',60));o=take(1,[('Research abstract','ChatGPT, 2023',200)]);n=min(len(a),len(o));a.sort(key=lambda r:not r['show']);field+=a[:n]+o[:n]
print('field',collections.Counter((r['p'],r['y']) for r in field),'openable human',sum(r['show'] and not r['y'] for r in field))
def reader(rows):
    v=np.array([r['v'] for r in rows]);yy=np.array([r['y'] for r in rows]);i=np.argsort(v);v=v[i];yy=yy[i]
    def count(s,k=100):
        d=np.abs(v-s);j=np.argpartition(d,k)[:k];return int(yy[j].sum())
    return count
def P(a,prior=.5):
    h=100-a;return (a+.5)*prior/((a+.5)*prior+(h+.5)*(1-prior))
def side(a,prior=.5):
    p=P(a,prior);return 'ai' if p>=.95 else 'human' if p<=.05 else 'grey'
C={'any':reader(field)};
for p in('student','story','news'): C[p]=reader([r for r in field if r['p']==p])
def table(rows,key,pool=None,prior=.5):
    d=collections.defaultdict(collections.Counter)
    for r in rows: d[key(r)][side(C[pool or 'any'](r['v']),prior)]+=1
    for k,c in sorted(d.items(),key=str):
        n=sum(c.values());print(f"  {str(k):62} n={n:5} human side {c['human']/n:6.1%}  grey {c['grey']/n:6.1%}  AI side {c['ai']/n:6.1%}")
    return {str(k):dict(n=sum(c.values()),**c) for k,c in d.items()}
out={}
print('ANY');out['kinds']=table(te,lambda r:(r['y'],r['kind'],r['maker']));out['all']=table(te,lambda r:r['y'])
for p in('student','story','news'): print(p);out[p]=table([r for r in te if r['p']==p],lambda r:r['y'],p)
now=[r for r in R if r['group'].startswith('now-')];print('NOW',[(r['kind'],round(r['v'],2),C['any'](r['v'])) for r in now]);out['now']=table(now,lambda r:'now')
M=json.load(open('mix.json'))
for r,s in zip(M,score([r['text'] for r in M])): r['v']=float(s)
print('MIX');out['mix']=table(M,lambda r:(r['op'],r['when']))
for pr in(.1,.9): print('prior',pr);out[f'prior{pr}']=table(te,lambda r:r['y'],None,pr)
def edges(cnt,prior,lo=-12,hi=12):
    xs=np.linspace(lo,hi,961);s=[side(cnt(x),prior) for x in xs]
    g=[x for x,t in zip(xs,s) if t=='grey'];return (g[0],g[-1]) if g else None
for p in C: print(p,{pr:tuple(round(float(e),2) for e in edges(C[p],pr)) for pr in(.1,.3,.5,.7,.9)})
v=np.array([r['v'] for r in field]);print('range',v.min(),v.max(),np.quantile(v,[.01,.99]))
json.dump(dict(field=field,test=te,now=now,mix=M,out=out,bias=b,q=q),open('built.json','w'))
open('w.b64','w').write(base64.b64encode(Wq.tobytes()).decode())
