"""Turn every source into passages of 100-180 words with a label, a kind and a group used for splitting."""
import json,re,glob,os,csv,collections,random,sys
csv.field_size_limit(10**9); random.seed(int(os.environ.get('SEED','7')))
D=os.environ.get('DATA','data').rstrip('/')+'/'
HERE=os.path.dirname(os.path.abspath(__file__))
def norm(t):
    t=t.replace('\u2019',"'").replace('\u2018',"'").replace('\u201c','"').replace('\u201d','"').replace('\u00a0',' ')
    t=re.sub(r'[\u2013\u2014\u2212]','-',t).replace('``','"').replace("''",'"').replace('\u2026','...')
    t=re.sub(r'[*_#`]+','',t)
    return re.sub(r'\s+',' ',t).strip()
def passages(t,lo=100,hi=180):
    out=[];cur=[];n=0
    for s in re.split(r'(?<=[.!?\u2026])\s+',re.sub(r'\s+',' ',t).strip()):
        w=len(s.split())
        if w>hi:
            continue
        if n+w>hi and n>=lo: out.append(' '.join(cur));cur=[];n=0
        cur.append(s);n+=w
        if n>=140: out.append(' '.join(cur));cur=[];n=0
    if n>=lo: out.append(' '.join(cur))
    return out
rows=[]
def add(text,label,kind,group,maker='',show=False,cite='',cap=3):
    p=passages(text)
    if len(p)>cap: p=random.sample(p,cap)
    for x in p: rows.append(dict(text=norm(x),disp=x,y=label,kind=kind,group=group,maker=maker,show=show,cite=cite))
def rd(p):
    return open(p,encoding='utf8',errors='ignore').read()
G=D+'ghostbuster-data/'
for dom,kind in (('essay','Student essay'),('wp','Short story'),('reuter','News report')):
    for sub in sorted(os.listdir(G+dom)):
        if sub=='prompts': continue
        for f in sorted(glob.glob(f'{G}{dom}/{sub}/**/*.txt',recursive=True)):
            if 'logprobs' in f: continue
            i=os.path.splitext(os.path.basename(f))[0]
            if dom=='reuter': i=os.path.basename(os.path.dirname(f))+'/'+re.sub(r'newsML.*','',i)
            y=int(sub!='human')
            if y and random.random()>(.42 if sub!='claude' else 1): continue
            add(rd(f),y,kind,f'gb-{dom}-{i}',{'claude':'Claude, 2023'}.get(sub,'ChatGPT, 2023') if y else '',bool(y),'Ghostbuster data, CC BY 3.0',cap=2)
O={'ets':('Exam essay, non-native writer',0),'lang8':('Learner journal, non-native writer',0),'pelic':('Class essay, non-native writer',1),'toefl91':('Exam essay, non-native writer',0),'bawe':('University coursework',0)}
for s,(k,sh) in O.items():
    for f in sorted(glob.glob(f'{G}other/{s}/**/*.txt',recursive=True)):
        if 'logprobs' in f: continue
        add(rd(f),0,k,f'{s}-{os.path.basename(f)}','',bool(sh),'PELIC, University of Pittsburgh, CC BY-NC-ND 4.0' if sh else '',cap=2)
S=HERE+'/../../packages/eval/corpora/seed/'
K={'18f':'Government blog post','elife':'Research abstract','fiction':'Published fiction, before 1925','ewt-email':'Work email'}
for f,k in K.items():
    for l in open(S+f+'.jsonl'):
        r=json.loads(l); add(r['text'],0,k,r['id'],'',f!='ewt-email',r['source']+', '+r['licence'],cap=6)
for l in open(S+'liang2023.jsonl'):
    r=json.loads(l)
    if '/toefl/' in r['id']: continue  # already in toefl91
    k={'essay':'School essay' if r['label']=='human' else 'Student essay','academic':'Research abstract'}[r['genre']]
    add(r['text'],int(r['label']=='ai'),k,r['id'].split('/')[0]+'-'+r['id'].split('/')[-1],'ChatGPT, 2023' if r['label']=='ai' else '',r['label']=='ai','Liang et al. 2023, MIT')
hd=json.load(open(D+'human_detectors/human_detectors.json'))
M={'gpt-4o':'GPT-4o, 2024','paraphrased_gpt-4o':'GPT-4o, reworded, 2024','claude':'Claude 3.5, 2024','o1-pro':'o1-pro, 2025','humanized_o1-pro':'o1-pro, told to sound human, 2025'}
for r in hd.values():
    y=int(r['ground_truth']!='Human-written')
    add(r['article'],y,'Magazine article','hd-'+r['title'][:60],M[r['generation_model']] if y else '',bool(y),'Russell et al. 2025, MIT',cap=6)
seen=set()
for r in csv.DictReader(open(D+'human-detection/data/roft.csv')):
    if r['dataset']!='Presidential Speeches' or r['model']!='human' or r['generation'] in seen: continue
    seen.add(r['generation'])
    add((r['prompt_body']+' '+r['gen_body']).replace('_SEP_',' '),0,'Presidential speech','sp-'+r['prompt'],'',True,'US presidential speech, public domain, via RoFT',cap=2)
have={r['group'].split('/')[-1] for r in rows if r['group'].startswith('18f')}
for f in sorted(glob.glob(D+'18f/content/posts/*.md')):
    i=os.path.basename(f)[:-3]
    if i in have or i[:4]>'2021': continue
    t=rd(f); t=re.sub(r'^---.*?\n---','',t,flags=re.S); t=re.sub(r'\{[%{].*?[%}]\}','',t,flags=re.S); t=re.sub(r'<[^>]+>','',t); t=re.sub(r'!\[[^\]]*\]\([^)]*\)','',t); t=re.sub(r'\[([^\]]*)\]\([^)]*\)',r'\1',t)
    ps=[p for p in re.split(r'\n\s*\n',t) if len(p.split())>25 and not re.match(r'\s*([-*#|>]|\d+\.)',p) and p.strip()[-1:] in '.!?']
    add(' '.join(ps),0,'Government blog post','18f/'+i,'',True,'18F blog, '+i[:4]+', CC0',cap=2)
for i,(k,t) in enumerate(json.load(open(HERE+'/now.json'))):
    rows.append(dict(text=norm(t),disp=t,y=1,kind=k,group=f'now-{i}',maker='Claude Opus 5.6, 2026',show=True,cite='Written for this test, December 2026'))
T={'gpt4_complete':('HWT','Person starts, GPT-4 finishes'),'gpt4_polish_token':('HWT','GPT-4 swaps words in human text'),'gpt4_polish_sentence':('HWT','GPT-4 polishes human sentences'),'gpt4_rewrite':('HWT','GPT-4 rewrites human text'),'gpt4_humanize':('MGT','AI text made to sound human')}
mix=[]
for f,(src,name) in T.items():
    for r in json.load(open(D+'MixSet/data/MixSet/separated_files/'+f+'.json')):
        for col,tag in ((src+'_sentence','before'),(f+'_output','after')):
            v=r[col]; v=v if isinstance(v,str) else ' '.join(v) if isinstance(v,list) else str(v)
            p=passages(v)
            if p: mix.append(dict(id=r['id'],op=name,when=tag,cat=r['category'],text=norm(p[0])))
json.dump(mix,open('mix.json','w')); print('mix',collections.Counter((m['op'],m['when']) for m in mix))
json.dump(rows,open('rows.json','w'))
print(len(rows)); c=collections.Counter((r['y'],r['kind'],r['maker']) for r in rows)
for k,v in sorted(c.items()): print(k,v)
