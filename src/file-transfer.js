import {check,field,statement,uuid,Problem} from './util.js'
import {room,ceiling,usageSql,noSpace,fileName,backupFlags,inspectSpace,checkPath,pathFree,pathArgs,mime,writeFile,validateContent,fileLimits} from './storage.js'
import {partBytes,decodeHex,canAttach} from './file-codec.js'

const stale=2*60*60*1000
const conflict='文件或上传进度已更改，请刷新后重试'
const pending='token=? AND committed=0'
export const pendingSql='SELECT token,name,space,bytes,received,touched FROM file_upload WHERE committed=0'
export const summarySql=`SELECT f.id,f.space,f.name,f.updated,coalesce(u.kind,f.kind) AS kind,
  coalesce(u.bytes,length(CAST(f.content AS BLOB))) AS bytes,u.token IS NOT NULL AS multipart
  FROM file f INDEXED BY file_summary LEFT JOIN file_upload u ON f.kind='blob' AND u.token=f.content AND u.committed=1
  ORDER BY f.name`

export async function collectExpired(db){
  await statement(db,'DELETE FROM file_upload WHERE committed=0 AND touched<?',Date.now()-stale).run()
}
export const expiredUpload=u=>u.touched<Date.now()-stale
const conn=db=>(...args)=>statement(db,...args)
async function begin(db,p,space){
  const q=conn(db),name=fileName(p.name),bytes=p.bytes,token=uuid()
  const kind=p.kind
  check(['image','text','binary'].includes(kind)&&Number.isSafeInteger(bytes)&&bytes>=0&&(kind!=='image'||bytes>0))
  check(bytes<ceiling,noSpace,413)
  await collectExpired(db)
  await inspectSpace(db,bytes)
  const target=p.id||uuid(),expected=p.id?p.updated:null
  if(p.id)check(Number.isSafeInteger(expected)&&await q(`SELECT 1 FROM file WHERE id=? AND space=? AND updated=? AND kind<>'folder'`,target,space,expected).first(),conflict,409)
  await checkPath(q,space,target,name)
  // This INSERT is the reservation. Competing uploads, including other spaces,
  // count the full reservation before either client can send its first part.
  const result=await q(`INSERT INTO file_upload(token,target,space,name,kind,bytes,expected,touched)
    SELECT ?,?,?,?,?,?,?,? WHERE (${usageSql})<? AND ${pathFree}`,
    token,target,space,name,kind,bytes,expected,Date.now(),ceiling-bytes,...pathArgs(space,target,name)).run()
  check(result.meta.changes,noSpace,413)
  return {token,partBytes}
}
async function put(db,p){
  const q=conn(db),token=field(p.token,50),pos=p.pos
  const u=await q('SELECT * FROM file_upload WHERE '+pending,token).first()
  check(u&&pos===u.received&&pos<u.bytes,conflict,409)
  const len=Math.min(partBytes,u.bytes-pos)
  check(typeof p.hex==='string'&&p.hex.length===len*2&&!/[^0-9a-f]/i.test(p.hex),'上传分段无效')
  const info=await inspectSpace(db)
  check(info.database+len+32768<fileLimits.dbTotal-fileLimits.reserve,noSpace,413)
  const bytes=decodeHex(p.hex)
  if(!pos&&u.kind==='image')check(mime(String.fromCharCode(...bytes.subarray(0,12))),'图片格式与内容不符')
  const sample=u.tail+new TextDecoder().decode(bytes)
  const flags=backupFlags(sample,u.flags)
  const [r,step]=await db.batch([
    q(`INSERT INTO file_part(token,pos,data) SELECT token,?,unhex(?) FROM file_upload
      WHERE ${pending} AND received=? AND ${room}`,pos,p.hex,token,pos),
    q(`UPDATE file_upload SET received=?,touched=?,flags=?,tail=? WHERE ${pending}
      AND received=? AND EXISTS(SELECT 1 FROM file_part WHERE token=? AND pos=?)`,
      pos+len,Date.now(),flags,sample.slice(-160).replaceAll('\0',' '),token,pos,token,pos)
  ])
  check(r.meta.changes&&step.meta.changes,conflict,409)
  return {received:pos+len}
}
async function finish(db,token){
  const q=conn(db),u=await q('SELECT * FROM file_upload WHERE token=?',token).first()
  check(u,conflict,409)
  if(u.committed)return {id:u.target}
  check(u.received===u.bytes,'文件还没传完，请重新上传',409)
  await inspectSpace(db)
  const {target,space,name,expected}=u
  const gate=`${room} AND ${pathFree} AND EXISTS(SELECT 1 FROM file_upload WHERE ${pending} AND received=bytes
    AND bytes=(SELECT coalesce(sum(length(data)),0) FROM file_part WHERE token=?))`
  const args=[...pathArgs(space,target,name),token,token]
  const commit=expected===null?
    q(`INSERT INTO file SELECT ?,?,?,'blob',?,? WHERE ${gate}`,target,space,name,token,Date.now(),...args):
    q(`UPDATE file SET name=?,kind='blob',content=?,updated=max(updated+1,?) WHERE id=? AND space=? AND updated=? AND ${gate}`,
      name,token,Date.now(),target,space,expected,...args)
  // Publish exactly once, then retire the previous version in the same transaction.
  const linked="EXISTS(SELECT 1 FROM file WHERE id=? AND kind='blob' AND content=?)"
  const [r]=await db.batch([commit,
    q(`UPDATE file_upload SET committed=1,tail='' WHERE token=? AND ${linked}`,token,target,token),
    q(`DELETE FROM file_upload WHERE target=? AND committed=1 AND token<>? AND ${linked}`,target,token,target,token)])
  if(!r.meta.changes){
    await inspectSpace(db)
    await checkPath(q,space,target,name)
    check(false,conflict,409)
  }
  return {id:target}
}
async function part(db,id,updated,pos){
  check(Number.isSafeInteger(pos)&&pos>=0&&Number.isSafeInteger(updated))
  await inspectSpace(db)
  const r=await statement(db,`SELECT hex(p.data) AS hex FROM file f JOIN file_part p ON p.token=f.content
    WHERE f.id=? AND f.updated=? AND f.kind='blob' AND p.pos=? AND ${room}`,id,updated,pos).first()
  check(r,conflict,409)
  return r
}
export async function attachment(db,f){
  if(f.kind!=='blob'){check(['text','image'].includes(f.kind),'请选择可引用的文件');return f}
  const row=await statement(db,'SELECT bytes,kind FROM file_upload WHERE token=? AND committed=1',f.content).first()
  check(row&&canAttach(row),'这份文件可在文件管理中下载，请摘取需要的部分发给模型',413)
  const chunks=await statement(db,`SELECT hex(data) AS hex FROM file_part WHERE token=? AND ${room} ORDER BY pos`,f.content).all()
  const bytes=new Uint8Array(row.bytes)
  let n=0
  for(const {hex} of chunks.results){bytes.set(decodeHex(hex),n);n+=hex.length/2}
  check(n===row.bytes,conflict,409)
  if(row.kind==='text'){
    let content
    try{content=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{throw new Problem('请引用 UTF-8 文本')}
    return {...f,kind:row.kind,content:validateContent('text',content)}
  }
  let raw=''
  for(let i=0;i<n;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
  check(mime(raw),'图片格式无效')
  return {...f,kind:row.kind,content:'data:image/'+mime(raw)+';base64,'+btoa(raw)}
}
async function move(db,p){
  const q=conn(db),name=fileName(p.name)
  await inspectSpace(db)
  const f=await q('SELECT * FROM file WHERE id=? AND updated=?',p.id,p.updated).first()
  check(f,conflict,409)
  if(f.name===name)return
  const folder=f.kind==='folder'
  check(!folder||!name.startsWith(f.name+'/'),'不能把目录移到其内部')
  await checkPath(q,f.space,f.id,name)
  const r=await q(`UPDATE file SET name=?||substr(name,length(?)+1),updated=max(updated+1,?)
    WHERE space=? AND (id=? OR (? AND instr(name,?||'/')=1))
    AND EXISTS(SELECT 1 FROM file WHERE id=? AND updated=?) AND ${room} AND ${pathFree}
    AND NOT EXISTS(SELECT 1 FROM file WHERE space=? AND instr(name,?||'/')=1 AND length(name)-length(?)+length(?)>180)`,
    name,f.name,Date.now(),f.space,f.id,+folder,f.name,f.id,f.updated,...pathArgs(f.space,f.id,name),f.space,f.name,f.name,name).run()
  check(r.meta.changes,'无法移动，请检查子文件的路径长度或刷新后重试',409)
}
async function remove(db,p){
  const q=conn(db)
  const [,r]=await db.batch([
    q(`DELETE FROM file_upload WHERE committed=1 AND token IN (SELECT content FROM file WHERE id=? AND updated=? AND kind='blob')`,p.id,p.updated),
    q(`DELETE FROM file WHERE id=? AND updated=? AND (kind<>'folder' OR NOT EXISTS
      (SELECT 1 FROM file sub WHERE sub.space=file.space AND instr(sub.name,file.name||'/')=1))`,p.id,p.updated)
  ])
  check(r.meta.changes,'请先清空目录，或刷新后检查文件是否已更改',409)
}
export async function manageFiles(db,p){
  const q=conn(db),space=p.space||'default'
  switch(p.op){
    case 'beginFile':return begin(db,p,space)
    case 'putFile':return put(db,p)
    case 'finishFile':return finish(db,field(p.token,50))
    case 'cancelFile':await q('DELETE FROM file_upload WHERE '+pending,field(p.token,50)).run();break
    case 'readPart':return part(db,p.id,p.updated,p.pos)
    case 'file':{
      await inspectSpace(db)
      const f=await q(`SELECT * FROM file WHERE id=? AND kind<>'folder' AND ${room}`,p.id).first()
      check(f,conflict,409)
      if(p.emptyOnly){
        check(f.kind==='blob'&&f.updated===p.updated&&await q('SELECT 1 FROM file_upload WHERE token=? AND committed=1 AND bytes=0',f.content).first(),conflict,409)
        return {ok:true}
      }
      return attachment(db,f)
    }
    case 'moveFile':await move(db,p);break
    case 'removeFile':await remove(db,p);break
    case 'newFolder':
    case 'saveFile':{
      const folder=p.op==='newFolder'
      check(!folder||!p.id)
      const kind=folder?'folder':p.kind==='image'?'image':'text',key=p.id||uuid()
      const content=folder?'':validateContent(kind,p.content)
      const name=fileName(p.name)
      const bytes=new TextEncoder().encode(content).length
      const info=await inspectSpace(db,p.id?0:bytes)
      check(info.database+bytes+32768<fileLimits.dbTotal-fileLimits.reserve,noSpace,413)
      await writeFile(q,{key,space,name,kind,content,updated:p.updated,now:Date.now(),edit:!!p.id})
      return {id:key}
    }
    default:throw new Problem('没有这项操作',404)
  }
  return {ok:true}
}
