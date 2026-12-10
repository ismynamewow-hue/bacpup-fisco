import { act, fireEvent, render, screen } from '@testing-library/react';

import InstallApp, { InstallButton } from '../install-app';

jest.mock('@deriv/shared', () => ({ getBrandName: () => 'FiscoFX' }));

jest.mock('@deriv-com/translations', () => ({
    localize: (text: string, values?: Record<string, string>) =>
        values ? text.replace(/{{(\w+)}}/g, (_m, key) => values[key]) : text,
}));

const renderBoth = () =>
    render(
        <>
            <InstallButton />
            <InstallApp />
        </>
    );

const pressButton = () => fireEvent.click(screen.getByTestId('dt_install_button'));

describe('InstallApp', () => {
    afterEach(() => {
        window.__install_prompt = null;
        window.__install_requested = false;
    });

    it('explains how to install when the browser offers no prompt', () => {
        renderBoth();
        pressButton();
        expect(screen.getByRole('dialog', { name: 'Install app' })).toHaveTextContent('On a computer');
        fireEvent.click(screen.getByText('Close'));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it("uses the browser's install prompt when there is one", async () => {
        const prompt = jest.fn(() => Promise.resolve());
        window.__install_prompt = Object.assign(new Event('beforeinstallprompt'), {
            prompt,
            userChoice: Promise.resolve({ outcome: 'accepted' }),
        });
        renderBoth();
        pressButton();
        await act(async () => {
            fireEvent.click(screen.getByText('Install now'));
        });
        expect(prompt).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('opens by itself for a link with ?action=install', () => {
        window.__install_requested = true;
        renderBoth();
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
});
