/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۵ و ۷-۱) — دروازهٔ داخلی صندوق فرعی روی LAN.
 *
 * سروری HTTPS (گواهی self-signed از `terminalCert` — صندوق فرعی هنگام جفت‌سازی
 * همان را پین می‌کند) با سه مسیر:
 *
 *   • `GET  /ping`   — زنده‌بودنِ دروازه برای اسکن پورت (۴-۱۴۵/۷-۶)؛ بدون رمز.
 *   • `POST /pair`   — جفت‌سازی: {code, keyHash} ⇒ رجیستری؛ در پاسخِ موفق،
 *                      `cert` هم می‌آید تا صندوق فرعی همان را پین کند.
 *   • `POST /call`   — اجرای یک کانال: {number, keyHash, channel, payload} ⇒
 *                      تأیید کلید (۴۰۱)، allowlist (۴۰۰)، سپس `dispatchTerminal`
 *                      یعنی **همان دسته‌کار و همان قفل‌های IPC اصلی** (۴-۱۴۳).
 *
 * «صندوق وصل» = صندوقی که در ۹۰ ثانیهٔ اخیر یک درخواست تأییدشده داشته باشد؛
 * با تغییر همین شمارش، صفِ یکتای نوشتن روشن/خاموش می‌شود (۴-۱۴۷/۳). پورت:
 * اولین پورت آزاد از فهرست کاندیداها (هر دو طرف همین فهرست را می‌دانند).
 */
import { createHash } from 'node:crypto'
import { createServer, request as httpsRequest, type Server as HttpsServer } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ensureTerminalCert } from './terminalCert'
import { terminalChannelKind, validateTerminalRequest, type AllowContext } from './terminalAllowlist'
import { dispatchTerminal } from './terminalSender'
import { startTerminalDiscovery, type RunningDiscovery } from './terminalDiscovery'
import { terminalDocumentOwnershipError } from './terminalOwnership'
import { APP_VERSION } from '@shared/appVersion'
import { setTerminalConnected, terminalConnectedCount } from './terminalWriteQueue'
import { terminalRegistry, type TerminalRegistry } from './terminalRegistry'

/** فهرست پورت‌های دروازه — صندوق فرعی برای «اسکن پورت» همین‌ها را می‌کوبد. */
export const TERMINAL_PORT_CANDIDATES = [24731, 24732, 24733]
/** درخواستِ تأییدشده تا این مدت پیش ⇒ صندوق «وصل» حساب می‌شود. */
export const TERMINAL_LIVE_TTL_MS = 90_000

const MAX_BODY_BYTES = 1024 * 1024

export interface TerminalGatewayOptions {
  /** پیش‌فرض: اولین پورت آزادِ فهرست؛ ۰ = پورتِ سیستم (برای آزمون). */
  port?: number
  registry?: TerminalRegistry
  certDir?: string
  now?: () => number
  /** هر چند میلی‌ثانیه «وصل»ها دوباره سنجیده شوند؛ ۰ = خاموش (تست دستی). */
  heartbeatMs?: number
  /** قواعدِ فیلدِ پرداخت (نقد/کارت فقط) — دفتر اصلی هنگام راه‌اندازی تزریق می‌کند. */
  allowCtx?: AllowContext
  /** نسخهٔ ساخت (۴-۱۴۸)؛ پیش‌فرض `APP_VERSION`. آزمونها ناهمگونی را با این می‌سازند. */
  version?: string
  /** پورتِ UDP کشف؛ ۰ = پورتِ تصادفیِ سیستم (آزمون). پیش‌فرض `TERMINAL_DISCOVERY_PORT` یا 47470. */
  discoveryPort?: number
}

export interface RunningTerminalGateway {
  port: number
  url: string
  /** پورتِ UDP کشف (۴-۱۴۸)؛ null اگر کشف بالا نیامده باشد. */
  discoveryPort?: number
  close(): Promise<void>
}

let running: RunningTerminalGateway | null = null

