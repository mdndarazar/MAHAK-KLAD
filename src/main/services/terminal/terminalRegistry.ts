/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۵ و ۷-۲) — فهرست صندوق‌ها: `terminals.json` در userData.
 *
 * - شماره در نخستین جفت‌سازی داده می‌شود: کمترین شمارهٔ آزاد (رایانهٔ تازه جای
 *   صندوق قطع‌شده را می‌گیرد). نوشتن فایل اتمی (tmp + rename) و پشت یک قفل
 *   درون‌برنامه‌ای (زنجیرهٔ Promise) است، تا دو جفت‌سازی هم‌زمان یک شماره نگیرند.
 * - کد جفت‌سازی ۸ نویسه‌ای با ۱۰ دقیقه فرصت (الگوی `newPairCode` پیام‌رسان؛ حروف
 *   بی ۰/O و ۱/I) و سقف تلاش اشتباه؛ کد و شمارهٔ تلاش‌ها در خود فایل می‌مانند.
 * - «قطع این صندوق» فقط کلید را بی‌اثر می‌کند (`REVOKED`)؛ شماره و پول خرد ثابت
 *   می‌مانند و شماره برای جفت‌سازی بعدی آزاد می‌شود (۴-۱۴۵).
 * - بیرون از پایگاه است تا بازگردانی یک بکاپ قدیمی کلید صندوقِ قطع‌شده را
 *   برنگرداند (همان الگوی کدهای یک‌بارمصرف؛ ۷-۲).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import {
  isValidKeyHash,
  type PairClaimResult,
  type TerminalPairingSession,
  type TerminalRecord
} from './terminalTypes'

const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** ۱۰ دقیقه فرصت کد جفت‌سازی (۴-۱۴۵/۷-۱). */
export const PAIR_TTL_MS = 10 * 60 * 1000
/** سقف تلاش اشتباه پیش از باطل‌شدن نشست (۷-۱). */
export const PAIR_MAX_ATTEMPTS = 5

interface TerminalsFile {
  version: 1
  terminals: TerminalRecord[]
  pairing: TerminalPairingSession | null
}

export interface PairingBegin {
  code: string
  expiresAt: number
}

export interface TerminalRegistry {
  /** نشست جفت‌سازی تازه؛ نشست قبلی باطل می‌شود. */
  beginPairing(): Promise<PairingBegin>
  /** صندوق تازه کد و کلیدش را می‌فرستد؛ در صورت درستی، کمترین شمارهٔ آزاد را می‌گیرد. */
  claimPairing(code: string, keyHash: string): Promise<PairClaimResult>
  /** همهٔ ردیف‌ها (فعال و قطع‌شده) — نسخهٔ کپی‌شده؛ دست زدن بیرونی اثر ندارد. */
  list(): TerminalRecord[]
  get(number: number): TerminalRecord | null
  /** فعال و هم‌کلید؟ (برای درگاه؛ فقط روی کشِ همین رونوشت.) */
  verifyKey(number: number, keyHash: string): boolean
  /** پول خرد ثابت صندوق (۴-۱۴۵). */
  setChangeFloat(number: number, rials: number): Promise<TerminalRecord>
  /** «قطع این صندوق» (۴-۱۴۵): کلید بی‌اثر؛ شماره و پول خرد می‌مانند. */
  revoke(number: number): Promise<TerminalRecord | null>
  /** از نخستین جفت‌سازی تا همیشه — شرط دیده شدن «گزارش صندوق‌ها» (۴-۱۴۹). */
  hasEverPaired(): boolean
}

function newPairCode(): string {
  const bytes = randomBytes(8)
  let out = ''
  for (const b of bytes) out += PAIR_ALPHABET[b % PAIR_ALPHABET.length]
  return out
}

function safeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function freshFile(): TerminalsFile {
  return { version: 1, terminals: [], pairing: null }
}

function validRecord(v: unknown): v is TerminalRecord {
  if (!v || typeof v !== 'object') return false
  const r = v as Record<string, unknown>
  return (
    Number.isSafeInteger(r.number) &&
    (r.number as number) >= 1 &&
    typeof r.keyHash === 'string' &&
    Number.isSafeInteger(r.changeFloat) &&
    (r.changeFloat as number) >= 0 &&
    (r.status === 'ACTIVE' || r.status === 'REVOKED') &&
    typeof r.pairedAt === 'string'
  )
}

function validPairing(v: unknown): v is TerminalPairingSession {
  if (!v || typeof v !== 'object') return false
  const p = v as Record<string, unknown>
  return (
    typeof p.code === 'string' &&
    /^[A-Z0-9]{8}$/.test(p.code) &&
    Number.isFinite(p.expiresAt) &&
    Number.isSafeInteger(p.attempts) &&
    (p.attempts as number) >= 0
  )
}

