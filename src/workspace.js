import {check,field,uuid,statement,Problem} from './util.js'
import {normalizeSessionTitle} from '../vendor/harness/normalize.ts'
import {isSkillName} from '../vendor/harness/skill.ts'
import {catalog, listCustomModels, startTurn} from './models.js'
import {capacity,capacitySql} from './storage.js'
import {manageFiles,summarySql,pendingSql,expiredUpload,collectExpired} from './file-transfer.js'
import {poolList,publicAccounts,managePool} from './pool.js'

function title(value) {
  const t=normalizeSessionTitle(field(value,400),150)
  check(t,'请填写标题')
  return t
}
export async function workspace(env,p,ctx,request) {
  const db=env.DB, now=Date.now(), q=(...args)=>statement(db,...args)
  const one=async(...args)=>{
    const item=await q(...args).first()
    check(item,'内容已被删除，请刷新',404)
    return item
  }
  const id=p.id || '', space=p.space || 'default'
  check(typeof id==='string' && typeof space==='string')
  if(p.op.startsWith('pool'))return managePool(env,p,request)
  switch(p.op){
    case 'home':{
      const load=()=>db.batch([
        q(poolList),q('SELECT * FROM workspace ORDER BY updated DESC'),
        q('SELECT id,space,title,goal,pinned,archived,updated,rev FROM chat ORDER BY pinned DESC,updated DESC'),
        q(summarySql),
        q('SELECT * FROM skill ORDER BY name'),
        q("SELECT bucket,expires FROM limits WHERE bucket GLOB 'trae-chat:*' AND expires>?",now),
        q('SELECT model,count(*) AS calls, sum(json_extract(meta,\'$.tokens\')) AS tokens FROM turn WHERE state=\'done\' GROUP BY model ORDER BY calls DESC'),
        q(pendingSql),q(capacitySql)
      ])
      let rows=await load()
      if(rows[7].results.some(expiredUpload)){await collectExpired(db);rows=await load()}
      const [accounts,spaces,chats,files,skills,waits,usage,uploads,[info]]=rows.map(r=>r.results)
      const storage=capacity(info.used,rows[8].meta.size_after,info.pending)
      return {spaces,chats,files,skills,usage,storage,uploads,accounts:publicAccounts(accounts,waits),models:await catalog(db),serverNow:Date.now()}
    }
    case 'refreshModels':return {models:await catalog(db,true)}
    case 'listCustomModels':return listCustomModels(db,p,request)
    case 'space':{
      const name=title(p.name), notes=field(p.instructions||'',4000,true)
      const key=id || uuid()
      await q('INSERT INTO workspace VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,instructions=excluded.instructions,updated=excluded.updated',key,name,notes,now).run()
      return {id:key}
    }
    case 'removeSpace':
      check(id!=='default','默认工作区不能删除')
      check((await q('DELETE FROM workspace WHERE id=? AND NOT EXISTS (SELECT 1 FROM chat WHERE space=?) AND NOT EXISTS (SELECT 1 FROM file WHERE space=?)',id,id,id).run()).meta.changes,'请先移走或删除工作区里的文件和会话')
      break
    case 'beginFile':case 'putFile':case 'finishFile':case 'cancelFile':case 'readPart':
    case 'file':case 'saveFile':case 'removeFile':case 'moveFile':case 'newFolder':
      return manageFiles(db,p)
    case 'saveSkill':{
      const name=field(p.name,60).trim()
      check(isSkillName(name)&&!['compact','goal','new','help','ofm','our-free-model'].includes(name),'技能名请用小写英文、数字和连字符，并避开内置命令')
      const res=await q('INSERT INTO skill VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,instructions=excluded.instructions,enabled=excluded.enabled',
        id||uuid(),name,field(p.instructions,12000),p.enabled?1:0).run().catch(()=>null)
      check(res,'已存在同名技能')
      break
    }
    case 'removeSkill':await q('DELETE FROM skill WHERE id=?',id).run();break
    case 'chat':{
      const [info,history]=await db.batch([q('SELECT * FROM chat WHERE id=?',id),q('SELECT * FROM turn WHERE chat=? AND seq<? ORDER BY seq DESC LIMIT 40',id,p.before||2147483647)])
      const chat=info.results[0];check(chat,'会话已删除',404)
      return {chat,turns:history.results.reverse().map(t=>{
        const {reasoning,...meta}=JSON.parse(t.meta)
        return {...t,meta,reasoning}
      })}
    }
    case 'editChat':{
      const c=await one('SELECT * FROM chat WHERE id=?',id)
      check(!c.busy || c.updated<now-180000,'请等这轮回答结束')
      const res=await q('UPDATE chat SET title=?,goal=?,pinned=?,archived=?,space=?,rev=rev+1 WHERE id=? AND rev=?',
        title(p.title??c.title),field(p.goal??c.goal,3000,true),Number(!!(p.pinned??c.pinned)),Number(!!(p.archived??c.archived)),p.space??c.space,id,c.rev).run()
      check(res.meta.changes,'内容已改变，请刷新',409);break
    }
    case 'removeChat':await q('DELETE FROM chat WHERE id=?',id).run();break
    case 'fork':{
      const key=uuid(), c=await one('SELECT * FROM chat WHERE id=?',id)
      const seq=Number(p.seq)
      check(Number.isInteger(seq)&&seq>=0)
      await db.batch([
        q('INSERT INTO chat(id,space,title,goal,updated,rev) VALUES(?,?,?,?,?,?)',key,c.space,title('分支 · '+c.title),c.goal,now,seq),
        q("INSERT INTO turn SELECT lower(hex(randomblob(16))),?,seq,question,answer,state,model,meta,created FROM turn WHERE chat=? AND seq<=? AND state!='pending'",key,id,seq)
      ])
      return {id:key}
    }
    case 'import':{
      const key=uuid()
      check(Array.isArray(p.turns)&&p.turns.length>0&&p.turns.length<=150,'每次可导入 1 到 150 轮对话')
      const data=p.turns.map((t,i)=>({seq:i+1,question:field(t.question,32000),answer:field(t.answer??'',96000,true),model:field(t.model||'导入',150),created:Number(t.created)||now}))
      await db.batch([q('INSERT INTO chat(id,space,title,updated,rev) VALUES(?,?,?,?,?)',key,space,title(p.title),now,data.length),
        q(`INSERT INTO turn SELECT lower(hex(randomblob(16))),?,value->>'seq',value->>'question',value->>'answer','done',value->>'model','{"imported":true}',value->>'created' FROM json_each(?)`,key,JSON.stringify(data))])
      return {id:key}
    }
    case 'search':return (await q("SELECT DISTINCT chat FROM turn WHERE instr(lower(question),lower(?)) OR instr(lower(answer),lower(?)) LIMIT 150",field(p.query,120),p.query).all()).results.map(t=>t.chat)
    case 'send':return startTurn(env,p,ctx,request)
    default:throw new Problem('没有这项操作',404)
  }
  return {ok:true}
}
