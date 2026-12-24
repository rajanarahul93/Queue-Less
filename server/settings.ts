import { z } from 'zod';

// Per-business policy. Stored as JSON on businesses.settings; parse() fills defaults.
export const settingsSchema = z.object({
  allowOnlineJoin: z.boolean().default(true),
  joinOnlyWhenOpen: z.boolean().default(true),
  requireName: z.boolean().default(false),
  requirePhone: z.boolean().default(false),
  maxQueueTotal: z.number().int().min(0).max(5000).default(0), // 0 = unlimited
  priorityCategories: z
    .array(z.object({ key: z.string().min(1).max(30), label: z.string().min(1).max(60), weight: z.number().int().min(1).max(9) }))
    .max(10)
    .default([
      { key: 'senior', label: 'Senior citizen', weight: 1 },
      { key: 'pregnant', label: 'Pregnant', weight: 1 },
      { key: 'urgent', label: 'Urgent (staff judgement)', weight: 2 },
    ]),
  appointmentEarlyCheckinMin: z.number().int().min(0).max(240).default(60),
  appointmentLateGraceMin: z.number().int().min(0).max(240).default(15),
  bookingDaysAhead: z.number().int().min(0).max(90).default(14),
  cancelCutoffMin: z.number().int().min(0).max(1440).default(30),
  notifyWhenAhead: z.number().int().min(0).max(20).default(2),
  displayLayout: z.enum(['split', 'grid']).default('split'),
  displaySound: z.boolean().default(true),
  displayMessage: z.string().max(200).default(''),
  retentionDays: z.number().int().min(1).max(3650).default(90),
  aiEnabled: z.boolean().default(false),
  aiChatModel: z.string().max(100).default('llama3.2:3b'),
  aiEmbedModel: z.string().max(100).default('nomic-embed-text'),
});

export type Settings = z.infer<typeof settingsSchema>;

export function parseSettings(json: string): Settings {
  let raw: unknown = {};
  try { raw = JSON.parse(json); } catch { /* corrupted JSON falls back to defaults */ }
  const r = settingsSchema.safeParse(raw);
  return r.success ? r.data : settingsSchema.parse({});
}
