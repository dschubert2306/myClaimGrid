import { z } from 'zod';
import { isIsoDate } from '@claimgrid/shared';

/**
 * What the structuring step must return (EXTRACTION_SPEC.md, output schema). Missing values are
 * null, never guessed. The model reports how sure it is per field, the pipeline then adjusts that
 * number by cross-checking against the OCR text (crosscheck.ts).
 */
const isoDateText = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isIsoDate, 'not a real date');
const confidence = z.number().min(0).max(1);

export const modelOutput = z.object({
  documentType: z.enum(['invoice', 'prescription', 'other']),
  invoiceNumber: z.string().nullable(),
  invoiceDate: isoDateText.nullable(),
  provider: z.object({ name: z.string().nullable(), address: z.string().nullable() }),
  patientName: z.string().nullable(),
  amountTotal: z
    .object({
      /** Decimal with a dot, as printed, for example "1234.56". The shared helper makes cents. */
      value: z.string().regex(/^\d+(\.\d{1,2})?$/),
      currency: z.string().regex(/^[A-Z]{3}$/),
    })
    .nullable(),
  serviceDates: z.array(isoDateText),
  notes: z.string().nullable(),
  confidence: z.object({
    documentType: confidence,
    invoiceNumber: confidence,
    invoiceDate: confidence,
    provider: confidence,
    patientName: confidence,
    amountTotal: confidence,
    serviceDates: confidence,
  }),
});
export type ModelOutput = z.infer<typeof modelOutput>;

/** The fields that carry a confidence, in the order the review screen shows them. */
export const CONFIDENCE_FIELDS = [
  'documentType',
  'invoiceNumber',
  'invoiceDate',
  'provider',
  'patientName',
  'amountTotal',
  'serviceDates',
] as const;
export type ConfidenceField = (typeof CONFIDENCE_FIELDS)[number];

export const MODEL_OUTPUT_JSON_SCHEMA = z.toJSONSchema(modelOutput, { target: 'draft-7' });
