import {check,field,uuid,hash,boundedText,Problem,statement,rate} from './util.js'
import {normalizeGrant,sessionType} from '../vendor/ofm/backup.js'
import {renewSession,sessionSource} from '../vendor/ofm/channels.js'
import {checkin,balance,sync,fromList} from './account-tools.js'
export {poolList,publicAccounts} from './account-tools.js'
import providers from '../vendor/ofm/providers.json' with {type:'json'}

const encode=s=>new TextEncoder().encode(s)
const b64=a=>btoa(String.fromCharCode(...a))
const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
const provider=id=>providers.find(v=>v.id===id)
const keyFor=env=>{
  check(/^[a-f0-9]{64}$/.test(env.POOL_KEY||''),'账号加密配置未就绪',503)
  return crypto.subtle.importKey('raw',Uint8Array.from(env.POOL_KEY.match(/../g),v=>parseInt(v,16)),'AES-GCM',false,['encrypt','decrypt'])
}
async function seal(env,row,secret){
  const iv=crypto.getRandomValues(new Uint8Array(12)),data=encode(JSON.stringify(secret))
  check(data.length<45000,'单个账号的授权信息过大')
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(row.provider+'/'+row.id)},await keyFor(env),data)
  return b64(iv)+'.'+b64(new Uint8Array(bytes))
}
async function unseal(env,row){
  const [iv,data]=row.sealed.split('.')
  try{
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(iv),additionalData:encode(row.provider+'/'+row.id)},await keyFor(env),un64(data))
    return JSON.parse(new TextDecoder().decode(bytes))
  }catch{throw new Problem('这个账号无法解密，请重新导入',409)}
}
export function kiloDocument(origin){
  return {client_name:'DSH NEXT Web',client_id:origin+'/oauth/client.json',redirect_uris:[origin+'/?ofm=kilo'],
    grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'}
}
async function authorize(channel,fields){
  const kilo=channel==='kilo'
  const url=kilo?'https://uts.kiloapps.io/token':'https://openrouter.ai/api/v1/auth/keys'
  const response=await fetch(url,{method:'POST',body:kilo?new URLSearchParams(fields):JSON.stringify(fields),redirect:'manual',
    headers:{'Content-Type':kilo?'application/x-www-form-urlencoded':'application/json'},signal:AbortSignal.timeout(15000)})
  if(!response.ok){await response.body?.cancel();throw new Problem('登录授权已过期或被拒绝，请重新授权',502)}
  const d=JSON.parse(await boundedText(response.body,64000))
  const grant={access_token:field(kilo?d.access_token:d.key,16384),refresh_token:kilo?d.refresh_token:undefined}
  return {grant,expires:kilo?Date.now()+Number(d.expires_in||600)*1000:0}
}
async function unlock(env,row,origin){
  const secret=await unseal(env,row)
  check(!(secret.until>Date.now()),'账号仍在原插件设定的暂停期内，请稍后使用',429)
  if(!row.expires||row.expires>Date.now()+60000)return secret
  check(secret.grant.refresh_token&&row.refreshable,'授权过期，需要重新登录或导入',409)
  const q=(...args)=>statement(env.DB,...args),now=Date.now()
  const lease=await q('UPDATE ofm_account SET busy=? WHERE id=? AND busy<? AND updated=?',now+30000,row.id,now,row.updated).run()
  check(lease.meta.changes,'正在更新授权，稍后再试',409)
  try{
    check(sessionType(row.provider)||row.provider==='kilo','请重新添加账号',409)
    const next=sessionType(row.provider)?await renewSession(row.provider,secret.grant):await authorize('kilo',{
      grant_type:'refresh_token',refresh_token:secret.grant.refresh_token,client_id:kiloDocument(origin).client_id})
    secret.grant=next.grant
    const written=await q('UPDATE ofm_account SET sealed=?,expires=?,refreshable=?,busy=0,updated=? WHERE id=? AND updated=? AND busy=?',
      await seal(env,row,secret),next.expires,+!!next.grant.refresh_token,now,row.id,row.updated,now+30000).run()
    check(written.meta.changes,'授权已更改，请重试',409)
    row.updated=now
    return secret
  }catch(err){
    await q('UPDATE ofm_account SET busy=0 WHERE id=? AND busy=?',row.id,now+30000).run()
    throw err
  }
}
async function lookup(env,id){
  const row=await statement(env.DB,'SELECT * FROM ofm_account WHERE id=?',field(id,80)).first()
  check(row,'账号不存在，请刷新',404)
  return row
}
export async function accountFor(env,id,model,origin,eligible){
  const row=await lookup(env,id)
  check(row.enabled,'账号已停用',409)
  const entry=JSON.parse(row.models).find(m=>m.id===model)
  check(entry,'账号不支持该模型，请更新模型目录')
  if(eligible&&!eligible(row,entry))return null
  const base=entry.config||model
  check(!await statement(env.DB,'SELECT 1 FROM ofm_hidden WHERE account=? AND model=?',id,model).first(),'此模型已停用',409)
  const cooldown=row.provider==='trae'?'trae-chat:'+id+':'+base:null
  if(cooldown){
    const blocked=await statement(env.DB,'SELECT expires FROM limits WHERE bucket=? AND expires>?',cooldown,Date.now()).first()
    if(blocked&&blocked.expires>Date.now()){
      const remaining=Math.max(1,Math.ceil((blocked.expires-Date.now())/1000))
      const error=new Problem('本次未发送，TRAE 的等待时间还剩 '+remaining+' 秒',429)
      error.waitUntil=blocked.expires
      throw error
    }
  }
  const secret=await unlock(env,row,origin)
  check(!(secret.limits?.[model]>Date.now()||secret.limits?.[base]>Date.now()),'此模型仍在限额期内，请稍后使用',429)
  return {id,entry,cooldown,position:row.position,credits:row.credits,checked:row.checked,grant:secret.grant,source:sessionSource(row.provider)||provider(row.provider),trae:row.provider==='trae'}
}
const insertSql='INSERT INTO ofm_account(id,provider,label,sealed,expires,refreshable,enabled,position,models,updated) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM ofm_account)<80 OR EXISTS(SELECT 1 FROM ofm_account WHERE id=?) ON CONFLICT(id) DO UPDATE SET sealed=excluded.sealed,expires=excluded.expires,refreshable=excluded.refreshable,enabled=min(enabled,excluded.enabled),models=excluded.models,checked=0,credits=NULL,updated=excluded.updated WHERE busy=0 OR busy<?'
export async function managePool(env,p,req){
  const q=(...args)=>statement(env.DB,...args),now=Date.now(),origin=new URL(req.url).origin
  const op=p.op
  if(['poolSync','poolBalance','poolCheckin','poolStatus'].includes(op))await rate(env.DB,op,85,60)
  else await rate(env.DB,'pool',45,60)
  const put=async (row,secret,models=[],order=0)=>{
    const sealed=await seal(env,row,secret)
    return q(insertSql,row.id,row.provider,field(row.label,48),sealed,row.expires||0,+!!secret.grant.refresh_token,
      +(row.enabled!==false),now*100+order,JSON.stringify(models),now,row.id,now)
  }
  if(op==='poolImport'){
    check(p.confirmed===true&&Array.isArray(p.rows)&&p.rows.length&&p.rows.length<=25,'一次请选择 1 至 25 个本人的账号')
    const ids=new Set(),batch=[]
    for(const item of p.rows){
      const type=item.provider??'trae'
      check(sessionType(type),'该渠道不支持账号备份导入')
      let grant
      try{grant=normalizeGrant(item.grant,type)}catch{throw new Problem('账号授权不完整，请在原插件重新登录并导出')}
      const id=await hash(env.POOL_KEY+':'+type+':'+grant.uid)
      check(!ids.has(id),'请勿重复导入同一个账号');ids.add(id)
      const {label,enabled,expires,until,limits={},disabled=[]}=item
      check(Array.isArray(disabled)&&disabled.every(v=>typeof v==='string')&&typeof limits==='object'&&limits!==null)
      check(Number.isSafeInteger(expires)&&Number.isSafeInteger(until)&&Object.values(limits).every(Number.isFinite))
      batch.push(await put({id,provider:type,label,enabled,expires},{grant,until,limits,disabled},[],batch.length))
    }
    const inserted=(await env.DB.batch(batch)).reduce((n,r)=>n+r.meta.changes,0)
    return {inserted}
  }
  if(op==='poolAdd'||op==='poolAuthorize'){
    const source=provider(p.provider)
    check(source&&p.confirmed===true)
    const auth=op==='poolAuthorize'
    let grant,expires=0
    if(auth){
      check(['kilo','open_router'].includes(source.id)&&origin.startsWith('https://'))
      const doc=kiloDocument(origin)
      const fields={code:field(p.code,2048),code_verifier:field(p.verifier,128)}
      if(source.id==='kilo')Object.assign(fields,{grant_type:'authorization_code',redirect_uri:doc.redirect_uris[0],client_id:doc.client_id})
      else fields.code_challenge_method='S256'
      ;({grant,expires}=await authorize(source.id,fields))
    }else{
      const token=field(p.key,4096).trim()
      check(/^[\x21-\x7e]+$/.test(token),'密钥格式不正确')
      grant={access_token:token}
    }
    const models=fromList(['kilo','open_router'].includes(source.id)?source.model:(p.models||p.model)).map(m=>({...m,manual:true}))
    const row={provider:source.id,label:field(p.label,48),id:uuid(),expires}
    const result=await (await put(row,{grant},models)).run()
    check(result.meta.changes,'账号池已满，最多 80 个')
    return {id:row.id}
  }
  const row=await lookup(env,p.id)
  if(op==='poolStatus')return checkin(env,row,origin,unlock,true)
  if(op==='poolCheckin'){
    check(p.confirmed===true,'请先确认手动签到')
    return checkin(env,row,origin,unlock)
  }
  if(op==='poolSync'||op==='poolBalance'){
    check(row.enabled,'请先启用账号')
    const secret=await unlock(env,row,origin)
    return op==='poolSync'?sync(q,row,secret,provider(row.provider)):balance(q,row,secret)
  }
  if(op==='poolVisibility'){
    check(typeof p.hidden==='boolean'&&JSON.parse(row.models).some(m=>m.id===p.model),'找不到模型')
    await q(p.hidden?'INSERT OR IGNORE INTO ofm_hidden(account,model) VALUES(?,?)':'DELETE FROM ofm_hidden WHERE account=? AND model=?',row.id,p.model).run()
    return {ok:true}
  }
  if(op==='poolModels'){
    check(provider(row.provider)&&!['kilo','open_router'].includes(row.provider),'请用同步模型更新这个渠道')
    const models=fromList(p.models).map(m=>({...m,manual:true}))
    await q('UPDATE ofm_account SET models=?,updated=? WHERE id=?',JSON.stringify(models),now,row.id).run()
    return {count:models.length}
  }
  if(op==='poolMove'){
    const target=await lookup(env,p.target)
    check(row.provider===target.provider&&row.id!==target.id)
    const entries=(await q('SELECT id,position FROM ofm_account WHERE provider=? ORDER BY position,id',row.provider).all()).results
    const sequence=entries.map(a=>a.id)
    const from=sequence.indexOf(row.id),to=sequence.indexOf(target.id)
    check(from!==-1&&to!==-1,'账号有变动，请重试',409)
    sequence.splice(from,1);sequence.splice(to,0,row.id)
    const positions={}
    let last=0
    for(const [i,id] of sequence.entries())positions[id]=last=Math.max(last+1,entries[i].position)
    await q('UPDATE ofm_account SET position=coalesce((SELECT value FROM json_each(?) WHERE key=ofm_account.id),position) WHERE provider=?',JSON.stringify(positions),row.provider).run()
    return {ok:true}
  }
  if(op==='poolDelete')await q('DELETE FROM ofm_account WHERE id=?',row.id).run()
  else if(op==='poolToggle')await q('UPDATE ofm_account SET enabled=? WHERE id=?',+!!p.enabled,row.id).run()
  else if(op==='poolRename')await q('UPDATE ofm_account SET label=? WHERE id=?',field(p.label,48).trim(),row.id).run()
  else if(op==='poolFirst')await q('UPDATE ofm_account SET position=(SELECT min(position)-1 FROM ofm_account) WHERE id=?',row.id).run()
  else throw new Problem('未知的账号操作',404)
  return {ok:true}
}
