// S46 interaction test in a browser-like DOM. IPC/print backend is mocked; no physical printer is attached.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { existsSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const bundlePath = resolve('tests/reward-credit/.reward-handoff-interaction-tmp.mjs')
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
const calls: Array<{ channel: string; payload: any }> = []
let failNextPrint = false
const channels = {
  creditDeliveryPrint: 'credit:delivery:print',
  creditDeliveryConfirm: 'credit:delivery:confirm',
  creditSellerReprint: 'credit:seller-reprint'
}
const mockedWindow = Object.assign(dom.window, {
  api: {
    channels,
    invoke: async (channel: string, payload: any) => {
      calls.push({ channel, payload })
      if (channel === channels.creditDeliveryPrint && failNextPrint) {
        failNextPrint = false
        return { ok: false, error: 'پرینتر آماده نیست', code: 'PRINTER_UNAVAILABLE' }
      }
      if (channel === channels.creditDeliveryPrint) return { ok: true, data: { message: 'گواهی در صف چاپ قرار گرفت' } }
      if (channel === channels.creditDeliveryConfirm) return { ok: true, data: { replayed: false } }
      if (channel === channels.creditSellerReprint) return { ok: true, data: { message: 'چاپ دوباره ثبت شد' } }
      return { ok: false, error: `unexpected channel ${channel}` }
    }
  },
  confirm: () => true
})
for (const [key, value] of Object.entries({
  window: mockedWindow,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  CustomEvent: dom.window.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })

try {
  await build({
    entryPoints: [resolve('src/renderer/src/components/returns/ReturnCreditHandoffActions.tsx')],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    tsconfig: resolve('tsconfig.json'),
    external: ['react', 'react-dom', 'react-dom/*'],
    logLevel: 'silent'
  })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { act } = React
  const { default: Component } = await import(`${pathToFileURL(bundlePath).href}?interaction=${Date.now()}`)
  const rootElement = dom.window.document.getElementById('root')!
  const root = createRoot(rootElement)
  const credit = { id: 731, amount: 500_000, status: 'ACTIVE', publicReference: 'RW-731', printCount: 0, source: 'REWARD' }
  const click = async (button: HTMLButtonElement) => act(async () => { button.click(); await new Promise(resolve => setTimeout(resolve, 0)) })
  const findButton = (text: string) => {
    const buttons = [...rootElement.querySelectorAll('button')]
    const button = buttons.find(element => element.textContent?.trim() === text) ?? buttons.find(element => element.textContent?.includes(text))
    assert.ok(button, `button exists: ${text}`)
    return button as HTMLButtonElement
  }

  await act(async () => root.render(React.createElement(Component, { credits: [credit] })))
  assert.match(rootElement.textContent ?? '', /اعتبار از لحظه‌ی صدور فعال است/)
  failNextPrint = true
  await click(findButton('چاپ گواهی بارکد'))
  assert.equal(calls.at(-1)?.channel, channels.creditDeliveryPrint)
  assert.match(rootElement.textContent ?? '', /پرینتر آماده نیست/)
  assert.ok(rootElement.querySelector('button')?.textContent?.includes('چاپ گواهی بارکد'), 'failed print leaves first-print action available')

  await click(findButton('چاپ گواهی بارکد'))
  assert.equal(calls.at(-1)?.channel, channels.creditDeliveryPrint)
  assert.deepEqual(calls.at(-1)?.payload, { id: credit.id, copies: 1 })
  assert.match(rootElement.textContent ?? '', /گواهی در صف چاپ قرار گرفت/)
  await click(findButton('ثبت سابقه‌ی تحویل واقعی'))
  assert.equal(calls.at(-1)?.channel, channels.creditDeliveryConfirm)
  assert.deepEqual(calls.at(-1)?.payload, { id: credit.id })
  assert.match(rootElement.textContent ?? '', /سابقه‌ی تحویل ثبت شده · اعتبار فعال است/)

  await act(async () => root.render(React.createElement(Component, { credits: [{ ...credit, id: 732, publicReference: 'RW-732', printCount: 1 }] })))
  await click(findButton('چاپ دوباره (با دلیل)'))
  const other = [...rootElement.querySelectorAll('input[type=radio]')].find(input => (input as HTMLInputElement).parentElement?.textContent?.includes('سایر')) as HTMLInputElement
  assert.ok(other, 'other reason option exists')
  await act(async () => { other.click() })
  const explanation = rootElement.querySelector('input[placeholder*="توضیح"]') as HTMLInputElement
  assert.ok(explanation, 'OTHER reason requires explanation')
  const reprintButton = findButton('چاپ دوباره')
  assert.equal(reprintButton.disabled, true, 'short OTHER explanation blocks reprint')
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set
    setter?.call(explanation, 'توضیح کافی برای آزمون')
    explanation.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    explanation.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  assert.equal(findButton('چاپ دوباره').disabled, false, 'valid OTHER explanation enables reprint')
  await click(findButton('چاپ دوباره'))
  assert.equal(calls.at(-1)?.channel, channels.creditSellerReprint)
  assert.deepEqual(calls.at(-1)?.payload, { id: 732, reasonCode: 'OTHER', explanation: 'توضیح کافی برای آزمون' })
  assert.match(rootElement.textContent ?? '', /چاپ دوباره ثبت شد/)
  await act(async () => root.unmount())
  console.log('reward-handoff-interaction.dom: PASS (print error/retry, first print, optional handoff, justified seller reprint)')
} finally {
  if (existsSync(bundlePath)) unlinkSync(bundlePath)
  dom.window.close()
}
