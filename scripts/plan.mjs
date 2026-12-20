import {randomBytes} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {validName} from './setup.mjs'
export const validId=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v)
const siteFile='.local/site.json', secretFile='.local/secrets.json'
const parse=path=>JSON.parse(readFileSync(path,'utf8'))
const format=data=>JSON.stringify(data,null,2)+'\n'
const create=(name,body)=>writeFileSync(name,body,{mode:0o600,flag:'wx'})
const required=(v,msg)=>{if(!v)throw new Error(msg)}
export function createdDatabase(text,name){
  let obj
  try{obj=JSON.parse(text)}catch{return null}
  const row=obj?.result??obj
  const id=row?.uuid??row?.id
  return validId(id)&&(!row.name||row.name===name)?id:null
}

// The caller supplies the CLI and build implementations. Tests pass pure mocks.
export function deploy({cli,build}){
  required(existsSync(siteFile)&&existsSync(secretFile),'缺少本机部署配置。首次安装先执行 npm run setup，已有部署请恢复原来的 .local 备份。')
  const site=parse(siteFile),keys=parse(secretFile)
  required(validName(site.name)&&(site.databaseId===null||validId(site.databaseId)),'请检查 .local/site.json 的名称和数据库 UUID。')
  required(Object.keys(keys).length===2&&[keys.PASSWORD_HASH,keys.POOL_KEY].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)),'密钥配置不完整，已停止。请从备份恢复 .local/secrets.json。')
  const name=site.name+'-data'
  console.log('准备部署 · Worker '+site.name+' · D1 '+name)
  build()
  if(!site.databaseId){
    const result=cli(['d1','create','--name',name],{},true)
    const id=createdDatabase(result,name)
    required(id,'数据库可能已经创建。请在 Cloudflare D1 中找到 '+name+'，将其 UUID 填入 .local/site.json 的 databaseId，再运行 npm run deploy。')
    site.databaseId=id
    const tmp=siteFile+'.'+randomBytes(4).toString('hex')+'.tmp'
    create(tmp,format(site))
    renameSync(tmp,siteFile)
  }
  const id=site.databaseId
  const env={DSH_WORKER_NAME:site.name,DSH_DATABASE_ID:id}
  const dir='.local/migrations'
  mkdirSync(dir,{recursive:true})
  // D1 enables foreign keys. Keep the bootstrap schema in one place.
  const sql=readFileSync('schema.sql','utf8').replace(/^PRAGMA foreign_keys = ON;\s*/,'')
  writeFileSync(dir+'/0001_workspace.sql',sql)
  cli(['d1','migrations','apply',id,'--dir',dir],env)
  cli(['deploy','--no-provision','--secrets-file',secretFile],env)
  console.log('部署命令已完成。请在 Workers & Pages 中打开 '+site.name+' 的 workers.dev 网址。')
}
