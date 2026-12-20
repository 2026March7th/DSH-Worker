/** Harness-neutral failure codes (packages/llm/llm/src/error.ts vocabulary; CLIENT_ERROR extends it like CONFIG_DISABLED does). */
export const CODE = {
  region: 'REGION_BLOCKED',
  quota: 'RATE_LIMIT',
  credential: 'INVALID_CREDENTIAL',
  // The co-paid lane's per-user gate (GitHub login + star): the credential
  // store is fine and the endpoint is reachable — this install just has not
  // been authorized yet. Its own code keeps it out of INVALID_CREDENTIAL, so
  // a refusal neither wipes the cached roster nor sends anyone chasing a
  // re-install; the settings page answers it with a login prompt instead.
  authorization: 'AUTHORIZATION_REQUIRED',
  starRequired: 'STAR_REQUIRED',
  // The free lane's client gate: the gateway judged *this client* and refused
  // the whole lane (403 FreeTierError). Not a credential, not a model, not
  // retryable — a refusal this install cannot retry away.
  laneLocked: 'LANE_LOCKED',
  permission: 'PERMISSION_DENIED',
  exhausted: 'QUOTA_EXHAUSTED',
  transport: 'TRANSPORT',
  timeout: 'TIMEOUT',
  server: 'SERVER',
  client: 'CLIENT_ERROR',
  empty: 'EMPTY_RESPONSE',
  aborted: 'ABORTED',
}

export class UpstreamError extends Error {
  constructor(message, code, details = {}) {
    super(message)
    this.name = 'UpstreamError'
    this.code = code
    Object.assign(this, details)
  }
}

/**
 * The socket-level facts behind a transport failure, walked off the error's
 * `cause` chain.
 *
 * Node's fetch collapses every DNS, TCP and TLS refusal into `TypeError: fetch
 * failed`; the reason a user could act on — the ENOTFOUND, the ECONNRESET, the
 * certificate alert — lives one or two `cause` links deeper and used to be
 * dropped, leaving the settings page's probe reporting an unexplainable "fetch
 * failed" (issue #79). The chain is walked at most three links deep, the codes
 * and first lines are deduplicated, and anything found is appended by the
 * transport wrap sites so "fetch failed" reads "fetch failed — getaddrinfo
 * ENOTFOUND opencode.ai (ENOTFOUND)" instead.
 */
export function transportCause(error) {
  const parts = []
  let node = error
  for (let depth = 0; depth < 3 && node?.cause !== undefined; depth += 1) {
    node = node.cause
    if (node === null || typeof node !== 'object') break
    const code = typeof node.code === 'string' && node.code !== '' ? node.code : ''
    const line = typeof node.message === 'string' ? node.message.split('\n')[0].trim() : ''
    if (line === '' && code === '') continue
    const fact = line === '' || line.includes(code) ? (line === '' ? code : line) : `${line} (${code})`
    if (!parts.includes(fact)) parts.push(fact)
  }
  return parts.length > 0 ? ` — ${parts.join('; ')}` : ''
}

