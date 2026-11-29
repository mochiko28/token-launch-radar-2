"use strict";

// Category | entry | instructions | checks | family override
module.exports = `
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
