/** SQLite UDP device keys (ADR-0013). Only ciphertext is stored. */
import { and, eq, isNull } from 'drizzle-orm';
import { NexusError } from '../../core/errors.js';
import type { UdpKeyRepository } from '../../core/repositories.js';
import type { NexusDb } from '../connection.js';
import { devices, udpDeviceKeys } from '../schema.js';
import { compact } from './shared.js';

export function createUdpKeyRepository(db: NexusDb): UdpKeyRepository {
  return {
    get: (deviceId) => {
      const r = db.select().from(udpDeviceKeys).where(eq(udpDeviceKeys.deviceId, deviceId)).get();
      return r
        ? compact({
            ...r,
            rotatedAt: r.rotatedAt ?? undefined,
            revokedAt: r.revokedAt ?? undefined,
          })
        : undefined;
    },
    put: (record) => {
      const { deviceId } = record;
      if (!db.select({ id: devices.id }).from(devices).where(eq(devices.id, deviceId)).get())
        throw new NexusError('NOT_FOUND', `Device ${deviceId} not found`, { deviceId });
      const row = {
        ...record,
        rotatedAt: record.rotatedAt ?? null,
        revokedAt: record.revokedAt ?? null,
      };
      db.insert(udpDeviceKeys)
        .values(row)
        .onConflictDoUpdate({ target: udpDeviceKeys.deviceId, set: row })
        .run();
    },
    revoke: (deviceId, at) =>
      db
        .update(udpDeviceKeys)
        .set({ ciphertext: '', nonce: '', revokedAt: at })
        .where(and(eq(udpDeviceKeys.deviceId, deviceId), isNull(udpDeviceKeys.revokedAt)))
        .run().changes > 0,
  };
}