/** Turn a gateway JSON error envelope into a classified failure. */
export function classifyFailure(status, payload, retryAfterMs) {
  const error = payload?.error ?? payload ?? {}
  const type = typeof error.type === 'string' ? error.type : ''
  const raw = typeof error.message === 'string' ? error.message : `upstream HTTP ${status}`
  // A front proxy (the free lane's CDN, the co-paid lane's WAF) answers hard
  // failures with a whole HTML error page. The status alone misfiles it — a
  // WAF's 403 is not a bad credential, its 413 is not a request the user can
  // fix by re-sending — and the markup buries the one useful fact. Callers may
  // hand over the raw page (the free lane's fold) or the one-line reduction
  // (errorPageMessage); both name the hop instead of the credential (issue #63).
  const rawHtml = /^\s*<(!doctype|html[\s>])/i.test(raw)
  const isHtmlPage = rawHtml || raw.includes('with an HTML error page')
  const message = rawHtml
    ? `the gateway's front proxy answered HTTP ${status} with an HTML error page — usually a WAF or body-size limit in front of the gateway, not your credentials; if this hit a long conversation, its request size is the likely trigger`
    : raw
  const flat = message.toLowerCase()
  // A refusal delivered inside a 2xx body or an in-stream `error` frame has no
  // HTTP status to classify by: the envelope's own `type` is the only
  // machine-readable discriminator left. Statuses that already speak keep
  // their branches below — 401/403, the 408/425 carve-out, ModelError — so the
  // type mapping is deliberately limited to a status that carries no verdict.
  const statusCarriesNoVerdict = status === undefined || status === null || (status >= 200 && status < 300)
  if (statusCarriesNoVerdict) {
    const embedded = /\b(?:http(?:\s+error)?|(?:error|status)\s*(?:code)?)\s*[:=]?\s*(4\d\d)\b/i.exec(raw)
    const embeddedStatus = /\bEntryTooBig\b|request entity too large|payload too large/i.test(raw) ? 413 : Number(embedded?.[1])
    if (embeddedStatus >= 400 && embeddedStatus < 500 && embeddedStatus !== 408 && embeddedStatus !== 425) {
      return classifyFailure(embeddedStatus, { error: { ...error, message: raw } }, retryAfterMs)
    }
  }
  if (type === 'RegionError' || /not available in your country|region/i.test(flat)) {
    return new UpstreamError(message, CODE.region, { status, type })
  }
  if (type !== 'permission_error' && (type === 'insufficient_quota' || error.code === 'insufficient_quota')) {
    return new UpstreamError(message, CODE.exhausted, { status, type })
  }
  if (type !== 'permission_error' && (status === 429 || type === 'FreeUsageLimitError' || /usage limit|rate limit/i.test(flat))) {
    return new UpstreamError(message, CODE.quota, { status, type, providerRetryAfterMs: retryAfterMs })
  }
  // The gateway rejects a signature only when the bytes it received differ from
  // the bytes that were signed — the credential itself is fine. On this lane
  // the usual cause is a local proxy plugin rewriting the body after signing
  // (issue #50), so it is neither INVALID_CREDENTIAL (users chase re-login and
  // re-installs for nothing) nor retryable-4xx territory: same body, same
  // rewrite, same refusal. TRANSPORT names the hop that mangled the request.
  if ((status === 401 || status === 403) && /signature rejected|signature mismatch/i.test(flat)) {
    return new UpstreamError(
      'the gateway rejected the request signature — the request body was modified in transit; if a local proxy plugin (e.g. billion-context) is installed, disable it for this lane or enable its passthrough for signed requests',
      CODE.transport, { status, type, signatureRejected: true })
  }
  // The co-paid lane's per-user gate speaks before any credential is judged:
  // the gateway refuses a turn because this install has not completed GitHub
  // login + star (or the star is gone), not because the lane's own material
  // is wrong. Reading it as INVALID_CREDENTIAL would wipe the cached roster
  // and send users chasing a re-install; it is a user-actionable state, so it
  // gets its own code and the settings page answers with a login prompt.
  if (type === 'AuthorizationRequired' || /需要 GitHub 授权|GitHub 授权无效/.test(raw)) {
    return new UpstreamError(message, CODE.authorization, { status, type, reason: typeof error.reason === 'string' ? error.reason : '' })
  }
  // The free lane's client gate (issue #310): 403 FreeTierError — "OpenCode's
  // free tier can only be used from within OpenCode" — names the client, not
  // the credential or the model. The stock classifier filed it as
  // INVALID_CREDENTIAL, which wiped the cached roster and sent users chasing
  // a re-login that cannot help: the upstream refuses this client's fingerprint
  // and no credential change alters that. Its own code keeps it out of both
  // the credential branch and the generic 4xx fallthrough, and the availability
  // probe reads it as a lane-level lock (src/probe.js) instead of leaving the
  // model in the picker as "unknown".
  if (type === 'FreeTierError' || /free tier can only be used from within/i.test(flat)) {
    return new UpstreamError(message, CODE.laneLocked, { status, type })
  }
  if (type === 'permission_error') return new UpstreamError(message, CODE.permission, { status, type })
  // An HTML page at 401/403 is the front proxy speaking, not the credential
  // store: fall through to the 4xx branch so users are not sent re-logging for
  // a WAF refusal.
  if (status === 401 || status === 403) return new UpstreamError(message, isHtmlPage ? CODE.client : CODE.credential, { status, type })
  if (type === 'ModelError' || /model is unavailable|not supported/.test(flat)) {
    return new UpstreamError(message, CODE.server, { status, type, unavailable: true })
  }
  // Only after every dedicated type and description above has passed: a
  // generic envelope type fills the gap when the status is 2xx or absent. A
  // dead credential is not retryable, a refused request reproduces itself, and
  // a spent bucket is a rate limit, so none may fall through to SERVER. The
  // ordering also keeps a generic `type` from erasing the more specific
  // reading of the message (model unavailable, free-tier lock, GitHub auth).
  if (statusCarriesNoVerdict && type === 'rate_limit_error') {
    return new UpstreamError(message, CODE.quota, { status, type, providerRetryAfterMs: retryAfterMs })
  }
  if (statusCarriesNoVerdict && type === 'authentication_error') {
    return new UpstreamError(message, CODE.credential, { status, type })
  }
  if (statusCarriesNoVerdict && type === 'invalid_request_error') {
    return new UpstreamError(message, CODE.client, { status, type })
  }
  // 4xx is the request's own fault: replaying the identical body reproduces the
  // identical refusal, so it stays outside the harness's retryable set — which
  // is why SERVER (retryable) must not be the fallback for it. 408 and 425 are
  // the carve-out: they name the gateway's own timing trouble, and a re-send
  // can answer differently. Out-of-band callers pass no status at all, so they
  // keep falling through to SERVER below.
  if (status >= 400 && status < 500 && status !== 408 && status !== 425) {
    return new UpstreamError(message, CODE.client, { status, type })
  }
  return new UpstreamError(message, CODE.server, { status, type })
}


