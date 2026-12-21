/**
 * Greek names for what the camera sees at the source. Vision's own names are English ids such as
 * "refrigerator"; only things that can make a sound are kept, everything else (wall, wood, sky…) is ignored.
 */
const THINGS: [RegExp, string][] = [
  [/refrigerat|freezer|fridge/, 'ΨΥΓΕΙΟ'],
  [/air_?condition|hvac/, 'ΚΛΙΜΑΤΙΣΤΙΚΟ'],
  [/wash(ing)?_?machine|washer/, 'ΠΛΥΝΤΗΡΙΟ'],
  [/dishwasher/, 'ΠΛΥΝΤΗΡΙΟ ΠΙΑΤΩΝ'],
  [/dryer/, 'ΣΤΕΓΝΩΤΗΡΑΣ'],
  [/microwave/, 'ΦΟΥΡΝΟΣ ΜΙΚΡΟΚΥΜΑΤΩΝ'],
  [/^oven|stove|cooktop/, 'ΚΟΥΖΙΝΑ'],
  [/coffee_?(maker|machine)|espresso/, 'ΜΗΧΑΝΗ ΚΑΦΕ'],
  [/kettle/, 'ΒΡΑΣΤΗΡΑΣ'],
  [/blender|mixer/, 'ΜΠΛΕΝΤΕΡ'],
  [/vacuum/, 'ΣΚΟΥΠΑ'],
  [/^fan$|fan_|_fan/, 'ΑΝΕΜΙΣΤΗΡΑΣ'],
  [/radiator|heater|boiler/, 'ΘΕΡΜΑΝΣΗ'],
  [/speaker|stereo|subwoofer/, 'ΗΧΕΙΟ'],
  [/televis|^tv/, 'ΤΗΛΕΟΡΑΣΗ'],
  [/monitor|^screen|display/, 'ΟΘΟΝΗ'],
  [/laptop/, 'ΛΑΠΤΟΠ'],
  [/computer|keyboard/, 'ΥΠΟΛΟΓΙΣΤΗΣ'],
  [/printer/, 'ΕΚΤΥΠΩΤΗΣ'],
  [/phone/, 'ΤΗΛΕΦΩΝΟ'],
  [/router|modem/, 'ΡΟΥΤΕΡ'],
  [/clock/, 'ΡΟΛΟΪ'],
  [/smoke_?detector|alarm/, 'ΑΝΙΧΝΕΥΤΗΣ'],
  [/faucet|^tap$|sink/, 'ΒΡΥΣΗ'],
  [/toilet/, 'ΤΟΥΑΛΕΤΑ'],
  [/shower|bathtub/, 'ΝΤΟΥΖ'],
  [/pipe|plumbing/, 'ΣΩΛΗΝΑ'],
  [/^door|_door/, 'ΠΟΡΤΑ'],
  [/window/, 'ΠΑΡΑΘΥΡΟ'],
  [/guitar/, 'ΚΙΘΑΡΑ'],
  [/piano/, 'ΠΙΑΝΟ'],
  [/drum/, 'ΝΤΡΑΜΣ'],
  [/motorcycle|scooter/, 'ΜΗΧΑΝΗ'],
  [/^car$|automobile|vehicle|truck|^van$/, 'ΟΧΗΜΑ'],
  [/engine|motor$|machine/, 'ΜΗΧΑΝΗΜΑ'],
  [/^dog|canine/, 'ΣΚΥΛΟΣ'],
  [/^cat$|feline/, 'ΓΑΤΑ'],
  [/bird|parrot/, 'ΠΟΥΛΙ'],
  [/^people$|^person|^adult|^child|^baby|^man$|^woman$/, 'ΑΝΘΡΩΠΟΣ'],
];

/** The likeliest noisy thing in Vision's answer, in Greek, or null. */
export function thingName(seen: { id: string; confidence: number }[]): string | null {
  for (const s of seen) {
    const id = s.id.toLowerCase();
    const hit = THINGS.find(([re]) => re.test(id));
    if (hit) return hit[1];
  }
  return null;
}
