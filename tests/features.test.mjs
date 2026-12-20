import test from 'node:test'
import assert from 'node:assert/strict'
import {Response} from 'miniflare'
import {simulator,password} from './runtime.mjs'
import {readBackup} from '../vendor/ofm/backup.js'
import {endpoint} from '../src/models.js'
import {outputParts} from '../src/stream-output.js'
import presets from '../vendor/ofm/providers.json' with {type:'json'}

async function setup(t,inspect){
  const mf=await simulator(inspect)
  t.after(()=>mf.dispose())
  let cookie=''
  const call=async(op,props={},expected=200)=>{
    const r=await mf.dispatchFetch('https://site.example.org/api',{method:'POST',headers:{cookie,'x-dsh-client':'web-v1','Content-Type':'application/json',...(op==='login'?{'x-dsh-login':'1'}:{})},body:JSON.stringify({op,...props})})
    if(op==='login')cookie=r.headers.get('set-cookie').split(';')[0]
    const raw=await r.text()
    assert(!/fake-new|fake-test|access_token|refresh_token|sealed|untrusted\.invalid/.test(raw))
    assert([expected].flat().includes(r.status),op+' '+r.status+' '+raw.slice(0,200))
    return op==='send'&&r.ok?raw.trim().split('\n').map(x=>JSON.parse(x)):JSON.parse(raw)
  }
  await call('login',{password})
  call.db=()=>mf.getD1Database('DB')
  return call
}
const sse=(...events)=>new Response(events.map(([event,value])=>'event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}})
async function traePool(t,reply,n=4){
  const calls=[]
  const call=await setup(t,async(url,req)=>{
    if(url.pathname.endsWith('/batch_get_detail_param'))return Response.json({function_configs:[{function:'solo_agent',config_info_list:[
      {config_name:'a',reasoning_effort_config:{options:['high','light']}}
    ]}]})
    if(url.pathname.endsWith('/llm_utils_chat')){
      const uid=req.headers.get('x-uid')
      const body=await req.clone().json()
      calls.push({uid,body})
      return reply(uid,calls.length,body)
    }
  })
  const rows=Array.from({length:n},(_,i)=>({label:'Test '+i,provider:'trae',expires:0,until:0,
    grant:{uid:'acct'+i,device_id:String(1000+i),access_token:'fake-new'}}))
  await call('poolImport',{confirmed:true,rows})
  const accounts=(await call('home')).accounts
  for(const {id} of accounts)await call('poolSync',{id})
  const send=props=>call('send',{ordered:true,confirmed:true,model:'a',account:accounts[0].id,reasoningEffort:'high',question:'hi',...props})
  return {call,calls,accounts,send}
}
test('ordered TRAE tries another eligible account before output and persists a single turn, keeping reasoning out of history',async t=>{
  const {calls,call,accounts,send}=await traePool(t,(uid,n)=>{
    if(n===1)return sse(['error',{code:4008}])
    if(n===2)return Response.json({code:4011})
    return sse(['output',{reasoning_content:'公开的'}],['output',{reasoning_content:'示例',response:'回答'}],['done',{}])
  })
  const result=await send()
  const final=result.at(-1)
  assert.equal(final.state,'done')
  assert.deepEqual(calls.map(c=>c.uid),['acct0','acct1','acct2'])
  assert(calls.every(c=>c.body.config_name==='a'&&c.body.reasoning_effort==='high'))
  assert.deepEqual(final.meta.switches,[4008,4011])
  assert.equal(final.routedTo,accounts[2].id)
  assert.equal(result.filter(m=>m.tid).length,1)
  assert.equal(result.map(m=>m.reasoning).join(''),'公开的示例')
  assert.equal(result.map(m=>m.delta).join(''),'回答')
  const {turns,chat}=await call('chat',{id:result[0].id})
  assert.equal(turns.length,1)
  assert.equal(turns[0].reasoning,'公开的示例')
  assert.equal(turns[0].answer,'回答')
  assert.equal(turns[0].meta.reasoning,undefined)
  await send({id:chat.id,rev:chat.rev,question:'second'})
  assert(!JSON.stringify(calls.at(-1).body.messages).includes('公开的示例'))
  assert(JSON.stringify(calls.at(-1).body.messages).includes('回答'))
})
test('pinned, explicit wait, refusal, partial output and tools cannot cause a second request',async t=>{
  let response
  const {send,calls}=await traePool(t,()=>response,2)
  for(const [value,ordered] of [
    [sse(['error',{code:4008}]),false],
    [sse(['error',{code:4011}]),false],
    [sse(['error',{code:1005}]),true],
    [sse(['output',{response:'部分回答'}],['error',{code:4008}]),true],
    [sse(['output',{reasoning_content:'可见的说明'}],['error',{code:4011}]),true],
    [sse(['output',{tool_calls:[{id:'test'}]}],['error',{code:4008}]),true],
    [Response.json({code:4011},{status:403}),true],
    [Response.json({code:4011},{status:429}),true],
    [Response.json({code:4011},{headers:{'Retry-After':'15'}}),true]
  ]){
    response=value
    const before=calls.length,result=await send({ordered})
    assert.equal(result.at(-1).state,'error')
    assert.equal(calls.length,before+1)
    assert.equal(result.at(-1).meta.switches,undefined)
  }
})
test('ordered requests cap attempts at three, ignore hidden and disabled models, and skip a recently empty account',async t=>{
  const {send,calls,call,accounts}=await traePool(t,()=>sse(['error',{code:4008}]),5)
  let result=await send()
  assert.equal(result.at(-1).state,'error')
  assert.equal(result.at(-1).meta.traeEmpty,true)
  assert.deepEqual(calls.map(c=>c.uid),['acct0','acct1','acct2'])
  calls.length=0
  await send({account:accounts[3].id})
  assert.deepEqual(calls.map(c=>c.uid),['acct3','acct4','acct0'])
  await call('poolToggle',{id:accounts[1].id,enabled:false})
  await call('poolVisibility',{id:accounts[2].id,model:'a',hidden:true})
  const db=await call.db()
  await db.prepare('UPDATE ofm_account SET credits=0,checked=? WHERE id=?').bind(Date.now(),accounts[0].id).run()
  await db.prepare('UPDATE ofm_account SET models=? WHERE id=?').bind(JSON.stringify([{id:'a',efforts:['light']}]),accounts[3].id).run()
  calls.length=0
  result=await send()
  assert.deepEqual(calls.map(c=>c.uid),['acct4'])
  assert.deepEqual(result.at(-1).meta.switches,['empty'])
})
test('compatible streams use published summaries only as fallback and ignore opaque details',()=>{
  const part={reasoning_details:[{type:'reasoning.encrypted',data:'opaque'},{type:'reasoning.summary',summary:'说明'}]}
  const read=()=>outputParts({choices:[{delta:part}]}).reasoning
  assert.equal(read(),'说明')
  part.reasoning_content='可见内容'
  assert.equal(read(),'可见内容')
  delete part.reasoning_content
  part.reasoning_details.pop()
  assert.equal(read(),undefined)
})
test('custom streams expose only published text fields and cap long thinking separately',async t=>{
  const call=await setup(t,url=>url.pathname.endsWith('/messages')?
    sse(['content_block_delta',{type:'content_block_delta',delta:{type:'thinking_delta',thinking:'摘要'}}],
        ['content_block_delta',{type:'content_block_delta',delta:{type:'signature_delta',signature:'fake-test'}}],
        ['content_block_delta',{type:'content_block_delta',delta:{type:'text_delta',text:'内容'}}],
        ['message_stop',{type:'message_stop'}]):
    Response.json({choices:[{message:{reasoning_content:'测'.repeat(33000),content:'内容',encrypted_content:'fake-test'}}]}))
  for(const kind of ['anthropic','openai']){
    const results=await call('send',{question:'hi',model:'demo',provider:{base:'https://example.org/v1',kind},confirmed:true})
    assert.equal(results.at(-1).state,'done')
    assert.equal(results.map(v=>v.delta).join(''),'内容')
    assert.equal(results.map(v=>v.reasoning).join(''),kind==='openai'?'测'.repeat(32000):'摘要')
    assert.equal(!!results.at(-1).meta.reasoningTruncated,kind==='openai')
  }
})
test('legacy effort preferences never override model defaults',async t=>{
  const sent=[]
  const call=await setup(t,async(url,req)=>{
    if(url.pathname.endsWith('/chat/completions'))sent.push(await req.clone().json())
  })
  const entry=(await call('home')).models.find(m=>m.id==='kilo-auto/free')
  assert(entry.efforts.includes('high'))
  for(const [mode,effort] of [['agent','high'],['ptc','low'],['minimal',undefined]]){
    const res=await call('send',{mode,model:entry.id,effort,question:'hi'})
    assert.equal(res.at(-1).state,'done')
    assert.equal(res.at(-1).meta.effort,undefined)
  }
  assert.equal(sent.length,3)
  for(const body of sent){
    assert.equal(body.model,entry.id)
    for(const key of ['effort','reasoning','reasoning_effort','thinking'])assert(!Object.hasOwn(body,key))
  }
})
test('TRAE saved catalogs round trip exact effort choices, including Max, rejecting stale choices before chat',async t=>{
  const sent=[]
  let options=['light',{openclawLevel:'extra_high',level:'high'}]
  const call=await setup(t,async(url,req)=>{
    if(url.pathname.endsWith('/batch_get_detail_param'))return Response.json({function_configs:[
      {function:'solo_agent',config_info_list:[
        {config_name:'a',reasoning_effort_config:{options,default_level:'light'},
          context_window_tokens:{dev:128000,max:256000},model_detail_list:[{model_name:'cn__dev'},{model_name:'cn__max'}]},
        {config_name:'fixed',reasoning_effort_config:{options,support_thinking:false}}]}]})
    if(url.pathname.endsWith('/llm_utils_chat'))sent.push(await req.clone().json())
  })
  const grant={uid:'test',device_id:'desktop',access_token:'fake-new'}
  await call('poolImport',{confirmed:true,rows:[{provider:'trae',label:'Test',grant,expires:Date.now()+86400000,until:0}]})
  const {id}=(await call('home')).accounts[0]
  await call('poolSync',{id})
  const [normal,max,fixed]=(await call('home')).accounts[0].models
  assert.deepEqual(normal.efforts,['light','extra_high'])
  assert.equal(normal.effortDefault,'light')
  assert.deepEqual(max.efforts,normal.efforts)
  assert.deepEqual(fixed.efforts,[])
  const base={question:'hi',account:id,model:'a',confirmed:true}
  for(const [model,mode,reasoningEffort] of [['a','agent','light'],['a-max','ptc','extra_high'],['a','minimal',undefined]]){
    const events=await call('send',{...base,model,mode,reasoningEffort})
    assert.equal(events.at(-1).state,'done')
    assert.equal(events.at(-1).meta.effort,reasoningEffort)
    assert.equal(sent.at(-1).reasoning_effort,reasoningEffort)
    assert.equal(sent.at(-1).reasoning,undefined)
  }
  assert.equal(sent[1].model_selection_strategy,'max')
  await call('send',{...base,model:'fixed',reasoningEffort:'light'},409)
  for(const invalid of ['high','disabled',{level:'light'},null])await call('send',{...base,reasoningEffort:invalid},409)
  options=['light']
  await call('poolSync',{id})
  await call('send',{...base,reasoningEffort:'extra_high'},409)
  assert.equal(sent.length,3)
})
test('Kilo builtin and account models send only declared reasoning controls',async t=>{
  const sent=[]
  const call=await setup(t,async(url,req)=>{
    if(url.pathname.endsWith('/models'))return Response.json({data:[
      {id:'test/free',isFree:true,supported_parameters:['reasoning']},{id:'plain/free',isFree:true}]})
    if(url.pathname.endsWith('/chat/completions'))sent.push(await req.clone().json())
  })
  const base={question:'hi',model:'kilo-auto/free'}
  await call('send',{...base,reasoningEffort:'high'})
  await call('send',{...base,reasoningEffort:'disabled'},409)
  await call('refreshModels')
  await call('send',{...base,model:'test/free',reasoningEffort:'disabled'})
  await call('send',{...base,model:'plain/free',reasoningEffort:'low'},409)
  const {id}=await call('poolAdd',{provider:'kilo',confirmed:true,label:'Kilo',key:'fake-test'})
  await call('poolSync',{id})
  const entry=(await call('home')).accounts[0].models.find(m=>m.id==='test/free')
  assert.deepEqual(entry.efforts,['disabled','low','medium','high'])
  await call('send',{...base,account:id,confirmed:true,model:entry.id,reasoningEffort:'medium'})
  await call('send',{...base,provider:{kind:'openai',base:'https://example.org/v1'},confirmed:true,reasoningEffort:'medium'},409)
  assert.deepEqual(sent.map(v=>v.reasoning),[{effort:'high'},{enabled:false},{effort:'medium'}])
  assert(sent.every(v=>v.reasoning_effort===undefined))
})
test('OpenAI compatible catalogs reuse the exact base, never forward browser cookies or follow redirects',async t=>{
  const seen=[]
  const call=await setup(t,async(url,req)=>{
    seen.push([url.href,req.method,req.headers.get('authorization')==='Bearer fake-test',req.headers.has('cookie')])
    if(url.pathname==='/bad/models')return new Response('fake-test',{status:403})
    if(url.pathname==='/redirect/models')return new Response(null,{status:307,headers:{Location:'https://other.example.org/v1/models'}})
    if(url.pathname==='/empty/models')return Response.json({error:'fake-test'})
    return Response.json({data:[{id:'demo/a',owned_by:'fake-test'},{id:'demo/a'},null,{id:'x'.repeat(151)},'demo-b']})
  })
  const lookup=(base,status=200,confirmed=true)=>call('listCustomModels',{confirmed,provider:{kind:'openai',key:'fake-test',base}},status)
  await lookup('https://example.org/v1',400,false)
  for(const value of ['http://example.org','https://site.example.org/v1','https://localhost/v1','https://example.org/v1?key=1'])
    await lookup(value,400)
  assert.equal(seen.length,0)
  for(const base of ['https://example.org/gateway/v1/','https://example.org/gateway/v1/chat/completions/']){
    assert.deepEqual((await lookup(base)).models,['demo/a','demo-b'])
    assert.deepEqual(seen.at(-1),['https://example.org/gateway/v1/models','GET',true,false])
  }
  for(const path of ['bad','redirect','empty'])await lookup('https://example.org/'+path,502)
  assert.equal(seen.length,5)
  assert.equal((await call('home')).chats.length,0)
})
test('custom OpenAI chat sends the selected model and key and receives the SSE result',async t=>{
  const sent=[]
  const call=await setup(t,async(url,req)=>{
    sent.push({url:url.href,body:await req.clone().json(),valid:req.headers.get('authorization')==='Bearer fake-test'})
    return new Response('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: {"choices":[{"delta":{"content":"!"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      {headers:{'Content-Type':'text/event-stream'}})
  })
  for(const base of ['https://api.openai.com','https://example.org/openai/v1/chat/completions']){
    const result=await call('send',{model:'test-model',question:'hi',confirmed:true,provider:{kind:'openai',base,key:'fake-test'}})
    assert.equal(result.at(-1).state,'done')
    assert.equal(result.map(v=>v.delta).join(''),'Hello!')
    const {valid,body}=sent.at(-1)
    assert(valid&&body.stream&&body.model==='test-model')
    assert.equal(body.messages.at(-1).content,'hi')
  }
  assert.equal(sent[0].url,'https://api.openai.com/v1/chat/completions')
  assert.equal(sent[0].body.max_completion_tokens,8192)
  assert.equal(sent[0].body.max_tokens,undefined)
  assert.equal(sent[1].url,'https://example.org/openai/v1/chat/completions')
  assert.equal(sent[1].body.max_tokens,8192)
  const db=await call.db()
  assert(!JSON.stringify((await db.prepare('SELECT * FROM turn').all()).results).includes('fake-test'))
})
test('system prompt always gets server byte counts for all modes and spaces',async t=>{
  const call=await setup(t)
  await call('refreshModels')
  const space='default',name='sample.txt'
  const check=async(mode,size)=>{
    const res=await call('send',{question:'file',mode,model:'test-free',storage:{used:999}})
    assert.equal(res.at(-1).state,'done')
    const answer=res.map(v=>v.delta||'').join('')
    assert(answer.includes('已用 '+size+' 字节，总上限 400000000 字节（400 MB），剩余 '+(400000000-size)+' 字节'))
    assert(answer.includes('保留最后 5 MB')&&answer.includes('最多可新增 '+(395000000-size-1))&&!answer.includes('你好'))
  }
  const {id}=await call('saveFile',{space,name,content:'你好'})
  await check('agent',6)
  const file=async()=>(await call('home')).files.find(v=>v.id===id)
  await call('saveFile',{space,name,id,updated:(await file()).updated,content:'😀'})
  await check('ptc',4)
  await call('removeFile',{id,updated:(await file()).updated})
  await check('minimal',0)
})
test('channel import, model controls, manual sign-in lock and truthful outcomes',async t=>{
  const log=[],claimed=new Set()
  const call=await setup(t,async(u,req)=>{
    log.push(u.host+u.pathname)
    const path=u.pathname,uid=req.headers.get('x-device-id')
    const ok=data=>Response.json({code:0,data})
    if(path.endsWith('/checkin_credits/status')){
      if(uid==='failed')return new Response('fake-test',{status:401})
      if(uid==='unknown')return ok({})
      return ok({enable:true,checked_in:claimed.has(uid)||uid==='done',credits:20,streak_days:3})
    }
    if(path.endsWith('/checkin_credits/claim')){
      if(uid==='lost')return new Response('fake-test',{status:502})
      claimed.add(uid)
      return ok({})
    }
    if(u.host.startsWith('agent.minimax.')){
      if(path.endsWith('/models'))return ok({providers:[{providerId:'minimax',config:{models:{A:{name:'Mini'},B:{disabled:true}}}}]})
      if(path.endsWith('/credit/details'))return ok({details:[{remaining_amount:40},{remaining_amount:2}]})
      if(path.endsWith('/signin/status'))return ok({days:[{is_today:true,status:u.host.endsWith('.io')?3:2}]})
      if(path.endsWith('/signin/claim'))return ok({claim_result:1,points:15})
      if(path.endsWith('/messages')){
        const body=await req.json()
        if(!body.system?.includes('文件容量')||req.headers.get('Authorization')!=='Bearer fake-new')return new Response('',{status:403})
        return new Response('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Mini"}}\n\ndata: {"type":"message_stop"}\n\n',{headers:{'Content-Type':'text/event-stream'}})
      }
    }
    if(u.host==='lobsterai-server.youdao.com'){
      if(path.endsWith('/available'))return ok([{modelId:'local',modelName:'Lobster'}])
      if(path.endsWith('/profile-summary'))return ok({creditItems:[{creditsRemaining:20}]})
      if(path.endsWith('/slot'))return ok({slotState:'available',activity:{activityCode:'daily',configRevision:2}})
      if(path.endsWith('/context'))return ok({state:{claimedToday:false},actions:['check_in']})
      if(path.endsWith('/check_in'))return ok({result:{success:true,creditsGranted:4}})
    }
  })
  const backup={format:'channel-pack/backup',version:1,credentials:{},accounts:[]}
  for(const [i,uid] of ['trae','minimax','minimaxintl','lobsterai','failed','lost','done','unknown','disabled','ignored'].entries()){
    backup.accounts.push({provider:i<4||uid==='ignored'?uid:'trae',credentialRef:uid,enabled:uid!=='disabled'})
    backup.credentials[uid]=JSON.stringify({uid,device_id:uid,access_token:'fake-new',api_host:'https://untrusted.invalid',webhook:'untrusted'})
  }
  const {rows,skipped}=readBackup(backup,'all')
  assert.equal(skipped,1);assert(!JSON.stringify(rows).includes('untrusted'))
  assert.equal((await call('poolImport',{rows,confirmed:true})).inserted,9)
  const list=async()=>(await call('home')).accounts
  const [a,cn,intl,l,fail,lost,done,unknown,off]=await list()
  const act=(item,props={},status)=>call('poolCheckin',{id:item.id,confirmed:true,...props},status)
  await act(a,{confirmed:false},400)
  await act(off,{},400)
  assert.equal(log.length,0)
  for(const [row,credits] of [[a,25],[cn,42],[intl,42],[l,20]]){
    const r=await call('poolSync',{id:row.id})
    assert.equal(r.credits,credits)
    assert.equal((await call('poolBalance',{id:row.id})).credits,credits)
  }
  assert(!log.some(s=>s.includes('claim')))
  const turn={account:cn.id,model:'A',question:'你好',confirmed:true}
  assert.equal((await call('send',turn))[1].delta,'Mini')
  const chosen={id:cn.id,model:'A'}
  await call('poolVisibility',{...chosen,hidden:true})
  await call('poolSync',{id:cn.id})
  assert.equal((await list())[1].models[0].hidden,true)
  await call('send',turn,409)
  await call('poolVisibility',{...chosen,hidden:false})
  assert.equal((await list())[0].packs[0].left,25)
  for(const item of [a,cn,l])assert.equal((await call('poolStatus',{id:item.id})).state,'available')
  assert(!log.some(s=>s.includes('claim')||s.endsWith('/check_in')))
  const results=await Promise.all([act(a,{},[200,429]),act(a,{},[200,429])])
  assert.equal(results.filter(r=>r.state==='claimed').length,1)
  assert.equal((await act(a)).state,'already')
  assert.equal((await list())[0].checkin.credit,20)
  assert.equal((await act(fail)).state,'failed')
  assert.equal((await act(unknown)).state,'failed')
  assert.equal((await act(done)).state,'already')
  assert.equal((await act(lost)).state,'uncertain')
  await act(lost,{},429)
  assert.equal(log.filter(s=>s.endsWith('/checkin_credits/claim')).length,2)
  assert.equal((await act(cn)).credit,15)
  assert.equal((await act(intl)).state,'already')
  assert.equal((await act(l)).credit,4)
  assert.equal(log.filter(s=>s.endsWith('/signin/claim')).length,1)
  await call('poolMove',{id:lost.id,target:a.id})
  assert.equal((await list())[0].id,lost.id)
  assert(!log.some(s=>s.includes('untrusted')))
})
test('Jet Hub 9074 is a five-minute manual cooldown, 4011 honors the server wait without starting a new minute',async t=>{
  let claims=0,chats=0
  const call=await setup(t,async(u,req)=>{
    if(u.pathname.endsWith('/checkin_credits/status'))return Response.json({enable:true,checked_in:false})
    if(u.pathname.endsWith('/checkin_credits/claim')){
      claims++
      return Response.json({code:9074})
    }
    if(u.pathname.endsWith('/llm_utils_chat')){
      chats++
      return Response.json({code:4011,message:'fake-test'},{status:429,headers:chats===1?{'Retry-After':'18'}:{}})
    }
  })
  const db=await call.db()
  const {rows}=readBackup({format:'dsh-codearts-auth/backup',version:1,accounts:[{provider:'trae',credentialRef:'A'}],
    credentials:{A:JSON.stringify({uid:'u1',access_token:'fake-new',device_id:'dev'})}})
  await call('poolImport',{rows,confirmed:true})
  const first=async()=>(await call('home')).accounts[0]
  const {id}=await first()
  const probe=()=>call('poolStatus',{id})
  const claim=()=>call('poolCheckin',{id,confirmed:true})
  assert.equal((await probe()).state,'available')
  assert.equal((await first()).checkin.state,'available')
  assert.equal(claims,0)
  assert.equal((await claim()).state,'refused')
  assert.equal((await probe()).state,'refused')
  assert.equal((await claim()).state,'refused')
  assert.equal(claims,1)
  await db.prepare('UPDATE ofm_checkin SET started=started-301000 WHERE account=?').bind(id).run()
  assert.equal((await probe()).state,'available')
  assert.equal(claims,1)
  assert.equal((await claim()).state,'refused')
  assert.equal(claims,2)
  await call('poolSync',{id})
  const message={question:'hi',account:id,model:'a',confirmed:true}
  const outcome=await call('send',message)
  assert.match(outcome.at(-1).meta.error,/4011/)
  const expiry=outcome.at(-1).meta.retryAt
  assert.equal((await first()).models.find(m=>m.id==='a').retryAt,expiry)
  assert(expiry>Date.now()&&expiry<=Date.now()+18000)
  const blocked=await call('send',message,429)
  assert.equal(blocked.waitUntil,expiry)
  assert.match(blocked.error,/未发送/)
  assert.equal(chats,1)
  await db.prepare("UPDATE limits SET expires=0 WHERE bucket GLOB 'trae-chat:*'").run()
  const refused=await call('send',message)
  assert.match(refused.at(-1).meta.error,/4011.*未提供恢复时间/)
  assert.equal(refused.at(-1).meta.retryAt,undefined)
  assert.equal((await first()).models.find(m=>m.id==='a').retryAt,undefined)
  assert.equal(chats,2)
})
test('Cline backup uses account balance, refresh and model catalog only',async t=>{
  const call=await setup(t,async(u,req)=>{
    assert.equal(u.host,'api.cline.bot')
    if(u.pathname.endsWith('/auth/refresh')){
      assert.equal((await req.json()).grantType,'refresh_token')
      return Response.json({data:{accessToken:'fake-new',expiresAt:Date.now()+86400000}})
    }
    assert.equal(req.headers.get('authorization'),'Bearer workos:fake-new')
    if(u.pathname.endsWith('/models'))return Response.json([{id:'model',displayName:'Test'}])
    assert(u.pathname.endsWith('/users/test_user/balance'))
    return Response.json({success:true,data:{balance:425000}})
  })
  const data={format:'channel-pack/backup',version:1,credentials:{k:JSON.stringify({account_id:'test_user',access_token:'fake-test',refresh_token:'fake-refresh',expire_time:10})},accounts:[{provider:'cline',credentialRef:'k'}]}
  const {rows}=readBackup(data,'all')
  await call('poolImport',{confirmed:true,rows})
  const {id}=(await call('home')).accounts[0]
  assert.deepEqual(await call('poolSync',{id}),{count:1,credits:4.25})
  await call('poolCheckin',{id,confirmed:true},400)
  await call('poolStatus',{id},400)
})
test('HTTPS key presets, custom model lists, balance and free-only selection',async t=>{
  assert.equal(new Set(presets.map(v=>v.id)).size,presets.length)
  for(const p of presets)assert(endpoint(p.base,p.kind).startsWith('https://'))
  const call=await setup(t,(u,req)=>{
    if(u.pathname.endsWith('/user/balance'))return Response.json({balance_infos:[{currency:'CNY',total_balance:'4.25'}]})
    if(u.host==='openrouter.ai'&&u.pathname.endsWith('/models'))return Response.json({data:[
      {id:'free:free',pricing:{prompt:'0',completion:'0'}},{id:'x:free',pricing:{prompt:'0',completion:'1'}},{id:'paid'}]})
  })
  const add=provider=>call('poolAdd',{provider,models:['a','b','a'],key:'fake-test',label:'示例',confirmed:true})
  const k=await add('deepseek'),o=await add('open_router')
  assert.equal((await call('poolBalance',k)).credits,4.25)
  assert.equal((await call('poolSync',k)).count,4)
  await call('poolModels',{...k,models:['test','test']})
  await call('poolModels',{...o,models:['paid']},400)
  await call('poolSync',o)
  await call('poolCheckin',{...k,confirmed:true},400)
  const find=async x=>(await call('home')).accounts.find(a=>a.id===x.id).models.map(m=>m.id)
  assert.deepEqual(await find(k),['test'])
  assert.deepEqual(await find(o),['openrouter/free','free:free'])
})
