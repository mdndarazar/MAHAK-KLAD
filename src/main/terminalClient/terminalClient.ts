/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۳ و ۷-۷) — «حالت صندوق فرعی»: این رایانه فقط
 * وصل‌شونده است.
 *
 * - **جفت‌سازی** (`pairWithMain`): با آدرس/پورتِ صندوق اصلی و کد ۸ نویسه‌ای، یک
 *   کلید تصادفی ساخته می‌شود و در `/pair` می‌رود. برای نخستین تماس (هنوز گواهی
 *   نداریم) TLS بدون زنجیرهٔ اعتماد باز می‌شود، اما **گواهیِ TLS با `cert`ِ پاسخ
 *   جفت‌سازی یکی‌سنجیده می‌شود** و همان برای همیشه پین می‌شود (TOFU با بستنِ
 *   همان درخواست). پس از آن همهٔ تماس‌ها با `ca: [cert]` و بدون بررسی نام میزبان
 *   (هویت = خودِ گواهی؛ پین به عوضِ IP دستگاه اصلی نمی‌افتد).
 * - **کانال‌های مجاز** (allowlist) از این‌جا به دروازهٔ اصلی می‌روند؛ بقیهٔ
 *   کانال‌ها در همین رایانه اجرا می‌شوند (UI در حالت صندوق فرعی آن‌ها را نشان
 *   نمی‌دهد — پنل فروش تکی).
 * - خطاها همیشه فارسی‌اند: قطع شبکه، کد غلط، ردِ دروازه — همان پیامی که
 *   صندوق اصلی فرستاده به پنل فروش می‌رسد.
 */
import { createHash, randomBytes, X509Certificate } from 'node:crypto'
import { APP_VERSION } from '@shared/appVersion'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { dirname, join } from 'node:path'
import { app, safeStorage } from 'electron'
import { terminalChannelKind } from '../services/terminal/terminalAllowlist'

export interface TerminalClientConfig {
  host: string
  port: number
  /** گواهیِ پین‌شدهٔ صندوق اصلی (PEM). */
  cert: string
  number: number
  keyHash: string
  pairedAt: string
}

export const REASON_TEXT: Record<string, string> = {
  WRONG_CODE: 'کد جفت‌سازی درست نیست یا منقضی شده است؛ در صندوق اصلی کد تازه بسازید.',
  EXPIRED: 'کد جفت‌سازی ده دقیقه بیشتر عمر ندارد؛ کد تازه بسازید.',
  TOO_MANY_ATTEMPTS: 'چند بار کد اشتباه وارد شد؛ در صندوق اصلی کد تازه بسازید.',
  NO_SESSION: 'در صندوق اصلی کد جفت‌سازی ساخته نشده است.',
  BAD_INPUT: 'کد جفت‌سازی ۸ نویسه است (بدون حروف مبهم).',
  UNAUTHORIZED: 'کلید این صندوق پذیرفته نشد؛ باید دوباره جفت‌سازی شود.',
  CHANNEL: 'این کار در صندوق فرعی مجاز نیست.',
  PAYLOAD: 'ساختار درخواست درست نیست.',
  BAD_BODY: 'درخواست ناقص به دروازه رسید.',
  NOT_FOUND: 'مسیر دروازه پیدا نشد.',
  TOO_LARGE: 'درخواست بزرگ‌تر از حد مجاز است.',
  DISPATCH: 'اجرای کار در صندوق اصلی شکست خورد.',
  INTERNAL: 'خطای داخلی در برنامهٔ اصلی.',
  IDEMPOTENCY_MISMATCH: 'همان کلید درخواست برای درخواستِ دیگری آمد؛ هر درخواست کلید خودش را دارد.',
  REQUEST_KEY_REQUIRED: 'شناسهٔ پیگیری پایدار نرسید؛ عملیات ثبت نشد و باید دوباره از همین صندوق تلاش شود.',
  VERSION_MISMATCH:
    'نسخهٔ این صندوق با برنامهٔ اصلی فرق دارد؛ همان نسخهٔ برنامهٔ اصلی را روی این رایانه نصب کنید.',
  OWNERSHIP: 'چاپ دوباره فقط برای سندهای همین صندوق است.'
}

const configPath = (): string => join(app.getPath('userData'), 'terminal-config.json')
const pendingRequestPath = (): string => join(app.getPath('userData'), 'terminal-pending-request.json')

