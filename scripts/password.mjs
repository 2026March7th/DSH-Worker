import {randomBytes,createHash} from 'node:crypto'
import {writeFile, mkdir} from 'node:fs/promises'
await mkdir('.local',{recursive:true})
const password=randomBytes(24).toString('base64url')
const digest=createHash('sha256').update(password).digest('hex')
await writeFile('.local/访问密码.txt',password+'\n',{flag:'wx',mode:0o600})
await writeFile('.dev.vars','PASSWORD_HASH='+digest+'\n',{flag:'wx',mode:0o600})
console.log('已生成本机密码文件。')
