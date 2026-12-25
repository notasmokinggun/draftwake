import json,random,collections,re
from build import *   # rebuilds with the same seed, so the figures match
import os,shutil
SITE=os.path.dirname(os.path.abspath(__file__))+'/../'
def cut(t,n=75):
    w=t.split();return t if len(w)<=n+15 else ' '.join(w[:n])+' …'
KN={'Class essay, non-native writer':'Class essay by an English learner','Exam essay, non-native writer':'Exam essay by a non-native writer','Learner journal, non-native writer':'Journal by an English learner'}
rows=[]
for r in sorted(field,key=lambda r:r['v']):
    o=dict(v=round(r['v'],3),ai=r['y'],kind=KN.get(r['kind'],r['kind']),pool=r['p'])
    if r['y']: o['by']=r['maker']
    if r['show']: o['text']=cut(re.sub(r'[*_#`]+','',r['disp']));o['src']=r['cite']
    rows.append(o)
open(SITE+'crowd.json','w').write('[\n'+',\n'.join(json.dumps(o,ensure_ascii=False) for o in rows)+'\n]')
shutil.copy('w.b64',SITE+'model.txt')
def bar(name,rs,note=''):
    c=collections.Counter(side(C['any'](r['v'])) for r in rs);return dict(name=name,n=len(rs),human=c['human'],grey=c['grey'],ai=c['ai'])
k=lambda *a:[r for r in te if not r['y'] and r['kind'] in a]
g=lambda *a:[r for r in te if r['y'] and r['maker'] in a]
mx=lambda op,w:[r for r in M if r['op']==op and r['when']==w]
T=dict(people=[bar('Essays and journals by non-native writers',k(*KN)),bar('Student essays and coursework',k('Student essay','School essay','University coursework')),bar('News, magazines and blogs',k('News report','Magazine article','Government blog post')),bar('Short stories and fiction',k('Short story','Published fiction, before 1925'))],
 ai=[bar('ChatGPT, 2023',g('ChatGPT, 2023')),bar('Claude, 2023',g('Claude, 2023')),bar('GPT-4o and Claude 3.5, 2024',g('GPT-4o, 2024','GPT-4o, reworded, 2024','Claude 3.5, 2024')),bar('o1-pro, 2025',g('o1-pro, 2025')),bar('o1-pro told to sound human, 2025',g('o1-pro, told to sound human, 2025')),bar('Claude Opus 5.6, 2026',now)],
 mixed=[bar('Human text before any AI edit',mx('GPT-4 rewrites human text','before')),bar('GPT-4 swapped some words',mx('GPT-4 swaps words in human text','after')),bar('GPT-4 polished the sentences',mx('GPT-4 polishes human sentences','after')),bar('GPT-4 rewrote it',mx('GPT-4 rewrites human text','after'))],
 all=[bar('human',[r for r in te if not r['y']]),bar('ai',[r for r in te if r['y']])])
json.dump(dict(bias=b,step=float(q),tests=T,fixtures=[dict(text=r['text'],score=r['v']) for r in now]),open(SITE+'measured.json','w'),ensure_ascii=False,indent=1)
for g,rs in T.items():
    for r in rs: print(f"{g:7}{r['name']:45}{r['n']:6}  people {r['human']/r['n']:6.1%}  grey {r['grey']/r['n']:6.1%}  AI {r['ai']/r['n']:6.1%} ({r['ai']})")
