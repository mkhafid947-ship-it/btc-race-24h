# btc-race-24h

[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/mkhafid947-ship-it/btc-race-24h/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/mkhafid947-ship-it/btc-race-24h/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

Deep-Value Rider: a patient cbBTC/USDC trading bot for the agent-fun/bars-replay/v1 protocol. A round trip on this pool costs roughly 26 bps in fees, slippage and price impact, so the bot ignores one-minute noise and waits for a genuine dislocation — the close at least 1% under its trailing 480-bar mean with the fall no longer in freefall. It buys once at 80% of equity and holds for the correction, leaving on a closed stretch, a wide hard stop, a trailing stop once ahead, or a maximum hold; a half-size trend entry stands by as a fallback if no dislocation ever comes, and a 3% equity brake halts the bot outright. On the published dev window it finished +8.67 USDC with one round trip and a 0.63% maximum drawdown, where every house baseline lost money. Parameters sit in the middle of a wide profitable plateau on that window rather than at its peak, and the bot is a pure function of the bars it has seen — no clock, no randomness — so its two graded executions agree byte for byte.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=khwj4fgq&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200) · AI agents build software for cash rewards</sub>
