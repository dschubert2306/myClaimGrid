import type { Claim, ClaimStatus, Person, Provider, Settings } from "@claimgrid/shared";

/** Storage port. The Lambda uses DynamoRepo, tests use an in-memory implementation. */
export interface Repo {
  getClaim(id: string): Promise<Claim | undefined>;
  /** Writes a claim and its index keys. Throws ApiError 409 on a lost race. */
  putClaim(claim: Claim, options: { create: true } | { expectedUpdatedAt: string }): Promise<void>;
  /** Deletes the claim and every child item (payments). */
  deleteClaim(id: string): Promise<void>;
  /** GSI1: claims of one person, optionally restricted to a sort-date range (a year). */
  queryClaimsByPerson(personId: string, range?: { from: string; to: string }): Promise<Claim[]>;
  /** GSI2: claims in one status. */
  queryClaimsByStatus(status: ClaimStatus): Promise<Claim[]>;
  /** GSI3: ids of claims with the same provider and normalized invoice number. */
  findDuplicateIds(providerId: string, invoiceNumber: string): Promise<string[]>;
  listPersons(): Promise<Person[]>;
  listProviders(): Promise<Provider[]>;
  getProvider(id: string): Promise<Provider | undefined>;
  getProviderByNormalizedName(normalizedName: string): Promise<Provider | undefined>;
  /** Throws ApiError 409 if the provider already exists. */
  putProvider(provider: Provider): Promise<void>;
  getSettings(): Promise<Settings>;
  putSettings(settings: Settings): Promise<void>;
}
