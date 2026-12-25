"""Average the test results of several trainings, so no single lucky run ends up on the page.

Usage: python average.py run1/measured.json run2/measured.json ...
"""
import json,os,sys
SITE=os.path.dirname(os.path.abspath(__file__))+'/../'
ship=json.load(open(SITE+'measured.json'))
runs=[json.load(open(f))['tests'] for f in sys.argv[1:]]
out={}
for g,rows in runs[0].items():
    out[g]=[]
    for i,r in enumerate(rows):
        share=lambda k:[100*x[g][i][k]/x[g][i]['n'] for x in runs]
        mean=lambda v:round(sum(v)/len(v),2)
        ai=share('ai')
        out[g].append(dict(name=r['name'],n=round(sum(x[g][i]['n'] for x in runs)/len(runs)),human=mean(share('human')),grey=mean(share('grey')),ai=mean(ai),low=round(min(ai),2),high=round(max(ai),2)))
ship['tests']=out;ship['runs']=len(runs)
json.dump(ship,open(SITE+'measured.json','w'),ensure_ascii=False,indent=1)
