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
  { key: 'roinburg', name: 'Roinburg', description: 'WWII German city (Ruinberg), central park, church, close-quarters flanking' },
  { key: 'sokolovka', name: 'Sokolovka', description: 'Large forested rural area, lush hills, dense foliage, long sightlines' },
  { key: 'arctic-airbase', name: 'Arctic Airbase', description: 'Cold-weather airbase inspired by Top Gun: Maverick' },
  { key: 'chernobyl', name: 'Chernobyl', description: 'Nuclear power plant in Pripyat with expanded spawns' },
  { key: 'cloudy-valley', name: 'Cloudy Valley', description: 'German valley with a Karl-Gerät mortar, inspired by Girls und Panzer' },
  { key: 'dustbowl', name: 'Dustbowl', description: 'Middle Eastern city modeled after Damascus and Baghdad' },
  { key: 'fulvia-gap', name: 'Fulvia Gap', description: 'Highway map based on the historical Fulda Gap' },
  { key: 'gensokyo', name: 'Gensokyo / Japan', description: 'Mountain map inspired by the Touhou Project' },
  { key: 'muddy-snowy-fields', name: 'Muddy Fields / Snowy Fields', description: 'Flat Ukrainian grassland and trenches, summer and winter variants' },
  { key: 'normandy-bocage', name: 'Normandy Bocage', description: 'Normandy radar station and hedgerow map' },
  { key: 'powerplant', name: 'Powerplant', description: 'Coal power plant in the Donbas region' },
  { key: 'radar-station', name: 'Radar Station', description: 'Cold climate monitoring station' },
  { key: 'villers-sommeil', name: 'Villers-Sommeil', description: 'French rural commune based on Villers-Bretonneux' },
  { key: 'zone-11', name: 'ZONE-11', description: 'Revamped highway and wooded hills map' },
]);

const byKey = new Map(MTC_MAPS.map((m) => [m.key, m]));

const isMapKey = (key) => byKey.has(key);
/** Display name for a stored map key (falls back to the key for maps removed from this list later). */
const mapName = (key) => byKey.get(key)?.name ?? String(key);
/** Keep only valid, unique map keys, in catalogue order. */
const cleanMapKeys = (keys) => MTC_MAPS.map((m) => m.key).filter((k) => (keys ?? []).includes(k));

module.exports = { MTC_MAPS, isMapKey, mapName, cleanMapKeys };
