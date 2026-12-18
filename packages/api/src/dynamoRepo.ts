import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  type DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";
import {
  claim as claimSchema,
  claimItemKeys,
  entityIndexKeys,
  keys,
  person as personSchema,
  provider as providerSchema,
  settings as settingsSchema,
  type Claim,
  type ClaimStatus,
  type EntityKind,
  type Person,
  type Provider,
  type Settings,
} from "@claimgrid/shared";
import { ApiError } from "./errors";
import type { Repo } from "./repo";

type Item = Record<string, unknown>;

export class DynamoRepo implements Repo {
  constructor(
    private readonly doc: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  private async query(input: {
    index?: string;
    keyCondition: string;
    values: Record<string, unknown>;
  }): Promise<Item[]> {
    const items: Item[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await this.doc.send(
        new QueryCommand({
          TableName: this.table,
          ...(input.index ? { IndexName: input.index } : {}),
          KeyConditionExpression: input.keyCondition,
          ExpressionAttributeValues: input.values,
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
      );
      items.push(...(page.Items ?? []));
      start = page.LastEvaluatedKey;
    } while (start);
    return items;
  }

  private entities(kind: EntityKind): Promise<Item[]> {
    return this.query({
      index: "GSI1",
      keyCondition: "GSI1PK = :pk",
      values: { ":pk": `ENTITY#${kind}` },
    });
  }

  async getClaim(id: string): Promise<Claim | undefined> {
    const out = await this.doc.send(new GetCommand({ TableName: this.table, Key: keys.claim(id) }));
    return out.Item ? claimSchema.parse(out.Item) : undefined;
  }

  async putClaim(
    claim: Claim,
    options: { create: true } | { expectedUpdatedAt: string },
  ): Promise<void> {
    const condition =
      "create" in options
        ? { ConditionExpression: "attribute_not_exists(PK)" }
        : {
            ConditionExpression: "updatedAt = :previous",
            ExpressionAttributeValues: { ":previous": options.expectedUpdatedAt },
          };
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.table,
          Item: { ...claimItemKeys(claim), entityType: "CLAIM", ...claim },
          ...condition,
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) throw new ApiError(409, "conflict");
      throw error;
    }
  }

  async deleteClaim(id: string): Promise<void> {
    const children = await this.query({
      keyCondition: "PK = :pk",
      values: { ":pk": keys.claim(id).PK },
    });
    for (const item of children) {
      await this.doc.send(
        new DeleteCommand({
          TableName: this.table,
          Key: { PK: item.PK, SK: item.SK },
        }),
      );
    }
  }

  async queryClaimsByPerson(
    personId: string,
    range?: { from: string; to: string },
  ): Promise<Claim[]> {
    const items = await this.query({
      index: "GSI1",
      keyCondition: range ? "GSI1PK = :pk AND GSI1SK BETWEEN :from AND :to" : "GSI1PK = :pk",
      values: {
        ":pk": `PERSON#${personId}`,
        ...(range ? { ":from": range.from, ":to": range.to } : {}),
      },
    });
    return items.map((item) => claimSchema.parse(item));
  }

  async queryClaimsByStatus(status: ClaimStatus): Promise<Claim[]> {
    const items = await this.query({
      index: "GSI2",
      keyCondition: "GSI2PK = :pk",
      values: { ":pk": `STATUS#${status}` },
    });
    return items.map((item) => claimSchema.parse(item));
  }

  async findDuplicateIds(providerId: string, invoiceNumber: string): Promise<string[]> {
    if (invoiceNumber === "") return [];
    const items = await this.query({
      index: "GSI3",
      keyCondition: "GSI3PK = :pk",
      values: { ":pk": `DUP#${providerId}#${invoiceNumber}` },
    });
    return items.map((item) => String(item.id));
  }

  async listPersons(): Promise<Person[]> {
    return (await this.entities("PERSON")).map((item) => personSchema.parse(item));
  }

  async listProviders(): Promise<Provider[]> {
    return (await this.entities("PROVIDER")).map((item) => providerSchema.parse(item));
  }

  async getProvider(id: string): Promise<Provider | undefined> {
    const out = await this.doc.send(
      new GetCommand({ TableName: this.table, Key: keys.provider(id) }),
    );
    return out.Item ? providerSchema.parse(out.Item) : undefined;
  }

  async getProviderByNormalizedName(normalizedName: string): Promise<Provider | undefined> {
    const items = await this.query({
      index: "GSI1",
      keyCondition: "GSI1PK = :pk AND GSI1SK = :name",
      values: { ":pk": "ENTITY#PROVIDER", ":name": normalizedName },
    });
    return items[0] ? providerSchema.parse(items[0]) : undefined;
  }

  async putProvider(provider: Provider): Promise<void> {
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.table,
          Item: {
            ...keys.provider(provider.id),
            ...entityIndexKeys("PROVIDER", provider.normalizedName),
            entityType: "PROVIDER",
            ...provider,
          },
          ConditionExpression: "attribute_not_exists(PK)",
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException)
        throw new ApiError(409, "provider_exists");
      throw error;
    }
  }

  async getSettings(): Promise<Settings> {
    const out = await this.doc.send(
      new GetCommand({ TableName: this.table, Key: keys.settings() }),
    );
    return settingsSchema.parse(out.Item ?? {});
  }

  async putSettings(settings: Settings): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.table,
        Item: { ...keys.settings(), entityType: "SETTINGS", ...settings },
      }),
    );
  }
}
