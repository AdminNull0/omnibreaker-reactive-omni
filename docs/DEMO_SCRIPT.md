# Demo Script — OmniBreaker (Live Production + Real Smart Contract Proof)

> Length: **~2 minutes 43 seconds** (`163s`, strictly under DoraHacks' 3-minute limit).
> Live production URL (Expo EAS Hosting — `admin.null0`): **https://omnibreaker-omni.expo.app** (Base Sepolia `84532` ↔ Reactive Lasna `5318007`).
> GitHub Repository & Pages Mirror (`AdminNull0`): **https://github.com/AdminNull0/omnibreaker-reactive-omni** · **https://adminnull0.github.io/omnibreaker-reactive-omni/**
> Audio & Captions: Microsoft Neural (`en-US-GuyNeural`) number-free narration + CC0 background track *"chill vibe"* by `heymanzzzz` + large `54px` high-contrast burned `.ass` captions & [omnibreaker-demo.srt](file:///C:/Users/VAI/Github/hackathon-factory/submissions/reactive-omni-breaker/omnibreaker-demo.srt).

---

### `0:00 – 0:19` · Intro + Huge Live Production URL Showcase (`>= 10s`)
- **Visual:** Intro card displays `https://omnibreaker-omni.expo.app` prominently (`2.4s`), then transitions into the live production console with a large glowing top-center Production URL banner (`44px` monospace, held over the running app for **11+ seconds**, `13.8s` total) plus permanent top browser chrome.
- **Narration:**
  > "When a decentralized liquidity pool suffers a sudden flash crash or rapid drain, off-chain multisigs and keeper bots react far too slowly. Welcome to OmniBreaker, an autonomous cross-chain circuit breaker built on Reactive Omni, running live right now in production at the address shown on screen."

### `0:19 – 0:38` · Threat Posture Tiers & Poison-Resistant Telemetry Chart
- **Visual:** Focus on the tiered withdrawal limits and exit fees (`GREEN` / `AMBER` / `RED`), then spotlight the interactive Spot vs. EWMA chart while hovering live on-chain transition nodes.
- **Narration:**
  > "Everything here streams directly from live public testnets with no backend server. On the left, the posture card shows the active protection tier, withdrawal limits, and exit fees. Next to it, our spot versus smoothed average chart tracks real price shocks while protecting the baseline from manipulation."

### `0:38 – 0:59` · Cross-Chain Signal Flow & Reactive Brain
- **Visual:** Scroll cleanly to the Cross-Chain Signal Flow Rail (`Origin` → `Reactive` → `Destination`), then focus on the `OmniBreakerReactive` card running on Reactive Lasna.
- **Narration:**
  > "Our cross-chain protection loop runs completely autonomously. The origin liquidity pool on Base Sepolia emits timestamped reserve updates on every swap or withdrawal. The reactive brain on Reactive Lasna subscribes through the system contract, evaluates velocity and cooldown hysteresis, and dispatches an authenticated callback to the shield vault."

### `0:59 – 1:16` · Interactive Pool Faucet & Contagion Shield Vault Controls
- **Visual:** Highlight `Claim 10 oETH`, the swap / LP drain controls inside `OmniPool`, and move across to the destination `ContagionShieldVault` deposit/withdraw panel.
- **Narration:**
  > "Inside the pipeline cards, anyone can connect a testnet wallet, claim free test tokens from the public faucet, trigger a swap or liquidity drain, and test vault deposits or withdrawals under live protection rules. During critical stress, the vault locks exits automatically on-chain."

### `1:16 – 1:47` · Real Smart Contract Code + Real Hardhat Tests & Live RPC Proof
- **Visual:** Split-screen IDE + Terminal technical proof overlay: left pane displays verbatim Solidity from `OmniBreakerReactive.sol` (`react(LogRecord) external onlySystem`, poison-resistant EWMA guard, `SYSTEM.requestCallbackV_1_0`) and switches tabs to `ContagionShieldVault.sol` (`onlyServiceProvider onlyCallbackSender`, `CircuitBreakerActive()`); right pane shows live `npx hardhat test` (`5 passing`) and live `viem readContract` testnet state.
- **Narration:**
  > "Under the hood, nothing here is mocked or simulated. On the left is our live reactive smart contract on Reactive Lasna: the react function listens exclusively to the system contract, guards the smoothed average against flash-crash poisoning, and triggers authenticated cross-chain callbacks. In the destination vault, dual callback guards verify both the proxy and the reactive sender before freezing withdrawals. On the right, our automated contract test suite and live on-chain queries confirm every transition end to end."

### `1:47 – 2:05` · Wallet-Free Interactive Proof Walkthrough (`GREEN → AMBER → RED → AMBER → GREEN`)
- **Visual:** Scroll to **Interactive On-Chain Proof Walkthrough (No Wallet Required)** and click each live transition tab (`Seq #1 AMBER` → `Seq #2 RED` → `Seq #3 AMBER` → `Seq #4 GREEN`).
- **Narration:**
  > "Even without connecting a wallet, judges can step through the entire live lifecycle in the interactive proof walkthrough. A moderate swap triggers the amber guard tier, a rapid liquidity drain trips the red circuit breaker, and after the cooldown window, consecutive healthy trades step the vault back to amber and finally home to green."

### `2:05 – 2:19` · Immutable Audit Ledger, Table Density & Explorer TxIDs
- **Visual:** Highlight the **On-Chain Threat & Callback Audit Ledger**, toggle `Standard` / `Compact` table density, and spotlight clickable Basescan and Reactscan transaction proofs.
- **Narration:**
  > "Below the walkthrough, the immutable audit ledger logs every posture transition straight from the vault contract. You can switch table density and click any origin or callback hash to verify the exact proof on Basescan and Reactscan."

### `2:19 – 2:43` · `⌘K` Command Palette & Closing Summary Card
- **Visual:** Open `⌘K` Command Palette via keyboard shortcut, navigate options, close cleanly, return to overview, and finish on the verification summary card displaying `https://omnibreaker-omni.expo.app` and `AdminNull0` links.
- **Narration:**
  > "Power users can also launch the keyboard command palette to jump between sections or open block explorers instantly. Backed by real smart contracts, passing tests, and strict security audits, OmniBreaker delivers sub-second autonomous protection for decentralized finance. Open the live production link on screen to test it yourself."
