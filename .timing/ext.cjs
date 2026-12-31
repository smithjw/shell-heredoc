// node ext.cjs BUNDLE file: time to load the extension, activate it, and validate a script the first and second time
const Module=require('module'),fs=require('fs'),path=require('path');const d={dispose(){}};let got;
const doc=t=>{const l=t.split('\n');return{languageId:'shellscript',version:1,uri:{toString:()=>'file:///x.sh'},lineCount:l.length,lineAt:i=>({text:l[i]})}};
const vscode={languages:{createDiagnosticCollection:()=>({set:(_,x)=>got=x,delete(){},clear(){},dispose(){}})},Range:class{},Diagnostic:class{constructor(r,m){this.message=m}},DiagnosticSeverity:{},workspace:{textDocuments:[],getConfiguration:()=>({get:()=>undefined}),onDidOpenTextDocument:()=>d,onDidChangeTextDocument:()=>d,onDidSaveTextDocument:()=>d,onDidCloseTextDocument:()=>d,onDidChangeConfiguration:()=>d},window:{onDidChangeActiveTextEditor:()=>d},commands:{registerCommand:()=>d}};
const o=Module._load;Module._load=function(r){return r==='vscode'?vscode:o.apply(this,arguments)};
(async()=>{const T=[];const t=async f=>{const a=performance.now();const r=await f();T.push(+(performance.now()-a).toFixed(1));return r};
const e=await t(()=>require(path.resolve(process.argv[2])));await t(()=>e.activate({subscriptions:[]}));const c=vscode.languages.createDiagnosticCollection();
const big=doc(fs.readFileSync(process.argv[3],'utf8')),py=doc('python3 <<PY\nprint(1)\nPY'),all=doc(Array(300).fill('cat <<JSON\n{"a": $x}\nJSON\ncat <<YAML\na: 1\nYAML').join('\n'));
await t(()=>e.validateDoc(big,c,true));await t(()=>e.validateDoc(py,c,true));await t(()=>e.validateDoc(all,c,true));console.log(JSON.stringify(T))})();
