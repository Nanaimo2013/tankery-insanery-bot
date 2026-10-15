/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

const { teamEmoji, teamEmojiObj } = require('./emojis');

const STATUS = Object.freeze({ DRAFT: 'DRAFT', READY: 'READY', ACTIVE: 'ACTIVE', COMPLETED: 'COMPLETED', CANCELLED: 'CANCELLED' });
const STATUS_EMOJI = Object.freeze({ DRAFT: '📝', READY: '🟢', ACTIVE: '🔥', COMPLETED: '🏁', CANCELLED: '🚫' });
const STATUS_LABEL = Object.freeze({ DRAFT: 'Draft', READY: 'Ready', ACTIVE: 'In progress', COMPLETED: 'Completed', CANCELLED: 'Cancelled' });

/**
 * The two MTC teams. `code` is what is stored in the database and used in team keys (H0, H1, E0 ...).
 * `mtcName` is the exact team key MTC uses in the loadout JSON.
 */
const SIDES = Object.freeze({
  H: Object.freeze({ code: 'H', id: 'hawk', name: 'Hawk Republic', short: 'Hawk', emoji: teamEmoji('H'), emojiObj: teamEmojiObj('H') }),
  E: Object.freeze({ code: 'E', id: 'eagle', name: 'Eagle Federation', short: 'Eagle', emoji: teamEmoji('E'), emojiObj: teamEmojiObj('E') }),
});
const SIDE_CODES = Object.freeze(['H', 'E']);

/** Quick-pick formats shown in the wizard. "Custom" opens a modal. */
const FORMAT_PRESETS = Object.freeze([1, 2, 3, 4, 5]);

/** Highest tier in the MTC catalogue. */
const MAX_TIER = 6;
/** Tier-limit choices for the match wizard (null = no limit). */
const TIER_CHOICES = Object.freeze([
  { value: '1', cap: 1, label: 'Tier 1 only' },
  { value: '2', cap: 2, label: 'Tier 2 and below' },
  { value: '3', cap: 3, label: 'Tier 3 and below' },
  { value: '4', cap: 4, label: 'Tier 4 and below' },
  { value: '5', cap: 5, label: 'Tier 5 and below' },
  { value: 'none', cap: null, label: 'No tier limit (all tiers)' },
]);

/**
 * Quick-pick "tanks per side" sizes in the wizard (5 = 5 tanks vs 5 tanks). "Custom" opens a modal for uneven sides.
 * (Stored in the hawk_players / eagle_players columns - the names are kept so existing databases keep working.)
 */
const PLAYER_PRESETS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20]);

/**
 * Volunteers: may schools bring extra volunteer players on top of their normal players?
 *  OFF     - not allowed
 *  LIMITED - up to `max` volunteers per school (e.g. max 1)
 *  ALL     - everyone who wants to may volunteer (no limit)
 * This is match information only - it is shown on the announcement and never written to the MTC JSON.
 */
const VOLUNTEER_MODES = Object.freeze({ OFF: 'OFF', LIMITED: 'LIMITED', ALL: 'ALL' });
const VOLUNTEER_PRESETS = Object.freeze([1, 2, 3]);

function volunteerLabel(mode, max) {
  if (mode === VOLUNTEER_MODES.ALL) return 'Open to all (no limit)';
  if (mode === VOLUNTEER_MODES.LIMITED) return `Up to ${max} per school`;
  return 'Not allowed';
}

/** "5 vs 5" - tanks (not players) per side. */
function tanksLabel(hawk, eagle) {
  if (hawk == null || eagle == null) return 'Not set';
  return `${hawk} vs ${eagle}`;
}

/** Longest "terms & notes" text a match can carry (fits a Discord modal paragraph and an embed field). */
const NOTES_MAX = 1000;

module.exports = {
  STATUS, STATUS_EMOJI, STATUS_LABEL, SIDES, SIDE_CODES, FORMAT_PRESETS, MAX_TIER, TIER_CHOICES,
  PLAYER_PRESETS, VOLUNTEER_MODES, VOLUNTEER_PRESETS, volunteerLabel, tanksLabel, NOTES_MAX,
};
