import test from 'node:test'
import assert from 'node:assert/strict'
import {simulator,password} from './runtime.mjs'
import {readBackup} from '../vendor/ofm/backup.js'
import {prepareFiles,contextFor} from '../src/modes.js'
import {validateContent,writeFile} from '../src/storage.js'
import {statement} from '../src/util.js'

test('file size boundaries and three modes',()=>{
  const png=n=>'data:image/png;base64,'+Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(n-8)]).toString('base64')
  validateContent('image',png(448000))
  validateContent('image',png(448001))
  assert.throws(()=>validateContent('image','data:image/png;base64,YWJj'))
  validateContent('text','你'.repeat(120000))
  validateContent('text','A'.repeat(120001))
  const files=[{name:'a',content:'a\nb\nb'},{name:'b',content:'b\nbc'}]
  const p=prepareFiles(files,'ptc',{filter:'b',unique:true})
  assert.equal(p.batch.kept,2);assert.equal(p.batch.lines,5)
  assert(!prepareFiles(files,'ptc',{stats:true}).files[1].content.includes('bc'))
  assert.deepEqual(prepareFiles(files,'agent').files,files)
  const turns=Array(10).fill({question:'a',answer:'b',meta:'{}'})
  assert.equal(contextFor(turns,'minimal').length,8)
  assert.equal(contextFor(turns,'agent').length,20)
})

test('shared quota is atomic for inserts, edits and simultaneous writes',async t=>{
  const mf=await simulator();t.after(()=>mf.dispose())
  const db=await mf.getD1Database('DB'),q=(...a)=>statement(db,...a)
  const file={space:'default',kind:'text',name:'test.txt',key:'one',now:1,content:'三'}
  const save=changes=>writeFile(q,{...file,...changes},5)
  await save({})
  await save({edit:true,updated:1,now:2,content:'1234'})
  await assert.rejects(save({edit:true,updated:2,content:'123456'}),{status:413})
  const competing=await Promise.allSettled(['a','b'].map(key=>save({key,name:key,content:'1'})))
  assert.equal(competing.filter(r=>r.status==='fulfilled').length,1)
  assert.equal((await q('SELECT sum(length(CAST(content AS BLOB))) AS size FROM file').first()).size,5)
})

test('selective OFM import, encryption, refresh, shared use, no unapproved model calls',async t=>{
  const mf=await simulator();t.after(()=>mf.dispose())
  const db=await mf.getD1Database('DB')
  const source={format:'channel-pack/backup',version:1,accounts:[
    {provider:'trae',credentialRef:'A',nickname:'My personal name',expiresAt:5,refreshable:true},
    {provider:'qoder',credentialRef:'B'}],credentials:{A:JSON.stringify({access_token:'fake-old',refresh_token:'fake-rt',uid:'example-uid',api_host:'https://untrusted.invalid',phone:'not-sent'}),B:'ignored-private'},disabledModels:{trae:{d:true}}}
  const {rows,skipped}=readBackup(source)
  assert.equal(skipped,1)
  for(const word of ['untrusted','not-sent','personal','ignored-private'])assert(!JSON.stringify(rows).includes(word))
  assert.throws(()=>readBackup({...source,version:44}))
  let cookie=''
  const origin='https://worker.example.org'
  async function call(op,p={},expected=200){
    const r=await mf.dispatchFetch(origin+'/api',{method:'POST',headers:{cookie,'x-dsh-client':'web-v1','Content-Type':'application/json',...(op==='login'?{'x-dsh-login':'1'}:{})},body:JSON.stringify({op,...p})})
    if(op==='login')cookie=r.headers.get('set-cookie').split(';')[0]
    const txt=await r.text()
    assert.equal(r.status,expected,op+' '+txt.slice(0,140))
    assert(!/(fake-(?:old|rt|new|rotated|kilo|openrouter)|example-uid|access_token|refresh_token|sealed)/.test(txt))
    return op==='send'&&r.status===200?txt.trim().split('\n').map(x=>JSON.parse(x)):JSON.parse(txt)
  }
  await call('poolImport',{rows,confirmed:true},401)
  await call('login',{password})
  await call('checkProduction',{},404)
  await call('poolImport',{rows},400)
  const add=()=>call('poolImport',{rows,confirmed:true})
  assert.equal((await add()).inserted,1)
  await add()
  const home=await call('home')
  assert.equal(home.accounts.length,1);assert.equal(home.storage.total,400000000)
  const {id}=home.accounts[0]
  const dbRow=()=>db.prepare('SELECT * FROM ofm_account WHERE id=?').bind(id).first()
  const before=await dbRow()
  assert(!JSON.stringify(before).includes('fake-'))
  assert.equal((await call('poolSync',{id})).count,1)
  const after=await dbRow();assert.notEqual(after.sealed,before.sealed)
  await call('logout');await call('login',{password})
  const a=(await call('home')).accounts[0]
  assert.equal(a.credits,25);assert.deepEqual(a.models.map(m=>m.id),['a'])
  const args={account:id,confirmed:true,question:'Q',model:'a',mode:'ptc'}
  await call('send',{...args,confirmed:false},400)
  await call('send',{...args,model:'d'},400)
  await call('send',{...args,provider:{base:'https://untrusted.invalid'}},400)
  const r=await call('send',args)
  assert.equal(r[1].delta,'模拟回复');assert.equal(r.at(-1).meta.tokens,42)
  await call('poolToggle',{id,enabled:false});await call('send',args,409)
  await call('poolRename',{id,label:'账号一'})
  for(const provider of ['kilo','open_router']){
    const doc=await (await mf.dispatchFetch(origin+'/oauth/client.json')).json()
    assert.equal(doc.client_id,origin+'/oauth/client.json')
    const next=await call('poolAuthorize',{provider,label:'网页登录',code:'test',verifier:'x'.repeat(64),confirmed:true})
    const model=provider==='kilo'?'kilo-auto/free':'openrouter/free'
    await call('send',{...args,account:next.id,model:'paid'},400)
    assert.equal((await call('send',{...args,account:next.id,model})).at(-1).state,'done')
    await call('poolDelete',next)
  }
  const saved=await call('poolAdd',{provider:'deepseek',model:'test',label:'测试',key:'fake-new',confirmed:true})
  await call('poolFirst',saved)
  assert.equal((await call('home')).accounts[0].id,saved.id)
  await call('poolDelete',saved);await call('poolDelete',{id})
  assert.equal((await call('home')).accounts.length,0)
  await call('logout')
})
