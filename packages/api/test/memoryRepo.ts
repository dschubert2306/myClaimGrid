import {
  claimItemKeys,
  normalizeProviderName,
  settings as settingsSchema,
  type Claim,
  type ClaimStatus,
  type Person,
  type Provider,
  type Settings,
} from "@claimgrid/shared";
import { ApiError } from "../src/errors";
import type { Repo } from "../src/repo";

/** In-memory Repo for tests. It evaluates the same index keys the DynamoDB table gets. */
export class MemoryRepo implements Repo {
  claims = new Map<string, Claim>();
  providers = new Map<string, Provider>();
  persons: Person[] = [];
  settings: Settings = settingsSchema.parse({});

  private byIndex(
    pk: "GSI1PK" | "GSI2PK",
    value: string,
    sk: "GSI1SK" | "GSI2SK",
    range?: { from: string; to: string },
  ): Claim[] {
    return [...this.claims.values()]
      .map((claim) => ({ claim, keys: claimItemKeys(claim) }))
      .filter(({ keys }) => keys[pk] === value)
      .filter(({ keys }) => {
        const sort = keys[sk] ?? "";
        return !range || (sort >= range.from && sort <= range.to);
      })
      .sort((a, b) => (a.keys[sk] ?? "").localeCompare(b.keys[sk] ?? ""))
      .map(({ claim }) => claim);
  }

  getClaim(id: string): Promise<Claim | undefined> {
    return Promise.resolve(this.claims.get(id));
  }

  putClaim(claim: Claim, options: { create: true } | { expectedUpdatedAt: string }): Promise<void> {
    const existing = this.claims.get(claim.id);
    if ("create" in options ? existing : existing?.updatedAt !== options.expectedUpdatedAt) {
      return Promise.reject(new ApiError(409, "conflict"));
    }
    this.claims.set(claim.id, claim);
    return Promise.resolve();
  }

  deleteClaim(id: string): Promise<void> {
    this.claims.delete(id);
    return Promise.resolve();
  }

  queryClaimsByPerson(personId: string, range?: { from: string; to: string }): Promise<Claim[]> {
    return Promise.resolve(this.byIndex("GSI1PK", `PERSON#${personId}`, "GSI1SK", range));
  }

  queryClaimsByStatus(status: ClaimStatus): Promise<Claim[]> {
    return Promise.resolve(this.byIndex("GSI2PK", `STATUS#${status}`, "GSI2SK"));
  }

  findDuplicateIds(providerId: string, invoiceNumber: string): Promise<string[]> {
    const key = `DUP#${providerId}#${invoiceNumber}`;
    return Promise.resolve(
      [...this.claims.values()].filter((c) => claimItemKeys(c).GSI3PK === key).map((c) => c.id),
    );
  }

  listPersons(): Promise<Person[]> {
    return Promise.resolve(this.persons);
  }

  listProviders(): Promise<Provider[]> {
    return Promise.resolve([...this.providers.values()]);
  }

  getProvider(id: string): Promise<Provider | undefined> {
    return Promise.resolve(this.providers.get(id));
  }

  getProviderByNormalizedName(name: string): Promise<Provider | undefined> {
    return Promise.resolve(
      [...this.providers.values()].find((p) => p.normalizedName === normalizeProviderName(name)),
    );
  }

  putProvider(provider: Provider): Promise<void> {
    if (this.providers.has(provider.id))
      return Promise.reject(new ApiError(409, "provider_exists"));
    this.providers.set(provider.id, provider);
    return Promise.resolve();
  }

  getSettings(): Promise<Settings> {
    return Promise.resolve(this.settings);
  }

  putSettings(settings: Settings): Promise<void> {
    this.settings = settings;
    return Promise.resolve();
  }
}
