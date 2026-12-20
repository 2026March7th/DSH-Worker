import test from 'node:test'
import assert from 'node:assert/strict'
import {retryTime,catalogFromResponse,listTrae,checkinTrae,streamTrae,creditsTrae} from '../vendor/ofm/trae.js'
import {modelRate,held} from '../web/trae-display.js'
import {readBackup} from '../vendor/ofm/backup.js'
import {functions,fallbackRoutes,planIdentity} from '../vendor/ofm/trae-models.js'

const account={uid:'test',access_token:'fake-secret',device_id:'012345678901234',machine_id:'saved-machine'}
const glm={config_name:'glm-5.2',display_config:{display_name:'GLM-5.2'},
  context_window_tokens:{dev:128000,max:256000},
  model_detail_list:[{model_name:'cn1__dev',max_tokens:4096},{model_name:'cn1__max',max_tokens:8192}]}
const pro={config_name:'paid',display_contact_config:JSON.stringify({access:{enable:true,data:{identity_list:[2]}}})}
function mock(t,handler){
  const requests=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const req={url:new URL(url),body:JSON.parse(options.body),headers:new Headers(options.headers)}
    requests.push(req)
    const r=handler(req,requests.length)
    return r instanceof Response?r:Response.json(r)
  })
  return requests
}
// Outputs recorded from the desktop's patched Jet Hub, using fictitious subjects only.
test('Jet Hub #1174: existing grants have the same catalog and chat identity as the desktop',async t=>{
  const requests=mock(t,req=>{
    const path=req.url.pathname
    if(path.endsWith('/batch_get_detail_param'))return {function_configs:[{function:'solo_agent',config_info_list:[glm]}]}
    if(path.endsWith('/llm_utils_chat'))return new Response('event: output\ndata: {"response":"OK"}\n\nevent: done\ndata: {}\n\n',{headers:{'content-type':'text/event-stream'}})
    if(path.endsWith('/status'))return {enable:true,checked_in:true}
    if(path.endsWith('/ide_user_ent_usage'))return {user_entitlement_pack_list:[]}
    throw Error('unexpected endpoint')
  })
  const legacy='0123456789abcdef0123456789abcdef'
  for(const [uid,raw,expected] of [
    ['fixture-user-1',legacy,'171641599907709'],['fixture-user-1','1234567890123456','171641599907709'],
    ['fixture-user-1',undefined,'171641599907709'],['fixture-user-2',legacy,'936877578187206'],
    ['fixture-user-2','012345678901234','012345678901234']
  ]){
    const saved=Object.freeze({...account,uid,device_id:raw})
    requests.length=0
    const [model]=await listTrae(saved)
    await streamTrae(saved,model,{max_tokens:16,messages:[{role:'user',content:'hi'}]},AbortSignal.timeout(1000),()=>{})
    assert.equal(requests.length,2)
    for(const req of requests){
      assert.equal(req.headers.get('x-device-id'),expected)
      assert.equal(req.headers.get('x-machine-id'),saved.machine_id)
      assert.equal(req.headers.get('x-uid'),uid)
    }
    await checkinTrae(saved)
    await creditsTrae(saved)
    assert.equal(requests.length,4)
    for(const req of requests.slice(2))assert.equal(req.headers.get('x-device-id'),raw??null)
  }
})
test('Retry-After accepts seconds and HTTP dates only, without a guessed 60-second limit',()=>{
  const t=Date.UTC(2026,11,20)
  assert.equal(retryTime('7',t),t+7000)
  assert.equal(retryTime(new Date(t+25000).toUTCString(),t),t+25000)
  for(const header of ['0',null,'-1','1x','0.5',new Date(t-5000).toUTCString()])assert.equal(retryTime(header,t),0)
})
test('Jet Hub backup v1 respects blocked accounts, permanent locks and disabled models',()=>{
  const ref='TRAE_ACCOUNT_TEST'
  const doc={format:'dsh-codearts-auth/backup',version:1,accounts:[{provider:'trae',credentialRef:ref}],
    credentials:{[ref]:JSON.stringify(account)},disabledModels:{trae:{'glm-5':true}}}
  const {rows}=readBackup(doc)
  assert.deepEqual(rows[0].disabled,['glm-5'])
  assert.equal(rows[0].grant.device_id,account.device_id)
  assert.equal(readBackup({...doc,permanentLocks:{trae:true}}).rows.length,0)
  doc.accounts[0].policyBlockedAtMs=Date.now()
  assert.equal(readBackup(doc).rows.length,0)
})
test('Jet Hub option priority, Max opt-out, and numeric cost including zero',()=>{
  const entry={...glm,display_config:{display_name:'GLM',max_mode:false},
    reasoning_effort_config:{support_thinking:true,options:['medium']},
    display_contact_config:JSON.stringify({consumption_rate:{enable:true,data:{rate:0}}})}
  const models=catalogFromResponse({function_configs:[{function:'solo_agent',config_info_list:[glm]},
    {function:'solo_agent_remote',config_info_list:[entry]}]},['glm-5.2-max'])
  assert.equal(models[0].route,'solo_agent_remote')
  assert.equal(modelRate(models[0]),'标注免费')
  assert.equal(catalogFromResponse({function_configs:[{function:'solo_agent',config_info_list:[entry]}]}).length,1)
  assert.equal(modelRate({cost:{rate:.5}}),'×0.5')
  assert.equal(modelRate({cost:{rate:0,until:1}}),'')
  assert.equal(modelRate({}),'')
  const a={checkin:{state:'refused',started:10000}}
  assert.equal(held(a,309999),true)
  assert.equal(held(a,310000),false)
})
test('TRAE menu keeps channel IDs, declared defaults and the exact normal/Max routes',()=>{
  const normal={...glm,display_config:{max_mode:false},reasoning_effort_config:{
    options:[' light ',{openclawLevel:'extra_high',level:'max'},'light',null,{},44,{Level:'new_level'}],default_level:'light'}}
  const wide={...glm,ReasoningEffortConfig:{SupportThinking:true,Options:[{level:'medium'},'high'],DefaultLevel:'missing'}}
  const list=catalogFromResponse({function_configs:[
    {function:'solo_agent',config_info_list:[normal]},{function:'solo_work_lite',config_info_list:[wide]}]})
  assert.deepEqual(list.map(m=>m.efforts),[['light','extra_high','new_level'],['medium','high']])
  assert.equal(list[0].effortDefault,'light')
  assert.equal(list[1].effortDefault,undefined)
  assert.equal(list[1].route,'solo_work_lite')
  const entries=[false,true].map((enabled,i)=>({config_name:'a'+i,reasoning_effort_config:JSON.stringify({
    support_thinking:enabled,options:['high'],default_level:'high'})}))
  assert.deepEqual(catalogFromResponse({function_configs:[{function:'solo_agent',config_info_list:entries}]}).map(m=>m.efforts),[[],['high']])
})
test('TRAE merges group variants, keeps the route and filters plan and hidden entries',()=>{
  const id=planIdentity([{entitlement_base_info:{product_type:0}},{entitlement_base_info:{product_type:4}},{is_hide:true,entitlement_base_info:{product_type:6}}])
  assert.equal(id,2)
  const data={data:{function_configs:[
    {function:'chat_v3',config_info_list:[{config_name:glm.config_name},pro,{config_name:'manual',is_custom_model:true}]},
    {function:'solo_agent',config_info_list:[glm,{config_name:'off',config_switch:false}]}
  ]}}
  const result=catalogFromResponse(data)
  assert.deepEqual(result.map(m=>m.name),['GLM-5.2','GLM-5.2 (Max)'])
  assert.equal(result[0].route,'solo_agent')
  assert.equal(result[0].maxOutput,4096)
  assert.equal(result[1].maxOutput,8192)
  assert.equal(result[1].config,glm.config_name)
  assert.equal(result[1].contextWindow,256000)
  assert.deepEqual(catalogFromResponse(data,['glm-5.2-max'],id).map(m=>m.id),['glm-5.2','paid'])
  assert.deepEqual(catalogFromResponse(data,['glm-5.2']),[])
})
test('TRAE queries individual functions for an empty batch, and marks presets only for empty live lists',async t=>{
  let empty=false
  const requests=mock(t,r=>r.body.functions?{function_configs:[]}:{data:{config_info_list:!empty&&r.body.function==='solo_agent'?[glm]:[]}})
  const models=await listTrae(account)
  assert.equal(functions.length,22)
  assert.deepEqual(requests[0].body.functions,functions)
  assert.equal(requests.length,1+fallbackRoutes.length)
  assert.equal(requests[0].headers.get('X-Device-Id'),'012345678901234')
  assert.equal(requests[0].headers.get('X-Machine-Id'),'saved-machine')
  assert.equal(models[0].route,'solo_agent')
  assert.equal(models.some(m=>m.preset),false)
  empty=true
  const presets=await listTrae(account,['glm-5'])
  assert.equal(presets.length,16)
  assert(!presets.some(m=>m.id==='glm-5'||m.id.startsWith('custom_model')))
  assert(presets.every(m=>m.preset&&m.id!=='glm-5'))
})
test('TRAE never retries a refused model request or reports unverified presets as a live success',async t=>{
  const items=[Response.json({code:4011,message:'fake-secret'}),new Response('',{status:401}),new Response('',{status:429})]
  const calls=mock(t,()=>items.shift())
  for (const code of [4011,401,429]){
    await assert.rejects(listTrae(account),e=>e.message.includes(String(code))&&!e.message.includes('fake-secret'))
  }
  assert.equal(calls.length,3)
})
test('TRAE check-in submits only after a manual decision and verifies credit against fresh status',async t=>{
  let confirmed=0
  const calls=mock(t,(r,count)=>r.url.pathname.endsWith('/claim')?{code:0,data:{extra_credits:15}}:
    count===4?{enable:true,checked_in:true,streak_days:2}:{data:{enable:true}})
  assert.equal((await checkinTrae(account)).state,'available')
  assert.equal(calls.length,1)
  assert.deepEqual(await checkinTrae(account,async()=>confirmed++),{state:'claimed',credit:15,streak:2})
  assert.equal(confirmed,1)
  assert.deepEqual(calls.map(r=>r.url.pathname.split('/').at(-1)),['status','status','claim','status'])
  assert(calls.every(r=>Object.keys(r.body).length===0&&r.headers.get('x-device-id')==='012345678901234'))
})
test('TRAE refuses 9074 and 9095 without retries, and a green claim alone is not a success',async t=>{
  let code
  const calls=mock(t,r=>r.url.pathname.endsWith('/claim')?
    Response.json({ResponseMetadata:code?{Error:{Code:String(code)}}:{},credits:15},{status:code?400:200}):{enable:true,checked_in:false})
  for(const [value,expected] of [[9074,'refused'],[9095,'device'],[0,'unconfirmed']]){
    code=value
    const result=await checkinTrae(account,async()=>{})
    assert.equal(result.state,expected)
    assert.equal(result.credit,undefined)
  }
  assert.equal(calls.filter(r=>r.url.pathname.endsWith('/claim')).length,3)
})
test('TRAE standard has its own token budget and a 4011 stops after one request',async t=>{
  const calls=mock(t,()=>new Response('event: error\ndata: {"code":4011,"message":"fake-secret"}\n\n',
    {headers:{'content-type':'text/event-stream'}}))
  const [normal]=catalogFromResponse({function_configs:['chat_v3','solo_agent'].map(fn=>({function:fn,config_info_list:[glm]}))})
  await assert.rejects(streamTrae(account,normal,{max_tokens:8192,messages:[{role:'user',content:'hi'}]},
    AbortSignal.timeout(1000),()=>{},'conv'),e=>e.channelCode===4011&&!e.message.includes('fake-secret'))
  assert.equal(calls.length,1)
  const data=calls[0].body
  assert.equal(data.function,'solo_agent')
  assert.equal(data.context_window_size,undefined)
  assert.equal(data.config_name,glm.config_name)
  assert.equal(data.model,glm.config_name)
  assert.equal(data.model_name,undefined)
  assert.equal(data.max_tokens,4096)
  assert.equal(data.prompt_max_tokens,undefined)
  assert.equal(data.mode_type,undefined)
  assert.equal(data.model_auto_selection,undefined)
  assert.equal(data.reasoning_effort,undefined)
  assert.equal(calls[0].headers.get('Request-Traffic-Type'),'prod')
})
test('TRAE Max uses the original config with explicit Max strategy, and streams output',async t=>{
  const calls=mock(t,()=>new Response('event: output_delta\ndata: {"delta":{"content":"OK"}}\n\nevent: stream_done\ndata: {"finish_reason":"stop"}\n\n',
    {headers:{'content-type':'text/event-stream'}}))
  const [,wide]=catalogFromResponse({function_configs:[{function:'solo_agent',config_info_list:[glm]}]})
  const results=[]
  await streamTrae(account,wide,{max_tokens:64,messages:[{role:'user',content:'hi'}]},AbortSignal.timeout(1000),s=>results.push(JSON.parse(s)),'conv')
  const data=calls[0].body
  assert.equal(data.config_name,glm.config_name)
  assert.equal(data.model_name,undefined)
  assert.equal(data.function,'solo_agent')
  assert.equal(data.user_message_context,undefined)
  assert.equal(data.context_window_size,256000)
  assert.equal(data.prompt_max_tokens,256000-64)
  assert.equal(data.mode_type,1)
  assert.equal(data.model_auto_selection.strategy,'max')
  assert.equal(data.model_selection_strategy,'max')
  assert.equal(results[0].choices[0].delta.content,'OK')
  assert.equal(results[1].choices[0].finish_reason,'stop')
})
