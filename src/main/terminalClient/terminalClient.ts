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
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { dirname, join } from 'node:path'
import { app } from 'electron'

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
  VERSION_MISMATCH:
    'نسخهٔ این صندوق با برنامهٔ اصلی فرق دارد؛ همان نسخهٔ برنامهٔ اصلی را روی این رایانه نصب کنید.',
  OWNERSHIP: 'چاپ دوباره فقط برای سندهای همین صندوق است.'
}

const configPath = (): string => join(app.getPath('userData'), 'terminal-config.json')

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
} {
  const cfg = loadConfig()
  return cfg
    ? { mode: 'terminal', config: { host: cfg.host, port: cfg.port, number: cfg.number } }
    : { mode: 'main', config: null }
}

/** فقط برای آزمون‌ها: کشِ حالت را خالی می‌کند. */
export function __resetTerminalClientForTest(): void {
  configCache = undefined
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
let pendingRetry: { channel: string; fp: string; key: string } | null = null
const fingerprintOf = (payload: unknown): string =>
  createHash('sha256').update(JSON.stringify(payload ?? null)).digest('hex')

/** فقط برای آزمون‌ها. */
export function __pendingTerminalRetryForTest(): { channel: string; fp: string; key: string } | null {
  return pendingRetry ? { ...pendingRetry } : null
}

/** فراخوانی یک کانالِ مجاز روی دروازهٔ صندوق اصلی (با پینِ گواهی). */
export async function callTerminal(channel: string, payload: unknown): Promise<any> {
  const cfg = loadConfig()
  if (!cfg) throw new Error('این رایانه هنوز با صندوق اصلی جفت‌سازی نشده است.')
  const fp = fingerprintOf(payload)
  const reuse = pendingRetry !== null && pendingRetry.channel === channel && pendingRetry.fp === fp
  const requestKey = reuse && pendingRetry ? pendingRetry.key : randomBytes(32).toString('hex')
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
      ca: [cfg.cert]
    })
  } catch (e) {
    // پاسخ نرسید ⇒ همین کلید برای تلاشِ بعدی نگه داشته می‌شود (T3).
    pendingRetry = { channel, fp, key: requestKey }
    throw networkError(e)
  }
  pendingRetry = null
  if (res.status === 200 && res.json?.ok === true) return res.json.data
  const message = typeof res.json?.message === 'string' && res.json.message ? res.json.message : ''
  const reason = String(res.json?.error ?? '')
  throw new Error(
    message ||
      REASON_TEXT[reason] ||
      (reason ? `درخواست در صندوق اصلی رد شد: ${reason}` : `صندوق اصلی درخواست را رد کرد (${res.status}).`)
  )
}

/** پاک‌کردن جفت‌سازی (برای شروع تازه یا فروشگاهی که صندوق اصلی‌اش عوض شده). */
export function forgetTerminalClient(): void {
  try {
    if (existsSync(configPath())) unlinkSync(configPath())
  } catch {
    /* فایل نبود یا پاک نشد؛ کش در هر حال صفر می‌شود */
  }
  configCache = null
  pendingRetry = null
}
