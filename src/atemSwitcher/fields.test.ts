import { describe, expect, it } from '@jest/globals';
import { atemFields, inputForField, withDefaultInputs } from './fields';

const CAMERAS = [0, 1, 2, 3, 4, 1000].map(id => ({ id, name: `Input ${id}` }));

describe('atemFields', () => {
  it('lists the fields and finals, like Scene Assignments', () => {
    expect(atemFields(1).map(field => field.label)).toEqual(['Field 1']);
    expect(atemFields(2).map(field => field.label)).toEqual(['Field 1', 'Field 2', 'Finals']);
    expect(atemFields(3)).toEqual([
      { field: 1, label: 'Field 1' },
      { field: 2, label: 'Field 2' },
      { field: 3, label: 'Field 3' },
      { field: 0, label: 'Finals' },
    ]);
  });
});

describe('inputForField', () => {
  it('finds the field\'s input, unless it is set to not switch', () => {
    const inputs = { 1: 1, 2: 2, 0: null };
    expect(inputForField(inputs, 2, 2)).toBe(2);
    expect(inputForField(inputs, 0, 2)).toBeUndefined();
    expect(inputForField(inputs, 3, 2)).toBeUndefined();
  });

  it('uses field 1\'s input for every match when there is one field', () => {
    expect(inputForField({ 1: 3 }, 1, 1)).toBe(3);
    expect(inputForField({ 1: 3 }, 0, 1)).toBe(3);
  });
});

describe('withDefaultInputs', () => {
  it('puts field N on input N and finals with field 1', () => {
    expect(withDefaultInputs({}, 3, CAMERAS)).toEqual({ 1: 1, 2: 2, 3: 3, 0: 1 });
  });

  it('keeps what was picked, including not switching', () => {
    expect(withDefaultInputs({ 1: 4, 2: null }, 2, CAMERAS)).toEqual({ 1: 4, 2: null, 0: 4 });
  });

  it('leaves a field unset when the ATEM has no such input', () => {
    expect(withDefaultInputs({}, 3, CAMERAS.filter(input => input.id !== 3))).toEqual({ 1: 1, 2: 2, 0: 1 });
    expect(withDefaultInputs({}, 2, [])).toEqual({});
  });

  it('returns the same object when nothing changes', () => {
    const picked = { 1: 1, 2: 2, 0: 1 };
    expect(withDefaultInputs(picked, 2, CAMERAS)).toBe(picked);
  });
});
