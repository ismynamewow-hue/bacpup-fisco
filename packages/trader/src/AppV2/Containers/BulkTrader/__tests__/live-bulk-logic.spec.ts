import {
    baselineChance,
    digitPercentages,
    digitProblem,
    digitRings,
    MAX_LIVE_TRADES,
    patternStrip,
    sideShares,
    summariseLive,
    TLiveTransaction,
    transactionsToCsv,
    validateLiveOrder,
} from '../live-bulk-logic';

jest.mock('@deriv-com/translations', () => ({
    localize: (key: string, values?: Record<string, string | number>) =>
        Object.entries(values ?? {}).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), key),
}));

const row = (change: Partial<TLiveTransaction>): TLiveTransaction => ({
    id: 1,
    contract_type: 'DIGITDIFF',
    label: 'Differs 5',
    symbol: 'R_100',
    symbol_name: 'Volatility 100 Index',
    status: 'won',
    opened_at: 1_000,
    stake: 100,
    buy_price: 100,
    profit: 5.26,
    ...change,
});

describe('digitPercentages', () => {
    it('gives the share of each digit and adds up to 100', () => {
        const shares = digitPercentages([0, 0, 1, 9]);
        expect(shares[0]).toBe(50);
        expect(shares[1]).toBe(25);
        expect(shares[9]).toBe(25);
        expect(shares.reduce((total, value) => total + value, 0)).toBeCloseTo(100);
    });

    it('is all zeros without digits', () => {
        expect(digitPercentages([])).toEqual(Array.from({ length: 10 }, () => 0));
    });
});

describe('digitRings', () => {
    it('marks the most common, the next most common and the rarest digit', () => {
        const percentages = [9, 9, 10, 11, 9, 9, 8, 12, 10, 13];
        const rings = digitRings(percentages);
        expect(rings[9]).toBe('most');
        expect(rings[7]).toBe('second');
        expect(rings[6]).toBe('least');
        expect(rings.filter(Boolean)).toHaveLength(3);
    });

    it('marks nothing without digits', () => {
        expect(digitRings(digitPercentages([])).every(ring => ring === null)).toBe(true);
    });
});

describe('sideShares', () => {
    it('counts Even and Odd', () => {
        expect(sideShares('even_odd', [0, 1, 2, 3], NaN)).toEqual([50, 50]);
    });

    it('counts Over and Under against the prediction, and leaves out a digit equal to it', () => {
        expect(sideShares('over_under', [3, 4, 5, 9], 4)).toEqual([50, 25]);
    });

    it('counts Differs and Matches', () => {
        expect(sideShares('match_differ', [5, 5, 1, 2], 5)).toEqual([50, 50]);
    });

    it('is zero without digits', () => {
        expect(sideShares('even_odd', [], NaN)).toEqual([0, 0]);
    });
});

describe('patternStrip', () => {
    it('shows the latest digits as letters, oldest first', () => {
        const strip = patternStrip('even_odd', [1, 2, 3, 4], NaN, 3);
        expect(strip.map(item => item.letter)).toEqual(['E', 'O', 'E']);
        expect(strip.map(item => item.kind)).toEqual(['first', 'second', 'first']);
    });

    it('uses D and M for Differs and Matches', () => {
        expect(patternStrip('match_differ', [5, 1], 5).map(item => item.letter)).toEqual(['M', 'D']);
    });

    it('shows a digit equal to the Over/Under prediction as neither side', () => {
        expect(patternStrip('over_under', [4, 7, 1], 4)).toEqual([
            { letter: '=', kind: 'neutral' },
            { letter: 'O', kind: 'first' },
            { letter: 'U', kind: 'second' },
        ]);
    });
});

describe('validateLiveOrder', () => {
    const base = {
        mode: 'match_differ' as const,
        contract_type: 'DIGITDIFF' as const,
        barrier: 5,
        duration: 1,
        stake: 0.5,
        count: 1,
        available: 10_000,
    };

    it('accepts a good order', () => {
        expect(validateLiveOrder(base)).toBeNull();
        expect(validateLiveOrder({ ...base, mode: 'even_odd', contract_type: 'DIGITEVEN', barrier: NaN })).toBeNull();
    });

    it('rejects a duration the platform does not sell', () => {
        expect(validateLiveOrder({ ...base, duration: 0 })).toMatch(/Ticks must be/);
        expect(validateLiveOrder({ ...base, duration: 11 })).toMatch(/Ticks must be/);
        expect(validateLiveOrder({ ...base, duration: 1.5 })).toMatch(/Ticks must be/);
    });

    it('rejects a stake of zero or less', () => {
        expect(validateLiveOrder({ ...base, stake: 0 })).toMatch(/stake above zero/);
        expect(validateLiveOrder({ ...base, stake: NaN })).toMatch(/stake above zero/);
    });

    it('limits the number of trades', () => {
        expect(validateLiveOrder({ ...base, count: 0 })).toMatch(/number of trades/);
        expect(validateLiveOrder({ ...base, count: MAX_LIVE_TRADES + 1 })).toMatch(/number of trades/);
        expect(validateLiveOrder({ ...base, count: MAX_LIVE_TRADES })).toBeNull();
    });

    it('keeps each contract to the predictions the platform accepts', () => {
        const over = { ...base, mode: 'over_under' as const, contract_type: 'DIGITOVER' as const };
        expect(validateLiveOrder({ ...over, barrier: 8 })).toBeNull();
        expect(validateLiveOrder({ ...over, barrier: 9 })).toMatch(/0 to 8/);
        const under = { ...over, contract_type: 'DIGITUNDER' as const };
        expect(validateLiveOrder({ ...under, barrier: 1 })).toBeNull();
        expect(validateLiveOrder({ ...under, barrier: 0 })).toMatch(/1 to 9/);
        expect(validateLiveOrder({ ...base, barrier: NaN })).toMatch(/0 to 9/);
    });

    it('rejects a contract that does not belong to the mode', () => {
        expect(validateLiveOrder({ ...base, mode: 'even_odd' })).toMatch(/Choose a contract/);
    });

    it('rejects a total stake above the balance that is free', () => {
        expect(validateLiveOrder({ ...base, stake: 100, count: 20, available: 1_999.99 })).toMatch(/more than/);
        expect(validateLiveOrder({ ...base, stake: 100, count: 20, available: 2_000 })).toBeNull();
        expect(validateLiveOrder({ ...base, available: NaN })).toBeNull();
    });
});

