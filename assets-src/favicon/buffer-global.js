// The RFG engine expects Node's global `Buffer`. Must be imported before the engine.
import { Buffer } from "buffer";

globalThis.Buffer ??= Buffer;
