import { MemoryRouter } from 'react-router-dom';

import { WS } from '@deriv/shared';
import { mockStore, StoreProvider } from '@deriv/stores';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { fetchQuote, fetchTicks } from '../bulk-api';
import BulkPage from '../bulk-page';
import type { TLiveTransaction } from '../live-bulk-logic';
import type { TLiveSnapshot } from '../live-bulk-trader';

jest.mock('@deriv-com/translations', () => ({
    Localize: ({ i18n_default_text }: { i18n_default_text: string }) => <>{i18n_default_text}</>,
    localize: (key: string, values?: Record<string, string | number>) =>
        Object.entries(values ?? {}).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), key),
}));

jest.mock('@deriv/shared', () => ({
    ...jest.requireActual('@deriv/shared'),
    WS: { subscribeTicks: jest.fn() },
}));

jest.mock('../bulk-api', () => ({
    ...jest.requireActual('../bulk-api'),
    fetchTicks: jest.fn(),
    fetchQuote: jest.fn(),
}));

const mockPlace = jest.fn();
const mockStop = jest.fn();
const mockResume = jest.fn();
const mockReset = jest.fn();
let mockSnapshot: TLiveSnapshot;

jest.mock('../use-live-trader', () => ({
    useLiveTrader: () => ({
        snapshot: mockSnapshot,
        place: mockPlace,
        stop: mockStop,
        resume: mockResume,
        reset: mockReset,
    }),
}));

const mockFetchTicks = fetchTicks as jest.Mock;
const mockFetchQuote = fetchQuote as jest.Mock;
const mockSubscribeTicks = (WS as unknown as { subscribeTicks: jest.Mock }).subscribeTicks;

/** Last digits 1 2 7 0 5 5 8 3: Even came up 3 times of 8, Odd 5 times. Digit 5 is the most common. */
const ticks = {
    prices: [100.01, 100.12, 100.37, 100.4, 100.55, 100.65, 100.78, 100.83],
    times: [1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007],
    pip_size: 2,
};

const EMPTY: TLiveSnapshot = { transactions: [], journal: [], placing: 0, open: 0, halted: false };

const transaction = (change: Partial<TLiveTransaction>): TLiveTransaction => ({
    id: 1,
    contract_type: 'DIGITDIFF',
    label: 'Differs 5',
    symbol: 'R_100',
    symbol_name: 'Volatility 100 Index',
    status: 'won',
    opened_at: 1_700_000_000_000,
    stake: 100,
    buy_price: 100,
    profit: 5.26,
    entry_spot: '509.32',
    exit_spot: '509.32',
    ...change,
});

const DEMO = { is_logged_in: true, is_virtual: true, currency: 'USD', balance: '10000', loginid: 'VRTC1' };

const renderPage = (client: Record<string, unknown> = DEMO, url = '/bulk-trader') =>
    render(
        <MemoryRouter initialEntries={[url]}>
            <StoreProvider store={mockStore({ client })}>
                <BulkPage />
            </StoreProvider>
        </MemoryRouter>
    );

const ready = async () => {
    await waitFor(() => expect(screen.getByTestId('dt_live_tick')).toHaveTextContent('100.83'));
};

