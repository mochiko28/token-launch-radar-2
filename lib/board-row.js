'use strict';

module.exports = function boardRow({ rank, p: { slug, name }, v, plan, watch }, stepText, cents) {
  const { mechanism, risk, minutes, launch_odds, break_even_odds, farm_odds, days, stress, verdict } = plan;
  return {
    rank, slug, name,
    implied_value_usd: v.implied,
    farm_steps: plan.steps.map(stepText),
    token_status: 'no-token-record',
    on_watchlist: watch,
    implied_low_usd: v.low,
    implied_high_usd: v.high,
    farm: {
      mechanism, risk,
      round_trip_usd: cents(plan.round_trip),
      capital_usd: plan.stake,
      cost_usd: plan.cost,
      all_in_cost_usd: plan.all_in,
      minutes,
      drop_usd: plan.drop,
      net_usd: plan.net,
      launch_odds,
      expected_reward_usd: plan.expected_reward,
      net_if_rewarded_usd: plan.net_if_rewarded,
      break_even_odds, farm_odds,
      net_apr_if_launched: plan.conditional_apr,
      days, stress,
      stress_usd: cents(plan.stress_usd),
      verdict
    }
  };
};
