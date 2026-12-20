const tiers = [
  { name: 'Gold', ms: 25000 },
  { name: 'Silver', ms: 35000 },
  { name: 'Bronze', ms: 50000 },
];

export function finishResult(seconds: number, eligible: boolean) {
  if (!eligible) return { medal: '', goal: 'Run the full course without zone jumps to earn a medal.' };
  const ms = Math.round(seconds * 1000);
  const index = tiers.findIndex(tier => ms <= tier.ms);
  const target = tiers[index === -1 ? tiers.length - 1 : index - 1];
  return {
    medal: tiers[index]?.name ?? '',
    goal: target ? `${target.name} at ${target.ms / 1000}s · Cut ${((ms - target.ms) / 1000).toFixed(3)}s` : 'Gold secured · Race your personal best',
  };
}
