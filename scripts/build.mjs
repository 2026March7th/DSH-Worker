import {build} from 'esbuild'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
await mkdir('dist',{recursive:true})
const common={bundle:true,minify:true,format:'esm',target:'es2022',legalComments:'none'}
const ui=await build({...common,entryPoints:['web/app.jsx'],jsx:'automatic',jsxImportSource:'preact',write:false})
const css=await build({...common,entryPoints:['web/app.css'],write:false})
const read=(f,enc='utf8')=>readFile(f,enc)
const files={
  '/':['text/html; charset=utf-8',await read('web/index.html')],
  '/app.css':['text/css; charset=utf-8',css.outputFiles[0].text],
  '/app.js':['text/javascript; charset=utf-8',ui.outputFiles[0].text]
}
for(const f of ['default.png','classic.png','ofm.svg','whale.svg']){
  const binary=f.endsWith('.png')
  files['/'+f]=[binary?'image/png':'image/svg+xml',await read('web/'+f,binary?'base64':'utf8')]
}
let licenses=''
for(const dir of ['vendor/dsh','vendor/harness','vendor/ofm',...['preact','lucide-preact','markdown-it','entities','linkify-it','mdurl','punycode.js','uc.micro','punycode','argparse'].map(n=>'node_modules/'+n)]){
  for(const name of ['LICENSE','LICENSE.md','LICENSE.txt','LICENSE-MIT.txt','LICENSE-MIT','LICENSE-MIT.md']){
    try{licenses+=dir+'\n'+await read(dir+'/'+name)+'\n\n';break}catch{}
  }
}
licenses+='OFM channel-pack\n'+await read('vendor/ofm/LICENSE-channel-pack.txt')+'\n'
licenses+='TRAE CN\n'+await read('vendor/ofm/LICENSE-trae.txt')+'\n'
files['/licenses.txt']=['text/plain; charset=utf-8',licenses]
await writeFile('dist/assets.json',JSON.stringify(files))
await build({...common,entryPoints:['src/worker.js'],outfile:'dist/worker.mjs',charset:'ascii'})