describe('Bulk Trader page', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockSnapshot = EMPTY;
        mockFetchTicks.mockResolvedValue(ticks);
        mockFetchQuote.mockResolvedValue({ ask_price: 10, payout: 19.5, payout_percent: 95 });
        mockSubscribeTicks.mockReturnValue({ unsubscribe: jest.fn() });
        mockPlace.mockReturnValue({ ok: true, count: 1 });
    });

    describe('live view', () => {
        it('opens on the live trader and can switch to the simulator and back', async () => {
            renderPage();
            await ready();
            expect(screen.getByTestId('dt_bulk_live')).toBeInTheDocument();

            fireEvent.click(screen.getByTestId('dt_bulk_mode_simulator'));
            expect(screen.queryByTestId('dt_bulk_live')).not.toBeInTheDocument();
            expect(screen.getByText('Bulk Trader simulator')).toBeInTheDocument();

            fireEvent.click(screen.getByTestId('dt_bulk_mode_live'));
            expect(screen.getByTestId('dt_bulk_live')).toBeInTheDocument();
        });

        it('opens the simulator from the link the Learn page uses', () => {
            renderPage(DEMO, '/bulk-trader?mode=simulator');
            expect(screen.getByText('Bulk Trader simulator')).toBeInTheDocument();
        });

        it('shows the digit shares, the latest results and how often each side came up', async () => {
            renderPage();
            await ready();

            expect(screen.getByTestId('dt_live_digit_5')).toHaveTextContent('25.0%');
            expect(screen.getByTestId('dt_live_digit_5')).toHaveClass('live-bulk__digit--most');
            expect(screen.getByTestId('dt_live_digit_4')).toHaveTextContent('0.0%');
            // the latest digit is 3
            expect(screen.getByTestId('dt_live_digit_3')).toHaveClass('live-bulk__digit--current');
            expect(screen.getByTestId('dt_live_digit_5')).not.toHaveClass('live-bulk__digit--current');

            const chips = within(screen.getByTestId('dt_live_strip'))
                .getAllByRole('listitem')
                .map(item => item.textContent);
            expect(chips).toEqual(['O', 'E', 'O', 'E', 'O', 'O', 'E', 'O']);

            expect(screen.getByTestId('dt_live_share_0')).toHaveTextContent('37.50%');
            expect(screen.getByTestId('dt_live_share_1')).toHaveTextContent('62.50%');
            // the numbers are described as past frequency, not as a chance of winning
            expect(screen.getByText(/does not say what the next tick will be/)).toBeInTheDocument();
        });

        it('adds new ticks as they arrive and ignores one it already has', async () => {
            renderPage();
            await ready();
            await waitFor(() => expect(mockSubscribeTicks).toHaveBeenCalledWith('R_100', expect.any(Function)));
            const onTick = mockSubscribeTicks.mock.calls[0][1];

            act(() => onTick({ tick: { quote: 100.94, epoch: 1008, pip_size: 2 } }));
            expect(screen.getByTestId('dt_live_tick')).toHaveTextContent('100.94');
            expect(screen.getByTestId('dt_live_digit_4')).toHaveClass('live-bulk__digit--current');

            act(() => onTick({ tick: { quote: 100.11, epoch: 1008, pip_size: 2 } }));
            expect(screen.getByTestId('dt_live_tick')).toHaveTextContent('100.94');
        });

        it('shows the digit picker only for the types that use a digit', async () => {
            renderPage();
            await ready();
            expect(screen.queryByTestId('dt_live_picker')).not.toBeInTheDocument();

            fireEvent.click(screen.getByTestId('dt_live_mode_match_differ'));
            expect(screen.getAllByTestId(/^dt_live_pick_\d$/)).toHaveLength(10);
            expect(screen.getByTestId('dt_live_pick_5')).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByTestId('dt_live_buy_0')).toHaveTextContent('Differs 5');
            expect(screen.getByTestId('dt_live_buy_1')).toHaveTextContent('Matches 5');
            expect(screen.getByTestId('dt_live_odds_0')).toHaveTextContent('Chance to win 90%');
            expect(screen.getByTestId('dt_live_odds_1')).toHaveTextContent('Chance to win 10%');

            fireEvent.click(screen.getByTestId('dt_live_mode_over_under'));
            expect(screen.getByTestId('dt_live_pick_4')).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByTestId('dt_live_buy_0')).toHaveTextContent('Over 4');
            expect(screen.getByTestId('dt_live_buy_1')).toHaveTextContent('Under 4');
        });

        it('shows the fair odds of Even and Odd, which need no digit', async () => {
            renderPage();
            await ready();
            expect(screen.getByTestId('dt_live_odds_0')).toHaveTextContent('Chance to win 50%');
            expect(screen.getByTestId('dt_live_odds_1')).toHaveTextContent('Chance to win 50%');
        });

        it('sends the digit that was picked and updates the odds', async () => {
            renderPage();
            await ready();
            fireEvent.click(screen.getByTestId('dt_live_mode_over_under'));
            fireEvent.click(screen.getByTestId('dt_live_pick_7'));
            expect(screen.getByTestId('dt_live_pick_7')).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByTestId('dt_live_pick_4')).toHaveAttribute('aria-pressed', 'false');
            // Over 7 wins on 8 or 9, Under 7 on 0 to 6
            expect(screen.getByTestId('dt_live_odds_0')).toHaveTextContent('Chance to win 20%');
            expect(screen.getByTestId('dt_live_odds_1')).toHaveTextContent('Chance to win 70%');

            fireEvent.click(screen.getByTestId('dt_live_buy_1'));
            expect(mockPlace).toHaveBeenLastCalledWith(
                expect.objectContaining({ contract_type: 'DIGITUNDER', barrier: 7 })
            );
        });

        it('turns off the side that cannot take the picked digit and says why', async () => {
            renderPage();
            await ready();
            fireEvent.click(screen.getByTestId('dt_live_mode_over_under'));

            fireEvent.click(screen.getByTestId('dt_live_pick_9'));
            expect(screen.getByTestId('dt_live_buy_0')).toBeDisabled();
            expect(screen.getByTestId('dt_live_buy_1')).toBeEnabled();
            expect(screen.getByTestId('dt_live_digit_problem')).toHaveTextContent('Over works with the digits 0 to 8');

            fireEvent.click(screen.getByTestId('dt_live_pick_0'));
            expect(screen.getByTestId('dt_live_buy_0')).toBeEnabled();
            expect(screen.getByTestId('dt_live_buy_1')).toBeDisabled();
            expect(screen.getByTestId('dt_live_digit_problem')).toHaveTextContent('Under works with the digits 1 to 9');

            fireEvent.click(screen.getByTestId('dt_live_pick_5'));
            expect(screen.queryByTestId('dt_live_digit_problem')).not.toBeInTheDocument();
        });

        it('lets Matches and Differs take every digit', async () => {
            renderPage();
            await ready();
            fireEvent.click(screen.getByTestId('dt_live_mode_match_differ'));
            [0, 9].forEach(digit => {
                fireEvent.click(screen.getByTestId(`dt_live_pick_${digit}`));
                expect(screen.getByTestId('dt_live_buy_0')).toBeEnabled();
                expect(screen.getByTestId('dt_live_buy_1')).toBeEnabled();
            });
        });

        it('sends the order for the side that was pressed', async () => {
            renderPage();
            await ready();

            fireEvent.click(screen.getByTestId('dt_live_buy_0'));
            expect(mockPlace).toHaveBeenLastCalledWith({
                symbol: 'R_100',
                symbol_name: 'Volatility 100 Index',
                mode: 'even_odd',
                contract_type: 'DIGITEVEN',
                barrier: undefined,
                duration: 1,
                stake: 0.5,
                count: 1,
                pip_size: 2,
            });
            expect(screen.getByTestId('dt_live_message')).toHaveTextContent('Placing 1 x Even.');

            fireEvent.click(screen.getByTestId('dt_live_mode_match_differ'));
            fireEvent.change(screen.getByTestId('dt_live_stake'), { target: { value: '2' } });
            fireEvent.change(screen.getByTestId('dt_live_count'), { target: { value: '5' } });
            fireEvent.click(screen.getByTestId('dt_live_buy_1'));
            expect(mockPlace).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    mode: 'match_differ',
                    contract_type: 'DIGITMATCH',
                    barrier: 5,
                    stake: 2,
                    count: 5,
                })
            );
        });

        it('shows the total stake and the reason when an order is refused', async () => {
            mockPlace.mockReturnValue({ ok: false, reason: 'Enter a stake above zero.' });
            renderPage();
            await ready();

            fireEvent.change(screen.getByTestId('dt_live_stake'), { target: { value: '100' } });
            fireEvent.change(screen.getByTestId('dt_live_count'), { target: { value: '4' } });
            expect(screen.getByTestId('dt_live_total')).toHaveTextContent(/400/);

            fireEvent.click(screen.getByTestId('dt_live_buy_1'));
            expect(screen.getByTestId('dt_live_message')).toHaveTextContent('Enter a stake above zero.');
            expect(screen.getByRole('alert')).toBeInTheDocument();
        });

        it('keeps the buttons off while contracts are being placed, or after a stop', async () => {
            mockSnapshot = { ...EMPTY, placing: 2 };
            const { unmount } = renderPage();
            await ready();
            expect(screen.getByTestId('dt_live_buy_0')).toBeDisabled();
            expect(screen.getByTestId('dt_live_buy_1')).toBeDisabled();
            unmount();

            mockSnapshot = { ...EMPTY, halted: true };
            renderPage();
            await ready();
            expect(screen.getByTestId('dt_live_buy_0')).toBeDisabled();
        });

        it('says why the buttons are off while contracts are placed or after a stop', async () => {
            mockSnapshot = { ...EMPTY, placing: 1 };
            const { unmount } = renderPage();
            await ready();
            expect(screen.getByTestId('dt_live_reason')).toHaveTextContent(/Placing your contracts/);
            unmount();

            mockSnapshot = { ...EMPTY, halted: true };
            renderPage();
            await ready();
            expect(screen.getByTestId('dt_live_reason')).toHaveTextContent(/Resume trading/);
        });

        it('shows on the main screen why the newest contract was not placed', async () => {
            mockSnapshot = {
                ...EMPTY,
                transactions: [transaction({ id: 1, status: 'failed', profit: undefined, buy_price: undefined })],
                journal: [
                    {
                        time: 1_700_000_000_000,
                        level: 'error',
                        message: 'Differs 5: Trading is not offered for this duration.',
                    },
                ],
            };
            renderPage();
            await ready();
            expect(screen.getByTestId('dt_live_failure')).toHaveTextContent(
                'The last contract was not placed: Differs 5: Trading is not offered for this duration.'
            );
        });

        it('does not let a real-money account trade', async () => {
            renderPage({ ...DEMO, is_virtual: false });
            await ready();
            expect(screen.getByTestId('dt_live_bulk_banner')).toHaveTextContent(/demo accounts only/);
            expect(screen.getByTestId('dt_live_buy_0')).toBeDisabled();
            expect(screen.getByTestId('dt_live_buy_1')).toBeDisabled();
        });

        it('lets a visitor who is logged out watch but not trade', async () => {
            renderPage({ ...DEMO, is_logged_in: false });
            await ready();
            expect(screen.getByTestId('dt_live_bulk_banner')).toHaveTextContent(/Log in with a demo account/);
            expect(screen.getByTestId('dt_live_buy_0')).toBeDisabled();
        });

        it('says so when ticks cannot be loaded and tries again on request', async () => {
            mockFetchTicks.mockRejectedValueOnce(new Error('No connection.'));
            renderPage();
            expect(await screen.findByTestId('dt_live_error')).toHaveTextContent('No connection.');
            expect(screen.getByTestId('dt_live_buy_0')).toBeDisabled();

            fireEvent.click(screen.getByTestId('dt_live_retry'));
            await ready();
            expect(mockFetchTicks).toHaveBeenCalledTimes(2);
            expect(screen.queryByTestId('dt_live_error')).not.toBeInTheDocument();
        });

        it('loads the ticks again when the market changes', async () => {
            renderPage();
            await ready();
            fireEvent.change(screen.getByTestId('dt_live_symbol'), { target: { value: '1HZ100V' } });
            await waitFor(() => expect(mockFetchTicks).toHaveBeenLastCalledWith('1HZ100V', 1000));
        });
    });

    describe('transactions panel', () => {
        it('lists each contract with its spots, price and profit, and totals the finished ones', async () => {
            mockSnapshot = {
                ...EMPTY,
                transactions: [
                    transaction({ id: 4 }),
                    transaction({ id: 3 }),
                    transaction({ id: 2, status: 'lost', profit: -100 }),
                    transaction({
                        id: 1,
                        status: 'open',
                        profit: undefined,
                        entry_spot: '509.40',
                        exit_spot: undefined,
                    }),
                ],
                open: 1,
            };
            renderPage();
            await ready();

            expect(screen.getAllByTestId('dt_live_row')).toHaveLength(4);
            const first = screen.getAllByTestId('dt_live_row')[0];
            expect(first).toHaveTextContent('Differs 5');
            expect(first).toHaveTextContent('509.32');
            expect(first).toHaveTextContent('+$5.26');

            expect(screen.getByTestId('dt_live_runs')).toHaveTextContent('3');
            expect(screen.getByTestId('dt_live_won')).toHaveTextContent('2');
            expect(screen.getByTestId('dt_live_lost')).toHaveTextContent('1');
            expect(screen.getByTestId('dt_live_total_stake')).toHaveTextContent(/300/);
            expect(screen.getByTestId('dt_live_profit')).toHaveTextContent(/-\$89\.48/);
            expect(screen.getByTestId('dt_live_open_note')).toHaveTextContent('1 contract(s) still running');
        });

        it('shows an empty state and keeps Download and Reset off until there is something to use', async () => {
            renderPage();
            await ready();
            expect(screen.getByTestId('dt_live_empty')).toBeInTheDocument();
            expect(screen.getByTestId('dt_live_download')).toBeDisabled();
            expect(screen.getByTestId('dt_live_reset')).toBeDisabled();
            expect(screen.getByTestId('dt_live_stop')).toBeDisabled();
        });

        it('resets finished contracts, and stops and resumes placing', async () => {
            mockSnapshot = { ...EMPTY, transactions: [transaction({ id: 1 })], placing: 1 };
            const { unmount } = renderPage();
            await ready();

            fireEvent.click(screen.getByTestId('dt_live_reset'));
            expect(mockReset).toHaveBeenCalledTimes(1);
            fireEvent.click(screen.getByTestId('dt_live_stop'));
            expect(mockStop).toHaveBeenCalledTimes(1);
            unmount();

            mockSnapshot = { ...EMPTY, halted: true };
            renderPage();
            await ready();
            fireEvent.click(screen.getByTestId('dt_live_resume'));
            expect(mockResume).toHaveBeenCalledTimes(1);
        });

        it('shows more about each contract on View Detail', async () => {
            mockSnapshot = { ...EMPTY, transactions: [transaction({ id: 1, contract_id: 777 })] };
            renderPage();
            await ready();
            expect(screen.queryByTestId('dt_live_detail_text')).not.toBeInTheDocument();
            fireEvent.click(screen.getByTestId('dt_live_detail'));
            expect(screen.getByTestId('dt_live_detail_text')).toHaveTextContent('Volatility 100 Index #777');
        });

        it('has a Summary tab with the totals and a Journal tab with the newest line first', async () => {
            mockSnapshot = {
                ...EMPTY,
                transactions: [transaction({ id: 1 })],
                journal: [
                    { time: 1_700_000_000_000, level: 'info', message: 'first line' },
                    { time: 1_700_000_001_000, level: 'success', message: 'second line' },
                ],
            };
            renderPage();
            await ready();

            fireEvent.click(screen.getByTestId('dt_live_tab_summary'));
            expect(screen.getByTestId('dt_live_profit')).toHaveTextContent('+$5.26');
            expect(screen.queryByTestId('dt_live_table')).not.toBeInTheDocument();

            fireEvent.click(screen.getByTestId('dt_live_tab_journal'));
            const lines = within(screen.getByTestId('dt_live_journal')).getAllByRole('listitem');
            expect(lines[0]).toHaveTextContent('second line');
            expect(lines[1]).toHaveTextContent('first line');
        });

        it('shows the winning digits of each side for the chosen contract and digit', async () => {
            renderPage();
            await ready();
            expect(screen.getByTestId('dt_live_wins_0')).toHaveTextContent('Wins on 0 2 4 6 8');
            expect(screen.getByTestId('dt_live_wins_1')).toHaveTextContent('Wins on 1 3 5 7 9');

            fireEvent.click(screen.getByTestId('dt_live_mode_over_under'));
            fireEvent.click(screen.getByTestId('dt_live_pick_5'));
            expect(screen.getByTestId('dt_live_wins_0')).toHaveTextContent('Wins on 6 7 8 9');
            expect(screen.getByTestId('dt_live_wins_1')).toHaveTextContent('Wins on 0 1 2 3 4');
            expect(screen.getByTestId('dt_live_rule')).toHaveTextContent('Your digit itself wins for neither side');

            fireEvent.click(screen.getByTestId('dt_live_pick_9'));
            expect(screen.getByTestId('dt_live_wins_0')).toHaveTextContent('Not offered for this digit');
        });

        it('shows what the server would pay on each side', async () => {
            renderPage();
            await ready();
            await waitFor(() =>
                expect(screen.getByTestId('dt_live_payout_0')).toHaveTextContent('Pays $19.50 (profit $9.50)')
            );
            expect(mockFetchQuote).toHaveBeenCalledWith(expect.objectContaining({ contract_type: 'DIGITODD' }));
        });

        it('says when no payout could be read', async () => {
            mockFetchQuote.mockRejectedValue(new Error('nope'));
            renderPage();
            await ready();
            await waitFor(() =>
                expect(screen.getByTestId('dt_live_payout_1')).toHaveTextContent('Payout not available')
            );
        });
    });
});
