import { z } from 'zod';
import { PATTERN_CODES } from '../game/engine.js';

export const patternCode = z.enum(PATTERN_CODES);

/**
 * Normalise text to Unicode NFC *before* validating. Some keyboards / IMEs send decomposed
 * accents (e.g. "e" + U+0302 + U+0303 instead of "ễ"); without this they fail the letters-only check.
 */
export const nfc = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (typeof v === 'string' ? v.normalize('NFC') : v), schema);
/** Guest display name, shared by Bingo and Mafia. */
export const guestName = nfc(z.string().trim().min(1, 'Please enter your name').max(40, 'Please use at most 40 characters').regex(/^[\p{L}\p{N} .'\-]+$/u, "Use letters, numbers, spaces, . ' -"));
export const lookupName = nfc(z.string().trim().min(1).max(40));

const patternSelection = z.union([
  patternCode.transform((code) => ({ code, maxWinners: 1 })),
  z.object({
    code: patternCode,
    maxWinners: z.coerce
      .number()
      .int()
      .min(1, 'Each pattern needs at least 1 winner')
      .max(100, 'At most 100 winners per pattern')
      .optional()
      .default(1),
  }),
]);

const uniquePatternList = z
  .array(patternSelection)
  .min(1, 'Choose at least one winning pattern')
  .max(4)
  .refine((list) => new Set(list.map((p) => p.code)).size === list.length, 'Duplicate pattern');

export const schemas = {
  login: z.object({
    email: z.string().trim().email().max(190).transform((s) => s.toLowerCase()),
    password: z.string().min(1).max(200),
  }),
  signup: z.object({
    email: z.string().trim().email().max(190).transform((s) => s.toLowerCase()),
    password: z.string().min(12, 'Please use at least 12 characters').max(200),
    name: z.string().trim().min(1, 'Please enter your name').max(80),
  }),
  changePassword: z.object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(12, 'Please use at least 12 characters').max(200),
  }),
  cohostEmail: z.object({
    email: z.string().trim().email().max(190).transform((s) => s.toLowerCase()),
  }),
  createGame: z.object({
    name: z.string().trim().min(2).max(80),
    maxPlayers: z.coerce.number().int().min(2).max(200),
    uniqueWinners: z.boolean().optional().default(false),
    autoCall: z.boolean().optional().default(false),
    autoCallSeconds: z.coerce.number().int().refine((n) => [4, 6, 8, 12].includes(n), 'Pick 4, 6, 8 or 12 seconds').optional().default(6),
    autoClaims: z.boolean().optional().default(false),
    patterns: uniquePatternList,
  }),
  updateSettings: z.object({
    name: z.string().trim().min(2).max(80).optional(),
    maxPlayers: z.coerce.number().int().min(2).max(200).optional(),
    uniqueWinners: z.boolean().optional(),
    patterns: uniquePatternList.optional(),
    joiningOpen: z.boolean().optional(),
    autoCall: z.boolean().optional(),
    autoCallSeconds: z.coerce.number().int().refine((n) => [4, 6, 8, 12].includes(n), 'Pick 4, 6, 8 or 12 seconds').optional(),
    autoClaims: z.boolean().optional(),
  }),
  callNext: z.object({ expectedCalls: z.coerce.number().int().min(0).max(75) }),
  playAlong: z.object({
    name: guestName.optional(),
  }),
  id: z.coerce.number().int().positive(),
  token: z.string().trim().min(16).max(80),
  action: z.enum(['start', 'pause', 'resume', 'complete', 'cancel']),
  join: z.object({
    pin: z.string().regex(/^\d{6}$/, 'PIN must be 6 digits'),
    name: guestName,
  }),
  recover: z.object({
    pin: z.string().regex(/^\d{6}$/, 'PIN must be 6 digits'),
    name: lookupName,
    recoveryCode: z.string().regex(/^\d{4}$/, 'Recovery code is 4 digits'),
  }),
  mark: z.object({
    number: z.coerce.number().int().min(0).max(75),
    marked: z.boolean(),
  }),
  claim: z.object({ pattern: patternCode }),
  dismiss: z.object({ reason: z.string().trim().max(200).optional(), announce: z.boolean().optional() }),
  draw: z.object({ pattern: patternCode }),
};
