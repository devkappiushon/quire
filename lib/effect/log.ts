import { Clock, Console, Effect } from "effect";

export type LogFields = Readonly<Record<string, unknown>>;

type Level = "WARN" | "ERROR";

export const logLine = (level: Level, message: string, annotations: LogFields, at: number) =>
  JSON.stringify({ message, level, timestamp: new Date(at).toISOString(), annotations });

const write = (level: Level, message: string, annotations: LogFields) =>
  Effect.flatMap(Clock.currentTimeMillis, (at) => {
    const text = logLine(level, message, annotations, at);
    return level === "WARN" ? Console.warn(text) : Console.error(text);
  });

export const logWarning = (message: string, annotations: LogFields = {}) => write("WARN", message, annotations);

export const logError = (message: string, annotations: LogFields = {}) => write("ERROR", message, annotations);
