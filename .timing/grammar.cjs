// node grammar.cjs load|tokenize VSCODE_DIR EXT_DIR|none [nomd] [files...]
const fs=require('fs'),path=require('path'),{createRequire}=require('module');
const req=createRequire(path.resolve('package.json')); const {Registry,INITIAL,parseRawGrammar}=req('vscode-textmate'); const on=req('vscode-oniguruma');
const [mode,vs,ext,opt,...files]=process.argv.slice(2);
const map=new Map(); const extra=[];
for(const e of fs.readdirSync(vs)){let p;try{p=JSON.parse(fs.readFileSync(path.join(vs,e,'package.json'),'utf8'))}catch{continue}
 for(const g of p.contributes?.grammars??[]) map.set(g.scopeName,path.join(vs,e,g.path))}
if(ext!=='none') for(const g of JSON.parse(fs.readFileSync(path.join(ext,'package.json'),'utf8')).contributes.grammars){map.set(g.scopeName,path.join(ext,g.path)); if(g.injectTo) extra.push(g.scopeName)}
let n=0,bytes=0;
(async()=>{await on.loadWASM(fs.readFileSync(req.resolve('vscode-oniguruma/release/onig.wasm')));
 const reg=new Registry({onigLib:Promise.resolve({createOnigScanner:p=>new on.OnigScanner(p),createOnigString:s=>new on.OnigString(s)}),
  loadGrammar:async s=>{const f=map.get(s);if(!f)return null;const t=fs.readFileSync(f,'utf8');n++;bytes+=t.length;const g=parseRawGrammar(t,f);
   if(opt==='nomd'&&s==='shell.heredoc.injections')for(const x of g.patterns)x.patterns=x.patterns.filter(p=>p.contentName!=='text.html.markdown');return g},
  getInjections:s=>s==='source.shell'?extra:[]});
 let t=performance.now(); const g=await reg.loadGrammar('source.shell'); g.tokenizeLine2('echo hi',INITIAL); const load=performance.now()-t;
 if(mode==='load'){console.log(JSON.stringify({ms:load,n,kb:Math.round(bytes/1024)}));return}
 const run=ls=>{let st=INITIAL,worst=0;const t=performance.now();for(const l of ls){const a=performance.now();st=g.tokenizeLine2(l,st).ruleStack;worst=Math.max(worst,performance.now()-a)}return[performance.now()-t,worst]};
 const out={}; const L=4000, rep=(u,k=1)=>Array(k).fill(u.repeat(L/u.length|0));
 const S={ 'osquery config, 300 queries':["cat <<'JSON'",...Array(300).fill(['{ "query": "SELECT name, path FROM processes WHERE name = \'x\';", "interval": 60 },']).flat(),'JSON'], '300 <<< here-strings':Array(300).fill('v=$(/usr/bin/cut -d. -f1 <<< "$system_version" | /usr/bin/tr a b)'), 'plain 5,000 lines':Array(1250).fill(['if [[ -n "$x" ]]; then','  echo "value: ${x}" | sed "s/a/b/"','  /usr/bin/defaults read "$plist" key 2>/dev/null','fi']).flat(),
  '500 cat <<EOF heredocs':Array(500).fill(['cat <<EOF > "$out"','some text $x','more text','EOF']).flat(),
  '500 python3 <<EOF heredocs':Array(500).fill(['python3 - "$1" <<EOF','import json','print(json.dumps({"a": 1}))','EOF']).flat(),
  'unclosed <<PY + 5,000 lines':['python3 <<PY',...Array(5000).fill('echo "value: ${x}"')],
  '4,000 character line, words':rep('some words '), '4,000 character line, python3 - ':rep('python3 - '), "4,000 character line, python3 - 'a ":rep("python3 - 'a "), '4,000 character line, bash -s a ':rep('bash -s a '),'4,000 character line, cat <<PY > ':rep('cat <<PY > ')};
 for(const f of files) S[path.basename(f)+' ('+fs.readFileSync(f,'utf8').split('\n').length+' lines)']=fs.readFileSync(f,'utf8').split('\n');
 for(const[k,ls]of Object.entries(S)){try{run(ls)}catch(e){out[k]=-1;continue}const r=[];for(let i=0;i<(ls.length>1?9:7);i++)r.push(run(ls));r.sort((a,b)=>a[0]-b[0]);out[k]=+r[r.length>>1][0].toFixed(2)}
 console.log(JSON.stringify(out));
})();
