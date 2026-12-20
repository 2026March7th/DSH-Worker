import {fetchKiloListing} from '../vendor/ofm/kilo.js'
import {buildKiloCatalog} from '../vendor/ofm/catalog.js'
import {writeFile} from 'node:fs/promises'
const rows=buildKiloCatalog((await fetchKiloListing()).data)
if(!rows.length)throw new Error('免费目录暂时为空')
await writeFile('src/free.json',JSON.stringify(rows,null,2)+'\n')
console.log('Kilo free models:',rows.length)
