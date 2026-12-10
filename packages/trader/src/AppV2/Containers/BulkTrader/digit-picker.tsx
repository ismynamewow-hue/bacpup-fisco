import React from 'react';

import './live-bulk.scss';

type TDigitPickerProps = {
    /** Used for the test ids and the label: `dt_{prefix}_picker`, `dt_{prefix}_pick_3`. */
    prefix: string;
    label: string;
    value: number;
    onPick: (digit: number) => void;
    hint?: string;
};

/** Ten buttons, 0 to 9, for the prediction of Matches/Differs and the barrier of Over/Under. */
const DigitPicker = ({ prefix, label, value, onPick, hint }: TDigitPickerProps) => (
    <div
        className='live-bulk__picker'
        role='group'
        aria-labelledby={`${prefix}_picker_label`}
        data-testid={`dt_${prefix}_picker`}
    >
        <span id={`${prefix}_picker_label`} className='live-bulk__caption'>
            {label}
        </span>
        <div className='live-bulk__picker-row'>
            {Array.from({ length: 10 }, (_, digit) => (
                <button
                    key={digit}
                    type='button'
                    className={`live-bulk__pick${value === digit ? ' live-bulk__pick--active' : ''}`}
                    aria-pressed={value === digit}
                    data-testid={`dt_${prefix}_pick_${digit}`}
                    onClick={() => onPick(digit)}
                >
                    {digit}
                </button>
            ))}
        </div>
        {hint && (
            <p className='live-bulk__note' data-testid={`dt_${prefix}_pick_hint`}>
                {hint}
            </p>
        )}
    </div>
);

export default DigitPicker;
