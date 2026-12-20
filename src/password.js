import {check,field,hash,rate,statement,uuid} from './util.js'

const enc=new TextEncoder()
const hex=/^[0-9a-f]{64}$/
const saltPattern=/^[0-9a-f]{32}$/
const matches=(a,b)=>hex.test(b)&&crypto.subtle.timingSafeEqual(enc.encode(a),enc.encode(b))
const record=db=>db.prepare('SELECT salt,verifier FROM site_password WHERE id=1').first()
const currentSalt="coalesce((SELECT salt FROM site_password WHERE id=1),'')"

// Use a dedicated HMAC key, separate from the account encryption key.
// The browser applies PBKDF2 before sending a password equivalent over HTTPS.
async function verifier(env,salt,proof){
  check(hex.test(env.POOL_KEY||''),'密码保护配置未就绪',503)
  const bytes=Uint8Array.from(env.POOL_KEY.match(/../g),x=>parseInt(x,16))
  const root=await crypto.subtle.importKey('raw',bytes,'HKDF',false,['deriveKey'])
  const key=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode(salt),info:enc.encode('DSH site password v1')},
    root,{name:'HMAC',hash:'SHA-256',length:256},false,['sign'])
  const mac=await crypto.subtle.sign('HMAC',key,enc.encode(proof))
  return Array.from(new Uint8Array(mac),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function passwordInfo(db){
  const row=await record(db)
  return {salt:row?.salt??''}
}
async function verify(env,p,ip,change){
  const db=env.DB
  const bucket='login:'+await hash(ip+env.PASSWORD_HASH)
  await rate(db,bucket,10,300)
  const row=await record(db)
  const salt=row?.salt??''
  const password=field(p.password,200)
  // No fallback to the installation password once the site has its own verifier.
  const ok=row?(p.salt===salt&&hex.test(password)&&matches(await verifier(env,salt,password),row.verifier)):
    (!p.salt&&matches(await hash(password),env.PASSWORD_HASH))
  check(ok,change?'当前密码不正确':'访问密码不正确',change?403:401)
  return {salt,bucket}
}
export async function login(env,p,ip){
  const db=env.DB
  const {salt,bucket}=await verify(env,p,ip,false)
  const token=uuid()+uuid(),ttl=604800,now=Date.now()
  // Recheck the version at insertion so an in-flight login cannot revive a session.
  const writes=await db.batch([
    statement(db,'DELETE FROM auth WHERE expires<=?',now),
    statement(db,'DELETE FROM limits WHERE bucket=? OR expires<=?',bucket,now),
    statement(db,'INSERT INTO auth(id,expires) SELECT ?,? WHERE '+currentSalt+'=?',
      await hash(env.PASSWORD_HASH+'|'+token),now+ttl*1000,salt)
  ])
  check(writes[2].meta.changes===1,'密码刚刚变更，请重新登录',401)
  return {token,ttl}
}
export async function changePassword(env,p,ip,session){
  // Reject outdated forms. The browser validates the text before deriving the proof.
  check(p.passwordPolicy==='ascii-v1','密码规则已更新，请刷新页面后再修改密码',409)
  const db=env.DB
  const {salt,bucket}=await verify(env,p,ip,true)
  const next=field(p.nextSalt,32),proof=field(p.nextProof,64)
  check(saltPattern.test(next)&&next!==salt&&hex.test(proof)&&proof!==p.password,'请重新设置新密码')
  const value=await verifier(env,next,proof)
  // The compare-and-swap and revocation share one D1 transaction. An obsolete
  // request cannot overwrite a concurrent change or log out a later session.
  const revision=uuid()
  const [write]=await db.batch([
    statement(db,'INSERT OR REPLACE INTO site_password(id,salt,verifier,revision) SELECT 1,?,?,? WHERE '+
      currentSalt+'=? AND EXISTS(SELECT 1 FROM auth WHERE id=? AND expires>?)',next,value,revision,salt,session,Date.now()),
    statement(db,'DELETE FROM auth WHERE EXISTS(SELECT 1 FROM site_password WHERE id=1 AND revision=?)',revision),
    statement(db,'DELETE FROM limits WHERE bucket=?',bucket)
  ])
  check(write.meta.changes===1,'登录已失效，请重新登录',401)
}
