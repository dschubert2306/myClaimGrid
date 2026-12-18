import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { yearRange, type Claim } from "@claimgrid/shared";
import { DynamoRepo } from "../src/dynamoRepo";
import { ApiError } from "../src/errors";

const ddb = mockClient(DynamoDBDocumentClient);
const repo = new DynamoRepo(
  DynamoDBDocumentClient.from(new DynamoDBClient({ region: "eu-central-1" })),
  "claims-table",
);

const claim: Claim = {
  id: "C1",
  personId: "anna",
  providerId: "P1",
  documentType: "invoice",
  invoiceNumber: "RE-1",
  invoiceNumberRaw: "Re 1",
  invoiceDate: "2026-01-05",
  currency: "EUR",
  status: "draft",
  statusHistory: [{ status: "draft", date: "2026-01-05" }],
  needsReview: false,
  reviewReasons: [],
  source: { type: "manual" },
  createdAt: "2026-01-05T10:00:00.000Z",
  updatedAt: "2026-01-05T10:00:00.000Z",
};

beforeEach(() => {
  ddb.reset();
});

describe("DynamoRepo", () => {
  it("writes a claim with all index keys and a create-only condition", async () => {
    ddb.on(PutCommand).resolves({});
    await repo.putClaim(claim, { create: true });
    const input = ddb.commandCalls(PutCommand)[0]?.args[0].input;
    expect(input).toMatchObject({
      TableName: "claims-table",
      ConditionExpression: "attribute_not_exists(PK)",
      Item: {
        PK: "CLAIM#C1",
        SK: "META",
        GSI1PK: "PERSON#anna",
        GSI1SK: "2026-01-05#C1",
        GSI2PK: "STATUS#draft",
        GSI3PK: "DUP#P1#RE-1",
        entityType: "CLAIM",
      },
    });
  });

  it("guards updates with the previous updatedAt and maps a lost race to 409", async () => {
    ddb
      .on(PutCommand)
      .rejects(new ConditionalCheckFailedException({ message: "x", $metadata: {} }));
    await expect(repo.putClaim(claim, { expectedUpdatedAt: "old" })).rejects.toMatchObject({
      status: 409,
      code: "conflict",
    });
    expect(ddb.commandCalls(PutCommand)[0]?.args[0].input).toMatchObject({
      ConditionExpression: "updatedAt = :previous",
      ExpressionAttributeValues: { ":previous": "old" },
    });
  });

  it("does not hide other errors", async () => {
    ddb.on(PutCommand).rejects(new Error("throttled"));
    const error = await repo.putClaim(claim, { create: true }).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ApiError);
  });

  it("queries a person and year on GSI1 with a sort key range, never a scan", async () => {
    ddb.on(QueryCommand).resolves({ Items: [] });
    const { from, to } = yearRange(2026);
    await repo.queryClaimsByPerson("anna", { from, to });
    expect(ddb.commandCalls(QueryCommand)[0]?.args[0].input).toMatchObject({
      IndexName: "GSI1",
      KeyConditionExpression: "GSI1PK = :pk AND GSI1SK BETWEEN :from AND :to",
      ExpressionAttributeValues: { ":pk": "PERSON#anna", ":from": from, ":to": to },
    });
  });

  it("follows pagination until every item is read", async () => {
    ddb
      .on(QueryCommand)
      .resolvesOnce({ Items: [], LastEvaluatedKey: { PK: "a" } })
      .resolvesOnce({ Items: [] });
    await repo.queryClaimsByStatus("submitted");
    const calls = ddb.commandCalls(QueryCommand);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.args[0].input).toMatchObject({
      IndexName: "GSI2",
      ExpressionAttributeValues: { ":pk": "STATUS#submitted" },
    });
    expect(calls[1]?.args[0].input.ExclusiveStartKey).toEqual({ PK: "a" });
  });

  it("finds duplicates on GSI3 and skips the query for an empty number", async () => {
    ddb.on(QueryCommand).resolves({ Items: [{ id: "C9" }] });
    expect(await repo.findDuplicateIds("P1", "RE-1")).toEqual(["C9"]);
    expect(ddb.commandCalls(QueryCommand)[0]?.args[0].input).toMatchObject({
      IndexName: "GSI3",
      ExpressionAttributeValues: { ":pk": "DUP#P1#RE-1" },
    });
    expect(await repo.findDuplicateIds("P1", "")).toEqual([]);
    expect(ddb.commandCalls(QueryCommand)).toHaveLength(1);
  });

  it("lists providers through the entity index", async () => {
    ddb.on(QueryCommand).resolves({
      Items: [{ id: "P1", name: "Dr. Muster", normalizedName: "dr muster", aliases: [] }],
    });
    expect(await repo.listProviders()).toHaveLength(1);
    expect(ddb.commandCalls(QueryCommand)[0]?.args[0].input).toMatchObject({
      IndexName: "GSI1",
      ExpressionAttributeValues: { ":pk": "ENTITY#PROVIDER" },
    });
  });

  it("deletes a claim together with its child items", async () => {
    ddb.on(QueryCommand).resolves({
      Items: [
        { PK: "CLAIM#C1", SK: "META" },
        { PK: "CLAIM#C1", SK: "PAYMENT#2026-02-01#0001" },
      ],
    });
    ddb.on(DeleteCommand).resolves({});
    await repo.deleteClaim("C1");
    expect(ddb.commandCalls(DeleteCommand).map((c) => c.args[0].input.Key)).toEqual([
      { PK: "CLAIM#C1", SK: "META" },
      { PK: "CLAIM#C1", SK: "PAYMENT#2026-02-01#0001" },
    ]);
  });

  it("reads payments of a claim by key prefix, in sequence order", async () => {
    ddb.on(QueryCommand).resolves({
      Items: [
        {
          PK: "CLAIM#C1",
          SK: "PAYMENT#2026-02-01#0002",
          claimId: "C1",
          sequence: 2,
          amountCents: 5,
        },
        {
          PK: "CLAIM#C1",
          SK: "PAYMENT#2026-01-01#0001",
          claimId: "C1",
          sequence: 1,
          amountCents: 7,
        },
      ],
    });
    const payments = await repo.listPayments("C1");
    expect(payments.map((p) => p.sequence)).toEqual([1, 2]);
    expect(ddb.commandCalls(QueryCommand)[0]?.args[0].input).toMatchObject({
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      ExpressionAttributeValues: { ":pk": "CLAIM#C1", ":prefix": "PAYMENT#" },
    });
  });

  it("writes a payment create-only under the claim and maps a clash to 409", async () => {
    ddb.on(PutCommand).resolves({});
    const payment = { claimId: "C1", sequence: 3, amountCents: 500, paidDate: "2026-02-01" };
    await repo.putPayment(payment);
    expect(ddb.commandCalls(PutCommand)[0]?.args[0].input).toMatchObject({
      ConditionExpression: "attribute_not_exists(PK)",
      Item: { PK: "CLAIM#C1", SK: "PAYMENT#2026-02-01#0003", entityType: "PAYMENT" },
    });
    ddb.reset();
    ddb
      .on(PutCommand)
      .rejects(new ConditionalCheckFailedException({ message: "x", $metadata: {} }));
    await expect(repo.putPayment(payment)).rejects.toMatchObject({ status: 409 });
  });

  it("deletes the payments of a claim one by one and leaves the claim item alone", async () => {
    ddb.on(QueryCommand).resolves({
      Items: [
        {
          PK: "CLAIM#C1",
          SK: "PAYMENT#2026-01-01#0001",
          claimId: "C1",
          sequence: 1,
          amountCents: 7,
          paidDate: "2026-01-01",
        },
      ],
    });
    ddb.on(DeleteCommand).resolves({});
    await repo.deletePayments("C1");
    expect(ddb.commandCalls(DeleteCommand).map((c) => c.args[0].input.Key)).toEqual([
      { PK: "CLAIM#C1", SK: "PAYMENT#2026-01-01#0001" },
    ]);
  });

  it("overwrites and deletes a provider, and writes a batch create-only into the entity index", async () => {
    ddb.on(PutCommand).resolves({});
    ddb.on(DeleteCommand).resolves({});
    await repo.saveProvider({
      id: "P1",
      name: "Praxis",
      normalizedName: "praxis",
      aliases: ["Dr. X"],
    });
    await repo.deleteProvider("P2");
    await repo.putBatch({ id: "B1", submittedDate: "2026-03-01" });
    const puts = ddb.commandCalls(PutCommand).map((c) => c.args[0].input);
    expect(puts[0]).toMatchObject({
      Item: { PK: "PROVIDER#P1", GSI1PK: "ENTITY#PROVIDER", GSI1SK: "praxis" },
    });
    expect(puts[0]).not.toHaveProperty("ConditionExpression");
    expect(puts[1]).toMatchObject({
      ConditionExpression: "attribute_not_exists(PK)",
      Item: { PK: "BATCH#B1", GSI1PK: "ENTITY#BATCH", GSI1SK: "2026-03-01#B1" },
    });
    expect(ddb.commandCalls(DeleteCommand)[0]?.args[0].input.Key).toEqual({
      PK: "PROVIDER#P2",
      SK: "META",
    });
  });

  it("returns default settings when none were written", async () => {
    ddb.on(GetCommand).resolves({});
    expect(await repo.getSettings()).toEqual({
      overdueDays: 30,
      digestRecipients: [],
      digestWeekday: 1,
      confidenceThreshold: 0.8,
    });
  });
});
