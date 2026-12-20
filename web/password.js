// Derive in the browser to keep the Worker within the free CPU budget.
// Treat the result like a password: never persist it, log it, or put it in a URL.
export async function passwordProof(password,salt){
  if(!salt)return password
  if(!/^[a-f0-9]{32}$/.test(salt))throw Error('请刷新页面后重试')
  const enc=new TextEncoder()
  const key=await crypto.subtle.importKey('raw',enc.encode(password.normalize('NFC')),'PBKDF2',false,['deriveBits'])
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt),iterations:600000},key,256)
  return Array.from(new Uint8Array(bits),b=>b.toString(16).padStart(2,'0')).join('')
}
export const minimumLength=8
export const unsupportedCharacters=value=>/[^\x20-\x7e]/.test(value)
export const characterHint='新密码不支持中文。请使用英文字母、数字、半角符号或空格。'
export async function replacement(current,next,repeat,salt){
  if(unsupportedCharacters(next)||unsupportedCharacters(repeat))throw Error(characterHint)
  if(next!==repeat)throw Error('两次输入的新密码不一致')
  if(next.normalize('NFC')===current.normalize('NFC'))throw Error('新密码不能与当前密码相同')
  if(!next.trim())throw Error('新密码不能全是空格')
  const length=next.length
  if(length<minimumLength)throw Error('新密码还差 '+(minimumLength-length)+' 个字符')
  if(next.length>200)throw Error('新密码过长，请缩短后重试')
  const nextSalt=crypto.randomUUID().replaceAll('-','')
  const password=await passwordProof(current,salt)
  const nextProof=await passwordProof(next,nextSalt)
  return {password,salt,nextSalt,nextProof,passwordPolicy:'ascii-v1'}
}
