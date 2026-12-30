import type { BranchFeeOption } from '@workspace/api-client-react';

export function bannerBranchFees(options: BranchFeeOption[], branchCount: number) {
  const groups = new Map<number, BranchFeeOption[]>();
  for (const option of options) {
    if (option.state === 'yours_disabled' || option.amountCents <= 0) continue;
    const group = groups.get(option.amountCents) ?? [];
    group.push(option);
    groups.set(option.amountCents, group);
  }
  return Array.from(groups, ([amountCents, group]) => ({
    amountCents,
    label: 'Sibling fee',
    branches: groups.size === 1 && group.length === branchCount ? '' : group.map(o => o.branchName).join(', '),
  }));
}
