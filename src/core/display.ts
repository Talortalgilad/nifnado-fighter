/** Logical resolution: all game coordinates use 1280x720. */
export const W = 1280;
export const H = 720;
/** Internal render scale (HiDPI): the canvas is W*RES x H*RES and every camera zooms by RES. */
export const RES = 1.5;
/** Screen Y of the floor at camera zoom 1. */
export const FLOOR_Y = 640;
export const STEP_MS = 1000 / 60;

export const hex = (c: string): number => parseInt(c.replace('#', ''), 16);

export const FONT = "'Arial Black', 'Heebo', 'Arial', sans-serif";
