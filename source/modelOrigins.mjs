// Hardware identities documented outside the device list, plus deliberately
// scoped inferences for legacy QC names and free-form user capture titles.
export const deviceList = "https://neuraldsp.com/device-list";
const mayer = "https://neuraldsp.com/news/introducing-archetype-john-mayer-x";
const fortin = "https://neuraldsp.com/plugins/fortin-nameless-suite";
const misha = "https://neuraldsp.com/plugins/archetype-misha-mansoor";
const metal = "https://neuraldsp.com/articles/best-metal-amps";
const mesa = "https://mesa-boogie.imgix.net/media/User%20Manuals/";
const jp2c = mesa+"070494-JP2C-160317-download.pdf";

// These channels are in the same amplifier chassis. Keep the original
// channel name in the hint while sharing the front-panel photograph.
export function photoGear(original) {
  if (original === "Overdrive Special® by Dumble®") return "Dumble® Overdrive Special®";
  if (/^Mesa Boogie® Trem-O-Verb® (Orange (Clean|Vintage)|Red (Blues|Modern))$/.test(original)) return "Mesa® Boogie® Trem-O-Verb®";
  return original;
}

const sources = new Map();
function register(group, names, original, source, kind = "documented") {
  for (const name of names) sources.set(group+"/"+name, {original, source, kind});
}
// Match only native entries reported by the unit. Never infer USB model IDs.
const release42 = "https://neuraldsp.com/quad-cortex-updates/coros-and-quad-cortex-control-4-2-0-are-now-available";
export const devices42 = new Map([
  ["Corn Vixen", "Cornford Hellcat"],
  ["US DLX Tweed 57", "Fender Tweed Deluxe '57"],
  ["US Tweed Basslad Reissue", "Fender Bassman Tweed"],
  ["Rocklad 100", "Scholz Rockman X100"],
  ["Poly Octaver Ensemble", "Electro-Harmonix POG2"],
  ["Drawbar Organ Synth", null],
  ["Harmony Reverb", null],
  ["Cielo (ST)", "Strymon BigSky (Cloud)"],
  ["Timefall", "JAM Pedals WaterFall"],
  ["Bass Graphic-9", null],
  ["Soviet Fuzz (Mod)", "Electro-Harmonix Russian Big Muff (modified)"],
  ["Chief CE2 (Bass Mod)", "BOSS CE-2 (modified)"],
  ["Bass Auto Wah", null],
  ["Legendary 87 (ST S/C)", "Universal Audio 1176"],
  ["VCA Comp (ST S/C)", null],
  ["Opto Comp (ST S/C)", null],
  ["Solid State Comp (ST S/C)", "SSL Bus"],
  ["Adaptive Gate (ST S/C)", null],
]);
for (const [name, original] of devices42) {
  if (original) register("native", [name], original, release42);
}
const ampNames = ["1964 Fender Vibroverb", "Two-Rock Signature #83 prototype", "Dumble Steel String Singer #002"];
const cabinets = ["Fender Vibroverb combo · 15″ CTS", "Two-Rock cabinet · Celestion G12M Greenback", "Dumble cabinet · EVM12L"];
["Smooth Operator","Signature 83","Headroom Hero"].forEach((n,i)=>{
  register("21",["John Mayer "+n],ampNames[i],mayer);
  register("21",["John Mayer "+n+" Cab"],cabinets[i],mayer);
});
register("21",["John Mayer Three-In-One"],ampNames.join(" + "),mayer);
register("21",["John Mayer Halfman OD"],"Klon® Centaur®",mayer);
register("21",["John Mayer Justa Boost"],"Keeley Katana",mayer);
register("21",["John Mayer Tealbreaker"],"Ibanez TS10 / Marshall Bluesbreaker Mk I",mayer);
register("21",["John Mayer Antelope Filter"],"Electro-Harmonix Q-Tron+",mayer);
register("21",["John Mayer Millipede Delay"],"Way Huge Aqua-Puss",mayer);
register("21",["John Mayer Harmonic Tremolo","John Mayer Spring Reverb"],"Victoria Reverberato",mayer);
register("21",["John Mayer Compressor"],"Empirical Labs Distressor",mayer,"similar");
register("11",["Soldano SLO-100®"],"Soldano SLO-100","https://neuraldsp.com/plugins/soldano-slo-100");
register("1",["Fortin Grind®","Nameless Grind"],"Fortin Grind",fortin);
register("1",["Fortin Hexdrive®","Nameless Hexdrive"],"Fortin Hexdrive",fortin);
register("1",["Fortin Zuul®","Nameless Zuul"],"Fortin Zuul",fortin);
register("1",["Fortin® Nameless"],"Fortin Meshuggah custom amplifier","https://fortinamps.com/blogs/news/fortin-nameless-vs-fortin-nts-which-neural-dsp-suite-is-right-for-you");
register("20",["Horizon Devices® Precision Drive™","Misha Precision Drive"],"Horizon Devices Precision Drive",misha);
register("15",["Rabea Lead"],"Victory VX100 Super Kraken",metal,"similar");
register("V1",["Douglas MT 7K"],"Darkglass® B7K®",deviceList,"alias");
register("V1",["Douglas Vintage MT & MT 7K"],"Darkglass® Vintage Microtubes® & B7K® Mixed",deviceList,"alias");
register("V1",["Douglas Vintage MT"],"Darkglass® Vintage Microtubes®",deviceList,"alias");
register("V1",["Douglas AO Ultimate"],"Darkglass® Alpha·Omega Ultra®",deviceList,"alias");
register("V1",["Douglas Vintage Ultimate"],"Darkglass® Vintage Ultra®",deviceList,"alias");
register("V1",["Iba Green 9"],"Ibanez® Tube Screamer 9®",deviceList,"alias");
register("native",["MX Vibe"],"MXR® UniVibe®",deviceList,"alias");
register("native",["US DLX Normal","US DLX Vibrato"],"Fender Deluxe Reverb",deviceList,"family");
register("native",["212 Too Rock EV Vintage 79"],"Two Rock® Open Back with ElectroVoice® EVM12L Speakers",deviceList,"family");
register("native",["210 Douglas Ceramic"],"Darkglass® D210C® with custom Eminence® ceramic drivers",deviceList,"alias");
register("native",["212 Douglas Neodymium"],"Darkglass® DG212N® with custom Eminence® neodymium drivers",deviceList,"alias");

