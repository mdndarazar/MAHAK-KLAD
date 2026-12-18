// رفتار واقعی React کارت تنظیمات پاداش؛ IPC فقط در مرز renderer شبیه‌سازی شده است.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'

const out = resolve('node_modules/.cache/reward-settings-ui-test.cjs')
await build({ entryPoints: ['src/renderer/src/components/RewardSettingsCard.tsx'], outfile: out, bundle: true,
  platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' })
const calls = []
let readError = false
let stored = JSON.stringify({ enabled: false, thresholdX: 100000000, rewardY: 500000 })
globalThis.window = { api: { channels: { settingsGet: 'settings:get', settingsSet: 'settings:set' }, invoke: async (channel, payload) => {
  calls.push({ channel, payload })
  if (channel === 'settings:get') return readError ? { ok: false, error: 'خواندن ناموفق' } : { ok: true, data: stored }
  if (channel === 'settings:set') { stored = payload.value; return { ok: true, data: { key: payload.key } } }
  throw Error(`unexpected channel ${channel}`)
} }, dispatchEvent() {} }
const require = createRequire(import.meta.url)
const Card = require(out).default
let tree
await act(async () => { tree = TestRenderer.create(React.createElement(Card)) })
const root = () => tree.root
const inputs = () => root().findAllByType('input')
const button = () => root().findAllByType('button').find((b) => b.children.includes('ذخیرهٔ تنظیمات پاداش'))
assert.equal(inputs().find((i) => i.props.type === 'checkbox').props.checked, false)
assert.equal(inputs().filter((i) => i.props.inputMode === 'numeric')[0].props.value, '100000000')
await act(async () => { inputs().find((i) => i.props.type === 'checkbox').props.onChange({ target: { checked: true } }) })
await act(async () => { inputs().filter((i) => i.props.inputMode === 'numeric')[0].props.onChange({ target: { value: '۱۹۹۰۰۰۰۰۰' } }) })
await act(async () => { inputs().filter((i) => i.props.inputMode === 'numeric')[1].props.onChange({ target: { value: '۵۰۰۰۰۰' } }) })
await act(async () => { inputs().find((i) => i.props.type === 'password').props.onChange({ target: { value: '۱۲۳۴' } }) })
await act(async () => { button().props.onClick() })
let saved = calls.filter((c) => c.channel === 'settings:set')
assert.equal(saved.length, 1)
assert.equal(saved[0].payload.key, 'credit.reward')
assert.equal(saved[0].payload.managerPassword, '1234')
assert.deepEqual(JSON.parse(saved[0].payload.value), { enabled: true, thresholdX: 199000000, rewardY: 500000 })
assert.ok(root().findAllByProps({ role: 'status' }).length)
await act(async () => { inputs().filter((i) => i.props.inputMode === 'numeric')[1].props.onChange({ target: { value: '-5' } }) })
await act(async () => { button().props.onClick() })
assert.equal(calls.filter((c) => c.channel === 'settings:set').length, 1, 'عدد منفی نباید ارسال شود')
assert.ok(root().findAllByProps({ role: 'alert' }).length)
await act(async () => { inputs().filter((i) => i.props.inputMode === 'numeric')[0].props.onChange({ target: { value: '' } }) })
await act(async () => { inputs().filter((i) => i.props.inputMode === 'numeric')[1].props.onChange({ target: { value: '0' } }) })
await act(async () => { button().props.onClick() })
saved = calls.filter((c) => c.channel === 'settings:set')
assert.deepEqual(JSON.parse(saved[1].payload.value), { enabled: true, thresholdX: null, rewardY: 0 })
await act(async () => { tree.unmount() })
readError = true
await act(async () => { tree = TestRenderer.create(React.createElement(Card)) })
assert.equal(button().props.disabled, true, 'خطای خواندن نباید به بازنویسی تنظیم ذخیره‌شده منجر شود')
assert.ok(root().findAllByProps({ role: 'alert' }).length)
await act(async () => { tree.unmount() })
console.log('reward-settings-ui: PASS')
