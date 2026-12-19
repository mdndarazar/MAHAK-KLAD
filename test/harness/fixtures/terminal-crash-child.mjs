/**
 * فرایندِ کودک آزمون Restart (طرح §۹ — C-02 بند ۲).
 * یک فروش صندوق فرعی را از همان مسیر واقعی dispatchTerminal اجرا می‌کند و
 * عمداً فرایند را می‌کُشد:
 *   CRASH_AT=before  ⇒ پیش از نوشتنِ فروش (هیچ اثری نباید بماند)
 *   CRASH_AT=after   ⇒ پس از commit فروش و پیش از ثبت «COMMITTED» در دفتر
 */
import { readFileSync } from 'node:fs'

const { salesService } = await import('../../../src/main/services/SalesService.ts')
const { registerTerminalChannel, dispatchTerminal } = await import(
  '../../../src/main/services/terminal/terminalSender.ts'
)

const { payload, requestKey, terminalNumber, crashAt } = JSON.parse(
  readFileSync(process.env.CHILD_INPUT, 'utf8')
)

registerTerminalChannel('sale:create', async (p) => {
  if (crashAt === 'before') process.exit(9)
  const invoice = await salesService.create(p)
  if (crashAt === 'after') process.exit(9)
  return invoice
})

await dispatchTerminal('sale:create', payload, terminalNumber, requestKey)
process.exit(0)
