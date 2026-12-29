import { Clock, Console, Effect } from "effect";
import { logLine, type LogFields, type LogLevel } from "@/lib/logLine";
import { securityFields, type Suspicious } from "@/lib/security";

export type { LogFields };

const write = (level: LogLevel, message: string, annotations: LogFields) =>
  Effect.flatMap(Clock.currentTimeMillis, (at) => {
    const text = logLine(level, message, annotations, at);
    return level === "WARN" ? Console.warn(text) : Console.error(text);
  });

export const logWarning = (message: string, annotations: LogFields = {}) => write("WARN", message, annotations);

export const logError = (message: string, annotations: LogFields = {}) => write("ERROR", message, annotations);

export const suspicious = (event: Suspicious) => logWarning(event.reason, securityFields(event));
