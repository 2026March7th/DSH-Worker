export class Problem extends Error {
  constructor(message,status=400) {super(message); this.status=status}
}
export function check(ok,msg='输入不正确',status=400){ if(!ok)throw new Problem(msg,status) }
export function field(v,max,empty=false){
  check(typeof v==='string' && v.length<=max && (empty || v.trim()),'请检查文字是否为空或超过 '+max+' 字')
  return v
}
export async function boundedText(stream,limit){
  check(stream,'没有收到内容')
  let size=0, text=''
  const decoder=new TextDecoder()
  for await(const chunk of stream) {
    size+=chunk.byteLength
    check(size<=limit,'内容太大，请缩短或拆分后重试',413)
    text+=decoder.decode(chunk,{stream:true})
  }
  return text+decoder.decode()
}
export const uuid=()=>crypto.randomUUID()
export async function hash(value){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
}
export const statement=(db,sql,...p)=>p.length?db.prepare(sql).bind(...p):db.prepare(sql)
export async function rate(db,id,max,seconds){
  const now=Date.now()
  const row=await statement(db,'INSERT INTO limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END, expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING attempts',id,now+seconds*1000,now,now).first()
  check(row.attempts<=max,'操作太频繁，请稍后再试',429)
}
