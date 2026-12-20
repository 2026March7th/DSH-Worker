// Hex keeps D1 binds compact compared with JSON arrays of individual bytes.
// Store native SQLite BLOBs, not the transport encoding.
export const partBytes=480000
export function encodeHex(bytes){
  if(bytes.toHex)return bytes.toHex()
  const map=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'))
  let text=''
  for(const b of bytes)text+=map[b]
  return text
}
export function decodeHex(text){
  if(Uint8Array.fromHex)return Uint8Array.fromHex(text)
  const bytes=new Uint8Array(text.length/2)
  for(let i=0;i<bytes.length;i++)bytes[i]=parseInt(text.slice(2*i,2*i+2),16)
  return bytes
}
export const canAttach=f=>f.kind==='text'?f.bytes<=1500000:f.kind==='image'&&f.bytes<=2000000
