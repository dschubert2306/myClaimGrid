import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  claimItemKeys,
  entityIndexKeys,
  keys,
  person as personSchema,
  provider as providerSchema,
  settings as settingsSchema,
  type EntityKind,
  type Person,
  type Provider,
} from '@claimgrid/shared';
import type { ImportPlan } from './plan';

/** Everything stays in the EU (SECURITY.md). The region is not configurable. */
export const REGION = 'eu-central-1';

export function createDocumentClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

async function listEntities(
  doc: DynamoDBDocumentClient,
  table: string,
  kind: EntityKind,
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(
      new QueryCommand({
        TableName: table,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :pk',
        ExpressionAttributeValues: { ':pk': `ENTITY#${kind}` },
        ...(start ? { ExclusiveStartKey: start } : {}),
      }),
    );
    items.push(...(page.Items ?? []));
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

export async function loadPersons(doc: DynamoDBDocumentClient, table: string): Promise<Person[]> {
  return (await listEntities(doc, table, 'PERSON')).map((item) => personSchema.parse(item));
}

export async function loadProviders(
  doc: DynamoDBDocumentClient,
  table: string,
): Promise<Provider[]> {
  return (await listEntities(doc, table, 'PROVIDER')).map((item) => providerSchema.parse(item));
}

/** Puts an item only if it does not exist. Returns false if it was already there. */
async function putOnce(
  doc: DynamoDBDocumentClient,
  table: string,
  item: Record<string, unknown>,
): Promise<boolean> {
  try {
    await doc.send(
      new PutCommand({
        TableName: table,
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

export interface WriteResult {
  providersWritten: number;
  providersExisting: number;
  claimsWritten: number;
  claimsExisting: number;
  reportItemsWritten: number;
}

/**
 * Writes the plan. Idempotent: claim and provider ids are deterministic and every put is
 * conditional, so running the same file again writes nothing new (IMPORT_SPEC.md).
 */
export async function writePlan(
  doc: DynamoDBDocumentClient,
  table: string,
  plan: ImportPlan,
  runId: string,
): Promise<WriteResult> {
  const result: WriteResult = {
    providersWritten: 0,
    providersExisting: 0,
    claimsWritten: 0,
    claimsExisting: 0,
    reportItemsWritten: 0,
  };
  for (const provider of plan.newProviders) {
    const item = {
      ...keys.provider(provider.id),
      ...entityIndexKeys('PROVIDER', provider.normalizedName),
      entityType: 'PROVIDER',
      ...provider,
    };
    if (await putOnce(doc, table, item)) result.providersWritten += 1;
    else result.providersExisting += 1;
  }
  for (const claim of plan.claims) {
    const item = { ...claimItemKeys(claim), entityType: 'CLAIM', ...claim };
    if (await putOnce(doc, table, item)) result.claimsWritten += 1;
    else result.claimsExisting += 1;
  }
  for (const entry of plan.report) {
    await doc.send(
      new PutCommand({
        TableName: table,
        Item: {
          ...keys.importRow(runId, entry.sheet, entry.row, entry.category),
          entityType: 'IMPORT_REPORT_ITEM',
          runId,
          ...entry,
        },
      }),
    );
    result.reportItemsWritten += 1;
  }
  return result;
}

/** Seeds persons (overwrite) and default settings (only if absent). */
export async function seed(
  doc: DynamoDBDocumentClient,
  table: string,
  persons: readonly Person[],
): Promise<{ persons: number; settingsCreated: boolean }> {
  for (const p of persons) {
    await doc.send(
      new PutCommand({
        TableName: table,
        Item: {
          ...keys.person(p.id),
          ...entityIndexKeys('PERSON', p.id),
          entityType: 'PERSON',
          ...p,
        },
      }),
    );
  }
  const settingsCreated = await putOnce(doc, table, {
    ...keys.settings(),
    entityType: 'SETTINGS',
    ...settingsSchema.parse({}),
  });
  return { persons: persons.length, settingsCreated };
}
