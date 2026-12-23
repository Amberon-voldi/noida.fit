import { z } from "zod";

// Without this, zod probes `new Function` when a schema is built: a Content-Security-Policy without
// 'unsafe-eval' reports that probe as a violation even though zod catches it. Import zod from here so the
// setting is in place before any schema exists.
z.config({ jitless: true });

export { z };
export { ZodError } from "zod";
