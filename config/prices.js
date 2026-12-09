/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
/*
 * How the Google Sheet is mapped onto the bot's own catalogue.
 *
 * The sheet uses long, historical vehicle names ("90mm GMC M36 (Jackson)") while the bot uses the MTC names
 * ("M36 Jackson"). Matching is done on a punctuation/case-insensitive comparison, so the sheet name only has to
 * be spelled the same way - see normalize() in src/utils/formatters.js. Anything that matches a bot vehicle by name
 * automatically (e.g. "IS-1", "Tiger"…) needs no entry here.
 *
 * Format: 'name exactly as written in the sheet' -> 'bot display name' (or an array when several bot entries are the same vehicle).
 */
'use strict';

const TANK_ALIASES = Object.freeze({
  // --- American ---
  'M4A3E2, 75 W VVSS Jumbo Sherman.': 'M4A3E2 (75) Jumbo',
  'M4A3E2, 76 W VVSS Jumbo Sherman': 'M4A3E2 (76) Jumbo',
  'T29 Heavy Tank.': 'T29',
  '76mm Gun Motor Carriage M18  (Hellcat)': 'M18 Hellcat',
  'M4A1 75 VVSS Sherman.': 'M4A1 Sherman',
  'M4A2 75 VVSS Sherman.': 'M4A2 Sherman',
  'M4A3 76 W HVSS (M4A3E8) Sherman.': 'M4A2E8 Sherman',
  'M4A3 (105) VVSS Sherman.': 'M4A3 (105)',
  "90mm Gun Full Tracked Heavy Tank, M26 'Pershing'.": 'M26 Pershing',
  'm24 chaffee': ['M24 Chaffee', 'M24 Chaffe'],
  'Heavy Tank, T26E2': 'T26E2',
  'T32, Heavy Tank.': 'T32E1',
  'Medium Tank, M3. lee': 'M3 Lee',
  'M3 half-track.': 'M3 Half-track',
  'M8 Light Armored Car (LAC).': 'M8 Greyhound',
  '3-inch GMC M10 (Wolverine)': 'M10 Wolverine',
  '105mm Howitzer Motor Carriage M7 (Priest)': 'M7 Priest',
  'Landing Vehicle, Tracked-6. Gator. (LVT-6).': 'LVT-6 Gator',
  'M939 series 5-ton 6×6 truck.': 'Supply Truck',
  "Heavy Tank, T26E5 'Jumbo Pershing'.": 'T26E5',
  'M18 GMC "Super Hellcat"': 'M18 Super Hellcat',
  '90mm GMC M36 (Jackson)': 'M36 Jackson',
  '7.2-inch Multiple Rocket Launcher T40/M17 Whizbang': 'M17 Whizbang',
  '90mm Gun Full Tracked Heavy Tank, M26/T99': 'M26 T99',
  '4.5-inch Multiple Rocket Launcher T34 Calliope.': 'T34 Calliope',
  'M4A1 76 W VVSS Sherman.': 'M4A1 (76) Sherman',
  'M4A3 (105) HVSS Sherman "Zippo".': 'M4A3 (105) Zippo',
  'M3 Halftrack GMC. (75mm)': 'M3 GMC',

  // --- Russian ---
  'KV-1': 'KV-1E',
  'T-34 (76)': 'T-34',
  'ISU-152 "Beast Killer"': 'ISU-152',
  'IS-2': 'IS-2 1944',
  'RSZO 1': 'RSZO-1',
  'BM-21 Grad': 'BM-21',
  'Bystrokhodnyi 5 (BT-5)': 'BT-5',
  'ISU-152 BM1': 'ISU-152BM',
  'T-34 (57)': 'T-34-57',
  'Rocket-Bystrohodnyi-5 Light tank.': 'RBT-5',
  'KV-2 ZIS-6 Assault Tank': 'KV-2 (ZIS-6)',
  'Ural-375D': 'Supply Truck',

  // --- German ---
  'Panther V "D" (Sd.Kfz. 171.)': 'Panther D',
  'Tiger I VI "HI" (Sd.Kfz. 181.)': 'Tiger I',
  'Tiger II VI "B" (Sd.Kfz. 182.)': 'Tiger II',
  'Pzkpfw Bef.Wg. VI Versuchskonstruktion. 45.01 Porsche Tiger': 'Tiger P',
  'Panzer VIII "Maus" (Sd.Kfz. 205.)': 'Maus',
  'Nashorn (Sd.Kfz.164)': 'Hornisse',
  'Sd.Kfz. 181. "Sturmtiger"': 'Sturmtiger',
  'Panzer III "M" (Sd.Kfz. 141.)': 'Pz.III M',
  'Panzer IV "H" (Sd.Kfz. 161.)': 'Pz IV H',
  'Jagdpanzer 38t. (Sd.Kfz. 138/2.)(Hetzer)': 'JgPz 38t',
  'Versuchskonstruktion. 16.02 Leopard.': 'VK 16.02',
  'Sd.Kfz. 251.': 'Sd Kfz 251',
  'Sd.Kfz. 234/2 (puma)': 'Puma',
  'Jagdtiger (Sd.Kfz.186)': 'Jagdtiger',
  'Jagdpanther (Sd.Kfz.173.)': 'Jagdpanther',
  'Elefant (Sd.Kfz.184)': 'Elefant',
  'Sd.Kfz. 171. "A" (Panther V)': 'Panther_A',
  'Sd.Kfz. 171. "G". (Panther V)': 'Panther G',
  'Sd.Kfz. 234/4 (pak puma)': 'PaKWagen',
  'StuG III "G" (Sd.Kfz. 142.)': 'Stug III G',

  // --- British ---
  'Tank, Cruiser, Mk VIII, Cromwell. (A27M)': 'Cromwell V',
  'Tank, Infantry, Mark IV Churchill.': 'Churchill VII',
  'Tank, Heavy Assault, A33 (Excelsior)': 'A.33/1',
  'Daimler Mk I, Armoured Car.': 'Daimler_Mk.1',
  'Sherman VC Firefly.': 'Sherman Firefly',
  'Tank, Cruiser, Comet I. (A34)': 'Comet Mk.1',
  'Armoured Vehicle Royal Engineers, (165mm) Tank, Infantry, Mark IV Churchill Upgrade': 'churchill avre',
});

