// Child process used by queue.test.ts: hammers createToken on a shared database file.
import { openDb } from '../server/db.ts';
import { createToken } from '../server/queue.ts';

const [file, businessId, serviceId, count] = process.argv.slice(2);
const db = openDb(file);
for (let i = 0; i < Number(count); i++) {
  createToken(db, { businessId: Number(businessId), serviceId: Number(serviceId), source: 'walkin', actor: { type: 'system' } });
}
db.close();
