import { AtemInput } from './protocol';

// Which ATEM input shows each field, as the dashboard keeps it. Keyed by field number (0 is finals,
// played on one of the fields); null means leave the ATEM alone for that field. A field missing from
// the map has not been set yet, and gets a default once the ATEM's inputs are known.
export type FieldInputs = Partial<Record<number, number | null>>;

export interface AtemField {
  field: number;
  label: string;
}

// The fields to pick inputs for, as in Scene Assignments: one field needs no finals of its own.
export const atemFields = (fieldCount: number): AtemField[] => fieldCount <= 1
  ? [{ field: 1, label: 'Field 1' }]
  : [
      ...Array.from({ length: Math.min(fieldCount, 3) }, (_, index) => ({ field: index + 1, label: `Field ${index + 1}` })),
      { field: 0, label: 'Finals' },
    ];

// The input for a match on `field`, if any. With one field, every match is on it.
export const inputForField = (fieldInputs: FieldInputs, field: number, fieldCount: number): number | undefined => {
  const input = fieldInputs[fieldCount <= 1 ? 1 : field];
  return typeof input === 'number' ? input : undefined;
};

// Gives fields that have no input yet the usual one, when the ATEM has it: field N on input N (its
// Nth camera), and finals the same as field 1, as Scene Assignments does with scenes. Returns
// `fieldInputs` itself when nothing changes.
export const withDefaultInputs = (fieldInputs: FieldInputs, fieldCount: number, inputs: AtemInput[]): FieldInputs => {
  let next = fieldInputs;
  for (const { field } of atemFields(fieldCount)) {
    if (next[field] !== undefined) continue;
    const guess = field === 0 ? next[1] : field;
    if (typeof guess === 'number' && inputs.some(input => input.id === guess))
      next = { ...next, [field]: guess };
  }
  return next;
};

// A helper not heard from for this long has stopped (they announce themselves every 5 seconds).
export const HELPER_STALE_MS = 12000;