/** Sheet equipment row (lower-case) -> bot equipment name. "camos" is special: every camouflage a school owns costs that price. */
const EQUIPMENT_ALIASES = Object.freeze({
  'engineering tools': 'Engineering Tool',
  'small camo net': 'Small Camo Net',
  'large camo net': 'Camo Net',
  binoculars: 'Binoculars',
  sandbags: 'Sandbags',
});
const CAMO_ROW = 'camos';

/** Sheet school name -> bot school name, for the ones that are not simply spelled the same way. */
const SCHOOL_ALIASES = Object.freeze({
  'St. Gloriana Girls College': "Saint Gloriana Girls' College",
  'Continuation High School': 'Jatkosota/Continuation/Keizoku High School',
  'BC Freedom Academy': 'BC Freedom High School',
  'Yogurt Academy': 'Yogurt High School',
  'Koala High School': 'Koala Forest Academy',
  'no school': 'Armoured Academy of Zawisza',
  Zawisza: 'Armoured Academy of Zawisza',
});

/** Money rules from the Market Handbook. */
const FINANCE = Object.freeze({
  richTaxThreshold: 2_500_000, // balance above this: 50% buying tax instead of 10%
  bankruptcyBelow: 30_000,
  bankruptcyRecoverTo: 100_000,
});

module.exports = { TANK_ALIASES, EQUIPMENT_ALIASES, CAMO_ROW, SCHOOL_ALIASES, FINANCE };
