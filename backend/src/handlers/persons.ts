import { randomUUID } from 'node:crypto';
import {
  MAX_PERSONS,
  PERSON_COLORS,
  createPersonRequestSchema,
  personsResponseSchema,
  renamePersonRequestSchema,
} from '@myclaimgrid/shared';
import { createHandler, created, HttpError, idParam, ok, parseBody } from '../lib/http';
import { log } from '../lib/log';
import { toPerson } from '../lib/items';
import { createPerson, ensurePersons, getPerson, savePerson } from '../lib/repo';
import { personSk, userPk } from '../lib/keys';

export const handler = createHandler({
  // Seeds the three persons on first use.
  'GET /persons': async ({ sub }) => {
    const persons = await ensurePersons(sub);
    return ok(personsResponseSchema.parse({ persons: persons.map(toPerson) }));
  },

  // Adds a person with own settings. The three default persons are seeded first, so the new one
  // never takes the place of a default and the limit counts everybody.
  'POST /persons': async (req) => {
    const body = parseBody(req, createPersonRequestSchema);
    const existing = await ensurePersons(req.sub);
    if (existing.length >= MAX_PERSONS) throw new HttpError(409, 'person_limit');
    const used = new Set(existing.map((p) => p.color));
    const color = body.color ?? PERSON_COLORS.find((c) => !used.has(c)) ?? PERSON_COLORS[0];
    const personId = randomUUID();
    const item = {
      pk: userPk(req.sub),
      sk: personSk(personId),
      entity: 'PERSON' as const,
      personId,
      name: body.name,
      color,
      deductible: body.deductible ?? 0,
      createdAt: new Date().toISOString(),
    };
    await createPerson(item);
    log('info', 'person created', { personId });
    return created(toPerson(item));
  },

  'PUT /persons/{id}': async (req) => {
    const personId = idParam(req, 'id');
    const body = parseBody(req, renamePersonRequestSchema);
    const person = await getPerson(req.sub, personId);
    if (!person) throw new HttpError(404, 'not_found');
    const next = {
      ...person,
      name: body.name,
      color: body.color ?? person.color,
      deductible: body.deductible ?? person.deductible ?? 0,
    };
    await savePerson(next);
    return ok(toPerson(next));
  },
});
