import React from 'react';

import { getBrandName } from '@deriv/shared';
import { localize } from '@deriv-com/translations';

import './install-app.scss';

type TInstallPromptEvent = Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

declare global {
    interface Window {
        // Both are set by the script in core/src/index.html, which runs before the app has loaded
        __install_prompt?: Event | null;
        __install_requested?: boolean;
    }
}

const OPEN_EVENT = 'app:open-install';

export const openInstallDialog = () => window.dispatchEvent(new Event(OPEN_EVENT));

const isInstalled = () =>
    !!window.matchMedia?.('(display-mode: standalone)').matches ||
    !!(window.navigator as Navigator & { standalone?: boolean }).standalone;

const getSteps = () => {
    const ua = window.navigator.userAgent;
    // iPadOS reports itself as a Mac, but it has a touch screen
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && window.navigator.maxTouchPoints > 1))
        return localize('On iPhone or iPad: tap the Share button, then “Add to Home Screen”, then Add.');
    if (/Android/.test(ua))
        return localize(
            'On Android: open the browser menu (three dots), then tap “Install app” or “Add to Home screen”.'
        );
    if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua))
        return localize('On a Mac with Safari: open the File menu, then choose “Add to Dock”.');
    return localize(
        'On a computer: use Chrome or Edge and click the install icon at the right of the address bar, or open the browser menu and choose “Install”.'
    );
};

export const InstallButton = ({ className }: { className?: string }) => {
    if (isInstalled()) return null;
    return (
        <button type='button' className={className} onClick={openInstallDialog} data-testid='dt_install_button'>
            {localize('Install app')}
        </button>
    );
};

/** The install window. Mounted once; opened by InstallButton, the site guide, or a link with ?action=install. */
const InstallApp = () => {
    const [is_open, setIsOpen] = React.useState(() => !!window.__install_requested && !isInstalled());
    const [has_prompt, setHasPrompt] = React.useState(() => !!window.__install_prompt);

    React.useEffect(() => {
        window.__install_requested = false;
        const open = () => setIsOpen(true);
        const onPrompt = (event: Event) => {
            event.preventDefault();
            window.__install_prompt = event;
            setHasPrompt(true);
        };
        const onInstalled = () => {
            window.__install_prompt = null;
            setHasPrompt(false);
            setIsOpen(false);
        };
        window.addEventListener(OPEN_EVENT, open);
        window.addEventListener('beforeinstallprompt', onPrompt);
        window.addEventListener('appinstalled', onInstalled);
        return () => {
            window.removeEventListener(OPEN_EVENT, open);
            window.removeEventListener('beforeinstallprompt', onPrompt);
            window.removeEventListener('appinstalled', onInstalled);
        };
    }, []);

    const install = async () => {
        const event = window.__install_prompt as TInstallPromptEvent | null | undefined;
        if (!event) return;
        // A prompt can be shown only once
        window.__install_prompt = null;
        setHasPrompt(false);
        await event.prompt();
        const { outcome } = await event.userChoice;
        if (outcome === 'accepted') setIsOpen(false);
    };

    if (!is_open) return null;

    return (
        <div className='install-app'>
            <section
                className='install-app__card'
                role='dialog'
                aria-modal='true'
                aria-label={localize('Install app')}
                onKeyDown={event => {
                    if (event.key === 'Escape') setIsOpen(false);
                }}
            >
                <h2>{localize('Install {{brand}}', { brand: getBrandName() })}</h2>
                <p>{localize('Open it from your home screen or desktop, in its own window.')}</p>
                {has_prompt ? (
                    <button type='button' className='install-app__primary' onClick={install}>
                        {localize('Install now')}
                    </button>
                ) : (
                    <p className='install-app__steps'>{getSteps()}</p>
                )}
                <button type='button' className='install-app__close' autoFocus onClick={() => setIsOpen(false)}>
                    {localize('Close')}
                </button>
            </section>
        </div>
    );
};

export default InstallApp;
