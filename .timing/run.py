import subprocess,json,statistics as st,sys,glob
vs,main,here=sys.argv[1:4]; files=sys.argv[4:]
def r(*a): return json.loads(subprocess.check_output(['node',*a],text=True))
V={'no extension':('none','-'),'main':(main,'-'),'branch':(here,'-'),'branch without MARKDOWN':(here,'nomd'),'layers':('.timing/layers','-')}
res={k:[] for k in V}
for i in range(12):
    for k,(e,o) in V.items(): res[k].append(r('.timing/grammar.cjs','load',vs,e,o))
print('LOAD of the shell grammar, ms, median of 12 fresh processes')
for k,x in res.items(): m=[y['ms'] for y in x]; print(f'  {k:26}{st.median(m):7.1f}  ({min(m):.1f} to {max(m):.1f})  {x[0]["n"]} grammars {x[0]["kb"]} KB')
res={k:[r('.timing/grammar.cjs','tokenize',vs,*V[k],*files) for i in range(3)] for k in ('no extension','main','branch','layers')}
print('TOKENIZE, ms, warmed up'); 
for s in res['main'][0]: print(f'  {s:44}',*(f'{k}: {st.median(x[s] for x in res[k]):8.2f}' for k in res))
print('EXTENSION, ms: load bundle, activate, validate big script, first Python heredoc, 600 heredocs')
for k,b in (('main',main),('branch',here)):
    x=[r('.timing/ext.cjs',b+'/dist/extension.js',files[0]) for i in range(9)]; print(f'  {k:8}',[round(st.median(y[i] for y in x),1) for i in range(5)])
