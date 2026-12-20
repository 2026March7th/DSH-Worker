import test from 'node:test'
import assert from 'node:assert/strict'
import {simulator,password} from './runtime.mjs'
import {ceiling} from '../src/storage.js'
import {partBytes} from '../src/file-codec.js'
async function start(t){
  const mf=await simulator()
  t.after(()=>mf.dispose())
  let cookie=''
  async function call(op,p={},expected=200){
    const r=await mf.dispatchFetch('https://site.example.org/api',{method:'POST',headers:{cookie,
      'content-type':'application/json','x-dsh-client':'web-v1',...(op==='login'?{'x-dsh-login':'1'}:{})},body:JSON.stringify({...p,op})})
    if(op==='login')cookie=r.headers.get('set-cookie').split(';')[0]
    const body=await r.text()
    assert([expected].flat().includes(r.status),op+' '+r.status+' '+body.slice(0,160))
    return op==='send'&&r.ok?body.trim().split('\n').map(JSON.parse):JSON.parse(body)
  }
  await call('login',{password})
  const db=await mf.getD1Database('DB')
  async function upload(data,props){
    const {token}=await call('beginFile',{kind:'text',...props,bytes:data.length})
    for(let pos=0;pos<data.length;pos+=partBytes){
      const block=data.subarray(pos,pos+partBytes)
      const result=await call('putFile',{token,pos,hex:block.toString('hex')})
      assert.equal(result.received,pos+block.length)
    }
    return call('finishFile',{token})
  }
  return {call,db,upload}
}
test('multipart binary round trip, partial transfer, stale versions and delete cleanup',async t=>{
  const {call,db,upload}=await start(t)
  const data=Buffer.alloc(2200007)
  for(let i=0;i<data.length;i++)data[i]=i%256
  const {id}=await upload(data,{name:'data/demo.bin',kind:'binary'})
  const home=await call('home'),file=home.files[0]
  assert.equal(file.bytes,data.length)
  assert.equal(home.storage.used,data.length)
  assert.equal(home.uploads.length,0)
  const parts=[]
  for(let pos=0;pos<data.length;pos+=partBytes){
    const {hex}=await call('readPart',{id,pos,updated:file.updated})
    parts.push(Buffer.from(hex,'hex'))
  }
  assert(data.equals(Buffer.concat(parts)))
  await call('moveFile',{id,name:'data/other.bin',updated:file.updated})
  await call('readPart',{id,updated:file.updated,pos:0},409)
  await call('removeFile',{id,updated:file.updated},409)
  const moved=(await call('home')).files[0]
  await call('removeFile',moved)
  assert.equal((await call('home')).storage.used,0)
  assert.equal((await db.prepare('SELECT count(*) AS c FROM file_part').first()).c,0)
})
test('5 MB boundary, all spaces, concurrent full reservations, cancellation and timeout',async t=>{
  const {call,db}=await start(t)
  const {id:space}=await call('space',{name:'B'})
  const begin=(name,bytes,other,code)=>call('beginFile',{name,kind:'text',space:other,bytes},code)
  await begin('over',ceiling,space,413)
  const attempts=await Promise.all(['default',space].map(v=>begin('test',ceiling-1,v,[200,413])))
  assert.equal(attempts.filter(v=>v.token).length,1)
  let home=await call('home')
  assert.equal(home.storage.available,0)
  assert.equal(home.storage.used,ceiling-1)
  await call('saveFile',{name:'one',content:'x'},413)
  await begin('one',1,space,413)
  await call('cancelFile',{token:home.uploads[0].token})
  const {token}=await begin('next',7,space)
  await call('putFile',{token,pos:0,hex:'00'},400)
  await call('finishFile',{token},409)
  await db.prepare('UPDATE file_upload SET touched=0').run()
  assert.equal((await call('home')).storage.used,0)
  await call('putFile',{token,pos:0,hex:'00'},409)
})
test('at the reserve only metadata, cancellation and deletion remain available',async t=>{
  const {call,db,upload}=await start(t)
  const {id}=await upload(Buffer.from('hello'),{name:'t'})
  await call('saveFile',{name:'inline',content:'x'})
  const {token}=await call('beginFile',{bytes:1,name:'other',kind:'text'})
  await db.prepare('UPDATE file_upload SET bytes=? WHERE committed=0').bind(ceiling-6).run()
  const {files,storage}=await call('home')
  assert(storage.locked)
  const file=files.find(v=>v.id===id)
  for(const [op,props] of [['saveFile',{name:'x',content:''}],['file',{id}],['file',{id:files.find(f=>!f.multipart).id}],
    ['moveFile',{...file,name:'new'}],['newFolder',{name:'new'}],['readPart',{...file,pos:0}],
    ['putFile',{token,pos:0,hex:'00'.repeat(partBytes)}],['send',{files:[id],question:'hello',model:'test-free'}]]){
    await call(op,props,413)
  }
  await call('removeFile',file)
  await call('cancelFile',{token})
  await call('saveFile',{name:'free',content:'yes'})
})
test('nested folders, revisions, text and image attachment, backup detection',async t=>{
  const {call,upload}=await start(t)
  await call('newFolder',{name:'资料'})
  const {id}=await upload(Buffer.from('作品'.repeat(90000)),{name:'资料/大文件.md'})
  assert.equal((await call('file',{id})).content.length,180000)
  const before=(await call('home')).files
  const folder=before.find(f=>f.kind==='folder')
  await call('removeFile',folder,409)
  await call('moveFile',{...folder,name:'新目录'})
  const after=(await call('home')).files
  const file=after.find(f=>f.id===id)
  assert.equal(file.name,'新目录/大文件.md')
  assert.equal(after.find(f=>f.kind==='folder').name,'新目录')
  await upload(Buffer.from('新版本'),file)
  assert.equal((await call('file',{id})).content,'新版本')
  const img=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(560000)])
  const photo=await upload(img,{name:'image.png',kind:'image'})
  assert.equal((await call('file',photo)).content,'data:image/png;base64,'+img.toString('base64'))
  await call('refreshModels')
  assert.equal((await call('send',{files:[id],question:'test',model:'test-free'})).at(-1).state,'done')
  const data=Buffer.from('{"format":"channel-pack/backup","credentials":{}}')
  const {token}=await call('beginFile',{name:'account.json',kind:'text',bytes:data.length})
  await call('putFile',{token,pos:0,hex:data.toString('hex')},400)
})
