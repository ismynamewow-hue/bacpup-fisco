import type { TBotApi } from '../../BotBuilder/Engine/types';
import type { TExecutorOptions } from '../../Voltrex/voltrex-executor';
import { MAX_OPEN_CONTRACTS, summariseLive } from '../live-bulk-logic';
import { LiveBulkTrader, TLiveBulkOptions, TLiveOrder, TLiveSnapshot } from '../live-bulk-trader';

jest.mock('@deriv-com/translations', () => ({
    localize: (key: string, values?: Record<string, string | number>) =>
        Object.entries(values ?? {}).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), key),
}));

type TFake = { options: TExecutorOptions; start: jest.Mock; cancel: jest.Mock };

const flush = async () => {
    for (let turn = 0; turn < 20; turn += 1) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

/** A turn that never comes, so the contracts of a click stay in "placing". */
const never = () =>
    new Promise<void>(() => {
        // never settles
    });

const setup = (overrides: Partial<TLiveBulkOptions> = {}) => {
    const executors: TFake[] = [];
    const snapshots: TLiveSnapshot[] = [];
    const trader = new LiveBulkTrader({
        api: {} as TBotApi,
        currency: 'USD',
        is_virtual: true,
        getBalance: () => 10_000,
        onChange: snapshot => snapshots.push(snapshot),
        waitForTurn: async () => undefined,
        now: () => 1_700_000_000_000,
        createExecutor: options => {
            const fake: TFake = { options, start: jest.fn(), cancel: jest.fn(() => true) };
            executors.push(fake);
            return fake;
        },
        ...overrides,
    });
    return { trader, executors, last: () => snapshots[snapshots.length - 1] };
};

const order: TLiveOrder = {
    symbol: 'R_100',
    symbol_name: 'Volatility 100 Index',
    mode: 'match_differ',
    contract_type: 'DIGITDIFF',
    barrier: 5,
    duration: 1,
    stake: 0.5,
    count: 3,
};

const bought = (fake: TFake, contract_id: number, buy_price = 0.5) =>
    fake.options.onBought({ contract_id, buy_price, payout: 0.95 });

const closed = (fake: TFake, profit: number, contract_id = 1) =>
    fake.options.onEnd({ kind: 'closed', profit, entry_spot: '509.32', exit_spot: '509.32', contract_id });

describe('LiveBulkTrader', () => {
    it('refuses to trade on a real-money account', () => {
        const { trader, executors, last } = setup({ is_virtual: false });
        const result = trader.place(order);
        expect(result).toEqual({ ok: false, reason: expect.stringMatching(/demo accounts only/) });
        expect(executors).toHaveLength(0);
        expect(last().transactions).toHaveLength(0);
        expect(last().journal[0].level).toBe('error');
    });

    it('buys one contract for each trade asked for, with the right proposal and a price cap', async () => {
        const { trader, executors, last } = setup();
        expect(trader.place(order)).toEqual({ ok: true, count: 3 });
        expect(last().placing).toBe(3);
        await flush();

        expect(executors).toHaveLength(3);
        executors.forEach(fake => {
            expect(fake.start).toHaveBeenCalledTimes(1);
            expect(fake.options.max_price).toBe(0.5);
            expect(fake.options.request).toEqual({
                amount: 0.5,
                basis: 'stake',
                contract_type: 'DIGITDIFF',
                currency: 'USD',
                underlying_symbol: 'R_100',
                duration: 1,
                duration_unit: 't',
                barrier: '5',
            });
        });
    });

    it('sends no barrier for Even/Odd', async () => {
        const { trader, executors } = setup();
        trader.place({ ...order, mode: 'even_odd', contract_type: 'DIGITEVEN', barrier: undefined, count: 1 });
        await flush();
        expect(executors[0].options.request).not.toHaveProperty('barrier');
        expect(executors[0].options.request).toMatchObject({ contract_type: 'DIGITEVEN' });
    });

    it('follows each contract from placing to open to won or lost, and totals the finished ones', async () => {
        const { trader, executors, last } = setup();
        trader.place({ ...order, count: 2 });
        await flush();

        bought(executors[0], 111);
        bought(executors[1], 222);
        expect(last().open).toBe(2);
        expect(last().placing).toBe(0);

        closed(executors[0], 0.47, 111);
        closed(executors[1], -0.5, 222);
        const rows = last().transactions;
        expect(rows.map(item => item.status).sort()).toEqual(['lost', 'won']);
        expect(rows.find(item => item.contract_id === 111)).toMatchObject({
            status: 'won',
            profit: 0.47,
            entry_spot: '509.32',
            exit_spot: '509.32',
            buy_price: 0.5,
            label: 'Differs 5',
        });
        expect(summariseLive(rows)).toMatchObject({ runs: 2, won: 1, lost: 1, total_stake: 1, total_payout: 0.97 });
        expect(last().journal.some(entry => entry.level === 'success')).toBe(true);
    });

    it('shows the entry spot while open, and keeps the last digit of both spots', async () => {
        const { trader, executors, last } = setup();
        trader.place({ ...order, count: 1, pip_size: 2 });
        await flush();
        bought(executors[0], 111);

        executors[0].options.onProgress?.({ profit: 0, bid_price: 0.5, entry_spot: '509.3' });
        expect(last().transactions[0]).toMatchObject({ status: 'open', entry_spot: '509.30' });

        executors[0].options.onEnd({ kind: 'closed', profit: 0.4, entry_spot: '', exit_spot: '510', contract_id: 111 });
        expect(last().transactions[0]).toMatchObject({ entry_spot: '509.30', exit_spot: '510.00' });
    });

    it('lists the newest contract first', async () => {
        const { trader, last } = setup();
        trader.place({ ...order, count: 3 });
        expect(last().transactions.map(item => item.id)).toEqual([3, 2, 1]);
    });

    it('marks a contract that could not be bought as failed and says why', async () => {
        const { trader, executors, last } = setup();
        trader.place({ ...order, count: 1 });
        await flush();
        executors[0].options.onEnd({ kind: 'failed', reason: 'The server did not send a price in time.' });
        expect(last().transactions[0].status).toBe('failed');
        expect(last().journal[last().journal.length - 1].message).toContain('did not send a price');
    });

    it('keeps a contract that lost contact counted as open', async () => {
        const { trader, executors, last } = setup();
        trader.place({ ...order, count: 1 });
        await flush();
        bought(executors[0], 5);
        executors[0].options.onEnd({ kind: 'lost_contact', reason: 'Lost contact with contract 5.', contract_id: 5 });
        expect(last().transactions[0].status).toBe('open');
        expect(last().open).toBe(1);
    });

    it('turns a purchase that is confirmed late back into an open contract', async () => {
        const { trader, executors, last } = setup();
        trader.place({ ...order, count: 1 });
        await flush();
        executors[0].options.onEnd({ kind: 'failed', reason: 'The server did not confirm the purchase in time.' });
        bought(executors[0], 9);
        expect(last().transactions[0]).toMatchObject({ status: 'open', contract_id: 9 });
        expect(last().journal.some(entry => entry.message.includes('went through after all'))).toBe(true);
    });

    it('refuses an order that is not valid, without buying anything', async () => {
        const { trader, executors, last } = setup();
        const over = { ...order, mode: 'over_under' as const, contract_type: 'DIGITOVER' as const, barrier: 9 };
        expect(trader.place(over)).toEqual({ ok: false, reason: expect.stringMatching(/0 to 8/) });
        expect(trader.place({ ...order, stake: 0 })).toMatchObject({ ok: false });
        await flush();
        expect(executors).toHaveLength(0);
        expect(last().transactions).toHaveLength(0);
    });

    it('refuses a total stake above the balance', () => {
        const { trader, executors } = setup({ getBalance: () => 1 });
        expect(trader.place({ ...order, stake: 0.5, count: 3 })).toEqual({
            ok: false,
            reason: expect.stringMatching(/more than the balance/),
        });
        expect(executors).toHaveLength(0);
    });

    it('counts contracts still being placed against the balance, so two quick clicks cannot overspend', () => {
        const { trader } = setup({ getBalance: () => 1, waitForTurn: never });
        expect(trader.place({ ...order, stake: 0.5, count: 2 })).toMatchObject({ ok: true });
        expect(trader.place({ ...order, stake: 0.5, count: 1 })).toEqual({
            ok: false,
            reason: expect.stringMatching(/more than the balance/),
        });
    });

    it('limits how many contracts can be open or placing at once', () => {
        const { trader, executors } = setup({ waitForTurn: never });
        expect(trader.place({ ...order, stake: 0.35, count: 20 })).toMatchObject({ ok: true });
        expect(trader.place({ ...order, stake: 0.35, count: 20 })).toMatchObject({ ok: true });
        expect(trader.place({ ...order, stake: 0.35, count: 1 })).toEqual({
            ok: false,
            reason: expect.stringContaining(`limit ${MAX_OPEN_CONTRACTS}`),
        });
        expect(executors).toHaveLength(0);
    });

    it('stop cancels contracts that are not bought yet and refuses new orders until resumed', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>(resolve => {
            release = resolve;
        });
        let turns = 0;
        const { trader, executors, last } = setup({
            // the first contract starts at once; the other two wait on the gate
            waitForTurn: () => {
                turns += 1;
                return turns === 1 ? Promise.resolve() : gate;
            },
        });
        trader.place(order);
        await flush();
        expect(executors).toHaveLength(1);

        trader.stop();
        expect(executors[0].cancel).toHaveBeenCalled();
        expect(last().halted).toBe(true);

        release();
        await flush();
        // the two that had not started are not started now, and show as not placed
        expect(executors).toHaveLength(1);
        expect(last().transactions.filter(item => item.status === 'failed')).toHaveLength(2);

        expect(trader.place(order)).toEqual({ ok: false, reason: expect.stringMatching(/stopped/) });
        trader.resume();
        expect(last().halted).toBe(false);
        expect(trader.place({ ...order, count: 1 })).toMatchObject({ ok: true });
    });

    it('does not let an old batch carry on after stop and resume', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>(resolve => {
            release = resolve;
        });
        const { trader, executors } = setup({ waitForTurn: () => gate });
        trader.place(order);
        trader.stop();
        trader.resume();
        release();
        await flush();
        expect(executors).toHaveLength(0);
    });

    it('leaves a contract that is already bought running when stopped', async () => {
        const { trader, executors, last } = setup();
        trader.place({ ...order, count: 1 });
        await flush();
        bought(executors[0], 7);
        trader.stop();
        expect(last().transactions[0].status).toBe('open');
        closed(executors[0], 0.47, 7);
        expect(last().transactions[0].status).toBe('won');
    });

    it('reset clears finished contracts and keeps the ones still running', async () => {
        const { trader, executors, last } = setup();
        trader.place({ ...order, count: 2 });
        await flush();
        bought(executors[0], 1);
        bought(executors[1], 2);
        closed(executors[0], 0.47, 1);
        trader.reset();
        expect(last().transactions).toHaveLength(1);
        expect(last().transactions[0].status).toBe('open');
    });

    it('cancels what is not bought and emits nothing more once disposed', async () => {
        const { trader, executors, last } = setup();
        trader.place({ ...order, count: 1 });
        await flush();
        const before = last();
        trader.dispose();
        expect(executors[0].cancel).toHaveBeenCalled();
        executors[0].options.onEnd({ kind: 'failed', reason: 'cancelled' });
        expect(last()).toBe(before);
        expect(trader.place(order)).toMatchObject({ ok: false });
    });
});
