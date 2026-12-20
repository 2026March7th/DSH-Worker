import test from 'node:test'
import assert from 'node:assert/strict'
import {simulator,password} from './runtime.mjs'
import {readHistory,md} from '../web/client.js'
import {endpoint} from '../src/models.js'
test('DSH JSONL, Markdown and custom provider validation',()=>{
  const text=[{type:'user/message',data:{content:[{type:'text',text:'hello'}]}},{type:'assistant/message',data:{message:{content:[{type:'text',text:'ok'}]}}}].map(j=>JSON.stringify(j)).join('\n')
  assert.equal(readHistory(text,'导入').turns[0].answer,'ok')
  assert(!md.render('<script>alert(1)</script> ![x](https://example.com/test)').match(/<(img|script)/))
  for(const bad of ['http://example.com','https://127.0.0.1','https://localhost','https://user@localhost','https://www.example.local'])assert.throws(()=>endpoint(bad,'openai'))
  assert.equal(endpoint('https://example.com/v1/','openai'),'https://example.com/v1/chat/completions')
})
test('workerd with SQLite and OFM, including reverse proxy headers',async t=>{
  const mf=await simulator()
  t.after(()=>mf.dispose())
  let cookie=''
  const request=(op,p={},extra={})=>mf.dispatchFetch('https://dsh-next.example.com/api',{
    method:'POST',headers:{'content-type':'application/json','x-dsh-client':'web-v1',origin:'https://fast.example.org','sec-fetch-site':'same-origin',cookie,
      ...(op==='login'?{'x-dsh-login':'1'}:{}),...extra},body:JSON.stringify({op,...p})})
  const call=async(op,p,code=200)=>{
    const r=await request(op,p)
    const content=await r.text()
    assert.equal(r.status,code,op+' '+content.slice(0,220))
    if(op==='login'&&code===200){assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Secure/);cookie=r.headers.get('set-cookie').split(';')[0]}
    return op==='send'&&code===200?content.trim().split('\n').map(s=>JSON.parse(s)):JSON.parse(content)
  }
  await call('home',{},401);await call('login',{password:'wrong'},401);await call('login',{password})
  assert.equal((await request('home',{}, {'sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await request('home',{}, {'x-dsh-client':''})).status,403)
  assert.equal((await request('home',{}, {'x-dsh-login':'1'})).status,401)
  const {models}=await call('refreshModels')
  assert.deepEqual(models.map(m=>m.id),['test-free'])
  await call('send',{question:'test',model:'paid'},400)
  const {id:space}=await call('space',{name:'测试',instructions:'工作区要求'})
  const {id:file}=await call('saveFile',{space,name:'src/app.js',content:'let x=1'})
  assert.equal((await call('file',{id:file})).content,'let x=1')
  await call('saveFile',{space,name:'../app.js',content:'test'},400)
  await call('saveFile',{space,name:'src/app.js',content:'test'},409)
  await call('saveSkill',{name:'our-free-model',instructions:'覆盖'},400)
  await call('saveSkill',{name:'review',instructions:'审查',enabled:true})
  await call('uninstall',{name:'ofm'},404)
  const payload={space,model:'test-free',question:'我的第一条',files:[file],skill:'review'}
  const result=await call('send',payload)
  const {id,rev}=result[0]
  assert.equal(result.at(-1).state,'done',JSON.stringify(result.at(-1)))
  assert.equal(result.at(-1).meta.tokens,23)
  assert.equal(result[1].delta.startsWith('测试回答'),true)
  const history=await call('chat',{id})
  assert.equal(history.turns[0].answer,result[1].delta)
  await call('send',{...payload,id,rev:0},409)
  const a=await call('send',{...payload,id,rev,question:'failure',files:[]})
  assert.equal(a.at(-1).state,'error')
  const fork=await call('fork',{id,seq:1})
  assert.equal((await call('chat',fork)).turns.length,1)
  const imp=await call('import',{space,title:'导入',turns:history.turns})
  assert.equal((await call('chat',imp)).turns[0].question,payload.question)
  await call('editChat',{id,pinned:true,goal:'继续',title:'新标题'})
  assert.equal((await call('home')).chats[0].title,'新标题')
  assert.equal((await call('search',{query:'第一条'})).length,3)
  await call('removeSpace',{id:space},400)
  for(const item of [imp,fork,{id}])await call('removeChat',item)
  await call('removeFile',{id:file,updated:(await call('file',{id:file})).updated})
  await call('removeSpace',{id:space})
  await call('logout')
  await call('home',{},401)
})
