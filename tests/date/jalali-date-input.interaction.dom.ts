// Reproduce manual two-digit Jalali month entry through the real controlled React input.
// node --import ./test/harness/register.mjs tests/date/jalali-date-input.interaction.dom.ts
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { existsSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'

const bundlePath = resolve('tests/date/.jalali-date-input-interaction-tmp.mjs')
try {
  await build({
    entryPoints: [resolve('src/renderer/src/components/JalaliDateInput.tsx')],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    tsconfig: resolve('tsconfig.json'),
    external: ['react', 'react-dom', 'react-dom/*'],
    logLevel: 'silent'
  })
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost' })
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    InputEvent: dom.window.InputEvent,
    Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true
  })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { default: JalaliDateInput } = await import(`${pathToFileURL(bundlePath).href}?run=${Date.now()}`)
  const { act } = React as any
  const host = document.getElementById('root')!
  const root = createRoot(host)
  let value = '1405/01/02'
  function Harness() {
    const [date, setDate] = React.useState(value)
    value = date
    return React.createElement(JalaliDateInput, { value: date, onChange: setDate })
  }
  await act(async () => { root.render(React.createElement(Harness)) })
  const inputs = [...host.querySelectorAll('input')] as HTMLInputElement[]
  assert.equal(inputs.length, 3)
  const month = inputs[1]
  const nativeValueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
  const type = async (input: HTMLInputElement, digit: string) => {
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? start
    const updated = input.value.slice(0, start) + digit + input.value.slice(end)
    await act(async () => {
      nativeValueSetter.call(input, updated)
      input.setSelectionRange(start + digit.length, start + digit.length)
      input.dispatchEvent(new dom.window.InputEvent('input', {
        bubbles: true, inputType: 'insertText', data: digit
      }))
    })
  }
  month.focus()
  assert.equal(month.selectionStart, 0, 'click/focus selects the existing segment for replacement')
  assert.equal(month.selectionEnd, 2)
  await type(month, '1')
  assert.equal(month.value, '1', 'first digit is retained while the month remains focused')
  await type(month, '0')
  assert.equal(value, '1405/10/02', 'typing month 10 must not be overwritten by stale blur padding')
  assert.equal(month.value, '10')
  assert.equal(document.activeElement?.getAttribute('aria-label'), 'روز', 'two-digit month still auto-advances')
  const day = inputs[2]
  day.focus()
  assert.equal(day.selectionStart, 0)
  assert.equal(day.selectionEnd, 2)
  await type(day, '3')
  await type(day, '1')
  assert.equal(value, '1405/10/31', 'day 31 is entered without stale blur overwrite')
  await act(async () => root.unmount())
  dom.window.close()
  console.log('JalaliDateInput two-digit manual entry: PASS')
} finally {
  if (existsSync(bundlePath)) unlinkSync(bundlePath)
}
