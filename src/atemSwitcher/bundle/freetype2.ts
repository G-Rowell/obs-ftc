// Stands in for @julusian/freetype2 in the ATEM helper bundle and the unit tests. atem-connection
// loads it (a native module, which a single-file bundle cannot hold) to draw multiviewer labels, which
// the helper never does.
export const NewMemoryFace = (): never => {
  throw new Error('The ATEM helper does not draw multiviewer labels');
};
