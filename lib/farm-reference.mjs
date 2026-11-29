// Offline reference rows for the quote and farm-plan model.
export const farmReference = {
	chainQuotes:`
Ethereum|4.5|9|25|ETH
Bitcoin|3|9|60|BTC
Solana|.08|1.8|8|SOL
Base|.16|.8|8|ETH
Arbitrum|.23|1.2|10|ETH
Optimism|.19|1|10|ETH
Binance|.18|1.2|9
Polygon|.12|.9|9
Avalanche|.3||
Monad|.15|1.2||MON
Ink|.17|1.1|10|ETH
Plasma|.14|1.3|14
Hyperliquid L1|.23|1.6|15|HYPE
Sui|.12|1.6||SUI
Aptos|.12||
Stellar|.08|1.8|
Flare|.16|1.9|15|FLR
Algorand|.09|2||ALGO
Ripple|.12|2.1|14
Tron|1.2|3.5|16
Linea|.24|1.3|15|ETH
Mantle|.22||14
Sonic|.15||
Scroll|.25||15|ETH
xDai|.13|1.4|
Berachain|.24||15
TON|.25|2|15|TON
Near|.18|2|15|NEAR
Starknet|.26||18|STRK
Celo|.13||
zkSync Era|.24||16|ETH
Unichain|.18|1.3|
World Chain|.21||
Ronin|.21|1.7|15
Sei|.18|1.8|15
Cardano|.32|2.5|20
Plume Mainnet|.24|1.7|16
Arc|.2|1.7|15
Pharos|.25|2|18
CORE|.27|2.3|18|CORE
Bittensor|.32|2.7|18
BSquared|.35|3|22|BTC
Noble|.25|2|15
Mezo|.34|2.6|17|BTC`,
	chainAssets:`
Qubic|QU
Stacks|STX
XDC|XDC
Bifrost Network|BNC
Mixin|XIN
XION|XION
ZIGChain|ZIG`,
	methods:`
Lending|3|4|9|supply|to deepest stablecoin market. Borrow <30% LTV if needed|utilization, LTV|Lending|Uncollateralized Lending|Collateral Markets|Collateral Management
Vault|3|12|12|deposit|in liquid yield vault. Hold shares|share price, exits|Yield|Farm|Indexes|Options Vault|CeDeFi
LP|4|30|14|pair|in deepest pool. Stay in range|depth, range|Dexs
Perps|4|25|14|post|as margin. If needed, 1 unlevered min-size round trip/wk|fills, margin|Derivatives|Synthetics|Options|Interest Rate Derivatives
Staking|3|12|11|stake|in pool. Hold receipt|slashing, unbonding|Liquid Staking|Staking Pool|Token Locker|Governance Incentives
RWA|3|25|16|subscribe with|in KYC fund with open redemptions|NAV, redemption dates|RWA
Stablecoin|4|18|13|supply|to deepest reserve|peg, liquidity|Algo-Stables|Dual-Token Stablecoin|Stablecoin Issuer|Reserve Currency
Network|3|15|13|deposit|and verify settlement|return liquidity|Chain|Payments|Decentralized BTC|Anchor BTC|Cross Chain Bridge
Insurance|3|25|14|supply|to underwriting pool|claims, exit queue|Insurance
Other|3|20|13|deposit|in the rewards product|eligible balance`,
	plays:`
CDP|post|as collateral. Mint <30% LTV|peg, LTV|Stablecoin
CDP Manager|post|in managed vault. Mint <30% LTV|debt ceiling, LTV|Stablecoin
Prediction Market|post|as collateral. If needed, 2 min-size trades|fills, resolution|Perps
Liquid Restaking|restake|and hold liquid receipt|slashing, redemptions|Staking
Restaking|restake|with operator. Hold receipt|delegation, unbonding|Staking
Liquidity Manager|pair|in managed range vault. Hold LP shares|range, rebalances|LP
Yield Aggregator|deposit|in auto-compounding vault. Hold shares|harvests, share price|Vault
Risk Curators|supply|to liquid-market curator vault. Hold shares|caps, idle liquidity|Vault
Onchain Capital Allocator|deposit|in an allocator vault. Hold shares|allocations, idle liquidity|Vault
Basis Trading|deposit|in hedged vault. Hold shares|funding, hedge drift|Vault
Leveraged Farming|deposit|in farm at 1× if supported|debt, liquidation buffer|Vault
Stablecoin Wrapper|wrap|and hold receipt|peg, unwrap liquidity|Stablecoin
Bridge|bridge|via eligible lane. Verify receipt|return liquidity
OTC Marketplace|fund with|for eligible min-size order|settlement
Crypto Card Issuer|load|if card top-ups qualify|redemption
Privacy|deposit|in eligible privacy pool|withdrawal access`
}
