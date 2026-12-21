/**
 * Greek names for the sounds Apple's built-in classifier reports (SoundAnalysis, version 1).
 * Anything not listed is shown from its English id (e.g. "power_tool" → "POWER TOOL").
 */
const GR: Record<string, string> = {
  speech: 'ΟΜΙΛΙΑ', shout: 'ΦΩΝΑΧΤΟ', yell: 'ΦΩΝΑΧΤΟ', screaming: 'ΚΡΑΥΓΗ', whispering: 'ΨΙΘΥΡΟΣ',
  laughter: 'ΓΕΛΙΟ', crying_sobbing: 'ΚΛΑΜΑ', baby_crying: 'ΚΛΑΜΑ ΜΩΡΟΥ', singing: 'ΤΡΑΓΟΥΔΙ',
  whistling: 'ΣΦΥΡΙΓΜΑ', humming: 'ΜΟΥΡΜΟΥΡΗΤΟ', breathing: 'ΑΝΑΣΑ', snoring: 'ΡΟΧΑΛΗΤΟ', cough: 'ΒΗΧΑΣ',
  sneeze: 'ΦΤΑΡΝΙΣΜΑ', footsteps: 'ΒΗΜΑΤΑ', person_walking: 'ΒΗΜΑΤΑ', clapping: 'ΧΕΙΡΟΚΡΟΤΗΜΑ',
  applause: 'ΧΕΙΡΟΚΡΟΤΗΜΑ', crowd: 'ΠΛΗΘΟΣ', babble: 'ΚΟΥΒΕΝΤΕΣ', finger_snapping: 'ΚΡΟΤΟΣ ΔΑΧΤΥΛΩΝ',
  dog: 'ΣΚΥΛΟΣ', dog_bark: 'ΓΑΒΓΙΣΜΑ', dog_howl: 'ΟΥΡΛΙΑΧΤΟ ΣΚΥΛΟΥ', dog_growl: 'ΓΡΥΛΙΣΜΑ', dog_whimper: 'ΚΛΑΨΟΥΡΙΣΜΑ ΣΚΥΛΟΥ',
  cat: 'ΓΑΤΑ', cat_meow: 'ΝΙΑΟΥΡΙΣΜΑ', cat_purr: 'ΓΟΥΡΓΟΥΡΗΤΟ', bird: 'ΠΟΥΛΙ', bird_vocalization: 'ΠΟΥΛΙ',
  bird_chirp_tweet: 'ΚΕΛΑΗΔΗΜΑ', rooster_crow: 'ΚΟΚΟΡΑΣ', chicken: 'ΚΟΤΑ', crow_caw: 'ΚΟΡΑΚΙ', owl_hoot: 'ΚΟΥΚΟΥΒΑΓΙΑ',
  insect: 'ΕΝΤΟΜΟ', cricket_chirp: 'ΤΡΙΖΟΝΙ', mosquito_buzz: 'ΚΟΥΝΟΥΠΙ', fly_buzz: 'ΜΥΓΑ', bee_buzz: 'ΜΕΛΙΣΣΑ',
  frog_croak: 'ΒΑΤΡΑΧΟΣ', horse_neigh: 'ΑΛΟΓΟ', cow_moo: 'ΑΓΕΛΑΔΑ', sheep_bleat: 'ΠΡΟΒΑΤΟ', goat_bleat: 'ΚΑΤΣΙΚΑ',
  music: 'ΜΟΥΣΙΚΗ', guitar: 'ΚΙΘΑΡΑ', piano: 'ΠΙΑΝΟ', drum: 'ΤΥΜΠΑΝΟ', bell: 'ΚΑΜΠΑΝΑ', church_bell: 'ΚΑΜΠΑΝΑ',
  wind: 'ΑΕΡΑΣ', wind_rustling_leaves: 'ΦΥΛΛΩΜΑΤΑ ΣΤΟΝ ΑΕΡΑ', thunderstorm: 'ΚΑΤΑΙΓΙΔΑ', thunder: 'ΒΡΟΝΤΗ', rain: 'ΒΡΟΧΗ',
  raindrop: 'ΣΤΑΓΟΝΕΣ ΒΡΟΧΗΣ', water: 'ΝΕΡΟ', stream_burbling: 'ΡΥΑΚΙ', waterfall: 'ΚΑΤΑΡΡΑΚΤΗΣ', ocean: 'ΘΑΛΑΣΣΑ',
  sea_waves: 'ΚΥΜΑΤΑ', gurgling: 'ΓΟΥΡΓΟΥΡΙΣΜΑ', fire: 'ΦΩΤΙΑ', fire_crackle: 'ΤΡΙΖΙΜΟ ΦΩΤΙΑΣ',
  engine: 'ΜΗΧΑΝΗ', engine_starting: 'ΕΚΚΙΝΗΣΗ ΜΗΧΑΝΗΣ', engine_idling: 'ΜΗΧΑΝΗ ΣΤΟ ΡΕΛΑΝΤΙ',
  engine_accelerating_revving: 'ΜΑΡΣΑΡΙΣΜΑ', car_horn: 'ΚΟΡΝΑ', car_passing_by: 'ΑΥΤΟΚΙΝΗΤΟ', truck: 'ΦΟΡΤΗΓΟ',
  bus: 'ΛΕΩΦΟΡΕΙΟ', motorcycle: 'ΜΗΧΑΝΑΚΙ', train: 'ΤΡΕΝΟ', airplane: 'ΑΕΡΟΠΛΑΝΟ', jet_engine: 'ΚΙΝΗΤΗΡΑΣ ΑΕΡΟΣΚΑΦΟΥΣ',
  helicopter: 'ΕΛΙΚΟΠΤΕΡΟ', bicycle_bell: 'ΚΟΥΔΟΥΝΙ ΠΟΔΗΛΑΤΟΥ', reverse_beeps: 'ΜΠΙΠ ΟΠΙΣΘΕΝ', air_brake: 'ΑΕΡΟΦΡΕΝΟ',
  siren: 'ΣΕΙΡΗΝΑ', police_siren: 'ΣΕΙΡΗΝΑ ΑΣΤΥΝΟΜΙΑΣ', ambulance_siren: 'ΣΕΙΡΗΝΑ ΑΣΘΕΝΟΦΟΡΟΥ',
  fire_engine_siren: 'ΣΕΙΡΗΝΑ ΠΥΡΟΣΒΕΣΤΙΚΗΣ', civil_defense_siren: 'ΣΕΙΡΗΝΑ ΣΥΝΑΓΕΡΜΟΥ', emergency_vehicle: 'ΟΧΗΜΑ ΕΚΤΑΚΤΗΣ ΑΝΑΓΚΗΣ',
  smoke_detector: 'ΑΝΙΧΝΕΥΤΗΣ ΚΑΠΝΟΥ', fire_alarm: 'ΣΥΝΑΓΕΡΜΟΣ ΦΩΤΙΑΣ', alarm_clock: 'ΞΥΠΝΗΤΗΡΙ', buzzer: 'ΒΟΜΒΗΤΗΣ',
  beep: 'ΜΠΙΠ', foghorn: 'ΣΦΥΡΙΧΤΡΑ ΟΜΙΧΛΗΣ', whistle: 'ΣΦΥΡΙΧΤΡΑ', steam_whistle: 'ΣΦΥΡΙΧΤΡΑ ΑΤΜΟΥ',
  telephone: 'ΤΗΛΕΦΩΝΟ', telephone_bell_ringing: 'ΤΗΛΕΦΩΝΟ ΧΤΥΠΑΕΙ', ringtone: 'ΚΟΥΔΟΥΝΙΣΜΑ ΚΙΝΗΤΟΥ',
  door: 'ΠΟΡΤΑ', door_bell: 'ΚΟΥΔΟΥΝΙ ΠΟΡΤΑΣ', knock: 'ΧΤΥΠΗΜΑ ΣΤΗΝ ΠΟΡΤΑ', door_slam: 'ΒΡΟΝΤΗΜΑ ΠΟΡΤΑΣ',
  squeak: 'ΤΡΙΞΙΜΟ', creak: 'ΤΡΙΞΙΜΟ', tap: 'ΧΤΥΠΗΜΑ', dishes_pots_pans: 'ΠΙΑΤΙΚΑ', cutlery_silverware: 'ΜΑΧΑΙΡΟΠΙΡΟΥΝΑ',
  frying_food: 'ΤΗΓΑΝΙΣΜΑ', microwave_oven: 'ΦΟΥΡΝΟΣ ΜΙΚΡΟΚΥΜΑΤΩΝ', blender: 'ΜΠΛΕΝΤΕΡ', kettle_whistle: 'ΒΡΑΣΤΗΡΑΣ',
  water_tap_faucet: 'ΒΡΥΣΗ', sink_filling_washing: 'ΝΕΡΟΧΥΤΗΣ', toilet_flush: 'ΚΑΖΑΝΑΚΙ', hair_dryer: 'ΣΕΣΟΥΑΡ',
  electric_shaver: 'ΞΥΡΙΣΤΙΚΗ ΜΗΧΑΝΗ', vacuum_cleaner: 'ΗΛΕΚΤΡΙΚΗ ΣΚΟΥΠΑ', washing_machine: 'ΠΛΥΝΤΗΡΙΟ', zipper: 'ΦΕΡΜΟΥΑΡ',
  keys_jangling: 'ΚΛΕΙΔΙΑ', coin_dropping: 'ΚΕΡΜΑΤΑ', typing: 'ΠΛΗΚΤΡΟΛΟΓΗΣΗ', typing_computer_keyboard: 'ΠΛΗΚΤΡΟΛΟΓΙΟ',
  clock: 'ΡΟΛΟΙ', tick_tock: 'ΤΙΚ-ΤΑΚ', tick: 'ΤΙΚ', mechanical_fan: 'ΑΝΕΜΙΣΤΗΡΑΣ', air_conditioner: 'ΚΛΙΜΑΤΙΣΤΙΚΟ',
  cash_register: 'ΤΑΜΕΙΑΚΗ', printer: 'ΕΚΤΥΠΩΤΗΣ', camera: 'ΚΛΙΚ ΚΑΜΕΡΑΣ', tools: 'ΕΡΓΑΛΕΙΑ', hammer: 'ΣΦΥΡΙ',
  jackhammer: 'ΚΟΜΠΡΕΣΕΡ', sawing: 'ΠΡΙΟΝΙ', power_tool: 'ΗΛΕΚΤΡΙΚΟ ΕΡΓΑΛΕΙΟ', drill: 'ΔΡΑΠΑΝΟ', chainsaw: 'ΑΛΥΣΟΠΡΙΟΝΟ',
  lawn_mower: 'ΧΛΟΟΚΟΠΤΙΚΟ', explosion: 'ΕΚΡΗΞΗ', gunshot_gunfire: 'ΠΥΡΟΒΟΛΙΣΜΟΣ', fireworks: 'ΒΕΓΓΑΛΙΚΑ',
  firecracker: 'ΚΡΟΤΙΔΑ', boom: 'ΚΡΟΤΟΣ', glass_clink: 'ΤΣΟΥΓΚΡΙΣΜΑ ΓΥΑΛΙΟΥ', glass_breaking: 'ΣΠΑΣΙΜΟ ΓΥΑΛΙΟΥ',
  liquid_dripping: 'ΣΤΑΞΙΜΟ', liquid_pouring: 'ΧΥΣΙΜΟ ΥΓΡΟΥ', liquid_spraying: 'ΨΕΚΑΣΜΟΣ / ΔΙΑΡΡΟΗ',
  liquid_splashing: 'ΠΙΤΣΙΛΙΣΜΑ', water_pump: 'ΑΝΤΛΙΑ ΝΕΡΟΥ', boiling: 'ΒΡΑΣΙΜΟ', hiss: 'ΣΦΥΡΙΓΜΑ / ΣΥΡΙΓΜΟΣ',
  rattle: 'ΚΡΟΤΑΛΙΣΜΑ', click: 'ΚΛΙΚ', thump_thud: 'ΓΔΟΥΠΟΣ', crushing: 'ΣΥΝΘΛΙΨΗ', chime: 'ΚΟΥΔΟΥΝΑΚΙ',
  wind_chime: 'ΚΟΥΔΟΥΝΑΚΙΑ ΑΕΡΑ', silence: 'ΗΣΥΧΙΑ',
};

export function soundName(id: string): string {
  return GR[id] ?? id.replace(/_/g, ' ').toUpperCase();
}
