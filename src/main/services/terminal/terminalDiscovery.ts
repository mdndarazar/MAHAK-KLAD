/**
 * طرح ۱۴۰۵ · بند ۴-۱۴۸ (بخش ۷ و ۷-۵) — «پیدا کردن برنامهٔ اصلی».
 *
 * درگاهِ صندوق اصلی روی یک UDPِ کوتاه گوش می‌دهد: هر بیکنِ
 * `MAHAK_POS_DISCOVER` را با یک پاسخِ کوتاهِ JSON جواب می‌دهد —
 * `{app, version, port}` — در همان شبکهٔ داخلی. این فقط «نشانی» می‌دهد؛
 * **هویتِ واقعی همان پینِ گواهیِ جفت‌سازی است** (۴-۱۴۸: صندوق فرعی فقط به
 * هویتِ ثابت‌شده وصل می‌شود) — کشف، جایگزینِ پین نیست.
 *
 * خطا/اشغالیِ پورت UDP نباید درگاهِ فروش را بیندازد: کشف نرم شکست می‌خورد.
 */
import { createSocket, type Socket } from 'node:dgram'
import { APP_VERSION } from '@shared/appVersion'

export const DISCOVERY_BEACON = 'MAHAK_POS_DISCOVER'
/** پیش‌فرض UDP کشف؛ با `TERMINAL_DISCOVERY_PORT` یا `opts.udpPort` عوض می‌شود. */
export const DEFAULT_DISCOVERY_PORT = 47470

export interface DiscoveryReply {
  app: 'mahak-pos'
  version: string
  port: number
}

export interface RunningDiscovery {
  udpPort: number
  close(): Promise<void>
}

/** گوش‌دادنِ درگاهِ اصلی؛ `tcpPort` همان پورتِ HTTPSِ دروازه است. */
export async function startTerminalDiscovery(opts: {
  tcpPort: number
  udpPort?: number
  version?: string
}): Promise<RunningDiscovery> {
  const udpPort = Number(opts.udpPort ?? process.env.TERMINAL_DISCOVERY_PORT ?? DEFAULT_DISCOVERY_PORT)
  const version = opts.version ?? APP_VERSION
  const socket: Socket = createSocket('udp4')
  const reply: DiscoveryReply = { app: 'mahak-pos', version, port: opts.tcpPort }

  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject)
    socket.bind(udpPort, () => {
      socket.removeListener('error', reject)
      resolve()
    })
  })
  // پورتِ واقعی (bind با ۰ ⇒ پورتِ تصادفیِ سیستم).
  const boundUdpPort = socket.address().port
  try {
    socket.setBroadcast(true)
  } catch {
    /* بعضی سیستم‌ها broadcast ندارند؛ پاسخ به unicast هم کافی است */
  }
  socket.on('message', (msg, rinfo) => {
    if (msg.toString('utf8').trim() !== DISCOVERY_BEACON) return
    const payload = Buffer.from(JSON.stringify(reply), 'utf8')
    socket.send(payload, 0, payload.length, rinfo.port, rinfo.address, () => {})
  })

  return {
    udpPort: boundUdpPort,
    close: () =>
      new Promise<void>((resolve) => {
        try {
          socket.close(() => resolve())
        } catch {
          resolve()
        }
      })
  }
}

/**
 * سمت صندوق فرعی: بیکن می‌فرستد و پاسخهای کوتاه را جمع می‌کند.
 * `address`/`port` برای آزمون (unicast)؛ پیش‌فرض broadcast شبکه.
 */
export async function discoverMain(
  opts: { address?: string; port?: number; timeoutMs?: number } = {}
): Promise<Array<DiscoveryReply & { host: string }>> {
  const timeoutMs = Number(opts.timeoutMs ?? 1500)
  const port = Number(opts.port ?? process.env.TERMINAL_DISCOVERY_PORT ?? DEFAULT_DISCOVERY_PORT)
  const address = opts.address ?? '255.255.255.255'
  const socket = createSocket('udp4')
  const found = new Map<string, DiscoveryReply & { host: string }>()

  return await new Promise((resolve) => {
    const finish = (): void => {
      try {
        socket.close()
      } catch {
        /* بسته شده */
      }
      resolve([...found.values()])
    }
    const timer = setTimeout(finish, timeoutMs)
    socket.on('error', () => {
      clearTimeout(timer)
      finish()
    })
    socket.on('message', (msg, rinfo) => {
      try {
        const data = JSON.parse(msg.toString('utf8')) as DiscoveryReply
        if (data?.app !== 'mahak-pos' || typeof data.port !== 'number') return
        found.set(`${rinfo.address}:${data.port}`, { ...data, host: rinfo.address })
      } catch {
        /* پاسخِ بیگانه */
      }
    })
    socket.bind(0, () => {
      try {
        socket.setBroadcast(true)
      } catch {
        /* بدون broadcast */
      }
      const beacon = Buffer.from(DISCOVERY_BEACON, 'utf8')
      socket.send(beacon, 0, beacon.length, port, address, () => {})
    })
  })
}
