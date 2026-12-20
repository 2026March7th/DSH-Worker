import {bindings, defineConfig} from 'cf/config'
import * as entrypoint from './dist/worker.mjs' with {type:'cf-worker'}

// Only scripts/cloud.mjs sets these values for a real deployment.
// Local builds and CI use an unbound database, never somebody else's ID.
const workerName = process.env.DSH_WORKER_NAME || 'dsh-build'
const id = process.env.DSH_DATABASE_ID
export default defineConfig({
  worker: {
    name: workerName,
    entrypoint,
    compatibilityDate: '2026-12-16',
    compatibilityFlags: ['global_fetch_strictly_public'],
    workersDev: true, previewUrls: false,
    env: {
      DB: bindings.d1({name:workerName+'-data', ...(id ? {id} : {})}),
      PASSWORD_HASH: bindings.secret(),
      POOL_KEY: bindings.secret()
    },
    observability: {enabled:false, traces:{enabled:false}}
  }
})
