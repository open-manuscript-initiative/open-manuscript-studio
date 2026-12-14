import { z } from 'zod';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const approval = z.strictObject({
  userId: z.uuid(), origin: z.string(), region: z.string(), job: z.string().regex(/^[0-9a-f]{32}$/),
  input: digest, proof: digest, approved: z.literal(true),
});

export const personalAccess = z.strictObject({
  protocol: z.literal('omi-personal-pdf/1'), mode: z.literal('personal'), userId: z.uuid(),
});
export const institutionalAccess = z.strictObject({
  protocol: z.literal('omi-institutional-pdf/1'), origin: z.string().url(),
  region: z.string().regex(/^[A-Z]{2}$/), userId: z.uuid(),
});
export const institutionalPermit = z.strictObject({
  permit: z.string().regex(/^[0-9]{10}\.[A-Za-z0-9_-]{86}$/),
});
export type Approval = z.infer<typeof approval>;
