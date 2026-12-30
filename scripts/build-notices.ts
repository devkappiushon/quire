import { NOTICES, writeNotices } from "./catalog/notices.ts";
import { ROOT } from "./catalog/shared.ts";

writeNotices(ROOT);
console.log(`Wrote ${NOTICES}.`);
