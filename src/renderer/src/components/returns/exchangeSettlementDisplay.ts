export type ExchangeRefundDisplayMethod = 'CASH' | 'CARD' | 'STORE_CREDIT' | 'CARD_TO_CARD' | 'NONE' | null

export interface ExchangeSettlementDisplayInput {
  /** The server's negative-diff funding projection, before the chosen physical method. */
  realMoneySurplus: number
  /** Reward amount already spent and offset against the cash-backed refund. */
  rewardClawback: number
  /** Preferred exact net amount from the server's reward settlement projection. */
  netMoneyAvailable?: number | null
  method: ExchangeRefundDisplayMethod
  /** null means the cashier left the partial payout field blank (pay all eligible amount). */
  requestedPayout?: number | null
}

export interface ExchangeSettlementDisplay {
  netMoneyAvailable: number
  payoutAmount: number | null
  cashRefund: number
  cardRefund: number
  managerTransferRequest: number
  newOrdinaryCredit: number
  requestInvalid: boolean
}

/**
 * Read-only presentation model for the cashier. This deliberately does not
 * calculate or mutate the exchange's effectiveDiff, funding, or commit payload.
 * It translates the already-computed funding/reward projections into the
 * amounts that the selected settlement choice will actually pay or issue.
 */
export function exchangeSettlementDisplay(input: ExchangeSettlementDisplayInput): ExchangeSettlementDisplay {
  const nonNegative = (value: unknown) => {
    const n = Number(value)
    return Number.isSafeInteger(n) ? Math.max(0, n) : 0
  }
  const clawback = nonNegative(input.rewardClawback)
  const fallbackNet = Math.max(0, nonNegative(input.realMoneySurplus) - clawback)
  const netMoneyAvailable = input.netMoneyAvailable == null
    ? fallbackNet
    : nonNegative(input.netMoneyAvailable)
  const partialMethod = input.method === 'CASH' || input.method === 'CARD'
  const requested = input.requestedPayout == null ? netMoneyAvailable : Number(input.requestedPayout)
  const requestInvalid = partialMethod && (!Number.isSafeInteger(requested) || requested < 0 || requested > netMoneyAvailable)
  const payoutAmount = partialMethod && !requestInvalid ? requested : null
  const cashRefund = payoutAmount != null && input.method === 'CASH' ? payoutAmount : 0
  const cardRefund = payoutAmount != null && input.method === 'CARD' ? payoutAmount : 0
  const managerTransferRequest = input.method === 'CARD_TO_CARD' ? netMoneyAvailable : 0
  const newOrdinaryCredit = input.method === 'STORE_CREDIT'
    ? netMoneyAvailable
    : payoutAmount != null
      ? Math.max(0, netMoneyAvailable - payoutAmount)
      : 0
  return { netMoneyAvailable, payoutAmount, cashRefund, cardRefund, managerTransferRequest, newOrdinaryCredit, requestInvalid }
}
