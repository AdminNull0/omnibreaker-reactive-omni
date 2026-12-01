# OmniBreaker — Sub-Second Cross-Chain DeFi Circuit Breaker

> Built for the **Reactive Omni Buildathon** (**Every Second Counts** track) — autonomous **0–2 second** anomaly detection and cross-chain contagion protection across **Base Sepolia (`84532`) ↔ Reactive Lasna (`5318007`)**.

- **Live Interactive Demo (Expo EAS Hosting):** [https://omnibreaker-omni.expo.app](https://omnibreaker-omni.expo.app)
- **Public Repository:** [https://github.com/AdminNull0/omnibreaker-reactive-omni](https://github.com/AdminNull0/omnibreaker-reactive-omni)
- **GitHub Pages Mirror:** [https://adminnull0.github.io/omnibreaker-reactive-omni/](https://adminnull0.github.io/omnibreaker-reactive-omni/)

---

## Why OmniBreaker?
When a liquidity drain or flash-crash hits a primary AMM pool on a 200ms rollup like Base Sepolia, off-chain multisigs and keeper bots react too slowly—after downstream vaults have already been drained.

**OmniBreaker** replaces off-chain keepers with a **stateful Reactive Smart Contract** (`OmniBreakerReactive`) running natively on **Reactive Omni (`5318007`)**:
1. **Origin (`Base Sepolia · 84532`):** `OmniPool` (a real constant-product `x*y=k` AMM with `OmniToken.claimFaucet()` so judges can mint test tokens directly from MetaMask) emits `PoolStateUpdated` using `block.timestamp` (compliant with Base Sepolia's 200ms block cadence).
2. **Reactive Brain (`Reactive Lasna · 5318007`):** `OmniBreakerReactive` (inheriting `AbstractReactive` from `Reactive-Network/reactive-lib-omni`) listens via `SYSTEM` (`0x8888888888888888888888888888888888888888`), maintains a **flash-crash poison-resistant EWMA** and **timestamp-normalized velocity engine**, and dispatches `SYSTEM.requestCallbackV_1_0(...)` on state transitions.
3. **Destination Shield (`Base Sepolia · 84532`):** `ContagionShieldVault` (inheriting `AbstractCallback` with dual `onlyServiceProvider` + `onlyCallbackSender` authentication and monotonic `reactionSeq` replay protection) enforces tiered capital controls:
   - **`GREEN (0)`:** `100%` max withdrawal per tx, `0.10%` (`10 bps`) exit fee.
   - **`AMBER (1)`:** `20%` (`2000 bps`) max withdrawal per tx, `1.50%` (`150 bps`) exit fee.
   - **`RED (2)`:** Hard circuit break (`CircuitBreakerActive()` reverts all withdrawals); EWMA stops updating so flash shocks never poison the baseline.
   - **Stepwise Hysteresis Recovery:** Recovers `RED → AMBER → GREEN` only after the 30s timestamp cooldown elapses and 2 consecutive healthy ticks arrive.

---

## Architecture

```mermaid
flowchart LR
  Pool["OmniPool\nBase Sepolia (84532)\n0xd0c46022...66818"] -->|"PoolStateUpdated(seq, rA, rB, spot, deltaBps, ts)"| Sys["Reactive SYSTEM\n0x8888...8888 (Lasna 5318007)"]
  Sys -->|"react(LogRecord) onlySystem"| Brain["OmniBreakerReactive\nLasna (5318007)\n0x245E7bf2...57241"]
  Brain -->|"requestCallbackV_1_0()"| Sys
  Sys -->|"Relay payload (0-2s e2e)"| Proxy["Callback Proxy\n0x476F44b1...3585 (Base Sepolia)"]
  Proxy -->|"applyThreatPosture() onlyServiceProvider + onlyCallbackSender"| Vault["ContagionShieldVault\nBase Sepolia (84532)\n0xE11a6A6a...4fbd4"]
```

---

## Live Deployed Testnet Contracts (`deployments/testnet.json`)
| Contract | Network | Address | Explorer |
| :--- | :--- | :--- | :--- |
| `OmniToken` (`oETH`, `claimFaucet` max 20) | Base Sepolia (`84532`) | `0x63876077502b8b47760dc78d3201237B13516244` | [Basescan](https://sepolia.basescan.org/address/0x63876077502b8b47760dc78d3201237B13516244) |
| `OmniToken` (`oUSD`, `claimFaucet` max 40k) | Base Sepolia (`84532`) | `0xE1d31A65a39Fca63ebc68c19d020650Aaa7a2403` | [Basescan](https://sepolia.basescan.org/address/0xE1d31A65a39Fca63ebc68c19d020650Aaa7a2403) |
| `OmniPool` | Base Sepolia (`84532`) | `0xd0c46022aEF90aB526C2e054eFD82209b7366818` | [Basescan](https://sepolia.basescan.org/address/0xd0c46022aEF90aB526C2e054eFD82209b7366818) |
| `OmniBreakerReactive` | Reactive Lasna (`5318007`) | `0x245E7bf2a817a0aD0BA47364EE4C4E3D05A57241` | [Reactscan](https://lasna.reactscan.net/address/0x245E7bf2a817a0aD0BA47364EE4C4E3D05A57241) |
| `ContagionShieldVault` | Base Sepolia (`84532`) | `0xE11a6A6aA51E2F7A00f7a8Fb9CD217565aC4fbd4` | [Basescan](https://sepolia.basescan.org/address/0xE11a6A6aA51E2F7A00f7a8Fb9CD217565aC4fbd4) |

---

## Verified Full Lifecycle Proof (`GREEN → AMBER → RED → AMBER → GREEN`, `0–2s` Latency)
| Lifecycle Transition | Base Sepolia Origin TxID | Reactive Lasna `CallbackDispatched` TxID | Base Sepolia `PostureApplied` Callback TxID | Measured Latency |
| :--- | :--- | :--- | :--- | :---: |
| **Baseline (`GREEN`, EWMA Init)** | [`0x6d2a088f...4be8`](https://sepolia.basescan.org/tx/0x6d2a088f29656ff6e697c3dad85176d408004deeb74a5d559f669643c0d14be8) | *(Baseline initialized — no callback needed)* | — | — |
| **Seq #1 · `GREEN → AMBER` (4.78% dev)** | [`0x268fabd0...7f25`](https://sepolia.basescan.org/tx/0x268fabd023a81668ef843c6b5625c828f9b5bae6ebaa884f2e17b07d18747f25) | [`0x3a6e214b...0c6d`](https://lasna.reactscan.net/tx/0x3a6e214be63e0289e4dd84b6a7231b97e44027246bb550e246cde565ae4c0c6d) | [`0x2e75b3d7...0d67`](https://sepolia.basescan.org/tx/0x2e75b3d7d94363db9a51c68cc2373a2f92b0f5ded9465e8e7f0e38e0d06a0d67) | **0s** |
| **Seq #2 · `AMBER → RED` (-34.99% LP drain)** | [`0xfbebaa32...443e`](https://sepolia.basescan.org/tx/0xfbebaa32ed054727fbd13db5364bc846799027b20de8f673d5c1a7172764443e) | [`0xedc91c44...5d80`](https://lasna.reactscan.net/tx/0xedc91c44467618dce0cc44c28251ad5e1a60405deae43d5c6e072fd8193d5d80) | [`0x1f7dc96b...92bb`](https://sepolia.basescan.org/tx/0x1f7dc96bbf3ed57055c53fb501d93f3ecfc194f9160c4fd0cf905cfdc03092bb) | **1s** |
| **Seq #3 · `RED → AMBER` (Cooldown + 2 healthy)** | [`0xb37c9416...c82a`](https://sepolia.basescan.org/tx/0xb37c94163418788d21b3cd971483384ddfbae9c9239114310c717bd7a289c82a) | [`0x7088c436...0501`](https://lasna.reactscan.net/tx/0x7088c4363e71acb28235baeb7697cf6de1b1d75a3333882047c65ce41e670501) | [`0xda1f3389...730c`](https://sepolia.basescan.org/tx/0xda1f33893d02e91121d3e5d4f0e182adb19b534b862e58428993c408659b730c) | **2s** |
| **Seq #4 · `AMBER → GREEN` (Cooldown + 2 healthy)** | [`0x1fd04c27...a6b0`](https://sepolia.basescan.org/tx/0x1fd04c274367122077d00d3791abb14941d2040608d04b38a144733b9181a6b0) | [`0x8565ace9...4a3f`](https://lasna.reactscan.net/tx/0x8565ace9b5ea50c67a03a3a65561e9284ef1d6a691f2e72c2e0a281cd6d94a3f) | [`0x488dc0b0...5f08`](https://sepolia.basescan.org/tx/0x488dc0b02a9ba10f079284c479a2145e55510678125e32306097f980200f5f08) | **1s** |

- **Lasna Subscription TxID:** [`0x4a16306a...7aea`](https://lasna.reactscan.net/tx/0x4a16306a571e18c1c9bfc3fd9421665baecd7a5cc594930e5e965e506ad87aea)

---

## Reproducible Local Setup & Verification

### 1. Install & Run Smart Contract Tests
```bash
npm run install:all
npm test
```
**Observed verification output:**
- Compiled `14` Solidity `0.8.29` files (`evm target: paris`).
- `OmniBreaker End-to-End Reactive Omni Suite`: **5 passing (2s)** covering `SYSTEM` `0x8888...8888` subscription + EWMA initialization, `GREEN → AMBER → RED → AMBER → GREEN` escalation/recovery + `ExceedsAmberWithdrawCap`/`CircuitBreakerActive`, unauthorized caller/spoofed reactive sender/replay protection, `_coverDebt()` settlement, and public `claimFaucet()` cap checks.

### 2. Build & Run the Telemetry Console
```bash
npm run build
npm run dev
```

### 3. Re-Deploy & Re-Prove on Testnet
Copy `.env.example` to `contracts/.env`, set a throwaway testnet `DEPLOYER_PRIVATE_KEY` funded on Base Sepolia, and run:
```bash
npm run fund:lasna
npm run deploy:testnet
npm run prove:loop
```

---

## Automated Security, UI & Brand Audits
- `quick_audit.py --strict` (`app/`): `CRITICAL=0 HIGH=0 MEDIUM=0 INFO=0` (exit `0`).
- `ui_audit.py --strict` (`app/web/`): `CRITICAL=0 HIGH=0 MEDIUM=0 LOW=0 INFO=0` (exit `0`).
- `brand_svg_audit.py --strict` (`app/web/`): `CRITICAL=0 HIGH=0 MEDIUM=0 LOW=0 INFO=0` (exit `0`).

## License
MIT
