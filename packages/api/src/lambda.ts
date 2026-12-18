import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { newUlid } from '@claimgrid/shared/ulid';
import { z } from 'zod';
import { DynamoRepo } from './dynamoRepo';
import { createHandler } from './handler';
import { createService } from './service';

const env = z.object({ TABLE_NAME: z.string().min(1) }).parse(process.env);

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

export const handler = createHandler(
  createService({
    repo: new DynamoRepo(doc, env.TABLE_NAME),
    now: () => new Date(),
    newId: () => newUlid(),
  }),
);
