import {check,hash,Problem,boundedText,statement} from './util.js'
import {changePassword,login,passwordInfo} from './password.js'
import {workspace} from './workspace.js'
import {kiloDocument} from './pool.js'
import files from '../dist/assets.json' with {type:'json'}

// Only UI assets may use GET. Requiring an explicit non-simple header on all data
// requests also works behind a host-rewriting reverse proxy with permissive CORS.
const policy="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
function respond(data,status=200,extra={}){
  const stream=data instanceof ReadableStream
  const headers={'Content-Type':(stream?'application/x-ndjson':'application/json')+'; charset=UTF-8',
    'Cache-Control':'private, no-store, no-transform','X-DSH-Version':'2.0.29-next','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
    'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer','Content-Security-Policy':policy,
    'Permissions-Policy':'camera=(),microphone=(),geolocation=()','X-Robots-Tag':'noindex, nofollow',...extra}
  return new Response(stream||extra['Content-Type']?data:JSON.stringify(data),{status,headers})
}
async function route(req,env,ctx){
  const url=new URL(req.url), path=url.pathname, db=env.DB
  if(req.method==='GET'||req.method==='HEAD'){
    if(path==='/oauth/client.json')return respond(kiloDocument(url.origin))
    check(Object.hasOwn(files,path),'页面不存在',404)
    const [type,body]=files[path]
    const content=type==='image/png'?Uint8Array.from(atob(body),x=>x.charCodeAt(0)):body
    return respond(req.method==='HEAD'?null:content,200,{'Content-Type':type})
  }
  check(path==='/api' && req.method==='POST','请求方式不支持',405)
  check(req.headers.get('X-DSH-Client')==='web-v1' && req.headers.get('Content-Type')?.split(';')[0]==='application/json','来源不允许',403)
  const site=req.headers.get('Sec-Fetch-Site')
  check(!site||site==='same-origin','请在当前页面操作',403)
  check(/^[a-f0-9]{64}$/.test(env.PASSWORD_HASH||''),'尚未设置访问密码',503)
  const secure=url.protocol==='https:'
  check(secure||['localhost','127.0.0.1'].includes(url.hostname),'请使用 HTTPS',403)
  const name=secure?'__Host-dsh':'dsh-dev'
  const cookie=(value,ttl)=>name+'='+value+'; Path=/; Max-Age='+ttl+'; HttpOnly; SameSite=Strict'+(secure?'; Secure':'')
  const session=req.headers.get('Cookie')?.split(/;\s*/).find(s=>s.startsWith(name+'='))?.slice(name.length+1)
  const authKey=session?await hash(env.PASSWORD_HASH+'|'+session):''
  const publicLogin=req.headers.get('X-DSH-Login')==='1'
  if(!publicLogin){
    check(authKey && await statement(db,'SELECT 1 FROM auth WHERE id=? AND expires>?',authKey,Date.now()).first(),'请先登录',401)
  }
  const raw=await boundedText(req.body,publicLogin?2048:1250000)
  let p
  try{p=JSON.parse(raw)}catch{throw new Problem('请求内容格式有误')}
  check(p&&typeof p.op==='string')
  const ip=req.headers.get('CF-Connecting-IP')||'local'
  if(publicLogin){
    if(p.op==='passwordInfo')return respond(await passwordInfo(db))
    check(p.op==='login','请先登录',401)
    const {token,ttl}=await login(env,p,ip)
    return respond({ok:true},200,{'Set-Cookie':cookie(token,ttl)})
  }
  if(p.op==='changePassword'){
    await changePassword(env,p,ip,authKey)
    return respond({ok:true},200,{'Set-Cookie':cookie('',0)})
  }
  if(p.op==='logout'){
    await statement(db,'DELETE FROM auth WHERE id=?',authKey).run()
    return respond({ok:true},200,{'Set-Cookie':cookie('',0)})
  }
  return respond(await workspace(env,p,ctx,req))
}

export default {
  async fetch(req,env,ctx){
    try{return await route(req,env,ctx)}
    catch(e){
      if(e instanceof Problem&&e.waitUntil){
        const serverNow=Date.now()
        return respond({error:e.message,waitUntil:e.waitUntil,serverNow},429,
          {'Retry-After':String(Math.max(1,Math.ceil((e.waitUntil-serverNow)/1000)))})
      }
      if(e instanceof Problem)return respond({error:e.message},e.status)
      console.error(JSON.stringify({event:'request_failed',category:String(e.message).includes('D1_')?'database':'internal'}))
      return respond({error:'请求失败，请稍后再试。如果免费额度已用完，请等额度恢复。'},503)
    }
  }
}
