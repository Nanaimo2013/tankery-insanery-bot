/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

/**
 * MTC maps a match can ban ("maps that must not be picked"). The `key` is what is stored in the database,
 * so display names can be changed later without touching old matches. `description` is shown in the dropdown (max 100 chars).
 */
const MTC_MAPS = Object.freeze([
  { key: 'arctic-airbase', name: 'Arctic Airbase', description: 'Cold-weather airbase inspired by Top Gun: Maverick; icy terrain with long sightlines' },
  { key: 'chernobyl', name: 'Chernobyl', description: 'Nuclear power plant in Pripyat with expanded spawns; open and dangerous' },
  { key: 'cloudy-valley', name: 'Cloudy Valley', description: 'German valley with a Karl-Gerät mortar, inspired by Girls und Panzer; heavy fog' },
  { key: 'dustbowl', name: 'Dustbowl', description: 'Middle Eastern city (Damascus/Baghdad); three-team fight with heavy urban infantry play' },
  { key: 'dustbowl-ii', name: 'Dustbowl II', description: 'Successor to Dustbowl; FISH spawns spread through the town, point A is hard to hold' },
  { key: 'dustbowl-ii-re', name: 'Dustbowl II RE', description: 'Reworked Dustbowl II from the March 2026 update' },
  { key: 'fields', name: 'Fields', description: 'Flat Ukrainian grassland and trenches (default variant)' },
  { key: 'muddy-fields', name: 'Muddy Fields', description: 'Muddy summer variant of the Ukrainian grassland and trenches map' },
  { key: 'snowy-fields', name: 'Snowy Fields', description: 'Winter variant of the Ukrainian grassland and trenches map' },
  { key: 'fulvia-gap', name: 'Fulvia Gap', description: 'Highway map based on the historical Fulda Gap in Germany; open terrain' },
  { key: 'hougoumont', name: 'Hougoumont', description: 'Named after the Château d\'Hougoumont farm from the Battle of Waterloo' },
  { key: 'normandy-bocage', name: 'Normandy Bocage', description: 'Normandy radar station and hedgerow (bocage) map' },
  { key: 'powerplant', name: 'Powerplant', description: 'Coal power plant in the Donbas region' },
  { key: 'radar-station', name: 'Radar Station', description: 'Long, narrow cold-climate monitoring station; forest ambush spots' },
  { key: 'riverbank', name: 'Riverbank', description: 'Replaced Waterloo in the event mode on 18 Nov 2025' },
  { key: 'rohkshort', name: 'Rohkshort', description: 'Map added in the 20 March 2026 update (alongside the Dustbowl II rework)' },
  { key: 'rohkstov', name: 'Rohkstov', description: 'Huge river map (3.3 km x 5.4 km), six capture points, long sniping sightlines' },
  { key: 'roinburg', name: 'Roinburg', description: 'WWII German city (Ruinberg, from World of Tanks); central park, church, close-quarters flanking' },
  { key: 'sokolovka', name: 'Sokolovka', description: 'Large forested rural area, lush hills, dense foliage, long sightlines' },
  { key: 'villers-sommeil', name: 'Villers-Sommeil', description: 'French rural commune based on Villers-Bretonneux' },
  { key: 'waterloo', name: 'Waterloo', description: 'Event-mode map (replaced by Riverbank on 18 Nov 2025)' },
]);

/**
 * Maps that used to be selectable but are no longer in MTC / on the list. They cannot be picked any more, but matches that
 * already have them banned keep showing the right name instead of a raw key.
 */
const LEGACY_MAP_NAMES = Object.freeze({
  gensokyo: 'Gensokyo / Japan',
  'zone-11': 'ZONE-11',
  'muddy-snowy-fields': 'Muddy Fields / Snowy Fields',
  'old-reactor': 'Old Reactor',
  'sandy-place': 'Sandy Place',
  'snowy-tundra': 'Snowy Tundra',
});

const byKey = new Map(MTC_MAPS.map((m) => [m.key, m]));

const isMapKey = (key) => byKey.has(key);
/** A map that was removed from the list earlier (see LEGACY_MAP_NAMES). */
const isLegacyMapKey = (key) => Object.prototype.hasOwnProperty.call(LEGACY_MAP_NAMES, key);
/** Display name for a stored map key (falls back to the key for maps removed from this list later). */
const mapName = (key) => byKey.get(key)?.name ?? LEGACY_MAP_NAMES[key] ?? String(key);
/** Keep only valid, unique map keys, in catalogue order. */
const cleanMapKeys = (keys) => MTC_MAPS.map((m) => m.key).filter((k) => (keys ?? []).includes(k));

module.exports = { MTC_MAPS, LEGACY_MAP_NAMES, isMapKey, isLegacyMapKey, mapName, cleanMapKeys };
