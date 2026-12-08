// Points the small tests at crates/wasm/small-tests.mjs, whichever Bridge's helper they name.
import { register } from "node:module";

register(
  `data:text/javascript,${encodeURIComponent(`
    const here = ${JSON.stringify(new URL("./small-tests.mjs", import.meta.url).href)};
    export const resolve = (specifier, context, next) =>
      specifier.endsWith("/hosts/node/small-tests.mjs") ? { url: here, shortCircuit: true } : next(specifier, context);
  `)}`,
);
