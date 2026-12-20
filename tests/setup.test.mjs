import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync,mkdtempSync,copyFileSync,rmSync} from 'node:fs'
import {resolve,sep} from 'node:path'
import {tmpdir} from 'node:os'
import {setup} from '../scripts/setup.mjs'
import {deploy,createdDatabase} from '../scripts/plan.mjs'

test('fresh setup, migration failure, retry and update never replace keys or reuse someone else’s DB',t=>{
  const root=process.cwd(),prefix=resolve(tmpdir(),'dsh-test-')
  const sandbox=mkdtempSync(prefix)
  t.after(()=>{
    process.chdir(root)
    if(resolve(sandbox).startsWith(prefix)&&!sandbox.slice(prefix.length).includes(sep))rmSync(sandbox,{recursive:true,force:true})
  })
  copyFileSync('schema.sql',resolve(sandbox,'schema.sql'))
  process.chdir(sandbox)
  assert.throws(()=>setup('../example'))
  setup('my-test')
  const read=f=>readFileSync('.local/'+f,'utf8')
  const keys=JSON.parse(read('secrets.json'))
  assert.equal(keys.PASSWORD_HASH,createHash('sha256').update(read('initial-password.txt').trim()).digest('hex'))
  assert.match(keys.POOL_KEY,/^[0-9a-f]{64}$/)
  assert.notEqual(keys.POOL_KEY,keys.PASSWORD_HASH)
  assert.throws(()=>setup('other-site'))
  const id=randomUUID(),calls=[]
  let fail=true
  const mock={
    build(){calls.push('build')},
    cli(args,env){
      if(args[1]==='create'){
        assert.equal(args[3],'my-test-data')
        calls.push('create')
        return JSON.stringify({uuid:id,name:args[3]})
      }
      assert.equal(env.DSH_DATABASE_ID,id)
      assert.equal(env.DSH_WORKER_NAME,'my-test')
      if(args[1]==='migrations'){
        calls.push('schema')
        assert.equal(args[3],id)
        assert.match(read('migrations/0001_workspace.sql'),/CREATE TABLE IF NOT EXISTS file_part/)
        if(fail)throw Error('interrupted')
      }else{
        calls.push('deploy')
        assert.deepEqual(args,['deploy','--no-provision','--secrets-file','.local/secrets.json'])
      }
    }
  }
  assert.throws(()=>deploy(mock),/interrupted/)
  assert.equal(JSON.parse(read('site.json')).databaseId,id)
  fail=false
  deploy(mock)
  deploy(mock)
  assert.deepEqual(calls,['build','create','schema','build','schema','deploy','build','schema','deploy'])
  assert.deepEqual(JSON.parse(read('secrets.json')),keys)
  writeFileSync('.local/secrets.json','{}')
  assert.throws(()=>deploy(mock),/密钥/)
  assert.equal(createdDatabase(JSON.stringify({result:{uuid:id}}),'test'),id)
  assert.equal(createdDatabase(JSON.stringify({name:'other',uuid:id}),'test'),null)
  assert.equal(createdDatabase('not JSON','test'),null)
})