type PendingTerminalRetry = { channel: string; fp: string; key: string; payload: unknown }
let pendingRetry: PendingTerminalRetry | null | undefined = undefined
let terminalWriteTail: Promise<void> = Promise.resolve()

function loadPendingRetry(): PendingTerminalRetry | null {
  if (pendingRetry !== undefined) return pendingRetry
  const path = pendingRequestPath()
  if (!existsSync(path)) {
    pendingRetry = null
    return null
  }
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('secure storage unavailable')
    const envelope = JSON.parse(readFileSync(path, 'utf8')) as { version?: number; data?: string }
    if (envelope.version !== 1 || typeof envelope.data !== 'string') throw new Error('invalid envelope')
    const row = JSON.parse(safeStorage.decryptString(Buffer.from(envelope.data, 'base64'))) as Partial<PendingTerminalRetry>
    if (
      typeof row.channel !== 'string' || terminalChannelKind(row.channel) !== 'write' ||
      typeof row.fp !== 'string' || !/^[0-9a-f]{64}$/i.test(row.fp) ||
      typeof row.key !== 'string' || !/^[0-9a-f]{64}$/i.test(row.key) ||
      row.payload === undefined || fingerprintOf(row.payload) !== row.fp.toLowerCase()
    ) throw new Error('invalid pending request')
    pendingRetry = { channel: row.channel, fp: row.fp.toLowerCase(), key: row.key.toLowerCase(), payload: row.payload }
    return pendingRetry
  } catch {
    // Never silently generate a replacement identity when the durable record
    // might describe an operation already committed by Main.
    throw new Error('پروندهٔ پیگیری درخواست صندوق فرعی خوانده نشد؛ عملیات تازه نسازید و وضعیت را در صندوق اصلی بررسی کنید.')
  }
}

function persistPendingRetry(row: PendingTerminalRetry): void {
  if (!safeStorage.isEncryptionAvailable())
    throw new Error('ذخیره‌سازی امن این دستگاه در دسترس نیست؛ برای جلوگیری از ذخیرهٔ ناامن، عملیات ارسال نشد.')
  const path = pendingRequestPath()
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  const data = safeStorage.encryptString(JSON.stringify(row)).toString('base64')
  const fd = openSync(tmp, 'w', 0o600)
  try {
    writeFileSync(fd, JSON.stringify({ version: 1, data }) + '\n', 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, path)
  pendingRetry = row
}

function clearPendingRetry(): void {
  const path = pendingRequestPath()
  try { unlinkSync(path) } catch (error: any) {
    if (error?.code !== 'ENOENT') throw new Error('پروندهٔ درخواست بلاتکلیف پاک نشد؛ عملیات تازه نسازید و وضعیت را بررسی کنید.')
  }
  pendingRetry = null
}

let configCache: TerminalClientConfig | null | undefined = undefined

function loadConfig(): TerminalClientConfig | null {
  if (configCache !== undefined) return configCache
  try {
    if (!existsSync(configPath())) {
      configCache = null
      return null
    }
    const parsed = JSON.parse(readFileSync(configPath(), 'utf8')) as TerminalClientConfig
    const ok =
      parsed &&
      typeof parsed.host === 'string' &&
      Number.isSafeInteger(parsed.port) &&
      typeof parsed.cert === 'string' &&
      parsed.cert.includes('BEGIN CERTIFICATE') &&
      Number.isSafeInteger(parsed.number) &&
      typeof parsed.keyHash === 'string' &&
      /^[0-9a-f]{64}$/i.test(parsed.keyHash)
    configCache = ok ? parsed : null
  } catch {
    configCache = null
  }
  return configCache
}

function saveConfig(cfg: TerminalClientConfig): void {
  const path = configPath()
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(cfg, null, 1) + '\n', 'utf8')
  renameSync(tmp, path)
  configCache = cfg
}

/** آیا این نصب «صندوق فرعی» است؟ (فایل پیکربندیِ جفت‌سازی وجود دارد.) */
export function isTerminalMode(): boolean {
  return loadConfig() !== null
}