/**
 * Classify the beginning of a response body by shape.
 *
 * @param {string} text - the decoded head, possibly a partial stream
 * @returns {'sse'|'json'|'empty'|'unknown'}
 */
export function sniffBody(text) {
  const head = String(text ?? '').replace(/^﻿/, '').trimStart()
  if (head === '') return 'empty'
  if (head.startsWith(':') || /^(?:data|event|id|retry)[ \t]*:/m.test(head.slice(0, 64))) return 'sse'
  if (head.startsWith('{') || head.startsWith('[')) return 'json'
  return 'unknown'
}

/**
 * Take the first `limit` bytes of a body without losing the rest of it.
 *
 * Stops as soon as the head has said it is a stream: a short answer whose server
 * keeps the connection open would otherwise sit here until the deadline, and the
 * cancel on the way out discards everything already read — a complete turn,
 * reported as a retryable timeout. Frames arrive as they are read, so the first
 * token is not held back for the rest of the sniff window either.
 *
 * Exported for the co-paid lane's poster (`src/eac.js`), which shares the sniff
 * discipline but not the headers.
 *
 * @param {ReadableStream} stream
 * @param {number} limit
 * @param {object} options
 * @param {AbortSignal} [options.signal]
 * @param {number} options.timeoutMs - how long to wait for anything at all
 * @returns {Promise<{reader:ReadableStreamDefaultReader<Uint8Array>, chunks:Uint8Array[], done:boolean, text:string, decoder:TextDecoder}>}
 */
export async function readHead(stream, limit, { signal, timeoutMs }) {
  const reader = stream.getReader()
  const chunks = []
  // One decoder for the whole body: flushing here would corrupt a multi-byte
  // character whose tail arrives in the next chunk.
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  let done = false
  try {
    while (size < limit) {
      const row = await readBodyChunk(reader, signal, timeoutMs)
      if (row.done) { done = true; break }
      chunks.push(row.value)
      size += row.value.byteLength
      text += decoder.decode(row.value, { stream: true })
      if (sniffBody(text) === 'sse') break
    }
  } catch (error) {
    cancelBodyRead(reader)
    throw classifyStreamFailure(error, signal)
  }
  return { reader, chunks, done, text, decoder }
}

/**
 * Normalize anything the body reads can throw into an `UpstreamError`.
 *
 * This matters beyond tidiness: aborting a request rejects the pending
 * `reader.read()` with the signal's own `DOMException`, whose `code` is the
 * *numeric* legacy `20`. The adapter's `toFailure` only carries a string code, so
 * anything it does not recognize is reported as `TRANSPORT` — and `TRANSPORT` is
 * in the retryable set, which would have the harness retry a turn the user
 * deliberately cancelled.
 */
