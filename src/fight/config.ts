import fight from '../data/fight.json';
import yoni from '../data/chars/yoni.json';
import tal from '../data/chars/tal.json';
import type { CharData } from './types';

export const FIGHT = fight;
export type FightConfig = typeof fight;

export const CHARS: Record<string, CharData> = {
  yoni: yoni as unknown as CharData,
  tal: tal as unknown as CharData,
};
