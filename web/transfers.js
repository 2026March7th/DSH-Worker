import {api} from './client.js'
import {encodeHex,decodeHex,partBytes} from '../src/file-codec.js'

export const shortName=path=>path.split('/').at(-1)
export const extension=path=>shortName(path).split('.').slice(1).at(-1)?.toLowerCase()||''
export const blocked='已到 5 MB 保留线，请先删除文件或取消未完成的上传'
const part=async blob=>new Uint8Array(await blob.arrayBuffer())
export async function detect(file){
  const head=await part(file.slice(0,16384))
  const s=String.fromCharCode(...head.slice(0,12))
  if(s.startsWith('\x89PNG\r\n\x1a\n')||s.startsWith('\xff\xd8\xff')||(s.startsWith('RIFF')&&s.slice(8)==='WEBP'))return 'image'
  if(file.type&&/^(image|video|audio|font)\//.test(file.type)||head.includes(0)||/^(pdf|zip|7z|gz|rar|docx?|xlsx?|pptx?|exe|dll|bin|wasm)$/.test(extension(file.name||'')))return 'binary'
  try{new TextDecoder('utf-8',{fatal:true}).decode(head,{stream:head.length<file.size});return 'text'}
  catch{return 'binary'}
}
export async function transfer(file,props,progress=()=>{},signal){
  const bytes=file.size,kind=props.kind||await detect(file)
  if(kind==='text'){
    const sample=await file.slice(0,131072).text()
    if(/"format"\s*:\s*"[a-z0-9-]+\/backup"/i.test(sample)&&/"credentials"\s*:/.test(sample))
      throw Error('这是账号备份，请在账号池导入，不能作为聊天附件')
  }
  const {token,partBytes:step}=await api('beginFile',{...props,kind,bytes},signal)
  try{
    progress(0,bytes)
    for(let pos=0;pos<bytes;pos+=step){
      signal?.throwIfAborted()
      const hex=encodeHex(await part(file.slice(pos,pos+step)))
      const {received}=await api('putFile',{token,pos,hex},signal)
      if(received!==Math.min(pos+step,bytes))throw Error('分段大小不匹配，请重新上传')
      progress(received,bytes)
    }
    signal?.throwIfAborted()
    return {...await api('finishFile',{token},signal),kind,bytes}
  }catch(e){
    await api('cancelFile',{token}).catch(()=>{})
    throw e
  }
}
async function read(f,progress,signal,sink){
  if(!f.multipart){
    const item=await api('file',{id:f.id},signal)
    if(item.updated!==f.updated)throw Error('文件已更新，请刷新')
    if(item.kind==='text')await sink(new TextEncoder().encode(item.content))
    else await sink(Uint8Array.from(atob(item.content.split(',')[1]),c=>c.charCodeAt(0)))
    return
  }
  for(let pos=0;pos<f.bytes;pos+=partBytes){
    const {hex}=await api('readPart',{id:f.id,updated:f.updated,pos},signal)
    if(hex.length!==2*Math.min(partBytes,f.bytes-pos))throw Error('分段不完整，请重新下载')
    await sink(decodeHex(hex))
    progress(pos+hex.length/2,f.bytes)
  }
  if(!f.bytes)await api('file',{id:f.id,updated:f.updated,emptyOnly:true},signal)
}
export async function asBlob(f,progress,signal){
  const chunks=[]
  await read(f,progress,signal,bytes=>{chunks.push(bytes)})
  return new Blob(chunks,{type:f.kind==='text'?'text/plain':'application/octet-stream'})
}
export async function saveLocal(f,progress,signal){
  const name=shortName(f.name)
  if(window.showSaveFilePicker&&f.bytes>16000000){
    const handle=await window.showSaveFilePicker({suggestedName:name})
    const writer=await handle.createWritable()
    try{
      await read(f,progress,signal,bytes=>writer.write(bytes))
      await writer.close()
    }catch(e){await writer.abort().catch(()=>{});throw e}
    return
  }
  const blob=await asBlob(f,progress,signal)
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
