// Offline only. No Cloudflare calls or subprocesses.
import {randomBytes,createHash} from 'node:crypto'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const siteFile='.local/site.json', secretFile='.local/secrets.json', passwordFile='.local/initial-password.txt'
const format=data=>JSON.stringify(data,null,2)+'\n'
const create=(name,body)=>writeFileSync(name,body,{mode:0o600,flag:'wx'})
export const validName=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{1,34}[a-z0-9]$/.test(v)
const required=(v,msg)=>{if(!v)throw new Error(msg)}
export function setup(name='dsh-'+randomBytes(5).toString('hex')){
  required(validName(name),'名称使用 3 到 36 个小写字母、数字或短横线。首位用字母，末尾不能是短横线。')
  mkdirSync('.local',{recursive:true,mode:0o700})
  required(![siteFile,secretFile,passwordFile].some(f=>existsSync(f)),'检测到原有部署文件，未覆盖。更新已有站点请使用 npm run deploy。')
  const password=randomBytes(24).toString('base64url')
  const keys={PASSWORD_HASH:createHash('sha256').update(password).digest('hex'),POOL_KEY:randomBytes(32).toString('hex')}
  create(secretFile,format(keys))
  create(passwordFile,password+'\n')
  create(siteFile,format({name,databaseId:null}))
  console.log('已生成站点配置 '+name+'。初始密码在 '+passwordFile+'。请安全备份 .local/site.json 和 .local/secrets.json，切勿提交到仓库。')
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length>3)throw Error('只能指定一个 Worker 名称')
    setup(process.argv[2])
  }catch(e){console.error(e.message);process.exitCode=1}
}
