/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

/** Counts how many times one user has bitten another (owner-only /bite command). */
class BiteService {
  constructor(db) {
    this.db = db;
    this.upsert = db.prepare(
      `INSERT INTO bites (biter_id, target_id, count) VALUES (?, ?, 1)
       ON CONFLICT (biter_id, target_id) DO UPDATE SET count = count + 1, updated_at = datetime('now')`,
    );
    this.select = db.prepare('SELECT count FROM bites WHERE biter_id = ? AND target_id = ?');
  }

  /** Record one bite and return the new total for this biter -> target pair. */
  record(biterId, targetId) {
    return this.db.transaction(() => {
      this.upsert.run(biterId, targetId);
      return this.select.get(biterId, targetId).count;
    })();
  }

  /** Current total for this biter -> target pair (0 if never). */
  get(biterId, targetId) {
    return this.select.get(biterId, targetId)?.count ?? 0;
  }
}

module.exports = { BiteService };