export function terminalClientStatus(): {
  mode: 'main' | 'terminal'
  config: { host: string; port: number; number: number } | null
  pendingRequest: { channel: string; requestKey: string } | null
  pendingError: string | null
} {
  const cfg = loadConfig()
  let pending: PendingTerminalRetry | null = null
  let pendingError: string | null = null
  try { pending = loadPendingRetry() } catch (error: any) {
    pendingError = String(error?.message ?? 'پروندهٔ پیگیری درخواست خوانده نشد.')
  }
  return {
    mode: cfg ? 'terminal' : 'main',
    config: cfg ? { host: cfg.host, port: cfg.port, number: cfg.number } : null,
    pendingRequest: pending ? { channel: pending.channel, requestKey: pending.key } : null,
    pendingError
  }
}

/** فقط برای آزمون‌ها: کشِ حالت را خالی می‌کند. */
export function __resetTerminalClientForTest(): void {
  configCache = undefined
  pendingRetry = undefined
  terminalWriteTail = Promise.resolve()
}

interface TlsResponse {
  status: number
  json: any
  /** DER خامِ گواهیِ ارائه‌شده توسط سرور (برای سنجش با پاسخ جفت‌سازی). */
  peerRaw: Buffer | null
}

function tlsRequest(opts: {
  host: string
  port: number
  path: string
  body?: unknown
  /** فقط برای نخستین تماس جفت‌سازی؛ بعد از آن همیشه true. */
  rejectUnauthorized?: boolean
  ca?: string[]
  timeoutMs?: number
}): Promise<TlsResponse> {
  const data = opts.body === undefined ? '' : JSON.stringify(opts.body)
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        host: opts.host,
        port: opts.port,
        path: opts.path,
        method: opts.body === undefined ? 'GET' : 'POST',
        rejectUnauthorized: opts.rejectUnauthorized ?? true,
        ...(opts.ca ? { ca: opts.ca } : {}),
        // هویت = خودِ گواهیِ پین‌شده؛ بررسی نام میزبان نمی‌خواهیم تا عوضِ IP
        // دستگاه اصلی (DHCP) پین را نشکند.
        checkServerIdentity: () => undefined,
        headers:
          data === ''
            ? {}
            : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }
      },
      (res) => {
        // گواهیِ سرور باید همین‌جا (پیش از بسته‌شدن سوکت) خوانده شود.
        let peerRaw: Buffer | null = null
        try {
          const peer = (res.socket as any).getPeerCertificate?.()
          if (peer?.raw) peerRaw = Buffer.from(peer.raw)
        } catch {
          peerRaw = null
        }
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json: any = null
          try {
            json = text ? JSON.parse(text) : null
          } catch {
            json = null
          }
          resolve({ status: res.statusCode ?? 0, json, peerRaw })
        })
      }
    )
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          const error: any = new Error('درخواست از مهلت پاسخ گذشت؛ نتیجه ممکن است در صندوق اصلی ثبت شده باشد.')
          error.code = 'TERMINAL_REQUEST_TIMEOUT'
          req.destroy(error)
        }, opts.timeoutMs)
      : undefined
    timer?.unref?.()
    req.on('close', () => { if (timer) clearTimeout(timer) })
    req.on('error', (e) => reject(e))
    if (data) req.write(data)
    req.end()
  })
}

function networkError(e: unknown): Error {
  const code = (e as any)?.code
  if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENOTFOUND' || code === 'ETIMEDOUT') {
    return new Error('ارتباط با صندوق اصلی برقرار نشد؛ آدرس و پورت دروازه را در صندوق اصلی ببینید و شبکه را بسنجید.')
  }
  if (code === 'ECONNRESET' || code === 'EPIPE') {
    return new Error('ارتباط با صندوق اصلی وسط کار قطع شد؛ دوباره تلاش کنید.')
  }
  return new Error('خطای شبکه در تماس با صندوق اصلی.')
}

/**
 * جفت‌سازی با صندوق اصلی: کلید تازه، تماس TOFU با سنجشِ گواهی، ذخیرهٔ پین.
 * بار دیگر صدا زدن با کدِ تازه، همان فایل را به‌روز می‌کند (تجدید جفت‌سازی).
 */
