import React from 'react';
import { useLocation } from 'react-router-dom';

import { localize } from '@deriv-com/translations';

import BulkSimulator from './bulk-trader';
import LiveBulkView from './live-bulk-view';

import './live-bulk.scss';

type TMode = 'live' | 'simulator';

/** `/bulk-trader?mode=simulator` opens the simulator; the Learn page links there. */
const modeFromSearch = (search: string): TMode =>
    new URLSearchParams(search).get('mode') === 'simulator' ? 'simulator' : 'live';

/** The Bulk Trader page: trade on the demo account (live), or replay the same contracts on past ticks (simulator). */
const BulkPage = () => {
    const { search } = useLocation();
    const [mode, setMode] = React.useState<TMode>(() => modeFromSearch(search));

    // following a link to the other mode while already on the page
    React.useEffect(() => {
        setMode(modeFromSearch(search));
    }, [search]);

    const modes: [TMode, string][] = [
        ['live', localize('Live trader')],
        ['simulator', localize('Simulator')],
    ];

    return (
        <div className='live-bulk-page' data-testid='dt_bulk_page'>
            <div className='live-bulk-page__modes' role='tablist' aria-label={localize('Bulk Trader mode')}>
                {modes.map(([id, label]) => (
                    <button
                        key={id}
                        type='button'
                        role='tab'
                        aria-selected={mode === id}
                        className={`live-bulk-page__mode${mode === id ? ' live-bulk-page__mode--active' : ''}`}
                        data-testid={`dt_bulk_mode_${id}`}
                        onClick={() => setMode(id)}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {mode === 'live' ? (
                <main className='stake-tool' data-testid='dt_bulk_live'>
                    <section className='stake-tool__header'>
                        <h1 className='stake-tool__title'>{localize('Bulk Trader')}</h1>
                        <p className='stake-tool__subtitle'>
                            {localize(
                                'Place several Even/Odd, Over/Under or Matches/Differs contracts at once on your demo account and follow every result. These are real demo contracts, so the results are whatever the market gives.'
                            )}
                        </p>
                    </section>
                    <LiveBulkView />
                </main>
            ) : (
                <BulkSimulator />
            )}
        </div>
    );
};

export default BulkPage;