export function createTerminalRegistry(opts: { file: string; now?: () => number }): TerminalRegistry {
  const file = opts.file
  const now = opts.now ?? Date.now

  const load = (): TerminalsFile => {
    try {
      if (!existsSync(file)) return freshFile()
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<TerminalsFile>
      if (!parsed || !Array.isArray(parsed.terminals)) return freshFile()
      return {
        version: 1,
        terminals: parsed.terminals.filter(validRecord),
        pairing: validPairing(parsed.pairing) ? parsed.pairing : null
      }
    } catch (e) {
      console.error('[terminal] terminals.json ناقص بود؛ حالت تازه ساخته شد', e)
      return freshFile()
    }
  }

  let data = load()

  const persist = (): void => {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 1) + '\n', 'utf8')
    renameSync(tmp, file)
  }

  /** قفل درون‌برنامه‌ای: هر تغییر کامل می‌خواند-می‌نویسد، پشت سر هم. */
  let chain: Promise<unknown> = Promise.resolve()
  const run = <T>(fn: () => T): Promise<T> => {
    const step = chain.then(fn, fn)
    chain = step.then(
      () => undefined,
      () => undefined
    )
    return step
  }

  const active = (number: number): TerminalRecord | null =>
    data.terminals.find((t) => t.number === number && t.status === 'ACTIVE') ?? null

  return {
    beginPairing(): Promise<PairingBegin> {
      return run(() => {
        const session: TerminalPairingSession = {
          code: newPairCode(),
          expiresAt: now() + PAIR_TTL_MS,
          attempts: 0
        }
        data.pairing = session
        persist()
        return { code: session.code, expiresAt: session.expiresAt }
      })
    },

    claimPairing(code: string, keyHash: string): Promise<PairClaimResult> {
      return run(() => {
        if (
          typeof code !== 'string' ||
          !/^[A-Z0-9]{8}$/.test(code) ||
          !isValidKeyHash(keyHash)
        ) {
          return { ok: false, reason: 'BAD_INPUT' } as PairClaimResult
        }
        const session = data.pairing
        if (!session) return { ok: false, reason: 'NO_SESSION' } as PairClaimResult
        if (now() > session.expiresAt) {
          data.pairing = null
          persist()
          return { ok: false, reason: 'EXPIRED' } as PairClaimResult
        }
        if (session.attempts >= PAIR_MAX_ATTEMPTS) {
          return { ok: false, reason: 'TOO_MANY_ATTEMPTS' } as PairClaimResult
        }
        if (!safeEqualStr(code, session.code)) {
          session.attempts += 1
          persist()
          const reason = session.attempts >= PAIR_MAX_ATTEMPTS ? 'TOO_MANY_ATTEMPTS' : 'WRONG_CODE'
          return { ok: false, reason } as PairClaimResult
        }
        const used = new Set(
          data.terminals.filter((t) => t.status === 'ACTIVE').map((t) => t.number)
        )
        let number = 1
        while (used.has(number)) number += 1
        // شمارهٔ قطع‌شده با همان ردیف برمی‌گردد: پول خرد ثابت می‌ماند (۴-۱۴۵).
        const prior = data.terminals.find((t) => t.number === number) ?? null
        const pairedAt = new Date(now()).toISOString()
        if (prior) {
          prior.keyHash = keyHash.toLowerCase()
          prior.status = 'ACTIVE'
          prior.pairedAt = pairedAt
          data.pairing = null
          persist()
          return { ok: true, number, changeFloat: prior.changeFloat } as PairClaimResult
        }
        const record: TerminalRecord = {
          number,
          keyHash: keyHash.toLowerCase(),
          changeFloat: 0,
          status: 'ACTIVE',
          pairedAt
        }
        data.terminals.push(record)
        data.pairing = null
        persist()
        return { ok: true, number, changeFloat: record.changeFloat } as PairClaimResult
      })
    },

    list(): TerminalRecord[] {
      return data.terminals.map((t) => ({ ...t }))
    },

    get(number: number): TerminalRecord | null {
      const found = data.terminals.find((t) => t.number === number) ?? null
      return found ? { ...found } : null
    },

    verifyKey(number: number, keyHash: string): boolean {
      const record = active(number)
      if (!record || !isValidKeyHash(keyHash)) return false
      return safeEqualStr(record.keyHash, keyHash.toLowerCase())
    },

    setChangeFloat(number: number, rials: number): Promise<TerminalRecord> {
      return run(() => {
        if (!Number.isSafeInteger(rials) || rials < 0) {
          throw new Error('پول خرد ثابت باید عدد صحیحِ صفر یا بزرگ‌تر باشد.')
        }
        const record = active(number)
        if (!record) throw new Error(`صندوق ${number} پیدا نشد یا قطع شده است.`)
        record.changeFloat = rials
        persist()
        return { ...record }
      })
    },

    revoke(number: number): Promise<TerminalRecord | null> {
      return run(() => {
        const record = active(number)
        if (!record) return null
        record.status = 'REVOKED'
        record.keyHash = ''
        persist()
        return { ...record }
      })
    },

    hasEverPaired(): boolean {
      return data.terminals.length > 0
    }
  }
}

let singleton: TerminalRegistry | null = null

/** رجیستری پیش‌فرض برنامهٔ اصلی: `terminals.json` در userData. */
export function terminalRegistry(): TerminalRegistry {
  if (!singleton) {
    singleton = createTerminalRegistry({ file: join(app.getPath('userData'), 'terminals.json') })
  }
  return singleton
}
