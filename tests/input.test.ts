import { describe, expect, it } from 'vitest';
import { Btn, InputBuffer, numpad } from '../src/core/input';
import { Rng } from '../src/core/rng';

describe('numpad', () => {
  it('maps directions relative to facing', () => {
    expect(numpad(Btn.RIGHT, 1)).toBe(6);
    expect(numpad(Btn.RIGHT, -1)).toBe(4);
    expect(numpad(Btn.DOWN | Btn.LEFT, -1)).toBe(3);
    expect(numpad(Btn.UP | Btn.RIGHT, 1)).toBe(9);
    expect(numpad(0, 1)).toBe(5);
  });
});

describe('InputBuffer', () => {
  it('buffers a press for 8 frames, then forgets it', () => {
    const b = new InputBuffer();
    b.push(Btn.LP);
    for (let i = 0; i < 7; i++) b.push(0);
    expect(b.pressedWithin(Btn.LP, 8)).toBe(true);
    b.push(0);
    expect(b.pressedWithin(Btn.LP, 8)).toBe(false);
  });

  it('holding a button is a single press', () => {
    const b = new InputBuffer();
    b.push(Btn.HP);
    b.consume(Btn.HP);
    b.push(Btn.HP);
    b.push(Btn.HP);
    expect(b.pressedWithin(Btn.HP, 8)).toBe(false);
  });

  it('consume prevents double use', () => {
    const b = new InputBuffer();
    b.push(Btn.LK);
    expect(b.bufferedAttack(8)).toBe(Btn.LK);
    b.consume(Btn.LK);
    b.push(0);
    expect(b.bufferedAttack(8)).toBe(0);
  });

  it('frozen frames (hit-stop) do not age the buffer', () => {
    const b = new InputBuffer();
    b.push(0);
    b.push(Btn.LP, true);
    for (let i = 0; i < 20; i++) b.push(0, true);
    for (let i = 0; i < 6; i++) b.push(0);
    expect(b.pressedWithin(Btn.LP, 8)).toBe(true);
  });

  it('heavy has priority when pressed together', () => {
    const b = new InputBuffer();
    b.push(Btn.LP | Btn.HP);
    expect(b.bufferedAttack(8)).toBe(Btn.HP);
  });

  it('detects a quarter circle forward within 12 frames, either facing', () => {
    const b = new InputBuffer();
    b.push(Btn.DOWN);
    b.push(Btn.DOWN | Btn.RIGHT);
    b.push(Btn.RIGHT);
    expect(b.motion([2, 3, 6], 12, 1)).toBe(true);
    expect(b.motion([2, 3, 6], 12, -1)).toBe(false);
    const c = new InputBuffer();
    c.push(Btn.DOWN);
    c.push(Btn.DOWN | Btn.LEFT);
    c.push(Btn.LEFT);
    expect(c.motion([2, 3, 6], 12, -1)).toBe(true);
  });

  it('a slow motion is rejected', () => {
    const b = new InputBuffer();
    b.push(Btn.DOWN);
    for (let i = 0; i < 12; i++) b.push(Btn.DOWN | Btn.RIGHT);
    b.push(Btn.RIGHT);
    expect(b.motion([2, 3, 6], 12, 1)).toBe(false);
  });
});

describe('Rng', () => {
  it('is deterministic per seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
    expect(new Rng(1).next()).not.toBe(new Rng(2).next());
  });
});