export function runningTerminalGateway(): RunningTerminalGateway | null {
  return running
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(data)
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY_BYTES) {
        // بیش از حد مجاز ⇒ رد؛ بقیهٔ جریان بی‌صدا دور ریخته می‌شود (حافظه محدود
        // می‌ماند) و پاسخ 413 از همین‌جا می‌رود.
        reject(new Error('TOO_LARGE'))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export async function startTerminalGateway(
  opts: TerminalGatewayOptions = {}
): Promise<RunningTerminalGateway> {
  if (running) return running
  const registry = opts.registry ?? terminalRegistry()
  const now = opts.now ?? Date.now
  const allowCtx: AllowContext = opts.allowCtx ?? {}
  const appVersion = opts.version ?? APP_VERSION
  const cert = await ensureTerminalCert(opts.certDir)

  /** شماره ⇐ زمانِ آخرین درخواستِ تأییدشده. */
  const lastSeen = new Map<number, number>()

  /**
   * ۴-۱۴۷ (مهم‌ترین بند) و سناریوی T3 — کلیدِ درخواست:
   * همان کلید با همان کانال و همان payload ⇒ **همان پاسخِ ذخیره‌شده** (فاکتورِ
   * دوباره ساخته نمی‌شود)؛ همان کلید با درخواستِ دیگر ⇒ `IDEMPOTENCY_MISMATCH`.
   * ورودیِ هم‌زمان هم با promise در جدول می‌نشیند تا دو تماسِ هم‌زمان فقط یک بار
   * اجرا شوند. جدول در حافظهٔ دروازه است (با برنامهٔ اصلی می‌آید و می‌رود).
   */
  interface IdemEntry {
    channel: string
    fingerprint: string
    at: number
    promise: Promise<{ status: number; body: any }>
  }
  const idem = new Map<string, IdemEntry>()
  const IDEM_TTL_MS = 15 * 60 * 1000
  const fingerprintOf = (payload: unknown): string =>
    createHash('sha256').update(JSON.stringify(payload ?? null)).digest('hex')
  const pruneIdem = (t: number): void => {
    for (const [k, v] of idem) if (t - v.at > IDEM_TTL_MS) idem.delete(k)
  }
  const syncConnected = (): void => {
    const t = now()
    let live = 0
    for (const [number, ts] of lastSeen) {
      if (t - ts > TERMINAL_LIVE_TTL_MS) lastSeen.delete(number)
      else live += 1
    }
    setTerminalConnected(live - terminalConnectedCount())
  }

  const server: HttpsServer = createServer({ key: cert.key, cert: cert.cert }, (req, res) => {
    void handle(req, res).catch((err) => {
      console.error('[terminal] gateway error', err)
      if (!res.headersSent) send(res, 500, { ok: false, error: 'INTERNAL' })
      else res.end()
    })
  })

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = (req.url ?? '').split('?')[0]
    if (req.method === 'GET' && url === '/ping') {
      send(res, 200, { ok: true, now: now() })
      return
    }
    if (req.method !== 'POST' || (url !== '/pair' && url !== '/call')) {
      send(res, 404, { ok: false, error: 'NOT_FOUND' })
      return
    }
    let raw: string
    try {
      raw = await readBody(req)
    } catch {
      send(res, 413, { ok: false, error: 'TOO_LARGE' })
      return
    }
    let body: any
    try {
      body = JSON.parse(raw || '{}')
    } catch {
      send(res, 400, { ok: false, error: 'BAD_BODY' })
      return
    }

    if (url === '/pair') {
      const result = await registry.claimPairing(body?.code, body?.keyHash)
      if (!result.ok) {
        send(res, 400, { ok: false, error: result.reason })
        return
      }
      // صندوق فرعی همین گواهی را پین می‌کند (۷-۱).
      send(res, 200, { ...result, cert: cert.cert, version: appVersion })
      return
    }

    // /call
    const number = body?.number
    const keyHash = body?.keyHash
    if (typeof number !== 'number' || !registry.verifyKey(number, keyHash)) {
      send(res, 401, { ok: false, error: 'UNAUTHORIZED' })
      return
    }
    // ۴-۱۴۸ (بخش ۷-۵): نسخهٔ یکسان — ناهم‌خوانی ⇐ ردِ همهٔ کانالها جز وضعیت
    // (/ping و پاسخ بالا)؛ کلاینت پیام فارسیِ خودش را نشان می‌دهد.
    if (body?.version !== appVersion) {
      send(res, 409, { ok: false, error: 'VERSION_MISMATCH', version: appVersion })
      return
    }
    const channel = body?.channel
    if (typeof channel !== 'string') {
      send(res, 400, { ok: false, error: 'CHANNEL' })
      return
    }

    const requestKey =
      typeof body?.requestKey === 'string' && /^[0-9a-f]{64}$/i.test(body.requestKey)
        ? body.requestKey.toLowerCase()
        : null
    const processCall = async (): Promise<{ status: number; body: any }> => {
      const allowed = await validateTerminalRequest(channel, body?.payload, allowCtx)
      if (!allowed.ok) return { status: 400, body: { ok: false, error: allowed.error } }
      if (terminalChannelKind(channel) === 'write' && !requestKey)
        return { status: 400, body: { ok: false, error: 'REQUEST_KEY_REQUIRED' } }
      // ۴-۱۴۸ — چاپ دوباره فقط برای سندهای همان صندوق (مرزِ صندوق فرعی).
      const ownership = await terminalDocumentOwnershipError(
        number,
        channel,
        (body?.payload ?? {}) as Record<string, unknown>
      )
      if (ownership) return { status: 403, body: { ok: false, error: ownership } }
      try {
        // شمارهٔ صندوق همراهِ اجرا می‌رود تا برچسب `صندوق: N` روی اسناد و پیامها بنشیند (۴-۱۴۳).
        const data = await dispatchTerminal(channel, body?.payload, number, requestKey)
        lastSeen.set(number, now())
        syncConnected()
        return { status: 200, body: { ok: true, data } }
      } catch (err: any) {
        console.error(`[terminal] dispatch ${channel} failed`, err)
        return { status: 500, body: { ok: false, error: 'DISPATCH', message: String(err?.message ?? err) } }
      }
    }

    if (requestKey) {
      pruneIdem(now())
      const scopedRequestKey = `${number}:${requestKey}`
      const hit = idem.get(scopedRequestKey)
      if (hit) {
        if (hit.channel !== channel || hit.fingerprint !== fingerprintOf(body?.payload)) {
          send(res, 400, { ok: false, error: 'IDEMPOTENCY_MISMATCH' })
          return
        }
        const replay = await hit.promise
        send(res, replay.status, replay.body)
        return
      }
      const entry: IdemEntry = {
        channel,
        fingerprint: fingerprintOf(body?.payload),
        at: now(),
        promise: processCall()
      }
      idem.set(scopedRequestKey, entry)
      if (idem.size > 5000) {
        const oldest = idem.keys().next().value
        if (oldest) idem.delete(oldest)
      }
      const result = await entry.promise
      // Do not pin transient server errors in the in-memory cache. Durable
      // domain idempotency (invoice/return/exchange) resolves a retry after a
      // potentially committed 5xx without replaying a stale failure forever.
      if (result.status >= 500) idem.delete(scopedRequestKey)
      send(res, result.status, result.body)
      return
    }

    const result = await processCall()
    send(res, result.status, result.body)
  }

  const candidates = opts.port !== undefined ? [opts.port] : TERMINAL_PORT_CANDIDATES
  let bound = -1
  let lastErr: unknown = null
  for (const port of candidates) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (e: unknown): void => reject(e)
        server.once('error', onError)
        server.listen(port, '0.0.0.0', () => {
          server.removeListener('error', onError)
          resolve()
        })
      })
      bound = port
      break
    } catch (e) {
      lastErr = e
      server.removeAllListeners('error')
    }
  }
  if (bound < 0) throw lastErr instanceof Error ? lastErr : new Error('هیچ پورتی از دروازه باز نشد.')
  // خطای پس از listen نباید بدون شنونده برنامه را بیندازد.
  server.on('error', (e) => console.error('[terminal] gateway server error', e))

  const interval =
    opts.heartbeatMs && opts.heartbeatMs > 0
      ? setInterval(() => syncConnected(), opts.heartbeatMs)
      : null
  interval?.unref?.()

  const actualPort = (server.address() as AddressInfo).port

  // ۴-۱۴۸ — «پیدا کردن برنامهٔ اصلی»: کشف UDP کنارِ دروازه؛ شکستِ نرم (پورتِ
  // اشغال) نباید فروش را بیندازد.
  let discovery: RunningDiscovery | null = null
  try {
    discovery = await startTerminalDiscovery({
      tcpPort: actualPort,
      udpPort: opts.discoveryPort,
      version: appVersion
    })
  } catch (e) {
    console.error('[terminal] کشفِ برنامهٔ اصلی بالا نیامد (فروش بی‌تأثیر)', e)
  }

  const gateway: RunningTerminalGateway = {
    port: actualPort,
    url: `https://127.0.0.1:${actualPort}`,
    discoveryPort: discovery?.udpPort,
    close: async () => {
      if (interval) clearInterval(interval)
      if (discovery) await discovery.close().catch(() => {})
      lastSeen.clear()
      setTerminalConnected(-terminalConnectedCount())
      await new Promise<void>((resolve) => server.close(() => resolve()))
      if (running === gateway) running = null
    }
  }
  running = gateway
  return gateway
}

export async function stopTerminalGateway(): Promise<void> {
  if (running) await running.close()
}

/** کلاینتِ کمکی برای آزمون‌ها/ابزارها: درخواست JSON روی TLSِ دروازه. */
export function terminalGatewayFetch(
  port: number,
  path: string,
  body?: unknown
): Promise<{ status: number; json: any }> {
  const data = body === undefined ? '' : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: body === undefined ? 'GET' : 'POST',
        rejectUnauthorized: false,
        headers:
          body === undefined
            ? {}
            : {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(data)
              }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json: any = null
          try {
            json = text ? JSON.parse(text) : null
          } catch {
            json = text
          }
          resolve({ status: res.statusCode ?? 0, json })
        })
      }
    )
    req.on('error', reject)
    if (data) req.write(data)
    req.end()
  })
}