export async function pairWithMain(input: {
  host: string
  port: number
  code: string
}): Promise<{ number: number; changeFloat: number }> {
  if (loadPendingRetry())
    throw new Error('درخواست قبلی هنوز تعیین تکلیف نشده است؛ پیش از جفت‌سازی مجدد، همان شناسهٔ پیگیری را در صندوق اصلی بررسی کنید.')
  const host = String(input?.host ?? '').trim()
  const port = Number(input?.port)
  const code = String(input?.code ?? '').trim().toUpperCase()
  if (!host || !Number.isSafeInteger(port) || port < 1 || port > 65535 || !/^[A-Z0-9]{8}$/.test(code)) {
    throw new Error('آدرس، پورت و کد ۸ نویسهٔ جفت‌سازی را کامل و درست وارد کنید.')
  }
  const keyHash = randomBytes(32).toString('hex')
  let res: TlsResponse
  try {
    res = await tlsRequest({
      host,
      port,
      path: '/pair',
      body: { code, keyHash },
      rejectUnauthorized: false // نخستین تماس؛ گواهی همین‌جا بسته می‌شود
    })
  } catch (e) {
    throw networkError(e)
  }
  if (res.status !== 200 || res.json?.ok !== true) {
    const reason = String(res.json?.error ?? '')
    throw new Error(REASON_TEXT[reason] ?? 'جفت‌سازی انجام نشد؛ کد و آدرس را دوباره بسنجید.')
  }
  const cert = String(res.json.cert ?? '')
  if (!cert.includes('BEGIN CERTIFICATE')) throw new Error('پاسخ جفت‌سازی گواهی نداشت؛ جفت‌سازی انجام نشد.')
  // بستنِ همان درخواست: گواهیِ TLS باید همانِ `cert`ِ پاسخ باشد.
  let peerCert: X509Certificate | null = null
  try {
    peerCert = new X509Certificate(cert)
  } catch {
    throw new Error('گواهیِ دریافتی نامعتبر است؛ جفت‌سازی انجام نشد.')
  }
  if (!res.peerRaw || !peerCert.raw.equals(res.peerRaw)) {
    throw new Error('گواهیِ دروازه با پاسخ جفت‌سازی نمی‌خواند (امکان جعل مسیر)؛ جفت‌سازی انجام نشد.')
  }
  const cfg: TerminalClientConfig = {
    host,
    port,
    cert,
    number: Number(res.json.number),
    keyHash,
    pairedAt: new Date().toISOString()
  }
  if (!Number.isSafeInteger(cfg.number) || cfg.number < 1) {
    throw new Error('صندوق اصلی شمارهٔ صندوق نداد؛ جفت‌سازی انجام نشد.')
  }
  saveConfig(cfg)
  return { number: cfg.number, changeFloat: Number(res.json.changeFloat ?? 0) }
}

/**
 * کلیدِ پایدارِ تلاشِ شبکه‌ای (۴-۱۴۷ و T3): اگر پاسخِ یک درخواست هرگز نرسید
 * (قطعی شبکه)، همان درخواستِ بعدی با **همان کلید** می‌رود تا صندوق اصلی فاکتورِ
 * دوم نسازد؛ پاسخِ رسیده (هر نوع) این کلید را تمام می‌کند.
 */
const fingerprintOf = (payload: unknown): string =>
  createHash('sha256').update(JSON.stringify(payload ?? null)).digest('hex')

/** فقط برای آزمون‌ها. */
export function __pendingTerminalRetryForTest(): Omit<PendingTerminalRetry, 'payload'> | null {
  const row = loadPendingRetry()
  return row ? { channel: row.channel, fp: row.fp, key: row.key } : null
}

