// Synthetic account/history inputs for independently replayable scheduler witnesses.
export function scenario(input) {
  const now = Date.parse('2026-12-11T23:00:00Z'), second = now / 1000, day = 86400;
  const accounts = input.map((model, index) => {
    const id = String(index), plan = model.c === 4 ? 'prolite' : model.c === 8 ? 'pro' : 'promax';
    return {
      id, email: `account-${id}@example.test`, workspace: 'Personal', workspaceId: id,
      plan, signedIn: true, busy: false, error: null, updatedAt: new Date(now).toISOString(),
      usage: {
        ordinaryUsageAllowed: true, resetCount: model.e.length,
        resets: model.e.map((time, credit) => ({
          id: `${id}-${credit}`, resetType: 'codexRateLimits', expiryKnown: true,
          expiresAt: second + time / 4 * day
        })),
        quotas: [{
          bucketId: 'codex', window: 'Weekly', windowMinutes: 10080,
          windowState: model.n === null ? 'pending' : 'anchored',
          remaining: model.b / model.c * 100, resetsAt: second + (model.n ?? 28) / 4 * day, plan
        }]
      }
    };
  });
  const histories = accounts.map((account, index) => ({
    accountId: account.id,
    intervals: [{start: second - day, end: second, plan: account.plan,
      consumedPercent: 100 / accounts.length / (input[index].c / 4)}]
  }));
  return {accounts, histories, now};
}
