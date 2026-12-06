import pixel from '../data/pixel.json';

/** Logical resolution: all layout and world coordinates use 1280x720. */
export const W = 1280;
export const H = 720;
/**
 * The canvas IS the pixel-art grid (640x360). Every camera zooms by RES, so one art pixel is
 * one canvas pixel and the browser scales the canvas up with nearest-neighbour (image-rendering: pixelated).
 */
export const RES = pixel.screen.width / W;
/** Screen Y of the floor in logical units. */
export const FLOOR_Y = 640;
export const STEP_MS = 1000 / 60;
/** A fighter's standing height in art pixels (pipeline target) — sets the fixed world-to-pixel scale. */
export const FIGHTER_PX = pixel.fighterHeight;
/** World units per art pixel, from the 230-unit standing height used by the fight data. */
export const WORLD_PER_PX = 230 / FIGHTER_PX;
/** Fixed fight camera zoom in logical terms (pixel art doesn't zoom continuously: pixels would shimmer). */
export const FIGHT_ZOOM = 1 / (RES * WORLD_PER_PX);

export const hex = (c: string): number => parseInt(c.replace('#', ''), 16);

export const FONT = "'Arial Black', 'Arial', sans-serif";