export function classifyStreamFailure(error, signal) {
  if (error instanceof UpstreamError) return error
  if (signal?.aborted === true || error?.name === 'AbortError') return new UpstreamError('request aborted', CODE.aborted)
  return new UpstreamError(`our-free-model: upstream stream read failed: ${error?.message ?? error}${transportCause(error)}`, CODE.transport)
}

// Settle the read as a failure before cancelling: cancel() can resolve a pending
// read as EOF, and its own promise can wait indefinitely on a stalled transport.
function cancelBodyRead(reader) {
  try { void Promise.resolve(reader.cancel()).catch(() => {}) } catch { /* already closed */ }
  try { reader.releaseLock?.() } catch { /* preserve the original failure */ }
}

/**
 * Wait for bytes or EOF, both during the sniff and while folding a JSON answer.
 * Each non-empty chunk earns a fresh idle interval. The caller's signal still
 * bounds the whole turn, including a slow response that keeps making progress.
 */
async function readBodyChunk(reader, signal, timeoutMs) {
  if (signal?.aborted) throw new UpstreamError('request aborted', CODE.aborted)
  const timeout = () => new UpstreamError('our-free-model: upstream sent no bytes before its deadline', CODE.timeout)
  const deadline = Date.now() + timeoutMs
  let timer
  let onAbort
  const halted = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeout()), timeoutMs)
    timer.unref?.()
    onAbort = () => reject(new UpstreamError('request aborted', CODE.aborted))
    signal?.addEventListener('abort', onAbort, { once: true })
  })
  const next = async () => {
    while (true) {
      const row = await reader.read()
      if (signal?.aborted) throw new UpstreamError('request aborted', CODE.aborted)
      if (row.done || row.value?.byteLength) return row
      // A stream of immediately resolved empty chunks can starve the timer.
      if (Date.now() >= deadline) throw timeout()
    }
  }
  try {
    return await Promise.race([next(), halted])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Turn a head that was already read, plus the reader that follows it, back into
 * one byte stream. Shared with the co-paid lane's poster (`src/eac.js`).
 */
export function replayStream(head) {
  const stream = (async function* () {
    try {
      for (const chunk of head.chunks) yield chunk
      if (head.done) return
      while (true) {
        const row = await head.reader.read()
        if (row.done) return
        if (row.value !== undefined) yield row.value
      }
    } finally {
      if (!head.done) await head.reader.cancel().catch(() => {})
      head.reader.releaseLock?.()
    }
  })()
  // Async-generator return() waits behind an already pending next(). Expose a
  // direct cancel so readSse can close the underlying response immediately.
  stream.cancel = () => head.done ? undefined : head.reader.cancel()
  return stream
}

/**
 * Split an SSE byte stream into `data:` payload strings; comment lines ignored.
 *
 * The source is anything that yields byte chunks: a `ReadableStream` (Node's own
 * response body) or an async iterable, which is what lets a head that was already
 * sniffed be replayed in front of the live reader.
 */
export async function readSse(source, onData, signal, timeoutMs = 300000) {
  const reader = typeof source?.getReader === 'function' ? source.getReader() : null
  const iterator = reader === null ? (typeof source?.[Symbol.asyncIterator] === 'function' ? source[Symbol.asyncIterator]() : source) : null
  const decoder = new TextDecoder()
  let buffer = ''
  let data = []
  let dataBytes = 0
  let rawJson = ''
  let deadline = Date.now() + timeoutMs
  // Did this read carry anything a caller would call progress? A keepalive is a
  // comment line (`: ping`), and SSE defines it as something to ignore — so it
  // must not wind the idle clock. Before this witness existed, every read reset
  // `deadline` unconditionally, so a gateway that pings every 10–15s kept a
  // wedged, token-less turn alive indefinitely: the request never timed out, it
  // just held a connection until the gateway itself gave up (#460). The witness
  // is deliberately wider than "onData fired" — a large raw-JSON body or a
  // multi-line event can spend several reads accumulating before anything is
  // dispatched, and those reads are real progress.
  let content = false
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    try {
      const pending = reader !== null ? reader.cancel() : iterator?.cancel?.()
      void Promise.resolve(pending).catch(() => {})
      if (reader === null) void Promise.resolve(iterator?.return?.()).catch(() => {})
    } catch { /* already closed */ }
  }
  // Cancelling a reader is best effort: undici can leave an already pending
  // `next()` unresolved until the peer closes. Race that read with the caller's
  // abort so a held response cannot keep the adapter waiting.
  const next = async () => {
    if (signal?.aborted) throw new UpstreamError('request aborted', CODE.aborted)
    let onAbort, timer
    const halted = new Promise((_, reject) => {
      onAbort = () => {
        stop()
        reject(new UpstreamError('request aborted', CODE.aborted))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => {
        stop()
        reject(new UpstreamError('our-free-model: upstream stream idle past its deadline', CODE.timeout))
      }, Math.max(0, deadline - Date.now()))
    })
    const pending = Promise.resolve().then(() => reader !== null ? reader.read() : iterator.next())
    try {
      return await Promise.race([pending, halted])
    } finally {
      signal?.removeEventListener('abort', onAbort)
      clearTimeout(timer)
      // The losing read settles after the source is cancelled; do not let its
      // rejection become an unhandled promise after the caller has returned.
      pending.catch(() => {})
    }
  }
  const dispatch = () => {
    const payload = data.join('\n')
    data = []
    dataBytes = 0
    if (payload.trim() === '[DONE]') return true
    if (payload !== '') {
      onData(payload)
      content = true
    }
    return false
  }
  const completeData = () => {
    if (!data.length) return false
    if (data.join('\n').trim() === '[DONE]') return true
    try { JSON.parse(data.join('\n')); return true } catch { return false }
  }
  const line = value => {
    const text = value.replace(/\r$/, '').replace(/^\uFEFF/, '')
    if (rawJson || text.trimStart().startsWith('{')) {
      if (!rawJson && dispatch()) return true
      rawJson += (rawJson ? '\n' : '') + text
      if (rawJson.length > 8 * 1024 * 1024) throw new UpstreamError('upstream event exceeded its size limit', CODE.server)
      let payload
      try { payload = JSON.parse(rawJson) } catch { return false }
      rawJson = ''
      if (payload?.error || payload?.type === 'error') throw classifyFailure(undefined, payload)
      onData(JSON.stringify(payload))
      content = true
      return false
    }
    if (text === '') return dispatch()
    if (text.startsWith(':')) return false
    const colon = text.indexOf(':')
    const field = colon < 0 ? text : text.slice(0, colon)
    const valueText = colon < 0 ? '' : text.slice(colon + 1).replace(/^ /, '')
    if (field === 'data') {
      // Compatible endpoints may omit blank separators between complete JSON events.
      if (completeData() && dispatch()) return true
      if (valueText.trim() === '[DONE]') { dispatch(); return true }
      if (valueText !== '') content = true
      data.push(valueText)
      dataBytes += new TextEncoder().encode(valueText).length + 1
      if (dataBytes > 512 * 1024) throw new UpstreamError('upstream event exceeded its size limit', CODE.server)
    }
    return false
  }
  try {
    while (true) {
      const { value, done } = await next()
      if (done) break
      if (Date.now() > deadline) throw new UpstreamError('our-free-model: upstream stream idle past its deadline', CODE.timeout)
      if (value !== undefined) buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        const row = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (line(row)) return
        newline = buffer.indexOf('\n')
      }
      // A row still waiting for its newline counts as progress unless what has
      // arrived so far is itself a comment: `: ping` split across two reads must
      // not wind the clock, while a raw-JSON body or a half-arrived `data:` line
      // must.
      const pending = buffer.replace(/^\uFEFF/, '').replace(/\r$/, '')
      if (pending.trim() !== '' && !pending.trimStart().startsWith(':')) content = true
      if (content) {
        content = false
        deadline = Date.now() + timeoutMs
      }
    }
    // Flush the decoder so a multi-byte character split over the last two chunks
    // is not silently dropped from the final payload.
    buffer += decoder.decode()
    if (buffer && line(buffer)) return
    if (rawJson) throw new UpstreamError('upstream returned an incomplete JSON document inside its event stream', CODE.transport)
    dispatch()
  } catch (error) {
    throw classifyStreamFailure(error, signal)
  } finally {
    stop()
    if (reader !== null) {
      try { reader.releaseLock?.() } catch { /* pending read is still unwinding */ }
    }
  }
}