/** فراخوانی یک کانالِ مجاز روی دروازهٔ صندوق اصلی (با پینِ گواهی). */
async function callTerminalUnlocked(channel: string, payload: unknown): Promise<any> {
  const cfg = loadConfig()
  if (!cfg) throw new Error('این رایانه هنوز با صندوق اصلی جفت‌سازی نشده است.')
  const fp = fingerprintOf(payload)
  const isWrite = terminalChannelKind(channel) === 'write'
  const pending = isWrite ? loadPendingRetry() : null
  if (pending && (pending.channel !== channel || pending.fp !== fp)) {
    throw new Error('یک درخواست قبلی هنوز نتیجهٔ قطعی ندارد؛ پیش از عملیات تازه، همان درخواست را با همان اطلاعات پیگیری کنید یا کد پیگیری را به صندوق اصلی بدهید.')
  }
  const requestKey = pending?.key ?? randomBytes(32).toString('hex')
  // Persist identity and the exact retry payload before the first network byte.
  // The whole outbox record is protected by Electron safeStorage; never fall
  // back to writing payment/customer fields in plaintext.
  if (isWrite && !pending) persistPendingRetry({ channel, fp, key: requestKey, payload: payload ?? {} })
  let res: TlsResponse
  try {
    res = await tlsRequest({
      host: cfg.host,
      port: cfg.port,
      path: '/call',
      body: {
        number: cfg.number,
        keyHash: cfg.keyHash,
        channel,
        payload: payload ?? {},
        requestKey,
        // ۴-۱۴۸ — نسخهٔ یکسان در هر دست دادن؛ دروازهٔ ناهم‌خوان را همین رد می‌کند.
        version: APP_VERSION
      },
      rejectUnauthorized: true,
      ca: [cfg.cert],
      timeoutMs: isWrite ? 30_000 : 10_000
    })
  } catch (e: any) {
    const code = String(e?.code ?? '')
    const safeToForget = ['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'EAI_AGAIN', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(code)
    if (isWrite && safeToForget) {
      clearPendingRetry()
      throw new Error('درخواست به صندوق اصلی ارسال نشد؛ ثبت انجام نشده است. شبکه/آدرس صندوق اصلی را بررسی کنید و سپس از همین صندوق اقدام کنید.')
    }
    if (isWrite) {
      // The server may have committed before the response was lost. Keep the
      // same durable key and block a different write until this one is retried.
      throw new Error(`وضعیت ثبت نامعلوم است؛ عملیات تازه ثبت نکنید. شناسهٔ پیگیری: ${requestKey}. برای تعیین تکلیف، همان درخواست را با همان اطلاعات دوباره پیگیری کنید.`)
    }
    throw networkError(e)
  }
  if (res.status === 200 && res.json?.ok === true) {
    if (isWrite) clearPendingRetry()
    return res.json.data
  }
  // These responses are issued before a business write begins; a 5xx or an
  // unreadable 200 is outcome-unknown and must retain the same operation key.
  if (isWrite && [400, 401, 403, 404, 409, 413].includes(res.status)) clearPendingRetry()
  if (isWrite && (res.status >= 500 || res.status === 200))
    throw new Error(`پاسخ قطعی از صندوق اصلی نرسید؛ ثبت ممکن است انجام شده باشد. عملیات تازه ثبت نکنید. شناسهٔ پیگیری: ${requestKey}.`)
  const message = typeof res.json?.message === 'string' && res.json.message ? res.json.message : ''
  const reason = String(res.json?.error ?? '')
  throw new Error(
    message ||
      REASON_TEXT[reason] ||
      (reason ? `درخواست در صندوق اصلی رد شد: ${reason}` : `صندوق اصلی درخواست را رد کرد (${res.status}).`)
  )
}

/** نوشتن‌های این دستگاه را هم صف می‌کند تا دو IPC هم‌زمان دفتر Outbox را overwrite نکنند. */
export function callTerminal(channel: string, payload: unknown): Promise<any> {
  if (terminalChannelKind(channel) !== 'write') return callTerminalUnlocked(channel, payload)
  const next = terminalWriteTail.then(() => callTerminalUnlocked(channel, payload))
  terminalWriteTail = next.then(() => undefined, () => undefined)
  return next
}

/** ارسال دوبارهٔ دقیق همان درخواست پایدار پس از Restart/قطع پاسخ. */
export async function retryPendingTerminalRequest(): Promise<any> {
  const pending = loadPendingRetry()
  if (!pending) throw new Error('درخواست بلاتکلیفی برای پیگیری وجود ندارد.')
  return callTerminal(pending.channel, pending.payload)
}

/** پاک‌کردن جفت‌سازی (برای شروع تازه یا فروشگاهی که صندوق اصلی‌اش عوض شده). */
export function forgetTerminalClient(): void {
  if (loadPendingRetry())
    throw new Error('درخواست ثبت‌نشده یا بلاتکلیف باقی مانده است؛ پیش از فراموش‌کردن جفت‌سازی، همان درخواست را تعیین تکلیف کنید.')
  try {
    if (existsSync(configPath())) unlinkSync(configPath())
  } catch {
    /* فایل نبود یا پاک نشد؛ کش در هر حال صفر می‌شود */
  }
  configCache = null
  clearPendingRetry()
}
