import test from 'node:test'
import assert from 'node:assert/strict'
import {password,simulator} from './runtime.mjs'
import {passwordProof,replacement} from '../web/password.js'

test('new passwords reject non-ASCII even after paste, existing passwords still work',async()=>{
  const previous='原先的中文口令'
  const salt=crypto.randomUUID().replaceAll('-','')
  const next='Ab 98!+?'
  for(const value of ['中文测试密码八字','abc中文xyz','hi！12345','ＡＢＣ12345','12345678🧭','12345678\t']){
    await assert.rejects(replacement(previous,value,value,salt),/不支持中文/)
    await assert.rejects(replacement(previous,next,value,salt),/不支持中文/)
  }
  const changed=await replacement(previous,next,next,salt)
  assert.equal(changed.password,await passwordProof(previous,salt))
  assert.equal(changed.nextProof,await passwordProof(next,changed.nextSalt))
})

test('password changes require a live session and current password, revoke sessions and keep data',async t=>{
  const mf=await simulator()
  t.after(()=>mf.dispose())
  const db=await mf.getD1Database('DB')
  const origin='https://worker.example.org'
  const call=async(op,p={},cookie='',expected=200,site='same-origin')=>{
    const auth=op==='login'||op==='passwordInfo'
    const r=await mf.dispatchFetch(origin+'/api',{method:'POST',headers:{
      cookie,'x-dsh-client':'web-v1','Content-Type':'application/json','Sec-Fetch-Site':site,...(auth?{'x-dsh-login':'1'}:{})
    },body:JSON.stringify({op,...p})})
    const body=await r.json()
    assert([expected].flat().includes(r.status),op+' returned '+r.status+' '+(body.error||''))
    assert(!JSON.stringify(body).includes(password))
    return {status:r.status,body,cookie:r.headers.get('set-cookie')?.split(';')[0]}
  }
  const info=async()=>(await call('passwordInfo')).body
  async function login(value,expected=200){
    const {salt}=await info()
    return (await call('login',{password:await passwordProof(value,salt),salt},'',expected)).cookie
  }
  const a=await login(password),b=await login(password)
  const next='test-password-'+crypto.randomUUID(),final='another phrase '+crypto.randomUUID()
  const update=await replacement(password,next,next,'')
  await call('changePassword',update,'',401)
  await call('changePassword',update,a,403,'cross-site')
  await call('changePassword',{...update,passwordPolicy:undefined},a,409)
  await call('changePassword',{...update,password:'wrong'},a,403)
  await call('changePassword',{...update,nextProof:'wrong'},a,400)
  await assert.rejects(replacement(password,next,'x',''),/不一致/)
  await assert.rejects(replacement(password,'test123','test123',''),/还差 1 个/)
  await assert.rejects(replacement(password,'        ','        ',''),/空格/)
  await assert.rejects(replacement(password,password,password,''),/相同/)
  assert.deepEqual(await info(),{salt:''})
  await call('saveFile',{name:'keep.txt',content:'keep this file'},a)
  const {id}=(await call('poolAdd',{provider:'deepseek',key:'fake-test',label:'example',models:['a'],confirmed:true},a)).body
  const result=await call('changePassword',update,a)
  assert.equal(result.cookie,'__Host-dsh=')
  for(const cookie of [a,b])await call('home',{},cookie,401)
  assert.equal((await db.prepare('SELECT count(*) AS n FROM auth').first()).n,0)
  const row=await db.prepare('SELECT * FROM site_password').first()
  assert.deepEqual(await info(),{salt:update.nextSalt})
  for(const value of [password,next,update.nextProof])assert(!JSON.stringify(row).includes(value))
  await call('login',{password},'',401)
  await login(password,401)
  const c=await login(next),d=await login(next)
  const home=(await call('home',{},c)).body
  assert.equal(home.files[0].name,'keep.txt')
  assert.equal(home.accounts[0].id,id)
  await call('poolSync',{id},d)
  const change=await replacement(next,final,final,row.salt)
  const race=await Promise.all([c,d].map(cookie=>call('changePassword',change,cookie,[200,401,403])))
  assert.equal(race.filter(v=>v.status===200).length,1)
  await call('home',{},c,401)
  await login(next,401)
  await call('home',{},await login(final))
})
