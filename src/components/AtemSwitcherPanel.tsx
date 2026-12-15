import React, { useEffect, useMemo, useState } from 'react';
import { useObsStudio } from '../contexts/ObsStudioContext';
import { useAtemSwitcher } from '../contexts/AtemSwitcherContext';
import { useAppSelector } from '../store/hooks';
import { selectFieldCount } from '../store/connectionSlice';
import { atemFields } from '../atemSwitcher/fields';
import { AtemInput } from '../atemSwitcher/protocol';

// The ATEM's factory address.
const ATEM_DEFAULT_ADDRESS = '192.168.10.240';
const DEFAULT_OBS_PORT = 4455;

// How to start the helper, shown until one is running.
const HelperSetup: React.FC<{ obsPort: number }> = ({ obsPort }) => (
  <div className="warning-box atem-helper-setup" role="note">
    <strong>The ATEM helper is not running.</strong>
    <p>Browsers cannot reach an ATEM, so a small program on the OBS computer switches it for the dashboard:</p>
    <ol>
      <li>
        Install <a href="https://nodejs.org/" target="_blank" rel="noopener noreferrer">Node.js</a> (the LTS version) on the
        OBS computer, if it does not have it. The OBS computer has to be on the ATEM's network.
      </li>
      <li>Download <a href="/atem-helper.cjs" download>atem-helper.cjs</a> on the OBS computer.</li>
      <li>
        Open a terminal (PowerShell on Windows) and run:
        <pre><code>{`cd Downloads\nnode atem-helper.cjs${obsPort === DEFAULT_OBS_PORT ? '' : ` --obs ws://localhost:${obsPort}`}`}</code></pre>
        Type the OBS WebSocket password when it asks, and leave the window open during the event.
      </li>
    </ol>
    <p>To run it on another computer, add <code>--obs ws://&lt;OBS computer's address&gt;:{obsPort}</code>.</p>
  </div>
);

const AtemSwitcherPanel: React.FC = () => {
  const { status, obsPort } = useObsStudio();
  const {
    enabled, address, connect, disconnect,
    fieldInputs, setFieldInput, transition, setTransition,
    inputs, helper, switchTo,
  } = useAtemSwitcher();
  const fieldCount = useAppSelector(selectFieldCount);
  const [draft, setDraft] = useState(address);
  useEffect(() => setDraft(address), [address]);

  // The helper's report on the ATEM this dashboard uses (it may still be on another for a moment).
  const atem = enabled && helper?.address === address ? helper : undefined;
  const connected = atem?.state === 'connected';
  const fields = atemFields(fieldCount);

  // The ATEM's inputs, plus any picked input it does not list (while it is away), so every pick shows.
  const options = useMemo(() => {
    const listed: AtemInput[] = [...inputs];
    for (const { field } of fields) {
      const input = fieldInputs[field];
      if (typeof input === 'number' && !listed.some(option => option.id === input))
        listed.push({ id: input, name: `Input ${input}` });
    }
    return listed.sort((a, b) => a.id - b.id);
  }, [inputs, fields, fieldInputs]);

  const statusText = !enabled ? 'Not in use'
    : !helper ? 'Waiting for the ATEM helper'
    : connected ? 'Connected'
    : 'Connecting';

  return (
    <div className="section">
      <h2>ATEM Switcher</h2>
      <p>
        When the cameras reach OBS through a Blackmagic ATEM switcher, the ATEM can show each field's camera as the
        dashboard switches OBS to that field (on the Transition Triggers in Scene Switching Settings).
      </p>

      {!status.connected && <p>Connect to OBS first: the dashboard reaches the ATEM through OBS and the ATEM helper.</p>}
      {status.connected && !helper && <HelperSetup obsPort={obsPort} />}
      {helper && <p>ATEM helper running on {helper.computer}.</p>}

      <div className="atem-connection">
        <label htmlFor="atem-address">ATEM address</label>
        <input
          id="atem-address"
          type="text"
          placeholder={ATEM_DEFAULT_ADDRESS}
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !enabled && draft.trim()) connect(draft); }}
          disabled={enabled}
        />
        <button onClick={() => enabled ? disconnect() : connect(draft)} disabled={!enabled && !draft.trim()}>
          {enabled ? 'Disconnect' : 'Connect'}
        </button>
      </div>
      <div>
        ATEM Status:
        <span className={`connection-status ${connected ? 'connected' : 'disconnected'}`}>{statusText}</span>
        {connected && <span> {atem.model || 'ATEM'} at {address}</span>}
      </div>
      {atem?.error && <div className="error-message" role="alert"><p>{atem.error}</p></div>}

      {enabled && (
        <>
          <h3>Inputs</h3>
          <p>
            The ATEM input with each field's camera. In Configure OBS Studio, pick the ATEM's output (its USB webcam,
            or the capture card it feeds) for the Field 1 camera, and set the other fields to "Same as another camera".
          </p>
          <table className="trigger-table atem-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>ATEM input</th>
                <th>Program</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(({ field, label }) => {
                const input = fieldInputs[field];
                const picked = typeof input === 'number' ? input : undefined;
                const onAir = connected && picked !== undefined && atem.program === picked;
                return (
                  <tr key={field} className={onAir ? 'on-air' : undefined}>
                    <td><label htmlFor={`atem-input-${field}`}>{label}</label></td>
                    <td>
                      <select
                        id={`atem-input-${field}`}
                        value={picked === undefined ? '' : String(picked)}
                        onChange={event => setFieldInput(field, event.target.value === '' ? null : Number(event.target.value))}
                      >
                        <option value="">Don't switch</option>
                        {options.map(option => <option key={option.id} value={option.id}>{option.id}: {option.name}</option>)}
                      </select>
                    </td>
                    <td>
                      {onAir
                        ? <span className="atem-on-air">On air</span>
                        : (
                          <button
                            onClick={() => picked !== undefined && switchTo(picked)}
                            disabled={!connected || picked === undefined}
                            aria-label={`Show ${label} now`}
                          >
                            Show now
                          </button>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <h3>Transition</h3>
          <div className="atem-transition">
            <label>
              <input type="radio" name="atem-transition" checked={transition === 'cut'} onChange={() => setTransition('cut')} />
              Cut
            </label>
            <label>
              <input type="radio" name="atem-transition" checked={transition === 'auto'} onChange={() => setTransition('auto')} />
              The ATEM's transition (Auto)
            </label>
          </div>
        </>
      )}
    </div>
  );
};

export default AtemSwitcherPanel;
