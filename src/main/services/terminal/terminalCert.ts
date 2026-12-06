/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۵/۷-۱) — گواهی self-signed دروازهٔ صندوق فرعی.
 *
 * دروازه روی LAN با HTTPS بالا می‌آید و صندوق فرعی هنگام جفت‌سازی همین گواهی را
 * «پین» می‌کند (درخواست بعدی فقط با همین گواهی پذیرفته می‌شود). گواهی یک‌بار روی
 * **همان رایانهٔ فروشگاه** ساخته می‌شود (`selfsigned`، خالص جاوااسکریپت چون
 * ویندوز openssl ندارد) و در `userData` می‌ماند تا با هر بار باز شدن برنامه
 * عوض نشود؛ اگر کلید پاک شود، گواهی تازه ساخته می‌شود و صندوق‌ها باید دوباره
 * جفت‌سازی شوند (روشن و قابل درک).
 *
 * SAN شامل `localhost` و همهٔ IPv4های LAN همان دستگاه است تا اتصال با هر IP
 * محلی پوشش داشته باشد.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { generate } from 'selfsigned'

export interface TerminalPems {
  cert: string
  key: string
}

let cached: TerminalPems | null = null

type SanEntry = { type: 2; value: string } | { type: 7; ip: string }

function sanAltNames(): SanEntry[] {
  const alt: SanEntry[] = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' }
  ]
  for (const infos of Object.values(networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv4' && !info.internal) alt.push({ type: 7, ip: info.address })
    }
  }
  return alt
}

function validPem(cert: string, key: string): boolean {
  return cert.includes('BEGIN CERTIFICATE') && key.includes('PRIVATE KEY')
}

/**
 * گواهی دروازه را تضمین می‌کند: از فایل می‌خواند، وگرنه می‌سازد و می‌نویسد.
 * `dir` فقط برای آزمون‌ها قابل تزریق است؛ پیش‌فرض userData برنامه.
 */
export async function ensureTerminalCert(dir?: string): Promise<TerminalPems> {
  if (cached) return cached
  const base = dir ?? app.getPath('userData')
  const certPath = join(base, 'terminal-cert.pem')
  const keyPath = join(base, 'terminal-key.pem')
  if (existsSync(certPath) && existsSync(keyPath)) {
    try {
      const cert = readFileSync(certPath, 'utf8')
      const key = readFileSync(keyPath, 'utf8')
      if (validPem(cert, key)) {
        cached = { cert, key }
        return cached
      }
    } catch {
      /* فایل ناقص ⇒ ساختِ تازه */
    }
  }
  mkdirSync(base, { recursive: true })
  const pems = await generate([{ name: 'commonName', value: 'MahakPOS-Terminal' }], {
    keySize: 2048,
    // selfsigned v5 به‌جای `days` تاریخِ پایان می‌خواهد؛ ۱۰ سال تا پایانِ عمرِ
    // دستگاه فروشگاه کافی است (گواهی عوض شود ⇒ جفت‌سازی دوباره).
    notAfterDate: new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000),
    algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames: sanAltNames() }]
  })
  writeFileSync(certPath, pems.cert, { encoding: 'utf8', mode: 0o600 })
  writeFileSync(keyPath, pems.private, { encoding: 'utf8', mode: 0o600 })
  cached = { cert: pems.cert, key: pems.private }
  return cached
}

/** فقط برای آزمون‌ها: کشِ درون‌برنامه‌ای را خالی می‌کند تا خواندن از فایل دوباره سنجیده شود. */
export function __resetTerminalCertCacheForTest(): void {
  cached = null
}
