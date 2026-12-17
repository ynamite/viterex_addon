import { initFaviconIconSettings } from "@realfavicongenerator/generate-favicon";
import * as engine from "./engine.js";
import { iconColorApplies, toFaviconSettings } from "./settings.js";

// Spike stub (plan Task 1). Replaced by the real editor in Task 6.
window.viterexFaviconEngine = { ...engine, initFaviconIconSettings, iconColorApplies, toFaviconSettings };