const userProducts = [
  [/\bmesa(?: boogie)? mark (?:v|five|5)\b(?![ :]*(?:25|35|ii|two)\b)/, "Mesa/Boogie Mark V", mesa+"070425-MkV_160928.pdf"],
  [/\b(?:mesa(?: boogie)? |triple crown )tc ?50\b/, "Mesa/Boogie Triple Crown TC-50", mesa+"070544-TC50-180115.pdf"],
  [/\b(?:mesa(?: boogie)? |triple crown )tc ?100\b/, "Mesa/Boogie Triple Crown TC-100", mesa+"070545-TC100-171121-download.pdf"],
  [/\bjp ?2c\b/, "Mesa® Boogie® JP2C®", jp2c],
  [/\bklon centaur\b/, "Klon® Centaur®", mayer],
  [/\b(?:ibanez )?ts ?808\b/, "Ibanez® TS808®", "https://www.ibanez.com/usa/products/detail/ts808_99.html"],
  [/\b(?:ibanez )?ts ?9\b(?! dx\b)/, "Ibanez® Tube Screamer 9®", "https://www.ibanez.com/usa/products/detail/ts9_99.html"],
  [/\b1981 (?:inventions? )?drv\b/, "1981 Inventions® DRV®", deviceList],
  [/\bvemuram jan ray\b/, "Vemuram® Jan Ray®", deviceList],
  [/\btwo rock john mayer\b/, "Two-Rock John Mayer Signature", "https://www.two-rock.com/wp-content/uploads/2022/06/trjmsmanual.pdf"],
  [/\bsynergy os\b/, "Synergy OS preamp", "https://www.synergyamps.com/shop/modules/os-preamp-module/"],
  [/^(?:vox )?ac ?30$/, "Vox® AC30®", "https://voxamps.com/product/ac30-custom/"],
  [/\bdeluxe reverb\b/, "Fender Deluxe Reverb", deviceList],
  [/\b(?:19)?64 vibroverb\b/, "1964 Fender Vibroverb", mayer],
  [/\baxe fx (?:ii|2)\b(?! (?:xl|xlplus)\b)/, "Fractal Audio Axe-Fx II", "https://www.fractalaudio.com/axe-edit-ii/"],
];
const suffix = / \((?:M|ST|S\/C)\)$/;
function words(name) {
  return name.replace(/[®™]/g,"").normalize("NFKD").toLowerCase()
    .replace(/\p{M}+/gu,"").replace(/[^a-z0-9]+/g," ").trim();
}
let catalogSource, catalogNames;
function catalogCandidates(tables) {
  if (tables === catalogSource) return catalogNames;
  catalogSource = tables;
  const byName = new Map();
  for (const table of Object.values(tables)) {
    for (const original of Object.values(table)) {
      // Match an explicit maker and product in the title. Signal chains,
      // channel descriptions and free-text descriptions are not product names.
      if (!original.includes("®") || /[+&]|\b(?:with|by|channel|preamp ch|mixed|drivers|speakers|inspired)\b/i.test(original)) continue;
      const key = words(original);
      if (key.length < 8 || !key.includes(" ")) continue;
      if (!byName.has(key)) byName.set(key, original);
    }
  }
  catalogNames = Array.from(byName);
  return catalogNames;
}
function fromUserName(name, tables) {
  const title = name.normalize("NFKC").toLowerCase().replace(/[-‐‑–—_/]/g," ").replace(/\s+/g," ").trim();
  const normalized = title.replace(/\s*ish$|\s+style$/,"").trim();
  if (/\b(?:clone|cloned|ish|style|inspired|like|not|versus|vs|into|through|sim|emulation)\b|[+&>]|\w+ish\b/.test(normalized)) return null;
  const matches = userProducts.filter(([re]) => re.test(normalized));
  const padded = " "+words(normalized)+" ";
  const exact = catalogCandidates(tables).filter(([key])=>padded.includes(" "+key+" "));
  // A longer explicit model name takes precedence over its family name.
  const specific = exact.filter(([key])=>!exact.some(([other])=>other!==key && (" "+other+" ").includes(" "+key+" ")));
  const candidates = new Map();
  for (const [,original,source] of matches) candidates.set(words(original), {original, source, kind:"title"});
  for (const [,original] of specific) {
    const key = words(original);
    if (!candidates.has(key)) candidates.set(key, {original, source:deviceList, kind:"title"});
  }
  if (candidates.size !== 1) return null;
  const match = candidates.values().next().value;
  return title === normalized ? match : {...match, kind:"titleTone"};
}
export function additionalOrigin(model, factoryOrigins, tables) {
  const name = (model.name || "").replace(suffix, "");
  if (model.plugin) return sources.get(model.plugin+"/"+name);
  if (!model.capture) {
    if (devices42.has(model.name)) return sources.get("native/"+model.name);
    // Some firmware prepends the speaker count to the same catalog cab.
    const cab = /^Cabsim\b/i.test(model.category) && name.match(/^212 (Match (?:D30 Sig [AB]|Jefe (?:Sig|V30) 02))$/);
    if (cab && Object.hasOwn(tables.native,cab[1])) return {original:tables.native[cab[1]], source:deviceList, kind:"alias"};
    return sources.get("native/"+name);
  }
  const factory = factoryOrigins.get(model.capture);
  if (!factory) return fromUserName(name,tables);
  if (factory.version !== Number(model.version)) return null;
  const prefix = "V"+factory.version+"/";
  return sources.get(prefix+name) || sources.get(prefix+name.replace(/ \d+$/, ""));
}

