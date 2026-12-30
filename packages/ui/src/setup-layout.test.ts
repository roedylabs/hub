// Taken over from Roedy Mail (`apps/web/src/lib/auth-layout.test.ts`).
import { describe, expect, it } from 'vitest';
import {
  deskLevels,
  fitTier,
  isSetupMobile,
  mobLevels,
  SETUP_DESK_LEVELS,
  SETUP_FIT,
  SETUP_MOB_LEVELS,
  sharedCardH,
  sharedLevel,
  stepLook,
  twoCol,
} from './setup-layout.ts';

const look = (w: number, two: boolean, level = 0) => stepLook(w, two, level);

describe('widths', () => {
  it('has the phone’s layout under 520 px', () => {
    expect([393, 519, 520, 640].map(isSetupMobile)).toEqual([true, true, false, false]);
  });

  it('has two columns from 1000 px, and from 800 px in a low window with hysteresis', () => {
    expect(twoCol(1000, 900, false)).toBe(true);
    expect(twoCol(999, 900, false)).toBe(false);
    expect(twoCol(800, 759, false)).toBe(true);
    expect(twoCol(800, 760, false)).toBe(false);
    // Once in two columns they stay until 40 px above the threshold.
    expect(twoCol(800, 790, true)).toBe(true);
    expect(twoCol(800, 800, true)).toBe(false);
    expect(twoCol(799, 600, true)).toBe(false);
  });
});

describe('stepLook', () => {
  it('takes the step’s own space above the fields in one column', () => {
    const desk = SETUP_DESK_LEVELS.map((l) => ({ ...l, fieldsTop: l.gap }));
    const mob = SETUP_MOB_LEVELS.map((l) => ({ ...l, fieldsTop: l.gap }));
    expect(stepLook(640, false, 0, desk, mob).fieldsTop).toBe('28px');
    expect(stepLook(390, false, 0, desk, mob).fieldsTop).toBe('26px');
    expect(look(390, false).fieldsTop).toBe('20px');
  });

  it('lays out mobile, one column and two columns', () => {
    const mob = look(390, false);
    expect([mob.tier, mob.cardMaxW, mob.cardPad, mob.h1, mob.rootPad]).toEqual([
      'mob',
      'none',
      '28px 22px 26px',
      '30px',
      '0',
    ]);
    const mid = look(640, false);
    expect([mid.tier, mid.cardMaxW, mid.cardPad, mid.h1, mid.fieldsTop]).toEqual([
      'mid',
      '640px',
      '32px 26px 28px',
      '44px',
      '32px',
    ]);
    expect(look(800, false).cardPad).toBe('40px 40px 36px');
    const wide = look(1280, true);
    // Wide enough that the left column holds "bei Roedy Hub" at the 54 px heading; from level 2 the 980 px suffice.
    expect([wide.tier, wide.cardMaxW, wide.h1, wide.colGap, wide.cols]).toEqual([
      'wide',
      '1138px',
      '54px',
      '56px',
      'minmax(0, 1fr) minmax(0, 1.5fr)',
    ]);
    expect(look(1280, true, 1).cardMaxW).toBe('1008px');
    expect(look(1280, true, 2).cardMaxW).toBe('980px');
    const low = look(900, true);
    expect([low.h1, low.colGap, low.cols]).toEqual(['44px', '32px', 'minmax(0, 1fr) minmax(0, 1.8fr)']);
  });

  it('gets denser per level, the actions under the overview at the two densest two-column levels', () => {
    expect([3, 4, 5, 6].map((l) => look(1280, true, l).btnLeft)).toEqual([false, false, true, true]);
    expect(look(640, false, 6).btnLeft).toBe(false);
    expect([0, 3, 6].map((l) => [look(1280, true, l).intro, look(1280, true, l).introShort])).toEqual([
      [true, false],
      [true, true],
      [false, false],
    ]);
    // Past the last level the last one applies; touch targets stay ≥ 44 px.
    expect(look(1280, true, 99).ctl).toBe('44px');
    expect(look(390, false, 9).intro).toBe(false);
    expect([0, 1, 2, 3, 4].map((l) => [look(390, false, l).intro, look(390, false, l).introShort])).toEqual([
      [true, false],
      [true, false],
      [true, true],
      [true, true],
      [false, false],
    ]);
  });

  it('has room for hints at the first three levels, on every width', () => {
    const room = (w: number, two: boolean, levels: number) =>
      Array.from({ length: levels }, (_, l) => look(w, two, l).hint);
    expect(room(1280, true, 7)).toEqual([true, true, true, false, false, false, false]);
    expect(room(640, false, 7)).toEqual([true, true, true, false, false, false, false]);
    expect(room(390, false, 5)).toEqual([true, true, true, false, false]);
  });
});

describe('a step’s own levels', () => {
  it('adds its values to the common ones level by level, the last one also to the rest', () => {
    const desk = deskLevels([{ rowH: 60 }, { rowH: 48 }], { gapM: '9px' });
    expect(desk.map((l) => l.rowH)).toEqual([60, 48, 48, 48, 48, 48, 48]);
    expect(desk[1]).toEqual({ ...SETUP_DESK_LEVELS[1], gapM: '9px', rowH: 48 });
    const mob = mobLevels([{ rowH: 60 }, { rowH: 48 }]);
    expect(mob.map((l) => l.rowH)).toEqual([60, 48, 48, 48, 48]);
    expect(mob[4]).toEqual({ ...SETUP_MOB_LEVELS[4], rowH: 48 });
  });
});

describe('shared level', () => {
  it('has a height for every level and needs less room at every denser one', () => {
    for (const [tier, { need, card }] of Object.entries(SETUP_FIT)) {
      const levels = (tier === 'mob' ? SETUP_MOB_LEVELS : SETUP_DESK_LEVELS).length;
      expect([need.length, card.length]).toEqual([levels, levels]);
      for (let i = 1; i < need.length; i++) expect(need[i]).toBeLessThanOrEqual(need[i - 1]!);
    }
  });

  it('picks the roomiest level the window allows, the densest when none fits', () => {
    const { need } = SETUP_FIT.wide;
    expect(sharedLevel(1280, need[0]!, true, 7)).toBe(0);
    expect(sharedLevel(1280, need[0]! - 1, true, 7)).toBe(1);
    expect(sharedLevel(1280, 300, true, 7)).toBe(need.length - 1);
  });

  it('never goes past the levels a step has', () => {
    expect(sharedLevel(393, 300, false, 4)).toBe(3);
  });

  it('maps widths to tiers', () => {
    expect([
      fitTier(393, false),
      fitTier(600, false),
      fitTier(800, false),
      fitTier(900, true),
      fitTier(1280, true),
    ]).toEqual(['mob', 'narrow', 'mid', 'two', 'wide']);
  });

  it('gives the desktop card its height, none on mobile', () => {
    expect(sharedCardH(1280, true, 0)).toBe(SETUP_FIT.wide.card[0]);
    expect(sharedCardH(393, false, 0)).toBeNull();
  });
});
