"use strict";

// Family | setup tx | setup minutes | exit minutes | entry | instructions | checks | categories
const methods = `
Lending|3|4|9|supply|to deepest stablecoin market. If borrowing, <30% LTV|utilization, LTV|Lending|Uncollateralized Lending|Collateral Markets|Collateral Management
Vault|3|12|12|deposit|in liquid vault. Hold shares|share price, exits|Yield|Farm|Indexes|Options Vault|CeDeFi
LP|4|30|14|pair|in deepest pool. Stay in range|depth, range|Dexs
Perps|4|25|14|post|as margin. 1 unlevered min-size round trip/wk if needed|fills, margin|Derivatives|Synthetics|Options|Interest Rate Derivatives
Staking|3|12|11|stake|in pool. Hold receipt|slashing, unbonding|Liquid Staking|Staking Pool|Token Locker|Governance Incentives
RWA|3|25|16|subscribe with|in KYC fund with open redemptions|NAV, redemption dates|RWA
Stablecoin|4|18|13|supply|to deepest reserve|peg, liquidity|Algo-Stables|Dual-Token Stablecoin|Stablecoin Issuer|Reserve Currency
Network|3|15|13|deposit|and verify settlement|return liquidity|Chain|Payments|Decentralized BTC|Anchor BTC|Cross Chain Bridge
Insurance|3|25|14|supply|to underwriting pool|claims, exit queue|Insurance
Other|3|20|13|deposit|in the rewards product|eligible balance`;

// Category | entry | instructions | checks | family override
const plays = `
CDP|post|as collateral. Mint <30% LTV|peg, LTV|Stablecoin
CDP Manager|post|in managed vault. Mint <30% LTV|debt ceiling, LTV|Stablecoin
Prediction Market|post|as collateral. 2 min-size trades if needed|fills, resolution|Perps
Liquid Restaking|restake|and hold receipt|slashing, redemptions|Staking
Restaking|restake|with operator. Hold receipt|delegation, unbonding|Staking
Liquidity Manager|pair|in managed range vault. Hold LP shares|range, rebalances|LP
Yield Aggregator|deposit|in auto-compound vault. Hold shares|harvests, share price|Vault
Risk Curators|supply|to liquid curator vault. Hold shares|caps, idle liquidity|Vault
Onchain Capital Allocator|deposit|in allocator vault. Hold shares|allocations, idle liquidity|Vault
Basis Trading|deposit|in hedged vault. Hold shares|funding, hedge drift|Vault
Leveraged Farming|deposit|in farm at 1× if supported|debt, liquidation buffer|Vault
Stablecoin Wrapper|wrap|and hold receipt|peg, unwrap liquidity|Stablecoin
Bridge|bridge|via eligible lane. Verify receipt|return liquidity
OTC Marketplace|fund with|for eligible min-size order|settlement
Crypto Card Issuer|load|if card top-ups qualify|redemption
Privacy|deposit|in eligible privacy pool|withdrawal access`;

module.exports = { methods, plays };
