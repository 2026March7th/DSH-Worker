import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {readFile} from 'node:fs/promises'
import {hash} from '../src/util.js'
const secret=(await readFile('.dev.vars','utf8')).match(/^PASSWORD_HASH=([a-f0-9]{64})$/m)?.[1]
if(!secret)throw Error('请先运行 node scripts/password.mjs 初始化本机密码')
const server=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:8787,modules:true,scriptPath:'dist/worker.mjs',
  compatibilityDate:'2026-12-16',compatibilityFlags:['global_fetch_strictly_public'],
  bindings:{PASSWORD_HASH:secret,POOL_KEY:await hash('dev-only:'+secret)},d1Databases:['DB'],d1Persist:'.local/database'
}))
try{
 const db=await server.getD1Database('DB')
 for(const sql of (await readFile('schema.sql','utf8')).split(';').filter(q=>q.trim()))await db.prepare(sql).run()
 console.log('本机地址',String(await server.ready),'，数据保存在 .local/database，与云端隔离。')
 if(process.argv.includes('--check')){
   const response=await server.dispatchFetch('http://127.0.0.1:8787/')
   if(!response.ok)throw Error('本地启动失败')
   await server.dispose()
 }else{
   for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.dispose())
 }
}catch(error){await server.dispose();throw error}
