"use strict";

// Category | entry | instructions | checks | family override
const routePlays = `
CDP|post|as collateral. Mint <30% LTV|peg, LTV|Stablecoin
CDP Manager|post|in managed collateral position. Mint <30% LTV|debt ceiling, LTV|Stablecoin
Prediction Market|post|as collateral. 2 min-size trades if needed|fills, resolution|Perps
Liquid Restaking|restake|and hold receipt|slashing, redemptions|Staking
Restaking|restake|with operator. Hold receipt|delegation, unbonding|Staking
Liquidity Manager|pair|in managed range. Hold LP shares|range, rebalances|LP
Yield|deposit|in yield product with open exits|share price, exits
Yield Aggregator|deposit|in auto-compound vault. Hold shares|harvests, share price|Vault
Risk Curators|supply|to liquid curator vault. Hold shares|caps, idle liquidity|Vault
Onchain Capital Allocator|deposit|in allocator vault. Hold shares|allocations, idle liquidity|Vault
Basis Trading|enter|in eligible basis strategy|funding, hedge drift|Vault
Leveraged Farming|deposit|in farm at 1× if supported|debt, liquidation buffer|Vault
Indexes|buy|of an index token|price, liquidity
Farm|deposit|in eligible farm|reward rate, withdrawals
Options Vault|deposit|in eligible options product with open redemptions|option exposure, exits
CeDeFi|fund|an eligible product|custody, withdrawals
Collateral Markets|post|as eligible collateral|slashing, withdrawals
Collateral Management|post|as eligible collateral|encumbrance, withdrawals
Governance Incentives|allocate|where governance rewards apply|eligibility, unlocks
Token Locker|lock|only if eligible and unlocks are verified|unlock date
Stablecoin Wrapper|wrap|and hold receipt|peg, unwrap liquidity|Stablecoin
Bridge|bridge|via eligible lane. Verify receipt|return liquidity
OTC Marketplace|fund with|for eligible min-size order|settlement
Crypto Card Issuer|load|if card top-ups qualify|redemption
Privacy|deposit|in eligible privacy pool|withdrawal access`;

const carryYieldCategories = [
  "Lending", "Uncollateralized Lending", "Liquid Staking", "Staking Pool",
  "Liquid Restaking", "Restaking", "RWA", "Yield", "Yield Aggregator",
  "Risk Curators", "Onchain Capital Allocator",
];

const rehearsals = {
  Indexes: "test a buy and sale with",
  Yield: "deposit and withdraw",
  "Yield Aggregator": "deposit and withdraw",
  "Risk Curators": "deposit and withdraw",
  "Onchain Capital Allocator": "deposit and withdraw",
  default: "test the round trip with",
};

module.exports = { routePlays, carryYieldCategories, rehearsals };
