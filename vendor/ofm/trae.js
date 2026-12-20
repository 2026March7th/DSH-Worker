/* Worker adaptation of Jet Hub 2.21.261109 / OFM channel-pack.
 * Each call uses one account. The caller owns ordered selection. */
import {check,Problem,boundedText} from '../../src/util.js'
import {expiry} from './backup.js'
import {functions,fallbackRoutes,groupsOf,hasEntries,catalogFromResponse,planIdentity,presetTrae} from './trae-models.js'
export {catalogFromResponse} from './trae-models.js'
const api='https://trae-api-cn.mchost.guru'
const version='0.1.69',versionCode='20260917'
function headers(c,versioned=true){
  return {'Content-Type':'application/json',Accept:'application/json',Authorization:'Cloud-IDE-JWT '+c.access_token,
    'X-Cloudide-Token':c.access_token,'X-Ide-Token':c.access_token,'X-Uid':c.uid,
    ...(versioned?{'X-App-Id':'6eefa01c-1036-4c7e-9ca5-d891f63bfcd8','X-App-Version':'default','Request-Traffic-Type':'prod',
      'X-App-Version-Code':versionCode,'X-Ide-Version':version,'X-Ide-Version-Code':versionCode,'X-Ide-Version-Type':'stable'}:{}),
    ...(c.machine_id?{'X-Machine-Id':c.machine_id}:{}),...(c.device_id?{'X-Device-Id':c.device_id}:{})}
}
// Match Jet Hub's stable legacy client mapping (Our Free Model #1174).
// This is only for the catalog and conversation API. Never write it into
// the grant, change the account/machine, or derive a new value on error.
async function modelHeaders(c){
  const h=headers(c)
  const uid=c.uid?.trim()
  if(uid&&!/^\d{1,15}$/.test(c.device_id||'')){
    const bytes=new TextEncoder().encode('devid:'+uid)
    const data=new Uint8Array(bytes.length+4)
    data.set(bytes)
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',data))
    h['X-Device-Id']=Array.from(digest.subarray(0,15),b=>b%10).join('')
  }
  return h
}
// Translate error envelopes locally. Never return a token, raw body, URL or
// arbitrary message supplied by the channel to the shared workspace.
export function retryTime(header,now=Date.now()){
  if(!header||typeof header!=='string')return 0
  const text=header.trim()
  const at=/^\d+$/.test(text)?now+Number(text)*1000:
    /^[A-Za-z]{3},\s/.test(text)?Date.parse(text):NaN
  return Number.isSafeInteger(at)&&at>now?at:0
}
function failure(body,http=200,retryAfter){
  const meta=body?.ResponseMetadata?.Error
  const raw=[meta?.Code,body?.error?.code,body?.error?.Code,body?.code,body?.Code,body?.data?.code,body?.base_resp?.status_code]
    .find(v=>v!=null&&v!==''&&String(v)!=='0')
  if(raw===undefined&&!meta&&!body?.error&&body?.success!==false&&http>=200&&http<300)return
  const code=/^\d{1,8}$/.test(String(raw))?Number(raw):0
  const msg=({
    1001:'登录已失效，请重新登录后导入',401:'登录已失效，请重新登录后导入',403:'服务拒绝访问',429:'请求过于频繁，请稍后再试',
    4001:'模型参数无效，请重新同步目录',4008:'当前额度不足或已用完',4011:'拒绝了本次请求',
    4023:'当前模型或接口不可用，请重新同步目录',4245:'此登录需要企业专用接口',
    9074:'签到服务繁忙，请等 5 分钟再手动尝试',9095:'这台设备今天已经签过',1005:'当前账号不符合条件'
  })[code||http]||'服务未接受请求'
  const error=new Problem('TRAE '+msg+'（'+(code||'HTTP '+http)+'）',502)
  error.channelCode=code
  error.httpStatus=http
  error.retryAt=retryTime(retryAfter)
  if(code===4011||code===429||(!code&&http===429)){
    error.limited=true
    error.message='TRAE 限制了这次请求（'+(code||'HTTP 429')+'）'+(error.retryAt?'。':'，未提供恢复时间。')
  }
  throw error
}
async function post(url,h,body,signal){
  let r
  try{r=await fetch(url,{method:'POST',headers:{'X-Request-Id':crypto.randomUUID(),...h},redirect:'manual',
    body:JSON.stringify(body),signal:signal||AbortSignal.timeout(16000)})}
  catch{throw new Problem('TRAE 连接失败或超时',502)}
  if(signal&&r.ok&&!r.headers.get('content-type')?.includes('json'))return r
  let result
  try{result=JSON.parse(await boundedText(r.body,r.ok?8000000:128000))}
  catch(err){
    if(!r.ok)failure(null,r.status,r.headers.get('retry-after'))
    throw new Problem(err instanceof Problem?'TRAE 目录响应过大':'TRAE 返回的内容无法识别（HTTP '+r.status+'）',502)
  }
  failure(result,r.status,r.headers.get('retry-after'))
  check(result&&typeof result==='object'&&!Array.isArray(result),'TRAE 返回空数据',502)
  if(signal)throw new Problem('TRAE 没有返回聊天流，请核对模型和授权',502)
  return result
}
export async function renewTrae(c){
  const v=await post('https://api.trae.com.cn/cloudide/api/v3/trae/oauth/ExchangeToken',{'Content-Type':'application/json'},
    {ClientID:'en1oxy7wnw8j9n',RefreshToken:c.refresh_token,ClientSecret:'-',UserID:''})
  const d=v.Result??v.result??v
  const token=d.Token||d.token||d.accessToken
  const ttl=Number(d.TokenExpireDuration||d.tokenExpireDuration)
  const expires=expiry(d.TokenExpireAt||d.tokenExpireAt)||(ttl>0?Date.now()+ttl*1000:0)
  check(typeof token==='string'&&token,'TRAE 续期失败，请从原插件重新导入',502)
  return {grant:{...c,access_token:token,refresh_token:d.RefreshToken||d.refreshToken||c.refresh_token},expires}
}
export async function listTrae(c,blocked=[],identity=0){
  const endpoint=api+'/api/ide/v1/'
  const h=await modelHeaders(c)
  let groups=[],firstError
  const terminal=e=>[401,403,429].includes(e.httpStatus)||[401,403,429,1001,4011,4245].includes(e.channelCode)
  try{
    const input={functions,agent_type:'',current_config_info:{config_name:'',is_custom_model:false},
      mode_type:0,access_type:0,ab_force_vids:'',ab_autotest_advanced_mode:0,show_custom_model:true}
    groups=groupsOf(await post(endpoint+'batch_get_detail_param',h,input))
  }catch(e){
    if(terminal(e))throw e
    firstError=e
  }
  // Older servers may not implement the batch query, or may return no groups.
  // Limit concurrency and stop on an authentication, policy or rate-limit error.
  if(!hasEntries(groups)){
    groups=[]
    for(let i=0;i<fallbackRoutes.length;i+=2){
      const results=await Promise.allSettled(fallbackRoutes.slice(i,i+2).map(async route=>{
        const r=await post(endpoint+'get_detail_param',h,{function:route,config_names:null,need_prompt:false,
          current_config_info:null,poly_prompt:true,mode_type:null,agent_type:null})
        const rows=r.config_info_list??r.data?.config_info_list??r.ConfigInfoList??r.data?.ConfigInfoList
        check(Array.isArray(rows),'TRAE 的分项目录格式无法识别',502)
        return {function:route,config_info_list:rows}
      }))
      for(const r of results){
        if(r.status==='fulfilled')groups.push(r.value)
        else if(terminal(r.reason))throw r.reason
        else firstError??=r.reason
      }
    }
    if(!hasEntries(groups)){
      if(firstError)throw firstError
      const presets=presetTrae(blocked)
      check(presets.length,'TRAE 未返回目录，插件预置模型均已停用',502)
      return presets
    }
  }
  const models=catalogFromResponse({function_configs:groups},blocked,identity)
  check(models.length,'TRAE 已返回目录，但没有符合账号套餐和启用设置的对话模型，已保留原目录',502)
  return models
}
const credit=n=>n!=null&&Number.isFinite(+n)&&+n>=0?Number(n):null
export async function checkinTrae(c,beforeClaim){
  const base='https://api.trae.cn/trae/api/v2/ug/checkin_credits/'
  const h={'Content-Type':'application/json',Accept:'application/json',Authorization:'Cloud-IDE-JWT '+c.access_token,
    'X-App-Version':version,...(c.device_id?{'X-Device-Id':c.device_id}:{})}
  const call=async path=>{
    const raw=await post(base+path,h,{})
    return raw.data&&typeof raw.data==='object'?{...raw,...raw.data}:raw
  }
  let status
  try{status=await call('status')}
  catch(e){
    if(e.channelCode===9074&&beforeClaim)return {state:'refused'}
    throw e
  }
  if(status.checked_in===true||status.checked_in===1)return {state:'already',streak:credit(status.streak_days)}
  if(status.enable===false||status.enable===0)return {state:'inactive'}
  check([true,1].includes(status.enable)&&[undefined,false,0].includes(status.checked_in),'TRAE 未确认活动是否可参与，未提交',502)
  if(!beforeClaim)return {state:'available',streak:credit(status.streak_days),reward:credit(status.credits)}
  await beforeClaim()
  let claimed
  try{claimed=await call('claim')}
  catch(e){
    if(e.channelCode===9074)return {state:'refused'}
    if(e.channelCode===9095)return {state:'device'}
    if(e.channelCode||[401,403,429].includes(e.httpStatus))return {state:'failed',reason:e.message}
    throw e
  }
  const after=await call('status')
  if(after.checked_in===false||after.checked_in===0)return {state:'unconfirmed'}
  if(![true,1].includes(after.checked_in))return {state:'uncertain'}
  return {state:'claimed',credit:credit(after.credits)||credit(claimed.credits)||credit(claimed.extra_credits),
    streak:credit(after.streak_days)}
}
export async function creditsTrae(c){
  const raw=await post('https://api.trae.cn/trae/api/v2/pay/ide_user_ent_usage',headers(c,false),{require_usage:true,req_source:2})
  const entries=(raw.data||raw).user_entitlement_pack_list
  if(!Array.isArray(entries)||!entries.length)return null
  const packs=[]
  for(const item of entries){
    const base=item.entitlement_base_info,limit=Number(base?.quota?.credits_limit)
    if(!Number.isFinite(limit)||limit<=0)continue
    const expires=expiry(item.expire_time)
    if(expires&&expires<=Date.now())continue
    const left=Math.max(0,limit-Number(item.usage?.credits_amount??0))
    packs.push({label:String(base.display_desc||item.display_desc||'资源包').slice(0,50),left,limit,expires})
  }
  packs.sort((a,b)=>(a.expires||Infinity)-(b.expires||Infinity))
  return {identity:planIdentity(entries),total:packs.reduce((n,p)=>n+p.left,0),packs:packs.slice(0,60)}
}
// Desktop TRAE dispatches by the public config name and its matching
// function. Internal __dev / __max names describe token limits only.
export async function streamTrae(c,entry,body,signal,receive){
  const config=entry.config||entry.id
  const wide=!!(entry.config&&entry.id!==entry.config)
  const context=Math.min(entry.contextWindow||200000,1000000)
  const output=Math.max(1,Math.min(body.max_tokens||8192,entry.maxOutput||32000,context-1))
  const data={function:entry.route||'solo_work_lite',config_name:config,model:config,stream:true,max_tokens:output,
    messages:body.messages.map(m=>({...m,content:typeof m.content==='string'?[{type:'text',text:m.content}]:m.content}))}
  if(body.reasoning_effort!==undefined)data.reasoning_effort=body.reasoning_effort
  if(wide){
    data.mode_type=1
    data.model_selection_strategy='max'
    data.model_auto_selection={strategy:'max',fallback_to_advance_model:null,entitlement_id:null}
    data.context_window_size=context
    data.prompt_max_tokens=Math.min(936000,context-output)
  }
  const r=await post(api+'/api/agent/v3/llm_utils_chat',{...await modelHeaders(c),Accept:'text/event-stream'},data,signal)
  let buffer='',event='',total=0
  const dec=new TextDecoder()
  const parts=new Set(['','output','message','delta','content','text','answer','chunk','output_delta','message_delta'])
  function parse(line){
    if(!line){event='';return}
    if(line.startsWith('event:')){event=line.slice(6).trim().toLowerCase().replace(/[-.]/g,'_');return}
    if(!line.startsWith('data:'))return
    const row=line.slice(5).trim()
    if(!row)return
    if(row==='[DONE]'){receive(JSON.stringify({choices:[{finish_reason:'stop'}]}));return}
    const value=JSON.parse(row)
    failure(value,r.status,r.headers.get('retry-after'))
    if(event==='error')throw new Problem('TRAE 未接受本次请求，请核对模型和账号权限',502)
    if(parts.has(event)){
      const text=[value.response,value.content,value.delta?.content,value.delta].find(v=>typeof v==='string'&&v.length)
      const reasoning=[value.reasoning_content,value.delta?.reasoning_content,value.delta?.reasoning].find(v=>typeof v==='string'&&v.length)
      const content=text&&!/^(Building prompt:|Completed building prompt)/.test(text)?text:undefined
      const tools=!!(value.tool_calls?.length||value.delta?.tool_calls?.length||value.tool_call)
      if(content||reasoning||tools)receive(JSON.stringify({choices:[{delta:{content,reasoning_content:reasoning}}],hasTools:tools}))
    }
    if(['tool_call','tool_calls','tool_call_delta'].includes(event))receive('{"hasTools":true}')
    if(event==='token_usage'||value.usage)receive(JSON.stringify({usage:value.usage??value}))
    if(['done','stream_done','response_done'].includes(event)){
      const reason=value.finish_reason||value.stop_reason||value.finishReason
      receive(JSON.stringify({choices:[{finish_reason:['length','max_tokens','max_output_tokens'].includes(reason)?'length':reason||'stop'}]}))
    }
  }
  for await(const chunk of r.body){
    total+=chunk.byteLength
    check(total<5000000,'TRAE 回复过长，已停止')
    buffer+=dec.decode(chunk,{stream:true})
    const rows=buffer.split(/\r?\n/);buffer=rows.pop()
    for(const line of rows)parse(line)
  }
  parse(buffer+dec.decode())
}