describe('summariseLive', () => {
    it('adds up finished contracts: payout is price plus profit', () => {
        const rows = [1, 2, 3, 4].map(id => row({ id }));
        expect(summariseLive(rows)).toEqual({
            runs: 4,
            won: 4,
            lost: 0,
            total_stake: 400,
            total_payout: 421.04,
            profit: 21.04,
            open: 0,
        });
    });

    it('pays nothing on a loss and keeps the profit negative', () => {
        const summary = summariseLive([row({ id: 1, status: 'lost', profit: -100 }), row({ id: 2 })]);
        expect(summary).toMatchObject({ runs: 2, won: 1, lost: 1, total_stake: 200, total_payout: 105.26 });
        expect(summary.profit).toBeCloseTo(-94.74);
    });

    it('counts open contracts apart and ignores contracts that were not placed', () => {
        const summary = summariseLive([
            row({ id: 1, status: 'open', profit: undefined }),
            row({ id: 2, status: 'placing', buy_price: undefined, profit: undefined }),
            row({ id: 3, status: 'failed', buy_price: undefined, profit: undefined }),
        ]);
        expect(summary).toEqual({ runs: 0, won: 0, lost: 0, total_stake: 0, total_payout: 0, profit: 0, open: 1 });
    });
});

describe('transactionsToCsv', () => {
    it('writes a header and one line per contract, oldest first', () => {
        const csv = transactionsToCsv([row({ id: 2, contract_id: 22 }), row({ id: 1, contract_id: 11 })]).split('\n');
        expect(csv[0]).toBe('time,contract_id,market,contract,status,buy_price,payout,profit,entry_spot,exit_spot');
        expect(csv).toHaveLength(3);
        expect(csv[1]).toContain(',11,');
        expect(csv[2]).toContain(',22,');
        expect(csv[1]).toContain(',105.26,5.26,');
    });

    it('quotes text that has a comma or a quote in it', () => {
        const csv = transactionsToCsv([row({ symbol_name: 'Index, "special"' })]);
        expect(csv).toContain('"Index, ""special"""');
    });
});

describe('baselineChance', () => {
    it('gives the odds each contract has before any tick is seen', () => {
        expect(baselineChance('DIGITEVEN', NaN)).toBe(50);
        expect(baselineChance('DIGITODD', NaN)).toBe(50);
        expect(baselineChance('DIGITMATCH', 4)).toBe(10);
        expect(baselineChance('DIGITDIFF', 4)).toBe(90);
        // Over 7 wins on 8 and 9, Under 3 on 0, 1 and 2
        expect(baselineChance('DIGITOVER', 7)).toBe(20);
        expect(baselineChance('DIGITUNDER', 3)).toBe(30);
    });

    it('scales Over and Under with the digit, from 10% to 90%', () => {
        expect(baselineChance('DIGITOVER', 8)).toBe(10);
        expect(baselineChance('DIGITOVER', 0)).toBe(90);
        expect(baselineChance('DIGITUNDER', 1)).toBe(10);
        expect(baselineChance('DIGITUNDER', 9)).toBe(90);
    });

    it('makes the two sides of a pair add up to 100, apart from the digit Over/Under leave out', () => {
        expect(baselineChance('DIGITMATCH', 6) + baselineChance('DIGITDIFF', 6)).toBe(100);
        expect(baselineChance('DIGITEVEN', NaN) + baselineChance('DIGITODD', NaN)).toBe(100);
        expect(baselineChance('DIGITOVER', 6) + baselineChance('DIGITUNDER', 6)).toBe(90);
    });
});

describe('digitProblem', () => {
    it('needs no digit for Even and Odd', () => {
        expect(digitProblem('DIGITEVEN', NaN)).toBeNull();
        expect(digitProblem('DIGITODD', NaN)).toBeNull();
    });

    it('takes every digit for Matches and Differs', () => {
        for (let digit = 0; digit <= 9; digit += 1) {
            expect(digitProblem('DIGITMATCH', digit)).toBeNull();
            expect(digitProblem('DIGITDIFF', digit)).toBeNull();
        }
        expect(digitProblem('DIGITMATCH', NaN)).toMatch(/0 to 9/);
        expect(digitProblem('DIGITDIFF', 10)).toMatch(/0 to 9/);
    });

    it('takes 0 to 8 for Over and 1 to 9 for Under', () => {
        expect(digitProblem('DIGITOVER', 0)).toBeNull();
        expect(digitProblem('DIGITOVER', 8)).toBeNull();
        expect(digitProblem('DIGITOVER', 9)).toMatch(/Over works with the digits 0 to 8/);
        expect(digitProblem('DIGITUNDER', 1)).toBeNull();
        expect(digitProblem('DIGITUNDER', 9)).toBeNull();
        expect(digitProblem('DIGITUNDER', 0)).toMatch(/Under works with the digits 1 to 9/);
    });
});
