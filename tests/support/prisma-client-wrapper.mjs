/**
 * جایگزینِ `@prisma/client` برای فرزندانِ تستِ crash-recovery:
 *  - فایلِ دیتابیس وجود ندارد ⇒ همان رفتارِ هارنس (ساختِ اولیه از migrationها)
 *  - فایل وجود دارد ⇒ مسیرِ `fresh:false`ِ خودِ stub (باز کردنِ موجود، بدون
 *    `rmSync`/بازنویسی) — چون هارنس برای «یک فرایند-یک دیتابیسِ تازه» طراحی
 *    شده و هر بازشدنِ تازه، فایل را پاک میکند. این تست عمداً چند فرایندِ
 *    متوالی روی یک فایل میکشد.
 * بقیهٔ صادرات همان stub اصلیاند تا هیچ رفتارِ دیگری عوض نشود.
 */
import { existsSync } from 'node:fs'
import { PrismaClient as RealPrismaClient, Prisma, default as realDefault } from '../../test/harness/stubs/prismaClient.mjs'

export { Prisma }
export default realDefault

export class PrismaClient {
  constructor(options = {}) {
    const file = process.env.HARNESS_DB
    if (file && existsSync(file) && !options?.datasources?.db?.url) {
      return new RealPrismaClient({ ...options, datasources: { db: { url: 'file:' + file } } })
    }
    return new RealPrismaClient(options)
  }
}
