import { expect, it } from 'vitest';
import { bannerBranchFees } from './bannerBranchFees';

const first = { branchId: 1, branchName: 'North', label: 'Branch fee', amountCents: 2500, state: 'available' as const };
const second = { ...first, branchId: 2, branchName: 'South', label: 'South fee', state: 'paid' as const };

it('lists a shared rate once regardless of payment status', () => {
  expect(bannerBranchFees([first, second], 2)).toEqual([{ label: 'Sibling fee', amountCents: 2500, branches: '' }]);
});
it('identifies the branches when rates differ', () => {
  expect(bannerBranchFees([first, { ...second, amountCents: 3500 }], 2)).toEqual([
    { label: 'Sibling fee', amountCents: 2500, branches: 'North' },
    { label: 'Sibling fee', amountCents: 3500, branches: 'South' },
  ]);
});
it('excludes disabled fees and identifies partial coverage', () => {
  expect(bannerBranchFees([first, { ...second, state: 'yours_disabled' }], 2)).toEqual([{ label: 'Sibling fee', amountCents: 2500, branches: 'North' }]);
  expect(bannerBranchFees([], 2)).toEqual([]);
});
