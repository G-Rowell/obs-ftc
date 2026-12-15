import React, { ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useObsStudio } from './ObsStudioContext';
import { usePersistentState } from '../helpers/persistant';
import { useAppSelector } from '../store/hooks';
import { selectFieldCount } from '../store/connectionSlice';
import { AtemInput, AtemStatus, AtemTransition, atemChannel } from '../atemSwitcher/protocol';
import { FieldInputs, HELPER_STALE_MS, inputForField, withDefaultInputs } from '../atemSwitcher/fields';

// Switching cameras on a Blackmagic ATEM, for cameras that reach OBS through one. The ATEM helper
// (src/atemSwitcher/helperMain.ts) does the switching; the dashboard tells it what to do through OBS.

interface AtemSwitcherContextData {
  // Whether the dashboard uses an ATEM, and which (host, or host:port).
  enabled: boolean;
  address: string;
  connect: (address: string) => void;
  disconnect: () => void;
  fieldInputs: FieldInputs;
  setFieldInput: (field: number, input: number | null) => void;
  transition: AtemTransition;
  setTransition: (transition: AtemTransition) => void;
  // The ATEM's inputs, as last reported (kept, so the choices show while the ATEM is away).
  inputs: AtemInput[];
  // The helper's latest status, while it is running.
  helper?: AtemStatus;
  // Puts `input` on program now.
  switchTo: (input: number) => void;
}

const nothing = () => undefined;

export const AtemSwitcherContext = createContext<AtemSwitcherContextData>({
  enabled: false,
  address: '',
  connect: nothing,
  disconnect: nothing,
  fieldInputs: {},
  setFieldInput: nothing,
  transition: 'cut',
  setTransition: nothing,
  inputs: [],
  switchTo: nothing,
});

export const useAtemSwitcher = () => useContext(AtemSwitcherContext);

// Shows the camera for a match on `field`, as the match controller switches OBS to that field. A
// context of its own, which never changes, so following matches does not re-render with the status.
const AtemShowFieldContext = createContext<(field: number) => void>(nothing);

export const useAtemShowField = () => useContext(AtemShowFieldContext);

const DASHBOARD_ID = crypto.randomUUID();

export const AtemSwitcherProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { status, callObs, onCustomEvent } = useObsStudio();
  const fieldCount = useAppSelector(selectFieldCount);
  const [enabled, setEnabled] = usePersistentState<boolean>('Atem_Enabled', false);
  const [address, setAddress] = usePersistentState<string>('Atem_Address', '');
  const [fieldInputs, setFieldInputs] = usePersistentState<FieldInputs>('Atem_Field_Inputs', {});
  const [transition, setTransition] = usePersistentState<AtemTransition>('Atem_Transition', 'cut');
  const [inputs, setInputs] = usePersistentState<AtemInput[]>('Atem_Inputs', []);
  const [heard, setHeard] = useState<{ status: AtemStatus; at: number }>();
  const [now, setNow] = useState(Date.now());

  const channel = useMemo(() => atemChannel(
    DASHBOARD_ID,
    message => callObs('BroadcastCustomEvent', { eventData: { ...message } }).match(nothing, error => console.warn('Unable to reach the ATEM helper:', error)),
    onCustomEvent,
  ), [callObs, onCustomEvent]);

  // For the match controller and the helper's messages, which outlive renders.
  const latest = useRef({ enabled, address, fieldInputs, fieldCount, transition });
  latest.current = { enabled, address, fieldInputs, fieldCount, transition };

  useEffect(() => channel.subscribe(message => {
    if (message.type !== 'status') return;
    const { type: _type, app: _app, v: _v, from: _from, ...helperStatus } = message;
    setHeard({ status: helperStatus, at: Date.now() });
    setNow(Date.now());
    if (helperStatus.inputs.length > 0)
      setInputs(previous => JSON.stringify(previous) === JSON.stringify(helperStatus.inputs) ? previous : helperStatus.inputs);
    // A helper that was (re)started does not know the ATEM yet.
    const { enabled, address } = latest.current;
    if (enabled && helperStatus.address !== address)
      channel.send({ type: 'connect', address });
  }), [channel, setInputs]);

  // Helpers announce themselves every few seconds; asking saves waiting for that.
  useEffect(() => {
    if (status.connected) channel.send({ type: 'discover' });
  }, [status.connected, channel]);

  useEffect(() => {
    if (!status.connected) return;
    const timer = setInterval(() => setNow(Date.now()), HELPER_STALE_MS / 4);
    return () => clearInterval(timer);
  }, [status.connected]);

  useEffect(() => {
    if (enabled) setFieldInputs(previous => withDefaultInputs(previous, fieldCount, inputs));
  }, [enabled, fieldCount, inputs, setFieldInputs]);

  const connect = useCallback((next: string) => {
    const trimmed = next.trim();
    setAddress(trimmed);
    setEnabled(true);
    channel.send({ type: 'connect', address: trimmed });
  }, [channel, setAddress, setEnabled]);

  const disconnect = useCallback(() => {
    setEnabled(false);
    channel.send({ type: 'connect', address: '' });
  }, [channel, setEnabled]);

  const setFieldInput = useCallback((field: number, input: number | null) =>
    setFieldInputs(previous => ({ ...previous, [field]: input })), [setFieldInputs]);

  const switchTo = useCallback((input: number) => {
    channel.send({ type: 'switch', input, transition: latest.current.transition });
  }, [channel]);

  const showField = useCallback((field: number) => {
    const { enabled, fieldInputs, fieldCount } = latest.current;
    const input = inputForField(fieldInputs, field, fieldCount);
    if (enabled && input !== undefined) switchTo(input);
  }, [switchTo]);

  const helper = status.connected && heard && now - heard.at <= HELPER_STALE_MS ? heard.status : undefined;

  return (
    <AtemShowFieldContext.Provider value={showField}>
      <AtemSwitcherContext.Provider value={{
        enabled, address, connect, disconnect,
        fieldInputs, setFieldInput,
        transition, setTransition,
        inputs, helper,
        switchTo,
      }}>
        {children}
      </AtemSwitcherContext.Provider>
    </AtemShowFieldContext.Provider>
  );
};
