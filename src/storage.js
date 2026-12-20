import {check,field,statement} from './util.js'

export const fileLimits={total:400000000,reserve:5000000,dbTotal:500000000}
export const ceiling=fileLimits.total-fileLimits.reserve
export const noSpace='必须保留最后 5 MB，已停止文件传输和保存。请先清理文件或取消未完成的上传。'
// Raw bytes from legacy inline files plus the entire size of both complete and
// in-flight objects. The file.content pointer for a multipart file is not data.
export const usageSql=`SELECT
  (SELECT coalesce(sum(length(CAST(content AS BLOB))),0) FROM file INDEXED BY file_summary WHERE kind<>'blob')
  +(SELECT coalesce(sum(bytes),0) FROM file_upload) AS used`
export const capacitySql=usageSql+`,(SELECT coalesce(sum(bytes-received),0) FROM file_upload WHERE committed=0) AS pending`
export const room='('+usageSql+') < '+ceiling
export function capacity(used,database,pending=0){
  check([used,database,pending].every(v=>Number.isSafeInteger(v)&&v>=0),'暂时无法读取文件用量',503)
  const available=Math.max(0,Math.min(ceiling-used-1,fileLimits.dbTotal-fileLimits.reserve-database-pending-1))
  return {...fileLimits,used,database,pending,available,locked:used>=ceiling||database>=fileLimits.dbTotal-fileLimits.reserve}
}
export async function inspectSpace(db,extra=0){
  const r=await statement(db,capacitySql).all()
  const {used,pending}=r.results[0],info=capacity(used,r.meta.size_after,pending)
  check(!info.locked&&extra<=info.available,noSpace,413)
  return info
}
export function storagePrompt(used,database,pending=0){
  const {total,available,locked}=capacity(used,database,pending),free=Math.max(0,total-used)
  return [
    '本轮实时文件容量（所有工作区共享，含上传预留）：已用 '+used+' 字节，总上限 '+total+' 字节（'+total/1e6+' MB），剩余 '+free+' 字节。',
    '数据库已占 '+database+' 字节，单库上限 500 MB。必须保留最后 5 MB（5000000 字节），本轮最多可新增 '+available+' 字节。'+(locked?'文件传输和保存已暂停。':''),
    '工作区上传不另设单文件大小限制。保存前估算全部新增占用，批量文件合并计算。若可能触及保留空间，先建议精简或清理，不自动删除或覆盖文件。空间足够时无需复述用量。'
  ].join('')
}
export function fileName(raw){
  const name=field(raw,180).trim()
  check(!/[\\:\x00-\x1f]/.test(name)&&name.split('/').every(v=>v.trim()&&v!=='.'&&v!=='..'),'请使用相对路径，如 src/main.js')
  return name
}
export function backupFlags(text,flags=0){
  if(/"format"\s*:\s*"[a-z0-9-]+\/backup"/i.test(text))flags|=1
  if(/"credentials"\s*:/.test(text))flags|=2
  check(flags!==3,'请到账号池导入备份，不能作为普通文件保存')
  return flags
}
export function mime(head){
  if(head.startsWith('\x89PNG\r\n\x1a\n'))return 'png'
  if(head.startsWith('\xff\xd8\xff'))return 'jpeg'
  if(head.startsWith('RIFF')&&head.slice(8,12)==='WEBP')return 'webp'
}
export function validateContent(kind,content){
  check(typeof content==='string')
  if(kind==='image'){
    const match=/^data:image\/(png|jpeg|webp);base64,([a-z\d+/]+={0,2})$/i.exec(content)
    check(match&&match[2].length%4===0,'仅支持 PNG、JPEG 和 WebP 图片')
    check(mime(atob(match[2].slice(0,16)))===match[1].toLowerCase(),'图片格式与内容不符')
  }else{
    backupFlags(content)
    check(!content.includes('\0'),'仅支持纯文本编辑')
  }
  return content
}
// No file may be an ancestor of a different file. Paths beneath a folder
// work even for legacy uploads whose parents were implicit.
export const pathFree=`NOT EXISTS(SELECT 1 FROM file WHERE space=? AND id<>? AND
  (name=? OR (kind<>'folder' AND instr(?,name||'/')=1) OR instr(name,?||'/')=1))`
export const pathArgs=(space,key,name)=>[space,key,name,name,name]
export async function checkPath(q,space,key,name){
  check((await q('SELECT '+pathFree+' AS ok',...pathArgs(space,key,name)).first()).ok,'已有同名文件或目录，请更换路径',409)
}
export async function writeFile(q,{key,space,name,kind,content,updated,now,edit},limit=ceiling-1){
  const bytes=new TextEncoder().encode(content).length
  const ok=room+' AND ('+usageSql+')<=?'+(edit?' + length(CAST(content AS BLOB))':'')+' AND '+pathFree
  const args=[limit-bytes,...pathArgs(space,key,name)]
  const res=edit?
    await q('UPDATE file SET name=?,content=?,updated=max(updated+1,?) WHERE id=? AND space=? AND updated=? AND kind=? AND '+ok,name,content,now,key,space,Number(updated),kind,...args).run():
    await q('INSERT INTO file SELECT ?,?,?,?,?,? WHERE '+ok,key,space,name,kind,content,now,...args).run()
  if(res.meta.changes)return
  if(edit)check(await q('SELECT 1 FROM file WHERE id=? AND space=? AND updated=? AND kind=?',key,space,Number(updated),kind).first(),'文件已更改，请重新打开再编辑',409)
  await checkPath(q,space,key,name)
  check(false,noSpace,413)
}
