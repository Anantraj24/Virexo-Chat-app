import { expect, it } from 'vitest';
import { uploadPercentage } from '../lib/uploadProgress.js';

it('does not invent upload progress when the byte total is unavailable', () => {
  expect(uploadPercentage({ loaded: 250 })).toBeNull();
  expect(uploadPercentage({ loaded: 0, total: 0 })).toBeNull();
  expect(uploadPercentage({ loaded: Infinity, total: 500 })).toBeNull();
});

it('reports finite percentages and clamps browser byte-count overshoot', () => {
  expect(uploadPercentage({ loaded: 0, total: 500 })).toBe(0);
  expect(uploadPercentage({ loaded: 250, total: 500 })).toBe(50);
  expect(uploadPercentage({ loaded: 501, total: 500 })).toBe(100);
});
