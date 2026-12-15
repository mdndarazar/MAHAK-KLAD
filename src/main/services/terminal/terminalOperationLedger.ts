import { createHash } from 'node:crypto'
import { safeStorage } from 'electron'
import { prisma } from '../../db/client'

export type TerminalOperationRecord = {
  terminalNumber: number
  requestKey: string
  channel: string
  fingerprint: string
  payloadEncrypted: string
  status: 'PENDING' | 'COMMITTED'
  resultEncrypted?: string | null
  createdAt?: Date
  updatedAt?: Date
}

const table = () => (prisma as any).terminalOperation
const recordKey = (terminalNumber: number, requestKey: string) => `${terminalNumber}:${requestKey}`
const jsonText = (value: unknown) => JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? Number(item) : item) ?? 'null'
const fingerprintOf = (channel: string, payload: unknown) =>
  createHash('sha256').update(jsonText({ channel, payload })).digest('hex')

function encryptJson(value: unknown): string {
  if (!safeStorage.isEncryptionAvailable())
    throw new Error('ذخیره‌سازی امن Main در دسترس نیست؛ برای جلوگیری از ثبت تکراری، درخواست صندوق فرعی اجرا نشد.')
  return safeStorage.encryptString(jsonText(value)).toString('base64')
}

function decryptJson(value: string): any {
  if (!safeStorage.isEncryptionAvailable())
    throw new Error('قفل ذخیره‌سازی امن سیستم‌عامل باز نیست؛ درخواست صندوق فرعی را دوباره اجرا نکنید و وضعیت را بررسی کنید.')
  return JSON.parse(safeStorage.decryptString(Buffer.from(value, 'base64')))
}

function validateIdentity(terminalNumber: number, requestKey: string): void {
  if (!Number.isSafeInteger(terminalNumber) || terminalNumber < 1 || !/^[0-9a-f]{64}$/i.test(requestKey))
    throw new Error('هویت درخواست صندوق فرعی معتبر نیست.')
}

async function findOperation(terminalNumber: number, requestKey: string): Promise<TerminalOperationRecord | null> {
  return await table().findFirst({
    where: { terminalNumber, requestKey: requestKey.toLowerCase() }
  })
}

/**
 * Durable Main-side request inbox. PENDING is persisted before business dispatch;
 * domain-level idempotency remains the commit authority if Main restarts after
 * the business transaction but before this receipt changes to COMMITTED.
 */
export async function runTerminalOperation<T>(input: {
  terminalNumber: number
  requestKey: string
  channel: string
  payload: unknown
  execute: (payload: any) => Promise<T> | T
}): Promise<T> {
  const { terminalNumber, requestKey, channel } = input
  validateIdentity(terminalNumber, requestKey)
  const normalizedKey = requestKey.toLowerCase()
  const fingerprint = fingerprintOf(channel, input.payload)
  let row: TerminalOperationRecord | null = await findOperation(terminalNumber, normalizedKey)
  if (!row) {
    try {
      row = await table().create({
        data: {
          terminalNumber,
          requestKey: normalizedKey,
          channel,
          fingerprint,
          payloadEncrypted: encryptJson(input.payload),
          status: 'PENDING',
          createdAt: new Date(),
          updatedAt: new Date()
        }
      })
    } catch (error: any) {
      if (error?.code !== 'P2002' && !/unique constraint/i.test(String(error?.message ?? ''))) throw error
      row = await findOperation(terminalNumber, normalizedKey)
      if (!row) throw error
    }
  }
  if (!row) throw new Error('رسید درخواست صندوق فرعی ساخته نشد؛ هیچ عملیات تازه‌ای اجرا نشد.')
  if (row.channel !== channel || row.fingerprint !== fingerprint)
    throw Object.assign(new Error('این کد پیگیری قبلاً به درخواست دیگری تعلق دارد؛ هیچ عملیات تازه‌ای اجرا نشد.'), { code: 'IDEMPOTENCY_MISMATCH' })
  if (row.status === 'COMMITTED') {
    if (!row.resultEncrypted) throw new Error('رسید مرکزی ناقص است؛ درخواست تازه نسازید و کد پیگیری را به مدیر بدهید.')
    return decryptJson(row.resultEncrypted) as T
  }

  // Always execute the exact payload retained with the first acceptance, not a
  // later caller's object. Its fingerprint has already been checked above.
  const persistedPayload = decryptJson(row.payloadEncrypted)
  const result = await input.execute(persistedPayload)
  const resultEncrypted = encryptJson(result)
  const updated = await table().updateMany({
    where: { terminalNumber, requestKey: normalizedKey, status: 'PENDING' },
    data: { status: 'COMMITTED', resultEncrypted, updatedAt: new Date() }
  })
  if (updated.count !== 1) throw new Error('رسید مرکزی هم‌زمان تغییر کرده است؛ درخواست تازه نسازید و وضعیت را بررسی کنید.')
  // همان شکل کانونیِ replay را برمی‌گردانیم (Date ⇒ رشته و مانند آن)، تا اولین پاسخ و retry یکی باشند.
  return decryptJson(resultEncrypted) as T
}

export async function getTerminalOperation(terminalNumber: number, requestKey: string): Promise<{
  channel: string
  status: 'PENDING' | 'COMMITTED'
  payload?: unknown
  result?: unknown
} | null> {
  validateIdentity(terminalNumber, requestKey)
  const row = await findOperation(terminalNumber, requestKey.toLowerCase())
  if (!row) return null
  if (row.status === 'COMMITTED') {
    if (!row.resultEncrypted) throw new Error('رسید مرکزی ناقص است؛ درخواست تازه نسازید و کد پیگیری را به مدیر بدهید.')
    return { channel: row.channel, status: 'COMMITTED', result: decryptJson(row.resultEncrypted) }
  }
  return { channel: row.channel, status: 'PENDING', payload: decryptJson(row.payloadEncrypted) }
}

export function terminalOperationFingerprint(channel: string, payload: unknown): string {
  return fingerprintOf(channel, payload)
}
